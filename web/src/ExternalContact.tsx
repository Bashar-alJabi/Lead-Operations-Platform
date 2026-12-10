import {useEffect,useRef,useState} from 'react';
import {ApiError} from './api.js';

type Locale='ar'|'en'|'fr';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Channel='WHATSAPP'|'PHONE';
type Policy={whatsapp:boolean;phone:boolean;version:number};
type ContactOptions={policy:Policy;pending:{id:string;channel:Channel;conversationId:string}|null;canStart:boolean;canFinish:boolean};
const outcomes=['REACHED','NO_REPLY','CALLBACK','NOT_CONTACTED'] as const;
const words={
  ar:{policy:'سياسة التواصل الخارجي',label:'التواصل خارج المنصة',WHATSAPP:'واتساب خارجي',PHONE:'مكالمة هاتفية',
    policyNote:'يتيح الإعداد للموظف المتحكم فتح التطبيق الخارجي وتسجيل النتيجة في سجل العميل المحتمل.',
    start:'تجهيز التواصل',launch:'فتح التطبيق الخارجي',phoneConsent:'مصدر الموافقة على الاتصال الهاتفي',outcome:'النتيجة',note:'ملاحظة اختيارية',
    save:'حفظ',retry:'إعادة التحميل',unavailable:'التواصل الخارجي غير متاح ضمن حالة المحادثة أو سياسة المؤسسة الحالية.',
    missing:'سجّل نتيجة التواصل قبل إغلاق المحادثة أو إعادة التحكم الآلي.',openOther:'سجّل النتيجة من المحادثة التي بدأت منها.',
    results:['تم التواصل','لم يرد العميل','طلب معاودة الاتصال','لم يبدأ التواصل'],saved:'حُفظت النتيجة'},
  en:{policy:'External contact policy',label:'Contact outside the platform',WHATSAPP:'External WhatsApp',PHONE:'Phone call',
    policyNote:'Staff controlling the conversation can open an external app and record the outcome in the lead activity.',
    start:'Prepare contact',launch:'Open external app',phoneConsent:'Source of phone consent',outcome:'Outcome',note:'Optional note',
    save:'Save',retry:'Reload',unavailable:'External contact is unavailable under the current conversation state or organization policy.',
    missing:'Record the outcome before closing the conversation or returning control to AI.',openOther:'Record the outcome in the conversation where contact was prepared.',
    results:['Reached','No reply','Callback requested','Contact not initiated'],saved:'Outcome recorded'},
  fr:{policy:'Politique de contact externe',label:'Contacter hors plateforme',WHATSAPP:'WhatsApp externe',PHONE:'Appel téléphonique',
    policyNote:'Le personnel chargé de la conversation peut ouvrir une application externe et consigner le résultat dans l’activité.',
    start:'Préparer le contact',launch:'Ouvrir l’application externe',phoneConsent:'Source du consentement téléphonique',outcome:'Résultat',note:'Note facultative',
    save:'Enregistrer',retry:'Recharger',unavailable:'Le contact externe est indisponible pour cette conversation ou selon la politique actuelle.',
    missing:'Consignez le résultat avant de clore la conversation ou de rendre le contrôle à l’IA.',openOther:'Consignez le résultat dans la conversation où le contact a été préparé.',
    results:['Contact établi','Sans réponse','Rappel demandé','Contact non lancé'],saved:'Résultat enregistré'},
};

function contactError(error:unknown,locale:Locale){
  if(!(error instanceof ApiError))return String(error);
  if(error.code==='EXTERNAL_CONTACT_OUTCOME_REQUIRED')return words[locale].missing;
  return error.code.startsWith('EXTERNAL_CONTACT')?words[locale].unavailable:String(error);
}

export function ExternalContactPolicy({locale,api}:{locale:Locale;api:Api}){
  const t=words[locale],path='/api/governance/external-contact';
  const [policy,setPolicy]=useState<Policy|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function load(save=false){
    setBusy(true);setError('');
    try{setPolicy(await api<Policy>(path,save?{method:'PUT',body:JSON.stringify(policy)}:undefined));}
    catch(failure){setError(String(failure));}
    finally{setBusy(false);}
  }
  return <details className="panel" onToggle={event=>{if(event.currentTarget.open&&!policy&&!busy)void load();}}>
    <summary>{t.policy}</summary><p>{t.policyNote}</p>
    {error&&<p role="alert" className="error">{error}</p>}
    {policy&&<form className="workflow-form" onSubmit={event=>{event.preventDefault();void load(true);}}>
      <label className="check-row"><input type="checkbox" checked={policy.whatsapp}
        onChange={event=>setPolicy({...policy,whatsapp:event.target.checked})}/>{t.WHATSAPP}</label>
      <label className="check-row"><input type="checkbox" checked={policy.phone}
        onChange={event=>setPolicy({...policy,phone:event.target.checked})}/>{t.PHONE}</label>
      <button disabled={busy}>{t.save}</button>
    </form>}
    <button className="secondary" disabled={busy} onClick={()=>void load()}>{t.retry}</button>
  </details>;
}

export function ExternalContact({locale,api,conversationId,revision,onRecorded}:{
  locale:Locale;api:Api;conversationId:string;revision:number;onRecorded:()=>void;
}){
  const t=words[locale],path='/api/conversations/'+conversationId+'/external-contact';
  const [open,setOpen]=useState(false);
  const [options,setOptions]=useState<ContactOptions|null>(null);
  const [phoneSource,setPhoneSource]=useState('');
  const [choice,setChoice]=useState<Channel|null>(null);
  const [outcome,setOutcome]=useState<typeof outcomes[number]>('REACHED');
  const [note,setNote]=useState('');
  const [link,setLink]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const requestId=useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(!open)return;
    const request=new AbortController();
    void api<ContactOptions>(path,{signal:request.signal}).then(result=>{
      if(!request.signal.aborted)setOptions(result);
    }).catch(failure=>{if(!request.signal.aborted)setError(contactError(failure,locale));});
    return ()=>request.abort();
  },[open,path,revision,api]);
  async function submit(finish:boolean){
    if(finish?!options?.pending:!choice)return;
    setBusy(true);setError('');setNotice('');
    try {
      if(finish){
        await api(path,{method:'PUT',body:JSON.stringify({attemptId:options!.pending!.id,outcome,note:note.trim()})});
        requestId.current=undefined;setLink(undefined);setChoice(null);setNote('');setPhoneSource('');
        setNotice(t.saved);onRecorded();
      }else{
        const id=requestId.current??=crypto.randomUUID();
        const result=await api<{url:string}>(path,{method:'POST',body:JSON.stringify({
          requestId:id,channel:choice,...(choice==='PHONE'?{phoneConsentSource:phoneSource.trim()}:{}),
        })});
        setLink(result.url);
      }
      setOptions(await api<ContactOptions>(path));
    }catch(failure){setError(contactError(failure,locale));}
    finally{setBusy(false);}
  }
  const channels:Channel[]=[];
  if(options?.policy.whatsapp)channels.push('WHATSAPP');
  if(options?.policy.phone)channels.push('PHONE');
  return <details className="panel external-contact" onToggle={event=>{
    setOpen(event.currentTarget.open);
    if(!event.currentTarget.open)setLink(undefined);
  }}>
    <summary>{t.label}</summary>
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {options?.canStart&&!options.pending&&channels.length>0&&<form className="workflow-form" onSubmit={event=>{event.preventDefault();void submit(false);}}>
      <label>{t.label}<select value={choice??''} required onChange={event=>{
        requestId.current=undefined;setChoice((event.target.value||null) as Channel|null);
      }}><option value="">—</option>{channels.map(channel=><option key={channel} value={channel}>{t[channel]}</option>)}</select></label>
      {choice==='PHONE'&&<label>{t.phoneConsent}<input value={phoneSource} onChange={event=>setPhoneSource(event.target.value)} required minLength={3} maxLength={500}/></label>}
      <button disabled={busy||!choice}>{t.start}</button>
    </form>}
    {options&&!options.pending&&(!options.canStart||!channels.length)&&<p>{t.unavailable}</p>}
    {options?.pending&&<p>{options.pending.conversationId!==conversationId?t.openOther:t.missing}</p>}
    {link&&<a href={link} className="link" target="_blank" rel="noopener noreferrer">{t.launch}</a>}
    {options?.canFinish&&options.pending?.conversationId===conversationId&&
      <form className="workflow-form" onSubmit={event=>{event.preventDefault();void submit(true);}}>
        <label>{t.outcome}<select value={outcome} onChange={event=>setOutcome(event.target.value as typeof outcome)}>
          {outcomes.map((item,index)=><option key={item} value={item}>{t.results[index]}</option>)}
        </select></label>
        <label>{t.note}<input maxLength={1000} value={note} onChange={event=>setNote(event.target.value)}/></label>
        <button disabled={busy}>{t.save}</button>
      </form>}
  </details>;
}
