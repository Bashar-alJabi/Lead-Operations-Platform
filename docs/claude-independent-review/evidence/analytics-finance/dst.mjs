// Independent Claude Review evidence. Every half hour of 2027 in six time zones for follow-up times.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {resolveFollowUpLocalTime as f} from './dist/src/follow-up-time.js';
for(const z of ['Europe/Berlin','Europe/Paris','Europe/London','Asia/Riyadh','America/New_York','Australia/Lord_Howe']){let ok=0,bad=0;const e={};const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:z,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 for(let t=Date.UTC(2027,0,1);t<Date.UTC(2028,0,1);t+=1800000){const w=new Date(t).toISOString().slice(0,16);try{const r=f(w,z);fmt.format(new Date(r)).replace(' ','T')===w?ok++:bad++;}catch(x){const k=x.message;(e[k]??=[]).push(w);}}
 console.log(z,'ok',ok,'wrong',bad,Object.entries(e).map(([k,v])=>k+' '+v.join(',')).join(' | '));}
