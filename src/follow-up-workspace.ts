import type postgres from 'postgres';
import { leadOperationalScope } from './lead-query.js';
import { decodeCursor, timestampPage } from './pagination.js';
import { HttpError, type Principal } from './security.js';

export const followUpStatuses = ['OPEN', 'COMPLETED', 'CANCELLED'] as const;
export const followUpBuckets = ['OVERDUE', 'TODAY', 'UPCOMING', 'COMPLETED'] as const;
export const followUpPriorities = ['LOW', 'NORMAL', 'HIGH'] as const;
export type FollowUpPriority = (typeof followUpPriorities)[number];
export type FollowUpQueueQuery = {
  cursor?: string; page?:number; limit?: number; branchId?: string; leadId?: string; dueBefore?: string;
  status?: (typeof followUpStatuses)[number] | 'ALL'; bucket?: (typeof followUpBuckets)[number];
  from?: string; to?: string; priority?: FollowUpPriority; q?: string;
};

export function isManualFollowUp(kind: string) {
  return kind === 'HUMAN' || kind === 'MANUAL';
}

export function followUpPermissions(actor: Principal, item: { status?: unknown; kind?: unknown; owner_user_id?: unknown }) {
  const canEdit = item.status === 'OPEN' && (actor.role !== 'AGENT' || item.owner_user_id === actor.id);
  return { can_edit: canEdit, can_cancel: canEdit && (actor.role !== 'AGENT' || isManualFollowUp(String(item.kind))) };
}

export function followUpTerminalDetail(tx: postgres.TransactionSql) {
  return tx`LEFT JOIN LATERAL (
    SELECT h.detail FROM follow_up_history h
    WHERE h.follow_up_id = f.id AND h.event_type = f.status AND f.status IN ('COMPLETED','CANCELLED')
    ORDER BY h.id DESC LIMIT 1
  ) terminal ON TRUE
  LEFT JOIN user_account completer ON completer.id=f.completed_by AND completer.organization_id=l.organization_id
  LEFT JOIN user_account canceller ON canceller.id=f.cancelled_by AND canceller.organization_id=l.organization_id`;
}

export async function listFollowUpWorkspace(tx: postgres.TransactionSql, actor: Principal, query: FollowUpQueueQuery) {
  if (query.from?.startsWith('0000-') || query.to?.startsWith('0000-') ||
    (query.from && query.to && query.from > query.to)) throw new HttpError(400, 'INVALID_DATE_RANGE');
  if(query.page&&query.cursor)throw new HttpError(400,'INVALID_PAGINATION');
  const limit = query.limit ?? 30;
  const cursor = decodeCursor(query.cursor);
  const search = query.q?.trim().normalize('NFKC').toLowerCase() ?? '';
  const status = query.status ?? (query.bucket === 'COMPLETED' ? 'COMPLETED' : 'OPEN');
  const [result] = await tx<{
    total: number;
    counts: { overdue: number; today: number; upcoming: number; completed: number };
    rows:Array<{id:string;cursor_at:string;status:string;kind:string;owner_user_id:string|null;priority_order:number}>;
  }[]>`
    WITH scoped AS (
      SELECT f.id, f.lead_id, f.status, f.due_at, zone.timezone,
        CASE WHEN ${!!query.page} THEN CASE f.priority WHEN 'HIGH' THEN 0 WHEN 'NORMAL' THEN 1 ELSE 2 END ELSE 0 END AS priority_order,
        CASE WHEN f.status<>'OPEN' THEN f.status
          WHEN f.due_at < statement_timestamp() THEN 'OVERDUE'
          WHEN due.local_date = (statement_timestamp() AT TIME ZONE zone.timezone)::date THEN 'TODAY'
          ELSE 'UPCOMING' END AS bucket
      FROM follow_up f
      JOIN lead l ON l.id=f.lead_id
      JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
      JOIN branch b ON b.id=l.branch_id AND b.organization_id=l.organization_id
      LEFT JOIN contact c ON c.id=l.contact_id AND c.organization_id=l.organization_id
      CROSS JOIN LATERAL (SELECT COALESCE(ca.follow_up_timezone,b.timezone) AS timezone) zone
      CROSS JOIN LATERAL (SELECT (f.due_at AT TIME ZONE zone.timezone)::date AS local_date) due
      WHERE ${leadOperationalScope(tx, actor)} AND l.lifecycle<>'ARCHIVED'
        AND (${actor.role !== 'AGENT'} OR f.owner_user_id=${actor.id})
        AND (${query.branchId ?? null}::uuid IS NULL OR l.branch_id=${query.branchId ?? null}::uuid)
        AND (${query.leadId ?? null}::uuid IS NULL OR l.id=${query.leadId ?? null}::uuid)
        AND (${query.priority ?? null}::text IS NULL OR f.priority=${query.priority ?? null})
        AND (${query.from ?? null}::date IS NULL OR due.local_date>=${query.from ?? null}::date)
        AND (${query.to ?? null}::date IS NULL OR due.local_date<=${query.to ?? null}::date)
        AND (${query.dueBefore ?? null}::text::timestamptz IS NULL OR f.due_at<=${query.dueBefore ?? null}::text::timestamptz)
        AND (${search}='' OR strpos(lower(normalize(c.name,NFKC)),${search})>0
          OR strpos(lower(normalize(f.note,NFKC)),${search})>0 OR l.id::text=${search})
    ), matching AS (
      SELECT * FROM scoped
      WHERE (${status}='ALL' OR status=${status})
        AND (${query.bucket ?? null}::text IS NULL OR bucket=${query.bucket ?? null})
    ), page AS (
      SELECT id, lead_id, bucket, timezone, due_at,priority_order
      FROM matching
      WHERE (${cursor?.timestamp ?? null}::text::timestamptz IS NULL OR
        (due_at,id)>(${cursor?.timestamp ?? null}::text::timestamptz,${cursor?.id ?? null}::uuid))
      ORDER BY due_at,priority_order,id LIMIT ${limit + 1} OFFSET ${query.page?(query.page-1)*limit:0}
    ), hydrated AS (
      SELECT f.id,f.lead_id,f.owner_user_id,f.due_at,f.due_at::text AS cursor_at,f.status,f.kind,f.priority,f.note,
        f.version,f.created_at,f.completed_by,f.completed_at,completer.name AS completed_by_name,
        f.cancelled_by,f.cancelled_at,canceller.name AS cancelled_by_name,
        terminal.detail->>'outcome' AS outcome,terminal.detail->>'reason' AS cancellation_reason,
        l.branch_id,l.campaign_id,c.name AS contact_name,ca.name AS campaign_name,page.timezone,page.bucket,page.priority_order
      FROM page JOIN follow_up f ON f.id=page.id JOIN lead l ON l.id=page.lead_id
      JOIN campaign ca ON ca.id=l.campaign_id
      LEFT JOIN contact c ON c.id=l.contact_id AND c.organization_id=l.organization_id
      ${followUpTerminalDetail(tx)}
    )
    SELECT (SELECT count(*)::int FROM matching) AS total,
      (SELECT json_build_object('overdue',count(*) FILTER(WHERE bucket='OVERDUE'),
        'today',count(*) FILTER(WHERE bucket='TODAY'),'upcoming',count(*) FILTER(WHERE bucket='UPCOMING'),
        'completed',count(*) FILTER(WHERE bucket='COMPLETED')) FROM scoped) AS counts,
      COALESCE((SELECT json_agg(h ORDER BY h.due_at,h.priority_order,h.id) FROM hydrated h),'[]'::json) AS rows`;
  const page=timestampPage(result!.rows.map(({priority_order:_priority,...row})=>row),limit);
  return {
    nextCursor:query.page?null:page.nextCursor, items:page.items.map(row=>({...row,...followUpPermissions(actor,row)})),
    counts: result!.counts, total: result!.total,
  };
}

export async function listAssignedFollowUpLeads(tx: postgres.TransactionSql, actor: Principal,
  query: { cursor?: string; limit?: number; q?: string }) {
  const limit = query.limit ?? 20;
  const cursor = decodeCursor(query.cursor);
  const search = query.q?.trim().normalize('NFKC').toLowerCase() ?? '';
  const leads = await tx`
    SELECT l.id,c.name AS contact_name,ca.name AS campaign_name,COALESCE(ca.follow_up_timezone,b.timezone) AS timezone,
      l.created_at::text AS cursor_at
    FROM lead l
    JOIN user_account assigned ON (assigned.id,assigned.branch_id,assigned.organization_id)=(l.assigned_agent_id,l.branch_id,l.organization_id)
      AND assigned.active AND assigned.credential_state='READY' AND assigned.role='AGENT'
    JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
    JOIN branch b ON b.id=l.branch_id AND b.organization_id=l.organization_id
    LEFT JOIN contact c ON c.id=l.contact_id AND c.organization_id=l.organization_id
    WHERE ${leadOperationalScope(tx, actor)} AND l.lifecycle<>'ARCHIVED'
      AND (${search}='' OR strpos(lower(normalize(c.name,NFKC)),${search})>0
        OR strpos(lower(normalize(ca.name,NFKC)),${search})>0 OR l.id::text=${search})
      AND (${cursor?.timestamp ?? null}::text::timestamptz IS NULL OR
        (l.created_at,l.id)<(${cursor?.timestamp ?? null}::text::timestamptz,${cursor?.id ?? null}::uuid))
    ORDER BY l.created_at DESC,l.id DESC LIMIT ${limit + 1}`;
  return timestampPage(leads, limit);
}
