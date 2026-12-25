import type postgres from 'postgres';
import type { Database } from './db.js';

export function databaseErrorCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : null;
}
// Another transaction won. The same work is safe to run again and says nothing about the record itself.
export function contentionError(error: unknown): boolean {
  return ['40P01','40001','55P03'].includes(databaseErrorCode(error) ?? '');
}
const networkCodes = new Set(['CONNECTION_CLOSED','CONNECTION_ENDED','CONNECTION_DESTROYED','CONNECT_TIMEOUT',
  'ECONNREFUSED','ECONNRESET','ECONNABORTED','EPIPE','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN']);
// The database or its connection is unavailable. No record may be blamed, counted or parked for it.
export function infrastructureError(error: unknown): boolean {
  const code = databaseErrorCode(error) ?? '';
  // 57014 is a cancelled statement: one record that is too slow must be isolated like any other failure.
  return networkCodes.has(code) || (/^(?:08|53|57|58)[0-9A-Z]{3}$/.test(code) && code !== '57014');
}

export const recordFailureLimit = 5;
export type RecordQueue = 'SOURCE_EVALUATION'|'SOURCE_INTAKE'|'AI_FOLLOWUP_SCHEDULE'|'AI_FOLLOWUP_FINALIZATION'|'OUTBOUND_SETTLEMENT';

// Exclude records that wait for their next try or for a person, so the records behind them keep moving.
export function notHeldBack(tx: postgres.TransactionSql, queue: RecordQueue, recordId: postgres.PendingQuery<postgres.Row[]>) {
  return tx`NOT EXISTS(SELECT 1 FROM worker_record_failure held WHERE held.queue=${queue} AND held.record_id=${recordId}::text
    AND (held.parked_at IS NOT NULL OR held.retry_at>now()))`;
}

function recordErrorCode(error: unknown): string {
  const code = databaseErrorCode(error);
  if (code && /^[0-9A-Z]{5}$/.test(code)) return `DATABASE_${code}`;
  // Only a coded application error is stored. Free text can contain customer data.
  if (error instanceof Error && /^[A-Z][A-Z0-9_]{1,79}$/.test(error.message)) return error.message;
  return 'RECORD_PROCESSING_FAILED';
}

// Runs one queue step. `mark` names the record as soon as it is chosen; a failure after that is stored for that record
// in its own transaction, with growing delays. At the limit `park` moves the record into its own review state; without
// one, or when that fails too, the record stays held here and appears in worker health.
export async function isolatedStep(db: Database, queue: RecordQueue,
  work: (mark: (recordId: string) => void) => Promise<boolean>,
  park?: (tx: postgres.TransactionSql, recordId: string) => Promise<void>): Promise<boolean> {
  let chosen: string | null = null;
  const marked = () => chosen;
  try {
    const worked = await work((id) => { chosen = id; });
    const record = marked();
    if (record !== null) await db`DELETE FROM worker_record_failure WHERE queue=${queue} AND record_id=${record} AND parked_at IS NULL`;
    return worked;
  } catch (error) {
    const record = marked();
    if (record === null || infrastructureError(error)) throw error;
    const counted = contentionError(error) ? 0 : 1; const code = recordErrorCode(error);
    const failure = (await db`INSERT INTO worker_record_failure AS f(queue,record_id,failures,error_code,retry_at)
      VALUES(${queue},${record},${counted},${code},clock_timestamp()+${counted ? 30 : 5}::integer*interval '1 second')
      ON CONFLICT(queue,record_id) DO UPDATE SET error_code=EXCLUDED.error_code,last_failed_at=clock_timestamp(),
        failures=LEAST(f.failures+${counted}::integer,${recordFailureLimit}::integer),
        retry_at=clock_timestamp()+CASE WHEN ${counted}::integer=0 THEN 5 ELSE LEAST(1800,30*2^f.failures) END*interval '1 second',
        parked_at=CASE WHEN f.failures+${counted}::integer>=${recordFailureLimit}::integer THEN COALESCE(f.parked_at,clock_timestamp()) END
      RETURNING parked_at`)[0]!;
    process.stderr.write(JSON.stringify({ event: 'worker_record_failed', queue, code, parked: !!failure.parked_at }) + '\n');
    if (failure.parked_at && park) {
      try {
        await db.begin(async (tx) => { await park(tx, record);
          await tx`DELETE FROM worker_record_failure WHERE queue=${queue} AND record_id=${record}`; });
      } catch (parkError) {
        if (infrastructureError(parkError)) throw parkError;
        process.stderr.write(JSON.stringify({ event: 'worker_record_held', queue, code: recordErrorCode(parkError) }) + '\n');
      }
    }
    return true;
  }
}

// The record returns to its queue with a clean count. The worker applies every current rule again; nothing is processed here.
export async function releaseHeldRecords(db: Database, queue: string, recordId?: string): Promise<number> {
  return (await db`DELETE FROM worker_record_failure WHERE queue=${queue} AND parked_at IS NOT NULL
    AND (${recordId ?? null}::text IS NULL OR record_id=${recordId ?? null})`).count;
}

export type WorkerStep = readonly [name: string, step: () => Promise<boolean>];
// Every round gives each step one turn, so one long queue cannot delay the others. A failing step sits out the rest of
// this cycle while the others continue. An unavailable database ends the cycle: every step would fail.
export async function runWorkerSteps(steps: readonly WorkerStep[], rounds: number, stopping: () => boolean): Promise<boolean> {
  const active = new Map(steps); let successful = true;
  for (let round = 0; round < rounds && active.size && !stopping(); round++) {
    let worked = false;
    for (const [name, step] of [...active]) {
      if (stopping()) break;
      try { if (await step()) worked = true; }
      catch (error) {
        successful = false; active.delete(name);
        process.stderr.write(JSON.stringify({ event: 'worker_step_failed', step: name, code: recordErrorCode(error) }) + '\n');
        if (infrastructureError(error)) return false;
      }
    }
    if (!worked) break;
  }
  return successful;
}
