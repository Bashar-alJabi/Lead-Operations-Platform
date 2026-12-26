import { stateText } from './state-text.js';
import { useEffect, useRef, useState } from 'react';
import { FieldInput, type FieldRow } from './LeadFields.js';
import {ApiError} from './api.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Question = { id: string; prompt: string; required: boolean; value: unknown; source: string | null; editable: boolean;
  answerVersion: number; fieldValueVersion: number | null; field: FieldRow | null };
type State = { definitionVersion: number; enabled: boolean; questions: Question[]; blockers: string[];
  result: { complete: boolean; missingQuestionIds: string[]; handoff: boolean } | null };
type History = { version: number; value: unknown; source: string; definitionVersion: number; createdAt: string };
type FormAnswer = { value: unknown; createdAt: string };
const labels = {
  en: { yes: 'Yes', no: 'No', title: 'Lead qualification', reload: 'Reload collected answers', save: 'Save collected answer', history: 'Collected answer history', more: 'More collected history',
    disabled: 'Qualification is disabled for this campaign.', required: 'Required', source: 'Source', form: 'Submitted form', complete: 'Qualification complete', incomplete: 'Qualification incomplete',
    handoff: 'Campaign handoff criteria met', pending: 'Required answers missing', restricted: 'Result unavailable with the current field permissions or configuration.', version: 'Definition version',
    info: 'Completion follows current campaign rules. Saving an answer does not send a message or transfer conversation control.' },
  ar: { yes: 'نعم', no: 'لا', title: 'تأهيل العميل المحتمل', reload: 'تحديث الإجابات المحفوظة', save: 'حفظ الإجابة المجمعة', history: 'تاريخ الإجابة المجمعة', more: 'المزيد من تاريخ الإجابات',
    disabled: 'التأهيل معطل لهذه الحملة.', required: 'مطلوب', source: 'المصدر', form: 'النموذج المرسل', complete: 'التأهيل مكتمل', incomplete: 'التأهيل غير مكتمل',
    handoff: 'تحققت شروط التحويل إلى موظف في الحملة', pending: 'إجابات مطلوبة ناقصة', restricted: 'النتيجة غير متاحة حسب صلاحيات الحقول أو الإعدادات الحالية.', version: 'نسخة التعريف',
    info: 'تُحسب النتيجة وفق قواعد الحملة الحالية. حفظ الإجابة لا يرسل رسالة ولا ينقل التحكم بالمحادثة.' },
  fr: { yes: 'Oui', no: 'Non', title: 'Qualification du Lead', reload: 'Actualiser les réponses collectées', save: 'Enregistrer la réponse collectée', history: 'Historique de réponse collectée', more: 'Plus de réponses historiques',
    disabled: 'La qualification est désactivée pour cette campagne.', required: 'Obligatoire', source: 'Source', form: 'Formulaire soumis', complete: 'Qualification terminée', incomplete: 'Qualification incomplète',
    handoff: 'Critères de transfert humain remplis', pending: 'Réponses obligatoires manquantes', restricted: 'Résultat indisponible avec les droits ou la configuration actuels.', version: 'Version de définition',
    info: 'Le résultat suit les règles actuelles de la campagne. Enregistrer une réponse n’envoie aucun message et ne transfère pas le contrôle.' },
} as const;
const format = (value: unknown) => value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

export function LeadQualification({ leadId, locale, api, onChanged }: { leadId: string; locale: 'ar' | 'en' | 'fr'; api: Api; onChanged: () => void }) {
  const t = labels[locale], [state, setState] = useState<State | null>(null), [drafts, setDrafts] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [failures, setFailures] = useState<Record<string,string>>({});
  const [history, setHistory] = useState<{ id: string; prompt: string; items: History[]; form: FormAnswer | null; next: number | null } | null>(null);
  const requests = useRef(new Map<string, { serialized: string; requestId: string }>());
  const lifecycle=useRef(0);
  async function reload(preserve?:Record<string,unknown>) {
    try {
      const data = await api<State>(`/api/leads/${leadId}/qualification`);
      setState(data); setDrafts(Object.fromEntries(data.questions.map(q => [q.id,
        preserve&&Object.hasOwn(preserve,q.id)?preserve[q.id]:q.value])));
    } catch (failure) { if(!preserve){setState(null);setHistory(null);} throw failure; }
  }
  useEffect(() => { void reload().catch(failure => setError(String(failure)));return ()=>{lifecycle.current++;}; }, [leadId]);
  const changed=state?.questions.filter(q=>q.editable&&JSON.stringify(drafts[q.id]??null)!==JSON.stringify(q.value??null))??[];
  async function save() {
    if (!state) return; setBusy(true); setError('');
    const revision=lifecycle.current;
    const unsaved:Record<string,unknown>={};
    const errors:Record<string,string>={};
    let updated=false;
    let limited:ApiError|undefined;
    try {
      for(const q of changed) {
        if(revision!==lifecycle.current)return;
        if(limited){unsaved[q.id]=drafts[q.id];continue;}
        try {
          const raw = drafts[q.id] ?? null;
          const value=q.field?.field_type==='DATETIME'&&typeof raw==='string'?new Date(raw).toISOString():raw;
          const body={definitionVersion:state.definitionVersion,answerVersion:q.answerVersion,fieldValueVersion:q.fieldValueVersion,value};
          const serialized=JSON.stringify(body);
          let attempt=requests.current.get(q.id);
          if(!attempt||attempt.serialized!==serialized){
            attempt={serialized,requestId:crypto.randomUUID()};
            requests.current.set(q.id,attempt);
          }
          await api(`/api/leads/${leadId}/qualification/answers/${q.id}`, {method:'PUT',body:JSON.stringify({...body,requestId:attempt.requestId})});
          requests.current.delete(q.id);updated=true;
        }catch(failure){
          unsaved[q.id]=drafts[q.id];errors[q.id]=String(failure);
          if(failure instanceof ApiError&&failure.status===429)limited=failure;
        }
      }
      setFailures(errors);
      if(limited)setError(limited.message);
      else if(updated&&revision===lifecycle.current){await reload(unsaved);setHistory(null);onChanged();}
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function showHistory(q: { id: string; prompt: string }, before?: number) {
    setBusy(true); setError('');
    try {
      const data = await api<{ items: History[]; nextVersion: number | null; formAnswer: FormAnswer | null }>(`/api/leads/${leadId}/qualification/answers/${q.id}/history${before ? '?before=' + before : ''}`);
      setHistory({ ...q, items: before && history?.id === q.id ? [...history.items, ...data.items] : data.items, form: data.formAnswer, next: data.nextVersion });
    } catch (failure) { setHistory(null); setError(String(failure)); } finally { setBusy(false); }
  }
  const missing=new Set(state?.result?.missingQuestionIds);
  const required=state?.questions.filter(q=>q.required).length??0;
  const saveChanges={ar:'حفظ إجابات التأهيل',en:'Save qualification answers',fr:'Enregistrer les réponses de qualification'}[locale];
  return <section className="panel lead-fields" data-lead-qualification><h3>{t.title}</h3>
    <button className="link" disabled={busy||changed.length>0} onClick={() => { setBusy(true); setError(''); setHistory(null); void reload().catch(f => setError(String(f))).finally(() => setBusy(false)); }}>{t.reload}</button>
    {error && <div role="alert" className="error">{error}</div>}
    {state && <><small>{t.version}: {state.definitionVersion}</small>{!state.enabled && <p>{t.disabled}</p>}<>
      {!state.enabled && state.questions.length>0&&<h4>{{ar:'الإجابات المحفوظة',en:'Saved answers',fr:'Réponses enregistrées'}[locale]}</h4>}
      {state.enabled&&<><p>{t.info}</p><div data-qualification-result>{state.result ? <><strong>{state.result.complete ? t.complete : t.incomplete}</strong>
        {required>0&&<progress aria-label={t.pending} max={required} value={Math.max(0,required-missing.size)}/>}
        <p>{t.pending}: {state.result.missingQuestionIds.length}</p>{state.result.handoff && <p>{t.handoff}</p>}</> : <p>{t.restricted}</p>}</div></>}
      {state.questions.map(q => <div className="lead-field" data-qualification-question={q.id} data-answer-missing={state.enabled&&missing.has(q.id)||undefined} key={q.id}>
        <label>{q.prompt}{state.enabled && q.required && <small>{t.required}</small>}{state.enabled&&q.editable ? q.field
          ? <FieldInput field={q.field} value={drafts[q.id]} ariaLabel={q.prompt} booleanLabels={t} onChange={value => setDrafts(d => ({ ...d, [q.id]: value }))} />
          : <textarea aria-label={q.prompt} maxLength={4000} value={drafts[q.id] == null ? '' : String(drafts[q.id])} onChange={e => setDrafts(d => ({ ...d, [q.id]: e.target.value || null }))} />
          : <strong>{format(q.value)}</strong>}</label><small>{t.source}: {q.source === 'FORM' ? t.form : stateText(q.source, locale)}</small>
        {failures[q.id]&&<p role="alert" className="error">{failures[q.id]} · {{ar:'المحفوظ حاليًا',en:'Currently saved',fr:'Valeur enregistrée'}[locale]} · {format(q.value)}</p>}
        <div className="actions"><button type="button" className="link" disabled={busy} onClick={() => void showHistory(q)}>{t.history}</button></div>
      </div>)}
      {state.enabled&&state.questions.some(q=>q.editable)&&<button type="button" disabled={busy||!changed.length} onClick={()=>void save()}>{saveChanges}</button>}
    </></>}
    {history && <div className="panel" data-qualification-history><h4>{t.history}: {history.prompt}</h4><ul className="timeline">{history.items.map(h => <li key={h.version}>
      <span>{format(h.value)}<small>{t.source}: {stateText(h.source, locale)} · {t.version}: {h.definitionVersion} · #{h.version}</small></span><time dir="auto">{new Date(h.createdAt).toLocaleString(locale)}</time>
    </li>)}{history.form && <li>
      <span>{format(history.form.value)}<small>{t.source}: {t.form}</small></span><time dir="auto">{new Date(history.form.createdAt).toLocaleString(locale)}</time>
    </li>}</ul>{history.next && <button disabled={busy} onClick={() => void showHistory(history, history.next!)}>{t.more}</button>}</div>}
  </section>;
}
