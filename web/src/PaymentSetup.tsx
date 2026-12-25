import { stateText } from './state-text.js';
import { codeText } from './error-text.js';
import { useEffect,useRef,useState } from 'react';
import { PaymentMethods } from './PaymentMethods.js';
import { BankTransferSetup } from './BankTransfers.js';
import { PaymentEligibility,EligibilityDetails,type Eligibility } from './PaymentEligibility.js';
import { PaymentWebhooks } from './PaymentWebhooks.js';
import { PaymentNotifications } from './PaymentNotifications.js';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Locale='ar'|'en'|'fr';
type Connection={ id:string;name:string;provider:string;branch_id:string|null;config:{ mode:'TEST'|'LIVE';expectedMerchantId?:string };version:number;status:string;
  last_error_code:string|null;last_success_at:string|null;last_failure_at:string|null;secret_configured:boolean;
  capabilities:{ authenticationVerified?:boolean;authentication?:Authentication;authenticationVersion?:number;authenticationAt?:string;merchantOffers?:MerchantOffers;merchantOffersVersion?:number;merchantOffersAt?:string;paymentEligibility?:Eligibility;paymentEligibilityVersion?:number;paymentOptions?:ProviderOptions;paymentOptionsVersion?:number;paymentOptionsAt?:string } };
type Authentication={ schemaVersion:1;profile:'ALMA_ME_V1';accountRef:string;mode:'TEST'|'LIVE' };
type MerchantOffers={ schemaVersion:1;profile:'ALMA_FEE_PLANS_V1';accountRef:string;mode:'TEST'|'LIVE';plans:{ installments:number;deferredMonths:number;deferredDays:number;allowed:boolean;minMinor:string;maxMinor:string }[] };
type ProviderOptions={ accountRef:string;country:string;defaultCurrency:string;currencies:string[];paymentMethods:string[];chargesEnabled:boolean;cardPayments:string };
type Probe={ id:string;connection_version:number;state:string;error_code:string|null;created_at:string;finished_at:string|null;purpose:string;options_snapshot:ProviderOptions|null;authentication_snapshot:Authentication|null;offers_snapshot:MerchantOffers|null;eligibility_snapshot:Eligibility|null };
type BeneficiaryConfiguration={ id:string;connection_version:number;mode:string;expected_merchant_id:string|null;actor_role:string;created_at:string };
const beneficiaryLabels={
  ar:{ merchant:'PayPal Merchant ID المتوقع',guide:'انسخ PayPal Merchant ID من Account Settings → Business information للحساب Business المقصود. في TEST استخدم حساب Sandbox Business المرتبط بالتطبيق. يمكن تركه فارغًا لإعداد Authentication فقط.',
    note:'هذا إعداد للمستفيد المتوقع، وليس هوية مفحوصة أو تأكيد دفع. OAuth لا يثبت المستفيد أو صلاحيات capture أو العملات المقبولة. تغيير الإعداد يُلزم إعادة الفحوص؛ طلبات الدفع التاريخية ستحتفظ بالمستفيد الأصلي.',
    history:'تاريخ إعداد مستفيد PayPal',refresh:'تحديث تاريخ المستفيد',more:'المزيد من تاريخ المستفيد',empty:'لا تاريخ إعداد مسجل بعد.',missing:'لم يُحدد مستفيد',configured:'إعداد فقط — لم يُثبت لدى المزود',help:'تعليمات Merchant ID' },
  en:{ merchant:'Expected PayPal Merchant ID',guide:'Copy PayPal Merchant ID from Account Settings → Business information for the intended Business account. In TEST use the Sandbox Business account associated with the app. Leave empty for authentication setup only.',
    note:'This configures the expected beneficiary; it is not verified identity or payment confirmation. OAuth does not prove payee, capture capability or accepted currencies. Changes require new checks; historical payment requests will retain the original payee.',
    history:'PayPal beneficiary configuration history',refresh:'Refresh beneficiary history',more:'More beneficiary history',empty:'No recorded configuration history yet.',missing:'No beneficiary configured',configured:'Configured expectation — not provider verified',help:'Merchant ID instructions' },
  fr:{ merchant:'PayPal Merchant ID attendu',guide:'Copiez PayPal Merchant ID dans Account Settings → Business information du compte Business prévu. En TEST, utilisez le compte Sandbox Business associé à l’application. Laissez vide pour configurer seulement l’authentification.',
    note:'Ce choix configure le bénéficiaire attendu ; il ne vérifie ni identité ni paiement. OAuth ne prouve pas le bénéficiaire, les droits de capture ou les devises acceptées. Toute modification exige de nouveaux contrôles ; les demandes historiques conserveront le bénéficiaire initial.',
    history:'Historique du bénéficiaire PayPal',refresh:'Actualiser l’historique du bénéficiaire',more:'Suite de l’historique du bénéficiaire',empty:'Aucun historique enregistré.',missing:'Aucun bénéficiaire configuré',configured:'Bénéficiaire configuré — non vérifié par le fournisseur',help:'Instructions Merchant ID' },
};
const paypalLabels={
  ar:{ guide:'أنشئ REST App لحساب Business في PayPal Developer Dashboard → Apps & Credentials. اختر Sandbox للتطوير أوLive المقصودة، ثم انسخ Client ID وClient Secret للبيئة نفسها. استخدم حساب Sandbox مخصصًا للاختبارات.',
    clientId:'PayPal Client ID',clientSecret:'PayPal Client Secret',note:'اختبار OAuth يثبت Authentication للتطبيق فقط، ولا يثبت حساب المستفيد أوإتمام capture. يلزم إعداد حساب المستفيد وWebhook والتحقق المالي قبل إصدار الروابط؛ صفحة النجاح أوادعاء العميل لا يؤكدان الدفع.' },
  en:{ guide:'Create a REST App for a PayPal Business account in Developer Dashboard → Apps & Credentials. Select Sandbox for development or the intended Live environment, then copy the matching Client ID and Client Secret. Use a dedicated sandbox account for testing.',
    clientId:'PayPal Client ID',clientSecret:'PayPal Client Secret',note:'The OAuth test verifies app authentication only, not payee identity or completed capture. Payee and webhook verification are required before issuing links; a success page or customer claim never confirms payment.' },
  fr:{ guide:'Créez une REST App pour un compte PayPal Business dans Developer Dashboard → Apps & Credentials. Choisissez Sandbox pour le développement ouLive prévue, puis copiez Client ID et Client Secret correspondants. Utilisez un compte sandbox dédié aux tests.',
    clientId:'PayPal Client ID',clientSecret:'PayPal Client Secret',note:'Le test OAuth vérifie seulement l’authentification de l’application, pas le bénéficiaire ni le capture confirmé. Bénéficiaire et webhook doivent être vérifiés avant émission ; page de succès oudéclaration client ne confirment pas le paiement.' },
};
const almaLabels={
  ar:{ guide:'أنشئ حساب Alma المخصص وأكمل تفعيله لدى المزود. من Dashboard → Paramètres → Configuration d’API انسخ مفتاح Sandbox للاختبار أوLive المقصودة واختر البيئة المطابقة. إعدادات Sandbox وLive مستقلة.',
    note:'هذا الفحص يقرأ هوية Merchant للمفتاح فقط. لا يثبت أهلية عرض الدفع أوإنشاء Checkout أوIPN أوcapture أوإتمام الدفع. تُحفظ الهوية مع نسخة الإعداد؛ لا تُعرض بيانات الحساب الخاصة. نجاح الصفحة أوادعاء العميل ليس إثبات دفع.',
    merchant:'هوية Alma المفحوصة',at:'وقت فحص هوية Alma',key:'مفتاح Alma API',help:'إعداد Alma API' },
  en:{ guide:'Create the intended Alma merchant account and complete provider activation. In Dashboard → Paramètres → Configuration d’API copy the Sandbox test key or intended Live key and select the matching environment. Sandbox and Live settings are independent.',
    note:'This read-only probe identifies the merchant authenticated by the key. It does not prove payment eligibility, Checkout, IPN, capture or paid money. Identity is retained with its configuration version; private account data is omitted. A success page or customer claim is not payment proof.',
    merchant:'Verified Alma identity',at:'Alma identity checked at',key:'Alma API key',help:'Alma API setup' },
  fr:{ guide:'Créez le compte marchand Alma prévu et terminez son activation. Dans Dashboard → Paramètres → Configuration d’API, copiez la clé de test Sandbox ouLive prévue, puis choisissez l’environnement correspondant. Les configurations Sandbox et Live sont indépendantes.',
    note:'Ce contrôle en lecture seule identifie le marchand authentifié par la clé. Il ne prouve ni éligibilité, ni Checkout, IPN, capture oupaiement. L’identité conserve sa version de configuration ; les données privées sont omises. Page de succès ou déclaration client ne prouvent pas le paiement.',
    merchant:'Identité Alma vérifiée',at:'Identité Alma contrôlée le',key:'Clé API Alma',help:'Configuration API Alma' },
};
const offerLabels={
  ar:{ inspect:'فحص عروض Alma',title:'عروض Alma للحساب',guide:'قراءة خيارات الحساب فقط؛ السماح بالخطة وحدودها لا يثبتان أهلية هذا العميل أوالدفع. لم يُحدد عدد أقساط افتراضي. العملات المقبولة لم تُثبت بهذا الفحص.',
    installments:'عدد الأقساط',months:'تأجيل بالشهور',days:'تأجيل بالأيام',allowed:'السماح لدى المزود',min:'أقل مبلغ شراء (سنت)',max:'أقصى مبلغ شراء (سنت)',yes:'مسموحة',no:'غير مسموحة',empty:'لا عروض أعادها المزود.',history:'عروض تاريخية',at:'وقت فحص العروض' },
  en:{ inspect:'Inspect Alma offers',title:'Alma merchant offers',guide:'Read-only merchant options. An allowed plan and its limits do not establish customer eligibility or paid money. No default installment count is selected. This inspection does not verify accepted currencies.',
    installments:'Installments',months:'Deferred months',days:'Deferred days',allowed:'Provider allowance',min:'Minimum purchase (cents)',max:'Maximum purchase (cents)',yes:'Allowed',no:'Not allowed',empty:'The provider returned no offers.',history:'Historical offers',at:'Offers checked at' },
  fr:{ inspect:'Inspecter les offres Alma',title:'Offres du marchand Alma',guide:'Options du marchand en lecture seule. Plan autorisé et limites ne prouvent ni éligibilité du client ni paiement. Aucun nombre d’échéances par défaut n’est choisi. Ce contrôle ne valide pas les devises acceptées.',
    installments:'Échéances',months:'Mois différés',days:'Jours différés',allowed:'Autorisation fournisseur',min:'Achat minimum (centimes)',max:'Achat maximum (centimes)',yes:'Autorisé',no:'Non autorisé',empty:'Le fournisseur n’a renvoyé aucune offre.',history:'Offres historiques',at:'Offres contrôlées le' },
};
const labels={
  ar:{ title:'اتصالات الدفع',guide:'أنشئ حسابًا أو Sandbox لدى Stripe. من API keys أنشئ Restricted Key بصلاحية قراءة Balance لاختبار الاتصال، واختر TEST أو LIVE المطابقة. استخدم مفاتيح اختبار مخصصة أثناء التطوير.',
    note:'هذا الفحص يثبت Authentication فقط. يلزم فحص خيارات الحساب وWebhook قبل إصدار الروابط. تحتاج Checkout Sessions لصلاحيات create/read وAccount read. يؤكد Worker الدفع بعد التحقق من إيصال وجلسة المزود؛ Customer claim أوsuccess page لا تؤكد الدفع.',
    name:'اسم اتصال الدفع',scope:'فرع اتصال الدفع',org:'المؤسسة',provider:'مزود الدفع',mode:'بيئة الدفع',key:'مفتاح API للدفع',save:'حفظ اتصال الدفع',add:'اتصال دفع جديد',edit:'تعديل اتصال الدفع',
    secret:'السر محفوظ ومشفّر؛ لا يعاد عرضه. اترك حقل المفتاح فارغًا للاحتفاظ به، أو أدخل مفتاحًا بديلًا لتدويره.',
    test:'اختبار Authentication',disable:'تعطيل اتصال الدفع',reconnect:'إعادة ربط اتصال الدفع',reason:'سبب تغيير اتصال الدفع',refresh:'تحديث اتصالات الدفع',more:'المزيد من اتصالات الدفع',history:'تاريخ اختبارات الدفع',moreHistory:'المزيد من تاريخ الدفع',empty:'لا اتصالات دفع.',status:'الحالة',version:'نسخة الإعداد',success:'آخر نجاح',failure:'آخر فشل',pending:'الفحص لم يثبت جاهزية الدفع.',result:'نتيجة اختبار الدفع' },
  en:{ title:'Payment connections',guide:'Create a Stripe account or sandbox. In API keys create a restricted key with Balance read access for this probe, then select the matching TEST or LIVE mode. Use dedicated test keys during development.',
    note:'This probe verifies authentication only. Account options and webhook verification are required before issuing links. Checkout Sessions need create/read and Account read permissions. The worker confirms payment using a trusted receipt and provider session. Customer claims or success pages never confirm payment.',
    name:'Payment connection name',scope:'Payment connection branch',org:'Organization',provider:'Payment provider',mode:'Payment environment',key:'Payment API key',save:'Save payment connection',add:'New payment connection',edit:'Edit payment connection',
    secret:'Credentials are encrypted and never redisplayed. Leave the key empty to retain it or enter a replacement to rotate it.',
    test:'Test authentication',disable:'Disable payment connection',reconnect:'Reconnect payment connection',reason:'Payment connection change reason',refresh:'Refresh payment connections',more:'More payment connections',history:'Payment test history',moreHistory:'More payment history',empty:'No payment connections.',status:'Status',version:'Configuration version',success:'Last success',failure:'Last failure',pending:'Authentication does not establish payment readiness.',result:'Payment test result' },
  fr:{ title:'Connexions de paiement',guide:'Créez un compte Stripe ou un sandbox. Créez une clé restreinte avec lecture du solde pour ce test, puis choisissez TEST ou LIVE correspondant. Utilisez des clés de test dédiées en développement.',
    note:'Ce test vérifie uniquement l’authentification. Options du compte et webhook doivent être vérifiés avant émission. Checkout Sessions exige create/read et Account read. Le worker confirme avec un événement fiable et la session du fournisseur ; déclaration client ou page de succès ne suffisent pas.',
    name:'Nom de connexion de paiement',scope:'Agence de paiement',org:'Organisation',provider:'Fournisseur de paiement',mode:'Environnement de paiement',key:'Clé API de paiement',save:'Enregistrer la connexion',add:'Nouvelle connexion de paiement',edit:'Modifier la connexion',
    secret:'Identifiants chiffrés et jamais réaffichés. Laissez la clé vide pour la conserver ou saisissez une nouvelle clé pour la remplacer.',
    test:'Tester l’authentification',disable:'Désactiver la connexion',reconnect:'Reconnecter la connexion',reason:'Motif du changement',refresh:'Actualiser les connexions',more:'Autres connexions',history:'Historique des tests',moreHistory:'Suite de l’historique',empty:'Aucune connexion.',status:'État',version:'Version',success:'Dernier succès',failure:'Dernier échec',pending:'L’authentification ne valide pas le paiement.',result:'Résultat du test' },
};
const optionLabels={
  en:{ inspect:'Inspect payment options',title:'Provider payment options',country:'Account country',defaultCurrency:'Default currency',currencies:'Country payment currencies',methods:'Country payment methods',charges:'Charges enabled',card:'Card payments capability',at:'Options inspected at',yes:'Yes',no:'No',
    guide:'For this read-only inspection, the key also needs read access to your Account and Country Specs. Country options do not prove account activation, Checkout write permission, or webhook readiness.' },
  ar:{ inspect:'فحص خيارات الدفع',title:'خيارات الدفع لدى المزود',country:'بلد الحساب',defaultCurrency:'العملة الافتراضية',currencies:'عملات الدفع للبلد',methods:'طرق الدفع للبلد',charges:'قبول المدفوعات مفعّل',card:'صلاحية الدفع بالبطاقة',at:'وقت فحص الخيارات',yes:'نعم',no:'لا',
    guide:'يتطلب هذا الفحص للقراءة فقط صلاحية قراءة Account وCountry Specs للمفتاح أيضًا. خيارات البلد لا تثبت تفعيل الحساب أوصلاحية إنشاء Checkout أوجاهزية Webhook.' },
  fr:{ inspect:'Inspecter les options de paiement',title:'Options de paiement du fournisseur',country:'Pays du compte',defaultCurrency:'Devise par défaut',currencies:'Devises de paiement du pays',methods:'Moyens de paiement du pays',charges:'Paiements activés',card:'Capacité de paiement par carte',at:'Date de vérification des options',yes:'Oui',no:'Non',
    guide:'Ce contrôle en lecture seule nécessite aussi l’accès en lecture au compte et à Country Specs. Les options du pays ne prouvent ni l’activation du compte, ni les droits de création Checkout, ni la disponibilité du webhook.' },
};
export function PaymentSetup({ locale,role,branches,api,initialId,initialBankId }: { locale:Locale;role:'SUPER_ADMIN'|'MANAGER';branches:{ id:string;name:string }[];api:Api;initialId?:string;initialBankId?:string }) {
  const t=labels[locale];const ot=optionLabels[locale];const ft=offerLabels[locale];const [items,setItems]=useState<Connection[]>([]);const [cursor,setCursor]=useState<string|null>(null);
  const [selected,setSelected]=useState<Connection|null>(null);const selectedRef=useRef<string|null>(null);
  const [name,setName]=useState('');const [branchId,setBranchId]=useState('');const [mode,setMode]=useState<'TEST'|'LIVE'>('TEST');
  const [provider,setProvider]=useState<'STRIPE'|'PAYPAL'|'ALMA'>('STRIPE');const [clientId,setClientId]=useState('');const [clientSecret,setClientSecret]=useState('');const pt=paypalLabels[locale];const at=almaLabels[locale];
  const [expectedMerchantId,setExpectedMerchantId]=useState('');const bt=beneficiaryLabels[locale];const [editVersion,setEditVersion]=useState<number|null>(null);
  const [beneficiaries,setBeneficiaries]=useState<BeneficiaryConfiguration[]>([]);const [beneficiaryCursor,setBeneficiaryCursor]=useState<string|null>(null);
  const [key,setKey]=useState('');const [reason,setReason]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [notice,setNotice]=useState('');const [probes,setProbes]=useState<Probe[]>([]);const [probeCursor,setProbeCursor]=useState<string|null>(null);
  async function load(next?:string) { const page=await api<{ items:Connection[];nextCursor:string|null }>('/api/payments/connections'+(next ? '?cursor='+encodeURIComponent(next) : ''));
    setItems((prior)=>next ? [...prior,...page.items.filter((item)=>item.provider!=='BANK_TRANSFER')] : page.items.filter((item)=>item.provider!=='BANK_TRANSFER'));setCursor(page.nextCursor);
    const id=selectedRef.current;if(id) { const updated=page.items.find((item)=>item.id===id) ?? await api<Connection>('/api/payments/connections/'+id);
      if(selectedRef.current===id)setSelected(updated); } }
  useEffect(()=>{
    void load().then(async()=>{if(initialId)choose(await api<Connection>('/api/payments/connections/'+initialId));}).catch(e=>setError(String(e)));
  },[initialId]);
  async function history(id:string,next?:string) { const page=await api<{ items:Probe[];nextCursor:string|null }>(`/api/payments/connections/${id}/history`+(next ? '?cursor='+encodeURIComponent(next) : ''));
    if(selectedRef.current!==id)return;setProbes((prior)=>next ? [...prior,...page.items] : page.items);setProbeCursor(page.nextCursor); }
  async function beneficiaryHistory(id:string,next?:string) { const page=await api<{ items:BeneficiaryConfiguration[];nextCursor:string|null }>(`/api/payments/connections/${id}/beneficiary-history`+(next ? '?cursor='+encodeURIComponent(next) : ''));
    if(selectedRef.current!==id)return;setBeneficiaries((prior)=>next ? [...prior,...page.items] : page.items);setBeneficiaryCursor(page.nextCursor); }
  function choose(item:Connection|null) { selectedRef.current=item?.id ?? null;setSelected(item);setName(item?.name ?? '');setBranchId(item?.branch_id ?? '');setMode(item?.config.mode ?? 'TEST');
    setProvider(item?.provider==='PAYPAL' ? 'PAYPAL' : item?.provider==='ALMA' ? 'ALMA' : 'STRIPE');setClientId('');setClientSecret('');
    setExpectedMerchantId(item?.config.expectedMerchantId ?? '');setEditVersion(item?.version ?? null);setBeneficiaries([]);setBeneficiaryCursor(null);
    if(item?.provider==='PAYPAL')void beneficiaryHistory(item.id).catch((e)=>setError(String(e)));
    setKey('');setReason('');setNotice('');setError('');setProbes([]);setProbeCursor(null);if(item)void history(item.id).catch((e)=>setError(String(e))); }
  async function save() { setBusy(true);setError('');setNotice('');try {
    const input={ name,provider,config:{ mode,...(provider==='PAYPAL' && expectedMerchantId ? { expectedMerchantId } : {}) },...(role==='SUPER_ADMIN' ? { branchId:branchId || null } : {}),
      ...(provider!=='PAYPAL' ? key ? { credentials:{ apiKey:key } } : {} : clientId || clientSecret ? { credentials:{ clientId,clientSecret } } : {}),...(selected ? { version:editVersion } : {}) };
    const result=await api<{ id?:string;version:number;status:string }>('/api/payments/connections'+(selected ? '/'+selected.id : ''),{ method:selected ? 'PUT' : 'POST',body:JSON.stringify(input) });
    setKey('');setEditVersion(result.version);const id=selected?.id ?? result.id!;selectedRef.current=id;await load();await history(id);
    if(provider==='PAYPAL')await beneficiaryHistory(id);setNotice(result.status);
  } catch(e) { setError(String(e)); } finally { setKey('');setClientId('');setClientSecret('');setBusy(false); } }
  async function action(kind:'test'|'options'|'offers'|'disable'|'reconnect') { if(!selected)return;setBusy(true);setError('');setNotice('');const id=selected.id;
    try { const result=await api<{ state?:string;status?:string;errorCode?:string|null;version?:number }>(`/api/payments/connections/${id}/${kind==='options' || kind==='offers' ? 'test' : kind}`,{
      method:'POST',body:JSON.stringify({ version:selected.version,...(kind==='options' ? { inspectOptions:true } : kind==='offers' ? { inspectOffers:true } : kind==='test' ? {} : { reason }) }) });
      if(result.version!==undefined && editVersion===selected.version)setEditVersion(result.version);setNotice(result.state ?? result.status ?? ''); }
    catch(e) { setError(String(e)); } finally { await load().catch((e)=>setError(String(e)));await history(id).catch((e)=>setError(String(e)));setBusy(false); } }
  return <section className="payment-setup"><header className="panel setup-intro"><h2>{t.title}</h2><p>{provider==='STRIPE' ? t.guide : provider==='PAYPAL' ? pt.guide : at.guide}{' '}
    <a href={provider==='STRIPE' ? 'https://docs.stripe.com/keys' : provider==='PAYPAL' ? 'https://developer.paypal.com/api/rest/authentication/' : 'https://docs.almapay.com/reference/authentification'} target="_blank" rel="noopener noreferrer">{provider==='STRIPE' ? 'Stripe API keys' : provider==='PAYPAL' ? 'PayPal REST credentials' : at.help}</a></p><p className="setup-note" role="status">{provider==='STRIPE' ? t.note : provider==='PAYPAL' ? pt.note : at.note}</p></header>
    {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status">{t.result}: <bdi>{notice}</bdi></p>}
    <div className="actions"><button disabled={busy} className="secondary" onClick={()=>choose(null)}>{t.add}</button>
      <button disabled={busy} className="secondary" onClick={()=>void load().catch((e)=>setError(String(e)))}>{t.refresh}</button></div>
    <section className="panel"><h3>{selected ? t.edit : t.add}</h3><form className="campaign-form" onSubmit={(event)=>{ event.preventDefault();void save(); }}>
      <label>{t.name}<input aria-label={t.name} required maxLength={100} value={name} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setName(e.target.value)} /></label>
      <label>{t.provider}<select aria-label={t.provider} value={provider} disabled={busy || Boolean(selected)} onChange={(e)=>{ setProvider(e.target.value as typeof provider);setKey('');setClientId('');setClientSecret('');setExpectedMerchantId(''); }}>
        <option value="STRIPE">Stripe</option><option value="PAYPAL">PayPal</option><option value="ALMA">Alma</option></select></label>
      {role==='SUPER_ADMIN' && <label>{t.scope}<select aria-label={t.scope} value={branchId} disabled={busy || Boolean(selected)} onChange={(e)=>setBranchId(e.target.value)}>
        <option value="">{t.org}</option>{branches.map((b)=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      <label>{t.mode}<select aria-label={t.mode} value={mode} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setMode(e.target.value as 'TEST'|'LIVE')}>{(['TEST','LIVE'] as const).map((value)=><option key={value} value={value}>{stateText(value,locale)}</option>)}</select></label>
      {provider==='PAYPAL' && <><label>{bt.merchant}<input aria-label={bt.merchant} autoComplete="off" pattern="[2-9A-HJ-NP-Z]{13}" maxLength={13}
        value={expectedMerchantId} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setExpectedMerchantId(e.target.value)} /></label>
        <p>{bt.guide} <a href="https://www.paypal.com/us/cshelp/article/how-do-i-find-my-secure-merchant-id-on-my-paypal-account-help538" target="_blank" rel="noopener noreferrer">{bt.help}</a></p><p>{bt.note}</p></>}
      {provider!=='PAYPAL' ? <label>{provider==='ALMA' ? at.key : t.key}<input aria-label={provider==='ALMA' ? at.key : t.key} type="password" autoComplete="off" required={!selected} value={key} maxLength={4096} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setKey(e.target.value)} /></label>
        : <><label>{pt.clientId}<input aria-label={pt.clientId} autoComplete="off" required={!selected || !!clientSecret} value={clientId} maxLength={1024} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setClientId(e.target.value)} /></label>
          <label>{pt.clientSecret}<input aria-label={pt.clientSecret} type="password" autoComplete="new-password" required={!selected || !!clientId} value={clientSecret} maxLength={4096} disabled={busy || selected?.status==='DISABLED'} onChange={(e)=>setClientSecret(e.target.value)} /></label></>}
      <button disabled={busy || selected?.status==='DISABLED'}>{t.save}</button>
    </form>{selected?.secret_configured && <p>{t.secret}</p>}</section>
    {!items.length && <p>{t.empty}</p>}{items.length>0 && <section className="panel table-scroll"><table><thead><tr><th>{t.name}</th><th>{t.provider}</th><th>{t.scope}</th><th>{t.mode}</th><th>{t.status}</th><th>{t.edit}</th></tr></thead>
      <tbody>{items.map((item)=><tr key={item.id}><td>{item.name}</td><td><bdi>{stateText(item.provider,locale)}</bdi></td><td>{branches.find((b)=>b.id===item.branch_id)?.name ?? t.org}</td><td><bdi>{stateText(item.config.mode,locale)}</bdi></td>
        <td><bdi>{stateText(item.status,locale)}</bdi>{item.last_error_code && <small><bdi>{codeText(item.last_error_code,locale)}</bdi></small>}</td><td><button disabled={busy} className="link" onClick={()=>choose(item)}>{t.edit}</button></td></tr>)}</tbody></table></section>}
    {cursor && <button disabled={busy} className="secondary" onClick={()=>void load(cursor).catch((e)=>setError(String(e)))}>{t.more}</button>}
    {selected && <section className="panel"><h3>{selected.name}</h3><dl className="inbound-target-summary"><div><dt>{t.version}</dt><dd>{selected.version}</dd></div><div><dt>{t.status}</dt><dd><bdi>{stateText(selected.status,locale)}</bdi></dd></div>
      <div><dt>{t.success}</dt><dd>{selected.last_success_at ? new Date(selected.last_success_at).toLocaleString(locale) : '—'}</dd></div>
      <div><dt>{t.failure}</dt><dd>{selected.last_failure_at ? new Date(selected.last_failure_at).toLocaleString(locale) : '—'}</dd></div></dl>
      <p>{t.pending} <bdi>{codeText(selected.last_error_code,locale)}</bdi></p><button disabled={busy || selected.status==='DISABLED'} onClick={()=>void action('test')}>{t.test}</button>
      {selected.provider==='ALMA' && selected.capabilities.authentication && selected.capabilities.authenticationVersion===selected.version && <section className="payment-authentication-identity">
        <h4>{at.merchant}</h4><dl className="inbound-target-summary"><div><dt>{at.merchant}</dt><dd><bdi>{selected.capabilities.authentication.accountRef}</bdi></dd></div>
          <div><dt>{t.mode}</dt><dd><bdi>{stateText(selected.capabilities.authentication.mode,locale)}</bdi></dd></div><div><dt>{at.at}</dt><dd>{selected.capabilities.authenticationAt ? new Date(selected.capabilities.authenticationAt).toLocaleString(locale) : '—'}</dd></div></dl></section>}
      {selected.provider==='ALMA' && <><p>{ft.guide}</p><button disabled={busy || selected.status==='DISABLED'} onClick={()=>void action('offers')}>{ft.inspect}</button></>}
      {selected.provider==='ALMA' && selected.capabilities.merchantOffers && selected.capabilities.merchantOffersVersion===selected.version && <section className="payment-merchant-offers">
        <h4>{ft.title}</h4><p>{ft.at}: {selected.capabilities.merchantOffersAt ? new Date(selected.capabilities.merchantOffersAt).toLocaleString(locale) : '—'}</p>
        {!selected.capabilities.merchantOffers.plans.length && <p>{ft.empty}</p>}<ul>{selected.capabilities.merchantOffers.plans.map((p)=><li key={[p.installments,p.deferredMonths,p.deferredDays].join(':')}>
          <dl className="inbound-target-summary"><div><dt>{ft.installments}</dt><dd>{p.installments}</dd></div><div><dt>{ft.months}</dt><dd>{p.deferredMonths}</dd></div><div><dt>{ft.days}</dt><dd>{p.deferredDays}</dd></div>
            <div><dt>{ft.allowed}</dt><dd>{p.allowed ? ft.yes : ft.no}</dd></div><div><dt>{ft.min}</dt><dd><bdi>{p.minMinor}</bdi></dd></div><div><dt>{ft.max}</dt><dd><bdi>{p.maxMinor}</bdi></dd></div></dl></li>)}</ul></section>}
      {selected.provider==='ALMA' && <PaymentEligibility key={'eligibility:'+selected.id} locale={locale} connectionId={selected.id} version={selected.version}
        disabled={busy || selected.status==='DISABLED' || selected.capabilities.authenticationVersion!==selected.version}
        plans={selected.capabilities.merchantOffersVersion===selected.version ? selected.capabilities.merchantOffers?.plans ?? [] : []}
        current={selected.capabilities.paymentEligibilityVersion===selected.version ? selected.capabilities.paymentEligibility ?? null : null} api={api} onRefresh={async()=>{ await load();await history(selected.id); }} />}
      {selected.provider==='STRIPE' && <><p>{ot.guide}</p><button disabled={busy || selected.status==='DISABLED'} onClick={()=>void action('options')}>{ot.inspect}</button></>}
      {selected.capabilities.paymentOptions && selected.capabilities.paymentOptionsVersion===selected.version && <section className="payment-provider-options"><h4>{ot.title}</h4>
        <dl className="inbound-target-summary"><div><dt>{ot.country}</dt><dd><bdi>{selected.capabilities.paymentOptions.country}</bdi></dd></div>
          <div><dt>{ot.defaultCurrency}</dt><dd><bdi>{selected.capabilities.paymentOptions.defaultCurrency}</bdi></dd></div>
          <div><dt>{ot.charges}</dt><dd>{selected.capabilities.paymentOptions.chargesEnabled ? ot.yes : ot.no}</dd></div>
          <div><dt>{ot.card}</dt><dd><bdi>{stateText(selected.capabilities.paymentOptions.cardPayments.toUpperCase(),locale)}</bdi></dd></div>
          <div><dt>{ot.at}</dt><dd>{selected.capabilities.paymentOptionsAt ? new Date(selected.capabilities.paymentOptionsAt).toLocaleString(locale) : '—'}</dd></div></dl>
        <p>{ot.currencies}: <bdi>{selected.capabilities.paymentOptions.currencies.join(', ')}</bdi></p><p>{ot.methods}: <bdi>{selected.capabilities.paymentOptions.paymentMethods.join(', ')}</bdi></p>
      </section>}
      <label>{t.reason}<input aria-label={t.reason} maxLength={500} value={reason} onChange={(e)=>setReason(e.target.value)} /></label>
      <button disabled={busy || reason.trim().length<3} className="secondary" onClick={()=>void action(selected.status==='DISABLED' ? 'reconnect' : 'disable')}>{selected.status==='DISABLED' ? t.reconnect : t.disable}</button>
      <h4>{t.history}</h4><ul>{probes.map((probe)=><li key={probe.id}><time>{new Date(probe.created_at).toLocaleString(locale)}</time> · <bdi>{stateText(probe.purpose,locale)}</bdi> · <bdi>{stateText(probe.state,locale)}</bdi> · {t.version} {probe.connection_version}{probe.error_code && <> · <bdi>{codeText(probe.error_code,locale)}</bdi></>}
        {probe.authentication_snapshot && <p>{at.merchant}: <bdi>{probe.authentication_snapshot.accountRef}</bdi> · <bdi>{stateText(probe.authentication_snapshot.mode,locale)}</bdi></p>}
        {probe.offers_snapshot && <p>{ft.history}: <bdi>{probe.offers_snapshot.plans.map((p)=>`${p.installments} (${p.deferredMonths}/${p.deferredDays}) · ${p.allowed ? ft.yes : ft.no} · ${p.minMinor}–${p.maxMinor}`).join(' ; ') || ft.empty}</bdi></p>}
        {probe.eligibility_snapshot && <EligibilityDetails data={probe.eligibility_snapshot} locale={locale} historical />}
        {probe.options_snapshot && <p>{ot.country}: <bdi>{probe.options_snapshot.country}</bdi> · {ot.currencies}: <bdi>{probe.options_snapshot.currencies.join(', ')}</bdi></p>}</li>)}</ul>
      {probeCursor && <button disabled={busy} className="secondary" onClick={()=>void history(selected.id,probeCursor).catch((e)=>setError(String(e)))}>{t.moreHistory}</button>}
      {selected.provider==='PAYPAL' && <section className="payment-beneficiary-history"><h4>{bt.history}</h4><p>{bt.configured}</p>
        {!beneficiaries.length && <p>{bt.empty}</p>}<ul>{beneficiaries.map((item)=><li key={item.id}><time>{new Date(item.created_at).toLocaleString(locale)}</time> · {t.version} {item.connection_version} · <bdi>{stateText(item.mode,locale)}</bdi> · <bdi>{item.expected_merchant_id ?? bt.missing}</bdi> · <bdi>{stateText(item.actor_role,locale)}</bdi></li>)}</ul>
        <button disabled={busy} className="secondary" onClick={()=>void beneficiaryHistory(selected.id).catch((e)=>setError(String(e)))}>{bt.refresh}</button>
        {beneficiaryCursor && <button disabled={busy} className="secondary" onClick={()=>void beneficiaryHistory(selected.id,beneficiaryCursor).catch((e)=>setError(String(e)))}>{bt.more}</button>}
      </section>}
      {['STRIPE','PAYPAL'].includes(selected.provider) && <PaymentWebhooks key={selected.id} provider={selected.provider as 'STRIPE'|'PAYPAL'} connectionId={selected.id} connectionVersion={selected.version} disabled={selected.status==='DISABLED'} locale={locale} api={api} />}
      {selected.provider==='ALMA' && <PaymentNotifications key={'notifications:'+selected.id} connectionId={selected.id} connectionVersion={selected.version}
        canPrepare={!busy && selected.status!=='DISABLED' && selected.capabilities.authenticationVerified===true && selected.capabilities.authenticationVersion===selected.version} locale={locale} api={api} />}
    </section>}
    <BankTransferSetup locale={locale} branches={branches} api={api} initialId={initialBankId} />
    <PaymentMethods locale={locale} role={role} branches={branches} api={api} />
  </section>;
}
