import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {uid, type Project, type Revision} from '../domain/model';
import type {NoteDocument, NoteVoice} from '../score/types';
import type {
  ArrangeCommand, GameKeyEvent, GameLimits, GameProfile, HandLimits, NoteArrangementRequest,
  NoteChange, PianoHarmony, PreparedArrangement,
} from '../score/arrangement-types';
import {canonicalJson} from '../score/arrangement-common';
import {parseGameProfile, suggestGameTransposition, type TranspositionOption} from '../score/game-adaptation';
import {buildKeySheet} from '../score/game-keysheet';
import {GAME_PRESETS} from '../score/game-presets';
import {arrangementIsCurrent, arrangementSources, prepareNoteArrangement} from '../score/arrangement-workflow';

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}

function AdvancedSettings({compact, children}: {compact: boolean; children: ReactNode}) {
  const locale = useLocale();
  return compact ? <details><summary>{{zh: '高级设置：键位与运行约束', en: 'Advanced: keys and limits', es: 'Avanzado: teclas y límites'}[locale]}</summary>{children}</details> : <>{children}</>;
}

/** Only known system-error envelopes are unpacked; captured user values stay verbatim. */
function displayMessage(source: string | null | undefined): string {
  if (!source) return '';
  const prefixes = [
    '提交失败，输入已保留：', '保存结果尚未确认，输入已保留：', '高级配置未应用：',
    '结果回读未通过：', '候选提交失败：', '简谱包导出失败：',
    '来源文档无效：', '来源检查未完成，不能判定输入无效或发布候选：',
    '音符来源无效：', '结果文档校验失败：', '派生结果未通过文档校验：',
    '固定钢琴规则无效，未能评估：', '当前音符文档无效，未能评估：',
    '当前左右手绑定无效，未能评估：', '实际按键约束分析未完成：',
  ];
  for (const prefix of prefixes) {
    if (source.startsWith(prefix)) return t(prefix + '{error}', {error: m(source.slice(prefix.length))});
  }
  const suffix = '。本次结果未显示为已记录；保持原填写内容重试会沿用同一请求，也可先刷新历史。';
  if (source.endsWith(suffix)) return t('{error}' + suffix, {error: m(source.slice(0, -suffix.length))});
  const physicalWindow = /^(.*) 物理窗口延续至(.+)秒，报告区间显示到曲尾。$/.exec(source);
  if (physicalWindow) return t('{message} 物理窗口延续至{end}秒，报告区间显示到曲尾。', {message: m(physicalWindow[1]), end: physicalWindow[2]});
  return m(source);
}


type LimitDraft = {[K in keyof GameLimits]: string};
type HandDraft = {[K in keyof HandLimits]: string};
type GameDraft = {
  id: string; name: string; game: string; gameVersion: string; instrument: string;
  sourceNote: string; keys: string; manual: LimitDraft; player: LimitDraft;
  playerEnabled: boolean; mode: 'manual-practice' | 'player-data';
  transpose: string; octave: 'none' | 'fit'; chord: 'keep' | 'simplify' | 'split';
  splitInterval: string; criticalVoices: string[]; includedVoices: string[]; simplifyTiming: boolean; pedal: 'reject' | 'omit';
};
type PianoDraft = {
  mode: 'melody-simple' | 'basic-solo'; melodyVoices: string[];
  harmony: string; harmonyNote: string; pattern: 'sparse' | 'regular';
  simplify: boolean; rangeStart: string; rangeEnd: string;
  right: HandDraft; left: HandDraft; crossing: boolean; pedal: 'preserve-melody' | 'omit';
};
type Draft = {sourceId: string; target: 'game' | 'piano'; name: string; game: GameDraft; piano: PianoDraft};
type BoundPreview = {prepared: PreparedArrangement; binding: string; source: NoteDocument; projectId: string; version: number};
type Pending = {token: number; bound: BoundPreview; phase: 'sending' | 'readback'};
type Busy = 'import' | 'preview' | 'submit' | null;

const PROFILE_BYTES = 128 * 1024;
const PAGE_SIZE = 20;
const numericLimits: {key: Exclude<keyof GameLimits, 'holdMode'>; label: string; step: string}[] = [
  {key: 'maxSimultaneousKeys', label: '最多同时持键数', step: '1'},
  {key: 'minTriggerIntervalSec', label: '相邻起音最短间隔（秒）', step: '0.01'},
  {key: 'minRepeatGapSec', label: '同键释放后最短间隔（秒）', step: '0.01'},
  {key: 'minHoldSec', label: '最短持键（秒）', step: '0.01'},
  {key: 'maxHoldSec', label: '最长持键（秒）', step: '0.01'},
  {key: 'triggerDurationSec', label: '触发模式时长（秒）', step: '0.01'},
];
const handNumbers: {key: Exclude<keyof HandLimits, 'minPitch' | 'maxPitch'>; label: string; step: string}[] = [
  {key: 'maxSpanSemitones', label: '最大同时跨度（半音）', step: '1'},
  {key: 'maxJumpSemitones', label: '快速移动最大距离（半音）', step: '1'},
  {key: 'minJumpSec', label: '快速移动检查窗口（秒）', step: '0.01'},
  {key: 'maxOnsetsPerSecond', label: '每秒最多起音数', step: '1'},
  {key: 'maxHeldKeys', label: '最多同时持音数', step: '1'},
];

function initialDraft(): Draft {
  return {
    sourceId: '', target: 'game', name: '',
    game: {
      id: 'custom-game-profile', name: '', game: '', gameVersion: '', instrument: '',
      sourceNote: '用户填写的规则参数，尚未在真实游戏或播放器中验证。',
      keys: '', playerEnabled: false, mode: 'manual-practice',
      manual: {maxSimultaneousKeys: '3', minTriggerIntervalSec: '0.15', minRepeatGapSec: '0.2',
        minHoldSec: '0.05', maxHoldSec: '5', holdMode: 'hold', triggerDurationSec: '0.1'},
      player: {maxSimultaneousKeys: '1', minTriggerIntervalSec: '0.05', minRepeatGapSec: '0.05',
        minHoldSec: '0.01', maxHoldSec: '10', holdMode: 'trigger', triggerDurationSec: '0.05'},
      transpose: '0', octave: 'none', chord: 'keep', splitInterval: '0.1', criticalVoices: [], includedVoices: [], simplifyTiming: false, pedal: 'reject',
    },
    piano: {
      mode: 'melody-simple', melodyVoices: [], harmony: '',
      harmonyNote: '用户输入的和声方案，未确认为原曲和声。',
      pattern: 'sparse', simplify: false, rangeStart: '0', rangeEnd: '',
      right: {minPitch: 'A0', maxPitch: 'C8', maxSpanSemitones: '12', maxJumpSemitones: '12',
        minJumpSec: '0.15', maxOnsetsPerSecond: '12', maxHeldKeys: '5'},
      left: {minPitch: 'C2', maxPitch: 'C4', maxSpanSemitones: '12', maxJumpSemitones: '12',
        minJumpSec: '0.2', maxOnsetsPerSecond: '8', maxHeldKeys: '5'},
      crossing: false, pedal: 'preserve-melody',
    },
  };
}

function numberInput(value: string, label: string): number {
  if (!value.trim()) throw new Error('请填写' + label);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(label + '须为有限数字');
  return n;
}
function pitchInput(value: string, label: string): number {
  const match = /^([A-Ga-g])([#b♯♭]?)(-?\d+)$/.exec(value.trim());
  if (!match) throw new Error(label + '请使用音名，如 C4、F#4、Bb3');
  const base: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
  const accidental = match[2] === '#' || match[2] === '♯' ? 1 : match[2] ? -1 : 0;
  const pitch = (Number(match[3]) + 1) * 12 + base[match[1].toUpperCase()] + accidental;
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw new Error(label + '超出支持音域（C-1 至 G9）');
  return pitch;
}
function pitchName(pitch: number): string {
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return String(pitch);
  return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][pitch % 12] + (Math.floor(pitch / 12) - 1);
}
function limitDraft(limits: GameLimits): LimitDraft {
  return {maxSimultaneousKeys: String(limits.maxSimultaneousKeys),
    minTriggerIntervalSec: String(limits.minTriggerIntervalSec), minRepeatGapSec: String(limits.minRepeatGapSec),
    minHoldSec: String(limits.minHoldSec), maxHoldSec: String(limits.maxHoldSec),
    holdMode: limits.holdMode, triggerDurationSec: String(limits.triggerDurationSec)};
}
function limitsFrom(draft: LimitDraft, title: string): GameLimits {
  if (draft.holdMode !== 'hold' && draft.holdMode !== 'trigger') throw new Error(title + '持键方式无效');
  return {maxSimultaneousKeys: numberInput(draft.maxSimultaneousKeys, title + '同时持键数'),
    minTriggerIntervalSec: numberInput(draft.minTriggerIntervalSec, title + '起音间隔'),
    minRepeatGapSec: numberInput(draft.minRepeatGapSec, title + '同键间隔'),
    minHoldSec: numberInput(draft.minHoldSec, title + '最短持键'),
    maxHoldSec: numberInput(draft.maxHoldSec, title + '最长持键'),
    holdMode: draft.holdMode, triggerDurationSec: numberInput(draft.triggerDurationSec, title + '触发时长')};
}
function handFrom(draft: HandDraft, title: string): HandLimits {
  return {minPitch: pitchInput(draft.minPitch, title + '最低音'), maxPitch: pitchInput(draft.maxPitch, title + '最高音'),
    maxSpanSemitones: numberInput(draft.maxSpanSemitones, title + '跨度'),
    maxJumpSemitones: numberInput(draft.maxJumpSemitones, title + '移动距离'),
    minJumpSec: numberInput(draft.minJumpSec, title + '移动窗口'),
    maxOnsetsPerSecond: numberInput(draft.maxOnsetsPerSecond, title + '起音密度'),
    maxHeldKeys: numberInput(draft.maxHeldKeys, title + '持音数')};
}
function keysFrom(text: string): GameProfile['keys'] {
  if (new TextEncoder().encode(text).byteLength > PROFILE_BYTES) throw new Error('按键文本超过128KiB');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 128) throw new Error('请填写1—128行按键映射');
  return lines.map((line, i) => {
    const parts = line.split(/\s+/);
    if (parts.length < 2) throw new Error('按键第' + (i + 1) + '行须填写按键标识和音名');
    return {id: parts[0], label: parts.slice(2).join(' ') || parts[0], pitch: pitchInput(parts[1], '按键第' + (i + 1) + '行')};
  });
}
function harmonyFrom(text: string, duration: number): PianoHarmony[] {
  if (new TextEncoder().encode(text).byteLength > PROFILE_BYTES) throw new Error('和声表超过128KiB');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) throw new Error('双手独奏须明确填写用户和声表');
  if (lines.length > 256) throw new Error('和声表最多256行，请缩小片段');
  return lines.map((line, i) => {
    const parts = line.split(/\s+/), label = '和声第' + (i + 1) + '行';
    if (parts.length < 4) throw new Error(label + '须含开始秒、结束秒、低音及至少一个和弦音名');
    const startSec = numberInput(parts[0], label + '开始秒'), endSec = numberInput(parts[1], label + '结束秒');
    if (startSec < 0 || endSec <= startSec || endSec > duration) throw new Error(label + '时间须在源文档内，结束晚于开始');
    return {id: 'harmony-' + (i + 1), startSec, endSec, bassPitch: pitchInput(parts[2], label + '低音'),
      pitches: parts.slice(3).map(p => pitchInput(p, label + '和弦音'))};
  });
}
function profileFrom(g: GameDraft): GameProfile {
  return parseGameProfile({format: 'shengxu-game-profile/1', id: g.id,
    name: g.name, game: g.game, gameVersion: g.gameVersion, instrument: g.instrument,
    verification: 'unverified', sourceNote: g.sourceNote, keys: keysFrom(g.keys),
    manual: limitsFrom(g.manual, '手动练习'), player: g.playerEnabled ? limitsFrom(g.player, '播放器参数') : null});
}
function requestFrom(draft: Draft, document: NoteDocument): NoteArrangementRequest {
  const voices = new Set(document.voices.map(voice => voice.id));
  const selected = draft.target === 'game' ? draft.game.criticalVoices : draft.piano.melodyVoices;
  if (selected.some(id => !voices.has(id))) throw new Error('源声部已变化，请重新选择声部');
  if (draft.target === 'game') {
    const g = draft.game;
    if (!g.includedVoices.length) throw new Error('请明确选择至少一个参与游戏适配的声部');
    if (g.includedVoices.some(id => !voices.has(id))) throw new Error('参与声部已变化，请重新选择声部');
    if (g.criticalVoices.some(id => !g.includedVoices.includes(id))) throw new Error('关键声部必须参与本次适配，请重新选择');
    if (g.mode === 'player-data' && !g.playerEnabled) throw new Error('未提供播放器限制，请选择手动练习');
    const profile = profileFrom(g);
    return {kind: 'game', profile, mode: g.mode, transposeSemitones: numberInput(g.transpose, '整曲移调'),
      octavePolicy: g.octave, chordPolicy: g.chord, splitIntervalSec: numberInput(g.splitInterval, '拆分间隔'),
      simplifyTiming: g.chord === 'simplify' && g.simplifyTiming, includedVoiceIds: [...g.includedVoices],
      criticalNoteIds: document.notes.filter(note => g.criticalVoices.includes(note.voiceId)).map(note => note.id),
      voicePriority: [...g.criticalVoices, ...document.voices.map(v => v.id).filter(id => g.includedVoices.includes(id) && !g.criticalVoices.includes(id))],
      pedalPolicy: g.pedal};
  }
  const p = draft.piano;
  if (!p.melodyVoices.length) throw new Error('请选择至少一个旋律声部');
  let simplifyRange: {startSec: number; endSec: number} | null = null;
  if (p.mode === 'basic-solo' && p.simplify) {
    const startSec = numberInput(p.rangeStart, '左手简化开始秒'), endSec = numberInput(p.rangeEnd, '左手简化结束秒');
    if (startSec < 0 || endSec <= startSec || endSec > document.durationSec) throw new Error('左手简化区间须在源文档内，结束晚于开始');
    simplifyRange = {startSec, endSec};
  }
  return {kind: 'piano', mode: p.mode, melodyVoiceIds: p.melodyVoices,
    harmonyBasis: {kind: 'user-input', note: p.harmonyNote},
    harmony: p.mode === 'basic-solo' ? harmonyFrom(p.harmony, document.durationSec) : [],
    leftPattern: p.pattern, simplifyRange, right: handFrom(p.right, '右手'), left: handFrom(p.left, '左手'),
    allowHandCrossing: p.crossing, pedalPolicy: p.pedal};
}
function readableError(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function readbackMatches(project: Project, bound: BoundPreview): boolean {
  const c = bound.prepared.command;
  return project.id === bound.projectId && project.version > bound.version &&
    project.activeBranchId === c.branchId &&
    project.revisions.some(r => r.id === c.revisionId && r.parentRevisionId === c.sourceRevisionId &&
      r.composition.noteDocument?.id === c.documentId) &&
    project.branches.some(b => b.id === c.branchId && b.parentRevisionId === c.sourceRevisionId &&
      b.working.noteDocument?.id === c.documentId);
}

function LimitsForm({title, value, onChange}: {title: string; value: LimitDraft; onChange: (value: LimitDraft) => void}) {
  useLocale();
  return <div>
    <h4>{title}</h4>
    <div className="config-fields">
      <label className="field"><span>{t("持键方式")}</span><select value={value.holdMode}
        onChange={e => onChange({...value, holdMode: e.target.value})}>
        <option value="hold">{t("保留音符持键时长")}</option><option value="trigger">{t("使用固定触发时长")}</option>
      </select></label>
      {numericLimits.map(f => <label className="field" key={f.key}><span>{m(f.label)}</span>
        <input type="number" step={f.step} value={value[f.key]} onChange={e => onChange({...value, [f.key]: e.target.value})}/>
      </label>)}
    </div>
  </div>;
}
function HandForm({title, value, onChange}: {title: string; value: HandDraft; onChange: (value: HandDraft) => void}) {
  useLocale();
  return <div><h4>{title}</h4><div className="config-fields">
    <label className="field"><span>{t("最低音（如 A0）")}</span><input value={value.minPitch} maxLength={8}
      onChange={e => onChange({...value, minPitch: e.target.value})}/></label>
    <label className="field"><span>{t("最高音（如 C8）")}</span><input value={value.maxPitch} maxLength={8}
      onChange={e => onChange({...value, maxPitch: e.target.value})}/></label>
    {handNumbers.map(f => <label className="field" key={f.key}><span>{m(f.label)}</span><input type="number" step={f.step}
      value={value[f.key]} onChange={e => onChange({...value, [f.key]: e.target.value})}/></label>)}
  </div></div>;
}
function VoicePicker({title, voices, document, value, onChange}: {
  title: string; voices: NoteVoice[]; document: NoteDocument | undefined; value: string[]; onChange: (ids: string[]) => void;
}) {
  useLocale();
  const counts = new Map<string, number>();
  for (const note of document?.notes ?? []) counts.set(note.voiceId, (counts.get(note.voiceId) ?? 0) + 1);
  return <div><h4>{title}</h4>{!voices.length ? <p className="hint">{t("先选择源快照后显示声部。")}</p> :
    <div className="nr-actions">{voices.map(voice => <label key={voice.id}>
      <input type="checkbox" checked={value.includes(voice.id)}
        onChange={e => onChange(e.target.checked ? [...value, voice.id] : value.filter(id => id !== voice.id))}/>{t("{value1}{value2}（{value3}音）", {value1: uiValue(' '), value2: uiValue(voice.name), value3: uiValue(counts.get(voice.id) ?? 0)})}</label>)}</div>}</div>;
}
function Pager({page, count, onChange, noun}: {page: number; count: number; onChange: (page: number) => void; noun: string}) {
  useLocale();
  const pages = Math.ceil(count / PAGE_SIZE);
  if (pages <= 1) return null;
  return <div className="nr-actions"><button type="button" disabled={page === 0} onClick={() => onChange(page - 1)}>{t("上一页{value1}", {value1: uiValue(m(noun))})}</button>
    <span>{page + 1} / {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>{t("下一页{value1}", {value1: uiValue(m(noun))})}</button></div>;
}
function NoteIds({ids}: {ids: string[]}) {
  useLocale();
  const [page, setPage] = useState(0);
  const size = 50, pages = Math.ceil(ids.length / size), current = Math.min(page, Math.max(0, pages - 1));
  if (!ids.length) return <p className="hint">{t("涉及整个区间，未指定单个音符。")}</p>;
  return <details><summary>{t("涉及音符 ID（{value1}个）", {value1: uiValue(ids.length)})}</summary>
    <pre style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{ids.slice(current * size, (current + 1) * size).join('\n')}</pre>
    {pages > 1 && <div className="nr-actions"><button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>{t("上一组 ID")}</button>
      <span>{current + 1} / {pages}</span><button type="button" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>{t("下一组 ID")}</button></div>}
  </details>;
}
function changeState(change: NoteChange, side: 'before' | 'after', document: NoteDocument): string {
  if (change.kind === 'pedal_omitted') return side === 'before' ? '踏板事件，时间见源踏板事件表' : '该踏板事件未保留';
  const id = side === 'before' ? change.sourceNoteId : change.outputNoteId;
  const note = id ? document.notes.find(n => n.id === id) : undefined;
  const state = {...note, ...change[side]};
  const parts: string[] = [];
  if (state.pitch !== undefined) parts.push(pitchName(state.pitch));
  if (state.startSec !== undefined) parts.push(String(state.startSec) + (state.durationSec !== undefined ? '—' + String(state.startSec + state.durationSec) : '') + '秒');
  else if (state.durationSec !== undefined) parts.push('时长' + String(state.durationSec) + '秒');
  if (state.voiceId) parts.push('声部 ' + (document.voices.find(v => v.id === state.voiceId)?.name ?? state.voiceId));
  return parts.join(' · ') || (side === 'before' && !change.sourceNoteId ? '新增或踏板处理，时间见说明' : side === 'after' && !change.outputNoteId ? '未保留输出音符，时间见说明' : '时间与音高见说明');
}
function keySheetHeader(request: NoteArrangementRequest, sourceName: string): string[] {
  if (request.kind !== 'game') return [];
  const p = request.profile;
  return [p.name + ' · ' + p.game + ' ' + p.instrument + ' · 配置未验证（' + p.gameVersion + '）',
    '来源快照：' + sourceName + ' · 整曲移调 ' + request.transposeSemitones + ' 半音 · ' +
      (request.mode === 'manual-practice' ? '手动练习' : '通用播放器事件预览'),
    ...(request.includedVoiceIds ? ['本次参与声部 ID：' + request.includedVoiceIds.join('、') + '；其他声部整音省略，原始来源保留。'] : []),
    ...(request.simplifyTiming ? ['本次明确允许省略触发过密的非关键音；其余音符起音不移动。'] : []),
    '括号内为同时按下的键，从低到高。'];
}
function KeySheetView({events, document, header, fileName, note}: {
  events: GameKeyEvent[]; document: NoteDocument; header: string[]; fileName: string; note?: string;
}) {
  useLocale();
  const headerText = header.join('\n');
  const sheet = useMemo(() => buildKeySheet(events, document, headerText ? headerText.split('\n') : []), [events, document, headerText]);
  function save() {
    const url = URL.createObjectURL(new Blob([sheet.text], {type: 'text/plain;charset=utf-8'}));
    const link = window.document.createElement('a');
    link.href = url; link.download = fileName.replace(/[\\/:*?"<>|]+/g, '_') + '.txt'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return <details open><summary>{t("按键谱（{value1}个按键事件，{value2}行）", {value1: uiValue(events.length), value2: uiValue(sheet.lines.length)})}</summary>
    <p className="hint">{sheet.grouping === 'measure' ? t("按已确认的速度和拍号分小节。") : t("速度或拍号未确认，按1秒以上的停顿分行，行首为时间。")}
      {note ? ' ' + m(note) : ''}</p>
    <textarea readOnly rows={Math.min(16, sheet.lines.length + header.length + 2)} value={sheet.text.split('\n').map(line => m(line)).join('\n')} spellCheck={false}
      aria-label={t("按键谱文本")} style={{width: '100%', fontFamily: 'monospace'}}/>
    <div className="nr-actions"><button type="button" onClick={save} disabled={!events.length}>{t("保存按键谱 .txt")}</button></div>
  </details>;
}
function PreviewDetails({bound}: {bound: BoundPreview}) {
  useLocale();
  const [conflictPage, setConflictPage] = useState(0), [changePage, setChangePage] = useState(0), [pedalPage, setPedalPage] = useState(0);
  const {preview} = bound.prepared;
  const labels: Record<NoteChange['kind'], string> = {transpose: '移调', octave: '八度调整', simplify: '简化',
    split: '分开起音', duration: '时长变化', voice: '声部变化', generate: '新增音符', omit: '省略', pedal_omitted: '忽略踏板'};
  return <div>
    <h4>{t("冲突与复核（{value1}项）", {value1: uiValue(preview.conflicts.length)})}</h4>
    {!preview.conflicts.length && <p className="hint">{t("当前规则未报告冲突，仍需人工核对。")}</p>}
    <ol start={conflictPage * PAGE_SIZE + 1}>{preview.conflicts.slice(conflictPage * PAGE_SIZE, (conflictPage + 1) * PAGE_SIZE).map((c, i) =>
      <li key={conflictPage * PAGE_SIZE + i}>
        <p><strong>{c.severity === 'error' ? t("错误") : t("需复核")}</strong>{t(" · {value1}—{value2}秒：{value3}", {value1: uiValue(String(c.startSec)), value2: uiValue(String(c.endSec)), value3: uiValue(displayMessage(c.message))})}</p>
        <NoteIds ids={c.noteIds}/>
        {!!c.suggestions.length && <ul aria-label={t("处理建议")}>{c.suggestions.map((s, j) => <li key={j}>{m(s)}</li>)}</ul>}
      </li>)}</ol>
    <Pager page={conflictPage} count={preview.conflicts.length} onChange={setConflictPage} noun={t("复核")}/>
    <details><summary>{t("具体改动（{value1}项）", {value1: uiValue(preview.changes.length)})}</summary>
      {!preview.changes.length && <p className="hint">{t("未报告改动。")}</p>}
      <ol start={changePage * PAGE_SIZE + 1}>{preview.changes.slice(changePage * PAGE_SIZE, (changePage + 1) * PAGE_SIZE).map((c, i) =>
        <li key={changePage * PAGE_SIZE + i}>
          <p><strong>{m(labels[c.kind])}</strong>{t("：{value1}", {value1: uiValue(m(c.reason))})}</p>
          <p className="hint">{t("原音：{value1}", {value1: uiValue(m(changeState(c, 'before', bound.source)))})}<br/>{t("结果：{value1}", {value1: uiValue(m(changeState(c, 'after', preview.document ?? bound.source)))})}</p>
          <p className="hint" style={{overflowWrap: 'anywhere'}}>{t("源音符 ID：{value1}", {value1: uiValue(c.sourceNoteId ?? t("无"))})}<br/>{t("结果音符 ID：{value1}", {value1: uiValue(c.outputNoteId ?? t("无"))})}</p>
        </li>)}</ol>
      <Pager page={changePage} count={preview.changes.length} onChange={setChangePage} noun={t("改动")}/>
    </details>
    {preview.changes.some(c => c.kind === 'pedal_omitted') && !!bound.source.pedal.length && <details><summary>{t("源踏板事件时间表（{value1}项）", {value1: uiValue(bound.source.pedal.length)})}</summary>
      <p className="hint">{t("按改动说明中的踏板事件 ID 对照；此表保留全部源事件，未把它们都标成已忽略。")}</p>
      <ol start={pedalPage * PAGE_SIZE + 1}>{bound.source.pedal.slice(pedalPage * PAGE_SIZE, (pedalPage + 1) * PAGE_SIZE).map(event => <li key={event.id} style={{overflowWrap: 'anywhere'}}>{t("{value1}秒 · 事件 ID {value2} · 声部 {value3} · 踏板{value4}，值{value5}", {value1: uiValue(String(event.timeSec)), value2: uiValue(event.id), value3: uiValue(bound.source.voices.find(v => v.id === event.voiceId)?.name ?? event.voiceId), value4: uiValue(event.controller ?? 64), value5: uiValue(event.value)})}</li>)}</ol><Pager page={pedalPage} count={bound.source.pedal.length} onChange={setPedalPage} noun={t("踏板")}/>
    </details>}
  </div>;
}

/** Parent key must include library root/id, project id and active branch (not version).
 * The parent callback must reject failures and guard the same library/project/version. */
export function ArrangementPanel({project, disabled = false, onArrange, preferredTarget, fixedTarget, presetIds, compact = false, onBusyChange}: {
  project: Project; disabled?: boolean; preferredTarget?:'game'|'piano'; fixedTarget?:'game'|'piano'; presetIds?:readonly string[]; onArrange: (command: ArrangeCommand) => Promise<unknown>;
  compact?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const locale=useLocale();
  const availablePresets=useMemo(()=>GAME_PRESETS.filter(preset=>!presetIds||presetIds.includes(preset.id)),[presetIds]);
  const composition = project.branches.find(b => b.id === project.activeBranchId)?.working;
  const savedDocument = composition?.noteDocument, savedRecord = composition?.noteArrangement;
  const [draft, setDraft] = useState<Draft>(() => {
    const value = initialDraft();
    if(fixedTarget||preferredTarget)value.target=(fixedTarget||preferredTarget)!;
    else if (composition?.category === 'piano') value.target = 'piano';
    return value;
  });
  const [preview, setPreview] = useState<BoundPreview | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [issue, setIssue] = useState(''), [status, setStatus] = useState('');
  const [transposition, setTransposition] = useState<{binding: string; options: TranspositionOption[]} | null>(null);
  const previewRef = useRef<BoundPreview | null>(null), pendingRef = useRef<Pending | null>(null);
  const lock = useRef<Busy>(null), serial = useRef(0), live = useRef(false);
  let sources: Revision[] = [], sourceIssue = '';
  try { sources = arrangementSources(project); } catch (error) { sourceIssue = readableError(error); }
  const source = sources.find(r => r.id === draft.sourceId), document = source?.composition.noteDocument;
  const voices = document?.voices ?? [];
  // Snapshots are immutable. Cache their full content and the input binding across playback renders.
  const sourceBinding = useMemo(() => canonicalJson(source ?? null), [source, source?.composition.noteDocument, project.version]);
  const inputBinding = useMemo(() => canonicalJson(draft), [draft]);
  const binding = useMemo(() => canonicalJson([project.id, project.version, project.activeBranchId, sourceBinding, inputBinding]),
    [project.id, project.version, project.activeBranchId, sourceBinding, inputBinding]);
  // arrangementIsCurrent consumes only the document and record; do not hash on every playback frame.
  const savedState = useMemo(() => {
    if (!composition || !savedRecord) return {current: false, issue: ''};
    if (!savedDocument) return {current: false, issue: '当前分支的音符文档暂不可见'};
    try {return {current: arrangementIsCurrent(composition), issue: ''};}
    catch (error) {return {current: false, issue: readableError(error)};}
  }, [savedDocument, savedRecord]);
  const savedSource = savedRecord ? project.revisions.find(r => r.id === savedRecord.sourceRevisionId) : undefined;
  const savedResult = savedRecord ? project.revisions.find(r => r.id === savedRecord.resultRevisionId) : undefined;
  const latest = useRef({project, disabled, onArrange, binding});
  latest.current = {project, disabled, onArrange, binding};
  const current = !!preview && preview.binding === binding;
  const errors = preview?.prepared.preview.conflicts.filter(c => c.severity === 'error') ?? [];
  const submitReady = current && !!preview?.prepared.preview.document && !!preview.prepared.record && !errors.length;
  const locked = disabled || busy !== null || pending !== null;
  const ownBusy = busy !== null || pending !== null;
  const busyChangeRef = useRef(onBusyChange);
  busyChangeRef.current = onBusyChange;
  useEffect(() => {onBusyChange?.(ownBusy);}, [onBusyChange, ownBusy]);
  useEffect(() => () => {busyChangeRef.current?.(false);}, []);

  function invalidate(message = '') {
    const had = previewRef.current !== null;
    previewRef.current = null; setPreview(null); setIssue('');
    if (message || had) setStatus(message || '输入已变化，请重新预览。');
    else setStatus('');
  }
  function edit(update: (previous: Draft) => Draft) {
    if (lock.current !== null || pendingRef.current || latest.current.disabled) return;
    invalidate(); setDraft(update);
  }
  function game(update: Partial<GameDraft>) { edit(d => ({...d, game: {...d.game, ...update}})); }
  function piano(update: Partial<PianoDraft>) { edit(d => ({...d, piano: {...d.piano, ...update}})); }
  function finishPending(request: Pending, message: string, error = false) {
    if (!live.current || pendingRef.current?.token !== request.token) return;
    pendingRef.current = null; lock.current = null; setPending(null); setBusy(null);
    previewRef.current = null; setPreview(null);
    if (error) {setIssue(message); setStatus('');} else {setIssue(''); setStatus(message);}
  }

  useEffect(() => {
    live.current = true;
    return () => {live.current = false; serial.current++; previewRef.current = null; pendingRef.current = null; lock.current = null;};
  }, []);
  useLayoutEffect(() => {
    const saved = previewRef.current;
    if (saved && saved.binding !== binding) {
      previewRef.current = null; setPreview(null); setIssue('');
      setStatus('工程、源快照或设置已变化，请重新预览。');
    }
    const request = pendingRef.current;
    if (request?.phase === 'readback') {
      if (readbackMatches(project, request.bound)) finishPending(request, '已从工程回读确认新的改编分支。');
      else if (binding !== request.bound.binding) finishPending(request, '工程已变化，尚未确认对应结果；输入已保留，请检查工程后重新预览。', true);
    }
  });

  async function importProfile(file: File) {
    if (lock.current !== null || pendingRef.current || latest.current.disabled) return;
    invalidate();
    const token = ++serial.current, before = latest.current.binding;
    lock.current = 'import'; setBusy('import'); setStatus('正在读取本地配置…');
    try {
      if (file.size > PROFILE_BYTES) throw new Error('配置文件须不超过128KiB');
      const text = await file.text();
      if (new TextEncoder().encode(text).byteLength > PROFILE_BYTES) throw new Error('配置内容超过128KiB');
      const profile = parseGameProfile(JSON.parse(text)); // Strict parser rejects unknown fields and verified claims.
      const keyText = profile.keys.map(k => k.id + ' ' + pitchName(k.pitch) + (k.label === k.id ? '' : ' ' + k.label)).join('\n');
      if (canonicalJson(keysFrom(keyText)) !== canonicalJson(profile.keys)) throw new Error('按键显示名称须为单行，不能含首尾或连续空白；本次导入未应用');
      if (!live.current || serial.current !== token) return;
      if (latest.current.binding !== before || latest.current.disabled) throw new Error('读取期间工程或设置已变化，未应用配置，请重新导入');
      setDraft(d => ({...d, game: {...d.game, id: profile.id, name: profile.name, game: profile.game,
        gameVersion: profile.gameVersion, instrument: profile.instrument, sourceNote: profile.sourceNote,
        keys: keyText,
        manual: limitDraft(profile.manual), player: profile.player ? limitDraft(profile.player) : d.game.player,
        playerEnabled: profile.player !== null, mode: profile.player === null ? 'manual-practice' : d.game.mode}}));
      setIssue(''); setStatus('配置已导入，仍为未验证；请核对按键和两种模式的限制后预览。');
    } catch (error) {if (live.current && serial.current === token) {setIssue(readableError(error)); setStatus('导入未应用，原输入已保留。');}}
    finally {if (serial.current === token) {lock.current = null; if (live.current) setBusy(null);}}
  }
  function makePreview() {
    if (lock.current !== null || pendingRef.current || latest.current.disabled) return;
    lock.current = 'preview'; setBusy('preview'); invalidate();
    try {
      if (!source || !document) throw new Error('请选择固定的原曲校订快照');
      const request = requestFrom(draft, document);
      const name = draft.name.trim() || source.name + (draft.target === 'game' ? ' · 游戏改编' : ' · 钢琴改编');
      const command: ArrangeCommand = {sourceRevisionId: source.id, arrangementId: uid(), documentId: uid(),
        revisionId: uid(), branchId: uid(), name, request};
      const prepared = prepareNoteArrangement(project, command);
      const bound: BoundPreview = {prepared, binding, source: structuredClone(document), projectId: project.id, version: project.version};
      previewRef.current = bound; setPreview(bound);
      const errorCount = prepared.preview.conflicts.filter(c => c.severity === 'error').length;
      setStatus(errorCount || !prepared.preview.document || !prepared.record
        ? '预览含错误或没有可提交结果，请修改输入后重新预览。'
        : '预览已固定，尚未写入工程；请逐项查看改动和待复核事项。');
    } catch (error) {setIssue(readableError(error)); setStatus('预览未生成，当前输入已保留。');}
    finally {lock.current = null; setBusy(null);}
  }
  async function submit() {
    const bound = previewRef.current, now = latest.current;
    if (lock.current !== null || pendingRef.current || now.disabled) return;
    if (!bound || bound.binding !== now.binding) {invalidate('预览已失效，请重新预览。'); return;}
    const result = bound.prepared;
    if (!result.preview.document || !result.record || result.preview.conflicts.some(c => c.severity === 'error')) {
      setIssue('当前预览含错误或没有可提交结果。'); return;
    }
    const request: Pending = {token: ++serial.current, bound, phase: 'sending'};
    pendingRef.current = request; lock.current = 'submit'; setPending(request); setBusy('submit'); setIssue(''); setStatus('正在提交固定的预览…');
    const dispatch = now.onArrange;
    try {
      // Never rerun preparation or allocate IDs here. Pass a copy so callbacks cannot mutate the retained command.
      await dispatch(structuredClone(result.command));
      if (!live.current || pendingRef.current?.token !== request.token) return;
      const waiting: Pending = {...request, phase: 'readback'};
      pendingRef.current = waiting; setPending(waiting); setStatus('提交请求已返回，等待工程回读；尚未确认保存。');
    } catch (error) {
      if (!live.current || pendingRef.current?.token !== request.token) return;
      pendingRef.current = null; lock.current = null; setPending(null); setBusy(null);
      setIssue('提交失败，输入已保留：' + readableError(error)); setStatus('');
      if (latest.current.binding !== bound.binding) {previewRef.current = null; setPreview(null);}
    }
  }

  const g = draft.game, p = draft.piano;
  const selectedPreset=useMemo(()=>{
    try {
      const profile=canonicalJson(profileFrom(g));
      const preset=availablePresets.find(item=>canonicalJson(item.profile)===profile);
      if(preset)return preset.id;
    } catch {
      // Matching is only presentation; existing preview validation still reports invalid inputs.
    }
    const fields=(value:GameDraft)=>[value.id,value.name,value.game,value.gameVersion,value.instrument,value.sourceNote,
      value.keys,value.manual,value.playerEnabled,value.playerEnabled?value.player:null];
    return canonicalJson(fields(g))===canonicalJson(fields(initialDraft().game))?'':'custom';
  },[g,availablePresets]);
  // Suggestions consider only participating notes and never change the immutable source.
  const transpositionBinding = canonicalJson([sourceBinding, g.keys, g.octave, g.criticalVoices, g.includedVoices]);
  const transpositionOptions = transposition?.binding === transpositionBinding ? transposition.options : null;
  function suggestTransposition() {
    try {
      if (!document) throw new Error('请选择固定的原曲校订快照');
      if (!g.includedVoices.length || g.includedVoices.some(id => !document.voices.some(voice => voice.id === id))) throw new Error('请明确选择当前来源中参与适配的声部');
      const includedDocument: NoteDocument = {...document, notes: document.notes.filter(note => g.includedVoices.includes(note.voiceId))};
      delete includedDocument.score;
      const critical = includedDocument.notes.filter(note => g.criticalVoices.includes(note.voiceId)).map(note => note.id);
      setTransposition({binding: transpositionBinding,
        options: suggestGameTransposition(includedDocument, profileFrom(g), g.octave, critical)});
      setIssue('');
    } catch (error) {setTransposition(null); setIssue(readableError(error));}
  }
  return <section className="category-config" aria-label={t("音符改编")} aria-busy={busy !== null || pending !== null}>
    <h3>{t("从固定校订快照生成改编预览")}</h3>
    <p className="hint">{t("先选来源和规则，再点预览。提交会创建独立分支；游戏键位和规则均未验证，钢琴参数也不保证真人可演奏。")}</p>
    {savedRecord && (!fixedTarget || savedRecord.request.kind === fixedTarget) && <div aria-label={t("当前分支的改编记录")}>
      <h4>{t("当前分支的改编记录 · {value1}", {value1: uiValue(savedRecord.request.kind === 'piano' ? t("钢琴") : savedRecord.request.kind === 'guzheng' ? t("古筝") : t("游戏乐器"))})}</h4>
      <p className="hint">{t("固定来源：{value1}", {value1: uiValue(savedSource?.name ?? t("来源快照暂不可见"))})}<br/>{t("生成结果：{value1} · {value2}", {value1: uiValue(savedResult?.name ?? t("结果快照暂不可见")), value2: uiValue(savedDocument ? t("当前文档{value1}个音符、{value2}个声部。", {value1: uiValue(savedDocument.notes.length), value2: uiValue(savedDocument.voices.length)}) : t("当前音符文档暂不可见。"))})}<br/>{t("生成时记录了{value1}项改动、{value2}项复核事项。", {value1: uiValue(savedRecord.changes.length), value2: uiValue(savedRecord.conflicts.length)})}</p>
      {savedState.issue ? <p className="nr-error" role="alert">{t("无法核对当前文档与生成记录：{value1}", {value1: uiValue(m(savedState.issue))})}</p> :
        <p className="hint">{savedState.current ? t("当前文档与生成时结果一致，仍需人工复核。") :
          t("当前文档与生成时结果不同；该记录仅说明生成时采用的规则，不代表当前约束仍满足。")}</p>}
      {savedRecord.request.kind === 'game' && savedRecord.gameEvents && savedDocument && savedState.current && !savedState.issue &&
        <KeySheetView events={savedRecord.gameEvents} document={savedDocument}
          header={keySheetHeader(savedRecord.request, savedSource?.name ?? '来源快照暂不可见')}
          fileName={(savedResult?.name ?? '游戏改编') + '-按键谱'}
          note={t("按键谱来自生成记录，与当前文档一致。")}/>}
      {savedRecord.request.kind === 'game' && (!savedState.current || !!savedState.issue) &&
        <p role="status" className="nr-notice">{t("音符或节奏已修改，旧按键谱已停用。请从固定校订快照重新生成游戏候选，再查看和保存按键谱。")}</p>}
      <details><summary>{t("固定来源与结果标识")}</summary>
        <p className="hint" style={{overflowWrap: 'anywhere'}}>{t("源快照 ID：{value1}", {value1: uiValue(savedRecord.sourceRevisionId)})}<br/>{t("结果快照 ID：{value1}", {value1: uiValue(savedRecord.resultRevisionId)})}<br/>{t("生成文档 ID：{value1}", {value1: uiValue(savedRecord.documentId)})}</p>
      </details>
    </div>}
    {!!sourceIssue && <p className="nr-error" role="alert">{displayMessage(sourceIssue)}</p>}
    {!sources.length && <p className="hint">{t("暂无可用的原曲校订快照。请先校订并保存音符快照；游戏及既有改编结果不会用作来源。")}</p>}
    <fieldset disabled={locked} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
      <legend>{t("来源与目标")}</legend>
      <div className="config-fields">
        <label className="field"><span>{t("固定校订快照")}</span><select value={draft.sourceId}
          onChange={e => {const id = e.target.value,protectedVoices=sources.find(r=>r.id===id)?.composition.noteDocument?.voices.map(v=>v.id)??[]; edit(d => ({...d, sourceId: id, game: {...d.game, criticalVoices: protectedVoices, includedVoices: protectedVoices, simplifyTiming: false}, piano: {...d.piano, melodyVoices: []}}));}}>
          <option value="">{t("请选择来源")}</option>
          {sources.map(r => <option key={r.id} value={r.id}>{r.name} · {r.createdAt}</option>)}
          {!!draft.sourceId && !source && <option value={draft.sourceId}>{t("原选择已不可用，请重新选择")}</option>}
        </select></label>
        {!fixedTarget&&<label className="field"><span>{t("改编目标")}</span><select value={draft.target}
          onChange={e => {const target = e.target.value as Draft['target']; edit(d => ({...d, target}));}}>
          <option value="game">{t("游戏乐器")}</option><option value="piano">{t("钢琴")}</option>
        </select></label>}
        <label className="field" style={{flex: 1}}><span>{t("新分支名称（留空按来源和目标命名）")}</span><input maxLength={200} value={draft.name}
          onChange={e => {const name = e.target.value; edit(d => ({...d, name}));}}/></label>
      </div>
      {document && <p className="hint">{t("来源含{value1}个音符、{value2}个声部，区间0—{value3}秒。选择固定快照不会改动原分支。", {value1: uiValue(document.notes.length), value2: uiValue(voices.length), value3: uiValue(String(document.durationSec))})}</p>}
      {draft.target === 'game' ? <>
        <VoicePicker title={t("参与本次游戏适配的声部")} voices={voices} document={document} value={g.includedVoices}
          onChange={ids => game({includedVoices: ids, criticalVoices: g.criticalVoices.filter(id => ids.includes(id))})}/>
        <p className="hint">{t("新选来源默认包含全部声部。取消参与会整音省略该声部的音符，并取消本次关键保护；原曲校订快照仍完整保留。{value1}", {value1: uiValue(document && t(" 当前未参与：{value1}（{value2} 音）。", {value1: uiValue(voices.filter(voice => !g.includedVoices.includes(voice.id)).map(voice => voice.name).join('、') || t("无")), value2: uiValue(document.notes.filter(note => !g.includedVoices.includes(note.voiceId)).length)}))})}</p>
        <h4>{t("游戏配置 · 未验证")}</h4>
        <p className="hint">{t("可载入原神乐器预设，或按目标游戏、版本和乐器自行填写。预设键位取自公开整理资料，尚未在游戏内实测；所有数字都是可编辑的规则假设。")}</p>
        <div className="config-fields">
          <label className="field"><span>{t("载入预设")}</span><select value={selectedPreset} onChange={e => {
            const preset = availablePresets.find(item => item.id === e.target.value);
            if (!preset) return;
            const profile = preset.profile;
            game({id: profile.id, name: profile.name, game: profile.game, gameVersion: profile.gameVersion,
              instrument: profile.instrument, sourceNote: profile.sourceNote,
              keys: profile.keys.map(k => k.id + ' ' + pitchName(k.pitch) + (k.label === k.id ? '' : ' ' + k.label)).join('\n'),
              manual: limitDraft(profile.manual), playerEnabled: false, mode: 'manual-practice'});
            setStatus('已载入' + preset.title + '；请核对键位与限制后预览。');
          }}>
            <option value="" disabled>{t("选择预设…")}</option>
            <option value="custom" disabled>{{zh:'自定义配置（已修改）',en:'Custom configuration (modified)',es:'Configuración personalizada (modificada)'}[locale]}</option>
            {availablePresets.map(item => <option key={item.id} value={item.id}>{m(item.title)}</option>)}
          </select></label>
        </div>
        <AdvancedSettings compact={compact}><div className="config-fields">
          <label className="field"><span>{t("配置名称")}</span><input value={g.name} maxLength={200} onChange={e => game({name: e.target.value})}/></label>
          <label className="field"><span>{t("游戏名称")}</span><input value={g.game} maxLength={200} onChange={e => game({game: e.target.value})}/></label>
          <label className="field"><span>{t("游戏版本")}</span><input value={g.gameVersion} maxLength={200} onChange={e => game({gameVersion: e.target.value})}/></label>
          <label className="field"><span>{t("乐器名称")}</span><input value={g.instrument} maxLength={200} onChange={e => game({instrument: e.target.value})}/></label>
          <label className="field"><span>{t("导入自定义配置 JSON（≤128KiB）")}</span><input type="file" accept=".json,application/json"
            onChange={e => {const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void importProfile(file);}}/></label>
        </div>
        <label className="field"><span>{t("按键映射：每行「按键标识 音名 [显示名称]」")}</span>
          <textarea rows={6} value={g.keys} maxLength={PROFILE_BYTES} spellCheck={false} placeholder={'Q C4\nW D4'}
            onChange={e => game({keys: e.target.value})}/>
        </label>
        <p className="hint">{t("空白时的 Q C4 仅为格式示例；C4=60，可写C#4或Db4。标识使用字母、数字或连字符。")}</p>
        <label className="field"><span>{t("参数来源和待验证事项")}</span><textarea rows={2} value={g.sourceNote} maxLength={2000}
          onChange={e => game({sourceNote: e.target.value})}/></label>
        <LimitsForm title={t("手动练习限制")} value={g.manual} onChange={value => game({manual: value})}/>
        <label><input type="checkbox" checked={g.playerEnabled}
          onChange={e => game({playerEnabled: e.target.checked, ...(e.target.checked ? {} : {mode: 'manual-practice' as const})})}/>{t("{value1}另行提供播放器参数（仍未验证）", {value1: uiValue(' ')})}</label>
        {g.playerEnabled ? <LimitsForm title={t("播放器参数，独立于手动限制")} value={g.player} onChange={value => game({player: value})}/> :
          <p className="hint">{t("未提供播放器限制，播放器模式不可用。")}</p>}
        <p className="hint">{t("播放器模式只预览通用按键事件，不声明任何实际播放器可用，也不导出播放器文件。")}</p>
        <div className="config-fields">
          <label className="field"><span>{t("用途")}</span><select value={g.mode} onChange={e => game({mode: e.target.value as GameDraft['mode']})}>
            <option value="manual-practice">{t("手动练习")}</option><option value="player-data" disabled={!g.playerEnabled}>{t("通用播放器事件预览")}</option>
          </select></label>
          <label className="field"><span>{t("整曲移调（半音）")}</span><input type="number" step="1" value={g.transpose} onChange={e => game({transpose: e.target.value})}/></label>
          <label className="field"><span>{t("八度策略")}</span><select value={g.octave} onChange={e => game({octave: e.target.value as GameDraft['octave']})}>
            <option value="none">{t("保持移调后音高")}</option><option value="fit">{t("允许同音级八度拟合")}</option>
          </select></label>
          <label className="field"><span>{t("和弦策略")}</span><select value={g.chord} onChange={e => {const chord = e.target.value as GameDraft['chord']; game({chord, ...(chord === 'simplify' ? {} : {simplifyTiming: false})});}}>
            <option value="keep">{t("保留并检查全部音符")}</option><option value="simplify">{t("允许简化非关键音（含省略无键位的非关键音）")}</option><option value="split">{t("按间隔分开起音")}</option>
          </select></label>
          <label className="field"><span>{t("分开起音间隔（秒）")}</span><input type="number" step="0.01" value={g.splitInterval}
            onChange={e => game({splitInterval: e.target.value})}/></label>
          <label className="field"><span>{t("踏板策略")}</span><select value={g.pedal} onChange={e => game({pedal: e.target.value as GameDraft['pedal']})}>
            <option value="reject">{t("有踏板时阻止生成")}</option><option value="omit">{t("明确忽略踏板并记录")}</option>
          </select></label>
        </div>
        <label><input type="checkbox" checked={g.chord === 'simplify' && g.simplifyTiming} disabled={g.chord !== 'simplify'}
          onChange={event => game({simplifyTiming: event.target.checked})}/>{t("{value1}允许省略触发过密的非关键音（不移动其余音符）", {value1: uiValue(' ')})}</label>
        <p className="hint">{t("默认关闭，仅在明确允许简化时可选。开启后可整音省略起音过密或同键释放间隔不足的非关键音，关键音和原限制仍须满足；每次省略会列入具体改动。")}</p>
        <div className="nr-actions"><button type="button" onClick={suggestTransposition} disabled={!document}>{t("建议整曲移调")}</button></div>
        {transpositionOptions && <div aria-label={t("整曲移调建议")}>
          <p className="hint">{t("只按参与声部、当前键位、八度策略和关键声部计算：先看无键位的关键音最少，再看有键位的时长最多，再取移动较小者。只是建议，采用后仍需预览。")}</p>
          <ol>{transpositionOptions.map(option => <li key={option.semitones}>{t("整曲移调 {value1}{value2} 半音：{value3}/{value4} 个音有键位 （时长 {value5}%）{value6}{value7}", {value1: uiValue(option.semitones > 0 ? '+' : ''), value2: uiValue(option.semitones), value3: uiValue(option.mappedNotes), value4: uiValue(option.totalNotes), value5: uiValue((option.mappedDurationShare * 100).toFixed(1)), value6: uiValue(option.unmappableCriticalNoteIds.length ? t("，无键位关键音 {value1} 个", {value1: uiValue(option.unmappableCriticalNoteIds.length)}) : t("，关键音都有键位")), value7: uiValue(' ')})}<button type="button" disabled={String(option.semitones) === g.transpose.trim()}
              onClick={() => game({transpose: String(option.semitones)})}>{String(option.semitones) === g.transpose.trim() ? t("已采用") : t("采用")}</button>
            {!!option.unmappableNoteIds.length && <NoteIds ids={option.unmappableNoteIds}/>}
          </li>)}</ol>
        </div>}
        </AdvancedSettings>
        <VoicePicker title={t("关键声部（所含全部源音符均受保护）")} voices={voices.filter(voice => g.includedVoices.includes(voice.id))} document={document}
          value={g.criticalVoices} onChange={ids => game({criticalVoices: ids})}/>
        <p className="hint">{t("新选来源默认保护全部声部。只有参与适配的声部可设为关键；重新加入声部不会自动恢复关键保护，请明确勾选。按勾选顺序优先处理关键声部，其余参与声部按源声部顺序。")}</p>
      </> : <>
        <div className="config-fields">
          <label className="field"><span>{t("钢琴版本")}</span><select value={p.mode} onChange={e => piano({mode: e.target.value as PianoDraft['mode']})}>
            <option value="melody-simple">{t("旋律简易版")}</option><option value="basic-solo">{t("基础双手独奏")}</option>
          </select></label>
          <label className="field"><span>{t("踏板策略")}</span><select value={p.pedal} onChange={e => piano({pedal: e.target.value as PianoDraft['pedal']})}>
            <option value="preserve-melody">{t("保留所选旋律声部的踏板")}</option><option value="omit">{t("明确忽略踏板并记录")}</option>
          </select></label>
        </div>
        <VoicePicker title={t("旋律声部（至少选择一个）")} voices={voices} document={document} value={p.melodyVoices} onChange={ids => piano({melodyVoices: ids})}/>
        {p.mode === 'basic-solo' ? <>
          <label className="field"><span>{t("用户和声表：每行「起秒 止秒 低音 和弦音名…」")}</span>
            <textarea rows={5} value={p.harmony} maxLength={PROFILE_BYTES} spellCheck={false} placeholder="0 2 C3 C4 E4 G4" onChange={e => piano({harmony: e.target.value})}/>
          </label>
          <p className="hint">{t("和声由你明确输入，不代表系统识别到的原曲事实；示例行也不会自动应用。")}</p>
          <label className="field"><span>{t("和声方案说明")}</span><textarea rows={2} maxLength={2000} value={p.harmonyNote} onChange={e => piano({harmonyNote: e.target.value})}/></label>
          <div className="config-fields">
            <label className="field"><span>{t("左手伴奏")}</span><select value={p.pattern} onChange={e => piano({pattern: e.target.value as PianoDraft['pattern']})}>
              <option value="sparse">{t("稀疏")}</option><option value="regular">{t("规律")}</option>
            </select></label>
            <label><input type="checkbox" checked={p.simplify} onChange={e => piano({simplify: e.target.checked})}/>{t("{value1}指定左手局部简化区间", {value1: uiValue(' ')})}</label>
            {p.simplify && <>
              <label className="field"><span>{t("简化开始（秒）")}</span><input type="number" step="0.01" value={p.rangeStart} onChange={e => piano({rangeStart: e.target.value})}/></label>
              <label className="field"><span>{t("简化结束（秒）")}</span><input type="number" step="0.01" value={p.rangeEnd} onChange={e => piano({rangeEnd: e.target.value})}/></label>
            </>}
          </div>
        </> : <p className="hint">{t("旋律简易版不生成左手伴奏，不读取和声表或左手局部简化区间。")}</p>}
        <h4>{t("左右手规则参数")}</h4>
        <p className="hint">{t("右手：{value1}—{value2}（默认21—108），跨度{value3}半音；{value4}秒内最多移动{value5}半音；每秒{value6}次起音，同时持音{value7}个。", {value1: uiValue(p.right.minPitch), value2: uiValue(p.right.maxPitch), value3: uiValue(p.right.maxSpanSemitones), value4: uiValue(p.right.minJumpSec), value5: uiValue(p.right.maxJumpSemitones), value6: uiValue(p.right.maxOnsetsPerSecond), value7: uiValue(p.right.maxHeldKeys)})}<br/>{t("左手：{value1}—{value2}（默认36—60），跨度{value3}半音；{value4}秒内最多移动{value5}半音；每秒{value6}次起音，同时持音{value7}个。", {value1: uiValue(p.left.minPitch), value2: uiValue(p.left.maxPitch), value3: uiValue(p.left.maxSpanSemitones), value4: uiValue(p.left.minJumpSec), value5: uiValue(p.left.maxJumpSemitones), value6: uiValue(p.left.maxOnsetsPerSecond), value7: uiValue(p.left.maxHeldKeys)})}<br/>{t("这些是可编辑规则参数，不保证真人可演奏；音符分手也不表示双谱表导出已经完成。")}</p>
        <details><summary>{t("编辑左右手约束")}</summary>
          <HandForm title={t("右手")} value={p.right} onChange={value => piano({right: value})}/>
          <HandForm title={t("左手")} value={p.left} onChange={value => piano({left: value})}/>
          <label><input type="checkbox" checked={p.crossing} onChange={e => piano({crossing: e.target.checked})}/>{t("{value1}明确允许左右手交叉", {value1: uiValue(' ')})}</label>
        </details>
      </>}
    </fieldset>
    <div className="nr-actions">
      <button type="button" onClick={makePreview} disabled={locked || !document || !!sourceIssue}>{t("预览改动与冲突")}</button>
      <button type="button" className="primary" onClick={() => void submit()} disabled={locked || !submitReady}>{t("将此预览提交为新分支")}</button>
      {pending && <span>{pending.phase === 'sending' ? t("正在提交…") : t("等待工程回读确认…")}</span>}
    </div>
    {!!issue && <p className="nr-error" role="alert">{displayMessage(issue)}</p>}
    {!!status && <p className="nr-status" role="status" aria-live="polite">{displayMessage(status)}</p>}
    {current && preview && <div aria-label={t("固定改编预览")}>
      <h4>{preview.prepared.command.name}</h4>
      <p className="hint">{t("尚未保存的固定预览 · 源快照：{value1} · 改动{value2}项 · 错误{value3}项 · 待复核{value4}项。{value5}", {value1: uiValue(source?.name), value2: uiValue(preview.prepared.preview.changes.length), value3: uiValue(errors.length), value4: uiValue(preview.prepared.preview.conflicts.filter(c => c.severity === 'review').length), value5: uiValue(preview.prepared.preview.document ? t("结果含{value1}个音符。", {value1: uiValue(preview.prepared.preview.document.notes.length)}) : t("没有可提交音符文档。"))})}</p>
      {preview.prepared.command.request.kind === 'game' && preview.prepared.preview.document && !!preview.prepared.preview.gameEvents?.length &&
        <KeySheetView events={preview.prepared.preview.gameEvents} document={preview.prepared.preview.document}
          header={keySheetHeader(preview.prepared.command.request, source?.name ?? '')}
          fileName={preview.prepared.command.name + '-按键谱-未提交预览'} note={t("这是未提交的预览，提交后可在分支记录中再次查看。")}/>}
      <PreviewDetails key={preview.prepared.command.arrangementId} bound={preview}/>
    </div>}
  </section>;
}
