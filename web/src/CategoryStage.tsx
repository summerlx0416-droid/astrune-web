import {memo, useMemo} from 'react';
import type {PerformanceNote} from '../../src/score/types';
import type {Locale} from '../../src/i18n/core';
import type {ScoreCategory} from './local/exports/category-core';
import seedNotes from './assets/botanical-v1/seed-notes.webp';
import leafGame from './assets/botanical-v1/leaf-game.webp';
import budPiano from './assets/botanical-v1/bud-piano.webp';
import rootGuzheng from './assets/botanical-v1/root-guzheng.webp';
import {DeferredImage} from './DeferredImage';

/**
 * Stage decoration and previews for the category workspace.
 * Specimens: 前端素材库/植物图谱 v1 PNGs, cropped and re-encoded as WebP
 *.
 * Pairing follows the sidebar specimens (BotanicalSpecimen.tsx): bean seed/notes,
 * leaf venation/game, flower bud/piano, root/guzheng.
 */
const specimens: Record<ScoreCategory, {src: string; width: number; height: number}> = {
  notes: {src: seedNotes, width: 431, height: 301},
  game: {src: leafGame, width: 271, height: 440},
  piano: {src: budPiano, width: 274, height: 441},
  guzheng: {src: rootGuzheng, width: 314, height: 440},
};

export const categoryCopy: Record<ScoreCategory, Record<Locale, {title: string; lede: string; produce: string}>> = {
  notes: {
    zh: {title: '原曲与校对', lede: '音频转录、音符校对和 MIDI 下载。', produce: '生成可下载的 MIDI，并在下方看到每个音符的位置。'},
    en: {title: 'Audio and notes', lede: 'Transcribe audio, correct notes and download MIDI.', produce: 'Creates a downloadable MIDI file and shows every note below.'},
    es: {title: 'Audio y notas', lede: 'Transcribe audio, corrige notas y descarga MIDI.', produce: 'Crea un MIDI descargable y muestra cada nota abajo.'},
  },
  game: {
    zh: {title: '游戏谱', lede: '选择游戏预设，生成实际按键谱并试听。', produce: '按所选乐器的键位，把每个音符写成实际按键。'},
    en: {title: 'Game score', lede: 'Choose a layout, generate key notation and hear it played.', produce: 'Writes every note as the actual key on the chosen instrument.'},
    es: {title: 'Partitura para juegos', lede: 'Elige una disposición, genera las teclas y escúchalas.', produce: 'Escribe cada nota como la tecla real del instrumento elegido.'},
  },
  piano: {
    zh: {title: '钢琴谱', lede: '生成高低音双谱表，试听钢琴模拟演奏。', produce: '按分界音高分成高音与低音谱表，生成五线谱页面。'},
    en: {title: 'Piano score', lede: 'Create a grand staff and hear synthesized piano playback.', produce: 'Splits notes into treble and bass staves and engraves the pages.'},
    es: {title: 'Partitura de piano', lede: 'Crea un sistema de dos pentagramas y escucha el piano sintetizado.', produce: 'Divide las notas en clave de sol y de fa y graba las páginas.'},
  },
  guzheng: {
    zh: {title: '古筝谱', lede: '生成古筝简谱，查看配弦并试听拨弦模拟。', produce: '按所选调式写成简谱，并对照 21 弦的弦位。'},
    en: {title: 'Guzheng score', lede: 'Create numbered notation, inspect strings and hear synthesized plucks.', produce: 'Writes numbered notation in the chosen key, matched to the 21 strings.'},
    es: {title: 'Partitura de guzheng', lede: 'Crea notación numérica, revisa las cuerdas y escucha la simulación.', produce: 'Escribe notación numérica en la tonalidad elegida, según las 21 cuerdas.'},
  },
};

/** A pressed specimen tucked behind the sheet; purely decorative. */
export function StageSpecimen({kind}: {kind: ScoreCategory}) {
  const item = specimens[kind];
  return <DeferredImage className="category-stage-specimen" data-kind={kind} src={item.src} width={item.width} height={item.height} alt="" aria-hidden="true" draggable={false}/>;
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const pitchName = (pitch: number) => NAMES[pitch % 12] + (Math.floor(pitch / 12) - 1);

/** Piano-roll preview of real notes. Batched into a single SVG path so 1,000+ note songs mount & switch in <0.5ms. */
export const NoteStrip = memo(function NoteStrip({notes, durationSec, position, dim = false, label}: {
  notes: PerformanceNote[]; durationSec: number; position?: number; dim?: boolean; label: string;
}) {
  const geometry = useMemo(() => {
    if (!notes.length || !(durationSec > 0)) return null;
    let low = 127, high = 0;
    for (const note of notes) {low = Math.min(low, note.pitch); high = Math.max(high, note.pitch);}
    low = Math.max(0, low - 2); high = Math.min(127, high + 2);
    const span = Math.max(12, high - low + 1);
    if (high - low + 1 < span) low = Math.max(0, high + 1 - span);
    const row = 100 / span;
    const yOf = (pitch: number) => (low + span - 1 - pitch) * row;
    const octaves: number[] = [];
    for (let p = Math.ceil(low / 12) * 12; p < low + span; p += 12) octaves.push(p);
    const step = durationSec <= 12 ? 1 : durationSec <= 40 ? 5 : durationSec <= 120 ? 10 : 30;
    const ticks: number[] = [];
    for (let s = 0; s <= durationSec + 1e-9; s += step) ticks.push(s);
    const h = +(row * 0.72).toFixed(3);
    const chunks = new Array<string>(notes.length);
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const nx = +(note.startSec / durationSec * 100).toFixed(3);
      const ny = +(yOf(note.pitch) + row * 0.14).toFixed(3);
      const nw = +Math.max(0.35, note.durationSec / durationSec * 100).toFixed(3);
      chunks[i] = `M${nx} ${ny}h${nw}v${h}h-${nw}Z`;
    }
    return {low, span, row, octaves, ticks, notesPath: chunks.join('')};
  }, [notes, durationSec]);

  if (!geometry) return null;
  const {low, span, row, octaves, ticks, notesPath} = geometry;
  const y = (pitch: number) => (low + span - 1 - pitch) * row;
  const playhead = typeof position === 'number' ? Math.max(0, Math.min(1, position / durationSec)) * 100 : undefined;
  return <figure className="note-strip" data-dim={dim} role="img" aria-label={label}>
    <div className="note-strip-plot">
      {octaves.map(p => <span key={p} className="note-strip-label" style={{top: y(p) + row / 2 + '%'}}>{pitchName(p)}</span>)}
      <div className="note-strip-field">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {octaves.map(p => <line key={p} className="note-strip-octave" x1="0" x2="100" y1={y(p) + row} y2={y(p) + row} vectorEffect="non-scaling-stroke"/>)}
          {ticks.map(s => <line key={s} className="note-strip-tick" x1={s / durationSec * 100} x2={s / durationSec * 100} y1="0" y2="100" vectorEffect="non-scaling-stroke"/>)}
          <path className="note-strip-note" d={notesPath}/>
        </svg>
        {playhead !== undefined && <span className="note-strip-playhead" style={{left: playhead + '%'}}/>}
      </div>
    </div>
    <div className="note-strip-time" aria-hidden="true">{ticks.map(s => <span key={s} style={{left: s / durationSec * 100 + '%'}}>{s}s</span>)}</div>
  </figure>;
});

/** Faint drawing of the notation each category will produce, in the home-page paper style. */
export function StageGhost({kind}: {kind: ScoreCategory | 'audio'}) {
  if (kind === 'audio') return <svg className="stage-ghost" viewBox="0 0 360 120" fill="none" aria-hidden="true">
    <path className="ghost-line" d="M0 60h360"/>
    {Array.from({length: 60}, (_, i) => {const h = 8 + (i * 29 + i * i * 7) % 70; return <path key={i} className="ghost-bar" style={{animationDelay: `${i * -61}ms`}} d={`M${i * 6 + 3} ${60 - h / 2}v${h}`}/>;})}
  </svg>;
  if (kind === 'game') return <svg className="stage-ghost" viewBox="0 0 360 120" fill="none" aria-hidden="true">
    {/* The in-game buttons: 1–7 per row, a dot above for the high row and below for the low row. */}
    {[0, 1, 2].map(r => Array.from({length: 7}, (_, c) => <g key={r * 7 + c} className="ghost-key" style={{animationDelay: `${(r * 7 + c) * -170}ms`}}>
      <rect x={48 + c * 38} y={8 + r * 38} width="30" height="30" rx="15"/><text x={63 + c * 38} y={24 + r * 38}>{c + 1}</text>
      {r !== 1 && <circle className="ghost-dot" cx={63 + c * 38} cy={r === 0 ? 15 + r * 38 : 32 + r * 38} r="1.3"/>}</g>))}
  </svg>;
  if (kind === 'guzheng') return <svg className="stage-ghost" viewBox="0 0 360 120" fill="none" aria-hidden="true">
    {Array.from({length: 9}, (_, i) => <path key={i} className="ghost-line" d={`M${8 + i * 6} ${112 - i * 2}L${352 - i * 3} ${18 + i * 9}`} opacity={.5}/>)}
    {['1', '2', '3', '5', '6', '5', '3', '2'].map((digit, i) => <g key={i} className="ghost-digit" style={{animationDelay: `${i * -190}ms`}}>
      <text x={40 + i * 40} y="70">{digit}</text>{i % 3 === 1 && <circle cx={40 + i * 40} cy="45" r="2"/>}</g>)}
    <path className="ghost-line" d="M196 82h52"/>
  </svg>;
  if (kind === 'piano') return <svg className="stage-ghost" viewBox="0 0 360 120" fill="none" aria-hidden="true">
    {[18, 26, 34, 42, 50, 74, 82, 90, 98, 106].map(y => <path key={y} className="ghost-line" d={`M20 ${y}h330`}/>)}
    <path className="ghost-line" d="M20 18v88M20 18c-8 10-8 78 0 88"/>
    {[[66, 42], [104, 38], [142, 34], [180, 38], [218, 30], [256, 34], [294, 42]].map(([x, y], i) => <g key={x} className="ghost-note" style={{animationDelay: `${i * -160}ms`}}>
      <ellipse cx={x} cy={y} rx="5" ry="3.6" transform={`rotate(-20 ${x} ${y})`}/><path d={`M${x + 4.6} ${y}v-22`}/></g>)}
    {[[66, 98], [142, 94], [218, 98], [294, 90]].map(([x, y], i) => <g key={x} className="ghost-note" style={{animationDelay: `${i * -240 - 80}ms`}}>
      <ellipse cx={x} cy={y} rx="5" ry="3.6" transform={`rotate(-20 ${x} ${y})`}/><path d={`M${x - 4.6} ${y}v22`}/></g>)}
  </svg>;
  return <svg className="stage-ghost" viewBox="0 0 360 120" fill="none" aria-hidden="true">
    {[20, 40, 60, 80, 100].map(y => <path key={y} className="ghost-line" d={`M0 ${y}h360`}/>)}
    {[64, 52, 40, 52, 64, 64, 76, 52, 40, 28].map((y, i) => <rect key={i} className="ghost-roll" style={{animationDelay: `${i * -140}ms`}} x={12 + i * 34} y={y - 4} width="26" height="8" rx="1.5"/>)}
  </svg>;
}
