import assert from 'node:assert/strict';
import test from 'node:test';
import { readStopRequest } from '../src/messaging/stop-request.js';

const all = (certainty: 'CLEAR'|'POSSIBLE') => ({ certainty, scope: 'ALL' }); const marketing = { certainty: 'CLEAR', scope: 'MARKETING' };

test('A whole message that only asks to stop is a clear request in the three languages', () => {
  for (const body of ['STOP', 'stop.', 'Stop please!', 'Please stop messaging me, thank you', 'stop stop stop', 'Unsubscribe', 'Don’t contact me again 🙏',
    'Arrêtez', 'ARRETEZ SVP', 'Ne m’écrivez plus, merci', 'Désabonnez-moi s’il vous plaît',
    'توقف', 'توقّفوا من فضلكم', 'أوقفوا الرسائل الآن', 'لا تراسلوني', 'الرجاء إلغاء الاشتراك', 'لا أريد رسائل', 'وقفوا الرسائل لو سمحتوا'])
    assert.deepEqual(readStopRequest(body), all('CLEAR'), body);
  for (const body of ['Stop marketing messages', 'Plus de publicité', 'أوقفوا العروض من فضلكم']) assert.deepEqual(readStopRequest(body), marketing, body);
});

test('A request inside a longer message, or asked as a question, waits for a person', () => {
  for (const body of ['I found another school, stop messaging me and delete everything', 'stop?', 'Bonjour, je travaille, ne m’écrivez plus après 20h',
    // A distant negation is not judged by the platform. It costs a manager one look and never records a refusal.
    'I never asked you to unsubscribe me', 'سجلت في معهد آخر، لا تراسلوني بعد اليوم']) assert.deepEqual(readStopRequest(body), all('POSSIBLE'), body);
});

test('Ordinary talk and negated phrases are not requests to stop', () => {
  for (const body of ['When does the offer stop?', 'The bus stop is near the school', 'Please don’t stop messaging me', 'Why don’t you contact me?', 'If you stop sending messages I will miss the date',
    'Je n’arrive pas à arrêter mon abonnement téléphonique', 'Pourquoi vous ne me contactez plus ?',
    'هل توقف التسجيل؟', 'التسجيل توقف أمس', 'لماذا لا تراسلوني؟', 'لا توقفوا الرسائل', 'قف عند الباب الثاني', 'أريد التسجيل في الدورة', '', '   ', 'ok'])
    assert.equal(readStopRequest(body), null, body);
  assert.equal(readStopRequest('stop '.repeat(2000)), null);
});
