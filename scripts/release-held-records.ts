import { createDatabase } from '../src/db.js';
import { releaseHeldRecords } from '../src/worker-isolation.js';

// After the cause is fixed: npm run release:records -- <queue> [record id]
const [queue, recordId, ...rest] = process.argv.slice(2);
if (!queue || !/^[A-Z][A-Z0-9_]{1,60}$/.test(queue) || rest.length) {
  console.error(JSON.stringify({ event: 'worker_records_release_refused', code: 'QUEUE_NAME_REQUIRED' })); process.exit(1);
}
const db = createDatabase();
try { console.log(JSON.stringify({ event: 'worker_records_released', queue, released: await releaseHeldRecords(db, queue, recordId) })); }
catch { console.error(JSON.stringify({ event: 'worker_records_release_failed' })); process.exitCode = 1; }
finally { await db.end(); }
