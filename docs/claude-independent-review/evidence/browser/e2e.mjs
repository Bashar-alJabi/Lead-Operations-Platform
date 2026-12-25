// Independent Claude Review evidence. Runs chosen browser specs against a private cluster.
// Findings: CLAUDE-029. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync} from './review-guard.mjs';
// Review-only: run given integration files in one disposable cluster each, streaming output.
import EmbeddedPostgres from 'embedded-postgres';import {cpSync,writeFileSync,appendFileSync,createWriteStream} from 'node:fs';import {createServer} from 'node:net';import {spawn} from 'node:child_process';
const [,,tag,limit,...files]=process.argv;const dir='../pg/'+tag;rmSync(dir,{recursive:true,force:true});cpSync('../pg/template',dir,{recursive:true});
writeFileSync(dir+'/pg_hba.conf','host all all 127.0.0.1/32 trust\n');appendFileSync(dir+'/postgresql.conf','\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\n');
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const pg=new EmbeddedPostgres({databaseDir:dir,user:'lead_operations_test',password:'x',port,persistent:true,onLog(){},onError(){}});await pg.start();
const url=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;const allow=/^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|HOME)$/i;
const e={...Object.fromEntries(Object.entries(process.env).filter(([k])=>allow.test(k))),DATABASE_URL:url,TEST_DATABASE_URL:url,E2E_RESET_TEST_DATABASE:'1',NODE_ENV:'test'};
const w=createWriteStream('../out/e2e-'+tag+'.txt');const c=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test',...files],{env:{...e,E2E_BROWSER_CHANNEL:'msedge'},windowsHide:true});c.stdout.pipe(w,{end:false});c.stderr.pipe(w,{end:false});const k=setTimeout(()=>{w.write('\nREVIEW: killed after limit\n');c.kill();},+limit*1000);const code=await new Promise(r=>c.on('exit',r));clearTimeout(k);console.log('playwright exit',code);
await pg.stop();
