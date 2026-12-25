import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { reasonKnown, reasonText } from './reason-text';

type Locale = 'ar'|'en'|'fr';
type Lifecycle = 'OPEN'|'CLOSED'|'ARCHIVED';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Impact = { conversations: number; awaitingReply: number; followUps: { closed: number; archived: number }; contactUnfinished: boolean };

const labels = {
  ar: { OPEN: 'إعادة فتح العميل', CLOSED: 'إغلاق العميل', ARCHIVED: 'أرشفة العميل', cancel: 'إلغاء', checking: 'جارٍ التحقق مما سيتوقف…',
    title: { CLOSED: 'قبل إغلاق هذا العميل', ARCHIVED: 'قبل أرشفة هذا العميل' },
    conversations: 'محادثات ستنتهي', awaiting: 'منها محادثات ينتظر فيها العميل ردًا', followUps: 'متابعات ستُلغى', independent: 'مهام مستقلة ستبقى مفتوحة',
    kept: 'يبقى السجل كاملًا، ولا تُرسل أي رسالة إلى العميل. عند إعادة الفتح تعود آخر محادثة إلى الموظف المسؤول، ولا تعود المتابعات الملغاة تلقائيًا.',
    nothing: 'لا توجد محادثات أو متابعات مفتوحة.', unfinished: 'يوجد تواصل خارجي لم تُسجَّل نتيجته. سجّل النتيجة من تبويب المحادثة أولًا.',
    confirm: { CLOSED: 'تأكيد الإغلاق', ARCHIVED: 'تأكيد الأرشفة' } },
  en: { OPEN: 'Reopen lead', CLOSED: 'Close lead', ARCHIVED: 'Archive lead', cancel: 'Cancel', checking: 'Checking what will stop…',
    title: { CLOSED: 'Before you close this lead', ARCHIVED: 'Before you archive this lead' },
    conversations: 'Conversations that will end', awaiting: 'Of these, customers waiting for a reply', followUps: 'Follow-ups that will be cancelled', independent: 'Independent tasks that stay open',
    kept: 'All history stays, and nothing is sent to the customer. Reopening gives the last conversation back to the assigned agent; cancelled follow-ups do not come back by themselves.',
    nothing: 'There are no open conversations or follow-ups.', unfinished: 'An external contact has no recorded outcome. Record it in the Conversation tab first.',
    confirm: { CLOSED: 'Confirm closing', ARCHIVED: 'Confirm archiving' } },
  fr: { OPEN: 'Rouvrir le prospect', CLOSED: 'Clôturer le prospect', ARCHIVED: 'Archiver le prospect', cancel: 'Annuler', checking: 'Vérification de ce qui va s’arrêter…',
    title: { CLOSED: 'Avant de clôturer ce prospect', ARCHIVED: 'Avant d’archiver ce prospect' },
    conversations: 'Conversations qui prendront fin', awaiting: 'Dont clients en attente d’une réponse', followUps: 'Suivis qui seront annulés', independent: 'Tâches indépendantes qui restent ouvertes',
    kept: 'Tout l’historique est conservé et rien n’est envoyé au client. La réouverture rend la dernière conversation au conseiller responsable ; les suivis annulés ne reviennent pas d’eux-mêmes.',
    nothing: 'Aucune conversation ni suivi en cours.', unfinished: 'Un contact externe n’a pas de résultat enregistré. Enregistrez-le d’abord dans l’onglet Conversation.',
    confirm: { CLOSED: 'Confirmer la clôture', ARCHIVED: 'Confirmer l’archivage' } },
} as const;

// Closing ends work that colleagues and customers may be waiting on, so its reach is shown before the decision.
export function LeadLifecycleActions({ leadId, lifecycle, locale, api, onChanged }: {
  leadId: string; lifecycle: string; locale: Locale; api: Api; onChanged: () => Promise<void>;
}) {
  const t = labels[locale];
  const [target, setTarget] = useState<'CLOSED'|'ARCHIVED'|null>(null);
  const [impact, setImpact] = useState<Impact|null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const failed = (failure: unknown) => setError(failure instanceof ApiError && reasonKnown(failure.code)
    ? reasonText(failure.code, locale) : String(failure));
  useEffect(() => { setTarget(null); setImpact(null); setError(''); }, [leadId, lifecycle]);
  useEffect(() => {
    if (!target) return;
    let current = true;
    setImpact(null); setError(''); heading.current?.focus();
    void api<Impact>(`/api/leads/${leadId}/closure-impact`).then(value => { if (current) setImpact(value); })
      .catch(failure => { if (current) failed(failure); });
    return () => { current = false; };
  }, [target, leadId]);
  async function apply(next: Lifecycle) {
    setBusy(true); setError('');
    try {
      await api(`/api/leads/${leadId}/lifecycle`, { method: 'POST', body: JSON.stringify({ lifecycle: next }) });
      setTarget(null);
      await onChanged();
    } catch (failure) { failed(failure); } finally { setBusy(false); }
  }
  const followUps = impact && target ? impact.followUps[target === 'CLOSED' ? 'closed' : 'archived'] : 0;
  const independent = impact && target === 'CLOSED' ? impact.followUps.archived - impact.followUps.closed : 0;
  const rows = impact ? [[t.conversations, impact.conversations], [t.awaiting, impact.awaitingReply], [t.followUps, followUps],
    [t.independent, independent]].filter(([, count]) => Number(count) > 0) : [];
  return <div className="lead-lifecycle">
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions">{(['OPEN','CLOSED','ARCHIVED'] as const).filter(state => state !== lifecycle).map(state =>
      <button key={state} type="button" className="secondary" disabled={busy} aria-expanded={state === 'OPEN' ? undefined : target === state}
        onClick={() => { if (state === 'OPEN') void apply(state); else setTarget(target === state ? null : state); }}>{t[state]}</button>)}</div>
    {target && <section className="panel" data-closure-impact={target} aria-labelledby={`closure-${leadId}`}>
      <h4 id={`closure-${leadId}`} ref={heading} tabIndex={-1}>{t.title[target]}</h4>
      {!impact ? !error && <p role="status">{t.checking}</p> : <>
        {rows.length ? <dl className="closure-impact">{rows.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
          : <p>{t.nothing}</p>}
        <p>{impact.contactUnfinished ? t.unfinished : t.kept}</p></>}
      <div className="actions"><button type="button" disabled={busy || !impact || impact.contactUnfinished} onClick={() => void apply(target)}>{t.confirm[target]}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setTarget(null)}>{t.cancel}</button></div>
    </section>}
  </div>;
}
