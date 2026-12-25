import type postgres from 'postgres';
import { HttpError, type Principal } from '../security.js';

export type Permission = 'GRANTED' | 'REVOKED' | 'UNKNOWN';
export type PermissionScope = 'REPLY' | 'MARKETING';
export type PermissionAnswer = { scope: PermissionScope; answer: 'GRANTED' | 'REVOKED'; evidence: string };
type Origin = 'STAFF' | 'FORM' | 'IMPORT' | 'CUSTOMER_MESSAGE';
export type ConsentRecord = { status: Permission; do_not_contact: boolean; evidence: string | null; source: string;
  evidence_branch_id: string | null; marketing_status: Permission; marketing_evidence: string | null;
  marketing_source: string | null; marketing_branch_id: string | null; version: number };

const nothingRecorded: ConsentRecord = { status: 'UNKNOWN', do_not_contact: false, evidence: null, source: 'NOT_RECORDED',
  evidence_branch_id: null, marketing_status: 'UNKNOWN', marketing_evidence: null, marketing_source: null,
  marketing_branch_id: null, version: 0 };

export const refusesContact = (consent: { status?: string; do_not_contact?: boolean } | undefined): boolean =>
  consent?.status === 'REVOKED' || consent?.do_not_contact === true;

// The caller already holds the Contact row.
export async function lockConsent(tx: postgres.TransactionSql, contactId: string): Promise<ConsentRecord> {
  return (await tx<ConsentRecord[]>`SELECT status, do_not_contact, evidence, source, evidence_branch_id, marketing_status,
      marketing_evidence, marketing_source, marketing_branch_id, version
    FROM messaging_consent WHERE contact_id = ${contactId} AND channel = 'WHATSAPP' FOR UPDATE`)[0] ?? nothingRecorded;
}

export async function sharedWithOtherBranch(tx: postgres.TransactionSql, contactId: string, branchId: string): Promise<boolean> {
  return (await tx`SELECT 1 FROM lead WHERE contact_id = ${contactId} AND branch_id <> ${branchId} LIMIT 1`).length > 0;
}

export async function stopRequestOpen(tx: postgres.TransactionSql, contactId: string): Promise<boolean> {
  return (await tx`SELECT 1 FROM messaging_stop_request WHERE contact_id = ${contactId} AND decision IS NULL LIMIT 1`).length > 0;
}

// Every change keeps its own version with the evidence it rested on.
export async function writeConsent(tx: postgres.TransactionSql, input: { contactId: string; organizationId: string; branchId: string | null;
  actorId: string | null; origin: Origin; submissionId?: string; stopRequestId?: string; next: ConsentRecord }): Promise<number> {
  const { next } = input; const version = next.version + 1;
  await tx`INSERT INTO messaging_consent (contact_id, channel, status, do_not_contact, evidence, source, evidence_branch_id,
      marketing_status, marketing_evidence, marketing_source, marketing_branch_id, updated_by, version)
    VALUES (${input.contactId}, 'WHATSAPP', ${next.status}, ${next.do_not_contact}, ${next.evidence}, ${next.source},
      ${next.evidence_branch_id}, ${next.marketing_status}, ${next.marketing_evidence}, ${next.marketing_source},
      ${next.marketing_branch_id}, ${input.actorId}, ${version})
    ON CONFLICT (contact_id, channel) DO UPDATE SET status = EXCLUDED.status, do_not_contact = EXCLUDED.do_not_contact,
      evidence = EXCLUDED.evidence, source = EXCLUDED.source, evidence_branch_id = EXCLUDED.evidence_branch_id,
      marketing_status = EXCLUDED.marketing_status, marketing_evidence = EXCLUDED.marketing_evidence,
      marketing_source = EXCLUDED.marketing_source, marketing_branch_id = EXCLUDED.marketing_branch_id,
      updated_by = EXCLUDED.updated_by, updated_at = now(), version = EXCLUDED.version`;
  await tx`INSERT INTO messaging_consent_history (contact_id, channel, version, status, do_not_contact, evidence, source,
      evidence_branch_id, marketing_status, marketing_evidence, marketing_source, marketing_branch_id, changed_by, origin, submission_id, stop_request_id)
    VALUES (${input.contactId}, 'WHATSAPP', ${version}, ${next.status}, ${next.do_not_contact}, ${next.evidence}, ${next.source},
      ${next.evidence_branch_id}, ${next.marketing_status}, ${next.marketing_evidence}, ${next.marketing_source},
      ${next.marketing_branch_id}, ${input.actorId}, ${input.origin}, ${input.submissionId ?? null}, ${input.stopRequestId ?? null})`;
  await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id, detail)
    VALUES (${input.organizationId}, ${input.branchId}, ${input.actorId}, 'MESSAGING_CONSENT_UPDATED', 'CONTACT', ${input.contactId},
      ${tx.json({ channel: 'WHATSAPP', status: next.status, doNotContact: next.do_not_contact, marketingStatus: next.marketing_status,
        version, origin: input.origin, submissionId: input.submissionId ?? null })})`;
  if (refusesContact(next)) await settleStopRequests(tx, { contactId: input.contactId, decision: 'STOP_ALL', actorId: input.actorId });
  return version;
}

// A recorded refusal answers every open question about it. A conversation that another transaction holds is skipped rather
// than waited for; taking or assigning it clears the reason later, because nothing is open any more.
export async function settleStopRequests(tx: postgres.TransactionSql, input: { contactId: string; conversationId?: string;
  decision: 'STOP_ALL' | 'STOP_MARKETING' | 'NOT_A_REQUEST'; actorId: string | null; note?: string }): Promise<number> {
  const settled = await tx`UPDATE messaging_stop_request SET decision = ${input.decision}, decided_by = ${input.actorId},
      decided_at = clock_timestamp(), note = ${input.note ?? null}
    WHERE contact_id = ${input.contactId} AND decision IS NULL
      AND (${input.conversationId ?? null}::uuid IS NULL OR conversation_id = ${input.conversationId ?? null}) RETURNING conversation_id`;
  // Without anyone in control the conversation stays in the queue, now for the reason that is still true.
  if (settled.length) await tx`UPDATE conversation SET needs_attention_reason = CASE WHEN controller_type <> 'NONE' OR state = 'CLOSED' THEN NULL
      WHEN ${input.decision === 'STOP_ALL'} THEN 'CUSTOMER_STOPPED_CONTACT' ELSE 'NO_HUMAN_CONTROLLER' END WHERE id IN (SELECT id FROM conversation
    WHERE id = ANY(${settled.map((row) => row.conversation_id)}::uuid[]) AND needs_attention_reason = 'CUSTOMER_STOP_REQUEST'
    ORDER BY id FOR UPDATE SKIP LOCKED)`;
  return settled.length;
}

// Records the permission a customer gave with a form, an import or a manual entry. A refusal always applies. A permission
// applies only where nothing refuses it; otherwise it is kept as evidence and the person who may decide sees it.
export async function capturePermissions(tx: postgres.TransactionSql, input: { organizationId: string; branchId: string;
  contactId: string | null; leadId: string; submissionId: string; origin: Exclude<Origin, 'CUSTOMER_MESSAGE'>; source: string; givenAt: Date | null;
  // The person who typed or imported the answer. A form has none: the customer answered it.
  actor: Pick<Principal, 'id' | 'role'> | null; answers: PermissionAnswer[] }): Promise<void> {
  const { contactId, answers } = input;
  if (!contactId || !answers.length) return;
  await tx`SELECT id FROM contact WHERE id = ${contactId} FOR UPDATE`;
  const next = { ...await lockConsent(tx, contactId) };
  const stopping = await stopRequestOpen(tx, contactId);
  const limited = input.actor !== null && input.actor.role !== 'SUPER_ADMIN'
    && await sharedWithOtherBranch(tx, contactId, input.branchId);
  const outcomes: { scope: PermissionScope; answer: string; outcome: string }[] = [];
  for (const { scope, answer, evidence } of [...answers].sort((a, b) => b.scope.localeCompare(a.scope))) {
    const recorded = scope === 'REPLY' ? next.status : next.marketing_status;
    const outcome = answer === 'GRANTED' && (stopping || refusesContact(next) || recorded === 'REVOKED') ? 'HELD_BY_REFUSAL'
      : recorded === answer ? 'ALREADY_RECORDED' : answer === 'GRANTED' && limited ? 'HELD_FOR_ADMINISTRATOR' : 'APPLIED';
    if (outcome === 'APPLIED') Object.assign(next, scope === 'REPLY'
      ? { status: answer, evidence, source: input.source, evidence_branch_id: input.branchId }
      : { marketing_status: answer, marketing_evidence: evidence, marketing_source: input.source, marketing_branch_id: input.branchId });
    await tx`INSERT INTO messaging_permission_capture (submission_id, scope, contact_id, lead_id, branch_id, answer, origin,
        source, evidence, given_at, recorded_by, outcome)
      VALUES (${input.submissionId}, ${scope}, ${contactId}, ${input.leadId}, ${input.branchId}, ${answer}, ${input.origin},
        ${input.source}, ${evidence}, COALESCE(${input.givenAt}::timestamptz, clock_timestamp()),
        ${input.actor?.id ?? null}, ${outcome})`;
    outcomes.push({ scope, answer, outcome });
  }
  if (outcomes.some(({ outcome }) => outcome === 'APPLIED')) await writeConsent(tx, { contactId, organizationId: input.organizationId,
    branchId: input.branchId, actorId: input.actor?.id ?? null, origin: input.origin, submissionId: input.submissionId, next });
  await tx`INSERT INTO lead_activity (lead_id, actor_user_id, event_type, detail) VALUES (${input.leadId}, ${input.actor?.id ?? null},
    'PERMISSION_CAPTURED', ${tx.json({ submissionId: input.submissionId, origin: input.origin, answers: outcomes })})`;
}

export type ManualPermission = { reply: boolean; marketing: boolean; evidence: string };
export const manualPermissionSchema = { type: 'object', additionalProperties: false, required: ['reply', 'marketing', 'evidence'],
  properties: { reply: { type: 'boolean' }, marketing: { type: 'boolean' }, evidence: { type: 'string', minLength: 3, maxLength: 2000 } } } as const;
export function manualPermissionAnswers(permission: ManualPermission | undefined): PermissionAnswer[] {
  if (!permission) return [];
  const evidence = permission.evidence.trim();
  if (evidence.length < 3) throw new HttpError(400, 'CONSENT_EVIDENCE_REQUIRED');
  return [...permission.reply ? [{ scope: 'REPLY', answer: 'GRANTED', evidence } as const] : [],
    ...permission.marketing ? [{ scope: 'MARKETING', answer: 'GRANTED', evidence } as const] : []];
}
