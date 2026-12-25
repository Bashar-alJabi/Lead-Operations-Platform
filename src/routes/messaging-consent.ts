import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { lockConsent, refusesContact, settleStopRequests, sharedWithOtherBranch, writeConsent, type Permission } from '../messaging/consent.js';
import { refusal } from '../messaging/stop-request.js';
import { HttpError, lockCurrentSession, principalFromRequest, requireRole } from '../security.js';

const idParam = { type: 'object', additionalProperties: false, required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } } } as const;
const permission = { enum: ['GRANTED','REVOKED','UNKNOWN'] } as const;
const evidenceText = { anyOf: [{ type: 'string', maxLength: 2000 }, { type: 'null' }] } as const;
type ConsentBody = { version: number; status: Permission; doNotContact: boolean; evidence: string | null; source: string;
  marketing?: { status: Permission; evidence: string | null; source: string } };
type Decision = 'STOP_ALL' | 'STOP_MARKETING' | 'NOT_A_REQUEST';

// Leads first, in one order, so recording a refusal never waits for a conversation in the opposite direction.
async function lockLeads(tx: postgres.TransactionSql, leadId: string, contactId: string | null): Promise<void> {
  await tx`SELECT id FROM lead WHERE id = ${leadId} OR id IN (SELECT cv.lead_id FROM messaging_stop_request r
    JOIN conversation cv ON cv.id = r.conversation_id WHERE r.contact_id = ${contactId} AND r.decision IS NULL)
    ORDER BY id FOR UPDATE`;
}

export function registerMessagingConsentRoutes(app: FastifyInstance, db: Database): void {
  app.get<{ Params: { id: string } }>('/api/leads/:id/messaging-consent', {
    schema: { params: idParam },
  }, async (request) => {
    const actor = await principalFromRequest(request, db);
    const row = (await db`WITH subject AS (
        SELECT l.id, l.contact_id, l.branch_id, c.phone_normalized,
          EXISTS (SELECT 1 FROM lead other WHERE other.contact_id = l.contact_id AND other.branch_id <> l.branch_id) AS shared
        FROM lead l LEFT JOIN contact c ON c.id = l.contact_id
        WHERE l.id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR
            (${actor.role === 'MANAGER'} AND l.branch_id = ${actor.branchId}) OR
            (${actor.role === 'AGENT'} AND l.assigned_agent_id = ${actor.id})))
      SELECT s.contact_id, s.shared, mc.status, mc.do_not_contact, mc.updated_at, COALESCE(mc.version, 0) AS version,
        mc.evidence, mc.source, mc.marketing_status, mc.marketing_evidence, mc.marketing_source,
        -- Another branch sees that the customer refused, never what that branch wrote about it.
        ${actor.role === 'SUPER_ADMIN'} OR mc.evidence_branch_id = s.branch_id
          OR (mc.evidence_branch_id IS NULL AND NOT s.shared) AS evidence_visible,
        ${actor.role === 'SUPER_ADMIN'} OR mc.marketing_branch_id = s.branch_id AS marketing_visible,
        s.shared OR COALESCE(mc.evidence_branch_id <> s.branch_id, false)
          OR COALESCE(mc.marketing_branch_id <> s.branch_id, false) AS restricted,
        EXISTS (SELECT 1 FROM messaging_stop_request r WHERE r.contact_id = s.contact_id AND r.decision IS NULL) AS stop_request_pending,
        (SELECT jsonb_build_object('conversationId', r.conversation_id, 'message', left(m.body, 1500), 'receivedAt', r.created_at)
          FROM messaging_stop_request r JOIN conversation cv ON cv.id = r.conversation_id JOIN conversation_message m ON m.id = r.message_id
          WHERE cv.lead_id = s.id AND cv.archived_transfer_version IS NULL AND r.decision IS NULL ORDER BY r.created_at LIMIT 1) AS stop_request,
        EXISTS (SELECT 1 FROM messaging_marketing_stop ms JOIN integration_connection ic ON ic.id = ms.connection_id
          WHERE ms.participant_ref = s.phone_normalized AND ms.stopped AND ic.organization_id = ${actor.organizationId}
            AND (ic.branch_id IS NULL OR ic.branch_id = s.branch_id)) AS marketing_stopped_at_provider,
        (SELECT COALESCE(jsonb_agg(h ORDER BY h.given_at DESC), '[]') FROM (SELECT p.scope, p.origin, p.source, p.evidence, p.given_at, p.outcome
          FROM messaging_permission_capture p WHERE p.contact_id = s.contact_id AND p.outcome LIKE 'HELD%' AND p.created_at > COALESCE(mc.updated_at, '-infinity')
            AND (${actor.role === 'SUPER_ADMIN'} OR p.branch_id = s.branch_id) ORDER BY p.id DESC LIMIT 5) h) AS held
      FROM subject s LEFT JOIN messaging_consent mc ON mc.contact_id = s.contact_id AND mc.channel = 'WHATSAPP'`)[0];
    if (!row) throw new HttpError(404, 'LEAD_NOT_FOUND');
    const known = row.status !== null; const editable = row.contact_id !== null && actor.role !== 'AGENT';
    const visible = known && row.evidence_visible; const marketingVisible = known && row.marketing_visible;
    return { status: row.status ?? 'UNKNOWN', do_not_contact: row.do_not_contact ?? false, version: row.version, updated_at: row.updated_at,
      evidence: visible ? row.evidence : null, source: visible ? row.source : null,
      evidence_protected: known && !row.evidence_visible && row.evidence !== null,
      marketing_status: row.marketing_status ?? 'UNKNOWN', marketing_evidence: marketingVisible ? row.marketing_evidence : null,
      marketing_source: marketingVisible ? row.marketing_source : null,
      marketing_evidence_protected: known && !row.marketing_visible && row.marketing_evidence !== null,
      marketing_stopped_at_provider: row.marketing_stopped_at_provider, stop_request: row.stop_request,
      stop_request_pending: row.stop_request_pending, held: row.held, editable,
      // A manager may always record a refusal. Only the Super Admin may widen what other branches rely on.
      restrict_only: editable && actor.role === 'MANAGER' && row.restricted,
      unavailable_reason: row.contact_id ? null : 'CONTACT_REQUIRED' };
  });

  app.put<{ Params: { id: string }; Body: ConsentBody }>('/api/leads/:id/messaging-consent', {
    schema: { params: idParam, body: { type: 'object', additionalProperties: false,
      required: ['version','status','doNotContact','evidence','source'], properties: {
        version: { type: 'integer', minimum: 0 }, status: permission,
        doNotContact: { type: 'boolean' }, evidence: evidenceText,
        source: { type: 'string', minLength: 3, maxLength: 100 },
        marketing: { type: 'object', additionalProperties: false, required: ['status','evidence','source'],
          properties: { status: permission, evidence: evidenceText, source: { type: 'string', minLength: 3, maxLength: 100 } } },
      } } },
  }, async (request) => {
    const actor = await principalFromRequest(request, db);
    requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    const evidence = request.body.evidence?.trim() || null; const source = request.body.source.trim();
    const marketing = request.body.marketing && { status: request.body.marketing.status,
      evidence: request.body.marketing.evidence?.trim() || null, source: request.body.marketing.source.trim() };
    if (!source || marketing?.source === '') throw new HttpError(400, 'CONSENT_EVIDENCE_REQUIRED');
    return db.begin(async (tx) => {
      const lead = (await tx`SELECT id, branch_id, contact_id FROM lead WHERE id = ${request.params.id}
        AND organization_id = ${actor.organizationId}
        AND (${actor.role === 'SUPER_ADMIN'} OR branch_id = ${actor.branchId})`)[0];
      if (!lead) throw new HttpError(404, 'LEAD_NOT_FOUND');
      if (!lead.contact_id) throw new HttpError(409,'CONTACT_REQUIRED');
      await lockLeads(tx, lead.id, lead.contact_id);
      const held = (await tx`SELECT branch_id, contact_id FROM lead WHERE id = ${lead.id}`)[0]!;
      if (held.branch_id !== lead.branch_id || held.contact_id !== lead.contact_id) throw new HttpError(409, 'CONSENT_VERSION_CONFLICT');
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'CONSENT_ACCESS_REVOKED');
      await tx`SELECT id FROM contact WHERE id = ${lead.contact_id} FOR UPDATE`;
      const current = await lockConsent(tx, lead.contact_id);
      if (current.version !== request.body.version) throw new HttpError(409, 'CONSENT_VERSION_CONFLICT');
      const next = { ...current }; const { status, doNotContact } = request.body;
      const contactChanged = status !== current.status || doNotContact !== current.do_not_contact;
      // Without new evidence an unchanged answer keeps the evidence it already has, also when this user may not read it.
      if (contactChanged || (evidence !== null && (evidence !== current.evidence || source !== current.source)) || current.version === 0)
        Object.assign(next, { status, do_not_contact: doNotContact, evidence, source, evidence_branch_id: lead.branch_id });
      if (marketing && (marketing.status !== current.marketing_status
        || (marketing.evidence !== null && (marketing.evidence !== current.marketing_evidence || marketing.source !== current.marketing_source))))
        Object.assign(next, { marketing_status: marketing.status, marketing_evidence: marketing.evidence,
          marketing_source: marketing.source, marketing_branch_id: lead.branch_id });
      if ((next.status === 'GRANTED' && !next.evidence) || (next.marketing_status === 'GRANTED' && !next.marketing_evidence))
        throw new HttpError(400, 'CONSENT_EVIDENCE_REQUIRED');
      const lifts = (current.status === 'REVOKED' && status !== 'REVOKED') || (current.do_not_contact && !doNotContact);
      const liftsMarketing = current.marketing_status === 'REVOKED' && next.marketing_status !== 'REVOKED';
      if (actor.role === 'MANAGER' && (await sharedWithOtherBranch(tx, lead.contact_id, lead.branch_id)
        || [current.evidence_branch_id, current.marketing_branch_id].some((branch) => branch !== null && branch !== lead.branch_id))) {
        const tighter = (from: string, to: string) => to === from || to === 'REVOKED';
        if (lifts || liftsMarketing || !tighter(current.status, next.status) || !tighter(current.marketing_status, next.marketing_status)
          || (next.evidence_branch_id !== current.evidence_branch_id && !contactChanged)
          || (next.marketing_branch_id !== current.marketing_branch_id && next.marketing_status === current.marketing_status))
          throw new HttpError(403, 'CONTACT_SHARED_ACROSS_BRANCHES');
        if ((contactChanged && !next.evidence) || (next.marketing_status !== current.marketing_status && !next.marketing_evidence))
          throw new HttpError(400, 'CONSENT_EVIDENCE_REQUIRED');
      }
      // Removing a refusal rests on something new. The text recorded with the refusal cannot be used for it.
      if ((lifts && (!evidence || evidence === current.evidence))
        || (liftsMarketing && (!next.marketing_evidence || next.marketing_evidence === current.marketing_evidence)))
        throw new HttpError(400, 'CONSENT_NEW_EVIDENCE_REQUIRED');
      if (JSON.stringify(next) === JSON.stringify(current)) return { version: current.version, unchanged: true };
      const version = await writeConsent(tx, { contactId: lead.contact_id, organizationId: actor.organizationId,
        branchId: lead.branch_id, actorId: actor.id, origin: 'STAFF', next });
      return { version, unchanged: false };
    });
  });

  app.post<{ Params: { id: string }; Body: { decision: Decision; note?: string } }>('/api/conversations/:id/stop-request', {
    schema: { params: idParam, body: { type: 'object', additionalProperties: false, required: ['decision'], properties: {
      decision: { enum: ['STOP_ALL','STOP_MARKETING','NOT_A_REQUEST'] }, note: { type: 'string', maxLength: 500 } } } },
  }, async (request) => {
    const actor = await principalFromRequest(request, db);
    requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    const { decision } = request.body; const note = request.body.note?.trim() || undefined;
    if ((note !== undefined || decision === 'NOT_A_REQUEST') && (note?.length ?? 0) < 3) throw new HttpError(400, 'REVIEW_NOTE_REQUIRED');
    return db.begin(async (tx) => {
      const find = async () => (await tx`SELECT l.id, l.branch_id, l.contact_id FROM conversation cv JOIN lead l ON l.id = cv.lead_id
        WHERE cv.id = ${request.params.id} AND cv.archived_transfer_version IS NULL AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR l.branch_id = ${actor.branchId})`)[0];
      const seen = await find();
      if (!seen) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
      await lockLeads(tx, seen.id, seen.contact_id);
      const lead = await find();
      if (!lead || lead.contact_id !== seen.contact_id) throw new HttpError(409, 'CONVERSATION_CONTEXT_CHANGED');
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'CONSENT_ACCESS_REVOKED');
      const [open] = await tx`SELECT r.id, r.contact_id, m.body FROM messaging_stop_request r JOIN conversation_message m ON m.id = r.message_id
        WHERE r.conversation_id = ${request.params.id} AND r.decision IS NULL`;
      if (!open) throw new HttpError(409, 'STOP_REQUEST_ALREADY_DECIDED');
      await tx`SELECT id FROM contact WHERE id = ${open.contact_id} FOR UPDATE`;
      const current = await lockConsent(tx, open.contact_id);
      if (!await settleStopRequests(tx, { contactId: open.contact_id, conversationId: request.params.id, decision, actorId: actor.id, note }))
        throw new HttpError(409, 'STOP_REQUEST_ALREADY_DECIDED');
      const refused = decision === 'STOP_ALL' ? !refusesContact(current)
        : decision === 'STOP_MARKETING' && !refusesContact(current) && current.marketing_status !== 'REVOKED';
      if (refused) await writeConsent(tx, { contactId: open.contact_id, organizationId: actor.organizationId, branchId: lead.branch_id,
        actorId: actor.id, origin: 'CUSTOMER_MESSAGE', stopRequestId: open.id,
        next: refusal(current, decision === 'STOP_ALL' ? 'ALL' : 'MARKETING', open.body, lead.branch_id) });
      const detail = { conversationId: request.params.id, stopRequestId: open.id, decision, note: note ?? null };
      await tx`INSERT INTO lead_activity (lead_id, actor_user_id, event_type, detail)
        VALUES (${lead.id}, ${actor.id}, 'STOP_REQUEST_DECIDED', ${tx.json(detail)})`;
      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id, detail)
        VALUES (${actor.organizationId}, ${lead.branch_id}, ${actor.id}, 'STOP_REQUEST_DECIDED', 'CONVERSATION', ${request.params.id}, ${tx.json(detail)})`;
      return { decision };
    });
  });
}
