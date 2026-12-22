import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,isIsolatedTestDatabase} from '../src/db.js';
import {workerHealth,recordWorkerPulse} from '../src/worker-health.js';

test('Independent health reports missed, failed and stale cycles plus overdue jobs', async t=>{
  const db=createDatabase(process.env.TEST_DATABASE_URL);
  assert(isIsolatedTestDatabase(db));
  t.after(()=>db.end());
  const name='import-worker';
  await db`delete from worker_pulse where name=${name}`;
  assert((await workerHealth(db)).missing.includes(name));
  await recordWorkerPulse(db,name,true);
  assert(!(await workerHealth(db)).missing.includes(name));
  await recordWorkerPulse(db,name,false);
  assert((await workerHealth(db)).failed.includes(name));
  await recordWorkerPulse(db,name,true);
  assert(!(await workerHealth(db)).failed.includes(name));
  await db`update worker_pulse set finished_at=now()-interval '10 minutes' where name=${name}`;
  assert((await workerHealth(db)).stale.includes(name));
  const [job]=await db`insert into background_job(queue,kind,payload,run_after) values ('health-probe','test','{}',now()-interval '1 hour') returning id`;
  try{
    const health=await workerHealth(db);
    assert(health.queues.some(q=>q.name==='background_job' && q.seconds>=3600));
  }finally{
    await db`delete from background_job where id=${job!.id}`;
    await db`delete from worker_pulse where name=${name}`;
  }
});
