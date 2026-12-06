import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import galaxyDetail from './assets/galaxy-v1/galaxy-detail-480.webp';
import './welcome.css';
import {DeferredImage} from './DeferredImage';
import {StarScore, demoMelody} from './StarScore';

const HORIZON_STRINGS = [
  {midi: 62, note: 'D4', u: 0.20, baseY: 64, restCy: 50},
  {midi: 64, note: 'E4', u: 0.35, baseY: 56, restCy: 40},
  {midi: 66, note: 'F♯4', u: 0.50, baseY: 48, restCy: 30},
  {midi: 69, note: 'A4', u: 0.65, baseY: 40, restCy: 21},
  {midi: 74, note: 'D5', u: 0.80, baseY: 32, restCy: 13},
] as const;

const HORIZON_X0 = 24;
const HORIZON_X1 = 976;
const HORIZON_SPAN = HORIZON_X1 - HORIZON_X0;
const DAMPING_MS = 650;

let userGestureUnlocked = false;
let horizonAudioContext: AudioContext | null = null;

if (typeof window !== 'undefined') {
  const unlock = () => {
    userGestureUnlocked = true;
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, {once: true, passive: true});
  window.addEventListener('keydown', unlock, {once: true, passive: true});
}

function getHorizonAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (horizonAudioContext && horizonAudioContext.state !== 'closed') return horizonAudioContext;
  const Ctor = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctor) return null;
  try {
    horizonAudioContext = new Ctor();
    return horizonAudioContext;
  } catch {
    return null;
  }
}

async function chimeHarmonic(midi: number, reason: 'hover' | 'activate'): Promise<void> {
  if (reason === 'hover' && !userGestureUnlocked) return;
  if (reason === 'activate') userGestureUnlocked = true;
  const ctx = getHorizonAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return;
    }
  }
  if (ctx.state !== 'running') return;
  try {
    const now = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const peak = reason === 'activate' ? 0.075 : 0.052;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2300, now);
    filter.Q.setValueAtTime(0.7, now);
    filter.connect(ctx.destination);

    const partials: readonly [number, number, number, number][] = [
      [1, peak * 0.70, 0.012, 1.25],
      [2, peak * 0.24, 0.007, 0.78],
      [2.997, peak * 0.06, 0.005, 0.38],
    ];

    let longestOsc: OscillatorNode | null = null;
    const nodes: AudioNode[] = [filter];
    for (const [ratio, level, attack, release] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * ratio, now);
      gain.gain.setValueAtTime(0.00001, now);
      gain.gain.linearRampToValueAtTime(level, now + attack);
      gain.gain.exponentialRampToValueAtTime(0.00001, now + release);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now);
      osc.stop(now + release + 0.03);
      nodes.push(osc, gain);
      if (ratio === 1) longestOsc = osc;
    }
    if (longestOsc) {
      longestOsc.onended = () => {
        for (const node of nodes) {
          try {node.disconnect();} catch {/* already disconnected */}
        }
      };
    }
  } catch {
    /* Never throw if Web Audio fails or is blocked. */
  }
}

function starPoint(index: number, dy = 0) {
  const item = HORIZON_STRINGS[index];
  const x = HORIZON_X0 + HORIZON_SPAN * item.u;
  const y = item.baseY + 2 * item.u * (1 - item.u) * (item.restCy - item.baseY + dy);
  return {x, y};
}

function stringPath(index: number, dy = 0) {
  const item = HORIZON_STRINGS[index];
  return `M${HORIZON_X0} ${item.baseY} Q500 ${(item.restCy + dy).toFixed(2)} ${HORIZON_X1} ${item.baseY}`;
}

export function Glyph({name}: {name: 'arrow' | 'plus' | 'search' | 'download' | 'close' | 'book' | 'pause' | 'globe'}) {
  const paths = {
    arrow: 'M4 12h16M14 6l6 6-6 6', plus: 'M12 4v16M4 12h16', search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    download: 'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5', close: 'M5 5l14 14M19 5L5 19',
    book: 'M12 5v16M12 5C8 2 4 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-2-1-6-2-10 1', pause: 'M8 5v14M16 5v14',
    globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  };
  return <svg className="web-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}

/** Native modality keeps background controls inert and returns keyboard focus. */
export function Modal({title, titleId, busy = false, onClose, decoration, children}: {
  title: string; titleId: string; busy?: boolean; onClose: () => void; decoration?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!, opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus();
    return () => {dialog.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus();};
  }, []);
  return <dialog ref={ref} className="web-dialog" aria-labelledby={titleId} aria-busy={busy}
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex="0"]')].filter(element => element.getClientRects().length > 0);
      const first = controls[0], last = controls.at(-1); if (!first) {event.preventDefault(); return;}
      if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
      else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first.focus();}
    }}
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}
    onClick={event => {if (busy || event.target !== event.currentTarget) return; const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();}}>
    <div className="web-section-heading"><div><h2 id={titleId}>{title}</h2></div>
      <button className="web-icon-button" disabled={busy} onClick={onClose} aria-label={titleId === 'new-project-title' ? t('关闭新建工程') : t('关闭使用指引')}><Glyph name="close"/></button></div>
    {children}
    {decoration && <img className="web-dialog-decoration" src={decoration} width={301} height={299} alt="" aria-hidden="true" decoding="async"/>}
  </dialog>;
}

function AstrolabeSeal() {
  return <svg className="web-version-seal" viewBox="0 0 112 112" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">
    <circle cx="56" cy="56" r="48" strokeWidth=".9" opacity=".56"/>
    <circle cx="56" cy="56" r="42.5" strokeWidth=".7" strokeDasharray="1.6 4.4" opacity=".48"/>
    {Array.from({length: 12}, (_, i) => {
      const angle = i * Math.PI / 6;
      const inner = i % 3 === 0 ? 43 : 45.2;
      return <line key={i} x1={56 + Math.cos(angle) * inner} y1={56 + Math.sin(angle) * inner} x2={56 + Math.cos(angle) * 48} y2={56 + Math.sin(angle) * 48} strokeWidth=".85" opacity=".62"/>;
    })}
    <ellipse cx="56" cy="56" rx="51" ry="18.5" transform="rotate(-22 56 56)" strokeWidth=".95" opacity=".76"/>
    <circle cx="56" cy="56" r="22" strokeWidth=".85" opacity=".68"/>
    {[46, 51, 56, 61, 66].map((x, idx) => {
      const span = Math.sqrt(Math.max(0, 22 * 22 - (x - 56) * (x - 56))) - 2.5;
      return <line key={x} x1={x} y1={56 - span} x2={x} y2={56 + span} strokeWidth={idx === 2 ? '.95' : '.7'} opacity=".66"/>;
    })}
    <path d="M56 26l1.6 3.9L61.5 31.5l-3.9 1.6L56 37l-1.6-3.9-3.9-1.6 3.9-1.6Z" fill="currentColor" stroke="none" opacity=".88"/>
    <circle cx="98" cy="39" r="2.1" fill="currentColor" stroke="none" opacity=".78"/>
    <circle cx="14" cy="73" r="1.7" fill="currentColor" stroke="none" opacity=".62"/>
  </svg>;
}

export function Welcome({section, ready, unavailable = false, locked, onCreate, onRestore, onGuide, onNavigate}: {
  section: string; ready: boolean; unavailable?: boolean; locked: boolean; onCreate: () => void; onRestore: () => void; onGuide: () => void;
  onNavigate: (page: 'game' | 'piano' | 'guzheng') => void;
}) {
  const locale = useLocale();
  const mode = section === '游戏谱' ? 'game' : section === '钢琴谱' ? 'piano' : section === '古筝谱' ? 'guzheng' : 'notes';
  const scoreExample = <figure className="welcome-score"><figcaption><small>ASTRUNE　/　01</small><strong>{t('旋律手稿')}</strong></figcaption><svg viewBox="0 0 360 90" aria-hidden="true">{[30, 38, 46, 54, 62].map(y => <path key={y} d={`M8 ${y}h344`} stroke="currentColor" opacity=".32"/>)}{[62, 58, 54, 46, 50, 54, 58, 62].map((y, i) => <g key={i} fill="currentColor"><ellipse cx={32 + i * 42} cy={y} rx="5" ry="3.6"/><path d={`M${36 + i * 42} ${y}v-24`} stroke="currentColor"/></g>)}</svg><p>1　2　3　5　 |　4　3　2　1</p><small>{t('同一段旋律 · 五线谱与简谱示意')}</small></figure>;
  const [preview, setPreview] = useState<string | null>(null);
  const plates = useMemo(() => (['game', 'piano', 'guzheng'] as const).map(id =>
    ({id, mode: id, notes: demoMelody, anchor: `[data-star-plate="${id}"]`, idle: false, dim: true})), []);
  return <section className="web-welcome" aria-labelledby="welcome-title">
    <div className="welcome-lead" onPointerMove={event => {
      if (event.pointerType !== 'mouse' || !matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return;
      const hero = event.currentTarget, box = hero.getBoundingClientRect();
      const x = event.clientX - box.left, y = event.clientY - box.top;
      hero.style.setProperty('--sky-x', `${x}px`); hero.style.setProperty('--sky-y', `${y}px`);
      hero.style.setProperty('--drift-x', `${(x / box.width - .5) * 20}px`); hero.style.setProperty('--drift-y', `${(y / box.height - .5) * 10}px`);
      hero.dataset.tracking = 'true';
    }} onPointerLeave={event => {const hero = event.currentTarget; delete hero.dataset.tracking; hero.style.removeProperty('--drift-x'); hero.style.removeProperty('--drift-y');}}><svg className="welcome-constellation" viewBox="0 0 380 100" fill="none" aria-hidden="true" focusable="false"><path d="M12 76 L65 64 112 52 165 28 214 40 262 52 313 64 363 76" stroke="#9bc6eb" strokeWidth="1"/>{[[12, 76], [65, 64], [112, 52], [165, 28], [214, 40], [262, 52], [313, 64], [363, 76]].map(([x, y], i) => <g key={i} transform={`translate(${x} ${y})`}><circle r={i === 3 ? 9 : 5} fill="#ffdfa6" opacity=".13"/><path d="M0 -5 1.4 -1.4 5 0 1.4 1.4 0 5 -1.4 1.4 -5 0 -1.4 -1.4Z" fill="#ffe5b5"/></g>)}</svg><div><small className="welcome-label"><i aria-hidden="true"/> ASTRUNE　/　STUDIO</small>
        <h1 id="welcome-title">{t('把原曲转成乐谱')}</h1>
        <p>{t('导入音频或 MIDI，在本机校订音符，制作钢琴谱、古筝谱或游戏谱。')}</p>
        <div className="web-actions"><button className="primary" disabled={!ready || locked} onClick={onCreate}>{unavailable ? t('本机工作区不可用') : ready ? t('选择原曲') : t('正在打开本机工作区…')}<Glyph name="arrow"/></button>
          <button className="web-text-button" disabled={!ready || locked} onClick={onRestore}>{t('恢复工程')}</button></div>
      </div><div className="welcome-desktop-score">{scoreExample}</div></div>
    <section className="web-destinations" aria-label={t('乐谱方向')}>
      <div className="web-destination-art web-galaxy-reading"><DeferredImage src={galaxyDetail}
        width={480} height={480} alt=""/><div><h2>{t('生成乐谱')}</h2><p>{t('选一种谱面，直接开始。')}</p><a href="/guides/audio-to-sheet-music.html" hrefLang={locale === 'zh' ? undefined : 'zh-CN'}>{t('从音频到乐谱的步骤')}<span aria-hidden="true">↗</span></a></div></div>
      <div className="web-destination-list" onPointerLeave={() => setPreview(null)}><StarScore className="web-destination-stars" plates={plates} focus={preview}/>{([
        ['game', '01', '游戏谱', '原神预设与自定义键位', '键位适配 · 冲突检查'],
        ['piano', '02', '钢琴谱', '独立旋律与双手编配', '左右手 · 局部简化'],
        ['guzheng', '03', '古筝谱', '按弦位与技法制作简谱', '弦位 · 技法 · 简谱'],
      ] as const).map(([id, number, title, detail, tools]) => <button key={id} data-page-link={id} disabled={locked} aria-pressed={mode === id} onClick={() => onNavigate(id)}
        onPointerMove={event => {
          if (event.pointerType !== 'mouse') return;
          const row = event.currentTarget, box = row.getBoundingClientRect();
          row.style.setProperty('--row-x', `${event.clientX - box.left}px`);
          row.style.setProperty('--row-y', `${event.clientY - box.top}px`);
        }}
        onPointerEnter={() => setPreview(id)} onFocus={() => setPreview(id)} onBlur={() => setPreview(null)}>
        <span className="web-destination-number">{number}</span><span><strong>{t(title)}</strong><span>{t(detail)}</span><small>{t(tools)}</small></span>
        <span className="web-destination-plate" data-star-plate={id} aria-hidden="true"/><Glyph name="arrow"/></button>)}</div>
    </section>
    <details className="welcome-mobile-score"><summary>{t('查看谱面示例')}</summary>{scoreExample}</details>
    <div className="welcome-guide"><button className="web-text-button" onClick={onGuide}>{t('使用指引')}</button><a href={locale === 'zh' ? '/mp3-to-midi.html' : '/en/mp3-to-midi.html'}>{t('查看步骤与示例')}</a></div>
    <div className="web-version-note"><div><strong>{t('工程备份')}</strong><p>{t('导出完整工程包，可在其他浏览器恢复。')}</p></div><AstrolabeSeal/></div>
  </section>;
}

export function CelestialHorizon() {
  useLocale();
  const [muted, setMuted] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const stringRefs = useRef<(SVGPathElement | null)[]>([]);
  const starRefs = useRef<(SVGGElement | null)[]>([]);
  const rippleRefs = useRef<(SVGGElement | null)[]>([]);
  const constellationRef = useRef<SVGPolylineElement | null>(null);
  const pluckStartRef = useRef<number[]>([-1, -1, -1, -1, -1]);
  const pluckAmpRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const lastSoundRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const rafRef = useRef(0);
  const settleTimerRef = useRef<number | undefined>(undefined);

  const paintFrame = useCallback((now: number) => {
    let anyActive = false;
    const points: string[] = [];
    for (let i = 0; i < HORIZON_STRINGS.length; i++) {
      const started = pluckStartRef.current[i];
      let dy = 0;
      if (started > 0) {
        const elapsed = now - started;
        if (elapsed >= 0 && elapsed < DAMPING_MS) {
          anyActive = true;
          const progress = elapsed / DAMPING_MS;
          dy = pluckAmpRef.current[i] * Math.exp(-4.6 * progress) * Math.sin(elapsed * (0.043 + i * 0.005));
        } else {
          pluckStartRef.current[i] = -1;
        }
      }
      stringRefs.current[i]?.setAttribute('d', stringPath(i, dy));
      const pt = starPoint(i, dy);
      starRefs.current[i]?.setAttribute('transform', `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`);
      points.push(`${pt.x.toFixed(2)},${pt.y.toFixed(2)}`);
    }
    constellationRef.current?.setAttribute('points', points.join(' '));
    if (anyActive) {
      rafRef.current = requestAnimationFrame(paintFrame);
    } else {
      rafRef.current = 0;
    }
  }, []);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (settleTimerRef.current !== undefined) window.clearTimeout(settleTimerRef.current);
  }, []);

  const triggerString = useCallback((index: number, reason: 'hover' | 'activate') => {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    setActiveIdx(index);
    if (settleTimerRef.current !== undefined) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => setActiveIdx(current => current === index ? null : current), DAMPING_MS + 80);

    if (!reduced) {
      const now = performance.now();
      pluckStartRef.current[index] = now;
      pluckAmpRef.current[index] = reason === 'activate' ? 11.5 : 7.5;
      if (!rafRef.current) rafRef.current = requestAnimationFrame(paintFrame);
      const ripple = rippleRefs.current[index];
      if (ripple && typeof ripple.animate === 'function') {
        ripple.animate(
          [
            {opacity: 0.92, transform: 'scale(0.42)'},
            {opacity: 0, transform: 'scale(1.9)'},
          ],
          {duration: DAMPING_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)'},
        );
      }
    }

    if (!muted) {
      const now = performance.now();
      if (reason === 'activate' || now - lastSoundRef.current[index] > 85) {
        lastSoundRef.current[index] = now;
        void chimeHarmonic(HORIZON_STRINGS[index].midi, reason);
      }
    }
  }, [muted, paintFrame]);

  const restConstellation = HORIZON_STRINGS.map((_, i) => {
    const pt = starPoint(i, 0);
    return `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
  }).join(' ');
  const activeItem = activeIdx !== null ? HORIZON_STRINGS[activeIdx] : null;

  return <aside className="web-celestial-horizon" data-muted={muted || undefined} aria-label={t('星弦五音天际线')}>
    <div className="horizon-meta">
      <span className="horizon-inscription" lang="en">ASTRUNE ATLAS · V STRINGS · D PENTATONIC</span>
      <div className="horizon-controls">
        <span className="horizon-scale" aria-hidden="true">{activeItem ? `${activeItem.note} · MIDI ${activeItem.midi}` : 'D4 · E4 · F♯4 · A4 · D5'}</span>
        <button type="button" className="horizon-mute" aria-pressed={muted}
          aria-label={muted ? t('开启星弦泛音') : t('静音星弦泛音')}
          title={muted ? t('开启星弦泛音') : t('静音星弦泛音')}
          onClick={() => setMuted(value => !value)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 6.2h2.4L8.5 3.2v9.6L4.9 9.8H2.5z"/>
            {muted ? <path d="M11 5.8l3.2 4.4M14.2 5.8L11 10.2"/> : <path d="M10.8 5.4a3.6 3.6 0 0 1 0 5.2M12.8 3.8a6 6 0 0 1 0 8.4"/>}
          </svg>
        </button>
      </div>
    </div>
    <svg className="horizon-svg" viewBox="0 0 1000 76" fill="none">
      <g className="horizon-frame" aria-hidden="true">
        <line x1={HORIZON_X0} y1="26" x2={HORIZON_X0} y2="68"/>
        <line x1={HORIZON_X1} y1="26" x2={HORIZON_X1} y2="68"/>
        <path d={`M${HORIZON_X0} 22l2.4 2.4-2.4 2.4-2.4-2.4Z`} fill="currentColor" stroke="none"/>
        <path d={`M${HORIZON_X1} 22l2.4 2.4-2.4 2.4-2.4-2.4Z`} fill="currentColor" stroke="none"/>
        <line x1={HORIZON_X0} y1="72" x2={HORIZON_X1} y2="72" strokeOpacity=".42"/>
        {Array.from({length: 23}, (_, i) => {
          const x = 60 + i * 40;
          const major = i % 5 === 0;
          return <line key={x} x1={x} y1={major ? 68.5 : 70.2} x2={x} y2="72" strokeOpacity={major ? '.68' : '.36'}/>;
        })}
        <polyline ref={constellationRef} className="horizon-constellation" points={restConstellation}/>
      </g>
      {HORIZON_STRINGS.map((item, index) => <g key={item.midi}>
        <path
          ref={el => {stringRefs.current[index] = el;}}
          className="horizon-string"
          data-active={activeIdx === index || undefined}
          d={stringPath(index, 0)}
          aria-hidden="true"
        />
        <path
          className="horizon-string-hit"
          d={stringPath(index, 0)}
          aria-hidden="true"
          onPointerEnter={event => {if (event.pointerType === 'mouse') triggerString(index, 'hover');}}
          onClick={() => triggerString(index, 'activate')}
        />
      </g>)}
      {HORIZON_STRINGS.map((item, index) => {
        const pt = starPoint(index, 0);
        return <g
          key={item.note}
          ref={el => {starRefs.current[index] = el;}}
          className="horizon-star"
          data-active={activeIdx === index || undefined}
          transform={`translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`}
          role="button"
          tabIndex={0}
          aria-label={t('拨动星弦 {note}', {note: item.note})}
          onPointerEnter={event => {if (event.pointerType === 'mouse') triggerString(index, 'hover');}}
          onFocus={() => setActiveIdx(index)}
          onBlur={() => setActiveIdx(current => current === index ? null : current)}
          onClick={() => triggerString(index, 'activate')}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              triggerString(index, 'activate');
            }
          }}>
          <circle r="15" fill="transparent"/>
          <g ref={el => {rippleRefs.current[index] = el;}} className="horizon-star-ripple" aria-hidden="true">
            <circle r="7.5"/>
            <path d="M0 -13.5 L1.3 -1.3 L13.5 0 L1.3 1.3 L0 13.5 L-1.3 1.3 L-13.5 0 L-1.3 -1.3 Z"/>
          </g>
          <circle className="horizon-star-halo" r="7" aria-hidden="true"/>
          <path className="horizon-star-core" d="M0 -5.6 L1.35 -1.35 L5.6 0 L1.35 1.35 L0 5.6 L-1.35 1.35 L-5.6 0 L-1.35 -1.35 Z" aria-hidden="true"/>
          <text className="horizon-star-label" y="-9" aria-hidden="true">{item.note}</text>
        </g>;
      })}
    </svg>
  </aside>;
}

export function Guide({onClose}: {onClose: () => void}) {
  return <Modal title={t('使用指引')} titleId="guide-title" onClose={onClose}>
    <ol className="web-guide-steps">
      <li><strong>{t('读取与转录')}</strong><p>{t('音频在本浏览器读取后，选择片段并在本机转录；MIDI 可直接进入音符校订。音频最长 300 秒，单次转录最多 180 秒。')}</p></li>
      <li><strong>{t('对照原曲校订')}</strong><p>{t('从只读原始快照创建校订分支，切换原录音和音符参考音色，调整具体音符。速度和拍号由你确认。')}</p></li>
      <li><strong>{t('保存校订来源')}</strong><p>{t('给校订版本命名并保存，再分别进入游戏谱、钢琴谱或古筝谱。各版本独立，原始结果保留。')}</p></li>
      <li><strong>{t('修改、下载与恢复')}</strong><p>{t('先查看改动和冲突，再提交候选。文件在“下载”中领取；完整工程包可在其他浏览器恢复。')}</p></li>
    </ol>
    <p className="hint">{t('页面切换会保留当前工程、当前分支的表单设置；切换分支或刷新前，请提交音符修改并保存所需版本。转录和编配仍需要听审或试弹。')}</p>
    <div className="web-dialog-footer"><button className="primary" data-modal-autofocus onClick={onClose}>{t('关闭指引')}</button></div>
  </Modal>;
}
