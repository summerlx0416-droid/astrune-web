import {useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {useLocale} from '../../src/i18n/react';
import {Glyph} from './WorkbenchChrome';
import './editor-window.css';

export type EditorSection = 'transcribe' | 'listen' | 'notes' | 'instrument' | 'versions' | 'export';

const copy = {
  zh: {edit: '编辑', sections: '编辑区域', transcribe:'转录',listen:'试听',notes: '音符校订', versions: '版本', export: '导出', close: '关闭编辑窗口'},
  en: {edit: 'Edit', sections: 'Editor sections', transcribe:'Transcribe',listen:'Listen',notes: 'Notes', versions: 'Versions', export: 'Export', close: 'Close editor'},
  es: {edit: 'Editar', sections: 'Secciones del editor', transcribe:'Transcribir',listen:'Escuchar',notes: 'Notas', versions: 'Versiones', export: 'Exportar', close: 'Cerrar editor'},
} as const;

export interface EditorWindowProps {
  title: string;
  section: EditorSection;
  onSection: (section: EditorSection) => void;
  onClose: () => void;
  busy?: boolean;
  open?: boolean;
  sections?: EditorSection[];
  instrumentLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
}

const outside = (dialog: HTMLDialogElement, x: number, y: number) => {
  const bounds = dialog.getBoundingClientRect();
  return x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom;
};

/** A single native modal owns focus; the caller supplies only the active editor. */
export function EditorWindow({title, section, onSection, onClose, busy = false, open=true, sections, instrumentLabel, children, footer}: EditorWindowProps) {
  const locale=useLocale(),text=copy[locale];
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef=useRef<HTMLDivElement>(null),[bodyScrolled,setBodyScrolled]=useState(false);
  const tabRefs = useRef(new Map<EditorSection, HTMLButtonElement>());
  const startedOnBackdrop = useRef(false);
  const defaults: {section: EditorSection; label: string}[] = [
    {section: 'notes', label: text.notes},
    ...(instrumentLabel ? [{section: 'instrument' as const, label: instrumentLabel}] : []),
    {section: 'versions', label: text.versions},
    {section: 'export', label: text.export},
  ];
  const tabs=sections?sections.filter(item=>item!=='instrument'||instrumentLabel).map(item=>({section:item,label:item==='instrument'?instrumentLabel!:text[item]})):defaults;
  const currentTab = tabs.find(tab => tab.section === section);
  useEffect(()=>{bodyRef.current?.scrollTo({top:0});setBodyScrolled(false);},[section]);

  useEffect(() => {
    if(!open)return;
    const dialog = dialogRef.current!;
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    (dialog.querySelector<HTMLElement>('[data-editor-autofocus], [data-modal-autofocus]')
      ?? dialog.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?? dialog).focus({preventScroll: true});
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll: true});
    };
  }, [open]);

  function changeTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if(busy)return;
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    const target = tabs[next].section;
    onSection(target);
    tabRefs.current.get(target)?.focus({preventScroll: true});
    tabRefs.current.get(target)?.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  return <dialog ref={dialogRef} className="editor-window" aria-labelledby={`${id}-title`} aria-busy={busy} tabIndex={-1}
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}
    onPointerDown={event => {
      startedOnBackdrop.current = event.target === event.currentTarget && outside(event.currentTarget, event.clientX, event.clientY);
    }}
    onClick={event => {
      const dismiss = startedOnBackdrop.current && event.target === event.currentTarget && outside(event.currentTarget, event.clientX, event.clientY);
      startedOnBackdrop.current = false;
      if (dismiss && !busy) onClose();
    }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
        .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert]') && element.getClientRects().length > 0);
      const first = controls[0], last = controls.at(-1);
      if (!first) {event.preventDefault(); event.currentTarget.focus();}
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {event.preventDefault(); last?.focus();}
      else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first.focus();}
    }}>
    <header className="editor-window-header">
      <div className="editor-window-heading"><span className="editor-window-label">{text.edit}</span><h2 id={`${id}-title`}>{title}</h2></div>
      <div className="editor-window-controls">{bodyScrolled&&<button type="button" className="web-icon-button editor-window-top" aria-label={{zh:'回到编辑区顶部',en:'Back to editor top',es:'Volver al inicio del editor'}[locale]} onClick={()=>bodyRef.current?.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}><Glyph name="arrow"/></button>}<button type="button" className="web-icon-button editor-window-close" aria-label={text.close} disabled={busy} onClick={() => {if (!busy) onClose();}}><Glyph name="close"/></button></div>
    </header>
    <div className="editor-window-tabs" role="tablist" aria-label={text.sections} hidden={tabs.length<2}>
      {tabs.map((tab, index) => <button key={tab.section} type="button" role="tab" id={`${id}-tab-${tab.section}`}
        ref={element => {if (element) tabRefs.current.set(tab.section, element); else tabRefs.current.delete(tab.section);}}
        aria-selected={section === tab.section} aria-controls={`${id}-panel`} tabIndex={section === tab.section ? 0 : -1} disabled={busy}
        onClick={() => onSection(tab.section)} onKeyDown={event => changeTab(event, index)}>{tab.label}</button>)}
    </div>
    <div ref={bodyRef} className="editor-window-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={tabs.length>1&&currentTab ? `${id}-tab-${section}` : `${id}-title`} tabIndex={0} onScroll={event=>setBodyScrolled(event.currentTarget.scrollTop>260)}>
      {children}
    </div>
    {footer !== undefined && <footer className="editor-window-footer">{footer}</footer>}
  </dialog>;
}
