// Independent Claude Review evidence. Generates signed webhook batches with unfamiliar items, unusual characters and size limits.
// Findings: CLAUDE-002, 027, 033. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';const d='dist/test-integration/';let s=r(d+'ai-customer-inbound.test.js','utf8');
const a=s.indexOf("assert.equal((await receive(raw('invalid'), false))");if(a<0)throw 1;
s=s.slice(0,a)+`
 const now=()=>String(Math.floor(Date.now()/1000));
 const msg=(id,x={})=>({id,from:'15557770000',timestamp:now(),type:'text',text:{body:'hello '+id},...x});
 const env=(value,field='messages')=>JSON.stringify({object:'whatsapp_business_account',entry:[{id:'123456789',changes:[{field,value:{messaging_product:'whatsapp',metadata:{phone_number_id:'15550001111'},...value}}]}]});
 const n=async()=>(await db\`SELECT count(*)::integer AS n FROM integration_event\`)[0].n;
 const go=async(label,body)=>{const b=await n();const x=await receive(body);console.log('REPRO',label,x.statusCode,x.body.slice(0,140),'stored',await n()-b);};
 await go('one normal message',env({messages:[msg('m1')]}));
 const noFrom=msg('m3',{from_user_id:'US.13491208655302741918'});delete noFrom.from;
 await go('normal + one without phone number',env({messages:[msg('m2'),noFrom]}));
 await go('phone present and from_user_id also present',env({messages:[msg('m4',{from_user_id:'US.13491208655302741918'})]}));
 await go('status played only',env({statuses:[{id:'w1',status:'played',timestamp:now(),recipient_id:'15557770000'}]}));
 await go('normal message + status played',env({messages:[msg('m5')],statuses:[{id:'w1',status:'played',timestamp:now(),recipient_id:'15557770000'}]}));
 await go('status without recipient_id',env({statuses:[{id:'w2',status:'delivered',timestamp:now(),recipient_user_id:'US.13491208655302741918'}]}));
 await go('user_preferences field',env({user_preferences:[{wa_id:'15557770000',detail:'User requested to stop marketing messages',category:'marketing_messages',value:'stop',timestamp:1731705721}]},'user_preferences'));
 await go('system message (number change)',env({messages:[msg('m6',{type:'system',text:undefined,system:{body:'changed',type:'user_changed_number'}})]}));
 await go('NUL character in text',env({messages:[msg('m7',{text:{body:'a\\u0000b'}})]}));
 await go('normal + NUL character',env({messages:[msg('m8'),msg('m9',{text:{body:'a\\u0000b'}})]}));
 await go('lone surrogate in text',env({messages:[msg('m10',{text:{body:'a\\ud800b'}})]}));
 await go('101 messages',env({messages:Array.from({length:101},(_,i)=>msg('b'+i))}));
 await go('100 messages',env({messages:Array.from({length:100},(_,i)=>msg('c'+i))}));
 await go('body over 1 MB',env({messages:[msg('m11')],contacts:[{profile:{name:'x'.repeat(1100000)}}]}));
 for(let i=0;i<8;i++)await processOneInboundEvent(db);
 console.log('REPRO states',JSON.stringify(await db\`SELECT state,failure_code,count(*)::integer n FROM integration_event GROUP BY 1,2 ORDER BY 3 DESC\`));
});`;
w(d+'repro5-webhook.js',s);
