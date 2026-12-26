import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { reportingPayments } from '../financial-reporting.js';
import { awaitingStaffReply, customerWaitingSince, leadPredicate, prepareLeadFilter, requiresStaffHandoff } from '../lead-query.js';
import { agentFinancialLiveOnly,pendingPaymentLead } from '../payments/visibility.js';
import { connectionNeedsAttention } from './integration-catalog.js';
import { awaitingInboundReview } from '../messaging/inbound-review.js';
import { bankEvidence } from '../payments/bank-evidence.js';
import { requestReviews } from '../sources/review-queue.js';
import { HttpError, lockCurrentSession, principalFromRequest } from '../security.js';

type DashboardQuery = { paymentMode?: 'LIVE' | 'TEST' };
const previewSize = 8;

export function registerDashboardRoutes(app: FastifyInstance, db: Database) {
  app.get<{ Querystring: DashboardQuery }>('/api/dashboard', {
    schema: { querystring: { type: 'object', additionalProperties: false,
      properties: { paymentMode: { enum: ['LIVE', 'TEST'] } } } },
  }, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    const personal = actor.role === 'AGENT';
    const organizationWide = actor.role === 'SUPER_ADMIN';
    const paymentMode = agentFinancialLiveOnly(actor) ? 'LIVE' : request.query.paymentMode ?? 'LIVE';
    reply.header('Cache-Control', 'private, no-store');

    return db.begin(async tx => {
      await tx`SET LOCAL statement_timeout = '8s'`;
      await tx`SET LOCAL lock_timeout = '750ms'`;
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'DASHBOARD_ACCESS_REVOKED');
      const filter = await prepareLeadFilter(tx, actor, {});
      const [snapshot] = await tx`WITH scope_clock AS (
        SELECT statement_timestamp() AS now, COALESCE((SELECT timezone FROM branch
          WHERE id=${actor.branchId} AND organization_id=${actor.organizationId}), 'UTC') AS timezone
      ), day AS (
        SELECT now, timezone, date_trunc('day', now AT TIME ZONE timezone) AT TIME ZONE timezone AS start,
          (date_trunc('day', now AT TIME ZONE timezone) + interval '1 day') AT TIME ZONE timezone AS tomorrow
        FROM scope_clock
      ), scoped AS MATERIALIZED (
        SELECT l.id, l.branch_id, l.campaign_id, l.contact_id, l.assigned_agent_id, l.lifecycle, l.created_at, l.updated_at
        FROM lead l LEFT JOIN contact c ON c.id=l.contact_id
        WHERE ${leadPredicate(tx, actor, {}, filter)}
      ), reported_payments AS MATERIALIZED (
        ${reportingPayments(tx, actor, { paymentMode }, 'scoped')}
      ), open_leads AS MATERIALIZED (
        SELECT * FROM scoped WHERE lifecycle='OPEN'
      ), tasks AS MATERIALIZED (
        SELECT f.id, f.lead_id, f.due_at, f.priority, l.contact_id, l.campaign_id,
          COALESCE(ca.follow_up_timezone,b.timezone) AS timezone
        FROM scoped l JOIN follow_up f ON f.lead_id=l.id
        JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,${actor.organizationId})
        JOIN branch b ON (b.id,b.organization_id)=(l.branch_id,${actor.organizationId})
        WHERE f.status='OPEN' AND (${!personal} OR f.owner_user_id=${actor.id})
      ), conversations AS MATERIALIZED (
        SELECT cv.id, cv.lead_id, cv.started_at,
          (${requiresStaffHandoff(tx)}) AS handoff,
          (${awaitingStaffReply(tx,actor)}) AS needs_reply
        FROM open_leads l JOIN operational_conversation cv ON cv.lead_id=l.id
        WHERE cv.state<>'CLOSED'
      ), pending AS MATERIALIZED (
        SELECT l.id FROM open_leads l WHERE ${pendingPaymentLead(tx,actor,paymentMode)}
      ), recent AS (
        SELECT l.id,l.updated_at AS "updatedAt",c.name AS "contactName",ca.name AS "campaignName"
        FROM (SELECT * FROM open_leads ORDER BY updated_at DESC,id DESC LIMIT ${previewSize}) l
        JOIN campaign ca ON ca.id=l.campaign_id LEFT JOIN contact c ON c.id=l.contact_id
      ), next_tasks AS (
        SELECT t.id,t.lead_id AS "leadId",t.due_at AS "dueAt",t.priority,c.name AS "contactName",ca.name AS "campaignName"
        FROM (SELECT * FROM tasks ORDER BY due_at,id LIMIT ${previewSize}) t
        JOIN campaign ca ON ca.id=t.campaign_id LEFT JOIN contact c ON c.id=t.contact_id
      ), needs_human AS (
        SELECT l.id,l.updated_at AS "updatedAt",c.name AS "contactName",ca.name AS "campaignName",
          bool_or(cv.handoff) AS handoff,coalesce(bool_or(cv.needs_reply),false) AS "needsReply",
          min(${customerWaitingSince(tx)}) AS "waitingSince"
        FROM conversations cv JOIN open_leads l ON l.id=cv.lead_id
        JOIN campaign ca ON ca.id=l.campaign_id LEFT JOIN contact c ON c.id=l.contact_id
        WHERE cv.handoff OR cv.needs_reply GROUP BY l.id,l.updated_at,c.name,ca.name
        ORDER BY "waitingSince",l.id LIMIT ${previewSize}
      ), inbound_review AS MATERIALIZED (
        SELECT ic.id AS "connectionId",ic.name,count(*)::text AS waiting,min(e.received_at) AS "waitingSince"
        FROM integration_connection ic JOIN integration_event e ON e.connection_id=ic.id
        WHERE ${!personal} AND ic.organization_id=${actor.organizationId} AND ic.kind='MESSAGING' AND ic.provider='META_WHATSAPP_CLOUD'
          AND (${organizationWide} OR ic.branch_id=${actor.branchId}) AND ${awaitingInboundReview(tx,actor)}
        GROUP BY ic.id,ic.name
      ), workload AS (
        SELECT u.id,u.name,count(l.id)::text AS "openLeads"
        FROM open_leads l JOIN user_account u ON (u.id,u.organization_id,u.branch_id)=(l.assigned_agent_id,${actor.organizationId},l.branch_id)
        WHERE ${!personal} AND u.role='AGENT' GROUP BY u.id,u.name ORDER BY count(l.id) DESC,u.id LIMIT ${previewSize}
      ), branch_groups AS (
        SELECT b.id,b.name,count(l.id)::text AS leads FROM scoped l JOIN branch b ON b.id=l.branch_id
        WHERE ${organizationWide} GROUP BY b.id,b.name ORDER BY count(l.id) DESC,b.id LIMIT ${previewSize}
      )
      SELECT day.now AS "asOf",day.start AS "todayFrom",day.timezone,
        jsonb_build_object(
          'total',(SELECT count(*)::text FROM scoped),
          'active',(SELECT count(*)::text FROM open_leads),
          'newToday',(SELECT count(*)::text FROM scoped l WHERE CASE WHEN ${personal} THEN l.lifecycle='OPEN' AND EXISTS (
            SELECT 1 FROM assignment_history a WHERE a.lead_id=l.id AND a.new_agent_id=${actor.id}
              AND a.created_at>=day.start AND a.created_at<=day.now
          ) ELSE l.created_at>=day.start AND l.created_at<=day.now END),
          'unassigned',(SELECT count(*)::text FROM open_leads WHERE assigned_agent_id IS NULL),
          'handoffs',(SELECT count(DISTINCT lead_id)::text FROM conversations WHERE handoff),
          'awaitingReply',(SELECT count(DISTINCT lead_id)::text FROM conversations WHERE needs_reply),
          'dueToday',(SELECT count(*)::text FROM tasks WHERE due_at>=day.now AND
            (due_at AT TIME ZONE tasks.timezone)::date=(day.now AT TIME ZONE tasks.timezone)::date),
          'overdue',(SELECT count(*)::text FROM tasks WHERE due_at<day.now),
          'pendingPayment',(SELECT count(*)::text FROM pending),
          'confirmedPayments',(SELECT count(*)::text FROM reported_payments WHERE state='CONFIRMED'),
          'enrollments',(SELECT count(enrolled_at)::text FROM reported_payments),
          'monthlyEnrollments',(SELECT count(*)::text FROM reported_payments WHERE state='CONFIRMED' AND
            (enrolled_at AT TIME ZONE day.timezone)::date BETWEEN date_trunc('month',day.now AT TIME ZONE day.timezone)::date AND (day.now AT TIME ZONE day.timezone)::date),
          'monthlyConfirmedPayments',(SELECT count(*)::text FROM reported_payments WHERE state='CONFIRMED' AND
            (confirmed_at AT TIME ZONE day.timezone)::date BETWEEN date_trunc('month',day.now AT TIME ZONE day.timezone)::date AND (day.now AT TIME ZONE day.timezone)::date),
          'integrationAlerts',CASE WHEN ${!personal} THEN (SELECT count(*)::text FROM integration_connection
            WHERE organization_id=${actor.organizationId} AND (${organizationWide} OR branch_id=${actor.branchId})
              AND ${connectionNeedsAttention(tx)}) END
        ) AS counts,
        coalesce((SELECT jsonb_agg(recent ORDER BY "updatedAt" DESC,id DESC) FROM recent),'[]') AS recent,
        coalesce((SELECT jsonb_agg(needs_human ORDER BY "waitingSince",id) FROM needs_human),'[]') AS "needsHuman",
        coalesce((SELECT jsonb_agg(inbound_review ORDER BY "waitingSince","connectionId") FROM inbound_review),'[]') AS "inboundReview",
        coalesce((SELECT jsonb_agg(next_tasks ORDER BY "dueAt",id) FROM next_tasks),'[]') AS "nextTasks",
        coalesce((SELECT jsonb_agg(workload ORDER BY "openLeads"::bigint DESC,id) FROM workload),'[]') AS workload,
        coalesce((SELECT jsonb_agg(branch_groups ORDER BY leads::bigint DESC,id) FROM branch_groups),'[]') AS branches
      FROM day`;
      // Bank evidence that confirmed nothing, counted exactly as the review page counts it.
      const [bank] = personal ? [] : await tx`SELECT count(*)::text AS waiting,min(recorded_at) AS "waitingSince"
        FROM ${bankEvidence(tx, actor, { branchId: actor.branchId, mode: paymentMode })} x WHERE reviewed_at IS NULL`;
      const requestReview = personal ? [] : await requestReviews(tx as unknown as Database, actor, previewSize);
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'DASHBOARD_ACCESS_REVOKED');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${actor.branchId},${actor.id},'DASHBOARD_READ','USER',${actor.id},${tx.json({paymentMode})})`;
      return { ...snapshot, bankReview: bank && bank.waiting !== '0' ? bank : null, requestReview, paymentMode };
    });
  });
}
