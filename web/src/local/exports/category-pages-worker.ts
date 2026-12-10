/// <reference lib="webworker" />
import {quantizeForScore, validateNoteDocument} from '../../../../src/score/notes';
import {renderJianpu} from '../../../../src/score/jianpu';
import type {NoteDocument} from '../../../../src/score/types';
import type {CategoryKeyRow, CategoryPageInput} from './category-pages';
import {addPageBytes, checkPageCount, SCORE_PAGE_LIMIT} from './score-page-budget';

const port = self as unknown as DedicatedWorkerGlobalScope;
const MAX_INPUT = 4 * 1024 * 1024;
let started = false;
function requireValue(value: unknown, message: string): asserts value {if (!value) throw Error(message);}
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const pitchName = (pitch: number) => NOTE_NAMES[pitch % 12] + (Math.floor(pitch / 12) - 1);
const esc = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
function textValid(value: unknown, max: number, empty = false): asserts value is string {
  requireValue(typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0), '谱面文本无效或过长。');
  for (const char of value) {const cp = char.codePointAt(0)!; requireValue(cp === 9 || cp === 10 || cp === 13 || cp >= 32 && cp <= 0xd7ff || cp >= 0xe000 && cp <= 0xfffd || cp >= 0x10000 && cp <= 0x10ffff, '谱面文本含无效字符。');}
}

function parseInput(value: unknown): CategoryPageInput {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), '分类谱面输入无效。');
  const input = value as CategoryPageInput;
  requireValue(Object.keys(input).every(key => ['kind', 'document', 'title', 'tonicMidi', 'keyRows', 'presetTitle', 'keyLegend'].includes(key)), '分类谱面含未知设置。');
  requireValue(input.kind === 'game' || input.kind === 'guzheng', '分类谱面类型无效。');
  textValid(input.title, 200);
  if (input.presetTitle !== undefined) textValid(input.presetTitle, 200, true);
  requireValue(Number.isInteger(input.tonicMidi) && input.tonicMidi >= 0 && input.tonicMidi <= 127, '谱面主音无效。');
  requireValue(new TextEncoder().encode(JSON.stringify(input)).length <= MAX_INPUT, '分类谱面输入超过 4 MiB。');
  const raw = input.document;
  requireValue(raw && Array.isArray(raw.notes) && (input.kind === 'game' || raw.notes.length > 0) && raw.notes.length <= 5000 && Array.isArray(raw.voices) && raw.voices.length >= 1 && raw.voices.length <= 8 && Number.isFinite(raw.durationSec) && raw.durationSec > 0 && raw.durationSec <= 600, '分类谱面支持10分钟内、最多5000个音符和8个声部；古筝谱需要已有音符。');
  try {validateNoteDocument(raw);} catch {throw Error('分类谱面的已生成音符文档无效。');}
  const document = raw;
  requireValue(document.tempoMap.length > 0 && document.timeSignatures.length > 0, '请先确认已生成谱面的速度与拍号，未使用默认值。');
  if (input.kind === 'game') {
    requireValue(Array.isArray(input.keyRows) && input.keyRows.length > 0 && input.keyRows.length <= 5000, '按键谱需要1至5000个完整映射事件。');
    const notes = new Map(document.notes.map(note => [note.id, note])), seen = new Set<string>();
    for (const row of input.keyRows) {
      requireValue(row && typeof row === 'object' && Object.keys(row).sort().join(',') === 'durationSec,key,noteId,pitch,startSec', '按键事件字段无效。');
      requireValue(typeof row.noteId === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(row.noteId) && !seen.has(row.noteId), '按键事件音符标识无效或重复。');
      const note = notes.get(row.noteId);
      if (row.key === null) {
        requireValue(!note && Number.isInteger(row.pitch) && row.pitch >= 0 && row.pitch <= 127 && Number.isFinite(row.startSec) && row.startSec >= 0 && Number.isFinite(row.durationSec) && row.durationSec >= .001 && row.startSec + row.durationSec <= document.durationSec + 1e-9, '未映射事件无效，或错误占用可播放音符标识。');
      } else {
        textValid(row.key, 200);
        requireValue(note && row.pitch === note.pitch && row.startSec === note.startSec && row.durationSec === note.durationSec, '按键事件与固定生成音符不一致。');
      }
      seen.add(row.noteId);
    }
    requireValue(input.keyRows.filter(row => row.key !== null).length === document.notes.length && document.notes.every(note => seen.has(note.id)), '可播放音符缺少完整按键映射，未返回部分谱面。');
    if (input.keyLegend !== undefined) {
      requireValue(Array.isArray(input.keyLegend) && input.keyLegend.length <= 64, '键位图例无效。');
      for (const key of input.keyLegend) {
        requireValue(key && typeof key === 'object' && Object.keys(key).sort().join(',') === 'label,pitch' && Number.isInteger(key.pitch) && key.pitch >= 0 && key.pitch <= 127, '键位图例无效。');
        textValid(key.label, 20);
      }
    }
  } else requireValue(input.keyRows === undefined && input.keyLegend === undefined, '古筝谱不接受游戏按键事件。');
  return {...input, document};
}

function wrap(text: string, columns: number): string[] {
  const lines: string[] = []; let line = '', width = 0;
  for (const char of text) {
    const size = char.codePointAt(0)! > 255 ? 1 : .58;
    if (char === '\n' || width + size > columns) {lines.push(line); line = ''; width = 0; if (char === '\n') continue;}
    line += char; width += size;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}
function beatAt(document: NoteDocument, seconds: number): number {
  let point = document.tempoMap[0];
  for (const next of document.tempoMap) {if (next.timeSec > seconds) break; point = next;}
  return point.beat + (seconds - point.timeSec) * point.bpm / 60;
}
interface MeasureFrame {index: number; start: number; length: number; numerator: number; denominator: number}
function measureAt(document: NoteDocument, beat: number): MeasureFrame {
  let offset = 0;
  for (let i = 0; i < document.timeSignatures.length; i++) {
    const signature = document.timeSignatures[i], next = document.timeSignatures[i + 1], length = signature.numerator * 4 / signature.denominator;
    if (!next || beat < next.beat - 1e-9) {
      const count = Math.floor(Math.max(0, beat - signature.beat) / length + 1e-9);
      return {index: offset + count + 1, start: signature.beat + count * length, length, numerator: signature.numerator, denominator: signature.denominator};
    }
    offset += Math.ceil((next.beat - signature.beat) / length - 1e-9);
  }
  throw Error('无法读取谱面拍号。');
}
/** Beat unit in quarter notes: compound eighth meters count in dotted quarters. */
const beatUnit = (frame: MeasureFrame) => frame.denominator === 8 && frame.numerator % 3 === 0 && frame.numerator > 3 ? 1.5 : 4 / frame.denominator;

// Game keys are C-major naturals, written as the in-game buttons show them: 1–7 per octave row,
// dots above for higher rows and below for lower ones (C4–B4 plain).
const DEGREE: Record<number, number> = {0: 1, 2: 2, 4: 3, 5: 4, 7: 5, 9: 6, 11: 7};
const keyDigit = (pitch: number) => ({digit: DEGREE[pitch % 12], octave: Math.floor(pitch / 12) - 5});
const ROW_NAMES: Record<number, string> = {2: '倍高音', 1: '高音', 0: '中音', [-1]: '低音', [-2]: '倍低音'};
interface Column {rows: CategoryKeyRow[]; rest: boolean}
interface BeatCell {columns: Column[]}
interface Segment {frame: MeasureFrame; beats: BeatCell[]; first: boolean; last: boolean; width: number}

function gamePages(input: CategoryPageInput): string[] {
  const WIDTH = 1200, HEIGHT = 1600, MARGIN = 64, CONTENT = WIDTH - 2 * MARGIN;
  const COLUMN = 26, BEAT_GAP = 22, PAD = 20, ROW = 62, SIZE = 40;
  const document = input.document, rows = [...input.keyRows!].sort((a, b) => a.startSec - b.startSec || b.pitch - a.pitch || a.noteId.localeCompare(b.noteId));
  // Walk every measure up to the last event, so silent measures keep their place.
  const lastBeat = Math.max(...rows.map(row => beatAt(document, row.startSec)));
  const frames: MeasureFrame[] = [];
  for (let at = 0; frames.length <= 2000; ) {
    const frame = measureAt(document, at + 1e-6);
    frames.push(frame); at = frame.start + frame.length;
    if (at > lastBeat + 1e-6) break;
  }
  requireValue(frames.length <= 2000, '小节过多，请缩短片段。');
  const cells = new Map<number, BeatCell[]>(frames.map(frame => [frame.index, Array.from({length: Math.max(1, Math.round(frame.length / beatUnit(frame)))}, () => ({columns: []}))]));
  for (const row of rows) {
    const beat = beatAt(document, row.startSec), frame = measureAt(document, beat + 1e-6), beats = cells.get(frame.index);
    requireValue(beats, '按键事件超出谱面小节。');
    const position = (beat - frame.start) / beatUnit(frame), whole = Math.floor(position + 1e-6);
    const cell = beats[Math.min(beats.length - 1, whole)], previous = cell.columns.at(-1);
    // A beat whose first note comes late starts with a rest, so the entry is not read on the beat.
    if (!cell.columns.length && position - whole > .2) cell.columns.push({rows: [], rest: true});
    if (previous && !previous.rest && Math.abs(previous.rows[0].startSec - row.startSec) < 1e-6) previous.rows.push(row);
    else cell.columns.push({rows: [row], rest: false});
  }
  for (const beats of cells.values()) for (const cell of beats) if (!cell.columns.length) cell.columns.push({rows: [], rest: true});
  const beatWidth = (cell: BeatCell) => cell.columns.length * COLUMN + BEAT_GAP;
  // A measure wider than the line continues on the next line at a beat boundary.
  const segments: Segment[] = [];
  for (const frame of frames) {
    const beats = cells.get(frame.index)!;
    let current: BeatCell[] = [], width = PAD, first = true;
    beats.forEach((cell, i) => {
      requireValue(PAD + beatWidth(cell) <= CONTENT, '单拍内的按键过密，超出页宽，未裁切事件。');
      if (current.length && width + beatWidth(cell) > CONTENT) {segments.push({frame, beats: current, first, last: false, width}); current = []; width = PAD; first = false;}
      current.push(cell); width += beatWidth(cell);
      if (i === beats.length - 1) segments.push({frame, beats: current, first, last: true, width});
    });
  }
  const lines: Segment[][] = []; let line: Segment[] = [], used = 0;
  for (const segment of segments) {if (line.length && used + segment.width > CONTENT) {lines.push(line); line = []; used = 0;} line.push(segment); used += segment.width;}
  if (line.length) lines.push(line);

  // Printed like the site's atlas plates: white paper, silver-grey engraving, clay only where it means something.
  const INK = '#22272d', SOFT = '#5b646d', MUTED = '#7b858f', LINE = '#c9d0d6', FAINT = '#e1e5e9', ACCENT = '#a74731', TINT = '#f7ece8';
  const SERIF = 'font-family="Noto Serif SC, Source Han Serif SC, Songti SC, SimSun, Georgia, serif"', MONO = 'font-family="Cascadia Code, Consolas, monospace"';
  const RIGHT = WIDTH - MARGIN, BOTTOM = HEIGHT - 104;
  const drawText = (value: string, x: number, baseline: number, size: number, extra = '') => `<text x="${x}" y="${baseline}" font-size="${size}" ${extra}>${esc(value)}</text>`;
  const dots = (x: number, baseline: number, octave: number, size: number, color: string) => Array.from({length: Math.abs(octave)}, (_, k) =>
    `<circle cx="${x}" cy="${(octave > 0 ? baseline - size * .9 - k * size * .2 : baseline + size * .26 + k * size * .2).toFixed(1)}" r="${(size * .08).toFixed(1)}" fill="${color}"/>`).join('');
  const digit = (pitch: number, x: number, baseline: number, size: number, color = INK) => {
    const {digit: value, octave} = keyDigit(pitch);
    return drawText(String(value), x, baseline, size, `text-anchor="middle" font-weight="600" fill="${color}"`) + dots(x, baseline, octave, size, color);
  };
  // The four-point engraved star used across the site.
  const sparkle = (x: number, y: number, r: number, color: string) => `<path d="M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z" fill="${color}"/>`;
  const textWidth = (value: string, size: number) => [...value].reduce((sum, char) => sum + (char.codePointAt(0)! > 255 ? size : size * .62), 0);
  const signature = document.timeSignatures[0], bpm = Math.round(document.tempoMap[0].bpm);

  // Key map: the in-game 3 x 7 buttons, with the keys this piece uses tinted by how often they are pressed.
  const legend = input.keyLegend ?? [], octaves = [...new Set(legend.map(key => Math.floor(key.pitch / 12)))].sort((a, b) => b - a);
  const usage = new Map<string, number>();
  for (const row of rows) if (row.key !== null) usage.set(row.key, (usage.get(row.key) ?? 0) + 1);
  const busiest = Math.max(1, ...usage.values()), CELL = 48, mapWidth = 7 * CELL, mapX = RIGHT - mapWidth, mapTop = 84;
  const mapParts: string[] = [];
  if (octaves.length) {
    const centerY = mapTop + 30 + (octaves.length - 1) * 29;
    // The orbit stays inside the inner frame (x 32 to WIDTH - 32).
    const orbitX = mapX + mapWidth / 2 - 18, orbitRx = mapWidth / 2 + 34;
    mapParts.push(`<ellipse cx="${orbitX}" cy="${centerY}" rx="${orbitRx}" ry="${octaves.length * 29 + 34}" transform="rotate(-6 ${orbitX} ${centerY})" fill="none" stroke="${FAINT}" stroke-dasharray="2 6"/>`,
      sparkle(mapX - 34, centerY - octaves.length * 29 - 6, 4, '#b3bac1'), sparkle(orbitX + orbitRx - 6, centerY + octaves.length * 29 + 6, 3, '#b3bac1'),
      drawText(`本曲用键 ${legend.filter(key => usage.has(key.label)).length} / ${legend.length}`, mapX, mapTop - 14, 12, `${MONO} fill="${MUTED}" letter-spacing="1"`));
    octaves.forEach((octave, r) => {
      const cy = mapTop + 22 + r * 58;
      mapParts.push(drawText(ROW_NAMES[octave - 5] ?? '', mapX - 14, cy + 5, 12, `text-anchor="end" fill="${MUTED}"`));
      legend.filter(key => Math.floor(key.pitch / 12) === octave).sort((a, b) => a.pitch - b.pitch).forEach((key, c) => {
        const cx = mapX + CELL / 2 + c * CELL, count = usage.get(key.label) ?? 0;
        mapParts.push(`<circle cx="${cx}" cy="${cy}" r="18" fill="${count ? TINT : 'white'}" stroke="${count ? ACCENT : LINE}" stroke-width="${count ? (.8 + count / busiest * 1.4).toFixed(2) : 1}"/>`,
          digit(key.pitch, cx, cy + 6, 17, count ? INK : '#b3bac1'), drawText(key.label, cx, cy + 32, 10, `${MONO} text-anchor="middle" fill="${MUTED}"`));
      });
    });
  }
  const mapBottom = octaves.length ? mapTop + 22 + (octaves.length - 1) * 58 + 40 : 0;

  // First-page header: eyebrow, serif title, preset, chips and the reading key.
  const leftWidth = (octaves.length ? mapX - 70 : RIGHT) - MARGIN;
  const titleLines = wrap(input.title, leftWidth / 40), subtitleLines = wrap(input.presetTitle ?? '游戏按键谱', leftWidth / 16);
  const header: string[] = [drawText('按键简谱 · GAME KEY SCORE', MARGIN, 92, 12, `${MONO} fill="${MUTED}" letter-spacing="2"`)];
  let ly = 142;
  for (const text of titleLines) {header.push(drawText(text, MARGIN, ly, 40, `${SERIF} font-weight="600" fill="${INK}"`)); ly += 50;}
  ly -= 12;
  for (const text of subtitleLines) {header.push(drawText(text, MARGIN, ly, 16, `fill="${MUTED}"`)); ly += 24;}
  ly += 24;
  let chipX = MARGIN;
  for (const [text, accent] of [['1 = C', true], [`${signature.numerator}/${signature.denominator}`, false], [`♩ = ${bpm}`, false],
    [`${rows.length} 个音`, false], [`${document.durationSec.toFixed(1)} 秒`, false]] as const) {
    const width = textWidth(text, 13) + 26;
    header.push(`<rect x="${chipX}" y="${ly - 19}" width="${width.toFixed(1)}" height="28" rx="14" fill="${accent ? TINT : 'white'}" stroke="${accent ? ACCENT : LINE}"/>`,
      drawText(text, chipX + width / 2, ly, 13, `${MONO} text-anchor="middle" fill="${accent ? ACCENT : SOFT}"`));
    chipX += width + 8;
  }
  ly += 36;
  for (const text of wrap('每组为一拍 · 上下叠放为同时按 · 点在上为高音、在下为低音 · 0 为空拍 · ? 为键位外的音', leftWidth / 13)) {header.push(drawText(text, MARGIN, ly, 13, `fill="${MUTED}"`)); ly += 20;}
  const divider = Math.max(ly, mapBottom) + 10;
  header.push(`<line x1="${MARGIN}" y1="${divider}" x2="${RIGHT}" y2="${divider}" stroke="${LINE}"/>`, `<circle cx="${WIDTH / 2}" cy="${divider}" r="11" fill="white"/>`, sparkle(WIDTH / 2, divider, 6, ACCENT), ...mapParts);
  const shortTitle = wrap(input.title, CONTENT * .7 / 22);
  const laterHeader = [drawText(shortTitle[0] + (shortTitle.length > 1 ? '…' : ''), MARGIN, 96, 22, `${SERIF} font-weight="600" fill="${INK}"`),
    drawText('按键简谱 · GAME KEY SCORE', RIGHT, 96, 12, `${MONO} text-anchor="end" fill="${MUTED}" letter-spacing="2"`),
    `<line x1="${MARGIN}" y1="114" x2="${RIGHT}" y2="114" stroke="${LINE}"/>`];
  const topOf = (page: number) => page === 0 ? divider + 34 : 146;
  requireValue(topOf(0) < BOTTOM - 200, '标题超过可用页高，未裁切内容。');

  const drafts: string[][] = []; let parts: string[] = [], y = 0;
  const newPage = () => {requireValue(drafts.length < SCORE_PAGE_LIMIT, '分类谱面超过 64 页，未截断事件。'); parts = []; y = topOf(drafts.length); drafts.push(parts);};
  newPage();
  let rendered = 0;
  lines.forEach((current, lineIndex) => {
    const stack = Math.max(1, ...current.flatMap(segment => segment.beats.flatMap(cell => cell.columns.map(column => column.rows.length))));
    const height = 24 + stack * ROW + 26;
    requireValue(height <= BOTTOM - topOf(1), '同起音和弦过多，单行超过页高；未截断音符。');
    if (y + height > BOTTOM) newPage();
    const rowBase = (r: number) => y + 24 + 50 + r * ROW, barTop = y + 26, barBottom = y + 24 + stack * ROW + 10;
    // Every line but the last is justified to the full width, spreading the spare room across its beats.
    const used = current.reduce((sum, segment) => sum + segment.width, 0), beatCount = current.reduce((sum, segment) => sum + segment.beats.length, 0);
    const stretch = lineIndex === lines.length - 1 ? 0 : Math.min(64, (CONTENT - used) / beatCount);
    const lineEnd = MARGIN + used + stretch * beatCount;
    // Faint ruled lines under each row of digits, like writing paper.
    for (let r = 0; r < stack; r++) parts.push(`<line x1="${MARGIN}" y1="${rowBase(r) + 16}" x2="${lineEnd}" y2="${rowBase(r) + 16}" stroke="${FAINT}" stroke-dasharray="1 5"/>`);
    let x = MARGIN;
    current.forEach((segment, s) => {
      if (segment.first) parts.push(drawText(String(segment.frame.index), x + 4, y + 14, 11, `${MONO} fill="#8a939c"`));
      if (s === 0) parts.push(`<line x1="${x}" y1="${barTop}" x2="${x}" y2="${barBottom}" stroke="${LINE}"/>`);
      let cx = x + PAD;
      for (const cell of segment.beats) {
        for (const column of cell.columns) {
          const middle = cx + COLUMN / 2;
          if (column.rest) parts.push(drawText('0', middle, rowBase(0), SIZE, 'text-anchor="middle" fill="#bcc3c9"'));
          column.rows.forEach((row, r) => {
            parts.push(`<g data-note-id="${esc(row.noteId)}" data-start-sec="${row.startSec}" data-duration-sec="${row.durationSec}" data-key="${esc(row.key ?? '?')}">`);
            if (row.key === null) parts.push(drawText('?', middle, rowBase(r), SIZE, `text-anchor="middle" font-weight="600" fill="${ACCENT}"`), drawText(pitchName(row.pitch), middle, rowBase(r) + 18, 11, `text-anchor="middle" fill="${ACCENT}"`));
            // The top of a stack carries the tune; lower keys are drawn a shade lighter.
            else parts.push(digit(row.pitch, middle, rowBase(r), SIZE, r ? SOFT : INK));
            parts.push('</g>'); rendered++;
          });
          cx += COLUMN;
        }
        cx += BEAT_GAP + stretch;
      }
      x += segment.width + stretch * segment.beats.length;
      if (segment.last && segment.frame === frames.at(-1)) parts.push(`<line x1="${x - 7}" y1="${barTop}" x2="${x - 7}" y2="${barBottom}" stroke="${SOFT}"/>`, `<line x1="${x}" y1="${barTop}" x2="${x}" y2="${barBottom}" stroke="${INK}" stroke-width="3.5"/>`);
      else if (segment.last) parts.push(`<line x1="${x}" y1="${barTop}" x2="${x}" y2="${barBottom}" stroke="${LINE}"/>`);
    });
    y += height;
  });
  requireValue(rendered === rows.length, '按键事件绘制不完整，未返回部分谱面。');
  const corner = (cx: number, cy: number) => `<circle cx="${cx}" cy="${cy}" r="9" fill="white"/>${sparkle(cx, cy, 6, '#9aa3ab')}`;
  const frame = `<rect x="24" y="24" width="${WIDTH - 48}" height="${HEIGHT - 48}" fill="none" stroke="${LINE}"/><rect x="32" y="32" width="${WIDTH - 64}" height="${HEIGHT - 64}" fill="none" stroke="${FAINT}"/>` +
    corner(24, 24) + corner(WIDTH - 24, 24) + corner(24, HEIGHT - 24) + corner(WIDTH - 24, HEIGHT - 24);
  const pad = (value: number) => String(value).padStart(2, '0');
  return drafts.map((body, page) => {
    const footer = `<line x1="${MARGIN}" y1="${HEIGHT - 84}" x2="${RIGHT}" y2="${HEIGHT - 84}" stroke="${FAINT}"/>` +
      drawText('星弦 · Astrune', MARGIN, HEIGHT - 54, 15, `${SERIF} fill="${INK}"`) + drawText('本机生成的按键简谱', MARGIN + 124, HEIGHT - 54, 12, `fill="${MUTED}"`) +
      drawText(`${pad(page + 1)} / ${pad(drafts.length)} · ${rows.length} 个音`, RIGHT, HEIGHT - 54, 12, `${MONO} text-anchor="end" fill="${MUTED}"`);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="280mm" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${esc(input.title)}"><title>${esc(input.title)}</title><rect width="${WIDTH}" height="${HEIGHT}" fill="white"/><g font-family="Arial, Microsoft YaHei, sans-serif" fill="${INK}">${frame}${(page === 0 ? header : laterHeader).join('')}<g data-notation-content="true">${body.join('')}</g>${footer}</g></svg>`;
  });
}

port.onmessage = (event: MessageEvent<unknown>) => {
  if (started) return;
  started = true;
  try {
    const input = parseInput(event.data);
    let pages: string[];
    if (input.kind === 'guzheng') {
      const document = input.document.score ? input.document : quantizeForScore(input.document, 240).document;
      const score = renderJianpu(document, {title: input.title, tonicMidi: input.tonicMidi, voiceIds: document.voices.map(voice => voice.id), barsPerLine: 2});
      const retained = new Set(score.pages.flatMap(page => page.noteIds));
      requireValue(!score.excludedVoiceIds.length && input.document.notes.every(note => retained.has(note.id)), '古筝谱面未包含全部固定音符，未返回部分页面。');
      pages = score.pages.map(page => page.svg);
    } else pages = gamePages(input);
    checkPageCount(pages);
    pages.reduce(addPageBytes, 0);
    port.postMessage({type: 'done', pages});
  } catch (error) {port.postMessage({type: 'error', message: error instanceof Error ? error.message.slice(0, 1000) : '本机分类谱面生成失败。'});}
  finally {port.close();}
};
