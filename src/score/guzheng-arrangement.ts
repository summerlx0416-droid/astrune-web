import {beatToSeconds, validateNoteDocument, NoteDocumentError, secondsToBeat} from './notes';
import {array, arrangementAssert, derivedNoteDocument, exactKeys, finite, generatedNoteId,
  object, stableId, text, unique} from './arrangement-common';
import type {ArrangementConflict, ArrangementContext, ArrangementNoteMap, NoteChange} from './arrangement-types';
import type {GuzhengArrangementRequest, GuzhengHarmony, GuzhengLimits, GuzhengPreview,
  GuzhengProfile, GuzhengString, GuzhengStringAssignment} from './guzheng-types';
import type {NoteDocument, NoteVoice, PerformanceNote} from './types';

const NOTE_LIMIT = 50000;
const CONFLICT_LIMIT = 512;
const WORK_LIMIT = 16000000;
// Comparison noise only (one nanosecond); source timestamps are never rounded.
const TIME_EPS = 1e-9;
const before = (a:number, b:number) => a < b - TIME_EPS;
const compareId = (a:string, b:string) => a < b ? -1 : a > b ? 1 : 0;
const noteEnd = (note:PerformanceNote) => note.startSec + note.durationSec;
const soundingPitch = (note:PerformanceNote) => note.pitch + note.pitchCents / 100;

/** Limits describe this user's rules, not a performer-verified instrument preset.
 * Position is the explicit physical string number; pitch order is not inferred. */
export function parseGuzhengProfile(input:unknown):GuzhengProfile {
  const value = object(input, 'profile');
  exactKeys(value, ['format', 'id', 'name', 'verification', 'sourceNote', 'strings', 'limits'], [], 'profile');
  arrangementAssert(value.format === 'shengxu-guzheng-profile/1', '不支持的古筝规则格式');
  arrangementAssert(value.verification === 'unverified', '用户定弦不能声明已由演奏者验证');
  const strings = array(value.strings, 'profile.strings', 64, 1).map((input, i):GuzhengString => {
    const path = 'profile.strings[' + i + ']', item = object(input, path);
    exactKeys(item, ['id', 'label', 'position', 'openPitch', 'maxPressSemitones'], [], path);
    return {id:stableId(item.id, path + '.id'), label:text(item.label, path + '.label'),
      position:finite(item.position, 1, 64, path + '.position', true),
      openPitch:finite(item.openPitch, 0, 127, path + '.openPitch', true),
      maxPressSemitones:finite(item.maxPressSemitones, 0, 2, path + '.maxPressSemitones', true)};
  });
  unique(strings.map(item => item.id), 'profile.strings.id');
  arrangementAssert(new Set(strings.map(item => item.position)).size === strings.length, '弦位置不能重复');
  const limits = object(value.limits, 'profile.limits');
  exactKeys(limits, ['maxRightPlucks', 'maxLeftPlucks', 'maxRightSpanStrings', 'maxLeftSpanStrings',
    'minAttackGapSec', 'pluckOccupancySec', 'minRepeatGapSec', 'maxConcurrentPresses',
    'maxPressSpanStrings', 'pressPrepareSec', 'pressReleaseSec'], [], 'profile.limits');
  const bound:GuzhengLimits = {
    maxRightPlucks:finite(limits.maxRightPlucks, 1, 64, 'maxRightPlucks', true),
    maxLeftPlucks:finite(limits.maxLeftPlucks, 0, 64, 'maxLeftPlucks', true),
    maxRightSpanStrings:finite(limits.maxRightSpanStrings, 0, 63, 'maxRightSpanStrings', true),
    maxLeftSpanStrings:finite(limits.maxLeftSpanStrings, 0, 63, 'maxLeftSpanStrings', true),
    minAttackGapSec:finite(limits.minAttackGapSec, 0, 20, 'minAttackGapSec'),
    pluckOccupancySec:finite(limits.pluckOccupancySec, 0.001, 20, 'pluckOccupancySec'),
    minRepeatGapSec:finite(limits.minRepeatGapSec, 0, 20, 'minRepeatGapSec'),
    maxConcurrentPresses:finite(limits.maxConcurrentPresses, 0, 64, 'maxConcurrentPresses', true),
    maxPressSpanStrings:finite(limits.maxPressSpanStrings, 0, 63, 'maxPressSpanStrings', true),
    pressPrepareSec:finite(limits.pressPrepareSec, 0, 20, 'pressPrepareSec'),
    pressReleaseSec:finite(limits.pressReleaseSec, 0, 20, 'pressReleaseSec'),
  };
  return {format:'shengxu-guzheng-profile/1', id:stableId(value.id, 'profile.id'),
    name:text(value.name, 'profile.name'), verification:'unverified',
    sourceNote:text(value.sourceNote, 'profile.sourceNote', 2000), strings, limits:bound};
}

export function parseGuzhengArrangementRequest(input:unknown):GuzhengArrangementRequest {
  const value = object(input, 'request');
  exactKeys(value, ['kind', 'mode', 'profile', 'melodyVoiceIds', 'transposeSemitones',
    'harmonyBasis', 'harmony', 'leftPattern', 'pedalPolicy', 'tonicMidi'], [], 'request');
  arrangementAssert(value.kind === 'guzheng', '请求不是古筝编配');
  arrangementAssert(value.mode === 'melody-simple' || value.mode === 'basic-solo', '不支持的古筝难度');
  arrangementAssert(value.leftPattern === 'sparse' || value.leftPattern === 'regular', '不支持的左手模式');
  arrangementAssert(value.pedalPolicy === 'reject' || value.pedalPolicy === 'omit', '必须明确拒绝或省略踏板');
  const melodyVoiceIds = array(value.melodyVoiceIds, 'melodyVoiceIds', 16, 1)
    .map((id, i) => stableId(id, 'melodyVoiceIds[' + i + ']'));
  unique(melodyVoiceIds, 'melodyVoiceIds');
  const basis = object(value.harmonyBasis, 'harmonyBasis');
  exactKeys(basis, ['kind', 'note'], [], 'harmonyBasis');
  arrangementAssert(basis.kind === 'user-input', '和声必须来自用户明确输入');
  const harmony = array(value.harmony, 'harmony', 256).map((input, i):GuzhengHarmony => {
    const path = 'harmony[' + i + ']', item = object(input, path);
    exactKeys(item, ['id', 'startSec', 'endSec', 'pitches'], [], path);
    const startSec = finite(item.startSec, 0, 600, path + '.startSec');
    const endSec = finite(item.endSec, 0, 600, path + '.endSec');
    arrangementAssert(endSec - startSec >= 0.001, path + '长度至少为0.001秒');
    const pitches = array(item.pitches, path + '.pitches', 16, 1)
      .map((pitch, j) => finite(pitch, 0, 127, path + '.pitches[' + j + ']', true));
    arrangementAssert(new Set(pitches).size === pitches.length, path + '和声音高不能重复');
    return {id:stableId(item.id, path + '.id'), startSec, endSec, pitches};
  });
  unique(harmony.map(item => item.id), 'harmony.id');
  return {kind:'guzheng', mode:value.mode, profile:parseGuzhengProfile(value.profile), melodyVoiceIds,
    transposeSemitones:finite(value.transposeSemitones, -127, 127, 'transposeSemitones', true),
    harmonyBasis:{kind:'user-input', note:text(basis.note, 'harmonyBasis.note', 2000)}, harmony,
    leftPattern:value.leftPattern, pedalPolicy:value.pedalPolicy,
    tonicMidi:finite(value.tonicMidi, 0, 127, 'tonicMidi', true)};
}

class Conflicts {
  readonly items:ArrangementConflict[] = [];
  hasError = false;
  private overflow = false;
  constructor(private readonly duration:number) {}
  add(code:string, noteIds:string[], start:number, end:number, message:string,
    severity:'error'|'review' = 'error') {
    if (severity === 'error') this.hasError = true;
    const startSec = Math.min(this.duration, Math.max(0, start));
    const endSec = Math.max(startSec, Math.min(this.duration, Math.max(0, end)));
    if (end > this.duration) message += ' 物理窗口延续至' + end + '秒，报告区间显示到曲尾。';
    if (this.items.length < CONFLICT_LIMIT) {
      this.items.push({code, severity, noteIds:[...new Set(noteIds)], startSec, endSec, message,
        suggestions:[severity === 'review' ? '保留未验证标记，另行由演奏者试听、试弹确认。'
          : '明确修改旋律、和声或用户规则后重新预览；本规则不会自动折八度、删音或改定弦。']});
    } else if (!this.overflow) {
      this.overflow = true;
      this.hasError = true;
      this.items.push({code:'GUZHENG_ANALYSIS_LIMIT', severity:'error', noteIds:[], startSec, endSec,
        message:'冲突超过512项，明细停止增加；未列出的冲突不代表通过。', suggestions:['减少当前输入后重新检查。']});
    }
  }
}

class WorkLimit extends Error {}
class Work {
  private remaining = WORK_LIMIT;
  use(amount = 1) {this.remaining -= amount; if (this.remaining < 0) throw new WorkLimit('古筝分析工作量超过固定预算');}
  sort(count:number) {this.use(count * Math.ceil(Math.log2(Math.max(2, count))));}
}

function generateLeft(source:NoteDocument, request:GuzhengArrangementRequest, harmonies:GuzhengHarmony[],
  voiceId:string, rightCount:number, mappings:ArrangementNoteMap[], changes:NoteChange[],
  conflicts:Conflicts, work:Work):PerformanceNote[] {
  const notes:PerformanceNote[] = [];
  for (const harmony of harmonies) {
    work.use(source.tempoMap.length);
    const startBeat = secondsToBeat(source.tempoMap, harmony.startSec);
    for (let index = 0; ; index++) {
      work.use(source.tempoMap.length * 2 + 1);
      const startSec = index === 0 ? harmony.startSec : beatToSeconds(source.tempoMap, startBeat + index);
      if (startSec >= harmony.endSec) break;
      const next = Math.min(harmony.endSec, beatToSeconds(source.tempoMap, startBeat + index + 1));
      const available = next - startSec;
      // Do not silently drop a sub-millisecond event or round it across the boundary.
      if (available < 0.001) {
        conflicts.add('GUZHENG_GENERATION_DURATION', [], startSec, next,
          '和声' + harmony.id + '末尾的逐拍事件不足0.001秒，不能生成有效音符。');
        return notes;
      }
      if (rightCount + notes.length >= NOTE_LIMIT) {
        conflicts.add('GUZHENG_NOTE_LIMIT', [], startSec, harmony.endSec,
          '所选旋律与新增伴奏超过50000个音符；不发布截断的候选。');
        return notes;
      }
      const originalPitch = harmony.pitches[index % harmony.pitches.length];
      const pitch = originalPitch + request.transposeSemitones;
      const id = generatedNoteId(source.id, 'guzheng-harmony', harmony.id, index, originalPitch);
      if (pitch < 0 || pitch > 127) {
        conflicts.add('GUZHENG_TRANSPOSE_RANGE', [id], startSec, next,
          '和声' + harmony.id + '明确移调后的音高超出文档范围，不会折八度。');
        return notes;
      }
      const note:PerformanceNote = {id, pitch, pitchCents:0, startSec,
        durationSec:Math.max(0.001, available * 0.8), velocity:0.65, voiceId, sourceNoteIds:[]};
      notes.push(note);
      mappings.push({outputNoteId:id, sourceNoteIds:[], role:'accompaniment', harmonyId:harmony.id});
      changes.push({kind:'generate', sourceNoteId:null, outputNoteId:id,
        reason:'按用户和声' + harmony.id + '生成左手；原音高' + originalPitch + '，明确移调'
          + request.transposeSemitones + '半音。', after:{pitch, startSec, durationSec:note.durationSec, voiceId}});
      if (request.leftPattern === 'sparse') break;
    }
  }
  return notes;
}

interface Assigned {note:PerformanceNote; assignment:GuzhengStringAssignment; stringIndex:number}
function allocate(notes:PerformanceNote[], rightVoiceId:string, request:GuzhengArrangementRequest,
  conflicts:Conflicts, work:Work):{assignments:GuzhengStringAssignment[]; playable:Assigned[]} {
  const strings = [...request.profile.strings].sort((a, b) => a.position - b.position || compareId(a.id, b.id));
  const last:(PerformanceNote|undefined)[] = Array(strings.length);
  const sorted = [...notes];
  work.sort(sorted.length);
  sorted.sort((a, b) => a.startSec - b.startSec
    || Number(a.voiceId !== rightVoiceId) - Number(b.voiceId !== rightVoiceId)
    || soundingPitch(a) - soundingPitch(b) || compareId(a.id, b.id));
  const assignments:GuzhengStringAssignment[] = [], playable:Assigned[] = [];
  const limits = request.profile.limits;
  for (const note of sorted) {
    work.use();
    const hand = note.voiceId === rightVoiceId ? 'right' : 'left';
    const pitch = soundingPitch(note);
    if (note.velocity === 0) {
      assignments.push({outputNoteId:note.id, stringId:null, stringPosition:null, openPitch:null,
        soundingPitch:pitch, hand, technique:'muted', pressSemitones:0, pressStartSec:null, pressEndSec:null});
      continue;
    }
    if (!Number.isInteger(pitch)) {
      conflicts.add('GUZHENG_MICROTONAL', [note.id], note.startSec, noteEnd(note),
        '实际音高' + pitch + '不是整半音；保留原微分音，不擅自舍入到弦音。');
      continue;
    }
    let chosen = -1, chosenRank = Infinity;
    // At most 64 candidates per note. Prefer a free open string, then a free
    // pressable string. Ties use explicit physical position, never input order.
    for (let index = 0; index < strings.length; index++) {
      work.use();
      const string = strings[index], press = pitch - string.openPitch;
      if (press < 0 || press > string.maxPressSemitones || (hand === 'left' && press !== 0)) continue;
      const previous = last[index];
      const available = !previous || !before(note.startSec - noteEnd(previous), limits.minRepeatGapSec);
      const rank = (available ? 0 : 2) + (press === 0 ? 0 : 1);
      if (rank < chosenRank) {chosen = index; chosenRank = rank;}
    }
    if (chosen < 0) {
      conflicts.add(hand === 'left' ? 'GUZHENG_LEFT_OPEN_REQUIRED' : 'GUZHENG_PITCH_UNAVAILABLE',
        [note.id], note.startSec, noteEnd(note), hand === 'left'
          ? '左手伴奏音高' + pitch + '没有开放弦；本版本不以左手同时按弦并拨弦。'
          : '音高' + pitch + '无法由指定开放弦或允许按升量产生。');
      continue;
    }
    const string = strings[chosen], press = pitch - string.openPitch, previous = last[chosen];
    if (previous && before(note.startSec, noteEnd(previous))) {
      conflicts.add('GUZHENG_STRING_OVERLAP', [previous.id, note.id], note.startSec,
        Math.min(noteEnd(previous), noteEnd(note)), '弦' + string.label + '的两个发声音符重叠。');
    } else if (previous && before(note.startSec - noteEnd(previous), limits.minRepeatGapSec)) {
      conflicts.add('GUZHENG_STRING_REPEAT_GAP', [previous.id, note.id], noteEnd(previous), note.startSec,
        '弦' + string.label + '在前音结束后的复弹间隔不足用户规则。');
    }
    if (!previous || noteEnd(note) > noteEnd(previous)) last[chosen] = note;
    const rawPrepare = note.startSec - limits.pressPrepareSec;
    if (press > 0 && before(rawPrepare, 0)) conflicts.add('GUZHENG_PRESS_PREPARATION_START', [note.id], 0,
      note.startSec, '按弦需要在曲首前' + (-rawPrepare) + '秒准备；当前文档没有该准备区间，不能通过。');
    const assignment:GuzhengStringAssignment = {outputNoteId:note.id, stringId:string.id,
      stringPosition:string.position, openPitch:string.openPitch, soundingPitch:pitch, hand,
      technique:press === 0 ? 'open' : 'press', pressSemitones:press,
      pressStartSec:press === 0 ? null : Math.max(0, rawPrepare),
      pressEndSec:press === 0 ? null : noteEnd(note) + limits.pressReleaseSec};
    assignments.push(assignment);
    playable.push({note, assignment, stringIndex:chosen});
  }
  return {assignments, playable};
}

interface Use {entry:Assigned; kind:'ring'|'pluck'|'press'; start:number; end:number}
interface Event {time:number; ending:boolean; use:Use}
type Uses = Map<string, Use>;
const first = (values:Uses):Use|undefined => values.values().next().value;
function other(values:Uses, id:string):Use|undefined {
  // A witness suffices; there is at most one self entry, so this reads <=2.
  for (const [key, value] of values) if (key !== id) return value;
  return undefined;
}
function witnesses(values:Uses, count:number):{noteIds:string[]; end:number} {
  const noteIds:string[] = [];
  let end = Infinity;
  for (const [key, value] of values) {
    noteIds.push(key); end = Math.min(end, value.end);
    if (noteIds.length >= count) break;
  }
  return {noteIds, end};
}
function checkWindows(playable:Assigned[], request:GuzhengArrangementRequest, conflicts:Conflicts, work:Work) {
  const limits = request.profile.limits;
  const events:Event[] = [];
  const add = (entry:Assigned, kind:Use['kind'], start:number, end:number) => {
    const use:Use = {entry, kind, start, end};
    events.push({time:start, ending:false, use}, {time:end, ending:true, use});
  };
  for (const entry of playable) {
    add(entry, 'ring', entry.note.startSec, noteEnd(entry.note));
    add(entry, 'pluck', entry.note.startSec, entry.note.startSec + limits.pluckOccupancySec);
    if (entry.assignment.technique === 'press') add(entry, 'press', entry.assignment.pressStartSec!, entry.assignment.pressEndSec!);
  }
  work.sort(events.length);
  events.sort((a, b) => a.time - b.time || Number(b.ending) - Number(a.ending)
    || compareId(a.use.kind, b.use.kind) || compareId(a.use.entry.note.id, b.use.entry.note.id));
  const plucks:Uses[] = [new Map(), new Map()], presses:Uses = new Map();
  const ringStrings:Uses[] = Array.from({length:64}, () => new Map());
  const pressStrings:Uses[] = Array.from({length:64}, () => new Map());
  const handStrings:Uses[][] = [Array.from({length:64}, () => new Map()), Array.from({length:64}, () => new Map())];
  const lastAttack:({time:number; id:string}|undefined)[] = [];
  const handIndex = (entry:Assigned) => entry.assignment.hand === 'right' ? 0 : 1;
  const pair = (code:string, a:Use, b:Use, time:number, message:string) =>
    conflicts.add(code, [a.entry.note.id, b.entry.note.id], time, Math.min(a.end, b.end), message);
  function checkSpan(buckets:Uses[], maxSpan:number, code:string, time:number, name:string) {
    let low:Use|undefined, high:Use|undefined;
    for (const bucket of buckets) {
      work.use();
      const value = first(bucket);
      if (!value) continue;
      if (!low || value.entry.assignment.stringPosition! < low.entry.assignment.stringPosition!) low = value;
      if (!high || value.entry.assignment.stringPosition! > high.entry.assignment.stringPosition!) high = value;
    }
    if (low && high && high.entry.assignment.stringPosition! - low.entry.assignment.stringPosition! > maxSpan)
      pair(code, low, high, time, name + '实际占用窗口内的弦距超出用户规则。');
  }
  for (let index = 0; index < events.length;) {
    const time = events[index].time;
    let next = index + 1;
    while (next < events.length && events[next].time - time <= TIME_EPS) next++;
    const startedPlucks:Use[][] = [[], []];
    let startedPress = false;
    // Release before attack even when two equivalent decimal boundaries differ
    // by binary floating-point noise. The half-open physical windows stay separate.
    for (let i = index; i < next; i++) {
      work.use(2);
      const event = events[i], use = event.use, entry = use.entry, id = entry.note.id;
      if (!event.ending) continue;
      const hand = handIndex(entry), string = entry.stringIndex;
      const values = use.kind === 'ring' ? ringStrings[string] : use.kind === 'press' ? presses : plucks[hand];
      values.delete(id);
      if (use.kind === 'press') pressStrings[string].delete(id);
      if (use.kind === 'pluck') handStrings[hand][string].delete(id);
    }
    for (let i = index; i < next; i++) {
      const event = events[i];
      if (event.ending) continue;
      const use = event.use, entry = use.entry, id = entry.note.id;
      const hand = handIndex(entry), string = entry.stringIndex;
      const values = use.kind === 'ring' ? ringStrings[string] : use.kind === 'press' ? presses : plucks[hand];
      if (use.kind === 'ring' || use.kind === 'press') {
        const existing = other(use.kind === 'ring' ? pressStrings[string] : ringStrings[string], id);
        if (existing) pair('GUZHENG_PRESS_STRING_OCCUPIED', use, existing, time,
          '按弦准备或释放窗口与该弦另一发声音符相交，会改变另一音的音高。');
      }
      values.set(id, use);
      if (use.kind === 'press') {pressStrings[string].set(id, use); startedPress = true;}
      if (use.kind === 'pluck') {handStrings[hand][string].set(id, use); startedPlucks[hand].push(use);}
    }
    for (let hand = 0; hand < 2; hand++) {
      const started = startedPlucks[hand];
      if (!started.length) continue;
      const name = hand === 0 ? '右手' : '左手', prefix = hand === 0 ? 'GUZHENG_RIGHT_' : 'GUZHENG_LEFT_';
      const max = hand === 0 ? limits.maxRightPlucks : limits.maxLeftPlucks;
      const previous = lastAttack[hand];
      if (previous && before(time - previous.time, limits.minAttackGapSec)) conflicts.add(prefix + 'ATTACK_GAP',
        [previous.id, started[0].entry.note.id], previous.time, time, name + '不同起音组之间的间隔不足用户规则。');
      lastAttack[hand] = {time, id:started[0].entry.note.id};
      if (plucks[hand].size > max) {
        const witness = witnesses(plucks[hand], max + 1);
        conflicts.add(prefix + 'PLUCK_COUNT', witness.noteIds, time, witness.end,
          name + '仍在拨弦动作窗口内的音数超过上限。');
      }
      checkSpan(handStrings[hand], hand === 0 ? limits.maxRightSpanStrings : limits.maxLeftSpanStrings,
        prefix + 'PLUCK_SPAN', time, name + '拨弦');
    }
    if (startedPress) {
      if (presses.size > limits.maxConcurrentPresses) {
        const witness = witnesses(presses, limits.maxConcurrentPresses + 1);
        conflicts.add('GUZHENG_PRESS_COUNT', witness.noteIds, time, witness.end,
          '同时按弦的音数超过左手规则，包括准备和释放。');
      }
      checkSpan(pressStrings, limits.maxPressSpanStrings, 'GUZHENG_PRESS_SPAN', time, '左手按弦');
    }
    if ((startedPress || startedPlucks[1].length) && presses.size && plucks[1].size) {
      pair('GUZHENG_LEFT_PRESS_PLUCK_CONFLICT', first(presses)!, first(plucks[1])!, time,
        '左手按弦的准备至释放窗口与左手伴奏拨弦窗口相交；无法把同一只手分开使用。');
    }
    index = next;
  }
}

export function arrangeGuzhengNotes(input:unknown, rawRequest:GuzhengArrangementRequest,
  context:ArrangementContext):GuzhengPreview {
  const request = parseGuzhengArrangementRequest(rawRequest);
  const rawContext = object(context, 'context');
  exactKeys(rawContext, ['documentId', 'sourceRevisionId'], [], 'context');
  const boundContext = {documentId:stableId(rawContext.documentId, 'context.documentId'),
    sourceRevisionId:stableId(rawContext.sourceRevisionId, 'context.sourceRevisionId')};
  const mappings:ArrangementNoteMap[] = [], changes:NoteChange[] = [];
  let source:NoteDocument;
  try {validateNoteDocument(input); source = input;}
  catch (error) {
    const conflicts = new Conflicts(0);
    conflicts.add(error instanceof NoteDocumentError?'GUZHENG_SOURCE_INVALID':'GUZHENG_SOURCE_CHECK_FAILED', [], 0, 0,
      (error instanceof NoteDocumentError?'来源文档无效：':'来源检查未完成，不能判定输入无效或发布候选：') + (error instanceof Error ? error.message : String(error)));
    return {document:null, mappings, changes, guzhengStrings:[], conflicts:conflicts.items};
  }
  const conflicts = new Conflicts(source.durationSec), work = new Work();
  conflicts.add('GUZHENG_RULES_ONLY', [], 0, source.durationSec,
    '自定义规则尚未经演奏者验证；确定性有限分配失败不证明所有指法都不可弹，目标音高试听也不等于真实古筝音色。', 'review');
  if (source.stage !== 'corrected') conflicts.add('GUZHENG_SOURCE_UNCONFIRMED', [], 0, source.durationSec,
    '只能从已校订原曲生成古筝候选，不能直接使用raw或已有arranged结果。');
  const selected = new Set(request.melodyVoiceIds), known = new Set(source.voices.map(voice => voice.id));
  if (request.melodyVoiceIds.some(id => !known.has(id))) conflicts.add('GUZHENG_MELODY_VOICE_MISSING', [], 0,
    source.durationSec, '指定旋律声部不存在，不能静默忽略。');
  // A solo with a full melody budget cannot fit even its first accompaniment
  // event. Refuse before allocating 50k copied notes and provenance rows. The
  // validated source remains intact; there is no partially generated candidate.
  if (!conflicts.hasError && request.mode === 'basic-solo' && request.harmony.length && source.tempoMap.length) {
    let selectedCount = 0, audible = false;
    for (const note of source.notes) if (selected.has(note.voiceId)) {selectedCount++; audible ||= note.velocity > 0;}
    if (selectedCount >= NOTE_LIMIT && audible) {
      conflicts.add('GUZHENG_NOTE_LIMIT', [], 0, source.durationSec,
        '所选旋律已占用50000个音符，基础独奏无法再容纳伴奏；未复制逐音候选或截断来源。');
      return {document:null, mappings, changes, guzhengStrings:[], conflicts:conflicts.items};
    }
  }
  const rightVoice = generatedNoteId(source.id, 'guzheng-hand', 'right');
  const leftVoice = generatedNoteId(source.id, 'guzheng-hand', 'left');
  const right:PerformanceNote[] = [];
  for (const note of source.notes) {
    if (!selected.has(note.voiceId)) {
      changes.push({kind:'omit', sourceNoteId:note.id, outputNoteId:null, reason:'未选作旋律；原音符保留在固定来源。'});
      continue;
    }
    const pitch = note.pitch + request.transposeSemitones;
    right.push({...structuredClone(note), pitch, voiceId:rightVoice});
    mappings.push({outputNoteId:note.id, sourceNoteIds:[note.id], role:'melody', harmonyId:null});
    changes.push({kind:'voice', sourceNoteId:note.id, outputNoteId:note.id,
      reason:'明确选择为右手旋律；时间、力度和原始谱系保持。', before:{voiceId:note.voiceId}, after:{voiceId:rightVoice}});
    if (request.transposeSemitones !== 0) changes.push({kind:'transpose', sourceNoteId:note.id, outputNoteId:note.id,
      reason:'按明确请求移调' + request.transposeSemitones + '半音，微分音字段保持。',
      before:{pitch:note.pitch}, after:{pitch}});
    if (pitch < 0 || pitch > 127) conflicts.add('GUZHENG_TRANSPOSE_RANGE', [note.id], note.startSec, noteEnd(note),
      '明确移调后的文档音高越界；不会静默折八度。');
  }
  if (!right.some(note => note.velocity > 0)) conflicts.add('GUZHENG_MELODY_EMPTY', [], 0, source.durationSec,
    '所选声部没有可发声的旋律；零力度记录不代替有效旋律。');
  if (source.pedal.length && request.pedalPolicy === 'reject') conflicts.add('GUZHENG_PEDAL_UNSUPPORTED', [], 0,
    source.durationSec, '来源含踏板，当前请求要求拒绝；古筝不会自动解释钢琴踏板。');
  if (request.pedalPolicy === 'omit') for (const pedal of source.pedal) changes.push({kind:'pedal_omitted',
    sourceNoteId:null, outputNoteId:null, reason:'按明确请求省略踏板事件' + pedal.id + '，来源仍保留原事件。'});
  const harmonies = [...request.harmony].sort((a, b) => a.startSec - b.startSec || compareId(a.id, b.id));
  let previous:GuzhengHarmony|undefined;
  for (const harmony of harmonies) {
    if (harmony.endSec > source.durationSec) conflicts.add('GUZHENG_HARMONY_RANGE', [], harmony.startSec,
      harmony.endSec, '和声' + harmony.id + '超出来源文档。');
    if (previous && harmony.startSec < previous.endSec) conflicts.add('GUZHENG_HARMONY_OVERLAP', [],
      harmony.startSec, Math.min(harmony.endSec, previous.endSec), '用户和声' + previous.id + '与' + harmony.id + '重叠。');
    if (!previous || harmony.endSec > previous.endSec) previous = harmony;
  }
  if (request.mode === 'basic-solo') {
    if (!harmonies.length) conflicts.add('GUZHENG_HARMONY_REQUIRED', [], 0, source.durationSec, '基础独奏需要明确和声，不推断原曲和弦。');
    if (!source.tempoMap.length) conflicts.add('GUZHENG_TEMPO_UNCONFIRMED', [], 0, source.durationSec, '基础独奏需要已确认速度图。');
  } else if (harmonies.length) conflicts.add('GUZHENG_HARMONY_UNUSED', [], 0, source.durationSec,
    '仅旋律模式不生成左手；所填和声已校验但未使用。', 'review');
  let notes = right, guzhengStrings:GuzhengStringAssignment[] = [];
  try {
    const left = request.mode === 'basic-solo' && !conflicts.hasError
      ? generateLeft(source, request, harmonies, leftVoice, right.length, mappings, changes, conflicts, work) : [];
    notes = [...right, ...left];
    const ids = new Set<string>();
    let collision = false;
    for (const note of notes) {
      if (ids.has(note.id)) {collision = true; conflicts.add('GUZHENG_ID_COLLISION', [note.id], note.startSec,
        noteEnd(note), '来源与新增音符ID冲突，不能发布。');}
      ids.add(note.id);
    }
    if (!collision) {
      const result = allocate(notes, rightVoice, request, conflicts, work);
      guzhengStrings = result.assignments;
      checkWindows(result.playable, request, conflicts, work);
    }
  } catch (error) {
    if (!(error instanceof WorkLimit)) throw error;
    conflicts.add('GUZHENG_WORK_LIMIT', [], 0, source.durationSec,
      '固定分析预算耗尽；当前候选不发布，未完成检查不能当作通过。');
  }
  const voices:NoteVoice[] = [{id:rightVoice, name:'古筝右手旋律（目标音高参考）', channel:0, program:0}];
  if (request.mode === 'basic-solo') voices.push({id:leftVoice, name:'古筝左手伴奏（目标音高参考）', channel:1, program:0});
  let document:NoteDocument|null = null;
  if (!conflicts.hasError) {
    try {document = derivedNoteDocument(source, {notes, voices, pedal:[]}, boundContext);}
    catch (error) {conflicts.add('GUZHENG_DERIVATION_INVALID', [], 0, source.durationSec,
      '派生结果未通过文档校验：' + (error instanceof Error ? error.message : String(error)));}
  }
  return {document, mappings, changes, guzhengStrings, conflicts:conflicts.items};
}
