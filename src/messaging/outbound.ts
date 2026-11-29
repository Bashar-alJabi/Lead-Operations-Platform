import type { Database } from '../db.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HttpError, type Principal } from '../security.js';
import { checkOutboundAuthorityPolicy, lockOutboundAuthority, type OutboundPolicyAuthority } from './authority.js';
import { approvedBodyTemplate,templateMediaSnapshot } from './approved-template.js';
import { mediaCaptionAllowed } from '../media/outbound-policy.js';

export type OutboundRequest = { actor: Principal; conversationId: string; author: 'HUMAN';
  body?: string; templateId?: string; templateParameters?: string[]; templateHeaderParameter?:string; templateUrlParameter?:string; attachmentId?: string; idempotencyKey: string };

// Human entry point. Automated writers require their own immutable source/action authority and shared policy.
export async function enqueueOutboundMessage(db: Database, input: OutboundRequest): Promise<{
  id: string; deliveryState: string; existing: boolean;
}> {
  if (input.author !== 'HUMAN') throw new HttpError(403, 'AUTOMATED_OUTBOUND_AUTHORITY_REQUIRED');
  const authority: OutboundPolicyAuthority = { kind: 'HUMAN', principal: input.actor };
  const kind = input.templateId ? 'TEMPLATE' : input.attachmentId ? 'ATTACHMENT' : 'TEXT';
  if (input.attachmentId && (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.attachmentId)
    || (!input.templateId && (input.templateParameters !== undefined || input.templateHeaderParameter!==undefined || input.templateUrlParameter!==undefined)))) throw new HttpError(400, 'ATTACHMENT_INPUT_INVALID');
  if (kind === 'ATTACHMENT' && (input.body?.length ?? 0) > 1024) throw new HttpError(400, 'MEDIA_CAPTION_TOO_LONG');
  if (input.templateId != null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.templateId))
    throw new HttpError(400, 'TEMPLATE_ID_INVALID');
  if (kind === 'TEMPLATE' && input.body !== undefined) throw new HttpError(400, 'TEMPLATE_BODY_NOT_ALLOWED');
  if (kind === 'TEXT' && !input.body?.trim()) throw new HttpError(400, 'MESSAGE_BODY_REQUIRED');
  if (kind === 'TEXT' && (input.templateParameters !== undefined || input.templateHeaderParameter!==undefined || input.templateUrlParameter!==undefined))
    throw new HttpError(400, 'TEMPLATE_PARAMETERS_NOT_ALLOWED');
  const outcome = await db.begin(async (tx) => {
    const locked = await lockOutboundAuthority(tx, authority, input.conversationId);
    const { scope, conversation } = locked;
    const prior = (await tx`SELECT id, body, message_kind, template_id, template_snapshot, attachment_id,
        author_type, author_user_id, delivery_state
      FROM conversation_message WHERE conversation_id = ${conversation.id}
        AND idempotency_key = ${input.idempotencyKey}`)[0];
    if (prior) {
      if (prior.message_kind !== kind || prior.template_id !== (input.templateId ?? null)
          || (kind === 'TEXT' && prior.body !== input.body)
          || (kind === 'ATTACHMENT' && (prior.attachment_id !== input.attachmentId || prior.body !== (input.body ?? '')))
          || (kind === 'TEMPLATE' && !isDeepStrictEqual(
            prior.template_snapshot?.bodyParameters ?? [], input.templateParameters ?? []))
          || (kind === 'TEMPLATE' && prior.template_snapshot?.headerParameter!==input.templateHeaderParameter)
          || (kind === 'TEMPLATE' && prior.template_snapshot?.urlParameter!==input.templateUrlParameter)
          || (kind === 'TEMPLATE' && prior.attachment_id!==(input.attachmentId ?? null))
          || prior.author_type !== input.author ||
          prior.author_user_id !== (input.author === 'HUMAN' ? input.actor.id : null))
        throw new HttpError(409, 'IDEMPOTENCY_KEY_REUSED');
      return { id: prior.id as string, deliveryState: prior.delivery_state as string, existing: true };
    }
    const attachment = input.attachmentId ? (await tx`SELECT id, state, media_kind,mime_type,content_sha256,size_bytes FROM message_attachment
      WHERE id = ${input.attachmentId} AND upload_conversation_id = ${conversation.id} FOR SHARE`)[0] : null;
    if (input.attachmentId && !attachment) throw new HttpError(404, 'ATTACHMENT_NOT_FOUND');
    if (attachment && attachment.state !== 'READY') throw new HttpError(409, 'ATTACHMENT_NOT_READY');
    if (attachment && kind==='ATTACHMENT' && !mediaCaptionAllowed(attachment.media_kind,input.body ?? ''))
      throw new HttpError(400,'MEDIA_CAPTION_NOT_SUPPORTED');
    if (attachment && (await tx`SELECT 1 FROM conversation_message WHERE attachment_id = ${attachment.id}`).length)
      throw new HttpError(409, 'ATTACHMENT_ALREADY_USED');
    const decision = await checkOutboundAuthorityPolicy(tx, locked,
      undefined, input.templateId, attachment?.media_kind);
    if (!decision.allowed) return { blocked: decision.reason } as const;
    const messageId=randomUUID();
    const template = input.templateId ? await approvedBodyTemplate(tx,
      conversation.connection_id, scope.campaign_id, input.templateId, input.templateParameters,input.templateHeaderParameter,input.templateUrlParameter,
      { messageId,...(attachment ? { mediaHeader:templateMediaSnapshot(attachment) } : {}) }) : null;
    const body = template?.body ?? input.body ?? '';
    const message = (await tx`INSERT INTO conversation_message (id,conversation_id, connection_id,
        sender_id, direction, author_type, author_user_id, body, delivery_state, idempotency_key,
        message_kind, template_id, template_snapshot, attachment_id)
      VALUES (${messageId},${conversation.id}, ${conversation.connection_id}, ${conversation.sender_id},
        'OUTBOUND', ${input.author}, ${input.author === 'HUMAN' ? input.actor.id : null},
        ${body}, 'QUEUED', ${input.idempotencyKey}, ${kind}, ${input.templateId ?? null},
        ${template ? tx.json(template.snapshot) : null}, ${attachment?.id ?? null}) RETURNING id`)[0]!;
    const job = (await tx`INSERT INTO background_job (queue, kind, payload, idempotency_key)
      VALUES ('messaging', 'SEND_MESSAGE', ${tx.json({ messageId: message.id })}, ${message.id})
      RETURNING id`)[0]!;
    await tx`INSERT INTO outbound_delivery_job (message_id, job_id) VALUES (${message.id}, ${job.id})`;
    await tx`UPDATE operational_conversation SET last_message_at = now() WHERE id = ${conversation.id}`;
    await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
        target_type, target_id, detail) VALUES (${input.actor.organizationId}, ${scope.branch_id},
        ${input.actor.id}, 'OUTBOUND_MESSAGE_QUEUED', 'MESSAGE', ${message.id},
        ${tx.json({ conversationId: conversation.id, author: input.author, kind })})`;
    return { id: message.id as string, deliveryState: 'QUEUED', existing: false };
  });
  if ('blocked' in outcome && typeof outcome.blocked === 'string') throw new HttpError(409, outcome.blocked);
  return outcome;
}
