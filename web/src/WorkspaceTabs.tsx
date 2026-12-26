import { useId, useRef, type ReactNode } from 'react';
import { PartLoading } from './PartLoading.js';
import { Icon, type IconName } from './WorkspaceIcons.js';

export function WorkspaceTabs<Key extends string>({label,items,selected,onSelect,children}: {
  label:string;
  items:readonly {id:Key;label:string;icon?:IconName}[];
  selected:Key;
  onSelect:(id:Key)=>void;
  children:(item:Key)=>ReactNode;
}) {
  const instance=useId();
  const visited=useRef(new Set<Key>());
  visited.current.add(selected);
  return <>
    <div role="tablist" aria-label={label} className="workspace-tabs" onKeyDown={event=>{
      const index=items.findIndex(item=>item.id===selected);
      const rtl=getComputedStyle(event.currentTarget).direction==='rtl';
      let next:number;
      switch(event.key){
        case 'Home':next=0;break;
        case 'End':next=items.length-1;break;
        case 'ArrowRight':next=(index+(rtl?-1:1)+items.length)%items.length;break;
        case 'ArrowLeft':next=(index+(rtl?1:-1)+items.length)%items.length;break;
        default:return;
      }
      event.preventDefault();
      onSelect(items[next]!.id);
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
    }}>
      {items.map(item=><button type="button" className="secondary" role="tab" id={instance+'-tab-'+item.id}
        key={item.id} aria-selected={selected===item.id} aria-controls={instance+'-panel-'+item.id}
        tabIndex={selected===item.id?0:-1} onClick={()=>onSelect(item.id)}>
        {item.icon&&<Icon name={item.icon}/>}<span>{item.label}</span>
      </button>)}
    </div>
    {items.map(item=><div role="tabpanel" className="workspace-tab-panel" key={item.id} tabIndex={0}
      id={instance+'-panel-'+item.id} aria-labelledby={instance+'-tab-'+item.id} hidden={selected!==item.id}>
      {visited.current.has(item.id)&&<PartLoading fallback={<p role="status">{item.label}…</p>}>{children(item.id)}</PartLoading>}
    </div>)}
  </>;
}
