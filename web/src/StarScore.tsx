import {useEffect, useRef, useState, type MutableRefObject, type ReactNode} from 'react';
import type {StarMode, StarNote, StarScoreController} from './star-score-scene.mjs';
import {startWhenIdle} from './scene-start';
import {readStarCue, subscribeStarCue, type StarCueSource} from './star-cue';
import {pitchName} from './CategoryStage';
import './star-score.css';

export type StarPlate = {id: string; mode: StarMode; notes: readonly StarNote[]; anchor?: string; limit?: number; idle?: boolean; dim?: boolean; hideUnfocused?: boolean};
export const starMode = (page: 'notes' | 'game' | 'piano' | 'guzheng'): StarMode => page === 'notes' ? 'melody' : page;

/** An original D-major pentatonic phrase, shown only where no work has notes yet. */
export const demoMelody: StarNote[] = ([
  [0, 74, .3], [.32, 71, .3], [.64, 69, .6], [1.28, 66, .3], [1.6, 69, .3], [1.92, 71, .3], [2.24, 74, .9],
  [3.3, 76, .3], [3.62, 78, .3], [3.94, 76, .3], [4.26, 74, .6], [4.9, 71, .3], [5.22, 69, .9],
  [6.3, 66, .3], [6.62, 64, .3], [6.94, 62, .6], [7.58, 69, .3], [7.9, 74, 1.2],
] as const).map(([startSec, pitch, durationSec], index) => ({startSec, pitch, durationSec, velocity: .72 + (index % 3) * .08}));

const playbackCues: readonly StarCueSource[] = ['score', 'notes'];
export type StarPointerApi = {move: (clientX: number, clientY: number, pointerType?: string) => void; leave: () => void};
/** Lazy WebGL star chart. Plates are fixed per mount; their mode and notes may change and morph. */
export function StarScore({plates, focus = null, active = true, interactive = false, pointerApiRef, cues = playbackCues, className = '', label, children}: {
  plates: StarPlate[]; focus?: string | null; active?: boolean; interactive?: boolean; pointerApiRef?: MutableRefObject<StarPointerApi | null>; cues?: readonly StarCueSource[]; className?: string; label?: string; children?: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), scene = useRef<StarScoreController | null>(null);
  const [near, setNear] = useState(false), [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const [still, setStill] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const latest = useRef({plates, focus, cues, active}); latest.current = {plates, focus, cues, active};
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)'), changed = () => setStill(preference.matches);
    preference.addEventListener('change', changed);
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {setNear(true); observer?.disconnect();}
    }, {rootMargin: '120px'}) : undefined;
    if (observer && container.current) observer.observe(container.current); else setNear(true);
    return () => {preference.removeEventListener('change', changed); observer?.disconnect();};
  }, []);
  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    setStatus('loading');
    const cancelStart = startWhenIdle(() => {void import('./star-score-scene.mjs').then(({mountStarScore}) => {
      if (cancelled || !host.current) return;
      const scope = container.current?.parentElement ?? document.body;
      scene.current = mountStarScore(host.current, {
        plates: latest.current.plates.map(plate => ({...plate, anchor: plate.anchor ? scope.querySelector<HTMLElement>(plate.anchor) ?? undefined : undefined})),
        interactive, still, compact: matchMedia('(max-width: 760px)').matches, pitchName, cue: () => readStarCue(latest.current.cues),
        onState: value => {if (!cancelled) setStatus(value);},
      });
      scene.current.setActive?.(latest.current.active);
      scene.current.setFocus(latest.current.focus);
      if (pointerApiRef) {
        pointerApiRef.current = {
          move: (clientX, clientY, pointerType) => scene.current?.pointClient?.(clientX, clientY, pointerType),
          leave: () => scene.current?.leavePointer?.(),
        };
      }
    }).catch(() => {if (!cancelled) setStatus('fallback');});});
    const unsubscribe = subscribeStarCue(() => scene.current?.wake());
    return () => {cancelled = true; cancelStart(); unsubscribe(); if (pointerApiRef) pointerApiRef.current = null; scene.current?.dispose(); scene.current = null;};
  }, [near, still, interactive]);
  useEffect(() => {for (const plate of plates) scene.current?.setPlate(plate.id, {mode: plate.mode, notes: plate.notes});}, [plates]);
  useEffect(() => {scene.current?.setFocus(focus);}, [focus]);
  useEffect(() => {scene.current?.setActive?.(active);}, [active]);
  return <div ref={container} className={`star-score ${className}`} data-scene-state={status} data-still={still}>
    <div ref={host} className="star-score-viewport" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}/>
    {children}
  </div>;
}
