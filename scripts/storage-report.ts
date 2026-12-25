import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createDatabase, type Database } from '../src/db.js';

/**
 * Where the database grows, and how many finished technical records are old. It only reads: nothing here deletes anything, because
 * how long records are kept is the owner's decision (docs/operations.md). Messages, consent, payments and audit are never candidates.
 */
export async function storageReport(db: Database, days = [90, 365]) {
  return db.begin('read only', async (tx) => {
    await tx`SET LOCAL statement_timeout='60s'`;
    const [size] = await tx`SELECT pg_database_size(current_database())::text AS bytes`;
    const largest = await tx`SELECT relname AS "table",pg_total_relation_size(oid)::text AS bytes,greatest(reltuples,0)::bigint::text AS "estimatedRows"
      FROM pg_class WHERE relkind='r' AND relnamespace='public'::regnamespace ORDER BY pg_total_relation_size(oid) DESC,relname LIMIT 12`;
    const finished = await tx`WITH record AS (
        SELECT 'ENDED_SESSION' AS kind,least(expires_at,revoked_at) AS at,0 AS bytes FROM user_session WHERE least(expires_at,revoked_at)<now()
        UNION ALL SELECT 'SUCCEEDED_JOB',updated_at,pg_column_size(payload) FROM background_job WHERE status='SUCCEEDED'
        UNION ALL SELECT 'PROCESSED_PROVIDER_EVENT_TEXT',received_at,pg_column_size(payload) FROM integration_event WHERE state IN ('PROCESSED','IGNORED')
      ) SELECT k.kind,d.days AS "olderThanDays",count(r.at)::text AS records,coalesce(sum(r.bytes),0)::text AS "contentBytes"
        FROM unnest(ARRAY['ENDED_SESSION','SUCCEEDED_JOB','PROCESSED_PROVIDER_EVENT_TEXT']) AS k(kind) CROSS JOIN unnest(${tx.array(days)}::int[]) AS d(days)
        LEFT JOIN record r ON r.kind=k.kind AND r.at<now()-make_interval(days=>d.days) GROUP BY k.kind,d.days ORDER BY k.kind,d.days`;
    return { databaseBytes: size!.bytes as string, largest: [...largest], finished: [...finished] };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = createDatabase();
  try { console.log(JSON.stringify({ event: 'storage_report', ...await storageReport(db) }, null, 1)); }
  catch { console.error(JSON.stringify({ event: 'storage_report_unavailable' })); process.exitCode = 1; }
  finally { await db.end(); }
}
