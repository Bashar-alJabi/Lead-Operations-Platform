import type postgres from 'postgres';
import { lockConsent, refusesContact, writeConsent } from './consent.js';

export type StopSignal = { certainty: 'CLEAR' | 'POSSIBLE'; scope: 'ALL' | 'MARKETING' };

// Compared without case, accents, diacritics, letter variants, punctuation or emoji.
export function plainText(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/[\p{M}\u0640\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/['’`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const phrases = (text: string): string[] => text.split('\n').map(plainText).filter(Boolean);

// A request is clear only when the whole message is one of these phrases.
const stopAll = phrases(`stop
stop it
stop messaging
stop messaging me
stop texting me
stop writing to me
stop contacting me
stop sending me messages
stop sending messages
stop all messages
stop the messages
stop these messages
unsubscribe
unsubscribe me
opt out
opt me out
do not contact me
don't contact me
do not contact me again
don't contact me again
do not message me
don't message me
do not text me
don't text me
do not write to me
don't write to me
never contact me again
stop calling me
stop bothering me
do not call me
don't call me
leave me alone
I don't want messages
I don't want any messages
I don't want any more messages
I don't want more messages
I don't want your messages
I don't want to receive messages
I don't want to be contacted
I do not want any messages
I do not want to receive messages
I do not want to be contacted
I no longer want messages
I no longer want to receive messages
I no longer want to be contacted
no more messages
remove me from your list
take me off your list
remove my number
delete my number
arrêt
arrêtez
arrêtez les messages
arrêtez de m'écrire
arrêtez de me contacter
arrêtez de m'envoyer des messages
désabonner
me désabonner
désabonnez-moi
désinscrire
me désinscrire
désinscrivez-moi
ne me contactez plus
ne m'écrivez plus
ne m'envoyez plus de messages
ne m'envoyez plus rien
plus de messages
ne m'appelez plus
laissez-moi tranquille
je ne veux plus de messages
je ne veux plus de vos messages
je ne veux plus recevoir de messages
je ne veux plus être contacté
je ne veux plus être contactée
je ne souhaite plus recevoir de messages
je ne souhaite plus être contacté
je ne souhaite plus être contactée
retirez-moi de votre liste
supprimez mon numéro
توقف
توقفوا
أوقف
أوقفوا
قف
أوقف الرسائل
أوقفوا الرسائل
وقف الرسائل
وقفوا الرسائل
وقفوا رسائل
إيقاف الرسائل
توقف عن مراسلتي
توقفوا عن مراسلتي
توقف عن الإرسال
توقفوا عن الإرسال
توقفوا عن إرسال الرسائل
توقفوا عن إرسال رسائل
توقفوا الرسائل
أوقفوا إرسال الرسائل
أوقفوا التواصل معي
توقفوا عن الاتصال بي
توقفوا عن التواصل معي
إلغاء الاشتراك
ألغ الاشتراك
ألغوا الاشتراك
ألغوا اشتراكي
لا تراسلني
لا تراسلوني
لا ترسل لي
لا ترسلوا لي
لا ترسل لي رسائل
لا ترسلوا لي رسائل
لا ترسلوا رسائل
لا تتواصل معي
لا تتواصلوا معي
لا تتصل بي
لا تتصلوا بي
لا أريد رسائل
لا أريد رسائلكم
لا أريد الرسائل
لا أريد أي رسائل
لا أريد أي رسالة
لا أريد رسائل منكم
لا أريد أي رسائل منكم
لا أريد أي رسالة منكم
لا أريد المزيد من الرسائل
لا أريد استقبال أي رسائل
لا أريد استقبال رسائلكم
لا أريد تلقي رسائل
لا أريد تلقي أي رسائل
لا أرغب في تلقي رسائل
لا أرغب في تلقي أي رسائل
لا أرغب في استقبال رسائل
لا أرغب باستقبال رسائل
لا أريد أن تراسلوني
لا أريد أن ترسلوا لي
لا أريد أن تتصلوا بي
لا أريد أي تواصل
لا أريد التواصل معكم
لا أريد استقبال رسائل
لا أريد أن تتواصلوا معي
لا تبعتولي
لا تبعتولي رسائل
ما بدي رسائل
ما بدي أي رسائل
ما بدي رسائل منكم
بطلوا تبعتولي
بطلوا تبعتولي رسائل
ما بدي تتواصلوا معي
ما أبي رسائل
ما أبغى رسائل
مابي رسائل
احذف رقمي
احذفوا رقمي
أزيلوا رقمي
شيلوا رقمي`);
const stopMarketing = phrases(`stop promotions
stop marketing
stop marketing messages
stop offers
stop ads
no more offers
no promotions
no marketing
I don't want marketing messages
I don't want promotions
I don't want offers
arrêter les promotions
arrêtez les promotions
arrêtez les publicités
plus de publicité
plus de promotions
je ne veux plus de publicité
je ne veux plus de promotions
إيقاف العروض
أوقف العروض
أوقفوا العروض
إيقاف الرسائل التسويقية
أوقفوا الرسائل التسويقية
لا أريد عروض
لا أريد عروضا
لا أريد إعلانات
لا أريد رسائل تسويقية
لا أريد رسائل إعلانية
لا أريد رسائل ترويجية
لا أريد أي عروض
لا أريد أي إعلانات
وقفوا الإعلانات`);
const courtesy = new RegExp('(?<=^| )(?:' + phrases(`please
pls
thank you
thanks
immediately
anymore
any more
ever again
forever
permanently
at all
from now on
s'il vous plaît
s'il te plaît
svp
merci
définitivement
désormais
à l'avenir
من فضلك
من فضلكم
لو سمحت
لو سمحتم
لو سمحتوا
رجاء
الرجاء
أرجوكم
شكرا
فورا
نهائيا
بشكل نهائي
للأبد
إلى الأبد
أبدا
بعد الآن
بعد اليوم
من الآن فصاعدا`).sort((a, b) => b.length - a.length).join('|') + ')(?= |$)', 'gu');
// "Stop now" is a request to stop. "Don't call me now" only says that the moment is wrong, so a person decides.
const moment = new RegExp('(?<=^| )(?:' + phrases('now\nmaintenant\nالآن\nهلأ').join('|') + ')(?= |$)', 'gu');
const forbids = /^(?:do not|dont|never|i |ne |je |لا |ما |مابي)/;
// "Don't stop messaging me" and "why don't you contact me" ask for the opposite.
const reversed = new Set(phrases(`not
dont
never
didnt
doesnt
cant
wont
if
why
unless
pas
jamais
pourquoi
si
لا
لم
لن
ما
مو
مش
لماذا
ليش
ليه
إذا
لو
إن
هل`));
const polite = new Set(phrases('ممكن\nيمكن\nيمكنكم\nبإمكانكم'));
const words = (text: string): string[] => text.split(' ').filter(Boolean);

// Decides nothing from a single word inside ordinary talk: "the offer will stop on Friday" is not a request.
export function readStopRequest(body: string): StopSignal | null {
  if (!body.trim() || body.length > 4000) return null;
  const text = plainText(body); const question = /[?؟]/.test(body);
  const asked = text.replace(courtesy, ' '), core = words(asked.replace(moment, ' ')).filter((word, index, all) => word !== all[index - 1]).join(' ');
  const unsure = question || forbids.test(core) && core !== words(asked).filter((word, index, all) => word !== all[index - 1]).join(' ');
  for (const [scope, list] of [['MARKETING', stopMarketing], ['ALL', stopAll]] as const)
    if (list.includes(core)) return { certainty: unsure ? 'POSSIBLE' : 'CLEAR', scope };
  const padded = ` ${text} `;
  for (const [scope, list] of [['MARKETING', stopMarketing], ['ALL', stopAll]] as const) for (const phrase of list) {
    if (!phrase.includes(' ')) continue;
    for (let at = padded.indexOf(` ${phrase} `); at >= 0; at = padded.indexOf(` ${phrase} `, at + 1)) {
      const before = words(padded.slice(0, at)).slice(-2);
      // "Could you stop the messages?" is a request, although it is asked as a question.
      if (polite.has(before.at(-1) ?? '') || !before.some((word) => reversed.has(word))) return { certainty: 'POSSIBLE', scope };
    }
  }
  return null;
}

// Runs in the same transaction that stores the customer's message. A clear request is recorded at once as the customer's
// documented refusal. An unclear one stops automated contact and waits for a manager. Neither ever restores a permission.
export async function applyStopRequest(tx: postgres.TransactionSql, input: { organizationId: string; branchId: string | null;
  contactId: string | null; eventId: string; conversationId: string | null; messageId: string | null; body: string }): Promise<boolean> {
  const signal = input.contactId ? readStopRequest(input.body) : null;
  if (!signal || (!input.conversationId && signal.certainty !== 'CLEAR')) return false;
  const contactId = input.contactId!; const clear = signal.certainty === 'CLEAR';
  await tx`SELECT id FROM contact WHERE id = ${contactId} FOR UPDATE`;
  const current = await lockConsent(tx, contactId);
  const everything = signal.scope === 'ALL';
  const known = refusesContact(current) || (!everything && current.marketing_status === 'REVOKED');
  // A repeated clear request changes nothing, but it stays on record as one: nobody has to answer it.
  if (!known || (clear && everything)) {
    const [request] = await tx`INSERT INTO messaging_stop_request (contact_id, event_id, conversation_id, message_id, certainty, decision, decided_at)
      VALUES (${contactId}, ${input.eventId}, ${input.conversationId}, ${input.messageId}, ${signal.certainty},
        ${clear ? everything ? 'STOP_ALL' : 'STOP_MARKETING' : null}, CASE WHEN ${clear} THEN clock_timestamp() END)
      ON CONFLICT DO NOTHING RETURNING id`;
    if (request && clear && !known) await writeConsent(tx, { contactId, organizationId: input.organizationId, branchId: input.branchId, actorId: null,
      origin: 'CUSTOMER_MESSAGE', stopRequestId: request.id, next: refusal(current, signal.scope, input.body, input.branchId) });
  }
  if (input.conversationId && (everything || !clear)) await pauseAutomation(tx, { ...input, conversationId: input.conversationId, clear: clear || known });
  return everything || !clear;
}

export function refusal(current: Awaited<ReturnType<typeof lockConsent>>, scope: 'ALL' | 'MARKETING', message: string, branchId: string | null) {
  const evidence = message.trim().slice(0, 1500); const source = 'CUSTOMER_MESSAGE';
  const marketing = { marketing_status: 'REVOKED', marketing_evidence: evidence, marketing_source: source, marketing_branch_id: branchId } as const;
  return { ...current, ...marketing, ...scope === 'ALL' ? { status: 'REVOKED', evidence, source, evidence_branch_id: branchId } as const : {} };
}

// The assistant leaves the conversation. It never comes back by itself.
async function pauseAutomation(tx: postgres.TransactionSql, input: { organizationId: string; branchId: string | null;
  conversationId: string; eventId: string; clear: boolean }): Promise<void> {
  const reason = input.clear ? 'CUSTOMER_STOPPED_CONTACT' : 'CUSTOMER_STOP_REQUEST';
  const [stopped] = await tx`UPDATE operational_conversation SET controller_type = 'NONE', controller_user_id = NULL,
      state = 'WAITING_FOR_HUMAN', needs_attention_reason = CASE WHEN needs_attention_reason IN ('SEND_OUTCOME_UNKNOWN','DELIVERY_FAILED')
        THEN needs_attention_reason ELSE ${reason} END, version = version + 1
    WHERE id = ${input.conversationId} AND controller_type = 'AI' RETURNING id`;
  if (stopped) {
    await tx`INSERT INTO conversation_handoff (conversation_id, from_controller, to_controller, reason)
      VALUES (${input.conversationId}, 'AI', 'NONE', ${reason})`;
    await tx`INSERT INTO audit_log (organization_id, branch_id, action, target_type, target_id, detail)
      VALUES (${input.organizationId}, ${input.branchId}, 'AUTOMATED_CONTACT_STOPPED', 'CONVERSATION', ${input.conversationId},
        ${tx.json({ reason, eventId: input.eventId })})`;
  } else if (!input.clear) await tx`UPDATE operational_conversation SET needs_attention_reason = ${reason}
    WHERE id = ${input.conversationId} AND state <> 'CLOSED' AND needs_attention_reason IS NULL`;
}
