import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Appearance} from './Appearance';
import {Icon, type IconName} from './WorkspaceIcons';

const icons = {
  dashboard:'dashboard', leads:'leads', contacts:'people', contactReviews:'shield', followups:'clock', notifications:'bell',
  campaigns:'campaign', fields:'field', branches:'building', users:'people', automations:'bolt', analytics:'chart',
  operationsAssistant:'spark', aiSetup:'spark', integrationCatalog:'plug', emailSetup:'mail', identityEmail:'mail',
  messagingSetup:'chat', metaSources:'source', genericSources:'source', paymentSetup:'money', googleSetup:'table',
  audit:'shield', profile:'user',
} satisfies Record<string,IconName>;
export type WorkspacePage = keyof typeof icons;
type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
type Locale = 'ar' | 'en' | 'fr';
const groups = {
  work:['dashboard','leads','contacts','followups','notifications','contactReviews'],
  manage:['campaigns','fields','branches','users','automations'],
  intelligence:['analytics','operationsAssistant','aiSetup'],
  connections:['integrationCatalog','messagingSetup','metaSources','genericSources','paymentSetup','googleSetup','emailSetup','identityEmail'],
  account:['audit','profile'],
} satisfies Record<string,WorkspacePage[]>;
type Group = keyof typeof groups;
const words = {
  ar:{work:'العمل اليومي',manage:'الإدارة',intelligence:'التحليل والذكاء',connections:'الربط',account:'الحساب والأمان',
    workspace:'التنقل في المنصة', menu:'قائمة التنقل', compact:'عرض مختصر للقائمة', find:'انتقال سريع', noMatches:'لا توجد وجهة مطابقة', close:'إغلاق',
    skip:'انتقل إلى المحتوى', unread:'إشعارات غير مقروءة', openNotifications:'فتح مركز الإشعارات', SUPER_ADMIN:'المسؤول العام', MANAGER:'مدير الفرع', AGENT:'وكيل مبيعات', organization:'المؤسسة', branch:'نطاق الفرع'},
  en:{work:'Daily work',manage:'Management',intelligence:'Intelligence',connections:'Connections',account:'Account & security',
    workspace:'Workspace navigation', menu:'Navigation menu', compact:'Compact sidebar', find:'Jump to a workspace', noMatches:'No matching destination', close:'Close',
    skip:'Skip to content', unread:'Unread notifications', openNotifications:'Open notification center', SUPER_ADMIN:'Super Admin', MANAGER:'Branch Manager', AGENT:'Sales Agent', organization:'Organization', branch:'Branch scope'},
  fr:{work:'Travail quotidien',manage:'Gestion',intelligence:'Intelligence',connections:'Connexions',account:'Compte et sécurité',
    workspace:'Navigation principale', menu:'Menu de navigation', compact:'Menu compact', find:'Accès rapide', noMatches:'Aucune destination correspondante', close:'Fermer',
    skip:'Aller au contenu', unread:'Notifications non lues', openNotifications:'Ouvrir le centre de notifications', SUPER_ADMIN:'Super administrateur', MANAGER:'Responsable d’agence', AGENT:'Commercial', organization:'Organisation', branch:'Périmètre de l’agence'},
};
const agents = new Set<WorkspacePage>(['dashboard','leads','contacts','profile','followups','notifications','analytics','operationsAssistant']);

export function Brand({label}: {label:string}) {
  return <div className="workspace-brand"><span className="workspace-mark"><Icon name="mark"/></span><strong>{label}</strong></div>;
}

export function WorkspaceShell({locale, user, branchName, page, title, labels, language, unread, busy, onNavigate, onRefresh, onSignOut, children}: {
  locale:Locale;
  user:{name:string;role:Role};
  branchName?:string;
  page:WorkspacePage;
  title:string;
  labels:Record<WorkspacePage|'app'|'logout'|'retry',string>;
  language:ReactNode;
  unread:boolean;
  busy:boolean;
  onNavigate:(page:WorkspacePage)=>boolean;
  onRefresh:()=>void;
  onSignOut:()=>void;
  children:ReactNode;
}) {
  const t=words[locale];
  const [compact,setCompact]=useState(false);
  const [mobileNav,setMobileNav]=useState(false);
  const [barStuck,setBarStuck]=useState(false);
  const frameStart=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const marker=frameStart.current;
    if(!marker)return;
    const observer=new IntersectionObserver(([entry])=>{
      if (entry) setBarStuck(!entry.isIntersecting&&entry.boundingClientRect.top<0);
    });
    observer.observe(marker);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{setMobileNav(false);window.scrollTo(0,0);},[page]);
  const [query,setQuery]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const results=useRef<HTMLDivElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const nav=useRef<HTMLElement>(null);
  const mobileToggle=useRef<HTMLButtonElement>(null);
  const visible = (Object.entries(groups) as [Group,WorkspacePage[]][]).map(([group,items]) => [
    group, items.filter(item=>user.role!=='AGENT'||agents.has(item)),
  ] as const).filter(([,items])=>items.length);
  const currentGroup=visible.find(([,items])=>items.includes(page))?.[0];
  const options=visible.flatMap(([group,items])=>items.map(item=>({group,item}))).filter(({item})=>
    labels[item].toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)));
  function openCommand() {
    if(dialog.current?.open)return;
    dialog.current?.showModal();
    search.current?.focus();
  }
  function visit(item:WorkspacePage) {
    dialog.current?.close();
    if(onNavigate(item)){
      setMobileNav(false);
      requestAnimationFrame(()=>heading.current?.focus({preventScroll:true}));
    }
  }
  useEffect(()=>{
    function onKey(event:KeyboardEvent){
      if(event.key.toLowerCase()==='k'&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!document.querySelector('dialog[open]')){
        event.preventDefault();
        openCommand();
      }
      if(event.key==='Escape'&&mobileNav&&!dialog.current?.open){setMobileNav(false);mobileToggle.current?.focus();}
    }
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[mobileNav]);
  useEffect(()=>{if(mobileNav)nav.current?.querySelector('button')?.focus();},[mobileNav]);
  const initials=user.name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase(locale);
  return <div className="app-shell" data-compact={compact} data-nav-open={mobileNav} data-workspace={page}>
    <a className="workspace-skip" href="#workspace-content">{t.skip}</a>
    <aside className="sidebar" id="workspace-sidebar">
      <div className="sidebar-heading"><Brand label={labels.app}/><button type="button" className="icon-button desktop-collapse" aria-label={t.compact}
        aria-pressed={compact} title={t.compact} onClick={()=>setCompact(value=>!value)}><Icon name="side"/></button></div>
      <div className="workspace-scope"><Icon name="building"/><span>{branchName ?? (user.role==='SUPER_ADMIN'?t.organization:t.branch)}</span></div>
      <nav ref={nav} aria-label={t.workspace}>{visible.map(([group,items])=><div className="nav-group" key={group}>
        <p>{t[group]}</p>
        {items.map(item=><button key={item} type="button" aria-label={labels[item]} aria-current={page===item?'page':undefined}
          title={labels[item]} className={page===item?'selected':undefined} onClick={()=>visit(item)}>
          <Icon name={icons[item]}/><span className="nav-label">{labels[item]}</span>
          {item==='notifications'&&unread&&<span className="unread-dot" role="status" aria-label={t.unread}/>}
        </button>)}
      </div>)}</nav>
      <div className="sidebar-bottom">
        <span className="account-avatar" aria-hidden="true">{initials}</span>
        <div className="user-block"><strong dir="auto">{user.name}</strong><span>{t[user.role]}</span></div>
        <button type="button" className="icon-button desktop-signout" onClick={onSignOut} aria-label={labels.logout} title={labels.logout}><Icon name="exit"/></button>
      </div>
    </aside>
    <div className="workspace-frame">
      <span className="workspace-frame-start" aria-hidden="true" ref={frameStart}/>
      <div className="workspace-topbar" data-stuck={barStuck}>
        <button ref={mobileToggle} className="icon-button mobile-nav-toggle" type="button" aria-label={t.menu}
          aria-controls="workspace-sidebar" aria-expanded={mobileNav} onClick={()=>setMobileNav(value=>!value)}>
          <Icon name={mobileNav?'close':'menu'}/>
        </button>
        <div className="workspace-location">{currentGroup&&<><span>{t[currentGroup]}</span><Icon name="chevron" directional/></>}<strong>{labels[page]}</strong></div>
        <div className="workspace-controls">
          <button className="command-trigger" type="button" onClick={openCommand} aria-label={t.find}>
            <Icon name="search"/><span>{t.find}</span><kbd dir="ltr">Ctrl K</kbd>
          </button>
          <Appearance key={locale} locale={locale}/>
          <button type="button" className="icon-button workspace-notifications" aria-label={t.openNotifications} title={t.openNotifications} onClick={()=>visit('notifications')}>
            <Icon name="bell"/>{unread&&<span className="unread-dot" aria-hidden="true"/>}
          </button>
          {language}
          <button type="button" className="icon-button mobile-signout" onClick={onSignOut} aria-label={labels.logout} title={labels.logout}><Icon name="exit"/></button>
        </div>
      </div>
      <main className="content" id="workspace-content" tabIndex={-1}>
        <header className="workspace-header"><div>
          {currentGroup&&<small className="workspace-eyebrow">{t[currentGroup]}</small>}
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
        </div>
          <button className="secondary" type="button" onClick={onRefresh} disabled={busy}><Icon name="refresh"/>{labels.retry}</button>
        </header>
        {children}
      </main>
    </div>
    <dialog className="workspace-command" ref={dialog} aria-labelledby="workspace-command-title" onClose={()=>setQuery('')}
      onKeyDown={event=>{
        if(event.key!=='ArrowDown'&&event.key!=='ArrowUp'&&event.key!=='Enter')return;
        const buttons=Array.from(results.current?.querySelectorAll('button')??[]);
        const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
        if(event.key==='Enter'){
          if(document.activeElement===search.current&&options[0]){event.preventDefault();visit(options[0].item);}
          return;
        }
        if(!buttons.length)return;
        event.preventDefault();
        if(event.key==='ArrowDown')buttons[(index+1)%buttons.length]?.focus();
        else if(index===0)search.current?.focus();
        else buttons[index<0?buttons.length-1:index-1]?.focus();
      }}>
      <div className="command-heading"><h2 id="workspace-command-title">{t.find}</h2>
        <button className="icon-button" type="button" onClick={()=>dialog.current?.close()} aria-label={t.close}><Icon name="close"/></button>
      </div>
      <div className="command-search"><Icon name="search"/><input ref={search} aria-label={t.find} type="search" value={query}
        onChange={event=>setQuery(event.target.value)} /></div>
      <div className="command-results" ref={results}>
        {options.map(({group,item})=><button type="button" key={item} onClick={()=>visit(item)}><Icon name={icons[item]}/>
          <span>{labels[item]}<small>{t[group]}</small></span><Icon name="arrow" directional/>
        </button>)}
        {!options.length&&<p role="status">{t.noMatches}</p>}
      </div>
    </dialog>
  </div>;
}
