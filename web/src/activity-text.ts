import { codeText } from './error-text.js';
import { reasonKnown, type ReasonLocale } from './reason-text.js';
import { stateText } from './state-text.js';

export type ActivityItem = {
  id: number; event_type: string; detail: Record<string, unknown>; created_at: string;
  /** null: the platform acted. undefined: this person may not know who acted. */
  actor_name?: string | null; system_actor?: boolean | null; from_name?: string | null; to_name?: string | null;
};

/** What happened to a lead, as a sentence: [Arabic, English, French]. */
export const activities: Record<string, readonly [string, string, string]> = {
  LEAD_CREATED: ['أُضيف العميل المحتمل', 'Lead added', 'Prospect ajouté'],
  LEAD_CREATED_AFTER_CONTACT_REVIEW: ['أُضيف العميل بعد مراجعة هويته', 'Lead added after an identity review', 'Prospect ajouté après vérification d’identité'],
  IMPORT_LEAD_CREATED: ['أُضيف العميل من ملف مستورد', 'Lead added from an imported file', 'Prospect ajouté depuis un fichier importé'],
  SOURCE_LEAD_CREATED: ['أُضيف العميل من مصدر خارجي', 'Lead added from an external source', 'Prospect ajouté depuis une source externe'],
  RETURNING_INBOUND_LEAD_CREATED: ['عاد العميل برسالة وأُضيف سجل جديد له', 'The customer returned with a message and a new lead was added', 'Le client est revenu par message ; un nouveau prospect a été ajouté'],
  LEAD_INTAKE_RECORDED: ['سُجّل مصدر العميل', 'Lead origin recorded', 'Origine du prospect enregistrée'],
  ROUTING_DECISION: ['اختيرت طريقة توزيع العميل', 'Distribution decided', 'Répartition décidée'],
  LEAD_REASSIGNED: ['تغيّر الوكيل المسؤول', 'Responsible agent changed', 'Agent responsable modifié'],
  LEAD_BRANCH_TRANSFERRED: ['نُقل العميل إلى فرع آخر', 'Lead moved to another branch', 'Prospect transféré à une autre agence'],
  LIFECYCLE_CHANGED: ['تغيّرت حالة العميل المحتمل', 'Lead state changed', 'État du prospect modifié'],
  NOTE_ADDED: ['ملاحظة داخلية', 'Internal note', 'Note interne'],
  FIELD_VALUE_CHANGED: ['تغيّرت قيمة أحد حقول العميل', 'A lead field changed', 'Un champ du prospect a changé'],
  QUALIFICATION_ANSWER_COLLECTED: ['سُجّلت إجابة تأهيل', 'Qualification answer recorded', 'Réponse de qualification enregistrée'],
  FOLLOW_UP_CREATED: ['أُنشئت متابعة', 'Follow-up created', 'Suivi créé'],
  FOLLOW_UP_UPDATED: ['عُدّلت متابعة', 'Follow-up changed', 'Suivi modifié'],
  FOLLOW_UP_COMPLETED: ['اكتملت متابعة', 'Follow-up completed', 'Suivi terminé'],
  FOLLOW_UP_CANCELLED: ['أُلغيت متابعة', 'Follow-up cancelled', 'Suivi annulé'],
  AUTOMATION_FOLLOW_UP_CREATED: ['أنشأت قاعدة تلقائية متابعة', 'An automation rule created a follow-up', 'Une règle d’automatisation a créé un suivi'],
  EXTERNAL_CONTACT_RECORDED: ['سُجّل تواصل خارج المنصة', 'Contact outside the platform recorded', 'Contact hors plateforme enregistré'],
  PERMISSION_CAPTURED: ['وصل إذن التواصل مع بيانات العميل', 'Contact permission received with the lead', 'Consentement reçu avec le prospect'],
  STOP_REQUEST_DECIDED: ['حُسم طلب توقف من العميل', 'A stop request was decided', 'Une demande d’arrêt a été tranchée'],
  CONVERSATION_CLOSED: ['أُغلقت المحادثة', 'Conversation closed', 'Conversation clôturée'],
  CONVERSATION_REOPENED_BY_INBOUND: ['أُعيد فتح المحادثة بعد ورود رسالة', 'Conversation reopened by an incoming message', 'Conversation rouverte après réception d’un message'],
  CONVERSATION_RETURNED_TO_AI: ['عادت المحادثة إلى المساعد التلقائي', 'Conversation returned to the assistant', 'Conversation rendue à l’assistant'],
  AI_CONTROL_RESUMED: ['استأنف المساعد التلقائي المحادثة', 'The assistant resumed the conversation', 'L’assistant a repris la conversation'],
  AI_HUMAN_HANDOFF_REQUESTED: ['حوّل المساعد المحادثة إلى موظف', 'The assistant handed the conversation to staff', 'L’assistant a transféré la conversation à un agent'],
  AI_MANDATORY_HANDOFF_STOPPED: ['توقف المساعد لأن الموضوع يحتاج موظفًا', 'The assistant stopped because this subject needs staff', 'L’assistant s’est arrêté : ce sujet exige un agent'],
  AI_CUSTOMER_SEND_QUEUED: ['أضاف المساعد ردًا إلى قائمة الإرسال', 'The assistant queued a reply', 'L’assistant a mis une réponse en file d’envoi'],
  AI_CUSTOMER_SEND_BLOCKED: ['لم يُرسل رد المساعد', 'The assistant’s reply was not sent', 'La réponse de l’assistant n’a pas été envoyée'],
  AI_INITIAL_INTAKE_ASSESSED: ['فُحصت إمكانية بدء المساعد للمحادثة', 'Checked whether the assistant may start the conversation', 'Vérifié si l’assistant peut commencer la conversation'],
  AI_INITIAL_CONTACT_APPLIED: ['جُهّزت رسالة المساعد الأولى', 'The assistant’s first message was prepared', 'Le premier message de l’assistant a été préparé'],
  AI_INITIAL_CONTACT_BLOCKED: ['لم تُرسل رسالة المساعد الأولى', 'The assistant’s first message was not sent', 'Le premier message de l’assistant n’a pas été envoyé'],
  AUTOMATION_HANDOFF_REQUESTED: ['حوّلت قاعدة تلقائية المحادثة إلى موظف', 'An automation rule handed the conversation to staff', 'Une règle d’automatisation a transféré la conversation à un agent'],
  AUTOMATION_HUMAN_REVIEW_REQUESTED: ['طلبت قاعدة تلقائية مراجعة موظف', 'An automation rule asked for a staff review', 'Une règle d’automatisation a demandé une vérification'],
  AUTOMATION_HUMAN_REVIEW_RESOLVED: ['اكتملت مراجعة الموظف', 'Staff review completed', 'Vérification terminée'],
  PAYMENT_LINK_REQUESTED: ['طُلب رابط دفع', 'Payment link requested', 'Lien de paiement demandé'],
  PAYMENT_LINK_CREATED: ['أُنشئ رابط الدفع', 'Payment link created', 'Lien de paiement créé'],
  PAYMENT_CAPTURE_ACCEPTED: ['قبل مزود الدفع طلب التحصيل، والتأكيد المستقل لاحق', 'The provider accepted the capture; independent confirmation follows', 'Le prestataire a accepté l’encaissement ; la confirmation indépendante suivra'],
  PAYMENT_STATE_CHANGED: ['تغيّرت حالة الدفع', 'Payment state changed', 'État du paiement modifié'],
  BANK_TRANSFER_REQUESTED: ['طُلب تحويل بنكي', 'Bank transfer requested', 'Virement bancaire demandé'],
  ENROLLMENT_CONFIRMED: ['تأكد تسجيل العميل', 'Enrollment confirmed', 'Inscription confirmée'],
};
const own: Record<string, readonly [string, string, string]> = {
  RETURNING: ['أُعيد فتح سجل العميل بعد ورود رسالة', 'Lead reopened by an incoming message', 'Prospect rouvert après réception d’un message'],
  CLOSED_BY_RULE: ['أغلقت قاعدة تلقائية سجل العميل المحتمل', 'Lead closed by an automation rule', 'Prospect clôturé par une règle d’automatisation'],
  UNASSIGNED: ['غير مسند', 'Unassigned', 'Non attribué'],
  SYSTEM: ['المنصة تلقائيًا', 'The platform', 'La plateforme'],
  OTHER: ['موظف من خارج الفرع', 'Someone outside the branch', 'Une personne hors de l’agence'],
};
const at: Record<ReasonLocale, 0 | 1 | 2> = { ar: 0, en: 1, fr: 2 };
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : '';
const isCode = (value: string) => /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(value) && (value.includes('_') || reasonKnown(value));

/** One line of a lead's history: what happened, the useful details, and who did it. */
export function activityLine(item: ActivityItem, locale: ReasonLocale): { title: string; detail: string; actor: string } {
  const say = (value: readonly [string, string, string]) => value[at[locale]];
  const d = item.detail ?? {};
  const known = Object.hasOwn(activities, item.event_type) ? say(activities[item.event_type]!) : stateText(item.event_type, locale);
  const title = item.event_type !== 'LIFECYCLE_CHANGED' ? known
    : d.source === 'RETURNING_INBOUND' ? say(own.RETURNING!) : d.source === 'AUTOMATION' && d.to === 'CLOSED' ? say(own.CLOSED_BY_RULE!) : known;
  const parts: string[] = [];
  if (item.event_type === 'LEAD_REASSIGNED' && ('from' in d || 'to' in d)) {
    const name = (id: unknown, value: string | null | undefined) => value ?? say(id ? own.OTHER! : own.UNASSIGNED!);
    parts.push(`${name(d.from, item.from_name)} ← ${name(d.to, item.to_name)}`.replace('←', locale === 'ar' ? '←' : '→'));
  } else if (item.event_type === 'LIFECYCLE_CHANGED' && title === known && text(d.from) && text(d.to))
    parts.push(`${stateText(text(d.from), locale)} ${locale === 'ar' ? '←' : '→'} ${stateText(text(d.to), locale)}`);
  if (text(d.amount) && text(d.currency)) parts.push(`${text(d.amount)} ${text(d.currency)}`);
  for (const key of ['state', 'outcome', 'decision']) if (text(d[key])) parts.push(stateText(text(d[key]), locale));
  for (const key of ['text', 'reason', 'note']) {
    const value = text(d[key]);
    if (value) parts.push(isCode(value) ? stateOrReason(value, locale) : value);
  }
  return { title, detail: parts.join(' · '),
    actor: item.actor_name ?? (item.system_actor ? say(own.SYSTEM!) : item.system_actor === false ? say(own.OTHER!) : '') };
}
function stateOrReason(value: string, locale: ReasonLocale) {
  const wording = stateText(value, locale);
  return wording === value.replaceAll('_', ' ').toLowerCase() ? codeText(value, locale) : wording;
}
