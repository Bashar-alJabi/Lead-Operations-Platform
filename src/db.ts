import postgres from 'postgres';
import { isProduction, requiredEnv } from './config.js';

export type Database = ReturnType<typeof postgres>;
const isolatedTestDatabases = new WeakSet<Database>();

export function createDatabase(url = requiredEnv('DATABASE_URL')): Database {
  // The connections of one process at most. docs/operations.md has the budget for the server and its workers together.
  const max = Number(process.env.DB_POOL_SIZE || 10);
  if (!Number.isInteger(max) || max < 3 || max > 100) throw new Error('DB_POOL_SIZE must be a whole number from 3 to 100');
  const db = postgres(url, {
    max,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: true,
  });
  if (!isProduction && url === process.env.TEST_DATABASE_URL) {
    const target = new URL(url);
    if (['postgres:', 'postgresql:'].includes(target.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
        && target.pathname === '/lead_operations_test' && db.options.database === 'lead_operations_test'
        && !target.searchParams.has('database')
        && !db.options.path && db.options.host.length === 1 && ['127.0.0.1', 'localhost', '::1'].includes(db.options.host[0] ?? '')) {
      isolatedTestDatabases.add(db);
    }
  }
  return db;
}

export function isIsolatedTestDatabase(db: Database): boolean {
  return isolatedTestDatabases.has(db);
}
