import type {Database} from './db.js';

export const expectedWorkers = [
  'ai-worker',
  'automation-worker',
  'export-worker',
  'google-capture-worker',
  'google-export-worker',
  'handoff-sla-worker',
  'identity-worker',
  'import-worker',
  'media-worker',
  'messaging-events-worker',
  'messaging-worker',
  'notification-email-worker',
  'notification-worker',
  'payment-worker',
  'source-retrieval-worker',
  'source-retrieval-worker.evaluationTick',
  'source-retrieval-worker.intakeTick',
  'source-retrieval-worker.historyTick',
  'source-retrieval-worker.historyImportTick',
] as const;
type Worker = typeof expectedWorkers[number];
const pulses = new WeakMap<Database,Map<Worker,{at:number;successful:boolean}>>();

export async function recordWorkerPulse(db:Database,name:Worker,successful:boolean) {
  const local=pulses.get(db) ?? new Map<Worker,{at:number;successful:boolean}>();
  pulses.set(db,local);
  const last=local.get(name);
  if(last?.successful===successful && performance.now()-last.at<30_000)return;
  local.set(name,{at:performance.now(),successful});
  try {
    await db.begin(async tx=>{
      await tx`SET LOCAL statement_timeout = '2s'`;
      await tx`INSERT INTO worker_pulse(name,successful,finished_at) VALUES(${name},${successful},clock_timestamp())
        ON CONFLICT(name) DO UPDATE SET successful=excluded.successful,finished_at=excluded.finished_at
        WHERE worker_pulse.finished_at < excluded.finished_at`;
    });
  } catch {
    process.stderr.write(JSON.stringify({event:'worker_pulse_unavailable',name})+'\n');
  }
}

export async function workerHealth(db:Database,thresholdSeconds=300) {
  if(!Number.isSafeInteger(thresholdSeconds)||thresholdSeconds<60)throw Error('Invalid worker alert threshold');
  const pulses=await db<{name:string;successful:boolean;stale:boolean}[]>`
    SELECT name,successful,finished_at < now()-make_interval(secs=>${thresholdSeconds}) AS stale FROM worker_pulse`;
  const queues=await db<{name:string;seconds:number}[]>`
    SELECT name,floor(extract(epoch FROM now()-due))::float8 AS seconds
    FROM operation_queue_due WHERE due<=now() ORDER BY seconds DESC`;
  const missing=expectedWorkers.filter(name=>!pulses.some(row=>row.name===name));
  const failed=pulses.filter(row=>!row.successful).map(row=>row.name);
  const stale=pulses.filter(row=>row.stale).map(row=>row.name);
  const overdue=queues.filter(row=>row.seconds>=thresholdSeconds);
  // Records that keep failing are held aside so the queue behind them moves. Held ones wait for a person.
  const records=await db<{queue:string;retrying:number;held:number}[]>`
    SELECT queue,count(*) FILTER (WHERE parked_at IS NULL)::integer AS retrying,count(*) FILTER (WHERE parked_at IS NOT NULL)::integer AS held
    FROM worker_record_failure GROUP BY queue ORDER BY queue`;
  return {missing,failed,stale,queues,records,
    ok:!missing.length&&!failed.length&&!stale.length&&!overdue.length&&!records.some(row=>row.held)};
}
