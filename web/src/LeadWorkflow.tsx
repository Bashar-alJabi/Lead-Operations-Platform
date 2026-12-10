import {FollowUpHistory} from './FollowUpHistory.js';
import { useEffect, useState } from 'react';
import {FollowUpNotificationStatus} from './FollowUpNotifications.js';
import { LeadAutomationReview } from './LeadAutomationReview.js';
import { LeadBranchTransfer } from './LeadBranchTransfer.js';
import { AIFollowupSchedule } from './AIFollowupSchedule.js';
import { FollowUpPriorityOptions, FollowUpTaskActions, FollowUpTaskResult, followUpCopy, followUpError,
  type FollowUpTask } from './FollowUpTaskActions.js';

export { FollowupQueue, type FollowupBucket, type FollowupQueueProps } from './FollowupQueue.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type Role = 'SUPER_ADMIN'|'MANAGER'|'AGENT';
type Lead = { id: string; branch_id: string; campaign_id: string; assigned_agent_id: string | null; version: number };
type History = { id: number; event_type: string; detail: Record<string, unknown>; created_at: string };
type Assignment = { id: number; old_agent_id: string | null; old_agent_name: string | null;
  new_agent_id: string | null; new_agent_name: string | null; method: string; reason: string | null; created_at: string };
type Agent = { id: string; name: string };
type Page<T> = { items: T[]; nextCursor: string | number | null };
const labels = {
  ar: { assignment: 'الإسناد', current: 'الوكيل الحالي', reason: 'سبب الإسناد', unassigned: 'غير مسند', choose: 'اختر وكيلاً', search: 'بحث عن وكيل', moreAgents: 'المزيد من الوكلاء', reassign: 'تحديث الإسناد', assignmentHistory: 'سجل الإسناد', notes: 'ملاحظة داخلية', addNote: 'إضافة ملاحظة', followups: 'المتابعات', due: 'موعد المتابعة', priority: 'الأولوية', note: 'تفاصيل المهمة', create: 'إنشاء متابعة', edit: 'تحرير', save: 'حفظ', complete: 'إكمال', cancel: 'إلغاء', more: 'تحميل المزيد', activity: 'النشاط', overdue: 'متأخرة', upcoming: 'قادمة', completed: 'مكتملة', cancelled: 'ملغاة' },
  fr: { assignment: 'Attribution', current: 'Agent actuel', reason: 'Motif', unassigned: 'Non attribué', choose: 'Choisir un agent', search: 'Chercher un agent', moreAgents: 'Plus d’agents', reassign: 'Mettre à jour', assignmentHistory: 'Historique des attributions', notes: 'Note interne', addNote: 'Ajouter une note', followups: 'Suivis', due: 'Échéance', priority: 'Priorité', note: 'Détails', create: 'Créer un suivi', edit: 'Modifier', save: 'Enregistrer', complete: 'Terminer', cancel: 'Annuler', more: 'Afficher plus', activity: 'Activité', overdue: 'En retard', upcoming: 'À venir', completed: 'Terminé', cancelled: 'Annulé' },
  en: { assignment: 'Assignment', current: 'Current agent', reason: 'Reason', unassigned: 'Unassigned', choose: 'Choose agent', search: 'Search agents', moreAgents: 'More agents', reassign: 'Update assignment', assignmentHistory: 'Assignment history', notes: 'Internal note', addNote: 'Add note', followups: 'Follow-ups', due: 'Due at', priority: 'Priority', note: 'Task details', create: 'Create follow-up', edit: 'Edit', save: 'Save', complete: 'Complete', cancel: 'Cancel', more: 'Load more', activity: 'Activity', overdue: 'Overdue', upcoming: 'Upcoming', completed: 'Completed', cancelled: 'Cancelled' },
} as const;
const activityLabels = {
  ar: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'الأتمتة طلبت مراجعة بشرية', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'اكتملت المراجعة البشرية',
    AUTOMATION_HANDOFF_REQUESTED:'الأتمتة حوّلت المحادثة إلى موظف',CONVERSATION_RETURNED_TO_AI:'عاد التحكم في المحادثة إلى AI',CONVERSATION_CLOSED:'أُغلقت المحادثة',
    CONVERSATION_REOPENED_BY_INBOUND:'أُعيد فتح المحادثة بعد ورود رسالة',RETURNING_LEAD_REOPENED:'أُعيد فتح سجل العميل المحتمل بعد ورود رسالة' },
  en: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'Automation requested a human review', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'Human review completed',
    AUTOMATION_HANDOFF_REQUESTED:'Automation handed off the conversation',CONVERSATION_RETURNED_TO_AI:'Conversation returned to AI',CONVERSATION_CLOSED:'Conversation closed',
    CONVERSATION_REOPENED_BY_INBOUND:'Conversation reopened by an incoming message',RETURNING_LEAD_REOPENED:'Lead reopened by an incoming message' },
  fr: { AUTOMATION_HUMAN_REVIEW_REQUESTED: 'Vérification humaine demandée par l’automatisation', AUTOMATION_HUMAN_REVIEW_RESOLVED: 'Vérification humaine terminée',
    AUTOMATION_HANDOFF_REQUESTED:'Conversation transférée par l’automatisation',CONVERSATION_RETURNED_TO_AI:'Conversation rendue à l’IA',CONVERSATION_CLOSED:'Conversation clôturée',
    CONVERSATION_REOPENED_BY_INBOUND:'Conversation rouverte après réception d’un message',RETURNING_LEAD_REOPENED:'Prospect rouvert après réception d’un message' },
};

export function LeadWorkflow({ lead, role, locale, api, onChanged, activityRevision, section }: {
  lead: Lead; role: Role; locale: Locale; api: Api; onChanged: () => Promise<void>; activityRevision: number;
  section?: 'overview'|'followups'|'activity';
}) {
  const t = labels[locale];
  const taskCopy = followUpCopy[locale];
  const showOverview = !section || section==='overview';
  const showFollowups = !section || section==='followups';
  const showActivity = !section || section==='activity';
  const automaticClosure = { ar: 'أغلقت الأتمتة سجل العميل المحتمل', en: 'Lead closed by automation', fr: 'Prospect clôturé par l’automatisation' }[locale];
  const [followups, setFollowups] = useState<FollowUpTask[]>([]);
  const [followupCursor, setFollowupCursor] = useState<string | null>(null);
  const [activity, setActivity] = useState<History[]>([]);
  const [activityCursor, setActivityCursor] = useState<number | null>(null);
  const [category,setCategory]=useState('');
  const feedCategory=section==='overview'?'NOTES':category;
  const feedQuery=feedCategory?'category='+feedCategory:'';
  const timelineWords={
    ar:{filter:'نوع الحدث',all:'كل الأحداث',NOTES:'الملاحظات',ASSIGNMENT:'الإسناد والنقل',CONVERSATION:'المحادثات',TASK:'المتابعات',FINANCE:'الدفع والتسجيل',empty:'لا توجد أحداث مطابقة.'},
    en:{filter:'Event type',all:'All events',NOTES:'Notes',ASSIGNMENT:'Assignment and transfer',CONVERSATION:'Conversations',TASK:'Follow-ups',FINANCE:'Payments and enrollment',empty:'No matching events.'},
    fr:{filter:'Type d’événement',all:'Tous les événements',NOTES:'Notes',ASSIGNMENT:'Attribution et transfert',CONVERSATION:'Conversations',TASK:'Suivis',FINANCE:'Paiements et inscription',empty:'Aucun événement correspondant.'},
  }[locale];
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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(signal?:AbortSignal) {
    const options = signal ? {signal} : undefined;
    const [tasks, events, history] = await Promise.all([
      showFollowups ? api<Page<FollowUpTask>&{timezone:string}>(`/api/leads/${lead.id}/followups`,options) : null,
      showActivity||showOverview ? api<Page<History>>(`/api/leads/${lead.id}/activity?${feedQuery}`,options) : null,
      showActivity ? api<Page<Assignment>>(`/api/leads/${lead.id}/assignments`,options) : null,
    ]);
    if (signal?.aborted) return;
    if (tasks) {setFollowups(tasks.items);setFollowupCursor(tasks.nextCursor as string|null);setTimezone(tasks.timezone);}
    if (events) {setActivity(events.items);setActivityCursor(events.nextCursor as number|null);}
    if (history) {setAssignments(history.items);setAssignmentCursor(history.nextCursor as number|null);}
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(failure => {if (!controller.signal.aborted) setError(String(failure));});
    return () => controller.abort();
  }, [lead.id, section, activityRevision, feedQuery]);
  async function moreActivity(){
    if(busy||!activityCursor)return;
    setBusy(true);setError('');
    const query=new URLSearchParams(feedQuery);
    query.set('before',String(activityCursor));
    try {
      const page=await api<Page<History>>(`/api/leads/${lead.id}/activity?${query}`);
      setActivity(current=>[...current,...page.items]);
      setActivityCursor(page.nextCursor as number|null);
    }catch(failure){setError(String(failure));}
    finally{setBusy(false);}
  }
  useEffect(() => {
    if (role === 'AGENT' || !showOverview) return;
    let cancelled = false;
    const timer = window.setTimeout(() => { void api<Page<Agent>>(`/api/campaigns/${lead.campaign_id}/eligible-agents?q=${encodeURIComponent(agentQuery)}`)
      .then((page) => { if (!cancelled) { setAgents(page.items); setAgentCursor(page.nextCursor as string | null); } })
      .catch((failure) => { if (!cancelled) setError(String(failure)); }); }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [lead.id, lead.campaign_id, role, agentQuery, showOverview]);
  async function mutate(path: string, method: 'POST'|'PATCH', payload: object): Promise<boolean> {
    setBusy(true); setError('');
    try { await api(path, { method, body: JSON.stringify(payload) }); await onChanged(); await load(); return true; }
    catch (failure) {
      setError(path.endsWith('/followups') ? followUpError(locale,failure) : String(failure));
      if (path.endsWith('/followups')) await load().catch(()=>{});
      return false;
    } finally { setBusy(false); }
  }
  const time = (value: string) => new Date(value).toLocaleString(locale);
  return <div className="lead-workflow">
    {showFollowups && <AIFollowupSchedule key={lead.id} leadId={lead.id} locale={locale} api={api} />}
    {error && <p role="alert" className="error">{error}</p>}
    {showOverview && <>
    {role === 'SUPER_ADMIN' && <LeadBranchTransfer key={`${lead.id}:${lead.branch_id}`} lead={lead} locale={locale} api={api}
      onChanged={async () => { await onChanged(); await load(); }} />}
    <LeadAutomationReview key={`${lead.id}:${lead.version}`} leadId={lead.id} locale={locale} api={api}
      onResolved={() => void load().catch(failure => setError(String(failure)))} />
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
    <section className="panel"><h3>{t.notes}</h3><form className="workflow-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/leads/${lead.id}/notes`, 'POST', { text: note }).then((ok) => { if (ok) setNote(''); }); }}>
      <label>{t.notes}<textarea required maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} /></label><button disabled={busy}>{t.addNote}</button>
    </form>
    <ul className="timeline">{activity.map(item=><li key={item.id}>
      <span dir="auto">{String(item.detail.text??'')}</span><time dateTime={item.created_at}>{time(item.created_at)}</time>
    </li>)}</ul>
    {activityCursor&&<button type="button" className="secondary" onClick={()=>void moreActivity()}>{t.more}</button>}
    </section></>}
    {showActivity&&<details className="panel"><summary>{t.assignmentHistory}</summary><ul className="timeline">{assignments.map((item) => <li key={item.id}>
      <span>{item.old_agent_name ?? t.unassigned} → {item.new_agent_name ?? t.unassigned}
        {item.method==='AUTOMATION'?<small>{{ar:'إسناد آلي',en:'Assigned by automation',fr:'Attribution automatisée'}[locale]}</small>:
          item.reason&&<small>{item.reason}</small>}
      </span><time>{time(item.created_at)}</time>
    </li>)}</ul>{assignmentCursor && <button className="secondary" onClick={() => { void api<Page<Assignment>>(
      `/api/leads/${lead.id}/assignments?before=${assignmentCursor}`)
      .then((page) => { setAssignments((current) => [...current, ...page.items]); setAssignmentCursor(page.nextCursor as number | null); })
      .catch((failure) => setError(String(failure))); }}>{t.more}</button>}</details>}
    {showFollowups && <section className="panel"><h3>{t.followups}</h3>
      {timezone&&<p>{taskCopy.zone} <bdi>{timezone}</bdi></p>}
      <form className="workflow-form" onSubmit={(event) => { event.preventDefault(); if(!timezone)return;void mutate(`/api/leads/${lead.id}/followups`, 'POST',
        { dueLocal:dueAt,timezone,note: taskNote, priority }).then((ok) => { if (ok) { setDueAt(''); setTaskNote(''); } }); }}>
        <label>{t.due}<input type="datetime-local" required value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        <label>{t.priority}<select value={priority} onChange={(event) => setPriority(event.target.value)}><FollowUpPriorityOptions locale={locale}/></select></label>
        <label>{t.note}<input maxLength={4000} value={taskNote} onChange={(event) => setTaskNote(event.target.value)} /></label>
        <button disabled={busy||!timezone}>{t.create}</button>
      </form>
      <div className="table-scroll"><table><thead><tr><th>{t.due}</th><th>{t.priority}</th><th>{t.note}</th><th></th></tr></thead><tbody>
        {followups.map((item) => <tr key={item.id}><td>{new Date(item.due_at).toLocaleString(locale,{timeZone:timezone??undefined})}<small>{item.status === 'OPEN' ?
          new Date(item.due_at) < new Date() ? t.overdue : t.upcoming : item.status === 'COMPLETED' ? t.completed : t.cancelled}</small></td>
          <td>{taskCopy[item.priority]}</td><td>{item.note ?? '—'}{item.kind==='AUTOMATION'&&<small>{{ar:'أُنشئت بالأتمتة',en:'Created by automation',fr:'Créé par automatisation'}[locale]}</small>}
            {timezone && <FollowUpTaskResult item={item} locale={locale} timezone={timezone}/>}</td>
          <td><FollowUpHistory id={item.id} version={item.version} locale={locale} api={api} timezone={timezone??undefined}/>
            <FollowUpNotificationStatus api={api} locale={locale} taskId={item.id} role={role}/>
            {timezone && <FollowUpTaskActions locale={locale} api={api} item={item} timezone={timezone}
              onChanged={() => Promise.all([onChanged(),load()]).then(()=>{}).catch(failure=>setError(String(failure)))}/>}</td></tr>)}</tbody></table></div>
      {followupCursor && <button className="secondary" onClick={() => { void api<Page<FollowUpTask>>(
        `/api/leads/${lead.id}/followups?cursor=${encodeURIComponent(followupCursor)}`)
        .then((page) => { setFollowups((current) => [...current, ...page.items]); setFollowupCursor(page.nextCursor as string | null); })
        .catch((failure) => setError(String(failure))); }}>{t.more}</button>}
    </section>}
    {showActivity && <section className="panel"><h3>{t.activity}</h3>
      <label className="inline-field">{timelineWords.filter}<select value={category} disabled={busy} onChange={event=>{setActivity([]);setActivityCursor(null);setCategory(event.target.value);}}>
        <option value="">{timelineWords.all}</option>
        {(['NOTES','ASSIGNMENT','CONVERSATION','TASK','FINANCE'] as const).map(value=><option key={value} value={value}>{timelineWords[value]}</option>)}
      </select></label>
      {!activity.length&&<p>{timelineWords.empty}</p>}<ul className="timeline">{activity.map((item) => <li key={item.id}>
      <span>{item.event_type === 'LIFECYCLE_CHANGED' && item.detail.source === 'AUTOMATION' && item.detail.to === 'CLOSED'
        ? automaticClosure : item.event_type==='LIFECYCLE_CHANGED' && item.detail.source==='RETURNING_INBOUND'
          ? activityLabels[locale].RETURNING_LEAD_REOPENED : activityLabels[locale][item.event_type as keyof typeof activityLabels.en] ?? item.event_type}
        {(item.event_type === 'NOTE_ADDED' || item.event_type === 'AUTOMATION_HUMAN_REVIEW_RESOLVED') &&
          <small>{String(item.detail.text ?? '')}</small>}
        {['CONVERSATION_RETURNED_TO_AI','CONVERSATION_CLOSED'].includes(item.event_type)&&typeof item.detail.reason==='string'&&<small>{item.detail.reason}</small>}</span><time>{time(item.created_at)}</time>
    </li>)}</ul>{activityCursor && <button className="secondary" onClick={()=>void moreActivity()}>{t.more}</button>}</section>}
  </div>;
}
