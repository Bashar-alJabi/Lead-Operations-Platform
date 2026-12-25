// Independent Claude Review evidence. Visits every page and tab for three roles and lists what is on them.
// Findings: CLAUDE-007. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {open,close,G} from './uix.mjs';import {writeFileSync} from 'node:fs';
const who={agent:G.B[0].a[0],manager:G.B[0].m,admin:G.admin};
async function sweep(role){const u=who[role];const p=await open(u);const out=[];const seen=new Set();
 const dump=async name=>{await p.waitForLoadState('networkidle').catch(()=>{});await p.waitForTimeout(900);const d=await p.evaluate(()=>{const v=e=>e.offsetParent!==null&&getComputedStyle(e).visibility!=='hidden';const m=document.querySelector('main')??document.body;const t=(s,n=60)=>[...new Set([...m.querySelectorAll(s)].filter(v).map(e=>(e.getAttribute('aria-label')||e.innerText||e.placeholder||'').trim().replace(/\s+/g,' ').slice(0,70)).filter(Boolean))].slice(0,n);return {h:t('h1,h2,h3,h4'),b:t('button,a[href],summary',50),l:t('label,legend',50),th:t('th',30),tabs:t('[role=tab]'),n:(m.innerText.match(/\S+/g)??[]).length,over:document.documentElement.scrollWidth-document.documentElement.clientWidth};});out.push('\n### '+name+'  (words '+d.n+(d.over>0?', overflow '+d.over:'')+')\nheadings: '+d.h.join(' | ')+'\ntabs: '+d.tabs.join(' | ')+'\nbuttons: '+d.b.join(' | ')+'\nfields: '+d.l.join(' | ')+'\ncolumns: '+d.th.join(' | '));return d;};
 const nav=()=>p.locator('aside nav button, nav[aria-label] button');
 const labels=async()=>[...new Set((await p.locator('aside button').allInnerTexts()).map(s=>s.trim()).filter(Boolean))];
 const main=await labels();out.push('SIDEBAR: '+main.join(' | '));
 const visit=async(sel,name)=>{if(seen.has(name))return;seen.add(name);try{await p.locator(sel).filter({hasText:name}).first().click({timeout:3000});}catch(e){out.push('\n### '+name+' NOT CLICKABLE '+String(e).split('\n')[0]);return;}
  const d=await dump(name);for(const t of d.tabs){try{await p.locator('main [role=tab]').filter({hasText:t}).first().click({timeout:2000});await dump(name+' > '+t);}catch{out.push('tab not opened '+t);}}
  const sub=(await p.locator('.workspace-subnav button').allInnerTexts()).map(s=>s.trim()).filter(Boolean);if(sub.length)out.push('RELATED '+name+': '+sub.join(' | '));return sub;};
 for(const n of main){const sub=await visit('aside button',n)??[];for(const s of sub){await p.locator('aside button').filter({hasText:n}).first().click().catch(()=>{});await p.waitForTimeout(150);await visit('.workspace-subnav button',s);}}
 out.push('\nHTTP errors: '+[...new Set(p.bad)].join(' ; ')+'\nJS errors: '+[...new Set(p.errs)].join(' ; '));writeFileSync('../out/ui/sweep-'+role+'.txt',out.join('\n'));return out.length;}
console.log(await Promise.all(Object.keys(who).map(r=>sweep(r).catch(e=>r+' '+e.stack))));await close();
