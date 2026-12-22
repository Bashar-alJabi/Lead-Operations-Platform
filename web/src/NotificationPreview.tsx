import { useVisibleRefresh } from './useVisibleRefresh.js';
import {useEffect, useRef, useState} from 'react';
import {Icon} from './WorkspaceIcons';
import {ApiError} from './api';

const labels = {
  ar:{recent:'أحدث الإشعارات', all:'عرض كل الإشعارات', empty:'لا توجد إشعارات', loading:'جارٍ تحميل الإشعارات…', failed:'تعذّر تحميل الإشعارات', retry:'إعادة تحميل الإشعارات', unread:'غير مقروء', preferences:'تفضيلات الإشعارات'},
  en:{recent:'Recent notifications', all:'View all notifications', empty:'No notifications yet', loading:'Loading notifications…', failed:'Could not load notifications', retry:'Reload notifications', unread:'Unread', preferences:'Notification preferences'},
  fr:{recent:'Notifications récentes', all:'Voir toutes les notifications', empty:'Aucune notification', loading:'Chargement des notifications…', failed:'Impossible de charger les notifications', retry:'Recharger les notifications', unread:'Non lue', preferences:'Préférences de notification'},
} as const;
type Locale = keyof typeof labels;
type Item = {id:string;title:string;createdAt:string;isRead:boolean;mandatory:boolean};
type Result = {state:'loading'}|{state:'ready';items:Item[];unreadCount:number}|{state:'failed';retryAfter:number|null};

export function recentNotificationLabel(locale:Locale) { return labels[locale].recent; }

export function NotificationPreview({locale, api, onOpen, onPreferences}: {
  locale:Locale;
  api:<T>(path:string, options?:RequestInit)=>Promise<T>;
  onOpen:(id?:string)=>void;
  onPreferences:()=>void;
}) {
  const [revision,setRevision]=useState(0);
  const [result,setResult]=useState<Result>({state:'loading'});
  const t=labels[locale];

  const refresh=useRef<()=>Promise<void>>(async()=>{});
  useVisibleRefresh(result.state==='ready',()=>refresh.current());
  useEffect(()=>{
    const request=new AbortController();
    let timer:number|undefined;
    setResult({state:'loading'});
    const read=()=>api<{items:Item[];unreadCount:number}>(`/api/notifications?language=${locale}&limit=5&withUnreadCount=true`,{signal:request.signal}).then(feed=>{
      if(!request.signal.aborted)setResult({state:'ready',...feed});
    },failure=>{
      if(request.signal.aborted)return;
      const wait=failure instanceof ApiError&&failure.status===429 ? failure.retryAfter??30:null;
      setResult({state:'failed',retryAfter:wait});
      if(wait!==null)timer=window.setTimeout(()=>setResult({state:'failed',retryAfter:null}),wait*1000);
    });
    refresh.current=read;
    void read();
    return ()=>{request.abort();window.clearTimeout(timer);};
  },[api,locale,revision]);

  return <>
    <h2>{t.recent}{result.state==='ready'&&<small className="notification-preview-count">{t.unread} · {new Intl.NumberFormat(locale).format(result.unreadCount)}</small>}</h2>
    {result.state==='loading'&&<p role="status">{t.loading}</p>}
    {result.state==='failed'&&<div className="surface-preview-error"><p role="status">{t.failed}</p><button type="button" className="secondary"
      disabled={result.retryAfter!==null} onClick={()=>setRevision(value=>value+1)}>{t.retry}</button></div>}
    {result.state==='ready'&&(result.items.length===0?<p>{t.empty}</p>:<ul className="workspace-notification-preview">
      {result.items.map(item=><li key={item.id}><button type="button" className="workspace-popover-action" onClick={()=>onOpen(item.id)} data-unread={!item.isRead}>
        <Icon name={item.mandatory?'bolt':'bell'}/><span><strong dir="auto">{item.title}</strong>
          <small><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'})}</time>{!item.isRead&&<> · {t.unread}</>}</small>
        </span></button></li>)}
    </ul>)}
    <div className="workspace-popover-footer">
      <button type="button" className="secondary" onClick={()=>onOpen()}>{t.all}</button>
      <button type="button" className="link" onClick={onPreferences}>{t.preferences}</button>
    </div>
  </>;
}
