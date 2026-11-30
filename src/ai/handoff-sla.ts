import type {Database} from '../db.js';

// No external I/O: transaction locks replace a lease. Rollback leaves the durable cursor unchanged.
export async function processOneHandoffSLATimer(db:Database):Promise<boolean>{
 return db.begin(async tx=>{
  const queue=(await tx`SELECT q.action_id FROM ai_handoff_sla_queue q JOIN ai_handoff_sla_timer t ON t.action_id=q.action_id
   WHERE q.failure_count<5 AND q.next_run_at<'infinity' AND q.next_run_at<=ai_handoff_sla_now() AND t.state NOT IN ('EXPIRED','CANCELLED')
   ORDER BY q.next_run_at,q.action_id FOR UPDATE OF q SKIP LOCKED LIMIT 1`)[0];
  if(!queue)return false;
  try{await tx.savepoint(async step=>{await step`UPDATE ai_handoff_sla_timer SET version=version+1 WHERE action_id=${queue.action_id}`;await step`SET CONSTRAINTS ai_handoff_sla_final_expiry IMMEDIATE`;});}
  catch{await tx`UPDATE ai_handoff_sla_queue SET version=version+1,operation='FAILURE' WHERE action_id=${queue.action_id}`;}
  return true;
 });
}

// One bounded startup sweep for pre-migration actual receipts. Never scan all waiting conversations every tick.
// New receipts are admitted atomically by the native trigger; unique action IDs make restart/concurrency safe.
export async function admitLegacyHandoffSLATimers(db:Database,cursor:string|null,limit=25){
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error('Invalid SLA admission batch');
 const sources=await db`SELECT o.action_id,o.source_kind,r.action_id IS NOT NULL AS has_reception FROM ai_handoff_waiting_origin o
  LEFT JOIN ai_handoff_reception_event r USING(action_id,source_kind)
  WHERE (${cursor}::uuid IS NULL OR o.action_id>${cursor}::uuid)
   AND (o.source_kind<>'AI_PROPOSAL' OR r.action_id IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM ai_handoff_sla_timer t WHERE t.action_id=r.action_id)
  ORDER BY o.action_id LIMIT ${limit}`;
 for(const source of sources)try{
  if(source.has_reception)await db`INSERT INTO ai_handoff_sla_timer(action_id) VALUES(${source.action_id}) ON CONFLICT(action_id) DO NOTHING`;
  else await db`INSERT INTO ai_handoff_reception_event(action_id,source_kind,snapshot)
   VALUES(${source.action_id},${source.source_kind},'{}') ON CONFLICT(action_id) DO NOTHING`;
 }catch(error){
  if(!(error instanceof Error)||!['HANDOFF_SLA_CURRENT_WAITING_REQUIRED','AI_HANDOFF_RECEPTION_CURRENT_WAITING_REQUIRED',
   'AI_HANDOFF_RECEPTION_FRESH_ACTION_REQUIRED'].includes(error.message))throw error;
 }
 return {done:sources.length<limit,nextCursor:sources.at(-1)?.action_id as string|undefined};
}
