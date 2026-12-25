import { useEffect,useState } from 'react';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Locale='ar'|'fr'|'en';
const labels={
  ar:{ title:'طلبات وصلت أثناء توقف الحملة',count:'بانتظار المراجعة',oldest:'أقدم طلب',kept:'حُفظت كاملة. لم يُنشأ منها عميل محتمل ولم يُرسل أي شيء.',
    stopped:'فعّل الحملة أولًا، ثم تابع المعالجة من هنا.',ready:'المتابعة تنشئ العملاء المحتملين وتوزعهم بإعداد الحملة الحالي، وقد تبدأ خطوات التواصل المفعّلة. راجع الطلبات القديمة في قائمة بيانات المصدر قبل المتابعة.',
    reason:'سبب المتابعة',action:'متابعة معالجة الطلبات',done:'بدأت معالجة',left:'بقي' },
  en:{ title:'Requests that arrived while the campaign was stopped',count:'Waiting for review',oldest:'Oldest request',kept:'They were kept in full. No lead was created and nothing was sent.',
    stopped:'Activate the campaign first, then continue them here.',ready:'Continuing creates the leads, routes them with the current campaign setup and may start the enabled contact steps. Check old requests in the source submissions list first.',
    reason:'Reason for continuing',action:'Continue these requests',done:'Processing started for',left:'Remaining' },
  fr:{ title:'Demandes reçues pendant l’arrêt de la campagne',count:'En attente de vérification',oldest:'Demande la plus ancienne',kept:'Elles sont conservées intégralement. Aucun prospect créé, rien envoyé.',
    stopped:'Activez d’abord la campagne, puis poursuivez ici.',ready:'La poursuite crée les prospects, les attribue selon la configuration actuelle et peut lancer les étapes de contact activées. Vérifiez d’abord les demandes anciennes dans la liste des soumissions.',
    reason:'Motif de la poursuite',action:'Poursuivre ces demandes',done:'Traitement lancé pour',left:'Restantes' },
} as const;

// Shown only when there is something to decide, so a campaign without waiting requests stays uncluttered.
export function CampaignWaitingRequests({ campaignId,active,locale,api,onContinued }:{ campaignId:string;active:boolean;locale:Locale;api:Api;onContinued:()=>void }) {
  const t=labels[locale];const [waiting,setWaiting]=useState<{ total:number;oldest:string|null }|null>(null);
  const [reason,setReason]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
  useEffect(()=> {
    let current=true;
    void api<{ total:number;oldest:string|null }>('/api/sources/submissions/waiting?campaignId='+campaignId)
      .then((value)=> { if (current) setWaiting(value); }).catch((failure)=> { if (current) setError(String(failure)); });
    return ()=> { current=false; };
  },[campaignId,active]);
  async function proceed() {
    setBusy(true);setError('');setNotice('');
    try {
      const result=await api<{ continued:number;remaining:number }>('/api/sources/submissions/continue-waiting',{ method:'POST',body:JSON.stringify({ campaignId,reason }) });
      setNotice(`${t.done} ${result.continued} · ${t.left}: ${result.remaining}`);setWaiting((old)=>({ total:result.remaining,oldest:result.remaining ? old?.oldest ?? null : null }));
      if (!result.remaining) setReason('');
      onContinued();
    } catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }
  if (!waiting?.total && !notice && !error) return null;
  return <section className="panel" data-waiting-requests={waiting?.total ?? 0}><h3>{t.title}</h3>
    {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!!waiting?.total && <><p><strong>{t.count}: {waiting.total}</strong>{waiting.oldest && <> · {t.oldest}: <time dateTime={waiting.oldest}>{new Date(waiting.oldest).toLocaleString(locale)}</time></>}</p>
      <p>{t.kept}</p><p>{active ? t.ready : t.stopped}</p>
      {active && <><label>{t.reason}<input maxLength={500} disabled={busy} value={reason} onChange={(event)=>setReason(event.target.value)}/></label>
        <button type="button" disabled={busy || !reason.trim()} onClick={()=>void proceed()}>{t.action}</button></>}</>}
  </section>;
}
