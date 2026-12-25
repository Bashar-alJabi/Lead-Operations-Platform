// Independent Claude Review evidence. Generates duplicate, late and expired payment evidence.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';const d='dist/test-integration/';let s=r(d+'payment-workflow.test.js','utf8');
const a=s.indexOf("await t.test('one merchant lease prevents parallel writes");if(a<0)throw 1;
s=s.slice(0,a)+`
 const par=async(k=6)=>{for(let i=0;i<14;i++){const x=await Promise.all(Array.from({length:k},()=>processOnePaymentReceipt(db,adapters).catch(e=>'ERR '+(e.code??e.message))));if(x.some(y=>typeof y==='string'))console.log('REPRO worker error',[...new Set(x.filter(y=>typeof y==='string'))].join());if(!x.some(y=>y===true))break;}};
 const tally=async(id)=>({payments:(await db\`SELECT count(*)::integer n FROM payment_record WHERE intent_id=\${id}\`.catch(async()=>db\`SELECT count(*)::integer n FROM payment_record\`))[0].n,enroll:await countEnrollment(),jobs:(await db\`SELECT j.state,count(*)::integer n FROM payment_receipt_job j JOIN payment_webhook_event e ON e.id=j.event_id WHERE e.object_id=\${snapshots.get(id).sessionId} GROUP BY 1 ORDER BY 1\`).map(x=>x.state+':'+x.n).join(' ')});
 const link=async()=>{const id=await request();await processOnePaymentDispatch(db,adapters);return id;};
 const E='checkout.session.expired',F='checkout.session.async_payment_failed',S='checkout.session.async_payment_succeeded',C='checkout.session.completed';
 let id=await link();let sid=snapshots.get(id).sessionId;
 console.log('REPRO dispatch',(await dispatchState(id)).state);
 await send(id,sid,F);await par();console.log('REPRO A failed while still open',JSON.stringify(await tally(id)));
 paid(id);await Promise.all([C,S,C,S,E].map(t=>send(id,sid,t)));await par();console.log('REPRO A then 5 events at once, paid',JSON.stringify(await tally(id)));
 await send(id,sid,E);await send(id,sid,F);await par();console.log('REPRO A late expired and failed after payment',JSON.stringify(await tally(id)));
 const evt='evt_SameId000000000001';const again=await Promise.all(Array.from({length:6},()=>send(id,sid,C,evt)));console.log('REPRO same event id x6',again.map(x=>x.statusCode+(x.json().duplicate?'d':'')).join(' '));await par();console.log('REPRO A after duplicates',JSON.stringify(await tally(id)));
 id=await link();sid=snapshots.get(id).sessionId;paid(id);await Promise.all([send(id,sid,C),send(id,sid,S)]);await par();console.log('REPRO B second paid link, same lead',JSON.stringify(await tally(id)),'total payments',(await db\`SELECT count(*)::integer n FROM payment_record\`)[0].n);
 id=await link();sid=snapshots.get(id).sessionId;snapshots.get(id).status='EXPIRED';await send(id,sid,E);await par();console.log('REPRO C expired unpaid',JSON.stringify(await tally(id)));
 paid(id);await send(id,sid,C);await par();console.log('REPRO C paid evidence after expired',JSON.stringify(await tally(id)));
 console.log('REPRO records',JSON.stringify(await db\`SELECT * FROM payment_record\`));console.log('REPRO unsigned',(await send(id,sid,C,'evt_Unsigned0000001',false)).statusCode);
});`;
w(d+'repro6-pay.js',s);
