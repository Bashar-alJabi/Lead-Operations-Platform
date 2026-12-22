import {intakeFieldReadiness} from '../src/intake-fields.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';
import { decodeCursor, encodeCursor } from '../src/pagination.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');

test('Campaign intake, scheduling and precise pagination preserve scoped contracts', async t => {
  const db = createDatabase(url);
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  const app = await buildApp(db, { logger: false, globalRateLimitMax: 10000 });
  t.after(async () => { await app.close(); await db.end(); });
  const org = (await db`INSERT INTO organization(name) VALUES('Synthetic Batch B') RETURNING id`)[0]!.id;
  const branch = (await db`INSERT INTO branch(organization_id,name,timezone) VALUES(${org},'Paris','Europe/Paris') RETURNING id`)[0]!.id;
  const foreign = (await db`INSERT INTO branch(organization_id,name,timezone) VALUES(${org},'Other','UTC') RETURNING id`)[0]!.id;
  const campaign = (await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES(${org},${branch},'Manual fixture') RETURNING id`)[0]!.id;
  const user = async (label: string, role: string, scope: string | null, created: string) => {
    const id = (await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash,created_at)
      VALUES(${org},${scope},${role},${label},${randomUUID()+'@fixture.test'},'synthetic',${created}::text::timestamptz) RETURNING id`)[0]!.id as string;
    const token = randomUUID();
    await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${id},${sha256(token)},now()+interval '1 hour')`;
    return { id, cookie: 'lop_session='+token };
  };
  const admin = await user('Admin', 'SUPER_ADMIN', null, '2025-01-01T00:01:00Z');
  const manager = await user('Manager', 'MANAGER', branch, '2025-01-01T00:00:59.999999Z');
  const agent = await user('Agent', 'AGENT', branch, '2025-01-01T00:00:59.999998Z');
  const second = await user('Second Agent', 'AGENT', branch, '2025-01-01T00:00:59.999998Z');
  const api = (method: 'GET'|'POST'|'PUT'|'PATCH', path: string, payload?: object, actor = manager) =>
    app.inject({ method, url: path, payload, headers: { origin, cookie: actor.cookie } });
  await t.test('required input counts respect both API capacities and reject impossible legacy lengths',async()=>{
    const [target]=await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES(${org},${foreign},'Limits') RETURNING id`;
    const id=target!.id;
    let count=0;
    for(const n of [64,65,200,201]){
      await db`WITH defs AS (INSERT INTO field_definition(organization_id,branch_id,campaign_id,key,label,field_type)
        SELECT ${org},${foreign},${id},'key_'||i,'Label '||i,'TEXT' FROM generate_series(${count+1}::int,${n}::int) i RETURNING id)
        INSERT INTO campaign_field(campaign_id,field_id,required_stage,visible_to_manager,editable_by_manager)
        SELECT ${id},id,'LEAD_CREATION',true,true FROM defs`;
      const ready=await intakeFieldReadiness(db,id);
      assert.equal(ready.manualManager,n<=200);
      assert.equal(ready.importManager,n<=64);
      count=n;
    }
    const [inactive]=await db`UPDATE field_definition SET active=false WHERE campaign_id=${id} AND key='key_201' RETURNING id,version`;
    await db`UPDATE campaign SET status='ACTIVE' WHERE id=${id}`;
    const reactivated=await api('PATCH','/api/fields/'+inactive!.id,{version:inactive!.version,label:'Label 201',validation:{},options:[],active:true},admin);
    assert.equal(reactivated.statusCode,409,reactivated.body);
    assert.equal(reactivated.json().error,'REQUIRED_INTAKE_FIELD_NOT_WRITABLE');
    assert.equal((await intakeFieldReadiness(db,id)).manualManager,true);
    await db`UPDATE campaign_field SET active=false WHERE campaign_id=${id} AND field_id IN
      (SELECT id FROM field_definition WHERE campaign_id=${id} AND key<>'key_1')`;
    await db`UPDATE field_definition SET validation='{"minLength":501}' WHERE campaign_id=${id} AND key='key_1'`;
    assert.equal((await intakeFieldReadiness(db,id)).manualSuperAdmin,false);
  });
  async function pages(path: string) {
    const seen: string[] = [];
    let cursor = '';
    for (let i=0;i<8;i++) {
      const r = await api('GET', path + '?limit=1'+(cursor?'&cursor='+encodeURIComponent(cursor):''), undefined, admin);
      assert.equal(r.statusCode, 200, r.body);
      const page = r.json();
      seen.push(...page.items.map((row: {id:string}) => row.id));
      if (!page.nextCursor) return seen;
      cursor = page.nextCursor;
    }
    assert.fail('Pagination must terminate');
  }
  await t.test('staff cursor preserves submilliseconds and accepts prior exact ISO cursors', async () => {
    assert.deepEqual(await pages('/api/users'), [admin.id, manager.id, ...[agent.id,second.id].sort().reverse()]);
    const cursor = encodeCursor({ timestamp:'2025-01-01T00:01:00.000Z', id:admin.id });
    const legacy = await api('GET','/api/users?limit=1&cursor='+cursor,undefined,admin);
    assert.equal(legacy.json().items[0].id, manager.id);
    assert.match(decodeCursor(legacy.json().nextCursor)!.timestamp, /59\.999999/);
  });
  await t.test('provider catalog retains tied rows and full timestamp precision without expanding branch scope',async()=>{
    const records=await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,created_at)
      SELECT ${org}::uuid,v.branch,'META','META_LEAD_ADS',v.label,v.stamp::timestamptz
      FROM (VALUES(${branch}::uuid,'First','2026-01-01T00:01:00Z'),(${branch}::uuid,'Second','2026-01-01T00:00:59.999999Z'),
        (${branch}::uuid,'Third','2026-01-01T00:00:59.999999Z'),(${foreign}::uuid,'Other branch','2026-01-01T00:01:00Z')) AS v(branch,label,stamp)
      RETURNING id,name`;
    const list='/api/sources/meta/connections';
    const first=await api('GET',list+'?limit=1');
    assert.equal(first.statusCode,200,first.body);
    assert.equal(first.json().items[0].name,'First');
    const second=await api('GET',list+'?limit=1&cursor='+first.json().nextCursor);
    assert.equal(second.statusCode,200,second.body);
    const [high,low]=records.filter(record=>['Second','Third'].includes(record.name)).map(record=>record.id).sort().reverse();
    assert.equal(second.json().items[0].id,high);
    assert.equal(Object.hasOwn(second.json().items[0],'cursor_at'),false);
    const third=await api('GET',list+'?limit=1&cursor='+second.json().nextCursor);
    assert.equal(third.json().items[0].id,low);
    assert.equal(third.json().nextCursor,null);
  });
  const field = (await api('POST','/api/fields',{scope:'BRANCH',branchId:branch,key:'fixture_field',label:'Fixture input',fieldType:'TEXT',valueMode:'SOURCE',options:[],validation:{}})).json().id;
  const path = `/api/campaigns/${campaign}/fields/${field}`;
  const binding = {active:true,position:0,requiredStage:'LEAD_CREATION',visibleToAgent:false,editableByAgent:false,
    visibleToManager:true,editableByManager:false,showInTable:false,showInDetails:true,filterable:false,usableByAutomation:false,usableByAi:false};
  assert.equal((await api('PUT',path,binding)).statusCode,200);
  await t.test('a SOURCE-only creation field makes Manual unusable but remains legal for mapped intake', async () => {
    const ready=await api('GET',`/api/campaigns/${campaign}/readiness`);
    assert.equal(ready.json().ready,false,ready.body);
    assert.ok(ready.json().issues.includes('MANUAL_INTAKE_FIELDS_NOT_READY'),ready.body);
    assert.deepEqual(ready.json().intakeFields,{manualManager:false,manualSuperAdmin:false,importManager:true,importSuperAdmin:true});
    assert.equal((await api('POST',`/api/campaigns/${campaign}/activate`)).statusCode,409);
    const schema=await api('GET',`/api/campaigns/${campaign}/manual-intake-fields`);
    assert.equal(schema.statusCode,200,schema.body);
    assert.equal(schema.json().ready,false);
    const hidden=await api('PUT',path,{...binding,version:1,visibleToManager:false},admin);
    assert.equal(hidden.statusCode,200,hidden.body);
    const catalog=await api('GET',`/api/lead-imports/catalog?kind=CAMPAIGN&branchId=${branch}`);
    assert.deepEqual(catalog.json().items,[{id:campaign,name:'Manual fixture',ready:false}]);
    const upload=await app.inject({method:'POST',
      url:`/api/lead-imports?branchId=${branch}&campaignId=${campaign}&label=fixture.csv&format=CSV&delimiter=%2C&requestId=${randomUUID()}`,
      headers:{origin,cookie:manager.cookie,'content-type':'application/octet-stream'},payload:Buffer.from('name,score\nSynthetic,1\n')});
    assert.equal(upload.json().error,'IMPORT_INTAKE_FIELDS_NOT_READY',upload.body);
    assert.equal((await api('GET',`/api/lead-imports/catalog?kind=CAMPAIGN&branchId=${branch}`,undefined,admin)).json().items[0].ready,true);
  });
  await t.test('an explicit import campaign accepts mapped SOURCE requirements without opening Manual intake',async()=>{
    const [target]=await db`INSERT INTO campaign(organization_id,branch_id,name,source_kind)
      VALUES(${org},${branch},'Synthetic import-only target','IMPORT_CSV') RETURNING id`;
    const route=`/api/campaigns/${target!.id}/fields/${field}`;
    const configured=await api('PUT',route,binding);
    assert.equal(configured.statusCode,200,configured.body);
    const activated=await api('POST',`/api/campaigns/${target!.id}/activate`);
    assert.equal(activated.statusCode,200,activated.body);
    assert.equal((await api('PUT',route,{...binding,version:1,visibleToManager:false},admin)).json().error,'IMPORT_INTAKE_FIELDS_NOT_READY');
    assert.equal((await api('GET',`/api/campaigns/${target!.id}/manual-intake-fields`)).json().ready,false);
    const manual=await api('POST','/api/leads',{branchId:branch,campaignId:target!.id,contact:{name:'Synthetic manual attempt',phone:'+12025550183'}});
    assert.equal(manual.statusCode,404,manual.body);
  });
  await t.test('manual campaign options are active, paged, searchable and branch scoped', async () => {
    const batch = await db`INSERT INTO campaign(organization_id,branch_id,name,status,created_at)
      SELECT ${org},${branch},'Synthetic choice '||i,'ACTIVE','2025-01-01T00:00:00Z'::timestamptz+i*interval '1 microsecond'
      FROM generate_series(1,34) i RETURNING id,name`;
    const query=`/api/leads/manual-campaigns?branchId=${branch}`;
    const first=await api('GET',query);
    assert.equal(first.statusCode,200,first.body);
    assert.equal(first.json().items.length,30);
    const next=await api('GET',query+'&cursor='+first.json().nextCursor);
    assert.deepEqual(next.json().items.map((item:{name:string})=>item.name),['Synthetic choice 4','Synthetic choice 3','Synthetic choice 2','Synthetic choice 1']);
    const search=await api('GET',query+'&q=choice%201');
    assert.ok(search.json().items.some((item:{id:string})=>item.id===batch.find(item=>item.name==='Synthetic choice 1')!.id));
    assert.equal((await api('GET',`/api/leads/manual-campaigns?branchId=${foreign}`)).statusCode,403);
    assert.equal((await api('GET',query,undefined,agent)).statusCode,403);
  });
  const lead = (await db`INSERT INTO lead(organization_id,branch_id,campaign_id,assigned_agent_id,source_kind)
    VALUES(${org},${branch},${campaign},${agent.id},'MANUAL') RETURNING id`)[0]!.id;
  await t.test('local follow-up scheduling resolves branch time, rejects DST ambiguity and preserves an unchanged instant', async () => {
    const route=`/api/leads/${lead}/followups`;
    const made=await api('POST',route,{dueLocal:'2026-03-28T15:00',timezone:'Europe/Paris'},agent);
    assert.equal(made.statusCode,201,made.body);
    const id=made.json().id;
    const read=async()=> (await db`SELECT to_char(due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') due FROM follow_up WHERE id=${id}`)[0]!.due;
    assert.equal(await read(),'2026-03-28T14:00:00.000000Z');
    assert.equal((await api('POST',route,{dueLocal:'2026-03-29T02:30',timezone:'Europe/Paris'},agent)).json().error,'FOLLOW_UP_TIME_NONEXISTENT');
    assert.equal((await api('POST',route,{dueLocal:'2026-10-25T02:30',timezone:'Europe/Paris'},agent)).json().error,'FOLLOW_UP_TIME_AMBIGUOUS');
    assert.equal((await api('PATCH',`/api/followups/${id}`,{version:1,dueAt:'2026-03-28T14:00:00.123456Z'},agent)).statusCode,200);
    assert.equal((await api('PATCH',`/api/followups/${id}`,{version:2,note:'Synthetic updated description'},agent)).statusCode,200);
    assert.equal(await read(),'2026-03-28T14:00:00.123456Z');
    const history=await api('GET',`/api/followups/${id}/history`,undefined,agent);
    assert.equal(history.json().items[0].detail.before.dueAt,'2026-03-28T14:00:00.123456Z');
    assert.equal(history.json().items[0].detail.after.dueAt,'2026-03-28T14:00:00.123456Z');
    const config=(await api('GET',`/api/campaigns/${campaign}`)).json().campaign;
    const override=await api('PATCH',`/api/campaigns/${campaign}`,{version:config.version,name:config.name,sourceKind:config.source_kind,
      routingMethod:config.routing_method,messagingEnabled:false,aiEnabled:false,followUpTimezone:'Asia/Tokyo'});
    assert.equal(override.statusCode,200,override.body);
    assert.equal((await api('GET',route,undefined,agent)).json().timezone,'Asia/Tokyo');
    assert.equal((await api('POST',route,{dueLocal:'2026-03-28T15:00',timezone:'Europe/Paris'},agent)).statusCode,409);
    const tokyo=await api('POST',route,{dueLocal:'2026-03-28T15:00',timezone:'Asia/Tokyo'},agent);
    assert.equal(tokyo.statusCode,201,tokyo.body);
    assert.equal((await db`SELECT due_at FROM follow_up WHERE id=${tokyo.json().id}`)[0]!.due_at.toISOString(),'2026-03-28T06:00:00.000Z');
  });
  await t.test('follow-up pages preserve equal and adjacent microsecond boundaries in both directions',async()=>{
    const ids=(await db`SELECT id FROM follow_up WHERE lead_id=${lead}`).map(row=>row.id as string);
    while (ids.length<4) {
      const created=await api('POST',`/api/leads/${lead}/followups`,{dueAt:'2026-03-28T14:01:00Z'},agent);
      assert.equal(created.statusCode,201,created.body);
      ids.push(created.json().id);
    }
    const [one,two,three,four]=ids.sort();
    const boundaries=[[one,'59.999998'],[two,'59.999999'],[three,'59.999999'],[four,'59.999999']];
    for (const [id, seconds] of boundaries) {
      const stamp='2026-03-28T14:00:'+seconds+'Z';
      await db`UPDATE follow_up SET due_at=${stamp}::text::timestamptz,created_at=${stamp}::text::timestamptz WHERE id=${id!}`;
    }
    assert.deepEqual(await pages('/api/followups'),[one,two,three,four]);
    assert.deepEqual(await pages(`/api/leads/${lead}/followups`),[four,three,two,one]);
  });
  await t.test('campaign templates expose an actionable read state while writes still require a configured sender',async()=>{
    const root=`/api/messaging/campaigns/${campaign}/templates`;
    const empty=await api('GET',root);
    assert.equal(empty.statusCode,200,empty.body);
    assert.deepEqual(empty.json().readiness,{status:'NEEDS_SETUP',reason:'NO_SENDER'});
    assert.equal((await api('GET',root,undefined,agent)).statusCode,403);
    assert.equal((await api('PUT',root+'/'+randomUUID(),{version:0,bound:true})).statusCode,409);
    const [connection]=await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config)
      VALUES(${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Synthetic connection','CONNECTED','{}') RETURNING id`;
    const [sender]=await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
      VALUES(${org},${connection!.id},'synthetic','Synthetic sender','UNKNOWN',true,'{"text":true,"template":true}') RETURNING id`;
    await db`UPDATE campaign SET sender_override_id=${sender!.id} WHERE id=${campaign}`;
    assert.deepEqual((await api('GET',root)).json().readiness,{status:'NEEDS_SETUP',reason:'SENDER_UNHEALTHY'});
    await db`UPDATE messaging_sender SET health='HEALTHY' WHERE id=${sender!.id}`;
    assert.deepEqual((await api('GET',root)).json().readiness,{status:'READY',reason:null});
  });
});
