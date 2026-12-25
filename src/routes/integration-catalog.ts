import type {FastifyInstance} from 'fastify';
import type {Database} from '../db.js';
import {connectionPauseAfter} from '../messaging/send-outcome.js';
import {decodeCursor,encodeCursor} from '../pagination.js';
import {HttpError,lockCurrentSession,principalFromRequest,requireBranch,requireRole} from '../security.js';

type ListQuery={branchId?:string;kind?:string;alertsOnly?:boolean;cursor?:string;limit?:number};
type HistoryQuery={before?:string;limit?:number};
const kinds=['META','GENERIC_SOURCE','MESSAGING','PAYMENT','AI','GOOGLE','EMAIL'];
export const integrationAlertStatuses=['ERROR','WARNING','AUTH_EXPIRED','DISCONNECTED'] as const;
const limitSchema={type:'integer',minimum:1,maximum:50} as const;

export function registerIntegrationCatalogRoutes(app:FastifyInstance,db:Database){
 app.get<{Querystring:ListQuery}>('/api/integrations',{
  schema:{querystring:{type:'object',additionalProperties:false,properties:{
   branchId:{type:'string',format:'uuid'},kind:{type:'string',enum:kinds},alertsOnly:{type:'boolean'},
   cursor:{type:'string',maxLength:256},limit:limitSchema,
  }}},
 },async(request,reply)=>{
  const actor=await principalFromRequest(request,db);
  requireRole(actor,'SUPER_ADMIN','MANAGER');
  const {branchId,kind,alertsOnly,cursor:rawCursor,limit=25}=request.query;
  if(branchId)requireBranch(actor,branchId);
  const cursor=decodeCursor(rawCursor);
  reply.header('Cache-Control','no-store');
  return db.begin(async tx=>{
   if(!await lockCurrentSession(tx,actor,request))throw new HttpError(403,'INTEGRATION_ACCESS_REVOKED');
   const rows=await tx`WITH page AS MATERIALIZED (
    SELECT id,branch_id,kind,provider,name,status,created_at,updated_at,last_success_at,last_failure_at,last_error_code,
     status='CONNECTED' AND unknown_outcome_streak>=${connectionPauseAfter} AS paused
    FROM integration_connection
    WHERE organization_id=${actor.organizationId}
     AND (${actor.role==='SUPER_ADMIN'} OR branch_id=${actor.branchId})
     AND (${branchId??null}::uuid IS NULL OR branch_id=${branchId??null})
     AND (${kind??null}::text IS NULL OR kind=${kind??null})
     ${alertsOnly ? tx`AND (status IN ${tx(integrationAlertStatuses)}
      OR (status='CONNECTED' AND unknown_outcome_streak>=${connectionPauseAfter}))` : tx``}
     AND (${cursor?.timestamp??null}::text::timestamptz IS NULL OR (created_at,id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
    ORDER BY created_at DESC,id DESC LIMIT ${limit+1}
   )
   SELECT c.id,c.kind,c.provider,c.name,c.status,c.branch_id AS "branchId",b.name AS "branchName",
    CASE WHEN c.kind='EMAIL' AND EXISTS(SELECT 1 FROM identity_email_connection e
      WHERE e.organization_id=${actor.organizationId} AND e.connection_id=c.id)
     THEN 'IDENTITY_EMAIL' WHEN c.kind='PAYMENT' AND c.provider='BANK_TRANSFER' THEN 'BANK_TRANSFER'
     ELSE c.kind END AS workspace,
    CASE WHEN c.paused OR c.status='WARNING' THEN 'DEGRADED' WHEN c.status='CONNECTED' AND c.last_success_at IS NOT NULL THEN 'HEALTHY'
     WHEN c.status IN ('ERROR','AUTH_EXPIRED') THEN 'UNHEALTHY'
     ELSE 'UNKNOWN' END AS health,
    CASE c.status WHEN 'CONNECTED' THEN CASE WHEN c.paused THEN 'REVIEW' END WHEN 'DISABLED' THEN 'ENABLE' WHEN 'NOT_CONFIGURED' THEN 'CONFIGURE'
     WHEN 'AUTH_EXPIRED' THEN 'RECONNECT' WHEN 'DISCONNECTED' THEN 'RECONNECT' ELSE 'REVIEW' END AS "requiredAction",
    greatest(c.updated_at,c.last_success_at,c.last_failure_at) AS "lastActivityAt",
    CASE c.kind WHEN 'META' THEN (SELECT s.finished_at FROM source_resource_sync s
      WHERE s.connection_id=c.id AND s.state='SUCCEEDED' ORDER BY s.started_at DESC,s.id DESC LIMIT 1)
     WHEN 'MESSAGING' THEN (SELECT s.synced_at FROM messaging_template_catalog_sync s WHERE s.connection_id=c.id)
    END AS "lastSyncAt",
    CASE WHEN c.last_error_code ~ '^[A-Z][A-Z0-9_]{1,79}$' THEN c.last_error_code ELSE NULL END AS "lastErrorCode",
    c.created_at::text AS cursor_at
   FROM page c LEFT JOIN branch b ON b.id=c.branch_id AND b.organization_id=${actor.organizationId}
   ORDER BY c.created_at DESC,c.id DESC`;
   const selected=rows.slice(0,limit),last=selected.at(-1);
   return {items:selected.map(({cursor_at,...connection})=>connection),
    nextCursor:rows.length>limit&&last?encodeCursor({timestamp:last.cursor_at,id:last.id}):null};
  });
 });

 app.get<{Params:{id:string};Querystring:HistoryQuery}>('/api/integrations/:id/history',{
  schema:{
   params:{type:'object',additionalProperties:false,required:['id'],properties:{id:{type:'string',format:'uuid'}}},
   querystring:{type:'object',additionalProperties:false,properties:{before:{type:'string',pattern:'^[1-9][0-9]{0,18}$'},limit:limitSchema}},
  },
 },async(request,reply)=>{
  const actor=await principalFromRequest(request,db);
  requireRole(actor,'SUPER_ADMIN','MANAGER');
  const {id}=request.params,{before,limit=25}=request.query;
  if(before&&BigInt(before)>9223372036854775807n)throw new HttpError(400,'INVALID_CURSOR');
  reply.header('Cache-Control','no-store');
  return db.begin(async tx=>{
   if(!await lockCurrentSession(tx,actor,request))throw new HttpError(403,'INTEGRATION_ACCESS_REVOKED');
   const [connection]=await tx`SELECT id FROM integration_connection WHERE id=${id} AND organization_id=${actor.organizationId}
    AND (${actor.role==='SUPER_ADMIN'} OR branch_id=${actor.branchId}) FOR SHARE`;
   if(!connection)throw new HttpError(404,'INTEGRATION_NOT_FOUND');
   const rows=await tx`SELECT id::text AS id,action,created_at AS "createdAt" FROM audit_log
    WHERE organization_id=${actor.organizationId} AND target_id=${connection.id}
     AND target_type IN ('CONNECTION','AI_CONNECTION','GOOGLE_CONNECTION','EMAIL_CONNECTION','BANK_ACCOUNT','SOURCE_CONNECTION')
     AND (${actor.role==='SUPER_ADMIN'} OR branch_id=${actor.branchId})
     AND (${before??null}::bigint IS NULL OR id<${before??null}::bigint)
    ORDER BY audit_log.id DESC LIMIT ${limit+1}`;
   const items=rows.slice(0,limit);
   return {items,nextBefore:rows.length>limit?items.at(-1)!.id:null};
  });
 });
}
