import { useEffect,useState } from 'react';
import { ApiError } from './api.js';
import type { NotificationApi,NotificationLocale } from './NotificationCenter.js';

const words={
  ar:{title:'بريد الإشعارات المخصص',fallback:'تصل الإشعارات حاليًا إلى عنوان حسابك.',email:'عنوان البريد',send:'إرسال رمز التحقق',code:'رمز التحقق',confirm:'تحقق واستخدم هذا العنوان',remove:'العودة إلى بريد الحساب',sent:'أُرسل الرمز. تنتهي صلاحيته بعد 10 دقائق.',invalid:'الرمز غير صحيح أو منتهي الصلاحية.',unavailable:'إرسال رمز التحقق غير متاح حاليًا.',retry:'تم بلوغ حد المحاولات. حاول لاحقًا.',load:'تعذر تحميل عنوان الإشعارات.'},
  en:{title:'Dedicated notification email',fallback:'Notifications currently use your account email.',email:'Email address',send:'Send verification code',code:'Verification code',confirm:'Verify and use this address',remove:'Use account email',sent:'Code sent. It expires in 10 minutes.',invalid:'The code is incorrect or expired.',unavailable:'Verification delivery is currently unavailable.',retry:'Too many attempts. Try again later.',load:'Could not load the notification address.'},
  fr:{title:'Adresse e-mail dédiée aux notifications',fallback:'Les notifications utilisent actuellement votre adresse de compte.',email:'Adresse e-mail',send:'Envoyer un code de vérification',code:'Code de vérification',confirm:'Vérifier et utiliser cette adresse',remove:'Utiliser l’adresse du compte',sent:'Code envoyé. Il expire dans 10 minutes.',invalid:'Le code est incorrect ou expiré.',unavailable:'L’envoi du code est actuellement indisponible.',retry:'Trop de tentatives. Réessayez plus tard.',load:'Impossible de charger l’adresse de notification.'},
};
type Destination={address:string|null;verifiedAt:string|null};
const path='/api/notification-email/destination';
const hasCode={ar:'لدي رمز تحقق',en:'I have a verification code',fr:'J’ai un code de vérification'};

export function NotificationEmailDestination({api,locale,onChange}:{api:NotificationApi;locale:NotificationLocale;onChange:()=>void}) {
  const t=words[locale];
  const [active,setActive]=useState<Destination>(),[address,setAddress]=useState(''),[pending,setPending]=useState<{address:string;sent:boolean}>(),
    [code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void api<Destination>(path).then(value=>{if(active)setActive(value);}).catch(()=>{if(active)setError('load');});
    return ()=>{active=false;};
  },[api]);
  async function run(action:()=>Promise<void>){
    setError('');setBusy(true);
    try { await action(); }
    catch(failure) {
      setError(failure instanceof ApiError&&failure.status===429?'retry':
        failure instanceof ApiError&&failure.status===409?'invalid':'unavailable');
    }
    finally { setBusy(false); }
  }
  const clear=()=>{setAddress('');setCode('');setPending(undefined);};
  return <section className="panel form-panel" aria-label={t.title}>
    <h3>{t.title}</h3>
    {!active&&!error&&<progress aria-label={t.title}/>}
    {active&&<>
      <p>{active.address?<bdi>{active.address}</bdi>:t.fallback}</p>
      <form onSubmit={event=>{event.preventDefault();
        if((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='existing'){
          setPending({address:address.trim(),sent:false});setError('');return;
        }
        void run(async()=>{
        await api(path+'/verification',{method:'POST',body:JSON.stringify({address:address.trim(),locale})});
        setPending({address:address.trim(),sent:true});setCode('');
      });}}>
        <label>{t.email}<input type="email" autoComplete="email" dir="ltr" maxLength={254} required disabled={busy}
          value={address} onChange={event=>{setAddress(event.target.value);setPending(undefined);setCode('');}}/></label>
        <div className="actions">
          <button className="secondary" disabled={busy}>{t.send}</button>
          {!pending&&<button value="existing" className="link" disabled={busy}>{hasCode[locale]}</button>}
        </div>
      </form>
      {pending&&<form onSubmit={event=>{event.preventDefault();void run(async()=>{
        const destination=await api<Destination>(path,{method:'PUT',body:JSON.stringify({address:pending.address,code})});
        setActive(destination);clear();onChange();
      });}}>
        {pending.sent&&<p role="status">{t.sent}</p>}
        <label>{t.code}<input inputMode="numeric" autoComplete="one-time-code" dir="ltr" pattern="[0-9]{6}" maxLength={6}
          required disabled={busy} value={code} onChange={event=>setCode(event.target.value)}/></label>
        <button disabled={busy}>{t.confirm}</button>
      </form>}
      {active.address&&<button className="secondary" disabled={busy} onClick={()=>void run(async()=>{
        await api(path,{method:'DELETE'});setActive({address:null,verifiedAt:null});clear();onChange();
      })}>{t.remove}</button>}
    </>}
    {error&&<p role="alert">{t[error as keyof typeof t]}</p>}
  </section>;
}
