import { auditText } from './audit-text.js';
import { codeText } from './error-text.js';
import { stateText } from './state-text.js';
import {useEffect,useRef,useState} from 'react';

type Locale='ar'|'en'|'fr';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Kind='META'|'GENERIC_SOURCE'|'MESSAGING'|'PAYMENT'|'AI'|'GOOGLE'|'EMAIL';
export type IntegrationWorkspace=Kind|'IDENTITY_EMAIL'|'BANK_TRANSFER';
type Connection={
 id:string;kind:Kind;workspace:IntegrationWorkspace;provider:string;name:string;status:string;health:string;
 branchId:string|null;branchName:string|null;requiredAction:string|null;
 lastActivityAt:string|null;lastSyncAt:string|null;lastErrorCode:string|null;
};
type CatalogPage={items:Connection[];nextCursor:string|null};
type HistoryPage={items:{id:string;action:string;createdAt:string}[];nextBefore:string|null};

const labels={
 ar:{types:'نوع التكامل',all:'كل الأنواع',branches:'الفرع',scope:'النطاق',allBranches:'كل النطاقات المصرح بها',organization:'المؤسسة',
  name:'اسم الاتصال',provider:'المزوّد',status:'الحالة',health:'الصحة',activity:'آخر نشاط',sync:'آخر مزامنة',error:'آخر خطأ',
  action:'الإجراء المطلوب',manage:'فتح الإعدادات',add:'إضافة اتصال',choose:'اختر نوع الاتصال',history:'عرض السجل',
  close:'إغلاق السجل',activityHistory:'سجل الاتصال',empty:'لا اتصالات في هذا النطاق.',emptyHistory:'لا أحداث مسجلة.',refresh:'تحديث',more:'المزيد',loading:'جارٍ التحميل'},
 en:{types:'Integration type',all:'All types',branches:'Branch',scope:'Scope',allBranches:'All authorized scopes',organization:'Organization',
  name:'Connection name',provider:'Provider',status:'Status',health:'Health',activity:'Last activity',sync:'Last sync',error:'Last error',
  action:'Required action',manage:'Open setup',add:'Add connection',choose:'Choose a connection type',history:'View history',
  close:'Close history',activityHistory:'Connection history',empty:'No connections in this scope.',emptyHistory:'No recorded events.',refresh:'Refresh',more:'Load more',loading:'Loading'},
 fr:{types:'Type d’intégration',all:'Tous les types',branches:'Agence',scope:'Périmètre',allBranches:'Tous les périmètres autorisés',organization:'Organisation',
  name:'Nom de la connexion',provider:'Fournisseur',status:'Statut',health:'État de santé',activity:'Dernière activité',sync:'Dernière synchronisation',error:'Dernière erreur',
  action:'Action requise',manage:'Ouvrir la configuration',add:'Ajouter une connexion',choose:'Choisir un type de connexion',history:'Afficher l’historique',
  close:'Fermer l’historique',activityHistory:'Historique de la connexion',empty:'Aucune connexion dans ce périmètre.',emptyHistory:'Aucun événement enregistré.',refresh:'Actualiser',more:'Afficher plus',loading:'Chargement'},
};
const workspaces:Record<IntegrationWorkspace,Record<Locale,string>>={
 META:{ar:'مصادر Meta',en:'Meta sources',fr:'Sources Meta'},
 GENERIC_SOURCE:{ar:'مصادر Webhook',en:'Webhook sources',fr:'Sources webhook'},
 MESSAGING:{ar:'الرسائل',en:'Messaging',fr:'Messagerie'},
 PAYMENT:{ar:'الدفع',en:'Payments',fr:'Paiements'},
 BANK_TRANSFER:{ar:'التحويل المصرفي',en:'Bank transfer',fr:'Virement bancaire'},
 AI:{ar:'الذكاء الاصطناعي',en:'AI',fr:'IA'},
 GOOGLE:{ar:'Google Sheets',en:'Google Sheets',fr:'Google Sheets'},
 EMAIL:{ar:'بريد الإشعارات',en:'Notification email',fr:'Courriel de notification'},
 IDENTITY_EMAIL:{ar:'بريد الحسابات',en:'Account email',fr:'Courriel de compte'},
};
const stateLabels:Record<string,Record<Locale,string>>={
 NOT_CONFIGURED:{ar:'غير معدّ',en:'Not configured',fr:'Non configurée'},
 CONNECTED:{ar:'متصل',en:'Connected',fr:'Connectée'},
 WARNING:{ar:'تحذير',en:'Warning',fr:'Avertissement'},
 ERROR:{ar:'خطأ',en:'Error',fr:'Erreur'},
 DISCONNECTED:{ar:'غير متصل',en:'Disconnected',fr:'Déconnectée'},
 DISABLED:{ar:'معطّل',en:'Disabled',fr:'Désactivée'},
 AUTH_EXPIRED:{ar:'انتهى التفويض',en:'Authorization expired',fr:'Autorisation expirée'},
 HEALTHY:{ar:'سليم',en:'Healthy',fr:'Opérationnelle'},
 DEGRADED:{ar:'متأثر',en:'Degraded',fr:'Dégradée'},
 UNHEALTHY:{ar:'متوقف أو غير صالح',en:'Unhealthy',fr:'Non opérationnelle'},
 UNKNOWN:{ar:'غير متحقق منه',en:'Unverified',fr:'Non vérifiée'},
 ENABLE:{ar:'مراجعة التفعيل',en:'Review activation',fr:'Vérifier l’activation'},
 CONFIGURE:{ar:'أكمل الإعداد',en:'Complete setup',fr:'Terminer la configuration'},
 RECONNECT:{ar:'أعد الربط',en:'Reconnect',fr:'Reconnecter'},
 REVIEW:{ar:'راجع الاتصال',en:'Review connection',fr:'Vérifier la connexion'},
};

export function IntegrationCatalog({locale,api,branches,organizationAccess,initialAlertsOnly=false,onOpen}:{
 locale:Locale;api:Api;branches:{id:string;name:string}[];organizationAccess:boolean;
 initialAlertsOnly?:boolean;
 onOpen:(workspace:IntegrationWorkspace,connectionId?:string)=>void;
}){
 const t=labels[locale];
 const [branchId,setBranchId]=useState('');
 const [kind,setKind]=useState('');
 const [alertsOnly,setAlertsOnly]=useState(initialAlertsOnly);
 const [addKind,setAddKind]=useState<IntegrationWorkspace|''>('');
 const [catalog,setCatalog]=useState<CatalogPage|null>(null);
 const [history,setHistory]=useState<{connection:Connection;page:HistoryPage}|null>(null);
 const [busy,setBusy]=useState(false);
 const [historyBusy,setHistoryBusy]=useState(false);
 const [error,setError]=useState('');
 const listRequest=useRef<AbortController|null>(null);
 const historyRequest=useRef<AbortController|null>(null);
 const formats=(value:string|null)=>value?new Date(value).toLocaleString(locale):'—';
 const state=(value:string|null)=>value?stateLabels[value]?.[locale]??stateText(value,locale):'—';
 const choices=(Object.keys(workspaces) as IntegrationWorkspace[]).filter(workspace=>organizationAccess||workspace!=='IDENTITY_EMAIL');

 function closeHistory(){
  historyRequest.current?.abort();
  setHistory(null);setHistoryBusy(false);
 }
 async function load(cursor?:string){
  listRequest.current?.abort();
  const request=new AbortController();listRequest.current=request;
  setBusy(true);setError('');
  if(!cursor){setCatalog(null);closeHistory();}
  const query=new URLSearchParams({...(branchId?{branchId}:{}),...(kind?{kind}:{}),...(alertsOnly?{alertsOnly:'true'}:{}),...(cursor?{cursor}:{})});
  try{
   const result=await api<CatalogPage>('/api/integrations?'+query,{signal:request.signal});
   if(!request.signal.aborted)setCatalog(previous=>cursor&&previous?
    {items:[...previous.items,...result.items],nextCursor:result.nextCursor}:result);
  }catch(failure){
   if(!request.signal.aborted){setCatalog(null);closeHistory();setError((failure as Error).message);}
  }finally{if(!request.signal.aborted)setBusy(false);}
 }
 async function readHistory(connection:Connection,before?:string){
  historyRequest.current?.abort();
  const request=new AbortController();historyRequest.current=request;
  setHistoryBusy(true);setError('');
  if(!before)setHistory(null);
  try{
   const page=await api<HistoryPage>(`/api/integrations/${connection.id}/history${before?'?before='+encodeURIComponent(before):''}`,
    {signal:request.signal});
   if(!request.signal.aborted)setHistory(previous=>({connection,page:before&&previous?
    {items:[...previous.page.items,...page.items],nextBefore:page.nextBefore}:page}));
  }catch(failure){
   if(!request.signal.aborted){setHistory(null);setCatalog(null);setError((failure as Error).message);}
  }finally{if(!request.signal.aborted)setHistoryBusy(false);}
 }
 useEffect(()=>{
  void load();
  return()=>{listRequest.current?.abort();historyRequest.current?.abort();};
 },[branchId,kind,alertsOnly,api]);

 return <section className="panel" data-integration-catalog>
  <div className="integration-toolbar"><div className="actions">
   <label>{t.types}<select value={kind} onChange={event=>setKind(event.target.value)}>
    <option value="">{t.all}</option>{choices.filter(workspace=>workspace!=='IDENTITY_EMAIL'&&workspace!=='BANK_TRANSFER').map(workspace=>
     <option key={workspace} value={workspace}>{workspaces[workspace][locale]}</option>)}
   </select></label>
   {organizationAccess&&<label>{t.branches}<select value={branchId} onChange={event=>setBranchId(event.target.value)}>
    <option value="">{t.allBranches}</option>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}
   </select></label>}
   <button type="button" className="secondary" aria-pressed={alertsOnly} onClick={()=>setAlertsOnly(value=>!value)}>
     {{ar:'الاتصالات التي عليها تنبيه',en:'Connections with alerts',fr:'Connexions avec alertes'}[locale]}
   </button>
   <button className="secondary" disabled={busy} onClick={()=>void load()}>{t.refresh}</button>
  </div>
  <div className="actions">
   <label>{t.choose}<select value={addKind} onChange={event=>setAddKind(event.target.value as IntegrationWorkspace|'')}>
    <option value="">{t.choose}</option>{choices.map(workspace=><option key={workspace} value={workspace}>{workspaces[workspace][locale]}</option>)}
   </select></label>
   <button disabled={!addKind} onClick={()=>{if(addKind)onOpen(addKind);}}>{t.add}</button>
  </div></div>
  {error&&<p role="alert" className="error">{error}</p>}
  {(busy||historyBusy)&&<p role="status">{t.loading}</p>}
  {catalog&&(!catalog.items.length?<p>{t.empty}</p>:<div className="table-scroll"><table className="integration-table">
   <thead><tr>{[t.name,t.provider,t.scope,t.status,t.health,t.activity,t.sync,t.error,t.action].map(title=><th key={title} scope="col">{title}</th>)}<th scope="col">{t.manage}</th></tr></thead>
   <tbody>{catalog.items.map(connection=><tr key={connection.id} data-integration={connection.id}>
    <td><strong>{connection.name}</strong><small>{workspaces[connection.workspace][locale]}</small></td>
    <td>{stateText(connection.provider,locale)}</td><td>{connection.branchName??t.organization}</td>
    <td><span className="badge integration-status" data-status={connection.status}>{state(connection.status)}</span></td>
    <td><span className="badge integration-status" data-status={connection.health}>{state(connection.health)}</span></td>
    <td className="integration-time">{formats(connection.lastActivityAt)}</td><td className="integration-time">{formats(connection.lastSyncAt)}</td>
    <td className="integration-problem">{connection.lastErrorCode?codeText(connection.lastErrorCode,locale):'—'}</td>
    <td>{state(connection.requiredAction)}</td>
    <td><button className="link" onClick={()=>onOpen(connection.workspace,connection.id)}>{t.manage}</button>
     <button className="link" disabled={historyBusy} onClick={()=>void readHistory(connection)}>{t.history}</button></td>
   </tr>)}</tbody>
  </table></div>)}
  {catalog?.nextCursor&&<button className="secondary" disabled={busy} onClick={()=>void load(catalog.nextCursor!)}>{t.more}</button>}
  {history&&<section className="panel" data-integration-history><h2>{t.activityHistory} · {history.connection.name}</h2>
   <button className="link" onClick={closeHistory}>{t.close}</button>
   {history.page.items.length?<ul>{history.page.items.map(event=><li key={event.id}><time dateTime={event.createdAt}>{formats(event.createdAt)}</time> · {auditText(event.action,locale)}</li>)}</ul>:<p>{t.emptyHistory}</p>}
   {history.page.nextBefore&&<button className="secondary" disabled={historyBusy} onClick={()=>void readHistory(history.connection,history.page.nextBefore!)}>{t.more}</button>}
  </section>}
 </section>;
}
