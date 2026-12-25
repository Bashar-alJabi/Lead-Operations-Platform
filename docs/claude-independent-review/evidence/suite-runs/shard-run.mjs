// Independent Claude Review evidence. Runs the project's integration files in parallel on private clusters.
// Findings: CLAUDE-014. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
// Review-only runner: disposable embedded PostgreSQL clusters, loopback only, synthetic data.
import EmbeddedPostgres from 'embedded-postgres';
import {spawn} from 'node:child_process';
import {readdirSync,statSync,cpSync,createWriteStream,writeFileSync,rmSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
const N=Number(process.argv[2]||6), base='../pg', out='../out', t0=Date.now();
const password=randomBytes(24).toString('hex'), user='lead_operations_test';
const freePort=()=>new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const allow=/^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOME)$/i;
const env=url=>({...Object.fromEntries(Object.entries(process.env).filter(([k])=>allow.test(k))),DATABASE_URL:url,TEST_DATABASE_URL:url,E2E_RESET_TEST_DATABASE:'1',NODE_ENV:'test'});
const run=(args,e,log)=>new Promise(r=>{const c=spawn(process.execPath,args,{env:e,windowsHide:true});const w=createWriteStream(log);c.stdout.pipe(w,{end:false});c.stderr.pipe(w,{end:false});c.on('exit',code=>{w.end();r(code);});});
const mk=(dir,port)=>new EmbeddedPostgres({databaseDir:dir,user,password,port,persistent:true,initdbFlags:['--encoding=UTF8'],onLog(){},onError(){}});
const url=p=>`postgres://${user}:${password}@127.0.0.1:${p}/lead_operations_test`;
const tp=await freePort(), tpl=mk(base+'/template',tp);
await tpl.initialise();await tpl.start();await tpl.createDatabase('lead_operations_test');
const m=await run(['dist/scripts/migrate.js'],env(url(tp)),out+'/migrate.txt');
await tpl.stop();console.log('migrate exit',m,Date.now()-t0,'ms');if(m)process.exit(1);
const files=readdirSync('dist/test-integration').filter(f=>f.endsWith('.test.js')).map(f=>({f,s:statSync('dist/test-integration/'+f).size})).sort((a,b)=>b.s-a.s);
const shards=Array.from({length:N},()=>({files:[],s:0}));
for(const x of files){const q=shards.reduce((a,b)=>a.s<=b.s?a:b);q.files.push(x.f);q.s+=x.s;}
const summary=[];
await Promise.all(shards.map(async(q,i)=>{const dir=`${base}/s${i}`;cpSync(base+'/template',dir,{recursive:true});const p=await freePort();const pg=mk(dir,p);await pg.start();
 try{for(const f of q.files){const a=Date.now();const code=await run(['--test','--test-reporter=tap','dist/test-integration/'+f],env(url(p)),`${out}/int-${f}.txt`);summary.push({f,shard:i,code,ms:Date.now()-a});writeFileSync(out+'/int-summary.json',JSON.stringify(summary));}}
 finally{await pg.stop();}}));
const bad=summary.filter(x=>x.code);console.log('files',summary.length,'failed',bad.length,JSON.stringify(bad),'total ms',Date.now()-t0);
