import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError } from './api.js';
import './follow-up-workspace.css';

export type FollowUpApi = <T>(path: string, options?: RequestInit) => Promise<T>;
export type FollowUpLocale = 'ar'|'fr'|'en';
export type FollowUpRole = 'SUPER_ADMIN'|'MANAGER'|'AGENT';
export type FollowUpTask = {
  id: string; lead_id: string; owner_user_id: string | null; due_at: string; status: 'OPEN'|'COMPLETED'|'CANCELLED';
  kind: string; priority: 'LOW'|'NORMAL'|'HIGH'; note: string | null; version: number;
  can_edit: boolean; can_cancel: boolean; completed_at: string | null; completed_by_name: string | null;
  cancelled_at: string | null; cancelled_by_name: string | null; outcome: string | null; cancellation_reason: string | null;
};

export const followUpCopy = {
  en:{
    due:'Due at',priority:'Priority',note:'Task details',zone:'Scheduling time zone',emptyNote:'Follow-up',
    LOW:'Low',NORMAL:'Normal',HIGH:'High',OPEN:'Open',COMPLETED:'Completed',CANCELLED:'Cancelled',OVERDUE:'Overdue',TODAY:'Today',UPCOMING:'Upcoming',
    manual:'Manual',automation:'Automation',close:'Close',create:'Create follow-up',edit:'Edit',save:'Save',complete:'Complete',
    cancel:'Cancel follow-up',editTitle:'Edit follow-up',completeTitle:'Complete follow-up',cancelConfirm:'Confirm cancellation',
    outcome:'Outcome (optional)',reason:'Reason',savedOutcome:'Outcome',cancellationReason:'Cancellation reason',
    missing:'This local time does not exist because the clocks move forward. Choose another time.',
    repeated:'This local time occurs twice when the clocks move back. Choose an unambiguous time.',
    changed:'The scheduling time zone changed. Reopen the form before setting a new time.',
    conflict:'This task changed. Close this form and open it again for the latest details.',
    denied:'This task or lead is no longer available to you.',
    invalidReason:'Enter a reason for cancelling.',
    failure:'Unable to save the follow-up. Please try again.',
  },
  ar:{
    due:'موعد المتابعة',priority:'الأولوية',note:'تفاصيل المهمة',zone:'المنطقة الزمنية للجدولة',emptyNote:'متابعة',
    LOW:'منخفضة',NORMAL:'عادية',HIGH:'عالية',OPEN:'مفتوحة',COMPLETED:'مكتملة',CANCELLED:'ملغاة',OVERDUE:'متأخرة',TODAY:'اليوم',UPCOMING:'قادمة',
    manual:'يدوية',automation:'أتمتة',close:'إغلاق',create:'إنشاء متابعة',edit:'تحرير',save:'حفظ',complete:'إكمال',
    cancel:'إلغاء المتابعة',editTitle:'تحرير المتابعة',completeTitle:'إكمال المتابعة',cancelConfirm:'تأكيد الإلغاء',
    outcome:'النتيجة (اختيارية)',reason:'السبب',savedOutcome:'النتيجة',cancellationReason:'سبب الإلغاء',
    missing:'هذا الوقت المحلي غير موجود عند تقديم الساعة. اختر وقتًا آخر.',
    repeated:'هذا الوقت المحلي يتكرر عند تأخير الساعة. اختر وقتًا غير ملتبس.',
    changed:'تغيّرت المنطقة الزمنية للجدولة. أعد فتح النموذج لتحديد موعد جديد.',
    conflict:'تغيّرت المهمة. أغلق النموذج وأعد فتحه لعرض التفاصيل الحالية.',
    denied:'لم تعد المهمة أو العميل المحتمل متاحة لك.',
    invalidReason:'أدخل سبب إلغاء المتابعة.',
    failure:'تعذّر حفظ المتابعة. حاول مرة أخرى.',
  },
  fr:{
    due:'Échéance',priority:'Priorité',note:'Détails',zone:'Fuseau horaire de planification',emptyNote:'Suivi',
    LOW:'Faible',NORMAL:'Normale',HIGH:'Élevée',OPEN:'Ouvert',COMPLETED:'Terminé',CANCELLED:'Annulé',OVERDUE:'En retard',TODAY:'Aujourd’hui',UPCOMING:'À venir',
    manual:'Manuel',automation:'Automatisation',close:'Fermer',create:'Créer un suivi',edit:'Modifier',save:'Enregistrer',complete:'Terminer',
    cancel:'Annuler le suivi',editTitle:'Modifier le suivi',completeTitle:'Terminer le suivi',cancelConfirm:'Confirmer l’annulation',
    outcome:'Résultat (facultatif)',reason:'Motif',savedOutcome:'Résultat',cancellationReason:'Motif de l’annulation',
    missing:'Cette heure locale est sautée au changement d’heure. Choisissez une autre heure.',
    repeated:'Cette heure locale se produit deux fois. Choisissez une heure non ambiguë.',
    changed:'Le fuseau horaire a changé. Rouvrez le formulaire avant de fixer une nouvelle heure.',
    conflict:'Cette tâche a changé. Fermez puis rouvrez le formulaire pour afficher les détails actuels.',
    denied:'Cette tâche ou ce prospect ne vous est plus accessible.',
    invalidReason:'Saisissez un motif d’annulation.',
    failure:'Impossible d’enregistrer le suivi. Réessayez.',
  },
} as const;

export function followUpError(locale: FollowUpLocale, error: unknown) {
  const t = followUpCopy[locale];
  if (!(error instanceof ApiError)) return t.failure;
  if (error.status === 429) return error.message;
  if (error.status === 403 || error.status === 404) return t.denied;
  switch (error.code) {
    case 'FOLLOW_UP_TIME_NONEXISTENT': return t.missing;
    case 'FOLLOW_UP_TIME_AMBIGUOUS': return t.repeated;
    case 'FOLLOW_UP_TIMEZONE_CHANGED': return t.changed;
    case 'FOLLOW_UP_CANCEL_REASON_REQUIRED': return t.invalidReason;
    case 'FOLLOW_UP_VERSION_CONFLICT':
    case 'FOLLOW_UP_NOT_OPEN': return t.conflict;
    default: return t.failure;
  }
}

function localDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE',{
    timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).format(new Date(value)).replace(' ','T');
}

export function FollowUpPriorityOptions({ locale }: {locale:FollowUpLocale}) {
  return (['LOW','NORMAL','HIGH'] as const).map(priority => <option value={priority} key={priority}>{followUpCopy[locale][priority]}</option>);
}

export function FollowUpDialog({ title, locale, busy, onClose, children }: {
  title:string; locale:FollowUpLocale; busy:boolean; onClose:()=>void; children:ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="follow-up-dialog" aria-labelledby={id}
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}>
    <header><h2 id={id}>{title}</h2><button className="secondary" type="button" disabled={busy} onClick={onClose}>{followUpCopy[locale].close}</button></header>
    {children}
  </dialog>;
}

type TaskAction = 'edit'|'complete'|'cancel';
type TaskActionsProps = {
  item:FollowUpTask; timezone:string; locale:FollowUpLocale; api:FollowUpApi;
  onChanged:()=>void|Promise<void>;
};

function TaskActionForm({action,item,timezone,locale,api,onClose,onChanged}: TaskActionsProps & {
  action:TaskAction; onClose:()=>void;
}) {
  const t = followUpCopy[locale];
  const [original] = useState(() => ({due:localDateTime(item.due_at, timezone),timezone,version:item.version}));
  const [due, setDue] = useState(original.due);
  const [priority, setPriority] = useState(item.priority);
  const [text, setText] = useState(action==='edit' ? item.note ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(false);
  const title = action==='edit' ? t.editTitle : action==='complete' ? t.completeTitle : t.cancel;
  async function submit() {
    setError('');
    if (action==='cancel' && !text.trim()) { setError(t.invalidReason); return; }
    setBusy(true);
    try {
      const update = action==='edit' ? {priority,note:text,...(due===original.due?{}:{dueLocal:due,timezone:original.timezone})}
        : action==='complete' ? {status:'COMPLETED',outcome:text}
        : {status:'CANCELLED',reason:text};
      await api(`/api/followups/${item.id}`,{method:'PATCH',body:JSON.stringify({version:original.version,...update})});
      onClose();
      await onChanged();
    } catch (failure) {
      setError(followUpError(locale,failure));
      if (failure instanceof ApiError && [403,404,409].includes(failure.status)) setRefresh(true);
    } finally { setBusy(false); }
  }
  return <FollowUpDialog title={title} locale={locale} busy={busy} onClose={() => {
    onClose();
    if (refresh) void onChanged();
  }}>
    <form className="follow-up-form" onSubmit={event => {event.preventDefault(); if (!busy && !refresh) void submit();}}>
      {action==='edit' && <>
        <p>{t.zone} <bdi>{original.timezone}</bdi></p>
        <label>{t.due}<input type="datetime-local" autoFocus value={due} required onChange={event => setDue(event.target.value)} /></label>
        <label>{t.priority}<select value={priority} onChange={event => setPriority(event.target.value as FollowUpTask['priority'])}><FollowUpPriorityOptions locale={locale} /></select></label>
      </>}
      <label>{action==='edit'?t.note:action==='complete'?t.outcome:t.reason}<textarea autoFocus={action!=='edit'} required={action==='cancel'}
        maxLength={4000} value={text} onChange={event => setText(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="submit" disabled={busy||refresh}>{action==='edit'?t.save:action==='complete'?t.complete:t.cancelConfirm}</button></div>
    </form>
  </FollowUpDialog>;
}

export function FollowUpTaskActions(props: TaskActionsProps) {
  const {item,locale} = props;
  const [action, setAction] = useState<TaskAction|null>(null);
  const t = followUpCopy[locale];
  if (!item.can_edit) return null;
  return <>
    <div className="actions">
      <button type="button" className="link" onClick={()=>setAction('edit')}>{t.edit}</button>
      <button type="button" className="link" onClick={()=>setAction('complete')}>{t.complete}</button>
      {item.can_cancel && <button type="button" className="link" onClick={()=>setAction('cancel')}>{t.cancel}</button>}
    </div>
    {action && <TaskActionForm key={action} {...props} action={action} onClose={()=>setAction(null)} />}
  </>;
}

export function FollowUpTaskResult({ item, locale, timezone }: {item:FollowUpTask; locale:FollowUpLocale; timezone:string}) {
  const t = followUpCopy[locale];
  const completed = item.status==='COMPLETED';
  const date = completed ? item.completed_at : item.cancelled_at;
  const person = completed ? item.completed_by_name : item.cancelled_by_name;
  const result = completed ? item.outcome : item.cancellation_reason;
  if (item.status==='OPEN' || (!date && !person && !result)) return null;
  return <div className="follow-up-result">
    {date && <time dateTime={date}>{new Date(date).toLocaleString(locale,{timeZone:timezone})}</time>}
    {person && <bdi>{person}</bdi>}
    {result && <span>{completed ? t.savedOutcome : t.cancellationReason} <bdi>{result}</bdi></span>}
  </div>;
}
