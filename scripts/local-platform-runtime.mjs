import net from 'node:net';
import {syncBuiltinESMExports} from 'node:module';
import {developmentDatabasePort, parsePreviewPort, scopedDatabaseUrl} from './local-platform-ports.mjs';

const [service, environment] = process.argv.slice(2);
if (!process.send || !['preview', 'development'].includes(environment)) throw new Error('Invalid local runtime');
const preview = environment === 'preview';
const apiPort = preview ? 3300 : 3000;
const webPort = preview ? 5174 : 5173;
const dbPort = preview ? parsePreviewPort(process.env.LOP_SELECTED_PREVIEW_DB_PORT) : developmentDatabasePort;

let shutdown;
let stopRequested = false;
let running = false;
let stopping = false;
async function stop() {
  stopRequested = true;
  if (!running || stopping) return;
  stopping = true;
  try { await shutdown(); process.exit(0); }
  catch { process.exit(1); }
}
process.on('message', message => { if (message === 'stop') void stop(); });
process.once('disconnect', stop);

if (service === 'api') {
  const db = scopedDatabaseUrl(process.env.DATABASE_URL,preview,dbPort);
  if(Number(new URL(process.env.DATABASE_URL).port)!==Number(db.port)) throw new Error('Invalid local database target');

  // Keep provider transport off on both local API instances. Vite runs in a separate process.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const options = first && typeof first === 'object' ? first : {port:first, host:second};
    if (!['127.0.0.1', '::1'].includes(options.host) ||
        !(Number(options.port) === dbPort || (!preview && Number(options.port) === 3310))) {
      throw Object.assign(new Error('Local API outbound network is disabled'), {code:'LOCAL_EXTERNAL_NETWORK_DISABLED'});
    }
    return connect.apply(this, args);
  };
  globalThis.fetch = async () => { throw new Error('LOCAL_EXTERNAL_NETWORK_DISABLED'); };
  syncBuiltinESMExports();

  const [{buildApp}, {createDatabase}] = await Promise.all([import('../src/app.ts'), import('../src/db.ts')]);
  const database = createDatabase();
  const app = await buildApp(database);
  shutdown = async () => {
    try { await app.close(); } finally { await database.end(); }
  };
  await app.listen({host:'127.0.0.1', port:apiPort});
} else if (service === 'web') {
  const {createServer} = await import('vite');
  const server = await createServer({
    configFile:'web/vite.config.ts',
    envDir:false,
    server:{
      host:'127.0.0.1', port:webPort, strictPort:true,
      proxy:{'/api':`http://127.0.0.1:${apiPort}`, '/health':`http://127.0.0.1:${apiPort}`},
    },
  });
  shutdown = () => server.close();
  await server.listen();
} else {
  throw new Error('Invalid local service');
}

running = true;
if (stopRequested || !process.connected) await stop();
else process.send('ready', error => { if (error) void stop(); });
