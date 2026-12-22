import {useEffect,useRef,useState} from 'react';
import {ApiError} from './api.js';
import {leadLabel} from './LeadLabels.js';

type Locale='ar'|'en'|'fr';
type Total={mode:'LIVE'|'TEST';currency:string;amount:string;payments:string;enrollments:string};
const words={
  ar:{title:'ملخص المبالغ المؤكدة',mode:'الوضع',amount:'المبلغ المؤكد',payments:'الدفعات',enrollments:'التسجيلات',empty:'لا مدفوعات مؤكدة ضمن نطاقك.',failed:'تعذّر تحديث الملخص.',refresh:'تحديث الملخص'},
  en:{title:'Confirmed payment summary',mode:'Mode',amount:'Confirmed amount',payments:'Payments',enrollments:'Enrollments',empty:'No confirmed payments in your scope.',failed:'Could not refresh the summary.',refresh:'Refresh summary'},
  fr:{title:'Résumé des paiements confirmés',mode:'Mode',amount:'Montant confirmé',payments:'Paiements',enrollments:'Inscriptions',empty:'Aucun paiement confirmé dans votre périmètre.',failed:'Impossible d’actualiser le résumé.',refresh:'Actualiser le résumé'},
};

export function LeadFinancialSummary({leadId,locale,active,api,onRead}:{
  leadId:string;locale:Locale;active:boolean;onRead:(allowed:boolean)=>void;api:<T>(path:string,options?:RequestInit)=>Promise<T>;
}){
  const t=words[locale];
  const [rows,setRows]=useState<Total[]|null>(null);
  const [failed,setFailed]=useState(false);
  const [waiting,setWaiting]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const retryAt=useRef(0);
  const [limited,setLimited]=useState(false);
  useEffect(()=>{
    if(!active)return;
    let timer:number|undefined,pending:AbortController|undefined;
    let alive=true,earliest=retryAt.current;
    async function read(){
      if(!alive||document.hidden||pending)return;
      if(Date.now()<earliest){schedule(earliest-Date.now());return;}
      const controller=new AbortController();
      pending=controller;
      setLimited(false);
      setWaiting(true);
      try{
        const {items}=await api<{items:Total[]}>(`/api/leads/${leadId}/financial-summary`,{signal:controller.signal});
        if(alive){setRows(items);setFailed(false);onRead(true);}
        earliest=Date.now()+30_000;
      }catch(failure){
        if(!alive)return;
        if(failure instanceof ApiError&&(failure.status===401||failure.status===403||failure.status===404)){setRows(null);onRead(false);}
        earliest=Date.now()+30_000;
        if(failure instanceof ApiError&&failure.status===429){
          earliest=Date.now()+(failure.retryAfter??30)*1000;
          retryAt.current=earliest;
          setLimited(true);
        }
        setFailed(true);
      }finally{
        pending=undefined;
        if(alive){setWaiting(false);schedule(earliest-Date.now());}
      }
    }
    function schedule(delay:number){window.clearTimeout(timer);if(alive&&!document.hidden)timer=window.setTimeout(read,Math.max(0,delay));}
    function wake(){if(!document.hidden)void read();else window.clearTimeout(timer);}
    document.addEventListener('visibilitychange',wake);
    void read();
    return ()=>{alive=false;pending?.abort();window.clearTimeout(timer);document.removeEventListener('visibilitychange',wake);};
  },[active,api,leadId,refresh,onRead]);
  const integer=(value:string)=>new Intl.NumberFormat(locale).format(BigInt(value));
  return <section className="panel lead-financial-summary"><h3>{t.title}</h3>
    <button type="button" className="secondary" disabled={waiting||limited} onClick={()=>setRefresh(value=>value+1)}>{t.refresh}</button>
    {failed&&<p role="alert" className="error">{t.failed}</p>}
    {rows?.length===0&&<p>{t.empty}</p>}
    {!!rows?.length&&<div className="table-scroll"><table><thead><tr>{[t.mode,t.amount,t.payments,t.enrollments].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.mode+row.currency}>
        <td>{leadLabel(row.mode,locale)}</td><td><bdi>{row.amount} {row.currency}</bdi></td>
        <td>{integer(row.payments)}</td><td>{integer(row.enrollments)}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
