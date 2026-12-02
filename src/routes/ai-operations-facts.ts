import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { findOperationsQuestion, isOperationsTopicQuestion, operationsQuestions } from '../ai/operations-questions.js';
import { operationsTopicQuestion } from '../ai/operations-topics.js';
import { analyzeOperationsTopics } from './ai-operations-topics.js';
import { readOperationsMissingData } from '../ai/operations-missing-data.js';
import { isOperationsMissingDataQuestion,missingDataQuestion } from '../ai/operations-missing-question.js';
import type { AIInferenceRegistry } from '../ai/inference-provider.js';
import type { AIRuntime } from '../ai/runtime-authorization.js';
import { analyticsCtes, analyticsMetricPredicate } from '../analytics.js';
import { operationalFilterProperties, prepareLeadFilter, type LeadFilter } from '../lead-query.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { HttpError, lockCurrentSession, principalFromRequest, requireBranch } from '../security.js';

type Input = Pick<LeadFilter,'branchId'|'campaignId'|'from'|'to'> & { question: string; cursor?: string; afterOwner?: string; leadId?:string };

export function registerAIOperationsFactsRoutes(app: FastifyInstance, db: Database, adapters?: AIInferenceRegistry, runtime:AIRuntime|null=null) {
  app.get('/api/ai/operations/questions', async (request,reply) => {
    await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return { items: [...operationsQuestions.map(({key,ar,en,fr})=>({key,ar,en,fr})),operationsTopicQuestion,missingDataQuestion] };
  });

  app.post<{ Body: Input }>('/api/ai/operations/facts',{ schema: { body: { type: 'object', additionalProperties: false,
    required: ['question'], properties: {
      question: { type: 'string', minLength: 3, maxLength: 240, pattern: '^[^\\x00-\\x1f\\x7f]+$' },
      branchId: operationalFilterProperties.branchId, campaignId: operationalFilterProperties.campaignId,
      from: operationalFilterProperties.from, to: operationalFilterProperties.to,
      cursor: { type: 'string', maxLength: 256 },
      afterOwner: { type: 'string', format: 'uuid' },
      leadId: { type: 'string', format: 'uuid' },
    } } } }, async (request,reply) => {
    const actor = await principalFromRequest(request,db), input = request.body;
    reply.header('Cache-Control','no-store');
    if(isOperationsMissingDataQuestion(input.question)) {
      if(!input.leadId)throw new HttpError(400,'OPERATIONS_LEAD_REQUIRED');
      if(input.from || input.to || input.cursor || input.afterOwner)throw new HttpError(400,'OPERATIONS_LEAD_FILTER_NOT_APPLICABLE');
      if(input.branchId)requireBranch(actor,input.branchId);
      return readOperationsMissingData(db,actor,request,{...input,leadId:input.leadId});
    }
    if(input.leadId)throw new HttpError(400,'OPERATIONS_LEAD_NOT_APPLICABLE');
    if (isOperationsTopicQuestion(input.question)) {
      if (input.cursor || input.afterOwner) throw new HttpError(400,'OPERATIONS_TOPIC_CURSOR_NOT_APPLICABLE');
      return analyzeOperationsTopics(db,actor,request,input,adapters,runtime);
    }
    const question = findOperationsQuestion(input.question);
    if (!question) throw new HttpError(422,'OPERATIONS_QUESTION_UNSUPPORTED');
    if (question.key==='CAMPAIGN_PERFORMANCE' && !input.campaignId) throw new HttpError(400,'OPERATIONS_CAMPAIGN_REQUIRED');
    if (question.today && (input.from || input.to)) throw new HttpError(400,'OPERATIONS_DATE_CONFLICT');
    const byOwner = question.key === 'OVERDUE_BY_AGENT';
    if (input.afterOwner && !byOwner) throw new HttpError(400,'OPERATIONS_OWNER_CURSOR_NOT_APPLICABLE');
    const cursor = decodeCursor(input.cursor), limit = 20;
    if (input.branchId) requireBranch(actor,input.branchId);

    return db.begin(async tx => {
      await tx`SET LOCAL statement_timeout='8s'`;
      await tx`SET LOCAL lock_timeout='750ms'`;
      if (!await lockCurrentSession(tx,actor,request)) throw new HttpError(403,'OPERATIONS_ACCESS_REVOKED');
      const branchId = input.branchId ?? actor.branchId;
      const [branch] = branchId ? await tx`SELECT timezone FROM branch WHERE id=${branchId} AND organization_id=${actor.organizationId}` : [];
      if (branchId && !branch) throw new HttpError(404,'BRANCH_NOT_FOUND');
      const timezone = branch?.timezone ?? 'UTC';
      const [period] = await tx`SELECT statement_timestamp() AS now,
        date_trunc('day',statement_timestamp() AT TIME ZONE ${timezone}) AT TIME ZONE ${timezone} AS day_start`;
      const q: LeadFilter = { branchId: branchId ?? undefined, campaignId: input.campaignId, paymentMode: 'LIVE',
        from: question.today ? period!.day_start.toISOString() : input.from, to: question.today ? period!.now.toISOString() : input.to };
      const field = await prepareLeadFilter(tx,actor,q);
      const [result] = await tx`${analyticsCtes(tx,actor,q,field)}, overdue_by_owner AS MATERIALIZED (
        SELECT task.lead_id, u.id AS owner_id, u.name AS owner_name
        FROM facts f JOIN follow_up task ON task.lead_id=f.id
        JOIN user_account u ON (u.id,u.organization_id,u.branch_id)=(task.owner_user_id,f.organization_id,f.branch_id)
        WHERE ${byOwner} AND f.lifecycle='OPEN' AND task.status='OPEN' AND task.due_at < statement_timestamp()
          AND u.role='AGENT' AND (${actor.role!=='AGENT'} OR u.id=${actor.id})
      ), matches AS MATERIALIZED (
        SELECT f.id,f.campaign_name,f.branch_name,f.contact_id,f.created_at FROM facts f
        WHERE CASE WHEN ${byOwner} THEN EXISTS (SELECT 1 FROM overdue_by_owner overdue WHERE overdue.lead_id=f.id)
          ELSE ${analyticsMetricPredicate(tx,question.metric)} END
      ), page AS (
        SELECT m.id,m.campaign_name,m.branch_name,c.name AS contact_name,m.created_at,m.created_at::text AS cursor_at
        FROM matches m LEFT JOIN contact c ON c.id=m.contact_id
        WHERE (${cursor?.timestamp??null}::text::timestamptz IS NULL OR (m.created_at,m.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
        ORDER BY m.created_at DESC,m.id DESC LIMIT ${limit+1}
      ), owner_page AS (
        SELECT owner_id AS id, max(owner_name) AS name, count(*)::text AS "overdueTasks"
        FROM overdue_by_owner WHERE (${input.afterOwner??null}::uuid IS NULL OR owner_id>${input.afterOwner??null})
        GROUP BY owner_id ORDER BY owner_id LIMIT ${limit+1}
      ) SELECT (SELECT count(*)::text FROM matches) AS count,
        COALESCE((SELECT jsonb_agg(page ORDER BY created_at DESC,id DESC) FROM page),'[]'::jsonb) AS items,
        COALESCE((SELECT jsonb_agg(owner_page ORDER BY id) FROM owner_page),'[]'::jsonb) AS owners,
        CASE WHEN ${question.key==='CAMPAIGN_PERFORMANCE'} THEN (
          SELECT jsonb_build_object('aiContacted',count(*) FILTER(WHERE f.first_ai IS NOT NULL)::text,
            'humanContacted',count(*) FILTER(WHERE f.first_human IS NOT NULL)::text,
            'customerResponded',count(*) FILTER(WHERE f.first_customer_response IS NOT NULL)::text,
            'converted',count(*) FILTER(WHERE f.converted)::text,'conversionConfigured',count(*) FILTER(WHERE f.conversion_defined)::text,
            'aiAttempts',coalesce(sum(f.ai_attempts),0)::text,'humanAttempts',coalesce(sum(f.human_attempts),0)::text)
          FROM facts f) END AS performance`;
      const items = result!.items.slice(0,limit), last = items.at(-1);
      const owners = result!.owners.slice(0,limit);
      if (!await lockCurrentSession(tx,actor,request)) throw new HttpError(403,'OPERATIONS_ACCESS_REVOKED');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${branchId},${actor.id},'AI_OPERATIONS_FACTS_READ','USER',${actor.id},
          ${tx.json({question:question.key,metric:question.metric,basis:'CURRENT_LEAD_CREATED_COHORT'})})`;
      return { key:question.key,metric:question.metric,source:'PLATFORM_ANALYTICS',count:result!.count,performance:result!.performance,
        from:q.from??null,to:q.to??null,timezone,asOf:period!.now,items,
        nextCursor:result!.items.length>limit && last ? encodeCursor({timestamp:last.cursor_at,id:last.id}) : null,
        owners,nextOwner:result!.owners.length>limit ? owners.at(-1)!.id : null };
    });
  });
}
