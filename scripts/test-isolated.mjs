// Runs integration or browser tests against private, disposable PostgreSQL servers.
// Never reads .env and never connects to an existing database. See docs/runbook.md (الاختبار المعزول).
//
//   node scripts/test-isolated.mjs [--jobs 6] [name ...]          integration files (all, or those containing a name)
//   node scripts/test-isolated.mjs --browser [playwright args]    browser scenarios on one private database
//   node scripts/test-isolated.mjs --schema-map                   writes docs/schema from the migrations
//
// Compiled files in dist/ are used, so build first (the npm scripts do).
import EmbeddedPostgres from 'embedded-postgres';
import postgres from 'postgres';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync,cpSync,createWriteStream,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {availableParallelism,tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const args=process.argv.slice(2);
const browser=args[0]==='--browser';
if(browser)args.shift();
const schemaMap=args[0]==='--schema-map';
const jobsAt=args.indexOf('--jobs');
const jobs=jobsAt<0?Math.min(6,Math.max(1,Math.floor(availableParallelism()/3))):Number(args.splice(jobsAt,2)[1]);
if(!Number.isInteger(jobs)||jobs<1||jobs>16)throw Error('--jobs must be 1..16');
const root=resolve(process.env.LOP_TEST_ROOT??join(tmpdir(),'lop-isolated-tests'));
mkdirSync(root,{recursive:true});
mkdirSync(".local",{recursive:true}); // Media and import tests keep their private temporary files here; a clean checkout has no such folder.

// Synthetic credentials of loopback-only servers that exist only while the tests run.
const user='lead_operations_test',password='isolated-test-only',database='lead_operations_test';
const url=port=>`postgres://${user}:${password}@127.0.0.1:${port}/${database}`;
const freePort=()=>new Promise((done,fail)=>{const s=createServer();s.on('error',fail);s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>done(port));});});
const inherited=/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|PROGRAMFILES|PROGRAMFILES\(X86\)|LANG|CI|TEST_CLAMAV_PORT|E2E_BROWSER_CHANNEL|PLAYWRIGHT_BROWSERS_PATH)$/i;
const cleanEnv=port=>({...Object.fromEntries(Object.entries(process.env).filter(([k])=>inherited.test(k))),
  NODE_ENV:'test',DATABASE_URL:url(port),TEST_DATABASE_URL:url(port),E2E_RESET_TEST_DATABASE:'1'});
const run=(argv,env,log)=>new Promise(done=>{const child=spawn(process.execPath,argv,{env,windowsHide:true});
  const out=log&&createWriteStream(log);for(const s of [child.stdout,child.stderr])out?s.pipe(out,{end:false}):s.pipe(process.stdout,{end:false});
  child.on('exit',code=>{out?.end();done(code??1);});});
const server=(dir,port)=>{let log='';const pg=new EmbeddedPostgres({databaseDir:dir,user,password,port,persistent:true,
  initdbFlags:['--encoding=UTF8','--locale-provider=builtin','--builtin-locale=C.UTF-8','--locale=C'],onLog(m){log=(log+m).slice(-4000);},onError(){}});
  return {async start(){try{await pg.start();}catch(error){throw Error('PostgreSQL did not start: '+log,{cause:error});}},
    initialise:()=>pg.initialise(),createDatabase:name=>pg.createDatabase(name),stop:()=>stopServer(pg,dir)};};

// On Windows embedded-postgres ends the server by force. That can lose the last asynchronous commits and can leave a
// helper process behind that keeps this runner waiting. Ask the server to shut down first, as it does elsewhere.
async function stopServer(pg,dir){
  const main=pg.process,control=join('node_modules','@embedded-postgres','windows-'+process.arch,'native','bin','pg_ctl.exe');
  if(process.platform!=='win32'||!main||main.exitCode!==null||!existsSync(control))return pg.stop();
  const gone=new Promise(done=>main.once('exit',done));
  const code=await new Promise(done=>spawn(control,['stop','-D',dir,'-m','fast','-w','-t','30'],{windowsHide:true,stdio:'ignore'}).on('error',()=>done(1)).on('exit',done));
  if(code)return pg.stop();
  await gone;pg.process=undefined; // nothing is left for the library's own exit hook
}
// Prove that every migration is present before any test may use this database.
async function settle(port){
  const db=postgres(url(port),{max:1,onnotice(){}});
  try{
    const applied=new Set((await db`SELECT version FROM schema_migration`).map(row=>row.version));
    const missing=readdirSync('migrations').filter(name=>/^\d+_.*\.sql$/.test(name)&&!applied.has(name));
    if(missing.length)throw Error('Migrations missing after a successful run: '+missing.join(', '));
  }finally{await db.end();}
}
async function template(){
  const hash=createHash('sha256');hash.update(readFileSync('dist/scripts/migrate.js'));
  for(const f of readdirSync('migrations').sort())hash.update(f).update(readFileSync(join('migrations',f)));
  const dir=join(root,'template-'+hash.digest('hex').slice(0,16));
  if(existsSync(dir))return dir;
  const work=mkdtempSync(join(root,'building-')),data=join(work,'data'),port=await freePort(),pg=server(data,port);
  await pg.initialise();
  appendFileSync(join(data,'postgresql.conf'),"\nlisten_addresses='127.0.0.1'\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\n");
  await pg.start();
  let code=1;
  try{await pg.createDatabase(database);code=await run(['dist/scripts/migrate.js'],cleanEnv(port),join(work,'migrate.txt'));if(!code)await settle(port);}
  finally{await pg.stop();}
  if(code)throw Error('Migration failed: '+readFileSync(join(work,'migrate.txt'),'utf8').slice(-2000));
  try{renameSync(data,dir);}catch(error){if(!existsSync(dir))throw error;}
  rmSync(work,{recursive:true,force:true});
  return dir;
}
async function withDatabase(base,label,use){
  const dir=mkdtempSync(join(session,label+'-')),data=join(dir,'data');cpSync(base,data,{recursive:true});
  const port=await freePort(),pg=server(data,port);await pg.start();
  try{return await use(port);}finally{await pg.stop();rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
}

const session=mkdtempSync(join(root,'run-'));
const started=Date.now();
const base=await template();
let failed=0;
if(browser){
  failed=await withDatabase(base,'browser',port=>run(['node_modules/@playwright/test/cli.js','test',...args],cleanEnv(port)))?1:0;
}else if(schemaMap){
  failed=await withDatabase(base,'map',port=>run(['dist/scripts/schema-map.js'],cleanEnv(port)))?1:0;
}else{
  const files=readdirSync('dist/test-integration').filter(f=>f.endsWith('.test.js')&&(!args.length||args.some(a=>f.includes(a))))
    .map(name=>({name,size:statSync(join('dist/test-integration',name)).size})).sort((a,b)=>b.size-a.size);
  if(!files.length)throw Error('No integration file matches: '+args.join(' '));
  const results=[];
  await Promise.all(Array.from({length:Math.min(jobs,files.length)},async()=>{
    // One database per file: no scenario depends on data left by another one. The longest scenario needs about
    // three minutes on an idle machine; the limit turns a scenario that waits forever into a visible failure.
    for(let file=files.shift();file;file=files.shift()){
      const at=Date.now(),log=join(session,file.name+'.txt');
      const code=await withDatabase(base,'db',port=>run(['--test','--test-reporter=tap','--test-timeout=1200000','dist/test-integration/'+file.name],cleanEnv(port),log));
      const text=readFileSync(log,'utf8'),count=key=>Number(text.match(new RegExp('^# '+key+' (\\d+)$','m'))?.[1]??0);
      const result={file:file.name,code,pass:count('pass'),fail:count('fail')+count('cancelled'),skipped:count('skipped')+count('todo'),seconds:Math.round((Date.now()-at)/1000)};
      results.push(result);
      console.log(`${code?'FAIL':'ok  '} ${file.name} pass ${result.pass} fail ${result.fail} skipped ${result.skipped} ${result.seconds}s${code?' log '+log:''}`);
    }
  }));
  failed=results.filter(r=>r.code).length;
  const sum=key=>results.reduce((n,r)=>n+r[key],0);
  writeFileSync(join(session,'summary.json'),JSON.stringify(results,null,1));
  console.log(`files ${results.length}, failed ${failed}, tests passed ${sum('pass')}, failed ${sum('fail')}, skipped ${sum('skipped')}, ${Math.round((Date.now()-started)/1000)}s, logs ${session}`);
}
// embedded-postgres ends this process with code 0 whatever happened. The last word is ours, or a failed run would look like a passed one.
process.once('exit',()=>{process.exitCode=failed?1:0;});
