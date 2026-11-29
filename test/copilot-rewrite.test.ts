import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareCopilotRewrite, validateCopilotRewrite } from '../src/ai/copilot-rewrite.js';

test('Copilot rewrite masks links and numbers, restores the original values and rejects invented literals', () => {
  const input=prepareCopilotRewrite('Please reply by day 25 after reading https://example.test/guide');
  assert.equal(input.masked,'Please reply by day [[VALUE_1]] after reading [[VALUE_2]]');
  assert.equal(validateCopilotRewrite({text:'Please review [[VALUE_2]] and reply by day [[VALUE_1]].'},input.literals),
    'Please review https://example.test/guide and reply by day 25.');
  for (const text of ['Use [[VALUE_1]] only.','Use [[VALUE_1]] twice [[VALUE_1]].','Use [[VALUE_1]] and [[VALUE_2]] by day 30.',
    'Use [[VALUE_01]] and [[VALUE_2]].','Use [[VALUE_1]], [[VALUE_2]] and https://other.example.test','Use [[VALUE_1]] and [[VALUE_3]].']) {
    assert.throws(()=>validateCopilotRewrite({text},input.literals),/AI_COPILOT_REWRITE_INVALID_RESULT/);
  }
  assert.throws(()=>prepareCopilotRewrite('card number: 4242 4242 4242 4242'),/AI_COPILOT_REWRITE_SENSITIVE_DRAFT/);
  assert.throws(()=>prepareCopilotRewrite('Draft uses [[VALUE_1]]'),/AI_COPILOT_REWRITE_INVALID_DRAFT/);
});
