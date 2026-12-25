// Independent Claude Review evidence archive - stops the database servers of this workspace only. Added while archiving.
// Some experiments leave their database running on purpose (month, load). Run this before you delete the workspace.
import {WS,PG_CTL} from './review-guard.mjs';import {readdirSync,existsSync} from 'node:fs';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
for(const n of readdirSync(join(WS,'pg'))){const d=join(WS,'pg',n);if(!existsSync(join(d,'postmaster.pid')))continue;
  const r=spawnSync(PG_CTL,['stop','-w','-m','fast','-D',d],{windowsHide:true,stdio:'ignore',timeout:60000});console.log(n,r.status===0?'stopped':'was not running, or did not stop (code '+r.status+')');}
