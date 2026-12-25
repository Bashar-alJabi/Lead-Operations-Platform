import assert from 'node:assert/strict';
import test from 'node:test';
import { aiMandatoryHandoffTriggers, evaluateAIBehaviorPolicy } from '../src/ai/behavior-policy.js';
import { evaluateAIFollowupTiming } from '../src/ai/followup-policy.js';
import { attentionReasonLabel } from '../web/src/notification-attention.js';
import { factLabel, factLabels, factText } from '../web/src/policy-facts.js';
import { reasonKnown, reasonText } from '../web/src/reason-text.js';
import { stateWords } from '../web/src/state-text.js';
import { durationText, waitingText } from '../web/src/waiting-time.js';

const locales = ['ar', 'en', 'fr'] as const;
const arabic = /[\u0600-\u06ff]/;

test('a waiting time names the largest useful unit in the three languages', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const since = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  assert.equal(waitingText(since(0), 'en', now), 'Waiting for 1 minute');
  assert.equal(waitingText(since(59), 'en', now), 'Waiting for 59 minutes');
  assert.equal(waitingText(since(60), 'en', now), 'Waiting for 1 hour');
  assert.equal(waitingText(since(47 * 60 + 59), 'en', now), 'Waiting for 47 hours');
  assert.equal(waitingText(since(48 * 60), 'en', now), 'Waiting for 2 days');
  assert.equal(waitingText(since(-10), 'en', now), 'Waiting for 1 minute', 'a clock slightly ahead never shows a negative wait');
  assert.match(waitingText(since(180), 'fr', now), /^En attente depuis 3\sheures$/);
  assert.match(waitingText(since(180), 'ar', now), /^ينتظر منذ .*ساعات$/);
});

test('every obstacle to a reply is explained in the three languages', () => {
  const obstacles = ['CONVERSATION_CLOSED', 'HUMAN_CONTROLLER_REQUIRED', 'DO_NOT_CONTACT', 'CONSENT_REQUIRED', 'MARKETING_STOPPED_BY_CUSTOMER', 'MARKETING_CONSENT_REQUIRED',
    'TEMPLATE_REQUIRED', 'TEMPLATE_NOT_SUPPORTED', 'OUTSIDE_SENDING_WINDOW', 'MAX_ATTEMPTS', 'FREQUENCY_LIMIT', 'MESSAGING_NOT_ACTIVE', 'LEAD_NOT_OPEN', 'SEND_OUTCOME_UNKNOWN',
    'DELIVERY_FAILED', 'TEMPLATE_CHANGED', 'PARTICIPANT_CHANGED', 'CONNECTION_SENDER_MISMATCH', 'PINNED_SENDER_MISSING', 'PINNED_SENDER_DISABLED', 'PINNED_SENDER_UNHEALTHY',
    'PINNED_CONNECTION_NOT_READY', 'PINNED_SENDER_OUT_OF_SCOPE', 'PINNED_TEXT_NOT_SUPPORTED'];
  for (const code of obstacles) for (const locale of locales) {
    const text = reasonKnown(code) ? reasonText(code, locale) : attentionReasonLabel(code, locale);
    assert.doesNotMatch(text, /[A-Z]{3,}_[A-Z]/, `${locale} ${code}`); assert.equal(arabic.test(text), locale === 'ar', `${locale} ${code}: ${text}`);
  }
});

test('assistant policies and their previews are shown with names, not stored data', () => {
  const behaviour = evaluateAIBehaviorPolicy({ formality: null, disclosure: { mode: 'EVERY_AI_MESSAGE', text: 'Hello' }, handoff: { initialContactWithoutAgent: true, transitionMessage: null, misunderstandingLimit: 2 },
    returningContact: { closedConversation: 'REOPEN_EXISTING', closedLead: 'CREATE_NEW' } }, { leadLifecycle: 'OPEN', controllerType: 'AI', conversationState: 'AI_ACTIVE', resolution: 'UNIQUE', explicitCampaignReference: false,
    requiredLeadData: false, disclosureAlreadySent: false, humanAvailable: false, trigger: 'COMPLAINT', misunderstandingCount: 0, qualificationHandoffRequired: false });
  const timing = evaluateAIFollowupTiming({ enabled: true, initialDelaySeconds: 0, delaysSeconds: [60], stopOnReply: true, finalAction: 'COMPLETE' },
    { now: new Date(), anchorAt: new Date(), attemptsSent: 0, hasInboundReply: false, leadLifecycle: 'OPEN', controllerType: 'AI', conversationState: 'AI_ACTIVE' });
  const hidden = new Set(['previewOnly', 'timingOnly', 'eligibleAt']);
  const keys = (value: unknown): string[] => value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).flatMap(([key, item]) => [key, ...keys(item)]) : [];
  for (const key of [...keys(behaviour), ...keys(timing)]) if (!hidden.has(key)) assert.ok(Object.hasOwn(factLabels, key), 'no name for ' + key);
  for (const [key, words] of Object.entries(factLabels)) { assert.match(words[0], arabic, key); assert.doesNotMatch(words[1] + words[2], arabic, key); }
  for (const code of [...aiMandatoryHandoffTriggers, behaviour.returning.action, behaviour.returning.reason, behaviour.handoff.action, timing.decision, timing.reason]) assert.ok(Object.hasOwn(stateWords, code), 'no wording for ' + code);
  assert.equal(factText(true, 'fr'), 'Oui'); assert.equal(factText(null, 'en'), '—'); assert.equal(factText('Our own words', 'ar'), 'Our own words'); assert.equal(factText(0, 'en'), '0');
  assert.equal(factLabel('CONVERSATION', 'en'), 'Customer conversation');
});

test('measured times read as time in every language, never as raw seconds', () => {
  assert.equal(durationText('10.000', 'en'), '10 seconds');
  assert.equal(durationText(3 * 3600 + 25 * 60, 'en'), '3 hours 25 minutes');
  assert.equal(durationText('780840', 'en'), '9 days');
  assert.match(durationText('86400', 'fr'), /^24\sheures$/);
  assert.equal(durationText(0, 'en'), '0 seconds');
  assert.equal(durationText(null, 'ar'), '—');
  assert.match(durationText(5400, 'ar'), /ساعة.*30.*دقيقة/);
});
