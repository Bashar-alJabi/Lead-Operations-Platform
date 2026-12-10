import {useEffect,useRef,useState} from 'react';
import {ApiError} from './api.js';

type Choice={id:string;name:string};
type Locale='ar'|'en'|'fr';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
const labels={
  ar:{search:'بحث',all:'الكل',empty:'لا توجد نتائج مطابقة',waiting:'جارٍ البحث',missing:'الاختيار الحالي'},
  en:{search:'Search',all:'All',empty:'No matching results',waiting:'Searching',missing:'Current selection'},
  fr:{search:'Rechercher',all:'Tous',empty:'Aucun résultat correspondant',waiting:'Recherche en cours',missing:'Sélection actuelle'},
};

export function LeadFilterSelect({title,searchLabel,locale,api,url,options,value,onChange}:{
  title:string;searchLabel:string;locale:Locale;api:Api;url:string;options:Choice[];value:string;onChange:(choice:Choice|null)=>void;
}){
  const t=labels[locale];
  const blockedUntil=useRef(0);
  const [query,setQuery]=useState('');
  const [open,setOpen]=useState(false);
  const [chosen,setChosen]=useState<Choice|null>(null);
  const [results,setResults]=useState<{query:string;items:Choice[];error?:string}|null>(null);
  const valueLabel=chosen?.id===value?chosen:options.find(item=>item.id===value);
  const resultQuery=url+query.trim();
  const matches=results?.query===resultQuery?results:null;
  const searching=open&&query.trim()!=='';
  const choices=searching?(matches?.items??[]):options;
  const actual=value&&!choices.some(item=>item.id===value)
    ? [valueLabel??{id:value,name:t.missing},...choices] : choices;
  useEffect(()=>{
    if(!searching)return;
    const request=new AbortController();
    const timer=window.setTimeout(async()=>{
      try{
        const answer=await api<{items:Choice[]}>(url+'&q='+encodeURIComponent(query.trim()),{signal:request.signal});
        if(!request.signal.aborted)setResults({query:resultQuery,items:answer.items});
      }catch(failure){
        if(request.signal.aborted)return;
        if(failure instanceof ApiError&&failure.status===429)blockedUntil.current=Date.now()+(failure.retryAfter??30)*1000;
        setResults({query:resultQuery,items:[],error:String(failure)});
      }
    },Math.max(280,blockedUntil.current-Date.now()));
    return ()=>{window.clearTimeout(timer);request.abort();};
  },[searching,resultQuery,api]);
  return <div className="lead-filter-lookup">
    <label>{title}<select aria-label={title} value={value} onChange={event=>{
      const selected=actual.find(item=>item.id===event.target.value)??null;
      setChosen(selected);onChange(selected);
    }}>
      <option value="">{t.all}</option>
      {actual.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <button className="link" type="button" aria-expanded={open} aria-label={searchLabel} onClick={()=>setOpen(!open)}>{t.search}</button>
    {open&&<div className="lead-lookup-search">
      <input type="search" autoFocus aria-label={searchLabel} value={query} maxLength={200} onChange={event=>setQuery(event.target.value)} />
      {searching&&<small aria-live="polite">{!matches?t.waiting:matches.error??(!choices.length?t.empty:'')}</small>}
    </div>}
  </div>;
}
