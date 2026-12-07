import {useCallback, useEffect, useRef, useState} from 'react';

type WavePulse = {
  x: number;
  y: number;
  born: number;
  strength: number;
  radiusMax: number;
};

type WakeNode = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
};

type AnchorStar = {
  u: number;
  v: number;
  period: number;
  phase: number;
  warm: boolean;
  major: boolean;
};

const ALL_GLYPHS = ['.', '·', ',', "'", ':', ';', '-', '~', '/', '(', ')', '1', '2', '3', '5', '6', '+', '*', '✦', '✧'] as const;
const GLYPH_INDEX: Record<string, number> = Object.fromEntries(ALL_GLYPHS.map((g, i) => [g, i]));

const TIER_MIST = ['.', '·', ',', "'", '·'] as const;
const TIER_DUST = [':', ';', '-', '~', '/', '(', ')', '·'] as const;
const TIER_ARMS = ['~', '1', '2', '3', '5', '6', '+', '~', '1', '3', '5', ':'] as const;
const TIER_CORE = ['+', '*', '✦', '✧', '✦'] as const;
const WARMTH_BINS = 5;

const ANCHOR_STARS: readonly AnchorStar[] = [
  {u: 0.06, v: 0.14, period: 4.8, phase: 0.2, warm: false, major: false},
  {u: 0.17, v: 0.10, period: 5.9, phase: 1.7, warm: true, major: true},
  {u: 0.31, v: 0.13, period: 4.3, phase: 0.9, warm: false, major: true},
  {u: 0.44, v: 0.16, period: 5.4, phase: 3.1, warm: true, major: false},
  {u: 0.49, v: 0.36, period: 4.6, phase: 2.3, warm: false, major: true},
  {u: 0.47, v: 0.79, period: 5.7, phase: 0.5, warm: false, major: false},
  {u: 0.39, v: 0.88, period: 6.4, phase: 4.2, warm: true, major: true},
  {u: 0.56, v: 0.11, period: 3.9, phase: 1.4, warm: true, major: true},
  {u: 0.61, v: 0.87, period: 5.1, phase: 4.8, warm: false, major: true},
  {u: 0.67, v: 0.21, period: 6.2, phase: 2.9, warm: false, major: false},
  {u: 0.78, v: 0.09, period: 4.4, phase: 0.7, warm: true, major: true},
  {u: 0.89, v: 0.14, period: 5.3, phase: 3.5, warm: true, major: true},
  {u: 0.95, v: 0.29, period: 4.7, phase: 1.9, warm: false, major: false},
  {u: 0.93, v: 0.54, period: 6.0, phase: 5.2, warm: true, major: false},
  {u: 0.94, v: 0.74, period: 4.2, phase: 2.6, warm: false, major: true},
  {u: 0.86, v: 0.89, period: 5.0, phase: 4.4, warm: true, major: true},
  {u: 0.73, v: 0.92, period: 6.5, phase: 1.1, warm: false, major: false},
  {u: 0.54, v: 0.62, period: 5.5, phase: 3.9, warm: true, major: false},
  {u: 0.83, v: 0.36, period: 4.9, phase: 0.0, warm: false, major: false},
  {u: 0.63, v: 0.72, period: 5.8, phase: 2.1, warm: true, major: false},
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

function nebulaFbm(u: number, v: number): number {
  const n1 = Math.sin(u * 2.2 + Math.cos(v * 1.8)) * Math.cos(v * 2.0 - Math.sin(u * 1.6));
  const n2 = Math.sin(u * 4.5 - v * 3.1 + 1.3) * Math.cos(u * 2.9 + v * 4.6 - 0.7);
  return 0.5 + 0.33 * n1 + 0.17 * n2;
}

export type NebulaPointerApi = {
  move: (x: number, y: number) => void;
  click: (x: number, y: number) => void;
  leave: () => void;
};

export function AsciiNebulaStage({
  pointerApiRef,
  active = true,
}: {
  pointerApiRef?: React.MutableRefObject<NebulaPointerApi | null>;
  active?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const pulsesRef = useRef<WavePulse[]>([]);
  const wakeRef = useRef<WakeNode[]>([]);
  const pointerTargetRef = useRef<{x: number; y: number; active: boolean}>({x: 0, y: 0, active: false});
  const pointerSmoothRef = useRef<{x: number; y: number; strength: number}>({x: 0, y: 0, strength: 0});
  const lastWakeSpawnRef = useRef<{t: number; x: number; y: number}>({t: 0, x: -999, y: -999});
  const clockSecRef = useRef(9.6);
  const lastRafMsRef = useRef(0);
  const lastDrawMsRef = useRef(0);
  const visibleRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const drawOnceRef = useRef<(() => void) | null>(null);

  const handleMove = useCallback((x: number, y: number) => {
    const now = clockSecRef.current;
    const prev = pointerTargetRef.current;
    if (!prev.active) {
      pointerSmoothRef.current.x = x;
      pointerSmoothRef.current.y = y;
    }
    pointerTargetRef.current = {x, y, active: true};

    const last = lastWakeSpawnRef.current;
    const dx = x - last.x;
    const dy = y - last.y;
    const dist = Math.hypot(dx, dy);
    if (dist >= 12 && now - last.t >= 0.028) {
      lastWakeSpawnRef.current = {t: now, x, y};
      const wake = wakeRef.current;
      wake.push({
        x,
        y,
        vx: dx / Math.max(1, dist),
        vy: dy / Math.max(1, dist),
        born: now,
      });
      if (wake.length > 22) wake.shift();
    }
    if (reducedMotion) drawOnceRef.current?.();
    else wakeLoopRef.current?.();
  }, [reducedMotion]);

  const handleClick = useCallback((x: number, y: number) => {
    const now = clockSecRef.current;
    pointerTargetRef.current = {x, y, active: true};
    const list = pulsesRef.current;
    list.push({
      x,
      y,
      born: now,
      strength: 0.58,
      radiusMax: 215,
    });
    if (list.length > 8) list.shift();
    if (reducedMotion) drawOnceRef.current?.();
    else wakeLoopRef.current?.();
  }, [reducedMotion]);

  const handleLeave = useCallback(() => {
    pointerTargetRef.current.active = false;
  }, []);

  useEffect(() => {
    if (pointerApiRef) {
      pointerApiRef.current = {move: handleMove, click: handleClick, leave: handleLeave};
      return () => {
        pointerApiRef.current = null;
      };
    }
  }, [pointerApiRef, handleMove, handleClick, handleLeave]);

  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    wakeLoopRef.current?.();
  }, [active]);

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
    let cellW = 10;
    let cellH = 15;
    let rafId = 0;
    let disposed = false;

    // Pre-baked monochrome-to-gold glyph sprite atlas: eliminates hundreds of FreeType fillText calls & GC strings per frame.
    const atlas = document.createElement('canvas');
    const actx = atlas.getContext('2d');
    let atlasDpr = 0;
    let atlasCompact = false;
    let slotW = 16;
    let slotH = 20;
    let cssSlotW = 16;
    let cssSlotH = 20;

    const ensureAtlas = (compact: boolean, curDpr: number) => {
      if (!actx || (atlasDpr === curDpr && atlasCompact === compact)) return;
      atlasDpr = curDpr;
      atlasCompact = compact;
      cssSlotW = 16;
      cssSlotH = 20;
      slotW = Math.round(cssSlotW * curDpr);
      slotH = Math.round(cssSlotH * curDpr);
      atlas.width = ALL_GLYPHS.length * slotW;
      atlas.height = (WARMTH_BINS + 2) * slotH; // last 2 rows = anchor cool & anchor warm
      actx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
      actx.clearRect(0, 0, ALL_GLYPHS.length * cssSlotW, (WARMTH_BINS + 2) * cssSlotH);
      const fontSize = compact ? 10.5 : 11;
      actx.font = `400 ${fontSize}px "IBM Plex Mono", "Cascadia Code", Consolas, monospace`;
      actx.textAlign = 'center';
      actx.textBaseline = 'middle';

      for (let b = 0; b < WARMTH_BINS; b++) {
        const w = b / (WARMTH_BINS - 1);
        const cr = Math.round(152 + w * 101);
        const cg = Math.round(180 + w * 62);
        const cb = Math.round(220 - w * 8);
        actx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
        const cy = (b + 0.5) * cssSlotH;
        for (let g = 0; g < ALL_GLYPHS.length; g++) {
          actx.fillText(ALL_GLYPHS[g], (g + 0.5) * cssSlotW, cy);
        }
      }
      // Row WARMTH_BINS: anchor cool, Row WARMTH_BINS + 1: anchor warm
      actx.fillStyle = 'rgb(220, 235, 255)';
      for (let g = 0; g < ALL_GLYPHS.length; g++) {
        actx.fillText(ALL_GLYPHS[g], (g + 0.5) * cssSlotW, (WARMTH_BINS + 0.5) * cssSlotH);
      }
      actx.fillStyle = 'rgb(255, 241, 208)';
      for (let g = 0; g < ALL_GLYPHS.length; g++) {
        actx.fillText(ALL_GLYPHS[g], (g + 0.5) * cssSlotW, (WARMTH_BINS + 1.5) * cssSlotH);
      }
    };

    const syncSize = (): boolean => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return false;
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const compact = nextW <= 760;
      const nextDpr = Math.min(window.devicePixelRatio || 1, compact ? 1.35 : 1.85);
      cellW = compact ? 12 : 10;
      cellH = compact ? 16.5 : 15;
      cols = Math.max(12, Math.floor(nextW / cellW));
      rows = Math.max(8, Math.floor(nextH / cellH));
      ensureAtlas(compact, nextDpr);
      if (nextW !== width || nextH !== height || nextDpr !== dpr) {
        width = nextW;
        height = nextH;
        dpr = nextDpr;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        return true;
      }
      return false;
    };

    const starMap = new Map<number, {glyphIdx: number; alpha: number; warm: boolean; rayAlpha: number}>();

    const renderFrame = (tSec: number, dtSec = 0.016) => {
      if (disposed || width <= 4 || height <= 4) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, width, height);

      const target = pointerTargetRef.current;
      const smooth = pointerSmoothRef.current;
      const lerp = 1 - Math.exp(-dtSec * 12);
      if (target.active) {
        smooth.x += (target.x - smooth.x) * lerp;
        smooth.y += (target.y - smooth.y) * lerp;
        smooth.strength += (1 - smooth.strength) * (1 - Math.exp(-dtSec * 8));
      } else {
        smooth.strength *= Math.exp(-dtSec * 3.8);
      }

      const compact = width <= 760;
      const parallaxX = !compact && smooth.strength > 0.01 ? ((smooth.x / width) - 0.65) * 14 * smooth.strength : 0;
      const parallaxY = !compact && smooth.strength > 0.01 ? ((smooth.y / height) - 0.5) * 9 * smooth.strength : 0;

      const gx = (compact ? width * 0.76 : width * 0.725) + parallaxX;
      const gy = (compact ? height * 0.25 : height * 0.50) + parallaxY;
      const radiusScale = compact
        ? Math.max(76, Math.min(width * 0.44, height * 0.46))
        : Math.max(116, Math.min(width * 0.30, height * 0.68));

      const cosTilt = Math.cos(-0.35);
      const sinTilt = Math.sin(-0.35);
      const squash = 0.64;

      const activePulses = pulsesRef.current.filter(p => tSec - p.born >= 0 && tSec - p.born < 1.35);
      pulsesRef.current = activePulses;

      const activeWake = wakeRef.current.filter(w => tSec - w.born >= 0 && tSec - w.born < 0.92);
      wakeRef.current = activeWake;

      if (smooth.strength > 0.02 && !reducedMotion) {
        const grad = ctx.createRadialGradient(smooth.x, smooth.y, 4, smooth.x, smooth.y, 136);
        grad.addColorStop(0, `rgba(196, 222, 255, ${(0.095 * smooth.strength).toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(243, 219, 173, ${(0.045 * smooth.strength).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(16, 28, 52, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      starMap.clear();
      for (let s = 0; s < ANCHOR_STARS.length; s++) {
        const st = ANCHOR_STARS[s];
        const sc = Math.min(cols - 2, Math.max(1, Math.round(st.u * (cols - 1))));
        const sr = Math.min(rows - 2, Math.max(1, Math.round(st.v * (rows - 1))));
        if (!compact && sc * cellW < width * 0.40 && sr * cellH > height * 0.20 && sr * cellH < height * 0.82) {
          continue;
        }
        if (compact && sc * cellW < width * 0.55 && sr * cellH > height * 0.34) {
          continue;
        }
        const wave = 0.5 + 0.5 * Math.sin((tSec * Math.PI * 2) / st.period + st.phase);
        const blink = wave * wave * wave * wave;
        const glyph = blink > 0.68 ? (st.major ? '✦' : '*') : blink > 0.32 ? '+' : '·';
        const alpha = 0.26 + blink * 0.72;
        const key = sr * cols + sc;
        starMap.set(key, {
          glyphIdx: GLYPH_INDEX[glyph] ?? 1,
          alpha,
          warm: st.warm,
          rayAlpha: st.major && blink > 0.78 ? (blink - 0.78) * 2.4 : 0,
        });
      }

      const coreBreath = 1 + 0.05 * Math.sin(tSec * 0.8);
      const veilX = gx - radiusScale * 0.92;
      const veilY = gy - radiusScale * 0.36;
      const halfDrawW = cssSlotW * 0.5;
      const halfDrawH = cssSlotH * 0.5;
      const dashIdx = GLYPH_INDEX['-'];

      for (let r = 0; r < rows; r++) {
        const py = (r + 0.5) * cellH;
        for (let c = 0; c < cols; c++) {
          const px = (c + 0.5) * cellW;
          const cellKey = r * cols + c;

          const textSanctuary = compact
            ? smoothstep(0.18, 0.62, (px / width) * 0.58 + (1 - py / height) * 0.62)
            : smoothstep(width * 0.33, width * 0.51, px);

          if (textSanctuary < 0.02 && !starMap.has(cellKey)) continue;

          const dx = px - gx;
          const dy = py - gy;
          const rx = (dx * cosTilt - dy * sinTilt) / radiusScale;
          const ry = (dx * sinTilt + dy * cosTilt) / (radiusScale * squash);
          const rad = Math.hypot(rx, ry);

          let rippleBoost = 0;
          let phaseShift = 0;

          for (let i = 0; i < activePulses.length; i++) {
            const p = activePulses[i];
            const age = (tSec - p.born) / 1.35;
            const ringR = 10 + (1 - Math.pow(1 - age, 2.6)) * p.radiusMax;
            const dRing = Math.hypot(px - p.x, py - p.y) - ringR;
            if (Math.abs(dRing) < 48) {
              const band = Math.exp(-(dRing * dRing) / 420) * (1 - age);
              rippleBoost += band * p.strength;
              phaseShift += band * 0.42;
            }
          }

          if (smooth.strength > 0.02) {
            const dLens = Math.hypot(px - smooth.x, py - smooth.y);
            if (dLens < 96) {
              const lens = 1 - dLens / 96;
              const sq = lens * lens * smooth.strength;
              rippleBoost += sq * 0.28;
              phaseShift += sq * 0.45;
            }
          }
          for (let w = 0; w < activeWake.length; w++) {
            const node = activeWake[w];
            const dWake = Math.hypot(px - node.x, py - node.y);
            if (dWake < 52) {
              const age = (tSec - node.born) / 0.92;
              const falloff = (1 - dWake / 52) * (1 - age);
              rippleBoost += falloff * falloff * 0.22;
              phaseShift += falloff * 0.24;
            }
          }

          let lum = 0;
          let warmth = 0;
          let matA = c;
          let matB = r;

          if (rad < 1.72) {
            const theta = Math.atan2(ry, rx);
            const omega = 0.105 / (1 + rad * 0.65);
            const coTheta = theta - omega * tSec + phaseShift;
            const armTwist = 3.15 * Math.pow(rad, 0.72);
            const spiralAngle = coTheta - armTwist;

            const c0 = Math.max(0, 0.5 + 0.5 * Math.cos(2 * spiralAngle));
            const c0_2 = c0 * c0;
            const armRidge = c0_2 * c0_2 * c0;
            const c1 = Math.max(0, 0.5 + 0.5 * Math.cos(2 * (spiralAngle + 0.48)));
            const trailingVeil = c1 * c1 * Math.sqrt(c1) * 0.30;
            const c2 = Math.max(0, 0.5 + 0.5 * Math.cos(spiralAngle - 1.05));
            const c2_2 = c2 * c2;
            const outerFeather = c2_2 * c2_2 * 0.24;

            const clouds = nebulaFbm(rad * 2.8, coTheta * 1.6);
            const armEnvelope = smoothstep(0.06, 0.24, rad) * Math.exp(-rad * 1.26) * smoothstep(1.68, 1.02, rad);
            const corePinpoint = Math.exp(-rad * rad * 36.0) * 0.96 * coreBreath;
            const innerGlow = Math.exp(-rad * rad * 7.5) * 0.20 * clouds;

            lum = (
              corePinpoint +
              innerGlow +
              armEnvelope * (armRidge * (0.64 + 0.58 * clouds) + (trailingVeil + outerFeather) * (0.45 + 0.65 * clouds))
            ) * textSanctuary;

            warmth = Math.min(1, Math.exp(-rad * 2.3) * 1.08 + armRidge * 0.32);
            const ringIdx = Math.round((rad * radiusScale) / 9);
            const cellsInRing = Math.max(8, Math.round(Math.PI * 2 * Math.max(1, ringIdx)));
            const normAngle = (((coTheta / (Math.PI * 2)) % 1) + 1) % 1;
            matA = ringIdx;
            matB = Math.floor(normAngle * cellsInRing);
          }

          const vdx = (px - veilX) / (radiusScale * 0.85);
          const vdy = (py - veilY) / (radiusScale * 0.48);
          const vRadSq = vdx * vdx + vdy * vdy;
          if (vRadSq < 1.56) {
            const vClouds = nebulaFbm(vdx * 2.1 + tSec * 0.035, vdy * 2.4 - tSec * 0.025);
            const veilLum = Math.exp(-vRadSq * 2.4) * vClouds * 0.24 * textSanctuary;
            if (veilLum > lum) {
              lum = veilLum;
              warmth = 0.08;
              matA = Math.floor(vdx * 10 + tSec * 0.3);
              matB = Math.floor(vdy * 10);
            } else {
              lum = Math.min(1, lum + veilLum * 0.45);
            }
          }

          if (rippleBoost > 0.01) {
            lum = Math.min(1, lum + rippleBoost * Math.max(0.42, textSanctuary));
            warmth = Math.min(1, warmth + rippleBoost * 0.82);
          }

          const anchor = starMap.get(cellKey);
          if (anchor && anchor.alpha > lum * 0.92) {
            if (anchor.alpha > 0.42) {
              ctx.globalAlpha = anchor.alpha * 0.09;
              ctx.fillStyle = anchor.warm ? '#F3DBAD' : '#A8C6EC';
              ctx.fillRect(px - cellW * 0.5 + 1, py - cellH * 0.5 + 1, cellW - 2, cellH - 2);
            }
            ctx.globalAlpha = anchor.alpha;
            const atlasRow = anchor.warm ? WARMTH_BINS + 1 : WARMTH_BINS;
            ctx.drawImage(
              atlas,
              anchor.glyphIdx * slotW,
              atlasRow * slotH,
              slotW,
              slotH,
              px - halfDrawW,
              py - halfDrawH,
              cssSlotW,
              cssSlotH,
            );
            continue;
          }

          const leftRay = starMap.get(cellKey + 1);
          const rightRay = starMap.get(cellKey - 1);
          if ((leftRay && leftRay.rayAlpha > 0.05) || (rightRay && rightRay.rayAlpha > 0.05)) {
            const ra = Math.max(leftRay?.rayAlpha ?? 0, rightRay?.rayAlpha ?? 0);
            if (lum < 0.16) {
              ctx.globalAlpha = Math.min(0.62, ra);
              ctx.drawImage(
                atlas,
                dashIdx * slotW,
                (WARMTH_BINS + 1) * slotH,
                slotW,
                slotH,
                px - halfDrawW,
                py - halfDrawH,
                cssSlotW,
                cssSlotH,
              );
              continue;
            }
          }

          if (lum < 0.082) continue;

          if (lum > 0.20) {
            ctx.globalAlpha = Math.min(0.105, (lum - 0.17) * 0.125);
            ctx.fillStyle = warmth > 0.5 ? '#EAD2A4' : '#96B4DC';
            ctx.fillRect(px - cellW * 0.5 + 0.75, py - cellH * 0.5 + 0.75, cellW - 1.5, cellH - 1.5);
          }

          const h = hash2(matA, matB);
          let glyph: string;
          if (lum < 0.22) {
            glyph = TIER_MIST[Math.floor(h * TIER_MIST.length) % TIER_MIST.length];
          } else if (lum < 0.42) {
            glyph = TIER_DUST[Math.floor(h * TIER_DUST.length) % TIER_DUST.length];
          } else if (lum < 0.70) {
            glyph = TIER_ARMS[Math.floor(h * TIER_ARMS.length) % TIER_ARMS.length];
          } else {
            glyph = TIER_CORE[Math.floor(h * TIER_CORE.length) % TIER_CORE.length];
          }

          const gIdx = GLYPH_INDEX[glyph] ?? 1;
          const wBin = Math.min(WARMTH_BINS - 1, Math.max(0, Math.round(warmth * (WARMTH_BINS - 1))));
          ctx.globalAlpha = Math.min(0.96, 0.21 + lum * 0.85);
          ctx.drawImage(
            atlas,
            gIdx * slotW,
            wBin * slotH,
            slotW,
            slotH,
            px - halfDrawW,
            py - halfDrawH,
            cssSlotW,
            cssSlotH,
          );
        }
      }
      ctx.globalAlpha = 1;
    };

    let scrolling = false;
    let scrollTimer = 0;

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastRafMsRef.current = 0;
    };

    const tick = (nowMs: number) => {
      rafId = 0;
      if (disposed || !activeRef.current || !visibleRef.current || document.hidden) {
        lastRafMsRef.current = 0;
        return;
      }
      const isInteracting =
        pointerTargetRef.current.active ||
        pointerSmoothRef.current.strength > 0.03 ||
        pulsesRef.current.length > 0 ||
        wakeRef.current.length > 0;
      if (scrolling && !isInteracting) {
        lastRafMsRef.current = 0;
        return;
      }
      const compact = width <= 760;
      // Featherlight at rest: 20fps calm ambient drift on mobile (30fps desktop), boosting to 60fps during touch/pointer springs.
      const minIntervalMs = isInteracting ? 15 : compact ? 48 : 32;
      if (lastDrawMsRef.current > 0 && nowMs - lastDrawMsRef.current < minIntervalMs) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      let dt = 0.016;
      if (lastRafMsRef.current > 0) {
        dt = Math.min(0.08, Math.max(0, (nowMs - lastRafMsRef.current) / 1000));
        clockSecRef.current += dt;
      }
      lastRafMsRef.current = nowMs;
      lastDrawMsRef.current = nowMs;
      syncSize();
      renderFrame(clockSecRef.current, dt);
      if (!reducedMotion) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const syncPlayback = () => {
      if (!activeRef.current) {
        stopLoop();
        return;
      }
      if (!reducedMotion && visibleRef.current && !document.hidden) {
        if (!rafId) {
          lastRafMsRef.current = 0;
          lastDrawMsRef.current = 0;
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        if (syncSize()) renderFrame(clockSecRef.current, 0.016);
      }
    };

    wakeLoopRef.current = syncPlayback;
    drawOnceRef.current = () => {
      if (!activeRef.current) return;
      syncSize();
      renderFrame(clockSecRef.current, 0.016);
    };

    syncPlayback();
    document.fonts?.ready.then(() => {
      atlasDpr = 0; // re-bake glyph atlas once webfont finishes loading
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

    const onScroll = () => {
      scrolling = true;
      if (scrollTimer) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        scrolling = false;
        scrollTimer = 0;
        syncPlayback();
      }, 140);
    };
    window.addEventListener('scroll', onScroll, {passive: true});

    const onVisibility = () => syncPlayback();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      stopLoop();
      if (scrollTimer) window.clearTimeout(scrollTimer);
      window.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reducedMotion]);

  return (
    <div className="welcome-nebula-stage" data-static={reducedMotion || undefined}>
      <canvas ref={canvasRef} className="welcome-nebula-canvas" aria-hidden="true" />
    </div>
  );
}
