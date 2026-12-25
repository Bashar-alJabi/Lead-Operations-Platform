import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { platformServices, restartWait, runServices } from '../scripts/run-services.js';
import { expectedWorkers } from '../src/worker-health.js';

test('the supervisor starts the server and exactly the workers the health check expects', async () => {
  const services = await platformServices();
  assert.equal(services[0]!.name, 'server'); assert.equal(services[0]!.file, 'dist/src/server.js');
  assert.deepEqual(services.slice(1).map(({ file }) => basename(file, '.js')).sort(), expectedWorkers.filter((name) => !name.includes('.')).sort());
});

test('a process that ends is started again after a growing wait, and all of them stop together', { timeout: 30000 }, async (t) => {
  assert.deepEqual([1, 2, 3, 6, 7, 50].map(restartWait), [1000, 2000, 4000, 32000, 60000, 60000]);
  const folder = await mkdtemp(join(tmpdir(), 'lop-services-')); t.after(() => rm(folder, { recursive: true, force: true }));
  const script = async (name: string, source: string) => { const file = join(folder, name + '.mjs'); await writeFile(file, source); return { name, file }; };
  const lines: Record<string, unknown>[] = [];
  const of = (name: string, event: string) => lines.filter((line) => line.name === name && line.event === event);
  const platform = runServices([
    await script('tidy', "const timer=setInterval(()=>{},1000);process.once('SIGTERM',()=>clearInterval(timer));"),
    await script('failing', 'process.exit(3)'),
    await script('stubborn', "setInterval(()=>{},1000);process.on('SIGTERM',()=>{});process.send('ready');"),
  ], { report: (line) => lines.push(line), wait: (failures) => failures * 20, stopWithin: 1500 });
  await new Promise((done) => platform.running.get('stubborn')!.once('message', done));
  while (of('failing', 'service_ended').length < 3) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(of('failing', 'service_ended').slice(0, 3).map(({ code, failures, restartInMs }) => [code, failures, restartInMs]), [[3, 1, 20], [3, 2, 40], [3, 3, 60]]);
  assert.equal(of('tidy', 'service_ended').length, 0, 'one failing process disturbs no other');
  await platform.stop();
  const starts = of('failing', 'service_started').length;
  assert.deepEqual(of('tidy', 'service_stopped').map(({ code, signal }) => [code, signal]), [[0, null]]);
  assert.equal(of('stubborn', 'service_stopped').length, 1); assert.equal(platform.running.size, 0);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(of('failing', 'service_started').length, starts, 'nothing starts again after the stop');
});
