import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {headers,login} from './returning-conversation-fixture.js';

test('External contact requires governance, current control and an outcome without contacting the provider',async({browser})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {
    password:string;testToken:string;
  };
  const accounts=[];
  for(const name of ['admin','agent','second','manager','other']){
    const context=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
    const page=await context.newPage();
    await login(page,name+'@browser.test',password);
    accounts.push({context,page});
  }
  const [admin,agent,second,manager,other]=accounts.map(account=>account.page);
  const fixture=await admin!.request.post('/__test__/external-contact',{headers:{...headers,authorization:'Bearer '+testToken}});
  expect(fixture.status()).toBe(200);
  const {leadId,conversationId}=await fixture.json();
  const policy='/api/governance/external-contact';
  const conversation='/api/conversations/'+conversationId;
  const path=conversation+'/external-contact';
  try{
    const initial=await (await admin!.request.get(policy)).json();
    expect(initial.whatsapp).toBe(false);
    const denied=await agent!.request.post(path,{headers,data:{requestId:randomUUID(),channel:'WHATSAPP'}});
    expect(denied.status()).toBe(403);
    expect((await second!.request.get(path)).status()).toBe(404);
    expect((await other!.request.get(path)).status()).toBe(404);
    expect((await manager!.request.put(policy,{headers,data:{...initial,whatsapp:true}})).status()).toBe(403);
    await admin!.locator('.sidebar nav').getByRole('button',{name:'Governance',exact:true}).click();
    const policyPanel=admin!.locator('details').filter({has:admin!.locator('summary',{hasText:'External contact policy'})});
    await policyPanel.locator('summary').click();
    await policyPanel.getByRole('checkbox',{name:'External WhatsApp'}).check();
    await policyPanel.getByRole('checkbox',{name:'Phone call'}).check();
    await policyPanel.getByRole('button',{name:'Save',exact:true}).click();
    await expect.poll(async()=> (await (await admin!.request.get(policy)).json()).version).toBe(initial.version+1);
    expect((await manager!.request.post(path,{headers,data:{requestId:randomUUID(),channel:'WHATSAPP'}})).status()).toBe(409);
    expect((await agent!.request.post(path,{headers,data:{requestId:randomUUID(),channel:'PHONE'}})).status()).toBe(400);

    await agent!.locator('.sidebar nav').getByRole('button',{name:'Leads',exact:true}).click();
    await agent!.locator(`[data-lead-row="${leadId}"]`).getByRole('button',{name:'Details',exact:true}).click();
    await agent!.getByRole('tab',{name:'Conversations',exact:true}).click();
    const panel=agent!.locator('.external-contact');
    await panel.locator('summary').click();
    await panel.getByRole('combobox',{name:'Contact outside the platform'}).selectOption('WHATSAPP');
    const prepared=agent!.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST');
    await panel.getByRole('button',{name:'Prepare contact',exact:true}).click();
    expect((await prepared).status()).toBe(200);
    await expect(panel.getByRole('link',{name:'Open external app'})).toHaveAttribute('href','https://wa.me/15550002227');
    const opened=await (await agent!.request.get(path)).json();
    expect(opened.pending.channel).toBe('WHATSAPP');
    const current=(await (await agent!.request.get(conversation)).json()).conversation;
    for(const action of ['close','return-to-ai']){
      const blocked=await agent!.request.post(conversation+'/'+action,{headers,data:{version:current.version,reason:'Synthetic assertion'}});
      expect(blocked.status()).toBe(409);
      expect((await blocked.json()).error).toBe('EXTERNAL_CONTACT_OUTCOME_REQUIRED');
    }
    await panel.getByRole('combobox',{name:'Outcome'}).selectOption('NO_REPLY');
    await panel.getByRole('textbox',{name:'Optional note'}).fill('Synthetic no reply');
    await panel.getByRole('button',{name:'Save',exact:true}).click();
    await expect(panel.getByRole('status')).toContainText('Outcome recorded');
    const activity=await agent!.request.get('/api/leads/'+leadId+'/activity?category=CONVERSATION');
    expect((await activity.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({
      event_type:'EXTERNAL_CONTACT_RECORDED',detail:expect.objectContaining({channel:'WHATSAPP',outcome:'NO_REPLY'}),
    })]));
    expect((await second!.request.get('/api/leads/'+leadId+'/activity?category=CONVERSATION')).status()).toBe(404);
    const phoneAttempt=randomUUID();
    const phone=await agent!.request.post(path,{headers,data:{requestId:phoneAttempt,channel:'PHONE',phoneConsentSource:'Synthetic phone consent confirmed'}});
    expect(phone.status(),await phone.text()).toBe(200);
    expect((await phone.json()).url).toBe('tel:+15550002227');
    expect((await manager!.request.put(path,{headers,data:{attemptId:phoneAttempt,outcome:'NOT_CONTACTED'}})).status()).toBe(200);
  }finally{
    const state=await (await admin!.request.get(policy)).json();
    await admin!.request.put(policy,{headers,data:{version:state.version,whatsapp:false,phone:false}});
    await Promise.all(accounts.map(item=>item.context.close()));
  }
});
