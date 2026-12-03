import {useLayoutEffect,useRef} from 'react';

const text = {
  ar:{title:'تغييرات غير محفوظة',detail:'ستُفقد التغييرات في هذا النموذج عند مغادرته.',stay:'متابعة التحرير',discard:'تجاهل التغييرات'},
  en:{title:'Unsaved changes',detail:'Leaving this form will discard your changes.',stay:'Keep editing',discard:'Discard changes'},
  fr:{title:'Modifications non enregistrées',detail:'Quitter ce formulaire effacera vos modifications.',stay:'Continuer la saisie',discard:'Ignorer les modifications'},
};

export function DiscardDialog({locale,onCancel,onDiscard}: {
  locale:keyof typeof text;onCancel:()=>void;onDiscard:()=>void;
}) {
  const t=text[locale];
  const dialog=useRef<HTMLDialogElement>(null);
  const stay=useRef<HTMLButtonElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  useLayoutEffect(()=>{
    const node=dialog.current;
    opener.current=document.activeElement as HTMLElement|null;
    node?.showModal();
    stay.current?.focus();
    return ()=>node?.close();
  },[]);
  function keepEditing(){
    dialog.current?.close();
    opener.current?.focus({preventScroll:true});
    onCancel();
  }
  return <dialog className="workspace-confirmation" ref={dialog} aria-labelledby="discard-title" aria-describedby="discard-description"
    onCancel={event=>{event.preventDefault();keepEditing();}}>
    <h2 id="discard-title">{t.title}</h2><p id="discard-description">{t.detail}</p>
    <div className="actions"><button className="secondary" type="button" ref={stay} onClick={keepEditing}>{t.stay}</button>
      <button className="danger-action" type="button" onClick={()=>{dialog.current?.close();onDiscard();}}>{t.discard}</button></div>
  </dialog>;
}
