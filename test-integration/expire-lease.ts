import assert from 'node:assert/strict';
import type { Database } from '../src/db.js';

/** Ends the lease of work a worker has already started. A very short lease instead would depend on the machine's speed:
 * when it ends before the external call begins, the call never happens and the test waits forever. */
export async function expireLease(db: Database, table: string, id: string) {
  const ended = await db.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role=replica`;
    return tx`UPDATE ${tx(table)} SET lease_until=clock_timestamp()-interval '1 second' WHERE id=${id} AND state='RUNNING' RETURNING id`;
  });
  assert.equal(ended.length, 1, `No running work in ${table}`);
}
