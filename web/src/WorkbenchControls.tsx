import {useEffect, useRef, useState} from 'react';
import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {BotanicalSpecimen} from './BotanicalSpecimen';
import {Glyph} from './WorkbenchChrome';
import './workbench-controls.css';

export type WorkbenchPage = 'home' | 'notes' | 'game' | 'piano' | 'guzheng' | 'converter';

const pageKeys: Record<WorkbenchPage, string> = {
  home: '主页',
  notes: '原曲与校对',
  game: '游戏谱',
  piano: '钢琴谱',
  guzheng: '古筝谱',
  converter: 'MP4 转 MP3',
};

export function WorkbenchNavigation({page, onNavigate, disabled = false}: {page: WorkbenchPage; onNavigate: (page: WorkbenchPage) => void; disabled?: boolean}) {
  useLocale();
  const [open, setOpen] = useState(false), [scrolled, setScrolled] = useState(false);
  const host = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {frame = 0; setScrolled(scrollY > 320);};
    const scroll = () => {if (!frame) frame = requestAnimationFrame(update);};
    addEventListener('scroll', scroll, {passive: true});
    update();
    return () => {removeEventListener('scroll', scroll); if (frame) cancelAnimationFrame(frame);};
  }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {if (e.key === 'Escape') {setOpen(false); toggle.current?.focus();}};
    const outside = (e: PointerEvent) => {if (e.target instanceof Node && !host.current?.contains(e.target)) setOpen(false);};
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside);
    return () => {document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside);};
  }, [open]);
  const navLabel = t('导航');
  return <div className="web-floating-navigation" ref={host}>
    {open && <nav className="web-floating-menu" aria-label={navLabel}>{(['home', 'notes', 'game', 'piano', 'guzheng', 'converter'] as const).map((item, index) => <button key={item} disabled={disabled} aria-current={page === item ? 'page' : undefined} onClick={() => {setOpen(false); onNavigate(item);}}><BotanicalSpecimen kind={item}/><span><span aria-hidden="true">{index} </span>{t(pageKeys[item])}</span></button>)}</nav>}
    <button className="web-floating-toggle" ref={toggle} aria-expanded={open} aria-label={navLabel} onClick={() => setOpen(value => !value)}><Glyph name="book"/><span>{navLabel}</span></button>
    {scrolled && <button className="web-back-top" aria-label={t('回到顶部')} onClick={() => {setOpen(false); window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});}}><Glyph name="arrow"/></button>}
  </div>;
}

export function ActionIcon({kind}: {kind: 'transcribe' | 'listen' | 'save' | 'edit'}) {
  return <svg className="web-action-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === 'transcribe' ? <path d="M4 17v-3m4 8V9m4 17V5m4 14v-7m4 11V8m4 10v-5m4 8V10"/> : kind === 'listen' ? <><path d="M5 18v-4a11 11 0 0 1 22 0v4M5 15h4v11H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM27 15h-4v11h4a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2Z"/></> : kind === 'save' ? <path d="M16 3v18m-6-6 6 6 6-6M4 22v7h24v-7"/> : <path d="m6 21 17-17 5 5-17 17-8 3 3-8Zm14-14 5 5M6 21l5 5"/>}</svg>;
}
