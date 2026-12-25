import type postgres from 'postgres';
import type { Principal } from '../security.js';
import { answeredByHumanControl } from './attention.js';
import { sharedWithOtherBranch } from './consent.js';
import { evaluateOutbound, readOutboundScope, type LockedOutboundScope } from './outbound-policy.js';

/** Who can remove the obstacle. TIME needs nobody: sending opens again with the working hours. */
export type ReplyResolver = 'SELF' | 'MANAGER' | 'SUPER_ADMIN' | 'TIME';
export type ReplyReadiness = {
  /** The person has to take control first. The reason, if any, is what would still stop the reply after that. */
  takeover: boolean;
  reason: string | null; resolver: ReplyResolver | null;
  /** What stops an approved template. Differs from the reason only when free text needs a template. */
  templateReason: string | null; templateResolver: ReplyResolver | null;
};

const ownStep = new Set(['TEMPLATE_REQUIRED', 'CONVERSATION_CLOSED']);
const permission = new Set(['DO_NOT_CONTACT', 'CONSENT_REQUIRED']);

async function resolver(tx: postgres.TransactionSql, actor: Principal, { scope, conversation }: LockedOutboundScope, reason: string | null): Promise<ReplyResolver | null> {
  if (reason === null) return null;
  if (reason === 'OUTSIDE_SENDING_WINDOW') return 'TIME';
  if (ownStep.has(reason)) return 'SELF';
  // A branch cannot loosen the permission of a customer another branch also serves, and does not run a shared connection.
  const above = permission.has(reason) ? await sharedWithOtherBranch(tx, scope.contact_id, scope.branch_id)
    : reason === 'MESSAGING_NOT_ACTIVE' ? !scope.branch_active
    : /^(PINNED_|CONNECTION_|SENDER_|TEMPLATE_NOT_SUPPORTED$)/.test(reason)
      ? (await tx`SELECT 1 FROM integration_connection WHERE id = ${conversation.connection_id} AND branch_id IS NULL`).length > 0 : false;
  const needed = above ? 'SUPER_ADMIN' : 'MANAGER';
  return actor.role === 'SUPER_ADMIN' || actor.role === needed ? 'SELF' : needed;
}

/** What a member of staff should know before writing. It changes nothing, and every send is checked again by the server. */
export async function replyReadiness(tx: postgres.TransactionSql, actor: Principal, conversationId: string): Promise<ReplyReadiness> {
  const current = await readOutboundScope(tx, actor, conversationId);
  const held = current.conversation;
  const takeover = held.state !== 'CLOSED' && !(held.controller_type === 'HUMAN' && held.controller_user_id === actor.id && held.state === 'HUMAN_ACTIVE');
  const conversation = takeover ? { ...held, controller_type: 'HUMAN', controller_user_id: actor.id, state: 'HUMAN_ACTIVE',
    needs_attention_reason: answeredByHumanControl(held.needs_attention_reason) ? null : held.needs_attention_reason } : held;
  const asked = { ...current, conversation };
  const text = await evaluateOutbound(tx, asked, actor, 'HUMAN');
  const reason = text.allowed ? null : text.reason;
  // Any template answers the need for one. No template has the nil identifier, so its own category is not judged here.
  const template = reason === 'TEMPLATE_REQUIRED'
    ? await evaluateOutbound(tx, asked, actor, 'HUMAN', undefined, '00000000-0000-0000-0000-000000000000') : text;
  const templateReason = template.allowed ? null : template.reason;
  return { takeover, reason, resolver: await resolver(tx, actor, asked, reason),
    templateReason, templateResolver: await resolver(tx, actor, asked, templateReason) };
}
