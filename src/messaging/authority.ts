import type postgres from 'postgres';
import type { Principal } from '../security.js';
import { lockNoticeScope, checkCurrentOutbound, lockAIOutboundPolicyScope, lockAIOutboundDispatchScope, lockFollowupOutboundScope, lockInitialOutboundScope, lockOutboundScope, type LockedOutboundScope } from './outbound-policy.js';

// AI admission is a technical source capability, never a User/Role or a completed tool/send action.
export type OutboundPolicyAuthority = { kind: 'HUMAN'; principal: Principal } | { kind: 'AI_ADMISSION'; proposalId: string } | { kind: 'AI_ACTION'; actionId: string }
  | {kind:'AI_HANDOFF_NOTICE';actionId:string}
  | {kind:'AI_INITIAL_ADMISSION';admissionId:string} | {kind:'AI_INITIAL_ACTION';actionId:string}
  | {kind:'AI_FOLLOWUP_SCHEDULE';scheduleId:string} | {kind:'AI_FOLLOWUP_ACTION';actionId:string};

type LockedOutboundAuthority = LockedOutboundScope & { authority: OutboundPolicyAuthority };
export async function lockOutboundAuthority(tx: postgres.TransactionSql, authority: OutboundPolicyAuthority, conversationId: string): Promise<LockedOutboundAuthority> {
  const locked = await (authority.kind === 'HUMAN' ? lockOutboundScope(tx, authority.principal, conversationId)
    : authority.kind === 'AI_HANDOFF_NOTICE' ? lockNoticeScope(tx,authority.actionId,conversationId,true)
    : authority.kind === 'AI_INITIAL_ADMISSION' ? lockInitialOutboundScope(tx,authority.admissionId,conversationId,false)
    : authority.kind === 'AI_INITIAL_ACTION' ? lockInitialOutboundScope(tx,authority.actionId,conversationId,true)
    : authority.kind === 'AI_FOLLOWUP_SCHEDULE' ? lockFollowupOutboundScope(tx,authority.scheduleId,conversationId,false)
    : authority.kind === 'AI_FOLLOWUP_ACTION' ? lockFollowupOutboundScope(tx,authority.actionId,conversationId,true)
    : authority.kind === 'AI_ADMISSION' ? lockAIOutboundPolicyScope(tx, authority.proposalId, conversationId)
    : lockAIOutboundDispatchScope(tx, authority.actionId, conversationId));
  return { ...locked, authority };
}

export function checkOutboundAuthorityPolicy(tx: postgres.TransactionSql, locked: LockedOutboundAuthority,
  excludeMessageId?: string, templateId?: string | null, mediaKind?: string) {
  const { authority } = locked;
  return checkCurrentOutbound(tx, locked, authority.kind === 'HUMAN' ? authority.principal : null,
    authority.kind === 'HUMAN' ? 'HUMAN' : authority.kind==='AI_HANDOFF_NOTICE'?'HANDOFF_NOTICE':'AI', excludeMessageId, templateId, mediaKind,
    authority.kind==='AI_FOLLOWUP_SCHEDULE'||authority.kind==='AI_FOLLOWUP_ACTION');
}
