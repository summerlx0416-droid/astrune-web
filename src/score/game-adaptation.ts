import {NoteDocumentError, parseNoteDocument} from './notes';
import type {PerformanceNote} from './types';
import type {
  ArrangementContext, ArrangementConflict, ArrangementPreview, GameArrangementRequest,
  GameKeyEvent, GameLimits, GameProfile, NoteChange,
} from './arrangement-types';
import {
  ArrangementError, arrangementAssert, array, derivedNoteDocument, exactKeys, finite, generatedNoteId,
  object, stableId, text, unique,
} from './arrangement-common';

const MAX_NOTES = 50000;
const MAX_CONFLICTS = 1000;
const MAX_DIAGNOSTIC_IDS = 200000;
const LIMIT_FIELDS = ['maxSimultaneousKeys', 'minTriggerIntervalSec', 'minRepeatGapSec',
  'minHoldSec', 'maxHoldSec', 'holdMode', 'triggerDurationSec'];

function choice<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  arrangementAssert(typeof value === 'string' && allowed.includes(value as T), path + '不是支持的选项');
  return value as T;
}

function parseLimits(value: unknown, path: string): GameLimits {
  const v = object(value, path);
  exactKeys(v, LIMIT_FIELDS, [], path);
  const result: GameLimits = {
    maxSimultaneousKeys: finite(v.maxSimultaneousKeys, 1, 128, path + '.maxSimultaneousKeys', true),
    minTriggerIntervalSec: finite(v.minTriggerIntervalSec, 0, 600, path + '.minTriggerIntervalSec'),
    minRepeatGapSec: finite(v.minRepeatGapSec, 0, 600, path + '.minRepeatGapSec'),
    minHoldSec: finite(v.minHoldSec, .001, 600, path + '.minHoldSec'),
    maxHoldSec: finite(v.maxHoldSec, .001, 600, path + '.maxHoldSec'),
    holdMode: choice(v.holdMode, ['hold', 'trigger'], path + '.holdMode'),
    triggerDurationSec: finite(v.triggerDurationSec, .001, 600, path + '.triggerDurationSec'),
  };
  arrangementAssert(result.minHoldSec <= result.maxHoldSec, path + '的最短持键不能超过最长持键');
  if (result.holdMode === 'trigger') arrangementAssert(
    result.triggerDurationSec >= result.minHoldSec && result.triggerDurationSec <= result.maxHoldSec,
    path + '的触发时长必须在持键范围内');
  return result;
}

/** A local profile is an unverified hypothesis, including profiles bearing a game name. */
export function parseGameProfile(input: unknown): GameProfile {
  const p = object(input, 'profile');
  exactKeys(p, ['format', 'id', 'name', 'game', 'gameVersion', 'instrument', 'verification',
    'sourceNote', 'keys', 'manual', 'player'], [], 'profile');
  arrangementAssert(p.format === 'shengxu-game-profile/1', '不支持的游戏配置格式');
  arrangementAssert(p.verification === 'unverified', '游戏配置只能声明为unverified');
  const keys = array(p.keys, 'profile.keys', 128, 1).map((value, index) => {
    const path = `profile.keys[${index}]`, key = object(value, path);
    exactKeys(key, ['id', 'label', 'pitch'], [], path);
    return {id: stableId(key.id, path + '.id'), label: text(key.label, path + '.label'),
      pitch: finite(key.pitch, 0, 127, path + '.pitch', true)};
  });
  unique(keys.map(key => key.id), 'profile.keys.id');
  unique(keys.map(key => String(key.pitch)), 'profile.keys.pitch');
  unique(keys.map(key => key.label), 'profile.keys.label');
  return {
    format: 'shengxu-game-profile/1', id: stableId(p.id, 'profile.id'), name: text(p.name, 'profile.name'),
    game: text(p.game, 'profile.game'), gameVersion: text(p.gameVersion, 'profile.gameVersion'),
    instrument: text(p.instrument, 'profile.instrument'), verification: 'unverified',
    sourceNote: text(p.sourceNote, 'profile.sourceNote', 2000), keys,
    manual: parseLimits(p.manual, 'profile.manual'),
    player: p.player === null ? null : parseLimits(p.player, 'profile.player'),
  };
}

export function parseGameArrangementRequest(input: unknown): GameArrangementRequest {
  const r = object(input, 'request');
  exactKeys(r, ['kind', 'profile', 'mode', 'transposeSemitones', 'octavePolicy', 'chordPolicy',
    'splitIntervalSec', 'criticalNoteIds', 'voicePriority', 'pedalPolicy'], ['includedVoiceIds','simplifyTiming'], 'request');
  arrangementAssert(r.kind === 'game', 'request.kind必须为game');
  const chordPolicy = choice(r.chordPolicy, ['keep', 'simplify', 'split'], 'request.chordPolicy');
  const splitIntervalSec = finite(r.splitIntervalSec, 0, 600, 'request.splitIntervalSec');
  if (chordPolicy === 'split') arrangementAssert(splitIntervalSec > 0, '拆分间隔必须大于0秒');
  const criticalNoteIds = array(r.criticalNoteIds, 'request.criticalNoteIds', MAX_NOTES)
    .map((value, i) => stableId(value, `request.criticalNoteIds[${i}]`));
  const voicePriority = array(r.voicePriority, 'request.voicePriority', 16)
    .map((value, i) => stableId(value, `request.voicePriority[${i}]`));
  unique(criticalNoteIds, 'request.criticalNoteIds');
  unique(voicePriority, 'request.voicePriority');
  const optional:Pick<GameArrangementRequest,'includedVoiceIds'|'simplifyTiming'>={};
  if(Object.hasOwn(r,'includedVoiceIds')){
    optional.includedVoiceIds=array(r.includedVoiceIds,'request.includedVoiceIds',16,1).map((value,i)=>stableId(value,`request.includedVoiceIds[${i}]`));
    unique(optional.includedVoiceIds,'request.includedVoiceIds');
  }
  if(Object.hasOwn(r,'simplifyTiming')){
    arrangementAssert(typeof r.simplifyTiming==='boolean','request.simplifyTiming须为布尔值');
    arrangementAssert(!r.simplifyTiming||chordPolicy==='simplify','只有明确选择简化非关键音时才能简化过密起音');
    optional.simplifyTiming=r.simplifyTiming;
  }
  return {kind: 'game', profile: parseGameProfile(r.profile),
    mode: choice(r.mode, ['manual-practice', 'player-data'], 'request.mode'),
    transposeSemitones: finite(r.transposeSemitones, -127, 127, 'request.transposeSemitones', true),
    octavePolicy: choice(r.octavePolicy, ['none', 'fit'], 'request.octavePolicy'),
    chordPolicy, splitIntervalSec, criticalNoteIds, voicePriority,
    pedalPolicy: choice(r.pedalPolicy, ['reject', 'omit'], 'request.pedalPolicy'),...optional};
}

type GameKey = GameProfile['keys'][number];
function keyIndex(profile: GameProfile) {
  const byPitch = new Map(profile.keys.map(key => [key.pitch, key]));
  const byClass = new Map<number, GameKey[]>();
  for (const key of profile.keys) {
    const pitchClass = key.pitch % 12, keys = byClass.get(pitchClass) ?? [];
    keys.push(key); byClass.set(pitchClass, keys);
  }
  return {byPitch, byClass};
}
/** Exact key, or with octave fitting the nearest same pitch class (lower on ties). Never a neighbouring semitone. */
function mapKey(shifted: number, byPitch: Map<number, GameKey>, byClass: Map<number, GameKey[]>,
  octavePolicy: GameArrangementRequest['octavePolicy']): GameKey | undefined {
  let key = byPitch.get(shifted);
  if (!key && octavePolicy === 'fit') {
    for (const option of byClass.get(((shifted % 12) + 12) % 12) ?? []) {
      if (!key || Math.abs(option.pitch - shifted) < Math.abs(key.pitch - shifted)
        || (Math.abs(option.pitch - shifted) === Math.abs(key.pitch - shifted) && option.pitch < key.pitch)) key = option;
    }
  }
  return key;
}

export interface TranspositionOption {
  semitones: number; mappedNotes: number; totalNotes: number; mappedDurationShare: number;
  unmappableNoteIds: string[]; unmappableCriticalNoteIds: string[];
}
/**
 * Rank whole-piece transpositions (-11..+11) by how many sounding notes reach a key:
 * fewest unmappable critical notes, then most mapped duration, then the smallest shift.
 * Advisory only; the chosen value still goes through the full preview.
 */
export function suggestGameTransposition(input: unknown, profileInput: unknown,
  octavePolicy: GameArrangementRequest['octavePolicy'], criticalNoteIds: readonly string[] = [], limit = 3): TranspositionOption[] {
  const source = parseNoteDocument(input), profile = parseGameProfile(profileInput);
  const {byPitch, byClass} = keyIndex(profile), critical = new Set(criticalNoteIds);
  // Microtonal notes are rejected by the preview whatever the shift, so they are left out of the ranking.
  const notes = source.notes.filter(note => note.velocity !== 0 && Math.abs(note.pitchCents) % 100 === 0);
  const total = notes.reduce((sum, note) => sum + note.durationSec, 0);
  const options: TranspositionOption[] = [];
  for (let semitones = -11; semitones <= 11; semitones++) {
    const missing = notes.filter(note =>
      !mapKey(note.pitch + note.pitchCents / 100 + semitones, byPitch, byClass, octavePolicy));
    const missingDuration = missing.reduce((sum, note) => sum + note.durationSec, 0);
    options.push({semitones, mappedNotes: notes.length - missing.length, totalNotes: notes.length,
      mappedDurationShare: total > 0 ? (total - missingDuration) / total : 0,
      unmappableNoteIds: missing.map(note => note.id),
      unmappableCriticalNoteIds: missing.filter(note => critical.has(note.id)).map(note => note.id)});
  }
  return options.sort((a, b) => a.unmappableCriticalNoteIds.length - b.unmappableCriticalNoteIds.length
    || b.mappedDurationShare - a.mappedDurationShare || b.mappedNotes - a.mappedNotes
    || Math.abs(a.semitones) - Math.abs(b.semitones) || a.semitones - b.semitones).slice(0, limit);
}

interface Candidate {
  source: PerformanceNote;
  note: PerformanceNote;
  key: GameProfile['keys'][number];
}

/** Binary heap; lazy deletion bounds the timeline/simplification scans to O(n log n). */
class Heap<T> {
  private values: T[] = [];
  constructor(private readonly compare: (a: T, b: T) => number) {}
  peek(): T | undefined { return this.values[0]; }
  push(value: T) {
    let at = this.values.length;
    this.values.push(value);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.compare(this.values[parent], value) <= 0) break;
      this.values[at] = this.values[parent]; at = parent;
    }
    this.values[at] = value;
  }
  pop(): T | undefined {
    const first = this.values[0], last = this.values.pop();
    if (this.values.length && last !== undefined) {
      let at = 0;
      while (at * 2 + 1 < this.values.length) {
        let child = at * 2 + 1;
        if (child + 1 < this.values.length && this.compare(this.values[child + 1], this.values[child]) < 0) child++;
        if (this.compare(last, this.values[child]) <= 0) break;
        this.values[at] = this.values[child]; at = child;
      }
      this.values[at] = last;
    }
    return first;
  }
}

const endOf = (candidate: Candidate) => candidate.note.startSec + candidate.note.durationSec;
const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const timeOrder = (a: Candidate, b: Candidate) => a.note.startSec - b.note.startSec || lexical(a.source.id, b.source.id);
// Only absorb a few representable-number steps from seconds arithmetic, not a musical time grid.
// Do not floor the scale to 1: a tiny positive interval near zero must remain meaningful.
const beforeTime = (a: number, b: number) => a < b && b - a >
  2 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));

/**
 * Pure preview core. The public boundary below converts schema errors to a failed preview.
 * Trigger interval means successive distinct onset times; simultaneous keys form one chord.
 * Holding uses [start,end), so a release at an onset is processed first. No tempo/grid rounding.
 */
function adaptValidatedGameNotes(input: unknown, request: GameArrangementRequest, context: ArrangementContext): ArrangementPreview {
  const source = parseNoteDocument(input), r = parseGameArrangementRequest(request);
  const c = object(context, 'context');
  exactKeys(c, ['documentId', 'sourceRevisionId'], [], 'context');
  const derivedContext = {documentId: stableId(c.documentId, 'context.documentId'),
    sourceRevisionId: stableId(c.sourceRevisionId, 'context.sourceRevisionId')};
  const conflicts: ArrangementConflict[] = [], changes: NoteChange[] = [];
  let diagnosticIds = 0;
  const report = (code: string, severity: ArrangementConflict['severity'], noteIds: string[],
    startSec: number, endSec: number, message: string, suggestions: string[] = []) => {
    arrangementAssert(conflicts.length < MAX_CONFLICTS && diagnosticIds + noteIds.length <= MAX_DIAGNOSTIC_IDS,
      '游戏适配诊断超过1000项或200000个音符引用，请缩小源文档后重试', 'LIMIT');
    diagnosticIds += noteIds.length;
    conflicts.push({code, severity, noteIds, startSec, endSec, message, suggestions});
  };
  const failed = (): ArrangementPreview => ({document: null, mappings: [], changes, conflicts, gameEvents: []});
  const hasError = () => conflicts.some(conflict => conflict.severity === 'error');
  report('PROFILE_UNVERIFIED', 'review', [], 0, source.durationSec,
    '此配置及键位仅用于规则预览，尚未在真实游戏中验证。', ['在目标游戏和版本中人工验证键位、节奏及持键限制']);
  report('CHORD_POLICY_' + r.chordPolicy.toUpperCase(), 'review', [], 0, source.durationSec,
    r.chordPolicy === 'keep' ? '保留全部和弦，仍检查整条持键时间线。' : r.chordPolicy === 'simplify'
      ? '按关键音、声部顺序、力度保留音符；必要时整音删除非关键音，不裁短；没有键位的非关键音整音省略并逐条列出。'
      : `同刻和弦按优先级以${r.splitIntervalSec}秒间隔顺次起音，保留时长并检查后续冲突。`);
  if (source.stage === 'raw') report('SOURCE_UNCONFIRMED', 'error', [], 0, source.durationSec,
    '原始音符尚未确认，不能直接编配。', ['先创建并校订音符副本']);
  const noteIds = new Set(source.notes.map(note => note.id)), voiceIds = new Set(source.voices.map(voice => voice.id));
  for (const id of r.criticalNoteIds) if (!noteIds.has(id)) report('UNKNOWN_CRITICAL_NOTE', 'error', [id], 0, 0,
    '关键音ID不属于当前源文档。', ['重新选择当前文档中的关键音']);
  for (const id of r.voicePriority) if (!voiceIds.has(id)) report('UNKNOWN_PRIORITY_VOICE', 'error', [], 0, 0,
    `优先声部${id}不属于当前源文档。`, ['重新选择当前文档中的声部']);
  for(const id of r.includedVoiceIds??[])if(!voiceIds.has(id))report('UNKNOWN_INCLUDED_VOICE','error',[],0,0,
    `参与声部${id}不属于当前源文档。`,['重新选择当前文档中的声部']);
  const included=new Set(r.includedVoiceIds??[...voiceIds]);
  const critical = new Set(r.criticalNoteIds), soundingNotes: PerformanceNote[] = [];
  for (const note of source.notes) {
    if(!included.has(note.voiceId)){
      if(critical.has(note.id))report('CRITICAL_VOICE_EXCLUDED','error',[note.id],note.startSec,note.startSec+note.durationSec,
        '本次选择排除了关键音所属声部，不能静默省略关键音。',['保留该声部，或明确修改本次关键音选择']);
      else changes.push({kind:'omit',sourceNoteId:note.id,outputNoteId:null,reason:'本次明确未选择该声部参与游戏适配；原曲音符与时间保持',
        before:{pitch:note.pitch,startSec:note.startSec,durationSec:note.durationSec,voiceId:note.voiceId}});
      continue;
    }
    if (note.velocity === 0) changes.push({kind: 'omit', sourceNoteId: note.id, outputNoteId: null,
      reason: `原${critical.has(note.id) ? '关键音' : '音符'}velocity=0，保留静音语义，不触发按键或参与时序限制`,
      before: {pitch: note.pitch, startSec: note.startSec, durationSec: note.durationSec, voiceId: note.voiceId}});
    else soundingNotes.push(note);
  }
  if (!soundingNotes.length) report('NO_SOUNDING_EVENTS', 'error', [], 0, source.durationSec,
    '源文档没有可发声的音符事件，不能生成可用游戏编配。', ['选择含非零力度音符的已校订文档']);
  const limits = r.mode === 'manual-practice' ? r.profile.manual : r.profile.player;
  if (limits === null) report('PLAYER_UNSUPPORTED', 'error', [], 0, source.durationSec,
    '此配置未提供播放器限制，不能生成播放器数据。', ['改用手动练习模式或提供明确的播放器限制']);
  else if (r.mode === 'player-data') report('PLAYER_EVENTS_ONLY', 'review', [], 0, source.durationSec,
    '输出是通用按键事件预览，不代表任何播放器专用格式或真实游戏兼容验证。');
  if (r.pedalPolicy === 'reject') for (const pedal of source.pedal) report('PEDAL_UNSUPPORTED', 'error', [],
    pedal.timeSec, pedal.timeSec, `踏板事件${pedal.id}无法映射为游戏键位。`, ['明确选择忽略踏板后重新预览']);
  else for (const pedal of source.pedal) changes.push({kind: 'pedal_omitted', sourceNoteId: null,
    outputNoteId: null, reason: `按请求忽略踏板${pedal.id}，声部${pedal.voiceId}，${pedal.timeSec}秒，CC${pedal.controller ?? 64}=${pedal.value}`});
  if (limits === null || hasError()) return failed();

  const voiceRank = new Map(r.voicePriority.map((id, index) => [id, index]));
  const priority = (a: Candidate, b: Candidate) => Number(critical.has(b.source.id)) - Number(critical.has(a.source.id))
    || (voiceRank.get(a.source.voiceId) ?? 16) - (voiceRank.get(b.source.voiceId) ?? 16)
    || b.source.velocity - a.source.velocity || a.source.startSec - b.source.startSec || lexical(a.source.id, b.source.id);
  const {byPitch, byClass} = keyIndex(r.profile);
  const candidates: Candidate[] = [];
  for (const original of soundingNotes) {
    const shifted = original.pitch + r.transposeSemitones + original.pitchCents / 100;
    // Check cents before addition: a tiny nonzero value can round away in a MIDI double.
    if ((original.pitchCents !== 0 && Math.abs(original.pitchCents) !== 100) || !Number.isInteger(shifted)) {
      report('MICROTONAL_UNMAPPABLE', 'error', [original.id], original.startSec, original.startSec + original.durationSec,
        '原音及整曲移调包含游戏整数音高无法精确表达的微分音。', ['在源文档中明确校订微分音；不会自动取整']);
      continue;
    }
    const key = mapKey(shifted, byPitch, byClass, r.octavePolicy);
    if (!key && r.chordPolicy === 'simplify' && !critical.has(original.id)) {
      changes.push({kind: 'omit', sourceNoteId: original.id, outputNoteId: null,
        reason: `移调后音高${shifted}没有键位；已允许简化非关键音，整音省略，不替换成邻近半音`,
        before: {pitch: original.pitch, startSec: original.startSec, durationSec: original.durationSec, voiceId: original.voiceId}});
      report('PITCH_OMITTED', 'review', [original.id], original.startSec, original.startSec + original.durationSec,
        `非关键音移调后音高${shifted}没有键位，已省略。`, ['确认该音可以省略；若是旋律关键音，请标为关键声部或调整整曲移调']);
      continue;
    }
    if (!key) {
      report(critical.has(original.id) ? 'CRITICAL_PITCH_UNMAPPABLE' : 'PITCH_UNMAPPABLE', 'error', [original.id],
        original.startSec, original.startSec + original.durationSec, `移调后音高${shifted}没有精确键位映射。`,
        ['调整整曲移调或明确启用同音级整八度拟合；不会替换成邻近半音']);
      continue;
    }
    const note: PerformanceNote = {...structuredClone(original),
      id: generatedNoteId(source.id, 'game', derivedContext.documentId, original.id), pitch: key.pitch, pitchCents: 0,
      durationSec: limits.holdMode === 'trigger' ? limits.triggerDurationSec : original.durationSec};
    if (r.transposeSemitones !== 0 || original.pitchCents !== 0) changes.push({kind: 'transpose', sourceNoteId: original.id,
      outputNoteId: note.id, reason: `整曲移调${r.transposeSemitones}半音；原偏移${original.pitchCents}音分保持精确音高`,
      before: {pitch: original.pitch}, after: {pitch: shifted}});
    if (key.pitch !== shifted) changes.push({kind: 'octave', sourceNoteId: original.id, outputNoteId: note.id,
      reason: `仅按同音级移动${(key.pitch - shifted) / 12}个八度`, before: {pitch: shifted}, after: {pitch: key.pitch}});
    if (note.durationSec !== original.durationSec) changes.push({kind: 'duration', sourceNoteId: original.id, outputNoteId: note.id,
      reason: `按${r.mode}的trigger规则明确替换按键时长`,
      before: {durationSec: original.durationSec}, after: {durationSec: note.durationSec}});
    if (note.durationSec < limits.minHoldSec || note.durationSec > limits.maxHoldSec) report('HOLD_OUT_OF_RANGE', 'error',
      [original.id], note.startSec, note.startSec + note.durationSec, `按键时长${note.durationSec}秒超出所选模式范围。`,
      ['修改源音符时长或选择合适的模式；不会自动裁短长音']);
    candidates.push({source: original, note, key});
  }
  if (!hasError() && !candidates.length) report('NO_MAPPABLE_EVENTS', 'error', [], 0, source.durationSec,
    '没有任何音符能映射到键位，不能生成游戏编配。', ['调整整曲移调或启用同音级整八度拟合']);
  if (hasError()) return failed();
  candidates.sort(timeOrder);

  if (r.chordPolicy === 'split') {
    // Group boundaries come from original exact onsets, not from already shifted notes.
    for (let at = 0; at < candidates.length;) {
      let end = at + 1;
      const startSec = candidates[at].note.startSec;
      while (end < candidates.length && candidates[end].note.startSec === startSec) end++;
      const group = candidates.slice(at, end).sort(priority);
      for (let i = 1; i < group.length; i++) {
        const item = group[i], nextStart = startSec + i * r.splitIntervalSec;
        if (nextStart <= group[i - 1].note.startSec) report('TIME_RESOLUTION', 'error',
          [group[i - 1].source.id, item.source.id], startSec, nextStart,
          '拆分间隔小于该起点可表达的时间精度，不能声称音符已移开。', ['增加明确的拆分秒数']);
        item.note.startSec = nextStart;
        changes.push({kind: 'split', sourceNoteId: item.source.id, outputNoteId: item.note.id,
          reason: `按明确${r.splitIntervalSec}秒间隔拆分和弦，保留完整时长`,
          before: {startSec}, after: {startSec: nextStart}});
      }
      at = end;
    }
    candidates.sort(timeOrder);
  }

  let selected = candidates;
  if (r.chordPolicy === 'simplify') {
    const active = new Map<string, Candidate>(), activeKeys = new Map<string, Candidate>(), dropped = new Set<string>();
    const ends = new Heap<Candidate>((a, b) => endOf(a) - endOf(b) || priority(a, b));
    const worst = new Heap<Candidate>((a, b) => -priority(a, b));
    const drop = (item: Candidate, reason: string) => {
      arrangementAssert(!critical.has(item.source.id), '内部简化试图删除关键音', 'CRITICAL_NOTE_PROTECTED');
      dropped.add(item.note.id); active.delete(item.note.id);
      if (activeKeys.get(item.key.id) === item) activeKeys.delete(item.key.id);
      changes.push({kind: 'simplify', sourceNoteId: item.source.id, outputNoteId: null, reason,
        before: {pitch: item.note.pitch, startSec: item.note.startSec, durationSec: item.note.durationSec}});
    };
    for (let at = 0; at < candidates.length;) {
      let end = at + 1;
      const startSec = candidates[at].note.startSec;
      while (end < candidates.length && candidates[end].note.startSec === startSec) end++;
      while (ends.peek() && !beforeTime(startSec, endOf(ends.peek()!))) {
        const old = ends.pop()!;
        if (active.get(old.note.id) === old) {
          active.delete(old.note.id);
          if (activeKeys.get(old.key.id) === old) activeKeys.delete(old.key.id);
        }
      }
      for (const item of candidates.slice(at, end).sort(priority)) {
        const sameKey = activeKeys.get(item.key.id);
        if (sameKey) {
          if (critical.has(sameKey.source.id) && critical.has(item.source.id)) {
            report('CRITICAL_KEY_OVERLAP', 'error', [sameKey.source.id, item.source.id], startSec,
              Math.min(endOf(sameKey), endOf(item)), '两个关键音需要同时占用同一按键，简化不能删除它们。', ['调整原谱或拆分策略']);
            return failed();
          }
          const loser = priority(item, sameKey) < 0 ? sameKey : item;
          drop(loser, `在${startSec}秒发生同键重叠，按优先级整音删除非关键音`);
          if (loser === item) continue;
        }
        active.set(item.note.id, item); activeKeys.set(item.key.id, item); ends.push(item); worst.push(item);
        if (active.size > limits.maxSimultaneousKeys) {
          while (worst.peek() && !active.has(worst.peek()!.note.id)) worst.pop();
          const loser = worst.pop()!;
          if (critical.has(loser.source.id)) {
            report('CRITICAL_POLYPHONY', 'error', [...active.values()].map(value => value.source.id), startSec,
              Math.min(...[...active.values()].map(endOf)), '同时持键的关键音超过上限，简化不能删除关键音。', ['提高明确支持的并发上限或调整原谱']);
            return failed();
          }
          drop(loser, `在${startSec}秒超过并发上限${limits.maxSimultaneousKeys}，按优先级整音删除非关键音`);
        }
      }
      at = end;
    }
    selected = candidates.filter(item => !dropped.has(item.note.id));
    if(r.simplifyTiming){
    // Simplification already authorizes dropping non-critical notes. Enforce
    // onset/repeat constraints with the same priority, never by relaxing limits
    // or moving a protected note. The final independent timeline check still runs.
    const groups:Candidate[][]=[];
    for(let at=0;at<selected.length;){
      let end=at+1;while(end<selected.length&&selected[end].note.startSec===selected[at].note.startSec)end++;
      const group=selected.slice(at,end);let keep=true;
      while(groups.length&&beforeTime(group[0].note.startSec,groups[groups.length-1][0].note.startSec+limits.minTriggerIntervalSec)){
        const previous=groups[groups.length-1],leftProtected=previous.some(item=>critical.has(item.source.id)),rightProtected=group.some(item=>critical.has(item.source.id));
        if(leftProtected&&rightProtected)break;
        const leftBest=previous.reduce((best,item)=>priority(item,best)<0?item:best),rightBest=group.reduce((best,item)=>priority(item,best)<0?item:best);
        const removePrevious=rightProtected||!leftProtected&&priority(rightBest,leftBest)<0;
        for(const item of removePrevious?previous:group)drop(item,`相邻起音小于明确限制${limits.minTriggerIntervalSec}秒，按优先级整音省略非关键音，其他音符时间保持`);
        if(removePrevious)groups.pop();else{keep=false;break;}
      }
      if(keep)groups.push(group);at=end;
    }
    const history=new Map<string,Candidate[]>();
    for(const item of groups.flat()){
      const stack=history.get(item.key.id)??[];
      while(stack.length){
        const previous=stack[stack.length-1],start=item.note.startSec,finish=endOf(previous);
        const conflict=beforeTime(start,finish)||limits.minRepeatGapSec>0&&start<=finish||beforeTime(start,finish+limits.minRepeatGapSec);
        if(!conflict||critical.has(previous.source.id)&&critical.has(item.source.id))break;
        const loser=priority(item,previous)<0?previous:item;
        drop(loser,`同键重复未满足释放后${limits.minRepeatGapSec}秒间隙，按优先级整音省略非关键音，保留其原始记录`);
        if(loser===item)break;stack.pop();
      }
      if(!dropped.has(item.note.id))stack.push(item);history.set(item.key.id,stack);
    }
    selected=groups.flat().filter(item=>!dropped.has(item.note.id));
    }
  }

  const ends = new Heap<Candidate>((a, b) => endOf(a) - endOf(b) || timeOrder(a, b));
  const activeKeys = new Map<string, Set<Candidate>>(), previousKey = new Map<string, Candidate>();
  let previousGroup: Candidate[] | null = null;
  for (let at = 0; at < selected.length;) {
    let end = at + 1;
    const startSec = selected[at].note.startSec;
    while (end < selected.length && selected[end].note.startSec === startSec) end++;
    const group = selected.slice(at, end);
    while (ends.peek() && !beforeTime(startSec, endOf(ends.peek()!))) {
      const released = ends.pop()!, held = activeKeys.get(released.key.id)!;
      held.delete(released); if (!held.size) activeKeys.delete(released.key.id);
    }
    if (previousGroup && beforeTime(startSec, previousGroup[0].note.startSec + limits.minTriggerIntervalSec)) report(
      'TRIGGER_INTERVAL', 'error', [...previousGroup, ...group].map(item => item.source.id),
      previousGroup[0].note.startSec, startSec, '相邻不同起音时刻的触发间隔不足。', ['增加起音间隔或调整明确支持的模式']);
    for (const item of group) {
      const finish = endOf(item), previous = previousKey.get(item.key.id);
      if (finish > source.durationSec + 1e-9 || item.note.startSec > source.durationSec) report('DOCUMENT_END', 'error',
        [item.source.id], item.note.startSec, finish, '按键事件超过源文档结尾，不能静默裁尾。', ['缩小拆分间隔或修改源文档']);
      if (previous && beforeTime(startSec, endOf(previous))) report('KEY_OVERLAP', 'error', [previous.source.id, item.source.id],
        startSec, Math.min(endOf(previous), finish), '同一按键仍未释放，不能再次按下。', ['调整八度映射、拆分或原音符时长']);
      else if (previous && ((limits.minRepeatGapSec > 0 && startSec <= endOf(previous))
        || beforeTime(startSec, endOf(previous) + limits.minRepeatGapSec))) report('REPEAT_GAP', 'error',
        [previous.source.id, item.source.id], endOf(previous), startSec, '同一按键释放后的重复间隙不足。', ['增加释放后间隙']);
      // Retain the furthest release, not merely the most recent onset.
      if (!previous || finish > endOf(previous)) previousKey.set(item.key.id, item);
      const held = activeKeys.get(item.key.id) ?? new Set<Candidate>(); held.add(item); activeKeys.set(item.key.id, held); ends.push(item);
    }
    if (activeKeys.size > limits.maxSimultaneousKeys) {
      // One active representative per physical key is a bounded conflict witness.
      const witness = [...activeKeys.values()].map(held => held.values().next().value!);
      report('POLYPHONY', 'error', witness.map(item => item.source.id), startSec,
        Math.min(...witness.map(endOf)), `同时持键${activeKeys.size}个，超过上限${limits.maxSimultaneousKeys}。`, ['选择简化或增加有效拆分间隔']);
    }
    previousGroup = group; at = end;
  }
  if (hasError()) return failed();
  arrangementAssert(selected.length <= MAX_NOTES, '输出音符超过50000项', 'LIMIT');
  const document = derivedNoteDocument(source, {notes: selected.map(item => item.note), voices: source.voices, pedal: []}, derivedContext);
  const gameEvents: GameKeyEvent[] = selected.map(item => ({noteId: item.note.id, sourceNoteId: item.source.id,
    keyId: item.key.id, keyLabel: item.key.label, pitch: item.note.pitch, startSec: item.note.startSec, durationSec: item.note.durationSec}));
  // Removed notes have one omission record, not changes pointing to nonexistent outputs.
  const outputIds = new Set(selected.map(item => item.note.id));
  const finalChanges = changes.filter(change => change.outputNoteId === null || outputIds.has(change.outputNoteId));
  return {document, mappings: selected.map(item => ({outputNoteId: item.note.id, sourceNoteIds: [item.source.id],
    role: 'game', harmonyId: null})), changes: finalChanges, conflicts, gameEvents};
}

/** Schema and playability errors never expose a partial document or event stream. */
export function adaptGameNotes(input: unknown, request: GameArrangementRequest, context: ArrangementContext): ArrangementPreview {
  try { return adaptValidatedGameNotes(input, request, context); }
  catch (error) {
    if (error instanceof ArrangementError && error.code === 'LIMIT') throw error;
    if (!(error instanceof ArrangementError) && !(error instanceof NoteDocumentError)) throw error;
    return {document: null, mappings: [], changes: [], gameEvents: [], conflicts: [{code: error.code, severity: 'error',
      noteIds: [], startSec: 0, endSec: 0, message: error.message, suggestions: ['修正输入字段后重新预览']}]};
  }
}
