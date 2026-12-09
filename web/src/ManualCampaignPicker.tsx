import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api.js';

type Api = <T>(path:string,options?:RequestInit)=>Promise<T>;
type Choice = { id:string; name:string; ready:boolean };
type Page = { items:Choice[];nextCursor:string|null };
type Locale = 'ar'|'en'|'fr';
const labels = {
  en:{search:'Search manual intake campaigns',choose:'Select',more:'More campaigns',loading:'Loading campaigns…',empty:'No active campaigns match.',error:'Could not load campaigns.',retry:'Retry campaign list',blocked:'manual intake unavailable'},
  fr:{search:'Rechercher les campagnes de saisie',choose:'Choisir',more:'Plus de campagnes',loading:'Chargement des campagnes…',empty:'Aucune campagne active correspondante.',error:'Impossible de charger les campagnes.',retry:'Réessayer la liste',blocked:'saisie indisponible'},
  ar:{search:'ابحث عن حملة للإدخال اليدوي',choose:'اختر',more:'المزيد من الحملات',loading:'جارٍ تحميل الحملات…',empty:'لا توجد حملات نشطة مطابقة.',error:'تعذّر تحميل الحملات.',retry:'إعادة تحميل الحملات',blocked:'الإدخال اليدوي غير متاح'},
} as const;

export function ManualCampaignPicker({branchId,campaignId,onSelect,label,locale,api}: {
  branchId:string;campaignId:string;onSelect:(id:string)=>void;label:string;locale:Locale;api:Api;
}) {
  const t=labels[locale];
  const [query,setQuery]=useState('');
  const [items,setItems]=useState<Choice[]>([]);
  const [chosen,setChosen]=useState<Choice>();
  const [cursor,setCursor]=useState<string|null>(null);
  const [failure,setFailure]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);

  async function load(next:string|null=null) {
    request.current?.abort();
    const active=new AbortController();
    request.current=active;
    setBusy(true);setFailure('');
    const params=new URLSearchParams({branchId,q:query.trim()});
    if (next) params.set('cursor',next);
    try {
      const page=await api<Page>('/api/leads/manual-campaigns?'+params,{signal:active.signal});
      if (active.signal.aborted) return;
      setItems(current=>next?[...current,...page.items]:page.items);setCursor(page.nextCursor);
      if (chosen) {
        const updated=page.items.find(item=>item.id===chosen.id);
        if (updated && !updated.ready) { setChosen(undefined);onSelect(''); }
      }
    } catch (error) {
      if (!active.signal.aborted) setFailure(error instanceof ApiError && error.status===429 ? error.message : t.error);
    }
    finally { if (!active.signal.aborted) setBusy(false); }
  }

  useEffect(()=>{
    request.current?.abort();
    setItems([]);setCursor(null);setBusy(true);setFailure('');
    const timer=window.setTimeout(()=>void load(),query.trim()?200:0);
    return ()=>{window.clearTimeout(timer);request.current?.abort();};
  },[branchId,query,api]);

  return <>
    <label>{t.search}<input type="search" maxLength={100} value={query} onChange={event=>setQuery(event.target.value)} /></label>
    <label>{label}<select required value={campaignId} disabled={busy && !items.length && !chosen}
      onChange={event=>{const id=event.target.value;setChosen(items.find(item=>item.id===id)??(chosen?.id===id?chosen:undefined));onSelect(id);}}>
      <option value="">{t.choose}</option>
      {chosen && !items.some(item=>item.id===chosen.id) && <option value={chosen.id}>{chosen.name}</option>}
      {items.map(item=><option key={item.id} value={item.id} disabled={!item.ready}>{item.name}{item.ready?'':` · ${t.blocked}`}</option>)}
    </select></label>
    {busy && <p role="status">{t.loading}</p>}
    {failure && <p role="alert">{failure} <button type="button" className="secondary" onClick={()=>void load(cursor)}>{t.retry}</button></p>}
    {!busy && !failure && !items.length && <p>{t.empty}</p>}
    {cursor && <button type="button" disabled={busy} className="secondary" onClick={()=>void load(cursor)}>{t.more}</button>}
  </>;
}
