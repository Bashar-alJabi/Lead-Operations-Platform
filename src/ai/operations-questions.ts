import type { AnalyticsMetric } from '../analytics.js';
import { operationsTopicQuestion } from './operations-topics.js';

export const operationsQuestions = [
  { key: 'LEADS_TODAY', metric: 'ALL', today: true,
    ar: 'كم فرصة وصلت اليوم؟', fr: "Combien de prospects sont arrivés aujourd’hui ?", en: 'How many leads arrived today?' },
  { key: 'AI_CONTACTED', metric: 'AI_CONTACTED', today: false,
    ar: 'كم فرصة تواصل معها الذكاء الاصطناعي؟', fr: 'Combien de prospects ont été contactés par l’IA ?', en: 'How many leads did AI contact?' },
  { key: 'NO_REPLY', metric: 'NO_CUSTOMER_RESPONSE', today: false,
    ar: 'كم فرصة لم ترد بعد التواصل؟', fr: 'Combien de prospects contactés sont sans réponse ?', en: 'How many contacted leads have not replied?' },
  { key: 'NO_FOLLOW_UP', metric: 'NO_FOLLOW_UP', today: false,
    ar: 'ما الفرص التي ليس لها متابعة مفتوحة؟', fr: 'Quels prospects sont sans suivi ouvert ?', en: 'Which leads have no open follow-up?' },
  { key: 'OVERDUE', metric: 'OVERDUE_FOLLOW_UP', today: false,
    ar: 'ما الفرص التي تأخرت متابعتها؟', fr: 'Quels prospects ont un suivi en retard ?', en: 'Which leads have overdue follow-ups?' },
  { key: 'OVERDUE_BY_AGENT', metric: 'OVERDUE_FOLLOW_UP', today: false,
    ar: 'أي الوكلاء لديهم متابعات متأخرة؟', fr: 'Quels agents ont des suivis en retard ?', en: 'Which agents have overdue follow-ups?' },
  { key: 'ATTENTION', metric: 'ATTENTION', today: false,
    ar: 'ما الفرص التي تحتاج إلى انتباه؟', fr: 'Quels prospects nécessitent une attention ?', en: 'Which leads need attention?' },
  { key: 'CAMPAIGN_PERFORMANCE', metric: 'ALL', today: false,
    ar: 'لخص أداء الحملة', fr: 'Résume les performances de la campagne', en: 'Summarize campaign performance' },
] as const satisfies ReadonlyArray<{ key: string; metric: AnalyticsMetric; today: boolean; ar: string; fr: string; en: string }>;

const normalize = (question: string) => question.normalize('NFKD').toLowerCase().replace(/[\p{M}\u0640]/gu,'')
  .replace(/\p{P}/gu,' ').replace(/\s+/g,' ').trim();

const topicQuestions=new Set([operationsTopicQuestion.en,operationsTopicQuestion.ar,operationsTopicQuestion.fr,
  'What do customers ask about most?', 'ما الذي يسأل عنه العملاء أكثر؟', 'Quelles sont les questions les plus fréquentes ?'].map(normalize));
export function isOperationsTopicQuestion(question:string) {
  return topicQuestions.has(normalize(question));
}

const questionsByText = new Map(operationsQuestions.flatMap(question =>
  [question.ar,question.fr,question.en].map(text => [normalize(text),question] as const)));

// Each expression recognizes one whole question. Scope and explicit date filters are still resolved by the application.
const paraphrases: Partial<Record<typeof operationsQuestions[number]['key'], readonly RegExp[]>> = {
  LEADS_TODAY: [
    /^how many (?:new )?(?:leads|prospects) (?:came in|were created|did we receive) today$/u,
    /^كم عدد (?:الفرص|العملاء المحتملين) (?:الجديدة |الجدد )?(?:اليوم|التي وصلت اليوم)$/u,
    /^combien de (?:nouveaux )?prospects (?:avons nous recus|sont arrives) aujourd hui$/u,
  ],
  AI_CONTACTED: [
    /^how many (?:leads|prospects) (?:were contacted by|heard from) (?:the )?ai$/u,
    /^كم عدد الفرص التي تواصل معها الذكاء الاصطناعي$/u,
    /^combien de prospects l ia a t elle contactes$/u,
  ],
  NO_REPLY: [
    /^how many contacted (?:leads|prospects) (?:still have not|have yet to|did not) (?:reply|respond)$/u,
    /^كم عدد الفرص التي لم ترد بعد التواصل$/u,
    /^combien de prospects contactes n ont pas repondu$/u,
  ],
  NO_FOLLOW_UP: [
    /^(?:list|show me) (?:the )?(?:leads|prospects) without (?:an? )?open follow ups?$/u,
    /^(?:اعرض|ارني) الفرص بلا متابعة مفتوحة$/u,
    /^affiche les prospects sans suivi ouvert$/u,
  ],
  OVERDUE: [
    /^(?:list|show me) (?:the )?(?:leads|prospects) with (?:late|overdue) follow ups?$/u,
    /^(?:اعرض|ارني) الفرص ذات المتابعات المتاخرة$/u,
    /^affiche les prospects avec (?:un suivi|des suivis) en retard$/u,
  ],
  OVERDUE_BY_AGENT: [
    /^(?:list|show me) (?:the )?agents with (?:late|overdue) follow ups?$/u,
    /^who has (?:late|overdue) follow ups?$/u,
    /^(?:اعرض|ارني) الوكلاء الذين لديهم متابعات متاخرة$/u,
    /^affiche les agents avec des suivis en retard$/u,
  ],
  ATTENTION: [
    /^(?:list|show me) (?:the )?(?:leads|prospects) (?:that )?(?:need|requiring) attention$/u,
    /^(?:اعرض|ارني) الفرص التي تحتاج (?:الى )?انتباه$/u,
    /^affiche les prospects qui necessitent une attention$/u,
  ],
  CAMPAIGN_PERFORMANCE: [
    /^how (?:is|did) (?:this|the) campaign (?:doing|perform)$/u,
    /^كيف كان اداء (?:هذه الحملة|الحملة)$/u,
    /^comment (?:cette|la) campagne (?:se comporte|a performe)$/u,
  ],
};

export function findOperationsQuestion(question: string) {
  const normalized = normalize(question);
  const exact = questionsByText.get(normalized);
  if (exact) return exact;
  const matches = operationsQuestions.filter(item => paraphrases[item.key]?.some(pattern => pattern.test(normalized)));
  return matches.length === 1 ? matches[0] : undefined;
}
