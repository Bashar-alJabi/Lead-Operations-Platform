// A complete platform for guided review, on this computer only and apart from every other database.
//
//   npm run review:start     prepares it the first time (a few minutes), then starts it
//   npm run review:stop      stops it and keeps its data
//   npm run review:status    says what is running
//   npm run review:reset     deletes only this environment and prepares it again
//
// It never reads .env, and everything it owns is in .local/review-environment. See docs/review-environment.md.
import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { platformServices, runServices } from '../run-services.js';
import { databaseUser, publicOrigin, readRecord, reviewDatabase, reviewEnvironment, reviewFiles, reviewMailbox, reviewRoot, reviewSettings, reviewStatus, running, settingsFormat, writeRecord,
  type ReviewSettings, type ReviewStatus } from './settings.js';

const module = (name: string) => new URL(name, import.meta.url);

function databaseServer({ ports, databasePassword }: ReviewSettings) {
  let log = '';
  const server = new EmbeddedPostgres({ databaseDir: reviewFiles.data, user: databaseUser, password: databasePassword, port: ports.database, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: (line: unknown) => { log = (log + String(line)).slice(-4000); }, onError: (line: unknown) => { log = (log + String(line)).slice(-4000); } });
  const control = join('node_modules', '@embedded-postgres', `windows-${process.arch}`, 'native', 'bin', 'pg_ctl.exe');
  const orderly = () => new Promise<boolean>((done) => spawn(control, ['stop', '-D', reviewFiles.data, '-m', 'fast', '-w', '-t', '30'], { windowsHide: true, stdio: 'ignore' })
    .on('error', () => done(false)).on('exit', (code) => done(code === 0)));
  return {
    async start(): Promise<void> {
      const first = !existsSync(join(reviewFiles.data, 'PG_VERSION'));
      if (first) await server.initialise();
      // A computer that was switched off can leave the database of this environment running or marked as running.
      else if (existsSync(join(reviewFiles.data, 'postmaster.pid')) && existsSync(control)) await orderly();
      try { await server.start(); } catch (error) { throw new Error(`The review database did not start: ${log.slice(-600)}`, { cause: error }); }
      if (first) await server.createDatabase(reviewDatabase);
    },
    // On Windows the library ends the server by force. Asking the server first keeps its last commits.
    async stop(): Promise<void> { if (!existsSync(control) || !await orderly()) await server.stop(); },
  };
}

/** Runs until asked to stop: the database, the simulator, the server and every worker. */
async function supervise(): Promise<void> {
  const settings = reviewSettings(), env = reviewEnvironment(settings);
  // This process opens credentials to sign simulated callbacks. It must not see any other installation either.
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  Object.assign(process.env, env);
  const report = (line: Record<string, unknown>) => { process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...line })}\n`); };
  const say = (state: ReviewStatus['state'], step?: string) => writeRecord(reviewFiles.status, { pid: process.pid, state, ...(step ? { step } : {}), at: new Date().toISOString() } satisfies ReviewStatus);
  const run = (file: string, options: string[] = []) => new Promise<void>((done, fail) => spawn(process.execPath, [...options, fileURLToPath(module(file))], { env, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] })
    .on('error', fail).on('exit', (code) => code === 0 ? done() : fail(new Error(`${basename(file)} ended with ${code}`))));
  const closing: (() => Promise<unknown>)[] = [];
  const asked = () => existsSync(reviewFiles.stop);
  let failed = false;
  try {
    rmSync(reviewFiles.stop, { force: true });
    const prepared = existsSync(reviewFiles.ready);
    if (!prepared) for (const folder of [reviewFiles.data, reviewFiles.media, reviewFiles.simulator]) rmSync(folder, { recursive: true, force: true });
    say(prepared ? 'STARTING' : 'PREPARING', 'database');
    const database = databaseServer(settings);
    closing.unshift(() => database.stop());
    await database.start();
    await run('../migrate.js');
    if (!prepared) {
      say('PREPARING', 'data');
      await run('./seed.js', ['--import', module('./network.js').href]);
      writeRecord(reviewFiles.ready, { at: new Date().toISOString() });
    }
    if (!asked()) {
      say('STARTING', 'services');
      const [{ createDatabase }, { readList, startSimulator }] = await Promise.all([import('../../src/db.js'), import('./simulator.js')]);
      const db = createDatabase();
      closing.unshift(() => db.end());
      const simulator = await startSimulator({ db, folder: reviewFiles.simulator, ports: { http: settings.ports.http, smtp: settings.ports.smtp, scanner: settings.ports.scanner }, platform: `http://127.0.0.1:${settings.ports.app}`, publicOrigin,
        mail: reviewMailbox(settings), accounts: () => readList(reviewFiles.accounts), cases: () => readList(reviewFiles.cases), report });
      closing.unshift(() => simulator.close());
      const services = (await platformServices()).map((service) => service.name === 'server' ? { ...service, file: fileURLToPath(module('./server.js')) } : service);
      const platform = runServices(services, { env: { ...env, REVIEW_SERVER_PORT: String(settings.ports.app) }, report, preload: [module('./network.js').href] });
      closing.unshift(() => platform.stop());
      for (let ready = false; !asked(); await delay(ready ? 500 : 250)) {
        if (ready) continue;
        ready = await fetch(`http://127.0.0.1:${settings.ports.app}/health/ready`).then((answer) => answer.ok, () => false);
        if (ready) say('READY');
      }
    }
  } catch (error) {
    failed = true;
    report({ level: 'error', event: 'environment_failed', message: error instanceof Error ? error.message : 'unknown' });
  }
  say('STOPPING');
  for (const close of closing) await close().catch((error: unknown) => report({ level: 'error', event: 'close_failed', message: error instanceof Error ? error.message : 'unknown' }));
  rmSync(reviewFiles.stop, { force: true });
  say(failed ? 'FAILED' : 'STOPPED');
  process.exit(failed ? 1 : 0);
}

const free = (port: number) => new Promise<boolean>((done) => { const server = createServer(); server.once('error', () => done(false)); server.listen(port, '127.0.0.1', () => server.close(() => done(true))); });
const addresses = ({ ports }: ReviewSettings) => `المنصة:          http://127.0.0.1:${ports.app}\nلوحة المراجعة:   http://127.0.0.1:${ports.http}  (الحسابات وكلمات المرور وخطوات العميل)\n`;

async function start(): Promise<void> {
  const settings = reviewSettings();
  if (!existsSync('dist-web/index.html')) throw new Error('The interface is not built. Use npm run review:start, which builds first.');
  if (!running(reviewStatus())) {
    for (const [name, port] of Object.entries(settings.ports)) if (!await free(port))
      throw new Error(`Port ${port} (${name}) is in use by another program. Nothing was started or stopped. Set REVIEW_PORT and run npm run review:reset to use other ports.`);
    rmSync(reviewFiles.stop, { force: true });
    rmSync(reviewFiles.status, { force: true });
    const log = openSync(reviewFiles.log, 'a');
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'supervise'], { detached: true, windowsHide: true, stdio: ['ignore', log, log], env: reviewEnvironment(settings) }).unref();
    closeSync(log);
  }
  const words: Record<string, string> = { database: 'تجهيز قاعدة البيانات', data: 'إعداد البيانات التجريبية (بضع دقائق في المرة الأولى)', services: 'تشغيل الخادم والعمال' };
  let shown = '';
  for (const until = Date.now() + 20 * 60_000; Date.now() < until; await delay(500)) {
    const status = reviewStatus();
    if (status?.state === 'READY') { process.stdout.write(`البيئة جاهزة.\n${addresses(settings)}`); return; }
    if (status && !running(status)) throw new Error(`The environment did not start. The reason is at the end of ${reviewFiles.log}`);
    if (status?.step && status.step !== shown) { shown = status.step; process.stdout.write(`${words[shown] ?? shown}...\n`); }
  }
  throw new Error(`The environment is not ready yet. See ${reviewFiles.log}`);
}
async function stop(): Promise<void> {
  const status = reviewStatus();
  if (!running(status)) { process.stdout.write('البيئة متوقفة.\n'); return; }
  writeFileSync(reviewFiles.stop, '');
  for (const until = Date.now() + 90_000; Date.now() < until; await delay(300)) if (!running(reviewStatus())) { process.stdout.write('توقفت البيئة، وبياناتها محفوظة.\n'); return; }
  throw new Error(`The environment did not stop. See ${reviewFiles.log}`);
}
/** Deletes one folder, and only when it is the folder of this environment. */
async function reset(): Promise<void> {
  await stop();
  const own = readRecord<ReviewSettings>(reviewFiles.settings)?.format === settingsFormat && (process.env.REVIEW_ROOT || (basename(reviewRoot) === 'review-environment' && basename(dirname(reviewRoot)) === '.local'));
  if (existsSync(reviewRoot) && !own) throw new Error(`${reviewRoot} was not created by this command. Nothing was deleted.`);
  rmSync(reviewRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  await start();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const command = process.argv[2] ?? '';
  const status = async () => {
    const now = reviewStatus();
    // The launcher opens the console, where the accounts are.
    if (process.argv.includes('--open') && now?.state === 'READY') spawn('explorer.exe', [`http://127.0.0.1:${reviewSettings().ports.http}`], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
    process.stdout.write(running(now) ? `${now!.state === 'READY' ? 'البيئة تعمل.' : 'البيئة تبدأ أو تتوقف الآن.'}\n${addresses(reviewSettings())}` : 'البيئة متوقفة.\n');
  };
  const commands: Record<string, () => Promise<void>> = { start, stop, status, reset, supervise };
  // The database library ends the process with code 0 whatever happened, so a failure is set at the very end.
  const failed = (reason: string) => { process.stderr.write(`${reason}\n`); process.once('exit', () => { process.exitCode = 1; }); };
  if (!commands[command]) failed('Use start, stop, status or reset.');
  else await commands[command]().catch((error: unknown) => failed(error instanceof Error ? error.message : 'Failed'));
}
