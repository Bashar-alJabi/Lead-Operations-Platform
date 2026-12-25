import { lazy, Suspense, useState } from 'react';
import { ApiError } from './api.js';
import { Icon } from './WorkspaceIcons.js';

const AuthenticatorField = lazy(() => import('./PersonalAccount.js').then((module) => ({ default: module.AuthenticatorField })));

type Locale = 'ar' | 'fr' | 'en';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
const copy = {
  ar: { title: 'انتهت جلستك', note: 'سجّل الدخول من جديد لتتابع من حيث توقفت.', kept: 'ما كتبته ولم تحفظه باقٍ في هذه الصفحة. لا تغلقها ولا تحدّثها قبل الدخول.',
    account: 'الحساب', password: 'كلمة المرور', enter: 'متابعة العمل', wait: 'جارٍ الدخول…', other: 'الدخول بحساب آخر', otherNote: 'يحذف ما لم تحفظه من هذه الصفحة.' },
  en: { title: 'Your session ended', note: 'Sign in again to continue where you stopped.', kept: 'Text you wrote and did not save is still in this page. Do not close or reload it before signing in.',
    account: 'Account', password: 'Password', enter: 'Continue working', wait: 'Signing in…', other: 'Use another account', otherNote: 'This removes unsaved text from this page.' },
  fr: { title: 'Votre session a pris fin', note: 'Reconnectez-vous pour reprendre là où vous vous êtes arrêté.', kept: 'Le texte saisi et non enregistré est toujours dans cette page. Ne la fermez pas et ne l’actualisez pas avant de vous reconnecter.',
    account: 'Compte', password: 'Mot de passe', enter: 'Reprendre le travail', wait: 'Connexion…', other: 'Utiliser un autre compte', otherNote: 'Cela supprime le texte non enregistré de cette page.' },
} as const;

/** Covers the workspace after the session ends. The work behind it stays in memory for this account only. */
export function SessionEnded({ locale, email, api, onContinue, onOtherAccount }: {
  locale: Locale; email: string; api: Api; onContinue: () => Promise<void>; onOtherAccount: () => void;
}) {
  const t = copy[locale];
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeRequired, setCodeRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn() {
    setBusy(true); setError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password,
        ...(code.trim() ? { authenticatorCode: code.trim() } : {}) }) });
      await onContinue();
    } catch (failure) {
      setCode('');
      if (failure instanceof ApiError && failure.code === 'AUTHENTICATOR_REQUIRED') setCodeRequired(true);
      else setError(String(failure));
      setBusy(false);
    }
  }
  return <main className="center" data-session-ended>
    <section className="panel session-recovery" aria-labelledby="session-ended-title">
      <h1 id="session-ended-title">{t.title}</h1>
      <p role="status">{t.note} {t.kept}</p>
      {error && <p role="alert" className="error">{error}</p>}
      <form className="session-form" onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
        <label>{t.account}<span className="auth-input"><Icon name="mail" /><input type="email" autoComplete="username" value={email} readOnly dir="ltr" /></span></label>
        <label>{t.password}<span className="auth-input"><Icon name="lock" /><input type="password" required autoFocus autoComplete="current-password"
          value={password} onChange={(event) => setPassword(event.target.value)} /></span></label>
        {codeRequired && <Suspense fallback={null}><AuthenticatorField locale={locale} value={code} onChange={setCode} autoFocus /></Suspense>}
        <button disabled={busy}>{busy ? t.wait : t.enter}</button>
      </form>
      <p><button type="button" className="link" disabled={busy} onClick={onOtherAccount}>{t.other}</button><br /><small>{t.otherNote}</small></p>
    </section>
  </main>;
}
