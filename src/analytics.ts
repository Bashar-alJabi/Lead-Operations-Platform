import type postgres from 'postgres';
import { currentFinancialPayments, financialCohortScope, type FinancialMode } from './financial-reporting.js';
import type {Principal} from './security.js';
import {leadPredicate,type LeadFilter,type PreparedLeadFilter} from './lead-query.js';
import { staffResponseCtes } from './staff-response.js';

export const analyticsMetrics=['ALL','OPEN','CLOSED','ARCHIVED','ATTENTION','UNASSIGNED','NO_FOLLOW_UP','OVERDUE_FOLLOW_UP','PLATFORM_CONTACTED','AI_CONTACTED','HUMAN_CONTACTED','CUSTOMER_RESPONDED','NO_CUSTOMER_RESPONSE','PAID','ENROLLED','CONVERTED','AI_ANSWERED','HUMAN_ANSWERED','QUALIFICATION_COMPLETE','QUALIFICATION_INCOMPLETE'] as const;
export type AnalyticsMetric=typeof analyticsMetrics[number];
export const modeSpecificAnalyticsMetrics:ReadonlySet<AnalyticsMetric>=new Set(['PAID','ENROLLED','CONVERTED']);
export function analyticsMetricPredicate(tx:postgres.TransactionSql,metric:AnalyticsMetric,mode?:FinancialMode,split=false){
 if(split&&metric==='CONVERTED'){
  return mode ? tx`f.conversion_type IN ('PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED') AND f.${tx('converted_'+mode.toLowerCase())}`
    : tx`f.conversion_type='FIELD_VALUE' AND f.converted`;
 }
 if(mode&&modeSpecificAnalyticsMetrics.has(metric))return tx`f.${tx(metric.toLowerCase()+'_'+mode.toLowerCase())}`;
 const sql:Record<AnalyticsMetric,string>={ALL:'true',OPEN:"f.lifecycle='OPEN'",CLOSED:"f.lifecycle='CLOSED'",ARCHIVED:"f.lifecycle='ARCHIVED'",ATTENTION:'f.attention',UNASSIGNED:'f.assigned_agent_id IS NULL',
  NO_FOLLOW_UP:'f.open_tasks=0',OVERDUE_FOLLOW_UP:'f.overdue_tasks>0',PLATFORM_CONTACTED:'f.first_platform IS NOT NULL',AI_CONTACTED:'f.first_ai IS NOT NULL',HUMAN_CONTACTED:'f.first_human IS NOT NULL',
  CUSTOMER_RESPONDED:'f.first_customer_response IS NOT NULL',NO_CUSTOMER_RESPONSE:'f.first_platform IS NOT NULL AND f.first_customer_response IS NULL',
  PAID:'f.paid',ENROLLED:'f.enrolled',CONVERTED:'f.converted',AI_ANSWERED:'f.ai_answered',HUMAN_ANSWERED:'f.human_answered',
  QUALIFICATION_COMPLETE:'f.qualification_complete IS TRUE',QUALIFICATION_INCOMPLETE:'f.qualification_complete IS FALSE'};
 return tx.unsafe(sql[metric]);
}

export function analyticsConversion(tx:postgres.TransactionSql,scope?:FinancialMode|'FIELD'){
 const allowed=scope==='FIELD' ? tx`conversion_type='FIELD_VALUE'`
  : scope ? tx`conversion_type IN ('PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED')` : tx`true`;
 const converted=tx(scope&&scope!=='FIELD' ? 'converted_'+scope.toLowerCase() : 'converted');
 return tx`jsonb_build_object('configuredLeads',(count(*) FILTER(WHERE (${allowed}) AND conversion_defined))::text,
   'converted',(count(*) FILTER(WHERE (${allowed}) AND ${converted}))::text,
   'unconfiguredLeads',(count(*) FILTER(WHERE NOT conversion_defined))::text,
   'rate',round(100.0*count(*) FILTER(WHERE (${allowed}) AND ${converted})/nullif(count(*) FILTER(WHERE (${allowed}) AND conversion_defined),0),2)::text)`;
}

// All aggregates and drilldowns start with the same authorized Lead cohort. No message bodies,
// credentials, arbitrary formulas or LLM-generated facts are read here.
export function analyticsCtes(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter,field:PreparedLeadFilter,includeQualificationOutcome=false){
 const humanActor=actor.role==='AGENT'?actor.id:q.assignedAgentId??null,mode=q.paymentMode??'LIVE';
 return tx`WITH reporting_scope AS MATERIALIZED (
  SELECT l.id,l.organization_id,l.branch_id,l.campaign_id,l.contact_id,l.assigned_agent_id,l.lifecycle,l.source_kind,l.created_at,l.needs_attention_reason,
   ca.name AS campaign_name,ca.version AS campaign_version,ca.conversion_config->>'type' AS configured_conversion,b.name AS branch_name,b.active AS branch_active
  FROM lead l LEFT JOIN contact c ON c.id=l.contact_id JOIN campaign ca ON ca.id=l.campaign_id JOIN branch b ON b.id=l.branch_id
  WHERE ${leadPredicate(tx,actor,financialCohortScope(q),field)}
 ), payments AS MATERIALIZED (
  ${currentFinancialPayments(tx,actor,q,'reporting_scope')}
 ), payment_leads AS MATERIALIZED (
  SELECT lead_id, bool_or(state='CONFIRMED' AND mode='LIVE') AS paid_live, bool_or(state='CONFIRMED' AND mode='TEST') AS paid_test,
   bool_or(enrolled_at IS NOT NULL AND mode='LIVE') AS enrolled_live, bool_or(enrolled_at IS NOT NULL AND mode='TEST') AS enrolled_test
  FROM payments GROUP BY lead_id
 ), selected AS MATERIALIZED (
  SELECT s.* FROM reporting_scope s
  WHERE ${!q.payment&&!q.enrollment} OR EXISTS(SELECT 1 FROM payment_leads p WHERE p.lead_id=s.id)
    OR ${q.payment!=='CONFIRMED'&&q.enrollment!=='ENROLLED'} AND NOT EXISTS (
      SELECT 1 FROM analytics_payment_fact p WHERE (p.lead_id,p.organization_id)=(s.id,s.organization_id)
        AND (${mode}='ALL' OR p.mode=${mode})
    )
 ), cvs AS MATERIALIZED (SELECT cv.id,cv.lead_id,cv.state,cv.controller_type,cv.needs_attention_reason FROM operational_conversation cv JOIN selected s ON s.id=cv.lead_id),
 messages AS MATERIALIZED (SELECT cv.lead_id,m.conversation_id,m.ai_notice_action_id,m.id,m.direction,m.author_type,m.author_user_id,m.sent_at,m.received_at,m.delivery_state FROM cvs cv JOIN conversation_message m ON m.conversation_id=cv.id),
 first_contact AS (
  SELECT lead_id,min(sent_at) FILTER(WHERE direction='OUTBOUND') AS first_platform,min(sent_at) FILTER(WHERE direction='OUTBOUND' AND author_type='AI') AS first_ai,
   min(sent_at) FILTER(WHERE direction='OUTBOUND' AND author_type='HUMAN') AS first_human,min(received_at) FILTER(WHERE direction='INBOUND') AS first_inbound
  FROM messages GROUP BY lead_id
 ), communication AS (
  SELECT a.lead_id,a.first_platform,a.first_ai,a.first_human,a.first_inbound,
   min(m.received_at) FILTER(WHERE m.direction='INBOUND' AND m.received_at>=a.first_platform) AS first_customer_response,
   count(m.id) FILTER(WHERE m.direction='OUTBOUND' AND m.author_type='AI' AND m.sent_at IS NOT NULL) AS ai_attempts,
   count(m.id) FILTER(WHERE m.direction='OUTBOUND' AND m.author_type='HUMAN' AND m.sent_at IS NOT NULL AND (${humanActor}::uuid IS NULL OR m.author_user_id=${humanActor})) AS human_attempts,
   extract(epoch FROM min(m.sent_at) FILTER(WHERE m.direction='OUTBOUND' AND m.author_type='AI' AND m.sent_at>=a.first_inbound)-a.first_inbound) AS ai_response_seconds,
   -- The customer's whole wait, whoever ended it. A person's own speed is in staff_first below.
   extract(epoch FROM min(m.sent_at) FILTER(WHERE m.direction='OUTBOUND' AND m.author_type='HUMAN' AND m.sent_at>=a.first_inbound)-a.first_inbound) AS human_response_seconds
  FROM first_contact a JOIN messages m ON m.lead_id=a.lead_id GROUP BY a.lead_id,a.first_platform,a.first_ai,a.first_human,a.first_inbound
 ), ${staffResponseCtes(tx,tx`messages`)}, staff_first AS MATERIALIZED (
  SELECT DISTINCT ON(author_user_id,lead_id) author_user_id,lead_id,sent_at,seconds FROM staff_responses
   WHERE ${humanActor}::uuid IS NULL OR author_user_id=${humanActor} ORDER BY author_user_id,lead_id,sent_at,id
 ), tasks AS (
  SELECT f.lead_id,count(*) FILTER(WHERE status='OPEN') AS open_tasks,count(*) FILTER(WHERE status='OPEN' AND due_at<statement_timestamp()) AS overdue_tasks,
   count(*) FILTER(WHERE status='OPEN' AND due_at>=statement_timestamp()) AS upcoming_tasks,count(*) FILTER(WHERE status='COMPLETED') AS completed_tasks,
   count(*) FILTER(WHERE status='CANCELLED') AS cancelled_tasks,count(*) FILTER(WHERE kind='HUMAN') AS human_tasks,count(*) FILTER(WHERE kind='AUTOMATION') AS automation_tasks
  FROM follow_up f JOIN selected s ON s.id=f.lead_id GROUP BY f.lead_id
 ), conversion_fields AS MATERIALIZED (
  SELECT c.id AS campaign_id,f.id AS field_id,c.conversion_config->'value' AS expected
  FROM (SELECT DISTINCT campaign_id FROM selected WHERE configured_conversion='FIELD_VALUE') scope
   JOIN campaign c ON c.id=scope.campaign_id
   CROSS JOIN LATERAL campaign_conversion_field(c,c.conversion_config,${actor.role}) f
 ),
 qualification AS (
  SELECT a.lead_id,bool_or(a.source='AI') AS ai_answered,bool_or(a.source='HUMAN') AS human_answered FROM lead_qualification_answer a JOIN selected s ON s.id=a.lead_id AND s.campaign_id=a.campaign_id
   LEFT JOIN campaign_field cf ON cf.campaign_id=s.campaign_id AND cf.field_id=a.field_id LEFT JOIN field_definition fd ON fd.id=a.field_id
  WHERE a.field_id IS NULL OR cf.active AND fd.active AND fd.organization_id=s.organization_id AND (fd.branch_id IS NULL OR fd.branch_id=s.branch_id)
   AND (fd.campaign_id IS NULL OR fd.campaign_id=s.campaign_id) AND (${actor.role==='SUPER_ADMIN'} OR (cf.show_in_details OR cf.show_in_table)
    AND CASE WHEN ${actor.role==='MANAGER'} THEN cf.visible_to_manager ELSE cf.visible_to_agent END) GROUP BY a.lead_id
 ), visible_qualification_campaigns AS MATERIALIZED (
  SELECT cfg.campaign_id FROM (SELECT DISTINCT organization_id,branch_id,campaign_id FROM selected WHERE branch_active) scope
   JOIN ai_qualification_config cfg ON cfg.campaign_id=scope.campaign_id
  WHERE ${includeQualificationOutcome} AND cfg.definition->>'enabled'='true'
   AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(cfg.definition->'questions') question
    WHERE question->>'fieldId' IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
     WHERE cf.campaign_id=cfg.campaign_id AND fd.id=(question->>'fieldId')::uuid AND fd.organization_id=scope.organization_id
      AND (fd.branch_id IS NULL OR fd.branch_id=scope.branch_id) AND (fd.campaign_id IS NULL OR fd.campaign_id=scope.campaign_id)
      AND (${actor.role==='SUPER_ADMIN'} OR (cf.show_in_details OR cf.show_in_table)
       AND CASE WHEN ${actor.role==='MANAGER'} THEN cf.visible_to_manager ELSE cf.visible_to_agent END)
    )
   )
 ), mode_facts AS MATERIALIZED (
  SELECT s.*,c.first_platform,c.first_ai,c.first_human,c.first_inbound,c.first_customer_response,coalesce(c.ai_attempts,0) AS ai_attempts,coalesce(c.human_attempts,0) AS human_attempts,
   c.ai_response_seconds,c.human_response_seconds,coalesce(t.open_tasks,0) AS open_tasks,coalesce(t.overdue_tasks,0) AS overdue_tasks,
   coalesce(t.upcoming_tasks,0) AS upcoming_tasks,coalesce(t.completed_tasks,0) AS completed_tasks,coalesce(t.cancelled_tasks,0) AS cancelled_tasks,
   coalesce(t.human_tasks,0) AS human_tasks,coalesce(t.automation_tasks,0) AS automation_tasks,
   coalesce(p.paid_live,false) AS paid_live,coalesce(p.paid_test,false) AS paid_test,
   coalesce(p.enrolled_live,false) AS enrolled_live,coalesce(p.enrolled_test,false) AS enrolled_test,
   coalesce(q.ai_answered,false) AS ai_answered,coalesce(q.human_answered,false) AS human_answered,
   CASE WHEN s.branch_active AND qc.campaign_id IS NOT NULL
    THEN (ai_current_qualification_outcome(s.id)->>'complete')::boolean END AS qualification_complete,
   s.needs_attention_reason IS NOT NULL OR automation_review_pending(s.id,s.branch_id,s.campaign_id)
    OR EXISTS(SELECT 1 FROM cvs cv WHERE cv.lead_id=s.id AND cv.needs_attention_reason IS NOT NULL) AS attention,
   CASE WHEN d.field_id IS NOT NULL OR s.configured_conversion IN ('PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED')
    THEN s.configured_conversion END AS conversion_type,
   coalesce(CASE s.configured_conversion WHEN 'PAYMENT_CONFIRMED' THEN p.paid_live
    WHEN 'ENROLLMENT_CONFIRMED' THEN p.enrolled_live WHEN 'FIELD_VALUE' THEN fv.value=d.expected END,false) AS converted_live,
   coalesce(CASE s.configured_conversion WHEN 'PAYMENT_CONFIRMED' THEN p.paid_test
    WHEN 'ENROLLMENT_CONFIRMED' THEN p.enrolled_test WHEN 'FIELD_VALUE' THEN fv.value=d.expected END,false) AS converted_test,
   d.field_id IS NOT NULL OR coalesce(s.configured_conversion IN ('PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED'),false) AS conversion_defined
  FROM selected s LEFT JOIN communication c ON c.lead_id=s.id LEFT JOIN tasks t ON t.lead_id=s.id
   LEFT JOIN payment_leads p ON p.lead_id=s.id LEFT JOIN qualification q ON q.lead_id=s.id
   LEFT JOIN visible_qualification_campaigns qc ON qc.campaign_id=s.campaign_id
   LEFT JOIN conversion_fields d ON d.campaign_id=s.campaign_id
   LEFT JOIN lead_field_value fv ON fv.lead_id=s.id AND fv.field_id=d.field_id
 ), facts AS MATERIALIZED (
   SELECT *, CASE WHEN ${mode}='TEST' THEN paid_test ELSE paid_live END AS paid,
    CASE WHEN ${mode}='TEST' THEN enrolled_test ELSE enrolled_live END AS enrolled,
    CASE WHEN ${mode}='TEST' THEN converted_test ELSE converted_live END AS converted
   FROM mode_facts
 )`;
}
