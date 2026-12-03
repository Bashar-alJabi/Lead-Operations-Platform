import {useEffect, useId, useRef, useState} from 'react';
import {Icon, type IconName} from './WorkspaceIcons';

type AppearanceMode = 'system' | 'light' | 'dark';
const labels = {
  ar: { label: 'المظهر', system: 'حسب النظام', light: 'فاتح', dark: 'داكن' },
  en: { label: 'Appearance', system: 'System', light: 'Light', dark: 'Dark' },
  fr: { label: 'Apparence', system: 'Système', light: 'Clair', dark: 'Sombre' },
};
const modes = {system:'screen',light:'sun',dark:'moon'} satisfies Record<AppearanceMode,IconName>;
const choices = Object.keys(modes) as AppearanceMode[];

export function Appearance({locale}: {locale: keyof typeof labels}) {
  const text = labels[locale];
  const [value, setValue] = useState<AppearanceMode>(() => {
    const saved = document.documentElement.dataset.appearance;
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const [open,setOpen] = useState(false);
  const id=useId();
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const items=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    if(!open)return;
    items.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus();
    function dismiss(event:PointerEvent){
      if(!root.current?.contains(event.target as Node))setOpen(false);
    }
    document.addEventListener('pointerdown',dismiss);
    return ()=>document.removeEventListener('pointerdown',dismiss);
  },[open]);

  function close(){
    setOpen(false);
    trigger.current?.focus();
  }
  function choose(next:AppearanceMode){
    document.documentElement.dataset.appearance=next;
    setValue(next);
    try{localStorage.setItem('lop-appearance',next);}catch{/* The chosen mode still applies in this tab. */}
    close();
  }

  return <div ref={root} className="appearance-control" onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);
  }}>
    <button ref={trigger} className="appearance-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined}
      aria-label={`${text.label}: ${text[value]}`} title={`${text.label}: ${text[value]}`} type="button"
      onClick={()=>setOpen(previous=>!previous)} onKeyDown={event=>{
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setOpen(true);}
      }}><Icon name={modes[value]}/><span>{text[value]}</span></button>
    {open&&<div ref={items} id={id} className="appearance-options" role="menu" aria-label={text.label} onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
      const buttons=Array.from(items.current?.querySelectorAll('button')??[]);
      const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:
        event.key==='ArrowDown'?(index+1)%buttons.length:event.key==='ArrowUp'?(index+buttons.length-1)%buttons.length:undefined;
      if(next!==undefined){event.preventDefault();buttons[next]?.focus();}
    }}>
      {choices.map(mode=><button type="button" key={mode} role="menuitemradio" aria-checked={value===mode} tabIndex={-1}
        onClick={()=>choose(mode)}><Icon name={modes[mode]}/><span>{text[mode]}</span></button>)}
    </div>}
  </div>;
}
