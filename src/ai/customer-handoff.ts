import type postgres from 'postgres';
import type { Database } from '../db.js';
import { lockLocalAIAction, processOneLocalAIAction } from './local-action-queue.js';
import { approvedCustomerAction,type AIRuntime } from './runtime-authorization.js';
import { checkCurrentOutbound,lockNoticeScope } from '../messaging/outbound-policy.js';
import { HttpError } from '../security.js';
import { randomUUID } from 'node:crypto';

// Keep a blocked notice independent from the completed handoff. No external I/O here.
async function queueTransition(tx:postgres.TransactionSql,actionId:string,proposalId:string,conversationId:string,runtime?:AIRuntime|null) {
  try {
    await tx.savepoint(async step=>{
      if(!await approvedCustomerAction(step,runtime,proposalId,true))throw new HttpError(409,'AI_RUNTIME_APPROVAL_REVOKED');
      const locked=await lockNoticeScope(step,actionId,conversationId,false);
      const decision=await checkCurrentOutbound(step,locked,null,'HANDOFF_NOTICE');
      if(!decision.allowed)throw new HttpError(409,decision.reason);
      const messageId=randomUUID();
      await step`INSERT INTO ai_handoff_notice(action_id,message_id,context)
        VALUES(${actionId},${messageId},${step.json(locked.notice)})`;
      await step`INSERT INTO conversation_message(id,conversation_id,connection_id,sender_id,direction,author_type,body,
        delivery_state,idempotency_key,ai_notice_action_id)
        VALUES(${messageId},${conversationId},${locked.conversation.connection_id},${locked.conversation.sender_id},
          'OUTBOUND','AI',${locked.notice.body},'QUEUED',${actionId},${actionId})`;
      const [job]=await step`INSERT INTO background_job(queue,kind,payload,idempotency_key)
        VALUES('messaging','SEND_MESSAGE',${step.json({messageId})},${messageId}) RETURNING id`;
      await step`INSERT INTO outbound_delivery_job(message_id,job_id) VALUES(${messageId},${job!.id})`;
      await step`UPDATE operational_conversation SET last_message_at=clock_timestamp() WHERE id=${conversationId}`;
    });
  } catch(error) {
    const reason=error instanceof HttpError?error.code:'AI_NOTICE_QUEUE_FAILED';
    await tx`INSERT INTO ai_handoff_notice(action_id,blocked_reason) VALUES(${actionId},${reason})`;
  }
}

// No employee identity, no readonly proposal as authority, no model-supplied user/owner.
export async function requestAIHumanHandoff(tx: postgres.TransactionSql, proposalId: string,runtime?:AIRuntime|null) {
  await lockLocalAIAction(tx, 'HANDOFF', proposalId);
  await tx`SELECT proposal_id FROM ai_customer_handoff_job WHERE proposal_id=${proposalId} FOR UPDATE`;
  const existing = (await tx`SELECT id,state FROM ai_customer_handoff_action WHERE proposal_id=${proposalId}`)[0];
  if (existing) return { duplicate: true, actionId: existing.id as string, state: existing.state as string };
  const context = (await tx`SELECT ai_customer_handoff_context(${proposalId}) AS context`)[0]?.context;
  const p = (await tx`SELECT p.*,COALESCE(s.context,p.context) AS action_context FROM ai_customer_proposal p
    LEFT JOIN ai_qualification_handoff_source s ON s.proposal_id=p.id WHERE p.id=${proposalId} FOR SHARE OF p`)[0];
  if (!p) throw new Error('AI_HANDOFF_SOURCE_NOT_FOUND');
  const action = (await tx`INSERT INTO ai_customer_handoff_action(proposal_id,lead_id,campaign_id,conversation_id,state,error_code,context)
    VALUES(${proposalId},${p.lead_id},${p.campaign_id},${p.conversation_id},${context ? 'APPLIED' : 'BLOCKED'},${context ? null : 'AI_HANDOFF_CONTEXT_CHANGED'},${tx.json(p.action_context)}) RETURNING *`)[0]!;
  if (context) {
    await tx`UPDATE operational_conversation SET state='WAITING_FOR_HUMAN',controller_type='NONE',controller_user_id=NULL,
      needs_attention_reason='AI_HUMAN_HANDOFF_REQUESTED',version=version+1,ai_handoff_action_id=${action.id} WHERE id=${p.conversation_id}`;
    await tx`INSERT INTO conversation_handoff(conversation_id,from_controller,to_controller,reason,ai_action_id)
      VALUES(${p.conversation_id},'AI','NONE',${action.handoff_reason},${action.id})`;
    if(action.handoff_reason==='UNKNOWN_ANSWER')await queueTransition(tx,action.id,proposalId,p.conversation_id,runtime);
  }
  return { duplicate: false, actionId: action.id as string, state: action.state as string };
}

// Short local transaction: restart-safe queue; no lock is held across external I/O.
export async function processOneAIHumanHandoff(db: Database,runtime?:AIRuntime|null): Promise<boolean> {
  return processOneLocalAIAction(db, 'HANDOFF', (tx,id)=>requestAIHumanHandoff(tx,id,runtime),runtime);
}
