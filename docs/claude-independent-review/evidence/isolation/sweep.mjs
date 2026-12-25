// Independent Claude Review evidence. Sends every role to records of another branch, agent or organization on every route.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import dc from 'node:diagnostics_channel';import {cluster} from './pgx.mjs';import {randomBytes,randomUUID} from 'node:crypto';import {writeFileSync} from 'node:fs';
const src=process.argv[2];const c=await cluster(src,'sweep-'+src);process.env.DATABASE_URL=c.url();process.env.NODE_ENV='test';process.env.APP_ORIGIN='http://127.0.0.1:5173';process.env.CREDENTIAL_ENCRYPTION_KEY='ab'.repeat(32);
const routes=[];dc.subscribe('fastify.initialization',({fastify})=>fastify.addHook('onRoute',r=>{for(const m of [r.method].flat())if(m!=='HEAD'&&m!=='OPTIONS')routes.push({m,url:r.url,body:r.schema?.body,q:r.schema?.querystring});}));
const {createDatabase}=await import('./dist/src/db.js');const {buildApp}=await import('./dist/src/app.js');const {sha256}=await import('./dist/src/security.js');
const db=createDatabase(c.url());const app=await buildApp(db,{logger:false,globalRateLimitMax:1e9});await app.ready();
const users=await db`SELECT id,role,branch_id,name FROM user_account WHERE active`;const ck={};for(const u of users){const t=randomBytes(32).toString('hex');await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${u.id},${sha256(t)},now()+interval '6 hours')`;ck[u.id]='lop_session='+t;}
const cols=await db`SELECT c.table_name t,array_agg(c.column_name::text) c FROM information_schema.columns c JOIN information_schema.tables x USING(table_schema,table_name) WHERE c.table_schema='public' AND x.table_type='BASE TABLE' GROUP BY 1`;
const items=[];for(const {t,c:cs} of cols){if(!cs.includes('id')||t==='user_session'||t==='organization')continue;const has=x=>cs.includes(x);
 let q;if(t==='lead')q=db`SELECT x.id::text,x.id::text lead,x.branch_id b,x.assigned_agent_id a FROM lead x LIMIT 12`;
 else if(has('lead_id'))q=db`SELECT x.id::text,l.id::text lead,l.branch_id b,l.assigned_agent_id a FROM ${db(t)} x JOIN lead l ON l.id=x.lead_id LIMIT 5`;
 else if(has('conversation_id'))q=db`SELECT x.id::text,l.id::text lead,l.branch_id b,l.assigned_agent_id a,x.conversation_id::text parent FROM ${db(t)} x JOIN conversation v ON v.id=x.conversation_id JOIN lead l ON l.id=v.lead_id LIMIT 5`;
 else if(t==='contact')q=db`SELECT x.id::text,l.id::text lead,l.branch_id b,l.assigned_agent_id a FROM contact x JOIN lead l ON l.contact_id=x.id WHERE NOT EXISTS(SELECT 1 FROM lead o WHERE o.contact_id=x.id AND o.branch_id<>l.branch_id) LIMIT 6`;
 else if(has('branch_id'))q=db`SELECT x.id::text,x.branch_id b FROM ${db(t)} x WHERE x.branch_id IS NOT NULL LIMIT 5`;
 else if(t==='branch')q=db`SELECT x.id::text,x.id b FROM branch x`;else continue;
 try{for(const r of await q)items.push({t,...r});}catch(e){}}
const uniq=new Set();const it=items.filter(x=>!uniq.has(x.id)&&uniq.add(x.id));
const gen=(s,n='')=>{if(!s)return undefined;if(s.const!==undefined)return s.const;if(s.enum)return s.enum[0];const ty=[s.type].flat()[0];if(s.anyOf||s.oneOf)return gen((s.anyOf||s.oneOf)[0],n);if(ty==='object'||s.properties){const o={};for(const k of s.required||[])o[k]=gen(s.properties?.[k],k);return o;}if(ty==='array')return Array.from({length:s.minItems||0},()=>gen(s.items,n));if(ty==='integer'||ty==='number')return s.minimum??1;if(ty==='boolean')return true;if(ty==='null')return null;if(s.format==='uuid'||/Id$|Key$/.test(n)||/0-9a-f/.test(s.pattern||''))return randomUUID();if(s.format==='date-time')return new Date(Date.now()+864e5).toISOString();if(s.format==='email')return 'x@y.test';return 'Review reason text'.slice(0,s.maxLength||18).padEnd(s.minLength||0,'x');};
let ip=0;const call=async(u,m,url,body)=>{const r=await app.inject({method:m,url,headers:{cookie:ck[u.id],origin:process.env.APP_ORIGIN},...(m==='GET'?{}:{payload:body??{}}),remoteAddress:`10.${(ip>>16)&255}.${(ip>>8)&255}.${ip++&255}`});return r;};
const outs=users.filter(u=>u.role!=='SUPER_ADMIN');const sa=users.find(u=>u.role==='SUPER_ADMIN');
const foreign=(u,x)=>u.role==='MANAGER'?x.b!==u.branch_id:(x.lead?x.a!==u.id:x.b!==u.branch_id);
const R=routes.filter((r,i)=>r.url.startsWith('/api/')&&r.url.includes(':')&&routes.findIndex(q=>q.m===r.m&&q.url===r.url)===i);
const stat={get:{routes:0,ownerHit:0,foreignReq:0,foreign200:0},mut:{routes:0,foreignReq:0,codes:{}}};const flags=[];const covered=new Set();const uncovered=[];
const fill=(url,x)=>{const ps=url.match(/:\w+/g);if(ps.length===1)return url.replace(ps[0],x.id);const parent=x.parent||x.lead||x.b;if(ps.length===2)return url.replace(ps[0],parent).replace(ps[1],x.id);return null;};
const t0=Date.now();
for(const r of R.filter(r=>r.m==='GET')){stat.get.routes++;let own=0;
 for(const x of it){const url=fill(r.url,x);if(!url)continue;const o=await call(sa,'GET',url);if(o.statusCode!==200){ // some routes are staff only
   const legit=outs.find(u=>!foreign(u,x));if(!legit)continue;const o2=await call(legit,'GET',url);if(o2.statusCode!==200)continue;}
  own++;for(const u of outs.filter(u=>foreign(u,x)).slice(0,3)){stat.get.foreignReq++;const f=await call(u,'GET',url);if(f.statusCode===200){stat.get.foreign200++;const len=f.body.length;flags.push({route:r.url,table:x.t,role:u.role,len,body:f.body.slice(0,160)});}}}
 if(own){covered.add(r.url);stat.get.ownerHit+=own;}else uncovered.push(r.url);}
for(const r of R.filter(r=>r.m!=='GET')){stat.mut.routes++;let done=0;
 for(const x of it){if(done>40)break;const url=fill(r.url,x);if(!url)continue;const us=outs.filter(u=>foreign(u,x));const u=us[done%Math.max(1,us.length)];if(!u)continue;const f=await call(u,r.m,url,gen(r.body));stat.mut.foreignReq++;done++;stat.mut.codes[f.statusCode]=(stat.mut.codes[f.statusCode]||0)+1;if(f.statusCode<300||f.statusCode>=500)flags.push({route:r.m+' '+r.url,table:x.t,role:u.role,code:f.statusCode,body:f.body.slice(0,160)});}}
console.log(src,'ids',it.length,'ms',Date.now()-t0,JSON.stringify(stat),'GET routes with a real hit',covered.size);const g={};for(const f of flags){const k=[f.route,f.table,f.role,f.code??200].join('|');(g[k]??=[0,f.body])[0]++;}for(const [k,v] of Object.entries(g))console.log('FLAG',k,v[0],v[1]);
writeFileSync('../out/sweep-'+src+'.json',JSON.stringify({covered:[...covered],uncovered,flags},null,1));await app.close();await db.end();c.stop();
