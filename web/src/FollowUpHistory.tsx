import { stateText } from './state-text.js';
import {useEffect,useRef,useState} from 'react';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Change={dueAt?:string;priority?:string;note?:string|null;status?:string};
type Row={id:string;event_type:string;actor_name:string|null;created_at:string;detail:Change&{before?:Change;after?:Change;reason?:string;outcome?:string}};
const words={ar:{history:'سجل المهمة',more:'سجل أقدم',error:'تعذّر تحميل سجل المهمة.',loading:'جاري تحميل السجل…',before:'قبل',after:'بعد',system:'النظام',CREATED:'إنشاء',UPDATED:'تعديل',COMPLETED:'إكمال',CANCELLED:'إلغاء',OWNER_CHANGED_BY_REASSIGNMENT:'تغيير المسؤول مع الإسناد',AUTOMATION_CREATED:'إنشاء بالأتمتة'},en:{history:'Task history',more:'Older task history',error:'Unable to load task history.',loading:'Loading task history…',before:'Before',after:'After',system:'System',CREATED:'Created',UPDATED:'Updated',COMPLETED:'Completed',CANCELLED:'Cancelled',OWNER_CHANGED_BY_REASSIGNMENT:'Owner changed by reassignment',AUTOMATION_CREATED:'Created by automation'},fr:{history:'Historique de la tâche',more:'Historique précédent',error:'Impossible de charger l’historique.',loading:'Chargement de l’historique…',before:'Avant',after:'Après',system:'Système',CREATED:'Création',UPDATED:'Modification',COMPLETED:'Achèvement',CANCELLED:'Annulation',OWNER_CHANGED_BY_REASSIGNMENT:'Responsable modifié par réattribution',AUTOMATION_CREATED:'Création automatisée'}} as const;
export function FollowUpHistory({id,version,locale,api,timezone}:{id:string;version:number;locale:'ar'|'en'|'fr';api:Api;timezone?:string}){
 const t=words[locale],epoch=useRef(0),[open,setOpen]=useState(false),[rows,setRows]=useState<Row[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 async function load(before?:string){const n=++epoch.current;setBusy(true);setError(false);try{const r=await api<{items:Row[];nextCursor:string|null}>('/api/followups/'+id+'/history?limit=25'+(before?'&before='+encodeURIComponent(before):''));if(n!==epoch.current)return;setRows(old=>before?[...old,...r.items]:r.items);setCursor(r.nextCursor);}catch{if(n===epoch.current){setRows([]);setCursor(null);setError(true);}}finally{if(n===epoch.current)setBusy(false);}}
 useEffect(()=>{epoch.current++;setRows([]);setCursor(null);setError(false);if(open)void load();return()=>{epoch.current++;};},[id,version,open]);
 const time=(value:string)=>new Date(value).toLocaleString(locale,{timeZone:timezone});
 function change(v:Change){return <span>{v.dueAt&&<time dateTime={v.dueAt}>{time(v.dueAt)}</time>} {stateText(v.priority,locale)} {stateText(v.status,locale)}{v.note&&<small>{v.note}</small>}</span>;}
 return <div data-follow-up-history>
  <button type="button" className="link" onClick={()=>setOpen(v=>!v)} aria-expanded={open}>{t.history}</button>
  {open&&<div>{busy&&<p role="status">{t.loading}</p>}{error&&<p role="alert">{t.error}</p>}
   <ul className="timeline">{rows.map(r=><li key={r.id}><strong>{t[r.event_type as keyof typeof t]??r.event_type}</strong>
    <small>{r.actor_name??t.system} · <time dateTime={r.created_at}>{time(r.created_at)}</time></small>
    {r.detail.before&&<p>{t.before}: {change(r.detail.before)}</p>}{r.detail.after?<p>{t.after}: {change(r.detail.after)}</p>:change(r.detail)}
    {(r.detail.reason||r.detail.outcome)&&<p><bdi>{r.detail.reason||r.detail.outcome}</bdi></p>}
   </li>)}</ul>
   {cursor&&<button type="button" disabled={busy} onClick={()=>void load(cursor)}>{t.more}</button>}
  </div>}
 </div>;
}
