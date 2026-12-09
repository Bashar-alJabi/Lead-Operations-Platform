import {FollowUpHistory} from './FollowUpHistory.js';
import { useEffect, useState } from 'react';
import {FollowUpNotificationStatus} from './FollowUpNotifications.js';
import { LeadAutomationReview } from './LeadAutomationReview.js';
import { LeadBranchTransfer } from './LeadBranchTransfer.js';
import { AIFollowupSchedule } from './AIFollowupSchedule.js';
import { ApiError } from './api.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type Role = 'SUPER_ADMIN'|'MANAGER'|'AGENT';
type Lead = { id: string; branch_id: string; campaign_id: string; assigned_agent_id: string | null; version: number };
type Followup = { kind:string; id: string; owner_user_id: string | null; due_at: string; status: string; priority: string; note: string | null; version: number;timezone?:string };
type History = { id: number; event_type: string; detail: Record<string, unknown>; created_at: string };
type Assignment = { id: number; old_agent_id: string | null; old_agent_name: string | null;
  new_agent_id: string | null; new_agent_name: string | null; method: string; reason: string | null; created_at: string };
type Agent = { id: string; name: string };
type Page<T> = { items: T[]; nextCursor: string | number | null };
const timeCopy={
  en:{zone:'Scheduling time zone',missing:'This local time does not exist because the clocks move forward. Choose another time.',repeated:'This local time occurs twice when the clocks move back. Choose an unambiguous time.',changed:'The scheduling time zone changed. Reopen the form before setting a new time.'},
  fr:{zone:'Fuseau horaire de planification',missing:'Cette heure locale est sautée au changement d’heure. Choisissez une autre heure.',repeated:'Cette heure locale se produit deux fois. Choisissez une heure non ambiguë.',changed:'Le fuseau horaire a changé. Rouvrez le formulaire avant de fixer une nouvelle heure.'},
  ar:{zone:'المنطقة الزمنية للجدولة',missing:'هذا الوقت المحلي غير موجود عند تقديم الساعة. اختر وقتًا آخر.',repeated:'هذا الوقت المحلي يتكرر عند تأخير الساعة. اختر وقتًا غير ملتبس.',changed:'تغيّرت المنطقة الزمنية للجدولة. أعد فتح النموذج لتحديد موعد جديد.'},
} as const;
const labels = {
  ar: { assignment: 'الإسناد', current: 'الوكيل الحالي', reason: 'سبب الإسناد', unassigned: 'غير مسند', choose: 'اختر وكيلاً', search: 'بحث عن وكيل', moreAgents: 'المزيد من الوكلاء', reassign: 'تحديث الإسناد', assignmentHistory: 'سجل الإسناد', notes: 'ملاحظة داخلية', addNote: 'إضافة ملاحظة', followups: 'المتابعات', due: 'موعد المتابعة', priority: 'الأولوية', note: 'تفاصيل المهمة', create: 'إنشاء متابعة', edit: 'تحرير', save: 'حفظ', complete: 'إكمال', cancel: 'إلغاء', more: 'تحميل المزيد', activity: 'النشاط', overdue: 'متأخرة', upcoming: 'قادمة', completed: 'مكتملة', cancelled: 'ملغاة' },
  fr: { assignment: 'Attribution', current: 'Agent actuel', reason: 'Motif', unassigned: 'Non attribué', choose: 'Choisir un agent', search: 'Chercher un agent', moreAgents: 'Plus d’agents', reassign: 'Mettre à jour', assignmentHistory: 'Historique des attributions', notes: 'Note interne', addNote: 'Ajouter une note', followups: 'Suivis', due: 'Échéance', priority: 'Priorité', note: 'Détails', create: 'Créer un suivi', edit: 'Modifier', save: 'Enregistrer', complete: 'Terminer', cancel: 'Annuler', more: 'Afficher plus', activity: 'Activité', overdue: 'En retard', upcoming: 'À venir', completed: 'Terminé', cancelled: 'Annulé' },
  en: { assignment: 'Assignment', current: 'Current agent', reason: 'Reason', unassigned: 'Unassigned', choose: 'Choose agent', search: 'Search agents', moreAgents: 'More agents', reassign: 'Update assignment', assignmentHistory: 'Assignment history', notes: 'Internal note', addNote: 'Add note', followups: 'Follow-ups', due: 'Due at', priority: 'Priority', note: 'Task details', create: 'Create follow-up', edit: 'Edit', save: 'Save', complete: 'Complete', cancel: 'Cancel', more: 'Load more', activity: 'Activity', overdue: 'Overdue', upcoming: 'Upcoming', completed: 'Completed', cancelled: 'Cancelled' },
} as const;
const activityLabels = {
  ar: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'الأتمتة طلبت مراجعة بشرية', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'اكتملت المراجعة البشرية',
    AUTOMATION_HANDOFF_REQUESTED:'الأتمتة حوّلت المحادثة إلى موظف',CONVERSATION_RETURNED_TO_AI:'عاد التحكم في المحادثة إلى AI',CONVERSATION_CLOSED:'أُغلقت المحادثة',
    CONVERSATION_REOPENED_BY_INBOUND:'أُعيد فتح المحادثة بعد ورود رسالة',RETURNING_LEAD_REOPENED:'أُعيد فتح الفرصة بعد ورود رسالة' },
  en: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'Automation requested a human review', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'Human review completed',
    AUTOMATION_HANDOFF_REQUESTED:'Automation handed off the conversation',CONVERSATION_RETURNED_TO_AI:'Conversation returned to AI',CONVERSATION_CLOSED:'Conversation closed',
    CONVERSATION_REOPENED_BY_INBOUND:'Conversation reopened by an incoming message',RETURNING_LEAD_REOPENED:'Lead reopened by an incoming message' },
  fr: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'Vérification humaine demandée par l’automatisation', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'Vérification humaine terminée',
    AUTOMATION_HANDOFF_REQUESTED:'Conversation transférée par l’automatisation',CONVERSATION_RETURNED_TO_AI:'Conversation rendue à l’IA',CONVERSATION_CLOSED:'Conversation clôturée',
    CONVERSATION_REOPENED_BY_INBOUND:'Conversation rouverte après réception d’un message',RETURNING_LEAD_REOPENED:'Prospect rouvert après réception d’un message' },
};

export function LeadWorkflow({ lead, role, locale, api, onChanged, activityRevision }: {
  lead: Lead; role: Role; locale: Locale; api: Api; onChanged: () => Promise<void>; activityRevision: number;
}) {
  const t = labels[locale];
  const automaticClosure = { ar: 'الأتمتة أغلقت الفرصة', en: 'Lead closed by automation', fr: 'Prospect clôturé par l’automatisation' }[locale];
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [followupCursor, setFollowupCursor] = useState<string | null>(null);
  const [activity, setActivity] = useState<History[]>([]);
  const [activityCursor, setActivityCursor] = useState<number | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [assignmentCursor, setAssignmentCursor] = useState<number | null>(null);
  const [agentQuery, setAgentQuery] = useState('');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentCursor, setAgentCursor] = useState<string | null>(null);
  const [newAgentId, setNewAgentId] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [timezone,setTimezone]=useState<string|null>(null);
  const [taskNote, setTaskNote] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [editDueAt, setEditDueAt] = useState('');
  const [originalEdit,setOriginalEdit]=useState<{value:string;timezone:string}|null>(null);
  const [editTaskNote, setEditTaskNote] = useState('');
  const [editPriority, setEditPriority] = useState('NORMAL');
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    const [tasks, events, history] = await Promise.all([
      api<Page<Followup>&{timezone:string}>(`/api/leads/${lead.id}/followups`),
      api<Page<History>>(`/api/leads/${lead.id}/activity`),
      api<Page<Assignment>>(`/api/leads/${lead.id}/assignments`),
    ]);
    setFollowups(tasks.items); setFollowupCursor(tasks.nextCursor as string | null);setTimezone(tasks.timezone);
    setActivity(events.items); setActivityCursor(events.nextCursor as number | null);
    setAssignments(history.items); setAssignmentCursor(history.nextCursor as number | null);
  }
  useEffect(() => { void load().catch((failure) => setError(String(failure))); }, [lead.id, activityRevision]);
  useEffect(() => {
    if (role === 'AGENT') return;
    let cancelled = false;
    const timer = window.setTimeout(() => { void api<Page<Agent>>(`/api/campaigns/${lead.campaign_id}/eligible-agents?q=${encodeURIComponent(agentQuery)}`)
      .then((page) => { if (!cancelled) { setAgents(page.items); setAgentCursor(page.nextCursor as string | null); } })
      .catch((failure) => { if (!cancelled) setError(String(failure)); }); }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [lead.id, lead.campaign_id, role, agentQuery]);
  async function mutate(path: string, method: 'POST'|'PATCH', payload: object): Promise<boolean> {
    setBusy(true); setError('');
    try { await api(path, { method, body: JSON.stringify(payload) }); await onChanged(); await load(); return true; }
    catch (failure) {
      const code=failure instanceof ApiError?failure.code:'';
      const copy=timeCopy[locale];
      setError(code==='FOLLOW_UP_TIME_NONEXISTENT'?copy.missing:code==='FOLLOW_UP_TIME_AMBIGUOUS'?copy.repeated:
        code==='FOLLOW_UP_TIMEZONE_CHANGED'?copy.changed:String(failure));
      if(code==='FOLLOW_UP_TIMEZONE_CHANGED') { setEditing(null);await load().catch(()=>{}); }
      return false;
    } finally { setBusy(false); }
  }
  const time = (value: string) => new Date(value).toLocaleString(locale);
  const localInput = (value:string,zone:string)=>new Intl.DateTimeFormat('sv-SE',{
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).format(new Date(value)).replace(' ','T');
  return <div className="lead-workflow">
    <AIFollowupSchedule key={lead.id} leadId={lead.id} locale={locale} api={api} />
    {role === 'SUPER_ADMIN' && <LeadBranchTransfer key={`${lead.id}:${lead.branch_id}`} lead={lead} locale={locale} api={api}
      onChanged={async () => { await onChanged(); await load(); }} />}
    <LeadAutomationReview key={`${lead.id}:${lead.version}`} leadId={lead.id} locale={locale} api={api}
      onResolved={() => void load().catch(failure => setError(String(failure)))} />
    {error && <p role="alert" className="error">{error}</p>}
    {role !== 'AGENT' && <section className="panel"><h3>{t.assignment}</h3>
      <p>{t.current}: {agents.find((agent) => agent.id === lead.assigned_agent_id)?.name ?? lead.assigned_agent_id ?? t.unassigned}</p>
      <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/leads/${lead.id}/assignment`, 'POST',
        { version: lead.version, agentId: newAgentId || null, reason }); }}>
        <label>{t.search}<input value={agentQuery} onChange={(event) => setAgentQuery(event.target.value)} /></label>
        <label>{t.assignment}<select value={newAgentId} onChange={(event) => setNewAgentId(event.target.value)}>
          <option value="">{t.unassigned}</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
        <label>{t.reason}<input maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <button disabled={busy}>{t.reassign}</button>
      </form>
      {agentCursor && <button className="secondary" onClick={() => { void api<Page<Agent>>(
        `/api/campaigns/${lead.campaign_id}/eligible-agents?q=${encodeURIComponent(agentQuery)}&after=${agentCursor}`)
        .then((page) => { setAgents((current) => [...current, ...page.items]); setAgentCursor(page.nextCursor as string | null); })
        .catch((failure) => setError(String(failure))); }}>{t.moreAgents}</button>}
    </section>}
    <section className="panel"><h3>{t.assignmentHistory}</h3><ul className="timeline">{assignments.map((item) => <li key={item.id}>
      <span>{item.old_agent_name ?? t.unassigned} → {item.new_agent_name ?? t.unassigned}
        {item.method==='AUTOMATION'?<small>{{ar:'إسناد آلي',en:'Assigned by automation',fr:'Attribution automatisée'}[locale]}</small>:
          item.reason&&<small>{item.reason}</small>}
      </span><time>{time(item.created_at)}</time>
    </li>)}</ul>{assignmentCursor && <button className="secondary" onClick={() => { void api<Page<Assignment>>(
      `/api/leads/${lead.id}/assignments?before=${assignmentCursor}`)
      .then((page) => { setAssignments((current) => [...current, ...page.items]); setAssignmentCursor(page.nextCursor as number | null); })
      .catch((failure) => setError(String(failure))); }}>{t.more}</button>}</section>
    <section className="panel"><h3>{t.notes}</h3><form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/leads/${lead.id}/notes`, 'POST', { text: note }).then((ok) => { if (ok) setNote(''); }); }}>
      <label>{t.notes}<textarea required maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} /></label><button disabled={busy}>{t.addNote}</button>
    </form></section>
    <section className="panel"><h3>{t.followups}</h3>
      {timezone&&<p>{timeCopy[locale].zone} <bdi>{timezone}</bdi></p>}
      <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); if(!timezone)return;void mutate(`/api/leads/${lead.id}/followups`, 'POST',
        { dueLocal:dueAt,timezone,note: taskNote, priority }).then((ok) => { if (ok) { setDueAt(''); setTaskNote(''); } }); }}>
        <label>{t.due}<input type="datetime-local" required value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        <label>{t.priority}<select value={priority} onChange={(event) => setPriority(event.target.value)}><option>LOW</option><option>NORMAL</option><option>HIGH</option></select></label>
        <label>{t.note}<input maxLength={4000} value={taskNote} onChange={(event) => setTaskNote(event.target.value)} /></label>
        <button disabled={busy||!timezone}>{t.create}</button>
      </form>
      <div className="table-scroll"><table><thead><tr><th>{t.due}</th><th>{t.priority}</th><th>{t.note}</th><th></th></tr></thead><tbody>
        {followups.map((item) => <tr key={item.id}><td>{new Date(item.due_at).toLocaleString(locale,{timeZone:timezone??undefined})}<small>{item.status === 'OPEN' ?
          new Date(item.due_at) < new Date() ? t.overdue : t.upcoming : item.status === 'COMPLETED' ? t.completed : t.cancelled}</small></td>
          <td>{item.priority}</td><td>{item.note ?? '—'}{item.kind==='AUTOMATION'&&<small>{{ar:'أُنشئت بالأتمتة',en:'Created by automation',fr:'Créé par automatisation'}[locale]}</small>}</td><td><FollowUpHistory id={item.id} version={item.version} locale={locale} api={api}/><FollowUpNotificationStatus api={api} locale={locale} taskId={item.id} role={role}/>{item.status === 'OPEN' && <div className="actions">
            <button className="link" disabled={busy||!timezone} onClick={() => { if(!timezone)return;
              const value=localInput(item.due_at,timezone);setOriginalEdit({value,timezone});setEditing(editing === item.id ? null : item.id);
              setEditDueAt(value);setEditTaskNote(item.note ?? '');setEditPriority(item.priority); }}>{t.edit}</button>
            <button className="link" disabled={busy} onClick={() => void mutate(`/api/followups/${item.id}`, 'PATCH', { version: item.version, status: 'COMPLETED' })}>{t.complete}</button>
            {role !== 'AGENT' && <button className="link" disabled={busy} onClick={() => void mutate(`/api/followups/${item.id}`, 'PATCH', { version: item.version, status: 'CANCELLED' })}>{t.cancel}</button>}
          </div>}{editing === item.id && originalEdit && <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/followups/${item.id}`, 'PATCH',
            { version:item.version,...(editDueAt===originalEdit.value?{}:{dueLocal:editDueAt,timezone:originalEdit.timezone}),note:editTaskNote,priority:editPriority }).then((ok) => { if (ok) setEditing(null); }); }}>
            <label>{t.due}<input type="datetime-local" required value={editDueAt} onChange={(event) => setEditDueAt(event.target.value)} /></label>
            <label>{t.priority}<select value={editPriority} onChange={(event) => setEditPriority(event.target.value)}><option>LOW</option><option>NORMAL</option><option>HIGH</option></select></label>
            <label>{t.note}<input value={editTaskNote} maxLength={4000} onChange={(event) => setEditTaskNote(event.target.value)} /></label>
            <button disabled={busy}>{t.save}</button></form>}</td></tr>)}</tbody></table></div>
      {followupCursor && <button className="secondary" onClick={() => { void api<Page<Followup>>(
        `/api/leads/${lead.id}/followups?cursor=${encodeURIComponent(followupCursor)}`)
        .then((page) => { setFollowups((current) => [...current, ...page.items]); setFollowupCursor(page.nextCursor as string | null); })
        .catch((failure) => setError(String(failure))); }}>{t.more}</button>}
    </section>
    <section className="panel"><h3>{t.activity}</h3><ul className="timeline">{activity.map((item) => <li key={item.id}>
      <span>{item.event_type === 'LIFECYCLE_CHANGED' && item.detail.source === 'AUTOMATION' && item.detail.to === 'CLOSED'
        ? automaticClosure : item.event_type==='LIFECYCLE_CHANGED' && item.detail.source==='RETURNING_INBOUND'
          ? activityLabels[locale].RETURNING_LEAD_REOPENED : activityLabels[locale][item.event_type as keyof typeof activityLabels.en] ?? item.event_type}
        {(item.event_type === 'NOTE_ADDED' || item.event_type === 'AUTOMATION_HUMAN_REVIEW_RESOLVED') &&
          <small>{String(item.detail.text ?? '')}</small>}
        {['CONVERSATION_RETURNED_TO_AI','CONVERSATION_CLOSED'].includes(item.event_type)&&typeof item.detail.reason==='string'&&<small>{item.detail.reason}</small>}</span><time>{time(item.created_at)}</time>
    </li>)}</ul>{activityCursor && <button className="secondary" onClick={() => { void api<Page<History>>(
      `/api/leads/${lead.id}/activity?before=${activityCursor}`)
      .then((page) => { setActivity((current) => [...current, ...page.items]); setActivityCursor(page.nextCursor as number | null); })
      .catch((failure) => setError(String(failure))); }}>{t.more}</button>}</section>
  </div>;
}

export function FollowupQueue({ locale, api, onOpenLead }: { locale: Locale; api: Api; onOpenLead: (id: string) => void }) {
  const t = labels[locale];
  const queueText = {
    ar: { lead:'الفرصة',open:'فتح الفرصة',loading:'جارٍ تحميل المتابعات',empty:'لا توجد متابعات في نطاقك' },
    en: { lead:'Lead',open:'Open lead',loading:'Loading follow-ups',empty:'No follow-ups in your scope' },
    fr: { lead:'Prospect',open:'Ouvrir le prospect',loading:'Chargement des suivis',empty:'Aucun suivi dans votre périmètre' }
  }[locale];
  const [items, setItems] = useState<Array<Followup & { lead_id: string; contact_name: string|null }>>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading,setLoading] = useState(true);
  async function load(next?: string) {
    const page = await api<Page<Followup & { lead_id: string; contact_name: string|null }>>(
      `/api/followups${next ? '?cursor=' + encodeURIComponent(next) : ''}`);
    setItems((current) => next ? [...current, ...page.items] : page.items);
    setCursor(page.nextCursor as string | null);
  }
  useEffect(() => { void load().catch((failure) => setError(String(failure))).finally(()=>setLoading(false)); }, []);
  return <section className="panel followup-workspace"><h2>{t.followups}</h2>{error && <p role="alert" className="error">{error}</p>}
    {loading && <p className="loading" role="status">{queueText.loading}</p>}
    {!loading && !error && items.length===0 && <p className="empty">{queueText.empty}</p>}
    {items.length>0&&<div className="table-scroll"><table><thead><tr><th>{queueText.lead}</th><th>{t.due}</th><th>{t.priority}</th><th aria-label={queueText.open}></th></tr></thead><tbody>
      {items.map((item) => {
        const due = new Date(item.due_at);
        const overdue = due < new Date();
        return <tr key={item.id}><td><bdi>{item.contact_name || `${queueText.lead} ${item.lead_id}`}</bdi></td>
          <td><time dateTime={item.due_at}>{due.toLocaleString(locale,{timeZone:item.timezone})}</time>{item.timezone&&<small> <bdi>{item.timezone}</bdi></small>}<br/>
            <small className="badge" data-tone={overdue?'attention':'neutral'}>{overdue?t.overdue:t.upcoming}</small></td>
          <td><span className="badge" data-tone={item.priority==='HIGH'?'attention':'neutral'}>{item.priority}</span></td>
          <td><button className="link" onClick={() => onOpenLead(item.lead_id)}>{t.edit}</button></td></tr>;
      })}</tbody></table></div>
    }
    {cursor && <button className="secondary" onClick={() => { void load(cursor).catch((failure) => setError(String(failure))); }}>{t.more}</button>}
  </section>;
}
