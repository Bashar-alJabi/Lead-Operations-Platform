import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { notificationLinkButton,notificationLinkEvent } from '../src/notification-link.js';

test('staff links are opaque, time-limited, recipient-bound and pinned to the platform origin',()=>{
  process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  const origin='https://platform.example.test',user=randomUUID(),event=randomUUID(),now=Date.now();
  const components=[{type:'BODY',text:'Open the platform for an update.'},
    {type:'BUTTONS',buttons:[{type:'URL',text:'Open notification',url:origin+'/#notice={{1}}'}]}];
  const button=notificationLinkButton(components,event,user,origin,now)!;
  assert.equal(button.index,0);
  assert.equal(notificationLinkEvent(button.suffix,user,now),event);
  assert.equal(button.suffix.includes(event),false);
  assert.equal(notificationLinkEvent(button.suffix,randomUUID(),now),null);
  assert.equal(notificationLinkEvent(button.suffix,user,now+7*24*60*60*1000),null);
  const tampered=(button.suffix[0]==='A'?'B':'A')+button.suffix.slice(1);
  assert.equal(notificationLinkEvent(tampered,user,now),null);
  assert.equal(notificationLinkButton(components,event,user,'https://different.example.test',now),null);
  assert.equal(notificationLinkButton(components,event,user,'http://127.0.0.1:5174',now),null);
});
