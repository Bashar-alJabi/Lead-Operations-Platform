import {useId, useState, type ReactNode} from 'react';

// Keep fields mounted so changes to viewport or disclosure never discard drafts.
export function CompactControls({label,children}:{label:string;children:ReactNode}){
  const [expanded,setExpanded]=useState(false);
  const id=useId();
  return <>
    <button className="secondary compact-toggle" type="button" aria-controls={id} aria-expanded={expanded}
      data-filter-toggle onClick={()=>setExpanded(value=>!value)}>
      {label}<span aria-hidden="true">{expanded?'−':'+'}</span>
    </button>
    <div id={id} className="compact-controls" data-open={expanded}>{children}</div>
  </>;
}
