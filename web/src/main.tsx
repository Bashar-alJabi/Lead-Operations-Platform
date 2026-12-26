import { stateText } from './state-text.js';
import { codeText } from './error-text.js';
import {BulkFollowupsWorkspace} from './BulkFollowupsWorkspace.js';
import {BulkFieldsWorkspace} from './BulkFieldsWorkspace.js';
import React, { lazy, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, createApi } from './api.js';
import { useNotificationIndicator } from './useNotificationIndicator.js';
import './style.css';
import './workspaces.css';
import { LeadFields, LeadCreationFields, formatValue } from './LeadFields.js';
import { LeadCreationPermission } from './ContactPermission.js';
import { ManualCampaignPicker } from './ManualCampaignPicker.js';
import { LeadIntakeOrigin } from './LeadIntakeOrigin.js';
import { campaignGuideLabels,type CampaignSetupStep } from './CampaignSetupGuide.js';
import { LeadSearch, defaultLeadColumns, type LeadColumn } from './LeadSearch.js';
import { leadLabel, routingLabel } from './LeadLabels.js';
import type { LeadDetailTab } from './LeadCustomerOperations.js';
import { LeadLifecycleActions } from './LeadLifecycleActions';
import { BranchTimeWorkspace } from './BranchTimeWorkspace.js';
import { AgentProfileWorkspace,agentProfileLabel } from './AgentProfileWorkspace.js';
import { StaffOperationalScope,staffOperationalScopeLabel } from './StaffOperationalScope.js';
import { StaffDeactivation } from './StaffDeactivation.js';
import { UserPasswordReset,passwordResetLabel } from './UserPasswordReset.js';
import { AIHumanHandoffQueue } from './AIHumanHandoffQueue.js';
import { WorkingHoursEditor } from './WorkingHoursEditor.js';
import { StaffMessagingDestination, staffMessagingLabel } from './StaffMessagingDestination.js';
import { integrationPages } from './IntegrationDestinations.js';
import {IntegrationCatalog,type IntegrationWorkspace} from './IntegrationCatalog.js';
import {Dashboard,type DashboardDrillDown} from './Dashboard.js';
import { Appearance, applyAppearance, type AppearanceMode } from './Appearance.js';
import {Brand,WorkspaceShell,type WorkspacePage as Page} from './WorkspaceShell.js';
import {DiscardDialog} from './DiscardDialog.js';
import { PartLoading } from './PartLoading.js';
import {Icon,WorkflowMotif} from './WorkspaceIcons.js';
import { waitingText } from './waiting-time.js';
import {SessionEnded} from './SessionEnded.js';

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
const BankOversight = lazy(() => import('./BankOversight.js').then(module => ({default:module.BankOversight})));
const AuditWorkspace = lazy(() => import('./AuditWorkspace.js').then(module => ({default:module.AuditWorkspace})));
const CampaignWorkspace = lazy(() => import('./CampaignWorkspace.js').then(module => ({default:module.CampaignWorkspace})));
const MessagingSetup = lazy(() => import('./MessagingSetup.js').then(module => ({default:module.MessagingSetup})));
const PersonalAccount=lazy(()=>import('./PersonalAccount.js').then(module=>({default:module.PersonalAccount})));
const NotificationCenter=lazy(()=>import('./NotificationCenter.js').then(module=>({default:module.NotificationCenter})));
const ExternalContactPolicy=lazy(()=>import('./ExternalContact.js').then(module=>({default:module.ExternalContactPolicy})));
const AuthenticatorField=lazy(()=>import('./PersonalAccount.js').then(module=>({default:module.AuthenticatorField})));
const AuthenticatorEnrollment=lazy(()=>import('./PersonalAccount.js').then(module=>({default:module.AuthenticatorEnrollment})));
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
    <summary>{label}</summary>{(visited||autoOpen)&&<PartLoading fallback={<p role="status">{loading}</p>}>{children}</PartLoading>}
  </details>;
}

type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
type AccountPreferences={locale:Locale|null;appearance:AppearanceMode|null};
type User = { id: string; organizationId: string; branchId: string | null; role: Role; name: string; email: string; testFinancialVisibility?: boolean; preferences?:AccountPreferences;profilePhotoUrl?:string|null };
type Branch = { id: string; name: string; timezone: string; active: boolean };
type Campaign = { id: string; branch_id: string; name: string; status: string; routing_method?: string; agents?: { agentId: string; name: string }[] };
type Lead = { id: string; branch_id: string; campaign_id: string; campaign_name?: string; assigned_agent_id: string | null; lifecycle: string; source_kind: string;
  contact_id:string|null; contact_name: string|null; phone: string | null; email: string | null; needs_attention_reason: string | null;
  automation_review_pending?: boolean; created_at: string; next_followup_at: string | null; waiting_since?: string | null; version: number;
  tableValues?: Record<string,unknown> };
type CampaignTableField = { id: string; label: string; fieldType: string };
type LeadPage = { items: Lead[]; total: number; tableFields?: CampaignTableField[] };

function leadListUrl(filters: string, fieldColumns: string[] | null, page: number, size: number) {
  const query = new URLSearchParams(filters);
  query.set('limit', String(size));
  query.set('page',String(page));
  if (query.has('campaignId') && fieldColumns?.length!==0) {
    query.set('tableFields', 'true');
    for (const fieldId of fieldColumns??[]) query.append('fieldColumn',fieldId);
  }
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
  ar: { app: 'إدارة العملاء والعمليات', login: 'تسجيل الدخول', setup: 'إعداد المسؤول الأول', email: 'البريد الإلكتروني', password: 'كلمة المرور', token: 'رمز التهيئة', organization: 'اسم المؤسسة', name: 'الاسم', enter: 'دخول', save: 'حفظ', create: 'إنشاء', logout: 'خروج', leads: 'العملاء المحتملون', campaigns: 'الحملات', branches: 'الفروع', users: 'المستخدمون', noData: 'لا توجد سجلات بعد.', loading: 'جاري التحميل…', branch: 'الفرع', campaign: 'الحملة', contact: 'جهة الاتصال', phone: 'الهاتف', timezone: 'المنطقة الزمنية', role: 'الدور', status: 'الحالة', routing: 'التوزيع', details: 'التفاصيل', active: 'نشط', inactive: 'غير نشط', source: 'المصدر', newLead: 'عميل محتمل جديد', newCampaign: 'حملة جديدة', newBranch: 'فرع جديد', newUser: 'مستخدم جديد', lifecycle: 'حالة العميل المحتمل', assign: 'المسؤول', actions: 'إجراءات', activity: 'النشاط', back: 'عودة', initialSetup: 'أدخل رمز التهيئة الذي أنشأه مسؤول النشر.', accessDenied: 'غير مصرح لك بهذه العملية.', error: 'تعذّر إكمال الطلب.', retry: 'إعادة المحاولة', sourceManual: 'يدوي', activate: 'تفعيل', select: 'اختر', attention: 'بحاجة إلى متابعة' },
  fr: { app: 'Opérations commerciales', login: 'Connexion', setup: 'Premier administrateur', email: 'Adresse e-mail', password: 'Mot de passe', token: 'Jeton initial', organization: 'Organisation', name: 'Nom', enter: 'Se connecter', save: 'Enregistrer', create: 'Créer', logout: 'Déconnexion', leads: 'Prospects', campaigns: 'Campagnes', branches: 'Agences', users: 'Utilisateurs', noData: 'Aucun élément pour le moment.', loading: 'Chargement…', branch: 'Agence', campaign: 'Campagne', contact: 'Contact', phone: 'Téléphone', timezone: 'Fuseau horaire', role: 'Rôle', status: 'État', routing: 'Attribution', details: 'Détails', active: 'Actif', inactive: 'Inactif', source: 'Source', newLead: 'Nouveau prospect', newCampaign: 'Nouvelle campagne', newBranch: 'Nouvelle agence', newUser: 'Nouvel utilisateur', lifecycle: 'Cycle', assign: 'Responsable', actions: 'Actions', activity: 'Activité', back: 'Retour', initialSetup: 'Saisissez le jeton créé par le responsable du déploiement.', accessDenied: 'Action non autorisée.', error: 'La demande a échoué.', retry: 'Réessayer', sourceManual: 'Manuel', activate: 'Activer', select: 'Choisir', attention: 'À examiner' },
  en: { app: 'Lead operations', login: 'Sign in', setup: 'First administrator', email: 'Email', password: 'Password', token: 'Setup token', organization: 'Organization', name: 'Name', enter: 'Sign in', save: 'Save', create: 'Create', logout: 'Sign out', leads: 'Leads', campaigns: 'Campaigns', branches: 'Branches', users: 'Users', noData: 'No records yet.', loading: 'Loading…', branch: 'Branch', campaign: 'Campaign', contact: 'Contact', phone: 'Phone', timezone: 'Time zone', role: 'Role', status: 'Status', routing: 'Routing', details: 'Details', active: 'Active', inactive: 'Inactive', source: 'Source', newLead: 'New lead', newCampaign: 'New campaign', newBranch: 'New branch', newUser: 'New user', lifecycle: 'Lead lifecycle', assign: 'Owner', actions: 'Actions', activity: 'Activity', back: 'Back', initialSetup: 'Enter the one-time token from the deployment administrator.', accessDenied: 'You do not have access.', error: 'The request failed.', retry: 'Retry', sourceManual: 'Manual', activate: 'Activate', select: 'Select', attention: 'Needs attention' },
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
  ar: { contacts: 'جهات الاتصال', contactReviews: 'مراجعة المطابقة', reviewSaved: 'حُفظت الحالة للمراجعة؛ لم تُنشأ عميل محتمل حتى اختيار جهة الاتصال.' },
  fr: { contacts: 'Contacts', contactReviews: 'Correspondances à examiner', reviewSaved: 'Cas conservé pour examen ; aucun prospect créé avant le choix du contact.' },
  en: { contacts: 'Contacts', contactReviews: 'Match reviews', reviewSaved: 'Saved for review; no lead was created until a contact is selected.' },
} as const;
const fieldLabels = { ar: { fields: 'الحقول الديناميكية' }, fr: { fields: 'Champs dynamiques' }, en: { fields: 'Dynamic fields' } } as const;
const workflowLabels = { ar: { dashboard:'لوحة العمل',followups: 'المتابعات',integrationCatalog:'التكاملات', messagingSetup: 'إعداد الرسائل',metaSources:'مصادر Meta',genericSources:'مصادر Webhook',paymentSetup:'إعداد الدفع',aiSetup:'إعداد AI',googleSetup:'اتصالات Google Sheets',bankOversight:'مراجعة التحويلات البنكية',analytics:'التحليلات',operationsAssistant:'مساعد العمليات',automations:'الأتمتة',notifications:'الإشعارات',audit:'سجل التدقيق' },
  fr: { dashboard:'Tableau de bord',followups: 'Suivis',integrationCatalog:'Intégrations', messagingSetup: 'Messagerie',metaSources:'Sources Meta',genericSources:'Sources webhook',paymentSetup:'Configuration du paiement',aiSetup:'Configuration IA',googleSetup:'Connexions Google Sheets',bankOversight:'Contrôle des virements',analytics:'Analyses',operationsAssistant:'Assistant opérationnel',automations:'Automatisations',notifications:'Notifications',audit:'Journal d’audit' },
  en: { dashboard:'Dashboard',followups: 'Follow-ups',integrationCatalog:'Integrations', messagingSetup: 'Messaging setup',metaSources:'Meta sources',genericSources:'Webhook sources',paymentSetup:'Payment setup',aiSetup:'AI setup',googleSetup:'Google Sheets connections',bankOversight:'Bank transfer review',notifications:'Notifications',analytics:'Analytics',operationsAssistant:'Operations Assistant',automations:'Automations',audit:'Audit log' } } as const;
type LabelKey = keyof typeof labels.en | keyof typeof profileLabels.en | keyof typeof managementLabels.en |
  keyof typeof identityLabels.en | keyof typeof deliveryLabels.en | keyof typeof contactLabels.en |
  keyof typeof fieldLabels.en | keyof typeof workflowLabels.en;

function storedLocale():Locale {
  let stored:string|null=null;
  try{stored=localStorage.getItem('lop-locale');}catch{/* The default language still works. */}
  return stored==='ar'||stored==='fr'||stored==='en'?stored:'ar';
}
const sessionScope=(user:Pick<User,'id'|'role'|'branchId'>)=>`${user.id}:${user.role}:${user.branchId ?? ''}`;
const authenticationMissing=(failure:unknown)=>failure instanceof ApiError&&failure.status===401&&failure.code==='AUTH_REQUIRED';
// Other tabs share the session cookie. The value says only that it changed, never whose it is.
function announceSession(){try{localStorage.setItem('lop-session',crypto.randomUUID());}catch{/* Other tabs learn it from their next request. */}}

function App() {
  const [sessionLocked,setSessionLocked]=useState(false);
  const [api] = useState(()=>createApi(()=>setSessionLocked(true)));
  const [locale, setLocale] = useState<Locale>(storedLocale);
  const t: Record<LabelKey, string> = { ...labels[locale], ...profileLabels[locale], ...managementLabels[locale],
    ...identityLabels[locale], ...deliveryLabels[locale], ...contactLabels[locale], ...fieldLabels[locale], ...workflowLabels[locale] };
  const [user, setUser] = useState<User | null>(null);
  const pendingIntake=useRef<{body:string;requestId:string}|null>(null);
  const preferenceQueue=useRef(Promise.resolve());
  const signedOutLanguage=useRef<Locale|undefined>(undefined);
  function applyPreferences(preferences:AccountPreferences) {
    if(preferences.locale)setLocale(preferences.locale);
    if(preferences.appearance)applyAppearance(preferences.appearance);
  }
  function saveShellPreference(change:Partial<AccountPreferences>) {
    if(!user)return;
    const generation=sessionProbe.current;
    preferenceQueue.current=preferenceQueue.current.then(async()=>{
      if(generation!==sessionProbe.current)return;
      const preferences=await api<AccountPreferences>('/api/auth/account/preferences',{method:'PATCH',body:JSON.stringify(change)});
      if(generation===sessionProbe.current)setUser(current=>current?{...current,preferences}:current);
    }).catch(failure=>{if(generation===sessionProbe.current)setError(String(failure));});
  }
  const [authenticatorRequired,setAuthenticatorRequired]=useState(false);
  const [authenticatorCode,setAuthenticatorCode]=useState('');
  const [setupGrant,setSetupGrant]=useState<string>();
  const [accountSection,setAccountSection]=useState<'profile'|'notifications'>('profile');
  const [authMode, setAuthMode] = useState<AuthMode>(initialLinkMode);
  const [authToken] = useState(initialLinkToken);
  const [notice, setNotice] = useState('');
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [sessionFailure,setSessionFailure] = useState<unknown>();
  const [sessionWaiting,setSessionWaiting] = useState(false);
  const [sessionSource,setSessionSource] = useState<'initial'|'signed-in'>('initial');
  const sessionProbe = useRef(0);
  const linkLogout = useRef<Promise<unknown> | null>(null);
  const [selectedPage, setPage] = useState<Page>(initialGoogleId?'googleSetup':'dashboard');
  const page = user?.role==='AGENT' && (selectedPage==='contacts' || selectedPage==='contactReviews') ? 'leads' : selectedPage;
  const [campaignGuideStep,setCampaignGuideStep]=useState<CampaignSetupStep>();
  const [catalogTarget,setCatalogTarget]=useState<{workspace:IntegrationWorkspace;id:string}|null>(null);
  const [initialImportId,setInitialImportId]=useState<string|null>(null);
  const [notificationRevision,setNotificationRevision]=useState(0);
  const [selectedNotification,setSelectedNotification]=useState<string>();
  const [notificationLink,setNotificationLink]=useState<string>();
  const pendingNotificationLink=useRef<string|null>(null);
  useEffect(()=>{
    function openPending() {
      if(!user?.id||!pendingNotificationLink.current)return;
      setNotificationLink(pendingNotificationLink.current);
      pendingNotificationLink.current=null;
      setSelectedNotification(undefined);
      setSelectedLead(null);
      setPage('notifications');
    }
    function readHash() {
      const parameters=new URLSearchParams(window.location.hash.slice(1));
      const token=parameters.get('notice');
      if(!token||parameters.has('invite')||parameters.has('reset'))return;
      pendingNotificationLink.current=token.slice(0,116);
      window.history.replaceState(null,'',window.location.pathname+window.location.search);
      openPending();
    }
    readHash();
    openPending();
    window.addEventListener('hashchange',readHash);
    return ()=>window.removeEventListener('hashchange',readHash);
  },[user?.id]);
  const currentDetailScope = user ? sessionScope(user) : '';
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
  const [dashboardDrillDown,setDashboardDrillDown]=useState<DashboardDrillDown>();
  const [leadFilterRevision,setLeadFilterRevision]=useState(0);
  const [leadTab,setLeadTab] = useState<LeadDetailTab>('overview');
  const [detailConversation,setDetailConversation]=useState<string>();
  function openLead(id:string,tab:LeadDetailTab='overview',conversationId?:string) {
    setError('');setSelectedLead(id);setLeadTab(tab);setDetailConversation(conversationId);setPage('leads');
  }
  const [fieldRefresh, setFieldRefresh] = useState(0);
  const [leadActivityRevision, setLeadActivityRevision] = useState(0);
  const [branchCursor,setBranchCursor]=useState<string|null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [nextCampaignCursor, setNextCampaignCursor] = useState<string | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [campaignTableFields, setCampaignTableFields] = useState<CampaignTableField[]>([]);
  const [leadFieldColumns, setLeadFieldColumns] = useState<string[] | null>(null);
  const [leadPage, setLeadPage] = useState(1);
  const [leadPageSize, setLeadPageSize] = useState(30);
  const [leadTotal, setLeadTotal] = useState(0);
  const [leadLoading, setLeadLoading] = useState(false);
  const [leadRetryAfter, setLeadRetryAfter] = useState(0);
  const leadRequest = useRef<AbortController|null>(null);
  const leadRevision = useRef(0);
  const leadListLoaded=useRef(false);
  useEffect(()=>{
    if(leadRetryAfter<=0)return;
    const timer=window.setTimeout(()=>setLeadRetryAfter(value=>Math.max(0,value-1)),1000);
    return ()=>window.clearTimeout(timer);
  },[leadRetryAfter]);
  const [leadQuery, setLeadQuery] = useState('');
  const [leadColumns, setLeadColumns] = useState<LeadColumn[]>(()=>defaultLeadColumns('SUPER_ADMIN'));
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkAgentId, setBulkAgentId] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkResults, setBulkResults] = useState<{ id: string; label: string; status: string; error?: string }[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [deactivationTarget, setDeactivationTarget] = useState<{id:string;name:string;operatorId:string}|null>(null);
  const [staffDestination, setStaffDestination] = useState<{id:string;name:string}|null>(null);
  const [nextUserCursor, setNextUserCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ lead: Lead; nextRelatedCursor:string|null;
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
    try{localStorage.setItem('lop-locale',locale);}catch{/* The document still uses the selected language. */}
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
          if (!authenticationMissing(failure)) throw failure;
        }
      }
      if (attempt !== sessionProbe.current) return;
      const setup = current ? {initialized:true} : await api<{initialized:boolean}>('/api/setup/status');
      if (attempt !== sessionProbe.current) return;
      setUser(current);
      if(current)api.resume();
      if(current?.preferences)applyPreferences({
        ...current.preferences,
        locale:signedOutLanguage.current??current.preferences.locale,
      });
      if(current)signedOutLanguage.current=undefined;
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
    const revision = leadRevision.current;
    setBusy(true); setError('');
    try {
      const [branchResult, campaignResult, leadResult, userResult] = await Promise.allSettled([
        api<{ items: Branch[];nextCursor:string|null }>('/api/branches'), api<{ items: Campaign[]; nextCursor: string | null }>('/api/campaigns'),
        leadListLoaded.current ? api<LeadPage>(leadListUrl(leadQuery,leadFieldColumns,leadPage,leadPageSize)) : Promise.resolve(null),
        user.role === 'AGENT' ? Promise.resolve({ items: [] as ManagedUser[], nextCursor: null }) : api<{ items: ManagedUser[]; nextCursor: string | null }>('/api/users'),
      ]);
      if (sequence !== refreshSequence.current) return;
      const limited = (result:PromiseSettledResult<unknown>) =>
        result.status === 'rejected' && result.reason instanceof ApiError && result.reason.status === 429;
      if (!limited(branchResult)) {
        setBranches(branchResult.status==='fulfilled'?branchResult.value.items:[]);
        setBranchCursor(branchResult.status==='fulfilled'?branchResult.value.nextCursor:null);
      }
      if (!limited(campaignResult)) {
        setCampaigns(campaignResult.status === 'fulfilled' ? campaignResult.value.items : []);
        setNextCampaignCursor(campaignResult.status === 'fulfilled' ? campaignResult.value.nextCursor : null);
      }
      if (revision === leadRevision.current && leadResult.status === 'fulfilled' && leadResult.value) {
        setLeads(leadResult.value.items);
        setLeadTotal(leadResult.value.total);
        setCampaignTableFields(leadResult.value.tableFields ?? []);
        setSelectedLeadIds([]);
      }
      if (revision === leadRevision.current && leadResult.status === 'rejected' &&
          leadResult.reason instanceof ApiError && leadResult.reason.status===429) {
        setLeadRetryAfter(leadResult.reason.retryAfter??5);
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
    leadListLoaded.current=false;
    setBranchCursor(null); setBranches([]); setCampaigns([]); setLeads([]); setCampaignTableFields([]); setLeadFieldColumns(null); setUsers([]); setNextCampaignCursor(null); setLeadTotal(0); setNextUserCursor(null); setLeadRetryAfter(0); setLeadLoading(false);
    if(user)setLeadColumns(defaultLeadColumns(user.role));
    setHoursResource(null); setStaffDestination(null); setAgentProfile(null); setResetTarget(null); setScopeTarget(null);
    void refresh(); return () => { refreshSequence.current++; leadRevision.current++; leadRequest.current?.abort(); };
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
    void api<typeof detail>(`/api/leads/${selectedLead}?summary=true`, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setDetail(result); setDetailScope(currentDetailScope); }
    }).catch(failure => { if (!controller.signal.aborted) setError(String(failure)); });
    return () => controller.abort();
  }, [selectedLead, currentDetailScope]);

  function endSession() {
    sessionProbe.current++;
    api.release();setSessionLocked(false);
    setSelectedLead(null); setDetail(null); setDetailScope(''); setSelectedLeadIds([]); setSelectedCampaign(null);
    setDiscardAction(null); setShowForm(false); setLeadFieldValues({});
    setInitialImportId(null); setCatalogTarget(null); setDeactivationTarget(null); setNotificationLink(undefined); setSelectedNotification(undefined); setUser(null); setForm({}); setLeadQuery(''); setLeadPage(1); setPage('dashboard');
  }

  async function changeAccount() {
    endSession();setError('');setNotice('');
    setInitialized(null);setSessionSource('signed-in');
    await verifySession('signed-in');
  }
  // The same person returns to the work left on the page. Anyone else, or a changed role or branch, starts clean.
  async function continueSession() {
    const current=await api<User>('/api/auth/me');
    announceSession();
    if(sessionScope(current)!==currentDetailScope)return changeAccount();
    setUser(current);setSessionLocked(false);api.resume();
  }
  useEffect(()=>{
    if(!currentDetailScope)return;
    async function follow(event:StorageEvent) {
      if(event.key!=='lop-session')return;
      const probe=sessionProbe.current;
      let current:User|null=null;
      try{current=await api<User>('/api/auth/me');}
      catch(failure){if(!authenticationMissing(failure))return;}
      if(probe!==sessionProbe.current)return;
      if(!current)api.end();
      else if(sessionScope(current)===currentDetailScope){setSessionLocked(false);api.resume();}
      else void changeAccount();
    }
    const listener=(event:StorageEvent)=>void follow(event);
    window.addEventListener('storage',listener);
    return ()=>window.removeEventListener('storage',listener);
  },[currentDetailScope]);

  function keyedLead(payload:object) {
    const body=JSON.stringify(payload);
    if(pendingIntake.current?.body!==body) pendingIntake.current={body,requestId:crypto.randomUUID()};
    return {...payload,requestId:pendingIntake.current.requestId};
  }
  async function submit(path: string, payload: unknown, after?: () => void) {
    setBusy(true); setError('');
    try { const result = await api<{ reviewId?: string }>(path, { method: 'POST', body: JSON.stringify(payload) });
      after?.(); setForm({}); setShowForm(false); await refresh();
      if (result.reviewId) { setNotice(t.reviewSaved); setPage('contactReviews'); setWorkspaceRefresh((value) => value + 1); }
    }
    catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  function invalidateLeadSearch() {
    leadRevision.current++;
    leadRequest.current?.abort();
    setLeadLoading(false);
  }

  async function searchLeads(query: string, fieldColumns: string[] | null, number = 1, size = leadPageSize) {
    if(leadRetryAfter>0)return;
    leadRequest.current?.abort();
    const request=new AbortController();
    leadRequest.current=request;
    leadRevision.current++;
    setLeadLoading(true); setError('');
    try {
      const result = await api<LeadPage>(leadListUrl(query,fieldColumns,number,size),{signal:request.signal});
      if(request.signal.aborted)return;
      leadListLoaded.current=true;
      setLeadFieldColumns(fieldColumns);
      setCampaignTableFields(result.tableFields ?? []);
      setLeadQuery(query); setLeads(result.items); setLeadTotal(result.total);
      setLeadPage(number); setLeadPageSize(size); setSelectedLeadIds([]);
    } catch (failure) {
      if(request.signal.aborted)return;
      if(failure instanceof ApiError && failure.status===429) setLeadRetryAfter(failure.retryAfter??5);
      throw failure;
    } finally {
      if(!request.signal.aborted)setLeadLoading(false);
    }
  }

  function visitDashboardRecord(destination:Page,drillDown?:DashboardDrillDown) {
    setCatalogTarget(null); setSelectedLead(null); setDashboardDrillDown(drillDown);
    if(destination==='leads'&&drillDown?.leadFilters){
      if(leadRetryAfter>0)return;
      const query=new URLSearchParams(drillDown.leadFilters).toString();
      void searchLeads(query,null).then(()=>{
        setLeadFilterRevision(value=>value+1);setPage(destination);
      }).catch(failure=>setError(String(failure)));
    } else setPage(destination);
  }

  useEffect(()=>{
    if(!currentDetailScope||page!=='leads'||selectedLead||leadListLoaded.current)return;
    void searchLeads(leadQuery,leadFieldColumns,leadPage,leadPageSize).catch(failure=>setError(String(failure)));
  },[currentDetailScope,page,selectedLead]);

  function clearLeadSearchResults() {
    invalidateLeadSearch();
    setLeads([]); setCampaignTableFields([]); setLeadTotal(0); setSelectedLeadIds([]);
    setLeadQuery(''); setLeadPage(1); setLeadFieldColumns(null);
  }

  async function bulkAssign() {
    const items = leads.filter((lead) => selectedLeadIds.includes(lead.id)).map((lead) => ({ id: lead.id, version: lead.version }));
    if (!items.length || items.length > 50) return;
    const names = new Map(leads.map((lead) => [lead.id, contactLabel(lead, locale)]));
    const prompt = { ar: `تأكيد إعادة إسناد ${items.length} عميل محتمل؟ ستُراجع صلاحية ونسخة كل عميل محتمل على حدة.`,
      fr: `Confirmer la réattribution de ${items.length} prospects ?`,
      en: `Confirm reassignment of ${items.length} leads? Each lead is checked separately.` }[locale];
    if (!window.confirm(prompt)) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ results: { id: string; status: string; error?: string }[] }>('/api/leads/bulk/assignment', {
        method: 'POST', body: JSON.stringify({ confirmed: true, items, agentId: bulkAgentId || null, reason: bulkReason }),
      });
      setBulkResults(result.results.map((item) => ({ ...item, label: names.get(item.id) ?? item.id })));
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
        const result=await api<{setupGrant?:string}>(authMode === 'reset' ? '/api/auth/reset' : '/api/auth/invitations/accept', {
          method: 'POST', body: JSON.stringify({ token: authToken, password: form.password }),
        });
        setAuthMode('login'); setForm({});
        if(result.setupGrant)setSetupGrant(result.setupGrant);else setNotice(t.passwordSet);
        return;
      } else {
        await api('/api/auth/login', { method:'POST', body:JSON.stringify({ email:form.email, password:form.password,
          ...(authenticatorCode.trim()?{authenticatorCode:authenticatorCode.trim()}:{}),
        }) });
      }
      setAuthenticatorRequired(false);setAuthenticatorCode('');
      setForm({});
      setInitialized(null);
      setSessionSource('signed-in');
      announceSession();
      await verifySession('signed-in');
    } catch (failure) {
      if(failure instanceof ApiError&&failure.code==='AUTHENTICATOR_REQUIRED'){
        setAuthenticatorRequired(true);setAuthenticatorCode('');
      } else if(failure instanceof ApiError&&failure.code==='AUTHENTICATOR_SETUP_REQUIRED'){
        setError({
          ar:'يتطلب حسابك تطبيق مصادقة. استخدم رابط الدعوة أو استعادة كلمة المرور لإعداده.',
          en:'Your account requires an authenticator. Use your invitation or password recovery link to set it up.',
          fr:'Votre compte requiert une application d’authentification. Utilisez votre lien d’invitation ou de récupération.',
        }[locale]);
      } else setError(String(failure));
    } finally { setBusy(false); }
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
  const language = <select className="workspace-language" aria-label="Language" value={locale} onChange={(event) => {
    const language=event.target.value as Locale;
    setLocale(language);
    if(user)saveShellPreference({locale:language});
    else signedOutLanguage.current=language;
  }}>
    <option value="en" label="EN" title="English">EN</option>
    <option value="ar" label="AR" title="العربية">AR</option>
    <option value="fr" label="FR" title="Français">FR</option>
  </select>;
  const authCopy = {
    ar:{story:'من استقبال العميل المحتمل إلى خطوتها التالية',login:'ادخل ببريد عملك للوصول إلى مساحة فريقك.',forgot:'أدخل بريد حسابك لتلقي رابط الاستعادة.',reset:'اختر كلمة مرور جديدة لحسابك.',invite:'عيّن كلمة مرور لقبول دعوة الانضمام.'},
    en:{story:'From lead intake to the next conversation',login:'Use your work email to access your team workspace.',forgot:'Enter your account email to request a reset link.',reset:'Choose a new password for your account.',invite:'Set a password to accept your team invitation.'},
    fr:{story:'De la réception du prospect au prochain échange',login:'Utilisez votre adresse professionnelle pour accéder à votre espace d’équipe.',forgot:'Saisissez l’adresse du compte pour demander un lien de réinitialisation.',reset:'Choisissez un nouveau mot de passe pour votre compte.',invite:'Créez un mot de passe pour accepter votre invitation.'},
  }[locale];
  const credentialField = (key:'email'|'password',type:'email'|'password',autoComplete:string) =>
    <label>{t[key]}<span className="auth-input"><Icon name={key==='email'?'mail':'lock'}/>
      <input required type={type} autoComplete={autoComplete} value={form[key] ?? ''}
        onChange={event=>{
          if(key==='email'){setAuthenticatorRequired(false);setAuthenticatorCode('');}
          setForm({...form,[key]:event.target.value});
        }}/></span></label>;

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
    <PartLoading fallback={<p role="status">{t.loading}</p>}>
    {setupGrant?<AuthenticatorEnrollment api={api} locale={locale} setupGrant={setupGrant} onCompleted={()=>{setSetupGrant(undefined);setNotice(t.passwordSet);}}/>:<>
    <form onSubmit={(event) => { event.preventDefault(); void submitAuthentication(); }}>
      {!initialized && <>{field('token', t.token, 'password')}{field('organizationName', t.organization)}{field('name', t.name)}</>}
      {(!initialized || authMode === 'login' || authMode === 'forgot') && credentialField('email','email','username')}
      {(!initialized || authMode !== 'forgot') && credentialField('password','password',initialized&&authMode==='login'?'current-password':'new-password')}
      {authenticatorRequired&&authMode==='login'&&<AuthenticatorField locale={locale} value={authenticatorCode} onChange={setAuthenticatorCode} autoFocus/>}
      <button className="auth-submit" disabled={busy}>{busy ? t.loading : !initialized ? t.create : authMode === 'forgot' ? t.sendReset : authMode === 'login' ? t.enter : t.save}<Icon name="arrow" directional/></button>
    </form>{initialized && <button className="link" onClick={() => { setAuthMode(authMode === 'login' ? 'forgot' : 'login'); setAuthenticatorRequired(false);setAuthenticatorCode('');setError(''); setNotice(''); setForm({}); }}>{authMode === 'login' ? t.forgot : t.backToLogin}</button>}</>}
    </PartLoading></div></div></main>;

  const isAdmin = user.role === 'SUPER_ADMIN';
  const canManage = user.role !== 'AGENT';
  const scopedLeadColumns = user.role==='SUPER_ADMIN'?leadColumns:leadColumns.filter(column=>column!=='branch' && (user.role!=='AGENT'||column!=='owner'));
  const visibleLeadColumns:LeadColumn[]=scopedLeadColumns.length?scopedLeadColumns:['contact'];
  const leadPages=Math.ceil(leadTotal/leadPageSize)||1;
  const pageWords={
    ar:{label:'صفحات العملاء المحتملين',total:'عدد النتائج',size:'الصفوف لكل صفحة',previous:'السابقة',next:'التالية',page:'صفحة'},
    en:{label:'Lead pages',total:'Matching leads',size:'Rows per page',previous:'Previous',next:'Next',page:'Page'},
    fr:{label:'Pages des prospects',total:'Prospects correspondants',size:'Lignes par page',previous:'Précédente',next:'Suivante',page:'Page'},
  }[locale];
  const formatCount=new Intl.NumberFormat(locale);
  const leadPageNumbers=[...new Set([1,leadPage-1,leadPage,leadPage+1,leadPages])].filter(number=>number>=1&&number<=leadPages).sort((a,b)=>a-b);
  const changeLeadPage=(number:number,size=leadPageSize)=>void searchLeads(leadQuery,leadFieldColumns,number,size).catch(failure=>setError(String(failure)));
  const leadColumnLabels: Record<LeadColumn, string> = { contact: t.contact, campaign: t.campaign,
    branch: t.branch, lifecycle: t.lifecycle, owner: t.assign, source: t.source,
    created_at: { ar: 'تاريخ الإنشاء', fr: 'Créé le', en: 'Created' }[locale], followup: t.followups };
  const leadCell = (lead: Lead, column: LeadColumn) => {
    switch (column) {
      case 'contact': {
        const name=contactLabel(lead,locale);
        return <span className="lead-identity">
          <span><strong dir="auto">{name}</strong>{(lead.phone||lead.email)&&<small dir="auto">{lead.phone||lead.email}</small>}
            {lead.waiting_since&&<small className="waiting-time">{waitingText(lead.waiting_since,locale)}</small>}</span>
        </span>;
      }
      case 'campaign': return lead.campaign_name || campaigns.find((item) => item.id === lead.campaign_id)?.name || lead.campaign_id;
      case 'branch': return branches.find((item) => item.id === lead.branch_id)?.name || '—';
      case 'lifecycle': return <><span className="badge" data-tone={lead.lifecycle==='OPEN'?'positive':'neutral'}>{leadLabel(lead.lifecycle,locale)}</span>{(lead.needs_attention_reason || lead.automation_review_pending) && <small className="attention">{t.attention}</small>}</>;
      case 'owner': return users.find((item) => item.id === lead.assigned_agent_id)?.name ||
        (lead.assigned_agent_id === user.id ? user.name : '—');
      case 'source': return leadLabel(lead.source_kind,locale);
      case 'created_at': return new Date(lead.created_at).toLocaleString(locale);
      case 'followup': return lead.next_followup_at ? new Date(lead.next_followup_at).toLocaleString(locale) : '—';
    }
  };
  return <>{sessionLocked&&<SessionEnded locale={locale} email={user.email} api={api} onContinue={continueSession}
    onOtherAccount={()=>{endSession();setError('');setNotice('');}}/>}
  <div className="session-scope" hidden={sessionLocked}><WorkspaceShell locale={locale} user={user} branchName={branches.find(branch=>branch.id===user.branchId)?.name}
    page={page} title={selectedLead ? t.details : t[page]} labels={t} language={language} unread={hasUnreadNotifications}
    busy={busy||page==='leads'&&(leadLoading||leadRetryAfter>0)} api={api}
    onNavigate={item=>guardCreation(()=>{ setPage(item); if(item==='profile')setAccountSection('profile'); setDashboardDrillDown(undefined); setSelectedNotification(undefined); setNotificationLink(undefined); setCatalogTarget(null); setSelectedLead(null); setSelectedCampaign(null); setCampaignGuideStep(undefined); setStaffDestination(null); setAgentProfile(null); setResetTarget(null); setScopeTarget(null); setDeactivationTarget(null); setShowForm(false); setForm({}); setLeadFieldValues({}); setNotice(''); })}
    onNotification={id=>guardCreation(()=>{setNotificationLink(undefined);setSelectedNotification(id);setSelectedLead(null);setPage('notifications');setShowForm(false);setForm({});setLeadFieldValues({});})}
    onRefresh={!selectedLead && (['leads','campaigns','branches','users','identityEmail','contacts','contactReviews','fields'] as Page[]).includes(page)
      ? ()=>void (page==='leads'?changeLeadPage(leadPage):page === 'identityEmail' ? refreshDeliveryJobs() : page === 'contacts' || page === 'contactReviews' || page === 'fields' ? setWorkspaceRefresh((value) => value + 1) : refresh())
      : undefined}
    onNotificationPreferences={()=>guardCreation(()=>{setAccountSection('notifications');setSelectedLead(null);setPage('profile');})}
    onAppearance={appearance=>saveShellPreference({appearance})}
    assistant={close=><PartLoading fallback={<p role="status">{t.loading}</p>}>
      <AIOperationsFacts key={currentDetailScope} locale={locale} api={api} branches={user.role==='SUPER_ADMIN'?branches:[]}
        onOpenLead={id=>guardCreation(()=>{close();openLead(id);setShowForm(false);setForm({});setLeadFieldValues({});})}/>
    </PartLoading>}
    onSignOut={()=>void api('/api/auth/logout', { method: 'POST' }).catch(failure=>{if(!authenticationMissing(failure))throw failure;})
      .then(()=>{endSession();announceSession();}).catch(failure => setError(String(failure)))}>
    {discardAction&&<DiscardDialog locale={locale} onCancel={()=>setDiscardAction(null)} onDiscard={()=>{setDiscardAction(null);discardAction();}}/>}
    <PartLoading place={`${page}:${selectedLead??''}`} fallback={<div className="loading" role="status">{t.loading}</div>}>
    {isAdmin&&branchCursor&&<button type="button" className="secondary" disabled={busy} onClick={async()=>{
      const sequence=refreshSequence.current;
      setBusy(true);
      try{
        const result=await api<{items:Branch[];nextCursor:string|null}>('/api/branches?cursor='+encodeURIComponent(branchCursor));
        if(sequence===refreshSequence.current){
          setBranches(rows=>[...new Map([...rows,...result.items].map(row=>[row.id,row])).values()]);
          setBranchCursor(result.nextCursor);
        }
      }catch(failure){if(sequence===refreshSequence.current)setError(String(failure));}
      finally{if(sequence===refreshSequence.current)setBusy(false);}
    }}>{{ar:'عرض فروع إضافية',en:'Load more branches',fr:'Afficher plus d’agences'}[locale]}</button>}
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
      name={user.name} branchName={branches.find(branch=>branch.id===user.branchId)?.name}
      onNavigate={visitDashboardRecord} onOpenLead={openLead}/>
      : page==='integrationCatalog'&&canManage ? <IntegrationCatalog key={currentDetailScope+':'+Boolean(dashboardDrillDown?.integrationAlertsOnly)} locale={locale} api={api}
        initialAlertsOnly={dashboardDrillDown?.integrationAlertsOnly}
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
        {deliveryJobs.map((job) => <tr key={job.id}><td>{job.name}</td><td>{job.email}</td><td>{stateText(job.status,locale)}{job.last_error_code && <small>{codeText(job.last_error_code,locale)}</small>}{job.status==='UNKNOWN'&&<small>{identityDeliveryRecovery[locale][job.kind==='INVITATION'?'INVITATION':'RESET']}</small>}</td><td>{job.attempts}/{job.max_attempts}</td><td>{job.retryable && <button className="link" disabled={busy} onClick={() => { setBusy(true); setError('');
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
      : page === 'analytics' ? <AnalyticsWorkspace key={user.id} locale={locale} api={api} user={user} branches={branches} onOpenLead={openLead}
        initialView={dashboardDrillDown?.achievement?{basis:'ACHIEVEMENT',period:'MONTH',metric:dashboardDrillDown.achievement,paymentMode:dashboardDrillDown.paymentMode}:undefined}/>
      : page === 'bankOversight' && canManage ? <BankOversight key={currentDetailScope} locale={locale} api={api} role={user.role as 'SUPER_ADMIN'|'MANAGER'} branches={branches}
        initialMode={dashboardDrillDown?.paymentMode} onOpenLead={id=>openLead(id,'payment')}/>
      : page === 'operationsAssistant' ? <AIOperationsFacts key={currentDetailScope} locale={locale} api={api} branches={isAdmin?branches:[]}
        onOpenLead={id=>{openLead(id);}}/>
      : page === 'audit' && canManage ? <AuditWorkspace key={user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} organizationAccess={isAdmin} branches={branches}/>
      : page === 'automations' && canManage ? <>
        {isAdmin&&<ExternalContactPolicy locale={locale} api={api}/>}
        <AutomationWorkspace key={user.id} locale={locale} api={api} user={{...user,role:user.role as 'SUPER_ADMIN'|'MANAGER'}} branches={branches} onOpenLead={openLead}/>
      </>
      : page === 'notifications' ? <NotificationCenter key={user.id+':'+user.role+':'+user.branchId+':'+Boolean(notificationLink)} locale={locale} api={api} user={user} branches={branches} onOpenLead={openLead} onOpenIntegration={kind=>setPage(integrationPages[kind])} onOpenCampaign={id=>{setSelectedCampaign(id);setPage('campaigns');}} onChanged={()=>setNotificationRevision(n=>n+1)} selectedNotification={selectedNotification} link={notificationLink} onCloseLink={()=>setNotificationLink(undefined)} onPreferences={()=>{setNotificationLink(undefined);setAccountSection('notifications');setPage('profile');}}/>
      : page === 'metaSources' && canManage ? <MetaSourceSetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='META'?catalogTarget.id:undefined}/>
      : page === 'genericSources' && canManage ? <GenericSourceWorkspace key={currentDetailScope} locale={locale} branches={branches} api={api}
        initialId={catalogTarget?.workspace==='GENERIC_SOURCE'?catalogTarget.id:undefined}/>
      : page === 'messagingSetup' && canManage ? <MessagingSetup locale={locale} role={user.role as 'SUPER_ADMIN'|'MANAGER'}
      branchId={user.branchId} branches={branches} api={api} initialId={catalogTarget?.workspace==='MESSAGING'?catalogTarget.id:undefined}/>
      : canManage && (page === 'contacts' || page === 'contactReviews') ? <><ContactWorkspace key={`${page}-${workspaceRefresh}`} mode={page === 'contacts' ? 'contacts' : 'reviews'} locale={locale} canManage={canManage} api={api} onOpenLead={(id) => { openLead(id); setNotice(''); }} />
       {page==='contactReviews'&&canManage&&<ImportContactReviewWorkspace key={'import-reviews:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} onOpenLead={id=>{openLead(id);}}/>}</>
      : page === 'fields' ? <FieldWorkspace key={`fields-${workspaceRefresh}`} locale={locale} campaigns={campaigns} role={user.role} api={api} />
      : page === 'campaigns' && selectedCampaign ? <CampaignWorkspace key={selectedCampaign} id={selectedCampaign} locale={locale} api={api} role={user.role}
        initialStep={campaignGuideStep} onRelatedSetup={destination=>{setCampaignGuideStep(destination==='paymentSetup'?'payment':destination==='messagingSetup'?'messaging':'automation');setPage(destination);}}
        onBack={() => {setSelectedCampaign(null);setCampaignGuideStep(undefined);}} onChanged={refresh} />
      : page === 'followups' ? <FollowupQueue key={currentDetailScope+':'+(dashboardDrillDown?.bucket??'')}
        role={user.role} locale={locale} api={api} initialBucket={dashboardDrillDown?.bucket}
        onOpenLead={id=>openLead(id,'followups')} onOpenChat={id=>openLead(id,'conversation')}/>
      : page === 'profile' ? <PersonalAccount key={currentDetailScope+':'+accountSection} locale={locale} api={api} user={user} initialSection={accountSection}
        onPhotoChanged={profilePhotoUrl=>setUser(current=>current?{...current,profilePhotoUrl}:current)}
        onPreferencesChanged={preferences=>{applyPreferences(preferences);setUser(current=>current?{...current,preferences}:current);}}
        onNotificationChanged={()=>setNotificationRevision(n=>n+1)} onSessionEnded={()=>{endSession();announceSession();}}/> : selectedLead && detail?.lead.id===selectedLead && detailScope===currentDetailScope ? <article className="lead-workspace">
      <section className="panel lead-workspace-summary">
      <button className="link" onClick={()=>setSelectedLead(null)}>{t.back}</button>
      <div className="lead-workspace-title">
        <h2 dir="auto">{contactLabel(detail.lead,locale)}</h2>
        <div className="actions">
          <button type="button" className="secondary" onClick={()=>setLeadTab('conversation')}><Icon name="chat"/>{{ar:'فتح المحادثة',en:'Open conversation',fr:'Ouvrir la conversation'}[locale]}</button>
          <button type="button" className="secondary" onClick={()=>setLeadTab('followups')}><Icon name="clock"/>{{ar:'عرض المتابعات',en:'View follow-ups',fr:'Voir les suivis'}[locale]}</button>
        </div>
      </div>
      <div className="facts"><div><small>{t.phone}</small><strong>{detail.lead.phone || '—'}</strong></div><div><small>{t.email}</small><strong>{detail.lead.email || '—'}</strong></div>
      <div><small>{t.lifecycle}</small><strong>{leadLabel(detail.lead.lifecycle,locale)}</strong></div><div><small>{t.assign}</small><strong>{leadCell(detail.lead,'owner')}</strong></div>
      <div><small>{t.campaign}</small><strong>{leadCell(detail.lead,'campaign')}</strong></div>
      <div><small>{t.followups}</small><strong>{leadCell(detail.lead,'followup')}</strong></div></div>
      {detail.relatedLeads?.length > 0 && <details data-related-leads>
        <summary>{{ar:'العملاء المحتملون المرتبطون', en:'Related leads', fr:'Prospects associés'}[locale]}</summary>
        <ul>{detail.relatedLeads.map(related => <li key={related.id}>
          <button type="button" className="link" onClick={()=>openLead(related.id)}>{related.campaign_name} · {new Date(related.created_at).toLocaleDateString(locale)}</button>
        </li>)}</ul>
        {detail.nextRelatedCursor&&<button className="secondary" type="button" disabled={busy} onClick={async()=>{
          setBusy(true);
          try{
            const next=await api<NonNullable<typeof detail>>('/api/leads/'+selectedLead+'?summary=true&relatedCursor='+encodeURIComponent(detail.nextRelatedCursor!));
            setDetail(current=>current!==detail?current:{...next,relatedLeads:[...new Map([...current.relatedLeads,...next.relatedLeads].map(row=>[row.id,row])).values()]});
          }catch(failure){
            if(failure instanceof ApiError&&[401,403,404].includes(failure.status))setDetail(current=>current===detail?null:current);
            setError(String(failure));
          }finally{setBusy(false);}
        }}>{{ar:'عرض المزيد من العملاء المرتبطين',en:'More related leads',fr:'Plus de prospects associés'}[locale]}</button>}
      </details>}
      {canManage && selectedLead && <LeadLifecycleActions leadId={selectedLead} lifecycle={detail.lead.lifecycle} locale={locale} api={api}
        onChanged={async()=>{const result=await api<typeof detail>(`/api/leads/${selectedLead}?summary=true`);
          setDetail(result);setDetailScope(currentDetailScope);setLeadActivityRevision(n=>n+1);}} />}
      </section>
      <LeadCustomerOperations key={currentDetailScope+':'+selectedLead+':'+detail.lead.campaign_id}
        leadId={selectedLead} lifecycle={detail.lead.lifecycle} role={user.role} actorId={user.id} locale={locale} api={api}
        tab={leadTab} onTab={setLeadTab} initialConversationId={detailConversation} onConversationClosed={()=>setLeadActivityRevision(n=>n+1)}
        onConversationSeen={()=>setNotificationRevision(n=>n+1)}
        sections={section=>{
          if(section==='payment')return <LeadPaymentMethods leadId={selectedLead} locale={locale} api={api}/>;
          if(section==='qualification')return <>
            <LeadQualification leadId={selectedLead} locale={locale} api={api} onChanged={()=>setFieldRefresh(n=>n+1)}/>
            <LeadFields key={fieldRefresh} leadId={selectedLead} locale={locale} api={api}/>
          </>;
          if(section==='conversation')return null;
          return <>
            {section==='overview'&&canManage&&<LeadIntakeOrigin leadId={selectedLead} revision={detail.lead.version} locale={locale} api={api}/>}
            <LeadWorkflow lead={detail.lead} role={user.role} locale={locale} api={api} activityRevision={leadActivityRevision}
              section={section} onChanged={async()=>{
                const result=await api<typeof detail>('/api/leads/'+selectedLead+'?summary=true');
                setDetail(current=>current?.lead.id===selectedLead?result:current);
                setLeadActivityRevision(n=>n+1);
              }}/>
          </>;
        }}/>
    </article> : selectedLead ? <section className="panel">
      <button type="button" className="link" onClick={()=>setSelectedLead(null)}>{t.back}</button>
      {!error&&<p role="status">{t.loading}</p>}
    </section> : <>
      {page === 'leads' && <LeadSearch key={currentDetailScope+':'+leadFilterRevision} locale={locale} branches={branches} campaigns={campaigns} users={users} currentUser={user}
        api={api} onSearch={searchLeads} onClearResults={clearLeadSearchResults} columns={visibleLeadColumns} onColumns={setLeadColumns}
        appliedQuery={leadQuery} appliedFieldColumns={leadFieldColumns} pending={leadLoading} retryAfter={leadRetryAfter} onInvalidate={invalidateLeadSearch} />}
      {page==='leads'&&<LeadTool key={'handoff:'+currentDetailScope} loading={t.loading}
        label={{ar:'محادثات تتطلب التدخل',en:'Conversations requiring intervention',fr:'Conversations à reprendre'}[locale]}>
        <AIHumanHandoffQueue locale={locale} api={api} onOpenLead={id=>openLead(id,'conversation')}/>
      </LeadTool>}
      <div className="toolbar">{canManage && (page !== 'branches' || isAdmin) && <button
        aria-expanded={showForm} onClick={()=>guardCreation(()=>{pendingIntake.current=null;setShowForm(!showForm);setForm(page==='leads'&&user.branchId?{branchId:user.branchId}:{});setLeadFieldValues({});setLeadCreationReady(false);})}>
        <Icon name="plus"/>{page === 'leads' ? t.newLead : page === 'campaigns' ? t.newCampaign : page === 'branches' ? t.newBranch : t.newUser}
      </button>}</div>
      {showForm && <section className="panel form-panel"><h2>{page === 'leads' ? t.newLead : page === 'campaigns' ? t.newCampaign : page === 'branches' ? t.newBranch : t.newUser}</h2>
        <form onSubmit={(event) => { event.preventDefault(); if (page === 'branches') void submit('/api/branches', { name: form.name, timezone: form.timezone });
          if (page === 'campaigns') void submit('/api/campaigns', { name: form.name, branchId: form.branchId, routingMethod: form.routingMethod || 'MANUAL' });
           if (page === 'leads' && leadCreationReady) void submit('/api/leads', keyedLead({ branchId: form.branchId, campaignId: form.campaignId, contact: { name: form.name, phone: form.phone || undefined, email: form.email || undefined },
             fields: Object.entries(leadFieldValues).filter(([, value]) => value !== null && value !== undefined && value !== '').map(([fieldId, value]) => ({ fieldId, value })),
             ...(form.permitReply || form.permitMarketing ? { permission: { reply: Boolean(form.permitReply), marketing: Boolean(form.permitMarketing), evidence: (form.permitEvidence ?? '').trim() } } : {}) }), () => {pendingIntake.current=null;setLeadFieldValues({});});
          if (page === 'users') void submit('/api/users', { branchId: form.role === 'SUPER_ADMIN' ? undefined : form.branchId, role: form.role, name: form.name, email: form.email }); }}>
          {page === 'branches' && <>{field('name', t.name)}{field('timezone', t.timezone)}</>}
          {page === 'campaigns' && <>{field('name', t.name)}{select('branchId', t.branch, branchOptions)}{select('routingMethod', t.routing, ['MANUAL','ROUND_ROBIN','WEIGHTED','PERFORMANCE'].map((value) => ({ value, text: routingLabel(value,locale) })))}</>}
           {page === 'leads' && <><label>{t.branch}<select required value={form.branchId??''} onChange={event=>{
             const branchId=event.target.value;setForm(current=>({...current,branchId,campaignId:''}));setLeadFieldValues({});setLeadCreationReady(false);
           }}><option value="">{t.select}</option>{branches.filter(branch=>branch.active).map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
             {form.branchId && <ManualCampaignPicker key={form.branchId} branchId={form.branchId} campaignId={form.campaignId??''} onSelect={setCreationCampaign} label={t.campaign} locale={locale} api={api}/>}
             {field('name', t.contact)}{field('phone', t.phone, 'tel', false)}{field('email', t.email, 'email', false)}
             {form.campaignId && <LeadCreationFields key={form.campaignId} campaignId={form.campaignId} locale={locale} api={api} values={leadFieldValues} onChange={setLeadFieldValues} onReady={setLeadCreationReady} />}
             <LeadCreationPermission locale={locale} values={form} onChange={change=>setForm(current=>({...current,...change}))}/></>}
          {page === 'users' && <>{field('name', t.name)}{field('email', t.email, 'email')}{select('role', t.role, (isAdmin ? ['SUPER_ADMIN','MANAGER','AGENT'] : ['AGENT']).map((value) => ({ value, text: value })))}{form.role !== 'SUPER_ADMIN' && select('branchId', t.branch, branchOptions)}</>}
          <button disabled={busy || page==='leads' && (!form.branchId || !form.campaignId || !leadCreationReady)}>{t.save}</button></form></section>}
      <section className={page==='campaigns' ? 'campaign-catalog' : 'panel table-panel'}><div className={page==='campaigns' ? undefined : 'table-scroll'}><table role="table"><thead role="rowgroup"><tr role="row">{page === 'leads' ? <>{canManage && <th scope="col"><input type="checkbox" aria-label={{ar:'تحديد حتى 50 سجلًا ظاهرًا',en:'Select up to 50 shown',fr:'Sélectionner jusqu’à 50 lignes'}[locale]}
          checked={leads.length>0&&leads.slice(0,50).every(item=>selectedLeadIds.includes(item.id))}
          disabled={!leads.length} onChange={event=>setSelectedLeadIds(event.target.checked?leads.slice(0,50).map(item=>item.id):[])}/></th>}{visibleLeadColumns.map((column) =>
        <th key={column}>{leadColumnLabels[column]}</th>)}{campaignTableFields.map(field =>
        <th key={field.id} data-lead-table-field={field.id}>{field.label}</th>)}<th>{t.actions}</th></> :
        page === 'campaigns' ? <><th>{t.name}</th><th>{t.branch}</th><th>{t.status}</th><th>{t.routing}</th><th>{t.actions}</th></> :
        page === 'branches' ? <><th>{t.name}</th><th>{t.timezone}</th><th>{t.status}</th></> :
        <><th>{t.name}</th><th>{t.email}</th><th>{t.role}</th><th>{t.branch}</th><th>{t.status}</th><th>{t.actions}</th></>}</tr></thead><tbody role="rowgroup">
        {page === 'leads' && leads.map((lead) => <tr key={lead.id} data-lead-row={lead.id}>{canManage && <td><input type="checkbox" aria-label={`${t.contact}: ${contactLabel(lead,locale)}`}
          checked={selectedLeadIds.includes(lead.id)} disabled={selectedLeadIds.length >= 50 && !selectedLeadIds.includes(lead.id)}
          onChange={(event) => setSelectedLeadIds((current) => event.target.checked ? [...current, lead.id] : current.filter((id) => id !== lead.id))} /></td>}{visibleLeadColumns.map((column) =>
          <td key={column}>{leadCell(lead, column)}</td>)}{campaignTableFields.map(field =>
          <td key={field.id} data-lead-table-field={field.id}>{formatValue(lead.tableValues?.[field.id])}</td>)}<td><button className="link" onClick={() => openLead(lead.id)}>{t.details}<Icon name="chevron" directional/></button></td></tr>)}
        {page === 'campaigns' && campaigns.map((campaign) => <tr key={campaign.id} role="row">
          <td role="cell" className="campaign-card-name"><span className="campaign-card-icon"><Icon name="campaign"/></span><strong dir="auto">{campaign.name}</strong></td>
          <td role="cell" className="campaign-card-branch"><small aria-hidden="true">{t.branch}</small><bdi>{branches.find((item) => item.id === campaign.branch_id)?.name || '—'}</bdi></td>
          <td role="cell" className="campaign-card-status"><span className="badge" data-tone={campaign.status==='ACTIVE' ? 'positive' : 'neutral'}>{leadLabel(campaign.status,locale)}</span></td>
          <td role="cell" className="campaign-card-routing"><small aria-hidden="true">{t.routing}</small>{routingLabel(campaign.routing_method,locale)}<small>{campaign.agents?.map((agent) => agent.name).join(', ') || '—'}</small></td>
          <td role="cell" className="campaign-card-action">{canManage && <button className="link" onClick={() => setSelectedCampaign(campaign.id)}>{t.details}<Icon name="chevron" directional/></button>}</td>
        </tr>)}
        {page === 'branches' && branches.map((branch) => <tr key={branch.id}><td><strong>{branch.name}</strong></td><td>{branch.timezone}</td><td>{branch.active ? t.active : t.inactive}<button className="link" data-hours-open={branch.id} onClick={()=>setHoursResource({scope:'BRANCH',id:branch.id,name:branch.name})}>{locale==='ar'?'إعداد ساعات العمل':locale==='fr'?'Configurer les horaires':'Configure working hours'}</button></td></tr>)}
        {page === 'users' && users.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.email}</td><td>{stateText(item.role,locale)}</td><td>{branches.find((branch) => branch.id === item.branch_id)?.name || '—'}</td><td>{item.credential_state === 'INVITED' ? t.invited : item.active ? t.active : t.inactive}</td><td>{item.id !== user.id && (isAdmin || (item.role === 'AGENT' && item.branch_id === user.branchId)) && <div className="actions">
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
        {page === 'leads' && <nav className="lead-pagination" aria-label={pageWords.label}>
          <div aria-live="polite"><strong>{pageWords.total} · {formatCount.format(leadTotal)}</strong>
            {leadRetryAfter>0&&<small role="status">{t.retry} · {formatCount.format(leadRetryAfter)} s</small>}</div>
          <label>{pageWords.size}<select value={leadPageSize} disabled={leadLoading||leadRetryAfter>0} onChange={event=>changeLeadPage(1,Number(event.target.value))}>
            {[10,30,50,100].map(size=><option key={size} value={size}>{formatCount.format(size)}</option>)}
          </select></label>
          <div className="actions">
            <button type="button" className="secondary" disabled={leadPage<=1||leadLoading||leadRetryAfter>0} onClick={()=>changeLeadPage(leadPage-1)}>{pageWords.previous}</button>
            {leadPageNumbers.map((number,index)=><React.Fragment key={number}>
              {index>0&&number-leadPageNumbers[index-1]!>1&&<span aria-hidden="true">…</span>}
              <button type="button" className="secondary" aria-label={pageWords.page+' '+formatCount.format(number)} aria-current={leadPage===number?'page':undefined}
                disabled={leadLoading||leadRetryAfter>0} onClick={()=>{if(leadPage!==number)changeLeadPage(number);}}>{formatCount.format(number)}</button>
            </React.Fragment>)}
            <button type="button" className="secondary" disabled={leadPage>=leadPages||leadLoading||leadRetryAfter>0} onClick={()=>changeLeadPage(leadPage+1)}>{pageWords.next}</button>
          </div>
        </nav>}
        {page === 'campaigns' && nextCampaignCursor && <div className="load-more"><button className="secondary" data-campaign-next-page disabled={busy} onClick={() => { setBusy(true);
          void api<{ items: Campaign[]; nextCursor: string | null }>(`/api/campaigns?cursor=${encodeURIComponent(nextCampaignCursor)}`)
            .then((result) => { setCampaigns((current) => [...current, ...result.items]); setNextCampaignCursor(result.nextCursor); })
            .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button></div>}
        {page === 'users' && nextUserCursor && <div className="load-more"><button className="secondary" disabled={busy} onClick={() => { setBusy(true);
          void api<{ items: ManagedUser[]; nextCursor: string | null }>(`/api/users?cursor=${encodeURIComponent(nextUserCursor)}`)
            .then((result) => { setUsers((current) => [...current, ...result.items]); setNextUserCursor(result.nextCursor); })
            .catch((failure) => setError(String(failure))).finally(() => setBusy(false)); }}>{locale === 'ar' ? 'تحميل المزيد' : locale === 'fr' ? 'Afficher plus' : 'Load more'}</button></div>}</section>

      {page === 'leads' && canManage && (selectedLeadIds.length>0 || bulkResults.length>0) && <section className="panel"><div className="actions">
        <strong>{locale === 'ar' ? `المحدد: ${selectedLeadIds.length} / 50` : locale === 'fr' ? `Sélection : ${selectedLeadIds.length} / 50` : `Selected: ${selectedLeadIds.length} / 50`}</strong>
        <button type="button" className="secondary" onClick={() => setSelectedLeadIds(leads.slice(0, 50).map((lead) => lead.id))}>{locale === 'ar' ? 'تحديد أول 50 ظاهرة' : locale === 'fr' ? 'Sélectionner les 50 premiers' : 'Select first 50 shown'}</button>
        <button type="button" className="secondary" onClick={() => setSelectedLeadIds([])}>{locale === 'ar' ? 'إزالة التحديد' : locale === 'fr' ? 'Effacer' : 'Clear selection'}</button>
      </div>{selectedLeadIds.length>0&&<div className="workflow-form">
        <label>{t.assign}<select value={bulkAgentId} onChange={(event) => setBulkAgentId(event.target.value)}>
          <option value="">{locale === 'ar' ? 'بلا إسناد' : locale === 'fr' ? 'Non attribué' : 'Unassigned'}</option>
          {users.filter((item) => item.role === 'AGENT' && item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>{locale === 'ar' ? 'سبب الإسناد' : locale === 'fr' ? 'Motif' : 'Reason'}<input maxLength={500} value={bulkReason} onChange={(event) => setBulkReason(event.target.value)} /></label>
        <button type="button" disabled={busy || !selectedLeadIds.length} onClick={() => void bulkAssign()}>{locale === 'ar' ? 'إسناد المحدد' : locale === 'fr' ? 'Attribuer la sélection' : 'Assign selected'}</button>
      </div>}{bulkResults.length > 0 && <div role="status"><h3>{locale === 'ar' ? 'نتيجة كل عميل محتمل' : locale === 'fr' ? 'Résultat par prospect' : 'Result by lead'}</h3>
        <ul>{bulkResults.map((item) => <li key={item.id} data-bulk-assignment={item.status}><bdi>{item.label}</bdi>: {item.status==='FAILED' ? codeText(item.error,locale) : stateText(item.status,locale)}</li>)}</ul></div>}
      </section>}
      {page==='leads'&&canManage&&selectedLeadIds.length>0&&<BulkFieldsWorkspace key={'bulk-fields:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} selected={leads.filter(l=>selectedLeadIds.includes(l.id)).map(l=>({id:l.id,version:l.version,label:contactLabel(l,locale)}))}/>}
      {page==='leads'&&canManage&&selectedLeadIds.length>0&&<BulkFollowupsWorkspace key={'bulk-followups:'+user.id+':'+user.role+':'+user.branchId} locale={locale} api={api} role={user.role} selected={leads.filter(l=>selectedLeadIds.includes(l.id)).map(l=>({id:l.id,version:l.version,branchId:l.branch_id,label:contactLabel(l,locale)}))} onOpenLead={id=>openLead(id)}/>}
      {page==='leads'&&canManage&&<LeadTool key={'lead-exports:'+currentDetailScope} loading={t.loading} label={{en:'Lead exports',fr:'Exporter des prospects',ar:'تصدير العملاء المحتملين'}[locale]}>
        <ExportWorkspace locale={locale} api={api} query={leadQuery} columns={leadColumns} selectedIds={selectedLeadIds}/></LeadTool>}
      {page==='leads'&&canManage&&<LeadTool key={'lead-imports:'+currentDetailScope} loading={t.loading} label={{en:'Lead imports',fr:'Importer des prospects',ar:'استيراد العملاء المحتملين'}[locale]} autoOpen={Boolean(initialImportId)}>
        <ImportWorkspace locale={locale} api={api} branchScope={user.role==='SUPER_ADMIN'?null:user.branchId} initialId={initialImportId} onOpenLead={id=>openLead(id)} onContactReviews={()=>{setPage('contactReviews');setSelectedLead(null);}}/></LeadTool>}
    </>}
    </PartLoading>
  </WorkspaceShell></div></>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
