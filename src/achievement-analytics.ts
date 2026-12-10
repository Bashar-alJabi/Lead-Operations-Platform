import type postgres from 'postgres';
import { financialCohortScope, reportingPayments, type FinancialMode } from './financial-reporting.js';
import { leadPredicate, type LeadFilter, type PreparedLeadFilter } from './lead-query.js';
import { HttpError, type Principal } from './security.js';

export const reportingPeriods = ['TODAY', 'WEEK', 'MONTH', 'CUSTOM'] as const;
export type ReportingPeriod = typeof reportingPeriods[number];
export const achievementMetrics = ['ENROLLMENTS', 'PAYMENT_CONFIRMATIONS', 'BANK_SETTLEMENTS', 'COMPLETED_FOLLOW_UPS'] as const;
export type AchievementMetric = typeof achievementMetrics[number];

export type AnalyticsPeriod = {
  timezone: string;
  from: string;
  to: string;
  comparisonFrom: string;
  comparisonTo: string;
  startAt: string;
  endAt: string;
  endInclusiveAt: string;
  comparisonStartAt: string;
  comparisonEndAt: string;
};

export function calendarDates(period: AnalyticsPeriod) {
  return { from: period.from, to: period.to, comparisonFrom: period.comparisonFrom, comparisonTo: period.comparisonTo };
}

export async function resolveAnalyticsPeriod(tx: postgres.TransactionSql, actor: Principal, q: LeadFilter,
  period: ReportingPeriod, from?: string, to?: string): Promise<AnalyticsPeriod> {
  const invalidWindow=period==='CUSTOM'? !from || !to || from.startsWith('0000-') || from>to : from!==undefined || to!==undefined;
  if (invalidWindow) {
    throw new HttpError(400, 'INVALID_DATE_RANGE');
  }
  const branch = q.branchId ?? actor.branchId;
  const result = await tx<AnalyticsPeriod[]>`
    WITH zone AS (
      SELECT coalesce((
        SELECT b.timezone FROM branch b WHERE b.organization_id=${actor.organizationId}
          AND b.id=coalesce(${branch}::uuid, (
            SELECT c.branch_id FROM campaign c WHERE c.id=${q.campaignId ?? null} AND c.organization_id=b.organization_id
          ))
      ), 'UTC') AS timezone
    ), clock AS (
      SELECT timezone, (statement_timestamp() AT TIME ZONE timezone)::date AS today FROM zone
    ), dates AS (
      SELECT timezone, CASE ${period} WHEN 'TODAY' THEN today WHEN 'WEEK' THEN date_trunc('week',today)::date
        WHEN 'MONTH' THEN date_trunc('month',today)::date ELSE ${from ?? null}::date END AS first_day,
        coalesce(${to ?? null}::date,today) AS last_day
      FROM clock
    ), comparison_end AS (
      SELECT *,CASE ${period} WHEN 'MONTH' THEN least(first_day-1,(first_day-interval '1 month')::date+(last_day-first_day))
          WHEN 'WEEK' THEN last_day-7 ELSE first_day-1 END AS comparison_last
      FROM dates
    ), comparison AS (
      SELECT *,comparison_last-(last_day-first_day) AS comparison_first FROM comparison_end
    )
    SELECT timezone,first_day::text AS "from",last_day::text AS "to",
      comparison_first::text AS "comparisonFrom",comparison_last::text AS "comparisonTo",
      (first_day::timestamp AT TIME ZONE timezone)::text AS "startAt",
      ((last_day+1)::timestamp AT TIME ZONE timezone)::text AS "endAt",
      (((last_day+1)::timestamp AT TIME ZONE timezone)-interval '1 microsecond')::text AS "endInclusiveAt",
      (comparison_first::timestamp AT TIME ZONE timezone)::text AS "comparisonStartAt",
      ((comparison_last+1)::timestamp AT TIME ZONE timezone)::text AS "comparisonEndAt"
    FROM comparison`;
  const range=result[0]!;
  if(range.comparisonFrom.endsWith(' BC'))throw new HttpError(400,'INVALID_DATE_RANGE');
  return range;
}

export function achievementCtes(tx: postgres.TransactionSql, actor: Principal, q: LeadFilter,
  field: PreparedLeadFilter, period: AnalyticsPeriod, metric?: AchievementMetric) {
  const author = actor.role === 'AGENT' ? actor.id : q.assignedAgentId ?? null;
  const window = (column: string) => {
    const time = tx(column);
    return tx`(${time}>=${period.startAt}::text::timestamptz AND ${time}<${period.endAt}::text::timestamptz
      ${metric ? tx`` : tx`OR ${time}>=${period.comparisonStartAt}::text::timestamptz AND ${time}<${period.comparisonEndAt}::text::timestamptz`})`;
  };
  const financial = tx`
    SELECT p.id,p.lead_id,p.branch_id,p.campaign_id,event.metric,event.event_at,p.mode,p.currency,p.amount,p.provider,p.archived,
      NULL::uuid AS author_id
    FROM reported_payments p
    LEFT JOIN payment_record r ON r.id=p.id AND p.provider='BANK_TRANSFER'
    LEFT JOIN bank_transfer_confirmation b ON (b.id,b.request_id)=(r.bank_confirmation_id,r.bank_request_id)
    CROSS JOIN LATERAL (VALUES
      ('ENROLLMENTS',p.enrolled_at),('PAYMENT_CONFIRMATIONS',p.confirmed_at),('BANK_SETTLEMENTS',b.settled_at)
    ) AS event(metric,event_at)
    WHERE p.state='CONFIRMED' AND ${window('event_at')} AND (${metric ?? null}::text IS NULL OR event.metric=${metric ?? null})`;
  const human = tx`
    SELECT f.id,l.id AS lead_id,l.branch_id,l.campaign_id,'COMPLETED_FOLLOW_UPS' AS metric,
      f.completed_at AS event_at,NULL::text AS mode,NULL::text AS currency,NULL::numeric AS amount,
      NULL::text AS provider,false AS archived,f.completed_by AS author_id
    FROM follow_up f JOIN lead l ON l.id=f.lead_id LEFT JOIN contact c ON c.id=l.contact_id
    JOIN user_account u ON (u.id,u.organization_id)=(f.completed_by,l.organization_id)
    WHERE f.status='COMPLETED' AND f.kind='HUMAN' AND ${window('completed_at')}
      AND (${author}::uuid IS NULL OR f.completed_by=${author}) AND ${leadPredicate(tx,actor,q,field)}`;
  if (metric === 'COMPLETED_FOLLOW_UPS') return tx`WITH events AS (${human})`;
  return tx`WITH reporting_scope AS MATERIALIZED (
      SELECT l.id,l.branch_id,l.campaign_id FROM lead l LEFT JOIN contact c ON c.id=l.contact_id
      WHERE ${leadPredicate(tx,actor,financialCohortScope(q),field)}
    ), reported_payments AS (${reportingPayments(tx,actor,q,'reporting_scope')}),
    events AS MATERIALIZED (${financial} ${metric ? tx`` : tx`UNION ALL ${human}`})`;
}

export function achievementSummary(tx: postgres.TransactionSql, period: AnalyticsPeriod, modes: readonly FinancialMode[]) {
  const financialCounts = tx`'enrollments',(count(*) FILTER(WHERE metric='ENROLLMENTS'))::text,
    'paymentConfirmations',(count(*) FILTER(WHERE metric='PAYMENT_CONFIRMATIONS'))::text,
    'bankSettlements',(count(*) FILTER(WHERE metric='BANK_SETTLEMENTS'))::text`;
  return tx`
    , days AS (
      SELECT ${period.from}::date AS first_day,${period.to}::date AS last_day,
        ${period.comparisonFrom}::date AS comparison_first,${period.comparisonTo}::date AS comparison_last,
        greatest(1,ceil((${period.to}::date-${period.from}::date+1)/14.0)::integer) AS step
    ), tabulated AS MATERIALIZED (
      SELECT e.metric,e.mode,e.currency,e.amount,CASE WHEN event_at>=${period.startAt}::text::timestamptz THEN 'current' ELSE 'comparison' END AS period,
        ((event_at AT TIME ZONE ${period.timezone})::date -
          CASE WHEN event_at>=${period.startAt}::text::timestamptz THEN first_day ELSE comparison_first END)/step AS bucket
      FROM events e CROSS JOIN days
    ), counts AS (
      SELECT period,bucket,coalesce(mode,'HUMAN') AS series,count(*) FILTER(WHERE metric='COMPLETED_FOLLOW_UPS')::text AS completed_follow_ups,
        jsonb_build_object(${financialCounts}) AS financial
      FROM tabulated GROUP BY period,bucket,mode
    ), bins AS (
      SELECT n,first_day+n*step AS first_day,least(last_day,first_day+(n+1)*step-1) AS last_day,
        CASE WHEN comparison_first+n*step<=comparison_last THEN comparison_first+n*step END AS comparison_first,
        CASE WHEN comparison_first+n*step<=comparison_last THEN least(comparison_last,comparison_first+(n+1)*step-1) END AS comparison_last
      FROM days CROSS JOIN LATERAL generate_series(0,(last_day-first_day)/step) bins(n)
    ), modes AS (
      SELECT unnest(${tx.array([...modes])}::text[]) AS mode
    ), windows AS (SELECT unnest(ARRAY['current','comparison']) AS name),
    bin_windows AS (
      SELECT n,name,jsonb_build_object(
        'completedFollowUps',coalesce((SELECT c.completed_follow_ups FROM counts c WHERE c.period=name AND c.bucket=n AND c.series='HUMAN'),'0'),
        'financialByMode',(SELECT jsonb_agg(jsonb_build_object('mode',m.mode) ||
          coalesce(c.financial,'{"enrollments":"0","paymentConfirmations":"0","bankSettlements":"0"}'::jsonb) ORDER BY m.mode)
          FROM modes m LEFT JOIN counts c ON (c.period,c.bucket,c.series)=(name,n,m.mode))) AS stats
      FROM bins CROSS JOIN windows
    ), revenue AS (
      SELECT mode,currency,sum(amount)::text AS amount,count(*)::text AS payments
      FROM tabulated WHERE period='current' AND metric='PAYMENT_CONFIRMATIONS' GROUP BY mode,currency
    )
    SELECT statement_timestamp() AS "asOf",
      (SELECT count(*)::text FROM tabulated WHERE period='current' AND metric='COMPLETED_FOLLOW_UPS') AS "completedFollowUps",
      (SELECT jsonb_agg(
        jsonb_build_object('mode',m.mode,'revenue',coalesce((SELECT jsonb_agg(jsonb_build_object(
           'currency',r.currency,'amount',r.amount,'payments',r.payments) ORDER BY r.currency) FROM revenue r WHERE r.mode=m.mode),'[]'::jsonb))
        || (SELECT jsonb_build_object(${financialCounts}) FROM tabulated WHERE period='current' AND mode=m.mode)
        ORDER BY m.mode) FROM modes m) AS "financialByMode",
      (SELECT jsonb_agg(jsonb_build_object('from',b.first_day,'to',b.last_day,'comparisonFrom',b.comparison_first,'comparisonTo',b.comparison_last,
        'current',cur.stats,'comparison',prev.stats) ORDER BY b.n)
       FROM bins b JOIN bin_windows cur ON (cur.n,cur.name)=(b.n,'current')
       JOIN bin_windows prev ON (prev.n,prev.name)=(b.n,'comparison')) AS trend`;
}
