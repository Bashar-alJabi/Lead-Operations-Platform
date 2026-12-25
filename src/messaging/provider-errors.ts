// What a definitive provider refusal affects. A recipient problem must never stop other customers.
export type ProviderFailureScope = 'MESSAGE'|'SENDER'|'CONNECTION';

export class ProviderSendError extends Error {
  constructor(public kind: 'REJECTED'|'RETRYABLE'|'UNKNOWN', public code: string,
    public retryAfterSeconds?: number, public scope: ProviderFailureScope = 'CONNECTION',
    public providerCode: number | null = null) { super(code); }
}

type Rule = readonly ['REJECTED'|'RETRYABLE'|'UNKNOWN', string, ProviderFailureScope, number?];
const rules = new Map<number, Rule>();
const define = (codes: number[], rule: Rule) => { for (const code of codes) rules.set(code, rule); };
// https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
define([0,3,10,190,131005], ['REJECTED','PROVIDER_AUTH_FAILED','CONNECTION']);
define([368,131031], ['REJECTED','PROVIDER_ACCOUNT_RESTRICTED','CONNECTION']);
define([131042], ['REJECTED','PROVIDER_BILLING_BLOCKED','CONNECTION']);
define([4,80007], ['RETRYABLE','PROVIDER_RATE_LIMITED','CONNECTION']);
define([130429], ['RETRYABLE','PROVIDER_RATE_LIMITED','SENDER']);
define([131048], ['RETRYABLE','PROVIDER_RATE_LIMITED','SENDER',900]);
define([131056], ['RETRYABLE','PROVIDER_RECIPIENT_RATE_LIMITED','MESSAGE',60]);
define([131037,131045,133010], ['REJECTED','PROVIDER_SENDER_NOT_READY','SENDER']);
define([131026], ['REJECTED','PROVIDER_RECIPIENT_UNREACHABLE','MESSAGE']);
define([131021], ['REJECTED','PROVIDER_RECIPIENT_INVALID','MESSAGE']);
define([131030], ['REJECTED','PROVIDER_RECIPIENT_NOT_ALLOWED','MESSAGE']);
define([131047], ['REJECTED','PROVIDER_REPLY_WINDOW_CLOSED','MESSAGE']);
define([130472,131049], ['REJECTED','PROVIDER_FREQUENCY_LIMITED','MESSAGE']);
define([131050], ['REJECTED','PROVIDER_MARKETING_OPT_OUT','MESSAGE']);
define([132000,132001,132005,132007,132012,132015,132016,132068,132069], ['REJECTED','PROVIDER_TEMPLATE_REJECTED','MESSAGE']);
define([100,131008,131009], ['REJECTED','PROVIDER_PARAMETER_INVALID','MESSAGE']);
define([131051,131052,131053], ['REJECTED','PROVIDER_CONTENT_REJECTED','MESSAGE']);
// "Try again later" without a statement that nothing was sent. The outcome stays unknown and is never resent.
define([1,2,131000,131016], ['UNKNOWN','PROVIDER_SEND_OUTCOME_UNKNOWN','SENDER']);

export function providerErrorNumber(payload: unknown): number | null {
  const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return Number.isInteger(code) && (code as number) >= 0 && (code as number) <= 9_999_999 ? code as number : null;
}

export function classifyMetaSendError(status: number, payload: unknown, retryAfterHeader: string | null): ProviderSendError {
  const providerCode = providerErrorNumber(payload);
  const parsed = Number(retryAfterHeader);
  const retryAfter = retryAfterHeader && Number.isFinite(parsed) && parsed >= 1 && parsed <= 3600 ? parsed : null;
  // A server fault may have happened after the message was accepted.
  if (status >= 500) return new ProviderSendError('UNKNOWN','PROVIDER_SEND_OUTCOME_UNKNOWN',undefined,'SENDER',providerCode);
  const rule = providerCode === null ? undefined : providerCode >= 200 && providerCode <= 299
    ? ['REJECTED','PROVIDER_AUTH_FAILED','CONNECTION'] as const satisfies Rule : rules.get(providerCode);
  if (rule) return new ProviderSendError(rule[0], rule[1],
    rule[0] === 'RETRYABLE' ? Math.max(retryAfter ?? 30, (rule as Rule)[3] ?? 1) : undefined, rule[2], providerCode);
  if (status === 429) return new ProviderSendError('RETRYABLE','PROVIDER_RATE_LIMITED',retryAfter ?? 30,'CONNECTION',providerCode);
  if (status === 401 || status === 403) return new ProviderSendError('REJECTED','PROVIDER_AUTH_FAILED',undefined,'CONNECTION',providerCode);
  return new ProviderSendError('REJECTED','PROVIDER_SEND_REJECTED',undefined,'MESSAGE',providerCode);
}
