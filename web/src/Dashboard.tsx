import { useEffect, useRef, useState } from 'react';

type Locale = 'ar' | 'en' | 'fr';
type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Destination = 'leads' | 'followups' | 'analytics' | 'notifications' | 'integrationCatalog';
type PaymentMode = 'LIVE' | 'TEST';
type LeadPreview = { id: string; contactName: string | null; campaignName: string; updatedAt: string };
type Snapshot = {
  asOf: string; timezone: string;
  counts: Record<'total' | 'active' | 'newToday' | 'unassigned' | 'handoffs' | 'awaitingReply' | 'dueToday' | 'overdue'
    | 'pendingPayment' | 'confirmedPayments' | 'enrollments', string> & { integrationAlerts: string | null };
  recent: LeadPreview[];
  needsHuman: (LeadPreview & { handoff: boolean; needsReply: boolean })[];
  nextTasks: { id: string; leadId: string; dueAt: string; priority: string; contactName: string | null; campaignName: string }[];
  workload: { id: string; name: string; openLeads: string }[];
  branches: { id: string; name: string; leads: string }[];
};

const words = {
  en: { refresh: 'Refresh dashboard', loading: 'Loading dashboard', error: 'Could not load the dashboard. Try refreshing.',
    empty: 'No items in this scope.', mode: 'Financial record mode', live: 'Live records', test: 'Test records', asOf: 'Updated',
    total: 'Total leads', active: 'Active leads', newToday: 'New leads today', assignedToday: 'Assigned to me today', unassigned: 'Unassigned leads',
    handoffs: 'AI handoffs', awaitingReply: 'Conversations awaiting reply', dueToday: 'Follow-ups due today', overdue: 'Overdue follow-ups',
    pendingPayment: 'Leads with payment pending', confirmedPayments: 'Confirmed payments', enrollments: 'Enrollments', integrationAlerts: 'Integration alerts',
    recent: 'Recently updated leads', conversations: 'Conversations needing staff', tasks: 'Next follow-ups', workload: 'Active leads by agent',
    branches: 'Leads by branch', lead: 'Lead', time: 'Time', priority: 'Priority', reply: 'Reply needed',
    leads: 'Open leads', followups: 'Open follow-ups', analytics: 'View analytics and performance', notifications: 'Open notifications',
    integrationCatalog: 'Open integrations', anonymous: 'Lead without a contact name', LOW: 'Low', NORMAL: 'Normal', HIGH: 'High' },
  ar: { refresh: 'تحديث لوحة العمل', loading: 'جارٍ تحميل لوحة العمل', error: 'تعذّر تحميل لوحة العمل. حاول التحديث.',
    empty: 'لا عناصر في هذا النطاق.', mode: 'وضع السجلات المالية', live: 'السجلات الحية', test: 'سجلات الاختبار', asOf: 'آخر تحديث',
    total: 'إجمالي الفرص', active: 'الفرص النشطة', newToday: 'فرص جديدة اليوم', assignedToday: 'أُسندت إليّ اليوم', unassigned: 'فرص غير مسندة',
    handoffs: 'إحالات الذكاء الاصطناعي', awaitingReply: 'محادثات تنتظر ردًا', dueToday: 'متابعات تستحق اليوم', overdue: 'متابعات متأخرة',
    pendingPayment: 'فرص تنتظر الدفع', confirmedPayments: 'مدفوعات مؤكدة', enrollments: 'التسجيلات', integrationAlerts: 'تنبيهات التكاملات',
    recent: 'الفرص المحدّثة مؤخرًا', conversations: 'محادثات تحتاج موظفًا', tasks: 'المتابعات التالية', workload: 'الفرص النشطة حسب الوكيل',
    branches: 'الفرص حسب الفرع', lead: 'الفرصة', time: 'الوقت', priority: 'الأولوية', reply: 'بانتظار الرد',
    leads: 'فتح الفرص', followups: 'فتح المتابعات', analytics: 'عرض التحليلات والأداء', notifications: 'فتح الإشعارات',
    integrationCatalog: 'فتح التكاملات', anonymous: 'فرصة دون اسم جهة اتصال', LOW: 'منخفضة', NORMAL: 'عادية', HIGH: 'مرتفعة' },
  fr: { refresh: 'Actualiser le tableau de bord', loading: 'Chargement du tableau de bord', error: 'Impossible de charger le tableau de bord. Réessayez.',
    empty: 'Aucun élément dans ce périmètre.', mode: 'Mode des données financières', live: 'Données réelles', test: 'Données de test', asOf: 'Actualisé',
    total: 'Total des prospects', active: 'Prospects actifs', newToday: 'Nouveaux prospects aujourd’hui', assignedToday: 'Attribués à moi aujourd’hui', unassigned: 'Prospects non attribués',
    handoffs: 'Transferts IA', awaitingReply: 'Conversations en attente de réponse', dueToday: 'Suivis dus aujourd’hui', overdue: 'Suivis en retard',
    pendingPayment: 'Prospects avec paiement en attente', confirmedPayments: 'Paiements confirmés', enrollments: 'Inscriptions', integrationAlerts: 'Alertes d’intégration',
    recent: 'Prospects récemment actualisés', conversations: 'Conversations nécessitant un agent', tasks: 'Prochains suivis', workload: 'Prospects actifs par agent',
    branches: 'Prospects par agence', lead: 'Prospect', time: 'Heure', priority: 'Priorité', reply: 'Réponse attendue',
    leads: 'Ouvrir les prospects', followups: 'Ouvrir les suivis', analytics: 'Voir les analyses et les performances', notifications: 'Ouvrir les notifications',
    integrationCatalog: 'Ouvrir les intégrations', anonymous: 'Prospect sans nom de contact', LOW: 'Basse', NORMAL: 'Normale', HIGH: 'Haute' },
};

export function Dashboard({ locale, role, api, onNavigate, onOpenLead }: {
  locale: Locale; role: Role; api: Api; onNavigate: (destination: Destination) => void; onOpenLead: (id: string) => void;
}) {
  const t = words[locale];
  const [data, setData] = useState<Snapshot | null>(null);
  const [mode, setMode] = useState<PaymentMode>('LIVE');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef<AbortController | null>(null);
  const personal = role === 'AGENT';

  async function load(paymentMode: PaymentMode) {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setFailed(false);
    setData(null);
    try {
      const result = await api<Snapshot>('/api/dashboard?paymentMode=' + paymentMode, { signal: request.signal });
      if (!request.signal.aborted) setData(result);
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => { void load(mode); return () => current.current?.abort(); }, [api, mode]);

  const number = (value: string) => new Intl.NumberFormat(locale).format(BigInt(value));
  const time = (value: string) => new Date(value).toLocaleString(locale, { timeZone: data?.timezone });
  const destinations: Destination[] = ['leads', 'followups', 'notifications', 'analytics'];
  if (!personal) destinations.push('integrationCatalog');
  const metrics: (keyof Snapshot['counts'])[] = personal
    ? ['active', 'newToday', 'awaitingReply', 'handoffs', 'dueToday', 'overdue', 'pendingPayment']
    : ['total', 'active', 'newToday', 'unassigned', 'awaitingReply', 'handoffs', 'dueToday', 'overdue', 'pendingPayment', 'confirmedPayments', 'enrollments', 'integrationAlerts'];
  const openLead = (id: string, name: string | null, campaign: string) => <>
    <button className="link" onClick={() => onOpenLead(id)}>{name ?? t.anonymous}</button><small>{campaign}</small>
  </>;

  return <section data-dashboard>
    <div className="panel">
      <div className="actions">
        <label>{t.mode}<select aria-label={t.mode} value={mode} onChange={event => setMode(event.target.value as PaymentMode)}>
          <option value="LIVE">{t.live}</option><option value="TEST">{t.test}</option>
        </select></label>
        <button className="secondary" disabled={busy} onClick={() => void load(mode)}>{t.refresh}</button>
      </div>
      {busy && <p role="status">{t.loading}</p>}
      {failed && <p role="alert" className="error">{t.error}</p>}
      {data && <>
        <p>{t.asOf} <time dateTime={data.asOf}>{time(data.asOf)}</time> · {data.timezone}</p>
        <div className="facts">{metrics.map(metric => <div key={metric} data-dashboard-metric={metric}>
          <small>{personal && metric === 'newToday' ? t.assignedToday : t[metric]}</small>
          <strong>{number(data.counts[metric] ?? '0')}</strong>
        </div>)}</div>
      </>}
      <div className="actions">{destinations.map(destination => <button className="link" key={destination}
        onClick={() => onNavigate(destination)}>{t[destination]}</button>)}</div>
    </div>
    {data && <>
      <section className="panel"><h2>{t.conversations}</h2>
        {data.needsHuman.length ? <div className="table-scroll"><table><thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.conversations}</th></tr></thead>
          <tbody>{data.needsHuman.map(lead => <tr key={lead.id} data-dashboard-conversation={lead.id}>
            <td>{openLead(lead.id, lead.contactName, lead.campaignName)}</td>
            <td>{[lead.handoff && t.handoffs, lead.needsReply && t.reply].filter(Boolean).join(' · ')}</td>
          </tr>)}</tbody></table></div> : <p>{t.empty}</p>}
      </section>
      <section className="panel"><h2>{t.tasks}</h2>
        {data.nextTasks.length ? <div className="table-scroll"><table><thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.time}</th><th scope="col">{t.priority}</th></tr></thead>
          <tbody>{data.nextTasks.map(task => <tr key={task.id} data-dashboard-task={task.id}>
            <td>{openLead(task.leadId, task.contactName, task.campaignName)}</td>
            <td><time dateTime={task.dueAt}>{time(task.dueAt)}</time></td><td>{t[task.priority as 'LOW' | 'NORMAL' | 'HIGH']}</td>
          </tr>)}</tbody></table></div> : <p>{t.empty}</p>}
      </section>
      <section className="panel"><h2>{t.recent}</h2>
        {data.recent.length ? <div className="table-scroll"><table><thead><tr><th scope="col">{t.lead}</th><th scope="col">{t.time}</th></tr></thead>
          <tbody>{data.recent.map(lead => <tr key={lead.id} data-dashboard-lead={lead.id}>
            <td>{openLead(lead.id, lead.contactName, lead.campaignName)}</td><td><time dateTime={lead.updatedAt}>{time(lead.updatedAt)}</time></td>
          </tr>)}</tbody></table></div> : <p>{t.empty}</p>}
      </section>
      {!personal && <section className="panel"><h2>{t.workload}</h2>{data.workload.length
        ? <ul>{data.workload.map(agent => <li key={agent.id}>{agent.name} · {number(agent.openLeads)}</li>)}</ul> : <p>{t.empty}</p>}</section>}
      {role === 'SUPER_ADMIN' && <section className="panel"><h2>{t.branches}</h2>{data.branches.length
        ? <ul>{data.branches.map(branch => <li key={branch.id}>{branch.name} · {number(branch.leads)}</li>)}</ul> : <p>{t.empty}</p>}</section>}
    </>}
  </section>;
}
