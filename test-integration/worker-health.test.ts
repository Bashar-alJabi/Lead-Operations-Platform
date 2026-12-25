import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,isIsolatedTestDatabase} from '../src/db.js';
import {workerHealth,recordWorkerPulse} from '../src/worker-health.js';
import {isolatedStep,notHeldBack,releaseHeldRecords} from '../src/worker-isolation.js';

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

test('A record that keeps failing is held without stopping its queue, shown in health, and returned only by an operator', async t=>{
  const db=createDatabase(process.env.TEST_DATABASE_URL);
  assert(isIsolatedTestDatabase(db));
  t.after(async()=>{ await db`delete from worker_record_failure where queue='AI_FOLLOWUP_SCHEDULE'`; await db.end(); });
  const done:string[]=[];
  // A queue of two records. The first one fails every time; the second must not wait for it.
  const step=()=>isolatedStep(db,'AI_FOLLOWUP_SCHEDULE',mark=>db.begin(async tx=>{
    const [next]=await tx`SELECT q.id FROM (VALUES('broken',1),('healthy',2)) q(id,position)
      WHERE q.id<>ALL(${done}) AND ${notHeldBack(tx,'AI_FOLLOWUP_SCHEDULE',tx`q.id`)} ORDER BY q.position LIMIT 1`;
    if(!next)return false;
    mark(next.id); if(next.id==='broken')throw new Error('SYNTHETIC_DEFECT'); done.push(next.id); return true;
  }));
  assert.equal(await step(),true); assert.equal(await step(),true); assert.deepEqual(done,['healthy']); assert.equal(await step(),false);
  const row=async()=>(await workerHealth(db)).records.find(r=>r.queue==='AI_FOLLOWUP_SCHEDULE');
  assert.deepEqual(await row(),{queue:'AI_FOLLOWUP_SCHEDULE',retrying:1,held:0});
  for(let attempt=2;attempt<=5;attempt++){ await db`update worker_record_failure set retry_at=now() where record_id='broken'`; await step(); }
  assert.deepEqual(await row(),{queue:'AI_FOLLOWUP_SCHEDULE',retrying:0,held:1});
  assert.equal((await workerHealth(db)).ok,false);
  await db`update worker_record_failure set retry_at=now()-interval '1 day' where record_id='broken'`;
  assert.equal(await step(),false); // time alone never releases it
  assert.equal(await releaseHeldRecords(db,'AI_FOLLOWUP_SCHEDULE','other'),0);
  assert.equal(await releaseHeldRecords(db,'AI_FOLLOWUP_SCHEDULE','broken'),1);
  assert.equal(await row(),undefined); assert.equal(await step(),true); assert.deepEqual(await row(),{queue:'AI_FOLLOWUP_SCHEDULE',retrying:1,held:0});
});
