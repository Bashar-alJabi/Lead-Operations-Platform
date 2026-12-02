import {useEffect,useRef,useState} from 'react';import type {NotificationApi,NotificationLocale} from './NotificationCenter.js';
const words={en:{label:'In-App SLA response alerts',note:'Critical response alerts stay enabled in the platform for authorized staff.'},ar:{label:'تنبيهات مدة الاستجابة داخل المنصة',note:'تبقى تنبيهات الاستجابة الحرجة مفعلة داخل المنصة للموظفين المخوّلين.'},fr:{label:'Alertes de délai de réponse dans la plateforme',note:'Les alertes de réponse critiques restent actives dans la plateforme pour le personnel autorisé.'}};
type Preference={enabled:boolean;version:number};
export function SLANotificationPreference({api,locale,userId}:{api:NotificationApi;locale:NotificationLocale;userId:string}){
 const t=words[locale],root='/api/notification-preferences/AI_HANDOFF_SLA_EXCEEDED',[value,setValue]=useState<Preference|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),epoch=useRef(0);
 useEffect(()=>{void read();return()=>{++epoch.current;};},[locale,userId]);
 async function read(){const n=++epoch.current;setValue(null);setError('');setBusy(true);try{const r=await api<Preference>(root);if(n===epoch.current)setValue(r);}catch(e){if(n===epoch.current)setError(String(e));}finally{if(n===epoch.current)setBusy(false);}}
 return <fieldset data-sla-notification-preferences style={{minWidth:0}}><legend>{t.label}</legend><p>{t.note}</p><button disabled={busy} onClick={()=>void read()}>{{en:'Reload SLA alert preference',ar:'إعادة تحميل تفضيل SLA',fr:'Recharger la préférence SLA'}[locale]}</button>{error&&<p role="alert">{error}</p>}{value&&<label style={{display:'flex',alignItems:'center',gap:'.5rem'}}><input type="checkbox" aria-label={t.label} style={{width:'auto'}} disabled checked={value.enabled}/>{t.label}</label>}</fieldset>;
}
