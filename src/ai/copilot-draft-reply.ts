import type { KnowledgeContent } from './knowledge.js';
import { copilotSafeReferences } from './copilot-summary.js';

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const questionKey = (text: string) => normalize(text).replace(/[?.!؟]+$/u, '').trim();

export function matchPublishedFaqReply(message: string, knowledge: KnowledgeContent) {
  if (message.length > 600) return null;
  const key = questionKey(message);
  if (!key) return null;
  const matches = knowledge.faqs.flatMap((faq, position) => questionKey(faq.question) === key ? [{ ...faq, position }] : []);
  if (matches.length !== 1) return null;
  const { answer, position } = matches[0]!;
  const canonical = normalize(answer);
  if (!canonical || knowledge.prohibitedClaims.some(claim => canonical.includes(normalize(claim)))) return null;
  if (!copilotSafeReferences([{ id: `faq:${position}`, text: answer }]).length) return null;
  return { text: answer, faqPosition: position };
}
