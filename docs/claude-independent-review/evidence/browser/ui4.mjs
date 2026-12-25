// Independent Claude Review evidence. Agent answers a waiting customer, step by step.
// Findings: CLAUDE-042. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {open,close,G} from './uix.mjs';const a=G.B[0].a[0];const p=await open(a);const step=async(n,f)=>{await f();p.clicks++;await p.waitForLoadState('networkidle').catch(()=>{});await p.waitForTimeout(500);console.log(p.clicks,n,'| h:',(await p.locator('main h1:visible,main h2:visible').allInnerTexts()).join(' / ').slice(0,120));};
await step('waiting card',()=>p.locator('main button',{hasText:'عملاء ينتظرون ردًا'}).click());
console.log((await p.locator('main table').first().innerText()).split('\n').slice(0,26).join(' ~ '));await p.screenshot({path:'../out/ui/list-waiting.png'});
await step('details',()=>p.locator('main tbody button',{hasText:'التفاصيل'}).first().click());
console.log('tab selected:',await p.locator('main [role=tab][aria-selected=true]').innerText());
await step('conversations tab',()=>p.locator('main [role=tab]',{hasText:'المحادثات'}).click());await p.screenshot({path:'../out/ui/conv-agent.png',fullPage:true});
const box=p.getByLabel('نص الرسالة',{exact:false}).first();console.log('composer visible',await box.isVisible().catch(()=>false),'y',(await box.boundingBox().catch(()=>null))?.y);
if(await box.isVisible().catch(()=>false)){await box.fill('مرحبًا، شكرًا لتواصلك معنا');await step('send',()=>p.locator('main button',{hasText:'وضع الرسالة في قائمة الإرسال'}).click());}
console.log('bad',p.bad);await step('back',()=>p.locator('main button',{hasText:'عودة'}).first().click());console.log('filter kept? rows',await p.locator('main tbody tr').count(),(await p.locator('main').innerText()).match(/(ينتظر[^\n]*|مرشح[^\n]*|العدد[^\n]*)/g)?.slice(0,6));await p.screenshot({path:'../out/ui/list-after.png'});
await close();
