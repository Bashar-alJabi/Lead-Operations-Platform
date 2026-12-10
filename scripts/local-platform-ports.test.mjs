import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parsePreviewPort, scopedDatabaseUrl, selectPreviewPort} from './local-platform-ports.mjs';

test('Preview skips occupied or excluded candidates and stays on an existing binding', async () => {
  const checked=[];
  assert.equal(await selectPreviewPort({configured:55432,available:async port=>{
    checked.push(port);
    return port===55551;
  }}),55551);
  assert.deepEqual(checked,[55432,55550,55551]);
  assert.equal(await selectPreviewPort({running:true,bound:55551,available:assert.fail}),55551);
});

test('an explicit port is honored or rejected without silently using a different port', async () => {
  assert.equal(await selectPreviewPort({override:55560,available:async()=>true}),55560);
  await assert.rejects(selectPreviewPort({override:55560,available:async()=>false}),/55560.*excluded/);
  for (const value of ['5432','5173','3300','65536','1e4','']) {
    assert.throws(()=>parsePreviewPort(value),/TCP port/);
  }
});

test('Preview changes only the host port of the verified Preview database', () => {
  const preview='postgres://preview_user:synthetic@127.0.0.1:55432/lead_operations_preview';
  const development='postgres://lead_operations:synthetic@127.0.0.1:5432/lead_operations';
  assert.equal(scopedDatabaseUrl(preview,true,55550).href,preview.replace('55432','55550'));
  assert.throws(()=>scopedDatabaseUrl(development,true,55550),/outside/);
  assert.throws(()=>scopedDatabaseUrl(preview,false,5432),/outside/);
  assert.throws(()=>scopedDatabaseUrl(preview+'?host=localhost',true,55550),/outside/);
});
