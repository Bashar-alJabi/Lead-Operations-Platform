import { evidenceText, stateText } from './state-text.js';
import { codeText } from './error-text.js';
import { AITransferStatus, type TransferStatus } from './AITransferStatus.js';
import { useEffect, useRef, useState } from 'react';
import { HandoffReception, type Reception } from './HandoffReception.js';
import { HandoffSLA } from './HandoffSLA.js';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type SummaryResult={id:string;state:string;error_code:string|null;stale:boolean;truncated:boolean;completed_at:string|null;
  result:{decision:string;answer:string}|null};
type Result = { items: { id: string; state: string; error_code: string | null; handoff_reason: string; created_at: string; qualification_action_id: string | null; knowledge_version: number; customer_question: string; reception_at_request:Reception|null }[];reception:Reception|null;
  nextCursor: string | null; current: { state: string; controller_type: string; campaign_name: string; source_kind: string; current_handoff_reason?:string|null };
  qualification: { questions: { id: string; prompt: string; value: unknown; source: string | null }[]; result: { missingQuestionIds: string[] } | null; blockers: string[] };
  automationSummaries?:SummaryResult[];
  automationClassifications?:{id:string;state:string;error_code:string|null;completed_at:string|null;label:string|null}[];
  package: { transfer?: TransferStatus; summaries: (SummaryResult & {knowledge_version:number})[]; awaitingCustomerMessage: { id: string; body: string; message_kind: string; created_at: string } | null;
    publication: { version: number; references: { id: string; text: string }[] } | null; refreshAvailable: boolean; suggestedNextAction: string } };
const labels = {
  en: { title: 'AI human handoff requests', read: 'Review handoff requests', more: 'Older handoff requests', empty: 'No AI human handoff requests.', current: 'Current conversation', question: 'Customer question at request', qualification: 'Current qualification', version: 'Published knowledge version', note: 'Use the conversation history and qualification panels to review the evidence. Taking over explicitly accepts human control. Lead ownership remains separate.', restricted: 'Some qualification items are unavailable or restricted.' },
  ar: { title: 'طلبات تسليم AI إلى موظف', read: 'مراجعة طلبات التسليم', more: 'طلبات تسليم أقدم', empty: 'لا توجد طلبات تسليم AI إلى موظف.', current: 'المحادثة الحالية', question: 'سؤال العميل عند الطلب', qualification: 'Qualification الحالية', version: 'إصدار المعرفة المنشورة', note: 'راجع الأدلة في سجل المحادثة ولوحة Qualification. تولّي المحادثة يقبل التحكم البشري صراحةً. ملكية Lead مستقلة عن التحكم.', restricted: 'بعض عناصر Qualification غير متاحة أو محجوبة بالصلاحيات.' },
  fr: { title: 'Demandes de transfert IA à un humain', read: 'Consulter les transferts', more: 'Transferts précédents', empty: 'Aucune demande de transfert IA.', current: 'Conversation actuelle', question: 'Question client au moment de la demande', qualification: 'Qualification actuelle', version: 'Version publiée', note: 'Consultez l’historique et la qualification pour vérifier les preuves. Prendre la conversation accepte explicitement le contrôle humain. La propriété du Lead reste distincte.', restricted: 'Certains éléments de qualification sont indisponibles ou restreints.' },
};
const packageLabels = {
  en: { title: 'Handoff review package', summary: 'AI evidence summary (latest five)', refresh: 'Refresh handoff summary', stale: 'Historical summary: current context has changed', truncated: 'Summary source is limited to the latest 20 excerpts; review full message history.', noSummary: 'No summary available. Human acceptance remains available independently.', attribution: 'Selected conversation excerpts retain speaker and delivery attribution. Customer payment claims are unverified.', awaiting: 'Latest customer message awaiting a sent reply', awaitingNote: 'Based on saved message and delivery history; this does not establish whether an earlier reply answered the question.', none: 'No customer message awaiting a sent reply.', missing: 'Missing qualification items', refs: 'Current published knowledge references', next: 'Suggested next action', accept: 'Review the evidence and explicitly accept Human control.', respond: 'Review the evidence and respond only as the current Human controller.', review: 'Review current conversation control.' },
  ar: { title: 'حزمة مراجعة التسليم', summary: 'ملخص أدلة AI (آخر خمسة)', refresh: 'تحديث ملخص التسليم', stale: 'ملخص تاريخي: تغيّر السياق الحالي', truncated: 'مصدر الملخص محدود بآخر20 مقتطفًا؛راجع سجل الرسائل الكامل.', noSummary: 'لا يوجد ملخص متاح. قبول التحكم البشري متاح بصورة مستقلة.', attribution: 'المقتطفات المختارة تحتفظ بنسبة الكلام للمتحدث وحالة التسليم. ادعاءات العميل بالدفع غير مؤكدة.', awaiting: 'آخر رسالة عميل تنتظر ردًا مرسلًا', awaitingNote: 'من سجل الرسائل والتسليم المحفوظ؛لا يثبت ذلك إن كان رد سابق قد أجاب السؤال.', none: 'لا توجد رسالة عميل تنتظر ردًا مرسلًا.', missing: 'عناصر Qualification الناقصة', refs: 'مراجع المعرفة المنشورة الحالية', next: 'الإجراء التالي المقترح', accept: 'راجع الأدلة ثم اقبل التحكم البشري صراحةً.', respond: 'راجع الأدلة ورد فقط بصفتك المتحكم البشري الحالي.', review: 'راجع التحكم الحالي بالمحادثة.' },
  fr: { title: 'Dossier de transfert', summary: 'Résumé des preuves IA (cinq derniers)', refresh: 'Actualiser le résumé de transfert', stale: 'Résumé historique : contexte actuel modifié', truncated: 'Source limitée aux 20 derniers extraits ; consultez tout l’historique.', noSummary: 'Aucun résumé disponible. L’acceptation humaine reste disponible indépendamment.', attribution: 'Les extraits conservent leur auteur et état de livraison. Les déclarations de paiement du client ne sont pas vérifiées.', awaiting: 'Dernier message client en attente d’une réponse envoyée', awaitingNote: 'Selon l’historique des messages et livraisons ; cela ne prouve pas qu’une réponse antérieure répondait à la question.', none: 'Aucun message client en attente d’une réponse envoyée.', missing: 'Éléments de qualification manquants', refs: 'Références publiées actuelles', next: 'Prochaine action suggérée', accept: 'Consultez les preuves puis acceptez explicitement le contrôle humain.', respond: 'Consultez les preuves et répondez uniquement en tant que contrôleur humain actuel.', review: 'Consultez le contrôle actuel.' },
};
const handoffOrigins:Record<string,Record<'ar'|'en'|'fr',string>>={
  AI_FOLLOWUP_EXHAUSTED:{ar:'اكتملت محاولات المتابعة دون رد',en:'Follow-up attempts ended without a reply',fr:'Les tentatives de suivi sont terminées sans réponse'},
  AUTOMATION_HANDOFF_REQUESTED:{ar:'طلبت قاعدة Automation تدخل موظف',en:'An automation rule requested a human handoff',fr:'Une règle d’automatisation a demandé un transfert humain'},
};
export function ConversationAIHandoffs({ conversationId, locale, api, revision }: { conversationId: string; locale: 'ar' | 'en' | 'fr'; api: Api; revision: string }) {
  const qualificationAction = { ar: 'إجراء Qualification المصدر', en: 'Source Qualification action', fr: 'Action de qualification source' }[locale];
  const automationTitle={ar:'ملخصات أُنشئت بواسطة Automation',en:'Automation summaries',fr:'Résumés générés par l’automatisation'}[locale];
  const classification={ar:{title:'اقتراحات التصنيف من Automation',empty:'الأدلة غير كافية لاقتراح تصنيف'},
    en:{title:'Automation classification suggestions',empty:'Insufficient evidence for a classification'},
    fr:{title:'Suggestions de classification automatisées',empty:'Éléments insuffisants pour proposer une catégorie'}}[locale];
  const t = labels[locale], p = packageLabels[locale], [value, setValue] = useState<Result | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), sequence = useRef(0);
  useEffect(() => { sequence.current++; setValue(null); setError(''); setBusy(false); return () => { sequence.current++; }; }, [conversationId, revision]);
  async function load(older = false) {
    const s = ++sequence.current, previous = older ? value : null; setBusy(true); setError(''); if (!older) setValue(null);
    try {
      const r = await api<Result>('/api/conversations/' + conversationId + '/ai-handoffs' + (previous?.nextCursor ? '?cursor=' + encodeURIComponent(previous.nextCursor) : ''));
      if (sequence.current === s) setValue({ ...r, items: [...new Map([...(previous?.items ?? []), ...r.items].map(e => [e.id, e])).values()] });
    } catch (e) { if (sequence.current === s) { setValue(null); setError((e as Error).message); } }
    finally { if (sequence.current === s) setBusy(false); }
  }
  async function refresh() {
    const s = ++sequence.current; setBusy(true); setError(''); setValue(null);
    try {
      await api('/api/conversations/' + conversationId + '/ai-handoff-summary', { method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID() }) });
      const r = await api<Result>('/api/conversations/' + conversationId + '/ai-handoffs');
      if (sequence.current === s) setValue(r);
    } catch (e) { if (sequence.current === s) { setValue(null); setError((e as Error).message); } }
    finally { if (sequence.current === s) setBusy(false); }
  }
  return <section className="panel" data-ai-handoffs><h4>{t.title}</h4><p>{t.note}</p><AITransferStatus locale={locale} transfer={value?.package.transfer}/><button disabled={busy} onClick={() => void load()}>{t.read}</button>
    <HandoffSLA id={conversationId} locale={locale} revision={revision} api={api}/>
    {error && <p role="alert">{error}</p>}{value && <><p>{t.current}: {stateText(value.current.state,locale)} · {stateText(value.current.controller_type,locale)}</p><p>{value.current.campaign_name} · {stateText(value.current.source_kind,locale)}</p>
      {value.current.current_handoff_reason && handoffOrigins[value.current.current_handoff_reason] &&
        <p>{handoffOrigins[value.current.current_handoff_reason]?.[locale]}</p>}
      {value.reception&&<HandoffReception value={value.reception} locale={locale}/>}{!value.items.length && !value.reception && <p>{t.empty}</p>}{value.items.map(e => <article key={e.id} data-ai-handoff-request><p dir="auto">{stateText(e.handoff_reason,locale)} · {stateText(e.state,locale)}</p><time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString(locale)}</time>
        {e.qualification_action_id && <p>{qualificationAction}: <span dir="ltr" style={{ overflowWrap: 'anywhere' }}>{e.qualification_action_id}</span></p>}
        {e.reception_at_request&&<HandoffReception value={e.reception_at_request} locale={locale} historical/>}
        {e.error_code && <p dir="auto" style={{ overflowWrap: 'anywhere' }}>{codeText(e.error_code,locale)}</p>}<p>{t.version}: {e.knowledge_version}</p><p>{t.question}: <span dir="auto" style={{ display: 'block', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.customer_question}</span></p></article>)}
      <div data-ai-handoff-package><h5>{p.title}</h5><p>{p.next}: {value.package.suggestedNextAction === 'REVIEW_AND_ACCEPT_HUMAN_CONTROL' ? p.accept : value.package.suggestedNextAction === 'REVIEW_AND_RESPOND_AS_CURRENT_CONTROLLER' ? p.respond : p.review}</p>
        <h5>{p.awaiting}</h5><p>{p.awaitingNote}</p>{value.package.awaitingCustomerMessage ? <p dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value.package.awaitingCustomerMessage.body || value.package.awaitingCustomerMessage.message_kind}</p> : <p>{p.none}</p>}
        <h5>{p.summary}</h5><p>{p.attribution}</p>{!value.package.summaries.length && <p>{p.noSummary}</p>}
        {value.package.summaries.map(s => <article key={s.id} data-ai-handoff-summary><p dir="auto" style={{ overflowWrap: 'anywhere' }}>{stateText(s.state,locale)} {codeText(s.error_code,locale)}</p>{s.completed_at && <time dateTime={s.completed_at}>{new Date(s.completed_at).toLocaleString(locale)}</time>}
          <p>{t.version}: {s.knowledge_version}</p>{s.stale && <p>{p.stale}</p>}{s.truncated && <p>{p.truncated}</p>}
          {s.result?.decision === 'ANSWER' ? <p dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{evidenceText(s.result.answer ?? '',locale)}</p> : s.result && <p>{p.noSummary}</p>}</article>)}
        {value.package.refreshAvailable && <button disabled={busy} onClick={() => void refresh()}>{p.refresh}</button>}
        {value.package.publication && <details><summary>{p.refs} · {value.package.publication.version}</summary>{value.package.publication.references.map(r => <p key={r.id} dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{evidenceText(r.text,locale)}</p>)}</details>}
      </div>
      {!!value.automationSummaries?.length && <section data-automation-conversation-summaries><h5>{automationTitle}</h5>
        <p>{p.attribution}</p>{value.automationSummaries.map(summary=><article key={summary.id}>
          <p dir="auto">{stateText(summary.state,locale)} {codeText(summary.error_code,locale)}</p>
          {summary.completed_at&&<time dateTime={summary.completed_at}>{new Date(summary.completed_at).toLocaleString(locale)}</time>}
          {summary.stale&&<p>{p.stale}</p>}{summary.truncated&&<p>{p.truncated}</p>}
          {summary.result?.decision==='ANSWER'&&<p dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{evidenceText(summary.result.answer ?? '',locale)}</p>}
        </article>)}
      </section>}
      {!!value.automationClassifications?.length && <section data-automation-classifications><h5>{classification.title}</h5>
        {value.automationClassifications.map(result=><article key={result.id}>
          <p dir="auto">{stateText(result.state,locale)} {codeText(result.error_code,locale)}</p>
          {result.state==='COMPLETED'&&<p dir="auto" style={{overflowWrap:'anywhere'}}>{result.label??classification.empty}</p>}
          {result.completed_at&&<time dateTime={result.completed_at}>{new Date(result.completed_at).toLocaleString(locale)}</time>}
        </article>)}
      </section>}
      <h5>{t.qualification}</h5>{value.qualification.blockers.length > 0 && <p>{t.restricted}</p>}{value.qualification.questions.map(q => <p key={q.id} style={{ overflowWrap: 'anywhere' }}>{q.prompt}: {q.value === null ? '—' : typeof q.value === 'string' ? q.value : JSON.stringify(q.value)} · {stateText(q.source,locale)}</p>)}
      {value.qualification.result && <div><h5>{p.missing}</h5>{value.qualification.result.missingQuestionIds.map(id => <p key={id}>{value.qualification.questions.find(q => q.id === id)?.prompt}</p>)}</div>}
      {value.nextCursor && <button disabled={busy} onClick={() => void load(true)}>{t.more}</button>}</>}
  </section>;
}
