import { stateText } from './state-text.js';
import { useEffect, useState } from 'react';
import { MessageAttachment, type Attachment } from './MessageAttachment';
import { MessageSourceReference, type SourceReference } from './MessageSourceReference';
import { ApiError } from './api';
import { reasonKnown, reasonText } from './reason-text';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Row = { id: string; event_kind: string; sender_id: string | null; failure_code: string | null;
  participant_last4: string | null; received_at: string };
type LeadTarget = { id: string; branchName: string; campaignName: string; contactName: string };
type Targets = { leads: LeadTarget[]; endedLeads: (LeadTarget & { lifecycle: string })[];
  conversations: { id: string; leadId: string; state: string;contactName:string|null;campaignName:string;branchName:string }[] };
type Detail = Targets & { event: { id: string; eventKind: string; state: string; failureCode: string | null;
  participantLast4: string | null; phoneRequired: boolean; messageType: string | null; body: string | null; attachment: Attachment | null; receivedAt: string;
  sourceReference:SourceReference|null;sourceReferenceInvalid:boolean } };
const labels = {
  ar: { title: 'مراجعة الرسائل الواردة', guide: 'الرسالة التي لا يمكن ربطها يقيناً تبقى محفوظة هنا. تحقق من العميل والحملة، ثم اختر ملف العميل أو محادثته. لا يُرسل هذا الإجراء ردًا تلقائيًا.',
    none: 'لا رسائل تحتاج مراجعة', more: 'المزيد', detail: 'تفاصيل', close: 'إغلاق',
    target: 'الربط مع', choose: 'اختر الهدف', conversation: 'محادثة', lead: 'Lead',contact:'جهة الاتصال',campaign:'الحملة',branch:'الفرع',
    resolve: 'حسم الربط', ended: { CLOSED: 'عميل مغلق', ARCHIVED: 'عميل مؤرشف' }, reopen: 'إعادة الفتح والربط',
    reopenHelp: 'هذا العميل منتهٍ. سيُعاد فتحه وتُربط الرسالة بمحادثته في خطوة واحدة، ولا يُرسل أي رد تلقائي.', settingHelp: 'لتُحسم عودة العملاء المغلقين تلقائيًا في المرات القادمة، يضبط المدير «سياسة العميل العائد» في إعدادات الحملة، ضمن سلوك المساعد في الحملة.', reason: 'سبب التجاهل', ignore: 'تجاهل مع حفظ الحدث', refresh: 'تحديث',
    unsupported: 'هذا النوع غير مدعوم للإلحاق التلقائي حالياً.', noPhone: 'بلا رقم', unreadable: 'إشعار غير مقروء',
    unreadableHelp: 'لا يمكن ربط هذا الإشعار بعميل. راجع WhatsApp إذا لزم، ثم أغلقه مع ذكر السبب.',
    phone: 'رقم العميل بالصيغة الدولية', phoneHelp: 'اطلب الرقم من العميل أو تحقق منه في WhatsApp. لا تخمّن: سيُستخدم هذا الربط لرسائله القادمة.',
    phoneReason: 'كيف تأكدت من الرقم؟', find: 'ابحث عن العميل', noMatch: 'لا عميل محتمل أو محادثة في نطاقك لهذا الرقم.', },
  fr: { title: 'Révision des messages entrants', guide: 'Les messages sans correspondance certaine restent ici. Choisissez explicitement un lead ou une conversation après vérification ; aucune réponse automatique n’est envoyée.',
    none: 'Aucun message à revoir', more: 'Plus', detail: 'Détails', close: 'Fermer',
    target: 'Associer à', choose: 'Choisir', conversation: 'Conversation', lead: 'Lead',contact:'Contact',campaign:'Campagne',branch:'Agence',
    resolve: 'Résoudre', ended: { CLOSED: 'Prospect clôturé', ARCHIVED: 'Prospect archivé' }, reopen: 'Rouvrir et associer',
    reopenHelp: 'Ce prospect est terminé. Il sera rouvert et le message rejoindra sa conversation en une seule étape, sans réponse automatique.', settingHelp: 'Pour que le retour des prospects clôturés soit traité automatiquement, le responsable règle « Politique de retour du Contact » dans la campagne, sous Comportement IA de campagne.', reason: 'Motif d’ignorance', ignore: 'Ignorer en conservant l’événement', refresh: 'Actualiser',
    unsupported: 'Ce type ne peut pas encore être joint automatiquement.', noPhone: 'sans numéro', unreadable: 'Avis illisible',
    unreadableHelp: 'Cet avis ne peut être associé à un client. Consultez WhatsApp si nécessaire, puis clôturez-le avec un motif.',
    phone: 'Numéro du client au format international', phoneHelp: 'Demandez le numéro au client ou vérifiez-le dans WhatsApp. Ne devinez pas : ce lien servira pour ses prochains messages.',
    phoneReason: 'Comment avez-vous confirmé le numéro ?', find: 'Rechercher le client', noMatch: 'Aucun prospect ni conversation de votre périmètre pour ce numéro.', },
  en: { title: 'Inbound review', guide: 'Messages without a certain match remain here. Explicitly choose a lead or conversation after checking the customer and campaign; this action sends no automatic reply.',
    none: 'No messages need review', more: 'More', detail: 'Details', close: 'Close',
    target: 'Attach to', choose: 'Choose a target', conversation: 'Conversation', lead: 'Lead',contact:'Contact',campaign:'Campaign',branch:'Branch',
    resolve: 'Resolve', ended: { CLOSED: 'Closed lead', ARCHIVED: 'Archived lead' }, reopen: 'Reopen and attach',
    reopenHelp: 'This lead has ended. It is reopened and the message joins its conversation in one step; no automatic reply is sent.', settingHelp: 'To have returning closed leads handled automatically next time, a manager sets the “Returning-contact policy” in the campaign, under Campaign AI behavior.', reason: 'Reason to ignore', ignore: 'Ignore and retain event', refresh: 'Refresh',
    unsupported: 'This message type cannot yet be attached automatically.', noPhone: 'no number', unreadable: 'Unreadable notice',
    unreadableHelp: 'This notice cannot be attached to a customer. Check WhatsApp if needed, then close it with a reason.',
    phone: 'Customer number in international format', phoneHelp: 'Ask the customer for the number or check it in WhatsApp. Do not guess: this link is used for their next messages.',
    phoneReason: 'How did you confirm the number?', find: 'Find the customer', noMatch: 'No lead or conversation in your scope for this number.', },
} as const;

export function MessagingInboundReview({ connectionId, locale, api, initialEventId }: {
  connectionId: string; locale: 'ar'|'fr'|'en'; api: Api; initialEventId?: string;
}) {
  const t = labels[locale];
  const [items, setItems] = useState<Row[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [phone, setPhone] = useState(''); const [phoneReason, setPhoneReason] = useState('');
  const [found, setFound] = useState<(Targets & { phone: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [targetKind,targetId]=target.split(':');
  const needsPhone = !!detail?.event.phoneRequired;
  const options: Targets | null = needsPhone ? found : detail;
  const selectedTarget=targetKind==='lead' ? options?.leads.find((lead)=>lead.id===targetId)
    : targetKind==='ended' ? options?.endedLeads.find((lead)=>lead.id===targetId)
    : options?.conversations.find((cv)=>cv.id===targetId);
  const internationalPhone = phone.replace(/[\s().-]/g, '').replace(/^00/, '+');
  async function load(next?: string) {
    const page = await api<{ items: Row[]; nextBefore: string | null }>(
      `/api/messaging/connections/${connectionId}/inbound-review${next ? '?before=' + encodeURIComponent(next) : ''}`);
    setItems((old) => next ? [...old, ...page.items] : page.items); setBefore(page.nextBefore);
  }
  async function open(id: string) {
    const value = await api<Detail>(`/api/messaging/connections/${connectionId}/inbound-review/${id}`);
    setDetail(value); setTarget(''); setReason(''); setError(''); setPhone(''); setPhoneReason(''); setFound(null);
  }
  async function findCustomer() {
    if (!detail) return;
    setBusy(true); setError(''); setTarget(''); setFound(null);
    try {
      const value = await api<Targets>(`/api/messaging/connections/${connectionId}/inbound-review/${detail.event.id}/candidates`,
        { method: 'POST', body: JSON.stringify({ phone: internationalPhone }) });
      setFound({ ...value, phone: internationalPhone });
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  useEffect(() => {
    let active=true;
    setItems([]); setDetail(null); setBefore(null); setError('');
    if(initialEventId){
      void api<Detail>(`/api/messaging/connections/${connectionId}/inbound-review/${initialEventId}`)
        .then(value=>{if(active)setDetail(value);})
        .catch(failure=>{if(active)setError(String(failure));});
    }else void load().catch((failure) => {if(active)setError(String(failure));});
    return()=>{active=false;};
  }, [connectionId,initialEventId]);
  async function resolve() {
    if (!detail || !target) return;
    setBusy(true); setError('');
    try {
      const [kind, id] = target.split(':');
      await api(`/api/messaging/connections/${connectionId}/inbound-review/${detail.event.id}/resolve`, {
        method: 'POST', body: JSON.stringify({ ...(kind === 'conversation' ? { conversationId: id } : { leadId: id, ...(kind === 'ended' ? { reopen: true } : {}) }),
          ...(needsPhone && found ? { participant: { phone: found.phone, reason: phoneReason.trim() } } : {}) }),
      });
      setDetail(null); await load();
    } catch (failure) { setError(failure instanceof ApiError && reasonKnown(failure.code) ? reasonText(failure.code, locale) : String(failure)); }
    finally { setBusy(false); }
  }
  async function ignore() {
    if (!detail || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      await api(`/api/messaging/connections/${connectionId}/inbound-review/${detail.event.id}/ignore`, {
        method: 'POST', body: JSON.stringify({ reason: reason.trim() }),
      });
      setDetail(null); await load();
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  return <section className="panel inbound-review"><h4>{t.title}</h4><p>{t.guide}</p>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="secondary" onClick={() => void load().catch((failure) => setError(String(failure)))}>{t.refresh}</button>
    {!items.length && <p>{t.none}</p>}
    {items.length > 0 && <ul>{items.map((item) => <li key={item.id}>
      {new Date(item.received_at).toLocaleString(locale)} · {item.event_kind === 'UNRECOGNIZED' ? t.unreadable
        : item.participant_last4 ? <bdi>…{item.participant_last4}</bdi> : t.noPhone}
      {item.failure_code && <> · {reasonText(item.failure_code, locale)}</>}
      <button className="link" onClick={() => void open(item.id).catch((failure) => setError(String(failure)))}>{t.detail}</button>
    </li>)}</ul>}
    {before && <button className="secondary" onClick={() => void load(before).catch((failure) => setError(String(failure)))}>{t.more}</button>}
    {detail && <div className="panel"><h4>{t.detail} · {detail.event.eventKind === 'UNRECOGNIZED' ? t.unreadable
      : detail.event.participantLast4 ? <bdi>…{detail.event.participantLast4}</bdi> : t.noPhone}</h4>
      {detail.event.failureCode && <p>{reasonText(detail.event.failureCode, locale)}</p>}
      {detail.event.body && <p className="message-body">{detail.event.body}</p>}
      <MessageSourceReference reference={detail.event.sourceReference} invalid={detail.event.sourceReferenceInvalid} locale={locale} />
      {detail.event.attachment && <MessageAttachment key={`${detail.event.attachment.id}:${detail.event.attachment.version}`}
        attachment={detail.event.attachment} locale={locale} canRetry api={api} />}
      {detail.event.eventKind === 'UNRECOGNIZED' ? <p>{t.unreadableHelp}</p> : <>
      {!detail.event.body && !detail.event.attachment && <p>{t.unsupported}</p>}
      {needsPhone && <div className="inbound-phone"><p>{t.phoneHelp}</p>
        <label>{t.phone}<input dir="ltr" inputMode="tel" autoComplete="off" maxLength={24} value={phone} placeholder="+33 6 12 34 56 78"
          onChange={(event) => { setPhone(event.target.value); setFound(null); setTarget(''); }} /></label>
        <button type="button" className="secondary" disabled={busy || !/^\+[1-9]\d{7,14}$/.test(internationalPhone)} onClick={() => void findCustomer()}>{t.find}</button>
        {found && !found.leads.length && !found.conversations.length && !found.endedLeads.length && <p role="status">{t.noMatch}</p>}
        <label>{t.phoneReason}<input value={phoneReason} minLength={3} maxLength={500} onChange={(event) => setPhoneReason(event.target.value)} /></label></div>}
      <label>{t.target}<select aria-label={t.target} value={target} disabled={!options} onChange={(event) => setTarget(event.target.value)}>
        <option value="">{t.choose}</option>
        {options?.conversations.map((cv) => <option key={cv.id} value={`conversation:${cv.id}`}>
          {t.conversation} · {cv.contactName} · {cv.campaignName} · {cv.id} · {stateText(cv.state,locale)}</option>)}
        {options?.leads.map((lead) => <option key={lead.id} value={`lead:${lead.id}`}>
          {t.lead} · {lead.contactName} · {lead.campaignName} · {lead.branchName}</option>)}
        {options?.endedLeads.map((lead) => <option key={lead.id} value={`ended:${lead.id}`}>
          {t.ended[lead.lifecycle === 'ARCHIVED' ? 'ARCHIVED' : 'CLOSED']} · {lead.contactName} · {lead.campaignName} · {lead.branchName}</option>)}
      </select></label>
      {selectedTarget && <dl className="inbound-target-summary">
        <div><dt>{t.contact}</dt><dd>{selectedTarget.contactName || '—'}</dd></div>
        <div><dt>{t.campaign}</dt><dd>{selectedTarget.campaignName}</dd></div>
        <div><dt>{t.branch}</dt><dd>{selectedTarget.branchName}</dd></div>
        <div><dt>{targetKind==='conversation' ? t.conversation : t.lead}</dt><dd><bdi>{targetId}</bdi></dd></div>
      </dl>}
      {targetKind === 'ended' && <><p>{t.reopenHelp}</p><p className="muted" data-returning-setting>{t.settingHelp}</p></>}
      <div className="actions"><button disabled={busy || !target || (needsPhone && phoneReason.trim().length < 3) || detail.event.sourceReferenceInvalid || (!detail.event.body && !detail.event.attachment)} onClick={() => void resolve()}>{targetKind === 'ended' ? t.reopen : t.resolve}</button>
        <button className="secondary" onClick={() => setDetail(null)}>{t.close}</button></div></>}
      <label>{t.reason}<input value={reason} minLength={3} maxLength={500}
        onChange={(event) => setReason(event.target.value)} /></label>
      <button className="secondary" disabled={busy || reason.trim().length < 3}
        onClick={() => void ignore()}>{t.ignore}</button>
    </div>}
  </section>;
}
