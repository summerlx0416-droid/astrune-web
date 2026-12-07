import {useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {useLocale} from '../../src/i18n/react';
import type {NoteDocument, TempoPoint, TimeSignaturePoint} from '../../src/score/types';
import {CategoryIcon} from './CategoryIcons';
import './score-viewer.css';

export interface ScoreTransportProps {
  playing: boolean;
  positionSec: number;
  durationSec: number;
  playbackRate: number;
  metronome: boolean;
  audioMode?: 'synth' | 'source';
  hasSourceAudio?: boolean;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onRateChange: (rate: number) => void;
  onToggleMetronome: () => void;
  onAudioModeChange?: (mode: 'synth' | 'source') => void;
}

export interface ScoreViewerProps {
  pages: readonly string[];
  title: string;
  category?: 'piano' | 'guzheng' | 'game';
  document?: NoteDocument;
  transport?: ScoreTransportProps;
}

const RATE_OPTIONS = [0.5, 0.75, 1, 1.25] as const;
const SVG_NS = 'http://www.w3.org/2000/svg';
const DEFAULT_TEMPOS: readonly TempoPoint[] = [{timeSec: 0, beat: 0, bpm: 120}];
const DEFAULT_SIGNATURES: readonly TimeSignaturePoint[] = [{beat: 0, numerator: 4, denominator: 4}];

interface MeasureTiming {
  measureNumber: number;
  startSec: number;
  endSec: number;
  beatsInMeasure: number;
}

interface PageSpanInfo {
  pageIndex: number;
  firstStartSec: number;
  lastEndSec: number;
  measureOffset: number;
  measureCount: number;
  hasTimedItems: boolean;
}

interface TimedTimeline {
  kind?: 'piano' | 'guzheng' | 'game';
  tempos: readonly TempoPoint[];
  signatures: readonly TimeSignaturePoint[];
  measures: MeasureTiming[];
  pages: PageSpanInfo[];
  nextOnsetMap: Map<number, number>;
}

interface ViewBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

interface MeasuredNoteItem extends ViewBoxRect {
  el: SVGGElement;
  startSec: number;
  endSec: number;
  visualEndSec: number;
}

interface PianoNoteColumn {
  cx: number;
  notes: (ViewBoxRect & {el: SVGGElement})[];
}

interface MeasuredMeasureItem extends ViewBoxRect {
  el: SVGGElement;
  measureNumber: number;
  startSec: number;
  endSec: number;
  beatsInMeasure: number;
  spanLeft: number;
  spanRight: number;
  columns: PianoNoteColumn[];
}

interface MountedPageCache {
  rootSvg: SVGSVGElement;
  viewBox: [number, number, number, number];
  measureBoxEl: SVGRectElement;
  hoverBoxEl: SVGRectElement;
  halosGroup: SVGGElement;
  cursorGroup: SVGGElement;
  cursorGlow: SVGLineElement;
  cursorLine: SVGLineElement;
  cursorTopCap: SVGPolygonElement;
  cursorBottomCap: SVGPolygonElement;
  measured: boolean;
  notes: MeasuredNoteItem[];
  measures: MeasuredMeasureItem[];
  activeEls: Set<SVGGElement>;
}

const SHADOW_STYLE = `
:host {
  display: block;
  width: 100%;
}
:host > svg {
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  margin: 0;
  user-select: none;
  -webkit-user-select: none;
}
:host([data-interactive="true"]) > svg[data-hover-hit="true"] {
  cursor: pointer;
}
[data-astrune-seekable] {
  cursor: pointer;
}
g[data-astrune-active="true"],
g[data-astrune-active="true"] text,
g[data-astrune-active="true"] tspan,
g[data-astrune-active="true"] path:not([data-muted-mark]),
g[data-astrune-active="true"] use,
g[data-astrune-active="true"] ellipse,
g[data-astrune-active="true"] circle {
  fill: #9A4630 !important;
  transition: fill 120ms cubic-bezier(0.22, 1, 0.36, 1);
}
g[data-astrune-active="true"] line {
  stroke: #9A4630 !important;
}
.astrune-live-overlay {
  pointer-events: none;
}
.astrune-measure-box {
  fill: rgba(243, 219, 173, 0.24);
  stroke: rgba(184, 137, 70, 0.48);
  stroke-width: 1.25;
  rx: 6;
  ry: 6;
}
.astrune-hover-box {
  fill: rgba(243, 219, 173, 0.16);
  stroke: rgba(184, 137, 70, 0.36);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  rx: 6;
  ry: 6;
}
.astrune-note-halo {
  fill: rgba(243, 205, 132, 0.34);
  stroke: rgba(184, 137, 70, 0.72);
  stroke-width: 1.35;
}
.astrune-cursor-glow {
  stroke: rgba(243, 219, 173, 0.55);
  stroke-width: 6.5;
  stroke-linecap: round;
}
.astrune-cursor-line {
  stroke: #B88946;
  stroke-width: 1.85;
  stroke-linecap: round;
}
.astrune-cursor-cap {
  fill: #9A4630;
  stroke: #F3DBAD;
  stroke-width: 0.9;
}
@media (prefers-reduced-motion: reduce) {
  g[data-astrune-active="true"],
  g[data-astrune-active="true"] * {
    transition: none !important;
  }
}
`;

function normalizeTempos(doc?: NoteDocument): readonly TempoPoint[] {
  const raw = doc?.tempoMap;
  if (!raw || raw.length === 0) return DEFAULT_TEMPOS;
  const sorted = [...raw]
    .filter(t => Number.isFinite(t.timeSec) && Number.isFinite(t.beat) && Number.isFinite(t.bpm) && t.bpm > 0)
    .sort((a, b) => a.beat - b.beat || a.timeSec - b.timeSec);
  if (!sorted.length) return DEFAULT_TEMPOS;
  return sorted[0].beat > 0 ? [{timeSec: 0, beat: 0, bpm: sorted[0].bpm}, ...sorted] : sorted;
}

function normalizeSignatures(doc?: NoteDocument): readonly TimeSignaturePoint[] {
  const raw = doc?.timeSignatures;
  if (!raw || raw.length === 0) return DEFAULT_SIGNATURES;
  const sorted = [...raw]
    .filter(s => Number.isFinite(s.beat) && s.numerator > 0 && s.denominator > 0)
    .sort((a, b) => a.beat - b.beat);
  if (!sorted.length) return DEFAULT_SIGNATURES;
  return sorted[0].beat > 0 ? [{beat: 0, numerator: 4, denominator: 4}, ...sorted] : sorted;
}

function secToBeat(tempos: readonly TempoPoint[], sec: number): number {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  let point = tempos[0];
  for (const next of tempos) {
    if (next.timeSec > safe + 1e-9) break;
    point = next;
  }
  return point.beat + (safe - point.timeSec) * point.bpm / 60;
}

function beatToSec(tempos: readonly TempoPoint[], beat: number): number {
  const safe = Number.isFinite(beat) && beat > 0 ? beat : 0;
  let point = tempos[0];
  for (const next of tempos) {
    if (next.beat > safe + 1e-9) break;
    point = next;
  }
  return point.timeSec + (safe - point.beat) * 60 / point.bpm;
}

function measureNumberAt(tempos: readonly TempoPoint[], signatures: readonly TimeSignaturePoint[], sec: number): number {
  const beat = secToBeat(tempos, sec);
  let offset = 0;
  for (let i = 0; i < signatures.length; i++) {
    const sig = signatures[i], next = signatures[i + 1];
    const barLength = sig.numerator * 4 / sig.denominator;
    if (!(barLength > 0)) break;
    if (!next || beat < next.beat - 1e-6) {
      const count = Math.floor(Math.max(0, beat - sig.beat) / barLength + 1e-6);
      return Math.max(1, offset + count + 1);
    }
    offset += Math.ceil((next.beat - sig.beat) / barLength - 1e-6);
  }
  return Math.max(1, offset + 1);
}

function buildMeasureTimings(count: number, tempos: readonly TempoPoint[], signatures: readonly TimeSignaturePoint[]): MeasureTiming[] {
  const result: MeasureTiming[] = [];
  let sigIdx = 0, barStart = 0;
  for (let i = 0; i < count; i++) {
    while (sigIdx + 1 < signatures.length && signatures[sigIdx + 1].beat <= barStart + 1e-6) sigIdx++;
    const sig = signatures[sigIdx];
    const barLength = sig.numerator * 4 / sig.denominator;
    const nextSigBeat = signatures[sigIdx + 1]?.beat ?? Infinity;
    const barEnd = Math.min(barStart + (barLength > 0 ? barLength : 4), nextSigBeat);
    const startSec = beatToSec(tempos, barStart);
    const endSec = Math.max(startSec + .05, beatToSec(tempos, barEnd));
    const unit = sig.denominator === 8 && sig.numerator % 3 === 0 && sig.numerator > 3 ? 1.5 : 4 / sig.denominator;
    const beatsInMeasure = Math.max(1, Math.round((barEnd - barStart) / (unit > 0 ? unit : 1)));
    result.push({measureNumber: i + 1, startSec, endSec, beatsInMeasure});
    barStart = barEnd;
  }
  return result;
}

export function formatScoreClock(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const totalTenths = Math.floor(safe * 10 + 1e-6);
  const minutes = Math.floor(totalTenths / 600);
  const remTenths = totalTenths % 600;
  const seconds = Math.floor(remTenths / 10);
  const tenths = remTenths % 10;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function parseViewBox(svg: SVGSVGElement): [number, number, number, number] {
  const raw = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (raw && raw.length === 4 && raw.every(Number.isFinite) && raw[2] > 0 && raw[3] > 0) {
    return [raw[0], raw[1], raw[2], raw[3]];
  }
  return [0, 0, 1200, 1640];
}

function buildTimeline(pages: readonly string[], category: ScoreViewerProps['category'], doc?: NoteDocument): TimedTimeline {
  const tempos = normalizeTempos(doc);
  const signatures = normalizeSignatures(doc);
  const nextOnsetMap = new Map<number, number>();
  if (typeof DOMParser === 'undefined' || pages.length === 0) {
    return {kind: category, tempos, signatures, measures: [], pages: [], nextOnsetMap};
  }
  const parser = new DOMParser();
  let inferredKind = category;
  const parsedDocs = pages.map(raw => {
    try {
      const parsed = parser.parseFromString(raw, 'image/svg+xml');
      if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') return null;
      return parsed;
    } catch {
      return null;
    }
  });

  if (!inferredKind) {
    for (const d of parsedDocs) {
      if (!d) continue;
      if (d.querySelector('[data-performance-start-sec]')) {inferredKind = 'guzheng'; break;}
      if (d.querySelector('[data-start-sec]')) {inferredKind = 'game'; break;}
      if (d.querySelector('g.measure')) {inferredKind = 'piano'; break;}
    }
  }

  if (inferredKind === 'piano') {
    let measureOffset = 0;
    const counts = parsedDocs.map(d => d ? d.querySelectorAll('g.measure').length : 0);
    const totalMeasures = counts.reduce((sum, c) => sum + c, 0);
    const measures = buildMeasureTimings(totalMeasures, tempos, signatures);
    const pageInfos: PageSpanInfo[] = counts.map((count, pageIndex) => {
      const offset = measureOffset;
      measureOffset += count;
      if (count === 0) {
        return {pageIndex, firstStartSec: Infinity, lastEndSec: -Infinity, measureOffset: offset, measureCount: 0, hasTimedItems: false};
      }
      const first = measures[offset];
      const last = measures[offset + count - 1];
      return {
        pageIndex,
        firstStartSec: first.startSec,
        lastEndSec: last.endSec,
        measureOffset: offset,
        measureCount: count,
        hasTimedItems: true,
      };
    });
    return {kind: 'piano', tempos, signatures, measures, pages: pageInfos, nextOnsetMap};
  }

  const attrStart = inferredKind === 'guzheng' ? 'data-performance-start-sec' : 'data-start-sec';
  const attrDur = inferredKind === 'guzheng' ? 'data-performance-duration-sec' : 'data-duration-sec';
  const onsetSet = new Set<number>();
  const rawPageItems: {startSec: number; durationSec: number}[][] = parsedDocs.map(d => {
    if (!d) return [];
    const list: {startSec: number; durationSec: number}[] = [];
    d.querySelectorAll(`[${attrStart}]`).forEach(node => {
      const startSec = Number(node.getAttribute(attrStart));
      const durationSec = Number(node.getAttribute(attrDur));
      if (Number.isFinite(startSec) && startSec >= 0) {
        const key = Math.round(startSec * 1000) / 1000;
        onsetSet.add(key);
        list.push({startSec, durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : .16});
      }
    });
    return list;
  });

  const sortedOnsets = [...onsetSet].sort((a, b) => a - b);
  for (let i = 0; i < sortedOnsets.length - 1; i++) {
    nextOnsetMap.set(sortedOnsets[i], sortedOnsets[i + 1]);
  }

  const pageInfos: PageSpanInfo[] = rawPageItems.map((items, pageIndex) => {
    if (!items.length) {
      return {pageIndex, firstStartSec: Infinity, lastEndSec: -Infinity, measureOffset: 0, measureCount: 0, hasTimedItems: false};
    }
    let firstStartSec = Infinity, lastEndSec = -Infinity;
    for (const item of items) {
      const rounded = Math.round(item.startSec * 1000) / 1000;
      const nextOnset = nextOnsetMap.get(rounded);
      const minPulse = inferredKind === 'game' ? .24 : .15;
      const visualEnd = Math.max(
        item.startSec + item.durationSec,
        Math.min(item.startSec + minPulse, nextOnset !== undefined && nextOnset > item.startSec + .04 ? nextOnset : item.startSec + minPulse),
      );
      firstStartSec = Math.min(firstStartSec, item.startSec);
      lastEndSec = Math.max(lastEndSec, visualEnd);
    }
    return {pageIndex, firstStartSec, lastEndSec, measureOffset: 0, measureCount: 0, hasTimedItems: true};
  });

  return {kind: inferredKind, tempos, signatures, measures: [], pages: pageInfos, nextOnsetMap};
}

function diamondPoints(x: number, y: number, rx: number, ry: number): string {
  return `${x},${(y - ry).toFixed(2)} ${(x + rx).toFixed(2)},${y} ${x},${(y + ry).toFixed(2)} ${(x - rx).toFixed(2)},${y}`;
}

function measureElementInViewBox(
  el: SVGGraphicsElement,
  rootRect: DOMRect,
  viewBox: [number, number, number, number],
): ViewBoxRect | null {
  const [vx, vy, vw, vh] = viewBox;
  if (rootRect.width > 0 && rootRect.height > 0) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      const x = vx + ((r.left - rootRect.left) / rootRect.width) * vw;
      const y = vy + ((r.top - rootRect.top) / rootRect.height) * vh;
      const width = (r.width / rootRect.width) * vw;
      const height = (r.height / rootRect.height) * vh;
      return {x, y, width, height, cx: x + width / 2, cy: y + height / 2};
    }
  }
  try {
    const b = el.getBBox();
    if (b.width > 0 || b.height > 0) {
      return {x: b.x, y: b.y, width: b.width, height: b.height, cx: b.x + b.width / 2, cy: b.y + b.height / 2};
    }
  } catch {
    // Non-rendered SVG fallback.
  }
  return null;
}

/** Zoom keeps the actual SVG intact; the reader can pan without scaling the controls. */
export function ScoreViewer({pages, title, category, document: scoreDoc, transport}: ScoreViewerProps) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) => (locale === 'zh' ? zh : locale === 'en' ? en : es);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [direction, setDirection] = useState<'next' | 'back'>('next');
  const [svgFallback, setSvgFallback] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const shadowHostRef = useRef<HTMLDivElement>(null);
  const pageCacheRef = useRef<MountedPageCache | null>(null);
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const manualTurnGuardUntilRef = useRef(0);
  const lastScrollFollowMsRef = useRef(0);
  const lastScrolledBandRef = useRef<number | null>(null);

  useEffect(() => {
    if (index >= pages.length && pages.length > 0) setIndex(0);
  }, [index, pages.length]);

  const fallbackImgSrc = useMemo(
    () => (pages[index] ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pages[index]) : ''),
    [pages, index],
  );

  const timeline = useMemo(() => buildTimeline(pages, category, scoreDoc), [pages, category, scoreDoc]);

  const turn = useCallback((next: number, manual = true) => {
    if (next < 0 || next >= pages.length || next === index) return;
    if (manual) manualTurnGuardUntilRef.current = performance.now() + 2400;
    lastScrolledBandRef.current = null;
    setDirection(next > index ? 'next' : 'back');
    setIndex(next);
    viewportRef.current?.scrollTo({left: 0, top: 0});
  }, [index, pages.length]);

  const measureGeometryNow = useCallback(() => {
    const cache = pageCacheRef.current;
    if (!cache || cache.measured) return;
    const rootRect = cache.rootSvg.getBoundingClientRect();
    if (rootRect.width <= 0 || rootRect.height <= 0) return;

    const kind = timeline.kind;
    if (kind === 'piano') {
      const pageInfo = timeline.pages[index];
      const offset = pageInfo?.measureOffset ?? 0;
      const measureEls = [...cache.rootSvg.querySelectorAll<SVGGElement>('g.measure')];
      const measuredMeasures: MeasuredMeasureItem[] = [];
      measureEls.forEach((mEl, localIdx) => {
        const timing = timeline.measures[offset + localIdx];
        const mBox = measureElementInViewBox(mEl, rootRect, cache.viewBox);
        if (!timing || !mBox) return;
        const noteEls = [...mEl.querySelectorAll<SVGGElement>('g.note')];
        const noteBoxes: (ViewBoxRect & {el: SVGGElement})[] = [];
        for (const nEl of noteEls) {
          const nBox = measureElementInViewBox(nEl, rootRect, cache.viewBox);
          if (nBox) noteBoxes.push({...nBox, el: nEl});
        }
        noteBoxes.sort((a, b) => a.cx - b.cx || a.cy - b.cy);
        const columns: PianoNoteColumn[] = [];
        for (const nb of noteBoxes) {
          const lastCol = columns.at(-1);
          if (lastCol && Math.abs(nb.cx - lastCol.cx) <= 9) {
            lastCol.notes.push(nb);
            lastCol.cx = lastCol.notes.reduce((sum, item) => sum + item.cx, 0) / lastCol.notes.length;
          } else {
            columns.push({cx: nb.cx, notes: [nb]});
          }
        }
        const minNoteX = columns.length ? columns[0].cx : mBox.x + 10;
        const spanLeft = columns.length ? Math.max(mBox.x + 4, minNoteX - 4) : mBox.x + 8;
        const spanRight = Math.max(spanLeft + 14, mBox.x + mBox.width - 6);
        measuredMeasures.push({
          ...mBox,
          el: mEl,
          measureNumber: timing.measureNumber,
          startSec: timing.startSec,
          endSec: timing.endSec,
          beatsInMeasure: timing.beatsInMeasure,
          spanLeft,
          spanRight,
          columns,
        });
      });
      cache.measures = measuredMeasures;
      cache.measured = true;
      return;
    }

    const attrStart = kind === 'guzheng' ? 'data-performance-start-sec' : 'data-start-sec';
    const attrDur = kind === 'guzheng' ? 'data-performance-duration-sec' : 'data-duration-sec';
    const noteEls = [...cache.rootSvg.querySelectorAll<SVGGElement>(`[${attrStart}]`)];
    const measuredNotes: MeasuredNoteItem[] = [];
    for (const nEl of noteEls) {
      if (nEl.getAttribute('data-muted') === 'true') continue;
      const startSec = Number(nEl.getAttribute(attrStart));
      const rawDur = Number(nEl.getAttribute(attrDur));
      if (!Number.isFinite(startSec) || startSec < 0) continue;
      const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : .16;
      const box = measureElementInViewBox(nEl, rootRect, cache.viewBox);
      if (!box) continue;
      const rounded = Math.round(startSec * 1000) / 1000;
      const nextOnset = timeline.nextOnsetMap.get(rounded);
      const minPulse = kind === 'game' ? .24 : .15;
      const visualEndSec = Math.max(
        startSec + durationSec,
        Math.min(startSec + minPulse, nextOnset !== undefined && nextOnset > startSec + .04 ? nextOnset : startSec + minPulse),
      );
      measuredNotes.push({...box, el: nEl, startSec, endSec: startSec + durationSec, visualEndSec});
    }
    measuredNotes.sort((a, b) => a.startSec - b.startSec || a.cx - b.cx || a.cy - b.cy);
    cache.notes = measuredNotes;
    cache.measured = true;
  }, [index, timeline]);

  const syncVisualHighlight = useCallback((posSec: number, isPlaying: boolean) => {
    const cache = pageCacheRef.current;
    if (!cache) return;
    if (!cache.measured) measureGeometryNow();
    if (!cache.measured) return;

    const clearHighlights = () => {
      for (const prev of cache.activeEls) prev.removeAttribute('data-astrune-active');
      cache.activeEls.clear();
      cache.halosGroup.replaceChildren();
      cache.measureBoxEl.setAttribute('hidden', '');
      cache.cursorGroup.setAttribute('hidden', '');
    };

    const hasProgress = isPlaying || posSec > .005;
    if (!hasProgress) {
      clearHighlights();
      return;
    }

    const placeCursor = (cx: number, topY: number, bottomY: number) => {
      const y1 = Math.max(cache.viewBox[1] + 12, topY);
      const y2 = Math.min(cache.viewBox[1] + cache.viewBox[3] - 12, Math.max(y1 + 24, bottomY));
      const xStr = cx.toFixed(2), y1Str = y1.toFixed(2), y2Str = y2.toFixed(2);
      cache.cursorGlow.setAttribute('x1', xStr);
      cache.cursorGlow.setAttribute('x2', xStr);
      cache.cursorGlow.setAttribute('y1', y1Str);
      cache.cursorGlow.setAttribute('y2', y2Str);
      cache.cursorLine.setAttribute('x1', xStr);
      cache.cursorLine.setAttribute('x2', xStr);
      cache.cursorLine.setAttribute('y1', y1Str);
      cache.cursorLine.setAttribute('y2', y2Str);
      cache.cursorTopCap.setAttribute('points', diamondPoints(cx, y1, 4.2, 5.4));
      cache.cursorBottomCap.setAttribute('points', diamondPoints(cx, y2, 3.2, 4));
      cache.cursorGroup.removeAttribute('hidden');
    };

    const maybeAutoScroll = (bandY: number, bandHeight: number) => {
      if (!isPlaying) return;
      const vp = viewportRef.current;
      if (!vp || vp.scrollHeight <= vp.clientHeight + 12) return;
      const svgRect = cache.rootSvg.getBoundingClientRect();
      if (svgRect.height <= 0) return;
      const [, vy, , vh] = cache.viewBox;
      const scaleY = svgRect.height / vh;
      const pageOffsetTop = (shadowHostRef.current?.offsetTop ?? 0);
      const targetTop = pageOffsetTop + (bandY - vy) * scaleY;
      const targetBottom = targetTop + bandHeight * scaleY;
      const viewTop = vp.scrollTop + 32;
      const viewBottom = vp.scrollTop + vp.clientHeight - 40;
      const bandKey = Math.round(bandY / 40);
      const now = performance.now();
      if ((targetTop < viewTop || targetBottom > viewBottom) && (lastScrolledBandRef.current !== bandKey || now - lastScrollFollowMsRef.current > 360)) {
        lastScrolledBandRef.current = bandKey;
        lastScrollFollowMsRef.current = now;
        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        vp.scrollTo({
          top: Math.max(0, targetTop - vp.clientHeight * .26),
          behavior: reduced ? 'auto' : 'smooth',
        });
      }
    };

    if (timeline.kind === 'piano') {
      const activeMeasure = cache.measures.find(m => posSec >= m.startSec - 1e-4 && posSec < m.endSec + 1e-4)
        ?? (posSec >= (cache.measures.at(-1)?.endSec ?? Infinity) ? cache.measures.at(-1) : undefined);
      if (!activeMeasure) {
        clearHighlights();
        return;
      }
      const padX = 5, padY = 8;
      cache.measureBoxEl.setAttribute('x', (activeMeasure.x - padX).toFixed(2));
      cache.measureBoxEl.setAttribute('y', (activeMeasure.y - padY).toFixed(2));
      cache.measureBoxEl.setAttribute('width', (activeMeasure.width + padX * 2).toFixed(2));
      cache.measureBoxEl.setAttribute('height', (activeMeasure.height + padY * 2).toFixed(2));
      cache.measureBoxEl.removeAttribute('hidden');

      const duration = Math.max(.01, activeMeasure.endSec - activeMeasure.startSec);
      const progress = Math.min(1, Math.max(0, (posSec - activeMeasure.startSec) / duration));
      const cursorX = activeMeasure.spanLeft + progress * (activeMeasure.spanRight - activeMeasure.spanLeft);
      placeCursor(cursorX, activeMeasure.y - padY - 4, activeMeasure.y + activeMeasure.height + padY + 4);

      const nextActive = new Set<SVGGElement>();
      cache.halosGroup.replaceChildren();
      if (activeMeasure.columns.length > 0) {
        let activeColIdx = 0;
        for (let i = 0; i < activeMeasure.columns.length; i++) {
          if (cursorX >= activeMeasure.columns[i].cx - 7) activeColIdx = i;
          else break;
        }
        const activeCol = activeMeasure.columns[activeColIdx];
        for (const n of activeCol.notes) {
          nextActive.add(n.el);
          const halo = document.createElementNS(SVG_NS, 'rect');
          const hx = n.x - 4.5, hy = n.y - 4.5, hw = Math.max(12, n.width + 9), hh = Math.max(12, n.height + 9);
          halo.setAttribute('class', 'astrune-note-halo');
          halo.setAttribute('x', hx.toFixed(2));
          halo.setAttribute('y', hy.toFixed(2));
          halo.setAttribute('width', hw.toFixed(2));
          halo.setAttribute('height', hh.toFixed(2));
          halo.setAttribute('rx', '6');
          halo.setAttribute('ry', '6');
          cache.halosGroup.appendChild(halo);
        }
      }
      for (const prev of cache.activeEls) {
        if (!nextActive.has(prev)) prev.removeAttribute('data-astrune-active');
      }
      for (const curr of nextActive) {
        if (!cache.activeEls.has(curr)) curr.setAttribute('data-astrune-active', 'true');
      }
      cache.activeEls = nextActive;
      maybeAutoScroll(activeMeasure.y, activeMeasure.height);
      return;
    }

    cache.measureBoxEl.setAttribute('hidden', '');
    const activeItems = cache.notes.filter(item => posSec >= item.startSec - .005 && posSec < item.visualEndSec);
    const nextActive = new Set<SVGGElement>(activeItems.map(item => item.el));
    for (const prev of cache.activeEls) {
      if (!nextActive.has(prev)) prev.removeAttribute('data-astrune-active');
    }
    for (const curr of nextActive) {
      if (!cache.activeEls.has(curr)) curr.setAttribute('data-astrune-active', 'true');
    }
    cache.activeEls = nextActive;

    cache.halosGroup.replaceChildren();
    for (const item of activeItems) {
      const halo = document.createElementNS(SVG_NS, 'rect');
      const padX = 6, padY = 5;
      const hx = item.x - padX, hy = item.y - padY;
      const hw = Math.max(20, item.width + padX * 2), hh = Math.max(24, item.height + padY * 2);
      halo.setAttribute('class', 'astrune-note-halo');
      halo.setAttribute('x', hx.toFixed(2));
      halo.setAttribute('y', hy.toFixed(2));
      halo.setAttribute('width', hw.toFixed(2));
      halo.setAttribute('height', hh.toFixed(2));
      halo.setAttribute('rx', '8');
      halo.setAttribute('ry', '8');
      cache.halosGroup.appendChild(halo);
    }

    // Position the smooth brass cursor along the active or most recent note row on this page.
    let anchor: MeasuredNoteItem | undefined = activeItems[0];
    if (!anchor) {
      for (const item of cache.notes) {
        if (item.startSec <= posSec + .005) anchor = item;
        else break;
      }
    }
    if (anchor) {
      let cursorX = anchor.cx;
      const nextNote = cache.notes.find(item => item.startSec > anchor!.startSec + .02 && Math.abs(item.cy - anchor!.cy) < 76 && item.cx > anchor!.cx);
      if (nextNote && posSec >= anchor.startSec) {
        const ratio = Math.min(1, Math.max(0, (posSec - anchor.startSec) / Math.max(.02, nextNote.startSec - anchor.startSec)));
        cursorX = anchor.cx + ratio * (nextNote.cx - anchor.cx);
      }
      const bandTop = Math.min(...(activeItems.length ? activeItems : [anchor]).map(i => i.y)) - 10;
      const bandBottom = Math.max(...(activeItems.length ? activeItems : [anchor]).map(i => i.y + i.height)) + 10;
      placeCursor(cursorX, bandTop, bandBottom);
      maybeAutoScroll(bandTop, bandBottom - bandTop);
    } else {
      cache.cursorGroup.setAttribute('hidden', '');
    }
  }, [measureGeometryNow, timeline]);

  // Mount intact SVG into an open ShadowRoot so page strings remain 100% unmodified for downloads/printing.
  useEffect(() => {
    const host = shadowHostRef.current;
    const rawSvg = pages[index];
    pageCacheRef.current = null;
    if (!host || !rawSvg || typeof DOMParser === 'undefined') {
      setSvgFallback(true);
      return;
    }

    let resizeObserver: ResizeObserver | undefined;
    let rafHandle: number | undefined;
    try {
      const parsed = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
      if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') {
        setSvgFallback(true);
        return;
      }
      const shadow = host.shadowRoot ?? host.attachShadow({mode: 'open'});
      host.setAttribute('data-interactive', String(Boolean(transportRef.current)));

      const styleEl = document.createElement('style');
      styleEl.textContent = SHADOW_STYLE;
      const rootSvg = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
      const viewBox = parseViewBox(rootSvg);

      if (timeline.kind === 'piano') {
        rootSvg.querySelectorAll('g.measure').forEach(el => el.setAttribute('data-astrune-seekable', 'measure'));
        rootSvg.querySelectorAll('g.note').forEach(el => el.setAttribute('data-astrune-seekable', 'piano-note'));
      } else {
        const attr = timeline.kind === 'guzheng' ? 'data-performance-start-sec' : 'data-start-sec';
        rootSvg.querySelectorAll(`[${attr}]`).forEach(el => {
          if (el.getAttribute('data-muted') !== 'true') el.setAttribute('data-astrune-seekable', 'note');
        });
      }

      const overlay = document.createElementNS(SVG_NS, 'g');
      overlay.setAttribute('class', 'astrune-live-overlay');
      const measureBoxEl = document.createElementNS(SVG_NS, 'rect');
      measureBoxEl.setAttribute('class', 'astrune-measure-box');
      measureBoxEl.setAttribute('hidden', '');
      const hoverBoxEl = document.createElementNS(SVG_NS, 'rect');
      hoverBoxEl.setAttribute('class', 'astrune-hover-box');
      hoverBoxEl.setAttribute('hidden', '');
      const halosGroup = document.createElementNS(SVG_NS, 'g');
      halosGroup.setAttribute('class', 'astrune-halos');
      const cursorGroup = document.createElementNS(SVG_NS, 'g');
      cursorGroup.setAttribute('class', 'astrune-cursor');
      cursorGroup.setAttribute('hidden', '');
      const cursorGlow = document.createElementNS(SVG_NS, 'line');
      cursorGlow.setAttribute('class', 'astrune-cursor-glow');
      const cursorLine = document.createElementNS(SVG_NS, 'line');
      cursorLine.setAttribute('class', 'astrune-cursor-line');
      const cursorTopCap = document.createElementNS(SVG_NS, 'polygon');
      cursorTopCap.setAttribute('class', 'astrune-cursor-cap');
      const cursorBottomCap = document.createElementNS(SVG_NS, 'polygon');
      cursorBottomCap.setAttribute('class', 'astrune-cursor-cap');
      cursorGroup.append(cursorGlow, cursorLine, cursorTopCap, cursorBottomCap);
      overlay.append(measureBoxEl, hoverBoxEl, halosGroup, cursorGroup);
      rootSvg.appendChild(overlay);

      shadow.replaceChildren(styleEl, rootSvg);
      setSvgFallback(false);

      const cache: MountedPageCache = {
        rootSvg,
        viewBox,
        measureBoxEl,
        hoverBoxEl,
        halosGroup,
        cursorGroup,
        cursorGlow,
        cursorLine,
        cursorTopCap,
        cursorBottomCap,
        measured: false,
        notes: [],
        measures: [],
        activeEls: new Set(),
      };
      pageCacheRef.current = cache;

      const resolveHitAt = (clientX: number, clientY: number, target: EventTarget | null): {sec: number; box: ViewBoxRect} | null => {
        if (!cache.measured) measureGeometryNow();
        if (!cache.measured) return null;
        const rect = rootSvg.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const [vx, vy, vw, vh] = cache.viewBox;
        const px = vx + ((clientX - rect.left) / rect.width) * vw;
        const py = vy + ((clientY - rect.top) / rect.height) * vh;

        if (timeline.kind === 'piano') {
          const directMeasureEl = target instanceof Element ? target.closest('g.measure') : null;
          const m = (directMeasureEl ? cache.measures.find(item => item.el === directMeasureEl) : undefined)
            ?? cache.measures.find(item => px >= item.x - 6 && px <= item.x + item.width + 6 && py >= item.y - 12 && py <= item.y + item.height + 12);
          if (!m) return null;
          const directNoteEl = target instanceof Element ? target.closest('g.note') : null;
          if (directNoteEl && m.columns.length > 0) {
            const colIdx = m.columns.findIndex(col => col.notes.some(n => n.el === directNoteEl));
            if (colIdx >= 0) {
              const col = m.columns[colIdx];
              const rawRatio = Math.min(.98, Math.max(0, (col.cx - m.spanLeft) / Math.max(1, m.spanRight - m.spanLeft)));
              const snappedRatio = colIdx === 0 ? 0 : Math.min((m.beatsInMeasure - 1) / m.beatsInMeasure, Math.round(rawRatio * m.beatsInMeasure) / m.beatsInMeasure);
              const noteBox = col.notes.find(n => n.el === directNoteEl)!;
              return {sec: m.startSec + snappedRatio * (m.endSec - m.startSec), box: noteBox};
            }
          }
          return {sec: m.startSec, box: m};
        }

        const directEl = target instanceof Element ? target.closest('[data-astrune-seekable="note"]') : null;
        if (directEl) {
          const matched = cache.notes.find(item => item.el === directEl);
          if (matched) return {sec: matched.startSec, box: matched};
        }
        let best: MeasuredNoteItem | undefined;
        let bestDist = Infinity;
        for (const item of cache.notes) {
          const dx = Math.max(0, Math.max(item.x - px, px - (item.x + item.width)));
          const dy = Math.max(0, Math.max(item.y - py, py - (item.y + item.height)));
          const dist = Math.hypot(dx, dy);
          if (dist <= 22 && dist < bestDist) {
            bestDist = dist;
            best = item;
          }
        }
        return best ? {sec: best.startSec, box: best} : null;
      };

      const onClick = (event: MouseEvent) => {
        const currentTransport = transportRef.current;
        if (!currentTransport) return;
        const hit = resolveHitAt(event.clientX, event.clientY, event.target);
        if (!hit) return;
        const maxDur = currentTransport.durationSec > 0 ? currentTransport.durationSec : Infinity;
        const clamped = Math.min(maxDur, Math.max(0, hit.sec));
        currentTransport.onSeek(clamped);
      };

      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType === 'touch') return;
        if (!transportRef.current) {
          hoverBoxEl.setAttribute('hidden', '');
          rootSvg.removeAttribute('data-hover-hit');
          return;
        }
        const hit = resolveHitAt(event.clientX, event.clientY, event.target);
        if (!hit) {
          hoverBoxEl.setAttribute('hidden', '');
          rootSvg.removeAttribute('data-hover-hit');
          return;
        }
        rootSvg.setAttribute('data-hover-hit', 'true');
        const pad = 5;
        hoverBoxEl.setAttribute('x', (hit.box.x - pad).toFixed(2));
        hoverBoxEl.setAttribute('y', (hit.box.y - pad).toFixed(2));
        hoverBoxEl.setAttribute('width', Math.max(16, hit.box.width + pad * 2).toFixed(2));
        hoverBoxEl.setAttribute('height', Math.max(18, hit.box.height + pad * 2).toFixed(2));
        hoverBoxEl.removeAttribute('hidden');
      };

      const onPointerLeave = () => {
        hoverBoxEl.setAttribute('hidden', '');
        rootSvg.removeAttribute('data-hover-hit');
      };

      rootSvg.addEventListener('click', onClick);
      rootSvg.addEventListener('pointermove', onPointerMove);
      rootSvg.addEventListener('pointerleave', onPointerLeave);

      const refresh = () => {
        measureGeometryNow();
        const t = transportRef.current;
        if (t) syncVisualHighlight(t.positionSec, t.playing);
      };

      rafHandle = requestAnimationFrame(refresh);
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!cache.measured) refresh();
        });
        resizeObserver.observe(rootSvg);
      }

      return () => {
        if (rafHandle !== undefined) cancelAnimationFrame(rafHandle);
        resizeObserver?.disconnect();
        rootSvg.removeEventListener('click', onClick);
        rootSvg.removeEventListener('pointermove', onPointerMove);
        rootSvg.removeEventListener('pointerleave', onPointerLeave);
      };
    } catch {
      setSvgFallback(true);
      return;
    }
  }, [pages, index, timeline, measureGeometryNow, syncVisualHighlight]);

  // Keep interactive attribute on host in sync if transport prop attaches dynamically.
  useEffect(() => {
    shadowHostRef.current?.setAttribute('data-interactive', String(Boolean(transport)));
  }, [Boolean(transport)]);

  // Cross-page auto-turn when playing and positionSec enters another page's range.
  useEffect(() => {
    if (!transport?.playing || pages.length <= 1 || timeline.pages.length !== pages.length) return;
    if (performance.now() < manualTurnGuardUntilRef.current) return;
    const pos = transport.positionSec;
    let targetPage = -1;
    for (const p of timeline.pages) {
      if (!p.hasTimedItems) continue;
      if (pos >= p.firstStartSec - .02 && pos <= p.lastEndSec + .35) {
        targetPage = p.pageIndex;
      }
    }
    if (targetPage >= 0 && targetPage !== index) {
      turn(targetPage, false);
    }
  }, [transport?.playing, transport?.positionSec, pages.length, timeline.pages, index, turn]);

  // Live highlight + playhead cursor update on positionSec / playing change.
  useEffect(() => {
    syncVisualHighlight(transport?.positionSec ?? 0, Boolean(transport?.playing));
  }, [transport?.positionSec, transport?.playing, index, syncVisualHighlight]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!transport) return;
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.closest('button, input, select, textarea, a, summary, [contenteditable="true"]') || ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'SUMMARY'].includes(target.tagName))) {
      return;
    }
    event.preventDefault();
    transport.onTogglePlay();
  };

  const currentMeasure = useMemo(
    () => measureNumberAt(timeline.tempos, timeline.signatures, transport?.positionSec ?? 0),
    [timeline.tempos, timeline.signatures, transport?.positionSec],
  );

  const progressPct = transport && transport.durationSec > 0
    ? Math.min(100, Math.max(0, (transport.positionSec / transport.durationSec) * 100))
    : 0;
  const activeAudioMode = transport?.audioMode ?? 'synth';

  return (
    <section
      className="score-viewer category-output"
      data-has-transport={Boolean(transport)}
      aria-label={say('谱面预览', 'Score preview', 'Vista de partitura')}
      onKeyDown={handleKeyDown}
    >
      {transport ? (
        <>
          <div
            className="score-transport"
            data-playing={transport.playing}
            role="region"
            aria-label={say('星弦观测播控栏', 'Astrune score transport', 'Transporte de partitura')}
          >
            <div className="score-transport-left">
              <button
                type="button"
                className="score-transport-play"
                data-playing={transport.playing}
                aria-label={transport.playing ? say('暂停演奏', 'Pause playback', 'Pausar reproducción') : say('开始演奏', 'Start playback', 'Iniciar reproducción')}
                onClick={transport.onTogglePlay}
              >
                <span className="score-transport-halo" aria-hidden="true" />
                {transport.playing ? (
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <rect x="6.5" y="5" width="3.8" height="14" rx="1" />
                    <rect x="13.7" y="5" width="3.8" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.4v13.2c0 .7.75 1.13 1.36.77l10.6-6.6a.9.9 0 0 0 0-1.54L9.36 4.63A.88.88 0 0 0 8 5.4Z" />
                  </svg>
                )}
              </button>
              <div className="score-transport-readout">
                <span className="score-transport-measure" title={say('当前小节', 'Current measure', 'Compás actual')}>
                  M.{String(currentMeasure).padStart(2, '0')}
                </span>
                <output className="score-transport-clock" aria-live="off">
                  <b>{formatScoreClock(transport.positionSec)}</b>
                  <span>/ {formatScoreClock(transport.durationSec)}</span>
                </output>
              </div>
            </div>

            <div className="score-transport-center">
              <input
                type="range"
                className="score-transport-rail"
                aria-label={say('乐谱播放进度', 'Score playback progress', 'Progreso de partitura')}
                min={0}
                max={Math.max(.01, transport.durationSec)}
                step={.01}
                value={Math.min(Math.max(.01, transport.durationSec), Math.max(0, transport.positionSec))}
                style={{'--played': `${progressPct.toFixed(2)}%`} as CSSProperties}
                onChange={e => transport.onSeek(Number(e.target.value))}
              />
            </div>

            <div className="score-transport-right">
              <div className="score-rate-group" role="group" aria-label={say('播放倍速', 'Playback speed', 'Velocidad')}>
                {RATE_OPTIONS.map(rate => {
                  const active = Math.abs(transport.playbackRate - rate) < .01;
                  return (
                    <button
                      key={rate}
                      type="button"
                      className="score-rate-pill"
                      aria-pressed={active}
                      onClick={() => transport.onRateChange(rate)}
                    >
                      {rate}×
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="score-metronome-toggle"
                aria-pressed={transport.metronome}
                title={say('节拍器脉冲', 'Metronome pulse', 'Metrónomo')}
                onClick={transport.onToggleMetronome}
              >
                <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 17h8L11.8 3.5H8.2L6 17Z" />
                  <path d="M10 13.5 14.6 6.2" />
                  <circle cx="10" cy="13.5" r="1" fill="currentColor" />
                </svg>
                <span>{say('节拍', 'Pulse', 'Pulso')}</span>
              </button>

              {transport.hasSourceAudio && (
                <div className="score-ab-switch" role="group" aria-label={say('音源切换', 'Audio source mode', 'Modo de audio')}>
                  <button
                    type="button"
                    className="score-ab-option"
                    aria-pressed={activeAudioMode === 'synth'}
                    onClick={() => transport.onAudioModeChange?.('synth')}
                  >
                    {say('模拟音色', 'Synth', 'Síntesis')}
                  </button>
                  <button
                    type="button"
                    className="score-ab-option"
                    aria-pressed={activeAudioMode === 'source'}
                    onClick={() => transport.onAudioModeChange?.('source')}
                  >
                    {say('原曲对照', 'Original', 'Original')}
                  </button>
                </div>
              )}

              <div className="score-transport-folio">
                <span className="score-transport-page" aria-label={say('当前页码', 'Current page', 'Página actual')}>
                  <b>{String(index + 1).padStart(2, '0')}</b>/{String(pages.length).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  className="score-transport-zoom"
                  aria-pressed={zoom}
                  onClick={() => setZoom(value => !value)}
                >
                  <span>{zoom ? say('适页', 'Fit', 'Ajustar') : say('放大', 'Zoom', 'Ampliar')}</span>
                  <b aria-hidden="true">{zoom ? '−' : '+'}</b>
                </button>
              </div>
            </div>
          </div>

          <div className="score-viewer-tools is-compact">
            <span className="score-folio">
              <i aria-hidden="true" /> {say('谱面', 'Score', 'Partitura')}{' '}
              <b>{String(index + 1).padStart(2, '0')}</b>
              <span>/ {String(pages.length).padStart(2, '0')}</span>
            </span>
            <span className="score-seek-hint">
              {say(
                '点击谱面任意音符或小节可直接定位试听 · 空格键播放/暂停',
                'Click any note or bar to seek · Space to play/pause',
                'Haz clic en una nota o compás para saltar · Espacio reproduce/pausa',
              )}
            </span>
          </div>
        </>
      ) : (
        <header className="score-viewer-tools">
          <span className="score-folio">
            <i aria-hidden="true" /> {say('谱面', 'Score', 'Partitura')}{' '}
            <b>{String(index + 1).padStart(2, '0')}</b>
            <span>/ {String(pages.length).padStart(2, '0')}</span>
          </span>
          <button type="button" className="score-zoom" aria-pressed={zoom} onClick={() => setZoom(value => !value)}>
            {zoom ? say('适合页面', 'Fit page', 'Ajustar página') : say('放大读谱', 'Enlarge score', 'Ampliar partitura')}
            <span aria-hidden="true">{zoom ? '−' : '+'}</span>
          </button>
        </header>
      )}

      <div
        className="score-viewer-viewport"
        ref={viewportRef}
        data-zoom={zoom}
        tabIndex={0}
        role="region"
        aria-label={say('谱纸，可滚动阅读', 'Score sheet; scroll to read', 'Partitura; desplázate para leer')}
      >
        <figure className="category-score-page" key={index} data-direction={direction}>
          <div className="score-live-host" ref={shadowHostRef} hidden={svgFallback} />
          {svgFallback && <img alt={`${title} ${index + 1}`} src={fallbackImgSrc} />}
        </figure>
      </div>

      <footer className="category-page-controls">
        <button
          type="button"
          aria-label={say('上一页谱面', 'Previous score page', 'Página anterior')}
          disabled={index === 0}
          onClick={() => turn(index - 1, true)}
        >
          <CategoryIcon kind="back" />
        </button>
        <span role="status" aria-live="polite">
          {index + 1} / {pages.length}
        </span>
        <button
          type="button"
          aria-label={say('下一页谱面', 'Next score page', 'Página siguiente')}
          disabled={index >= pages.length - 1}
          onClick={() => turn(index + 1, true)}
        >
          <CategoryIcon kind="next" />
        </button>
      </footer>
    </section>
  );
}
