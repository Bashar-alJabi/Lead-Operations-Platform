import {useEffect,useRef} from 'react';

// Only mounted surfaces subscribe. Wait a full interval after each completed read.
export function useVisibleRefresh(enabled:boolean, refresh:()=>Promise<void>){
  const latest=useRef(refresh);
  useEffect(()=>{latest.current=refresh;});
  useEffect(()=>{
    if(!enabled)return;
    let active=true,reading=false,next=Date.now()+30_000;
    let timer:number|undefined;
    function schedule(){
      window.clearTimeout(timer);
      if(!active||document.hidden||reading)return;
      timer=window.setTimeout(async()=>{
        if(!active||document.hidden)return;
        reading=true;
        try{await latest.current();}
        finally{reading=false;next=Date.now()+30_000;schedule();}
      },Math.max(0,next-Date.now()));
    }
    document.addEventListener('visibilitychange',schedule);
    schedule();
    return ()=>{active=false;window.clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
  },[enabled]);
}
