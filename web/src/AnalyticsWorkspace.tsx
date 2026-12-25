import { stateText } from './state-text.js';
import { durationText } from './waiting-time.js';
import { CompactControls } from './CompactControls.js';
import {FieldFilterValue} from './FieldFilterValue.js';
import type {FilterField} from './field-filter.js';
import {fieldFilterValue} from './field-filter.js';
import {useEffect,useRef,useState} from 'react';
import {AchievementAnalytics,performanceCopy,rangeLabel,type AchievementMetric,type AchievementRecords,type AchievementReport,
 type AchievementSelection,type AnalyticsBasis,type AnalyticsPreset,type CalendarRange} from './AchievementAnalytics.js';
type Locale='ar'|'en'|'fr';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Filter=Record<'branchId'|'campaignId'|'assignedAgentId'|'sourceKind'|'lifecycle'|'conversationState'|'controller'|'followup'|'paymentMode'|'fieldId'|'fieldValue'|'from'|'to',string>;
type FinancialMode='LIVE'|'TEST';
type Conversion={configuredLeads:string;converted:string|null;unconfiguredLeads:string;rate:string|null};
type ModeConversion={mode:FinancialMode;conversion:Conversion};
type Report={as_of:string;paymentMode:FinancialMode|'ALL';humanAuthorId:string|null;timezone:string;period:CalendarRange;leads:Record<string,string|null>;communication:Record<string,string|null>;follow_ups:Record<string,string>;
 conversion:Conversion;field_conversion:Conversion|null;revenue:{currency:string;mode:string;amount:string;payments:string}[];
 payments:{mode:FinancialMode;state:string;count:string}[];conversations:{state:string;controller:string;count:string}[];enrollment_records:string|null;
 financial_by_mode:(ModeConversion&{paid:string;enrolled:string;enrollmentRecords:string})[]|null};
type Group={id:string;name:string;leads:string;configured_leads:string;converted:string|null;rate:string|null;definition:string|null;definition_version:number|null;conversion_by_mode:ModeConversion[]|null;field_conversion:Conversion|null;
 qualification_complete:string|null;qualification_incomplete:string|null};
type Author={id:string;name:string;contacted_leads:string;human_attempts:string;response_samples:string;response_seconds:string|null};
type Lead={id:string;contact_name:string|null;campaign_name:string;branch_name:string;lifecycle:string;created_at:string;first_platform:string|null;first_ai:string|null;first_human:string|null;first_customer_response:string|null};
type Field=FilterField&{id:string;label:string;options:{value:string;label:string;active:boolean}[]};
const words={
 en:{title:'Analytics',basis:'Current records for leads created within the selected period. Dates filter Lead creation, not payment or message dates. Linked historical records remain included.',
  qualificationComplete:'Qualification complete',qualificationIncomplete:'Qualification incomplete',
  humanNote:'Human attempts and response times use the actual message author. A staff response starts when that person receives the conversation, or with the customer’s message if it came later; the customer’s whole wait is shown separately. Selecting an agent filters current lead ownership and that author’s Human activity. AI speed is never credited to a human.',
  financeNote:'Only trusted confirmed Payment records contribute revenue or financial conversion. TEST and LIVE records and different currencies have separate totals. These are operational cohort totals, not accounting attribution or currency conversion.',
  qualificationNote:'Qualification completion uses the current campaign rules and the fields visible to you.',from:'Lead created from',to:'Lead created to',zone:'Input time zone',apply:'Load analytics',refresh:'Refresh analytics',loading:'Loading analytics…',error:'Unable to load analytics. Check access, narrow the period and retry.',empty:'No records in this scope.',
  branch:'Branch',campaign:'Campaign',agent:'Current assigned agent',source:'Source',lifecycle:'Lead lifecycle',conversation:'Conversation state',controller:'Conversation controller',followup:'Follow-up condition',mode:'Financial record mode',field:'Campaign field',value:'Field value',all:'All',moreCampaigns:'More campaign choices',moreAgents:'More agent choices',none:'Not configured',
  overview:'Lead cohort',total:'Leads',open:'Open',closed:'Closed',archived:'Archived',unassigned:'Unassigned',attention:'Needs attention',noFollowUp:'No open follow-up',overdueFollowUp:'Leads with overdue tasks',paid:'Leads with confirmed payment',enrolled:'Leads with enrollment',aiAnswered:'Leads with visible AI-collected answers',humanAnswered:'Leads with visible Human-collected answers',
  communication:'Communication',platformContacted:'First platform contact recorded',aiContacted:'First AI contact recorded',humanContacted:'First Human contact recorded',customerResponded:'Customer responded after platform contact',aiAttempts:'AI accepted messages',humanAttempts:'Human accepted messages (actual author)',aiResponseSeconds:'AI first response (average)',humanResponseSeconds:'Customer’s whole wait for a first staff reply (average)',staffResponseSeconds:'Staff response since receiving the conversation (average)',samples:'Response samples',
  conversion:'Conversion',configured:'Leads with an explicit definition',converted:'Converted leads',unconfigured:'Leads without a definition',rate:'Rate for configured leads',definition:'Definition',payment:'Payment confirmed',enrollment:'Enrollment confirmed',
  currency:'Currency',revenue:'Confirmed revenue by currency and mode',amount:'Exact amount',records:'Records',payments:'Payment records by state',enrollmentRecords:'Enrollment records',conversations:'Conversations by state and controller',tasks:'Follow-up tasks',upcoming:'Upcoming',completed:'Completed',cancelled:'Cancelled',human:'Human',automation:'Automation',
  groups:'Scope breakdown',by:'Group by',authors:'Human author performance',leadsContacted:'Leads contacted by this author',asOf:'Overview calculated at',drill:'Filtered leads',metric:'Lead metric',more:'Next page',details:'Open lead',filter:'Filter this group',version:'Version',created:'Lead received',firstAi:'First AI contact',firstHuman:'First Human contact',firstPlatform:'First platform contact',firstResponse:'First customer response',
 },
 ar:{title:'التحليلات',basis:'تشمل دفعة العملاء المحتملين السجلات التي أُنشئت خلال الفترة المختارة، ويُعرض معها تاريخها التشغيلي المرتبط. يُحدّد تاريخ الإنشاء عضوية السجل في الدفعة.',
  qualificationComplete:'التأهيل مكتمل',qualificationIncomplete:'التأهيل غير مكتمل',
  humanNote:'تُحسب محاولات الموظف وأزمنة استجابته من كاتب الرسالة الفعلي. تبدأ استجابة الموظف من لحظة استلامه المحادثة، أو من رسالة العميل إن وصلت بعدها، ويظهر انتظار العميل الكامل منفصلًا. اختيار موظف يرشّح العملاء المحتملين المسندين إليه حاليًا ونشاطه هو. لا تُنسب سرعة AI إلى الموظف.',
  financeNote:'الإيراد والتحويل المالي يعتمدان على Payment مؤكدة بمصدر موثوق. سجلات TEST وLIVE والعملات المختلفة لها مجاميع منفصلة. هذه مجاميع تشغيلية لمجموعة العملاء المحتملين وليست إسنادًا محاسبيًا أو تحويل عملات.',
  qualificationNote:'يُحسب اكتمال التأهيل وفق قواعد الحملة الحالية والحقول المتاحة لك.',from:'إنشاء العميل المحتمل من',to:'إنشاء العميل المحتمل إلى',zone:'المنطقة الزمنية للإدخال',apply:'تحميل التحليلات',refresh:'تحديث التحليلات',loading:'جاري تحميل التحليلات…',error:'تعذّر تحميل التحليلات. تحقق من الصلاحية وضيّق الفترة ثم أعد المحاولة.',empty:'لا توجد سجلات ضمن النطاق.',
  branch:'الفرع',campaign:'الحملة',agent:'الوكيل المسند حاليًا',source:'المصدر',lifecycle:'حالة العميل المحتمل',conversation:'حالة المحادثة',controller:'المتحكم بالمحادثة',followup:'شرط المتابعة',mode:'وضع السجلات المالية',field:'حقل الحملة',value:'قيمة الحقل',all:'الكل',moreCampaigns:'خيارات حملات إضافية',moreAgents:'خيارات وكلاء إضافية',none:'غير محدد',
  overview:'مجموعة العملاء المحتملين',total:'العملاء المحتملون',open:'مفتوحة',closed:'مغلقة',archived:'مؤرشفة',unassigned:'غير مسندة',attention:'تحتاج انتباهًا',noFollowUp:'بلا متابعة مفتوحة',overdueFollowUp:'عملاء محتملون بمهام متأخرة',paid:'عملاء محتملون بدفع مؤكد',enrolled:'عملاء محتملون بتسجيل مؤكد',aiAnswered:'عملاء محتملون بإجابات ظاهرة جمعها AI',humanAnswered:'عملاء محتملون بإجابات ظاهرة جمعها موظف',
  communication:'التواصل',platformContacted:'أول تواصل للمنصة مسجل',aiContacted:'أول تواصل AI مسجل',humanContacted:'أول تواصل بشري مسجل',customerResponded:'رد العميل بعد تواصل المنصة',aiAttempts:'رسائل AI المقبولة',humanAttempts:'رسائل الموظف المقبولة بحسب الكاتب الفعلي',aiResponseSeconds:'متوسط أول استجابة للمساعد',humanResponseSeconds:'متوسط انتظار العميل كاملًا حتى أول رد من موظف',staffResponseSeconds:'متوسط استجابة الموظف منذ استلامه المحادثة',samples:'عينات الاستجابة',
  conversion:'التحويل',configured:'عملاء محتملون بتعريف تحويل صريح',converted:'عملاء محتملون تحوّلوا',unconfigured:'عملاء محتملون بلا تعريف تحويل',rate:'نسبة التحويل للعملاء ذوي التعريف المعتمد',definition:'التعريف',payment:'تأكيد الدفع',enrollment:'تأكيد التسجيل',
  currency:'العملة',revenue:'الإيراد المؤكد حسب العملة والوضع',amount:'المبلغ الدقيق',records:'السجلات',payments:'سجلات الدفع حسب الحالة',enrollmentRecords:'سجلات التسجيل',conversations:'المحادثات حسب الحالة والمتحكم',tasks:'مهام المتابعة',upcoming:'قادمة',completed:'مكتملة',cancelled:'ملغاة',human:'بشرية',automation:'أتمتة',
  groups:'تفصيل النطاق',by:'التجميع حسب',authors:'أداء الكاتب البشري',leadsContacted:'عملاء محتملون تواصل معها هذا الكاتب',asOf:'وقت احتساب الملخص',drill:'العملاء المحتملون المرشحة',metric:'مقياس العملاء المحتملون',more:'الصفحة التالية',details:'فتح العميل المحتمل',filter:'ترشيح بهذه المجموعة',version:'النسخة',created:'استلام العميل المحتمل',firstAi:'أول تواصل AI',firstHuman:'أول تواصل بشري',firstPlatform:'أول تواصل للمنصة',firstResponse:'أول رد للعميل',
 },
 fr:{title:'Analyses',basis:'Données actuelles des prospects créés pendant la période sélectionnée. Les dates filtrent la création du prospect, pas les paiements ou messages. Leur historique lié reste inclus.',
  humanNote:'Les tentatives et délais humains utilisent l’auteur réel du message. La réponse d’un agent commence quand il reçoit la conversation, ou au message du client s’il est arrivé après ; l’attente totale du client est indiquée séparément. Le filtre agent sélectionne le responsable actuel et l’activité humaine de cet auteur. La vitesse IA n’est jamais attribuée à un humain.',
  financeNote:'Seuls les paiements confirmés de source fiable contribuent au revenu et aux conversions financières. Modes TEST/LIVE et devises sont séparés. Totaux opérationnels de cohorte, sans attribution comptable ni change.',
  qualificationComplete:'Qualification terminée',qualificationIncomplete:'Qualification incomplète',
  qualificationNote:'La qualification est évaluée selon les règles actuelles de la campagne et les champs auxquels vous avez accès.',from:'Prospect créé depuis',to:'Prospect créé jusqu’à',zone:'Fuseau de saisie',apply:'Charger les analyses',refresh:'Actualiser les analyses',loading:'Chargement des analyses…',error:'Impossible de charger les analyses. Vérifiez les droits, réduisez la période et réessayez.',empty:'Aucun élément dans ce périmètre.',
  branch:'Agence',campaign:'Campagne',agent:'Agent actuellement attribué',source:'Source',lifecycle:'Cycle du prospect',conversation:'État de conversation',controller:'Contrôle de conversation',followup:'Condition de suivi',mode:'Mode des données financières',field:'Champ de campagne',value:'Valeur du champ',all:'Tous',moreCampaigns:'Autres campagnes',moreAgents:'Autres agents',none:'Non définie',
  overview:'Cohorte de prospects',total:'Prospects',open:'Ouverts',closed:'Fermés',archived:'Archivés',unassigned:'Non attribués',attention:'À examiner',noFollowUp:'Sans suivi ouvert',overdueFollowUp:'Prospects avec suivi en retard',paid:'Prospects avec paiement confirmé',enrolled:'Prospects inscrits',aiAnswered:'Prospects avec réponses IA visibles',humanAnswered:'Prospects avec réponses humaines visibles',
  communication:'Communication',platformContacted:'Premier contact plateforme enregistré',aiContacted:'Premier contact IA enregistré',humanContacted:'Premier contact humain enregistré',customerResponded:'Réponse client après contact plateforme',aiAttempts:'Messages IA acceptés',humanAttempts:'Messages humains acceptés par auteur réel',aiResponseSeconds:'Première réponse de l’IA (moyenne)',humanResponseSeconds:'Attente totale du client avant la première réponse d’un agent (moyenne)',staffResponseSeconds:'Réponse de l’agent depuis la prise en charge (moyenne)',samples:'Échantillons de réponse',
  conversion:'Conversion',configured:'Prospects avec définition explicite',converted:'Prospects convertis',unconfigured:'Prospects sans définition',rate:'Taux des prospects configurés',definition:'Définition',payment:'Paiement confirmé',enrollment:'Inscription confirmée',
  currency:'Devise',revenue:'Revenu confirmé par devise et mode',amount:'Montant exact',records:'Éléments',payments:'Paiements par état',enrollmentRecords:'Inscriptions',conversations:'Conversations par état et contrôle',tasks:'Tâches de suivi',upcoming:'À venir',completed:'Terminées',cancelled:'Annulées',human:'Humaines',automation:'Automatisation',
  groups:'Répartition du périmètre',by:'Grouper par',authors:'Performance des auteurs humains',leadsContacted:'Prospects contactés par cet auteur',asOf:'Synthèse calculée le',drill:'Prospects filtrés',metric:'Mesure des prospects',more:'Page suivante',details:'Ouvrir le prospect',filter:'Filtrer ce groupe',version:'Version',created:'Prospect reçu',firstAi:'Premier contact IA',firstHuman:'Premier contact humain',firstPlatform:'Premier contact plateforme',firstResponse:'Première réponse client',
 },
} as const;
const blank:Filter={branchId:'',campaignId:'',assignedAgentId:'',sourceKind:'',lifecycle:'',conversationState:'',controller:'',followup:'',paymentMode:'LIVE',fieldId:'',fieldValue:'',from:'',to:''};
type FinancialRecord = {
 id:string;lead_id:string;provider:string;state:string;mode:string;currency:string;amount:string;
 branch_name:string;campaign_name:string;archived:boolean;confirmed_at:string|null;enrolled_at:string|null;
};
type FinancialPage = { items:FinancialRecord[];nextCursor:string|null };
const presets:AnalyticsPreset[]=['TODAY','WEEK','MONTH','CUSTOM'];
export type AnalyticsInitialView = {
 basis?:AnalyticsBasis;period?:AnalyticsPreset;from?:string;to?:string;metric?:AchievementMetric;cohortMetric?:string;paymentMode?:FinancialMode;
};

export function AnalyticsWorkspace({locale,api,user,branches,onOpenLead,initialView}:{locale:Locale;api:Api;user:{id:string;role:string;branchId:string|null;name:string;testFinancialVisibility?:boolean};branches:{id:string;name:string}[];onOpenLead:(id:string)=>void;initialView?:AnalyticsInitialView}){
 const t=words[locale],epoch=useRef(0),catalogEpoch=useRef(0),fieldEpoch=useRef(0),[form,setForm]=useState<Filter>(blank),[applied,setApplied]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const p=performanceCopy[locale],personal=user.role==='AGENT';
 const initialBasis=initialView?.basis??(personal?'ACHIEVEMENT':'COHORT'),initialPeriod=initialView?.period??'MONTH';
 const [basis,setBasis]=useState<AnalyticsBasis>(initialBasis),[preset,setPreset]=useState<AnalyticsPreset>(initialPeriod);
 const [achievement,setAchievement]=useState<AchievementReport|null>(null),[achievementRecords,setAchievementRecords]=useState<AchievementRecords|null>(null);
 const [achievementSelection,setAchievementSelection]=useState<AchievementSelection|null>(null);
 const [report,setReport]=useState<Report|null>(null),[by,setBy]=useState<'CAMPAIGN'|'BRANCH'|'SOURCE'>('CAMPAIGN'),[groups,setGroups]=useState<{items:Group[];nextAfter:string|null}>({items:[],nextAfter:null}),
  [authors,setAuthors]=useState<{items:Author[];nextAfter:string|null}>({items:[],nextAfter:null}),[leads,setLeads]=useState<{items:Lead[];nextCursor:string|null}|null>(null),[metric,setMetric]=useState('ALL');
 const [campaigns,setCampaigns]=useState<{id:string;name:string}[]>([]),[agents,setAgents]=useState<{id:string;name:string}[]>([]),[nextCampaign,setNextCampaign]=useState<string|null>(null),[nextAgent,setNextAgent]=useState<string|null>(null),[fields,setFields]=useState<Field[]>([]);
 const [campaignPaged,setCampaignPaged]=useState(false),[agentPaged,setAgentPaged]=useState(false);
 const [financial,setFinancial]=useState<FinancialPage|null>(null);
 const [metricMode,setMetricMode]=useState<FinancialMode>();
 const canChooseFinancialMode=user.role!=='AGENT'||user.testFinancialVisibility;
 const financialLabels={
  ar:{open:'عرض سجلات الدفع والتسجيل',archived:'سجل محمي من الفرع الأصلي',basis:'تُنسب السجلات المحمية إلى فرعها وحملتها الأصليين. فلاتر الحقول والمحادثات والمتابعات والتنبيهات تخص العمل الحالي.'},
  en:{open:'View payment and enrollment records',archived:'Protected record from the original branch',basis:'Protected records are attributed to their original branch and campaign. Field, conversation, follow-up and attention filters apply to current work.'},
  fr:{open:'Afficher les paiements et les inscriptions',archived:'Enregistrement protégé de l’agence d’origine',basis:'Les enregistrements protégés restent attribués à leur agence et campagne d’origine. Les filtres de champs, conversations, suivis et alertes portent sur le travail actuel.'},
 }[locale];
 const firstChoices={ar:{campaign:'أول خيارات الحملات',agent:'أول خيارات الوكلاء'},en:{campaign:'First campaign choices',agent:'First agent choices'},fr:{campaign:'Premiers choix de campagnes',agent:'Premiers choix d’agents'}}[locale];
 const selectedOptions=useRef<Partial<Record<keyof Filter,{value:string;label:string}>>>({});
 const count=(s:string|null|undefined)=>{try{return s==null?'—':new Intl.NumberFormat(locale).format(BigInt(s));}catch{return s??'—';}};
 const time=(s:string|null)=>s?new Date(s).toLocaleString(locale,{timeZone:report?.timezone}):'—';
 function clear(){setReport(null);setGroups({items:[],nextAfter:null});setAuthors({items:[],nextAfter:null});setLeads(null);setFinancial(null);setAchievement(null);setAchievementRecords(null);}
 function change(k:keyof Filter,v:string){setForm(f=>({...f,[k]:v,...(k==='branchId'?{campaignId:'',assignedAgentId:'',fieldId:'',fieldValue:''}:{}),...(k==='campaignId'?{fieldId:'',fieldValue:''}:{}),...(k==='fieldId'?{fieldValue:''}:{})}));}
 async function catalog(kind:'campaigns'|'users',cursor?:string){const n=catalogEpoch.current,branch=form.branchId||user.branchId;
  if(kind==='users'&&personal)return;
  try{const r=await api<{items:{id:string;name:string;role?:string;branch_id?:string}[];nextCursor:string|null}>('/api/'+kind+'?limit=25'+(kind==='campaigns'&&branch?'&branchId='+encodeURIComponent(branch):'')+(cursor?'&cursor='+encodeURIComponent(cursor):''));
   if(n!==catalogEpoch.current)return;if(kind==='campaigns'){setCampaigns(r.items);setNextCampaign(r.nextCursor);setCampaignPaged(Boolean(cursor));}else{setAgents(r.items.filter(a=>a.role==='AGENT'&&(!branch||a.branch_id===branch)));setNextAgent(r.nextCursor);setAgentPaged(Boolean(cursor));}}
  catch{if(n===catalogEpoch.current){if(kind==='campaigns'){setCampaigns([]);setNextCampaign(null);}else{setAgents([]);setNextAgent(null);}clear();setError(true);}}}
 useEffect(()=>{catalogEpoch.current++;setCampaigns([]);setAgents([]);setNextCampaign(null);setNextAgent(null);setCampaignPaged(false);setAgentPaged(false);void catalog('campaigns');void catalog('users');return()=>{catalogEpoch.current++;};},[form.branchId,user.id,user.role,user.branchId]);
 useEffect(()=>{const n=++fieldEpoch.current;setFields([]);if(!personal&&form.campaignId)void api<{items:Field[]}>('/api/campaigns/'+form.campaignId+'/filter-fields').then(r=>{if(n===fieldEpoch.current)setFields(r.items);}).catch(()=>{if(n===fieldEpoch.current){setFields([]);clear();setError(true);}});return()=>{fieldEpoch.current++;};},[form.campaignId,user.id,personal]);
 function query(f:Filter,view:AnalyticsBasis,period:AnalyticsPreset){
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries(f)){
   if(!value||['from','to','fieldValue'].includes(key)||key==='fieldId'&&f.fieldValue==='')continue;
   params.set(key,value);
  }
  if(!canChooseFinancialMode)params.set('paymentMode','LIVE');
  params.set(view==='COHORT'?'calendarPeriod':'period',period);
  if(period==='CUSTOM'){
   params.set(view==='COHORT'?'startDate':'from',f.from);
   params.set(view==='COHORT'?'endDate':'to',f.to);
  }
  if(f.fieldId&&f.fieldValue!==''){
   const field=fields.find(x=>x.id===f.fieldId);
   params.set('fieldValue',JSON.stringify(fieldFilterValue(field,f.fieldValue)));
  }
  return params;
 }
 function freezePeriod(params:URLSearchParams,view:AnalyticsBasis,range:CalendarRange){
  const frozen=new URLSearchParams(params);
  frozen.set(view==='COHORT'?'calendarPeriod':'period','CUSTOM');
  frozen.set(view==='COHORT'?'startDate':'from',range.from);
  frozen.set(view==='COHORT'?'endDate':'to',range.to);
  return frozen.toString();
 }
 function getAchievementRecords(base:string,target:AchievementSelection,cursor?:string){
  const params=new URLSearchParams(base);
  params.set('metric',target.metric);
  if(target.mode)params.set('financialMetricMode',target.mode);
  if(target.currency)params.set('currency',target.currency);
  if(cursor)params.set('cursor',cursor);
  return api<AchievementRecords>('/api/analytics/achievement-records?'+params);
 }
 async function load(f:Filter,view=basis,period=preset,open?:AnalyticsInitialView){
  const n=++epoch.current;
  setBusy(true);setError(false);clear();
  try{
   const params=query(f,view,period);
   if(view==='ACHIEVEMENT'){
    const data=await api<AchievementReport>('/api/analytics/achievements?'+params);
    if(n!==epoch.current)return;
    const frozen=freezePeriod(params,view,data.period);
    setApplied(frozen);setAchievement(data);
    if(open?.metric){
     const target={metric:open.metric,mode:open.metric==='COMPLETED_FOLLOW_UPS'?undefined:data.financialByMode[0]?.mode};
     const details=await getAchievementRecords(frozen,target);
     if(n!==epoch.current)return;
     setAchievementSelection(target);setAchievementRecords(details);
    }
   }else{
    const [data,breakdown,people]=await Promise.all([
     api<Report>('/api/analytics/overview?'+params),
     personal?null:api<typeof groups>('/api/analytics/groups?'+params+'&by='+by),
     personal?null:api<typeof authors>('/api/analytics/agents?'+params),
    ]);
    if(n!==epoch.current)return;
    const frozen=freezePeriod(params,view,data.period);
    setApplied(frozen);setReport(data);
    if(breakdown)setGroups(breakdown);
    if(people)setAuthors(people);
    if(open?.cohortMetric){
     const details=await api<{items:Lead[];nextCursor:string|null}>('/api/analytics/leads?'+frozen+'&metric='+encodeURIComponent(open.cohortMetric));
     if(n!==epoch.current)return;
     setMetric(open.cohortMetric);setMetricMode(undefined);setLeads(details);
    }
   }
   setForm(f);
  }catch{if(n===epoch.current){clear();setError(true);}}
  finally{if(n===epoch.current)setBusy(false);}
 }
 async function openAchievement(target:AchievementSelection,cursor?:string){
  const n=++epoch.current;
  setBusy(true);setError(false);
  try{
   const details=await getAchievementRecords(applied,target,cursor);
   if(n!==epoch.current)return;
   setAchievementSelection(target);setAchievementRecords(details);
  }catch{if(n===epoch.current){clear();setError(true);}}
  finally{if(n===epoch.current)setBusy(false);}
 }
 async function page(kind:'groups'|'agents'|'leads',cursor?:string,m=metric,mode?:FinancialMode){const n=++epoch.current;setBusy(true);setError(false);if(kind==='leads')setLeads(null);
  try{const tail=kind==='groups'?'&by='+by+(cursor?'&after='+encodeURIComponent(cursor):''):kind==='agents'?(cursor?'&after='+cursor:''):'&metric='+m+(cursor?'&cursor='+encodeURIComponent(cursor):'');
   const r=await api<typeof groups|typeof authors|{items:Lead[];nextCursor:string|null}>('/api/analytics/'+kind+'?'+applied+tail+(mode?'&financialMetricMode='+mode:''));if(n!==epoch.current)return;
   if(kind==='groups')setGroups(r as typeof groups);else if(kind==='agents')setAuthors(r as typeof authors);else{setLeads(r as {items:Lead[];nextCursor:string|null});setMetric(m);setMetricMode(mode);}
  }catch{if(n===epoch.current){clear();setError(true);}}finally{if(n===epoch.current)setBusy(false);}}
 async function financialPage(cursor?:string) {
  const n=++epoch.current;
  setBusy(true);
  setError(false);
  setFinancial(null);
  try {
   const query=new URLSearchParams(applied);
   if(cursor) query.set('cursor',cursor);
   const result=await api<FinancialPage>('/api/analytics/financial-records?'+query.toString());
   if(n===epoch.current) setFinancial(result);
  } catch {
   if(n===epoch.current){clear();setError(true);}
  } finally {
   if(n===epoch.current) setBusy(false);
  }
 }
 useEffect(()=>{
  const f={...blank,from:initialView?.from??'',to:initialView?.to??'',
   paymentMode:canChooseFinancialMode?initialView?.paymentMode??blank.paymentMode:blank.paymentMode};
  setBasis(initialBasis);setPreset(initialPeriod);setForm(f);
  void load(f,initialBasis,initialPeriod,initialView);
  return()=>{epoch.current++;};
 },[user.id,user.role,user.branchId,user.testFinancialVisibility,initialBasis,initialPeriod,initialView?.from,initialView?.to,
  initialView?.metric,initialView?.cohortMetric,initialView?.paymentMode]);
 useEffect(()=>{selectedOptions.current={};},[user.id,user.role,user.branchId]);
 const select=(key:keyof Filter,label:string,options:{value:string;label:string}[])=> {
  const cached=selectedOptions.current[key],missing=form[key]&&!options.some(o=>o.value===form[key]);
  return <label>{label}<select aria-label={label} value={form[key]} disabled={busy} onChange={e=>{selectedOptions.current[key]=options.find(o=>o.value===e.target.value)??{value:e.target.value,label:e.target.selectedOptions[0]?.textContent??e.target.value};change(key,e.target.value);}}>{key!=='paymentMode'&&<option value="">{t.all}</option>}{missing&&<option value={form[key]}>{cached?.value===form[key]?cached.label:form[key]}</option>}{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
 };
 function filterGroup(g:Group){const key=by==='CAMPAIGN'?'campaignId':by==='BRANCH'?'branchId':'sourceKind';selectedOptions.current[key]={value:g.id,label:by==='SOURCE'?stateText(g.name,locale):g.name};
  void load({...form,...(by==='CAMPAIGN'?{campaignId:g.id,fieldId:'',fieldValue:''}:by==='BRANCH'?{branchId:g.id,campaignId:'',assignedAgentId:'',fieldId:'',fieldValue:''}:{sourceKind:g.id})});}
 const values=(list:string[])=>list.map(value=>({value,label:stateText(value,locale)}));
 const metrics=[['total','ALL'],['open','OPEN'],['closed','CLOSED'],['archived','ARCHIVED'],['unassigned','UNASSIGNED'],['attention','ATTENTION'],['noFollowUp','NO_FOLLOW_UP'],['overdueFollowUp','OVERDUE_FOLLOW_UP'],['paid','PAID'],['enrolled','ENROLLED'],['aiAnswered','AI_ANSWERED'],['humanAnswered','HUMAN_ANSWERED'],['qualificationComplete','QUALIFICATION_COMPLETE'],['qualificationIncomplete','QUALIFICATION_INCOMPLETE']] as const;
 const communication=[['platformContacted','PLATFORM_CONTACTED'],['aiContacted','AI_CONTACTED'],['humanContacted','HUMAN_CONTACTED'],['customerResponded','CUSTOMER_RESPONDED']] as const;
 const drillLabel=[...metrics,...communication,['converted','CONVERTED'] as const].find(([,code])=>code===metric)?.[0];
 const definition=(d:string|null)=>d==='PAYMENT_CONFIRMED'?t.payment:d==='ENROLLMENT_CONFIRMED'?t.enrollment:d==='FIELD_VALUE'
  ? {ar:'قيمة حقل في الحملة',en:'Campaign field value',fr:'Valeur d’un champ de campagne'}[locale]:t.none;
 const chosenField=fields.find(f=>f.id===form.fieldId);
 const currentReport=report??achievement;
 const criteria=new URLSearchParams(applied);
 const scope=[
  branches.find(b=>b.id===criteria.get('branchId'))?.name,
  campaigns.find(c=>c.id===criteria.get('campaignId'))?.name,
  agents.find(a=>a.id===criteria.get('assignedAgentId'))?.name
 ].filter(Boolean);
 const amounts=report?.revenue??achievement?.financialByMode.flatMap(group=>group.revenue)??[];
 const currencies=[...new Set(amounts.map(row=>row.currency))];
 const filterTitle={ar:'الفترة والفلاتر',en:'Period and filters',fr:'Période et filtres'}[locale];
 function selectBasis(view:AnalyticsBasis){
  if(view===basis)return;
  setBasis(view);
  if(preset==='CUSTOM'&&(!form.from||!form.to)){clear();return;}
  void load(form,view);
 }
 function selectPeriod(period:AnalyticsPreset){
  if(period===preset)return;
  setPreset(period);
  if(period==='CUSTOM'){
   setForm(f=>({...f,from:f.from||currentReport?.period.from||'',to:f.to||currentReport?.period.to||''}));
   return;
  }
  void load(form,basis,period);
 }
 return <section className="panel" data-analytics-workspace>
  <h2 className={personal?undefined:"analytics-inner-title"}>{personal?p.personal:t.title}</h2>{personal&&<p>{p.personalScope}</p>}
  <CompactControls label={filterTitle}>
  <div className="analytics-scope-buttons">
   <button type="button" className="secondary" aria-pressed={basis==='COHORT'} disabled={busy} onClick={()=>selectBasis('COHORT')}>{p.cohort}</button>
   <button type="button" className="secondary" aria-pressed={basis==='ACHIEVEMENT'} disabled={busy} onClick={()=>selectBasis('ACHIEVEMENT')}>{p.achievement}</button>
  </div>
  <div className="analytics-scope-buttons">
   {presets.map(period=><button type="button" className="secondary" key={period} disabled={busy}
    aria-pressed={preset===period} onClick={()=>selectPeriod(period)}>{p[period]}</button>)}
  </div>
  <form className="lead-search-form" data-analytics-filters onSubmit={e=>{e.preventDefault();void load(form);}}>
   {!personal&&select('branchId',t.branch,branches.map(b=>({value:b.id,label:b.name})))}{select('campaignId',t.campaign,campaigns.map(c=>({value:c.id,label:c.name})))}
   {nextCampaign&&<button type="button" disabled={busy} onClick={()=>void catalog('campaigns',nextCampaign)}>{t.moreCampaigns}</button>}
   {campaignPaged&&<button type="button" disabled={busy} onClick={()=>void catalog('campaigns')}>{firstChoices.campaign}</button>}
   {!personal&&<>
    {select('assignedAgentId',t.agent,agents.map(a=>({value:a.id,label:a.name})))}{nextAgent&&<button type="button" disabled={busy} onClick={()=>void catalog('users',nextAgent)}>{t.moreAgents}</button>}
    {agentPaged&&<button type="button" disabled={busy} onClick={()=>void catalog('users')}>{firstChoices.agent}</button>}
    {select('sourceKind',t.source,values(['MANUAL','META','GENERIC_SOURCE','IMPORT_CSV','IMPORT_EXCEL','IMPORT_GOOGLE_SHEETS','MESSAGING_INBOUND']))}{select('lifecycle',t.lifecycle,values(['OPEN','CLOSED','ARCHIVED']))}
    {select('conversationState',t.conversation,values(['AI_ACTIVE','AI_WAITING_FOR_LEAD','AI_HANDOFF_REQUIRED','WAITING_FOR_HUMAN','HUMAN_ACTIVE','CLOSED']))}{select('controller',t.controller,values(['AI','HUMAN','NONE']))}
    {select('followup',t.followup,values(['NONE','OVERDUE','UPCOMING']))}
    {form.campaignId&&select('fieldId',t.field,fields.map(f=>({value:f.id,label:f.label})))}{chosenField&&<label>{t.value}<FieldFilterValue locale={locale} field={chosenField} value={form.fieldValue} onChange={v=>change('fieldValue',v)} label={t.value} all={t.all}/></label>}
   </>}
   {canChooseFinancialMode&&select('paymentMode',t.mode,values(['LIVE','TEST','ALL']))}
   {preset==='CUSTOM'&&<>
    <label>{p.from}<input type="date" required max={form.to||undefined} value={form.from} onChange={e=>change('from',e.target.value)}/></label>
    <label>{p.to}<input type="date" required min={form.from||undefined} value={form.to} onChange={e=>change('to',e.target.value)}/></label>
   </>}
   <button disabled={busy}>{t.apply}</button>
  </form></CompactControls>{busy&&<p className="loading" role="status">{t.loading}</p>}{error&&<p className="error" role="alert">{t.error}</p>}
  {currentReport?.period&&<p className="analytics-report-criteria">
   <strong>{rangeLabel(locale,currentReport.period.from,currentReport.period.to)}</strong>
   <span>{[achievement?p.achievement:p.cohort,...scope,criteria.get('paymentMode'),...currencies].filter(Boolean).join(' · ')}</span>
   <span>{p.timezone} <bdi>{currentReport.timezone}</bdi></span>
   {achievement&&<button className="secondary" type="button" disabled={busy} onClick={()=>void load(form)}>{t.refresh}</button>}
  </p>}
  {achievement&&<AchievementAnalytics locale={locale} report={achievement} busy={busy} records={achievementRecords}
   selection={achievementSelection} count={count} onRecords={(target,cursor)=>void openAchievement(target,cursor)} onOpenLead={onOpenLead}/>}
  {report&&<div data-analytics-report><header className="report-toolbar"><p>{t.asOf}: <time dateTime={report.as_of}>{time(report.as_of)}</time> · <bdi className="badge">{report.paymentMode}</bdi></p><button className="secondary" disabled={busy} onClick={()=>void load(form)}>{t.refresh}</button></header>
   <details className="analytics-cohort-summary"><summary>{p.definition}</summary><p>{t.basis}</p><p>{t.humanNote}</p><p>{t.financeNote}</p></details>
   <section className="report-section">
    <h3>{t.overview}</h3><div className="analytics-metrics">{metrics.filter(([key])=>!report.financial_by_mode||key!=='paid'&&key!=='enrolled').map(([key,m])=><button key={key} data-analytics-metric={m} disabled={busy} onClick={()=>void page('leads',undefined,m)}><span>{t[key]}</span><strong>{count(report.leads[key])}</strong></button>)}</div><p>{t.qualificationNote}</p>
   </section>
   <section className="report-section">
    <h3>{t.communication}</h3><div className="analytics-metrics">{communication.map(([key,m])=><button key={key} data-analytics-metric={m} disabled={busy} onClick={()=>void page('leads',undefined,m)}><span>{t[key]}</span><strong>{count(report.communication[key])}</strong></button>)}</div>
    <dl>{(['aiAttempts','humanAttempts'] as const).map(k=><div key={k}><dt>{t[k]}</dt><dd data-analytics-value={k}>{report.communication[k]??'—'}</dd></div>)}
     {([['aiResponseSeconds','aiResponseSamples'],['staffResponseSeconds','staffResponseSamples'],...personal?[]:[['humanResponseSeconds','humanResponseSamples']] as const] as const).map(([k,samples])=><div key={k}><dt>{t[k]}</dt><dd data-analytics-value={k}>{durationText(report.communication[k],locale)} · {t.samples}: {count(report.communication[samples])}</dd></div>)}</dl>
   </section>
   <section className="report-section">
   <h3>{t.conversion}</h3><p>{t.configured}: {count(report.conversion.configuredLeads)} · {t.unconfigured}: {count(report.conversion.unconfiguredLeads)}</p>
   {report.field_conversion&&report.field_conversion.configuredLeads!=='0'&&<section data-analytics-field-conversion>
    <h4>{definition('FIELD_VALUE')}</h4>
    <p>{t.rate}: <strong>{report.field_conversion.rate===null?t.none:report.field_conversion.rate+'%'}</strong></p>
    <button disabled={busy} data-analytics-metric="CONVERTED" onClick={()=>void page('leads',undefined,'CONVERTED')}>{t.converted}: {count(report.field_conversion.converted)}</button>
   </section>}
   {report.financial_by_mode?report.financial_by_mode.map(row=><section key={row.mode} data-analytics-financial-mode={row.mode}>
    <h4><bdi>{stateText(row.mode,locale)}</bdi></h4>
    <button disabled={busy} data-analytics-metric="PAID" onClick={()=>void page('leads',undefined,'PAID',row.mode)}>{t.paid}: {count(row.paid)}</button>
    <button disabled={busy} data-analytics-metric="ENROLLED" onClick={()=>void page('leads',undefined,'ENROLLED',row.mode)}>{t.enrolled}: {count(row.enrolled)}</button>
    <p>{t.rate}: <strong data-analytics-conversion>{row.conversion.rate===null?t.none:row.conversion.rate+'%'}</strong></p>
    <button disabled={busy} data-analytics-metric="CONVERTED" onClick={()=>void page('leads',undefined,'CONVERTED',row.mode)}>{t.converted}: {count(row.conversion.converted)}</button>
   </section>):<><p>{t.rate}: <strong data-analytics-conversion>{report.conversion.rate===null?t.none:report.conversion.rate+'%'}</strong></p><button disabled={busy} data-analytics-metric="CONVERTED" onClick={()=>void page('leads',undefined,'CONVERTED')}>{t.converted}: {count(report.conversion.converted)}</button></>}
   <h3>{t.revenue}</h3><div className="table-scroll"><table data-analytics-revenue><thead><tr><th>{t.mode}</th><th>{t.currency}</th><th>{t.amount}</th><th>{t.records}</th></tr></thead><tbody>{report.revenue.map(r=><tr key={r.mode+':'+r.currency}><td data-label={t.mode}><bdi>{stateText(r.mode,locale)}</bdi></td><td data-label={t.currency}><bdi>{r.currency}</bdi></td><td data-label={t.amount}><bdi>{r.amount}</bdi></td><td data-label={t.records}>{count(r.payments)}</td></tr>)}</tbody></table></div>{!report.revenue.length&&<p>{t.empty}</p>}
   <h3>{t.payments}</h3>{report.payments.map(p=><p key={p.mode+':'+p.state}><bdi>{stateText(p.mode,locale)} · {stateText(p.state,locale)}</bdi> {count(p.count)}</p>)}
   {report.financial_by_mode?report.financial_by_mode.map(row=><p key={row.mode}>{t.enrollmentRecords} · <bdi>{stateText(row.mode,locale)}</bdi> {count(row.enrollmentRecords)}</p>):<p>{t.enrollmentRecords}: {count(report.enrollment_records)}</p>}
   {user.role==='SUPER_ADMIN'&&<p>{financialLabels.basis}</p>}
   <button type="button" disabled={busy} onClick={()=>void financialPage()}>{financialLabels.open}</button>
   {financial&&<section data-financial-records>
    {!financial.items.length&&<p>{t.empty}</p>}
    {financial.items.map(record=><article key={record.id}>
     <p>{record.branch_name} · {record.campaign_name}</p>
     {record.archived&&<p>{financialLabels.archived}</p>}
     <p><bdi>{stateText(record.provider,locale)} · {record.amount} {record.currency} · {stateText(record.mode,locale)} · {stateText(record.state,locale)}</bdi></p>
     {record.confirmed_at&&<time>{time(record.confirmed_at)}</time>}
     {record.enrolled_at&&<p>{t.enrolled} · <time>{time(record.enrolled_at)}</time></p>}
     <button type="button" onClick={()=>onOpenLead(record.lead_id)}>{t.details}</button>
    </article>)}
    {financial.nextCursor&&<button type="button" disabled={busy} onClick={()=>void financialPage(financial.nextCursor!)}>{t.more}</button>}
   </section>}
   </section>
   <section className="report-section">
   <h3>{t.conversations}</h3>{report.conversations.map(c=><p key={c.state+':'+c.controller}>{stateText(c.state,locale)} · {stateText(c.controller,locale)}: {count(c.count)}</p>)}
   <h3>{t.tasks}</h3><dl>{(['open','overdue','upcoming','completed','cancelled','human','automation'] as const).map(k=><div key={k}><dt>{k==='overdue'?t.overdueFollowUp:t[k]}</dt><dd>{count(report.follow_ups[k])}</dd></div>)}</dl>
   </section>
   {!personal&&<><section data-analytics-groups><h3>{t.groups}</h3><label>{t.by}<select aria-label={t.by} value={by} disabled={busy} onChange={e=>{setBy(e.target.value as typeof by);setGroups({items:[],nextAfter:null});}}><option value="CAMPAIGN">{t.campaign}</option><option value="BRANCH">{t.branch}</option><option value="SOURCE">{t.source}</option></select></label><button disabled={busy} onClick={()=>void page('groups')}>{t.refresh}</button>
    {groups.items.map(g=><article key={g.id}><h4>{by==='SOURCE'?stateText(g.name,locale):g.name}</h4><p>{t.total}: {count(g.leads)}{!g.conversion_by_mode&&<> · {t.converted}: {count(g.converted)} / {count(g.configured_leads)} · {g.rate===null?t.none:g.rate+'%'}</>}</p>
     {g.conversion_by_mode?.map(row=><p key={row.mode}><bdi>{stateText(row.mode,locale)}</bdi> · {t.converted}: {count(row.conversion.converted)} / {count(row.conversion.configuredLeads)} · {row.conversion.rate===null?t.none:row.conversion.rate+'%'}</p>)}
     {g.field_conversion&&g.field_conversion.configuredLeads!=='0'&&<p>{definition('FIELD_VALUE')} · {t.converted}: {count(g.field_conversion.converted)} / {count(g.field_conversion.configuredLeads)} · {g.field_conversion.rate===null?t.none:g.field_conversion.rate+'%'}</p>}
     {by==='CAMPAIGN'&&<p>{t.definition}: {definition(g.definition)} · {t.version} {g.definition_version}</p>}
     {by==='SOURCE'&&<p>{t.qualificationComplete} <strong>{count(g.qualification_complete)}</strong> · {t.qualificationIncomplete} <strong>{count(g.qualification_incomplete)}</strong></p>}
     <button disabled={busy} onClick={()=>filterGroup(g)}>{t.filter}</button></article>)}{groups.nextAfter&&<button disabled={busy} onClick={()=>void page('groups',groups.nextAfter!)}>{t.more}</button>}</section>
   <section data-analytics-authors><h3>{t.authors}</h3>{authors.items.map(a=><article key={a.id}><h4>{a.name}</h4><p>{t.leadsContacted}: {count(a.contacted_leads)} · {t.humanAttempts}: {count(a.human_attempts)} · {t.samples}: {count(a.response_samples)} · {t.staffResponseSeconds}: {durationText(a.response_seconds,locale)}</p></article>)}{!authors.items.length&&<p>{t.empty}</p>}{authors.nextAfter&&<button disabled={busy} onClick={()=>void page('agents',authors.nextAfter!)}>{t.more}</button>}</section></>}
  </div>}
  {leads&&<section data-analytics-drilldown><h3>{t.drill} · {drillLabel?t[drillLabel]:metric}{metricMode&&<> · <bdi>{metricMode}</bdi></>}</h3>{leads.items.map(l=><article key={l.id} data-analytics-lead={l.id}><h4>{l.contact_name??l.id}</h4><p>{l.campaign_name} · {l.branch_name} · {stateText(l.lifecycle,locale)}</p><dl>{([['created_at','created'],['first_platform','firstPlatform'],['first_ai','firstAi'],['first_human','firstHuman'],['first_customer_response','firstResponse']] as const).map(([k,label])=><div key={k}><dt>{t[label]}</dt><dd>{time(l[k])}</dd></div>)}</dl><button disabled={busy} onClick={()=>onOpenLead(l.id)}>{t.details}</button></article>)}{!leads.items.length&&<p>{t.empty}</p>}{leads.nextCursor&&<button disabled={busy} onClick={()=>void page('leads',leads.nextCursor!,metric,metricMode)}>{t.more}</button>}</section>}
 </section>;
}
