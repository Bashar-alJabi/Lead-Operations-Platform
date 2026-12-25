// Independent Claude Review evidence. Creates the empty, fully migrated template cluster every experiment copies.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync} from './review-guard.mjs';
import EmbeddedPostgres from 'embedded-postgres';import {spawnSync} from 'node:child_process';import {createServer} from 'node:net';import {appendFileSync,writeFileSync} from 'node:fs';
rmSync('../pg/template',{recursive:true,force:true});
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const pg=new EmbeddedPostgres({databaseDir:'../pg/template',user:'lead_operations_test',password:'x',port,persistent:true,initdbFlags:['--encoding=UTF8'],onLog(){},onError(e){if(e)console.log(String(e).slice(0,300));}});
await pg.initialise();appendFileSync('../pg/template/postgresql.conf','\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\n');await pg.start();await pg.createDatabase('lead_operations_test').catch(e=>console.log('createdb',e.message));
const url=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;const t=Date.now();
const r=spawnSync(process.execPath,['dist/scripts/migrate.js'],{env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,DATABASE_URL:url,NODE_ENV:'test'},encoding:'utf8',windowsHide:true});
writeFileSync('../out/migrate.txt',r.stdout+r.stderr);console.log('migrate',r.status,Date.now()-t,'ms',r.stdout.split('\n').filter(x=>x.startsWith('Applied')).length,'files');await pg.stop();
