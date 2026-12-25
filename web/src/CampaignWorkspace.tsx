import { codeText } from './error-text.js';
import { stateText } from './state-text.js';
import {leadLabel,routingLabel} from './LeadLabels.js';
import { useEffect, useState } from 'react';
import { CampaignTemplates, senderReadinessMessage } from './CampaignTemplates';
import { CampaignSources } from './CampaignSources';
import { CampaignWaitingRequests } from './CampaignWaitingRequests';
import { CampaignKnowledge } from './CampaignKnowledge';
import { CampaignQualification } from './CampaignQualification';
import { CampaignAIFollowupPolicy } from './CampaignAIFollowupPolicy';
import { CampaignAIBehaviorPolicy } from './CampaignAIBehaviorPolicy';
import {CampaignAIInitialMessage} from './CampaignAIInitialMessage';
import { CampaignAIConfiguration } from './CampaignAIConfiguration';
import { CampaignAITools } from './CampaignAITools';
import { CampaignAISimulation } from './CampaignAISimulation';
import { CampaignAIRuntime } from './CampaignAIRuntime';
import { CampaignPerformanceRouting } from './CampaignPerformanceRouting';
import { FieldInput, type FieldRow } from './LeadFields';
import { FieldWorkspace } from './FieldWorkspace.js';
import { CampaignSetupGuide,campaignGuideLabels,type CampaignPaymentWorkflow,type CampaignSetupStep } from './CampaignSetupGuide.js';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Locale = 'ar'|'fr'|'en';
type Campaign = { id: string; branch_id: string; name: string; status: 'DRAFT'|'ACTIVE'|'INACTIVE'; version: number;
  source_kind: string; routing_method: string; messaging_config: { enabled?: boolean }; ai_config: { enabled?: boolean };
  conversion_config: { type?: string; fieldId?: string; value?: unknown; unavailable?: boolean };
  branch_active: boolean; sender_override_id: string | null;payment_workflow:CampaignPaymentWorkflow;follow_up_timezone:string|null };
type Agent = { agent_id: string; name: string; active: boolean; account_active: boolean; weight: number; capacity_override: number | null };
type Detail = { campaign: Campaign; agents: Agent[]; issues: string[]; conversionField?: FieldRow | null;
  intakeFields:{manualManager:boolean;manualSuperAdmin:boolean;importManager:boolean;importSuperAdmin:boolean};
  setup:{fields:boolean;automation:boolean} };
type User = { id: string; name: string };
type SendingWindow = { start: string; end: string } | null;
type MessagingPolicy = { version: number; sendingWindow: SendingWindow; effectiveSendingWindow: SendingWindow;
  maxAttempts: number | null; minIntervalSeconds: number | null; timezone: string; branchTimezone:string; consentRequired: boolean };
const text = {
  ar: { back: 'العودة للحملات', title: 'إعداد الحملة', name: 'الاسم', source: 'مصدر الـLeads', routing: 'التوزيع', conversion: 'تعريف التحويل', none: 'غير محدد', payment: 'تأكيد الدفع', enrollment: 'تأكيد التسجيل', messaging: 'تفعيل مراسلة العميل', ai: 'تفعيل مساعد AI', save: 'حفظ الإعدادات', agents: 'الوكلاء المؤهلون', add: 'إضافة/تحديث الوكيل', remove: 'إزالة', weight: 'الوزن', capacity: 'حد السعة الخاص بالحملة (اختياري)', choose: 'اختر', search: 'ابحث عن وكيل', more: 'المزيد من الوكلاء', readiness: 'الجاهزية', ready: 'جاهزة للتفعيل', activate: 'تفعيل', deactivate: 'تعطيل', disabled: 'يمكن تعديل الاسم والمنطقة الزمنية وتعريف التحويل والحملة مفعّلة. عطّل الحملة لتعديل بقية الإعدادات.', dependency: 'تفعيل مصدر خارجي أو مراسلة أو AI يبقي الحملة غير جاهزة حتى اكتمال الربط والتحقق.', status: 'الحالة', version: 'نسخة الإعداد', senderOverride: 'تجاوز رقم الإرسال للحملة', inheritedSender: 'وراثة الرقم الافتراضي للفرع', senderPending: 'إعداد الرقم لا يعني جاهزية الإرسال.', effectiveSender: 'الرقم الفعلي للرسائل الجديدة', policy: 'سياسة إرسال الحملة', inheritWindow: 'وراثة نافذة الفرع', starts: 'تبدأ', ends: 'تنتهي', maxAttempts: 'حد محاولات المتابعة الاستباقية (اختياري)', interval: 'الفاصل الأدنى بين المتابعات الاستباقية بالثواني (اختياري)', effectiveWindow: 'النافذة الفعلية', allDay: 'بلا تقييد زمني محلي', consent: 'موافقة العميل مطلوبة دائمًا', policyNote: 'تُفحص السياسة عند طلب الإرسال وقبل عمل العامل؛ إعدادها وحده لا يجعل اتصال المزوّد جاهزًا.' },
  fr: { back: 'Retour aux campagnes', title: 'Configuration', name: 'Nom', source: 'Source des prospects', routing: 'Attribution', conversion: 'Définition de conversion', none: 'Non définie', payment: 'Paiement confirmé', enrollment: 'Inscription confirmée', messaging: 'Activer les messages', ai: 'Activer l’assistant IA', save: 'Enregistrer', agents: 'Agents admissibles', add: 'Ajouter/mettre à jour', remove: 'Retirer', weight: 'Poids', capacity: 'Capacité de campagne (facultatif)', choose: 'Choisir', search: 'Chercher un agent', more: 'Plus d’agents', readiness: 'Préparation', ready: 'Prête à activer', activate: 'Activer', deactivate: 'Désactiver', disabled: 'Le nom, le fuseau horaire et la définition de conversion restent modifiables. Désactivez la campagne pour modifier le reste.', dependency: 'Les sources externes, la messagerie et l’IA empêchent l’activation tant que leur configuration n’est pas vérifiée.', status: 'État', version: 'Version', senderOverride: 'Expéditeur propre à la campagne', inheritedSender: 'Hériter du numéro de l’agence', senderPending: 'Le choix du numéro ne valide pas encore l’envoi.', effectiveSender: 'Expéditeur effectif des nouveaux messages', policy: 'Politique d’envoi de la campagne', inheritWindow: 'Hériter de la fenêtre de l’agence', starts: 'Début', ends: 'Fin', maxAttempts: 'Tentatives de suivi proactif maximales (facultatif)', interval: 'Intervalle minimal entre suivis proactifs en secondes (facultatif)', effectiveWindow: 'Fenêtre effective', allDay: 'Aucune restriction horaire locale', consent: 'Le consentement du client est toujours requis', policyNote: 'La politique est vérifiée à la demande et par le worker ; la connexion doit aussi être prête.' },
  en: { back: 'Back to campaigns', title: 'Campaign setup', name: 'Name', source: 'Lead source', routing: 'Routing', conversion: 'Conversion definition', none: 'Not defined', payment: 'Payment confirmed', enrollment: 'Enrollment confirmed', messaging: 'Enable customer messaging', ai: 'Enable AI assistant', save: 'Save settings', agents: 'Eligible agents', add: 'Add/update agent', remove: 'Remove', weight: 'Weight', capacity: 'Campaign capacity (optional)', choose: 'Choose', search: 'Search agents', more: 'More agents', readiness: 'Readiness', ready: 'Ready to activate', activate: 'Activate', deactivate: 'Deactivate', disabled: 'The name, time zone and conversion definition can be edited while active. Deactivate the campaign to edit the rest.', dependency: 'External sources, messaging, and AI block activation until their setup is verified.', status: 'Status', version: 'Configuration version', senderOverride: 'Campaign sender override', inheritedSender: 'Use branch default sender', senderPending: 'Selecting a sender does not verify sending.', effectiveSender: 'Effective sender for new messages', policy: 'Campaign sending policy', inheritWindow: 'Inherit branch window', starts: 'Starts', ends: 'Ends', maxAttempts: 'Maximum proactive follow-up attempts (optional)', interval: 'Minimum interval between proactive follow-ups in seconds (optional)', effectiveWindow: 'Effective window', allDay: 'No local time restriction', consent: 'Customer consent is always required', policyNote: 'The send request and worker check this policy; the provider connection must also be ready.' },
} as const;
const issueLabels: Record<string, Record<Locale, string>> = {
  BRANCH_INACTIVE: { ar: 'الفرع غير نشط', fr: 'Agence inactive', en: 'Branch inactive' },
  NO_ELIGIBLE_AGENTS_CONFIGURED: { ar: 'لا يوجد وكيل نشط مؤهل', fr: 'Aucun agent admissible actif', en: 'No active eligible agent' },
  PERFORMANCE_POLICY_REQUIRED: { ar: 'اعتمد سياسة التوزيع حسب الأداء', fr: 'Approuvez la politique de routage par performance', en: 'Approve the performance routing policy' },
  SOURCE_BINDING_NOT_READY: { ar: 'ربط المصدر الخارجي لم يكتمل', fr: 'Source externe non reliée', en: 'External source binding is not ready' },
  SOURCE_MAPPING_NOT_CONFIGURED: { ar:'انشر Mapping صالحة لكل ربط مصدر مفعّل',fr:'Publiez un mapping valide pour chaque liaison active',en:'Publish valid mapping for every active source binding' },
  MANUAL_INTAKE_FIELDS_NOT_READY:{en:'Make each creation field editable by the branch manager, or remove its creation requirement.',fr:'Rendez chaque champ obligatoire modifiable par le responsable ou retirez son obligation à la création.',ar:'اجعل كل حقل مطلوب عند الإنشاء قابلًا للتحرير للمدير أو أزل اشتراطه عند الإنشاء.'},
  IMPORT_INTAKE_FIELDS_NOT_READY:{en:'Make required fields available to the branch manager for column mapping, or remove the creation requirement.',fr:'Rendez les champs obligatoires accessibles au responsable pour le mappage ou retirez leur obligation à la création.',ar:'أتح الحقول المطلوبة لمدير الفرع لربط الأعمدة أو أزل اشتراطها عند الإنشاء.'},
  SOURCE_CREDENTIAL_UNAVAILABLE: { ar:'راجع بيانات اعتماد Source Connection',fr:'Vérifiez les secrets de la connexion source',en:'Check source connection credentials' },
  SOURCE_PAGE_CREDENTIAL_UNAVAILABLE: { ar:'أعد اكتشاف Page المخولة وبيانات اعتمادها',fr:'Redécouvrez la Page autorisée et ses secrets',en:'Rediscover the authorized Page and its credentials' },
  SOURCE_APP_ID_REQUIRED: { ar:'أدخل App ID في إعداد المصدر',fr:'Configurez App ID dans la source',en:'Configure App ID in source setup' },
  SOURCE_WEBHOOK_HANDSHAKE_REQUIRED: { ar:'أكمل Verify and Save للـWebhook لدى Meta',fr:'Terminez Verify and Save du Webhook chez Meta',en:'Complete Webhook Verify and Save at Meta' },
  SOURCE_PAGE_SUBSCRIPTION_REQUIRED: { ar:'اختبر أوأعد اشتراك Page للإعدادات الحالية',fr:'Testez ou réabonnez la Page avec la configuration actuelle',en:'Test or resubscribe the Page with current configuration' },
  MESSAGING_CONFIGURATION_NOT_READY: { ar: 'إعداد المراسلة والمرسل لم يكتمل', fr: 'Messagerie et expéditeur non prêts', en: 'Messaging and sender setup is not ready' },
  AI_CONFIGURATION_NOT_READY: { ar: 'مزود AI والمعرفة المنشورة غير جاهزين', fr: 'Fournisseur IA et connaissances publiées non prêts', en: 'AI provider and published knowledge are not ready' },
  TEST_PAYMENT_METHOD_NOT_READY:{ar:'يلزم إعداد وسيلة دفع اختبارية مصرّح بها للحملة',fr:'Configurez un mode de paiement de test autorisé pour la campagne',en:'An authorized test payment method is required'},
  LIVE_PAYMENT_METHOD_NOT_READY:{ar:'يلزم إعداد وسيلة دفع حية مصرّح بها للحملة',fr:'Configurez un mode de paiement réel autorisé pour la campagne',en:'An authorized live payment method is required'},
  PAYMENT_CURRENCY_NOT_OFFERED:{ar:'العملات المضبوطة لوسيلة الدفع غير متوافقة مع العملات التي يدعمها المزوّد حاليًا',fr:'Les devises configurées sont incompatibles avec celles actuellement prises en charge par le prestataire',en:'Configured payment currencies are incompatible with current provider options'},
  PAYMENT_CURRENCY_PROFILE_UNSUPPORTED:{ar:'لا تدعم آلية الدفع صيغة المبالغ لأي من العملات المضبوطة',fr:'Le paiement ne prend en charge le format de montant d’aucune des devises configurées',en:'Checkout cannot process amounts in any of the configured currencies'},
};

export function CampaignWorkspace({ id, locale, api, role,onBack, onChanged,initialStep,onRelatedSetup }: {
  id: string; locale: Locale; api: Api; role:string;onBack: () => void; onChanged: () => Promise<void>;
  initialStep?:CampaignSetupStep;onRelatedSetup:(page:'paymentSetup'|'automations'|'messagingSetup')=>void;
}) {
  const t = text[locale];
  const conversionText = {
    ar: { field: 'قيمة حقل في الحملة', choose: 'حقل التحويل', value: 'القيمة المطلوبة للتحويل', more: 'مزيد من حقول التحويل',
      unavailable: 'تعريف الحقل المحفوظ غير متاح في النطاق الحالي.', yes: 'نعم', no: 'لا' },
    en: { field: 'Campaign field value', choose: 'Conversion field', value: 'Conversion field value', more: 'More conversion fields',
      unavailable: 'The saved conversion field is unavailable in this scope.', yes: 'Yes', no: 'No' },
    fr: { field: 'Valeur d’un champ de campagne', choose: 'Champ de conversion', value: 'Valeur du champ de conversion',
      more: 'Autres champs de conversion', unavailable: 'Le champ de conversion enregistré est indisponible dans ce périmètre.', yes: 'Oui', no: 'Non' },
  }[locale];
  const [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState({ name: '', sourceKind: 'MANUAL', routingMethod: 'MANUAL', messagingEnabled: false, aiEnabled: false, conversion: '',
    paymentWorkflow:'NONE' as CampaignPaymentWorkflow,followUpTimezone:'' });
  const [step,setStep]=useState<CampaignSetupStep|null>(initialStep??null);
  const [conversionFieldId, setConversionFieldId] = useState('');
  const [conversionValue, setConversionValue] = useState<unknown>(null);
  const [conversionFields, setConversionFields] = useState<{items: FieldRow[]; nextAfter: string | null}>({items:[],nextAfter:null});
  const [agentId, setAgentId] = useState('');
  const [weight, setWeight] = useState(1);
  const [capacity, setCapacity] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [eligible, setEligible] = useState<User[]>([]);
  const [eligibleCursor, setEligibleCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [senderOverrideId, setSenderOverrideId] = useState('');
  const [senderOptions, setSenderOptions] = useState<{ id: string; display_name: string; connection_name: string;
    active: boolean; operator_enabled: boolean; connection_status: string }[]>([]);
  const [senderAfter, setSenderAfter] = useState<string | null>(null);
  const [effectiveSender, setEffectiveSender] = useState<{ senderId: string | null; reason: string } | null>(null);
  const [policy, setPolicy] = useState<MessagingPolicy | null>(null);
  const [policyWindow, setPolicyWindow] = useState<SendingWindow>(null);
  const [maxAttempts, setMaxAttempts] = useState('');
  const [minInterval, setMinInterval] = useState('');
  async function load() {
    const [result, effective, currentPolicy] = await Promise.all([
      api<Detail>(`/api/campaigns/${id}`),
      api<{ senderId: string | null; reason: string }>(`/api/messaging/campaigns/${id}/effective-sender`),
      api<MessagingPolicy>(`/api/messaging/campaigns/${id}/policy`),
    ]);
    setDetail(result);
    setEffectiveSender(effective);
    setPolicy(currentPolicy); setPolicyWindow(currentPolicy.sendingWindow);
    setMaxAttempts(currentPolicy.maxAttempts?.toString() ?? '');
    setMinInterval(currentPolicy.minIntervalSeconds?.toString() ?? '');
    const c = result.campaign;
    setForm({ name: c.name, sourceKind: c.source_kind, routingMethod: c.routing_method,
      messagingEnabled: Boolean(c.messaging_config.enabled), aiEnabled: Boolean(c.ai_config.enabled), conversion: c.conversion_config.type ?? '',
      paymentWorkflow:c.payment_workflow,followUpTimezone:c.follow_up_timezone??'' });
    setConversionFieldId(c.conversion_config.fieldId ?? '');
    setConversionValue(c.conversion_config.value ?? null);
    setSenderOverrideId(c.sender_override_id ?? '');
  }
  useEffect(() => { void load().catch((failure) => setError(String(failure))); }, [id]);
  useEffect(() => {
    if (form.conversion !== 'FIELD_VALUE') return;
    let current = true;
    setConversionFields({items:[],nextAfter:null});
    void api<typeof conversionFields>(`/api/campaigns/${id}/conversion-fields`)
      .then(result => { if (current) setConversionFields(result); })
      .catch(failure => { if (current) setError(String(failure)); });
    return () => { current = false; };
  }, [id, form.conversion]);
  async function loadSenders(branchId: string, after?: string) {
    const result = await api<{ items: typeof senderOptions; nextAfter: string | null }>(
      `/api/messaging/branches/${branchId}/senders${after ? '?after=' + encodeURIComponent(after) : ''}`);
    setSenderOptions((current) => after ? [...current, ...result.items] : result.items);
    setSenderAfter(result.nextAfter);
  }
  useEffect(() => { if (detail?.campaign.branch_id) void loadSenders(detail.campaign.branch_id)
    .catch((failure) => setError(String(failure))); }, [detail?.campaign.branch_id]);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => { void api<{ items: User[]; nextCursor: string | null }>(
      `/api/campaigns/${id}/eligible-agents?q=${encodeURIComponent(agentSearch)}`)
      .then((result) => { if (!cancelled) { setEligible(result.items); setEligibleCursor(result.nextCursor); } })
      .catch((failure) => { if (!cancelled) setError(String(failure)); }); }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [id, agentSearch]);
  async function mutate(path: string, method: 'POST'|'PUT'|'PATCH'|'DELETE', body?: object) {
    setBusy(true); setError('');
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      await load(); await onChanged();
    } catch (failure) {
      setError(String(failure));
      if(path===`/api/campaigns/${id}/activate`)await reloadReadiness().catch(()=>{});
    } finally { setBusy(false); }
  }
  if (!detail) return <section className="panel"><button className="link" onClick={onBack}>{t.back}</button>{error && <p role="alert" className="error">{error}</p>}</section>;
  const campaign = detail.campaign;
  const editable = campaign.status !== 'ACTIVE';
  const conversionOptions = detail.conversionField && !conversionFields.items.some(item => item.id === detail.conversionField?.id)
    ? [detail.conversionField, ...conversionFields.items] : conversionFields.items;
  const conversionField = conversionOptions.find(item => item.id === conversionFieldId);
  const keepUnavailable = form.conversion === 'FIELD_VALUE' && !conversionFieldId && campaign.conversion_config.unavailable;
  const missingConversion = form.conversion === 'FIELD_VALUE' && !keepUnavailable && (!conversionField || conversionValue == null);
  const guide=campaignGuideLabels[locale];
  const hasBlocker=(pattern:RegExp)=>detail.issues.some(issue=>pattern.test(issue));
  const stepState=(needed:boolean,blocked=false)=>needed ? blocked ? 'incomplete' as const : 'ready' as const : 'optional' as const;
  const steps={basics:stepState(true,hasBlocker(/^BRANCH_/)),fields:stepState(detail.setup.fields),
    source:stepState(['META','GENERIC_SOURCE'].includes(campaign.source_kind),hasBlocker(/^SOURCE_/)),
    routing:stepState(campaign.routing_method!=='MANUAL',hasBlocker(/^(NO_ELIGIBLE_AGENTS|PERFORMANCE_)/)),
    messaging:stepState(Boolean(campaign.messaging_config.enabled),hasBlocker(/^MESSAGING_/)),
    assistant:stepState(Boolean(campaign.ai_config.enabled),hasBlocker(/^AI_/)),
    payment:stepState(campaign.payment_workflow!=='NONE',hasBlocker(/PAYMENT_METHOD_NOT_READY$/)),
    automation:stepState(detail.setup.automation),review:stepState(true,detail.issues.length>0)};
  const show=(candidate:CampaignSetupStep)=>step===null || step===candidate;
  async function reloadReadiness() {
    const { issues,version } = await api<{ issues: string[];version:number }>(`/api/campaigns/${id}/readiness`);
    setDetail(current => current?.campaign.id===id && current.campaign.version===version ? { ...current, issues } : current);
  }
  return <div className="campaign-workspace"><button className="link" onClick={onBack}>{t.back}</button><h2>{t.title}: {campaign.name}</h2>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="secondary" type="button" onClick={()=>setStep(step===null?'basics':null)}>{step===null?guide.guide:guide.all}</button>
    <div className="campaign-studio" data-guided={step!==null}>
    {step && <CampaignSetupGuide locale={locale} current={step} state={steps} onStep={next=>{
      setStep(next);
      if(next==='payment' || next==='review')void reloadReadiness().catch(failure=>setError(String(failure)));
    }}/>}
    <div className="campaign-stage-content">
    {['META','GENERIC_SOURCE'].includes(campaign.source_kind)&&<CampaignWaitingRequests key={'waiting-'+id} campaignId={id}
      active={campaign.status==='ACTIVE'} locale={locale} api={api} onContinued={()=>void onChanged()}/>}
    {show('basics')&&<section className="panel"><p>{t.status}: <strong>{leadLabel(campaign.status,locale)}</strong> · {t.version}: {campaign.version}</p>
      <form className="campaign-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/campaigns/${id}`, 'PATCH', {
        version: campaign.version, name: form.name, sourceKind: form.sourceKind, routingMethod: form.routingMethod,
        messagingEnabled: form.messagingEnabled, aiEnabled: form.aiEnabled,paymentWorkflow:form.paymentWorkflow,
          followUpTimezone:form.followUpTimezone.trim()||null,
        conversion: keepUnavailable ? undefined : form.conversion === 'FIELD_VALUE' ?
          { type: form.conversion, fieldId: conversionFieldId, value: conversionValue } :
          form.conversion ? { type: form.conversion } : null,
      }); }}>
        <label>{t.name}<input required maxLength={200} disabled={busy} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>{{en:'Follow-up time zone',fr:'Fuseau horaire des suivis',ar:'المنطقة الزمنية للمتابعات'}[locale]}
          <input disabled={busy} maxLength={100} placeholder="Europe/Paris" value={form.followUpTimezone}
            onChange={event=>setForm({...form,followUpTimezone:event.target.value})}/>
          <small>{{en:'Leave blank to use the branch time zone.',fr:'Laissez vide pour utiliser le fuseau de l’agence.',ar:'اتركه فارغًا لاستخدام منطقة الفرع.'}[locale]}</small>
        </label>
        <label>{t.source}<select disabled={!editable || busy} value={form.sourceKind} onChange={(e) => setForm({ ...form, sourceKind: e.target.value })}>
          {[...new Set([form.sourceKind, 'MANUAL','META','GENERIC_SOURCE','IMPORT_CSV','IMPORT_EXCEL','IMPORT_GOOGLE_SHEETS'])].map((item) => <option key={item} value={item}>{stateText(item,locale)}</option>)}</select></label>
        <label>{t.routing}<select disabled={!editable || busy} value={form.routingMethod} onChange={(e) => setForm({ ...form, routingMethod: e.target.value })}>
          {['MANUAL','ROUND_ROBIN','WEIGHTED','PERFORMANCE'].map((item) => <option key={item} value={item}>{routingLabel(item,locale)}</option>)}</select></label>
        <label>{t.conversion}<select disabled={busy} value={form.conversion} onChange={(e) => setForm({ ...form, conversion: e.target.value })}>
          <option value="">{t.none}</option><option value="PAYMENT_CONFIRMED">{t.payment}</option><option value="ENROLLMENT_CONFIRMED">{t.enrollment}</option>
          <option value="FIELD_VALUE">{conversionText.field}</option></select></label>
        {form.conversion === 'FIELD_VALUE' && <fieldset disabled={busy}>
          <label>{conversionText.choose}<select value={conversionFieldId} onChange={event => {
            setConversionFieldId(event.target.value); setConversionValue(null);
          }}><option value="">{t.choose}</option>{conversionOptions.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
          {keepUnavailable && <p role="status">{conversionText.unavailable}</p>}
          {conversionField && <label>{conversionText.value}<FieldInput field={conversionField} value={conversionValue} onChange={setConversionValue}
            ariaLabel={conversionText.value} booleanLabels={conversionText} /></label>}
          {conversionFields.nextAfter && <button type="button" onClick={() => {
            const after = conversionFields.nextAfter!;
            void api<typeof conversionFields>(`/api/campaigns/${id}/conversion-fields?after=${after}`)
              .then(result => setConversionFields(current => current.nextAfter === after
                ? { items: [...current.items, ...result.items], nextAfter: result.nextAfter } : current))
              .catch(failure => setError(String(failure)));
          }}>{conversionText.more}</button>}
        </fieldset>}
        <label className="check-row"><input type="checkbox" disabled={!editable || busy} checked={form.messagingEnabled} onChange={(e) => setForm({ ...form, messagingEnabled: e.target.checked })} />{t.messaging}</label>
        <label className="check-row"><input type="checkbox" disabled={!editable || busy} checked={form.aiEnabled} onChange={(e) => setForm({ ...form, aiEnabled: e.target.checked })} />{t.ai}</label>
        <label>{guide.workflow}<select aria-label={guide.workflow} disabled={!editable || busy} value={form.paymentWorkflow}
          onChange={event=>setForm({...form,paymentWorkflow:event.target.value as CampaignPaymentWorkflow})}>
          {Object.entries(guide.modes).map(([mode,label])=><option key={mode} value={mode}>{label}</option>)}
        </select></label>
        <button disabled={busy || missingConversion}>{t.save}</button>
      </form><p>{editable ? t.dependency : t.disabled}</p>
    </section>}
    {step==='fields'&&<FieldWorkspace key={id} role={role} campaigns={[campaign]} initialCampaignId={id} locale={locale} api={api}
      onBindingChanged={async()=>{const result=await api<Detail>(`/api/campaigns/${id}`);setDetail(current=>current && {...current,setup:result.setup,issues:result.issues});}} />}
    {show('routing')&&(campaign.routing_method==='PERFORMANCE'||form.routingMethod==='PERFORMANCE')&&
      <CampaignPerformanceRouting key={'performance-routing-'+id} campaignId={id} locale={locale} api={api}
        editable={editable} onSaved={reloadReadiness}/>}
    {show('messaging')&&<section className="panel"><h3>{t.senderOverride}</h3>
      <label>{t.senderOverride}<select disabled={!editable || busy} value={senderOverrideId}
        onChange={(event) => setSenderOverrideId(event.target.value)}><option value="">{t.inheritedSender}</option>
        {senderOptions.map((sender) => <option key={sender.id} value={sender.id}
          disabled={!sender.active || !sender.operator_enabled || sender.connection_status === 'DISABLED'}>
          {sender.display_name} · {sender.connection_name}</option>)}</select></label>
      {senderAfter && <button className="secondary" onClick={() => void loadSenders(campaign.branch_id, senderAfter).catch((failure) => setError(String(failure)))}>{t.more}</button>}
      <button disabled={!editable || busy} onClick={() => void mutate(`/api/messaging/campaigns/${id}/sender-override`,
        'PUT', { version: campaign.version, senderId: senderOverrideId || null })}>{t.save}</button>
      <p data-sender-diagnostic={effectiveSender?.reason}>{t.effectiveSender}: {effectiveSender?.senderId ??
        (effectiveSender?.reason ? senderReadinessMessage(locale,effectiveSender.reason) : '—')}</p><p>{t.senderPending}</p>
    </section>}
    {show('messaging')&&<CampaignTemplates campaignId={id} senderId={effectiveSender?.senderId ?? null} locale={locale} api={api} role={role} onSetup={()=>onRelatedSetup('messagingSetup')} />}
    {show('assistant')&&<><CampaignKnowledge key={id} campaignId={id} locale={locale} api={api} />
    <CampaignQualification key={'qualification-'+id} campaignId={id} locale={locale} api={api} />
    <CampaignAIFollowupPolicy key={'ai-followup-'+id} campaignId={id} locale={locale} api={api} />
    <CampaignAIInitialMessage key={'ai-followup-message-'+id} campaignId={id} locale={locale} api={api} purpose="followup"/>
    <CampaignAIBehaviorPolicy key={'ai-behavior-'+id} campaignId={id} branchId={campaign.branch_id} locale={locale} api={api} />
    <CampaignAIInitialMessage key={'ai-initial-'+id} campaignId={id} locale={locale} api={api}/>
    <CampaignAIConfiguration key={'ai-config-'+id} campaignId={id} branchId={campaign.branch_id} locale={locale} api={api} />
    <CampaignAITools key={'ai-tools-'+id} campaignId={id} branchId={campaign.branch_id} locale={locale} api={api} />
    <CampaignAISimulation key={'ai-simulation-'+id} campaignId={id} locale={locale} api={api} />
    <CampaignAIRuntime key={'ai-runtime-'+id} campaignId={id} locale={locale} api={api} /></>}
    {show('source')&&['META','GENERIC_SOURCE'].includes(campaign.source_kind) && <CampaignSources key={id+campaign.source_kind} campaignId={id}
      locale={locale} api={api} webhook={campaign.source_kind==='GENERIC_SOURCE'} onReadinessChanged={reloadReadiness}/>}
    {show('messaging')&&policy && <section className="panel"><h3>{t.policy}</h3>
      <label className="check-row"><input type="checkbox" checked={policyWindow === null} disabled={busy}
        onChange={(event) => setPolicyWindow(event.target.checked ? null : { start: '09:00', end: '18:00' })} />{t.inheritWindow}</label>
      {policyWindow && <div className="actions">
        <label>{t.starts}<input type="time" required disabled={busy} value={policyWindow.start}
          onChange={(event) => setPolicyWindow({ ...policyWindow, start: event.target.value })} /></label>
        <label>{t.ends}<input type="time" required disabled={busy} value={policyWindow.end}
          onChange={(event) => setPolicyWindow({ ...policyWindow, end: event.target.value })} /></label>
      </div>}
      <label>{t.maxAttempts}<input type="number" min={1} max={2147483647} disabled={busy} value={maxAttempts}
        onChange={(event) => setMaxAttempts(event.target.value)} /></label>
      <label>{t.interval}<input type="number" min={1} max={2147483647} disabled={busy} value={minInterval}
        onChange={(event) => setMinInterval(event.target.value)} /></label>
      <button disabled={busy || Boolean(policyWindow && (!policyWindow.start || !policyWindow.end || policyWindow.start === policyWindow.end))}
        onClick={() => void mutate(`/api/messaging/campaigns/${id}/policy`, 'PUT', {
          version: policy.version, sendingWindow: policyWindow,
          maxAttempts: maxAttempts === '' ? null : Number(maxAttempts),
          minIntervalSeconds: minInterval === '' ? null : Number(minInterval),
        })}>{t.save}</button>
      <p>{t.effectiveWindow}: {policy.effectiveSendingWindow
        ? `${policy.effectiveSendingWindow.start}–${policy.effectiveSendingWindow.end}` : t.allDay} ({{ar:"المتابعات",en:"Follow-ups",fr:"Relances"}[locale]} · {policy.timezone} / {{ar:"بقية الرسائل",en:"Other messages",fr:"Autres messages"}[locale]} · {policy.branchTimezone})</p>
      <p>{t.consent}. {t.policyNote}</p>
    </section>}
    {show('routing')&&<section className="panel"><h3>{t.agents}</h3>
      <div className="table-scroll"><table><thead><tr><th>{t.name}</th><th>{t.weight}</th><th>{t.capacity}</th><th>{t.status}</th><th></th></tr></thead><tbody>
        {detail.agents.map((agent) => <tr key={agent.agent_id}><td>{agent.name}</td><td>{agent.weight}</td><td>{agent.capacity_override ?? '—'}</td>
          <td>{stateText(agent.active && agent.account_active ? 'ACTIVE' : 'INACTIVE',locale)}</td><td><button className="link" disabled={!agent.active || busy}
            onClick={() => void mutate(`/api/campaigns/${id}/agents/${agent.agent_id}`, 'DELETE')}>{t.remove}</button></td></tr>)}</tbody></table></div>
      <form className="campaign-form" onSubmit={(event) => { event.preventDefault(); void mutate(`/api/campaigns/${id}/agents`, 'PUT',
        { agentId, weight, capacityOverride: capacity === '' ? null : Number(capacity) }); }}>
        <label>{t.search}<input value={agentSearch} onChange={(e) => { setAgentSearch(e.target.value); setAgentId(''); }} /></label>
        <label>{t.agents}<select required value={agentId} onChange={(e) => setAgentId(e.target.value)}><option value="">{t.choose}</option>
          {eligible.map((user) =>
            <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
        <label>{t.weight}<input type="number" min={1} max={1000} value={weight} onChange={(e) => setWeight(Number(e.target.value))} /></label>
        <label>{t.capacity}<input type="number" min={0} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></label>
        <button disabled={!agentId || busy}>{t.add}</button>
      </form>
      {eligibleCursor && <button className="secondary" disabled={busy} onClick={() => {
        void api<{ items: User[]; nextCursor: string | null }>(
          `/api/campaigns/${id}/eligible-agents?q=${encodeURIComponent(agentSearch)}&after=${encodeURIComponent(eligibleCursor)}`)
          .then((result) => { setEligible((current) => [...current, ...result.items]); setEligibleCursor(result.nextCursor); })
          .catch((failure) => setError(String(failure)));
      }}>{t.more}</button>}
    </section>}
    {step==='payment'&&<section className="panel" data-campaign-payment-readiness><p>{guide.modes[campaign.payment_workflow]}</p>
      {detail.issues.filter(issue=>/PAYMENT_METHOD_NOT_READY$|^PAYMENT_CURRENCY_/.test(issue)).map(issue=><p key={issue}>{issueLabels[issue]?.[locale]}</p>)}
      <button type="button" onClick={()=>onRelatedSetup('paymentSetup')}>{guide.paySetup}</button></section>}
    {step==='automation'&&<section className="panel"><button type="button" onClick={()=>onRelatedSetup('automations')}>{guide.automationSetup}</button></section>}
    {show('review')&&<section className="panel"><h3>{t.readiness}</h3>
      {detail.issues.length ? <ul>{detail.issues.map((issue) => <li key={issue}>{issueLabels[issue]?.[locale] ?? codeText(issue,locale)}</li>)}</ul> :
        <p>{campaign.status==='ACTIVE' ? locale==='ar' ? 'إعدادات الحملة المفعلة جاهزة' : locale==='fr' ? 'Configuration prête pour la campagne active' : 'Active campaign setup is ready' : t.ready}</p>}
      {!detail.intakeFields[role==='SUPER_ADMIN'?'importSuperAdmin':'importManager'] && <p>{{en:'Required fields cannot be mapped in imports for your role. Review field visibility and input type.',fr:'Votre rôle ne peut pas mapper les champs requis à l’import. Vérifiez leur visibilité et leur type.',ar:'لا يمكن ربط الحقول المطلوبة في الاستيراد بدورك الحالي. راجع ظهور الحقول ونوعها.'}[locale]}</p>}
      <div className="actions">{campaign.status !== 'ACTIVE' && <button disabled={busy || detail.issues.length > 0}
        onClick={() => void mutate(`/api/campaigns/${id}/activate`, 'POST')}>{t.activate}</button>}
        {campaign.status === 'ACTIVE' && <button className="secondary" disabled={busy}
          onClick={() => void mutate(`/api/campaigns/${id}/deactivate`, 'POST')}>{t.deactivate}</button>}</div>
      {campaign.status === 'ACTIVE' && <p>{{ar:'التعطيل يوقف إنشاء عملاء محتملين جدد وكل تواصل آلي. يستمر الموظفون في الرد على العملاء الحاليين، وتُحفظ الطلبات الجديدة للمراجعة.',
        en:'Deactivating stops new leads and all automated contact. Staff keep answering current customers, and new requests are kept for review.',
        fr:'La désactivation arrête les nouveaux prospects et tout contact automatisé. L’équipe continue de répondre aux clients actuels, et les nouvelles demandes sont conservées pour vérification.'}[locale]}</p>}
    </section>}
    </div>
    </div>
  </div>;
}
