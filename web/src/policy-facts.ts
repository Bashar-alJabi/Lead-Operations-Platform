import type { ReasonLocale } from './reason-text.js';
import { stateText } from './state-text.js';

/** Names of the settings and preview results an assistant policy stores, for people who read them. [ar, en, fr] */
export const factLabels: Record<string, readonly [string, string, string]> = {
  // Behaviour policy
  policy: ['السياسة', 'Policy', 'Politique'],
  source: ['مصدر كل إعداد', 'Where each setting comes from', 'Origine de chaque réglage'],
  formality: ['درجة الرسمية', 'Formality', 'Formalité'],
  disclosure: ['تعريف المساعد بنفسه', 'How the assistant introduces itself', 'Présentation de l’assistant'],
  mode: ['متى يظهر', 'When it appears', 'Moment d’affichage'],
  text: ['النص', 'Text', 'Texte'],
  handoff: ['التحويل إلى موظف', 'Handover to staff', 'Transfert à un agent'],
  initialContactWithoutAgent: ['يبدأ المساعد دون موظف متاح', 'Starts without an available employee', 'Démarre sans agent disponible'],
  transitionMessage: ['رسالة التحويل', 'Handover message', 'Message de transfert'],
  misunderstandingLimit: ['عدد مرات سوء الفهم قبل التحويل', 'Misunderstandings before handover', 'Malentendus avant transfert'],
  returningContact: ['عودة العميل', 'When a customer returns', 'Retour d’un client'],
  returning: ['عودة العميل', 'When a customer returns', 'Retour d’un client'],
  closedConversation: ['إذا كانت المحادثة مغلقة', 'If the conversation is closed', 'Si la conversation est fermée'],
  closedLead: ['إذا كان السجل مغلقًا', 'If the lead is closed', 'Si le prospect est clôturé'],
  // Follow-up policy
  enabled: ['مفعّلة', 'Enabled', 'Activée'],
  initialDelaySeconds: ['تأخير أول رد بالثواني', 'First reply delay in seconds', 'Délai de première réponse en secondes'],
  delaysSeconds: ['تأخير كل متابعة بالثواني', 'Delay of each follow-up in seconds', 'Délai de chaque relance en secondes'],
  stopOnReply: ['تتوقف عند رد العميل', 'Stops when the customer replies', 'S’arrête si le client répond'],
  finalAction: ['بعد انتهاء المحاولات', 'After the last attempt', 'Après la dernière tentative'],
  // Assistant configuration
  profiles: ['ملفات المهام', 'Task profiles', 'Profils de tâche'],
  language: ['اللغة', 'Language', 'Langue'],
  supported: ['اللغات المدعومة', 'Supported languages', 'Langues prises en charge'],
  preferred: ['اللغة المفضلة', 'Preferred language', 'Langue préférée'],
  detect: ['اكتشاف لغة العميل', 'Detects the customer’s language', 'Détecte la langue du client'],
  tone: ['النبرة', 'Tone', 'Ton'],
  handoffTargetId: ['معرّف مستلم التحويل', 'Handover recipient ID', 'Identifiant du destinataire'],
  handoffSlaMinutes: ['مهلة استلام التحويل بالدقائق', 'Handover time limit in minutes', 'Délai de prise en charge en minutes'],
  // Preview results
  decision: ['النتيجة', 'Result', 'Résultat'],
  action: ['النتيجة', 'Result', 'Résultat'],
  reason: ['السبب', 'Reason', 'Motif'],
  maxAttempts: ['عدد المتابعات المسموح', 'Follow-ups allowed', 'Relances autorisées'],
  notifyManager: ['ينبّه المدير', 'Notifies the manager', 'Prévient le responsable'],
  aiMayContinueSensitiveTopic: ['يتابع المساعد الموضوع الحساس', 'Assistant continues on a sensitive subject', 'L’assistant poursuit un sujet sensible'],
  mandatoryHandoffTriggers: ['حالات تُحوَّل دائمًا', 'Always handed to staff', 'Toujours transféré'],
  sendAllowed: ['ترسل هذه المعاينة رسالة', 'This preview sends a message', 'Cet aperçu envoie un message'],
  mutationsAllowed: ['تغيّر هذه المعاينة بيانات', 'This preview changes data', 'Cet aperçu modifie des données'],
};
const at: Record<ReasonLocale, 0 | 1 | 2> = { ar: 0, en: 1, fr: 2 };

/** A task profile is stored under the task's code, so an unnamed key is worded like any stored value. */
export const factLabel = (key: string, locale: ReasonLocale): string =>
  Object.hasOwn(factLabels, key) ? factLabels[key]![at[locale]] : stateText(key, locale);

/** One stored value in words. Text people wrote is shown as they wrote it. */
export function factText(value: string | number | boolean | null | undefined, locale: ReasonLocale): string {
  if (typeof value === 'boolean') return stateText(value ? 'YES' : 'NO', locale);
  if (typeof value === 'number') return String(value);
  return value && /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(value) ? stateText(value, locale) : value || '—';
}
