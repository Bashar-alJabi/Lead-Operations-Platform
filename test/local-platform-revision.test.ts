import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

test('Windows launcher fingerprint tracks shared entry and configuration files but excludes operational data',async t=>{
  const moduleUrl=pathToFileURL(resolve('scripts/local-platform-revision.mjs')).href;
  const {sourceRevision}=await import(moduleUrl) as {sourceRevision:(root:string)=>string};
  const root=await mkdtemp(join(tmpdir(),'lop-revision-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  async function write(file:string,content:string){
    await mkdir(dirname(join(root,file)),{recursive:true});await writeFile(join(root,file),content);
  }
  const tracked=['package.json','package-lock.json','tsconfig.json','compose.yaml','infra/clamd.conf','web/index.html','web/tsconfig.json','web/vite.config.ts',
    'scripts/local-platform.cmd','scripts/local-platform-runtime.mjs','scripts/local-platform.mjs','scripts/local-platform-revision.mjs','scripts/migrate.ts',
    'start-preview.cmd','stop-preview.cmd','start-development.cmd','stop-development.cmd','src/app.ts','web/src/main.tsx','migrations/001_core.sql'];
  for(const file of tracked)await write(file,'baseline');
  const baseline=sourceRevision(root);
  for(const file of ['web/index.html','web/tsconfig.json','scripts/local-platform.cmd','compose.yaml','infra/clamd.conf','src/app.ts','migrations/001_core.sql']){
    await write(file,'changed');assert.notEqual(sourceRevision(root),baseline,file);await write(file,'baseline');
  }
  await write('.local/platform/preview/state.json','synthetic runtime data');
  await write('.env','SYNTHETIC_IGNORED_VALUE=1');
  assert.equal(sourceRevision(root),baseline);
});
