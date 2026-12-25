import type {FastifyInstance,FastifyRequest} from 'fastify';
import type postgres from 'postgres';
import type {Database} from '../db.js';
import {HttpError,principalFromRequest,type Principal} from '../security.js';
import {currentPaymentSession} from '../payments/access.js';
import {leadPredicate,operationalFilterProperties,prepareLeadFilter,type LeadFilter} from '../lead-query.js';
import {analyticsConversion,analyticsCtes,analyticsMetrics,analyticsMetricPredicate,modeSpecificAnalyticsMetrics,type AnalyticsMetric} from '../analytics.js';
import {decodeCursor,encodeCursor,timestampPage} from '../pagination.js';
import {financialCohortScope,financialModes,reportingPayments,type FinancialMode} from '../financial-reporting.js';
import {financialReportMode} from '../payments/visibility.js';
import {achievementCtes,achievementMetrics,achievementSummary,calendarDates,reportingPeriods,resolveAnalyticsPeriod,
 type AchievementMetric,type ReportingPeriod} from '../achievement-analytics.js';

type CohortFilter=LeadFilter&{calendarPeriod?:ReportingPeriod;startDate?:string;endDate?:string};
type AchievementFilter=Omit<LeadFilter,'from'|'to'>&{period?:ReportingPeriod;from?:string;to?:string};
const calendarDate={type:'string',format:'date'} as const;
const cohortProperties={...operationalFilterProperties,calendarPeriod:{enum:reportingPeriods},startDate:calendarDate,endDate:calendarDate} as const;
const querySchema={type:'object',additionalProperties:false,properties:cohortProperties} as const;
const achievementProperties={...operationalFilterProperties,period:{enum:reportingPeriods},from:calendarDate,to:calendarDate} as const;
const achievementSchema={type:'object',additionalProperties:false,properties:achievementProperties} as const;
const recordPageProperties={limit:{type:'integer',minimum:1,maximum:50},cursor:{type:'string',maxLength:256}} as const;
function financialModeAnalytics(tx:postgres.TransactionSql,mode:FinancialMode){
 const suffix=mode.toLowerCase();
 return tx`jsonb_build_object('mode',${mode}::text,
   'paid',(count(*) FILTER(WHERE ${tx('paid_'+suffix)}))::text,
   'enrolled',(count(*) FILTER(WHERE ${tx('enrolled_'+suffix)}))::text,
   'conversion',${analyticsConversion(tx,mode)},
   'enrollmentRecords',(SELECT count(enrolled_at)::text FROM reported_payments p WHERE p.mode=${mode}))`;
}
async function access(tx:postgres.TransactionSql,actor:Principal,{calendarPeriod,startDate,endDate,...q}:CohortFilter,request:FastifyRequest){
 await tx`SET LOCAL statement_timeout='8s'`;await tx`SET LOCAL lock_timeout='750ms'`;
 if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'ANALYTICS_ACCESS_REVOKED');
 const normalized={...q,paymentMode:financialReportMode(actor,q.paymentMode??'LIVE')},field=await prepareLeadFilter(tx,actor,normalized);
 if(calendarPeriod ? q.from||q.to : startDate||endDate)throw new HttpError(400,'INVALID_DATE_RANGE');
 const period=calendarPeriod?await resolveAnalyticsPeriod(tx,actor,normalized,calendarPeriod,startDate,endDate):null;
 return {q:period?{...normalized,from:period.startAt,to:period.endInclusiveAt}:normalized,field,period};
}
async function audited(tx:postgres.TransactionSql,actor:Principal,request:FastifyRequest,kind:string){
 if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'ANALYTICS_ACCESS_REVOKED');
 await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(${actor.organizationId},${actor.branchId},${actor.id},'ANALYTICS_READ','USER',${actor.id},${tx.json({kind})})`;
}
export function registerAnalyticsRoutes(app:FastifyInstance,db:Database){
 app.get<{Querystring:AchievementFilter}>('/api/analytics/achievements',{schema:{querystring:achievementSchema}},async(request,reply)=>{
  const actor=await principalFromRequest(request,db);
  reply.header('Cache-Control','private, no-store');
  return db.begin(async tx=>{
   const {period:requested,from,to,...filters}=request.query;
   const {q,field}=await access(tx,actor,filters,request);
   const period=await resolveAnalyticsPeriod(tx,actor,q,requested??(from||to?'CUSTOM':'MONTH'),from,to);
   const modes=q.paymentMode==='ALL'?financialModes:[q.paymentMode];
   const summary=(await tx`${achievementCtes(tx,actor,q,field,period)} ${achievementSummary(tx,period,modes)}`)[0]!;
   await audited(tx,actor,request,'ACHIEVEMENTS');
   return {...summary,basis:'ACHIEVEMENT_DATE',paymentMode:q.paymentMode,timezone:period.timezone,period:calendarDates(period)};
  });
 });
 app.get<{Querystring:AchievementFilter&{metric:AchievementMetric;financialMetricMode?:FinancialMode;currency?:string;limit?:number;cursor?:string}}>(
  '/api/analytics/achievement-records',{schema:{querystring:{...achievementSchema,required:['metric'],properties:{
   ...achievementProperties,...recordPageProperties,metric:{enum:achievementMetrics},financialMetricMode:{enum:financialModes},
   currency:{type:'string',pattern:'^[A-Z]{3}$'},
  }}}},async(request,reply)=>{
   const actor=await principalFromRequest(request,db);
   const {period:requested,from,to,metric,financialMetricMode,currency,limit=20,cursor:requestedCursor,...filters}=request.query;
   const cursor=decodeCursor(requestedCursor);
   reply.header('Cache-Control','private, no-store');
   return db.begin(async tx=>{
    const {q,field}=await access(tx,actor,filters,request);
    const financial=metric!=='COMPLETED_FOLLOW_UPS';
    const mode=q.paymentMode==='ALL'?financialMetricMode:q.paymentMode;
    if(financial&&!mode)throw new HttpError(400,'ANALYTICS_METRIC_MODE_REQUIRED');
    if(!financial&&currency)throw new HttpError(400,'ANALYTICS_METRIC_CURRENCY_INVALID');
    const period=await resolveAnalyticsPeriod(tx,actor,q,requested??(from||to?'CUSTOM':'MONTH'),from,to);
    const rows=await tx`${achievementCtes(tx,actor,financial&&mode?{...q,paymentMode:mode}:q,field,period,metric)}
     SELECT e.id,e.lead_id,e.metric,e.mode,e.currency,e.amount::text,e.provider,e.archived, e.author_id,
      to_char(e.event_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS event_at,e.event_at::text AS cursor_at,
      b.name AS branch_name,ca.name AS campaign_name,c.name AS contact_name,u.name AS author_name
     FROM events e JOIN lead l ON l.id=e.lead_id JOIN branch b ON b.id=e.branch_id
     JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(e.campaign_id,e.branch_id,b.organization_id)
     LEFT JOIN contact c ON c.id=l.contact_id AND NOT e.archived
     LEFT JOIN user_account u ON (u.id,u.organization_id)=(e.author_id,l.organization_id)
     WHERE (${currency??null}::text IS NULL OR e.currency=${currency??null})
       AND (${cursor?.timestamp??null}::text::timestamptz IS NULL
         OR (e.event_at,e.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
     ORDER BY e.event_at DESC,e.id DESC LIMIT ${limit+1}`;
    await audited(tx,actor,request,'ACHIEVEMENT_RECORDS');
    return {...timestampPage(rows,limit),metric,paymentMode:financial?mode:null,timezone:period.timezone,period:calendarDates(period)};
   });
 });
 app.get<{Querystring:CohortFilter}>('/api/analytics/overview',{schema:{querystring:querySchema}},async request=>{
  const actor=await principalFromRequest(request,db);return db.begin(async tx=>{
   const {q,field,period}=await access(tx,actor,request.query,request);
   const row=(await tx`${analyticsCtes(tx,actor,q,field,true)}, reported_payments AS MATERIALIZED (
    ${reportingPayments(tx,actor,q,'reporting_scope')}
   ) SELECT statement_timestamp() AS as_of,
    jsonb_build_object('total',count(*)::text,'open',(count(*) FILTER(WHERE lifecycle='OPEN'))::text,'closed',(count(*) FILTER(WHERE lifecycle='CLOSED'))::text,
     'archived',(count(*) FILTER(WHERE lifecycle='ARCHIVED'))::text,'unassigned',(count(*) FILTER(WHERE assigned_agent_id IS NULL))::text,
     'attention',(count(*) FILTER(WHERE attention))::text,'noFollowUp',(count(*) FILTER(WHERE open_tasks=0))::text,'overdueFollowUp',(count(*) FILTER(WHERE overdue_tasks>0))::text,
     'paid',CASE WHEN ${q.paymentMode}<>'ALL' THEN (count(*) FILTER(WHERE paid))::text END,
     'enrolled',CASE WHEN ${q.paymentMode}<>'ALL' THEN (count(*) FILTER(WHERE enrolled))::text END,
     'aiAnswered',(count(*) FILTER(WHERE ai_answered))::text,'humanAnswered',(count(*) FILTER(WHERE human_answered))::text,
     'qualificationComplete',(count(*) FILTER(WHERE qualification_complete IS TRUE))::text,
     'qualificationIncomplete',(count(*) FILTER(WHERE qualification_complete IS FALSE))::text) AS leads,
    jsonb_build_object('platformContacted',(count(*) FILTER(WHERE first_platform IS NOT NULL))::text,'aiContacted',(count(*) FILTER(WHERE first_ai IS NOT NULL))::text,
     'humanContacted',(count(*) FILTER(WHERE first_human IS NOT NULL))::text,'customerResponded',(count(*) FILTER(WHERE first_customer_response IS NOT NULL))::text,
     'aiAttempts',coalesce(sum(ai_attempts),0)::text,'humanAttempts',coalesce(sum(human_attempts),0)::text,
     'aiResponseSamples',count(ai_response_seconds)::text,'humanResponseSamples',count(human_response_seconds)::text,
     'aiResponseSeconds',round(avg(ai_response_seconds),3)::text,'humanResponseSeconds',round(avg(human_response_seconds),3)::text,
     'staffResponseSamples',(SELECT count(*) FROM staff_first)::text,'staffResponseSeconds',(SELECT round(avg(seconds),3) FROM staff_first)::text) AS communication,
    jsonb_build_object('open',coalesce(sum(open_tasks),0)::text,'overdue',coalesce(sum(overdue_tasks),0)::text,'upcoming',coalesce(sum(upcoming_tasks),0)::text,
     'completed',coalesce(sum(completed_tasks),0)::text,'cancelled',coalesce(sum(cancelled_tasks),0)::text,'human',coalesce(sum(human_tasks),0)::text,'automation',coalesce(sum(automation_tasks),0)::text) AS follow_ups,
    CASE WHEN ${q.paymentMode}='ALL' THEN ${analyticsConversion(tx)} || '{"converted":null,"rate":null}'::jsonb
      ELSE ${analyticsConversion(tx)} END AS conversion,
    CASE WHEN ${q.paymentMode}='ALL' THEN ${analyticsConversion(tx,'FIELD')} END AS field_conversion,
    coalesce((SELECT jsonb_agg(jsonb_build_object('currency',currency,'mode',mode,'amount',amount,'payments',n) ORDER BY currency,mode)
     FROM(SELECT currency,mode,sum(amount)::text AS amount,count(*)::text AS n FROM reported_payments WHERE state='CONFIRMED' GROUP BY currency,mode) r),'[]'::jsonb) AS revenue,
    coalesce((SELECT jsonb_agg(jsonb_build_object('mode',mode,'state',state,'count',n) ORDER BY mode,state)
      FROM(SELECT mode,state,count(*)::text AS n FROM reported_payments GROUP BY mode,state) p),'[]'::jsonb) AS payments,
    CASE WHEN ${q.paymentMode}<>'ALL' THEN (SELECT count(enrolled_at)::text FROM reported_payments) END AS enrollment_records,
    CASE WHEN ${q.paymentMode}='ALL' THEN jsonb_build_array(${financialModeAnalytics(tx,'LIVE')},${financialModeAnalytics(tx,'TEST')}) END AS financial_by_mode,
    coalesce((SELECT jsonb_agg(jsonb_build_object('state',state,'controller',controller_type,'count',n) ORDER BY state,controller_type)
     FROM(SELECT state,controller_type,count(*)::text AS n FROM cvs GROUP BY state,controller_type) c),'[]'::jsonb) AS conversations FROM facts`)[0]!;
   await audited(tx,actor,request,'OVERVIEW');return {...row,basis:'CURRENT_LEAD_CREATED_COHORT',paymentMode:q.paymentMode,
    ...(period?{timezone:period.timezone,period:calendarDates(period)}:{}),
    humanAuthorId:actor.role==='AGENT'?actor.id:q.assignedAgentId??null,from:q.from??null,to:q.to??null};
  });
 });
 app.get<{Querystring:CohortFilter&{limit?:number;cursor?:string}}>('/api/analytics/financial-records',{schema:{querystring:{
  ...querySchema,properties:{...cohortProperties,...recordPageProperties},
 }}},async(request,reply)=>{
  const actor=await principalFromRequest(request,db),cursor=decodeCursor(request.query.cursor),limit=request.query.limit??20;
  reply.header('Cache-Control','private, no-store');
  return db.begin(async tx=>{
   const {q,field}=await access(tx,actor,request.query,request);
   const rows=await tx`WITH reporting_scope AS MATERIALIZED (
    SELECT l.id,l.branch_id,l.campaign_id FROM lead l LEFT JOIN contact c ON c.id=l.contact_id WHERE ${leadPredicate(tx,actor,financialCohortScope(q),field)}
   ), reported_payments AS (${reportingPayments(tx,actor,q,'reporting_scope')})
   SELECT p.id,p.lead_id,p.provider,p.state,p.mode,p.currency,p.amount::text,p.confirmed_at,p.created_at,
    p.created_at::text AS cursor_at,p.archived,b.name AS branch_name,c.name AS campaign_name,p.enrolled_at
   FROM reported_payments p JOIN branch b ON b.id=p.branch_id AND b.organization_id=p.organization_id
   JOIN campaign c ON (c.id,c.branch_id,c.organization_id)=(p.campaign_id,p.branch_id,p.organization_id)
   WHERE (${cursor?.timestamp??null}::text::timestamptz IS NULL
    OR (p.created_at,p.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
   ORDER BY p.created_at DESC,p.id DESC LIMIT ${limit+1}`;
   await audited(tx,actor,request,'FINANCIAL_RECORDS');
   const page=rows.slice(0,limit),last=page.at(-1);
   return {items:page.map(({cursor_at,...row})=>row),
    nextCursor:rows.length>limit&&last?encodeCursor({timestamp:last.cursor_at,id:last.id}):null};
  });
 });
 app.get<{Querystring:CohortFilter&{metric?:AnalyticsMetric;financialMetricMode?:FinancialMode;limit?:number;cursor?:string}}>('/api/analytics/leads',{schema:{querystring:{...querySchema,properties:{...cohortProperties,
  metric:{enum:analyticsMetrics},financialMetricMode:{enum:financialModes},...recordPageProperties}}}},async request=>{
  const actor=await principalFromRequest(request,db),metric=request.query.metric??'ALL',cursor=decodeCursor(request.query.cursor),limit=request.query.limit??20;
  return db.begin(async tx=>{
   const {q,field}=await access(tx,actor,request.query,request);
   const metricMode=q.paymentMode==='ALL' ? request.query.financialMetricMode : q.paymentMode;
   if(!metricMode&&metric!=='CONVERTED'&&modeSpecificAnalyticsMetrics.has(metric))throw new HttpError(400,'ANALYTICS_METRIC_MODE_REQUIRED');
   const includeQualification=metric==='QUALIFICATION_COMPLETE'||metric==='QUALIFICATION_INCOMPLETE';
   const rows=await tx`${analyticsCtes(tx,actor,q,field,includeQualification)}
    SELECT f.id,f.campaign_id,f.campaign_name,f.branch_name,f.lifecycle,f.created_at,f.created_at::text AS cursor_at,c.name AS contact_name,
     f.first_platform,f.first_ai,f.first_human,f.first_inbound,f.first_customer_response,f.ai_attempts::text,f.human_attempts::text,f.ai_response_seconds::text,f.human_response_seconds::text,
     (SELECT s.seconds FROM staff_first s WHERE s.lead_id=f.id ORDER BY s.sent_at,s.author_user_id LIMIT 1)::text AS staff_response_seconds
    FROM facts f LEFT JOIN contact c ON c.id=f.contact_id WHERE ${analyticsMetricPredicate(tx,metric,metricMode,q.paymentMode==='ALL')} AND
     (${cursor?.timestamp??null}::text::timestamptz IS NULL OR (f.created_at,f.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
    ORDER BY f.created_at DESC,f.id DESC LIMIT ${limit+1}`;
   await audited(tx,actor,request,'LEADS');const items=rows.slice(0,limit),last=items.at(-1);
   return {items,metric,nextCursor:rows.length>limit&&last?encodeCursor({timestamp:last.cursor_at,id:last.id}):null};
  });
 });
 app.get<{Querystring:CohortFilter&{by?:'BRANCH'|'CAMPAIGN'|'SOURCE';after?:string;limit?:number}}>('/api/analytics/groups',{schema:{querystring:{...querySchema,properties:{...cohortProperties,
  by:{enum:['BRANCH','CAMPAIGN','SOURCE']},after:{type:'string',maxLength:100},limit:{type:'integer',minimum:1,maximum:50}}}}},async request=>{
  const actor=await principalFromRequest(request,db),by=request.query.by??'CAMPAIGN',limit=request.query.limit??20;
  return db.begin(async tx=>{
   const {q,field}=await access(tx,actor,request.query,request),id=tx.unsafe(by==='BRANCH'?'f.branch_id::text':by==='CAMPAIGN'?'f.campaign_id::text':'f.source_kind'),
    name=tx.unsafe(by==='BRANCH'?'f.branch_name':by==='CAMPAIGN'?'f.campaign_name':'f.source_kind');
   const rows=await tx`${analyticsCtes(tx,actor,q,field,by==='SOURCE')} SELECT ${id} AS id,max(${name}) AS name,count(*)::text AS leads,
    CASE WHEN ${q.paymentMode}<>'ALL' THEN (count(*) FILTER(WHERE converted))::text END AS converted,
    (count(*) FILTER(WHERE conversion_defined))::text AS configured_leads,
    CASE WHEN ${q.paymentMode}<>'ALL' THEN round(100.0*count(*) FILTER(WHERE converted)/nullif(count(*) FILTER(WHERE conversion_defined),0),2)::text END AS rate,
    CASE WHEN ${q.paymentMode}='ALL' THEN jsonb_build_array(
      jsonb_build_object('mode','LIVE','conversion',${analyticsConversion(tx,'LIVE')}),
      jsonb_build_object('mode','TEST','conversion',${analyticsConversion(tx,'TEST')})) END AS conversion_by_mode,
    CASE WHEN ${q.paymentMode}='ALL' THEN ${analyticsConversion(tx,'FIELD')} END AS field_conversion,
    CASE WHEN count(qualification_complete)>0 THEN (count(*) FILTER(WHERE qualification_complete IS TRUE))::text END AS qualification_complete,
    CASE WHEN count(qualification_complete)>0 THEN (count(*) FILTER(WHERE qualification_complete IS FALSE))::text END AS qualification_incomplete,
    ${by==='CAMPAIGN'?tx.unsafe('max(f.conversion_type)'):tx.unsafe('NULL::text')} AS definition,
    ${by==='CAMPAIGN'?tx.unsafe('max(f.campaign_version)'):tx.unsafe('NULL::integer')} AS definition_version
    FROM facts f WHERE (${request.query.after??null}::text IS NULL OR ${id}>${request.query.after??null}) GROUP BY ${id}
    ORDER BY ${id} LIMIT ${limit+1}`;
   await audited(tx,actor,request,'GROUPS');return {items:rows.slice(0,limit),by,nextAfter:rows.length>limit?rows[limit-1]!.id:null};
  });
 });
 app.get<{Querystring:CohortFilter&{after?:string;limit?:number}}>('/api/analytics/agents',{schema:{querystring:{...querySchema,properties:{...cohortProperties,
  after:{type:'string',format:'uuid'},limit:{type:'integer',minimum:1,maximum:50}}}}},async request=>{
  const actor=await principalFromRequest(request,db),limit=request.query.limit??20,humanActor=actor.role==='AGENT'?actor.id:request.query.assignedAgentId??null;
  return db.begin(async tx=>{
   const {q,field}=await access(tx,actor,request.query,request);const rows=await tx`${analyticsCtes(tx,actor,q,field)}, authors AS (
    SELECT m.author_user_id,m.lead_id,count(*) AS attempts
    FROM messages m JOIN facts f ON f.id=m.lead_id WHERE m.direction='OUTBOUND' AND m.author_type='HUMAN' AND m.sent_at IS NOT NULL AND m.author_user_id IS NOT NULL
     AND (${humanActor}::uuid IS NULL OR m.author_user_id=${humanActor}) GROUP BY m.author_user_id,m.lead_id)
    SELECT a.author_user_id AS id,u.name,count(*)::text AS contacted_leads,sum(a.attempts)::text AS human_attempts,
     count(s.seconds)::text AS response_samples,round(avg(s.seconds),3)::text AS response_seconds
    FROM authors a JOIN user_account u ON u.id=a.author_user_id AND u.organization_id=${actor.organizationId}
    LEFT JOIN staff_first s ON (s.author_user_id,s.lead_id)=(a.author_user_id,a.lead_id)
    WHERE (${request.query.after??null}::uuid IS NULL OR a.author_user_id>${request.query.after??null}::uuid)
    GROUP BY a.author_user_id,u.name ORDER BY a.author_user_id LIMIT ${limit+1}`;
   await audited(tx,actor,request,'HUMAN_AUTHORS');return {items:rows.slice(0,limit),nextAfter:rows.length>limit?rows[limit-1]!.id:null};
  });
 });
}
