import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useEffect, useRef, useState} from 'react';
import preview from './assets/delivery-v2/mars-preview-360.webp';
import type {MarsSceneController, SceneMode} from './mars-scene.mjs';
import {startWhenIdle} from './scene-start';

export function MarsScene({mode, onMotionChange, enabled = true, compact = false}: {mode: SceneMode; onMotionChange?: (paused: boolean) => void; enabled?: boolean; compact?: boolean}) {
  useLocale();
  const container = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), scene = useRef<MarsSceneController | null>(null);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [near, setNear] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const current = useRef({paused: reduced, mode}); current.current = {paused: reduced, mode};
  useEffect(() => {onMotionChange?.(reduced || status !== 'ready');}, [reduced, status, onMotionChange]);
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setReduced(preference.matches);
    preference.addEventListener('change', changed);
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {setNear(true); observer?.disconnect();}
    }, {rootMargin: '80px'}) : undefined;
    if (observer && container.current) observer.observe(container.current); else setNear(true);
    return () => {preference.removeEventListener('change', changed); observer?.disconnect();};
  }, []);
  useEffect(() => {
    if (!enabled || !near || reduced) return;
    let cancelled = false;
    setStatus('loading');
    const cancelStart = startWhenIdle(() => {void import('./mars-scene.mjs').then(({mountMarsScene}) => {
      if (cancelled || !host.current) return;
      scene.current = mountMarsScene(host.current, {...current.current, compact, onState: value => {if (!cancelled) setStatus(value);}});
      scene.current.setPaused(current.current.paused);
    }).catch(() => {if (!cancelled) setStatus('fallback');});});
    return () => {cancelled = true; cancelStart(); scene.current?.dispose(); scene.current = null;};
  }, [enabled, near, reduced, compact]);
  useEffect(() => {scene.current?.setPaused(reduced);}, [reduced]);
  useEffect(() => {scene.current?.setMode(mode);}, [mode]);
  return <div ref={container} className="mars-scene" data-scene-state={reduced ? 'idle' : status} data-paused={reduced} data-compact={compact}>
    <img className="mars-scene-poster" src={near ? preview : undefined} alt="" aria-hidden="true" decoding="async"/>
    <div ref={host} className="mars-scene-viewport" tabIndex={status === 'ready' && !reduced ? 0 : -1} role="img"
      aria-label={t('版画火星与轨道，可拖动或使用方向键调整，Home 复位')}/>
  </div>;
}
