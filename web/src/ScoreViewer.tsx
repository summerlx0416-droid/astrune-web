import {useMemo, useRef, useState} from 'react';
import {useLocale} from '../../src/i18n/react';
import {CategoryIcon} from './CategoryIcons';
import './score-viewer.css';

/** Zoom keeps the actual SVG intact; the reader can pan without scaling the controls. */
export function ScoreViewer({pages, title}: {pages: readonly string[]; title: string}) {
  const locale = useLocale(), say = (zh: string, en: string, es: string) => locale === 'zh' ? zh : locale === 'en' ? en : es;
  const [index, setIndex] = useState(0), [zoom, setZoom] = useState(false), [direction, setDirection] = useState('next');
  const viewport = useRef<HTMLDivElement>(null);
  const source = useMemo(() => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pages[index]), [pages, index]);
  const turn = (next: number) => {setDirection(next > index ? 'next' : 'back'); setIndex(next); viewport.current?.scrollTo({left:0, top:0});};
  return <section className="score-viewer category-output" aria-label={say('谱面预览','Score preview','Vista de partitura')}>
    <header className="score-viewer-tools">
      <span className="score-folio"><i aria-hidden="true"/> {say('谱面','Score','Partitura')} <b>{String(index + 1).padStart(2,'0')}</b><span>/ {String(pages.length).padStart(2,'0')}</span></span>
      <button type="button" className="score-zoom" aria-pressed={zoom} onClick={() => setZoom(value => !value)}>{zoom ? say('适合页面','Fit page','Ajustar página') : say('放大读谱','Enlarge score','Ampliar partitura')}<span aria-hidden="true">{zoom ? '−' : '+'}</span></button>
    </header>
    <div className="score-viewer-viewport" ref={viewport} data-zoom={zoom} tabIndex={0} role="region" aria-label={say('谱纸，可滚动阅读','Score sheet; scroll to read','Partitura; desplázate para leer')}>
      <figure className="category-score-page" key={index} data-direction={direction}>
        <img alt={`${title} ${index + 1}`} src={source}/>
      </figure>
    </div>
    <footer className="category-page-controls">
      <button type="button" aria-label={say('上一页谱面','Previous score page','Página anterior')} disabled={index === 0} onClick={() => turn(index - 1)}><CategoryIcon kind="back"/></button>
      <span role="status" aria-live="polite">{index + 1} / {pages.length}</span>
      <button type="button" aria-label={say('下一页谱面','Next score page','Página siguiente')} disabled={index >= pages.length - 1} onClick={() => turn(index + 1)}><CategoryIcon kind="next"/></button>
    </footer>
  </section>;
}
