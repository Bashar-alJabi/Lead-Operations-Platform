import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Appearance,type AppearanceMode} from './Appearance';
import {Icon, type IconName} from './WorkspaceIcons';
import {WorkspacePopover} from './WorkspacePopover';
import {NotificationPreview, recentNotificationLabel} from './NotificationPreview';

const icons = {
  dashboard:'dashboard', leads:'leads', contacts:'people', contactReviews:'shield', followups:'clock', notifications:'bell',
  campaigns:'campaign', fields:'field', branches:'building', users:'people', automations:'bolt', analytics:'chart',
  operationsAssistant:'spark', aiSetup:'spark', integrationCatalog:'plug', emailSetup:'mail', identityEmail:'mail',
  messagingSetup:'chat', metaSources:'source', genericSources:'source', paymentSetup:'money', googleSetup:'table',
  bankOversight:'money',
  audit:'shield', profile:'user',
} satisfies Record<string,IconName>;
export type WorkspacePage = keyof typeof icons;
type Role = 'SUPER_ADMIN'|'MANAGER'|'AGENT';
type Locale = 'ar'|'en'|'fr';
type Group = 'work'|'manage'|'intelligence'|'connections'|'account';
const primary: Record<Role, Partial<Record<Group, readonly WorkspacePage[]>>> = {
  AGENT:{work:['dashboard','leads','followups'],intelligence:['analytics','operationsAssistant']},
  MANAGER:{work:['dashboard','leads','contacts','followups'],manage:['campaigns','users'],intelligence:['analytics'],connections:['integrationCatalog']},
  SUPER_ADMIN:{work:['dashboard','leads'],manage:['branches'],intelligence:['analytics'],connections:['integrationCatalog'],account:['automations','audit']},
};
const providerPages = ['messagingSetup','metaSources','genericSources','paymentSetup','googleSetup','emailSetup','identityEmail','aiSetup'] as const;
const contextual: Record<Role, Partial<Record<WorkspacePage, readonly WorkspacePage[]>>> = {
  AGENT:{},
  MANAGER:{contacts:['contactReviews'],campaigns:['fields','automations'],users:['branches','audit'],
    analytics:['bankOversight','operationsAssistant'],integrationCatalog:providerPages},
  SUPER_ADMIN:{leads:['contacts','contactReviews','followups','campaigns','fields'],branches:['users'],
    analytics:['bankOversight','operationsAssistant'],integrationCatalog:providerPages},
};
const words = {
  ar:{work:'العمل اليومي',manage:'الإدارة',intelligence:'التحليل والذكاء',connections:'الربط',account:'الحساب والأمان',
    workspace:'التنقل في المنصة', menu:'قائمة التنقل', compact:'عرض مختصر للقائمة', find:'انتقال سريع', noMatches:'لا توجد وجهة مطابقة', close:'إغلاق',
    skip:'انتقل إلى المحتوى', unread:'إشعارات غير مقروءة', openNotifications:'فتح مركز الإشعارات', SUPER_ADMIN:'المسؤول العام', MANAGER:'مدير الفرع', AGENT:'وكيل مبيعات', organization:'المؤسسة',
    related:'داخل هذه المساحة',accountMenu:'قائمة الحساب',branchDash:'لوحة الفرع',orgDash:'لوحة المؤسسة',managerContacts:'جهات الاتصال والهوية',managerTasks:'المهام والتدخلات',myTasks:'مهامي',team:'الفريق',organizationTeam:'الفروع والفريق',operations:'العمليات',governance:'الحوكمة',performance:'أدائي',assistant:'المساعد الذكي',refresh:'تحديث'},
  en:{work:'Daily work',manage:'Management',intelligence:'Intelligence',connections:'Connections',account:'Account & security',
    workspace:'Workspace navigation', menu:'Navigation menu', compact:'Compact sidebar', find:'Jump to a workspace', noMatches:'No matching destination', close:'Close',
    skip:'Skip to content', unread:'Unread notifications', openNotifications:'Open notification center', SUPER_ADMIN:'Super Admin', MANAGER:'Branch Manager', AGENT:'Sales Agent', organization:'Organization',
    related:'In this workspace',accountMenu:'Account menu',branchDash:'Branch dashboard',orgDash:'Organization dashboard',managerContacts:'Contacts & identity',managerTasks:'Tasks & interventions',myTasks:'My tasks',team:'Team',organizationTeam:'Branches & team',operations:'Operations',governance:'Governance',performance:'My performance',assistant:'AI Assistant',refresh:'Refresh'},
  fr:{work:'Travail quotidien',manage:'Gestion',intelligence:'Intelligence',connections:'Connexions',account:'Compte et sécurité',
    workspace:'Navigation principale', menu:'Menu de navigation', compact:'Menu compact', find:'Accès rapide', noMatches:'Aucune destination correspondante', close:'Fermer',
    skip:'Aller au contenu', unread:'Notifications non lues', openNotifications:'Ouvrir le centre de notifications', SUPER_ADMIN:'Super administrateur', MANAGER:'Responsable d’agence', AGENT:'Commercial', organization:'Organisation',
    related:'Dans cet espace',accountMenu:'Menu du compte',branchDash:'Tableau de l’agence',orgDash:'Tableau de l’organisation',managerContacts:'Contacts et identité',managerTasks:'Tâches et interventions',myTasks:'Mes tâches',team:'Équipe',organizationTeam:'Agences et équipe',operations:'Opérations',governance:'Gouvernance',performance:'Mes performances',assistant:'Assistant IA',refresh:'Actualiser'},
};

export function Brand({label}: {label:string}) {
  return <div className="workspace-brand"><span className="workspace-mark"><Icon name="mark"/></span><strong>{label}</strong></div>;
}

export function WorkspaceShell({locale, user, branchName, page, title, labels, language, unread, busy, api, onNavigate, onNotification, onNotificationPreferences, onRefresh, onSignOut, onAppearance, assistant, children}: {
  locale:Locale;
  user:{name:string;role:Role;profilePhotoUrl?:string|null};
  branchName?:string;
  page:WorkspacePage;
  title:string;
  labels:Record<WorkspacePage|'app'|'logout',string>;
  language:ReactNode;
  unread:boolean;
  busy:boolean;
  api:<T>(path:string, options?:RequestInit)=>Promise<T>;
  onNavigate:(page:WorkspacePage)=>boolean;
  onNotification:(id?:string)=>boolean;
  onNotificationPreferences:()=>boolean;
  onRefresh?:()=>void;
  onSignOut:()=>void;
  onAppearance:(mode:AppearanceMode)=>void;
  assistant:(close:()=>void)=>ReactNode;
  children:ReactNode;
}) {
  const t=words[locale];
  const [compact,setCompact]=useState(false);
  const [mobileNav,setMobileNav]=useState(false);
  const [barStuck,setBarStuck]=useState(false);
  const frameStart=useRef<HTMLSpanElement>(null);
  const [query,setQuery]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const assistantDialog=useRef<HTMLDialogElement>(null);
  const [assistantOpen,setAssistantOpen]=useState(false);
  const search=useRef<HTMLInputElement>(null);
  const results=useRef<HTMLDivElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const sidebar=useRef<HTMLElement>(null);
  const mobileToggle=useRef<HTMLButtonElement>(null);

  useEffect(()=>{
    const marker=frameStart.current;
    if(!marker)return;
    const observer=new IntersectionObserver(([entry])=>{
      if(entry)setBarStuck(!entry.isIntersecting&&entry.boundingClientRect.top<0);
    });
    observer.observe(marker);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{setMobileNav(false);window.scrollTo(0,0);},[page]);

  const visible=Object.entries(primary[user.role]) as [Group,readonly WorkspacePage[]][];
  const childrenByPage=contextual[user.role];
  const rootPage=visible.flatMap(([,items])=>items).find(item=>item===page||childrenByPage[item]?.includes(page));
  const childPages=rootPage?childrenByPage[rootPage]:undefined;
  const titleByPage:Partial<Record<WorkspacePage,string>>=user.role==='AGENT'
    ? {analytics:t.performance,operationsAssistant:t.assistant,followups:t.myTasks}
    : user.role==='MANAGER'
      ? {dashboard:t.branchDash,contacts:t.managerContacts,followups:t.managerTasks,users:t.team}
      : {dashboard:t.orgDash,leads:t.operations,branches:t.organizationTeam,automations:t.governance};
  const linkLabel=(item:WorkspacePage)=>titleByPage[item]??labels[item];
  const currentGroup=visible.find(([,items])=>rootPage&&items.includes(rootPage))?.[0];
  const assistantLabel={ar:'فتح المساعد هنا',en:'Open assistant here',fr:'Ouvrir l’assistant ici'}[locale];
  const options=[...visible.flatMap(([group,items])=>items.flatMap(item=>[
    {group,item},...(childrenByPage[item]??[]).map(child=>({group,item:child})),
  ])), {group:'account' as const,item:'notifications' as const},{group:'account' as const,item:'profile' as const}]
    .filter(({item})=>[linkLabel(item),labels[item]].some(label=>label.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale))));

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
  function closeNavigation(){
    setMobileNav(false);
    mobileToggle.current?.focus();
  }
  useEffect(()=>{
    function onKey(event:KeyboardEvent){
      if(event.defaultPrevented)return;
      if(event.key.toLowerCase()==='k'&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!document.querySelector('dialog[open]')){
        event.preventDefault();
        openCommand();
      }
      if(!mobileNav||dialog.current?.open)return;
      if(event.key==='Escape'){event.preventDefault();closeNavigation();}
      if(event.key==='Tab'){
        const first=mobileToggle.current;
        const buttons=sidebar.current?.querySelectorAll<HTMLButtonElement>('nav button');
        const start=buttons?.[0];
        const last=buttons?.[buttons.length-1];
        if(!first||!last||!start)return;
        if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        if(!event.shiftKey&&document.activeElement===first){event.preventDefault();start.focus();}
        if(event.shiftKey&&document.activeElement===start){event.preventDefault();first.focus();}
      }
    }
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[mobileNav]);
  useEffect(()=>{
    if(mobileNav)(sidebar.current?.querySelector<HTMLButtonElement>('nav [aria-current]')??sidebar.current?.querySelector<HTMLButtonElement>('nav button'))?.focus();
  },[mobileNav]);

  const headingText=title===labels[page] ? linkLabel(page) : title;
  return <div className="app-shell" data-compact={compact} data-nav-open={mobileNav} data-workspace={page}>
    <a className="workspace-skip" href="#workspace-content">{t.skip}</a>
    {mobileNav&&<div className="workspace-nav-scrim" onClick={closeNavigation}/>}
    <aside ref={sidebar} className="sidebar" id="workspace-sidebar">
      <div className="sidebar-heading"><Brand label={labels.app}/><button type="button" className="icon-button desktop-collapse"
        aria-label={t.compact} aria-pressed={compact} title={t.compact} onClick={()=>setCompact(value=>!value)}><Icon name="side"/></button></div>
      {(branchName||user.role==='SUPER_ADMIN')&&<div className="workspace-scope" title={branchName??t.organization}>
        <Icon name="building"/><span>{branchName??t.organization}</span></div>}
      <nav aria-label={t.workspace}>{visible.map(([group,items])=><div className="nav-group" key={group}>
        <p>{t[group]}</p>
        {items.map(item=><button key={item} type="button" aria-label={linkLabel(item)} aria-current={item===rootPage?'page':undefined}
          title={linkLabel(item)} className={item===rootPage?'selected':undefined} onClick={()=>visit(item)}>
          <Icon name={icons[item]}/><span className="nav-label">{linkLabel(item)}</span>
        </button>)}
      </div>)}</nav>
    </aside>
    <div className="workspace-frame">
      <span className="workspace-frame-start" aria-hidden="true" ref={frameStart}/>
      <div className="workspace-topbar" data-stuck={barStuck}>
        <button ref={mobileToggle} className="icon-button mobile-nav-toggle" type="button" aria-label={t.menu}
          aria-controls="workspace-sidebar" aria-expanded={mobileNav} onClick={()=>setMobileNav(value=>!value)}>
          <Icon name={mobileNav?'close':'menu'}/>
        </button>
        <div className="workspace-location">{currentGroup&&<><span>{t[currentGroup]}</span><Icon name="chevron" directional/></>}<strong>{linkLabel(page)}</strong></div>
        <div className="workspace-controls">
          <button className="command-trigger" type="button" onClick={openCommand} aria-label={t.find}>
            <Icon name="search"/><span>{t.find}</span><kbd dir="ltr">Ctrl K</kbd>
          </button>
          <Appearance locale={locale} onChange={onAppearance}/>
          <WorkspacePopover key={locale+':notifications:'+page} label={t.openNotifications} panelLabel={recentNotificationLabel(locale)}
            triggerClass="icon-button workspace-notifications" triggerContent={<><Icon name="bell"/>{unread&&<span className="unread-dot" role="status" aria-label={t.unread}/>}</>}>
            {close=><NotificationPreview locale={locale} api={api} onOpen={id=>{if(onNotification(id))close();}}
              onPreferences={()=>{if(onNotificationPreferences())close();}}/>}
          </WorkspacePopover>
          {language}
          <WorkspacePopover key={locale+':profile:'+page} label={t.accountMenu} panelLabel={t.accountMenu}
            triggerClass="workspace-account secondary" triggerContent={<>
              {user.profilePhotoUrl&&<img className="workspace-account-photo" src={user.profilePhotoUrl} width="26" height="26" alt=""/>}
              <bdi>{user.name}</bdi><Icon name="chevron"/>
            </>}>
            {close=><><h2 dir="auto">{user.name}</h2><p>{t[user.role]}</p>
              <button type="button" className="workspace-popover-action" onClick={()=>{close();visit('profile');}}><Icon name="user"/>{labels.profile}</button>
              <button type="button" className="workspace-popover-action" onClick={()=>{close();onSignOut();}}><Icon name="exit"/>{labels.logout}</button></>}
          </WorkspacePopover>
        </div>
      </div>
      <main className="content" id="workspace-content" tabIndex={-1}>
        <header className="workspace-header"><div>
          {currentGroup&&<small className="workspace-eyebrow">{t[currentGroup]}</small>}
          <h1 ref={heading} tabIndex={-1}>{headingText}</h1>
        </div>
        {onRefresh&&<button className="secondary" type="button" onClick={onRefresh} disabled={busy}><Icon name="refresh"/>{t.refresh}</button>}
      </header>
      {rootPage&&childPages&&<nav className="workspace-subnav" aria-label={t.related}>
        {[rootPage,...childPages].map(item=><button type="button" className="secondary" key={item} aria-current={item===page?'page':undefined}
          onClick={()=>visit(item)}>{item==='leads'?labels.leads:item==='branches'?labels.branches:item==='automations'?labels.automations:linkLabel(item)}</button>)}
      </nav>}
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
          <span>{linkLabel(item)}<small>{t[group]}</small></span><Icon name="arrow" directional/>
        </button>)}
        {!options.length&&<p role="status">{t.noMatches}</p>}
      </div>
      {page!=='operationsAssistant'&&<button type="button" className="secondary" onClick={()=>{
        dialog.current?.close();setAssistantOpen(true);assistantDialog.current?.showModal();
      }}><Icon name="spark"/>{assistantLabel}</button>}
    </dialog>
    <dialog className="workspace-assistant" ref={assistantDialog} aria-labelledby="workspace-assistant-title"
      onClose={()=>setAssistantOpen(false)}>
      <header className="command-heading"><h2 id="workspace-assistant-title">{t.assistant}</h2>
        <button className="icon-button" type="button" onClick={()=>assistantDialog.current?.close()} aria-label={t.close}><Icon name="close"/></button>
      </header>
      {assistantOpen&&assistant(()=>assistantDialog.current?.close())}
    </dialog>
  </div>;
}
