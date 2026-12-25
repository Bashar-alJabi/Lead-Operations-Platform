import { useEffect, useState } from 'react';
import { reasonText } from './reason-text';

type Locale = 'ar' | 'en' | 'fr';
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;
type Capability = 'COPILOT' | 'OPERATIONS' | 'SIMULATION' | 'AUTOMATION' | 'CUSTOMER_INFERENCE' | 'CUSTOMER_DISPATCH';
type Approval = {capability:Capability;version:number;enabled:boolean;current:boolean;staleConfiguration:boolean;
  pausedReason:string|null;outputTokensPerCall:number|null;mode?:'LIVE'|'SYNTHETIC';expiresAt?:string;reason?:string};
type Status = {transport:'OFF'|'SYNTHETIC'|'LIVE';canManage:boolean;contextHash:string;items:Approval[]};

const words = {
  ar:{title:'أذونات تشغيل AI',copilot:'المساعد البشري',operations:'تحليل العمليات',simulation:'محاكاة الحملة',automation:'استنتاج الأتمتة',
    customer:'استنتاج محادثات العملاء',dispatch:'إرسال رسائل العملاء',approve:'اعتماد الاستنتاج',approveSend:'اعتماد الإرسال',
    revoke:'سحب الاعتماد',reason:'سبب القرار',expires:'انتهاء الإذن',requests:'الطلبات في الساعة',tokens:'رموز المخرجات في الساعة',
    concurrency:'الطلبات المتزامنة',active:'الإذن سارٍ',off:'الإذن غير سارٍ',changed:'تغيّرت إعدادات الحملة',paused:'متوقف الآن:',perCall:(tokens:string,calls:string)=>`يحجز كل طلب حتى ${tokens} رمزًا، فيسمح هذا الحد بنحو ${calls} طلبًا في الساعة.`,reload:'تحديث أذونات AI',
    transportOff:'نقل البيانات إلى المزود معطّل من إعدادات التشغيل.',synthetic:'مسار اصطناعي معزول',live:'مسار المزود المصرّح به'},
  en:{title:'AI runtime approvals',copilot:'Human Copilot',operations:'Operations analysis',simulation:'Campaign simulation',automation:'Automation inference',
    customer:'Customer conversation inference',dispatch:'Customer message delivery',approve:'Approve inference',approveSend:'Approve delivery',
    revoke:'Revoke approval',reason:'Decision reason',expires:'Approval expires',requests:'Requests per hour',tokens:'Output tokens per hour',
    concurrency:'Concurrent requests',active:'Approval current',off:'Approval inactive',changed:'Campaign configuration changed',paused:'Paused now:',perCall:(tokens:string,calls:string)=>`Each request reserves up to ${tokens} tokens, so this limit allows about ${calls} requests an hour.`,reload:'Refresh AI approvals',
    transportOff:'Provider access is disabled in the deployment configuration.',synthetic:'Isolated synthetic transport',live:'Authorized provider transport'},
  fr:{title:'Autorisations d’exécution IA',copilot:'Copilote humain',operations:'Analyse des opérations',simulation:'Simulation de campagne',automation:'Inférence des automatisations',
    customer:'Inférence des conversations clients',dispatch:'Envoi de messages aux clients',approve:'Autoriser l’inférence',approveSend:'Autoriser l’envoi',
    revoke:'Révoquer l’autorisation',reason:'Motif de la décision',expires:'Expiration de l’autorisation',requests:'Requêtes par heure',tokens:'Jetons de sortie par heure',
    concurrency:'Requêtes simultanées',active:'Autorisation valide',off:'Autorisation inactive',changed:'La configuration de campagne a changé',paused:'En pause :',perCall:(tokens:string,calls:string)=>`Chaque requête réserve jusqu’à ${tokens} jetons ; cette limite permet environ ${calls} requêtes par heure.`,reload:'Actualiser les autorisations IA',
    transportOff:'L’accès au fournisseur est désactivé dans la configuration de déploiement.',synthetic:'Transport synthétique isolé',live:'Transport fournisseur autorisé'},
};

export function CampaignAIRuntime({campaignId,locale,api}:{campaignId:string;locale:Locale;api:Api}) {
  const t=words[locale],path=`/api/ai/campaigns/${campaignId}/runtime`;
  const [status,setStatus]=useState<Status|null>(null),[selection,setSelection]=useState<Capability>('COPILOT');
  const [reason,setReason]=useState(''),[expires,setExpires]=useState(''),[requests,setRequests]=useState(30);
  const [tokens,setTokens]=useState(30000),[concurrency,setConcurrency]=useState(1);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setStatus(null);setError('');
    void api<Status>(path,{signal:controller.signal}).then(result=>{if(!controller.signal.aborted)setStatus(result);})
      .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
    return ()=>controller.abort();
  },[api,path,retry]);

  const current=status?.items.find(item=>item.capability===selection);
  const name=(capability:Capability)=>({COPILOT:t.copilot,OPERATIONS:t.operations,SIMULATION:t.simulation,
    AUTOMATION:t.automation,CUSTOMER_INFERENCE:t.customer,CUSTOMER_DISPATCH:t.dispatch})[capability];
  async function save(enabled:boolean) {
    if(!status||!current)return;
    setBusy(true);setError('');
    try {
      await api(`${path}/${selection}`,{method:'PUT',body:JSON.stringify({version:current.version,enabled,reason:reason.trim(),
        ...(enabled?{contextHash:status.contextHash,expiresAt:new Date(expires).toISOString(),requestsPerHour:requests,
          ...(selection==='CUSTOMER_DISPATCH'?{}:{tokensPerHour:tokens}),concurrency}:{})})});
      setReason('');setStatus(await api<Status>(path));
    } catch(failure) {setError((failure as Error).message);} finally {setBusy(false);}
  }

  return <section data-campaign-ai-runtime>
    <h3>{t.title}</h3>
    {error&&<p role="alert" className="error">{error}</p>}
    <button type="button" className="secondary" disabled={busy} onClick={()=>setRetry(value=>value+1)}>{t.reload}</button>
    {status&&<>
      <p>{status.transport==='OFF'?t.transportOff:status.transport==='SYNTHETIC'?t.synthetic:t.live}</p>
      <ul>{status.items.map(item=><li key={item.capability}>
        {name(item.capability)} · {item.current?t.active:t.off}
        {item.staleConfiguration&&<> · {t.changed}</>}
        {item.pausedReason&&<span data-reason={item.pausedReason}> · {t.paused} {reasonText(item.pausedReason,locale)}</span>}
        {item.expiresAt&&<> · <time>{new Date(item.expiresAt).toLocaleString(locale)}</time></>}
        {item.reason&&<small>{item.reason}</small>}
      </li>)}</ul>
      {status.canManage&&<form className="workflow-form" onSubmit={event=>{event.preventDefault();void save(true);}}>
        <label>{t.title}<select aria-label={t.title} value={selection} disabled={busy} onChange={event=>setSelection(event.target.value as Capability)}>
          {status.items.map(item=><option key={item.capability} value={item.capability}>{name(item.capability)}</option>)}</select></label>
        <label>{t.reason}<input required minLength={3} maxLength={500} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)} /></label>
        <label>{t.expires}<input type="datetime-local" required disabled={busy} value={expires} onChange={event=>setExpires(event.target.value)} /></label>
        <label>{t.requests}<input type="number" required min={1} max={10000} disabled={busy} value={requests} onChange={event=>setRequests(event.target.valueAsNumber)} /></label>
        {selection!=='CUSTOMER_DISPATCH'&&<label>{t.tokens}<input type="number" required min={128} max={10000000} disabled={busy} value={tokens} onChange={event=>setTokens(event.target.valueAsNumber)} />
          {!!current?.outputTokensPerCall&&tokens>0&&<small>{t.perCall(current.outputTokensPerCall.toLocaleString(locale),
            Math.min(requests||0,Math.floor(tokens/current.outputTokensPerCall)).toLocaleString(locale))}</small>}</label>}
        <label>{t.concurrency}<input type="number" required min={1} max={20} disabled={busy} value={concurrency} onChange={event=>setConcurrency(event.target.valueAsNumber)} /></label>
        <button disabled={busy||reason.trim().length<3||!expires}>{selection==='CUSTOMER_DISPATCH'?t.approveSend:t.approve}</button>
        {current?.enabled&&<button className="secondary" type="button" disabled={busy||reason.trim().length<3} onClick={()=>void save(false)}>{t.revoke}</button>}
      </form>}
    </>}
  </section>;
}
