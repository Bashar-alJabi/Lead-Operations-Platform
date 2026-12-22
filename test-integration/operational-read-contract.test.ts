import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {createDatabase} from '../src/db.js';
import {sha256} from '../src/security.js';

const url=process.env.TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/lead_operations_test')throw Error('Isolated test database required');

test('Private bounded branch and Lead reads preserve scoped history and paginate timestamp ties',async t=>{
  const db=createDatabase(url);
  const app=await buildApp(db,{logger:false});
  t.after(async()=>{await app.close();await db.end();});
  const org=(await db`INSERT INTO organization(name) VALUES('Synthetic transport') RETURNING id`)[0]!.id;
  const branches=await db`INSERT INTO branch(organization_id,name)
    SELECT ${org},'Branch '||n FROM generate_series(1,125) n RETURNING id`;
  const branch=branches[0]!.id;
  async function session(role:'SUPER_ADMIN'|'MANAGER',scope:string|null){
    const actor=(await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash)
      VALUES(${org},${scope},${role},'Synthetic',${randomBytes(16).toString('hex')+'@example.test'},'fixture-only') RETURNING id`)[0]!.id;
    const token=randomBytes(32).toString('hex');
    await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${actor},${sha256(token)},now()+interval '1 hour')`;
    return (path:string)=>app.inject({method:'GET',url:path,headers:{cookie:'lop_session='+token}});
  }
  const admin=await session('SUPER_ADMIN',null),other=await session('MANAGER',branches[1]!.id);
  const campaign=(await db`INSERT INTO campaign(organization_id,branch_id,name,status,routing_method)
    VALUES(${org},${branch},'Études','ACTIVE','MANUAL') RETURNING id`)[0]!.id;
  const contact=(await db`INSERT INTO contact(organization_id,name,phone_normalized)
    VALUES(${org},'Élodie','+15550002345') RETURNING id`)[0]!.id;
  const leads=await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,lifecycle,created_at)
    SELECT ${org},${branch},${campaign},${contact},'MANUAL','CLOSED',now() FROM generate_series(1,27) RETURNING id`;
  const id=leads[0]!.id;
  await db`INSERT INTO lead_activity(lead_id,event_type,detail) SELECT ${id},'NOTE_ADDED',jsonb_build_object('text',repeat('x',512))
    FROM generate_series(1,100)`;
  const path='/api/leads/'+id;
  const list=await admin('/api/branches');
  const full=await admin(path);
  const compact=await admin(path+'?summary=true');
  console.log('response bytes', {branches:list.rawPayload.length,detail:full.rawPayload.length,summary:compact.rawPayload.length});
  assert.equal(list.statusCode,200);assert.equal(compact.statusCode,200);
  assert.equal(full.json().activities.length,100);
  assert.equal('activities' in compact.json(),false);
  assert.ok(compact.rawPayload.length<full.rawPayload.length/3);
  assert.equal(compact.json().relatedLeads.length,20);
  const tail=await admin(path+'?summary=true&relatedCursor='+encodeURIComponent(compact.json().nextRelatedCursor));
  assert.equal(tail.json().nextRelatedCursor,null);
  assert.equal(new Set([...compact.json().relatedLeads,...tail.json().relatedLeads].map(row=>row.id)).size,26);
  assert.equal(list.json().items.length,100);
  assert.equal(list.json().items[0].ai_defaults,undefined);
  assert.equal(list.json().items[0].business_hours,undefined);
  const next=await admin('/api/branches?cursor='+encodeURIComponent(list.json().nextCursor));
  assert.equal(new Set([...list.json().items,...next.json().items].map(row=>row.id)).size,125);
  assert.equal((await other('/api/branches')).json().items.length,1);
  const denied=await other(path+'?summary=true&relatedCursor='+encodeURIComponent(compact.json().nextRelatedCursor));
  assert.equal(denied.statusCode,404);
  const unauthorized=await app.inject({method:'GET',url:path});
  assert.equal(unauthorized.statusCode,401);
  for(const res of [list,full,compact,denied,unauthorized,await admin('/api/leads?q=%C3%A9lodie')]){
    assert.equal(res.headers['cache-control'],'private, no-store');
  }
  assert.equal((await admin('/api/leads?q=%C3%A9lodie')).json().items.length,27);
});
