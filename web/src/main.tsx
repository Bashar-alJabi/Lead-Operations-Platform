import {BulkFollowupsWorkspace} from './BulkFollowupsWorkspace.js';
import {BulkFieldsWorkspace} from './BulkFieldsWorkspace.js';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, createApi } from './api.js';
import { useNotificationIndicator } from './useNotificationIndicator.js';
import './style.css';
import './workspaces.css';
import { LeadFields, LeadCreationFields, formatValue } from './LeadFields.js';
import { ManualCampaignPicker } from './ManualCampaignPicker.js';
import { LeadIntakeOrigin } from './LeadIntakeOrigin.js';
import { campaignGuideLabels,type CampaignSetupStep } from './CampaignSetupGuide.js';
import { LeadSearch, defaultLeadColumns, type LeadColumn } from './LeadSearch.js';
import { BranchTimeWorkspace } from './BranchTimeWorkspace.js';
import { AgentProfileWorkspace,agentProfileLabel } from './AgentProfileWorkspace.js';
import { StaffOperationalScope,staffOperationalScopeLabel } from './StaffOperationalScope.js';
import { StaffDeactivation } from './StaffDeactivation.js';
import { UserPasswordReset,passwordResetLabel } from './UserPasswordReset.js';
import { AIHumanHandoffQueue } from './AIHumanHandoffQueue.js';
import { WorkingHoursEditor } from './WorkingHoursEditor.js';
import { StaffMessagingDestination, staffMessagingLabel } from './StaffMessagingDestination.js';
import { NotificationCenter, integrationPages } from './NotificationCenter.js';
import {IntegrationCatalog,type IntegrationWorkspace} from './IntegrationCatalog.js';
import {Dashboard} from './Dashboard.js';
import {Appearance} from './Appearance.js';
import {Brand,WorkspaceShell,type WorkspacePage as Page} from './WorkspaceShell.js';
import {DiscardDialog} from './DiscardDialog.js';
import {Icon,WorkflowMotif} from './WorkspaceIcons.js';

const EmailSetup = lazy(() => import('./EmailSetup.js').then(module => ({default:module.EmailSetup})));
const FieldWorkspace = lazy(() => import('./FieldWorkspace.js').then(module => ({default:module.FieldWorkspace})));
const ContactWorkspace = lazy(() => import('./ContactWorkspace.js').then(module => ({default:module.ContactWorkspace})));
const LeadQualification = lazy(() => import('./LeadQualification.js').then(module => ({default:module.LeadQualification})));
const LeadWorkflow = lazy(() => import('./LeadWorkflow.js').then(module => ({default:module.LeadWorkflow})));
const FollowupQueue = lazy(() => import('./LeadWorkflow.js').then(module => ({default:module.FollowupQueue})));
const LeadPaymentMethods = lazy(() => import('./PaymentMethods.js').then(module => ({default:module.LeadPaymentMethods})));
const ImportWorkspace = lazy(() => import('./ImportWorkspace.js').then(module => ({default:module.ImportWorkspace})));
const ImportContactReviewWorkspace = lazy(() => import('./ImportContactReviewWorkspace.js').then(module => ({default:module.ImportContactReviewWorkspace})));
const ExportWorkspace = lazy(() => import('./ExportWorkspace.js').then(module => ({default:module.ExportWorkspace})));
const AnalyticsWorkspace = lazy(() => import('./AnalyticsWorkspace.js').then(module => ({default:module.AnalyticsWorkspace})));
const AIOperationsFacts = lazy(() => import('./AIOperationsFacts.js').then(module => ({default:module.AIOperationsFacts})));
const AuditWorkspace = lazy(() => import('./AuditWorkspace.js').then(module => ({default:module.AuditWorkspace})));
const CampaignWorkspace = lazy(() => import('./CampaignWorkspace.js').then(module => ({default:module.CampaignWorkspace})));
const MessagingSetup = lazy(() => import('./MessagingSetup.js').then(module => ({default:module.MessagingSetup})));
const LeadCustomerOperations = lazy(() => import('./LeadCustomerOperations.js').then(module => ({default:module.LeadCustomerOperations})));
const MetaSourceSetup = lazy(() => import('./MetaSourceSetup.js').then(module => ({default:module.MetaSourceSetup})));
const GenericSourceWorkspace = lazy(() => import('./GenericSourceWorkspace.js').then(module => ({default:module.GenericSourceWorkspace})));
const PaymentSetup = lazy(() => import('./PaymentSetup.js').then(module => ({default:module.PaymentSetup})));
const AISetup = lazy(() => import('./AISetup.js').then(module => ({default:module.AISetup})));
const AutomationWorkspace = lazy(() => import('./AutomationWorkspace.js').then(module => ({default:module.AutomationWorkspace})));
const GoogleSetup = lazy(() => import('./GoogleSetup.js').then(module => ({default:module.GoogleSetup})));

function LeadTool({label,loading,children,autoOpen=false}:{label:string;loading:string;children:React.ReactNode;autoOpen?:boolean}) {
  const [visited,setVisited]=useState(autoOpen);
  return <details className="panel" open={autoOpen||undefined} onToggle={event=>{if(event.currentTarget.open)setVisited(true);}}>
    <summary>{label}</summary>{(visited||autoOpen)&&<Suspense fallback={<p role="status">{loading}</p>}>{children}</Suspense>}
  </details>;
}

type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
type User = { id: string; organizationId: string; branchId: string | null; role: Role; name: string; email: string; testFinancialVisibility?: boolean };
type Branch = { id: string; name: string; timezone: string; active: boolean };
type Campaign = { id: string; branch_id: string; name: string; status: string; routing_method?: string; agents?: { agentId: string; name: string }[] };
type Lead = { id: string; branch_id: string; campaign_id: string; campaign_name?: string; assigned_agent_id: string | null; lifecycle: string; source_kind: string;
  contact_id:string|null; contact_name: string|null; phone: string | null; email: string | null; needs_attention_reason: string | null;
  automation_review_pending?: boolean; created_at: string; next_followup_at: string | null; version: number;
  tableValues?: Record<string,unknown> };
type CampaignTableField = { id: string; label: string; fieldType: string };
type LeadPage = { items: Lead[]; nextCursor: string | null; tableFields?: CampaignTableField[] };

function leadListUrl(filters: string, fieldColumns: string[] | null, cursor?: string) {
  const query = new URLSearchParams(filters);
  query.set('limit', '50');
  if (query.has('campaignId') && fieldColumns?.length!==0) {
    query.set('tableFields', 'true');
    for (const fieldId of fieldColumns??[]) query.append('fieldColumn',fieldId);
  }
  if (cursor) query.set('cursor', cursor);
  return '/api/leads?' + query;
}
type ManagedUser = { id: string; branch_id: string | null; role: Role; name: string; email: string; active: boolean; credential_state: 'INVITED'|'READY' };
type EmailConnection = { configured: boolean; id?: string; name?: string; status?: string; hasCredential?: boolean; settings?: { host: string; port: number; secure: boolean; username: string; fromAddress: string } };
type DeliveryJob = { id: string; kind: string; status: string; retryable: boolean; attempts: number; max_attempts: number; last_error_code: string | null; email: string; name: string; created_at: string };
const identityDeliveryRecovery={
 ar:{INVITATION:'نتيجة الإرسال غير مؤكدة. أصدر دعوة جديدة من صفحة المستخدمين لإبطال الرابط السابق.',RESET:'نتيجة الإرسال غير مؤكدة. اطلب رابط استعادة جديدًا من مسار استعادة كلمة المرور.'},
 en:{INVITATION:'Delivery is uncertain. Issue a new invitation from Users to invalidate the previous link.',RESET:'Delivery is uncertain. Use password recovery to request a new reset link.'},
 fr:{INVITATION:'Livraison incertaine. Émettez une nouvelle invitation depuis Utilisateurs pour invalider le lien précédent.',RESET:'Livraison incertaine. Demandez un nouveau lien de réinitialisation via la récupération du compte.'},
} as const;
type Locale = 'ar' | 'fr' | 'en';
const catalogPages:Record<IntegrationWorkspace,Page>={...integrationPages,GENERIC_SOURCE:'genericSources',IDENTITY_EMAIL:'identityEmail',BANK_TRANSFER:'paymentSetup'};
type AuthMode = 'login' | 'forgot' | 'reset' | 'invite';
const linkParameters = new URLSearchParams(window.location.hash.slice(1));
const initialLinkMode: AuthMode = linkParameters.has('invite') ? 'invite' : linkParameters.has('reset') ? 'reset' : 'login';
const initialLinkToken = linkParameters.get('invite') ?? linkParameters.get('reset');
const googleReturn=new URLSearchParams(window.location.search).get('google');
const initialGoogleId=googleReturn&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(googleReturn)?googleReturn:null;

const labels = {
  ar: { app: 'إدارة العملاء والعمليات', login: 'تسجيل الدخول', setup: 'إعداد المسؤول الأول', email: 'البريد الإلكتروني', password: 'كلمة المرور', token: 'رمز التهيئة', organization: 'اسم المؤسسة', name: 'الاسم', enter: 'دخول', save: 'حفظ', create: 'إنشاء', logout: 'خروج', leads: 'الفرص', campaigns: 'الحملات', branches: 'الفروع', users: 'المستخدمون', noData: 'لا توجد سجلات بعد.', loading: 'جاري التحميل…', branch: 'الفرع', campaign: 'الحملة', contact: 'جهة الاتصال', phone: 'الهاتف', timezone: 'المنطقة الزمنية', role: 'الدور', status: 'الحالة', routing: 'التوزيع', details: 'التفاصيل', active: 'نشط', inactive: 'غير نشط', source: 'المصدر', newLead: 'فرصة جديدة', newCampaign: 'حملة جديدة', newBranch: 'فرع جديد', newUser: 'مستخدم جديد', lifecycle: 'حالة الفرصة', assign: 'المسؤول', actions: 'إجراءات', close: 'إغلاق', reopen: 'إعادة فتح', archive: 'أرشفة', activity: 'النشاط', back: 'عودة', initialSetup: 'أدخل رمز التهيئة الذي أنشأه مسؤول النشر.', accessDenied: 'غير مصرح لك بهذه العملية.', error: 'تعذّر إكمال الطلب.', retry: 'إعادة المحاولة', sourceManual: 'يدوي', activate: 'تفعيل', select: 'اختر', attention: 'بحاجة إلى متابعة' },
  fr: { app: 'Opérations commerciales', login: 'Connexion', setup: 'Premier administrateur', email: 'Adresse e-mail', password: 'Mot de passe', token: 'Jeton initial', organization: 'Organisation', name: 'Nom', enter: 'Se connecter', save: 'Enregistrer', create: 'Créer', logout: 'Déconnexion', leads: 'Prospects', campaigns: 'Campagnes', branches: 'Agences', users: 'Utilisateurs', noData: 'Aucun élément pour le moment.', loading: 'Chargement…', branch: 'Agence', campaign: 'Campagne', contact: 'Contact', phone: 'Téléphone', timezone: 'Fuseau horaire', role: 'Rôle', status: 'État', routing: 'Attribution', details: 'Détails', active: 'Actif', inactive: 'Inactif', source: 'Source', newLead: 'Nouveau prospect', newCampaign: 'Nouvelle campagne', newBranch: 'Nouvelle agence', newUser: 'Nouvel utilisateur', lifecycle: 'Cycle', assign: 'Responsable', actions: 'Actions', close: 'Fermer', reopen: 'Rouvrir', archive: 'Archiver', activity: 'Activité', back: 'Retour', initialSetup: 'Saisissez le jeton créé par le responsable du déploiement.', accessDenied: 'Action non autorisée.', error: 'La demande a échoué.', retry: 'Réessayer', sourceManual: 'Manuel', activate: 'Activer', select: 'Choisir', attention: 'À examiner' },
  en: { app: 'Lead operations', login: 'Sign in', setup: 'First administrator', email: 'Email', password: 'Password', token: 'Setup token', organization: 'Organization', name: 'Name', enter: 'Sign in', save: 'Save', create: 'Create', logout: 'Sign out', leads: 'Leads', campaigns: 'Campaigns', branches: 'Branches', users: 'Users', noData: 'No records yet.', loading: 'Loading…', branch: 'Branch', campaign: 'Campaign', contact: 'Contact', phone: 'Phone', timezone: 'Time zone', role: 'Role', status: 'Status', routing: 'Routing', details: 'Details', active: 'Active', inactive: 'Inactive', source: 'Source', newLead: 'New lead', newCampaign: 'New campaign', newBranch: 'New branch', newUser: 'New user', lifecycle: 'Lead lifecycle', assign: 'Owner', actions: 'Actions', close: 'Close', reopen: 'Reopen', archive: 'Archive', activity: 'Activity', back: 'Back', initialSetup: 'Enter the one-time token from the deployment administrator.', accessDenied: 'You do not have access.', error: 'The request failed.', retry: 'Retry', sourceManual: 'Manual', activate: 'Activate', select: 'Select', attention: 'Needs attention' },
} as const;

const profileLabels = {
  ar: { profile: 'حسابي', currentPassword: 'كلمة المرور الحالية', newPassword: 'كلمة المرور الجديدة', passwordChanged: 'ستُنهى جميع جلساتك بعد تغيير كلمة المرور.' },
  fr: { profile: 'Mon compte', currentPassword: 'Mot de passe actuel', newPassword: 'Nouveau mot de passe', passwordChanged: 'Toutes vos sessions seront fermées après le changement.' },
  en: { profile: 'My account', currentPassword: 'Current password', newPassword: 'New password', passwordChanged: 'All your sessions will end after changing your password.' },
} as const;

const missingContact={ ar:'بيانات جهة الاتصال غير متوفرة',fr:'Contact indisponible',en:'Contact unavailable' } as const;
function contactLabel(lead:Pick<Lead,'contact_id'|'contact_name'>,locale:Locale):string {
  return lead.contact_name || (lead.contact_id ? labels[locale].contact : missingContact[locale]);
}

const managementLabels = {
  ar: { assignAgent: 'إضافة وكيل', disable: 'تعطيل', enable: 'تفعيل الحساب' },
  fr: { assignAgent: 'Ajouter un agent', disable: 'Désactiver', enable: 'Activer le compte' },
  en: { assignAgent: 'Add agent', disable: 'Disable', enable: 'Enable account' },
} as const;

const identityLabels = {
  ar: { emailSetup: 'البريد التشغيلي', identityEmail: 'بريد الحسابات', forgot: 'نسيت كلمة المرور', reset: 'استعادة كلمة المرور', invite: 'قبول الدعوة', sendReset: 'إرسال رابط الاستعادة', recoveryNotice: 'إذا كان الحساب مؤهلاً، سيصل رابط الاستعادة إلى بريده.', passwordSet: 'تم تعيين كلمة المرور. سجّل الدخول الآن.', backToLogin: 'العودة لتسجيل الدخول', inviteAgain: 'إعادة الدعوة', invited: 'بانتظار الدعوة', emailHost: 'خادم SMTP', emailPort: 'المنفذ', emailUsername: 'اسم مستخدم SMTP', emailPassword: 'كلمة مرور SMTP', fromAddress: 'عنوان المرسل', secureSmtp: 'TLS مباشر', testConnection: 'اختبار الاتصال', emailStatus: 'حالة الاتصال' },
  fr: { emailSetup: 'E-mail opérationnel', identityEmail: 'E-mail des comptes', forgot: 'Mot de passe oublié', reset: 'Réinitialiser le mot de passe', invite: 'Accepter l’invitation', sendReset: 'Envoyer le lien', recoveryNotice: 'Si le compte est admissible, un lien sera envoyé à son adresse.', passwordSet: 'Mot de passe défini. Connectez-vous.', backToLogin: 'Retour à la connexion', inviteAgain: 'Renvoyer l’invitation', invited: 'Invitation en attente', emailHost: 'Serveur SMTP', emailPort: 'Port', emailUsername: 'Utilisateur SMTP', emailPassword: 'Mot de passe SMTP', fromAddress: 'Adresse expéditrice', secureSmtp: 'TLS direct', testConnection: 'Tester la connexion', emailStatus: 'État de la connexion' },
  en: { emailSetup: 'Operational email', identityEmail: 'Account email', forgot: 'Forgot password', reset: 'Reset password', invite: 'Accept invitation', sendReset: 'Send reset link', recoveryNotice: 'If the account is eligible, a reset link will be emailed.', passwordSet: 'Password set. Sign in now.', backToLogin: 'Back to sign in', inviteAgain: 'Resend invitation', invited: 'Invitation pending', emailHost: 'SMTP host', emailPort: 'Port', emailUsername: 'SMTP username', emailPassword: 'SMTP password', fromAddress: 'From address', secureSmtp: 'Direct TLS', testConnection: 'Test connection', emailStatus: 'Connection status' },
} as const;

const deliveryLabels = {
  ar: { deliveries: 'حالة رسائل الحسابات', retryDelivery: 'إعادة المحاولة', attempts: 'المحاولات' },
  fr: { deliveries: 'Livraison des courriels de compte', retryDelivery: 'Réessayer', attempts: 'Tentatives' },
  en: { deliveries: 'Account email delivery', retryDelivery: 'Retry delivery', attempts: 'Attempts' },
} as const;

const contactLabels = {
  ar: { contacts: 'جهات الاتصال', contactReviews: 'مراجعة المطابقة', reviewSaved: 'حُفظت الحالة للمراجعة؛ لم تُنشأ فرصة حتى اختيار جهة الاتصال.' },
  fr: { contacts: 'Contacts', contactReviews: 'Correspondances à examiner', reviewSaved: 'Cas conservé pour examen ; aucun prospect créé avant le choix du contact.' },
  en: { contacts: 'Contacts', contactReviews: 'Match reviews', reviewSaved: 'Saved for review; no lead was created until a contact is selected.' },
} as const;
const fieldLabels = { ar: { fields: 'الحقول الديناميكية' }, fr: { fields: 'Champs dynamiques' }, en: { fields: 'Dynamic fields' } } as const;
const workflowLabels = { ar: { dashboard:'لوحة العمل',followups: 'المتابعات',integrationCatalog:'التكاملات', messagingSetup: 'إعداد الرسائل',metaSources:'مصادر Meta',genericSources:'مصادر Webhook',paymentSetup:'إعداد الدفع',aiSetup:'إعداد AI',googleSetup:'اتصالات Google Sheets',analytics:'التحليلات',operationsAssistant:'مساعد العمليات',automations:'الأتمتة',notifications:'الإشعارات',audit:'سجل التدقيق' },
  fr: { dashboard:'Tableau de bord',followups: 'Suivis',integrationCatalog:'Intégrations', messagingSetup: 'Messagerie',metaSources:'Sources Meta',genericSources:'Sources webhook',paymentSetup:'Configuration du paiement',aiSetup:'Configuration IA',googleSetup:'Connexions Google Sheets',analytics:'Analyses',operationsAssistant:'Assistant opérationnel',automations:'Automatisations',notifications:'Notifications',audit:'Journal d’audit' },
  en: { dashboard:'Dashboard',followups: 'Follow-ups',integrationCatalog:'Integrations', messagingSetup: 'Messaging setup',metaSources:'Meta sources',genericSources:'Webhook sources',paymentSetup:'Payment setup',aiSetup:'AI setup',googleSetup:'Google Sheets connections',notifications:'Notifications',analytics:'Analytics',operationsAssistant:'Operations Assistant',automations:'Automations',audit:'Audit log' } } as const;
type LabelKey = keyof typeof labels.en | keyof typeof profileLabels.en | keyof typeof managementLabels.en |
  keyof typeof identityLabels.en | keyof typeof deliveryLabels.en | keyof typeof contactLabels.en |
  keyof typeof fieldLabels.en | keyof typeof workflowLabels.en;

function App() {
  const [api] = useState(createApi);
  const [locale, setLocale] = useState<Locale>(() => (localStorage.getItem('lop-locale') as Locale) || 'ar');
  const t: Record<LabelKey, string> = { ...labels[locale], ...profileLabels[locale], ...managementLabels[locale],
    ...identityLabels[locale], ...deliveryLabels[locale], ...contactLabels[locale], ...fieldLabels[locale], ...workflowLabels[locale] };
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>(initialLinkMode);
  const [authToken] = useState(initialLinkToken);
  const [notice, setNotice] = useState('');
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [sessionFailure,setSessionFailure] = useState<unknown>();
  const [sessionWaiting,setSessionWaiting] = useState(false);
  const [sessionSource,setSessionSource] = useState<'initial'|'signed-in'>('initial');
  const sessionProbe = useRef(0);
  const linkLogout = useRef<Promise<unknown> | null>(null);
  const [selectedPage, setPage] = useState<Page>(initialGoogleId?'googleSetup':'leads');
  const page = user?.role==='AGENT' && (selectedPage==='contacts' || selectedPage==='contactReviews') ? 'leads' : selectedPage;
  const [campaignGuideStep,setCampaignGuideStep]=useState<CampaignSetupStep>();
  const [catalogTarget,setCatalogTarget]=useState<{workspace:IntegrationWorkspace;id:string}|null>(null);
  const [initialImportId,setInitialImportId]=useState<string|null>(null);
  const [notificationRevision,setNotificationRevision]=useState(0);
  const currentDetailScope = user ? `${user.id}:${user.role}:${user.branchId ?? ''}` : '';
  const hasUnreadNotifications = useNotificationIndicator(api,currentDetailScope,notificationRevision);
  useEffect(()=>{
    if (page === 'notifications' && currentDetailScope) setNotificationRevision(revision=>revision+1);
  },[page,currentDetailScope]);
  const [hoursResource,setHoursResource] = useState<{scope:'BRANCH'|'USER';id:string;name:string}|null>(null);
  const [agentProfile,setAgentProfile] = useState<string|null>(null);
  const [resetTarget,setResetTarget] = useState<{id:string;email:string;operatorId:string}|null>(null);
  const [scopeTarget,setScopeTarget] = useState<{id:string;operatorId:string}|null>(null);
  useEffect(()=>{setHoursResource(null);},[page,user?.id]);
  const [selectedLead, setSelectedLead] = useState<string | null>(null);
  const [fieldRefresh, setFieldRefresh] = useState(0);
  const [leadActivityRevision, setLeadActivityRevision] = useState(0);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [nextCampaignCursor, setNextCampaignCursor] = useState<string | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [campaignTableFields, setCampaignTableFields] = useState<CampaignTableField[]>([]);
  const [leadFieldColumns, setLeadFieldColumns] = useState<string[] | null>(null);
  const [nextLeadCursor, setNextLeadCursor] = useState<string | null>(null);
  const [leadQuery, setLeadQuery] = useState('');
  const [leadColumns, setLeadColumns] = useState<LeadColumn[]>(defaultLeadColumns);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkAgentId, setBulkAgentId] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkResults, setBulkResults] = useState<{ id: string; status: string; error?: string }[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [deactivationTarget, setDeactivationTarget] = useState<{id:string;name:string;operatorId:string}|null>(null);
  const [staffDestination, setStaffDestination] = useState<{id:string;name:string}|null>(null);
  const [nextUserCursor, setNextUserCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ lead: Lead; activities: { id: number; event_type: string; created_at: string }[];
    relatedLeads: { id: string; lifecycle: Lead['lifecycle']; campaign_name: string; created_at: string }[] } | null>(null);
  const [detailScope, setDetailScope] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const [leadFieldValues, setLeadFieldValues] = useState<Record<string, unknown>>({});
  const [leadCreationReady,setLeadCreationReady]=useState(false);
  const [showForm, setShowForm] = useState(false);
  const [discardAction,setDiscardAction]=useState<(()=>void)|null>(null);
  const unsavedCreation=showForm&&(Object.values(form).some(value=>value.trim())||Object.values(leadFieldValues).some(value=>value!=null&&value!==''));
  useEffect(()=>{
    if(!unsavedCreation)return;
    function warn(event:BeforeUnloadEvent){event.preventDefault();event.returnValue='';}
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[unsavedCreation]);
  function guardCreation(action:()=>void) {
    if(unsavedCreation){setDiscardAction(()=>action);return false;}
    action();
    return true;
  }
  const [selectedCampaign, setSelectedCampaign] = useState<string | null>(null);
  const [emailConnection, setEmailConnection] = useState<EmailConnection | null>(null);
  const [deliveryJobs, setDeliveryJobs] = useState<DeliveryJob[]>([]);
  const [nextDeliveryCursor, setNextDeliveryCursor] = useState<string | null>(null);
  const [workspaceRefresh, setWorkspaceRefresh] = useState(0);
  const refreshSequence = useRef(0);
  const [emailForm, setEmailForm] = useState<Record<string, string>>({ secure: 'true', port: '465' });

  useEffect(() => { if (initialLinkToken) window.history.replaceState(null, '', window.location.pathname + window.location.search); }, []);
  useEffect(()=>{if(googleReturn!==null){const url=new URL(window.location.href);url.searchParams.delete('google');window.history.replaceState(null,'',url.pathname+url.search+url.hash);}},[]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('lop-locale', locale);
  }, [locale]);

  async function verifySession(source:typeof sessionSource) {
    const attempt = ++sessionProbe.current;
    setSessionFailure(undefined);
    try {
      let current:User|null = null;
      if (source === 'initial' && initialLinkToken) {
        linkLogout.current ??= api('/api/auth/logout',{method:'POST'}).catch(failure => {
          linkLogout.current = null;
          throw failure;
        });
        await linkLogout.current;
      } else {
        try { current = await api<User>('/api/auth/me'); }
        catch (failure) {
          if (!(failure instanceof ApiError) || failure.status !== 401 || failure.code !== 'AUTH_REQUIRED') throw failure;
        }
      }
      if (attempt !== sessionProbe.current) return;
      const setup = current ? {initialized:true} : await api<{initialized:boolean}>('/api/setup/status');
      if (attempt !== sessionProbe.current) return;
      setUser(current);
      setInitialized(setup.initialized);
    } catch (failure) {
      if (attempt === sessionProbe.current) {
        setSessionWaiting(failure instanceof ApiError && failure.status === 429 && failure.retryAfter !== null);
        setSessionFailure(failure);
      }
    }
  }
  useEffect(() => {
    if (!(sessionFailure instanceof ApiError) || sessionFailure.status !== 429 || sessionFailure.retryAfter === null) return;
    const timer = window.setTimeout(()=>setSessionWaiting(false),sessionFailure.retryAfter * 1000);
    return ()=>window.clearTimeout(timer);
  },[sessionFailure]);
  useEffect(() => {
    void verifySession('initial');
    return () => { sessionProbe.current++; };
  }, []);

  async function refresh() {
    if (!user) return;
    const sequence = ++refreshSequence.current;
    setBusy(true); setError('');
    try {
      const [branchResult, campaignResult, leadResult, userResult] = await Promise.allSettled([
        api<{ items: Branch[] }>('/api/branches'), api<{ items: Campaign[]; nextCursor: string | null }>('/api/campaigns'),
        api<LeadPage>(leadListUrl(leadQuery,leadFieldColumns)),
        user.role === 'AGENT' ? Promise.resolve({ items: [] as ManagedUser[], nextCursor: null }) : api<{ items: ManagedUser[]; nextCursor: string | null }>('/api/users'),
      ]);
      if (sequence !== refreshSequence.current) return;
      const limited = (result:PromiseSettledResult<unknown>) =>
        result.status === 'rejected' && result.reason instanceof ApiError && result.reason.status === 429;
      if (!limited(branchResult)) setBranches(branchResult.status === 'fulfilled' ? branchResult.value.items : []);
      if (!limited(campaignResult)) {
        setCampaigns(campaignResult.status === 'fulfilled' ? campaignResult.value.items : []);
        setNextCampaignCursor(campaignResult.status === 'fulfilled' ? campaignResult.value.nextCursor : null);
      }
      if (!limited(leadResult)) {
        setLeads(leadResult.status === 'fulfilled' ? leadResult.value.items : []);
        setNextLeadCursor(leadResult.status === 'fulfilled' ? leadResult.value.nextCursor : null);
        setCampaignTableFields(leadResult.status === 'fulfilled' ? leadResult.value.tableFields ?? [] : []);
        setSelectedLeadIds([]);
      }
      if (!limited(userResult)) {
        setUsers(userResult.status === 'fulfilled' ? userResult.value.items : []);
        setNextUserCursor(userResult.status === 'fulfilled' ? userResult.value.nextCursor : null);
      }
      const failures = [branchResult, campaignResult, leadResult, userResult].filter(result => result.status === 'rejected');
      if (failures.length) setError([...new Set(failures.map(result => String(result.reason)))].join(' · '));
    } catch (failure) { if (sequence === refreshSequence.current) setError(String(failure)); } finally { if (sequence === refreshSequence.current) setBusy(false); }
  }
  useEffect(() => {
    setBranches([]); setCampaigns([]); setLeads([]); setCampaignTableFields([]); setLeadFieldColumns(null); setUsers([]); setNextCampaignCursor(null); setNextLeadCursor(null); setNextUserCursor(null);
    setHoursResource(null); setStaffDestination(null); setAgentProfile(null); setResetTarget(null); setScopeTarget(null);
    void refresh(); return () => { refreshSequence.current++; };
  }, [user?.id]);
  async function refreshDeliveryJobs() {
    const result = await api<{ items: DeliveryJob[]; nextCursor: string | null }>('/api/identity/deliveries');
    setDeliveryJobs(result.items); setNextDeliveryCursor(result.nextCursor);
  }
  useEffect(() => {
    if (page !== 'identityEmail' || !user || user.role === 'AGENT') return;
    void refreshDeliveryJobs().catch((failure) => setError(String(failure)));
    if (user.role !== 'SUPER_ADMIN') return;
    void api<EmailConnection>('/api/identity/email').then((connection) => {
      setEmailConnection(connection);
      if (connection.settings) setEmailForm({ ...connection.settings, port: String(connection.settings.port), secure: String(connection.settings.secure), name: connection.name ?? '', password: '' });
    }).catch((failure) => setError(String(failure)));
  }, [page, user?.id]);
  useEffect(() => {
    setDetail(null); setDetailScope('');
    if (!selectedLead || !currentDetailScope) return;
    const controller = new AbortController();
    void api<typeof detail>(`/api/leads/${selectedLead}`, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setDetail(result); setDetailScope(currentDetailScope); }
    }).catch(failure => { if (!controller.signal.aborted) setError(String(failure)); });
    return () => controller.abort();
  }, [selectedLead, currentDetailScope]);

  function endSession() {
    setSelectedLead(null); setDetail(null); setDetailScope(''); setSelectedLeadIds([]); setSelectedCampaign(null);
    setDiscardAction(null); setShowForm(false); setLeadFieldValues({});
    setInitialImportId(null); setCatalogTarget(null); setDeactivationTarget(null); setUser(null); setForm({}); setPage('leads');
  }

  async function submit(path: string, payload: unknown, after?: () => void) {
    setBusy(true); setError('');
    try { const result = await api<{ reviewId?: string }>(path, { method: 'POST', body: JSON.stringify(payload) });
      after?.(); setForm({}); setShowForm(false); await refresh();
      if (result.reviewId) { setNotice(t.reviewSaved); setPage('contactReviews'); setWorkspaceRefresh((value) => value + 1); }
    }
    catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  async function searchLeads(query: string, fieldColumns: string[] | null) {
    const result = await api<LeadPage>(leadListUrl(query,fieldColumns));
    setLeadFieldColumns(fieldColumns);
    setCampaignTableFields(result.tableFields ?? []);
    setLeadQuery(query); setLeads(result.items); setNextLeadCursor(result.nextCursor); setSelectedLeadIds([]);
  }

  function clearLeadSearchResults() {
    setLeads([]);
    setCampaignTableFields([]);
    setNextLeadCursor(null);
    setSelectedLeadIds([]);
  }

  async function bulkAssign() {
    const items = leads.filter((lead) => selectedLeadIds.includes(lead.id)).map((lead) => ({ id: lead.id, version: lead.version }));
    if (!items.length || items.length > 50) return;
    const prompt = { ar: `تأكيد إعادة إسناد ${items.length} فرصة؟ ستُراجع صلاحية ونسخة كل فرصة على حدة.`,
      fr: `Confirmer la réattribution de ${items.length} prospects ?`,
      en: `Confirm reassignment of ${items.length} leads? Each lead is checked separately.` }[locale];
    if (!window.confirm(prompt)) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ results: { id: string; status: string; error?: string }[] }>('/api/leads/bulk/assignment', {
        method: 'POST', body: JSON.stringify({ confirmed: true, items, agentId: bulkAgentId || null, reason: bulkReason }),
      });
      setBulkResults(result.results);
      await refresh();
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  async function submitAuthentication() {
    setBusy(true); setError(''); setNotice('');
    try {
      if (!initialized) {
        await api('/api/setup/bootstrap', { method: 'POST', body: JSON.stringify({ token: form.token, organizationName: form.organizationName, name: form.name, email: form.email, password: form.password }) });
        setInitialized(true);
        await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password }) });
      } else if (authMode === 'forgot') {
        await api('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email: form.email }) });
        setNotice(t.recoveryNotice); return;
      } else if (authMode === 'reset' || authMode === 'invite') {
        await api(authMode === 'reset' ? '/api/auth/reset' : '/api/auth/invitations/accept', {
          method: 'POST', body: JSON.stringify({ token: authToken, password: form.password }),
        });
        setAuthMode('login'); setForm({}); setNotice(t.passwordSet); return;
      } else {
        await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password }) });
      }
      setForm({});
      setInitialized(null);
      setSessionSource('signed-in');
      await verifySession('signed-in');
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  async function saveIdentityEmail() {
    setBusy(true); setError('');
    try {
      await api('/api/identity/email', { method: 'PUT', body: JSON.stringify({
        name: emailForm.name, host: emailForm.host, port: Number(emailForm.port), secure: emailForm.secure === 'true',
        username: emailForm.username, password: emailForm.password, fromAddress: emailForm.fromAddress,
      }) });
      setEmailConnection(await api<EmailConnection>('/api/identity/email'));
      setEmailForm((current) => ({ ...current, password: '' }));
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  async function testIdentityEmail() {
    setBusy(true); setError('');
    try { await api('/api/identity/email/test', { method: 'POST' }); setEmailConnection(await api<EmailConnection>('/api/identity/email')); }
    catch (failure) { setError(String(failure)); setEmailConnection(await api<EmailConnection>('/api/identity/email').catch(() => emailConnection)); }
    finally { setBusy(false); }
  }

  const field = (key: string, label: string, type = 'text', required = true) => <label key={key}>{label}<input type={type} required={required} value={form[key] ?? ''}
    onChange={(event) => setForm({ ...form, [key]: event.target.value })} /></label>;
  const emailField = (key: string, label: string, type = 'text') => <label key={key}>{label}<input type={type} required value={emailForm[key] ?? ''}
    onChange={(event) => setEmailForm({ ...emailForm, [key]: event.target.value })} /></label>;
  const select = (key: string, label: string, options: { value: string; text: string }[]) => <label key={key}>{label}<select required value={form[key] ?? ''}
    onChange={(event) => setForm({ ...form, [key]: event.target.value })}><option value="">{t.select}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.text}</option>)}</select></label>;
  const branchOptions = branches.map((branch) => ({ value: branch.id, text: branch.name }));
  const setCreationCampaign=(id:string)=>{setForm(current=>({...current,campaignId:id}));setLeadFieldValues({});setLeadCreationReady(false);};
  const language = <select aria-label="Language" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}><option value="ar">العربية</option><option value="fr">Français</option><option value="en">English</option></select>;
  const authCopy = {
    ar:{story:'من استقبال الفرصة إلى خطوتها التالية',login:'ادخل ببريد عملك للوصول إلى مساحة فريقك.',forgot:'أدخل بريد حسابك لتلقي رابط الاستعادة.',reset:'اختر كلمة مرور جديدة لحسابك.',invite:'عيّن كلمة مرور لقبول دعوة الانضمام.'},
    en:{story:'From lead intake to the next conversation',login:'Use your work email to access your team workspace.',forgot:'Enter your account email to request a reset link.',reset:'Choose a new password for your account.',invite:'Set a password to accept your team invitation.'},
    fr:{story:'De la réception du prospect au prochain échange',login:'Utilisez votre adresse professionnelle pour accéder à votre espace d’équipe.',forgot:'Saisissez l’adresse du compte pour demander un lien de réinitialisation.',reset:'Choisissez un nouveau mot de passe pour votre compte.',invite:'Créez un mot de passe pour accepter votre invitation.'},
  }[locale];
  const credentialField = (key:'email'|'password',type:'email'|'password',autoComplete:string) =>
    <label>{t[key]}<span className="auth-input"><Icon name={key==='email'?'mail':'lock'}/>
      <input required type={type} autoComplete={autoComplete} value={form[key] ?? ''}
        onChange={event=>setForm({...form,[key]:event.target.value})}/></span></label>;

  if (initialized === null) return <main className="center">
    {sessionFailure ? <section className="panel session-recovery"><Brand label={t.app}/>
      <h1>{{ar:'تعذّر التحقق من الجلسة',en:'Could not verify your session',fr:'Impossible de vérifier votre session'}[locale]}</h1>
      <p role="alert" className="error">{String(sessionFailure)}</p>
      <button type="button" disabled={sessionWaiting} onClick={()=>void verifySession(sessionSource)}>{t.retry}</button>
    </section> : <p role="status" className="loading">{t.loading}</p>}
  </main>;
  if (!user) return <main className="auth-shell">
    <aside className="auth-visual"><div className="auth-story">
      <span className="workspace-mark"><Icon name="mark"/></span>
      <h2>{authCopy.story}</h2>
      <WorkflowMotif locale={locale} expanded/>
    </div></aside>
    <div className="auth-content"><div className="auth-toolbar"><Appearance locale={locale}/>{language}</div>
    <div className="auth-card"><Brand label={t.app}/>
    <header className="auth-heading">
      <h1>{!initialized ? t.setup : authMode === 'login' ? t.login : t[authMode]}</h1>
      <p>{initialized ? authCopy[authMode] : t.initialSetup}</p>
    </header>
    {error && <div role="alert" className="error">{error}</div>}
    {notice && <div role="status" className="panel">{notice}</div>}
    <form onSubmit={(event) => { event.preventDefault(); void submitAuthentication(); }}>
      {!initialized && <>{field('token', t.token, 'password')}{field('organizationName', t.organization)}{field('name', t.name)}</>}
      {(!initialized || authMode === 'login' || authMode === 'forgot') && credentialField('email','email','username')}
      {(!initialized || authMode !== 'forgot') && credentialField('password','password',initialized&&authMode==='login'?'current-password':'new-password')}
      <button className="auth-submit" disabled={busy}>{busy ? t.loading : !initialized ? t.create : authMode === 'forgot' ? t.sendReset : authMode === 'login' ? t.enter : t.save}<Icon name="arrow" directional/></button>
    </form>{initialized && <button className="link" onClick={() => { setAuthMode(authMode === 'login' ? 'forgot' : 'login'); setError(''); setNotice(''); setForm({}); }}>{authMode === 'login' ? t.forgot : t.backToLogin}</button>}</div></div></main>;

  const isAdmin = user.role === 'SUPER_ADMIN';
  const canManage = user.role !== 'AGENT';
  const leadColumnLabels: Record<LeadColumn, string> = { contact: t.contact, campaign: t.campaign,
    branch: t.branch, lifecycle: t.lifecycle, owner: t.assign, source: t.source,
    created_at: { ar: 'تاريخ الإنشاء', fr: 'Créé le', en: 'Created' }[locale], followup: t.followups };
  const leadCell = (lead: Lead, column: LeadColumn) => {
    switch (column) {
      case 'contact': {
        const name=contactLabel(lead,locale);
        const initials=name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('');
        return <span className="lead-identity"><span className="account-avatar" aria-hidden="true">{initials.toLocaleUpperCase(locale)}</span>
          <span><strong dir="auto">{name}</strong><small dir="auto">{lead.phone || lead.email}</small></span></span>;
      }
      case 'campaign': return lead.campaign_name || campaigns.find((item) => item.id === lead.campaign_id)?.name || lead.campaign_id;
      case 'branch': return branches.find((item) => item.id === lead.branch_id)?.name || '—';
      case 'lifecycle': return <><span className="badge" data-tone={lead.lifecycle==='OPEN'?'positive':'neutral'}>{lead.lifecycle}</span>{(lead.needs_attention_reason || lead.automation_review_pending) && <small className="attention">{t.attention}</small>}</>;
      case 'owner': return users.find((item) => item.id === lead.assigned_agent_id)?.name ||
        (lead.assigned_agent_id === user.id ? user.name : lead.assigned_agent_id) || '—';
      case 'source': return lead.source_kind;
      case 'created_at': return new Date(lead.created_at).toLocaleString(locale);
      case 'followup': return lead.next_followup_at ? new Date(lead.next_followup_at).toLocaleString(locale) : '—';
    }
  };
  return <WorkspaceShell locale={locale} user={user} branchName={branches.find(branch=>branch.id===user.branchId)?.name}
    page={page} title={selectedLead ? t.details : t[page]} labels={t} language={language} unread={hasUnreadNotifications} busy={busy}
    onNavigate={item=>guardCreation(()=>{ setPage(item); setCatalogTarget(null); setSelectedLead(null); setSelectedCampaign(null); setCampaignGuideStep(undefined); setStaffDestination(null); setAgentProfile(null); setResetTarget(null); setScopeTarget(null); setDeactivationTarget(null); setShowForm(false); setForm({}); setLeadFieldValues({}); setNotice(''); })}
    onRefresh={()=>void (page === 'identityEmail' ? refreshDeliveryJobs() : page === 'contacts' || page === 'contactReviews' || page === 'fields' ? setWorkspaceRefresh((value) => value + 1) : refresh())}
    onSignOut={()=>void api('/api/auth/logout', { method: 'POST' }).then(endSession).catch(failure => setError(String(failure)))}>
    {discardAction&&<DiscardDialog locale={locale} onCancel={()=>setDiscardAction(null)} onDiscard={()=>{setDiscardAction(null);discardAction();}}/>}
    <Suspense fallback={<div className="loading" role="status">{t.loading}</div>}>
    {selectedCampaign && campaignGuideStep && (page==='paymentSetup'||page==='automations') &&
      <button className="link" onClick={()=>setPage('campaigns')}>{campaignGuideLabels[locale].resume}</button>}
    {error && <div role="alert" className="error">{error}</div>}
    {notice && <div role="status" className="panel">{notice}</div>}
    {busy && <div className="loading" role="status">{t.loading}</div>}
    {hoursResource && (page==='users'||page==='branches') && <section className="panel"><h2>{hoursResource.name}</h2><button className="link" onClick={()=>setHoursResource(null)}>{t.back}</button>
      {hoursResource.scope==='BRANCH'
        ? <BranchTimeWorkspace key={hoursResource.id} id={hoursResource.id} locale={locale} api={api} onChanged={refresh}/>
        : <WorkingHoursEditor key={hoursResource.id} scope="USER" id={hoursResource.id} locale={locale} api={api} initiallyOpen/>}</section>}
    {page==='users'&&canManage&&agentProfile&&<section className="panel"><button className="link" onClick={()=>setAgentProfile(null)}>{t.back}</button>
      <AgentProfileWorkspace key={agentProfile} id={agentProfile} locale={locale} api={api} onChanged={refresh}/></section>}
    {page==='users'&&isAdmin&&resetTarget?.operatorId===user.id&&<section className="panel"><button className="link" onClick={()=>setResetTarget(null)}>{t.back}</button>
      <UserPasswordReset key={resetTarget.id} id={resetTarget.id} email={resetTarget.email} locale={locale} api={api}/></section>}
    {page==='users'&&isAdmin&&scopeTarget?.operatorId===user.id&&<section className="panel"><button className="link" onClick={()=>setScopeTarget(null)}>{t.back}</button>
      <StaffOperationalScope key={scopeTarget.id} id={scopeTarget.id} locale={locale} api={api} branches={branches} onChanged={refresh}/></section>}
    {page==='users' && canManage && deactivationTarget?.operatorId===user.id &&
      <StaffDeactivation key={deactivationTarget.id} id={deactivationTarget.id} name={deactivationTarget.name}
        locale={locale} api={api} onClose={()=>setDeactivationTarget(null)} onChanged={refresh}/>}
    {page==='users' && canManage && staffDestination && <section className="panel"><h2>{staffDestination.name}</h2>
      <button className="link" onClick={()=>setStaffDestination(null)}>{t.back}</button>
      <StaffMessagingDestination key={user.id+':'+staffDestination.id} staffId={staffDestination.id} locale={locale} api={api}/></section>}
    {page==='dashboard' ? <Dashboard key={currentDetailScope} locale={locale} role={user.role} testFinancialVisibility={user.testFinancialVisibility} api={api}
      onNavigate={destination=>{setPage(destination);setCatalogTarget(null);}}
      onOpenLead={id=>{setSelectedLead(id);setPage('leads');}}/>
      : page==='integrationCatalog'&&canManage ? <IntegrationCatalog key={currentDetailScope} locale={locale} api={api}
      branches={branches} organizationAccess={isAdmin} onOpen={(workspace,id)=>{
        const destination=catalogPages[workspace];
        setCatalogTarget(id?{workspace,id}:null);
        setPage(destination);
      }}/>
      : page === 'emailSetup' && canManage ? <EmailSetup key={currentDetailScope} locale={locale} api={api}
        user={{...user,role:user.role as 'SUPER_ADMIN'|'MANAGER'}} branches={branches}
        initialId={catalogTarget?.workspace==='EMAIL'?catalogTarget.id:undefined}/> : page === 'identityEmail' ? <section className="panel form-panel"><h2>{t.identityEmail}</h2>
      {isAdmin && <>
      <p>{t.emailStatus}: {emailConnection?.status ?? 'NOT_CONFIGURED'}</p>
      <p>{locale === 'ar' ? 'أنشئ حساب SMTP وبيانات اعتماده لدى مزود البريد، ثم أدخلها هنا واختبر الاتصال. لا تُعرض كلمة المرور بعد الحفظ.' : locale === 'fr' ? 'Créez les identifiants SMTP chez votre fournisseur, saisissez-les ici, puis testez la connexion. Le mot de passe ne sera plus affiché.' : 'Create SMTP credentials with your email provider, enter them here, then test the connection. The password is hidden after saving.'}</p>
      <form onSubmit={(event) => { event.preventDefault(); void saveIdentityEmail(); }}>
        {emailField('name', t.name)}{emailField('host', t.emailHost)}{emailField('port', t.emailPort, 'number')}
        {emailField('username', t.emailUsername)}{emailField('password', t.emailPassword, 'password')}{emailField('fromAddress', t.fromAddress, 'email')}
        <label><input type="checkbox" checked={emailForm.secure !== 'false'} onChange={(event) => setEmailForm({ ...emailForm, secure: String(event.target.checked) })} />{t.secureSmtp}</label>
        <button disabled={busy}>{t.save}</button></form>
      <button className="secondary" disabled={busy || !emailConnection?.configured} onClick={() => void testIdentityEmail()}>{t.testConnection}</button>
      </>}
      <h3>{t.deliveries}</h3><div className="table-scroll"><table><thead><tr><th>{t.name}</th><th>{t.email}</th><th>{t.status}</th><th>{t.attempts}</th><th>{t.actions}</th></tr></thead><tbody>
        {deliveryJobs.map((job) => <tr key={job.id}><td>{job.name}</td><td>{job.email}</td><td>{job.status}{job.last_error_code && <small>{job.last_error_code}</small>}{job.status==='UNKNOWN'&&<small>{identityDeliveryRecovery[locale][job.kind==='INVITATION'?'INVITATION':'RESET']}</small>}</td><td>{job.attempts}/{job.max_attempts}</td><td>{job.retryable && <button className="link" disabled={busy} onClick={() => { setBusy(true); setError('');
          void api(`/api/identity/deliveries/${job.id}/retry`, { method: 'POST' }).then(() => refreshDeliveryJobs()).catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{t.retryDelivery}</button>}</td></tr>)}
      </tbody></table></div>{deliveryJobs.length === 0 && <p>{t.noData}</p>}
      {nextDeliveryCursor && <button className="secondary" disabled={busy} onClick={() => { setBusy(true);
        void api<{ items: DeliveryJob[]; nextCursor: string | null }>(`/api/identity/deliveries?cursor=${encodeURIComponent(nextDeliveryCursor)}`)
          .then((result) => { setDeliveryJobs((current) => [...current, ...result.items]); setNextDeliveryCursor(result.nextCursor); })
          .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button>}
    </section> : page === 'paymentSetup' && canManage ? <PaymentSetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='PAYMENT'?catalogTarget.id:undefined}
        initialBankId={catalogTarget?.workspace==='BANK_TRANSFER'?catalogTarget.id:undefined}/>
      : page === 'aiSetup' && canManage ? <AISetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='AI'?catalogTarget.id:undefined}/>
      : page === 'googleSetup' && canManage ? <GoogleSetup key={currentDetailScope} locale={locale} user={{...user,role:user.role as 'SUPER_ADMIN'|'MANAGER'}} branches={branches} api={api} initialId={catalogTarget?.workspace==='GOOGLE'?catalogTarget.id:initialGoogleId} onImport={id=>{setInitialImportId(id);setSelectedLead(null);setPage('leads');}}/>
      : page === 'analytics' ? <AnalyticsWorkspace key={user.id} locale={locale} api={api} user={user} branches={branches} onOpenLead={id=>{setPage('leads');setSelectedLead(id);}}/>
      : page === 'operationsAssistant' ? <AIOperationsFacts key={currentDetailScope} locale={locale} api={api} branches={branches}
        onOpenLead={id=>{setPage('leads');setSelectedLead(id);}}/>
      : page === 'audit' && canManage ? <AuditWorkspace key={user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} organizationAccess={isAdmin} branches={branches}/>
      : page === 'automations' && canManage ? <AutomationWorkspace key={user.id} locale={locale} api={api} user={{...user,role:user.role as 'SUPER_ADMIN'|'MANAGER'}} branches={branches} onOpenLead={id=>{setPage('leads');setSelectedLead(id);}}/>
      : page === 'notifications' ? <NotificationCenter key={user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} user={user} branches={branches} onOpenLead={id=>{setPage('leads');setSelectedLead(id);}} onOpenIntegration={kind=>setPage(integrationPages[kind])} onChanged={()=>setNotificationRevision(n=>n+1)}/>
      : page === 'metaSources' && canManage ? <MetaSourceSetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='META'?catalogTarget.id:undefined}/>
      : page === 'genericSources' && canManage ? <GenericSourceWorkspace key={currentDetailScope} locale={locale} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='GENERIC_SOURCE'?catalogTarget.id:undefined}/>
      : page === 'messagingSetup' && canManage ? <MessagingSetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'}
      branchId={user.branchId} branches={branches} api={api} initialId={catalogTarget?.workspace==='MESSAGING'?catalogTarget.id:undefined}/>
      : canManage && (page === 'contacts' || page === 'contactReviews') ? <><ContactWorkspace key={`${page}-${workspaceRefresh}`} mode={page === 'contacts' ? 'contacts' : 'reviews'} locale={locale} canManage={canManage} api={api} onOpenLead={(id) => { setPage('leads'); setSelectedLead(id); setNotice(''); }} />
       {page==='contactReviews'&&canManage&&<ImportContactReviewWorkspace key={'import-reviews:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} onOpenLead={id=>{setPage('leads');setSelectedLead(id);}}/>}</>
      : page === 'fields' ? <FieldWorkspace key={`fields-${workspaceRefresh}`} locale={locale} campaigns={campaigns} role={user.role} api={api} />
      : page === 'campaigns' && selectedCampaign ? <CampaignWorkspace key={selectedCampaign} id={selectedCampaign} locale={locale} api={api} role={user.role}
        initialStep={campaignGuideStep} onRelatedSetup={destination=>{setCampaignGuideStep(destination==='paymentSetup'?'payment':destination==='messagingSetup'?'messaging':'automation');setPage(destination);}}
        onBack={() => {setSelectedCampaign(null);setCampaignGuideStep(undefined);}} onChanged={refresh} />
      : page === 'followups' ? <FollowupQueue locale={locale} api={api} onOpenLead={(id) => { setPage('leads'); setSelectedLead(id); }} />
      : page === 'profile' ? <><section className="panel form-panel"><h2>{t.profile}</h2><p>{t.passwordChanged}</p>
      <form onSubmit={(event) => { event.preventDefault(); setBusy(true); setError('');
        void api('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: form.currentPassword, newPassword: form.newPassword }) })
          .then(endSession).catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>
        {field('currentPassword', t.currentPassword, 'password')}{field('newPassword', t.newPassword, 'password')}
        <button disabled={busy}>{t.save}</button></form></section>
      {!isAdmin && <StaffMessagingDestination key={user.id} locale={locale} api={api}/>}</> : selectedLead && detail?.lead.id===selectedLead && detailScope===currentDetailScope ? <section className="panel"><button className="link" onClick={() => setSelectedLead(null)}>{t.back}</button><h2>{contactLabel(detail.lead,locale)}</h2>
      <div className="facts"><div><small>{t.phone}</small><strong>{detail.lead.phone || '—'}</strong></div><div><small>{t.email}</small><strong>{detail.lead.email || '—'}</strong></div>
      <div><small>{t.lifecycle}</small><strong>{detail.lead.lifecycle}</strong></div><div><small>{t.assign}</small><strong>{leadCell(detail.lead,'owner')}</strong></div></div>
      {detail.relatedLeads?.length > 0 && <details data-related-leads>
        <summary>{{ar:'العملاء المحتملون المرتبطون', en:'Related leads', fr:'Prospects associés'}[locale]}</summary>
        <ul>{detail.relatedLeads.map(related => <li key={related.id}>
          <button type="button" className="link" onClick={()=>setSelectedLead(related.id)}>{related.campaign_name} · {new Date(related.created_at).toLocaleDateString(locale)}</button>
        </li>)}</ul>
      </details>}
      {canManage && <div className="actions">{(['OPEN','CLOSED','ARCHIVED'] as const).filter((state) => state !== detail.lead.lifecycle).map((state) =>
        <button key={state} className="secondary" onClick={() => { setBusy(true); api(`/api/leads/${selectedLead}/lifecycle`, { method: 'POST', body: JSON.stringify({ lifecycle: state }) })
          .then(() => api<typeof detail>(`/api/leads/${selectedLead}`)).then(result => {setDetail(result);setDetailScope(currentDetailScope);}).catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{state === 'OPEN' ? t.reopen : state === 'CLOSED' ? t.close : t.archive}</button>)}</div>}
      <LeadWorkflow lead={detail.lead} role={user.role} locale={locale} api={api} activityRevision={leadActivityRevision}
        onChanged={async () => { const current = await api<typeof detail>(`/api/leads/${selectedLead}`); setDetail(current); setDetailScope(currentDetailScope); }} />
      <LeadQualification key={`${selectedLead}:${detail.lead.campaign_id}:qualification`} leadId={selectedLead} locale={locale} api={api} onChanged={() => setFieldRefresh(n => n + 1)} />
      <LeadIntakeOrigin leadId={selectedLead} revision={detail.lead.version} locale={locale} api={api} />
      <LeadFields key={`${selectedLead}:${detail.lead.campaign_id}:fields:${fieldRefresh}`} leadId={selectedLead} locale={locale} api={api} />
      <LeadPaymentMethods key={`${selectedLead}:${detail.lead.campaign_id}:payment-methods`} leadId={selectedLead} locale={locale} api={api} />
      <LeadCustomerOperations key={`${selectedLead}:${detail.lead.campaign_id}:customer-operations`} leadId={selectedLead} lifecycle={detail.lead.lifecycle}
        role={user.role} actorId={user.id} locale={locale} api={api} onConversationClosed={()=>setLeadActivityRevision(n=>n+1)} />
    </section> : <>
      {page === 'leads' && <LeadSearch locale={locale} branches={branches} campaigns={campaigns} users={users} currentUser={user}
        api={api} onSearch={searchLeads} onClearResults={clearLeadSearchResults} columns={leadColumns} onColumns={setLeadColumns} />}
      <div className="toolbar">{canManage && (page !== 'branches' || isAdmin) && <button
        aria-expanded={showForm} onClick={()=>guardCreation(()=>{setShowForm(!showForm);setForm(page==='leads'&&user.branchId?{branchId:user.branchId}:{});setLeadFieldValues({});setLeadCreationReady(false);})}>
        <Icon name="plus"/>{page === 'leads' ? t.newLead : page === 'campaigns' ? t.newCampaign : page === 'branches' ? t.newBranch : t.newUser}
      </button>}</div>
      {showForm && <section className="panel form-panel"><h2>{page === 'leads' ? t.newLead : page === 'campaigns' ? t.newCampaign : page === 'branches' ? t.newBranch : t.newUser}</h2>
        <form onSubmit={(event) => { event.preventDefault(); if (page === 'branches') void submit('/api/branches', { name: form.name, timezone: form.timezone });
          if (page === 'campaigns') void submit('/api/campaigns', { name: form.name, branchId: form.branchId, routingMethod: form.routingMethod || 'MANUAL' });
           if (page === 'leads' && leadCreationReady) void submit('/api/leads', { branchId: form.branchId, campaignId: form.campaignId, contact: { name: form.name, phone: form.phone || undefined, email: form.email || undefined },
             fields: Object.entries(leadFieldValues).filter(([, value]) => value !== null && value !== undefined && value !== '').map(([fieldId, value]) => ({ fieldId, value })) }, () => setLeadFieldValues({}));
          if (page === 'users') void submit('/api/users', { branchId: form.role === 'SUPER_ADMIN' ? undefined : form.branchId, role: form.role, name: form.name, email: form.email }); }}>
          {page === 'branches' && <>{field('name', t.name)}{field('timezone', t.timezone)}</>}
          {page === 'campaigns' && <>{field('name', t.name)}{select('branchId', t.branch, branchOptions)}{select('routingMethod', t.routing, ['MANUAL','ROUND_ROBIN','WEIGHTED','PERFORMANCE'].map((value) => ({ value, text: value })))}</>}
           {page === 'leads' && <><label>{t.branch}<select required value={form.branchId??''} onChange={event=>{
             const branchId=event.target.value;setForm(current=>({...current,branchId,campaignId:''}));setLeadFieldValues({});setLeadCreationReady(false);
           }}><option value="">{t.select}</option>{branches.filter(branch=>branch.active).map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
             {form.branchId && <ManualCampaignPicker key={form.branchId} branchId={form.branchId} campaignId={form.campaignId??''} onSelect={setCreationCampaign} label={t.campaign} locale={locale} api={api}/>}
             {field('name', t.contact)}{field('phone', t.phone, 'tel', false)}{field('email', t.email, 'email', false)}
             {form.campaignId && <LeadCreationFields key={form.campaignId} campaignId={form.campaignId} locale={locale} api={api} values={leadFieldValues} onChange={setLeadFieldValues} onReady={setLeadCreationReady} />}</>}
          {page === 'users' && <>{field('name', t.name)}{field('email', t.email, 'email')}{select('role', t.role, (isAdmin ? ['SUPER_ADMIN','MANAGER','AGENT'] : ['AGENT']).map((value) => ({ value, text: value })))}{form.role !== 'SUPER_ADMIN' && select('branchId', t.branch, branchOptions)}</>}
          <button disabled={busy || page==='leads' && (!form.branchId || !form.campaignId || !leadCreationReady)}>{t.save}</button></form></section>}
      <section className={page==='campaigns' ? 'campaign-catalog' : 'panel table-panel'}><div className={page==='campaigns' ? undefined : 'table-scroll'}><table role="table"><thead role="rowgroup"><tr role="row">{page === 'leads' ? <>{canManage && <th>{locale === 'ar' ? 'تحديد' : locale === 'fr' ? 'Choisir' : 'Select'}</th>}{leadColumns.map((column) =>
        <th key={column}>{leadColumnLabels[column]}</th>)}{campaignTableFields.map(field =>
        <th key={field.id} data-lead-table-field={field.id}>{field.label}</th>)}<th>{t.actions}</th></> :
        page === 'campaigns' ? <><th>{t.name}</th><th>{t.branch}</th><th>{t.status}</th><th>{t.routing}</th><th>{t.actions}</th></> :
        page === 'branches' ? <><th>{t.name}</th><th>{t.timezone}</th><th>{t.status}</th></> :
        <><th>{t.name}</th><th>{t.email}</th><th>{t.role}</th><th>{t.branch}</th><th>{t.status}</th><th>{t.actions}</th></>}</tr></thead><tbody role="rowgroup">
        {page === 'leads' && leads.map((lead) => <tr key={lead.id} data-lead-row={lead.id}>{canManage && <td><input type="checkbox" aria-label={`${t.contact}: ${contactLabel(lead,locale)}`}
          checked={selectedLeadIds.includes(lead.id)} disabled={selectedLeadIds.length >= 50 && !selectedLeadIds.includes(lead.id)}
          onChange={(event) => setSelectedLeadIds((current) => event.target.checked ? [...current, lead.id] : current.filter((id) => id !== lead.id))} /></td>}{leadColumns.map((column) =>
          <td key={column}>{leadCell(lead, column)}</td>)}{campaignTableFields.map(field =>
          <td key={field.id} data-lead-table-field={field.id}>{formatValue(lead.tableValues?.[field.id])}</td>)}<td><button className="link" onClick={() => setSelectedLead(lead.id)}>{t.details}<Icon name="chevron" directional/></button></td></tr>)}
        {page === 'campaigns' && campaigns.map((campaign) => <tr key={campaign.id} role="row">
          <td role="cell" className="campaign-card-name"><span className="campaign-card-icon"><Icon name="campaign"/></span><strong dir="auto">{campaign.name}</strong></td>
          <td role="cell" className="campaign-card-branch"><small aria-hidden="true">{t.branch}</small><bdi>{branches.find((item) => item.id === campaign.branch_id)?.name || '—'}</bdi></td>
          <td role="cell" className="campaign-card-status"><span className="badge" data-tone={campaign.status==='ACTIVE' ? 'positive' : 'neutral'}>{campaign.status}</span></td>
          <td role="cell" className="campaign-card-routing"><small aria-hidden="true">{t.routing}</small>{campaign.routing_method}<small>{campaign.agents?.map((agent) => agent.name).join(', ') || '—'}</small></td>
          <td role="cell" className="campaign-card-action">{canManage && <button className="link" onClick={() => setSelectedCampaign(campaign.id)}>{t.details}<Icon name="chevron" directional/></button>}</td>
        </tr>)}
        {page === 'branches' && branches.map((branch) => <tr key={branch.id}><td><strong>{branch.name}</strong></td><td>{branch.timezone}</td><td>{branch.active ? t.active : t.inactive}<button className="link" data-hours-open={branch.id} onClick={()=>setHoursResource({scope:'BRANCH',id:branch.id,name:branch.name})}>{locale==='ar'?'إعداد ساعات العمل':locale==='fr'?'Configurer les horaires':'Configure working hours'}</button></td></tr>)}
        {page === 'users' && users.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.email}</td><td>{item.role}</td><td>{branches.find((branch) => branch.id === item.branch_id)?.name || '—'}</td><td>{item.credential_state === 'INVITED' ? t.invited : item.active ? t.active : t.inactive}</td><td>{item.id !== user.id && (isAdmin || (item.role === 'AGENT' && item.branch_id === user.branchId)) && <div className="actions">
          {isAdmin && item.role!=='SUPER_ADMIN' && <button className="link" disabled={busy} onClick={()=>{setScopeTarget({id:item.id,operatorId:user.id});
            setResetTarget(null);setAgentProfile(null);setHoursResource(null);setStaffDestination(null);}}>{staffOperationalScopeLabel(locale)}</button>}
          {item.active && item.credential_state === 'INVITED' && <button className="link" disabled={busy} onClick={() => void submit(`/api/users/${item.id}/invitation`, {})}>{t.inviteAgain}</button>}
          {isAdmin && item.role!=='SUPER_ADMIN' && item.active && item.credential_state==='READY' && <button className="link" disabled={busy}
            onClick={()=>{setResetTarget({id:item.id,email:item.email,operatorId:user.id});setScopeTarget(null);setAgentProfile(null);setHoursResource(null);setStaffDestination(null);}}>{passwordResetLabel(locale)}</button>}
          <button className="link" disabled={busy} onClick={() => {
            if (item.active && item.role === 'AGENT') {
              setDeactivationTarget({id:item.id,name:item.name,operatorId:user.id});
              setResetTarget(null);setScopeTarget(null);setAgentProfile(null);setHoursResource(null);setStaffDestination(null);
              return;
            }
            setBusy(true); setError('');
            void api(`/api/users/${item.id}/status`, { method: 'PATCH', body: JSON.stringify({ active: !item.active }) })
              .then(() => { if(staffDestination?.id===item.id)setStaffDestination(null);return refresh(); }).catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{item.active ? t.disable : t.enable}</button></div>}{item.role !== 'SUPER_ADMIN' && (isAdmin || item.role === 'AGENT' && item.branch_id === user.branchId) && <>
          {item.role==='AGENT'&&<button className="link" onClick={()=>{setResetTarget(null);setScopeTarget(null);setAgentProfile(item.id);setHoursResource(null);setStaffDestination(null);}}>{agentProfileLabel(locale)}</button>}
          <button className="link" data-hours-open={item.id} onClick={()=>{setResetTarget(null);setScopeTarget(null);setAgentProfile(null);setHoursResource({scope:'USER',id:item.id,name:item.name});}}>{locale==='ar'?'إعداد ساعات العمل':locale==='fr'?'Configurer les horaires':'Configure working hours'}</button>
          <button className="link" onClick={()=>{setResetTarget(null);setScopeTarget(null);setAgentProfile(null);setStaffDestination({id:item.id,name:item.name});}}>{staffMessagingLabel(locale)}</button></>}</td></tr>)}
        </tbody></table></div>{(page === 'leads' ? leads : page === 'campaigns' ? campaigns : page === 'branches' ? branches : users).length === 0 && <div className="empty">{t.noData}</div>}
        {page === 'leads' && nextLeadCursor && <div className="load-more"><button className="secondary" disabled={busy} onClick={() => { setBusy(true);
          api<LeadPage>(leadListUrl(leadQuery,leadFieldColumns,nextLeadCursor))
            .then((result) => { setCampaignTableFields(result.tableFields ?? []); setLeads((existing) => [...existing, ...result.items]); setNextLeadCursor(result.nextCursor); })
            .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button></div>}
        {page === 'campaigns' && nextCampaignCursor && <div className="load-more"><button className="secondary" data-campaign-next-page disabled={busy} onClick={() => { setBusy(true);
          void api<{ items: Campaign[]; nextCursor: string | null }>(`/api/campaigns?cursor=${encodeURIComponent(nextCampaignCursor)}`)
            .then((result) => { setCampaigns((current) => [...current, ...result.items]); setNextCampaignCursor(result.nextCursor); })
            .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button></div>}
        {page === 'users' && nextUserCursor && <div className="load-more"><button className="secondary" disabled={busy} onClick={() => { setBusy(true);
          void api<{ items: ManagedUser[]; nextCursor: string | null }>(`/api/users?cursor=${encodeURIComponent(nextUserCursor)}`)
            .then((result) => { setUsers((current) => [...current, ...result.items]); setNextUserCursor(result.nextCursor); })
            .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button></div>}</section>
      {page === 'leads' && <AIHumanHandoffQueue locale={locale} api={api} onOpenLead={id => setSelectedLead(id)} />}
      {page === 'leads' && canManage && <section className="panel"><div className="actions">
        <strong>{locale === 'ar' ? `المحدد: ${selectedLeadIds.length} / 50` : locale === 'fr' ? `Sélection : ${selectedLeadIds.length} / 50` : `Selected: ${selectedLeadIds.length} / 50`}</strong>
        <button type="button" className="secondary" onClick={() => setSelectedLeadIds(leads.slice(0, 50).map((lead) => lead.id))}>{locale === 'ar' ? 'تحديد أول 50 ظاهرة' : locale === 'fr' ? 'Sélectionner les 50 premiers' : 'Select first 50 shown'}</button>
        <button type="button" className="secondary" onClick={() => setSelectedLeadIds([])}>{locale === 'ar' ? 'إزالة التحديد' : locale === 'fr' ? 'Effacer' : 'Clear selection'}</button>
      </div><div className="workflow-form">
        <label>{t.assign}<select value={bulkAgentId} onChange={(event) => setBulkAgentId(event.target.value)}>
          <option value="">{locale === 'ar' ? 'بلا إسناد' : locale === 'fr' ? 'Non attribué' : 'Unassigned'}</option>
          {users.filter((item) => item.role === 'AGENT' && item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>{locale === 'ar' ? 'سبب الإسناد' : locale === 'fr' ? 'Motif' : 'Reason'}<input maxLength={500} value={bulkReason} onChange={(event) => setBulkReason(event.target.value)} /></label>
        <button type="button" disabled={busy || !selectedLeadIds.length} onClick={() => void bulkAssign()}>{locale === 'ar' ? 'إسناد المحدد' : locale === 'fr' ? 'Attribuer la sélection' : 'Assign selected'}</button>
      </div>{bulkResults.length > 0 && <div role="status"><h3>{locale === 'ar' ? 'نتيجة كل فرصة' : locale === 'fr' ? 'Résultat par prospect' : 'Result by lead'}</h3>
        <ul>{bulkResults.map((item) => <li key={item.id}>{item.id}: {item.status}{item.error ? ` (${item.error})` : ''}</li>)}</ul></div>}
      </section>}
      {page==='leads'&&canManage&&<BulkFieldsWorkspace key={'bulk-fields:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} selected={leads.filter(l=>selectedLeadIds.includes(l.id)).map(l=>({id:l.id,version:l.version,label:contactLabel(l,locale)}))}/>}
      {page==='leads'&&canManage&&<BulkFollowupsWorkspace key={'bulk-followups:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} role={user.role} selected={leads.filter(l=>selectedLeadIds.includes(l.id)).map(l=>({id:l.id,version:l.version,branchId:l.branch_id,label:contactLabel(l,locale)}))} onOpenLead={id=>setSelectedLead(id)}/>}
      {page==='leads'&&canManage&&<LeadTool key={'lead-exports:'+currentDetailScope} loading={t.loading} label={{en:'Lead exports',fr:'Exporter des prospects',ar:'تصدير العملاء المحتملين'}[locale]}>
        <ExportWorkspace locale={locale} api={api} query={leadQuery} columns={leadColumns} selectedIds={selectedLeadIds}/></LeadTool>}
      {page==='leads'&&canManage&&<LeadTool key={'lead-imports:'+currentDetailScope} loading={t.loading} label={{en:'Lead imports',fr:'Importer des prospects',ar:'استيراد العملاء المحتملين'}[locale]} autoOpen={Boolean(initialImportId)}>
        <ImportWorkspace locale={locale} api={api} branchScope={user.role==='SUPER_ADMIN'?null:user.branchId} initialId={initialImportId} onOpenLead={id=>setSelectedLead(id)} onContactReviews={()=>{setPage('contactReviews');setSelectedLead(null);}}/></LeadTool>}
    </>}
    </Suspense>
  </WorkspaceShell>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
