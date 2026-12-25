import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reasons, reasonText } from '../web/src/reason-text.js';

const codes = (file: string, pattern: RegExp) => [...readFileSync(file, 'utf8').matchAll(pattern)].map((match) => match[1]!);
test('every reason the server can store for a message, a provider notice or a held record is explained in all languages', () => {
  const stored = new Set([
    ...codes('src/messaging/provider-errors.ts', /'(PROVIDER_[A-Z_]+)'/g),
    ...codes('src/messaging/webhook-envelope.ts', /'((?:WEBHOOK|DELIVERY_STATUS|INBOUND_ITEM|CONTACT_PREFERENCE)_[A-Z_]*(?:INVALID|UNSUPPORTED|SCOPE))'/g)
      .filter((code) => !['WEBHOOK_PAYLOAD_INVALID', 'WEBHOOK_SCOPE_INVALID'].includes(code)), // answers to the provider, never stored
    ...codes('src/messaging/inbound-events.ts', /attention\(tx, ?(?:event|stored)\.id, ?'([A-Z_]+)'/g),
    ...codes('src/messaging/returning-conversation.ts', /return '([A-Z_]+)'/g),
    ...codes('src/messaging/send-worker.ts', /blocked: ?'([A-Z_]+)'/g), ...codes('src/messaging/send-worker.ts', /finishWithoutSend\(db, ?claimed, ?'([A-Z_]+)'/g),
    ...codes('src/messaging/outbound-policy.ts', /allowed: ?false as const, ?reason: ?'([A-Z_]+)'/g),
    ...codes('src/messaging/policy.ts', /reason: ?'([A-Z_]+)'/g), ...codes('src/messaging/sender-resolution.ts', /reason: ?'([A-Z_]+)'/g),
    ...codes('src/sources/webhook.ts', /'(SOURCE_(?:ITEM_INVALID|FIELD_UNSUPPORTED|PAGE_UNKNOWN|IDENTITY_CONFLICT))'/g), 'SOURCE_PROCESSING_FAILED',
    ...codes('src/sources/evaluation.ts', /fail\(\s*'([A-Z_]+)'/g), ...codes('src/sources/evaluation.ts', /\? '(SOURCE_BINDING_UNMATCHED)' : 'SOURCE_BINDING_AMBIGUOUS'/g),
    ...codes('src/sources/intake.ts', /failure ?= ?'([A-Z_]+)'/g),
  ].filter((code) => !['SHARED_FALLBACK', 'BRANCH_DEFAULT', 'CAMPAIGN_OVERRIDE', 'PINNED'].includes(code))); // successful choices
  assert.ok(stored.size > 60, String(stored.size));
  assert.deepEqual([...stored].filter((code) => !reasons[code]).sort(), []);
});
test('explanations are complete, translated and free of internal codes', () => {
  for (const [code, texts] of Object.entries(reasons)) {
    assert.equal(texts.length, 3, code); assert.equal(new Set(texts).size, 3, code);
    for (const text of texts) { assert.ok(text.trim().length > 5 && text.length < 200, code); assert.ok(!/[A-Z]+_[A-Z]+/.test(text), code); }
    assert.match(texts[0], /[\u0600-\u06ff]/, code); assert.doesNotMatch(texts[1] + texts[2], /[\u0600-\u06ff]/, code);
  }
  assert.equal(reasonText('PROVIDER_BILLING_BLOCKED', 'en'), reasons.PROVIDER_BILLING_BLOCKED![1]);
  assert.equal(reasonText('PINNED_SENDER_DISABLED', 'fr'), reasons.SENDER_DISABLED![2]);
  for (const locale of ['ar', 'en', 'fr'] as const) assert.ok(reasonText('SOMETHING_NEW', locale).includes('SOMETHING_NEW'));
});
