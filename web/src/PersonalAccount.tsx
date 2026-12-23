import {useEffect,useState,type ChangeEvent,type FormEvent,type ReactNode} from 'react';
import type {NotificationApi,NotificationLocale} from './NotificationCenter.js';
import {EmailNotificationOutbox} from './EmailNotificationOutbox.js';
import {EmailPreferences,eventLabel} from './EmailNotificationSettings.js';
import {FollowUpNotificationPreference} from './FollowUpNotifications.js';
import {LeadNotificationPreferences} from './LeadNotificationPreferences.js';
import {OperationalNotificationControls} from './OperationalNotificationControls.js';
import {SLANotificationPreference} from './SLANotificationPreference.js';
import {StaffMessagingDestination} from './StaffMessagingDestination.js';
import {NotificationEmailDestination} from './NotificationEmailDestination.js';
import {PersonalStaffMessagingPreferences,StaffMessagingActivity} from './StaffMessagingConfiguration.js';
import {Icon} from './WorkspaceIcons.js';
import './personal-account.css';

type Settings={locale:NotificationLocale|null;appearance:'light'|'dark'|null};
type User={id:string;organizationId:string;branchId:string|null;role:'SUPER_ADMIN'|'MANAGER'|'AGENT';name:string;email:string};
type Account={
  name:string;email:string;role:User['role'];branch:{id:string;name:string;timezone:string}|null;
  workingHours:Partial<Record<string,[string,string][]>>;preferences:Settings;profilePhotoUrl:string|null;
};
type ActiveSession={id:string;createdAt:string;expiresAt:string;deviceLabel:string|null;current:boolean};
type SessionPage={items:ActiveSession[];nextCursor:string|null};
export type AccountSection='profile'|'security'|'notifications'|'preferences';
type Props={
  locale:NotificationLocale;api:NotificationApi;user:User;
  onPreferencesChanged:(prefs:Settings)=>void;onPhotoChanged:(url:string|null)=>void;
  onSessionEnded:()=>void;onNotificationChanged:()=>void;initialSection?:AccountSection;
};
const root='/api/auth/account';
const days=['mon','tue','wed','thu','fri','sat','sun'] as const;
const sections=['profile','security','notifications','preferences'] as const;
const words={
  en:{
    account:'My account',profile:'Profile',security:'Security',notifications:'Notifications',preferences:'Preferences',
    name:'Name',email:'Primary email',role:'Role',branch:'Branch',timezone:'Time zone',scope:'Access scope',
    SUPER_ADMIN:'Super Admin',MANAGER:'Manager',AGENT:'Agent',org:'Organization-wide',local:'Assigned branch',
    assigned:'Assigned work, leads and conversations',hours:'Working hours',closed:'Closed',unscheduled:'No personal hours are configured.',
    picture:'Change profile photo',pictureHelp:'Choose a JPEG or PNG up to 5 MB.',removePicture:'Remove profile photo',
    pictureError:'Could not save this image. Choose a valid JPEG or PNG.',scanner:'Photo checking is temporarily unavailable. Try again later.',
    password:'Change password',currentPassword:'Current password',newPassword:'New password',confirmPassword:'Confirm new password',
    mismatch:'Your new passwords do not match.',denied:'Check the credentials you entered.',passwordHelp:'All active sessions will end when your password changes.',
    sessions:'Active sessions',current:'This session',started:'Signed in',expires:'Expires',unknown:'Device information unavailable',otherDevice:'Other browser',
    revoke:'End session',confirmRevoke:'End this session?',cancel:'Cancel',more:'More sessions',save:'Save',saved:'Saved',
    language:'Interface language',appearance:'Appearance',light:'Light',dark:'Dark',loading:'Loading…',retry:'Reload',failed:'Could not complete the request.',
    inApp:'In-app notifications',mandatory:'Critical operational alerts remain active in the platform.',handoff:'Human handoff requests',whatsapp:'WhatsApp',
    authenticatorCode:'Authenticator or recovery code',
  },
  ar:{
    account:'حسابي',profile:'الملف الشخصي',security:'الأمان',notifications:'الإشعارات',preferences:'التفضيلات',
    name:'الاسم',email:'البريد الأساسي',role:'الدور',branch:'الفرع',timezone:'المنطقة الزمنية',scope:'نطاق الصلاحيات',
    SUPER_ADMIN:'مسؤول النظام',MANAGER:'مدير',AGENT:'موظف',org:'المؤسسة بالكامل',local:'الفرع المعيّن',
    assigned:'العمل والعملاء المحتملون والمحادثات المسندة إليك',hours:'ساعات العمل',closed:'مغلق',unscheduled:'لا توجد ساعات عمل شخصية محددة.',
    picture:'تغيير الصورة الشخصية',pictureHelp:'اختر صورة JPEG أو PNG بحجم يصل إلى 5 ميغابايت.',removePicture:'إزالة الصورة الشخصية',
    pictureError:'تعذّر حفظ الصورة. اختر ملف JPEG أو PNG صالحًا.',scanner:'خدمة فحص الصور غير متاحة مؤقتًا. حاول مجددًا لاحقًا.',
    password:'تغيير كلمة المرور',currentPassword:'كلمة المرور الحالية',newPassword:'كلمة المرور الجديدة',confirmPassword:'تأكيد كلمة المرور الجديدة',
    mismatch:'كلمتا المرور الجديدتان غير متطابقتين.',denied:'تحقق من بيانات الاعتماد التي أدخلتها.',passwordHelp:'ستنتهي كل الجلسات النشطة عند تغيير كلمة المرور.',
    sessions:'الجلسات النشطة',current:'الجلسة الحالية',started:'تسجيل الدخول',expires:'تنتهي',unknown:'معلومات الجهاز غير متاحة',otherDevice:'متصفح آخر',
    revoke:'إنهاء الجلسة',confirmRevoke:'هل تريد إنهاء هذه الجلسة؟',cancel:'إلغاء',more:'جلسات أخرى',save:'حفظ',saved:'تم الحفظ',
    language:'لغة الواجهة',appearance:'المظهر',light:'فاتح',dark:'داكن',loading:'جارٍ التحميل…',retry:'إعادة التحميل',failed:'تعذّر إكمال الطلب.',
    inApp:'إشعارات داخل المنصة',mandatory:'تبقى التنبيهات التشغيلية الحرجة مفعلة داخل المنصة.',handoff:'طلبات التحويل البشري',whatsapp:'واتساب',
    authenticatorCode:'رمز تطبيق المصادقة أو رمز الاسترداد',
  },
  fr:{
    account:'Mon compte',profile:'Profil',security:'Sécurité',notifications:'Notifications',preferences:'Préférences',
    name:'Nom',email:'Adresse e-mail principale',role:'Rôle',branch:'Agence',timezone:'Fuseau horaire',scope:'Périmètre d’accès',
    SUPER_ADMIN:'Super Admin',MANAGER:'Gestionnaire',AGENT:'Agent',org:'Toute l’organisation',local:'Agence attribuée',
    assigned:'Travail, prospects et conversations attribués',hours:'Horaires de travail',closed:'Fermé',unscheduled:'Aucun horaire personnel configuré.',
    picture:'Changer la photo de profil',pictureHelp:'Choisissez un JPEG ou un PNG de 5 Mo maximum.',removePicture:'Retirer la photo de profil',
    pictureError:'Impossible d’enregistrer cette image. Choisissez un JPEG ou un PNG valide.',scanner:'La vérification des images est indisponible. Réessayez plus tard.',
    password:'Changer le mot de passe',currentPassword:'Mot de passe actuel',newPassword:'Nouveau mot de passe',confirmPassword:'Confirmer le nouveau mot de passe',
    mismatch:'Les deux mots de passe diffèrent.',denied:'Vérifiez les identifiants saisis.',passwordHelp:'Toutes les sessions actives se fermeront après le changement.',
    sessions:'Sessions actives',current:'Cette session',started:'Connexion',expires:'Expiration',unknown:'Appareil non renseigné',otherDevice:'Autre navigateur',
    revoke:'Fermer la session',confirmRevoke:'Fermer cette session ?',cancel:'Annuler',more:'Autres sessions',save:'Enregistrer',saved:'Enregistré',
    language:'Langue de l’interface',appearance:'Apparence',light:'Clair',dark:'Sombre',loading:'Chargement…',retry:'Recharger',failed:'La demande a échoué.',
    inApp:'Notifications dans la plateforme',mandatory:'Les alertes opérationnelles critiques restent actives dans la plateforme.',handoff:'Demandes de transfert humain',whatsapp:'WhatsApp',
    authenticatorCode:'Code d’authentification ou de secours',
  },
} as const;

function Panel({title,children}:{title:string;children:ReactNode}) {
  return <section className="panel personal-account-panel"><h3>{title}</h3>{children}</section>;
}

async function preparePhoto(file:File):Promise<string> {
  if(file.size>5*1024*1024||!['image/jpeg','image/png'].includes(file.type))throw new Error('PERSONAL_PHOTO_INVALID');
  const picture=await createImageBitmap(file);
  try{
    const scale=Math.min(1,384/Math.max(picture.width,picture.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(picture.width*scale));
    canvas.height=Math.max(1,Math.round(picture.height*scale));
    const context=canvas.getContext('2d',{alpha:false});
    if(!context)throw new Error('PERSONAL_PHOTO_INVALID');
    context.fillStyle='#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(picture,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.9).split(',')[1]!;
  }finally{picture.close();}
}

function AccountProfile({account,api,locale,onPhotoChanged}:{account:Account;api:NotificationApi;locale:NotificationLocale;onPhotoChanged:(url:string|null)=>void}) {
  const t=words[locale];
  const [photo,setPhoto]=useState(account.profilePhotoUrl),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const weekdays=new Intl.DateTimeFormat(locale,{weekday:'long',timeZone:'UTC'});
  const information=[
    [t.name,account.name],[t.email,account.email],[t.role,t[account.role]],
    [t.branch,account.branch?.name??'—'],[t.scope,account.role==='SUPER_ADMIN'?t.org:account.role==='MANAGER'?t.local:t.assigned],
    [t.timezone,account.branch?.timezone??'—'],
  ];
  async function updatePhoto(file?:File) {
    setBusy(true);setError('');
    try {
      const {profilePhotoUrl}=await api<{profilePhotoUrl:string|null}>(root+'/photo',file
        ?{method:'PUT',body:JSON.stringify({data:await preparePhoto(file)})}:{method:'DELETE'});
      setPhoto(profilePhotoUrl);onPhotoChanged(profilePhotoUrl);
    }catch(failure){setError(String(failure).includes('PERSONAL_PHOTO_SCANNER_UNAVAILABLE')?t.scanner:t.pictureError);}
    finally{setBusy(false);}
  }
  function choose(event:ChangeEvent<HTMLInputElement>) {
    const file=event.target.files?.[0];
    event.target.value='';
    if(file)void updatePhoto(file);
  }
  return <>
    <Panel title={t.profile}>
      <div className="account-photo-row">
        <span className="account-photo" aria-hidden="true">{photo?<img src={photo} alt=""/>:<Icon name="user"/>}</span>
        <div>
          <label className="account-upload">{t.picture}
            <input type="file" accept="image/jpeg,image/png" onChange={choose} disabled={busy}/></label>
          <p className="quiet">{t.pictureHelp}</p>
        </div>
        {photo&&<button type="button" className="secondary" disabled={busy} onClick={()=>void updatePhoto()}>{t.removePicture}</button>}
      </div>
      {error&&<p className="error" role="alert">{error}</p>}
      <dl className="personal-account-facts">{information.map(([label,value])=><div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    </Panel>
    <Panel title={t.hours}>{Object.keys(account.workingHours).length===0?<p className="quiet">{t.unscheduled}</p>:
      <dl className="account-hours">{days.map((day,index)=><div key={day}>
        <dt>{weekdays.format(new Date(Date.UTC(2026,0,5+index)))}</dt>
        <dd>{account.workingHours[day]?.length?account.workingHours[day]!.map(([start,end])=><bdi key={start}>{start}–{end}</bdi>):t.closed}</dd>
      </div>)}</dl>}
    </Panel>
  </>;
}

export function AuthenticatorField({locale,value,onChange,autoFocus}:{locale:NotificationLocale;value:string;onChange:(value:string)=>void;autoFocus?:boolean}) {
  return <label>{words[locale].authenticatorCode}<input autoFocus={autoFocus} required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
    dir="ltr" maxLength={40} value={value} onChange={event=>onChange(event.target.value)}/></label>;
}

const authWords={
  en:{title:'Two-factor authentication',enabled:'Authenticator enabled',disabled:'Authenticator disabled',required:'Required for your role.',
    start:'Set up an authenticator',disable:'Disable authenticator',manual:'Enter this key in an authenticator app as a time-based account, then enter its six-digit code.',
    verify:'Verify and enable',recovery:'Save these single-use recovery codes somewhere safe. They are shown once and can be used with your password.',
    continue:'Back to sign in',invalid:'Enter a fresh code from your authenticator app or an unused recovery code.',
    policy:'Authenticator policy by role',policyHelp:'Staff must enroll before a role policy can be enabled. New accounts enroll through their invitation link.',
    missing:'Some active accounts in this role still need to enroll.',selectRole:'Role to update',require:'Require an authenticator for this role'},
  ar:{title:'المصادقة الثنائية',enabled:'تطبيق المصادقة مفعّل',disabled:'تطبيق المصادقة غير مفعّل',required:'المصادقة الثنائية مطلوبة لدورك.',
    start:'إعداد تطبيق المصادقة',disable:'تعطيل تطبيق المصادقة',manual:'أدخل هذا المفتاح في تطبيق المصادقة كحساب يعتمد على الوقت، ثم أدخل الرمز المكوّن من ستة أرقام.',
    verify:'التحقق والتفعيل',recovery:'احفظ رموز الاسترداد في مكان آمن. تُعرض مرة واحدة، ويُستخدم كل رمز مرة واحدة مع كلمة المرور.',
    continue:'العودة إلى تسجيل الدخول',invalid:'أدخل رمزًا جديدًا من تطبيق المصادقة أو رمز استرداد لم يُستخدم.',
    policy:'سياسة المصادقة حسب الدور',policyHelp:'يسجّل الموظفون تطبيق المصادقة قبل تفعيل سياسة الدور. تسجّل الحسابات الجديدة التطبيق من رابط الدعوة.',
    missing:'بعض الحسابات النشطة في هذا الدور لم تسجّل تطبيق المصادقة بعد.',selectRole:'الدور المراد تحديثه',require:'إلزام هذا الدور بتطبيق المصادقة'},
  fr:{title:'Authentification à deux facteurs',enabled:'Application activée',disabled:'Application désactivée',required:'Obligatoire pour votre rôle.',
    start:'Configurer une application',disable:'Désactiver l’application',manual:'Saisissez cette clé dans une application d’authentification avec l’option temporelle, puis saisissez son code à six chiffres.',
    verify:'Vérifier et activer',recovery:'Conservez ces codes de secours à usage unique en lieu sûr. Ils s’affichent une seule fois et s’utilisent avec votre mot de passe.',
    continue:'Retour à la connexion',invalid:'Saisissez un nouveau code de l’application ou un code de secours inutilisé.',
    policy:'Politique d’authentification par rôle',policyHelp:'Le personnel doit configurer une application avant l’activation de la règle. Les nouveaux comptes passent par le lien d’invitation.',
    missing:'Certains comptes actifs de ce rôle doivent encore configurer une application.',selectRole:'Rôle à modifier',require:'Exiger une application pour ce rôle'},
} as const;
const authenticatorPath=root+'/authenticator';
function RecoveryCodes({codes,locale}:{codes:string[];locale:NotificationLocale}) {
  return <section><p role="status">{authWords[locale].recovery}</p>
    <ul className="account-recovery-codes" dir="ltr">{codes.map(code=><li key={code}><code>{code}</code></li>)}</ul>
  </section>;
}
function SetupKey({locale,secret,code,onCode}:{locale:NotificationLocale;secret:string;code:string;onCode:(value:string)=>void}) {
  return <><p>{authWords[locale].manual}</p><code className="account-setup-key" dir="ltr">{secret}</code>
    <AuthenticatorField locale={locale} value={code} onChange={onCode}/></>;
}

export function AuthenticatorEnrollment({api,locale,setupGrant,onCompleted}:Pick<Props,'api'|'locale'>&{setupGrant:string;onCompleted:()=>void}) {
  const t=authWords[locale];
  const [secret,setSecret]=useState(''),[code,setCode]=useState(''),[codes,setCodes]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const path='/api/auth/authenticator-enrollment';
  async function run(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);setError('');
    try {
      if(secret){
        const result=await api<{recoveryCodes:string[]}>(path+'/confirm',{method:'POST',body:JSON.stringify({setupGrant,authenticatorCode:code})});
        setSecret('');setCode('');setCodes(result.recoveryCodes);
      }else {
        const result=await api<{secret:string}>(path+'/setup',{method:'POST',body:JSON.stringify({setupGrant})});
        setSecret(result.secret);
      }
    }catch(failure){setError(String(failure).includes('INVALID_AUTHENTICATOR_CODE')?t.invalid:words[locale].failed);}
    finally{setBusy(false);}
  }
  return <Panel title={t.title}>
    {codes.length>0?<><RecoveryCodes codes={codes} locale={locale}/><button type="button" onClick={onCompleted}>{t.continue}</button></>:
      <form className="personal-account-form" onSubmit={run}>
        {secret&&<SetupKey locale={locale} secret={secret} code={code} onCode={setCode}/>}
        <button disabled={busy}>{secret?t.verify:t.start}</button>
      </form>}
    {error&&<p className="error" role="alert">{error}</p>}
  </Panel>;
}

function Authenticator({api,locale}:Pick<Props,'api'|'locale'>) {
  const t=authWords[locale],w=words[locale];
  const [status,setStatus]=useState<{enabled:boolean;required:boolean}|null>(null);
  const [password,setPassword]=useState(''),[code,setCode]=useState(''),[secret,setSecret]=useState('');
  const [codes,setCodes]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const read=async()=>setStatus(await api(authenticatorPath));
  useEffect(()=>{
    let active=true;
    void api<{enabled:boolean;required:boolean}>(authenticatorPath).then(value=>{if(active)setStatus(value);}).catch(()=>{if(active)setError(w.failed);});
    return()=>{active=false;};
  },[api,w]);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);setError('');
    try {
      if(status?.enabled){
        await api(authenticatorPath+'/disable',{method:'POST',body:JSON.stringify({password,authenticatorCode:code})});
        setCodes([]);setPassword('');setCode('');await read();
      }else if(secret){
        const result=await api<{recoveryCodes:string[]}>(authenticatorPath+'/confirm',{method:'POST',body:JSON.stringify({authenticatorCode:code})});
        setCodes(result.recoveryCodes);setSecret('');setCode('');await read();
      }else {
        const result=await api<{secret:string}>(authenticatorPath+'/setup',{method:'POST',body:JSON.stringify({password})});
        setSecret(result.secret);setPassword('');
      }
    }catch(failure){
      const message=String(failure);
      setError(message.includes('INVALID_AUTHENTICATOR_CODE')?t.invalid:message.includes('INVALID_CREDENTIALS')?w.denied:w.failed);
    }finally{setBusy(false);}
  }
  return <Panel title={t.title}>
    {status&&<p>{status.enabled?t.enabled:t.disabled} {status.required&&t.required}</p>}
    {status&&(!status.enabled||!status.required)&&!codes.length&&<form className="personal-account-form" onSubmit={save}>
      {!secret&&<label>{w.currentPassword}<input type="password" autoComplete="current-password" required maxLength={256}
        value={password} onChange={e=>setPassword(e.target.value)}/></label>}
      {status.enabled&&<AuthenticatorField locale={locale} value={code} onChange={setCode}/>}
      {secret&&<SetupKey locale={locale} secret={secret} code={code} onCode={setCode}/>}
      <div className="actions"><button disabled={busy}>{status.enabled?t.disable:secret?t.verify:t.start}</button>
        {secret&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setSecret('');setCode('');}}>{w.cancel}</button>}</div>
    </form>}
    {codes.length>0&&<RecoveryCodes codes={codes} locale={locale}/>}
    {error&&<p className="error" role="alert">{error}</p>}
  </Panel>;
}

function AuthenticatorPolicy({api,locale}:Pick<Props,'api'|'locale'>) {
  const t=authWords[locale],w=words[locale];
  const allowed=['SUPER_ADMIN','MANAGER','AGENT'] as const;
  const [roles,setRoles]=useState<User['role'][]|null>(null),[role,setRole]=useState<User['role']>('AGENT');
  const [required,setRequired]=useState(false),[password,setPassword]=useState(''),[code,setCode]=useState('');
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const path=authenticatorPath+'-policy';
  useEffect(()=>{
    let active=true;
    void api<{requiredRoles:User['role'][]}>(path).then(value=>{if(active){setRoles(value.requiredRoles);setRequired(value.requiredRoles.includes('AGENT'));}})
      .catch(()=>{if(active)setStatus(w.failed);});
    return()=>{active=false;};
  },[api,w]);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setStatus('');
    try {
      await api(path,{method:'PATCH',body:JSON.stringify({role,required,password,authenticatorCode:code})});
      const result=await api<{requiredRoles:User['role'][]}>(path);
      setRoles(result.requiredRoles);setRequired(result.requiredRoles.includes(role));setStatus(w.saved);
    }catch(failure){
      const message=String(failure);
      setStatus(message.includes('AUTHENTICATOR_ROLE_ENROLLMENT_INCOMPLETE')?t.missing:
        message.includes('AUTHENTICATOR_SETUP_REQUIRED')?t.start:message.includes('INVALID_AUTHENTICATOR_CODE')?t.invalid:w.failed);
    }finally{setPassword('');setCode('');setBusy(false);}
  }
  return <Panel title={t.policy}><p className="quiet">{t.policyHelp}</p>{roles&&<form className="personal-account-form" onSubmit={save}>
    <label>{t.selectRole}<select value={role} onChange={e=>{const selected=e.target.value as User['role'];setRole(selected);setRequired(roles.includes(selected));}}>
      {allowed.map(value=><option key={value} value={value}>{w[value]}</option>)}
    </select></label>
    <label className="account-checkbox"><input type="checkbox" checked={required} onChange={e=>setRequired(e.target.checked)}/>{t.require}</label>
    <label>{w.currentPassword}<input type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={e=>setPassword(e.target.value)}/></label>
    <AuthenticatorField locale={locale} value={code} onChange={setCode}/>
    <button disabled={busy||roles.includes(role)===required}>{w.save}</button>
  </form>}{status&&<p role={status===w.saved?'status':'alert'}>{status}</p>}</Panel>;
}

function PasswordChange({api,locale,onSessionEnded}:Pick<Props,'api'|'locale'|'onSessionEnded'>) {
  const t=words[locale];
  const [currentPassword,setCurrent]=useState(''),[newPassword,setNew]=useState(''),[confirmation,setConfirmation]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [needsCode,setNeedsCode]=useState(false),[code,setCode]=useState('');
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(newPassword!==confirmation){setError(t.mismatch);return;}
    setBusy(true);setError('');
    try {
      await api('/api/auth/password',{method:'POST',body:JSON.stringify({currentPassword,newPassword,...(needsCode?{authenticatorCode:code}:{})})});
      onSessionEnded();
    }catch(failure){
      const message=String(failure);
      if(message.includes('AUTHENTICATOR_REQUIRED'))setNeedsCode(true);
      else setError(message.includes('INVALID_CREDENTIALS')?t.denied:message.includes('INVALID_AUTHENTICATOR_CODE')?authWords[locale].invalid:t.failed);
    }
    finally{setBusy(false);}
  }
  return <Panel title={t.password}><p className="quiet">{t.passwordHelp}</p>
    <form className="personal-account-form" onSubmit={save}>
      <label>{t.currentPassword}<input type="password" autoComplete="current-password" required maxLength={256} value={currentPassword} onChange={e=>setCurrent(e.target.value)}/></label>
      <label>{t.newPassword}<input type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={newPassword} onChange={e=>setNew(e.target.value)}/></label>
      <label>{t.confirmPassword}<input type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
      {needsCode&&<AuthenticatorField locale={locale} value={code} onChange={setCode}/>}
      {error&&<p className="error" role="alert">{error}</p>}
      <button disabled={busy}>{t.save}</button>
    </form>
  </Panel>;
}

function sessionBrowser(agent:string|null,t:typeof words[NotificationLocale]) {
  if(!agent)return t.unknown;
  if(/Edg(?:A|iOS)?\//.test(agent))return 'Microsoft Edge';
  if(/(?:Chrome|CriOS)\//.test(agent))return 'Google Chrome';
  if(/(?:Firefox|FxiOS)\//.test(agent))return 'Mozilla Firefox';
  if(/Safari\//.test(agent))return 'Safari';
  return t.otherDevice;
}

function ActiveSessions({api,locale,onSessionEnded}:Pick<Props,'api'|'locale'|'onSessionEnded'>) {
  const t=words[locale];
  const [page,setPage]=useState<SessionPage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[confirm,setConfirm]=useState('');
  useEffect(()=>{
    let active=true;
    void api<SessionPage>(root+'/sessions').then(result=>{if(active)setPage(result);}).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[api]);
  async function run(action:()=>Promise<void>) {
    setBusy(true);setError(false);
    try{await action();}catch{setError(true);}
    finally{setBusy(false);}
  }
  function load(cursor?:string) {
    void run(async()=>{
      const result=await api<SessionPage>(root+'/sessions'+(cursor?'?cursor='+encodeURIComponent(cursor):''));
      setPage(old=>cursor&&old?{items:[...old.items,...result.items],nextCursor:result.nextCursor}:result);
    });
  }
  function revoke(id:string) {
    void run(async()=>{
      const result=await api<{currentEnded:boolean}>(root+'/sessions/'+id,{method:'DELETE'});
      if(result.currentEnded){onSessionEnded();return;}
      setPage(old=>old?{...old,items:old.items.filter(item=>item.id!==id)}:old);setConfirm('');
    });
  }
  return <Panel title={t.sessions}>
    {error&&<p className="error" role="alert">{t.failed} <button type="button" className="link" disabled={busy} onClick={()=>load()}>{t.retry}</button></p>}
    {!page&&!error&&<p role="status">{t.loading}</p>}
    <ul className="account-session-list">{page?.items.map(session=><li key={session.id} data-personal-session={session.id}>
      <div>
        <strong>{sessionBrowser(session.deviceLabel,t)}</strong>{session.current&&<span className="account-current">{t.current}</span>}
        <div className="quiet">{t.started} <time dateTime={session.createdAt}>{new Date(session.createdAt).toLocaleString(locale)}</time></div>
        <div className="quiet">{t.expires} <time dateTime={session.expiresAt}>{new Date(session.expiresAt).toLocaleString(locale)}</time></div>
      </div>
      {confirm===session.id?<div className="account-session-actions">
        <span>{t.confirmRevoke}</span><button type="button" disabled={busy} onClick={()=>revoke(session.id)}>{t.revoke}</button>
        <button type="button" className="secondary" onClick={()=>setConfirm('')} disabled={busy}>{t.cancel}</button>
      </div>:<button type="button" className="secondary" disabled={busy} onClick={()=>setConfirm(session.id)}>{t.revoke}</button>}
    </li>)}</ul>
    {page?.nextCursor&&<button type="button" className="secondary" onClick={()=>load(page.nextCursor!)} disabled={busy}>{t.more}</button>}
  </Panel>;
}

function InterfacePreferences({locale,api,onPreferencesChanged}:Pick<Props,'locale'|'api'|'onPreferencesChanged'>) {
  const t=words[locale];
  const [language,setLanguage]=useState(locale);
  const currentAppearance=document.documentElement.dataset.appearance==='dark'?'dark':'light';
  const [appearance,setAppearance]=useState(currentAppearance);
  const [busy,setBusy]=useState(false),[status,setStatus]=useState<'saved'|'failed'|null>(null);
  useEffect(()=>{setLanguage(locale);},[locale]);
  useEffect(()=>{setAppearance(currentAppearance);},[currentAppearance]);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);setStatus(null);
    try {
      const settings=await api<Settings>(root+'/preferences',{method:'PATCH',body:JSON.stringify({locale:language,appearance})});
      onPreferencesChanged(settings);
      setStatus('saved');
    }catch{setStatus('failed');}
    finally{setBusy(false);}
  }
  return <Panel title={t.preferences}><form className="personal-account-form" onSubmit={save}>
    <label>{t.language}<select value={language} onChange={e=>setLanguage(e.target.value as NotificationLocale)}>
      <option value="ar" lang="ar">العربية</option><option value="en" lang="en">English</option><option value="fr" lang="fr">Français</option>
    </select></label>
    <fieldset className="account-appearance"><legend>{t.appearance}</legend>{(['light','dark'] as const).map(mode=><label key={mode}>
      <input type="radio" name="personal-account-appearance" checked={appearance===mode} onChange={()=>setAppearance(mode)}/>
      <Icon name={mode==='light'?'sun':'moon'}/>{t[mode]}
    </label>)}</fieldset>
    <button disabled={busy}>{t.save}</button>
    {status&&<p role={status==='failed'?'alert':'status'}>{t[status]}</p>}
  </form></Panel>;
}

function HandoffPreference({locale,api,onNotificationChanged}:Pick<Props,'locale'|'api'|'onNotificationChanged'>) {
  const t=words[locale],path='/api/notification-preferences';
  const [model,setModel]=useState<{enabled:boolean;version:number}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    void api<{enabled:boolean;version:number}>(path).then(value=>{if(active)setModel(value);}).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[api]);
  async function save() {
    if(!model || busy)return;
    setBusy(true);setError(false);
    try {
      await api(path,{method:'PUT',body:JSON.stringify({enabled:model.enabled,version:model.version})});
      onNotificationChanged();
      setModel(await api(path));
    }catch{setError(true);}
    finally{setBusy(false);}
  }
  return <Panel title={t.inApp}><p className="quiet">{t.mandatory}</p>
    <fieldset className="account-handoff"><legend>{t.handoff}</legend>
      {model&&<><label><input type="checkbox" checked={model.enabled} disabled={busy} onChange={e=>setModel({...model,enabled:e.target.checked})}/>{t.handoff}</label>
        <button type="button" disabled={busy} onClick={()=>void save()}>{t.save}</button></>}
      {error&&<p className="error" role="alert">{t.failed}</p>}
    </fieldset>
  </Panel>;
}

function AccountNotifications({api,locale,user,onNotificationChanged}:Pick<Props,'api'|'locale'|'user'|'onNotificationChanged'>) {
  const [email,setEmail]=useState(false),[whatsapp,setWhatsApp]=useState(false);
  const [destinationRevision,setDestinationRevision]=useState(0);
  const [emailRevision,setEmailRevision]=useState(0);
  return <>
    <HandoffPreference api={api} locale={locale} onNotificationChanged={onNotificationChanged}/>
    <SLANotificationPreference api={api} locale={locale} userId={user.id}/>
    <LeadNotificationPreferences api={api} locale={locale} userId={user.id} onChanged={onNotificationChanged}/>
    <FollowUpNotificationPreference api={api} locale={locale} userId={user.id} onChanged={onNotificationChanged}/>
    <LeadNotificationPreferences financial api={api} locale={locale} userId={user.id} onChanged={onNotificationChanged}/>
    {user.role!=='AGENT'&&<OperationalNotificationControls api={api} locale={locale} view="preferences" onChanged={onNotificationChanged}/>}
    <details className="workspace-disclosure" onToggle={event=>setEmail(event.currentTarget.open)}>
      <summary>{{en:'Email',ar:'البريد الإلكتروني',fr:'E-mail'}[locale]}</summary>
      {email&&<><NotificationEmailDestination api={api} locale={locale} onChange={()=>setEmailRevision(n=>n+1)}/>
        <EmailPreferences key={emailRevision} api={api} locale={locale} user={user}/>
        {user.role==='AGENT'&&<EmailNotificationOutbox locale={locale} api={api} userId={user.id} eventLabel={eventLabel} canManage={false}/>}
      </>}
    </details>
    {user.role!=='SUPER_ADMIN'&&<details className="workspace-disclosure" onToggle={event=>setWhatsApp(event.currentTarget.open)}>
      <summary>{words[locale].whatsapp}</summary>
      {whatsapp&&<><StaffMessagingDestination api={api} locale={locale} onChanged={()=>setDestinationRevision(n=>n+1)}/>
        <PersonalStaffMessagingPreferences key={destinationRevision} api={api} locale={locale}/>
        {user.role==='AGENT'&&<StaffMessagingActivity api={api} locale={locale}/>}
      </>}
    </details>}
  </>;
}

export function PersonalAccount({api,locale,user,onPreferencesChanged,onPhotoChanged,onSessionEnded,onNotificationChanged,initialSection='profile'}:Props) {
  const t=words[locale];
  const [section,setSection]=useState<AccountSection>(initialSection),[account,setAccount]=useState<Account|null>(null);
  const [error,setError]=useState(false),[revision,setRevision]=useState(0);
  useEffect(()=>{setSection(initialSection);},[initialSection]);
  useEffect(()=>{
    let active=true;
    setError(false);
    void api<Account>(root).then(value=>{if(active)setAccount(value);}).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[api,user.id,revision]);
  return <section className="personal-account">
    <nav className="personal-account-nav" aria-label={t.account}>{sections.map(item=><button type="button" key={item}
      className="secondary" aria-current={section===item?'page':undefined} onClick={()=>setSection(item)}>{t[item]}</button>)}</nav>
    <div className="personal-account-content">
      {section==='profile'&&(account?<AccountProfile account={account} api={api} locale={locale} onPhotoChanged={url=>{
        setAccount(old=>old?{...old,profilePhotoUrl:url}:old);onPhotoChanged(url);
      }}/>:error?<p role="alert">{t.failed} <button className="link" onClick={()=>setRevision(n=>n+1)}>{t.retry}</button></p>:<p role="status">{t.loading}</p>)}
      {section==='security'&&<><PasswordChange api={api} locale={locale} onSessionEnded={onSessionEnded}/>
        <ActiveSessions api={api} locale={locale} onSessionEnded={onSessionEnded}/><Authenticator api={api} locale={locale}/>
        {user.role==='SUPER_ADMIN'&&<AuthenticatorPolicy api={api} locale={locale}/>}</>}
      {section==='notifications'&&<AccountNotifications api={api} locale={locale} user={user} onNotificationChanged={onNotificationChanged}/>}
      {section==='preferences'&&<InterfacePreferences api={api} locale={locale} onPreferencesChanged={onPreferencesChanged}/>}
    </div>
  </section>;
}
