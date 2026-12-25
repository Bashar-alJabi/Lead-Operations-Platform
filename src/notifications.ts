import { HttpError } from './security.js';

export type NotificationLanguage = 'ar'|'en'|'fr';
export const notificationEvent = 'AI_HANDOFF_REQUESTED' as const;
export const operationalNotificationEvents=['INBOUND_REVIEW_REQUIRED','INTEGRATION_ALERT','SYSTEM_ALERT'] as const;
export const notificationEvents=[notificationEvent,'AI_HANDOFF_SLA_EXCEEDED','LEAD_CREATED','LEAD_ASSIGNED','LEAD_REASSIGNED','FOLLOW_UP_DUE','PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED','CONVERSATION_NEEDS_ATTENTION','AUTOMATION_NOTICE','LEAD_NEEDS_ATTENTION','CUSTOMER_REPLIED',...operationalNotificationEvents] as const;
export type NotificationEventType=typeof notificationEvents[number];
export function isOperationalNotification(event: NotificationEventType): boolean {
 return (operationalNotificationEvents as readonly NotificationEventType[]).includes(event);
}
export function requireNotificationBodyTypes(value:unknown,flag:string,strings:readonly string[]=[]):void {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(400,'INVALID_NOTIFICATION_REQUEST');
 const body=value as Record<string,unknown>;
 if(typeof body[flag]!=='boolean'||typeof body.version!=='number'||!Number.isInteger(body.version)||body.version<0||body.version>2147483646
  ||strings.some(k=>typeof body[k]!=='string'))throw new HttpError(400,'INVALID_NOTIFICATION_REQUEST');
}
export const notificationDefaults = {
 ar:{title:'متابعة بشرية مطلوبة — {{campaign}}',body:'طلبت المحادثة متابعة من الفريق البشري. افتح العميل المحتمل لمراجعة التفاصيل.',owner:'غير مسندة'},
 en:{title:'Human follow-up requested — {{campaign}}',body:'The conversation needs human follow-up. Open the lead to review the details.',owner:'Unassigned'},
 fr:{title:'Suivi humain demandé — {{campaign}}',body:'La conversation nécessite un suivi humain. Ouvrez le prospect pour consulter les détails.',owner:'Non attribué'},
} as const;
// A stopped campaign that received requests is not a connection fault, so the general connection wording would mislead.
export const waitingRequestsWording:Record<NotificationLanguage,{title:string;body:string;owner:string}>={
 ar:{...notificationDefaults.ar,title:'طلبات تنتظر استئناف الحملة',body:'وصلت طلبات أثناء توقف حملة. حُفظت دون إنشاء عميل محتمل أو أي تواصل. راجعها، ثم تابع معالجتها بعد استئناف الحملة.'},
 en:{...notificationDefaults.en,title:'Requests are waiting for a stopped campaign',body:'Requests arrived while a campaign was stopped. They were kept without creating a lead or contacting anyone. Review them, then continue them once the campaign is active again.'},
 fr:{...notificationDefaults.fr,title:'Demandes en attente d’une campagne arrêtée',body:'Des demandes sont arrivées pendant l’arrêt d’une campagne. Elles sont conservées sans créer de prospect ni contacter personne. Examinez-les, puis poursuivez leur traitement après la reprise.'},
};
export const notificationDefaultsByEvent:Record<NotificationEventType,Record<NotificationLanguage,{title:string;body:string;owner:string}>>={
 INBOUND_REVIEW_REQUIRED:{
  ar:{...notificationDefaults.ar,title:'رسالة واردة تحتاج مراجعة',body:'راجع الرسالة الواردة وحدد وجهتها بعد التحقق من التطابق.'},
  en:{...notificationDefaults.en,title:'Inbound message needs review',body:'Check the inbound message and verify its destination in the review queue.'},
  fr:{...notificationDefaults.fr,title:'Message entrant à examiner',body:'Vérifiez le message entrant et sa destination dans la file de révision.'},
 },
 INTEGRATION_ALERT:{
  ar:{...notificationDefaults.ar,title:'تنبيه اتصال',body:'سجّل الاتصال حالة تحتاج مراجعة. تحقق من حالته الحالية في إعدادات التكامل.'},
  en:{...notificationDefaults.en,title:'Integration alert',body:'A connection reported a condition that needs attention. Check its current status in integration settings.'},
  fr:{...notificationDefaults.fr,title:'Alerte d’intégration',body:'Une connexion a signalé un problème. Vérifiez son état actuel dans les paramètres d’intégration.'},
 },
 SYSTEM_ALERT:{
  ar:{...notificationDefaults.ar,title:'تنبيه النظام',body:'توقف تجهيز تنبيه Lead بعد استنفاد المحاولات. راجع قائمة التنبيهات المتعثرة.'},
  en:{...notificationDefaults.en,title:'System alert',body:'A Lead alert reached its preparation retry limit. Review the failed alerts list.'},
  fr:{...notificationDefaults.fr,title:'Alerte système',body:'La préparation d’une alerte prospect a atteint sa limite de tentatives. Consultez les alertes en échec.'},
 },
 LEAD_NEEDS_ATTENTION:{
  ar:{...notificationDefaults.ar,title:'عميل محتمل يحتاج مراجعة · {{campaign}}',body:'تغيّرت حالة العميل المحتمل. افتح سجله لمراجعة صلاحية الإسناد والحالة الحالية.'},
  en:{...notificationDefaults.en,title:'Lead needs review · {{campaign}}',body:'The lead was flagged for review. Open it to check its current status and assignment.'},
  fr:{...notificationDefaults.fr,title:'Prospect à examiner · {{campaign}}',body:'Le prospect a été signalé. Ouvrez-le pour vérifier son état actuel et son attribution.'},
 },
 CUSTOMER_REPLIED:{
  ar:{...notificationDefaults.ar,title:'رد جديد من عميل — {{campaign}}',body:'كتب عميل محتمل في محادثة أنت المسؤول عن الرد عليها. افتح المحادثة لقراءة الرسالة والرد.'},
  en:{...notificationDefaults.en,title:'New customer reply — {{campaign}}',body:'A lead wrote in a conversation you answer for. Open the conversation to read the message and reply.'},
  fr:{...notificationDefaults.fr,title:'Nouvelle réponse d’un client — {{campaign}}',body:'Un prospect a écrit dans une conversation dont vous êtes responsable. Ouvrez-la pour lire le message et répondre.'},
 },
 AUTOMATION_NOTICE:{
  ar:{...notificationDefaults.ar,title:'إشعار أتمتة — {{campaign}}',body:'نفذت قاعدة تشغيل معتمدة إشعارًا داخليًا. افتح العميل المحتمل لمراجعة الحالة الحالية.'},
  en:{...notificationDefaults.en,title:'Automation notice — {{campaign}}',body:'An approved operational rule recorded an internal notification. Open the lead to review its current state.'},
  fr:{...notificationDefaults.fr,title:'Notification automatique — {{campaign}}',body:'Une règle approuvée a enregistré une notification interne. Ouvrez le prospect pour examiner son état actuel.'},
 },
 CONVERSATION_NEEDS_ATTENTION:{
  ar:{...notificationDefaults.ar,title:'محادثة تحتاج انتباهًا — {{campaign}}',body:'سُجلت حالة تحتاج مراجعة في المحادثة. افتح العميل المحتمل وراجع الحالة الحالية والسجل قبل أي إجراء. قراءة التنبيه لا تعالج السبب ولا تعيد إرسال الرسالة.'},
  en:{...notificationDefaults.en,title:'Conversation needs attention — {{campaign}}',body:'A conversation condition requires review. Open the lead and check its current state and history before acting. Reading this notice does not resolve the issue or resend a message.'},
  fr:{...notificationDefaults.fr,title:'Conversation à examiner — {{campaign}}',body:'Une situation de la conversation nécessite une vérification. Consultez son état actuel et son historique. Lire cette notification ne résout pas la situation et ne renvoie aucun message.'},
 },
 PAYMENT_CONFIRMED:{
  ar:{...notificationDefaults.ar,title:'تأكيد دفع — {{campaign}}',body:'حُفظ دفع مؤكد من مصدر معتمد. راجع سجل الدفع في العميل المحتمل للمبلغ ومصدر التأكيد؛ التسجيل سجل منفصل.'},
  en:{...notificationDefaults.en,title:'Payment confirmed — {{campaign}}',body:'A confirmed payment was recorded from an authorized source. Review the lead payment history for its amount and confirmation source; enrollment is a separate record.'},
  fr:{...notificationDefaults.fr,title:'Paiement confirmé — {{campaign}}',body:'Un paiement confirmé a été enregistré depuis une source autorisée. Consultez son montant et sa source dans le prospect ; l’inscription est un enregistrement distinct.'},
 },
 ENROLLMENT_CONFIRMED:{
  ar:{...notificationDefaults.ar,title:'تأكيد تسجيل — {{campaign}}',body:'حُفظ تسجيل مستقل مرتبط بدفع مؤكد. افتح العميل المحتمل لمراجعة سجل التسجيل والدفع المرتبط به.'},
  en:{...notificationDefaults.en,title:'Enrollment confirmed — {{campaign}}',body:'A separate enrollment record was saved against a confirmed payment. Open the lead to review the enrollment and its linked payment.'},
  fr:{...notificationDefaults.fr,title:'Inscription confirmée — {{campaign}}',body:'Une inscription distincte a été enregistrée pour un paiement confirmé. Consultez l’inscription et le paiement lié dans le prospect.'},
 },
 FOLLOW_UP_DUE:{
  ar:{...notificationDefaults.ar,title:'موعد متابعة مستحق — {{campaign}}',body:'رُصد استحقاق مهمة متابعة. راجع حالتها وموعدها الحاليين قبل العمل؛ يُحفظ هذا التنبيه حتى بعد الإكمال أو إعادة الجدولة.'},
  en:{...notificationDefaults.en,title:'Follow-up due — {{campaign}}',body:'A follow-up task was observed due. Check its current status and schedule before acting; this notice is retained after completion or rescheduling.'},
  fr:{...notificationDefaults.fr,title:'Suivi arrivé à échéance — {{campaign}}',body:'Une tâche de suivi a atteint son échéance. Vérifiez son état et son échéance actuels ; cette notification reste conservée après la clôture ou la reprogrammation.'},
 },
 LEAD_CREATED:{
  ar:{...notificationDefaults.ar,title:'عميل محتمل جديد — {{campaign}}',body:'وصل عميل محتمل جديد إلى الحملة. افتح سجله لمراجعة بياناته والمسؤول عنه.'},
  en:{...notificationDefaults.en,title:'New lead — {{campaign}}',body:'A new lead arrived in this campaign. Open the lead to review its details and current owner.'},
  fr:{...notificationDefaults.fr,title:'Nouveau prospect — {{campaign}}',body:'Un nouveau prospect a été reçu pour cette campagne. Consultez ses détails et son propriétaire actuel.'},
 },
 LEAD_ASSIGNED:{
  ar:{...notificationDefaults.ar,title:'إسناد عميل محتمل — {{campaign}}',body:'أُسند العميل المحتمل إلى موظف. افتح سجله لمراجعة المسؤول الحالي والمتابعة المطلوبة.'},
  en:{...notificationDefaults.en,title:'Lead assigned — {{campaign}}',body:'This lead was assigned to an agent. Open it to review the current owner and required follow-up.'},
  fr:{...notificationDefaults.fr,title:'Prospect attribué — {{campaign}}',body:'Ce prospect a été attribué à un agent. Consultez son propriétaire actuel et le suivi nécessaire.'},
 },
 LEAD_REASSIGNED:{
  ar:{...notificationDefaults.ar,title:'تغيير إسناد العميل المحتمل — {{campaign}}',body:'تغيّر إسناد العميل المحتمل. راجع المسؤول الحالي؛ قد يكون السجل غير مسند.'},
  en:{...notificationDefaults.en,title:'Lead ownership changed — {{campaign}}',body:'The lead assignment changed. Open it to review the current owner; it may now be unassigned.'},
  fr:{...notificationDefaults.fr,title:'Attribution du prospect modifiée — {{campaign}}',body:'L’attribution du prospect a changé. Consultez son propriétaire actuel ; il peut maintenant être non attribué.'},
 },
 AI_HANDOFF_REQUESTED:notificationDefaults,
 AI_HANDOFF_SLA_EXCEEDED:{
  ar:{...notificationDefaults.ar,title:'تجاوز مدة الاستجابة البشرية — {{campaign}}',body:'تجاوزت المحادثة مدة الاستجابة البشرية المهيأة. افتح العميل المحتمل لمراجعة حالتها الحالية؛ التنبيه متاح للمالك الحالي ومديري الفرع.'},
  en:{...notificationDefaults.en,title:'Human response target exceeded — {{campaign}}',body:'The conversation exceeded its configured human response target. Open the lead to review its current state. This alert is available to the current owner and branch managers.'},
  fr:{...notificationDefaults.fr,title:'Objectif de réponse humaine dépassé — {{campaign}}',body:'La conversation a dépassé son objectif de réponse humaine. Consultez l’état actuel du prospect. Cette alerte est accessible au propriétaire actuel et aux responsables autorisés de l’agence.'},
 },
} as const;
export function validateNotificationText(text:string,max:number) {
 if (!text.trim() || Array.from(text).length>max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)
  || /[{}]/.test(text.replaceAll('{{campaign}}','').replaceAll('{{owner}}',''))) throw new HttpError(400,'INVALID_NOTIFICATION_TEMPLATE');
 return text.trim();
}
export function renderNotification(text:string,values:{campaign:string;owner:string}) {
 // Values are plain, untrusted text. No recursive evaluation or replacement-string expansion.
 return text.replace(/\{\{(campaign|owner)\}\}/g,(_match,key:'campaign'|'owner')=>values[key]);
}
export type NotificationTemplate = {scope:'GLOBAL'|'BRANCH'|'CAMPAIGN';resource_id:string;branch_id:string|null;title:string;body:string;version:number;active:boolean;event_type?:NotificationEventType};
export function effectiveNotificationTemplate(templates:NotificationTemplate[],organization:string,branch:string|null,campaign:string|null,language:NotificationLanguage,event:NotificationEventType=notificationEvent) {
 for (const [scope,id] of [['CAMPAIGN',campaign],['BRANCH',branch],['GLOBAL',organization]] as const) {
  const found=templates.find(t=>t.scope===scope && t.resource_id===id && t.active && (t.event_type??notificationEvent)===event && (scope==='GLOBAL'?t.branch_id===null:t.branch_id===branch));
  if(found)return {title:found.title,body:found.body,source:scope,version:found.version};
 }
 const defaults=notificationDefaultsByEvent[event][language];return {title:defaults.title,body:defaults.body,source:'DEFAULT',version:0};
}
