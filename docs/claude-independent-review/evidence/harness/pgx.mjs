// Independent Claude Review evidence. Starts a private copy of a disposable PostgreSQL cluster on a free local port.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync,PG_CTL} from './review-guard.mjs';
// helper: start a private COPY of a leftover cluster on a free port
import {cpSync,writeFileSync,appendFileSync,existsSync} from 'node:fs';import {spawnSync} from 'node:child_process';import {createServer} from 'node:net';import {resolve} from 'node:path';
export const free=()=>new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
export async function cluster(from,tag,conf=''){const dir=resolve('../pg/'+tag);if(from!=='reopen'){rmSync(dir,{recursive:true,force:true});cpSync('../pg/'+from,dir,{recursive:true});}for(const f of ['postmaster.pid'])rmSync(dir+'/'+f,{force:true});
 writeFileSync(dir+'/pg_hba.conf','host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');const port=await free();appendFileSync(dir+'/postgresql.conf',`\nport=${port}\nlisten_addresses='127.0.0.1'\n${conf}\n`);
 const bin=PG_CTL;const ctl=(...a)=>spawnSync(bin,[...a,'-D',dir],{windowsHide:true,stdio:'ignore',timeout:60000}).status;
 const st=ctl('start','-w','-l',resolve('../out/'+tag+'-pg.log'));if(st!==0)throw Error('pg start '+st);
 return {dir,port,ctl,url:d=>`postgres://lead_operations_test:x@127.0.0.1:${port}/${d||'lead_operations_test'}`,stop:()=>ctl('stop','-m','fast')};}
