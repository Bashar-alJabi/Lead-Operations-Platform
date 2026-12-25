import { useVisibleRefresh } from './useVisibleRefresh.js';
import {useEffect,useRef,useState} from 'react';
import {NotificationTemplates} from './NotificationTemplates.js';
import {ApiError} from './api.js';
import type {LeadDetailTab} from './LeadCustomerOperations.js';
import {attentionReasonLabel} from './notification-attention.js';
import {EmailNotificationSettings} from './EmailNotificationSettings.js';
import {LeadAttentionFailures} from './LeadAttentionFailures.js';
import {MessagingInboundReview} from './MessagingInboundReview.js';
import {OperationalNotificationControls,operationalConditionLabels} from './OperationalNotificationControls.js';
import {StaffMessagingConfiguration} from './StaffMessagingConfiguration.js';
import {integrationPages} from './IntegrationDestinations.js';
export type NotificationApi=<T>(path:string,options?:RequestInit)=>Promise<T>;
export type NotificationLocale='ar'|'en'|'fr';
const words={
 en:{title:'Notifications',refresh:'Refresh notifications',more:'Older notifications',empty:'No notifications on this page.',unread:'Unread only',read:'Mark read',markUnread:'Mark unread',open:'Open Lead',history:'Read status history',waiting:'Waiting for human acceptance',past:'Historical handoff request',preferences:'Notification preferences',enabled:'In-App human handoff notifications',save:'Save notification preference',note:'Preferences affect your notification center. Events and read status are retained. The waiting handoff queue remains available. Reassignment immediately removes access for the previous owner.',version:'Version',readStatus:'Read',unreadStatus:'Unread'},
 ar:{title:'الإشعارات',refresh:'تحديث الإشعارات',more:'إشعارات أقدم',empty:'لا إشعارات في هذه الصفحة.',unread:'غير المقروءة فقط',read:'تحديد كمقروء',markUnread:'تحديد كغير مقروء',open:'فتح العميل المحتمل',history:'سجل حالة القراءة',waiting:'بانتظار قبول موظف',past:'طلب تحويل بشري سابق',preferences:'تفضيلات الإشعارات',enabled:'إشعارات التحويل البشري داخل المنصة',save:'حفظ تفضيل الإشعارات',note:'تؤثر التفضيلات على مركز إشعاراتك. تُحفظ الأحداث وحالة القراءة، وتبقى قائمة التحويل البشري متاحة. إعادة الإسناد تزيل الوصول من المالك السابق فورًا.',version:'الإصدار',readStatus:'مقروء',unreadStatus:'غير مقروء'},
 fr:{title:'Notifications',refresh:'Actualiser les notifications',more:'Notifications précédentes',empty:'Aucune notification sur cette page.',unread:'Non lues uniquement',read:'Marquer comme lue',markUnread:'Marquer comme non lue',open:'Ouvrir le prospect',history:'Historique de lecture',waiting:'En attente de prise en charge humaine',past:'Demande de transfert précédente',preferences:'Préférences de notification',enabled:'Notifications de transfert humain dans la plateforme',save:'Enregistrer la préférence',note:'Les préférences affectent votre centre de notifications. Les événements et les états de lecture sont conservés. La file de transfert reste disponible. La réattribution retire immédiatement l’accès du propriétaire précédent.',version:'Version',readStatus:'Lue',unreadStatus:'Non lue'},
};
type Item={automation:{id:string;ruleId:string;ruleVersion:number;name:string;note:string}|null;id:string;eventType:string;leadId:string|null;conversationId:string|null;createdAt:string;version:number;isRead:boolean;waiting:boolean;mandatory:boolean;title:string;body:string;attention:{id:string;reasonCode:string;currentlyNeedsAttention:boolean}|null;followUp:{id:string;observedDueAt:string;currentDueAt:string;status:'OPEN'|'COMPLETED'|'CANCELLED';currentlyDue:boolean}|null;operational:{
 condition:keyof typeof operationalConditionLabels.en;current:boolean;connectionId:string|null;inboundEventId:string|null;integrationKind:string|null;integrationName:string|null;financialReviewLeadId?:string;campaignId?:string;campaignName?:string;
}|null};
type Feed={items:Item[];nextCursor:string|null};
type History={items:{version:number;is_read:boolean;created_at:string}[];nextVersion:number|null};
type IntegrationKind=keyof typeof integrationPages;
export function NotificationCenter({locale,api,user,branches,onOpenLead,onOpenIntegration,onOpenCampaign,onChanged,selectedNotification,link,onCloseLink,onPreferences}:{locale:NotificationLocale;api:NotificationApi;user:{id:string;role:'SUPER_ADMIN'|'MANAGER'|'AGENT';organizationId:string;branchId:string|null};branches:{id:string;name:string}[];onOpenLead:(id:string,tab?:LeadDetailTab,conversationId?:string)=>void;onOpenIntegration:(kind:IntegrationKind)=>void;onOpenCampaign:(id:string)=>void;onChanged:()=>void;selectedNotification?:string;link?:string;onCloseLink:()=>void;onPreferences:()=>void}) {
 const t=words[locale],[feed,setFeed]=useState<Feed|null>(null),[unreadOnly,setUnreadOnly]=useState(false),[history,setHistory]=useState<History|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),epoch=useRef(0);
 const [review,setReview]=useState<string|null>(null);
 const [kind,setKind]=useState('');
 const [retryUntil,setRetryUntil]=useState(0);
 useEffect(()=>{
  if(!retryUntil)return;
  const timer=window.setTimeout(()=>setRetryUntil(0),Math.max(0,retryUntil-Date.now()));
  return ()=>window.clearTimeout(timer);
 },[retryUntil]);
 const stream={
  ar:{all:'كل الأنواع',kind:'النوع',today:'اليوم',yesterday:'الأمس',older:'إشعارات أقدم',markAll:'تحديد الكل كمقروء',marked:'حُدّثت حالة القراءة'},
  en:{all:'All types',kind:'Type',today:'Today',yesterday:'Yesterday',older:'Earlier',markAll:'Mark all as read',marked:'Read status updated'},
  fr:{all:'Tous les types',kind:'Type',today:'Aujourd’hui',yesterday:'Hier',older:'Plus tôt',markAll:'Tout marquer comme lu',marked:'État de lecture actualisé'},
 }[locale];
 const events:Record<string,[string,string,string]>={
  LEAD_CREATED:['عميل محتمل جديد','New lead','Nouveau prospect'],
  LEAD_ASSIGNED:['إسناد','Assignment','Attribution'],
  LEAD_REASSIGNED:['إعادة إسناد','Reassignment','Réattribution'],
  FOLLOW_UP_DUE:['موعد المتابعة','Follow-up due','Suivi à échéance'],
  AI_HANDOFF_REQUESTED:['طلب تدخل','Staff handoff','Transfert à un agent'],
  AI_HANDOFF_SLA_EXCEEDED:['مهلة التدخل','Handoff overdue','Transfert en retard'],
  CUSTOMER_REPLIED:['رد عميل','Customer reply','Réponse client'],
  CONVERSATION_NEEDS_ATTENTION:['مراجعة محادثة','Conversation review','Révision de conversation'],
  LEAD_NEEDS_ATTENTION:['مراجعة عميل محتمل','Lead review','Révision du prospect'],
  PAYMENT_CONFIRMED:['تأكيد دفع','Payment confirmed','Paiement confirmé'],
  ENROLLMENT_CONFIRMED:['تأكيد تسجيل','Enrollment confirmed','Inscription confirmée'],
  AUTOMATION_NOTICE:['تنبيه أتمتة','Automation notice','Alerte d’automatisation'],
  INBOUND_REVIEW_REQUIRED:['رسالة تحتاج مراجعة','Inbound review','Révision entrante'],
  INTEGRATION_ALERT:['تنبيه تكامل','Integration alert','Alerte d’intégration'],
  SYSTEM_ALERT:['تنبيه النظام','System alert','Alerte système'],
 };
 const [notice,setNotice]=useState('');
 const today=new Date();
 const yesterday=new Date(today.getFullYear(),today.getMonth(),today.getDate()-1);
 const group=(value:string)=>{
  const day=new Date(value).toDateString();
  return day===today.toDateString()?stream.today:day===yesterday.toDateString()?stream.yesterday:stream.older;
 };
 function reportError(failure:unknown){
  if(failure instanceof ApiError && [401,403,404].includes(failure.status)){
   setFeed(null);setHistory(null);setReview(null);setNotice('');
  }
  if(failure instanceof ApiError&&failure.status===429)setRetryUntil(Date.now()+(failure.retryAfter??30)*1000);
  setError(String(failure));
 }
 const openedNotification=useRef<string|undefined>(undefined);
 const selectedRow=useRef<HTMLElement>(null);
 const [emailSettingsOpened,setEmailSettingsOpened]=useState(false);
 const emailSettingsTitle={ar:'إعدادات الإشعارات بالبريد',en:'Email notification settings',fr:'Paramètres des notifications par e-mail'}[locale];
 const operationalWords={
  ar:{current:'تحتاج مراجعة',historical:'تنبيه سابق',review:'فتح مراجعة الرسالة',integration:'فتح إعدادات الاتصال',campaign:'فتح الحملة ومعالجة الطلبات',recover:'عرض تنبيهات العملاء المحتملون المتعثرة'},
  en:{current:'Needs attention',historical:'Historical alert',review:'Open inbound review',integration:'Open integration settings',campaign:'Open the campaign and its requests',recover:'Show failed Lead alerts'},
  fr:{current:'À examiner',historical:'Alerte historique',review:'Ouvrir la révision entrante',integration:'Ouvrir les paramètres d’intégration',campaign:'Ouvrir la campagne et ses demandes',recover:'Afficher les alertes prospect en échec'},
 }[locale];
 useEffect(()=>{void read();return()=>{++epoch.current;};},[locale,user.id,unreadOnly,kind,link]);
 useEffect(()=>{
  const item=feed?.items.find(item=>link||item.id===selectedNotification);
  if(!item||openedNotification.current===item.id)return;
  openedNotification.current=item.id;
  selectedRow.current?.focus();
  if(link&&openRelatedLead(item))return;
  if(!item.isRead)void markOpened(item);
 },[feed,selectedNotification,link]);
 function openRelatedLead(item:Item) {
  const leadId=item.leadId ?? item.operational?.financialReviewLeadId;
  if(!leadId)return false;
  if(!item.isRead)void markOpened(item);
  if(link)onCloseLink();
  onOpenLead(leadId,item.followUp?'followups':
    item.eventType==='PAYMENT_CONFIRMED'||item.eventType==='ENROLLMENT_CONFIRMED'||item.operational?.financialReviewLeadId?'payment':
      item.eventType.startsWith('AI_HANDOFF')||item.eventType==='CONVERSATION_NEEDS_ATTENTION'||item.eventType==='CUSTOMER_REPLIED'?'conversation':'overview',
    item.conversationId??undefined);
  return true;
 }
 async function markOpened(item:Item) {
  const n=epoch.current;
  try {
   const state=await api<{version:number;isRead:boolean}>('/api/notifications/'+item.id+'/state',{method:'PUT',body:JSON.stringify({version:item.version,isRead:true})});
   onChanged();
   if(n===epoch.current){
    setFeed(current=>current?{...current,items:current.items.map(row=>row.id===item.id?{...row,...state}:row)}:current);
   }
  } catch(failure){if(n===epoch.current)reportError(failure);}
 }
 // Keep paging and history stable while a user is reviewing prior entries.
 useVisibleRefresh(!!feed&&!busy&&!link&&!history&&!review&&!retryUntil&&feed.items.length<=50,()=>read(undefined,true));
 async function read(cursor?:string,background=false) {
  if(retryUntil>Date.now())return;
  const n=++epoch.current;
  if(!background){setHistory(null);setReview(null);setError('');setBusy(true);}
  const params=new URLSearchParams({language:locale,unreadOnly:String(unreadOnly)});
  if(background&&feed&&feed.items.length>10)params.set('limit',String(feed.items.length));
  if(link)params.set('link',link);
  if(kind)params.set('eventType',kind);
  if(cursor)params.set('cursor',cursor);
  try{
   const next=await api<Feed>('/api/notifications?'+params);
   if(n===epoch.current){setError('');setFeed(current=>cursor&&current?{...next,items:[...current.items,...next.items]}:next);}
  }
  catch(failure){if(n===epoch.current){
   if(link&&failure instanceof ApiError&&failure.status===404){setFeed(null);setError({ar:'انتهت صلاحية الرابط أو لم يعد الإشعار متاحًا لحسابك.',en:'The link expired or the notification is no longer available to your account.',fr:'Le lien a expiré ou la notification ne vous est plus accessible.'}[locale]);}
   else reportError(failure);
  }}
  finally{if(n===epoch.current)setBusy(false);}
 }
 async function change(path:string,body:object) {
  const n=++epoch.current;setError('');setBusy(true);
  try{await api(path,{method:'PUT',body:JSON.stringify(body)});if(n===epoch.current){onChanged();await read();}}
  catch(failure){if(n===epoch.current){reportError(failure);setBusy(false);}}
 }
 async function readHistory(id:string) {
  const n=++epoch.current;setHistory(null);setError('');setBusy(true);
  try{const h=await api<History>('/api/notifications/'+id+'/history');if(n===epoch.current)setHistory(h);}
  catch(failure){if(n===epoch.current)reportError(failure);}finally{if(n===epoch.current)setBusy(false);}
 }
 async function markAll(){
  const n=++epoch.current;setError('');setBusy(true);setNotice('');
  try{
   await api('/api/notifications/read-all',{method:'POST'});
   if(n===epoch.current){setNotice(stream.marked);onChanged();await read();}
  }catch(failure){if(n===epoch.current)reportError(failure);}
  finally{if(n===epoch.current)setBusy(false);}
 }
 return <section className="panel" data-notification-center><h2>{t.title}</h2>
  <div className="notification-toolbar actions">{link?<button className="secondary" onClick={onCloseLink}>{{ar:'عرض كل الإشعارات',en:'View all notifications',fr:'Voir toutes les notifications'}[locale]}</button>:<><button className="link" onClick={onPreferences}>{t.preferences}</button><label>{stream.kind}<select value={kind} disabled={busy||!!retryUntil} onChange={event=>setKind(event.target.value)}>
    <option value="">{stream.all}</option>
    {Object.entries(events).filter(([id])=>user.role!=='AGENT'||!['INBOUND_REVIEW_REQUIRED','INTEGRATION_ALERT','SYSTEM_ALERT'].includes(id))
      .map(([id,label])=><option key={id} value={id}>{label[locale==='ar'?0:locale==='en'?1:2]}</option>)}
   </select></label><label><input type="checkbox" checked={unreadOnly} disabled={busy||!!retryUntil} onChange={e=>setUnreadOnly(e.target.checked)}/>{t.unread}</label>
   <button className="secondary" disabled={busy||!!retryUntil} onClick={()=>void read()}>{t.refresh}</button>
   <button className="secondary" disabled={busy||!!retryUntil} onClick={()=>void markAll()}>{stream.markAll}</button></>}</div>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p className="error" role="alert">{error}</p>}{feed&&<>{!feed.items.length&&<p className="empty">{t.empty}</p>}{feed.items.map((item,index)=><div key={item.id}>
    {(index===0||group(feed.items[index-1]!.createdAt)!==group(item.createdAt))&&<h3 className="notification-date-group">{group(item.createdAt)}</h3>}
    <article className="panel notification-item" key={item.id} ref={link||item.id===selectedNotification?selectedRow:undefined} tabIndex={link||item.id===selectedNotification?-1:undefined}
    data-notification={item.id} data-unread={!item.isRead} data-critical={item.mandatory}>
   <header><h3 dir="auto">{item.title}</h3><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale)}</time></header>
   <p className="notification-body" dir="auto">{item.body}</p>
   {item.operational&&<div data-operational-alert>
    <p>{item.operational.current?operationalWords.current:operationalWords.historical} · {operationalConditionLabels[locale][item.operational.condition]} {(item.operational.integrationName||item.operational.campaignName)&&<>· <bdi>{item.operational.integrationName||item.operational.campaignName}</bdi></>}</p>
    {item.operational.campaignId&&item.operational.current&&<button disabled={busy} onClick={()=>onOpenCampaign(item.operational!.campaignId!)}>{operationalWords.campaign}</button>}
    {item.operational.current&&item.operational.inboundEventId&&item.operational.connectionId&&
     <button disabled={busy} onClick={()=>setReview(review===item.id?null:item.id)}>{operationalWords.review}</button>}
    {review===item.id&&item.operational.inboundEventId&&item.operational.connectionId&&
     <MessagingInboundReview key={item.operational.inboundEventId} connectionId={item.operational.connectionId} initialEventId={item.operational.inboundEventId} locale={locale} api={api}/>}
    {item.eventType==='INTEGRATION_ALERT'&&item.operational.integrationKind&&Object.hasOwn(integrationPages,item.operational.integrationKind)&&
     <button disabled={busy} onClick={()=>onOpenIntegration(item.operational!.integrationKind as IntegrationKind)}>{operationalWords.integration}</button>}
    {item.eventType==='SYSTEM_ALERT'&&item.operational.current&&
     <button onClick={()=>document.getElementById('lead-attention-recovery')?.scrollIntoView()}>{operationalWords.recover}</button>}
   </div>}
   {item.attention&&<p data-conversation-attention={item.eventType==='CONVERSATION_NEEDS_ATTENTION'?true:undefined} data-lead-attention={item.eventType==='LEAD_NEEDS_ATTENTION'?true:undefined}>
    <strong>{item.attention.currentlyNeedsAttention
      ?item.eventType==='LEAD_NEEDS_ATTENTION'?{ar:'العميل المحتمل يحتاج إلى مراجعة حاليًا',en:'Lead still needs review',fr:'Le prospect reste à examiner'}[locale]
       :{ar:'المحادثة تحتاج مراجعة حاليًا',en:'Conversation still needs review',fr:'La conversation reste à examiner'}[locale]
      :{ar:'تنبيه مراجعة سابق؛ راجع الحالة الحالية',en:'Historical review notice; check the current state',fr:'Notification historique ; vérifiez l’état actuel'}[locale]}
    </strong>{(user.role!=='AGENT'||item.eventType==='CONVERSATION_NEEDS_ATTENTION')&&<> · {attentionReasonLabel(item.attention.reasonCode,locale)}</>}</p>}
   <p>{item.isRead?t.readStatus:t.unreadStatus}{!item.operational&&<> · {item.attention?{ar:'حدث مراجعة محفوظ',en:'Recorded review event',fr:'Événement de vérification enregistré'}[locale]:item.eventType==='FOLLOW_UP_DUE'?item.followUp?.currentlyDue?{ar:'متابعة مستحقة حاليًا',en:'Currently due follow-up',fr:'Suivi actuellement arrivé à échéance'}[locale]:{ar:'تنبيه استحقاق سابق؛ راجع حالة المهمة الحالية',en:'Historical due notice; check the current task',fr:'Notification d’échéance historique ; vérifiez la tâche actuelle'}[locale]:(item.eventType.startsWith('LEAD_')||item.eventType==='PAYMENT_CONFIRMED'||item.eventType==='ENROLLMENT_CONFIRMED'||item.eventType==='AUTOMATION_NOTICE')?{ar:'حدث تشغيلي محفوظ',en:'Recorded operational event',fr:'Événement opérationnel enregistré'}[locale]:item.waiting?t.waiting:item.eventType==='AI_HANDOFF_SLA_EXCEEDED'?{ar:'تنبيه استجابة سابق',en:'Historical response alert',fr:'Alerte de réponse historique'}[locale]:t.past}</>}</p>
   {item.mandatory&&<p>{{ar:'تنبيه تشغيلي حرج',en:'Critical operational alert',fr:'Alerte opérationnelle critique'}[locale]}</p>}
   {item.automation&&<p data-automation-notice>{item.automation.name} · {t.version} {item.automation.ruleVersion}<br/>{item.automation.note}</p>}
   {user.role!=='AGENT'&&item.followUp&&<p>{{ar:'الموعد المرصود',en:'Observed due time',fr:'Échéance observée'}[locale]}: {new Date(item.followUp.observedDueAt).toLocaleString(locale)} · {{ar:'الموعد الحالي',en:'Current due time',fr:'Échéance actuelle'}[locale]}: {new Date(item.followUp.currentDueAt).toLocaleString(locale)} · {{OPEN:{ar:'مفتوحة',en:'Open',fr:'Ouverte'},COMPLETED:{ar:'مكتملة',en:'Completed',fr:'Terminée'},CANCELLED:{ar:'ملغاة',en:'Cancelled',fr:'Annulée'}}[item.followUp.status]?.[locale]}</p>}
   <div className="actions"><button className="secondary" disabled={busy} onClick={()=>void change('/api/notifications/'+item.id+'/state',{version:item.version,isRead:!item.isRead})}>{item.isRead?t.markUnread:t.read}</button>
    {(item.leadId || item.operational?.financialReviewLeadId)&&<button disabled={busy} onClick={()=>openRelatedLead(item)}>{t.open}</button>}{user.role!=='AGENT'&&<button className="link" disabled={busy} onClick={()=>void readHistory(item.id)}>{t.history}</button>}</div>
  </article></div>)}{feed.nextCursor&&<button disabled={busy} onClick={()=>void read(feed.nextCursor!)}>{t.more}</button>}</>}
  {history&&<section data-notification-history><h3>{t.history}</h3>{history.items.map(h=><p key={h.version}>{t.version} {h.version} · {h.is_read?t.readStatus:t.unreadStatus} · {new Date(h.created_at).toLocaleString(locale)}</p>)}</section>}
  {user.role!=='AGENT'&&<NotificationTemplates locale={locale} api={api} user={{...user,role:user.role}} branches={branches}/>}
  {user.role!=='AGENT'&&<LeadAttentionFailures locale={locale} api={api} userId={user.id} openLead={onOpenLead}/>}
  {user.role!=='AGENT'&&<OperationalNotificationControls view="failures" locale={locale} api={api} onChanged={()=>{onChanged();void read();}}/>}
  {user.role!=='AGENT'&&<><details className="workspace-disclosure" data-email-settings-disclosure onToggle={event=>{
    if(event.currentTarget.open)setEmailSettingsOpened(true);
  }}>
    <summary>{emailSettingsTitle}</summary>
    {emailSettingsOpened&&<EmailNotificationSettings locale={locale} api={api} user={user} branches={branches} hidePreferences/>}
  </details>
  <StaffMessagingConfiguration locale={locale} api={api} user={user} branches={branches} hidePreferences/></>}
 </section>;
}
