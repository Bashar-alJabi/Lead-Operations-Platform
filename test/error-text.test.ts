import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { codeText, errors, errorText } from '../web/src/error-text.js';
import { reasons } from '../web/src/reason-text.js';
import { stateText, stateWords } from '../web/src/state-text.js';

const locales = ['ar', 'en', 'fr'] as const;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);

test('every refusal the server can send reads as a sentence in the three languages', () => {
  const refusals = new Map<string, number>();
  for (const file of files('src'))
    for (const [, status, code] of readFileSync(file, 'utf8').matchAll(/new HttpError\(\s*(\d{3}),\s*'([A-Z][A-Z0-9_]+)'/g)) refusals.set(code!, Number(status));
  assert.ok(refusals.size > 300, String(refusals.size));
  for (const [code, status] of refusals) {
    const texts = locales.map((locale) => errorText(status, code, locale, '', 'request-1'));
    assert.equal(new Set(texts).size, 3, code);
    assert.match(texts[0]!, /[\u0600-\u06ff]{3}/, code);
    for (const text of texts) {
      assert.ok(text.length > 15, code);
      // The code is only ever a reference for support, isolated at the end; it is never the sentence itself.
      assert.ok(!text.replace(/\s\([^()]*\u2068[^\u2069]*\u2069\)$/, '').includes(code), text);
    }
  }
});
test('everyday refusals say what happened without a code', () => {
  for (const [code, texts] of Object.entries(errors)) {
    assert.equal(texts.length, 3, code);
    for (const text of texts) { assert.ok(text.trim().length > 5 && text.length < 260, code); assert.doesNotMatch(text, /[A-Z]+_[A-Z]+/, code); }
    assert.match(texts[0], /[\u0600-\u06ff]/, code); assert.doesNotMatch(texts[1] + texts[2], /[\u0600-\u06ff]/, code);
  }
  for (const code of ['INVALID_CREDENTIALS', 'AUTH_REQUIRED', 'NETWORK_UNREACHABLE', 'LEAD_VERSION_CONFLICT', 'HUMAN_CONTROLLER_REQUIRED', 'CONSENT_REQUIRED', 'DO_NOT_CONTACT'])
    assert.doesNotMatch(errorText(409, code, 'en'), /Code:/, code);
});
test('a general sentence keeps the code and the request number for support, and lists known causes', () => {
  assert.match(errorText(500, 'INTERNAL_ERROR', 'ar', '', 'req-7'), /req-7/);
  assert.match(errorText(409, 'SOMETHING_VERSION_CONFLICT', 'fr'), /SOMETHING_VERSION_CONFLICT/);
  assert.match(codeText('SOMETHING_NEW', 'en'), /SOMETHING_NEW/); assert.equal(codeText(null, 'en'), '');
  assert.equal(codeText('CONSENT_REQUIRED', 'fr'), reasons.CONSENT_REQUIRED![2]);
});
test('every state, role and field type the database accepts has wording in the three languages', () => {
  const stored = new Set<string>();
  const columns = 'state|status|health|outcome|task|role|operation|decision|controller_type|resource_kind|event_kind|scope|field_type|value_mode|mode|author_type|disposition|marketing_status|delivery_state|payment_status|session_status|credential_state';
  for (const file of readdirSync('migrations')) {
    const sql = readFileSync(join('migrations', file), 'utf8').replace(/--.*/g, '');
    for (const [, list] of sql.matchAll(new RegExp(`\\b(?:[a-z]+_)?(?:${columns})\\s+IN\\s*\\(([^)]*)\\)`, 'g')))
      for (const [, value] of list!.matchAll(/'([A-Z][A-Z_0-9]+)'/g)) stored.add(value!);
  }
  assert.ok(stored.size > 120, String(stored.size));
  assert.deepEqual([...stored].filter((value) => !Object.hasOwn(stateWords, value)).sort(), []);
  for (const [value, texts] of Object.entries(stateWords)) {
    assert.equal(texts.length, 3, value);
    // A company keeps its own name in every language.
    if (!['STRIPE', 'PAYPAL', 'ALMA', 'OPENAI'].includes(value)) assert.match(texts[0], /[\u0600-\u06ff]/, value);
    for (const text of texts) assert.doesNotMatch(text, /[A-Z]+_[A-Z]+/, value);
  }
  assert.equal(stateText(null, 'en'), '—'); assert.equal(stateText('SOMETHING_NEW', 'en'), 'something new');
});
test('screens never build a sentence from a raw refusal code', () => {
  for (const file of files('web/src')) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /new Error\('[A-Z]+_[A-Z_]+'\)/, `${file}: use entryError`);
    if (!/api\.ts$/.test(file)) assert.doesNotMatch(source, /\bfetch\('\/api|\bfetch\(`\/api/, `${file}: use the shared request layer`);
    // The message is a sentence in the person's language, so a decision needs codeOf(failure).
    assert.doesNotMatch(source, /[A-Z]{3,}_[A-Z_|)\\b(?:]*\/\.test\(String\(|(?:String\(\w+\)|\.message)\.(?:includes|startsWith|match|search)\(/, `${file}: use codeOf`);
    assert.doesNotMatch(source, /\.message\s*===?\s*'[A-Z_]+'|\[String\(\w+\)/, `${file}: use codeOf`);
  }
});
