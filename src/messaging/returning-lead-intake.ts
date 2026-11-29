import type postgres from 'postgres';
import { routeLead } from '../routing.js';

type PriorReturningLead = { conversationId: string; leadId?: never } | { leadId: string; conversationId?: never };

export async function intakeReturningLead(tx: postgres.TransactionSql, eventId: string, prior: PriorReturningLead):
  Promise<{block:string}|{leadId:string;conversationId:string}> {
  const [proof]=await tx`SELECT reason FROM returning_lead_intake_preflight(${eventId},${prior.conversationId??null},${prior.leadId??null})`;
  if(proof!.reason)return {block:proof!.reason as string};
  const [intake]=await tx`INSERT INTO messaging_returning_lead_intake(event_id,prior_conversation_id,prior_lead_id)
    VALUES(${eventId},${prior.conversationId??null},${prior.leadId??null}) RETURNING lead_id,branch_id,campaign_id`;
  const {lead_id,branch_id,campaign_id}=intake!;
  const [configuration]=await tx`SELECT ca.routing_method,b.timezone FROM campaign ca JOIN branch b ON b.id=ca.branch_id
    WHERE ca.id=${campaign_id} AND b.id=${branch_id}`;
  await routeLead(tx,campaign_id,branch_id,configuration!.routing_method,configuration!.timezone,lead_id);
  const [conversation]=await tx`INSERT INTO conversation(lead_id,connection_id,sender_id,participant_ref,channel,
    controller_type,state,needs_attention_reason)
    SELECT ${lead_id},e.connection_id,e.sender_id,e.participant_ref,'WHATSAPP','NONE','WAITING_FOR_HUMAN','NO_HUMAN_CONTROLLER'
    FROM integration_event e WHERE e.id=${eventId} RETURNING id`;
  return {leadId:lead_id as string,conversationId:conversation!.id as string};
}
