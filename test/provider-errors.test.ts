import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyMetaSendError } from '../src/messaging/provider-errors.js';
import { parseMessagingWebhook } from '../src/messaging/webhook-envelope.js';

const classify = (status: number, code?: number, retryAfter?: string) => {
  const error = classifyMetaSendError(status, code === undefined ? {} : { error: { code, message: 'private provider text' } }, retryAfter ?? null);
  assert.ok(!JSON.stringify(error).includes('private provider text') && !error.message.includes('private provider text'));
  return [error.kind, error.code, error.scope];
};
test('provider refusals name their real reason and the smallest part of the system they concern', () => {
  assert.deepEqual(classify(401, 190), ['REJECTED','PROVIDER_AUTH_FAILED','CONNECTION']);
  assert.deepEqual(classify(400, 131042), ['REJECTED','PROVIDER_BILLING_BLOCKED','CONNECTION']);
  assert.deepEqual(classify(400, 131026), ['REJECTED','PROVIDER_RECIPIENT_UNREACHABLE','MESSAGE']);
  assert.deepEqual(classify(400, 131047), ['REJECTED','PROVIDER_REPLY_WINDOW_CLOSED','MESSAGE']);
  assert.deepEqual(classify(400, 131050), ['REJECTED','PROVIDER_MARKETING_OPT_OUT','MESSAGE']);
  assert.deepEqual(classify(400, 131056), ['RETRYABLE','PROVIDER_RECIPIENT_RATE_LIMITED','MESSAGE']);
  assert.equal(classify(429, 130429)[0], 'RETRYABLE');
  // An unfamiliar refusal is a refusal of this message only. It never stops the whole connection.
  assert.deepEqual(classify(400, 987654), ['REJECTED','PROVIDER_SEND_REJECTED','MESSAGE']);
});
test('an answer that does not prove a refusal stays uncertain and is never treated as safe to repeat', () => {
  for (const [status, code] of [[500, undefined],[502, undefined],[503, 131000],[400, 131016],[400, 1],[400, 2]] as const)
    assert.equal(classify(status, code)[0], 'UNKNOWN', `${status}/${code}`);
});
test('the webhook envelope is refused only when nothing in it can belong to this connection', () => {
  const entry = { id: '7', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '5' }, messages: [{ id: 'wamid.a', from: '15550001', type: 'text' }] } }] };
  const body = (entries: unknown) => ({ object: 'whatsapp_business_account', entry: entries });
  for (const bad of [null, [], 'text', { object: 'page', entry: [entry] }, body([]), body({}), body([{ ...entry, id: '8' }]), body([{ id: '7', changes: [] }])])
    assert.throws(() => parseMessagingWebhook(bad, '7'), /WEBHOOK_/);
  const items = parseMessagingWebhook(body([entry, { id: '8', secret: 'foreign' }, 5]), '7');
  assert.deepEqual(items.map((item) => item.kind), ['UNRECOGNIZED','UNRECOGNIZED','INBOUND_MESSAGE']); assert.ok(!JSON.stringify(items).includes('foreign'));
  // The same item always receives the same identity, so a repeated callback cannot create a second record.
  assert.deepEqual(parseMessagingWebhook(body([entry]), '7').map((item) => item.eventId), parseMessagingWebhook(body([entry, entry]), '7').slice(1).map((item) => item.eventId));
});
