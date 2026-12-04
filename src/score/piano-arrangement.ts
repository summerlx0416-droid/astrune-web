import { parseNoteDocument, secondsToBeat, beatToSeconds } from './notes';
import {
  arrangementAssert, object, exactKeys, finite, text, stableId, array, unique,
  generatedNoteId, derivedNoteDocument,
} from './arrangement-common';
import type { NoteDocument, PerformanceNote, NoteVoice, PedalEvent } from './types';
import type {
  PianoArrangementRequest, PianoHarmony, HandLimits, ArrangementContext,
  ArrangementPreview, ArrangementConflict, ArrangementNoteMap, NoteChange,
} from './arrangement-types';

/** Rules-only preview. Root binds the explicitly approved corrected source revision.
 * This module never selects a source branch, renders audio/notation, or proves
 * human playability. The immutable parent owns qualified local-adoption history.
 */
const NOTE_LIMIT = 50000;
const CONFLICT_LIMIT = 512;
const noteEnd = (note: PerformanceNote) => note.startSec + note.durationSec;
const physicalPitch = (note: PerformanceNote) => note.pitch + note.pitchCents / 100;
// Stable IDs are ASCII; lexical comparison must not depend on the host locale.
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byNote = (a: PerformanceNote, b: PerformanceNote) =>
  a.startSec - b.startSec || a.pitch - b.pitch || compareId(a.id, b.id);

function choice<T extends string>(value: unknown, choices: readonly T[], path: string): T {
  arrangementAssert(typeof value === 'string' && choices.includes(value as T),
    path + '不是支持的选项');
  return value as T;
}

function parseHand(value: unknown, path: string): HandLimits {
  const hand = object(value, path);
  exactKeys(hand, ['minPitch', 'maxPitch', 'maxSpanSemitones', 'maxJumpSemitones',
    'minJumpSec', 'maxOnsetsPerSecond', 'maxHeldKeys'], [], path);
  const minPitch = finite(hand.minPitch, 0, 127, path + '.minPitch', true);
  const maxPitch = finite(hand.maxPitch, 0, 127, path + '.maxPitch', true);
  arrangementAssert(minPitch <= maxPitch, path + '的音域上下界颠倒');
  return {
    minPitch, maxPitch,
    maxSpanSemitones: finite(hand.maxSpanSemitones, 0, 127, path + '.maxSpanSemitones'),
    maxJumpSemitones: finite(hand.maxJumpSemitones, 0, 127, path + '.maxJumpSemitones'),
    minJumpSec: finite(hand.minJumpSec, 0, 600, path + '.minJumpSec'),
    maxOnsetsPerSecond: finite(hand.maxOnsetsPerSecond, 1, NOTE_LIMIT, path + '.maxOnsetsPerSecond', true),
    maxHeldKeys: finite(hand.maxHeldKeys, 1, 128, path + '.maxHeldKeys', true),
  };
}

function parseRange(value: unknown, path: string) {
  const range = object(value, path);
  exactKeys(range, ['startSec', 'endSec'], [], path);
  const startSec = finite(range.startSec, 0, 600, path + '.startSec');
  const endSec = finite(range.endSec, 0, 600, path + '.endSec');
  arrangementAssert(endSec > startSec, path + '的结束必须晚于开始');
  return { startSec, endSec };
}

export function parsePianoArrangementRequest(value: unknown): PianoArrangementRequest {
  const request = object(value, 'piano');
  exactKeys(request, ['kind', 'mode', 'melodyVoiceIds', 'harmonyBasis', 'harmony',
    'leftPattern', 'simplifyRange', 'right', 'left', 'allowHandCrossing', 'pedalPolicy'], [], 'piano');
  arrangementAssert(request.kind === 'piano', 'kind必须是piano');
  const melodyVoiceIds = array(request.melodyVoiceIds, 'melodyVoiceIds', 16, 1)
    .map((id, index) => stableId(id, 'melodyVoiceIds[' + index + ']'));
  unique(melodyVoiceIds, 'melodyVoiceIds');
  const basis = object(request.harmonyBasis, 'harmonyBasis');
  exactKeys(basis, ['kind', 'note'], [], 'harmonyBasis');
  arrangementAssert(basis.kind === 'user-input', '和声只能来自明确的用户输入');
  const harmony = array(request.harmony, 'harmony', 256).map((value, index): PianoHarmony => {
    const path = 'harmony[' + index + ']';
    const segment = object(value, path);
    exactKeys(segment, ['id', 'startSec', 'endSec', 'bassPitch', 'pitches'], [], path);
    const startSec = finite(segment.startSec, 0, 600, path + '.startSec');
    const endSec = finite(segment.endSec, 0, 600, path + '.endSec');
    arrangementAssert(endSec - startSec >= 0.001, path + '至少需要0.001秒');
    const pitches = array(segment.pitches, path + '.pitches', 16, 1)
      .map((pitch, j) => finite(pitch, 0, 127, path + '.pitches[' + j + ']', true));
    unique(pitches.map(String), path + '.pitches');
    return {
      id: stableId(segment.id, path + '.id'), startSec, endSec,
      bassPitch: finite(segment.bassPitch, 0, 127, path + '.bassPitch', true), pitches,
    };
  });
  unique(harmony.map(segment => segment.id), 'harmony.id');
  arrangementAssert(typeof request.allowHandCrossing === 'boolean', 'allowHandCrossing必须明确');
  return {
    kind: 'piano',
    mode: choice(request.mode, ['melody-simple', 'basic-solo'], 'mode'),
    melodyVoiceIds,
    harmonyBasis: { kind: 'user-input', note: text(basis.note, 'harmonyBasis.note', 2000) },
    harmony,
    leftPattern: choice(request.leftPattern, ['sparse', 'regular'], 'leftPattern'),
    simplifyRange: request.simplifyRange === null ? null : parseRange(request.simplifyRange, 'simplifyRange'),
    right: parseHand(request.right, 'right'), left: parseHand(request.left, 'left'),
    allowHandCrossing: request.allowHandCrossing,
    pedalPolicy: choice(request.pedalPolicy, ['preserve-melody', 'omit'], 'pedalPolicy'),
  };
}

class Conflicts {
  readonly items: ArrangementConflict[] = [];
  private overflow = false;
  add(code: string, noteIds: string[], startSec: number, endSec: number,
    message: string, suggestions: string[], severity: 'error' | 'review' = 'error') {
    if (this.items.length < CONFLICT_LIMIT) {
      this.items.push({ code, severity, noteIds: [...new Set(noteIds)], startSec,
        endSec: Math.max(startSec, endSec), message, suggestions });
    } else if (!this.overflow) {
      this.overflow = true;
      this.items.push({
        code: 'PIANO_ANALYSIS_LIMIT', severity: 'error', noteIds: [],
        startSec, endSec: Math.max(startSec, endSec),
        message: '冲突超过512项；其余冲突未逐项列出，本次结果不能采用。',
        suggestions: ['先修正已列出的冲突，再分段检查。'],
      });
    }
  }
  get hasError() { return this.items.some(conflict => conflict.severity === 'error'); }
}

function pedalForMelody(source: NoteDocument, selected: Set<string>, rightVoiceId: string,
  policy: PianoArrangementRequest['pedalPolicy'], changes: NoteChange[], conflicts: Conflicts): PedalEvent[] {
  const result: PedalEvent[] = [];
  const streams = new Map<number, Set<string>>();
  const simultaneous = new Map<string, PedalEvent>();
  for (const event of source.pedal) {
    if (policy === 'omit' || !selected.has(event.voiceId)) {
      changes.push({ kind: 'pedal_omitted', sourceNoteId: null, outputNoteId: null,
        reason: '踏板事件' + event.id + '已明确省略：'
          + (policy === 'omit' ? '请求选择忽略踏板。' : '其声部未被选为旋律。') });
      continue;
    }
    const controller = event.controller ?? 64;
    const voices = streams.get(controller) ?? new Set<string>();
    voices.add(event.voiceId);
    streams.set(controller, voices);
    const eventKey = event.voiceId + ':' + controller + ':' + event.timeSec;
    const previous = simultaneous.get(eventKey);
    if (previous && previous.value !== event.value) {
      conflicts.add('PIANO_PEDAL_EVENT_CONFLICT', [], event.timeSec, event.timeSec,
        '踏板事件' + previous.id + '与' + event.id + '在同一时间给出不同值。',
        ['在校订源中明确保留哪一个踏板值，或明确选择忽略踏板。']);
    }
    simultaneous.set(eventKey, event);
    result.push({ ...event, voiceId: rightVoiceId });
    changes.push({ kind: 'voice', sourceNoteId: null, outputNoteId: null,
      reason: '踏板事件' + event.id + '随明确旋律映射至右手；原控制号、时间和值保持。',
      before: { voiceId: event.voiceId }, after: { voiceId: rightVoiceId } });
  }
  for (const [controller, voices] of streams) {
    if (voices.size > 1) conflicts.add('PIANO_PEDAL_STREAM_CONFLICT', [], 0, source.durationSec,
      '多个旋律声部各有控制号' + controller + '的独立踏板流，不能静默合并到右手。',
      ['选择具有单一踏板流的旋律声部，或在校订源中明确解决后再编配。',
        '也可明确选择忽略踏板。']);
  }
  return result.sort((a, b) => a.timeSec - b.timeSec || compareId(a.id, b.id));
}

/** Fold only the explicitly provided chord pitch classes into a closed octave.
 * Choose a whole-octave placement near the explicit bass, preferring the requested
 * left range. No chord/key recognition and no right-hand transposition occurs.
 * Octave-doubled equal classes remain duplicates for held-key conflict checking.
 */
function closedVoicing(harmony: PianoHarmony, limits: HandLimits): number[] {
  const pitches = [...harmony.pitches].sort((a, b) => a - b);
  const base = pitches[0];
  const folded = pitches.map(pitch => base + ((pitch - base) % 12 + 12) % 12)
    .sort((a, b) => a - b);
  const choices: { pitches: number[]; fits: boolean; distance: number }[] = [];
  for (let octave = -12; octave <= 12; octave++) {
    const voiced = folded.map(pitch => pitch + octave * 12);
    if (voiced[0] < 0 || voiced[voiced.length - 1] > 127) continue;
    choices.push({
      pitches: voiced,
      fits: voiced[0] >= limits.minPitch && voiced[voiced.length - 1] <= limits.maxPitch,
      distance: Math.abs((voiced[0] + voiced[voiced.length - 1]) / 2 - (harmony.bassPitch + 4)),
    });
  }
  choices.sort((a, b) => Number(b.fits) - Number(a.fits) || a.distance - b.distance
    || a.pitches[0] - b.pitches[0]);
  return choices[0].pitches;
}

function generateLeft(source: NoteDocument, request: PianoArrangementRequest, harmonies: PianoHarmony[],
  leftVoiceId: string, rightCount: number, mappings: ArrangementNoteMap[],
  changes: NoteChange[], conflicts: Conflicts): PerformanceNote[] {
  const notes: PerformanceNote[] = [];
  const range = request.simplifyRange;
  let simplified = 0;
  outer: for (const harmony of harmonies) {
    const startBeat = secondsToBeat(source.tempoMap, harmony.startSec);
    const chord = closedVoicing(harmony, request.left);
    for (let position = 0; position <= 3006; position++) {
      const start = position === 0 ? harmony.startSec : beatToSeconds(source.tempoMap, startBeat + position);
      if (start >= harmony.endSec) break;
      const next = Math.min(harmony.endSec, beatToSeconds(source.tempoMap, startBeat + position + 1));
      const window = next - start;
      if (window < 0.001) {
        conflicts.add('PIANO_LH_SHORT_EVENT', [], start, next,
          '和声' + harmony.id + '尾部不足0.001秒，未生成该左手事件。',
          ['调整该和声段边界，使末尾事件具有明确时长。'], 'review');
        break;
      }
      const durationSec = Math.min(window, Math.max(0.001, window * 0.8));
      const role = position % 2 === 0 ? 'bass' as const : 'accompaniment' as const;
      const pitches = role === 'bass' ? [harmony.bassPitch] : chord;
      for (let tone = 0; tone < pitches.length; tone++) {
        const note: PerformanceNote = {
          id: generatedNoteId(source.id, 'piano-left', harmony.id, position, start, role, tone, pitches[tone]),
          pitch: pitches[tone], pitchCents: 0, startSec: start, durationSec,
          velocity: role === 'bass' ? 0.68 : 0.52, voiceId: leftVoiceId, sourceNoteIds: [],
        };
        const fullyInside = !range || (note.startSec >= range.startSec && noteEnd(note) <= range.endSec);
        const keepSparse = role === 'bass' && position % 4 === 0;
        if (request.leftPattern === 'sparse' && fullyInside && !keepSparse) {
          simplified++;
          changes.push({ kind: 'simplify', sourceNoteId: null, outputNoteId: null,
            reason: '明确简化左手，省略和声' + harmony.id + '的事件' + note.id + '；右手不变。',
            before: { pitch: note.pitch, startSec: note.startSec, durationSec: note.durationSec, voiceId: leftVoiceId } });
          continue;
        }
        if (notes.length + rightCount >= NOTE_LIMIT) {
          conflicts.add('PIANO_NOTE_LIMIT', [], start, noteEnd(note),
            '编配结果将超过50000个音符，已停止生成，本次结果不能采用。',
            ['缩短和声范围、减少和声音数或明确选择更稀疏的左手。']);
          break outer;
        }
        notes.push(note);
        mappings.push({ outputNoteId: note.id, sourceNoteIds: [], role, harmonyId: harmony.id });
        changes.push({ kind: 'generate', sourceNoteId: null, outputNoteId: note.id,
          reason: '依据用户和声' + harmony.id + (role === 'bass' ? '生成明确低音。' : '生成闭合和声音型。'),
          after: { pitch: note.pitch, startSec: note.startSec, durationSec: note.durationSec, voiceId: leftVoiceId } });
      }
    }
  }
  if (request.leftPattern === 'sparse' && !simplified) {
    conflicts.add('PIANO_SIMPLIFY_NO_EFFECT', [], range?.startSec ?? 0,
      range?.endSec ?? source.durationSec,
      '本次范围内没有可省略的左手事件，稀疏选项未实际降低音符密度或跨度。',
      ['扩大明确的左手简化范围或调整和声段；范围外及跨界音符仍保持。'], 'review');
  }
  return notes.sort(byNote);
}

type Position = { low: number; high: number; time: number };
type HandState = {
  side: 'RH' | 'LH'; limits: HandLimits;
  active: Map<string, PerformanceNote>; buckets: Map<number, Set<string>>;
  attack: Position | null; released: Position | null;
  history: PerformanceNote[]; head: number;
};
function handState(side: 'RH' | 'LH', limits: HandLimits): HandState {
  return { side, limits, active: new Map(), buckets: new Map(),
    attack: null, released: null, history: [], head: 0 };
}
function bounds(state: HandState) {
  let low = 128, high = -1, lowId = '', highId = '';
  for (let pitch = 0; pitch < 128; pitch++) {
    const ids = state.buckets.get(pitch);
    if (!ids?.size) continue;
    const id = ids.values().next().value as string;
    if (pitch < low) { low = pitch; lowId = id; }
    if (pitch > high) { high = pitch; highId = id; }
  }
  return { low, high, lowId, highId };
}
function witnesses(state: HandState, limit: number): string[] {
  const ids: string[] = [];
  for (let pitch = 0; pitch < 128 && ids.length < limit; pitch++) {
    const bucket = state.buckets.get(pitch);
    if (bucket?.size) ids.push(bucket.values().next().value as string);
  }
  return ids;
}

function pitchBounds(notes: readonly PerformanceNote[]) {
  let low = 128, high = -1;
  for (const note of notes) { low = Math.min(low, physicalPitch(note)); high = Math.max(high, physicalPitch(note)); }
  return { low, high };
}

function beginBatch(state: HandState, notes: PerformanceNote[], time: number, conflicts: Conflicts) {
  if (!notes.length) return;
  const sideName = state.side === 'RH' ? '右手' : '左手';
  const playable: PerformanceNote[] = [];
  for (const note of notes) {
    const key = physicalPitch(note);
    if (key < state.limits.minPitch || key > state.limits.maxPitch) {
      conflicts.add('PIANO_' + state.side + '_RANGE', [note.id], time, noteEnd(note),
        sideName + '音符超出请求指定音域。',
        ['调整手部音域或明确修改校订源/和声，不能靠标注左右手消除越界。']);
    }
    if (note.pitchCents !== 0 && note.pitchCents !== 100 && note.pitchCents !== -100) {
      conflicts.add('PIANO_MICROTONAL', [note.id], time, noteEnd(note),
        '旋律的实际音高不在钢琴半音键位上，不能原样演奏。',
        ['明确选用支持该音高的乐器，或先人工校订音高；本算法不会改变旋律。']);
    } else if (key >= 0 && key <= 127) playable.push(note);
  }
  // Unsupported keys remain in the attempted output and conflicts, never rounded.
  if (!playable.length) return;
  const { low, high } = pitchBounds(playable);
  const previous = state.active.size ? state.attack : state.released ?? state.attack;
  if (previous) {
    const jump = Math.max(Math.abs(low - previous.low), Math.abs(high - previous.high));
    const gap = time - previous.time;
    if (jump > state.limits.maxJumpSemitones && gap < state.limits.minJumpSec) {
      conflicts.add('PIANO_' + state.side + '_JUMP_TIME', [playable[0].id], time, noteEnd(playable[0]),
        sideName + '需跳跃' + jump + '个半音，但可用移动时间只有' + gap + '秒。',
        ['增加前一按键释放后的休息时间，或调整明确的声部/和声；不自动挪动旋律。']);
    }
  }
  for (const note of playable) {
    const key = physicalPitch(note);
    const bucket = state.buckets.get(key) ?? new Set<string>();
    if (bucket.size) {
      const heldId = bucket.values().next().value as string;
      const held = state.active.get(heldId)!;
      conflicts.add('PIANO_' + state.side + '_HELD_KEY_OVERLAP', [heldId, note.id], time,
        Math.min(noteEnd(held), noteEnd(note)), sideName + '同一琴键仍被按住时又要求重新起音。',
        ['修正重叠时值或重复音；不静默合并音符。']);
    }
    bucket.add(note.id);
    state.buckets.set(key, bucket);
    state.active.set(note.id, note);
    state.history.push(note);
  }
  const current = bounds(state);
  if (current.high - current.low > state.limits.maxSpanSemitones) {
    conflicts.add('PIANO_' + state.side + '_SPAN', [current.lowId, current.highId], time,
      Math.min(noteEnd(state.active.get(current.lowId)!), noteEnd(state.active.get(current.highId)!)),
      sideName + '包含持续按键后的跨度超过指定上限。',
      ['减少同时保留的音，或调整左手和声/明确校订源；稀疏标签本身不能证明跨度合格。']);
  }
  if (state.buckets.size > state.limits.maxHeldKeys) {
    conflicts.add('PIANO_' + state.side + '_HELD_KEYS',
      witnesses(state, state.limits.maxHeldKeys + 1), time, time,
      sideName + '同时持续按下的琴键数为' + state.buckets.size + '，超过指定上限。',
      ['减少重叠长音或和声音数；不要只比较同一时刻的新起音。']);
  }
  while (state.head < state.history.length && time - state.history[state.head].startSec >= 1) state.head++;
  const onsets = state.history.length - state.head;
  if (onsets > state.limits.maxOnsetsPerSecond) {
    conflicts.add('PIANO_' + state.side + '_DENSITY',
      [state.history[state.head].id, playable[playable.length - 1].id],
      state.history[state.head].startSec, time,
      sideName + '一秒滚动窗口内有' + onsets + '个音符起音，超过指定上限。',
      ['降低左手起音密度，或先明确修改过密旋律；和弦内每个音都计入起音数。']);
  }
  state.attack = { low, high, time };
}

function checkHands(right: PerformanceNote[], left: PerformanceNote[], request: PianoArrangementRequest,
  conflicts: Conflicts) {
  const states = [handState('RH', request.right), handState('LH', request.left)];
  const events: { time: number; ending: boolean; hand: number; note: PerformanceNote }[] = [];
  [right, left].forEach((notes, hand) => {
    for (const note of notes) {
      // Preserve muted source records, but do not treat them as pressed keys.
      if (note.velocity === 0) continue;
      events.push({ time: note.startSec, ending: false, hand, note });
      events.push({ time: noteEnd(note), ending: true, hand, note });
    }
  });
  events.sort((a, b) => a.time - b.time || Number(b.ending) - Number(a.ending)
    || a.hand - b.hand || compareId(a.note.id, b.note.id));
  for (let index = 0; index < events.length;) {
    const time = events[index].time;
    let end = index + 1;
    while (end < events.length && events[end].time === time) end++;
    const ended: PerformanceNote[][] = [[], []];
    const starting: PerformanceNote[][] = [[], []];
    for (let i = index; i < end; i++) {
      const event = events[i];
      const state = states[event.hand];
      if (!event.ending) { starting[event.hand].push(event.note); continue; }
      if (!state.active.has(event.note.id)) continue;
      state.active.delete(event.note.id);
      const key = physicalPitch(event.note);
      const bucket = state.buckets.get(key)!;
      bucket.delete(event.note.id);
      if (!bucket.size) state.buckets.delete(key);
      ended[event.hand].push(event.note);
    }
    for (let hand = 0; hand < 2; hand++) {
      const state = states[hand];
      if (!state.active.size && ended[hand].length) {
        state.released = { time, ...pitchBounds(ended[hand]) };
      }
      beginBatch(state, starting[hand], time, conflicts);
    }
    const rh = bounds(states[0]), lh = bounds(states[1]);
    if (states[0].active.size && states[1].active.size) {
      if (!request.allowHandCrossing && lh.high > rh.low) {
        conflicts.add('PIANO_HAND_CROSSING', [lh.highId, rh.lowId], time,
          Math.min(noteEnd(states[1].active.get(lh.highId)!), noteEnd(states[0].active.get(rh.lowId)!)),
          '左手持续音高于右手持续音，发生未批准的手交叉。',
          ['调整左手和声音域，或明确批准手交叉；不得自动改动旋律。']);
      }
      for (let pitch = 0; pitch < 128; pitch++) {
        const rightIds = states[0].buckets.get(pitch), leftIds = states[1].buckets.get(pitch);
        if (rightIds?.size && leftIds?.size) {
          const rightId = rightIds.values().next().value as string;
          const leftId = leftIds.values().next().value as string;
          conflicts.add('PIANO_BOTH_HANDS_SAME_KEY', [rightId, leftId], time,
            Math.min(noteEnd(states[0].active.get(rightId)!), noteEnd(states[1].active.get(leftId)!)),
            '左右手在重叠时间要求按住同一琴键，不能视作两个独立按键。',
            ['明确移除重复的左手事件；允许手交叉也不会解除同键冲突。']);
        }
      }
    }
    index = end;
  }
}

export function arrangePianoNotes(input: unknown, rawRequest: PianoArrangementRequest,
  context: ArrangementContext): ArrangementPreview {
  const request = parsePianoArrangementRequest(rawRequest);
  const contextValue = object(context, 'context');
  exactKeys(contextValue, ['documentId', 'sourceRevisionId'], [], 'context');
  const boundContext: ArrangementContext = {
    documentId: stableId(contextValue.documentId, 'context.documentId'),
    sourceRevisionId: stableId(contextValue.sourceRevisionId, 'context.sourceRevisionId'),
  };
  const conflicts = new Conflicts();
  const mappings: ArrangementNoteMap[] = [];
  const changes: NoteChange[] = [];
  let source: NoteDocument;
  try { source = parseNoteDocument(input); }
  catch (error) {
    conflicts.add('PIANO_SOURCE_INVALID', [], 0, 0,
      '音符来源无效：' + (error instanceof Error ? error.message : String(error)),
      ['先修正来源文档，再请求编配。']);
    return { document: null, mappings, changes, conflicts: conflicts.items };
  }
  if (source.stage === 'raw') conflicts.add('PIANO_SOURCE_UNCONFIRMED', [], 0, source.durationSec,
    '原始输出不能直接作为已校订钢琴来源。', ['请先创建并确认校订来源。']);
  const selected = new Set(request.melodyVoiceIds);
  const existingVoices = new Set(source.voices.map(voice => voice.id));
  const missing = request.melodyVoiceIds.filter(id => !existingVoices.has(id));
  if (missing.length) conflicts.add('PIANO_MELODY_VOICE_MISSING', [], 0, source.durationSec,
    '指定旋律声部不存在：' + missing.join('、'), ['重新明确选择当前校订源中的旋律声部。']);
  const rightVoiceId = generatedNoteId(source.id, 'piano-hand', 'right');
  const leftVoiceId = request.mode === 'basic-solo' ? generatedNoteId(source.id, 'piano-hand', 'left') : null;
  const right: PerformanceNote[] = [];
  for (const note of source.notes) {
    if (!selected.has(note.voiceId)) {
      changes.push({ kind: 'omit', sourceNoteId: note.id, outputNoteId: null,
        reason: '此声部未被明确选为旋律；其原始内容仍留在不可变来源。' });
      continue;
    }
    right.push({ ...structuredClone(note), voiceId: rightVoiceId });
    mappings.push({ outputNoteId: note.id, sourceNoteIds: [note.id], role: 'melody', harmonyId: null });
    changes.push({ kind: 'voice', sourceNoteId: note.id, outputNoteId: note.id,
      reason: '明确旋律归右手，音高、起止、力度和原音符ID保持。',
      before: { voiceId: note.voiceId }, after: { voiceId: rightVoiceId } });
  }
  const hasAudibleMelody = right.some(note => note.velocity > 0);
  if (!hasAudibleMelody) conflicts.add('PIANO_MELODY_EMPTY', [], 0, source.durationSec,
    '指定声部没有可发声的旋律音符，无法生成有效旋律。',
    ['选择包含非零力度的已校订旋律声部，或先明确校订源中的力度；本算法不会推断旋律。']);
  const pedal = pedalForMelody(source, selected, rightVoiceId, request.pedalPolicy, changes, conflicts);
  const harmonies = [...request.harmony].sort((a, b) => a.startSec - b.startSec || compareId(a.id, b.id));
  let validGeneration = source.stage !== 'raw' && !missing.length && hasAudibleMelody;
  if (request.simplifyRange && request.simplifyRange.endSec > source.durationSec) {
    validGeneration = false;
    conflicts.add('PIANO_SIMPLIFY_RANGE', [], request.simplifyRange.startSec, request.simplifyRange.endSec,
      '左手简化范围超出来源文档。', ['重新选择文档内的简化范围。']);
  }
  if (request.mode === 'basic-solo') {
    if (!harmonies.length) {
      validGeneration = false;
      conflicts.add('PIANO_HARMONY_REQUIRED', [], 0, source.durationSec,
        '基础独奏需要用户明确提供和声段，本算法不推断原曲和弦。',
        ['填写和声段的起止、低音和和声音高，或选择仅旋律。']);
    }
    if (!source.tempoMap.length) {
      validGeneration = false;
      conflicts.add('PIANO_TEMPO_UNCONFIRMED', [], 0, source.durationSec,
        '尚无已确认速度，不能生成有节拍依据的左手。',
        ['先在校订源确认速度图。']);
    }
    let previous: PianoHarmony | null = null;
    for (let i = 0; i < harmonies.length; i++) {
      const harmony = harmonies[i];
      if (harmony.endSec > source.durationSec) {
        validGeneration = false;
        conflicts.add('PIANO_HARMONY_RANGE', [], harmony.startSec, harmony.endSec,
          '和声' + harmony.id + '超出来源文档。', ['调整明确输入的和声段边界。']);
      }
      if (previous && previous.endSec > harmony.startSec) {
        validGeneration = false;
        conflicts.add('PIANO_HARMONY_OVERLAP', [], harmony.startSec,
          Math.min(harmony.endSec, previous.endSec),
          '和声' + previous.id + '与' + harmony.id + '重叠，不能静默选取或合并。',
          ['拆成互不重叠的明确和声段。']);
      }
      if (!previous || harmony.endSec > previous.endSec) previous = harmony;
    }
  } else if (request.simplifyRange) {
    conflicts.add('PIANO_SIMPLIFY_UNUSED', [], request.simplifyRange.startSec, request.simplifyRange.endSec,
      '仅旋律模式不生成左手，指定简化范围没有改变旋律。',
      ['若需要左手，请选择基础独奏并明确提供和声。'], 'review');
  }
  const left = request.mode === 'basic-solo' && validGeneration
    ? generateLeft(source, request, harmonies, leftVoiceId!, right.length, mappings, changes, conflicts) : [];
  // Preserve selected source notes' relative order; the analysis sorts its own events.
  const notes = [...right, ...left];
  const ids = new Set<string>();
  let idCollision = false;
  for (const note of notes) {
    if (ids.has(note.id)) {
      idCollision = true;
      conflicts.add('PIANO_ID_COLLISION', [note.id], note.startSec, noteEnd(note),
        '来源与生成音符出现ID冲突，结果不能采用。', ['使用未冲突的明确来源或和声ID。']);
    }
    ids.add(note.id);
  }
  // Display limits must never decide whether the sweep's identity invariant holds.
  if (!idCollision) checkHands(right, left, request, conflicts);
  const voices: NoteVoice[] = [{ id: rightVoiceId, name: '右手旋律', channel: 0, program: 0 }];
  if (leftVoiceId) voices.push({ id: leftVoiceId, name: '左手伴奏', channel: 1, program: 0 });
  let document: NoteDocument | null = null;
  if (!conflicts.hasError) {
    try { document = derivedNoteDocument(source, { notes, voices, pedal }, boundContext); }
    catch (error) {
      conflicts.add('PIANO_DERIVATION_INVALID', [], 0, source.durationSec,
        '结果文档校验失败：' + (error instanceof Error ? error.message : String(error)),
        ['核对来源和派生版本绑定后重新准备。']);
    }
  }
  return { document, mappings, changes, conflicts: conflicts.items,
    pianoHands: { rightVoiceId, leftVoiceId } };
}

/** Assess the edited performance as it stands, without arranging or changing it.
 * The fixed request supplies rules; its original T3 melody IDs do not select
 * current notes. Root owns draft retention and the mandatory before/after review.
 */
export function assessPianoPerformance(input: unknown, rawRequest: PianoArrangementRequest,
  hands: { rightVoiceId: string; leftVoiceId: string | null }): ArrangementConflict[] {
  const conflicts = new Conflicts();
  let request: PianoArrangementRequest;
  try { request = parsePianoArrangementRequest(rawRequest); }
  catch (error) {
    conflicts.add('PIANO_ASSESSMENT_REQUEST_INVALID', [], 0, 0,
      '固定钢琴规则无效，未能评估：' + (error instanceof Error ? error.message : String(error)),
      ['修正固定请求中的明确规则后重新评估；不要把无法分析视为通过。']);
    return conflicts.items;
  }
  let document: NoteDocument;
  try { document = parseNoteDocument(input); }
  catch (error) {
    conflicts.add('PIANO_SOURCE_INVALID', [], 0, 0,
      '当前音符文档无效，未能评估：' + (error instanceof Error ? error.message : String(error)),
      ['修正当前草稿文档结构后重新评估；评估不会代为修改草稿。']);
    return conflicts.items;
  }
  let bound: { rightVoiceId: string; leftVoiceId: string | null };
  try {
    const value = object(hands, 'hands');
    exactKeys(value, ['rightVoiceId', 'leftVoiceId'], [], 'hands');
    const rightVoiceId = stableId(value.rightVoiceId, 'hands.rightVoiceId');
    const leftVoiceId = value.leftVoiceId === null ? null : stableId(value.leftVoiceId, 'hands.leftVoiceId');
    arrangementAssert(rightVoiceId !== leftVoiceId, '左右手必须绑定不同声部');
    bound = { rightVoiceId, leftVoiceId };
  } catch (error) {
    conflicts.add('PIANO_HANDS_INVALID', [], 0, document.durationSec,
      '当前左右手绑定无效，未能评估：' + (error instanceof Error ? error.message : String(error)),
      ['明确填写不同的当前右手与左手声部ID；无左手时显式填写null，并移除未知字段。']);
    return conflicts.items;
  }
  const voiceIds = new Set(document.voices.map(voice => voice.id));
  const selected = new Set([bound.rightVoiceId, ...(bound.leftVoiceId === null ? [] : [bound.leftVoiceId])]);
  const missing = [...selected].filter(id => !voiceIds.has(id));
  const unmapped = [...voiceIds].filter(id => !selected.has(id));
  if (missing.length) conflicts.add('PIANO_HANDS_VOICE_MISSING', [], 0, document.durationSec,
    '左右手绑定引用了不存在的当前声部：' + missing.join('、'),
    ['重新绑定当前文档中实际存在的声部；原T3旋律ID不等于当前编配声部ID。']);
  if (unmapped.length) conflicts.add('PIANO_HANDS_INCOMPLETE', [], 0, document.durationSec,
    '当前文档有未绑定到左右手的声部：' + unmapped.join('、'),
    ['明确解决额外声部后重新评估；即使额外声部为空，也不能忽略后宣称通过。']);
  if (missing.length || unmapped.length) return conflicts.items;
  if (document.stage === 'raw') conflicts.add('PIANO_SOURCE_UNCONFIRMED', [], 0, document.durationSec,
    '原始音符文档尚未校订确认，不能作为已确认的钢琴演奏草稿通过。',
    ['先明确校订来源；以下物理约束结果不代表来源已经确认。']);
  const right = document.notes.filter(note => note.voiceId === bound.rightVoiceId);
  const left = bound.leftVoiceId === null ? [] : document.notes.filter(note => note.voiceId === bound.leftVoiceId);
  if (!right.some(note => note.velocity > 0)) conflicts.add('PIANO_MELODY_EMPTY', [], 0, document.durationSec,
    '当前右手没有可发声的旋律音符，无法评估为有效旋律。',
    ['明确保留或补充非零力度的右手旋律；左手内容不会代替缺失旋律。']);
  try { checkHands(right, left, request, conflicts); }
  catch (error) {
    conflicts.add('PIANO_ASSESSMENT_UNAVAILABLE', [], 0, document.durationSec,
      '实际按键约束分析未完成：' + (error instanceof Error ? error.message : String(error)),
      ['保留当前草稿，修复分析失败后重新评估；未完成的分析不能视为通过。']);
  }
  return conflicts.items;
}
