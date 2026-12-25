import {spawn, spawnSync, fork} from 'node:child_process';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, readdirSync, renameSync} from 'node:fs';
import {resolve} from 'node:path';
import {sourceRevision} from './local-platform-revision.mjs';
import {canBindLoopback, parsePreviewPort, scopedDatabaseUrl, selectPreviewPort} from './local-platform-ports.mjs';
import net from 'node:net';
import {setTimeout as pause} from 'node:timers/promises';

const [action, name, supervisorId, revision] = process.argv.slice(2);
if (!['start','stop','supervise'].includes(action) || !['preview','development'].includes(name)) {
  throw new Error('Use the project launchers or scripts/local-platform.cmd.');
}
const preview = name === 'preview';
const ports = preview ? {api:3300, web:5174, db:undefined} : {api:3000, web:5173, db:5432};
const url = preview ? 'http://localhost:5174' : 'http://127.0.0.1:5173';
const project = preview ? 'lop-visual-preview' : 'lead-operations-platform';
const databaseName = preview ? 'lead_operations_preview' : 'lead_operations';
const role = preview ? 'preview_user' : 'lead_operations';
const volume = preview ? 'lop-visual-preview_preview_pgdata' : 'lead-operations-platform_postgres_data';
const compose = preview
  ? ['compose','-p',project,'--env-file','.local/preview/docker.env','-f','.local/preview/compose.yaml']
  : ['compose','-p',project,'--profile','media','-f','compose.yaml'];
const dbContainer = project + '-postgres-1';
const stateDir = resolve('.local/platform',name);
const statePath = resolve(stateDir,'state.json');
const logs = resolve(stateDir,'runtime.log');
const stopSignal = id => resolve(stateDir,id+'.stop');
const readJson = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const readState = () => readRuntime(statePath);
function save(state) {
  const temporary = statePath+'.'+process.pid+'.tmp';
  writeFileSync(temporary,JSON.stringify(state));
  renameSync(temporary,statePath);
}
const dockerExe = [
  resolve(process.env.LOCALAPPDATA ?? '.','Programs/DockerDesktop/resources/bin/docker.exe'),
  resolve(process.env.ProgramFiles ?? '.','Docker/Docker/resources/bin/docker.exe'),
].find(existsSync) ?? 'docker.exe';

function docker(args, {optional=false, timeout=30_000, stdio, env}={}) {
  const result = spawnSync(dockerExe,args,{windowsHide:true,timeout,stdio,encoding:'utf8',env});
  if (!optional && result.status !== 0) {
    const details = stdio ? '' : '\n'+(result.stderr ?? '').trim();
    throw new Error('Docker command failed: '+args[0]+details);
  }
  return result.status === 0 ? (result.stdout ?? '').trim() : null;
}

async function ensureLocalDocker(startDesktop=true) {
  const localPipe = /^npipe:\/\/\/\/\.\/pipe\/(docker_engine|dockerDesktopLinuxEngine)$/i;
  const endpoint = docker(['context','inspect','--format','{{(index .Endpoints "docker").Host}}']);
  if (!localPipe.test(endpoint) || (process.env.DOCKER_HOST && !localPipe.test(process.env.DOCKER_HOST))) {
    throw new Error('Select the local Docker Desktop context.');
  }
  if (docker(['info','--format','{{.OSType}}'],{optional:true,timeout:5000}) === 'linux') return true;
  if (!startDesktop) return false;
  const desktop = [
    resolve(process.env.LOCALAPPDATA ?? '.','Programs/DockerDesktop/Docker Desktop.exe'),
    resolve(process.env.ProgramFiles ?? '.','Docker/Docker/Docker Desktop.exe'),
  ].find(existsSync);
  if (!desktop) throw new Error('Start Docker Desktop and select Linux containers.');
  const launcher = spawn(desktop,[],{detached:true,stdio:'ignore',windowsHide:true});
  launcher.on('error',()=>{});
  launcher.unref();
  console.log('Waiting for Docker Desktop...');
  await waitFor(() => docker(['info','--format','{{.OSType}}'],{optional:true,timeout:5000}) === 'linux',90_000,
    'Docker Desktop did not become ready. Open it and retry.');
  return true;
}

async function waitFor(predicate, timeout, message) {
  const until = Date.now()+timeout;
  while (Date.now()<until) {
    if (await predicate()) return;
    await pause(500);
  }
  throw new Error(message);
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid<1) return false;
  try { process.kill(pid,0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

function verifyContainer() {
  const identity = docker(['inspect','-f',
    '{{index .Config.Labels "com.docker.compose.project"}}/{{index .Config.Labels "com.docker.compose.service"}} {{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Name}}{{end}}{{end}}',
    dbContainer],{optional:true});
  if (identity !== null && identity !== project+'/postgres '+volume) throw new Error('PostgreSQL container or volume identity differs from this environment.');
  return identity !== null;
}

function pgRunning() {
  return verifyContainer() && docker(['inspect','-f','{{.State.Running}}',dbContainer]) === 'true';
}

async function checkPort(port) {
  if (!await canBindLoopback(port)) throw new Error(`Port ${port} is excluded or in use. Existing processes were left alone.`);
}

function previewBinding() {
  if (!verifyContainer()) return undefined;
  const bindings=JSON.parse(docker(['inspect','-f','{{json .HostConfig.PortBindings}}',dbContainer]));
  const list=bindings?.['5432/tcp'];
  if (Object.keys(bindings??{}).length!==1 || list?.length!==1 || list[0].HostIp!=='127.0.0.1') {
    throw new Error('Preview PostgreSQL must have exactly one loopback port binding.');
  }
  return parsePreviewPort(list[0].HostPort);
}

function previewCompose() {
  const command=[...compose,'-f','scripts/preview-port.compose.yaml'];
  const env={...process.env,LOP_SELECTED_PREVIEW_DB_PORT:String(ports.db)};
  const model=JSON.parse(docker([...command,'config','--format','json'],{env}));
  const postgres=model.services?.postgres;
  const [binding]=postgres?.ports ?? [];
  const [storage]=postgres?.volumes ?? [];
  if (model.name!==project || Object.keys(model.services ?? {}).length!==1 ||
      postgres.ports.length!==1 || binding.host_ip!=='127.0.0.1' ||
      binding.target!==5432 || String(binding.published)!==String(ports.db) || binding.protocol!=='tcp' ||
      postgres.volumes.length!==1 || storage.type!=='volume' || storage.target!=='/var/lib/postgresql' ||
      model.volumes?.[storage.source]?.name!==volume) {
    throw new Error('The Preview Compose configuration does not match the verified database and volume.');
  }
  return {command,env};
}

function startDevelopmentScanner() {
  const scanner=project+'-clamav-1';
  const inspected=docker(['inspect','-f','{{json .}}',scanner],{optional:true});
  let recreate=false;
  if (inspected) {
    const container=JSON.parse(inspected);
    const labels=container.Config.Labels;
    const signatures=container.Mounts.find(mount=>mount.Destination==='/var/lib/clamav');
    const config=container.Mounts.find(mount=>mount.Destination==='/etc/clamav/clamd.conf');
    if (labels?.['com.docker.compose.project']!==project || labels?.['com.docker.compose.service']!=='clamav' ||
        signatures?.Name!==project+'_clamav_signatures' || config?.Type!=='bind' || config.RW) {
      throw new Error('Development scanner identity or signature volume differs from this environment.');
    }
    const settings=docker([...compose,'config','--format','json']);
    const expected=JSON.parse(settings).services.clamav.volumes.find(mount=>mount.target===config.Destination);
    const current=labels['com.docker.compose.project.working_dir'];
    const sameCheckout=current && resolve(current).toLowerCase()===resolve('.').toLowerCase();
    if (!sameCheckout) {
      if (container.State.Running || expected?.type!=='bind' || !existsSync(expected.source)) {
        throw new Error('Development scanner belongs to another checkout and was left in place.');
      }
      recreate=true;
    }
  }
  docker([...compose,'up','-d','--no-deps',recreate?'--force-recreate':'--no-recreate','--wait','clamav'],
    {timeout:240_000});
}

function scopedConfig() {
  const file = preview ? '.local/preview/config.json' : '.local/database-url';
  if (!existsSync(file)) throw new Error(`Missing ${file}. See the local setup in docs/runbook.md.`);
  const developmentKey = resolve(stateDir,'encryption-key');
  const config = preview ? readJson(file) : {databaseUrl:readFileSync(file,'utf8').trim(),
    keyVersion:process.env.CREDENTIAL_KEY_VERSION,previousKeys:process.env.CREDENTIAL_PREVIOUS_KEYS,
    encryptionKey:process.env.CREDENTIAL_ENCRYPTION_KEY ||
      (existsSync(developmentKey) ? readFileSync(developmentKey,'utf8').trim() : undefined)};
  scopedDatabaseUrl(config.databaseUrl,preview,ports.db);
  if ((preview || config.encryptionKey) && !/^[a-f\d]{64}$/i.test(config.encryptionKey ?? '')) {
    throw new Error('The original encryption key is missing or invalid. See docs/runbook.md.');
  }
  return config;
}

function ensureDependencies() {
  const lock = readJson('package-lock.json').packages;
  const manifest=readJson('package.json');
  for (const section of ['dependencies','devDependencies','optionalDependencies']) {
    const declared=manifest[section] ?? {};
    const locked=lock[''][section] ?? {};
    if (Object.keys(declared).length!==Object.keys(locked).length ||
        Object.entries(declared).some(([pkg,version])=>locked[pkg]!==version)) {
      throw new Error('package.json and package-lock.json disagree. Update the lockfile before starting.');
    }
  }
  const installed = existsSync('node_modules/.package-lock.json') ? readJson('node_modules/.package-lock.json').packages : {};
  const platform = (values, current) => !values || (!values.includes('!'+current) &&
    (values.includes(current) || values.every(x=>x.startsWith('!'))));
  const intact = Object.entries(lock).every(([path, pkg]) => !path ||
    !platform(pkg.os,process.platform) || !platform(pkg.cpu,process.arch) ||
    (pkg.optional && !installed[path] && path !== 'node_modules/@esbuild/win32-'+process.arch) ||
    (installed[path]?.version === pkg.version && installed[path]?.integrity === pkg.integrity && existsSync(path)));
  if (intact) return;
  const other=readRuntime(resolve('.local/platform',preview?'development':'preview','state.json'));
  if (other?.status!=='stopped' && processAlive(other?.pid)) {
    throw new Error('The other environment is running. Stop it before updating shared node_modules.');
  }
  console.log('Installing dependencies because installed packages differ from package-lock.json...');
  const result=spawnSync('cmd.exe',['/d','/c','npm.cmd ci'],{stdio:'inherit',windowsHide:true});
  if (result.status !== 0) throw new Error('npm ci failed. Review the npm output.');
}

function readRuntime(path) {
  return existsSync(path) ? readJson(path) : null;
}

function apiEnv(config) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE)$/i.test(key)));
  return {...env,NODE_ENV:'development',DATABASE_URL:config.databaseUrl,APP_ORIGIN:url,
    ...(preview && {LOP_SELECTED_PREVIEW_DB_PORT:String(ports.db)}),
    MEDIA_STORAGE_BACKEND:'local',MEDIA_LOCAL_ROOT:resolve(preview ? '.local/preview/media' : '.local/media'),
    ...(config.encryptionKey && {CREDENTIAL_ENCRYPTION_KEY:config.encryptionKey}),
    // Set after a key was replaced (docs/operations.md). Preview keeps them in its own config.json.
    ...(config.keyVersion && {CREDENTIAL_KEY_VERSION:String(config.keyVersion)}),
    ...(config.previousKeys && {CREDENTIAL_PREVIOUS_KEYS:config.previousKeys}),
    ...(!preview && {CLAMAV_HOST:'127.0.0.1',CLAMAV_PORT:'3310'}),
    ...(!preview && config.bootstrapToken && {BOOTSTRAP_TOKEN:config.bootstrapToken})};
}

function developmentBootstrap(config) {
  const file=resolve(stateDir,'bootstrap-token');
  if (!process.env.BOOTSTRAP_TOKEN && !existsSync(file)) {
    writeFileSync(file,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600});
  }
  config.bootstrapToken=process.env.BOOTSTRAP_TOKEN || readFileSync(file,'utf8').trim();
  if (config.bootstrapToken.length<24) throw new Error('The development bootstrap token is too short.');
  if (!process.env.BOOTSTRAP_TOKEN) console.log('Initial development setup token: '+file+' (open it locally).');
}

async function checkMigrations(config) {
  const {default:postgres}=await import('postgres');
  const db=postgres(config.databaseUrl,{max:1,connect_timeout:5});
  try {
    const names = readdirSync('migrations').filter(file=>/^\d+_.*\.sql$/.test(file)).sort();
    const schemas = await db`select to_regclass('public.schema_migration') is not null as exists`;
    const applied = schemas[0].exists ? (await db`select version from schema_migration order by version`).map(r=>r.version) : [];
    if (applied.some((file,i)=>file!==names[i])) throw new Error('Database migration history does not match this checkout.');
    if (!preview && !config.encryptionKey && schemas[0].exists) {
      const secretColumns=await db`select table_name,column_name from information_schema.columns where table_schema='public' and column_name like '%ciphertext%'`;
      for (const {table_name,column_name} of secretColumns) {
        if ((await db`select 1 from ${db('public.'+table_name)} where ${db(column_name)} is not null limit 1`).length) {
          throw new Error('Development has encrypted records. Load its original CREDENTIAL_ENCRYPTION_KEY before starting.');
        }
      }
    }
    const hasUsers=schemas[0].exists && (await db`select exists(select 1 from user_account) as present`)[0].present;
    return {applied:applied.length,total:names.length,hasUsers};
  } finally { await db.end(); }
}

async function backup(previous) {
  const base = resolve(stateDir,'backups');
  mkdirSync(base,{recursive:true});
  const file = resolve(base,`schema-${previous}-${Date.now()}.dump`);
  const fd = openSync(file,'wx');
  try {
    docker(['exec',dbContainer,'pg_dump','-Fc','-U',role,'-d',databaseName],
      {stdio:['ignore',fd,'inherit'],timeout:300_000});
  } finally { closeSync(fd); }
  const input = openSync(file,'r');
  try {
    // Decode the entire archive, including table contents, using PostgreSQL's own reader.
    docker(['exec','-i',dbContainer,'pg_restore','--exit-on-error','--file=/dev/null'],
      {stdio:[input,'ignore','inherit'],timeout:300_000});
  } finally { closeSync(input); }
  const hash=createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  writeFileSync(file+'.sha256',hash.digest('hex')+'\n',{flag:'wx'});
  console.log('Pre-migration backup validated: '+file);
}

async function healthy() {
  try {
    const origin=`http://127.0.0.1:${ports.web}`;
    const get=path=>fetch(origin+path,{signal:AbortSignal.timeout(6000),redirect:'error'});
    const [html,module,ready,setup]=await Promise.all(['/','/src/main.tsx','/health/ready','/api/setup/status'].map(get));
    return html.ok && module.ok && ready.ok && setup.ok && (await html.text()).includes('id="root"') &&
      module.headers.get('content-type')?.includes('javascript') && (await ready.json()).status==='ok' &&
      typeof (await setup.json()).initialized==='boolean';
  } catch { return false; }
}

async function stopRuntime(state) {
  if (state?.status !== 'stopped') {
    if (!/^[a-f\d-]{36}$/.test(state?.id ?? '')) throw new Error('Invalid runtime state.');
    writeFileSync(stopSignal(state.id),'stop\n');
    await waitFor(()=>readState()?.status === 'stopped' || !processAlive(readState()?.pid),
      25_000,'Local supervisor did not confirm shutdown. Check '+logs);
  }
}

function stopDatabase() {
  if (!pgRunning()) return;
  const otherClients=docker(['exec',dbContainer,'psql','-X','-U',role,'-d',databaseName,'-Atc',
    `select count(*) from pg_stat_activity where backend_type='client backend' and datname<>'${databaseName}'`]);
  if (otherClients!=='0') {
    console.log('PostgreSQL was kept running for clients of another database in this container.');
    return;
  }
  docker(['stop',dbContainer]);
}

async function start() {
  const selected=sourceRevision();
  const requested=preview&&process.env.LOP_PREVIEW_DB_PORT!==undefined
    ? parsePreviewPort(process.env.LOP_PREVIEW_DB_PORT) : undefined;
  const current=readState();
  if (current?.status==='running' && processAlive(current.pid) && await healthy()) {
    if (current.revision===selected && (requested===undefined || requested===current.dbPort)) {
      console.log(`Already running: ${url}`);
      return;
    }
    console.log('The source has changed. Reloading local services...');
    await stopRuntime(current);
  } else if (current?.status!=='stopped' && processAlive(current?.pid)) {
    throw new Error('Previous instance is still active. Stop it first.');
  }
  await checkPort(ports.api);
  await checkPort(ports.web);
  const config=scopedConfig();
  await ensureLocalDocker();
  docker(['volume','inspect','--format','{{.Name}}',volume]);
  const wasRunning=pgRunning();
  const bound=preview ? previewBinding() : undefined;
  if (preview) {
    ports.db=await selectPreviewPort({override:requested,configured:Number(new URL(config.databaseUrl).port),bound,running:wasRunning});
    config.databaseUrl=scopedDatabaseUrl(config.databaseUrl,true,ports.db).href;
  }
  ensureDependencies();
  const previewSettings=preview ? previewCompose() : null;
  try {
    const remap=preview && bound!==undefined && bound!==ports.db;
    if(remap&&wasRunning){
      stopDatabase();
      if(pgRunning()) throw new Error('Preview database still has other clients; its port was left unchanged.');
    }
    if(preview) console.log(`Preview PostgreSQL: 127.0.0.1:${ports.db} (${volume})`);
    docker([...(previewSettings?.command ?? compose),
      'up','-d',remap?'--force-recreate':'--no-recreate','--wait','postgres'],
      {timeout:180_000,env:previewSettings?.env});
    if (!preview) startDevelopmentScanner();
    if (!verifyContainer() || docker(['port',dbContainer,'5432/tcp'])!==`127.0.0.1:${ports.db}`) {
      throw new Error('Expected PostgreSQL container and loopback port were not started.');
    }
    let before=await checkMigrations(config);
    if (before.applied<before.total) {
      await backup(before.applied);
      const result=spawnSync(process.execPath,['--import','tsx','scripts/migrate.ts'],
        {env:apiEnv(config),stdio:'inherit',windowsHide:true});
      if (result.status!==0) throw new Error('Migration failed. The validated backup is retained.');
      before=await checkMigrations(config);
      if (before.applied!==before.total) throw new Error('Migration verification failed.');
    }
    if (!preview && !before.hasUsers) developmentBootstrap(config);
    const id=randomUUID();
    const fd=openSync(logs,'a');
    let child;
    try {
      child=spawn(process.execPath,['scripts/local-platform.mjs','supervise',name,id,selected],
        {stdio:['ignore',fd,fd],env:apiEnv(config),windowsHide:true,detached:true});
      child.on('error',()=>{});
    } finally { closeSync(fd); }
    if (!child.pid) throw new Error('Could not start the local supervisor.');
    child.unref();
    try {
      await waitFor(async()=>{
        const state=readState();
        if (state?.id===id && state.status==='stopped') throw new Error('Local services exited. See '+logs);
        return state?.id===id && state.status==='running' && await healthy();
      },90_000,'Startup did not pass API and frontend readiness. See '+logs);
    } catch(error) {
      if (readState()?.id===id) await stopRuntime(readState());
      else writeFileSync(stopSignal(id),'stop\n');
      throw error;
    }
    console.log(`Ready: ${url}`);
  } catch(error) {
    if (!wasRunning) {
      try { stopDatabase(); }
      catch { console.warn('Automatic database shutdown could not be verified; see the original startup error below.'); }
    }
    throw error;
  }
}

async function supervise() {
  if (!/^[a-f\d-]{36}$/.test(supervisorId ?? '')) throw new Error('Invalid supervisor identifier.');
  const dbPort=preview ? parsePreviewPort(process.env.LOP_SELECTED_PREVIEW_DB_PORT) : ports.db;
  const state={id:supervisorId,pid:process.pid,status:'starting',revision,dbPort};
  save(state);
  if (existsSync(stopSignal(supervisorId))) { save({...state,status:'stopped'}); return; }
  const children=['api','web'].map(service=>fork(resolve('scripts/local-platform-runtime.mjs'),[service,name],{
    execArgv:['--import','tsx'],stdio:['ignore','inherit','inherit','ipc'],env:service==='api'?process.env:
      Object.fromEntries(Object.entries(process.env).filter(([key])=>!['DATABASE_URL','BOOTSTRAP_TOKEN','CREDENTIAL_ENCRYPTION_KEY','CREDENTIAL_PREVIOUS_KEYS'].includes(key))),
  }));
  let stopping=false;
  async function stop() {
    if (stopping) return;
    stopping=true;
    clearInterval(poll);
    for (const child of children) if (child.connected) child.send('stop',()=>{});
    await Promise.race([
      Promise.all(children.map(child=>child.exitCode!==null||child.signalCode||!child.pid
        ? Promise.resolve() : new Promise(done=>child.once('exit',done)))),
      pause(12_000),
    ]);
    for (const child of children) if (child.exitCode===null&&!child.signalCode) child.kill();
    save({...state,status:'stopped'});
    process.exit(0);
  }
  const poll=setInterval(()=>{if(existsSync(stopSignal(supervisorId)))void stop();},250);
  const ready=new Set();
  for (const child of children) {
    child.once('error',stop);
    child.once('exit',stop);
    child.on('message',message=>{
      if (message!=='ready'||stopping) return;
      ready.add(child);
      if (ready.size===children.length) save({...state,status:'running'});
    });
  }
}

async function lockLaunch() {
  const lock=net.createServer(socket=>socket.end());
  await new Promise((done,reject)=>{
    lock.once('error',error=>reject(['EADDRINUSE','EBUSY'].includes(error.code)
      ? new Error('Another local start or stop is in progress.') : error));
    lock.listen('\\\\.\\pipe\\lop-platform-local-lifecycle',done);
  });
  return lock;
}

let lock;
try {
  mkdirSync(stateDir,{recursive:true});
  if (action!=='supervise') lock=await lockLaunch();
  if (action==='start') await start();
  if (action==='supervise') await supervise();
  if (action==='stop') {
    const state=readState();
    if (state) await stopRuntime(state);
    await checkPort(ports.api);
    await checkPort(ports.web);
    if (await ensureLocalDocker(false)) stopDatabase();
    console.log(`${name} stopped. Its database volume is retained.`);
  }
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
} finally {
  lock?.close();
}
