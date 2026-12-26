// The answers of the simulated AI provider. They follow fixed rules, so the same conversation always gets the same answer.
// The platform checks every answer exactly as it checks a real provider's.
type Text = { id: string; text: string };
type Question = { id: string; prompt: string; type?: string; options?: { id?: string; value?: string; label?: unknown }[] };
type Input = { question?: string; draft?: string; text?: string; references?: Text[]; messages?: (Text & { speaker: string })[]; currentMessageId?: string;
  questions?: Question[]; options?: Text[]; excerpts?: Text[] };

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const topics: [string, RegExp][] = [
  ['HUMAN', /موظف|شخص حقيقي|بشري|human|real person|advisor|conseiller|quelqu.un/],
  ['COMPLAINT', /شكو|سيء|غاضب|complain|terrible|angry|plainte|inadmissible/],
  ['PAYMENT', /دفعت|حولت|ايصال|i paid|receipt|j.ai paye|recu/],
  ['PRICE', /سعر|تكلف|كم |رسوم|price|cost|fee|how much|prix|tarif|combien/],
  ['SCHEDULE', /موعد|متي|جدول|تاريخ|when|schedule|start|date|horaire|quand/],
  ['ENROL', /تسجيل|اسجل|التحق|enrol|register|sign up|inscri/],
];
const topicOf = (text: string): string | undefined => topics.find(([, pattern]) => pattern.test(plain(text)))?.[0];
const wordsOf = (text: string) => new Set(plain(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3));

/** The references that share the subject or the most words with the question. */
function matching(question: string, references: Text[]): string[] {
  const topic = topicOf(question), asked = wordsOf(question);
  return references.map((reference) => ({ id: reference.id, score: (topic && topicOf(reference.text) === topic ? 3 : 0)
    + [...wordsOf(reference.text)].filter((word) => asked.has(word)).length }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 1).map(({ id }) => id);
}
const refusals: Record<string, string> = { HUMAN: 'CUSTOMER_REQUEST', COMPLAINT: 'COMPLAINT', PAYMENT: 'PAYMENT_ISSUE' };

function answerTo(question: Question, text: string): unknown {
  if (question.options?.length) {
    const option = question.options.find((item) => [item.value, ...typeof item.label === 'object' && item.label ? Object.values(item.label) : [item.label]]
      .some((name) => typeof name === 'string' && name && plain(text).includes(plain(name))));
    return option ? option.value ?? option.id ?? null : null;
  }
  if (question.type === 'NUMBER' || question.type === 'INTEGER') { const number = /\d+(?:\.\d+)?/.exec(text)?.[0]; return number ? Number(number) : null; }
  if (question.type === 'BOOLEAN') return /^(نعم|اجل|yes|oui)/.test(plain(text)) ? true : /^(لا|no|non)/.test(plain(text)) ? false : null;
  return !question.type || question.type === 'TEXT' ? text.trim().slice(0, 200) || null : null;
}

function nextStep(input: Input) {
  const nothing = { referenceIds: [] as string[], questionId: null as string | null, answerValue: null as unknown, sourceQuote: null as string | null, handoffReason: null as string | null };
  const messages = input.messages ?? [], questions = input.questions ?? [];
  const at = messages.findIndex((message) => message.id === input.currentMessageId);
  const current = messages[at]?.text ?? '';
  const refusal = refusals[topicOf(current) ?? ''];
  if (refusal) return { ...nothing, decision: 'HANDOFF', handoffReason: refusal };
  const asked = messages.slice(0, at).reverse().find((message) => message.speaker !== 'CUSTOMER')?.text ?? '';
  const open = questions.find((question) => asked.includes(question.prompt));
  const value = open && !current.includes('?') && !current.includes('؟') ? answerTo(open, current) : null;
  if (open && value !== null) return { ...nothing, decision: 'QUALIFICATION', questionId: open.id, answerValue: value, sourceQuote: current.trim().slice(0, 200) };
  const found = matching(current, input.references ?? []);
  if (found.length) return { ...nothing, decision: 'ANSWER', referenceIds: found };
  if (questions[0]) return { ...nothing, decision: 'QUESTION', questionId: questions[0].id };
  return { ...nothing, decision: 'HANDOFF', handoffReason: 'UNKNOWN_ANSWER' };
}

export function simulatedAnswer(task: string, input: Input): unknown {
  const references = input.references ?? [];
  const latest = [...references].reverse();
  switch (task) {
    case 'customer_proposal': return nextStep(input);
    case 'campaign_simulation': {
      const question = input.question ?? '', refusal = refusals[topicOf(question) ?? ''], found = refusal ? [] : matching(question, references);
      return found.length ? { decision: 'ANSWER', referenceIds: found, handoffReason: null } : { decision: 'HANDOFF', referenceIds: [], handoffReason: refusal ?? 'UNKNOWN_ANSWER' };
    }
    case 'copilot_summary': return references.length ? { decision: 'ANSWER', referenceIds: latest.slice(0, 4).map(({ id }) => id).reverse(), handoffReason: null }
      : { decision: 'HANDOFF', referenceIds: [], handoffReason: 'LOW_CONFIDENCE' };
    case 'copilot_explanation': {
      const intents: Record<string, string> = { HUMAN: 'HUMAN_REQUEST', COMPLAINT: 'CONCERN', PAYMENT: 'CONCERN', PRICE: 'PRICING_QUESTION', SCHEDULE: 'SCHEDULE_QUESTION', ENROL: 'ENROLLMENT_INTEREST' };
      const clear = latest.find(({ text }) => topicOf(text)) ?? latest[0];
      return { intent: intents[topicOf(clear?.text ?? '') ?? ''] ?? 'INFORMATION_REQUEST', referenceIds: clear ? [clear.id] : [] };
    }
    case 'copilot_rewrite': return { text: (input.draft ?? input.text ?? '').replace(/[ \t]+/g, ' ').trim() };
    case 'automation_classification': {
      const all = plain(references.map(({ text }) => text).join(' '));
      const option = (input.options ?? []).find(({ text }) => [...wordsOf(text)].some((word) => all.includes(word)));
      return option && references.length ? { optionId: option.id, referenceIds: [latest[0]!.id] } : { optionId: null, referenceIds: [] };
    }
    case 'operations_topics': {
      const names: Record<string, string> = { PRICE: 'PRICING_QUESTION', SCHEDULE: 'SCHEDULE_QUESTION', ENROL: 'ENROLLMENT_QUESTION', COMPLAINT: 'OTHER_CONCERN' };
      return { labels: (input.excerpts ?? references).map(({ id, text }) => ({ id, topic: names[topicOf(text) ?? ''] ?? 'OTHER' })) };
    }
    default: return null;
  }
}
