// Independent Claude Review evidence. Runs one generated reproduction as a test file against its own cluster.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync} from './review-guard.mjs';
import EmbeddedPostgres from 'embedded-postgres';import {cpSync,readFileSync,writeFileSync} from 'node:fs';import {spawnSync} from 'node:child_process';import {createServer} from 'node:net';
const dir='../pg/repro-'+process.argv[2].replace(/\W/g,'');rmSync(dir,{recursive:true,force:true});cpSync('../pg/template',dir,{recursive:true});
writeFileSync(dir+'/pg_hba.conf','host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const pg=new EmbeddedPostgres({databaseDir:dir,user:'lead_operations_test',password:'x',port,persistent:true,onLog(){},onError(){}});await pg.start();
const url=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;
const env={DATABASE_URL:url,TEST_DATABASE_URL:url,NODE_ENV:'test'};for(const k of ['PATH','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMDRIVE'])if(process.env[k])env[k]=process.env[k];
try{for(const f of process.argv.slice(2)){const x=spawnSync(process.execPath,['--test','--test-reporter=tap','dist/test-integration/'+f],{env,encoding:'utf8',timeout:150000,windowsHide:true});writeFileSync('../out/'+f+'.txt',x.stdout+x.stderr);console.log(f,'exit',x.status);console.log((x.stdout+x.stderr).split('\n').filter(l=>/REPRO|error:|^not ok|Error/.test(l)).join('\n'));}}finally{await pg.stop();}
