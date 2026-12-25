import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createDatabase, type Database } from '../src/db.js';

export function splitStatements(source: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let quote: "'" | '"' | null = null;
  let dollar: string | null = null;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (dollar) {
      if (source.startsWith(dollar, i)) { i += dollar.length - 1; dollar = null; }
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (next === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (char === '-' && next === '-') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(source.slice(i))?.[0];
      if (tag) { dollar = tag; i += tag.length - 1; continue; }
    }
    if (char === ';') { const statement = source.slice(start, i).trim();
      if (statement) statements.push(statement); start = i + 1; }
  }
  if (quote || dollar || blockComment) throw new Error('UNTERMINATED_MIGRATION_SQL');
  const last = source.slice(start).trim();
  if (last) statements.push(last);
  return statements;
}

const runnerLock = 82944601;
// The first line of a file that builds large indexes while people work. Everything else runs in one transaction per file.
const outsideTransaction = '-- migrate: outside transaction';
const indexStatement = /^(CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS|DROP\s+INDEX\s+CONCURRENTLY\s+IF\s+EXISTS)\s+([a-z_][a-z_0-9]*)\b/i;

/** Identifies the content of a migration. Line endings differ between computers and do not count. */
export function migrationFingerprint(source: string): string {
  return createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
}

type Migration = { file: string; source: string; fingerprint: string };

/** Stops before anything changes when a published file was edited, or when the database is ahead of this version of the code. */
async function checkHistory(db: Database, migrations: Migration[]): Promise<Set<string>> {
  await db`CREATE TABLE IF NOT EXISTS schema_migration (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  await db`ALTER TABLE schema_migration ADD COLUMN IF NOT EXISTS fingerprint text`;
  const applied = await db<{ version: string; fingerprint: string | null }[]>`SELECT version,fingerprint FROM schema_migration ORDER BY version`;
  const known = new Map(migrations.map((migration) => [migration.file, migration]));
  const missing = applied.filter((row) => !known.has(row.version)).map((row) => row.version);
  if (missing.length) throw new Error(`MIGRATION_FILE_MISSING ${missing.join(', ')}. This database was migrated by a newer version of the platform.`);
  const changed = applied.filter((row) => row.fingerprint !== null && row.fingerprint !== known.get(row.version)!.fingerprint).map((row) => row.version);
  if (changed.length) throw new Error(`MIGRATION_FILE_CHANGED ${changed.join(', ')}. Restore the published file and add a new migration instead.`);
  // Files applied before fingerprints existed get one now, and are checked from here on.
  for (const { version } of applied.filter((row) => row.fingerprint === null))
    await db`UPDATE schema_migration SET fingerprint=${known.get(version)!.fingerprint} WHERE version=${version} AND fingerprint IS NULL`;
  return new Set(applied.map((row) => row.version));
}

async function applyInTransaction(db: Database, { file, source, fingerprint }: Migration, lockWait: string): Promise<boolean> {
  return db.begin(async (tx) => {
    // Wait for another runner as long as it needs. Only the locks on tables in use are limited.
    await tx`SELECT pg_advisory_xact_lock(${runnerLock})`;
    if ((await tx`SELECT 1 FROM schema_migration WHERE version = ${file}`).length) return false;
    await tx`SELECT set_config('lock_timeout', ${lockWait}, true)`;
    for (const statement of splitStatements(source)) await tx.unsafe(statement);
    await tx`INSERT INTO schema_migration (version, fingerprint) VALUES (${file}, ${fingerprint})`;
    return true;
  });
}

async function applyIndexes(db: Database, { file, source, fingerprint }: Migration): Promise<boolean> {
  const statements = splitStatements(source).map((statement) => statement.replace(/^(?:\s*--[^\n]*\n)+\s*/, ''));
  if (statements.some((statement) => !indexStatement.test(statement))) throw new Error(`MIGRATION_ONLY_INDEXES_OUTSIDE_TRANSACTION ${file}`);
  const session = await db.reserve();
  try {
    await session`SELECT pg_advisory_lock(${runnerLock})`;
    if ((await session`SELECT 1 FROM schema_migration WHERE version = ${file}`).length) return false;
    for (const statement of statements) {
      const name = indexStatement.exec(statement)![2]!;
      // An interrupted build leaves an unusable index behind, and IF NOT EXISTS would keep it.
      const broken = await session`SELECT 1 FROM pg_index WHERE indexrelid=to_regclass(${name}) AND NOT indisvalid`;
      if (broken.length) await session.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS "${name}"`);
      await session.unsafe(statement);
    }
    await session`INSERT INTO schema_migration (version, fingerprint) VALUES (${file}, ${fingerprint})`;
    return true;
  } finally {
    await session`SELECT pg_advisory_unlock_all()`.catch(() => undefined);
    session.release();
  }
}

export async function migrate({ db = createDatabase(), directory = 'migrations', lockWait = '5s', attempts = 6, pause = 2000,
  report = (line: string) => { process.stdout.write(`${line}\n`); } }: {
  db?: Database; directory?: string; lockWait?: string; attempts?: number; pause?: number; report?: (line: string) => void } = {}): Promise<void> {
  try {
    const [encoding] = await db`SELECT current_setting('server_encoding') AS name`;
    if (encoding?.name !== 'UTF8') throw new Error('UTF8 database required before migration. Restore into a new UTF8 database first.');
    const files = (await readdir(directory)).filter((name) => /^\d+_.*\.sql$/.test(name)).sort();
    const migrations = await Promise.all(files.map(async (file) => {
      const source = await readFile(join(directory, file), 'utf8');
      return { file, source, fingerprint: migrationFingerprint(source) };
    }));
    const applied = await checkHistory(db, migrations);
    for (const migration of migrations.filter(({ file }) => !applied.has(file))) {
      const indexes = migration.source.trimStart().startsWith(outsideTransaction);
      for (let attempt = 1; ; attempt += 1) {
        try {
          if (await (indexes ? applyIndexes(db, migration) : applyInTransaction(db, migration, lockWait))) report(`Applied ${migration.file}`);
          break;
        } catch (error) {
          if ((error as { code?: string }).code !== '55P03') throw error;
          if (attempt >= attempts) throw new Error(`MIGRATION_TABLE_IN_USE ${migration.file}. Nothing of it was applied. Try again when fewer people are working.`);
          // Waiting longer would make everyone else queue behind the migration. Step aside, then ask again.
          await delay(pause * attempt);
        }
      }
    }
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  migrate().catch((error) => { process.stderr.write(`${error}\n`); process.exitCode = 1; });
}
