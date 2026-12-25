// Independent Claude Review evidence. Walks every page in three languages, two themes and two widths.
// Findings: CLAUDE-007, 016, 025. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {test,type Page} from '@playwright/test';
import {readFile,appendFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const out='../out/visual.jsonl';
const log=(o:unknown)=>appendFile(out,JSON.stringify(o)+'\n');
const audit=(page:Page)=>page.evaluate(()=>{
  const vis=(e:Element)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  const main=document.querySelector('main')??document.body;
  const text=(main as HTMLElement).innerText;
  const codes=[...new Set(text.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g)??[])].slice(0,12);
  const name=(e:Element)=>(e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||e.getAttribute('title')||(e as HTMLElement).innerText||(e as HTMLInputElement).labels?.[0]?.innerText||'').trim();
  const unnamed=[...document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea')].filter(e=>vis(e)&&!name(e)).map(e=>e.outerHTML.slice(0,110)).slice(0,6);
  const lum=(c:number[])=>{const f=c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;});return .2126*f[0]!+.7152*f[1]!+.0722*f[2]!;};
  const cv=document.createElement('canvas').getContext('2d',{willReadFrequently:true})!;
  const rgb=(s:string)=>{cv.clearRect(0,0,1,1);cv.fillStyle='#000';cv.fillStyle=s;cv.fillRect(0,0,1,1);return [...cv.getImageData(0,0,1,1).data];};
  const bg=(e:Element|null):number[]|null=>{while(e){const s=getComputedStyle(e);if(s.backgroundImage!=='none')return null;const c=rgb(s.backgroundColor);if(c[3]===255)return c;if(c[3]!>0)return null;e=e.parentElement;}return [255,255,255,255];};
  const low:string[]=[];
  for(const e of document.querySelectorAll('body *')){
    if(!vis(e)||![...e.childNodes].some(n=>n.nodeType===3&&n.textContent!.trim()))continue;
    if((e as HTMLButtonElement).disabled||e.closest('[disabled],[aria-disabled=true],.sr-only,.skip-link'))continue;
    const s=getComputedStyle(e),b=bg(e),f=rgb(s.color);if(!b||f[3]!==255)continue;
    const a=lum(f),c=lum(b),ratio=(Math.max(a,c)+.05)/(Math.min(a,c)+.05),px=parseFloat(s.fontSize),large=px>=24||(px>=18.66&&+s.fontWeight>=700);
    if(ratio<(large?3:4.5))low.push(ratio.toFixed(2)+' '+(e as HTMLElement).innerText.slice(0,30)+' .'+e.className);
  }
  const small=[...document.querySelectorAll('button,a[href]')].filter(e=>{const r=e.getBoundingClientRect();return vis(e)&&(r.width<24||r.height<24);}).length;
  return {h1:[...document.querySelectorAll('h1')].map(h=>h.innerText),dir:document.documentElement.dir,lang:document.documentElement.lang,
    overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth,codes,unnamed,low:low.slice(0,6),lowCount:low.length,small};
});
test.setTimeout(420000);
test('login errors and invalid stored language',async({page})=>{
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.goto('/');await page.waitForSelector('.auth-card');
  await page.locator('input[type=email]').fill('nobody@browser.test');await page.locator('input[type=password]').fill('wrong-password-123');
  await page.locator('.auth-submit').click();await page.waitForSelector('[role=alert]');
  await log({case:'login-wrong-password-ar',text:await page.locator('[role=alert]').innerText(),...(await audit(page))});
  await page.screenshot({path:'../out/shots/login-ar-error.png'});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(()=>localStorage.setItem('lop-locale','de'));await page.reload();await page.waitForTimeout(1500);
  await log({case:'invalid-stored-language',body:(await page.locator('body').innerText()).slice(0,120),errors});
});
for(const [role,email] of [['admin','admin@browser.test'],['manager','manager@browser.test'],['agent','agent@browser.test']] as const)
 test('walk '+role,async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const console_:string[]=[];page.on('pageerror',e=>console_.push('pageerror '+e.message));
  page.on('console',m=>{if(m.type()==='error')console_.push(m.text().slice(0,160));});
  page.on('response',r=>{if(r.status()>=400)console_.push(r.status()+' '+new URL(r.url()).pathname);});
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.setViewportSize({width:1366,height:850});
  await page.goto('/');await page.waitForSelector('.auth-card');
  await page.locator('input[type=email]').fill(email);await page.locator('input[type=password]').fill(password);await page.locator('.auth-submit').click();
  await page.waitForSelector('.app-shell');
  for(const [locale,theme,width] of [['ar','light',1366],['en','dark',1366],['fr','light',1366],['ar','dark',390]] as const){
    await page.setViewportSize({width:1366,height:850});
    await page.locator('select.workspace-language').first().selectOption(locale);
    if(await page.locator('html').getAttribute('data-appearance')!==theme)await page.locator('button[aria-pressed]').first().click();
    await page.waitForTimeout(300);
    const count=await page.locator('.sidebar nav button').count();
    for(let i=0;i<count;i++){
      await page.setViewportSize({width:1366,height:850});
      const b=page.locator('.sidebar nav button').nth(i);if(!await b.isVisible())continue;
      const nav=(await b.innerText()).trim();await b.click();await page.waitForTimeout(700);
      await page.setViewportSize({width,height:width<500?844:850});await page.waitForTimeout(150);
      await log({case:'page',role,locale,theme,width,nav,...(await audit(page))});
      await page.screenshot({path:`../out/shots/${role}-${locale}-${theme}-${width}-${i}.png`});
    }
  }
  await log({case:'console',role,messages:[...new Set(console_)].slice(0,20)});
 });
