import { stateText } from './state-text.js';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from './api.js';

export type FieldOption = { value: string; label: string; active: boolean };
export type FieldRow = { id: string; field_id?: string; key: string; label: string; field_type: string; value_mode: string;
  options: FieldOption[]; validation: { currency?: string }; value?: unknown; value_version?: number | null; editable?: boolean;
  definition_version?:number;binding_version?:number;
  required_stage?: string; show_in_details?: boolean; active?: boolean; binding_active?: boolean; definition_active?: boolean;
  editable_by_manager?: boolean };
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type HistoryItem = { id: number; old_value: unknown; new_value: unknown; source: string; created_at: string };

const labels = {
  ar: { title: 'حقول الحملة', save: 'حفظ القيمة', history: 'التاريخ', noData: 'لا توجد حقول لهذه الحملة.', empty: 'بدون قيمة', source: 'المصدر', old: 'القيمة السابقة', next: 'القيمة الجديدة', required: 'مطلوب عند', readOnly: 'للقراءة فقط' },
  fr: { title: 'Champs de campagne', save: 'Enregistrer', history: 'Historique', noData: 'Aucun champ pour cette campagne.', empty: 'Sans valeur', source: 'Source', old: 'Ancienne valeur', next: 'Nouvelle valeur', required: 'Requis à', readOnly: 'Lecture seule' },
  en: { title: 'Campaign fields', save: 'Save value', history: 'History', noData: 'No fields for this campaign.', empty: 'No value', source: 'Source', old: 'Previous value', next: 'New value', required: 'Required at', readOnly: 'Read only' },
} as const;

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function FieldInput({ field, value, onChange,ariaLabel,booleanLabels }: { field: FieldRow; value: unknown; onChange: (value: unknown) => void;ariaLabel?:string;booleanLabels?:{ yes:string;no:string } }) {
  const type = field.field_type;
  if (type === 'CALCULATED') return <strong>{formatValue(value)}</strong>;
  if (['SINGLE_SELECT','STATUS','INTEREST','BOOLEAN'].includes(type)) return <select aria-label={ariaLabel} value={value === null || value === undefined ? '' : String(value)} onChange={(event) => onChange(event.target.value === '' ? null : type === 'BOOLEAN' ? event.target.value === 'true' : event.target.value)}>
    <option value="">—</option>{type === 'BOOLEAN' ? <><option value="true">{booleanLabels?.yes ?? 'Yes'}</option><option value="false">{booleanLabels?.no ?? 'No'}</option></>
      : field.options.filter((option) => option.active || option.value === value).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  if (type === 'MULTI_SELECT') return <select aria-label={ariaLabel} multiple value={Array.isArray(value) ? value.map(String) : []} onChange={(event) => onChange(Array.from(event.target.selectedOptions, (option) => option.value))}>
    {field.options.filter((option) => option.active || Array.isArray(value) && value.includes(option.value)).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  if (type === 'TAGS') return <input aria-label={ariaLabel} value={Array.isArray(value) ? value.join(', ') : ''} onChange={(event) => onChange(event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))} />;
  if (type === 'CURRENCY') return <div className="currency-field"><input aria-label={ariaLabel} type="number" step="any" value={value && typeof value === 'object' && 'amount' in value ? String(value.amount) : ''}
    onChange={(event) => onChange(event.target.value === '' ? null : { amount: Number(event.target.value), currency: field.validation.currency })} /><span>{field.validation.currency}</span></div>;
  if (type === 'LONG_TEXT') return <textarea aria-label={ariaLabel} value={value === null || value === undefined ? '' : String(value)} onChange={(event) => onChange(event.target.value || null)} />;
  const htmlType = ['NUMBER','PERCENTAGE','DURATION'].includes(type) ? 'number' : type === 'PHONE' ? 'tel' : type === 'EMAIL' ? 'email' :
    type === 'DATE' ? 'date' : type === 'TIME' ? 'time' : type === 'DATETIME' ? 'datetime-local' : type === 'URL' ? 'url' : 'text';
  const display = type === 'DATETIME' && typeof value === 'string'
    ? Number.isNaN(new Date(value).getTime()) ? value : new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    : value === null || value === undefined ? '' : String(value);
  return <input aria-label={ariaLabel} type={htmlType} step={htmlType === 'number' ? 'any' : undefined} value={display} onChange={(event) => {
    const raw = event.target.value;
    onChange(raw === '' ? null : htmlType === 'number' ? Number(raw) : raw);
  }} />;
}

export function LeadFields({ leadId, locale, api }: { leadId: string; locale: Locale; api: Api }) {
  const t = labels[locale];
  const [fields, setFields] = useState<FieldRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});
  const [history, setHistory] = useState<{ fieldId: string; items: HistoryItem[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  const dialog=useRef<HTMLDialogElement>(null);
  const historyTitle=useId();
  const historyTrigger=useRef<HTMLButtonElement|null>(null);
  const lifecycle=useRef(0);
  const words={
    ar:{save:'حفظ الحقول المعدّلة',close:'إغلاق',current:'القيمة المحفوظة حاليًا',saved:'حُفظت الحقول'},
    en:{save:'Save changed fields',close:'Close',current:'Currently saved',saved:'Fields saved'},
    fr:{save:'Enregistrer les champs modifiés',close:'Fermer',current:'Valeur enregistrée',saved:'Champs enregistrés'},
  }[locale];
  const [notice,setNotice]=useState('');
  async function reload(preserve?:Record<string,unknown>) {
    const result = await api<{ items: FieldRow[] }>(`/api/leads/${leadId}/fields`);
    setFields(result.items);
    setDrafts(Object.fromEntries(result.items.map(field=>[field.id,
      preserve&&Object.hasOwn(preserve,field.id)?preserve[field.id]:field.value??null])));
  }
  useEffect(() => { void reload().catch((failure) => setError(String(failure)));return ()=>{lifecycle.current++;}; }, [leadId]);
  useEffect(()=>{
    if(history&&!dialog.current?.open)dialog.current?.showModal();
  },[history]);
  const visible=fields.filter(field=>field.show_in_details);
  const changed=visible.filter(field=>field.editable&&JSON.stringify(drafts[field.id]??null)!==JSON.stringify(field.value??null));
  async function save() {
    const revision=lifecycle.current;
    setBusy(true);setError('');setNotice('');
    const unsaved:Record<string,unknown>={};
    const errors:Record<string,string>={};
    let rateError:ApiError|undefined;
    try {
      for(const field of changed){
        if(revision!==lifecycle.current)return;
        if(rateError){unsaved[field.id]=drafts[field.id];continue;}
        try {
          const raw=drafts[field.id]??null;
          const value=field.field_type==='DATETIME'&&typeof raw==='string'?new Date(raw).toISOString():raw;
          await api(`/api/leads/${leadId}/fields/${field.id}`,{method:'PUT',body:JSON.stringify({
            value,...(field.value_version?{version:field.value_version}:{}),
          })});
        }catch(failure){
          unsaved[field.id]=drafts[field.id];errors[field.id]=String(failure);
          if(failure instanceof ApiError&&failure.status===429)rateError=failure;
        }
      }
      if(revision!==lifecycle.current)return;
      setFieldErrors(errors);
      if(!rateError)await reload(unsaved);
      else setError(rateError.message);
      if(!Object.keys(errors).length)setNotice(words.saved);
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function showHistory(field: FieldRow) {
    setBusy(true); setError('');
    try {
      const result = await api<{ items: HistoryItem[] }>(
        `/api/leads/${leadId}/fields/${field.id}/history`);
      setHistory({ fieldId: field.id, items: result.items });
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  return <section className="panel lead-fields"><h3>{t.title}</h3>{error && <div role="alert" className="error">{error}</div>}
    {notice&&<p role="status">{notice}</p>}
    {visible.length===0&&<p>{t.noData}</p>}
    {visible.map((field) => <div className="lead-field" key={field.id}>
      <label>{field.label}{field.required_stage !== 'NONE' && <small>{t.required}: {field.required_stage}</small>}
        {field.editable ? <FieldInput field={field} value={drafts[field.id]} onChange={(value) => setDrafts((current) => ({ ...current, [field.id]: value }))} />
          : <strong>{formatValue(field.value)}</strong>}</label>
      {fieldErrors[field.id]&&<p role="alert" className="error">{fieldErrors[field.id]} · {words.current} · {formatValue(field.value)}</p>}
      <div className="actions"><button type="button" className="link" disabled={busy} onClick={event=>{
        historyTrigger.current=event.currentTarget;void showHistory(field);
      }}>{t.history}</button></div>
    </div>)}
    {visible.some(field=>field.editable)&&<button type="button" disabled={busy||!changed.length} onClick={()=>void save()}>{words.save}</button>}
    <dialog className="workspace-assistant" ref={dialog} aria-labelledby={historyTitle} onClose={()=>{
      setHistory(null);historyTrigger.current?.focus();
    }}>
      <header className="command-heading">
        <h4 id={historyTitle}>{t.history}{history&&<> · {fields.find(field=>field.id===history.fieldId)?.label}</>}</h4>
        <button type="button" className="secondary" onClick={()=>dialog.current?.close()}>{words.close}</button>
      </header>
      {history&&
      <ul className="timeline">{history.items.map((item) => <li key={item.id}><span>{t.old}: {formatValue(item.old_value)} → {t.next}: {formatValue(item.new_value)}<small>{t.source}: {stateText(item.source, locale)}</small></span>
        <time>{new Date(item.created_at).toLocaleString(locale)}</time></li>)}</ul>}
    </dialog>
  </section>;
}

export function LeadCreationFields({ campaignId, locale, api, values, onChange,onReady }: { campaignId: string; locale: Locale; api: Api;
  values: Record<string, unknown>; onChange: (values: Record<string, unknown>) => void;onReady:(ready:boolean)=>void }) {
  const [fields, setFields] = useState<FieldRow[]>([]);
  const [status,setStatus]=useState<'LOADING'|'BLOCKED'|'READY'|'ERROR'>('LOADING');
  const [retry,setRetry]=useState(0);
  const [rateError,setRateError]=useState('');
  const t={en:{load:'Loading campaign fields…',blocked:'This campaign cannot currently accept manual leads. Check its active status and required fields.',error:'Could not load campaign fields.',retry:'Retry fields'},
    fr:{load:'Chargement des champs…',blocked:'Cette campagne ne peut pas accepter de saisie. Vérifiez son état et ses champs obligatoires.',error:'Impossible de charger les champs.',retry:'Réessayer les champs'},
    ar:{load:'جارٍ تحميل حقول الحملة…',blocked:'لا تقبل الحملة الإدخال اليدوي حاليًا. تحقق من حالتها وحقولها المطلوبة.',error:'تعذّر تحميل حقول الحملة.',retry:'إعادة تحميل الحقول'}}[locale];
  useEffect(() => {
    const controller=new AbortController();
    setStatus('LOADING');setFields([]);setRateError('');onReady(false);
    void api<{items:FieldRow[];ready:boolean}>(`/api/campaigns/${campaignId}/manual-intake-fields`,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted){setFields(result.ready?result.items:[]);setStatus(result.ready?'READY':'BLOCKED');onReady(result.ready);}})
      .catch(error=>{
        if(controller.signal.aborted)return;
        if(error instanceof ApiError && error.status===429)setRateError(error.message);
        setStatus('ERROR');
      });
    return ()=>controller.abort();
  }, [campaignId,api,onReady,retry]);
  return <div className="creation-fields">
    {status==='LOADING'&&<p role="status">{t.load}</p>}{status==='BLOCKED'&&<p role="alert">{t.blocked}</p>}
    {status==='ERROR'&&<p role="alert">{rateError||t.error} <button type="button" className="secondary" onClick={()=>setRetry(x=>x+1)}>{t.retry}</button></p>}
    {fields.map((field) => <label key={field.field_id}>{field.label}{field.required_stage === 'LEAD_CREATION' ? ' *' : ''}
      <FieldInput field={field} value={values[field.field_id!]} onChange={(value) => onChange({ ...values,
        [field.field_id!]: field.field_type === 'DATETIME' && typeof value === 'string' && !Number.isNaN(new Date(value).getTime())
          ? new Date(value).toISOString() : value })} />
    </label>)}
    {fields.length > 0 && <small>{labels[locale].title}</small>}
  </div>;
}
