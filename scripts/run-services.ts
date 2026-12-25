// Runs the server and every background worker of one installation, each as its own process.
//
//   npm run start:all       the server and all workers
//   npm run start:workers   the workers only, when the server runs elsewhere
//
// A process that ends is started again after a growing wait. SIGTERM or Ctrl+C stops all of them together.
import { spawn, type ChildProcess } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { confirmCredentialKeys } from '../src/credential-stores.js';
import { createDatabase, type Database } from '../src/db.js';
import { databaseErrorCode, infrastructureError } from '../src/worker-isolation.js';

export type Service = { name: string; file: string };
type Report = (line: Record<string, unknown>) => void;

/** The list is the one in package.json, so a new worker needs no second registration. */
export async function platformServices(packageFile = 'package.json'): Promise<Service[]> {
  const { scripts } = JSON.parse(await readFile(packageFile, 'utf8')) as { scripts: Record<string, string> };
  return Object.entries(scripts).filter(([name]) => name === 'start' || name.startsWith('worker:'))
    .map(([name, command]) => ({ name: name === 'start' ? 'server' : name, file: command.replace(/^node /, '') }));
}

export const restartWait = (failures: number): number => Math.min(60_000, 1000 * 2 ** Math.min(failures - 1, 6));
const workerPool = () => process.env.WORKER_DB_POOL_SIZE || '3';

/** Stops a start that could only fail or do harm: missing migrations, or a key that does not belong to this database. */
export async function confirmInstallation(db: Database, services: Service[], report: Report, directory = 'migrations'): Promise<void> {
  const files = (await readdir(directory)).filter((name) => /^\d+_.*\.sql$/.test(name));
  const known = (await db`SELECT to_regclass('public.schema_migration') IS NOT NULL AS present`)[0]!.present
    ? new Set((await db`SELECT version FROM schema_migration`).map((row) => row.version as string)) : new Set<string>();
  const pending = files.filter((file) => !known.has(file)).length;
  if (pending) throw new Error(`MIGRATIONS_PENDING ${pending}. Run npm run db:migrate first.`);
  if (process.env.CREDENTIAL_ENCRYPTION_KEY) await confirmCredentialKeys(db);
  const [limit] = await db`SELECT current_setting('max_connections')::int-current_setting('superuser_reserved_connections')::int-current_setting('reserved_connections')::int AS available`;
  const most = services.reduce((sum, { name }) => sum + Number(name === 'server' ? process.env.DB_POOL_SIZE || 10 : workerPool()), 0);
  report({ event: 'connection_budget', most, available: limit!.available, enough: most <= limit!.available });
}

export function runServices(services: Service[], { env = process.env, report = (line) => { process.stdout.write(`${JSON.stringify(line)}\n`); },
  wait = restartWait, steadyAfter = 60_000, stopWithin = 20_000, preload = [] }: {
  env?: NodeJS.ProcessEnv; report?: Report; /** Modules loaded into every process before its own code. */ preload?: string[]; wait?: (failures: number) => number; steadyAfter?: number; stopWithin?: number } = {}) {
  const running = new Map<string, ChildProcess>();
  const waiting = new Set<NodeJS.Timeout>();
  let stopping = false;
  const start = (service: Service, failures: number): void => {
    const since = performance.now();
    const child = spawn(process.execPath, [...[new URL('./service-stop.js', import.meta.url).href, ...preload].flatMap((module) => ['--import', module]), service.file], {
      env: service.name === 'server' ? env : { ...env, DB_POOL_SIZE: workerPool() },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
    running.set(service.name, child);
    report({ event: 'service_started', name: service.name, pid: child.pid });
    child.once('error', () => child.emit('exit', null, null));
    child.once('exit', (code, signal) => {
      running.delete(service.name);
      if (stopping) { report({ event: 'service_stopped', name: service.name, code, signal }); return; }
      // One that worked for a while and then ended starts again at once. One that keeps ending waits longer each time.
      const count = performance.now() - since >= steadyAfter ? 1 : failures + 1;
      const pause = wait(count);
      report({ level: 'error', event: 'service_ended', name: service.name, code, signal, failures: count, restartInMs: pause });
      const timer = setTimeout(() => { waiting.delete(timer); start(service, count); }, pause);
      waiting.add(timer);
    });
  };
  for (const service of services) start(service, 0);
  return {
    running,
    async stop(): Promise<void> {
      if (stopping) return;
      stopping = true;
      for (const timer of waiting) clearTimeout(timer);
      const children = [...running.values()];
      const ended = Promise.all(children.map((child) => new Promise((done) => child.once('exit', done))));
      for (const child of children) if (child.connected) child.send('stop', () => undefined);
      const patience = new AbortController();
      await Promise.race([ended, delay(stopWithin, undefined, { signal: patience.signal }).catch(() => undefined)]);
      patience.abort();
      // The queues hand unfinished work to the next start, so ending a process that does not answer loses nothing.
      for (const child of running.values()) child.kill('SIGKILL');
      await ended;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report: Report = (line) => { process.stdout.write(`${JSON.stringify(line)}\n`); };
  const services = (await platformServices()).filter(({ name }) => !process.argv.includes('--workers') || name !== 'server');
  const db = createDatabase();
  try {
    for (let attempt = 1; ; attempt += 1) try { await confirmInstallation(db, services, report); break; } catch (error) {
      if (!infrastructureError(error) || attempt === 30) throw error;
      report({ level: 'error', event: 'database_not_ready', code: databaseErrorCode(error) });
      await delay(2000);
    }
    const platform = runServices(services, { report });
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void platform.stop());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'The platform could not start'}\n`);
    process.exitCode = 1;
  } finally { await db.end(); }
}
