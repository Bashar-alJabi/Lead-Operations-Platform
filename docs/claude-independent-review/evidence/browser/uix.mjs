// Independent Claude Review evidence. Opens the interface as a chosen synthetic user and records errors.
// Findings: CLAUDE-041. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {chromium} from '@playwright/test';import {readFileSync} from 'node:fs';
export const O='http://127.0.0.1:61555',G=JSON.parse(readFileSync('../out/month-ledger.json','utf8'));
const br=await chromium.launch({channel:'msedge',headless:true});export const close=()=>br.close();
export async function open(u,{locale='ar',w=1440,h=900}={}){const c=await br.newContext({viewport:{width:w,height:h},locale});await c.addCookies([{name:'lop_session',value:u.t,url:O}]);await c.addInitScript(l=>localStorage.setItem('lop-locale',l),locale);const p=await c.newPage();p.setDefaultTimeout(6000);p.clicks=0;p.errs=[];p.bad=[];p.on('pageerror',e=>p.errs.push(String(e).slice(0,200)));p.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))p.bad.push(r.status()+' '+r.request().method()+' '+new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g,':id'));});await p.goto(O);await p.waitForSelector('.workspace-brand',{timeout:20000});await p.waitForLoadState('networkidle').catch(()=>{});return p;}
export const text=async(p,s='main')=>(await p.locator(s).first().innerText()).replace(/\n{2,}/g,'\n');
export const api=async(u,path)=>(await fetch(O+path,{headers:{cookie:'lop_session='+u.t,origin:O}})).json();
