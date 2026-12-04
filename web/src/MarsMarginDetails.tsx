import {useEffect, useRef, useState} from 'react';
import type {mountMarginScene} from './mars-margin-scene.mjs';
import {startWhenIdle} from './scene-start';

export function MarsMarginDetails({paused, enabled = true}: {paused: boolean; enabled?: boolean}) {
  const host = useRef<HTMLDivElement>(null), scene = useRef<ReturnType<typeof mountMarginScene> | null>(null);
  const currentPause = useRef(paused); currentPause.current = paused;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    function update() {
      void import('./mars-margin-scene.mjs').then(({mountMarginScene}) => {
        if (cancelled || !host.current) return;
        scene.current = mountMarginScene(host.current, currentPause.current); setReady(true);
      }).catch(() => {/* Optional ornaments never replace the working main scene or controls. */});
    }
    const cancelStart = startWhenIdle(update);
    return () => {cancelled = true; cancelStart(); scene.current?.dispose(); scene.current = null;};
  }, [enabled]);
  useEffect(() => {scene.current?.setPaused(paused);}, [paused]);
  return <div className="mars-margin-details" aria-hidden="true" data-details-ready={ready}>
    <div ref={host} className="mars-margin-canvas"/>
  </div>;
}
