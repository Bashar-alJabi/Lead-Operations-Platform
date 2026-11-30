import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { leadPredicate, prepareLeadFilter } from '../lead-query.js';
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
    const paymentMode = request.query.paymentMode ?? 'LIVE';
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
      ), open_leads AS MATERIALIZED (
        SELECT * FROM scoped WHERE lifecycle='OPEN'
      ), tasks AS MATERIALIZED (
        SELECT f.id, f.lead_id, f.due_at, f.priority, l.contact_id, l.campaign_id
        FROM open_leads l JOIN follow_up f ON f.lead_id=l.id
        WHERE f.status='OPEN' AND (${!personal} OR f.owner_user_id=${actor.id})
      ), conversations AS MATERIALIZED (
        SELECT cv.id, cv.lead_id,
          cv.state='AI_HANDOFF_REQUIRED' OR EXISTS(SELECT 1 FROM current_ai_handoff_reception r WHERE r.conversation_id=cv.id) AS handoff,
          CASE WHEN cv.state='HUMAN_ACTIVE' AND (${!personal} OR cv.controller_user_id=${actor.id}) THEN (
            SELECT max(m.received_at) FROM conversation_message m WHERE m.conversation_id=cv.id AND m.direction='INBOUND'
          ) > COALESCE((SELECT max(m.sent_at) FROM conversation_message m WHERE m.conversation_id=cv.id
            AND m.direction='OUTBOUND' AND m.author_type='HUMAN' AND m.sent_at IS NOT NULL), '-infinity'::timestamptz)
          ELSE false END AS needs_reply
        FROM open_leads l JOIN operational_conversation cv ON cv.lead_id=l.id
        WHERE cv.state<>'CLOSED'
      ), pending AS MATERIALIZED (
        SELECT l.id FROM open_leads l CROSS JOIN day WHERE EXISTS (
          SELECT 1 FROM payment_link_intent i JOIN payment_dispatch d ON d.intent_id=i.id
          LEFT JOIN payment_checkout_ack a ON a.intent_id=i.id LEFT JOIN payment_record p ON p.intent_id=i.id
          WHERE i.lead_id=l.id AND i.organization_id=${actor.organizationId} AND i.mode=${paymentMode}
            AND (p.state='PENDING' OR p.id IS NULL AND d.state='ACCEPTED' AND a.expires_at>day.now)
        ) OR EXISTS (
          SELECT 1 FROM bank_transfer_request br LEFT JOIN payment_record p ON p.bank_request_id=br.id
          WHERE br.lead_id=l.id AND br.organization_id=${actor.organizationId} AND br.mode=${paymentMode}
            AND (p.id IS NULL OR p.state='PENDING')
        )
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
          bool_or(cv.handoff) AS handoff,coalesce(bool_or(cv.needs_reply),false) AS "needsReply"
        FROM conversations cv JOIN open_leads l ON l.id=cv.lead_id
        JOIN campaign ca ON ca.id=l.campaign_id LEFT JOIN contact c ON c.id=l.contact_id
        WHERE cv.handoff OR cv.needs_reply GROUP BY l.id,l.updated_at,c.name,ca.name
        ORDER BY l.updated_at DESC,l.id DESC LIMIT ${previewSize}
      ), workload AS (
        SELECT u.id,u.name,count(l.id)::text AS "openLeads"
        FROM open_leads l JOIN user_account u ON (u.id,u.organization_id,u.branch_id)=(l.assigned_agent_id,${actor.organizationId},l.branch_id)
        WHERE ${!personal} AND u.role='AGENT' GROUP BY u.id,u.name ORDER BY count(l.id) DESC,u.id LIMIT ${previewSize}
      ), branch_groups AS (
        SELECT b.id,b.name,count(l.id)::text AS leads FROM scoped l JOIN branch b ON b.id=l.branch_id
        WHERE ${organizationWide} GROUP BY b.id,b.name ORDER BY count(l.id) DESC,b.id LIMIT ${previewSize}
      )
      SELECT day.now AS "asOf",day.timezone,
        jsonb_build_object(
          'total',(SELECT count(*)::text FROM scoped),
          'active',(SELECT count(*)::text FROM open_leads),
          'newToday',(SELECT count(*)::text FROM scoped l WHERE CASE WHEN ${personal} THEN l.lifecycle='OPEN' AND EXISTS (
            SELECT 1 FROM assignment_history a WHERE a.lead_id=l.id AND a.new_agent_id=${actor.id}
              AND a.created_at>=day.start AND a.created_at<=day.now
          ) ELSE l.created_at>=day.start AND l.created_at<=day.now END),
          'unassigned',(SELECT count(*)::text FROM open_leads WHERE assigned_agent_id IS NULL),
          'handoffs',(SELECT count(*)::text FROM conversations WHERE handoff),
          'awaitingReply',(SELECT count(*)::text FROM conversations WHERE needs_reply),
          'dueToday',(SELECT count(*)::text FROM tasks WHERE due_at>=day.now AND due_at<day.tomorrow),
          'overdue',(SELECT count(*)::text FROM tasks WHERE due_at<day.now),
          'pendingPayment',(SELECT count(*)::text FROM pending),
          'confirmedPayments',(SELECT count(*)::text FROM scoped l JOIN analytics_payment_fact p ON p.lead_id=l.id
            WHERE p.organization_id=${actor.organizationId} AND p.mode=${paymentMode} AND p.state='CONFIRMED'),
          'enrollments',(SELECT count(*)::text FROM scoped l JOIN enrollment e ON e.lead_id=l.id
            JOIN analytics_payment_fact p ON p.id=e.payment_id AND p.lead_id=l.id
            WHERE p.organization_id=${actor.organizationId} AND p.mode=${paymentMode} AND p.state='CONFIRMED'),
          'integrationAlerts',CASE WHEN ${!personal} THEN (SELECT count(*)::text FROM integration_connection ic
            WHERE ic.organization_id=${actor.organizationId} AND (${organizationWide} OR ic.branch_id=${actor.branchId})
              AND ic.status IN ('ERROR','WARNING','AUTH_EXPIRED','DISCONNECTED')) END
        ) AS counts,
        coalesce((SELECT jsonb_agg(recent ORDER BY "updatedAt" DESC,id DESC) FROM recent),'[]') AS recent,
        coalesce((SELECT jsonb_agg(needs_human ORDER BY "updatedAt" DESC,id DESC) FROM needs_human),'[]') AS "needsHuman",
        coalesce((SELECT jsonb_agg(next_tasks ORDER BY "dueAt",id) FROM next_tasks),'[]') AS "nextTasks",
        coalesce((SELECT jsonb_agg(workload ORDER BY "openLeads"::bigint DESC,id) FROM workload),'[]') AS workload,
        coalesce((SELECT jsonb_agg(branch_groups ORDER BY leads::bigint DESC,id) FROM branch_groups),'[]') AS branches
      FROM day`;
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'DASHBOARD_ACCESS_REVOKED');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${actor.branchId},${actor.id},'DASHBOARD_READ','USER',${actor.id},${tx.json({paymentMode})})`;
      return { ...snapshot, paymentMode };
    });
  });
}
