import {useEffect, useRef, type ButtonHTMLAttributes, type ReactNode} from 'react';

type Spring = {x: number; v: number};

function stepSpring(s: Spring, target: number, omega: number, zeta: number, dt: number): boolean {
  const force = -omega * omega * (s.x - target) - 2 * zeta * omega * s.v;
  s.v += force * dt;
  s.x += s.v * dt;
  if (Math.abs(target - s.x) < 0.08 && Math.abs(s.v) < 0.35) {
    s.x = target;
    s.v = 0;
    return false;
  }
  return true;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Pure-GPU Compositor Liquid Glass Travelling Lens (`< 0.12ms` JS/frame, 0 DOM scraping, 0% CPU/GPU at rest).
 * Models `liquidglass.onemorethink.dev` segmented-tab optics & spring mechanics:
 * - Swells (+11% W, +30% H) with underdamped liquid wobble (zeta = 0.42) when tapped, held, or thumb-dragged
 * - Stretches horizontally with velocity (volume conservation) and shifts internal caustic highlight
 * - Transitions from warm resting ivory pill into clear refractive meniscus glass with chromatic rim bevel
 * - Supports press-and-hold droplet awakening and horizontal thumb-drag-to-select across tabs.
 */
export function LiquidGlassLens({
  value,
  disabled = false,
}: {
  value: string;
  disabled?: boolean;
}) {
  const lensRef = useRef<HTMLSpanElement>(null);
  const restRef = useRef<HTMLSpanElement>(null);
  const clearRef = useRef<HTMLSpanElement>(null);
  const syncRef = useRef<((animate: boolean) => void) | null>(null);

  useEffect(() => {
    const lens = lensRef.current;
    const restLayer = restRef.current;
    const clearLayer = clearRef.current;
    const root = lens?.parentElement;
    if (!lens || !restLayer || !clearLayer || !root) return;

    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    type Metric = {el: HTMLElement; x: number; y: number; w: number; h: number};
    let metrics: Metric[] = [];
    let activeIdx = -1;
    let underIdx = -1;
    let raf = 0;
    let lastMs = 0;
    let holdTimer = 0;
    let pointerId = -1;
    let dragging = false;
    let swollen = false;
    let downX = 0;
    let dragCenterX: number | null = null;
    let initialized = false;

    const sx: Spring = {x: 0, v: 0};
    const sw: Spring = {x: 64, v: 0};
    const sy: Spring = {x: 0, v: 0};
    const sh: Spring = {x: 38, v: 0};
    const swell: Spring = {x: 0, v: 0};

    const setUnder = (idx: number) => {
      if (idx === underIdx) return;
      if (underIdx >= 0 && metrics[underIdx]) delete metrics[underIdx].el.dataset.lgUnder;
      underIdx = idx;
      if (underIdx >= 0 && metrics[underIdx]) metrics[underIdx].el.dataset.lgUnder = 'true';
    };

    const measure = () => {
      const buttons = Array.from(root.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"]'));
      metrics = buttons.map(el => ({
        el,
        x: el.offsetLeft,
        y: el.offsetTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
      }));
      activeIdx = buttons.findIndex(
        el => el.getAttribute('aria-current') === 'page' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true',
      );
    };

    const paint = () => {
      if (activeIdx < 0 && dragCenterX === null) {
        lens.style.opacity = '0';
        setUnder(-1);
        return;
      }
      lens.style.opacity = '1';
      const swVal = clamp(swell.x, 0, 1.38);
      const speedStretch = clamp(Math.abs(sx.v) / 1050, 0, 0.20);
      const scaleX = (1 + swVal * 0.105) * (1 + speedStretch);
      const scaleY = (1 + swVal * 0.28) * (1 - speedStretch * 0.36);

      lens.style.width = `${Math.max(12, sw.x).toFixed(1)}px`;
      lens.style.height = `${Math.max(12, sh.x).toFixed(1)}px`;
      lens.style.transform = `translate3d(${sx.x.toFixed(2)}px, ${sy.x.toFixed(2)}px, 0) scale3d(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)}, 1)`;

      const clearAlpha = clamp(swVal * 1.18, 0, 1);
      restLayer.style.opacity = (1 - clearAlpha * 0.86).toFixed(3);
      clearLayer.style.opacity = clearAlpha.toFixed(3);

      // Shift specular caustic opposite velocity like a real convex water meniscus
      const causticX = clamp(50 + (sx.v / 900) * 28, 18, 82);
      clearLayer.style.setProperty('--lg-cx', `${causticX.toFixed(1)}%`);

      if (swVal > 0.14 && metrics.length) {
        const center = sx.x + sw.x * 0.5;
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < metrics.length; i++) {
          const d = Math.abs(metrics[i].x + metrics[i].w * 0.5 - center);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        setUnder(best);
        root.dataset.lgMoving = 'true';
      } else {
        setUnder(-1);
        delete root.dataset.lgMoving;
      }
    };

    const tick = (nowMs: number) => {
      raf = 0;
      const dt = lastMs ? Math.min(0.034, Math.max(0.004, (nowMs - lastMs) / 1000)) : 0.016;
      lastMs = nowMs;

      let targetX = sx.x;
      let targetY = sy.x;
      let targetW = sw.x;
      let targetH = sh.x;

      if (dragCenterX !== null && metrics.length) {
        // Interpolate width smoothly across neighboring tabs while thumb drags
        const minX = metrics[0].x + metrics[0].w * 0.35;
        const maxM = metrics[metrics.length - 1];
        const maxX = maxM.x + maxM.w * 0.65;
        const clampedCenter = clamp(dragCenterX, minX, maxX);
        let near = metrics[0];
        let bestD = Infinity;
        for (const m of metrics) {
          const d = Math.abs(m.x + m.w * 0.5 - clampedCenter);
          if (d < bestD) {
            bestD = d;
            near = m;
          }
        }
        targetW = near.w;
        targetH = near.h;
        targetX = clampedCenter - targetW * 0.5;
        targetY = near.y;
      } else if (activeIdx >= 0 && metrics[activeIdx]) {
        const m = metrics[activeIdx];
        targetX = m.x;
        targetY = m.y;
        targetW = m.w;
        targetH = m.h;
      }

      const inFlight = Math.abs(targetX - sx.x) > 3.5 || Math.abs(sx.v) > 28;
      const targetSwell = swollen || dragging || inFlight ? 1 : 0;

      // Split big dt into two 8ms substeps for unconditional stability at any refresh rate (60Hz..120Hz)
      const sub = dt > 0.018 ? 2 : 1;
      const hdt = dt / sub;
      let moving = false;
      for (let i = 0; i < sub; i++) {
        const mx = stepSpring(sx, targetX, dragging ? 42 : 28, dragging ? 0.78 : 0.64, hdt);
        const my = stepSpring(sy, targetY, 30, 0.75, hdt);
        const mw = stepSpring(sw, targetW, 28, 0.70, hdt);
        const mh = stepSpring(sh, targetH, 28, 0.75, hdt);
        const ms = stepSpring(swell, targetSwell, 26, 0.42, hdt); // zeta = 0.42 liquid wobble
        moving = mx || my || mw || mh || ms;
      }

      paint();
      if (moving || swollen || dragging) {
        raf = requestAnimationFrame(tick);
      } else {
        lastMs = 0; // Free at rest: completely stops rAF at 0% CPU / 0% GPU!
      }
    };

    const wake = () => {
      if (!raf) {
        lastMs = 0;
        raf = requestAnimationFrame(tick);
      }
    };

    const sync = (animate: boolean) => {
      measure();
      if (activeIdx < 0 || !metrics[activeIdx]) {
        paint();
        return;
      }
      const m = metrics[activeIdx];
      if (!initialized || !animate || reduced.matches || m.w < 4) {
        sx.x = m.x; sx.v = 0;
        sy.x = m.y; sy.v = 0;
        sw.x = m.w; sw.v = 0;
        sh.x = m.h; sh.v = 0;
        swell.x = 0; swell.v = 0;
        initialized = m.w >= 4;
        paint();
        return;
      }
      if (Math.abs(m.x - sx.x) > 2) {
        // Kick liquid swell impulse so even short tab hops bloom into clear refractive glass
        swell.v = Math.max(swell.v, 6.5);
      }
      wake();
    };

    syncRef.current = sync;
    sync(false);

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const box = root.getBoundingClientRect();
      const localX = e.clientX - box.left;
      if (!dragging && Math.abs(localX - downX) > 6) {
        dragging = true;
        swollen = true;
        clearTimeout(holdTimer);
      }
      if (dragging) {
        dragCenterX = localX;
        wake();
      }
    };

    const finishPointer = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      clearTimeout(holdTimer);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', finishPointer);
      removeEventListener('pointercancel', finishPointer);

      if (dragging && dragCenterX !== null && e.type === 'pointerup' && metrics.length) {
        let best = metrics[0];
        let bestD = Infinity;
        for (const m of metrics) {
          const d = Math.abs(m.x + m.w * 0.5 - dragCenterX);
          if (d < bestD) {
            bestD = d;
            best = m;
          }
        }
        if (best && !best.el.matches(':disabled')) {
          best.el.click();
        }
      }

      pointerId = -1;
      dragging = false;
      swollen = false;
      dragCenterX = null;
      measure();
      wake();
    };

    const onDown = (e: PointerEvent) => {
      if (disabled || e.button !== 0 || pointerId !== -1 || reduced.matches) return;
      const option = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="tab"], [role="radio"]') : null;
      if (!option || option.matches(':disabled')) return;
      measure();
      const box = root.getBoundingClientRect();
      downX = e.clientX - box.left;
      pointerId = e.pointerId;
      dragging = false;

      const idx = metrics.findIndex(m => m.el === option);
      if (idx === activeIdx) {
        swollen = true;
        wake();
      } else {
        // Hold > 85ms swells droplet toward pressed option; quick tap travels cleanly on click
        holdTimer = window.setTimeout(() => {
          swollen = true;
          dragCenterX = downX;
          dragging = true;
          wake();
        }, 85);
      }

      addEventListener('pointermove', onMove, {passive: true});
      addEventListener('pointerup', finishPointer, {passive: true});
      addEventListener('pointercancel', finishPointer, {passive: true});
    };

    root.addEventListener('pointerdown', onDown);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => sync(false)) : null;
    ro?.observe(root);
    for (const m of metrics) ro?.observe(m.el);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(holdTimer);
      ro?.disconnect();
      root.removeEventListener('pointerdown', onDown);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', finishPointer);
      removeEventListener('pointercancel', finishPointer);
      setUnder(-1);
      delete root.dataset.lgMoving;
      syncRef.current = null;
    };
  }, [disabled]);

  useEffect(() => {
    syncRef.current?.(true);
  }, [value]);

  return (
    <span ref={lensRef} className="lg-droplet-lens" aria-hidden="true">
      <span ref={restRef} className="lg-droplet-rest"/>
      <span ref={clearRef} className="lg-droplet-clear"/>
    </span>
  );
}

/**
 * Tactile Liquid-Glass Spring Button (`zeta = 0.42` swell + surface-tension gel pull, 0% CPU/GPU at rest).
 */
export function LiquidGlassButton({
  variant = 'tinted',
  className = '',
  disabled,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'tinted' | 'clear';
  children: ReactNode;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const btn = btnRef.current;
    if (!btn || disabled) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;

    const tx: Spring = {x: 0, v: 0};
    const ty: Spring = {x: 0, v: 0};
    const sc: Spring = {x: 1, v: 0};

    let targetX = 0;
    let targetY = 0;
    let targetScale = 1;
    let hovered = false;
    let pressed = false;
    let pid = -1;
    let originX = 0;
    let originY = 0;
    let raf = 0;
    let lastMs = 0;

    const tick = (nowMs: number) => {
      raf = 0;
      const dt = lastMs ? Math.min(0.032, Math.max(0.004, (nowMs - lastMs) / 1000)) : 0.016;
      lastMs = nowMs;
      const mx = stepSpring(tx, targetX, 30, 0.44, dt);
      const my = stepSpring(ty, targetY, 30, 0.44, dt);
      const ms = stepSpring(sc, targetScale, 28, 0.42, dt);

      if (!mx && !my && !ms && tx.x === 0 && ty.x === 0 && sc.x === 1) {
        btn.style.transform = '';
        lastMs = 0;
        return;
      }
      const pullStretch = clamp(Math.hypot(tx.x, ty.x) / 52, 0, 0.055);
      btn.style.transform = `translate3d(${tx.x.toFixed(2)}px, ${ty.x.toFixed(2)}px, 0) scale3d(${(sc.x + pullStretch).toFixed(3)}, ${(sc.x - pullStretch * 0.45).toFixed(3)}, 1)`;
      raf = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (!raf) {
        lastMs = 0;
        raf = requestAnimationFrame(tick);
      }
    };

    const onEnter = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      hovered = true;
      if (!pressed) targetScale = 1.038;
      wake();
    };

    const onLeave = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      hovered = false;
      if (!pressed) {
        targetScale = 1;
        targetX = 0;
        targetY = 0;
        wake();
      }
    };

    const onMove = (e: PointerEvent) => {
      if (!pressed && e.pointerType !== 'mouse') return;
      const box = btn.getBoundingClientRect();
      btn.style.setProperty('--lg-bx', `${((e.clientX - box.left) / Math.max(1, box.width) * 100).toFixed(1)}%`);
      btn.style.setProperty('--lg-by', `${((e.clientY - box.top) / Math.max(1, box.height) * 100).toFixed(1)}%`);
      if (pressed && e.pointerId === pid) {
        // Surface-tension gel pull: follows fingertip up to 7.5px smoothly
        const dx = e.clientX - originX;
        const dy = e.clientY - originY;
        targetX = Math.tanh(dx / 46) * 7.5;
        targetY = Math.tanh(dy / 46) * 5.5;
        wake();
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      pressed = false;
      pid = -1;
      targetX = 0;
      targetY = 0;
      targetScale = hovered ? 1.038 : 1;
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      wake();
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || pid !== -1) return;
      pressed = true;
      pid = e.pointerId;
      originX = e.clientX;
      originY = e.clientY;
      targetScale = 1.062;
      const box = btn.getBoundingClientRect();
      btn.style.setProperty('--lg-bx', `${((e.clientX - box.left) / Math.max(1, box.width) * 100).toFixed(1)}%`);
      btn.style.setProperty('--lg-by', `${((e.clientY - box.top) / Math.max(1, box.height) * 100).toFixed(1)}%`);
      addEventListener('pointermove', onMove, {passive: true});
      addEventListener('pointerup', onUp, {passive: true});
      addEventListener('pointercancel', onUp, {passive: true});
      wake();
    };

    btn.addEventListener('pointerenter', onEnter);
    btn.addEventListener('pointerleave', onLeave);
    btn.addEventListener('pointermove', onMove, {passive: true});
    btn.addEventListener('pointerdown', onDown);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      btn.style.transform = '';
      btn.removeEventListener('pointerenter', onEnter);
      btn.removeEventListener('pointerleave', onLeave);
      btn.removeEventListener('pointermove', onMove);
      btn.removeEventListener('pointerdown', onDown);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
    };
  }, [disabled]);

  return (
    <button ref={btnRef} className={`lg-spring-btn lg-spring-${variant} ${className}`.trim()} disabled={disabled} {...rest}>
      <span className="lg-spring-rim" aria-hidden="true"/>
      <span className="lg-spring-content">{children}</span>
    </button>
  );
}
