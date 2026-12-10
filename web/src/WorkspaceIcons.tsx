const paths = {
  mark: 'M3 12 12 3l9 9-9 9zM7 12l5-5 5 5-5 5z',
  dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  leads: 'M3 6h18v13H3zM3 10h18M7 14h4m3 0h3M7 3v3m10-3v3',
  people: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-4-12a4 4 0 0 1 0 8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10-5v5l3 2',
  chart: 'M3 4v16h18M7 15l4-4 4 2 5-6',
  spark: 'M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z',
  campaign: 'm3 9 17-5v13L3 13zM7 14l2 6h4l-2-5M20 8h2m-2 5h2',
  field: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  building: 'M4 21V8l8-5 8 5v13M2 21h20M9 21v-4h6v4M8 10h1m6 0h1m-8 3h1m6 0h1',
  plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zm7 10v3',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  chat: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 7h10',
  source: 'M12 3v5m-7 6v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M2 14h6v6H2zm14 0h6v6h-6z',
  money: 'M2 6h20v12H2zm0 4h20M6 14h5',
  table: 'M3 4h18v16H3zm0 5h18m-12 0v11m6-11v11M3 14h18',
  bolt: 'm14 2-9 12h7l-2 8 9-12h-7z',
  shield: 'M12 22s8-3 8-10V5l-8-3-8 3v7c0 7 8 10 8 10Zm-4-10 3 3 5-6',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12a2 2 0 0 0 4 0',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5 5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  side: 'M3 4h18v16H3zm6 0v16',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  screen: 'M3 4h18v13H3zm9 13v4m-4 0h8',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  chevron: 'm9 6 6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 10a8 8 0 1 0 .2 5M20 4v6h-6',
  exit: 'M10 4H4v16h6m4-12 4 4-4 4m-6-4h12',
  close: 'm6 6 12 12M6 18 18 6',
  check: 'm4 12 5 5L20 6',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4m-4 4v2',
} as const;

export type IconName = keyof typeof paths;
export function Icon({name, directional=false}: {name:IconName;directional?:boolean}) {
  return <svg className={directional ? 'ui-icon directional' : 'ui-icon'} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

const workflowStages = [
  {icon:'source', name:{ar:'استقبال العملاء المحتملين', en:'Lead intake', fr:'Réception'}, note:{
    ar:'اجمع العملاء المحتملون في سياق حملاتها.',en:'Bring leads into the right campaign.',fr:'Rattachez chaque prospect à sa campagne.'}},
  {icon:'people', name:{ar:'الإسناد', en:'Assignment', fr:'Attribution'}, note:{
    ar:'حدّد المسؤول عن الخطوة التالية.',en:'Give each opportunity a clear owner.',fr:'Identifiez le responsable de chaque opportunité.'}},
  {icon:'clock', name:{ar:'المتابعة', en:'Follow-up', fr:'Suivi'}, note:{
    ar:'تابع المحادثات والمواعيد في مكانها.',en:'Keep conversations and next steps together.',fr:'Gardez les échanges et les prochaines étapes au même endroit.'}},
] as const;

export function WorkflowMotif({locale,expanded=false}: {locale:'ar'|'en'|'fr';expanded?:boolean}) {
  if(expanded)return <ol className="auth-workflow">{workflowStages.map(stage=><li key={stage.icon}>
    <span className="auth-workflow-icon"><Icon name={stage.icon}/></span>
    <div><strong>{stage.name[locale]}</strong><p>{stage.note[locale]}</p></div>
  </li>)}</ol>;
  return <ol className="workflow-motif">{workflowStages.map((stage,index)=><li key={stage.icon}>
    {index>0&&<span className="workflow-connector"><Icon name="chevron" directional/></span>}
    <Icon name={stage.icon}/><span>{stage.name[locale]}</span>
  </li>)}</ol>;
}
