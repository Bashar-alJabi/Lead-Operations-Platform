import { useEffect, useState } from 'react';
import { codeOf, entryError } from './api.js';

type Locale = 'ar' | 'en' | 'fr';
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;
type Strategy = 'REVIEW' | 'ROUTING' | 'TARGET';
type Preview = { scopeVersion: number; counts: { leads: number; followups: number; conversations: number };
  agents: { id: string; name: string }[]; nextAfter: string | null };
type Outcome = { reassigned: number; review: number };

const labels = {
  ar: { title: 'تعطيل الوكيل', leads: 'العملاء المحتملون المفتوحون المسندون إليه', followups: 'المتابعات المفتوحة', conversations: 'المحادثات التي يديرها',
    plan: 'خطة العمل النشط', review: 'إحالة إلى مراجعة الإدارة', routing: 'إعادة توزيع وفق قواعد الحملة', target: 'النقل إلى وكيل مؤهل',
    agent: 'الوكيل البديل', choose: 'اختر وكيلًا', more: 'عرض مزيد من الوكلاء', reason: 'سبب التعطيل', submit: 'تأكيد التعطيل',
    cancel: 'إغلاق', note: 'ينهي التعطيل جلسات الوكيل. يُحال ما تعذّر إسناده إلى الإدارة، ويبقى التحكم البشري في المحادثة أو ينتظر موظفًا.',
    outcome: (r: Outcome) => `عُطّل الحساب. العملاء المحتملون المعاد إسنادها: ${r.reassigned}. المحالة للمراجعة: ${r.review}.`,
    changed: 'تغيّر نطاق الوكيل أو عبء العمل. أعد فتح المعاينة.', ineligible: 'تغيّرت أهلية الوكيل البديل. اختر مراجعة الإدارة أو أعد فتح المعاينة.' },
  en: { title: 'Disable agent', leads: 'Assigned open leads', followups: 'Open follow-ups', conversations: 'Conversations under their control',
    plan: 'Active workload plan', review: 'Send to management review', routing: 'Redistribute using campaign routing', target: 'Transfer to an eligible agent',
    agent: 'Replacement agent', choose: 'Choose an agent', more: 'Show more agents', reason: 'Deactivation reason', submit: 'Confirm deactivation',
    cancel: 'Close', note: 'Deactivation ends this agent’s sessions. Management reviews work that cannot be assigned. Conversations stay with a human or wait for one.',
    outcome: (r: Outcome) => `Account disabled. Leads reassigned: ${r.reassigned}. Sent for review: ${r.review}.`,
    changed: 'The agent’s scope or workload changed. Reopen the preview.', ineligible: 'The replacement agent’s eligibility changed. Choose management review or reopen the preview.' },
  fr: { title: 'Désactiver l’agent', leads: 'Prospects ouverts attribués', followups: 'Suivis ouverts', conversations: 'Conversations sous son contrôle',
    plan: 'Traitement du travail en cours', review: 'Confier à la direction pour examen', routing: 'Redistribuer selon les règles de campagne', target: 'Transférer à un agent éligible',
    agent: 'Agent de remplacement', choose: 'Choisir un agent', more: 'Voir plus d’agents', reason: 'Motif de la désactivation', submit: 'Confirmer la désactivation',
    cancel: 'Fermer', note: 'La désactivation ferme les sessions de cet agent. La direction examine le travail sans attribution. Les conversations restent sous contrôle humain ou en attente d’un agent.',
    outcome: (r: Outcome) => `Compte désactivé. Prospects réattribués : ${r.reassigned}. Envoyés pour examen : ${r.review}.`,
    changed: 'Le périmètre ou la charge a changé. Rouvrez l’aperçu.', ineligible: 'L’éligibilité du remplaçant a changé. Choisissez l’examen par la direction ou rouvrez l’aperçu.' },
};

export function StaffDeactivation({ id, name, locale, api, onClose, onChanged }: {
  id: string; name: string; locale: Locale; api: Api; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const path = `/api/users/${id}/deactivation`, t = labels[locale];
  const [preview, setPreview] = useState<Preview | null>(null);
  const [plan, setPlan] = useState<Strategy>('REVIEW');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const say = (failure: unknown) => ['STAFF_DEACTIVATION_SCOPE_CHANGED','STAFF_WORKLOAD_CHANGED'].includes(codeOf(failure)) ? t.changed
    : codeOf(failure) === 'STAFF_DEACTIVATION_TARGET_INELIGIBLE' ? t.ineligible : String(failure);
  useEffect(() => {
    const controller = new AbortController();
    void api<Preview>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setPreview(value);
    }).catch(failure => { if (!controller.signal.aborted) setError(say(failure)); });
    return () => controller.abort();
  }, [api, path]);

  async function showMore(after: string) {
    setBusy(true); setError('');
    try {
      const next = await api<Preview>(`${path}?after=${encodeURIComponent(after)}`);
      if (next.scopeVersion !== preview?.scopeVersion) throw entryError('STAFF_WORKLOAD_CHANGED');
      setPreview({ ...next, agents: [...preview.agents, ...next.agents] });
    } catch (failure) { setError(say(failure)); } finally { setBusy(false); }
  }

  async function save(scopeVersion: number) {
    setBusy(true); setError('');
    try {
      const result = await api<Outcome>(`/api/users/${id}/status`, { method: 'PATCH', body: JSON.stringify({
        active: false, workPlan: { strategy: plan, reason: reason.trim(), scopeVersion, ...(plan === 'TARGET' ? { targetId: target } : {}) },
      }) });
      setOutcome(result);
      await onChanged();
    } catch (failure) { setError(say(failure)); } finally { setBusy(false); }
  }

  return <section className="panel" data-staff-deactivation>
    <div className="section-title"><h2>{t.title} · {name}</h2><button type="button" className="secondary" onClick={onClose}>{t.cancel}</button></div>
    {error && <p role="alert" className="error">{error}</p>}
    {outcome && <p role="status">{t.outcome(outcome)}</p>}
    {preview && !outcome && <>
      <ul><li>{t.leads} · {preview.counts.leads}</li><li>{t.followups} · {preview.counts.followups}</li>
        <li>{t.conversations} · {preview.counts.conversations}</li></ul>
      <p>{t.note}</p>
      <form className="workflow-form" onSubmit={event => { event.preventDefault(); void save(preview.scopeVersion); }}>
        <label>{t.plan}<select value={plan} disabled={busy} onChange={event => setPlan(event.target.value as Strategy)}>
          <option value="REVIEW">{t.review}</option><option value="ROUTING">{t.routing}</option>
          {preview.agents.length > 0 && <option value="TARGET">{t.target}</option>}</select></label>
        {plan === 'TARGET' && <><label>{t.agent}<select value={target} required disabled={busy} onChange={event => setTarget(event.target.value)}>
          <option value="">{t.choose}</option>{preview.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
          {preview.nextAfter && <button type="button" className="secondary" disabled={busy} onClick={() => void showMore(preview.nextAfter!)}>{t.more}</button>}</>}
        <label>{t.reason}<input value={reason} required minLength={3} maxLength={350} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
        <button disabled={busy || reason.trim().length < 3 || (plan === 'TARGET' && !target)}>{t.submit}</button>
      </form>
    </>}
  </section>;
}
