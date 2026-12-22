import {useEffect,useRef,useState} from 'react';
import {ApiError} from './api.js';

type Page<T>={items:T[];nextCursor:string|null};
type Options<T>={
  active:boolean;revision:number;busy:boolean;path:string;visible:number;
  api:<R>(path:string,options?:RequestInit)=>Promise<R>;
  apply:(page:Page<T>)=>void;deny:()=>void;
};

// The summary owns the timer and visibility listener. Mutations supersede a background read.
export function useFinancialRefresh<T>({active,revision,busy,path,visible,api,apply,deny}:Options<T>){
  const last=useRef(revision);
  const retryAt=useRef(0);
  const [failure,setFailure]=useState('');
  useEffect(()=>{
    if(!active||busy||last.current===revision||Date.now()<retryAt.current||document.hidden)return;
    const controller=new AbortController();
    const signal=controller.signal;
    // Keep the loaded window up to the API page limit. Older pages remain accessible by cursor.
    const limit=Math.max(20,Math.min(visible,100));
    void api<Page<T>>(path+'?limit='+limit,{signal}).then(page=>{
      if(signal.aborted)return;
      last.current=revision;
      apply(page);
      setFailure('');
    }).catch(error=>{
      if(signal.aborted)return;
      last.current=revision;
      if(error instanceof ApiError){
        if(error.status===429)retryAt.current=Date.now()+(error.retryAfter??30)*1000;
        if([401,403,404].includes(error.status))deny();
      }
      setFailure(String(error));
    });
    return ()=>controller.abort();
  },[active,revision,busy,path,api]);
  return failure;
}
