import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copilotExplanation, customerIntentReferences } from '../src/ai/copilot-explanation.js';

test('Copilot explanation uses allowed customer excerpts and a bounded inferred intent', () => {
  const refs = customerIntentReferences([
    { id:'message:customer',text:'INBOUND / CUSTOMER / RECEIVED: How much does the course cost?' },
    { id:'message:staff',text:'OUTBOUND / HUMAN / SENT: We offer several dates.' },
    { id:'message:sensitive',text:'INBOUND / CUSTOMER / RECEIVED: card number: 4242 4242 4242 4242' },
  ]);
  assert.deepEqual(refs.map(ref=>ref.id),['message:customer']);
  const explanation=copilotExplanation({intent:'PRICING_QUESTION',referenceIds:['message:customer']},refs);
  assert.equal(explanation.intent,'PRICING_QUESTION');
  assert.deepEqual(explanation.result.references,refs);
  assert.equal(explanation.result.sendAllowed,false);
  assert.equal(explanation.result.mutationsAllowed,false);
  assert.equal(copilotExplanation({intent:'UNKNOWN',referenceIds:[]},refs).result.handoffReason,'LOW_CONFIDENCE');
  for(const invalid of [
    {intent:'PRICING_QUESTION',referenceIds:[]},
    {intent:'UNKNOWN',referenceIds:['message:customer']},
    {intent:'PRICING_QUESTION',referenceIds:['message:staff']},
    {intent:'PRICING_QUESTION',referenceIds:['message:customer'],answer:'Customer has paid'},
    {intent:'PAYMENT_CONFIRMED',referenceIds:['message:customer']},
  ])assert.throws(()=>copilotExplanation(invalid,refs));
});
