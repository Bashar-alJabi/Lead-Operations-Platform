// Independent Claude Review evidence. The same for the two AI guards with a chosen test file.
// Findings: CLAUDE-028. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync} from './review-guard.mjs';
if(!process.env.T){console.error('set T to one test file name without .test.js, for example T=ai-operations-facts; without it every result would wrongly read NOTICED');process.exit(2);}
// Review-only: break one guard at a time in a scratch copy of the build and see whether the project's own tests notice.
import EmbeddedPostgres from 'embedded-postgres';import {cpSync,readFileSync,writeFileSync,appendFileSync,mkdirSync} from 'node:fs';import {spawn} from 'node:child_process';import {createServer} from 'node:net';
const M=[
['consent ignored','src/messaging/outbound-policy.js',"consentStatus: consent?.status ?? 'UNKNOWN'","consentStatus: 'GRANTED'",['ai-customer-send','ai-initial-contact','ai-qualification-action','automation']],
['do-not-contact ignored','src/messaging/outbound-policy.js','doNotContact: consent?.do_not_contact ?? false','doNotContact: false',['message-recovery','messaging-setup']],
['webhook signature ignored','src/routes/meta-messaging-webhook.js','if (!equalSecret(signature, expected))','if (false)',['ai-customer-inbound']],
['AI approval ignores context hash','src/ai/runtime-authorization.js','AND a.context_hash=${context.hash} AND u.active','AND ${context.hash}::text IS NOT NULL AND u.active',(process.env.T||'').split(',')],
['AI hourly budget ignored','src/ai/runtime-authorization.js','usage.requests >= approval.requests_per_hour','false',(process.env.T||'').split(',')],
['payment amount mismatch ignored','src/payments/confirmation-worker.js','|| snapshot.minor !== claim.i.minor','',['payment-workflow']],
['late delivery status may regress','src/messaging/delivery-events.js','&& incomingRank > currentRank','',['messaging-load','messaging-setup','message-recovery']],
['branch scope dropped in lead queries','src/lead-query.js',"OR l.branch_id=${actor.branchId}\n  AND (${actor.role === 'MANAGER'} OR","OR ${actor.branchId}::uuid IS NOT NULL\n  AND (${actor.role === 'MANAGER'} OR",['batch-a-authorization','analytics']],
['agent sees whole branch','src/lead-query.js',"OR ${actor.role === 'AGENT'} AND l.assigned_agent_id=${actor.id}))`;\n}","OR ${actor.role === 'AGENT'} AND ${actor.id}::uuid IS NOT NULL))`;\n}",['batch-a-authorization','analytics']],
['revoked session accepted','src/security.js','AND s.revoked_at IS NULL\n      AND s.expires_at','\n      AND s.expires_at',['identity','api']],
['origin check removed','src/app.js',"throw new HttpError(403, 'ORIGIN_DENIED')","void 0",['api','identity']],
['bank confirm open to agents','src/routes/bank-transfers.js',"requireRole(actor, 'SUPER_ADMIN', 'MANAGER');","void 0;",['bank-transfer','analytics']],
['unknown send outcome is retried','src/messaging/send-worker.js',"const unknown = result.kind === 'UNKNOWN';","const unknown = false;",['message-recovery']],
];
const only=process.argv[2]?process.argv[2].split(',').map(Number):M.map((_,i)=>i);const width=4;
async function one(i){const [name,file,from,to,tests]=M[i];const dir='mut/'+i+(process.env.TAG||'');rmSync(dir,{recursive:true,force:true});mkdirSync(dir,{recursive:true});cpSync('dist',dir,{recursive:true});
 let s=readFileSync(dir+'/'+file,'utf8').replace(/\r\n/g,'\n');const n=s.split(from).length-1;if(!n)return console.log(i,name,'PATTERN NOT FOUND');writeFileSync(dir+'/'+file,s.split(from).join(to));
 const pd='../pg/mutc'+i+(process.env.TAG||'');rmSync(pd,{recursive:true,force:true});cpSync('../pg/template',pd,{recursive:true});writeFileSync(pd+'/pg_hba.conf','host all all 127.0.0.1/32 trust\n');appendFileSync(pd+'/postgresql.conf','\nfsync=off\nsynchronous_commit=off\n');
 const port=await new Promise(r=>{const q=createServer();q.listen(0,'127.0.0.1',()=>{const p=q.address().port;q.close(()=>r(p));});});
 const pg=new EmbeddedPostgres({databaseDir:pd,user:'lead_operations_test',password:'x',port,persistent:true,onLog(){},onError(){}});await pg.start();
 const url=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`,env={DATABASE_URL:url,TEST_DATABASE_URL:url,NODE_ENV:'test'};for(const k of ['PATH','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMDRIVE'])if(process.env[k])env[k]=process.env[k];
 const res=[];try{for(const t of tests){const r=await new Promise(ok=>{const c=spawn(process.execPath,['--test','--test-reporter=tap',dir+'/test-integration/'+t+'.test.js'],{env,windowsHide:true});let o='';c.stdout.on('data',d=>o+=d);c.stderr.on('data',d=>o+=d);const k=setTimeout(()=>c.kill(),100000);c.on('exit',x=>{clearTimeout(k);ok([x,(/error: ['|](.*)/.exec(o)||[])[1]||(/error: \|-?\n\s+(.*)/.exec(o)||[])[1]||'']);});});res.push(t+'='+(r[0]===0?'PASSED':'failed('+String(r[1]).slice(0,60)+')'));if(r[0]!==0)break;}}finally{await pg.stop();}
 console.log(i,name,'x'+n,res.some(r=>/failed/.test(r))?'NOTICED':'** NOT NOTICED **',res.join(' '));rmSync(dir,{recursive:true,force:true});}
const q=[...only];await Promise.all(Array.from({length:width},async()=>{while(q.length)await one(q.shift()).catch(e=>console.log('ERR',e?.message??'cluster start'));}));console.log('DONE');
