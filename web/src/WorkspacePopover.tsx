import {useEffect, useId, useRef, useState, type ReactNode} from 'react';

export function WorkspacePopover({label, panelLabel, triggerClass, triggerContent, children}: {
  label: string;
  panelLabel: string;
  triggerClass: string;
  triggerContent: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  return <div className="workspace-popover" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <button ref={trigger} className={triggerClass} type="button" aria-label={label}
      title={label} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(previous => !previous)}>{triggerContent}</button>
    {open && <section ref={panel} tabIndex={-1} aria-label={panelLabel} className="workspace-popover-panel" id={id}>
      {children(close)}
    </section>}
  </div>;
}
