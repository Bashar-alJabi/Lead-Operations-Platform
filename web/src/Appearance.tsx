import {useEffect,useState} from 'react';
import {Icon} from './WorkspaceIcons';

export type AppearanceMode = 'light'|'dark';
const labels = {
  ar:{label:'المظهر',light:'فاتح',dark:'داكن'},
  en:{label:'Appearance',light:'Light',dark:'Dark'},
  fr:{label:'Apparence',light:'Clair',dark:'Sombre'},
};

function currentAppearance(): AppearanceMode {
  const appearance=document.documentElement.dataset.appearance;
  if(appearance==='light'||appearance==='dark')return appearance;
  return matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
}

export function applyAppearance(mode:AppearanceMode) {
  document.documentElement.dataset.appearance=mode;
  try{localStorage.setItem('lop-appearance',mode);}catch{/* The tab keeps the preference in memory. */}
  window.dispatchEvent(new Event('workspace-appearance'));
}

export function Appearance({locale,onChange}: {locale:keyof typeof labels;onChange?:(mode:AppearanceMode)=>void}) {
  const t=labels[locale];
  const [mode,setMode]=useState(currentAppearance);
  useEffect(()=>{
    const sync=()=>setMode(currentAppearance());
    window.addEventListener('workspace-appearance',sync);
    return ()=>window.removeEventListener('workspace-appearance',sync);
  },[]);
  const label=`${t.label}: ${t[mode]}`;

  function toggle() {
    const next=mode==='light'?'dark':'light';
    applyAppearance(next);
    onChange?.(next);
  }

  return <button type="button" className="appearance-trigger icon-button" data-appearance-mode={mode}
    aria-label={label} title={label} aria-pressed={mode==='dark'} onClick={toggle}>
    <span className="appearance-icon" aria-hidden="true"><Icon name="sun"/><Icon name="moon"/></span>
  </button>;
}
