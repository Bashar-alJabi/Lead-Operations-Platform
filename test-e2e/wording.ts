import { auditKnown, auditText } from '../web/src/audit-text.js';
import { codeText, errorKnown } from '../web/src/error-text.js';
import type { ReasonLocale } from '../web/src/reason-text.js';
import { stateText, stateWords } from '../web/src/state-text.js';

/** What a person reads on screen for a stored code. Only a general sentence still shows the code, so then the code itself is expected. */
export function said(code: string, locale: ReasonLocale = 'en'): string {
  if (Object.hasOwn(stateWords, code)) return stateText(code, locale);
  if (!errorKnown(code) && auditKnown(code)) return auditText(code, locale);
  const text = codeText(code, locale);
  return text.includes(code) ? code : text;
}
