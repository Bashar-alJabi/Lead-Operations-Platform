import { codeText } from './error-text.js';

type Locale = 'ar' | 'en' | 'fr';
const codes = ['PAYMENT_PROTECTED_HISTORY', 'PAYMENT_SAME_AMOUNT_PAID', 'PAYMENT_SAME_AMOUNT_OPEN'];
export const isPaymentWarning = (code: string) => codes.includes(code);

const words = {
  ar: { title: 'راجع هذا قبل طلب الدفع', proceed: 'إنشاء الطلب رغم ذلك', stop: 'عدم إنشاء الطلب' },
  en: { title: 'Check this before asking for payment', proceed: 'Create the request anyway', stop: 'Do not create it' },
  fr: { title: 'Vérifiez ceci avant de demander un paiement', proceed: 'Créer quand même la demande', stop: 'Ne pas la créer' },
} as const;

/** The server stopped the request once. Nothing was created; the person decides after reading why. */
export function PaymentRequestWarning({ warnings, locale, busy, onProceed, onStop }: {
  warnings: readonly string[]; locale: Locale; busy: boolean; onProceed: () => void; onStop: () => void }) {
  if (!warnings.length) return null;
  const t = words[locale];
  return <div className="reply-notice" role="alert" data-payment-warning={warnings.join(' ')}>
    <strong>{t.title}</strong>{warnings.map((code) => <p key={code}>{codeText(code, locale)}</p>)}
    <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={onStop}>{t.stop}</button>
      <button type="button" disabled={busy} onClick={onProceed}>{t.proceed}</button></div>
  </div>;
}
