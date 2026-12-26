import { useEffect, useRef, useState } from 'react';
import { Icon, WorkflowMotif, type IconName } from './WorkspaceIcons';
import { MessagingInboundReview } from './MessagingInboundReview.js';
import { SourceSubmissions } from './SourceSubmissions.js';
import { waitingText } from './waiting-time.js';

type Locale = 'ar' | 'en' | 'fr';
type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Destination = 'leads' | 'followups' | 'analytics' | 'notifications' | 'integrationCatalog' | 'bankOversight' | 'contactReviews';
export type DashboardDrillDown = {
  leadFilters?:Record<string,string>;
  bucket?:'OVERDUE'|'TODAY';
  achievement?:'ENROLLMENTS'|'PAYMENT_CONFIRMATIONS';
  paymentMode?:'LIVE'|'TEST';
  integrationAlertsOnly?:boolean;
};
type PaymentMode = 'LIVE' | 'TEST';
type LeadPreview = { id: string; contactName: string | null; campaignName: string; updatedAt: string };
type Snapshot = {
  asOf: string; todayFrom:string; timezone: string;
  counts: Record<'total' | 'active' | 'newToday' | 'unassigned' | 'handoffs' | 'awaitingReply' | 'dueToday' | 'overdue'
    | 'pendingPayment' | 'monthlyConfirmedPayments' | 'monthlyEnrollments', string> & { integrationAlerts: string | null };
  recent: LeadPreview[];
  needsHuman: (LeadPreview & { handoff: boolean; needsReply: boolean; waitingSince: string })[];
  inboundReview: { connectionId: string; name: string; waiting: string; waitingSince: string }[];
  bankReview: { waiting: string; waitingSince: string } | null;
  requestReview: { campaignId: string | null; connectionId: string | null; name: string | null; waiting: string; waitingSince: string }[];
  nextTasks: { id: string; leadId: string; dueAt: string; priority: string; contactName: string | null; campaignName: string }[];
  workload: { id: string; name: string; openLeads: string }[];
  branches: { id: string; name: string; leads: string }[];
};

const words = {
  en: { refresh: 'Refresh dashboard', loading: 'Loading dashboard', error: 'Could not load the dashboard. Try refreshing.',
    empty: 'No items in this scope.', mode: 'Financial record mode', live: 'Live records', test: 'Test records', asOf: 'Updated',
    total: 'Total leads', active: 'Active leads', newToday: 'New leads today', assignedToday: 'Assigned to me today', unassigned: 'Unassigned leads',
    handoffs: 'Leads needing a handoff', awaitingReply: 'Leads awaiting a reply', dueToday: 'Follow-ups due today', overdue: 'Overdue follow-ups',
    pendingPayment: 'Leads with payment pending', monthlyConfirmedPayments: 'Payments confirmed this month', monthlyEnrollments: 'Enrollments this month', integrationAlerts: 'Integration alerts',
    recent: 'Recently updated leads', conversations: 'Conversations needing staff', tasks: 'Next follow-ups', workload: 'Active leads by agent',
    branches: 'Leads by branch', lead: 'Lead', time: 'Time', priority: 'Priority', reply: 'Reply needed',
    leads: 'Open leads', followups: 'Open follow-ups', analytics: 'View analytics and performance', notifications: 'Open notifications',
    integrationCatalog: 'Open integrations', anonymous: 'Lead without a contact name', LOW: 'Low', NORMAL: 'Normal', HIGH: 'High' },
  ar: { refresh: 'تحديث لوحة العمل', loading: 'جارٍ تحميل لوحة العمل', error: 'تعذّر تحميل لوحة العمل. حاول التحديث.',
    empty: 'لا عناصر في هذا النطاق.', mode: 'وضع السجلات المالية', live: 'السجلات الحية', test: 'سجلات الاختبار', asOf: 'آخر تحديث',
    total: 'إجمالي العملاء المحتملين', active: 'العملاء المحتملون النشطون', newToday: 'عملاء محتملون جدد اليوم', assignedToday: 'أُسندت إليّ اليوم', unassigned: 'عملاء محتملون غير مسندين',
    handoffs: 'عملاء بانتظار تسلّم المحادثة', awaitingReply: 'عملاء ينتظرون ردًا', dueToday: 'متابعات تستحق اليوم', overdue: 'متابعات متأخرة',
    pendingPayment: 'عملاء محتملون تنتظر الدفع', monthlyConfirmedPayments: 'المدفوعات المؤكدة هذا الشهر', monthlyEnrollments: 'التسجيلات هذا الشهر', integrationAlerts: 'تنبيهات التكاملات',
    recent: 'سجلات جرى تحديثها مؤخرًا', conversations: 'محادثات تحتاج موظفًا', tasks: 'المتابعات التالية', workload: 'العملاء المحتملون النشطون حسب الوكيل',
    branches: 'العملاء المحتملون حسب الفرع', lead: 'العميل المحتمل', time: 'الوقت', priority: 'الأولوية', reply: 'بانتظار الرد',
    leads: 'فتح العملاء المحتملين', followups: 'فتح المتابعات', analytics: 'عرض التحليلات والأداء', notifications: 'فتح الإشعارات',
    integrationCatalog: 'فتح التكاملات', anonymous: 'عميل محتمل دون اسم جهة اتصال', LOW: 'منخفضة', NORMAL: 'عادية', HIGH: 'مرتفعة' },
  fr: { refresh: 'Actualiser le tableau de bord', loading: 'Chargement du tableau de bord', error: 'Impossible de charger le tableau de bord. Réessayez.',
    empty: 'Aucun élément dans ce périmètre.', mode: 'Mode des données financières', live: 'Données réelles', test: 'Données de test', asOf: 'Actualisé',
    total: 'Total des prospects', active: 'Prospects actifs', newToday: 'Nouveaux prospects aujourd’hui', assignedToday: 'Attribués à moi aujourd’hui', unassigned: 'Prospects non attribués',
    handoffs: 'Prospects à transférer', awaitingReply: 'Prospects en attente d’une réponse', dueToday: 'Suivis dus aujourd’hui', overdue: 'Suivis en retard',
    pendingPayment: 'Prospects avec paiement en attente', monthlyConfirmedPayments: 'Paiements confirmés ce mois-ci', monthlyEnrollments: 'Inscriptions ce mois-ci', integrationAlerts: 'Alertes d’intégration',
    recent: 'Prospects récemment actualisés', conversations: 'Conversations nécessitant un agent', tasks: 'Prochains suivis', workload: 'Prospects actifs par agent',
    branches: 'Prospects par agence', lead: 'Prospect', time: 'Heure', priority: 'Priorité', reply: 'Réponse attendue',
    leads: 'Ouvrir les prospects', followups: 'Ouvrir les suivis', analytics: 'Voir les analyses et les performances', notifications: 'Ouvrir les notifications',
    integrationCatalog: 'Ouvrir les intégrations', anonymous: 'Prospect sans nom de contact', LOW: 'Basse', NORMAL: 'Normale', HIGH: 'Haute' },
};
const matchingWords={
  ar:{title:'رسائل تنتظر الربط بعميل',help:'لم تُربط هذه الرسائل يقينًا بعميل محتمل واحد، ولن يراها أي موظف حتى تربطها.',open:'مراجعة الرسائل'},
  en:{title:'Messages waiting to be matched',help:'These messages had no certain match to one lead. No agent sees them until you match them.',open:'Review messages'},
  fr:{title:'Messages à associer',help:'Ces messages ne correspondent pas avec certitude à un seul prospect. Aucun agent ne les voit tant que vous ne les associez pas.',open:'Examiner les messages'},
};
const requestWords={
  ar:{title:'طلبات لم تصبح عملاء بعد',help:'تحتاج هذه الطلبات إلى قرار، مثل اختيار جهة الاتصال الصحيحة. لن يراها أي موظف حتى تُحسم.',manual:'عملاء أُدخلوا يدويًا',open:'مراجعة الطلبات'},
  en:{title:'Requests that are not leads yet',help:'These requests need a decision, such as choosing the right contact. No agent sees them until then.',manual:'Leads entered by hand',open:'Review requests'},
  fr:{title:'Demandes pas encore converties en prospects',help:'Ces demandes attendent une décision, par exemple le choix du bon contact. Aucun agent ne les voit avant.',manual:'Prospects saisis à la main',open:'Examiner les demandes'},
};
const bankWords={
  ar:{title:'تحويلات بنكية تحتاج مراجعة',help:'ظهرت هذه التحويلات في البنك ولم تؤكد أي دفعة.',open:'مراجعة التحويلات'},
  en:{title:'Bank transfers to review',help:'The bank shows these transfers, and they confirmed no payment.',open:'Review transfers'},
  fr:{title:'Virements à examiner',help:'La banque montre ces virements, qui n’ont confirmé aucun paiement.',open:'Examiner les virements'},
};
const priorityTitle={ar:'أولويات العمل',en:'Operational priorities',fr:'Priorités opérationnelles'};
const snapshotTitle={ar:'حالة العمل',en:'Workload snapshot',fr:'Aperçu de l’activité'};
const financialTitle={ar:'الدفع والتسجيل',en:'Payments and enrollments',fr:'Paiements et inscriptions'};
const priorityLead={ar:'راجع المحادثات التي تنتظر ردًا والمتابعات المتأخرة.',en:'Review conversations awaiting a reply and overdue follow-ups.',fr:'Consultez les conversations en attente de réponse et les suivis en retard.'};

export function Dashboard({ locale, role, name, branchName, api, onNavigate, onOpenLead, testFinancialVisibility }: {
  locale: Locale; role: Role; name:string; branchName?:string; api: Api;
  onNavigate: (destination:Destination, drillDown?:DashboardDrillDown) => void;
  onOpenLead: (id:string, section?:'overview'|'conversation'|'followups') => void;
  testFinancialVisibility?: boolean;
}) {
  const t = words[locale];
  const [data, setData] = useState<Snapshot | null>(null);
  const [mode, setMode] = useState<PaymentMode>('LIVE');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [snapshotMode,setSnapshotMode]=useState<PaymentMode>();
  const [matching,setMatching]=useState<string>();
  const [requests,setRequests]=useState<string>();
  const current = useRef<AbortController | null>(null);
  const personal = role === 'AGENT';
  const canChooseFinancialMode = !personal || testFinancialVisibility;
  const reportMode = canChooseFinancialMode ? mode : 'LIVE';

  async function load(paymentMode: PaymentMode) {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setFailed(false);
    try {
      const result = await api<Snapshot>('/api/dashboard?paymentMode=' + paymentMode, { signal: request.signal });
      if (!request.signal.aborted){setData(result);setSnapshotMode(paymentMode);}
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => { void load(reportMode); return () => current.current?.abort(); }, [api, reportMode]);

  const number = (value: string) => new Intl.NumberFormat(locale).format(BigInt(value));
  const timing=new Intl.DateTimeFormat(locale,{timeZone:data?.timezone,dateStyle:'short',timeStyle:'short'});
  const time=(value:string)=>timing.format(new Date(value));
  const destinations: Exclude<Destination,'bankOversight'|'contactReviews'>[] = ['leads', 'notifications', 'analytics'];
  if (!personal) destinations.push('integrationCatalog');
  const metrics: (keyof Snapshot['counts'])[] = personal ? [] : ['total','active','unassigned','integrationAlerts'];
  const financial: (keyof Snapshot['counts'])[] = personal ? ['pendingPayment','monthlyConfirmedPayments'] : ['pendingPayment','monthlyConfirmedPayments','monthlyEnrollments'];
  const headline: {name:keyof Snapshot['counts']; icon:IconName; tone:string}[] = [
    {name:'newToday',icon:'people',tone:'violet'}, {name:'handoffs',icon:'spark',tone:'cyan'},
    {name:'dueToday',icon:'clock',tone:'amber'}, personal
      ? {name:'monthlyEnrollments',icon:'check',tone:'green'} : {name:'unassigned',icon:'leads',tone:'green'},
  ];
  const workloadMax = data?.workload.reduce((max,item)=>Math.max(max,Number(item.openLeads)),1) ?? 1;
  const openLead = (id: string, name: string | null, campaign: string, tab?:'conversation'|'followups') => <>
    <button className="link" onClick={() => onOpenLead(id,tab)}>{name ?? t.anonymous}</button><small>{campaign}</small>
  </>;

  function metric(name:keyof Snapshot['counts'],icon?:IconName,tone?:string){
    const monthly=name==='monthlyEnrollments'||name==='monthlyConfirmedPayments';
    const amount=data?.counts[name];
    const action=drillDown(name);
    const content=<>
    <span className="dashboard-metric-label">
      <small>{personal&&name==='newToday'?t.assignedToday:t[name]}</small>
      {icon&&<span className="dashboard-metric-icon"><Icon name={icon}/></span>}
    </span>
    <strong>{amount==null || (monthly||name==='pendingPayment') && snapshotMode!==reportMode ?'—':number(amount)}</strong>
    </>;
    return action?<button key={name} type="button" className="secondary dashboard-metric-action" data-dashboard-metric={name} data-tone={tone}
      disabled={(monthly||name==='pendingPayment')&&snapshotMode!==reportMode} onClick={action}>{content}</button>
      :<div key={name} data-dashboard-metric={name} data-tone={tone}>{content}</div>;
  }
  function drillDown(name:keyof Snapshot['counts']):(()=>void)|undefined {
    const leads=(leadFilters:Record<string,string>)=>()=>onNavigate('leads',{leadFilters});
    switch(name){
      case 'total':return leads({});
      case 'active':return leads({lifecycle:'OPEN'});
      case 'unassigned':return leads({lifecycle:'OPEN',unassigned:'YES'});
      case 'newToday':return data
        ? leads(personal?{lifecycle:'OPEN',assignedFrom:data.todayFrom,assignedTo:data.asOf}:{from:data.todayFrom,to:data.asOf})
        : undefined;
      case 'handoffs':return leads({lifecycle:'OPEN',humanQueue:'HANDOFF',sort:'WAITING'});
      case 'awaitingReply':return leads({lifecycle:'OPEN',humanQueue:'REPLY',sort:'WAITING'});
      case 'dueToday':return ()=>onNavigate('followups',{bucket:'TODAY'});
      case 'overdue':return ()=>onNavigate('followups',{bucket:'OVERDUE'});
      case 'pendingPayment':return leads({lifecycle:'OPEN',pendingPayment:'YES',paymentMode:reportMode});
      case 'integrationAlerts':return ()=>onNavigate('integrationCatalog',{integrationAlertsOnly:true});
      case 'monthlyEnrollments':return ()=>onNavigate('analytics',{achievement:'ENROLLMENTS',paymentMode:reportMode});
      case 'monthlyConfirmedPayments':return ()=>onNavigate('analytics',{achievement:'PAYMENT_CONFIRMATIONS',paymentMode:reportMode});
      default:return undefined;
    }
  }
  const greeting={ar:'مرحبًا،',en:'Welcome,',fr:'Bonjour,'}[locale];
  const heading=personal?<>{greeting} <bdi>{name}</bdi></>:role==='MANAGER'&&branchName?<bdi>{branchName}</bdi>:priorityTitle[locale];
  return <section data-dashboard>
    <div className="dashboard-controls">
      {data&&<span>{t.asOf} <time dateTime={data.asOf}>{time(data.asOf)}</time> · <bdi>{data.timezone}</bdi></span>}
      <div className="actions">
        {canChooseFinancialMode&&<label>{t.mode}<select aria-label={t.mode} value={reportMode} onChange={event => setMode(event.target.value as PaymentMode)}>
          <option value="LIVE">{t.live}</option><option value="TEST">{t.test}</option>
        </select></label>}
        <button className="secondary" disabled={busy} onClick={() => void load(reportMode)}>{t.refresh}</button>
      </div>
    </div>
    {busy && <p role="status" className="loading">{t.loading}</p>}
    {failed && <p role="alert" className="error">{t.error}</p>}
    <section className="dashboard-focus">
      <div className="dashboard-focus-body">
        <h2><Icon name="spark"/>{heading}</h2>
        <p>{priorityLead[locale]}</p>
        {data&&<div className="dashboard-priorities">{(['awaitingReply','overdue'] as const).map(name=>metric(name))}</div>}
      </div>
      <div className="dashboard-focus-side">
        <WorkflowMotif locale={locale}/>
        <button className="dashboard-action" onClick={()=>onNavigate('followups')}><Icon name="arrow" directional/>{t.followups}</button>
      </div>
    </section>
    {data && <>
      <div className="dashboard-headline">{headline.map(({name,icon,tone})=>metric(name,icon,tone))}</div>
      <div className="dashboard-lanes">
      <section className="panel dashboard-data"><h2><Icon name="clock"/>{t.tasks}</h2>
        {data.nextTasks.length ? <div className="table-scroll"><table><thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.time}</th><th scope="col">{t.priority}</th></tr></thead>
          <tbody>{data.nextTasks.map(task => <tr key={task.id} data-dashboard-task={task.id}>
            <td>{openLead(task.leadId, task.contactName, task.campaignName,'followups')}</td>
            <td><time dateTime={task.dueAt}>{time(task.dueAt)}</time></td><td>{t[task.priority as 'LOW' | 'NORMAL' | 'HIGH']}</td>
          </tr>)}</tbody></table></div> : <p>{t.empty}</p>}
      </section>
      <section className="panel dashboard-data"><h2><Icon name="chat"/>{t.conversations}</h2>
        {data.needsHuman.length ? <ul className="dashboard-queue">{data.needsHuman.map(lead => <li key={lead.id} data-dashboard-conversation={lead.id}>
          <div>{openLead(lead.id, lead.contactName, lead.campaignName,'conversation')}<small className="waiting-time">{waitingText(lead.waitingSince,locale,Date.parse(data.asOf))}</small></div>
          <span className="badge" data-tone="attention">{[lead.handoff && t.handoffs, lead.needsReply && t.reply].filter(Boolean).join(' · ')}</span>
        </li>)}</ul> : <p>{t.empty}</p>}
      </section>
      </div>
      {data.inboundReview.length>0 && <section className="panel dashboard-data" data-dashboard-matching><h2><Icon name="chat"/>{matchingWords[locale].title}</h2>
        <p>{matchingWords[locale].help}</p>
        <ul className="dashboard-queue">{data.inboundReview.map(queue=><li key={queue.connectionId}>
          <div><bdi>{queue.name}</bdi><small className="waiting-time">{waitingText(queue.waitingSince,locale,Date.parse(data.asOf))}</small></div>
          <span className="badge" data-tone="attention">{number(queue.waiting)}</span>
          <button className="secondary" aria-expanded={matching===queue.connectionId} onClick={()=>setMatching(open=>open===queue.connectionId?undefined:queue.connectionId)}>{matchingWords[locale].open}</button>
        </li>)}</ul>
        {matching&&data.inboundReview.some(queue=>queue.connectionId===matching)&&<MessagingInboundReview key={matching} connectionId={matching} locale={locale} api={api}/>}
      </section>}
      {data.requestReview.length>0 && <section className="panel dashboard-data" data-dashboard-requests><h2><Icon name="leads"/>{requestWords[locale].title}</h2>
        <p>{requestWords[locale].help}</p>
        <ul className="dashboard-queue">{data.requestReview.map(queue=>{const id=queue.campaignId??queue.connectionId;return <li key={id??'manual'}>
          <div><bdi>{queue.name??requestWords[locale].manual}</bdi><small className="waiting-time">{waitingText(queue.waitingSince,locale,Date.parse(data.asOf))}</small></div>
          <span className="badge" data-tone="attention">{number(queue.waiting)}</span>
          {id?<button className="secondary" aria-expanded={requests===id} onClick={()=>setRequests(open=>open===id?undefined:id)}>{requestWords[locale].open}</button>
            :<button className="secondary" onClick={()=>onNavigate('contactReviews')}>{requestWords[locale].open}</button>}
        </li>;})}</ul>
        {data.requestReview.filter(queue=>requests&&requests===(queue.campaignId??queue.connectionId)).map(queue=><SourceSubmissions key={requests} campaignId={queue.campaignId??undefined}
          connectionId={queue.connectionId??undefined} initialState="NEEDS_ATTENTION" locale={locale} api={api}/>)}
      </section>}
      {data.bankReview && <section className="panel dashboard-data" data-dashboard-bank><h2><Icon name="money"/>{bankWords[locale].title}</h2><p>{bankWords[locale].help}</p>
        <ul className="dashboard-queue"><li><div><small className="waiting-time">{waitingText(data.bankReview.waitingSince,locale,Date.parse(data.asOf))}</small></div>
          <span className="badge" data-tone="attention">{number(data.bankReview.waiting)}</span>
          <button className="secondary" onClick={()=>onNavigate('bankOversight',{paymentMode:reportMode})}>{bankWords[locale].open}</button></li></ul></section>}
      <div className="dashboard-lanes">
      <section className="panel dashboard-data"><h2><Icon name="leads"/>{t.recent}</h2>
        {data.recent.length ? <div className="table-scroll"><table><thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.time}</th></tr></thead>
          <tbody>{data.recent.map(lead => <tr key={lead.id} data-dashboard-lead={lead.id}>
            <td>{openLead(lead.id, lead.contactName, lead.campaignName)}</td><td><time dateTime={lead.updatedAt}>{time(lead.updatedAt)}</time></td>
          </tr>)}</tbody></table></div> : <p>{t.empty}</p>}
      </section>
      {!personal && <section className="panel dashboard-data"><h2><Icon name="people"/>{t.workload}</h2>{data.workload.length
        ? <ul className="dashboard-count-list">{data.workload.map(agent => <li key={agent.id}><button className="link" onClick={()=>onNavigate('leads',{leadFilters:{lifecycle:'OPEN',assignedAgentId:agent.id}})}><bdi>{agent.name}</bdi></button><strong>{number(agent.openLeads)}</strong>
          <meter aria-hidden="true" max={workloadMax} value={Number(agent.openLeads)}/></li>)}</ul> : <p>{t.empty}</p>}</section>}
      </div>
      <div className="dashboard-lanes">
        {!!metrics.length&&<section className="panel dashboard-data"><h2><Icon name="chart"/>{snapshotTitle[locale]}</h2><div className="dashboard-metrics">{metrics.map(name=>metric(name))}</div></section>}
        <section className="panel dashboard-data"><h2><Icon name="money"/>{financialTitle[locale]}</h2><div className="dashboard-metrics">{financial.map(name=>metric(name))}</div></section>
      </div>
      {role === 'SUPER_ADMIN' && <section className="panel dashboard-data"><h2><Icon name="building"/>{t.branches}</h2>{data.branches.length
        ? <ul className="dashboard-count-list">{data.branches.map(branch => <li key={branch.id}><button className="link" onClick={()=>onNavigate('leads',{leadFilters:{branchId:branch.id}})}><bdi>{branch.name}</bdi></button><strong>{number(branch.leads)}</strong></li>)}</ul> : <p>{t.empty}</p>}</section>}
    </>}
    <div className="dashboard-links">{destinations.map(destination=><button className="link" key={destination}
      onClick={()=>onNavigate(destination)}>{t[destination]}<Icon name="arrow" directional/></button>)}</div>
  </section>;
}
