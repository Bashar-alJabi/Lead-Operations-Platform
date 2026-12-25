import type postgres from 'postgres';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Database } from '../db.js';
import { calendarDates, reportingPeriods, resolveAnalyticsPeriod, type AnalyticsPeriod, type ReportingPeriod } from '../achievement-analytics.js';
import { csvRow } from '../exports/csv.js';
import { decodeCursor, encodeCursor } from '../pagination.js';
import { currentPaymentSession } from '../payments/access.js';
import { bankEvidence } from '../payments/bank-evidence.js';
import { bankText } from '../payments/bank-transfer.js';
import { HttpError, principalFromRequest, requireRole, type Principal } from '../security.js';

type Scope = { branchId?: string; paymentMode?: 'LIVE' | 'TEST' | 'ALL' };
type Report = Scope & { period?: ReportingPeriod; from?: string; to?: string; source?: 'AUTHORIZED_MANUAL' | 'TRUSTED_FEED';
  concern?: 'ONE_PERSON' | 'WITHOUT_BANK_EVIDENCE'; sort?: 'SETTLED' | 'AMOUNT'; page?: number };
const uuid = { type: 'string', format: 'uuid' } as const;
const scopeProperties = { branchId: uuid, paymentMode: { enum: ['LIVE', 'TEST', 'ALL'] } } as const;
const day = { type: 'string', format: 'date' } as const;
const reportProperties = { ...scopeProperties, period: { enum: reportingPeriods }, from: day, to: day,
  source: { enum: ['AUTHORIZED_MANUAL', 'TRUSTED_FEED'] }, concern: { enum: ['ONE_PERSON', 'WITHOUT_BANK_EVIDENCE'] } } as const;
const pageSize = 25;
const exportLimit = 10_000;

async function access(tx: postgres.TransactionSql, actor: Principal, request: FastifyRequest): Promise<string> {
  await tx`SET LOCAL statement_timeout='8s'`; await tx`SET LOCAL lock_timeout='750ms'`;
  const session = await currentPaymentSession(tx, actor, request);
  if (!session) throw new HttpError(403, 'BANK_ACCESS_REVOKED');
  return session;
}
const scopeOf = (actor: Principal, query: Scope) =>
  ({ branchId: actor.role === 'SUPER_ADMIN' ? query.branchId ?? null : actor.branchId, mode: query.paymentMode ?? 'LIVE' } as const);

/**
 * Confirmed transfers by the date on the bank statement. The report states facts about each one: who asked for the money, who
 * confirmed it, who set up the receiving account, and whether the bank's own signed notice says the same. It sets no limit
 * and asks for no second approval; the person who reads it decides (CR-DEC-06).
 */
function confirmations(tx: postgres.TransactionSql, actor: Principal, query: Report, period: AnalyticsPeriod) {
  const { branchId, mode } = scopeOf(actor, query);
  return tx`WITH confirmed AS (
      SELECT f.id,f.source,f.account_id,f.mode,f.reference,f.transaction_id,f.amount,f.currency,f.settled_at,f.verified_at,f.reason,f.actor_id,
        r.lead_id,r.branch_id,r.requester_id,r.created_at AS requested_at,
        f.actor_id IS NOT NULL AND f.actor_id=r.requester_id AS same_person,
        f.actor_id IS NOT NULL AND EXISTS(SELECT 1 FROM bank_transfer_account_history h WHERE h.account_id=f.account_id
          AND h.created_at<=f.verified_at AND h.snapshot->>'actor_id'=f.actor_id::text) AS account_by_same_person,
        (SELECT max(h.created_at) FROM bank_transfer_account_history h WHERE h.account_id=f.account_id AND h.created_at<=f.verified_at) AS account_changed_at,
        CASE WHEN f.source='TRUSTED_FEED' THEN 'SAME'
          WHEN EXISTS(SELECT 1 FROM bank_settlement_event e WHERE (e.account_id,e.mode,e.transaction_id)=(f.account_id,f.mode,f.transaction_id)
            AND (e.reference,e.amount,e.currency)=(f.reference,f.amount,f.currency)) THEN 'SAME'
          WHEN EXISTS(SELECT 1 FROM bank_settlement_event e WHERE (e.account_id,e.mode)=(f.account_id,f.mode)
            AND (e.transaction_id=f.transaction_id OR e.reference=f.reference)) THEN 'DIFFERENT'
          WHEN EXISTS(SELECT 1 FROM bank_settlement_source s WHERE s.account_id=f.account_id AND s.created_at<=f.settled_at
            AND (s.disabled_at IS NULL OR s.disabled_at>f.settled_at)) THEN 'NOT_RECEIVED'
          ELSE 'NO_SOURCE' END AS bank_evidence
      FROM bank_transfer_confirmation f JOIN bank_transfer_request r ON r.id=f.request_id
      WHERE r.organization_id=${actor.organizationId} AND (${branchId}::uuid IS NULL OR r.branch_id=${branchId}::uuid)
        AND (${mode}='ALL' OR f.mode=${mode})
        AND f.settled_at>=${period.startAt}::text::timestamptz AND f.settled_at<${period.endAt}::text::timestamptz
        AND (${actor.role === 'SUPER_ADMIN'} OR NOT transferred_bank_reference(f.account_id,f.mode,f.reference))
    ), listed AS (
      SELECT * FROM confirmed WHERE (${query.source ?? null}::text IS NULL OR source=${query.source ?? null})
        AND (${query.concern ?? null}::text IS NULL
          OR ${query.concern ?? null}='ONE_PERSON' AND (same_person OR account_by_same_person)
          OR ${query.concern ?? null}='WITHOUT_BANK_EVIDENCE' AND bank_evidence<>'SAME')
    )`;
}
const confirmationColumns = (tx: postgres.TransactionSql) => tx`l.id,l.source,l.mode,l.lead_id AS "leadId",k.name AS "contactName",b.name AS branch,c.name AS account,
  a.account_identifier AS "accountIdentifier",l.reference,l.transaction_id AS "transactionId",l.amount,l.currency,l.settled_at AS "settledAt",
  l.requested_at AS "requestedAt",asker.name AS "requestedBy",l.verified_at AS "confirmedAt",checker.name AS "confirmedBy",l.reason,
  l.same_person AS "samePerson",l.account_by_same_person AS "accountBySamePerson",l.account_changed_at AS "accountChangedAt",l.bank_evidence AS "bankEvidence"
  FROM listed l JOIN lead d ON d.id=l.lead_id LEFT JOIN contact k ON k.id=d.contact_id JOIN branch b ON b.id=l.branch_id
  JOIN bank_transfer_account a ON a.id=l.account_id JOIN integration_connection c ON c.id=l.account_id
  JOIN user_account asker ON asker.id=l.requester_id LEFT JOIN user_account checker ON checker.id=l.actor_id`;
const confirmationOrder = (tx: postgres.TransactionSql, sort: Report['sort']) =>
  sort === 'AMOUNT' ? tx`l.currency,l.amount::numeric DESC,l.id` : tx`l.settled_at DESC,l.id DESC`;

async function resolvePeriod(tx: postgres.TransactionSql, actor: Principal, query: Report) {
  const { branchId } = scopeOf(actor, query);
  return resolveAnalyticsPeriod(tx, actor, branchId ? { branchId } : {}, query.period ?? (query.from || query.to ? 'CUSTOM' : 'MONTH'), query.from, query.to);
}
const readAudit = (tx: postgres.TransactionSql, actor: Principal, action: string, detail: postgres.JSONValue) => tx`INSERT INTO audit_log(
  organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(${actor.organizationId},${actor.branchId},${actor.id},${action},'USER',${actor.id},${tx.json(detail)})`;

export function registerBankOversightRoutes(app: FastifyInstance, db: Database) {
  app.get<{ Querystring: Report }>('/api/payments/bank-oversight', { schema: { querystring: { type: 'object', additionalProperties: false,
    properties: { ...reportProperties, sort: { enum: ['SETTLED', 'AMOUNT'] }, page: { type: 'integer', minimum: 1, maximum: 1000 } } } } }, async (request, reply) => {
    const actor = await principalFromRequest(request, db); requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    reply.header('Cache-Control', 'private, no-store');
    const query = request.query, page = query.page ?? 1;
    return db.begin(async (tx) => {
      await access(tx, actor, request);
      const period = await resolvePeriod(tx, actor, query), scope = scopeOf(actor, query), base = confirmations(tx, actor, query, period);
      const items = await tx`${base} SELECT ${confirmationColumns(tx)} ORDER BY ${confirmationOrder(tx, query.sort)} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      const [summary] = await tx`${base} SELECT (SELECT count(*)::int FROM listed) AS total,
        (SELECT count(*)::int FROM confirmed WHERE same_person OR account_by_same_person) AS "onePerson",
        (SELECT count(*)::int FROM confirmed WHERE bank_evidence<>'SAME') AS "withoutBankEvidence"`;
      // One line per account and currency, in the shape of a bank statement: what was confirmed, and what the bank reported that is still open.
      const accounts = await tx`${base}, waiting AS (
          SELECT DISTINCT ON (x.account_id,x.mode,x.transaction_id) x.account_id,x.mode,x.currency,x.amount
          FROM ${bankEvidence(tx, actor, scope)} x
          WHERE x.settled_at>=${period.startAt}::text::timestamptz AND x.settled_at<${period.endAt}::text::timestamptz
            AND NOT EXISTS(SELECT 1 FROM bank_transfer_confirmation f WHERE (f.account_id,f.mode,f.transaction_id)=(x.account_id,x.mode,x.transaction_id))
          ORDER BY x.account_id,x.mode,x.transaction_id,x.recorded_at
        ), lines AS (
          SELECT account_id,mode,currency,amount::numeric AS amount,source AS kind FROM confirmed
          UNION ALL SELECT account_id,mode,currency,amount::numeric,'WAITING' FROM waiting
        ) SELECT n.account_id AS "accountId",c.name,a.account_identifier AS "accountIdentifier",b.name AS branch,n.mode,n.currency,
          count(*) FILTER(WHERE n.kind='AUTHORIZED_MANUAL')::int AS "manualCount",coalesce(sum(amount) FILTER(WHERE n.kind='AUTHORIZED_MANUAL'),0)::text AS "manualAmount",
          count(*) FILTER(WHERE n.kind='TRUSTED_FEED')::int AS "feedCount",coalesce(sum(amount) FILTER(WHERE n.kind='TRUSTED_FEED'),0)::text AS "feedAmount",
          count(*) FILTER(WHERE n.kind='WAITING')::int AS "waitingCount",coalesce(sum(amount) FILTER(WHERE n.kind='WAITING'),0)::text AS "waitingAmount",
          coalesce(sum(amount),0)::text AS "statementAmount"
        FROM lines n JOIN bank_transfer_account a ON a.id=n.account_id JOIN integration_connection c ON c.id=a.id JOIN branch b ON b.id=a.branch_id
        GROUP BY n.account_id,c.name,a.account_identifier,b.name,n.mode,n.currency ORDER BY b.name,c.name,n.currency,n.mode LIMIT 200`;
      const changes = await tx`SELECT * FROM (
          SELECT h.account_id AS "accountId",c.name AS account,b.name AS branch,a.mode,h.created_at AS at,u.name AS "by",h.snapshot->>'reason' AS reason,
            CASE WHEN h.version=1 THEN 'ACCOUNT_ADDED'
              WHEN h.snapshot->'active' IS DISTINCT FROM p.snapshot->'active' THEN CASE WHEN (h.snapshot->>'active')::boolean THEN 'ACCOUNT_ENABLED' ELSE 'ACCOUNT_DISABLED' END
              WHEN h.snapshot->>'instructions' IS DISTINCT FROM p.snapshot->>'instructions' THEN 'ACCOUNT_INSTRUCTIONS_CHANGED' ELSE 'ACCOUNT_RENAMED' END AS change
          FROM bank_transfer_account_history h JOIN bank_transfer_account a ON a.id=h.account_id JOIN integration_connection c ON c.id=a.id JOIN branch b ON b.id=a.branch_id
          LEFT JOIN bank_transfer_account_history p ON (p.account_id,p.version)=(h.account_id,h.version-1)
          LEFT JOIN user_account u ON u.id=(h.snapshot->>'actor_id')::uuid
          WHERE a.organization_id=${actor.organizationId} AND (${scope.branchId}::uuid IS NULL OR a.branch_id=${scope.branchId}::uuid) AND (${scope.mode}='ALL' OR a.mode=${scope.mode})
          UNION ALL
          SELECT a.id,c.name,b.name,a.mode,s.created_at,u.name,s.description,'BANK_SOURCE_APPROVED'
          FROM bank_settlement_source s JOIN bank_transfer_account a ON a.id=s.account_id JOIN integration_connection c ON c.id=a.id JOIN branch b ON b.id=a.branch_id
          JOIN user_account u ON u.id=s.approved_by
          WHERE a.organization_id=${actor.organizationId} AND (${scope.branchId}::uuid IS NULL OR a.branch_id=${scope.branchId}::uuid) AND (${scope.mode}='ALL' OR a.mode=${scope.mode})
        ) x WHERE at>=${period.startAt}::text::timestamptz AND at<${period.endAt}::text::timestamptz ORDER BY at DESC,"accountId" LIMIT 100`;
      if (!await currentPaymentSession(tx, actor, request)) throw new HttpError(403, 'BANK_ACCESS_REVOKED');
      await readAudit(tx, actor, 'BANK_OVERSIGHT_READ', { ...calendarDates(period), mode: scope.mode });
      return { ...summary, items, accounts, accountChanges: changes, page, pageSize, timezone: period.timezone, period: { from: period.from, to: period.to }, paymentMode: scope.mode };
    });
  });

  app.get<{ Querystring: Report }>('/api/payments/bank-oversight/export', { schema: { querystring: { type: 'object', additionalProperties: false, properties: reportProperties } } }, async (request, reply) => {
    const actor = await principalFromRequest(request, db); requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    const query = request.query;
    const { rows, period } = await db.begin(async (tx) => {
      await access(tx, actor, request);
      const period = await resolvePeriod(tx, actor, query);
      const rows = await tx`${confirmations(tx, actor, query, period)} SELECT ${confirmationColumns(tx)} ORDER BY b.name,c.name,l.currency,l.settled_at,l.id LIMIT ${exportLimit + 1}`;
      if (rows.length > exportLimit) throw new HttpError(409, 'BANK_REPORT_TOO_LARGE');
      if (!await currentPaymentSession(tx, actor, request)) throw new HttpError(403, 'BANK_ACCESS_REVOKED');
      await readAudit(tx, actor, 'BANK_OVERSIGHT_EXPORTED', { from: period.from, to: period.to, rows: rows.length });
      return { rows, period };
    });
    const columns = ['branch', 'account', 'accountIdentifier', 'mode', 'settledAt', 'transactionId', 'reference', 'amount', 'currency', 'source', 'bankEvidence',
      'requestedBy', 'requestedAt', 'confirmedBy', 'confirmedAt', 'samePerson', 'accountBySamePerson', 'accountChangedAt', 'reason', 'leadId'];
    const cell = (value: unknown) => value instanceof Date ? value.toISOString() : value;
    reply.header('Cache-Control', 'private, no-store').header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="bank-transfers-${period.from}-${period.to}.csv"`);
    return '\uFEFF' + csvRow(columns) + rows.map((row) => csvRow(columns.map((column) => cell(row[column])))).join('');
  });

  app.get<{ Querystring: Scope & { state?: 'OPEN' | 'REVIEWED'; limit?: number; cursor?: string } }>('/api/payments/bank-exceptions', { schema: { querystring: { type: 'object', additionalProperties: false,
    properties: { ...scopeProperties, state: { enum: ['OPEN', 'REVIEWED'] }, limit: { type: 'integer', minimum: 1, maximum: 50 }, cursor: { type: 'string', maxLength: 256 } } } } }, async (request, reply) => {
    const actor = await principalFromRequest(request, db); requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    reply.header('Cache-Control', 'private, no-store');
    const limit = request.query.limit ?? 20, cursor = decodeCursor(request.query.cursor), reviewed = request.query.state === 'REVIEWED';
    return db.begin(async (tx) => {
      await access(tx, actor, request);
      const rows = await tx`SELECT x.key AS id,x.source,x.reason,x.account_id AS "accountId",c.name AS account,b.name AS branch,x.mode,x.transaction_id AS "transactionId",
          x.reference,x.amount,x.currency,x.settled_at AS "settledAt",x.recorded_at AS "recordedAt",x.recorded_at::text AS cursor_time,x.explanation,writer.name AS "recordedBy",
          x.version,x.retryable,r.lead_id AS "leadId",k.name AS "contactName",r.amount AS "expectedAmount",r.currency AS "expectedCurrency",r.created_at AS "requestedAt",
          x.review_note AS "reviewNote",x.reviewed_at AS "reviewedAt",reader.name AS "reviewedBy"
        FROM ${bankEvidence(tx, actor, scopeOf(actor, request.query))} x JOIN integration_connection c ON c.id=x.account_id JOIN branch b ON b.id=x.branch_id
        LEFT JOIN bank_transfer_request r ON (r.account_id,r.mode,r.reference)=(x.account_id,x.mode,x.reference)
        LEFT JOIN lead d ON d.id=r.lead_id LEFT JOIN contact k ON k.id=d.contact_id
        LEFT JOIN user_account writer ON writer.id=x.recorded_by LEFT JOIN user_account reader ON reader.id=x.reviewed_by
        WHERE (x.reviewed_at IS NOT NULL)=${reviewed}
          AND (${cursor?.timestamp ?? null}::text::timestamptz IS NULL OR (x.recorded_at,x.key)<(${cursor?.timestamp ?? null}::text::timestamptz,${cursor?.id ?? null}::uuid))
        ORDER BY x.recorded_at DESC,x.key DESC LIMIT ${limit + 1}`;
      const [open] = await tx`SELECT count(*)::int AS total FROM ${bankEvidence(tx, actor, scopeOf(actor, request.query))} x WHERE x.reviewed_at IS NULL`;
      const items = rows.slice(0, limit), last = items.at(-1);
      return { open: open!.total, items: items.map(({ cursor_time, ...row }) => row),
        nextCursor: rows.length > limit && last ? encodeCursor({ timestamp: last.cursor_time, id: last.id }) : null };
    });
  });

  app.post<{ Params: { id: string }; Body: { version: number; note: string } }>('/api/payments/bank-exceptions/:id/review', { schema: {
    params: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: uuid } },
    body: { type: 'object', additionalProperties: false, required: ['version', 'note'], properties: { version: { type: 'integer', minimum: 1 }, note: { type: 'string', minLength: 3, maxLength: 500 } } } } }, async (request, reply) => {
    const actor = await principalFromRequest(request, db); requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    const note = bankText(request.body.note, 3, 500), { id } = request.params, { version } = request.body;
    const result = await db.begin(async (tx) => {
      const session = await access(tx, actor, request);
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'bank-evidence-review:' + id.toLowerCase()},0))`;
      const [item] = await tx`SELECT * FROM ${bankEvidence(tx, actor, { branchId: null, mode: 'ALL' })} x WHERE x.key=${id}`;
      if (!item) throw new HttpError(404, 'BANK_EVENT_NOT_FOUND');
      if (item.version !== version) throw new HttpError(409, 'BANK_EVIDENCE_CHANGED');
      if (item.reviewed_at) {
        if (item.reviewed_by !== actor.id || item.review_note !== note) throw new HttpError(409, 'BANK_EVIDENCE_ALREADY_REVIEWED');
        return { id, duplicate: true };
      }
      const feed = item.source === 'TRUSTED_FEED';
      await tx`INSERT INTO bank_evidence_review(event_id,event_version,conflict_id,note,actor_id,session_id)
        VALUES(${feed ? id : null},${feed ? version : null},${feed ? null : id},${note},${actor.id},${session})`;
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${item.branch_id},${actor.id},'BANK_EVIDENCE_REVIEWED','BANK_ACCOUNT',${item.account_id},
          ${tx.json({ evidenceId: id, source: item.source, reviewCode: item.reason, transactionId: item.transaction_id, note })})`;
      return { id, duplicate: false };
    });
    reply.code(result.duplicate ? 200 : 201); return result;
  });
}
