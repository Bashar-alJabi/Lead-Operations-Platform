import { useEffect, useRef, useState } from 'react';
import { FollowUpHistory } from './FollowUpHistory.js';
import { FollowUpNotificationStatus } from './FollowUpNotifications.js';
import { ApiError } from './api.js';
import { Icon } from './WorkspaceIcons.js';
import {
  FollowUpDialog, FollowUpPriorityOptions, FollowUpTaskActions, FollowUpTaskResult, followUpCopy, followUpError,
  type FollowUpApi, type FollowUpLocale, type FollowUpRole, type FollowUpTask,
} from './FollowUpTaskActions.js';

const buckets = ['OVERDUE','TODAY','UPCOMING','COMPLETED'] as const;
export type FollowupBucket = typeof buckets[number];
type Status = FollowUpTask['status']|'ALL';
type QueueTask = FollowUpTask & {contact_name:string|null;campaign_name:string;timezone:string;bucket:FollowupBucket|'CANCELLED'};
type QueueResult = {items:QueueTask[];nextCursor:string|null;total:number;counts:{overdue:number;today:number;upcoming:number;completed:number}};
type AssignedLead = {id:string;contact_name:string|null;campaign_name:string;timezone:string};
type LeadPage = {items:AssignedLead[];nextCursor:string|null};

export type FollowupQueueProps = {
  locale:FollowUpLocale; api:FollowUpApi; role:FollowUpRole;
  onOpenLead:(id:string)=>void; onOpenChat?:(leadId:string)=>void;
  initialBucket?:FollowupBucket; initialLeadId?:string;
};

const copy = {
  en:{
    title:'Tasks & follow-ups',newTask:'New follow-up',schedule:'Schedule a follow-up',
    timeHint:'Due dates use the campaign’s time zone or the branch default.',search:'Search tasks',searchHint:'Search tasks or leads',
    lead:'Lead',leadPicker:'Assigned lead',searchLead:'Search assigned leads',chooseLead:'Choose a lead',noLeads:'No assigned leads found.',
    task:'Task / lead',campaign:'Campaign',actions:'Actions',openTask:'Open task',open:'Open lead',chat:'Open conversation',status:'Status',all:'All',
    from:'Due from',to:'Due through',invalidDates:'The start date must be on or before the end date.',
    loading:'Loading follow-ups…',empty:'No tasks match these filters.',failed:'Could not load follow-ups.',retry:'Retry',
    previous:'Previous page',next:'Next page',moreLeads:'More leads',clearLead:'Show all leads',
    range:(first:string,last:string,total:string)=>`${first}–${last} of ${total} tasks`,
  },
  ar:{
    title:'المهام والمتابعات',newTask:'متابعة جديدة',schedule:'جدولة متابعة',
    timeHint:'تُعرض المواعيد بتوقيت الحملة أو بتوقيت الفرع عند الوراثة.',search:'البحث في المهام',searchHint:'ابحث عن مهمة أو عميل محتمل',
    lead:'العميل المحتمل',leadPicker:'العميل المحتمل المسند',searchLead:'البحث في العملاء المحتملون المسندون',chooseLead:'اختر عميل محتمل',noLeads:'لا يوجد عملاء محتملون مسندون يطابقون البحث.',
    task:'المهمة والعميل المحتمل',campaign:'الحملة',actions:'الإجراءات',openTask:'فتح المهمة',open:'فتح العميل المحتمل',chat:'فتح المحادثة',status:'الحالة',all:'الكل',
    from:'الاستحقاق من',to:'الاستحقاق حتى',invalidDates:'يجب أن يسبق تاريخ البداية تاريخ النهاية أو يساويه.',
    loading:'جارٍ تحميل المتابعات…',empty:'لا توجد مهام مطابقة لهذه الفلاتر.',failed:'تعذّر تحميل المتابعات.',retry:'إعادة المحاولة',
    previous:'الصفحة السابقة',next:'الصفحة التالية',moreLeads:'المزيد من العملاء المحتملين',clearLead:'عرض جميع العملاء المحتملين',
    range:(first:string,last:string,total:string)=>`${first}–${last} من ${total} مهمة`,
  },
  fr:{
    title:'Tâches et suivis',newTask:'Nouveau suivi',schedule:'Planifier un suivi',
    timeHint:'Les échéances suivent le fuseau de la campagne ou celui de l’agence par défaut.',search:'Rechercher des tâches',searchHint:'Rechercher une tâche ou un prospect',
    lead:'Prospect',leadPicker:'Prospect attribué',searchLead:'Chercher des prospects attribués',chooseLead:'Choisir un prospect',noLeads:'Aucun prospect attribué trouvé.',
    task:'Tâche / prospect',campaign:'Campagne',actions:'Actions',openTask:'Ouvrir la tâche',open:'Ouvrir le prospect',chat:'Ouvrir la conversation',status:'Statut',all:'Tous',
    from:'Échéance à partir du',to:'Échéance jusqu’au',invalidDates:'La date de début doit précéder ou égaler la date de fin.',
    loading:'Chargement des suivis…',empty:'Aucune tâche ne correspond à ces filtres.',failed:'Impossible de charger les suivis.',retry:'Réessayer',
    previous:'Page précédente',next:'Page suivante',moreLeads:'Autres prospects',clearLead:'Afficher tous les prospects',
    range:(first:string,last:string,total:string)=>`${first}–${last} sur ${total} tâches`,
  },
} as const;

function useDebouncedQuery(value:string) {
  const [delayed,setDelayed] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(value),250);
    return () => window.clearTimeout(timer);
  },[value]);
  return delayed;
}

function CreateFollowUp({locale,api,onClose,onCreated}:{
  locale:FollowUpLocale; api:FollowUpApi; onClose:()=>void; onCreated:()=>void;
}) {
  const t = copy[locale], text = followUpCopy[locale];
  const [search,setSearch] = useState('');
  const [selected,setSelected] = useState<AssignedLead|null>(null);
  const [leadPage,setLeadPage] = useState<LeadPage|null>(null);
  const [cursor,setCursor] = useState<string|null>(null);
  const [due,setDue] = useState('');
  const [priority,setPriority] = useState('NORMAL');
  const [note,setNote] = useState('');
  const [error,setError] = useState('');
  const [readError,setReadError] = useState('');
  const [pending,setPending] = useState(true);
  const [saving,setSaving] = useState(false);
  const [revision,setRevision] = useState(0);
  const delayed = useDebouncedQuery(search);
  useEffect(() => {
    if (delayed!==search) return;
    const controller = new AbortController();
    const query = new URLSearchParams({q:delayed});
    if (cursor) query.set('cursor',cursor);
    setPending(true);
    setReadError('');
    void api<LeadPage>(`/api/followups/assigned-leads?${query}`,{signal:controller.signal}).then(page => {
      if (controller.signal.aborted) return;
      setLeadPage(existing => cursor&&existing ? {
        items:[...existing.items,...page.items.filter(item=>!existing.items.some(previous=>previous.id===item.id))],
        nextCursor:page.nextCursor,
      } : page);
    }).catch(failure => {
      if (!controller.signal.aborted) setReadError(failure instanceof ApiError && failure.status===429 ? failure.message : t.failed);
    }).finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  },[api,cursor,delayed,revision,search,t.failed]);
  const leads = leadPage?.items ?? [];
  const options = selected && !leads.some(item=>item.id===selected.id) ? [selected,...leads] : leads;
  async function submit() {
    if (!selected || saving) return;
    setError('');
    setSaving(true);
    try {
      await api(`/api/leads/${selected.id}/followups`,{method:'POST',
        body:JSON.stringify({dueLocal:due,timezone:selected.timezone,priority,note})});
      onCreated();
    } catch (failure) {
      setError(followUpError(locale,failure));
      if (failure instanceof ApiError && [403,404,409].includes(failure.status)) {
        setSelected(null);setCursor(null);setLeadPage(null);setRevision(n=>n+1);
      }
    } finally {setSaving(false);}
  }
  return <FollowUpDialog title={t.schedule} locale={locale} busy={saving} onClose={onClose}>
    <form className="follow-up-form" onSubmit={event => {event.preventDefault(); void submit();}}>
      <label>{t.searchLead}<input type="search" autoFocus maxLength={200} value={search} onChange={event => {
        setSearch(event.target.value);setPending(true);setCursor(null);setLeadPage(null);
      }}/></label>
      <label>{t.leadPicker}<select required value={selected?.id ?? ''} onChange={event=>setSelected(options.find(lead=>lead.id===event.target.value)??null)}>
        <option value="">{t.chooseLead}</option>
        {options.map(lead=><option key={lead.id} value={lead.id}>{lead.contact_name ?? t.lead} · {lead.campaign_name}</option>)}
      </select></label>
      {pending && <p role="status">{t.loading}</p>}
      {!pending && !readError && !options.length && <p>{t.noLeads}</p>}
      {readError && <p role="alert" className="error">{readError} <button type="button" className="link" onClick={()=>setRevision(n=>n+1)}>{t.retry}</button></p>}
      {leadPage?.nextCursor && <button className="link" type="button" disabled={pending} onClick={()=>setCursor(leadPage.nextCursor)}>{t.moreLeads}</button>}
      {selected && <p>{text.zone} <bdi>{selected.timezone}</bdi></p>}
      <label>{text.due}<input type="datetime-local" value={due} required onChange={event=>setDue(event.target.value)}/></label>
      <label>{text.priority}<select value={priority} onChange={event=>setPriority(event.target.value)}><FollowUpPriorityOptions locale={locale}/></select></label>
      <label>{text.note}<textarea maxLength={4000} value={note} onChange={event=>setNote(event.target.value)}/></label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button type="submit" disabled={!selected||saving}>{text.create}</button></div>
    </form>
  </FollowUpDialog>;
}


export function FollowupQueue({locale,api,role,onOpenLead,onOpenChat,initialBucket,initialLeadId}:FollowupQueueProps) {
  const t = copy[locale], text = followUpCopy[locale];
  const [bucket,setBucket] = useState<FollowupBucket|undefined>(initialBucket);
  const [status,setStatus] = useState<Status>(initialBucket==='COMPLETED'?'COMPLETED':'OPEN');
  const [leadId,setLeadId] = useState(initialLeadId);
  const [priority,setPriority] = useState('');
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [search,setSearch] = useState('');
  const [pageIndex,setPageIndex]=useState(1);
  const [pageSize,setPageSize]=useState(20);
  const [revision,setRevision] = useState(0);
  const [creating,setCreating] = useState(false);
  const createTrigger=useRef<HTMLButtonElement>(null);
  const [result,setResult] = useState<{request:string;counterScope:string;page:QueueResult}|null>(null);
  const [error,setError] = useState<{request:string;message:string}|null>(null);
  const delayed = useDebouncedQuery(search);
  const query = new URLSearchParams();
  if (leadId) query.set('leadId',leadId);
  if (priority) query.set('priority',priority);
  if (from) query.set('from',from);
  if (to) query.set('to',to);
  if (delayed.trim()) query.set('q',delayed.trim());
  const counterScope = query.toString() + '#' + revision;
  query.set('status',status);
  query.set('limit',String(pageSize));
  if (bucket) query.set('bucket',bucket);
  query.set('page',String(pageIndex));
  const url = '/api/followups?' + query;
  const request = url + '#' + revision;
  const invalidDates = Boolean(from && to && from>to);
  useEffect(() => {
    if (invalidDates || search!==delayed) return;
    const controller = new AbortController();
    void api<QueueResult>(url,{signal:controller.signal}).then(page=>{
      if (!controller.signal.aborted) {
        const last=Math.max(1,Math.ceil(page.total/pageSize));
        if(pageIndex>last){setPageIndex(last);return;}
        setResult({request,counterScope,page});setError(null);
      }
    }).catch(failure=>{
      if (!controller.signal.aborted) setError({request,message:failure instanceof ApiError && failure.status===429 ? failure.message : t.failed});
    });
    return () => controller.abort();
  },[api,url,request,counterScope,invalidDates,search,delayed,t.failed,pageIndex,pageSize]);
  const page = !invalidDates&&search===delayed&&result?.request===request ? result.page : null;
  const problem = error?.request===request ? error.message : '';
  const counts = search===delayed && result?.counterScope===counterScope ? result.page.counts : null;
  const number = new Intl.NumberFormat(locale);
  const restart=()=>setPageIndex(1);
  const lastPage=Math.max(1,Math.ceil((page?.total??0)/pageSize));
  const pageNumbers=[...new Set([1,pageIndex-1,pageIndex,pageIndex+1,lastPage])].filter(index=>index>=1&&index<=lastPage).sort((a,b)=>a-b);
  const pagination={
    ar:{size:'الصفوف لكل صفحة',page:'صفحة'},en:{size:'Rows per page',page:'Page'},fr:{size:'Lignes par page',page:'Page'},
  }[locale];
  function applyBucket(filter:FollowupBucket) {
    const active = bucket===filter;
    setBucket(active?undefined:filter);
    setStatus(!active&&filter==='COMPLETED'?'COMPLETED':'OPEN');
    restart();
  }
  function refresh() {restart();setRevision(n=>n+1);}

  return <section className="followup-workspace" aria-label={t.title}>
    <header className="follow-up-heading">
      <p>{t.timeHint}</p>
      <button ref={createTrigger} type="button" onClick={()=>setCreating(true)}><Icon name="plus"/>{t.newTask}</button>
    </header>
    <div className="follow-up-counters">
      {buckets.map(filter=><button key={filter} className="secondary" type="button" aria-pressed={bucket===filter} onClick={()=>applyBucket(filter)}>
        <span>{text[filter]} <Icon name="arrow" directional/></span>
        <strong>{counts ? number.format(counts[filter.toLowerCase() as keyof QueueResult['counts']]) : '—'}</strong>
      </button>)}
    </div>
    <section className="panel follow-up-results">
      <div className="follow-up-filters">
        <label>{t.search}<input type="search" maxLength={200} placeholder={t.searchHint} value={search} onChange={event=>{setSearch(event.target.value);restart();}}/></label>
        <label>{t.status}<select value={status} onChange={event=>{setStatus(event.target.value as Status);setBucket(undefined);restart();}}>
          <option value="OPEN">{text.OPEN}</option><option value="COMPLETED">{text.COMPLETED}</option>
          <option value="CANCELLED">{text.CANCELLED}</option><option value="ALL">{t.all}</option>
        </select></label>
        <label>{text.priority}<select value={priority} onChange={event=>{setPriority(event.target.value);restart();}}>
          <option value="">{t.all}</option><FollowUpPriorityOptions locale={locale}/>
        </select></label>
        <label>{t.from}<input type="date" value={from} max={to||undefined} onChange={event=>{setFrom(event.target.value);restart();}}/></label>
        <label>{t.to}<input type="date" value={to} min={from||undefined} onChange={event=>{setTo(event.target.value);restart();}}/></label>
      </div>
      {leadId && <button type="button" className="link" onClick={()=>{setLeadId(undefined);restart();}}>{t.clearLead}</button>}
      {invalidDates ? <p className="error" role="alert">{t.invalidDates}</p> : problem ?
        <p className="error" role="alert">{problem} <button type="button" className="link" onClick={refresh}>{t.retry}</button></p>
        : !page && <p role="status">{t.loading}</p>}
      {page?.items.length===0 && <p className="empty">{t.empty}</p>}
      {page && page.items.length>0 && <div className="table-scroll"><table>
        <thead><tr><th scope="col">{t.task}</th><th scope="col">{t.campaign}</th><th scope="col">{text.due}</th>
          <th scope="col">{text.priority}</th><th scope="col">{t.actions}</th></tr></thead>
        <tbody>{page.items.map(item => <tr key={item.id}>
          <td><strong><bdi>{item.note || text.emptyNote}</bdi></strong><small><bdi>{item.contact_name ?? t.lead}</bdi></small>
            <small>{item.kind==='AUTOMATION' ? text.automation : ['MANUAL','HUMAN'].includes(item.kind) ? text.manual : item.kind}</small>
            <FollowUpTaskResult item={item} locale={locale} timezone={item.timezone}/></td>
          <td><bdi>{item.campaign_name}</bdi></td>
          <td><time dateTime={item.due_at}>{new Date(item.due_at).toLocaleString(locale,{timeZone:item.timezone})}</time>
            <small><bdi>{item.timezone}</bdi></small><span className="badge" data-tone={item.bucket==='OVERDUE'?'attention':item.bucket==='COMPLETED'?'positive':'neutral'}>{text[item.bucket]}</span></td>
          <td><span className="badge" data-tone={item.priority==='HIGH'?'attention':'neutral'}>{text[item.priority]}</span></td>
          <td><details className="follow-up-row-actions" name="follow-up-row-actions">
            <summary aria-label={t.openTask} title={t.openTask}><span aria-hidden="true">⋯</span></summary>
            <div className="follow-up-row-commands">
              <FollowUpTaskActions item={item} timezone={item.timezone} locale={locale} api={api} onChanged={refresh}/>
              <div className="actions"><button type="button" className="link" onClick={()=>onOpenLead(item.lead_id)}>{t.open}</button>
                {onOpenChat&&<button type="button" className="link" onClick={()=>onOpenChat(item.lead_id)}>{t.chat}</button>}</div>
              <FollowUpHistory id={item.id} version={item.version} locale={locale} api={api} timezone={item.timezone}/>
              <FollowUpNotificationStatus api={api} locale={locale} taskId={item.id} role={role}/>
            </div>
          </details></td>
        </tr>)}</tbody>
      </table></div>}
      {page && <footer className="follow-up-pagination">
        <span role="status">{t.range(number.format(page.items.length?(pageIndex-1)*pageSize+1:0),
          number.format(page.items.length?(pageIndex-1)*pageSize+page.items.length:0),number.format(page.total))}</span>
        <label>{pagination.size}<select value={pageSize} onChange={event=>{setPageSize(Number(event.target.value));restart();}}>
          {[10,20,50,100].map(size=><option key={size} value={size}>{number.format(size)}</option>)}
        </select></label>
        <div className="actions">
          <button type="button" className="secondary" disabled={pageIndex<=1} onClick={()=>setPageIndex(pageIndex-1)}>{t.previous}</button>
          {pageNumbers.map(index=><button type="button" className="secondary" aria-current={pageIndex===index?'page':undefined}
            aria-label={pagination.page+' '+number.format(index)} key={index} onClick={()=>setPageIndex(index)}>{number.format(index)}</button>)}
          <button type="button" className="secondary" disabled={pageIndex>=lastPage} onClick={()=>setPageIndex(pageIndex+1)}>{t.next}</button>
        </div>
      </footer>}
    </section>
    {creating && <CreateFollowUp locale={locale} api={api} onClose={()=>{
      setCreating(false);requestAnimationFrame(()=>createTrigger.current?.focus());
    }} onCreated={()=>{
      setCreating(false);refresh();requestAnimationFrame(()=>createTrigger.current?.focus());
    }}/>}
  </section>;
}
