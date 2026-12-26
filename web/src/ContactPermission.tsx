import { useEffect, useState } from 'react';
import { ApiError } from './api';
import { reasonKnown, reasonText } from './reason-text';

type Locale = 'ar'|'en'|'fr';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Permission = 'GRANTED'|'REVOKED'|'UNKNOWN';
type Decision = 'STOP_ALL'|'STOP_MARKETING'|'NOT_A_REQUEST';
type Held = { scope: 'REPLY'|'MARKETING'; origin: string; source: string; evidence: string; given_at: string; outcome: string };
export type ContactConsent = { status: Permission; do_not_contact: boolean; evidence: string | null; source: string | null; evidence_protected: boolean;
  marketing_status: Permission; marketing_evidence: string | null; marketing_source: string | null; marketing_evidence_protected: boolean;
  marketing_stopped_at_provider: boolean; stop_request: { conversationId: string; message: string; receivedAt: string } | null; stop_request_pending: boolean;
  held: Held[]; updated_at: string | null; version: number; editable: boolean; restrict_only: boolean; unavailable_reason: string | null };

const labels = {
  ar: { title: 'إذن التواصل عبر WhatsApp', reply: 'الرد على طلبه', marketing: 'الرسائل التسويقية', dnc: 'عدم التواصل نهائيًا', updated: 'آخر تحديث', never: 'لم يُسجَّل بعد',
    GRANTED: 'موافق', REVOKED: 'رفض', UNKNOWN: 'غير معروف', source: 'مصدر الإذن', evidence: 'الدليل', marketingSource: 'مصدر الإذن التسويقي', marketingEvidence: 'دليل الإذن التسويقي',
    protected: 'سجّل فرع آخر هذه الحالة، ودليلها يظهر لذلك الفرع وللمسؤول الأعلى فقط.', provider: 'أوقف العميل الرسائل التسويقية من WhatsApp نفسه. لا يغيّر هذا الرد على أسئلته.',
    save: 'حفظ الإذن', agent: 'يسجّل المدير الإذن بدليله. أرسل إليه ما ذكره العميل.', contact: 'لا يمكن إدارة إذن التواصل قبل ربط العميل بجهة اتصال.',
    restrict: 'هذا العميل مشترك مع فرع آخر. يمكنك تسجيل رفضه فقط، ويرى كل فرع أثر الرفض. رفع الرفض أو تسجيل موافقة يقرره المسؤول العام.',
    lift: 'رفع الرفض يحتاج دليلًا جديدًا من العميل، غير الدليل المسجل.', edit: 'تعديل الإذن', cancel: 'إلغاء', held: 'إجابات محفوظة لم تُطبَّق', heldWhy: 'وصلت هذه الموافقات بعد رفض مسجل أو لعميل مشترك، فلم تغيّر الإذن.',
    pending: 'توجد محادثة أخرى مع هذا العميل فيها طلب توقف ينتظر القرار. الرسائل التلقائية متوقفة حتى يُحسم.',
    stopTitle: 'قد يكون العميل طلب التوقف', stopNote: 'توقفت الرسائل التلقائية. يستطيع الموظف سؤال العميل عن قصده، والقرار للمدير.', stopAsk: 'ماذا قصد العميل؟',
    STOP_ALL: 'يريد إيقاف كل الرسائل', STOP_MARKETING: 'يريد إيقاف التسويق فقط', NOT_A_REQUEST: 'لم يطلب التوقف', note: 'سبب القرار', decide: 'حفظ القرار' },
  en: { title: 'WhatsApp consent', reply: 'Replies to their inquiry', marketing: 'Marketing messages', dnc: 'Do not contact at all', updated: 'Last updated', never: 'Not recorded yet',
    GRANTED: 'Agreed', REVOKED: 'Refused', UNKNOWN: 'Unknown', source: 'Consent source', evidence: 'Evidence', marketingSource: 'Marketing consent source', marketingEvidence: 'Marketing consent evidence',
    protected: 'Another branch recorded this. Its evidence is visible only to that branch and the Super Admin.', provider: 'The customer stopped marketing messages inside WhatsApp itself. Replies to their questions are not affected.',
    save: 'Save consent', agent: 'A manager records consent with its evidence. Send them what the customer said.', contact: 'Contact data is required to manage consent.',
    restrict: 'Another branch also serves this customer. You can only record a refusal, and every branch sees its effect. The Super Admin decides about removing a refusal or recording consent.',
    lift: 'Removing a refusal needs new evidence from the customer, different from the recorded one.', edit: 'Edit consent', cancel: 'Cancel', held: 'Saved answers that were not applied', heldWhy: 'These agreements arrived after a recorded refusal or for a shared customer, so they did not change the consent.',
    pending: 'Another conversation with this customer has a stop request waiting for a decision. Automated messages are paused until then.',
    stopTitle: 'The customer may have asked to stop', stopNote: 'Automated messages are paused. Staff may ask the customer what they meant; a manager decides.', stopAsk: 'What did the customer mean?',
    STOP_ALL: 'Stop all messages', STOP_MARKETING: 'Stop marketing only', NOT_A_REQUEST: 'They did not ask to stop', note: 'Reason for the decision', decide: 'Save decision' },
  fr: { title: 'Consentement WhatsApp', reply: 'Réponses à sa demande', marketing: 'Messages marketing', dnc: 'Ne plus contacter du tout', updated: 'Dernière mise à jour', never: 'Pas encore enregistré',
    GRANTED: 'Accepté', REVOKED: 'Refusé', UNKNOWN: 'Inconnu', source: 'Source du consentement', evidence: 'Preuve', marketingSource: 'Source du consentement marketing', marketingEvidence: 'Preuve du consentement marketing',
    protected: 'Une autre agence a enregistré cet état. Sa preuve n’est visible que par elle et le super administrateur.', provider: 'Le client a arrêté les messages marketing dans WhatsApp même. Les réponses à ses questions ne sont pas concernées.',
    save: 'Enregistrer le consentement', agent: 'Un responsable enregistre le consentement avec sa preuve. Transmettez-lui ce que le client a dit.', contact: 'Un Contact est requis pour gérer le consentement.',
    restrict: 'Une autre agence suit aussi ce client. Vous pouvez seulement enregistrer un refus, dont toutes les agences voient l’effet. Le super administrateur décide de lever un refus ou d’enregistrer un accord.',
    lift: 'Lever un refus exige une nouvelle preuve du client, différente de celle enregistrée.', edit: 'Modifier le consentement', cancel: 'Annuler', held: 'Réponses conservées mais non appliquées', heldWhy: 'Ces accords sont arrivés après un refus enregistré ou pour un client partagé ; ils n’ont donc rien changé.',
    pending: 'Une autre conversation avec ce client contient une demande d’arrêt à trancher. Les messages automatiques sont suspendus d’ici là.',
    stopTitle: 'Le client a peut-être demandé d’arrêter', stopNote: 'Les messages automatiques sont suspendus. Le conseiller peut demander au client ce qu’il voulait dire ; un responsable décide.', stopAsk: 'Que voulait dire le client ?',
    STOP_ALL: 'Arrêter tous les messages', STOP_MARKETING: 'Arrêter le marketing seulement', NOT_A_REQUEST: 'Il n’a pas demandé d’arrêter', note: 'Motif de la décision', decide: 'Enregistrer la décision' },
} as const;
const sources: Record<string, Record<Locale, string>> = {
  CUSTOMER_MESSAGE: { ar: 'رسالة من العميل', en: 'Message from the customer', fr: 'Message du client' },
  MANUAL_ENTRY: { ar: 'عند إضافة العميل يدويًا', en: 'When the lead was added by hand', fr: 'Lors de l’ajout manuel du prospect' },
};
const sourceName = (source: string, locale: Locale) => sources[source]?.[locale] ?? source;
const failureText = (failure: unknown, locale: Locale) => failure instanceof ApiError && reasonKnown(failure.code) ? reasonText(failure.code, locale) : String(failure);

// Part of adding a lead by hand, so the answer is recorded while the customer is still there.
const entryLabels = {
  ar: { title: 'إذن التواصل عبر WhatsApp', note: 'حدد فقط ما وافق عليه العميل بنفسه. اترك الخانتين فارغتين إن لم يُسأل.', reply: 'وافق على الرد على طلبه', marketing: 'وافق على الرسائل التسويقية', evidence: 'كيف وافق العميل ومتى؟' },
  en: { title: 'WhatsApp permission', note: 'Tick only what the customer agreed to. Leave both empty if nobody asked them.', reply: 'Agreed to be answered on WhatsApp', marketing: 'Agreed to marketing messages', evidence: 'How and when did the customer agree?' },
  fr: { title: 'Accord WhatsApp', note: 'Cochez uniquement ce que le client a accepté. Laissez vide s’il n’a pas été interrogé.', reply: 'Accepte une réponse sur WhatsApp', marketing: 'Accepte les messages marketing', evidence: 'Comment et quand le client a-t-il accepté ?' },
} as const;
export function LeadCreationPermission({ locale, values, onChange }: { locale: Locale; values: Record<string, string>; onChange: (change: Record<string, string>) => void }) {
  const t = entryLabels[locale];
  return <fieldset className="lead-permission"><legend>{t.title}</legend><p>{t.note}</p>
    <label className="check-row"><input type="checkbox" checked={Boolean(values.permitReply)} onChange={(event) => onChange({ permitReply: event.target.checked ? '1' : '' })} />{t.reply}</label>
    <label className="check-row"><input type="checkbox" checked={Boolean(values.permitMarketing)} onChange={(event) => onChange({ permitMarketing: event.target.checked ? '1' : '' })} />{t.marketing}</label>
    {(values.permitReply || values.permitMarketing) && <label>{t.evidence}<input required minLength={3} maxLength={2000} value={values.permitEvidence ?? ''} onChange={(event) => onChange({ permitEvidence: event.target.value })} /></label>}
  </fieldset>;
}

export function StopRequestNotice({ consent, locale, api, onDecided }: { consent: ContactConsent; locale: Locale; api: Api; onDecided: () => Promise<void> }) {
  const t = labels[locale]; const request = consent.stop_request;
  const [decision, setDecision] = useState<Decision|''>(''); const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { setDecision(''); setNote(''); setError(''); }, [request?.conversationId, request?.receivedAt]);
  if (!request) return consent.stop_request_pending ? <p role="status" className="permission-notice">{t.pending}</p> : null;
  async function decide() {
    setBusy(true); setError('');
    try {
      await api(`/api/conversations/${request!.conversationId}/stop-request`, { method: 'POST',
        body: JSON.stringify({ decision, ...(note.trim() ? { note: note.trim() } : {}) }) });
      await onDecided();
    } catch (failure) { setError(failureText(failure, locale)); } finally { setBusy(false); }
  }
  return <section className="panel permission-notice" data-stop-request aria-label={t.stopTitle}><h4>{t.stopTitle}</h4>
    <blockquote dir="auto">{request.message}</blockquote>
    <p>{t.stopNote}</p>
    {error && <p role="alert" className="error">{error}</p>}
    {consent.editable && <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void decide(); }}>
      <label>{t.stopAsk}<select required value={decision} onChange={(event) => setDecision(event.target.value as Decision|'')}>
        <option value="">—</option>{(['STOP_ALL','STOP_MARKETING','NOT_A_REQUEST'] as const).map((value) => <option key={value} value={value}>{t[value]}</option>)}</select></label>
      {decision === 'NOT_A_REQUEST' && <label>{t.note}<input required minLength={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>}
      <button disabled={busy || !decision}>{t.decide}</button></form>}
  </section>;
}

type Draft = { status: Permission; doNotContact: boolean; source: string; evidence: string; marketing: Permission; marketingSource: string; marketingEvidence: string };
const draftOf = (c: ContactConsent): Draft => ({ status: c.status, doNotContact: c.do_not_contact, source: c.source ?? '', evidence: c.evidence ?? '',
  marketing: c.marketing_status, marketingSource: c.marketing_source ?? '', marketingEvidence: c.marketing_evidence ?? '' });

export function ContactPermission({ leadId, consent, locale, api, onSaved }: { leadId: string; consent: ContactConsent; locale: Locale; api: Api; onSaved: () => Promise<void> }) {
  const t = labels[locale]; const saved = draftOf(consent);
  const [editing, setEditing] = useState(false); const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { setEditing(false); setDraft(draftOf(consent)); setError(''); }, [leadId, consent.version]);
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  // A new answer needs its own evidence, so the recorded one is never offered again. Going back restores it.
  const answer = (change: { status?: Permission; doNotContact?: boolean }) => setDraft((current) => { const next = { ...current, ...change };
    const back = next.status === saved.status && next.doNotContact === saved.doNotContact; const first = current.status === saved.status && current.doNotContact === saved.doNotContact;
    return back ? { ...next, source: saved.source, evidence: saved.evidence } : first ? { ...next, source: '', evidence: '' } : next; });
  const answerMarketing = (marketing: Permission) => setDraft((current) => marketing === saved.marketing
    ? { ...current, marketing, marketingSource: saved.marketingSource, marketingEvidence: saved.marketingEvidence }
    : { ...current, marketing, ...(current.marketing === saved.marketing ? { marketingSource: '', marketingEvidence: '' } : {}) });
  // What the platform recorded by itself is not corrected by hand; only a new answer replaces it.
  const correctable = (value: Permission, source: string) => !consent.restrict_only && value !== 'UNKNOWN' && !(source in sources);
  const replyChanged = draft.status !== saved.status || draft.doNotContact !== saved.doNotContact;
  const marketingChanged = draft.marketing !== saved.marketing;
  const lifts = (saved.status === 'REVOKED' && draft.status !== 'REVOKED') || (saved.doNotContact && !draft.doNotContact)
    || (saved.marketing === 'REVOKED' && draft.marketing !== 'REVOKED');
  const options = (current: Permission) => (['UNKNOWN','GRANTED','REVOKED'] as const).filter((value) => !consent.restrict_only || value === current || value === 'REVOKED');
  async function save() {
    setBusy(true); setError('');
    try {
      const marketingTouched = marketingChanged || draft.marketingSource !== saved.marketingSource || draft.marketingEvidence !== saved.marketingEvidence;
      await api(`/api/leads/${leadId}/messaging-consent`, { method: 'PUT', body: JSON.stringify({ version: consent.version, status: draft.status,
        doNotContact: draft.doNotContact, source: draft.source.trim() || consent.source || 'NOT_RECORDED', evidence: draft.evidence.trim() || null,
        ...(marketingTouched ? { marketing: { status: draft.marketing, source: draft.marketingSource.trim(), evidence: draft.marketingEvidence.trim() || null } } : {}) }) });
      await onSaved(); setEditing(false);
    } catch (failure) { setError(failureText(failure, locale)); } finally { setBusy(false); }
  }
  const row = (name: string, value: Permission, source: string | null, evidence: string | null, hidden: boolean) => <div data-permission={value}><dt>{name}</dt>
    <dd><span><strong>{t[value]}</strong>{source && source !== 'NOT_RECORDED' && <> · <bdi>{sourceName(source, locale)}</bdi></>}</span>
      {evidence && <blockquote dir="auto">{evidence}</blockquote>}{hidden && <small>{t.protected}</small>}</dd></div>;
  const field = (key: 'source'|'evidence'|'marketingSource'|'marketingEvidence', required: boolean, max: number) => <label>{t[key]}
    <input required={required} minLength={3} maxLength={max} value={draft[key]} onChange={(event) => set({ [key]: event.target.value })} /></label>;
  return <section className="panel contact-permission" aria-label={t.title}><h4>{t.title}</h4>
    <dl className="permission-list">
      {row(t.reply, consent.status, consent.source, consent.evidence, consent.evidence_protected)}
      {row(t.marketing, consent.marketing_status, consent.marketing_source, consent.marketing_evidence, consent.marketing_evidence_protected)}
    </dl>
    {consent.do_not_contact && <p role="status"><strong>{t.dnc}</strong></p>}
    {consent.marketing_stopped_at_provider && <p role="status">{t.provider}</p>}
    <p className="muted">{t.updated}: {consent.updated_at ? <time dateTime={consent.updated_at}>{new Date(consent.updated_at).toLocaleString(locale)}</time> : t.never}</p>
    {consent.held.length > 0 && <details><summary>{t.held} ({consent.held.length})</summary><p>{t.heldWhy}</p><ul>{consent.held.map((item, index) =>
      <li key={index}>{item.scope === 'REPLY' ? t.reply : t.marketing} · <bdi>{sourceName(item.source, locale)}</bdi> · {new Date(item.given_at).toLocaleString(locale)}<blockquote dir="auto">{item.evidence}</blockquote></li>)}</ul></details>}
    {error && <p role="alert" className="error">{error}</p>}
    {!consent.editable ? <p>{consent.unavailable_reason === 'CONTACT_REQUIRED' ? t.contact : t.agent}</p>
      : !editing ? <><button type="button" className="secondary" onClick={() => { setDraft(draftOf(consent)); setEditing(true); }}>{t.edit}</button></>
      : <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {consent.restrict_only && <p>{t.restrict}</p>}
        <label>{t.reply}<select value={draft.status} onChange={(event) => answer({ status: event.target.value as Permission })}>
          {options(saved.status).map((value) => <option key={value} value={value}>{t[value]}</option>)}</select></label>
        <label className="check-row"><input type="checkbox" checked={draft.doNotContact} disabled={consent.restrict_only && saved.doNotContact}
          onChange={(event) => answer({ doNotContact: event.target.checked })} />{t.dnc}</label>
        {(replyChanged || correctable(saved.status, saved.source)) && <>{field('source', replyChanged, 100)}{field('evidence', draft.status === 'GRANTED' || (replyChanged && consent.restrict_only), 2000)}</>}
        <label>{t.marketing}<select value={draft.marketing} onChange={(event) => answerMarketing(event.target.value as Permission)}>
          {options(saved.marketing).map((value) => <option key={value} value={value}>{t[value]}</option>)}</select></label>
        {(marketingChanged || correctable(saved.marketing, saved.marketingSource)) && <>{field('marketingSource', true, 100)}
          {field('marketingEvidence', draft.marketing === 'GRANTED' || consent.restrict_only, 2000)}</>}
        {lifts && <p>{t.lift}</p>}
        <div className="actions"><button disabled={busy}>{t.save}</button><button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>{t.cancel}</button></div>
      </form>}
  </section>;
}
