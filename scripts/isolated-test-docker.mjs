import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { createConnection } from 'node:net';

const [separator, command, ...args] = process.argv.slice(2);
if (separator !== '--' || command !== 'node') {
  throw new Error('Use: node scripts/isolated-test-docker.mjs -- node <test arguments>');
}
const name = 'lop-test-' + randomUUID();
const password = randomBytes(32).toString('hex');
const label = 'lead-operations.disposable-test';
let container;
let child;
let cancelled = false;

function docker(args, { inherit = false, env = process.env } = {}) {
  const result = spawnSync('docker', args, {
    env, stdio: inherit ? 'inherit' : 'pipe', windowsHide: true, timeout: 60_000, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${result.stderr?.trim() || result.error?.message || result.status}`);
  return result.stdout?.trim();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cancelled = true;
    child?.kill();
  });
}

function node(args, env) {
  if (cancelled) throw new Error('Test run interrupted.');
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      child = undefined;
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

try {
  const endpoint = process.env.DOCKER_HOST ||
    docker(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}']);
  if (!/^npipe:\/\/\/\/\.\/pipe\/(docker_engine|dockerDesktopLinuxEngine)$/i.test(endpoint) &&
      endpoint !== 'unix:///var/run/docker.sock' && !/^unix:\/\/\/Users\/[^/]+\/\.docker\/run\/docker\.sock$/.test(endpoint)) {
    throw new Error('Select a local Docker Engine context for isolated tests.');
  }
  container = docker(['run', '--rm', '--detach', '--name', name, '--label', `${label}=${name}`,
    '--tmpfs', '/var/lib/postgresql:rw,size=1073741824', '--publish', '127.0.0.1::5432',
    '-e', 'POSTGRES_USER=lead_operations_test', '-e', 'POSTGRES_DB=lead_operations_test',
    '-e', 'POSTGRES_PASSWORD', 'postgres:18'],
  { env: { ...process.env, POSTGRES_PASSWORD: password } });
  const binding = docker(['port', container, '5432/tcp']);
  const port = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];
  if (!port) throw new Error('Disposable PostgreSQL did not publish one local port.');
  const url = `postgres://lead_operations_test:${password}@127.0.0.1:${port}/lead_operations_test`;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOME|E2E_BROWSER_CHANNEL)$/i.test(key))),
    DATABASE_URL: url, TEST_DATABASE_URL: url, E2E_RESET_TEST_DATABASE: '1', NODE_ENV: 'test',
  };
  const ready = async () => {
    try { docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'lead_operations_test']); }
    catch { return false; }
    return new Promise(resolve => {
      const socket = createConnection({ port: Number(port), host: '127.0.0.1' });
      socket.setTimeout(1000, () => socket.destroy(new Error('Connection timed out')));
      socket.once('error', () => resolve(false));
      socket.once('connect', () => { socket.destroy(); resolve(true); });
    });
  };
  const deadline = Date.now() + 45000;
  while (!cancelled && !await ready()) {
    if (Date.now() >= deadline) throw new Error('Disposable PostgreSQL did not become ready.');
    await pause(500);
  }
  console.log(`Isolated PostgreSQL ready on loopback port ${port}.`);
  const migrated = await node(['--import', 'tsx', 'scripts/migrate.ts'], env);
  process.exitCode = migrated || await node(args, env);
} finally {
  if (container && /^[0-9a-f]{64}$/.test(container)) {
    const identity = docker(['inspect', '--format', `{{index .Config.Labels "${label}"}}`, container]);
    if (identity !== name) throw new Error('Disposable PostgreSQL identity differs; container was left in place.');
    docker(['stop', container]);
    console.log(`Removed disposable PostgreSQL container ${name}.`);
  }
}
