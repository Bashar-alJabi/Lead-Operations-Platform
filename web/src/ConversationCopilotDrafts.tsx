import { useEffect, useRef, useState } from 'react';

type Locale = 'ar' | 'en' | 'fr';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type DraftKind = 'NEXT_QUESTION' | 'FOLLOW_UP' | 'SUGGEST_REPLY';
type Draft = { kind: DraftKind; text: string | null; questionId?: string | null; qualificationVersion?: number | null;
  knowledgeVersion?: number | null; sourceMessageId?: string | null; faqPosition?: number | null };

const labels = {
  en: { title: 'Copilot drafts', question: 'Suggest the next question', followUp: 'Draft a follow-up', use: 'Use in message editor',
    reply: 'Suggest reply', published: 'Published knowledge version', noMatch: 'No unambiguous approved answer matches the latest question.',
    empty: 'No unanswered qualification question is available to you.', review: 'Review and edit the draft before sending.',
    occupied: 'Finish or clear the existing text to use this draft.', changed: 'The draft changed. Review the current version before using it.',
    failed: 'Could not prepare a draft. Refresh the conversation and try again.', loading: 'Preparing draft' },
  ar: { title: 'مسودات Copilot', question: 'اقترح السؤال التالي', followUp: 'أنشئ مسودة متابعة', use: 'استخدمها في محرّر الرسالة',
    reply: 'اقترح ردًا', published: 'نسخة المعرفة المنشورة', noMatch: 'لا توجد إجابة معتمدة تطابق السؤال الأخير بوضوح.',
    empty: 'لا يوجد سؤال تأهيل متاح لك ينتظر إجابة.', review: 'راجع المسودة وعدّلها قبل الإرسال.',
    occupied: 'أنهِ النص الحالي أو امسحه لاستخدام المسودة.', changed: 'تغيّرت المسودة. راجع النسخة الحالية قبل استخدامها.',
    failed: 'تعذّر تجهيز المسودة. حدّث المحادثة وأعد المحاولة.', loading: 'جارٍ إعداد المسودة' },
  fr: { title: 'Brouillons Copilot', question: 'Suggérer la prochaine question', followUp: 'Préparer une relance', use: 'Utiliser dans l’éditeur du message',
    reply: 'Suggérer une réponse', published: 'Version des connaissances publiées', noMatch: 'Aucune réponse approuvée ne correspond clairement à la dernière question.',
    empty: 'Aucune question de qualification sans réponse ne vous est accessible.', review: 'Relisez et modifiez le brouillon avant l’envoi.',
    occupied: 'Terminez ou effacez le texte actuel pour utiliser ce brouillon.', changed: 'Le brouillon a changé. Relisez la version actuelle avant de l’utiliser.',
    failed: 'Impossible de préparer le brouillon. Actualisez la conversation et réessayez.', loading: 'Préparation du brouillon' },
};

export function ConversationCopilotDrafts({ conversationId, conversationVersion, locale, api, canApply, onApply }: {
  conversationId: string; conversationVersion: number; locale: Locale; api: Api; canApply: boolean; onApply: (text: string) => void;
}) {
  const t = labels[locale];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<'changed' | 'failed' | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    setDraft(null);
    setFeedback(null);
    setBusy(false);
    return () => pending.current?.abort();
  }, [conversationId, conversationVersion, locale]);

  async function prepare(kind: DraftKind, previous?: Draft) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await api<Draft>(`/api/conversations/${conversationId}/copilot-drafts`, {
        method: 'POST', body: JSON.stringify({ kind, language: locale }), signal: request.signal,
      });
      if (request.signal.aborted) return;
      setDraft(result);
      if (previous && (result.text !== previous.text || result.questionId !== previous.questionId
        || result.qualificationVersion !== previous.qualificationVersion || result.knowledgeVersion !== previous.knowledgeVersion
        || result.sourceMessageId !== previous.sourceMessageId || result.faqPosition !== previous.faqPosition)) {
        setFeedback('changed');
      } else if (previous && result.text) {
        onApply(result.text);
        setDraft(null);
      }
    } catch {
      if (!request.signal.aborted) {
        setDraft(null);
        setFeedback('failed');
      }
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <section className="panel" data-copilot-drafts>
    <h4>{t.title}</h4>
    <div className="actions">
      <button className="secondary" disabled={busy} onClick={() => void prepare('SUGGEST_REPLY')}>{t.reply}</button>
      <button className="secondary" disabled={busy} onClick={() => void prepare('NEXT_QUESTION')}>{t.question}</button>
      <button className="secondary" disabled={busy} onClick={() => void prepare('FOLLOW_UP')}>{t.followUp}</button>
    </div>
    {busy && <p role="status">{t.loading}</p>}
    {feedback && <p role="alert">{t[feedback]}</p>}
    {draft && (draft.text ? <div data-copilot-draft-result>
      <p dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{draft.text}</p>
      {draft.knowledgeVersion && <p>{t.published} · {draft.knowledgeVersion}</p>}
      <p>{t.review}</p>
      {!canApply && <p>{t.occupied}</p>}
      <button className="secondary" disabled={busy || !canApply} onClick={() => void prepare(draft.kind, draft)}>{t.use}</button>
    </div> : <p>{draft.kind === 'SUGGEST_REPLY' ? t.noMatch : t.empty}</p>)}
  </section>;
}

const rewriteLabels={
  en:{generate:'Rewrite draft',use:'Use rewritten draft',changed:'The message changed since this rewrite was requested.',failed:'Rewrite unavailable. Your draft is still in the editor.'},
  ar:{generate:'أعد صياغة المسودة',use:'استخدم الصياغة الجديدة',changed:'تغيّرت الرسالة منذ طلب إعادة الصياغة.',failed:'تعذّرت إعادة الصياغة. المسودة ما زالت في المحرّر.'},
  fr:{generate:'Reformuler le brouillon',use:'Utiliser le brouillon reformulé',changed:'Le message a changé depuis la demande.',failed:'Reformulation indisponible. Votre brouillon reste dans l’éditeur.'},
} as const;

export function ConversationCopilotRewrite({conversationId,conversationVersion,draft,locale,api,disabled,onApply}:{
  conversationId:string;conversationVersion:number;draft:string;locale:Locale;api:Api;disabled:boolean;
  onApply:(original:string,rewritten:string)=>void;
}) {
  const t=rewriteLabels[locale];
  const [result,setResult]=useState<{original:string;text:string}|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    setResult(null);setFailed(false);setBusy(false);
    return ()=>pending.current?.abort();
  },[conversationId,conversationVersion]);

  async function rewrite() {
    const request=new AbortController();pending.current=request;
    setBusy(true);setFailed(false);setResult(null);
    try {
      const result=await api<{text:string}>(`/api/conversations/${conversationId}/copilot-rewrite`,{
        method:'POST',body:JSON.stringify({draft}),signal:request.signal,
      });
      if (!request.signal.aborted) setResult({original:draft,text:result.text});
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <div data-copilot-rewrite>
    <button type="button" className="secondary" disabled={disabled||busy||!draft.trim()||draft.length>2000} onClick={()=>void rewrite()}>{t.generate}</button>
    {busy && <p role="status">{labels[locale].loading}</p>}
    {failed && <p role="alert">{t.failed}</p>}
    {result && <div data-copilot-rewrite-result>
      <p dir="auto" style={{whiteSpace:'pre-wrap'}}>{result.text}</p>
      {result.original!==draft && <p role="status">{t.changed}</p>}
      <button type="button" className="secondary" disabled={disabled||result.original!==draft} onClick={()=>{
        onApply(result.original,result.text);setResult(null);
      }}>{t.use}</button>
    </div>}
  </div>;
}
