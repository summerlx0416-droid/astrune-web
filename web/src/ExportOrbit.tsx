import {useEffect, useRef, useState} from 'react';
import {useLocale} from '../../src/i18n/react';
import harp from './assets/export-v1/harp-dense.svg';
import './export-orbit.css';

function Moon({small = false}: {small?: boolean}) {
  return <g transform={small ? 'scale(.67)' : undefined} fill="none" stroke="#717b83" strokeWidth=".65">
    <circle r="12" fill="#f8f9f8"/>
    <path d="M-4-11C5-8 7 6 0 12A12 12 0 0 0-4-11" fill="#d8dde0" stroke="none"/>
    <circle cx="-4" cy="-3" r="3"/><circle cx="2" cy="5" r="2.1"/><circle cx="4" cy="-6" r="1.4"/>
    <path d="m-9 3 2 1m-1 3 2 1m13-6 2 1m-8-12 1 1" opacity=".6"/>
  </g>;
}

/** Original harp remains fixed. Negative angles follow the user's counterclockwise arrow. */
export function ExportOrbit({active = true, compact = false}: {active?: boolean; compact?: boolean}) {
  const locale = useLocale(), host = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  const [paused, setPaused] = useState(false), [moving, setMoving] = useState(false);
  const elapsed = useRef(0);
  useEffect(() => {
    const element = host.current, drawing = svg.current;
    if (!element || !drawing) return;
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const mobileViewport = matchMedia('(max-width: 760px)');
    const connection = (navigator as Navigator & {connection?: EventTarget & {saveData?: boolean}}).connection;
    let visible = false, frame = 0, previous = 0;
    const planes = drawing.querySelectorAll<SVGGElement>('[data-orbit-plane]');
    const moons = drawing.querySelectorAll<SVGGElement>('[data-moon]');
    const paint = () => {
      const rotation = -24 - elapsed.current / 80000 * 360;
      const phase = -elapsed.current / 14000 * Math.PI * 2;
      planes.forEach(plane => plane.setAttribute('transform', `rotate(${rotation} 128 128)`));
      moons.forEach(moon => {
        const angle = phase + Number(moon.dataset.moon) * Math.PI;
        moon.setAttribute('transform', `translate(${128 + 108 * Math.cos(angle)} ${128 + 43 * Math.sin(angle)})`);
        const front = Math.sin(angle) >= 0;
        moon.style.visibility = (moon.dataset.layer === 'front') === front ? 'visible' : 'hidden';
      });
    };
    const allowed = () => active && !compact && !mobileViewport.matches && !paused && visible && !document.hidden && !preference.matches && !connection?.saveData;
    const tick = (now: number) => {
      frame = 0;
      if (!allowed()) return;
      if (!previous) previous = now;
      if (now - previous >= 32) {elapsed.current += Math.min(80, now - previous); previous = now; paint();}
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(frame); frame = 0; previous = 0;
      const run = allowed(); setMoving(run);
      if (run) frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(entries => {visible = entries.some(e => e.isIntersecting); sync();}, {threshold: .1});
    observer.observe(element); paint();
    document.addEventListener('visibilitychange', sync); preference.addEventListener('change', sync); connection?.addEventListener('change', sync);
    return () => {cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', sync); preference.removeEventListener('change', sync); connection?.removeEventListener('change', sync);};
  }, [active, compact, paused]);
  const pauseLabel = locale === 'zh' ? (paused ? '播放标志动画' : '暂停标志动画') : locale === 'en' ? (paused ? 'Play emblem animation' : 'Pause emblem animation') : (paused ? 'Animar emblema' : 'Pausar emblema');
  return <div className="export-orbit" ref={host} data-compact={compact} data-moving={moving} data-paused={paused}>
    <svg ref={svg} viewBox="0 0 256 256" fill="none" aria-hidden="true">
      <g data-orbit-plane="back" transform="rotate(-24 128 128)">
        <path d="M236 128A108 43 0 0 0 20 128" stroke="#99a2a9" strokeWidth=".7"/>
        {[0, 1].map(i => <g key={i} data-moon={i} data-layer="back"><Moon small={i === 1}/></g>)}
      </g>
      <image href={harp} width="256" height="256"/>
      <g data-orbit-plane="front" transform="rotate(-24 128 128)">
        <path d="M20 128A108 43 0 0 0 236 128" stroke="white" strokeWidth="3"/>
        <path d="M20 128A108 43 0 0 0 236 128" stroke="#77828c" strokeWidth=".85"/>
        <path d="M22 129A106 44 0 0 0 234 129" stroke="#b3bbc2" strokeWidth=".35"/>
        {[0, 1].map(i => <g key={i} data-moon={i} data-layer="front"><Moon small={i === 1}/></g>)}
      </g>
    </svg>
    {!compact && <button type="button" className="export-orbit-pause" aria-label={pauseLabel} title={pauseLabel} aria-pressed={paused} onClick={() => setPaused(value => !value)}><span aria-hidden="true">{paused ? '▷' : 'Ⅱ'}</span></button>}
  </div>;
}
