import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {AsciiNebulaStage, type NebulaPointerApi} from './AsciiNebulaStage';
import {GlassLayer} from './liquid-glass/glass-layer';
import {GlassLens} from './liquid-glass/glass-lens';
import {StarScore, demoMelody, type StarPlate, type StarPointerApi} from './StarScore';
import './welcome.css';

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

function DestinationAstrolabe({activeMode}: {activeMode: 'game' | 'piano' | 'guzheng' | null}) {
  const starNodes: readonly [number, number, boolean][] = activeMode === 'game'
    ? [[88, 92, true], [108, 92, false], [128, 92, true], [98, 112, false], [118, 112, true], [138, 112, false], [114, 132, true]]
    : activeMode === 'piano'
      ? [[84, 118, false], [96, 110, true], [108, 102, false], [120, 94, true], [132, 102, false], [144, 110, true]]
      : activeMode === 'guzheng'
        ? [[84, 132, true], [96, 122, false], [108, 112, true], [120, 102, false], [132, 92, true], [144, 84, true]]
        : [[90, 118, false], [104, 106, true], [116, 96, true], [128, 108, false], [140, 98, true]];

  return <svg className="web-destination-astrolabe" data-mode={activeMode ?? 'idle'} viewBox="0 0 220 220" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id="astrolabe-milky-glow" cx="52%" cy="48%" r="50%">
        <stop offset="0%" stopColor="#FFFDF8" stopOpacity="0.52"/>
        <stop offset="60%" stopColor="#F5ECD8" stopOpacity="0.20"/>
        <stop offset="100%" stopColor="#F5ECD8" stopOpacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="114" cy="112" r="94" fill="url(#astrolabe-milky-glow)"/>
    <g className="astrolabe-wheel" stroke="currentColor">
      <circle cx="114" cy="112" r="78" strokeWidth="0.65" opacity="0.46"/>
      <circle cx="114" cy="112" r="71" strokeWidth="0.55" strokeDasharray="1.2 3.8" opacity="0.44"/>
      <circle cx="114" cy="112" r="46" strokeWidth="0.6" opacity="0.38"/>
      {Array.from({length: 24}, (_, i) => {
        const a = (i * Math.PI) / 12;
        const r0 = i % 6 === 0 ? 70.5 : i % 2 === 0 ? 73.5 : 75.2;
        return <line key={i}
          x1={114 + Math.cos(a) * r0}
          y1={112 + Math.sin(a) * r0}
          x2={114 + Math.cos(a) * 78}
          y2={112 + Math.sin(a) * 78}
          strokeWidth={i % 6 === 0 ? '0.8' : '0.5'}
          opacity={i % 6 === 0 ? '0.62' : '0.35'}
        />;
      })}
    </g>
    <g className="astrolabe-orbit-primary" stroke="currentColor">
      <ellipse cx="114" cy="112" rx="92" ry="31" strokeWidth="0.72" opacity="0.58"/>
      <circle cx="203" cy="105" r="2.1" fill="currentColor" stroke="none" opacity="0.65"/>
      <circle cx="25" cy="119" r="1.5" fill="currentColor" stroke="none" opacity="0.45"/>
    </g>
    <g className="astrolabe-orbit-secondary" stroke="currentColor">
      <ellipse cx="114" cy="112" rx="84" ry="24" strokeWidth="0.58" strokeDasharray="2.2 3.6" opacity="0.42"/>
    </g>
    <g className="astrolabe-strings" stroke="currentColor">
      {[90, 98, 106, 114, 122, 130, 138].map((x, idx) => {
        const half = Math.sqrt(Math.max(0, 44 * 44 - (x - 114) * (x - 114))) - 4;
        return <line key={x} x1={x} y1={112 - half} x2={x} y2={112 + half} strokeWidth={idx === 3 ? '0.75' : '0.5'} opacity={idx === 3 ? '0.52' : '0.30'}/>;
      })}
    </g>
    <g className="astrolabe-constellation">
      <polyline
        points={starNodes.map(([x, y]) => `${x},${y}`).join(' ')}
        stroke="currentColor"
        strokeWidth="0.65"
        strokeDasharray="1.8 2.6"
        opacity="0.48"
      />
      {starNodes.map(([x, y, major], idx) => (
        <g key={idx} transform={`translate(${x} ${y})`} className={major ? 'is-major' : undefined}>
          <circle r={major ? 4.8 : 3.2} className="astrolabe-node-halo"/>
          {major
            ? <path d="M0 -3.8 L0.9 -0.9 L3.8 0 L0.9 0.9 L0 3.8 L-0.9 0.9 L-3.8 0 L-0.9 -0.9 Z" className="astrolabe-node-core"/>
            : <circle r="1.45" className="astrolabe-node-core"/>}
        </g>
      ))}
    </g>
  </svg>;
}

function StageRefractionBackdrop({activeMode}: {activeMode: 'game' | 'piano' | 'guzheng'}) {
  return (
    <div className="web-destinations-backdrop" data-stage-mode={activeMode} aria-hidden="true">
      <span className="stage-aurora-orb stage-aurora-primary"/>
      <span className="stage-aurora-orb stage-aurora-secondary"/>
      <svg className="stage-meridian-svg" viewBox="0 0 960 360" fill="none">
        <ellipse cx="642" cy="176" rx="342" ry="138" transform="rotate(-11 642 176)" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.24"/>
        <ellipse cx="642" cy="176" rx="282" ry="102" transform="rotate(7 642 176)" stroke="currentColor" strokeWidth="0.7" strokeDasharray="3 5" strokeOpacity="0.20"/>
        <circle cx="656" cy="174" r="146" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.18"/>
        <circle cx="656" cy="174" r="138" stroke="currentColor" strokeWidth="0.55" strokeDasharray="1.4 4.6" strokeOpacity="0.20"/>
        {Array.from({length: 28}, (_, i) => {
          const a = (i * Math.PI * 2) / 28;
          const r0 = i % 7 === 0 ? 136 : 140.5;
          return (
            <line
              key={i}
              x1={656 + Math.cos(a) * r0}
              y1={174 + Math.sin(a) * r0}
              x2={656 + Math.cos(a) * 146}
              y2={174 + Math.sin(a) * 146}
              stroke="currentColor"
              strokeWidth={i % 7 === 0 ? '0.85' : '0.55'}
              strokeOpacity={i % 7 === 0 ? '0.28' : '0.16'}
            />
          );
        })}
        <line x1="236" y1="176" x2="942" y2="176" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 6" strokeOpacity="0.18"/>
        {/* Weathered vermilion collector's star-seal printed on the Xuan paper partly under the glass deck */}
        <g transform="translate(382 42) rotate(-4)" color="#A8432B" opacity="0.30">
          <rect x="0" y="0" width="38" height="38" rx="4" stroke="currentColor" strokeWidth="1.35" strokeDasharray="16 2 11 1.5"/>
          <rect x="3.5" y="3.5" width="31" height="31" rx="2" stroke="currentColor" strokeWidth="0.65"/>
          <circle cx="19" cy="19" r="10.5" stroke="currentColor" strokeWidth="0.75"/>
          <path d="M19 10.5L20.8 17.2L27.5 19L20.8 20.8L19 27.5L17.2 20.8L10.5 19L17.2 17.2Z" fill="currentColor"/>
        </g>
        <circle cx="310" cy="224" r="2.8" fill="#875F27" fillOpacity="0.28"/>
        <circle cx="898" cy="108" r="2.4" fill="#A8432B" fillOpacity="0.26"/>
      </svg>
    </div>
  );
}

export function Welcome({section, ready, active = true, unavailable = false, locked, onCreate, onRestore, onGuide, onNavigate}: {
  section: string; ready: boolean; active?: boolean; unavailable?: boolean; locked: boolean; onCreate: () => void; onRestore: () => void; onGuide: () => void;
  onNavigate: (page: 'game' | 'piano' | 'guzheng') => void;
}) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) => locale === 'zh' ? zh : locale === 'en' ? en : es;
  const mode = section === '游戏谱' ? 'game' : section === '钢琴谱' ? 'piano' : section === '古筝谱' ? 'guzheng' : 'notes';
  const [preview, setPreview] = useState<'game' | 'piano' | 'guzheng' | null>(null);
  const nebulaApiRef = useRef<NebulaPointerApi | null>(null);
  const starPointerRef = useRef<StarPointerApi | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const wasFrontOnPressRef = useRef<'game' | 'piano' | 'guzheng'>('game');
  const deckGestureRef = useRef<{x: number; y: number; swiped: boolean} | null>(null);
  const activeDeckCard = preview ?? (mode === 'notes' ? 'game' : mode);
  const deckOrder: readonly ('game' | 'piano' | 'guzheng')[] = ['game', 'piano', 'guzheng'];
  const deckPlates = useMemo<StarPlate[]>(() => [
    {id: 'guzheng', mode: 'guzheng', notes: demoMelody, anchor: '[data-star-plate="guzheng"]', hideUnfocused: true},
    {id: 'piano', mode: 'piano', notes: demoMelody, anchor: '[data-star-plate="piano"]', hideUnfocused: true},
    {id: 'game', mode: 'game', notes: demoMelody, anchor: '[data-star-plate="game"]', hideUnfocused: true},
  ], []);

  const deckCards = [
    ['guzheng', '03', '古筝谱', '按弦位与技法制作简谱', '弦位 · 技法 · 简谱', '21 STRINGS · D PENTATONIC'],
    ['piano', '02', '钢琴谱', '独立旋律与双手编配', '左右手 · 局部简化', 'GRAND STAFF · MUSICXML'],
    ['game', '01', '游戏谱', '原神预设与自定义键位', '键位适配 · 冲突检查', '3×7 LYRE · KEYPAD'],
  ] as const;

  return <section className="web-welcome" aria-labelledby="welcome-title">
    <div className="welcome-lead"
      onPointerDown={event => {
        if ((event.target as HTMLElement).closest('button, a')) return;
        const card = event.currentTarget, box = card.getBoundingClientRect();
        const x = event.clientX - box.left, y = event.clientY - box.top;
        card.style.setProperty('--hero-x', `${x.toFixed(1)}px`);
        card.style.setProperty('--hero-y', `${y.toFixed(1)}px`);
        nebulaApiRef.current?.move(x, y);
      }}
      onPointerMove={event => {
        const card = event.currentTarget, box = card.getBoundingClientRect();
        const x = event.clientX - box.left, y = event.clientY - box.top;
        card.style.setProperty('--hero-x', `${x.toFixed(1)}px`);
        card.style.setProperty('--hero-y', `${y.toFixed(1)}px`);
        nebulaApiRef.current?.move(x, y);
      }}
      onPointerLeave={() => nebulaApiRef.current?.leave()}
      onClick={event => {
        if ((event.target as HTMLElement).closest('button, a')) return;
        const box = event.currentTarget.getBoundingClientRect();
        nebulaApiRef.current?.click(event.clientX - box.left, event.clientY - box.top);
      }}>
      <AsciiNebulaStage pointerApiRef={nebulaApiRef} active={active}/>
      <div className="welcome-lead-copy">
        <small className="welcome-label" lang="en"><i aria-hidden="true"/><span>Astrune</span><span className="welcome-label-sep">/</span><em>Acoustic Studio</em></small>
        <h1 id="welcome-title">{t('拾音成星，落弦为谱')}</h1>
        <p>{t('导入音频或 MIDI，在本机校订音符，制作钢琴谱、古筝谱或游戏谱。')}</p>
        <div className="web-actions">
          <button data-glass-host className="primary welcome-cta-glass" disabled={!ready || locked} onClick={onCreate}>
            <GlassLayer material="tinted" backdrop=".welcome-lead" disabled={!ready || locked}/>
            <span className="welcome-glass-btn-content">{unavailable ? t('本机工作区不可用') : ready ? t('选择原曲') : t('正在打开本机工作区…')}<Glyph name="arrow"/></span>
          </button>
          <button data-glass-host className="web-text-button welcome-restore-glass" disabled={!ready || locked} onClick={onRestore}>
            <GlassLayer material="clear" backdrop=".welcome-lead" tint={0.14} blur={2} disabled={!ready || locked}/>
            <span className="welcome-glass-btn-content">{t('恢复工程')}</span>
          </button>
        </div>
      </div>
      <ol className="welcome-cadence" aria-label={say('核心制谱流程', 'Core score workflow', 'Flujo principal')}>
        <li><span>01</span><strong>{say('音频切片与转录', 'Slice & Transcribe', 'Recorte y transcripción')}</strong><small>{say('WAV · MP3 · MIDI 本机直读', 'Local WAV · MP3 · MIDI', 'Lectura local sin subida')}</small></li>
        <li><span>02</span><strong>{say('双轨对照校订', 'A/B Note Review', 'Revisión A/B de notas')}</strong><small>{say('原曲与模拟音色实时切换', 'Instant source vs synth check', 'Comparación con audio original')}</small></li>
        <li><span>03</span><strong>{say('一源派生三谱', 'Three Score Editions', 'Tres ediciones de partitura')}</strong><small>{say('游戏键位 · 钢琴双谱 · 古筝简谱', 'Game lyre · Piano · Guzheng', 'Juego · Piano · Guzheng')}</small></li>
      </ol>
    </div>
    <section className="web-destinations" aria-label={t('乐谱方向')}>
      <StageRefractionBackdrop activeMode={activeDeckCard}/>
      <div className="web-destination-art" data-preview={preview ?? undefined}>
        <div className="web-destination-editorial">
          <span className="web-eyebrow" lang="en">Score Editions · <em>I — III</em></span>
          <h2>{t('生成乐谱')}</h2>
          <p>{say('同一份校订音符，实时重排为三种演奏谱面。切换叠卡或掠过星图，即可查看音高与弦位响应。', 'One verified note source regroups into three playable score editions. Switch cards or sweep across the stars to preview live pitch response.', 'Una misma fuente de notas se reorganiza en tres ediciones. Cambia de tarjeta o recorre las estrellas para previsualizar.')}</p>
          <div data-glass-host className="web-edition-pills" role="radiogroup" aria-label={t('乐谱方向')}>
            <GlassLens value={activeDeckCard} disabled={locked}/>
            {([
              ['game', '01', '游戏谱'],
              ['piano', '02', '钢琴谱'],
              ['guzheng', '03', '古筝谱'],
            ] as const).map(([id, num, label]) => {
              const isSelected = activeDeckCard === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className="web-edition-pill"
                  data-active={isSelected || undefined}
                  disabled={locked}
                  onPointerDown={event => {
                    lastPointerTypeRef.current = event.pointerType;
                    wasFrontOnPressRef.current = activeDeckCard;
                  }}
                  onPointerEnter={event => {if (event.pointerType === 'mouse') setPreview(id);}}
                  onFocus={event => {if (event.currentTarget.matches(':focus-visible')) setPreview(id);}}
                  onClick={() => {
                    if (lastPointerTypeRef.current !== 'mouse' && wasFrontOnPressRef.current !== id) {
                      setPreview(id);
                      return;
                    }
                    onNavigate(id);
                  }}
                >
                  {isSelected && <span data-glass-highlight className="web-edition-pill-highlight" aria-hidden="true"/>}
                  <span className="web-edition-pill-content">
                    <span>{num}</span>
                    <strong>{t(label)}</strong>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="web-mobile-deck-hint">{say('轻触或横划叠卡预览扫弦 · 再点前景卡进入制谱', 'Tap or swipe cards to preview · Tap front card to open', 'Toca o desliza para previsualizar · Toca al frente para abrir')}</p>
          <div className="web-astrolabe-row">
            <div className="web-astrolabe-medallion" aria-hidden="true">
              <DestinationAstrolabe activeMode={activeDeckCard}/>
            </div>
            <a className="web-editorial-link" href="/guides/audio-to-sheet-music.html" hrefLang={locale === 'zh' ? undefined : 'zh-CN'}>
              <span>{t('从音频到乐谱的步骤')}</span>
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        </div>
      </div>
      <div
        className="web-destination-list web-glass-deck"
        data-active-card={activeDeckCard}
        data-hovering={preview ? 'true' : undefined}
        onPointerDown={event => {
          lastPointerTypeRef.current = event.pointerType;
          wasFrontOnPressRef.current = activeDeckCard;
          if (event.pointerType !== 'mouse') {
            deckGestureRef.current = {x: event.clientX, y: event.clientY, swiped: false};
            starPointerRef.current?.move(event.clientX, event.clientY, event.pointerType);
          }
        }}
        onPointerMove={event => {
          starPointerRef.current?.move(event.clientX, event.clientY, event.pointerType);
          if (event.pointerType !== 'mouse' && deckGestureRef.current && !deckGestureRef.current.swiped) {
            const dx = event.clientX - deckGestureRef.current.x;
            const dy = event.clientY - deckGestureRef.current.y;
            if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.35) {
              deckGestureRef.current.swiped = true;
              const idx = deckOrder.indexOf(activeDeckCard);
              const nextIdx = dx < 0 ? (idx + 1) % deckOrder.length : (idx + deckOrder.length - 1) % deckOrder.length;
              setPreview(deckOrder[nextIdx]);
            }
          }
        }}
        onPointerUp={() => {
          if (lastPointerTypeRef.current !== 'mouse') {
            window.setTimeout(() => {deckGestureRef.current = null;}, 60);
            starPointerRef.current?.leave();
          }
        }}
        onPointerCancel={() => {
          deckGestureRef.current = null;
          starPointerRef.current?.leave();
        }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse') setPreview(null);
          starPointerRef.current?.leave();
        }}
      >
        {deckCards.map(([id, number, title, detail, tools, spec]) => {
          const isFront = activeDeckCard === id;
          return (
            <button
              key={id}
              type="button"
              className="web-deck-card"
              data-card-id={id}
              data-page-link={id}
              data-front={isFront || undefined}
              disabled={locked}
              aria-pressed={mode === id}
              onClick={() => {
                if (deckGestureRef.current?.swiped) {
                  deckGestureRef.current = null;
                  return;
                }
                if (lastPointerTypeRef.current !== 'mouse' && wasFrontOnPressRef.current !== id) {
                  setPreview(id);
                  return;
                }
                onNavigate(id);
              }}
              onPointerMove={event => {
                if (event.pointerType !== 'mouse') return;
                const card = event.currentTarget, box = card.getBoundingClientRect();
                const x = event.clientX - box.left, y = event.clientY - box.top;
                card.style.setProperty('--row-x', `${x.toFixed(1)}px`);
                card.style.setProperty('--row-y', `${y.toFixed(1)}px`);
                const nx = (x / Math.max(1, box.width)) * 2 - 1;
                const ny = (y / Math.max(1, box.height)) * 2 - 1;
                card.style.setProperty('--card-rx', `${(-ny * 1.25).toFixed(2)}deg`);
                card.style.setProperty('--card-ry', `${(nx * 1.45).toFixed(2)}deg`);
              }}
              onPointerEnter={event => {if (event.pointerType === 'mouse') setPreview(id);}}
              onPointerLeave={event => {
                event.currentTarget.style.setProperty('--card-rx', '0deg');
                event.currentTarget.style.setProperty('--card-ry', '0deg');
              }}
              onFocus={event => {if (event.currentTarget.matches(':focus-visible')) setPreview(id);}}
              onBlur={() => {if (lastPointerTypeRef.current === 'mouse') setPreview(current => current === id ? null : current);}}
            >
              <span className="web-deck-card-head">
                <span className="web-destination-number">{number}</span>
                <strong>{t(title)}</strong>
                <span className="web-deck-spec" lang="en">{spec}</span>
                <span className="web-deck-arrow" aria-hidden="true"><Glyph name="arrow"/></span>
              </span>
              <span className="web-deck-card-body">
                <span className="web-deck-card-copy">
                  <span>{t(detail)}</span>
                  <span className="web-deck-chips">
                    {t(tools).split('·').map(chip => <em key={chip}>{chip.trim()}</em>)}
                  </span>
                </span>
                <span className="web-destination-plate" data-star-plate={id} aria-hidden="true"/>
              </span>
            </button>
          );
        })}
        <StarScore className="web-destination-stars" plates={deckPlates} focus={activeDeckCard} pointerApiRef={starPointerRef}/>
      </div>
    </section>
    <div className="welcome-bento">
      <div className="welcome-guide">
        <div>
          <span className="web-eyebrow" lang="en">WORKFLOW &amp; BENCHMARKS</span>
          <strong>{say('使用指引与实测对照', 'Workflow Guide & Benchmarks', 'Guía y ejemplos verificados')}</strong>
          <p>{say('按步骤查阅本地转录、双轨校订与固定谱面导出规范。', 'Step-by-step reference for local transcription, A/B review, and score export.', 'Referencia paso a paso para transcripción local, revisión y exportación.')}</p>
        </div>
        <div className="welcome-guide-actions">
          <button type="button" onClick={onGuide}><Glyph name="book"/>{t('使用指引')}</button>
          <a href={locale === 'zh' ? '/mp3-to-midi.html' : '/en/mp3-to-midi.html'}>{t('查看步骤与示例')}<span aria-hidden="true">↗</span></a>
        </div>
      </div>
      <div className="web-version-note">
        <div>
          <span className="web-eyebrow" lang="en">LOCAL ARCHIVE</span>
          <strong>{t('工程备份')}</strong>
          <p>{t('导出完整工程包，可在其他浏览器恢复。')}</p>
        </div>
        <AstrolabeSeal/>
      </div>
    </div>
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
    <svg className="horizon-svg" viewBox="0 0 1000 76" fill="none" style={{touchAction: 'pan-y'}}
      onPointerMove={event => {
        if (event.pointerType === 'mouse' || event.buttons === 0) return;
        const box = event.currentTarget.getBoundingClientRect();
        const relY = ((event.clientY - box.top) / Math.max(1, box.height)) * 76;
        let best = -1, bestDist = 11;
        for (let i = 0; i < HORIZON_STRINGS.length; i++) {
          const pt = starPoint(i, 0), d = Math.abs(pt.y - relY);
          if (d < bestDist) {bestDist = d; best = i;}
        }
        if (best >= 0 && best !== activeIdx) triggerString(best, 'activate');
      }}>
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
