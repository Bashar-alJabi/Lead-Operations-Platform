import test,{type TestContext} from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID} from 'node:crypto';
import {createDatabase} from '../src/db.js';import {buildApp} from '../src/app.js';import {sha256} from '../src/security.js';
import {googleSheetsAdapter,googleSheetsScopes} from '../src/google/sheets.js';import {processOneExport} from '../src/exports/service.js';import {processOneGoogleExportPreparation} from '../src/google/export-preparation.js';
import {setup} from './google-export.fixture.js';

test('Google export preparation reuses current scoped export cells, creates one immutable paged private job across concurrent intents/workers, and never contacts Google',async t=>{
 const f=await setup(t,60),{db,api}=f,s=await f.source(),before=f.calls(),input=f.intent();const receipts=await Promise.all(Array.from({length:8},()=>f.create(s,'manager',input)));assert.equal(new Set(receipts.map(r=>r.id)).size,1);const id=receipts[0]!.id,root='/api/google/exports/'+id;
 for(let n=0;n<4;n++)await Promise.all([f.worker(),f.worker()]);const detail=await api('GET',root);assert.equal(detail.statusCode,200,detail.body);const j=detail.json();assert.equal(j.state,'READY');assert.equal(j.preparedRows,62);assert.ok(j.sheetId>0);assert.ok(j.header.includes('=long <img> (google_export_long)'));
 const first=(await api('GET',root+'/rows')).json();assert.equal(first.items.length,25);assert.equal(first.nextCursor,25);assert.equal(first.items[0].cells[1],'=UNTRUSTED()');assert.equal(first.items[0].cells[4],f.long);assert.equal(first.items[0].cells[5],0);
 const last=(await api('GET',root+'/rows?after=50')).json();assert.equal(last.items.length,12);assert.equal(last.nextCursor,null);assert.equal(f.calls(),before,'no Google HTTP during preparation');
 for(const who of ['admin','other'])assert.equal((await api('GET',root,undefined,who)).statusCode,404);
 for(const who of ['agent','second'])assert.equal((await api('GET',root,undefined,who)).statusCode,403);
 const exposed=JSON.stringify([j,first,(await api('GET','/api/lead-exports/'+s+'/google-targets')).json()]);for(const secret of ['SyntheticExportClientSecret','SyntheticExportAccess','SyntheticExportRefresh','SYNTHETIC HIDDEN'])assert.ok(!exposed.includes(secret));
 assert.equal((await api('POST','/api/lead-exports/'+s+'/google-preparations',{...input,reason:'Different intent'})).statusCode,409);
 await assert.rejects(db`UPDATE google_export_row SET cells='["forged"]'::jsonb WHERE job_id=${id}`,/GOOGLE_EXPORT_ROWS_IMMUTABLE/);await assert.rejects(db`DELETE FROM google_export_row WHERE job_id=${id}`,/GOOGLE_EXPORT_ROWS_RETAINED/);await assert.rejects(db`UPDATE google_export_history SET reason='forged' WHERE job_id=${id}`,/GOOGLE_EXPORT_HISTORY_IMMUTABLE/);
 assert.equal((await db`SELECT count(*)::int n FROM google_export_job`)[0]!.n,1);assert.equal((await db`SELECT count(*)::int n FROM google_export_row`)[0]!.n,62);
});

test('Google target availability covers every actual export Branch and denies Agent export workflows',async t=>{
 const f=await setup(t),{api}=f;const s=await f.source('admin',true);assert.equal((await api('GET','/api/lead-exports/'+s+'/google-targets',undefined,'admin')).json().items.length,0);assert.equal((await api('POST','/api/lead-exports/'+s+'/google-preparations',f.intent(),'admin')).statusCode,409);
 await f.sharing(f.b,0,true);assert.equal((await api('GET','/api/lead-exports/'+s+'/google-targets',undefined,'admin')).json().items.length,1);await f.create(s,'admin');while(await f.worker()){}
 const own=await f.source(),targets=await api('GET','/api/lead-exports/'+own+'/google-targets');assert.equal(targets.statusCode,200,targets.body);assert.equal(targets.json().items.length,1);assert.ok(!targets.body.includes('clientId'));assert.ok(!targets.body.includes('connection_id'));
 const job=await f.create(own);while(await f.worker()){}assert.equal((await api('GET','/api/google/exports/'+job.id+'/rows')).json().items.length,2);
 assert.equal((await api('GET','/api/google/connections/'+f.cid,undefined,'agent')).statusCode,403);
 assert.equal((await api('GET','/api/lead-exports/'+own+'/google-targets',undefined,'agent')).statusCode,403);
 assert.equal((await api('POST','/api/lead-exports/'+own+'/google-preparations',f.intent(),'agent')).statusCode,403);
 await f.sharing(f.a,1,false);assert.equal((await api('GET','/api/google/exports/'+job.id+'/rows',undefined,'agent')).statusCode,403);assert.equal((await api('GET','/api/google/exports/'+job.id+'/rows',undefined,'other')).statusCode,404);
});

test('Google preparation atomically rolls back an Audit outage, bounds retries, resumes under a real current session, and cannot mutate payload or forge approval/page proofs',async t=>{
 const f=await setup(t),{db,api}=f,s=await f.source(),job=await f.create(s),root='/api/google/exports/'+job.id;
 await db`CREATE FUNCTION synthetic_google_export_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='GOOGLE_EXPORT_STATE' AND (NEW.detail->>'preparedRows')::integer>0 THEN RAISE EXCEPTION 'Synthetic export Audit outage';END IF;RETURN NEW;END $$`;await db`CREATE TRIGGER synthetic_google_export_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION synthetic_google_export_audit_fail()`;
 try{for(let n=0;n<5;n++)await f.worker();const j=(await api('GET',root)).json();assert.equal(j.state,'DEAD_LETTER');assert.equal(j.preparedRows,0);assert.equal(j.version,6);assert.equal((await db`SELECT 1 FROM google_export_row`).length,0);}finally{await db`DROP TRIGGER synthetic_google_export_audit ON audit_log`;await db`DROP FUNCTION synthetic_google_export_audit_fail()`;}
 await assert.rejects(db`UPDATE google_export_job SET state='WAITING',version=version+1 WHERE id=${job.id}`,/GOOGLE_EXPORT_ACTION_APPROVAL_REQUIRED/);
 await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${f.actors.manager!.sid}`;assert.equal((await api('POST',root+'/recover',{version:6,reason:'Stale original session'})).statusCode,401);
 assert.equal((await api('POST',root+'/recover',{version:5,reason:'Stale version'},'alternate')).statusCode,409);assert.equal((await api('POST',root+'/recover',{version:6,reason:'Current owner recovery'},'alternate')).statusCode,200);await f.worker();assert.equal((await api('GET',root,undefined,'alternate')).json().state,'READY');
 await assert.rejects(db`UPDATE google_export_job SET sheet_id=sheet_id+1,version=version+1 WHERE id=${job.id}`,/GOOGLE_EXPORT_IDENTITY_IMMUTABLE/);
 await assert.rejects(db`INSERT INTO google_export_job SELECT (x).* FROM google_export_job j CROSS JOIN LATERAL jsonb_populate_record(NULL::google_export_job,to_jsonb(j)||jsonb_build_object('id',gen_random_uuid(),'request_id',gen_random_uuid(),'version',1,'state','WAITING','prepared_rows',0,'failures',0,'payload_bytes',4096+google_export_cell_bytes(j.header_cells),'cursor_at',NULL,'cursor_id',NULL)) x WHERE j.id=${job.id}`,/GOOGLE_EXPORT_CURRENT_APPROVAL_REQUIRED/);
});

test('Google preparation rechecks source ownership and actual expiry, permits authorized purge after resource revocation, and retains only immutable historical metadata',async t=>{
 const f=await setup(t),{db,api}=f,s=await f.source(),job=await f.create(s),root='/api/google/exports/'+job.id;
 await db`UPDATE user_account SET role='AGENT' WHERE id=${f.actors.manager!.id}`;await f.worker();assert.equal((await db`SELECT state FROM google_export_job WHERE id=${job.id}`)[0]!.state,'NEEDS_ATTENTION');const denied=await api('GET',root);assert.equal(denied.statusCode,403);assert.equal((await db`SELECT 1 FROM google_export_row`).length,0);
 await db`UPDATE user_account SET role='MANAGER' WHERE id=${f.actors.manager!.id}`;
 const managerSource=await f.source(),prepared=await f.create(managerSource);await f.worker();await f.sharing(f.a,1,false);assert.equal((await api('GET','/api/google/exports/'+prepared.id+'/rows')).statusCode,403);
 const current=(await db`SELECT version FROM google_export_job WHERE id=${prepared.id}`)[0]!;assert.equal((await api('POST','/api/google/exports/'+prepared.id+'/cancel',{version:current.version,reason:'Purge private export after access revoked'})).statusCode,200);assert.equal((await db`SELECT 1 FROM google_export_row WHERE job_id=${prepared.id}`).length,0);assert.ok((await db`SELECT 1 FROM google_export_history WHERE job_id=${prepared.id}`).length>=3);
 await f.sharing(f.a,2,true);process.env.GOOGLE_EXPORT_TTL_SECONDS='5';const exp=await f.create(managerSource);await f.worker();const duration=(await db`SELECT extract(epoch FROM expires_at-created_at)::text seconds FROM google_export_job WHERE id=${exp.id}`)[0]!;assert.equal(Number(duration.seconds),5);await new Promise(r=>setTimeout(r,5100));assert.equal((await api('GET','/api/google/exports/'+exp.id+'/rows')).statusCode,410);await f.worker();assert.equal((await db`SELECT state FROM google_export_job WHERE id=${exp.id}`)[0]!.state,'EXPIRED');assert.equal((await db`SELECT 1 FROM google_export_row WHERE job_id=${exp.id}`).length,0);
});

test('Google private export denies current Field revocation and stale setup/session requests; an approval waiting on the real Connection cannot outlive its login',async t=>{
 const f=await setup(t),{api,db}=f,s=await f.source(),job=await f.create(s),root='/api/google/exports/'+job.id;await f.worker();
 assert.equal((await api('POST','/api/lead-exports/'+s+'/google-preparations',{...f.intent(),confirmed:false})).statusCode,400);assert.equal((await api('POST','/api/lead-exports/'+s+'/google-preparations',{...f.intent(),reason:'ab '})).statusCode,400);assert.equal((await api('POST',root+'/cancel',{version:2,reason:'ab '})).statusCode,400);assert.equal((await api('POST','/api/lead-exports/'+s+'/google-preparations',{...f.intent(),resourceVersion:9})).statusCode,409);
 const original=(await db`SELECT * FROM campaign_field WHERE campaign_id=${f.campaign} AND field_id=${f.fields[0]!}`)[0]!;
 await db`UPDATE campaign_field SET visible_to_manager=false,editable_by_manager=false,version=version+1 WHERE campaign_id=${f.campaign} AND field_id=${f.fields[0]!}`;
 assert.equal((await api('GET',root+'/rows')).statusCode,404);assert.equal((await api('GET',root)).statusCode,404);
 await db`UPDATE campaign_field SET visible_to_manager=true,editable_by_manager=true,version=version+1 WHERE campaign_id=${f.campaign} AND field_id=${f.fields[0]!}`;
 assert.equal((await api('GET',root+'/rows')).statusCode,403,'restored permission does not silently rewrite a prepared Field version');assert.ok(original.visible_to_manager);
 const next=await f.source(),intent=f.intent();let release!:()=>void,locked!:()=>void;const ready=new Promise<void>(r=>locked=r),hold=db.begin(async tx=>{await tx`SELECT id FROM integration_connection WHERE id=${f.cid} FOR UPDATE`;locked();await new Promise<void>(r=>release=r);});await ready;
 const pending=api('POST','/api/lead-exports/'+next+'/google-preparations',intent);let waiting=false;try{for(let n=0;n<40;n++){waiting=(await db`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%integration_connection%'`).length>0;if(waiting)break;await new Promise(r=>setTimeout(r,20));}assert.ok(waiting,'approval is actually blocked on the Connection lock');await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${f.actors.manager!.sid}`;}finally{release();await hold;}
 assert.equal((await pending).statusCode,403);assert.equal((await db`SELECT 1 FROM google_export_job WHERE request_id=${intent.requestId}`).length,0);assert.equal((await api('POST','/api/lead-exports/'+next+'/google-preparations',intent,'alternate')).statusCode,202);
});

test('oversized UTF8 payload stays private and reports the payload limit, not access revocation',async t=>{
 const f=await setup(t,220),{db}=f;
 await db`INSERT INTO lead_field_value(lead_id,field_id,value,source,updated_by)
   SELECT id,${f.fields[0]!},to_jsonb(${f.long}::text),'MANUAL',${f.actors.manager!.id}
   FROM lead WHERE campaign_id=${f.campaign} AND id<>${f.leads[0]!} ON CONFLICT DO NOTHING`;
 const source=await f.source(),job=await f.create(source),calls=f.calls();
 for(let n=0;n<12&&await f.worker();n++) { /* bounded local preparation */ }
 const [result]=await db`SELECT state,error_code FROM google_export_job WHERE id=${job.id}`;
 assert.equal(result!.state,'NEEDS_ATTENTION');
 assert.equal(result!.error_code,'GOOGLE_EXPORT_PAYLOAD_LIMIT');
 assert.equal(f.calls(),calls);
});
