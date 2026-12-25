import { CompactControls } from './CompactControls.js';
import {FieldFilterValue} from './FieldFilterValue.js';
import type {FilterField} from './field-filter.js';
import {fieldFilterValue,fieldFilterInputValue} from './field-filter.js';
import { useEffect, useState } from 'react';
import { leadLabel } from './LeadLabels.js';
import { LeadFilterSelect } from './LeadFilterSelect.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type Branch = { id: string; name: string };
type Campaign = { id: string; name: string; branch_id: string };
type User = { id: string; name: string; role: string; branch_id: string | null };
type Field = FilterField & { id: string; label: string; options: { value: string; label: string; active: boolean }[] };
export type LeadColumn = 'contact'|'campaign'|'branch'|'lifecycle'|'owner'|'source'|'created_at'|'followup';
export function defaultLeadColumns(role:string): LeadColumn[] {
  if(role==='AGENT')return ['contact','campaign','lifecycle','followup'];
  if(role==='MANAGER')return ['contact','campaign','lifecycle','owner','followup'];
  return ['contact','campaign','branch','lifecycle','owner','followup'];
}
type SavedView = { id: string; owner_user_id: string; name: string; scope: string; filters: Record<string, string>; columns: LeadColumn[];
  fieldColumns?:string[]|null;fieldFilterUnavailable?:boolean };
type TableChoices = { items:{id:string;label:string}[];nextAfter:string|null };
const maxCampaignColumns=12;
const labels = {
  ar: { search: 'بحث بالاسم أو الهاتف أو البريد أو رقم العميل المحتمل', branch: 'الفرع', campaign: 'الحملة', agent: 'الوكيل', lifecycle: 'حالة العميل المحتمل', source: 'المصدر', from: 'من تاريخ', to: 'إلى تاريخ', followup: 'المتابعة', field: 'حقل الحملة', value: 'قيمة الحقل', all: 'الكل', noFollowup: 'بلا متابعة مفتوحة', overdue: 'متابعة متأخرة', upcoming: 'متابعة قادمة', apply: 'تطبيق الفلاتر', reset: 'إزالة الفلاتر', views: 'المشاهد المحفوظة', viewName: 'اسم المشهد', saveView: 'حفظ المشهد', removeView: 'حذف المشهد', scope: 'النطاق', personal: 'شخصي', sharedBranch: 'مشترك في الفرع', sharedOrg: 'مشترك في المؤسسة', more: 'المزيد', sort: 'الترتيب', newest: 'الأحدث أولاً', oldest: 'الأقدم أولاً', columns: 'الأعمدة الظاهرة', contact: 'جهة الاتصال', owner: 'المسؤول', created: 'تاريخ الإنشاء' },
  fr: { search: 'Nom, téléphone, e-mail ou ID', branch: 'Agence', campaign: 'Campagne', agent: 'Agent', lifecycle: 'Cycle', source: 'Source', from: 'Depuis', to: 'Jusqu’à', followup: 'Suivi', field: 'Champ', value: 'Valeur', all: 'Tous', noFollowup: 'Sans suivi ouvert', overdue: 'Suivi en retard', upcoming: 'Suivi à venir', apply: 'Appliquer', reset: 'Effacer', views: 'Vues enregistrées', viewName: 'Nom de la vue', saveView: 'Enregistrer la vue', removeView: 'Supprimer', scope: 'Portée', personal: 'Personnel', sharedBranch: 'Agence partagée', sharedOrg: 'Organisation partagée', more: 'Plus', sort: 'Tri', newest: 'Plus récent', oldest: 'Plus ancien', columns: 'Colonnes visibles', contact: 'Contact', owner: 'Responsable', created: 'Créé le' },
  en: { search: 'Name, phone, email or lead ID', branch: 'Branch', campaign: 'Campaign', agent: 'Agent', lifecycle: 'Lifecycle', source: 'Source', from: 'From', to: 'To', followup: 'Follow-up', field: 'Campaign field', value: 'Field value', all: 'All', noFollowup: 'No open follow-up', overdue: 'Overdue follow-up', upcoming: 'Upcoming follow-up', apply: 'Apply filters', reset: 'Clear filters', views: 'Saved views', viewName: 'View name', saveView: 'Save view', removeView: 'Delete view', scope: 'Scope', personal: 'Personal', sharedBranch: 'Shared with branch', sharedOrg: 'Shared with organization', more: 'More', sort: 'Sort', newest: 'Newest first', oldest: 'Oldest first', columns: 'Visible columns', contact: 'Contact', owner: 'Owner', created: 'Created' },
} as const;
type FilterKey = 'unassigned'|'humanQueue'|'assignedFrom'|'assignedTo'|'conversationState'|'controller'|'payment'|'pendingPayment'|'enrollment'|'attention'|'paymentMode'|'q'|'branchId'|'campaignId'|'assignedAgentId'|'lifecycle'|'sourceKind'|'from'|'to'|'fieldId'|'fieldValue'|'followup'|'sort';
type Filter = Record<FilterKey, string>;
const empty: Filter = { unassigned:'',humanQueue:'',assignedFrom:'',assignedTo:'',conversationState:'',controller:'',payment:'',pendingPayment:'',enrollment:'',attention:'',paymentMode:'',q: '', branchId: '', campaignId: '', assignedAgentId: '', lifecycle: '', sourceKind: '', from: '', to: '', followup: '', fieldId: '', fieldValue: '', sort: 'CREATED_DESC' };

function readFilter(query: string): Filter {
  const values = Object.fromEntries(new URLSearchParams(query));
  const localDate = (date: string | undefined) => {
    if (!date) return '';
    const value = new Date(date);
    return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0,16);
  };
  // A waiting queue starts with whoever has waited longest.
  return {...empty,...(values.humanQueue?{sort:'WAITING'}:{}),...values,from:localDate(values.from),to:localDate(values.to),
    fieldValue:values.fieldValue ? fieldFilterInputValue(JSON.parse(values.fieldValue)) : ''};
}

function normalizeQuery(query: string): string {
  const params = new URLSearchParams(query);
  if (!params.has('sort')) params.set('sort',params.has('humanQueue')?'WAITING':'CREATED_DESC');
  params.sort();
  return params.toString();
}

export function LeadSearch({ locale, branches, campaigns, users, currentUser, api, onSearch, onClearResults, columns, onColumns,
  appliedQuery, appliedFieldColumns, pending, retryAfter, onInvalidate }: {
  locale: Locale; branches: Branch[]; campaigns: Campaign[]; users: User[];
  currentUser: { id: string; role: string; branchId: string | null; testFinancialVisibility?: boolean }; api: Api;
  onSearch: (query: string,fieldColumns:string[]|null) => Promise<void>; onClearResults: () => void;
  columns: LeadColumn[]; onColumns: (columns: LeadColumn[]) => void;
  appliedQuery:string; appliedFieldColumns:string[]|null; pending:boolean; retryAfter:number; onInvalidate:()=>void;
}) {
  const t = labels[locale];
  const extra={ar:{state:'حالة المحادثة',controller:'المتحكم بالمحادثة',payment:'الدفع',enrollment:'التسجيل',attention:'الانتباه',mode:'وضع السجلات المالية',paid:'دفع مؤكد',none:'بلا تأكيد',enrolled:'تسجيل مؤكد',yes:'تحتاج انتباهًا',no:'لا تحتاج انتباهًا'},en:{state:'Conversation state',controller:'Conversation controller',payment:'Payment',enrollment:'Enrollment',attention:'Attention',mode:'Financial record mode',paid:'Confirmed payment',none:'No confirmation',enrolled:'Confirmed enrollment',yes:'Needs attention',no:'No attention flag'},fr:{state:'État de conversation',controller:'Contrôle de conversation',payment:'Paiement',enrollment:'Inscription',attention:'Attention',mode:'Mode des données financières',paid:'Paiement confirmé',none:'Sans confirmation',enrolled:'Inscription confirmée',yes:'À examiner',no:'Sans alerte'}}[locale];
  const [form, setForm] = useState<Filter>(()=>readFilter(appliedQuery));
  const [autoApply, setAutoApply] = useState(false);
  const [fields, setFields] = useState<Field[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewCursor, setViewCursor] = useState<string | null>(null);
  const [viewName, setViewName] = useState('');
  const [viewScope, setViewScope] = useState<'PERSONAL'|'BRANCH'|'ORGANIZATION'>('PERSONAL');
  const [fieldColumns,setFieldColumns]=useState<string[]|null>(appliedFieldColumns);
  const [optionNames,setOptionNames]=useState<Record<string,string>>({});
  const [tableChoices,setTableChoices]=useState<(TableChoices&{campaignId:string})|null>(null);
  const choices=tableChoices?.campaignId===form.campaignId ? tableChoices : null;
  const checkedFieldColumns=fieldColumns??choices?.items.slice(0,maxCampaignColumns).map(field=>field.id)??[];
  const tableWords={ar:{columns:'أعمدة الحملة',more:'المزيد من حقول الحملة'},en:{columns:'Campaign columns',more:'More campaign fields'},
    fr:{columns:'Colonnes de campagne',more:'Autres champs de campagne'}}[locale];
  const searchExample={ar:'أو اسم الحملة أو الفرع أو المسؤول أو قيمة حقل ظاهر',en:'Or campaign, branch, owner, or a visible field value',fr:'Ou campagne, agence, responsable ou valeur d’un champ visible'}[locale];
  const allColumnOptions: { value: LeadColumn; label: string }[] = [
    { value: 'contact', label: t.contact }, { value: 'campaign', label: t.campaign },
    { value: 'branch', label: t.branch }, { value: 'lifecycle', label: t.lifecycle },
    { value: 'owner', label: t.owner }, { value: 'source', label: t.source },
    { value: 'created_at', label: t.created }, { value: 'followup', label: t.followup },
  ];
  const columnOptions=allColumnOptions.filter(({value})=>
    (value!=='branch'||currentUser.role==='SUPER_ADMIN')&&(value!=='owner'||currentUser.role!=='AGENT'));
  async function loadViews(cursor?: string) {
    const result = await api<{ items: SavedView[]; nextCursor: string | null }>(
      `/api/lead-views${cursor ? '?cursor=' + encodeURIComponent(cursor) : ''}`);
    setViews((current) => cursor ? [...current, ...result.items] : result.items);
    setViewCursor(result.nextCursor);
  }
  const [viewOpen, setViewOpen] = useState(false);
  useEffect(() => { if(viewOpen) void loadViews().catch((failure) => setError(String(failure))); }, [currentUser.id,viewOpen]);
  useEffect(()=>{
    if(!form.campaignId){setTableChoices(null);return;}
    const campaignId=form.campaignId;
    let cancelled=false;
    void api<TableChoices>(`/api/campaigns/${campaignId}/table-fields`)
      .then(page=>{if(!cancelled)setTableChoices({...page,campaignId});})
      .catch(failure=>{if(!cancelled){setTableChoices(null);setError(String(failure));}});
    return ()=>{cancelled=true;};
  },[form.campaignId,currentUser.id,currentUser.role,currentUser.branchId]);
  async function moreTableChoices(){
    if(!choices?.nextAfter) return;
    const {campaignId,nextAfter}=choices;
    try{
      const page=await api<TableChoices>(`/api/campaigns/${campaignId}/table-fields?after=${encodeURIComponent(nextAfter)}`);
      setTableChoices(previous=>previous?.campaignId===campaignId&&previous.nextAfter===nextAfter
        ? {...page,campaignId,items:[...previous.items,...page.items]} : previous);
    }catch(failure){setError(String(failure));}
  }
  useEffect(() => {
    if (!form.campaignId) { setFields([]); return; }
    let cancelled = false;
    void api<{ items: Field[] }>(`/api/campaigns/${form.campaignId}/filter-fields`)
      .then((result) => { if (!cancelled) setFields(result.items); })
      .catch((failure) => { if (!cancelled) setError(String(failure)); });
    return () => { cancelled = true; };
  }, [form.campaignId]);
  const field = fields.find((item) => item.id === form.fieldId);
  const set = (key: FilterKey, value: string) => {
    onInvalidate(); setAutoApply(true);
    if(key==='campaignId'||key==='branchId')setFieldColumns(null);
    setForm((current) => ({ ...current, [key]: value,
      ...(key === 'branchId' ? {campaignId:'',assignedAgentId:''} : {}),
      ...(key === 'campaignId' || key === 'branchId' ? { fieldId: '', fieldValue: '' } : {}),
      ...(key === 'fieldId' ? { fieldValue: '' } : {}),
      ...(key === 'humanQueue' ? { sort: value ? 'WAITING' : current.sort==='WAITING' ? 'CREATED_DESC' : current.sort } : {}),
    }));
  };
  const select = (key: FilterKey, title: string, values: { value: string; label: string }[]) =>
    <label>{title}<select aria-label={title} value={form[key]} onChange={(event) => set(key, event.target.value)}>
      <option value="">{t.all}</option>{values.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>;
  function buildQuery(next: Filter) {
      const query = new URLSearchParams();
      for (const key of ['q','branchId','campaignId','assignedAgentId','unassigned','humanQueue','assignedFrom','assignedTo','lifecycle','sourceKind','followup','sort','conversationState','controller','payment','pendingPayment','enrollment','attention','paymentMode'] as FilterKey[])
        if (next[key].trim()) query.set(key, next[key].trim());
      if (next.from) query.set('from', new Date(next.from).toISOString());
      if (next.to) query.set('to', new Date(next.to).toISOString());
      if (next.fieldId && next.fieldValue !== '') {
        query.set('fieldId', next.fieldId);
        const current = fields.find((item) => item.id === next.fieldId);
        const value=fieldFilterValue(current,next.fieldValue);
        query.set('fieldValue', JSON.stringify(value));
      }
      return query;
  }
  const stagedQuery=normalizeQuery(buildQuery(form).toString());
  const stagedColumns=form.campaignId?fieldColumns:null;
  const filterChanged=stagedQuery!==normalizeQuery(appliedQuery) || JSON.stringify(stagedColumns)!==JSON.stringify(appliedFieldColumns);
  const filtersReady=!(form.fieldId && form.fieldValue!=='' && !field) && !(form.from && form.to && form.from>form.to);
  async function submit(query: string, selected: string[] | null) {
    setAutoApply(false); setError('');
    try { await onSearch(query,selected); }
    catch (failure) { setError(String(failure)); }
  }
  useEffect(()=>{
    if(!autoApply || !filterChanged || retryAfter>0 || !filtersReady) return;
    const timer=window.setTimeout(()=>void submit(stagedQuery,stagedColumns),280);
    return ()=>window.clearTimeout(timer);
  },[autoApply,filterChanged,stagedQuery,stagedColumns,filtersReady,retryAfter]);
  async function saveView() {
    setBusy(true); setError('');
    try {
      const filters = Object.fromEntries(buildQuery(form).entries());
      await api('/api/lead-views', { method: 'POST', body: JSON.stringify({ name: viewName,
        scope: viewScope, ...(viewScope === 'BRANCH' && currentUser.role === 'SUPER_ADMIN' ? { branchId: form.branchId } : {}),
        filters, columns,...(form.campaignId&&(fieldColumns!==null||choices)?{fieldColumns:checkedFieldColumns}:{}) }) });
      setViewName(''); await loadViews();
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  async function applyView(viewId: string) {
    setBusy(true); setError('');
    try {
      onInvalidate(); setAutoApply(false);
      const view=await api<SavedView>(`/api/lead-views/${viewId}`);
      if(view.fieldFilterUnavailable){
        onClearResults();
        setForm(empty);
        setFieldColumns(null);
        setError({ar:'تعذّر فتح المشهد لأن حقل الفلتر لم يعد متاحًا لك.',en:'The saved view uses a filter field you can no longer access.',
          fr:'Cette vue utilise un champ de filtre auquel vous n’avez plus accès.'}[locale]);
        return;
      }
      const query = new URLSearchParams(view.filters);
      setForm(readFilter(query.toString()));
      const visible=view.columns?.filter(column=>columnOptions.some(option=>option.value===column));
      onColumns(visible?.length?visible:defaultLeadColumns(currentUser.role));
      const selected=view.fieldColumns??null;
      setFieldColumns(selected);
      await onSearch(query.toString(),selected);
    }
    catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  const moreFilters={ar:'مرشحات إضافية',en:'More filters',fr:'Autres filtres'}[locale];
  const viewEditor={ar:'حفظ العرض الحالي',en:'Save current view',fr:'Enregistrer la vue actuelle'}[locale];
  const searchNames={ar:{campaigns:'البحث في الحملات',agents:'البحث عن الموظف'},
    en:{campaigns:'Search campaigns',agents:'Search agents'},fr:{campaigns:'Rechercher des campagnes',agents:'Rechercher des agents'}}[locale];
  const searchScope=new URLSearchParams({limit:'30',...(form.branchId?{branchId:form.branchId}:{})});
  const quick={
    ar:{label:'عروض سريعة',open:'المفتوحة',overdue:'متأخرة',attention:'تحتاج مراجعة',unassigned:'غير مسندة',active:'الفلاتر النشطة',remove:'إزالة',loading:'جارٍ تحديث النتائج',retry:'إعادة البحث'},
    en:{label:'Quick views',open:'Open leads',overdue:'Overdue',attention:'Needs attention',unassigned:'Unassigned',active:'Active filters',remove:'Remove',loading:'Updating results',retry:'Retry search'},
    fr:{label:'Vues rapides',open:'Prospects ouverts',overdue:'En retard',attention:'À examiner',unassigned:'Non attribués',active:'Filtres actifs',remove:'Retirer',loading:'Actualisation des résultats',retry:'Réessayer la recherche'},
  }[locale];
  const queueNames={
    ar:{HANDOFF:'بانتظار تسلّم المحادثة',REPLY:'بانتظار الرد',assigned:'وقت الإسناد',longest:'الأطول انتظارًا'},
    en:{HANDOFF:'Waiting for handoff',REPLY:'Waiting for a reply',assigned:'Assigned at',longest:'Longest wait first'},
    fr:{HANDOFF:'Transfert attendu',REPLY:'Réponse attendue',assigned:'Date d’attribution',longest:'Attente la plus longue'},
  }[locale];
  const quickFilters:{key:FilterKey;value:string;label:string}[]=[
    {key:'lifecycle',value:'OPEN',label:quick.open},{key:'followup',value:'OVERDUE',label:quick.overdue},
    {key:'humanQueue',value:'REPLY',label:queueNames.REPLY},{key:'attention',value:'YES',label:quick.attention},
    ...(currentUser.role==='AGENT'?[]:[{key:'unassigned' as const,value:'YES',label:quick.unassigned}]),
  ];
  const pendingLabel={ar:'الدفع قيد الانتظار',en:'Payment pending',fr:'Paiement en attente'}[locale];
  const activeFilters: [FilterKey,string][] = [
    ['q',form.q],['branchId',branches.find(item=>item.id===form.branchId)?.name??''],
    ['campaignId',optionNames[form.campaignId]??campaigns.find(item=>item.id===form.campaignId)?.name??(form.campaignId?t.campaign:'')],
    ['assignedAgentId',optionNames[form.assignedAgentId]??users.find(item=>item.id===form.assignedAgentId)?.name??(form.assignedAgentId?t.agent:'')],
    ...(['lifecycle','sourceKind','conversationState','controller','paymentMode'] as const).map(key=>[key,form[key]?leadLabel(form[key],locale):''] as [FilterKey,string]),
    ['followup',form.followup==='NONE'?t.noFollowup:form.followup==='OVERDUE'?t.overdue:form.followup==='UPCOMING'?t.upcoming:''],
    ['unassigned',form.unassigned?quick.unassigned:''],['attention',form.attention==='YES'?extra.yes:form.attention?extra.no:''],
    ['humanQueue',form.humanQueue==='HANDOFF'||form.humanQueue==='REPLY'?queueNames[form.humanQueue]:''],
    ['assignedFrom',form.assignedFrom?queueNames.assigned+' · '+t.from+' '+new Date(form.assignedFrom).toLocaleString(locale):''],
    ['assignedTo',form.assignedTo?queueNames.assigned+' · '+t.to+' '+new Date(form.assignedTo).toLocaleString(locale):''],
    ['payment',form.payment==='CONFIRMED'?extra.paid:form.payment?extra.none:''],['pendingPayment',form.pendingPayment?pendingLabel:''],
    ['enrollment',form.enrollment==='ENROLLED'?extra.enrolled:form.enrollment?extra.none:''],
    ['from',form.from?new Date(form.from).toLocaleString(locale):''],['to',form.to?new Date(form.to).toLocaleString(locale):''],
    ['fieldId',form.fieldId && form.fieldValue ? field?.label??t.field : ''],['sort',form.sort==='CREATED_ASC'?t.oldest:''],
  ];
  return <section className="panel lead-query-panel">
    <div className="actions lead-quick-views" aria-label={quick.label}>
      {quickFilters.map(item=><button type="button" className="secondary" key={item.key}
        aria-pressed={form[item.key]===item.value} onClick={()=>set(item.key,form[item.key]===item.value?'':item.value)}>{item.label}</button>)}
      <button type="button" className="secondary" aria-expanded={viewOpen} onClick={()=>setViewOpen(value=>!value)}>{t.views}</button>
    </div>
    <form className="lead-search-form" onSubmit={(event) => {
      event.preventDefault();
      if(filterChanged && filtersReady && !retryAfter) void submit(stagedQuery,stagedColumns);
    }}>
    <label>{t.search}<input value={form.q} maxLength={200} placeholder={searchExample} onChange={(event) => set('q', event.target.value)} /></label>
    <CompactControls label={{ar:'فلاتر القائمة',en:'List filters',fr:'Filtres de liste'}[locale]}>
    {currentUser.role==='SUPER_ADMIN' && select('branchId', t.branch, branches.map((item) => ({ value: item.id, label: item.name })))}
    <LeadFilterSelect title={t.campaign} searchLabel={searchNames.campaigns} locale={locale} api={api} value={form.campaignId}
      url={'/api/campaigns?'+searchScope} options={campaigns.filter(item=>!form.branchId||item.branch_id===form.branchId)}
      onChange={item=>{if(item)setOptionNames(current=>({...current,[item.id]:item.name}));set('campaignId',item?.id??'');}}/>
    {currentUser.role!=='AGENT'&&<LeadFilterSelect title={t.agent} searchLabel={searchNames.agents} locale={locale} api={api} value={form.assignedAgentId}
      url={'/api/users?'+searchScope+'&role=AGENT'} options={users.filter(item=>item.role==='AGENT'&&(!form.branchId||item.branch_id===form.branchId))}
      onChange={item=>{if(item)setOptionNames(current=>({...current,[item.id]:item.name}));set('assignedAgentId',item?.id??'');}}/>}
    {select('lifecycle', t.lifecycle, ['OPEN','CLOSED','ARCHIVED'].map((value) => ({ value, label: leadLabel(value,locale) })))}
    {select('sourceKind', t.source, ['MANUAL','META','GENERIC_SOURCE','IMPORT_CSV','IMPORT_EXCEL','IMPORT_GOOGLE_SHEETS','MESSAGING_INBOUND'].map((value) => ({ value, label: leadLabel(value,locale) })))}
    {form.campaignId && select('fieldId', t.field, fields.map((item) => ({ value: item.id, label: item.label })))}
    {field && <label>{t.value}<FieldFilterValue locale={locale} field={field} value={form.fieldValue} onChange={v=>set('fieldValue',v)} label={t.value} all={t.all}/></label>}
    <details className="lead-extra-filters"><summary>{moreFilters}</summary><div className="lead-extra-grid">
    {select('followup', t.followup, [{ value: 'NONE', label: t.noFollowup }, { value: 'OVERDUE', label: t.overdue },
      { value: 'UPCOMING', label: t.upcoming }])}
    {select('conversationState',extra.state,['AI_ACTIVE','AI_WAITING_FOR_LEAD','AI_HANDOFF_REQUIRED','WAITING_FOR_HUMAN','HUMAN_ACTIVE','CLOSED'].map(value=>({value,label:leadLabel(value,locale)})))}
    {select('controller',extra.controller,['AI','HUMAN','NONE'].map(value=>({value,label:leadLabel(value,locale)})))}
    {select('payment',extra.payment,[{value:'CONFIRMED',label:extra.paid},{value:'NONE',label:extra.none}])}
    {select('pendingPayment',pendingLabel,[{value:'YES',label:pendingLabel}])}
    {select('enrollment',extra.enrollment,[{value:'ENROLLED',label:extra.enrolled},{value:'NONE',label:extra.none}])}
    {select('attention',extra.attention,[{value:'YES',label:extra.yes},{value:'NO',label:extra.no}])}
    {(currentUser.role!=='AGENT' || currentUser.testFinancialVisibility) && select('paymentMode',extra.mode,['TEST','LIVE'].map(value=>({value,label:leadLabel(value,locale)})))}
    {select('sort', t.sort, [{ value: 'CREATED_DESC', label: t.newest }, { value: 'CREATED_ASC', label: t.oldest },
      ...(form.humanQueue ? [{ value:'WAITING',label:queueNames.longest }] : [])])}
    <label>{t.from}<input type="datetime-local" value={form.from} onChange={(event) => set('from', event.target.value)} /></label>
    <label>{t.to}<input type="datetime-local" value={form.to} onChange={(event) => set('to', event.target.value)} /></label>
    </div></details>
    <details className="lead-extra-filters lead-columns"><summary>{t.columns}</summary>
    <fieldset className="lead-column-options" aria-label={t.columns}>{columnOptions.map((option) =>
      <label key={option.value}><input type="checkbox" checked={columns.includes(option.value)}
        disabled={columns.length === 1 && columns.includes(option.value)}
        onChange={(event) => onColumns(event.target.checked ? [...columns, option.value] : columns.filter((value) => value !== option.value))} />{option.label}</label>)}</fieldset>
    {choices&&choices.items.length>0&&<fieldset className="lead-column-options"><legend>{tableWords.columns}</legend>
      {choices.items.map(field=><label key={field.id}><input type="checkbox" data-campaign-field-column={field.id}
        checked={checkedFieldColumns.includes(field.id)} disabled={checkedFieldColumns.length>=maxCampaignColumns&&!checkedFieldColumns.includes(field.id)}
        onChange={event=>{onInvalidate();setAutoApply(true);setFieldColumns(event.target.checked?[...checkedFieldColumns,field.id]:checkedFieldColumns.filter(id=>id!==field.id));}}/>{field.label}</label>)}
      {choices.nextAfter&&<button className="secondary" type="button" disabled={busy} onClick={()=>void moreTableChoices()}>{tableWords.more}</button>}
    </fieldset>}
    </details>
    </CompactControls>
  </form>
  {!filtersReady && form.from && form.to && <p role="alert" className="error">{{ar:'يجب أن يسبق تاريخ البدء تاريخ الانتهاء.',en:'The start must be before the end.',fr:'Le début doit précéder la fin.'}[locale]}</p>}
  {activeFilters.some(([,value])=>value) && <div className="actions lead-active-filters" aria-label={quick.active}>
    {activeFilters.filter(([,value])=>value).map(([key,value])=><button key={key} type="button" className="secondary"
      aria-label={quick.remove+' '+value} onClick={()=>set(key,key==='sort'?(form.humanQueue?'WAITING':'CREATED_DESC'):'')}>{value} <span aria-hidden="true">×</span></button>)}
    <button className="link" type="button" onClick={()=>{onInvalidate();setAutoApply(true);setForm(empty);setFieldColumns(null);}}>{t.reset}</button>
  </div>}
  {pending&&<p role="status" className="loading">{quick.loading}</p>}
  {filterChanged&&filtersReady&&!pending&&!retryAfter&&!autoApply&&<button type="button" className="secondary" onClick={()=>void submit(stagedQuery,stagedColumns)}>{quick.retry}</button>}
  {viewOpen && <div className="saved-view-controls">
  {views.length>0&&<div className="actions"><strong>{t.views}</strong>
    {views.map((view) => <span key={view.id} className="saved-view-item"><button className="secondary" type="button" disabled={busy}
      onClick={() => void applyView(view.id)}>{view.name}</button>{view.owner_user_id === currentUser.id && <button className="link"
      disabled={busy} onClick={() => { setBusy(true); void api(`/api/lead-views/${view.id}`, { method: 'DELETE' })
        .then(() => loadViews()).catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{t.removeView}</button>}</span>)}
    {viewCursor && <button className="secondary" onClick={() => void loadViews(viewCursor).catch((failure) => setError(String(failure)))}>{t.more}</button>}
  </div>}
  <details className="lead-extra-filters saved-view-editor"><summary>{viewEditor}</summary>
  <form className="lead-search-form" onSubmit={(event) => { event.preventDefault(); void saveView(); }}>
    <label>{t.viewName}<input required maxLength={100} value={viewName} onChange={(event) => setViewName(event.target.value)} /></label>
    <label>{t.scope}<select value={viewScope} onChange={(event) => setViewScope(event.target.value as typeof viewScope)}>
      <option value="PERSONAL">{t.personal}</option>{currentUser.role !== 'AGENT' && <option value="BRANCH">{t.sharedBranch}</option>}
      {currentUser.role === 'SUPER_ADMIN' && <option value="ORGANIZATION">{t.sharedOrg}</option>}</select></label>
    <button disabled={busy}>{t.saveView}</button>
  </form></details></div>}{error && <p role="alert" className="error">{error}</p>}</section>;
}
