import {useCallback, useEffect, useRef, useState} from 'react';
import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';

type WavePulse = {
  x: number;
  y: number;
  born: number;
  strength: number;
  radiusMax: number;
};

type AnchorStar = {
  u: number;
  v: number;
  period: number;
  phase: number;
  warm: boolean;
  major: boolean;
};

const TIER_MIST = ['.', '·', ',', "'", '.'] as const;
const TIER_DUST = [':', ';', '-', '~', '/', '(', ')', ':'] as const;
const TIER_ARMS = ['~', '1', '2', '3', '5', '6', '+', '~', '1', '3', '5', '='] as const;
const TIER_CORE = ['+', '*', '✦', '✧', '*'] as const;

const ANCHOR_STARS: readonly AnchorStar[] = [
  {u: 0.08, v: 0.16, period: 5.4, phase: 0.4, warm: false, major: false},
  {u: 0.19, v: 0.11, period: 6.8, phase: 2.1, warm: true, major: false},
  {u: 0.34, v: 0.14, period: 4.7, phase: 1.3, warm: false, major: true},
  {u: 0.46, v: 0.22, period: 5.9, phase: 3.8, warm: true, major: false},
  {u: 0.52, v: 0.78, period: 6.3, phase: 0.9, warm: false, major: false},
  {u: 0.43, v: 0.86, period: 7.4, phase: 4.5, warm: true, major: false},
  {u: 0.58, v: 0.12, period: 4.3, phase: 2.7, warm: true, major: true},
  {u: 0.64, v: 0.88, period: 5.6, phase: 5.1, warm: false, major: false},
  {u: 0.76, v: 0.10, period: 6.1, phase: 1.8, warm: false, major: false},
  {u: 0.88, v: 0.15, period: 4.9, phase: 3.2, warm: true, major: true},
  {u: 0.94, v: 0.32, period: 5.8, phase: 0.2, warm: false, major: false},
  {u: 0.92, v: 0.68, period: 6.6, phase: 2.4, warm: true, major: false},
  {u: 0.85, v: 0.86, period: 4.5, phase: 4.9, warm: false, major: true},
  {u: 0.71, v: 0.91, period: 7.1, phase: 1.1, warm: true, major: false},
  {u: 0.55, v: 0.44, period: 5.2, phase: 3.6, warm: false, major: false},
  {u: 0.96, v: 0.84, period: 6.4, phase: 5.7, warm: false, major: false},
];

function hash2(ix: number, iy: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Coherent trigonometric nebula turbulence in co-moving spiral coordinates.
 * Avoids frame-to-frame random snow while giving organic cloud knots and dark lanes.
 */
function nebulaFbm(u: number, v: number): number {
  const n1 = Math.sin(u * 2.3 + Math.cos(v * 1.9)) * Math.cos(v * 2.1 - Math.sin(u * 1.7));
  const n2 = Math.sin(u * 4.7 - v * 3.3 + 1.4) * Math.cos(u * 3.1 + v * 4.9 - 0.8);
  return 0.5 + 0.32 * n1 + 0.18 * n2;
}

export function AsciiNebulaStage({
  pointerPulseRef,
}: {
  pointerPulseRef?: React.MutableRefObject<((x: number, y: number, strong?: boolean) => void) | null>;
}) {
  useLocale();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const pulsesRef = useRef<WavePulse[]>([]);
  const pointerPosRef = useRef<{x: number; y: number; active: boolean}>({x: -999, y: -999, active: false});
  const lastMoveSpawnRef = useRef<{t: number; x: number; y: number}>({t: 0, x: -999, y: -999});
  const clockSecRef = useRef(14.2); // Start at an aesthetically balanced spiral phase
  const lastRafMsRef = useRef(0);
  const visibleRef = useRef(true);
  const drawOnceRef = useRef<(() => void) | null>(null);

  const pushPulse = useCallback((x: number, y: number, strong = false) => {
    const now = clockSecRef.current;
    pointerPosRef.current = {x, y, active: true};
    if (!strong) {
      const prev = lastMoveSpawnRef.current;
      const dist = Math.hypot(x - prev.x, y - prev.y);
      if (now - prev.t < 0.065 || dist < 18) return;
      lastMoveSpawnRef.current = {t: now, x, y};
    }
    const list = pulsesRef.current;
    list.push({
      x,
      y,
      born: now,
      strength: strong ? 0.52 : 0.25,
      radiusMax: strong ? 195 : 120,
    });
    if (list.length > 10) list.shift();
    if (paused || reducedMotion) drawOnceRef.current?.();
  }, [paused, reducedMotion]);

  useEffect(() => {
    if (pointerPulseRef) {
      pointerPulseRef.current = pushPulse;
      return () => {
        pointerPulseRef.current = null;
      };
    }
  }, [pointerPulseRef, pushPulse]);

  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 1;
    let height = 1;
    let dpr = 1;
    let cols = 1;
    let rows = 1;
    let cellW = 9.5;
    let cellH = 14.5;
    let rafId = 0;
    let disposed = false;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      const compact = nextW <= 760;
      cellW = compact ? 10.5 : 9.5;
      cellH = compact ? 15.5 : 14.5;
      cols = Math.max(12, Math.floor(nextW / cellW));
      rows = Math.max(8, Math.floor(nextH / cellH));
      if (nextW !== width || nextH !== height || nextDpr !== dpr) {
        width = nextW;
        height = nextH;
        dpr = nextDpr;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
    };

    const renderFrame = (tSec: number) => {
      if (disposed || width <= 4 || height <= 4) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const compact = width <= 760;
      // Galaxy center sits in the right observatory sky; left copy zone stays calm and legible.
      const gx = compact ? width * 0.76 : width * 0.725;
      const gy = compact ? height * 0.30 : height * 0.515;
      const radiusScale = compact
        ? Math.min(width * 0.52, height * 0.56)
        : Math.min(width * 0.34, height * 0.78);

      // Inclined grand-design spiral plane (~ -22 deg tilt, foreshortened minor axis)
      const cosTilt = Math.cos(-0.39);
      const sinTilt = Math.sin(-0.39);
      const squash = 0.52;

      // Prune expired pointer pulses
      const activePulses = pulsesRef.current.filter(p => tSec - p.born >= 0 && tSec - p.born < 1.35);
      pulsesRef.current = activePulses;

      const fontSize = compact ? 11 : 10.5;
      ctx.font = `400 ${fontSize}px "IBM Plex Mono", "Cascadia Code", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Precompute anchored blinking stars snapped to fixed upright grid cells
      const starMap = new Map<number, {glyph: string; alpha: number; warm: boolean; rayAlpha: number}>();
      for (let s = 0; s < ANCHOR_STARS.length; s++) {
        const st = ANCHOR_STARS[s];
        const sc = Math.min(cols - 2, Math.max(1, Math.round(st.u * (cols - 1))));
        const sr = Math.min(rows - 2, Math.max(1, Math.round(st.v * (rows - 1))));
        // Keep left copy sanctuary free of bright blinking stars
        if (!compact && sc * cellW < width * 0.42 && sr * cellH > height * 0.18 && sr * cellH < height * 0.84) {
          continue;
        }
        const wave = 0.5 + 0.5 * Math.sin((tSec * Math.PI * 2) / st.period + st.phase);
        const blink = Math.pow(wave, 7);
        const glyph = blink > 0.72 ? (st.major ? '✦' : '*') : blink > 0.34 ? '+' : '·';
        const alpha = 0.22 + blink * 0.74;
        const key = sr * cols + sc;
        starMap.set(key, {
          glyph,
          alpha,
          warm: st.warm,
          rayAlpha: st.major && blink > 0.82 ? (blink - 0.82) * 2.4 : 0,
        });
      }

      const coreBreath = 1 + 0.045 * Math.sin(tSec * 0.75);

      for (let r = 0; r < rows; r++) {
        const py = (r + 0.5) * cellH;
        for (let c = 0; c < cols; c++) {
          const px = (c + 0.5) * cellW;
          const cellKey = r * cols + c;

          // Text sanctuary attenuation so copy on the left is 100% crisp and undisturbed
          const textSanctuary = compact
            ? smoothstep(height * 0.62, height * 0.14, py) * 0.65 + smoothstep(width * 0.28, width * 0.78, px) * 0.35
            : smoothstep(width * 0.34, width * 0.53, px);

          // Project screen pixel into tilted galactic disk coordinates
          const dx = px - gx;
          const dy = py - gy;
          const rx = (dx * cosTilt - dy * sinTilt) / Math.max(60, radiusScale);
          const ry = (dx * sinTilt + dy * cosTilt) / (Math.max(60, radiusScale) * squash);
          const rad = Math.hypot(rx, ry);
          const theta = Math.atan2(ry, rx);

          // Interactive pointer ripple perturbation (upright grid stays fixed; field density & phase respond)
          let rippleBoost = 0;
          let phaseShift = 0;
          for (let i = 0; i < activePulses.length; i++) {
            const p = activePulses[i];
            const age = (tSec - p.born) / 1.35;
            const ringR = 10 + (1 - Math.pow(1 - age, 2.6)) * p.radiusMax;
            const dRing = Math.hypot(px - p.x, py - p.y) - ringR;
            const band = Math.exp(-(dRing * dRing) / 420) * (1 - age);
            rippleBoost += band * p.strength;
            phaseShift += band * 0.38;
          }
          if (pointerPosRef.current.active) {
            const dPtr = Math.hypot(px - pointerPosRef.current.x, py - pointerPosRef.current.y);
            if (dPtr < 78) {
              const near = (1 - dPtr / 78);
              rippleBoost += near * near * 0.14;
            }
          }

          let lum = 0;
          let warmth = 0;
          let matA = 0;
          let matB = 0;

          if (rad < 1.85) {
            // Differential rotation: inner spiral winds gently faster than outer nebula veil
            const omega = 0.095 / (1 + rad * 0.78);
            const coTheta = theta - omega * tSec + phaseShift;
            const logR = Math.log(rad + 0.085);
            const spiralPhase = coTheta - 2.55 * logR;

            // Twin logarithmic arms + dark dust rift on concave inner edge
            const armWave = Math.cos(2 * spiralPhase);
            const primaryArm = Math.pow(Math.max(0, 0.5 + 0.5 * armWave), 2.35);
            const dustRift = 1 - 0.42 * Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(2 * spiralPhase + 1.25)), 4.0);
            const outerSpur = Math.pow(Math.max(0, 0.5 + 0.5 * Math.cos(spiralPhase - 0.9)), 3.2) * 0.36;

            // Co-moving nebula knots
            const clouds = nebulaFbm(rad * 3.1, coTheta * 1.5);
            const radialEnvelope = Math.exp(-rad * 1.48) * smoothstep(1.82, 0.95, rad);
            const coreBulge = Math.exp(-rad * rad * 8.6) * 0.96 * coreBreath;
            const softHalo = Math.exp(-rad * 2.15) * 0.24 * clouds;

            lum = (
              coreBulge +
              radialEnvelope * (primaryArm * (0.52 + 0.62 * clouds) + outerSpur * clouds) * dustRift +
              softHalo
            ) * textSanctuary;

            warmth = Math.min(1, Math.exp(-rad * 1.85) * 1.05 + primaryArm * 0.22);
            const ringIdx = Math.round((rad * Math.max(60, radiusScale)) / 8.5);
            const cellsInRing = Math.max(8, Math.round(Math.PI * 2 * Math.max(1, ringIdx)));
            const normAngle = (((coTheta / (Math.PI * 2)) % 1) + 1) % 1;
            matA = ringIdx;
            matB = Math.floor(normAngle * cellsInRing);
          }

          lum = Math.min(1, lum + rippleBoost * Math.max(0.35, textSanctuary));
          if (rippleBoost > 0.04) {
            warmth = Math.min(1, warmth + rippleBoost * 0.85);
          }

          const anchor = starMap.get(cellKey);
          const leftRay = starMap.get(cellKey + 1);
          const rightRay = starMap.get(cellKey - 1);

          if (anchor && anchor.alpha > lum * 0.88) {
            // Subtle twinkle cell glow
            if (anchor.alpha > 0.45) {
              ctx.fillStyle = anchor.warm
                ? `rgba(243, 219, 173, ${(anchor.alpha * 0.09).toFixed(3)})`
                : `rgba(168, 198, 236, ${(anchor.alpha * 0.08).toFixed(3)})`;
              ctx.fillRect(px - cellW * 0.5 + 1, py - cellH * 0.5 + 1, cellW - 2, cellH - 2);
            }
            ctx.fillStyle = anchor.warm
              ? `rgba(255, 239, 204, ${anchor.alpha.toFixed(3)})`
              : `rgba(218, 233, 252, ${anchor.alpha.toFixed(3)})`;
            ctx.fillText(anchor.glyph, px, py);
            continue;
          }

          if ((leftRay && leftRay.rayAlpha > 0.05) || (rightRay && rightRay.rayAlpha > 0.05)) {
            const ra = Math.max(leftRay?.rayAlpha ?? 0, rightRay?.rayAlpha ?? 0);
            if (lum < 0.16) {
              ctx.fillStyle = `rgba(243, 219, 173, ${Math.min(0.55, ra).toFixed(3)})`;
              ctx.fillText('·', px, py);
              continue;
            }
          }

          if (lum < 0.078) continue;

          // Subtle tonal cell backdrop (character-mosaic depth on upright grid)
          if (lum > 0.16) {
            const tileAlpha = Math.min(0.115, (lum - 0.14) * 0.135);
            const tr = Math.round(126 + warmth * 114);
            const tg = Math.round(156 + warmth * 60);
            const tb = Math.round(202 - warmth * 48);
            ctx.fillStyle = `rgba(${tr}, ${tg}, ${tb}, ${tileAlpha.toFixed(3)})`;
            ctx.fillRect(px - cellW * 0.5 + 0.75, py - cellH * 0.5 + 0.75, cellW - 1.5, cellH - 1.5);
          }

          // Deterministic co-moving character pick (no random frame flicker)
          const h = hash2(Math.floor(matA) + c * 0, Math.floor(matB));
          let glyph: string;
          if (lum < 0.21) {
            glyph = TIER_MIST[Math.floor(h * TIER_MIST.length) % TIER_MIST.length];
          } else if (lum < 0.41) {
            glyph = TIER_DUST[Math.floor(h * TIER_DUST.length) % TIER_DUST.length];
          } else if (lum < 0.69) {
            glyph = TIER_ARMS[Math.floor(h * TIER_ARMS.length) % TIER_ARMS.length];
          } else {
            glyph = TIER_CORE[Math.floor(h * TIER_CORE.length) % TIER_CORE.length];
          }

          // Blend from cool silver-slate mist (#8EA8CA) in outer veil to warm starlight gold (#FFF0CE) in core
          const cr = Math.round(142 + warmth * 111);
          const cg = Math.round(168 + warmth * 72);
          const cb = Math.round(204 + warmth * 4);
          const glyphAlpha = Math.min(0.96, 0.18 + lum * 0.86);
          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${glyphAlpha.toFixed(3)})`;
          ctx.fillText(glyph, px, py);
        }
      }
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastRafMsRef.current = 0;
    };

    const tick = (nowMs: number) => {
      if (disposed) return;
      if (lastRafMsRef.current > 0) {
        const dt = Math.min(0.05, Math.max(0, (nowMs - lastRafMsRef.current) / 1000));
        clockSecRef.current += dt;
      }
      lastRafMsRef.current = nowMs;
      renderFrame(clockSecRef.current);
      if (!paused && !reducedMotion && visibleRef.current && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const syncPlayback = () => {
      syncSize();
      if (!paused && !reducedMotion && visibleRef.current && !document.hidden) {
        if (!rafId) {
          lastRafMsRef.current = 0;
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        renderFrame(clockSecRef.current);
      }
    };

    drawOnceRef.current = () => {
      syncSize();
      renderFrame(clockSecRef.current);
    };

    syncPlayback();
    document.fonts?.ready.then(() => {
      if (!disposed) drawOnceRef.current?.();
    }).catch(() => {});

    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => syncPlayback())
      : null;
    ro?.observe(canvas);

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(entries => {
          visibleRef.current = entries.some(entry => entry.isIntersecting);
          syncPlayback();
        }, {threshold: 0.02})
      : null;
    io?.observe(canvas);

    const onVisibility = () => syncPlayback();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      stopLoop();
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [paused, reducedMotion]);

  const isStatic = paused || reducedMotion;
  const toggleLabel = paused ? t('恢复星云') : t('暂停星云');

  return (
    <div className="welcome-nebula-stage" data-static={isStatic || undefined}>
      <canvas ref={canvasRef} className="welcome-nebula-canvas" aria-hidden="true" />
      {!reducedMotion && (
        <button
          type="button"
          className="welcome-nebula-toggle"
          aria-pressed={paused}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={event => {
            event.stopPropagation();
            setPaused(value => !value);
          }}
        >
          <i aria-hidden="true" />
          <span>{toggleLabel}</span>
        </button>
      )}
    </div>
  );
}
