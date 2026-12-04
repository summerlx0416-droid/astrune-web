import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {uid, type Project} from '../domain/model';
import type {NoteDocument, NoteVoice, PerformanceNote} from '../score/types';
import type {ArrangeCommand, PreparedArrangement, ArrangementNoteMap, NoteChange} from '../score/arrangement-types';
import type {GuzhengArrangementRequest, GuzhengProfile, GuzhengStringAssignment, JianpuOptions, JianpuScore} from '../score/guzheng-types';
import {arrangementDocumentHash, canonicalJson} from '../score/arrangement-common';
import {arrangementIsCurrent, arrangementSources, prepareNoteArrangement} from '../score/arrangement-workflow';
import {parseGuzhengArrangementRequest, parseGuzhengProfile} from '../score/guzheng-arrangement';
import {parseJianpuOptions, renderJianpu} from '../score/jianpu';
import type {PerformerReviewCall} from '../score/performer-review-types';
import {PerformerReviewPanel} from './PerformerReviewPanel';
import './GuzhengPanel.css';

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}

function AdvancedSettings({compact, children}: {compact: boolean; children: ReactNode}) {
  const locale = useLocale();
  return compact ? <details><summary>{{zh: '高级设置：定弦、演奏规则与和声', en: 'Advanced: tuning, limits and harmony', es: 'Avanzado: afinación, límites y armonía'}[locale]}</summary>{children}</details> : <>{children}</>;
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


type HarmonyDraft = {id: string; start: string; end: string; pitches: string};
type StringDraft = {id: string; label: string; position: string; openPitch: string; maxPressSemitones: string};
type ProfileDraft = {
  id: string; name: string; sourceNote: string; strings: StringDraft[];
  limits: {[K in keyof GuzhengProfile['limits']]: string};
};
type Draft = {
  sourceId: string; name: string; mode: GuzhengArrangementRequest['mode']; melodyVoices: string[];
  profile: ProfileDraft; profileJson: string | null; transpose: string; tonic: string; harmony: HarmonyDraft[];
  harmonyNote: string; pattern: GuzhengArrangementRequest['leftPattern']; pedal: GuzhengArrangementRequest['pedalPolicy'];
};
type ScoreDraft = {owner: string; title: string; tonic: string; voiceIds: string[]; barsPerLine: 2 | 4; grid: string};
type BoundPreview = {prepared: PreparedArrangement; binding: string; library: string; projectId: string; version: number};
type BoundScore = {score: JianpuScore; binding: string; owner: string; version: number};
type Pending = {token: number; bound: BoundPreview; phase: 'sending' | 'readback'};
type Busy = 'submit' | 'quantize' | 'export' | null;

export interface GuzhengPanelProps {
  project: Project;
  /** Must identify the current library root and library ID, not only the project. */
  libraryIdentity: string;
  onApply: (command: ArrangeCommand) => Promise<void>;
  onQuantize?: (gridTicks: number) => Promise<void>;
  onExportJianpu?: (options: JianpuOptions) => Promise<void>;
  onPerformerReviewCall?: PerformerReviewCall;
  disabled?: boolean;
  showPerformerReview?:boolean;
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
}

const PROFILE_BYTES = 128 * 1024;
const PAGE_SIZE = 20;
const ruleGroups: {title: string; fields: {
  key: keyof GuzhengProfile['limits']; label: string; min: number; max: number; step: string;
}[]}[] = [
  {title: '拨弦数量与跨度', fields: [
    {key: 'maxRightPlucks', label: '右手最多同时拨弦数（根）', min: 1, max: 64, step: '1'},
    {key: 'maxLeftPlucks', label: '左手最多同时拨弦数（根）', min: 0, max: 64, step: '1'},
    {key: 'maxRightSpanStrings', label: '右手最大弦位跨度', min: 0, max: 63, step: '1'},
    {key: 'maxLeftSpanStrings', label: '左手最大弦位跨度', min: 0, max: 63, step: '1'},
  ]},
  {title: '拨弦时序', fields: [
    {key: 'minAttackGapSec', label: '同手相邻起音最短间隔（秒）', min: 0, max: 20, step: 'any'},
    {key: 'pluckOccupancySec', label: '一次拨弦占用时长（秒）', min: 0.001, max: 20, step: 'any'},
    {key: 'minRepeatGapSec', label: '同弦结束后最短复弹间隔（秒）', min: 0, max: 20, step: 'any'},
  ]},
  {title: '按弦准备与释放', fields: [
    {key: 'maxConcurrentPresses', label: '最多同时按弦数（根）', min: 0, max: 64, step: '1'},
    {key: 'maxPressSpanStrings', label: '同时按弦最大弦位跨度', min: 0, max: 63, step: '1'},
    {key: 'pressPrepareSec', label: '起音前按弦准备时间（秒）', min: 0, max: 20, step: 'any'},
    {key: 'pressReleaseSec', label: '音符结束后按弦释放时间（秒）', min: 0, max: 20, step: 'any'},
  ]},
];
function exampleProfile(): GuzhengProfile {
  const pitches = [86, 83, 81, 78, 76, 74, 71, 69, 66, 64, 62, 59, 57, 54, 52, 50, 47, 45, 42, 40, 38];
  return {format: 'shengxu-guzheng-profile/1', id: 'custom-guzheng-example', name: '可编辑弦表格式示例（未验证）',
    verification: 'unverified', sourceNote: '弦序、空弦音高和全部限制均为格式示例，预设本身未被认证；请按实琴与演奏者意见修改，实际范围声明另行记录。',
    strings: pitches.map((openPitch, i) => ({id: 'string-' + (i + 1), label: '弦 ' + (i + 1), position: i + 1, openPitch, maxPressSemitones: 2})),
    limits: {maxRightPlucks: 3, maxLeftPlucks: 1, maxRightSpanStrings: 7, maxLeftSpanStrings: 5,
      minAttackGapSec: 0.08, pluckOccupancySec: 0.08, minRepeatGapSec: 0.1,
      maxConcurrentPresses: 1, maxPressSpanStrings: 3, pressPrepareSec: 0.1, pressReleaseSec: 0.1}};
}
function initialDraft(): Draft {
  return {sourceId: '', name: '', mode: 'melody-simple', melodyVoices: [],
    profile: profileDraftFrom(exampleProfile()), profileJson: null, transpose: '0', tonic: 'D4', harmony: [],
    harmonyNote: '用户输入的和声方案，未确认为原曲和声。', pattern: 'sparse', pedal: 'reject'};
}
function initialScoreDraft(owner: string, title: string, tonic: number): ScoreDraft {
  return {owner, title, tonic: pitchName(tonic), voiceIds: [], barsPerLine: 2, grid: '240'};
}
function errorText(error: unknown): string {return error instanceof Error ? error.message : String(error);}
function numberInput(value: string, label: string): number {
  if (!value.trim() || !Number.isFinite(Number(value))) throw new Error('请填写有效的' + label);
  return Number(value);
}
function pitchInput(value: string, label: string): number {
  const match = /^([A-Ga-g])([#b♯♭]?)(-?\d+)$/.exec(value.trim());
  if (!match) throw new Error(label + '请使用音名，如 D4、F#4、Bb3');
  const base: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
  const pitch = (Number(match[3]) + 1) * 12 + base[match[1].toUpperCase()] + (match[2] === '#' || match[2] === '♯' ? 1 : match[2] ? -1 : 0);
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw new Error(label + '须在 C-1 至 G9 内');
  return pitch;
}
function pitchName(pitch: number): string {
  return Number.isInteger(pitch) && pitch >= 0 && pitch <= 127
    ? ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][pitch % 12] + (Math.floor(pitch / 12) - 1) : String(pitch);
}
function profileDraftFrom(profile: GuzhengProfile): ProfileDraft {
  return {id: profile.id, name: profile.name, sourceNote: profile.sourceNote,
    strings: profile.strings.map(string => ({id: string.id, label: string.label, position: String(string.position),
      openPitch: pitchName(string.openPitch), maxPressSemitones: String(string.maxPressSemitones)})),
    limits: Object.fromEntries(Object.entries(profile.limits).map(([key, value]) => [key, String(value)])) as ProfileDraft['limits']};
}
function profileFromForm(draft: ProfileDraft): GuzhengProfile {
  // Keep text drafts until validation, so empty / incomplete numeric input can
  // never acquire Number('') === 0 semantics or reuse a previous valid value.
  const limits = Object.fromEntries(ruleGroups.flatMap(group => group.fields.map(field =>
    [field.key, numberInput(draft.limits[field.key], field.label)])));
  const strings = draft.strings.map((string, index) => ({id: string.id, label: string.label,
    position: numberInput(string.position, '第' + (index + 1) + '行弦位'),
    openPitch: pitchInput(string.openPitch, '第' + (index + 1) + '行空弦音高'),
    maxPressSemitones: numberInput(string.maxPressSemitones, '第' + (index + 1) + '行允许按升量')}));
  try {
    return parseGuzhengProfile({format: 'shengxu-guzheng-profile/1', id: draft.id, name: draft.name,
      verification: 'unverified', sourceNote: draft.sourceNote, strings, limits});
  } catch (error) {
    let message = errorText(error);
    for (const group of ruleGroups) for (const field of group.fields) message = message.replaceAll(field.key, field.label);
    const labels: Record<string, string> = {label: '显示名称', position: '弦位', openPitch: '空弦音高', maxPressSemitones: '允许按升量'};
    message = message.replace(/profile\.strings\[(\d+)\]\.(label|position|openPitch|maxPressSemitones)/g,
      (_match, index: string, field: string) => '第' + (Number(index) + 1) + '行' + labels[field]);
    throw new Error(message.replaceAll('profile.sourceNote', '参数来源与待确认事项').replaceAll('profile.name', '定弦方案名称'), {cause: error});
  }
}
function profileFromJson(value: string): GuzhengProfile {
  if (new TextEncoder().encode(value).byteLength > PROFILE_BYTES) throw new Error('高级配置不得超过128KiB');
  return parseGuzhengProfile(JSON.parse(value));
}
function requestFrom(draft: Draft, document: NoteDocument): GuzhengArrangementRequest {
  if (draft.profileJson !== null) throw new Error('高级配置尚未应用，请先应用或撤销高级编辑');
  const profile = profileFromForm(draft.profile);
  if (!draft.melodyVoices.length) throw new Error('请明确选择至少一个旋律声部');
  if (draft.melodyVoices.some(id => !document.voices.some(v => v.id === id))) throw new Error('来源声部已变化，请重新选择');
  const harmony = draft.mode === 'basic-solo' ? draft.harmony.map((row, i) => {
    const label = '和声第' + (i + 1) + '段';
    const startSec = numberInput(row.start, label + '开始秒'), endSec = numberInput(row.end, label + '结束秒');
    if (startSec < 0 || endSec <= startSec || endSec > document.durationSec) throw new Error(label + '时间须在来源范围内，结束晚于开始');
    const names = row.pitches.trim().split(/\s+/).filter(Boolean);
    if (!names.length) throw new Error(label + '须明确填写至少一个和声音高');
    return {id: row.id, startSec, endSec, pitches: names.map(name => pitchInput(name, label + '音高'))};
  }) : [];
  return parseGuzhengArrangementRequest({kind: 'guzheng', mode: draft.mode, profile,
    melodyVoiceIds: [...draft.melodyVoices], transposeSemitones: numberInput(draft.transpose, '移调半音数'),
    tonicMidi: pitchInput(draft.tonic, '简谱主音'), harmonyBasis: {kind: 'user-input', note: draft.harmonyNote},
    harmony, leftPattern: draft.pattern, pedalPolicy: draft.pedal});
}
function bindingFor(project: Project, library: string, draft: Draft): string {
  const source = arrangementSources(project).find(r => r.id === draft.sourceId);
  return canonicalJson([library, project.id, project.version, project.activeBranchId, source ?? null, draft]);
}
function scoreBindingFor(project: Project, library: string, draft: ScoreDraft): string {
  const composition = project.branches.find(b => b.id === project.activeBranchId)?.working;
  return canonicalJson([library, project.id, project.version, project.activeBranchId, composition?.category,
    composition?.noteDocument ?? null, composition?.noteArrangement ?? null, draft]);
}
function readbackMatches(project: Project, library: string, bound: BoundPreview): boolean {
  const {command, record, preview} = bound.prepared;
  if (library !== bound.library || project.id !== bound.projectId || project.version <= bound.version ||
      project.activeBranchId !== command.branchId || !record || !preview.document) return false;
  const revision = project.revisions.find(r => r.id === command.revisionId);
  const branch = project.branches.find(b => b.id === command.branchId);
  const source = arrangementSources(project).find(r => r.id === command.sourceRevisionId)?.composition.noteDocument;
  return !!source && source.id === record.sourceDocumentId && arrangementDocumentHash(source) === record.sourceDocumentHash &&
    !!revision && !!branch && revision.parentRevisionId === command.sourceRevisionId &&
    branch.parentRevisionId === command.sourceRevisionId && revision.composition.noteDocument?.id === command.documentId &&
    branch.working.noteDocument?.id === command.documentId &&
    canonicalJson(revision.composition.noteArrangement) === canonicalJson(record) &&
    canonicalJson(branch.working.noteArrangement) === canonicalJson(record) &&
    arrangementDocumentHash(revision.composition.noteDocument) === record.resultDocumentHash &&
    arrangementDocumentHash(branch.working.noteDocument) === record.resultDocumentHash;
}
function optionsFrom(draft: ScoreDraft): JianpuOptions {
  return parseJianpuOptions({title: draft.title, tonicMidi: pitchInput(draft.tonic, '简谱主音'),
    voiceIds: [...draft.voiceIds], barsPerLine: draft.barsPerLine});
}
/** Keep the SVG in an image context, and reject active content even if a future renderer regresses. */
function safeScoreImages(score: JianpuScore): void {
  const allowed = new Set(['svg', 'g', 'text', 'tspan', 'path', 'line', 'rect', 'circle', 'ellipse', 'polyline', 'polygon', 'title', 'desc', 'metadata']);
  for (const page of score.pages) {
    if (/<!DOCTYPE|<!ENTITY/i.test(page.svg)) throw new Error('简谱输出包含不支持的外部定义');
    const parsed = new DOMParser().parseFromString(page.svg, 'image/svg+xml');
    if (parsed.documentElement.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error('简谱 SVG 无法解析');
    for (const element of parsed.querySelectorAll('*')) {
      if (!allowed.has(element.localName) || element.namespaceURI !== 'http://www.w3.org/2000/svg') throw new Error('简谱包含不支持的图形元素');
      for (const attribute of element.attributes) {
        if (/^on/i.test(attribute.localName) || attribute.localName === 'href' || /url\s*\(/i.test(attribute.value))
          throw new Error('简谱输出包含脚本或外链属性');
      }
    }
  }
}
function VoicePicker({voices, notes, selected, onChange, label, maximum}: {
  voices: NoteVoice[]; notes: NoteDocument['notes']; selected: string[]; onChange: (value: string[]) => void; label: string; maximum?: number;
}) {
  useLocale();
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const note of notes) result.set(note.voiceId, (result.get(note.voiceId) ?? 0) + 1);
    return result;
  }, [notes]);
  return <div className="gz-voice-picker" role="group" aria-label={m(label)}>
    <h4>{m(label)}</h4>{voices.length ? voices.map(voice => <label key={voice.id}>
      <input type="checkbox" checked={selected.includes(voice.id)} disabled={!selected.includes(voice.id) && maximum !== undefined && selected.length >= maximum}
        onChange={event => onChange(event.target.checked ? [...selected, voice.id] : selected.filter(id => id !== voice.id))}/>{t("{value1}{value2} · {value3}音", {value1: uiValue(' '), value2: uiValue(voice.name), value3: uiValue(counts.get(voice.id) ?? 0)})}</label>) : <p className="hint">{t("选择来源后显示声部。")}</p>}
  </div>;
}
function Pager({page, count, onChange, label}: {page: number; count: number; onChange: (page: number) => void; label: string}) {
  useLocale();
  const pages = Math.ceil(count / PAGE_SIZE);
  if (pages <= 1) return null;
  return <div className="nr-actions" aria-label={m(label)}><button type="button" disabled={page === 0} onClick={() => onChange(page - 1)}>{t("上一页")}</button>
    <span>{page + 1} / {pages}</span><button type="button" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>{t("下一页")}</button></div>;
}
type NoteLocation = {
  sourceIds: string[]; sourceNotes: (PerformanceNote | undefined)[];
  performance?: {startSec: number; durationSec: number};
};
function noteLocations(document: NoteDocument | null | undefined, sourceDocument: NoteDocument | undefined,
  mappings: ArrangementNoteMap[], changes: NoteChange[]): Map<string, NoteLocation> {
  const sources = new Map(sourceDocument?.notes.map(note => [note.id, note]) ?? []);
  const output = new Map(document?.notes.map(note => [note.id, note]) ?? []);
  const generated = new Map(changes.filter(change => change.sourceNoteId === null && change.outputNoteId &&
    change.after?.startSec !== undefined && change.after.durationSec !== undefined).map(change => [change.outputNoteId!, change.after!]));
  return new Map(mappings.map(mapping => {
    const sourceNotes = mapping.sourceNoteIds.map(id => sources.get(id)), added = generated.get(mapping.outputNoteId);
    // Guzheng melody mapping preserves performance times. A rejected preview
    // still has fixed source notes and mappings, even though document is null.
    const performance = output.get(mapping.outputNoteId) ?? (sourceNotes.length === 1 ? sourceNotes[0] : undefined) ??
      (added ? {startSec: added.startSec!, durationSec: added.durationSec!} : undefined);
    return [mapping.outputNoteId, {sourceIds: mapping.sourceNoteIds, sourceNotes, performance}];
  }));
}
function SourceNoteDetails({location}: {location?: NoteLocation}) {
  useLocale();
  if (!location) return <span>{t("源音信息不可用")}</span>;
  if (!location.sourceIds.length) return <span>{t("新增伴奏，无源音 ID")}</span>;
  return <>{location.sourceIds.map((id, index) => {
    const note = location.sourceNotes[index];
    return <p key={id}>{t("源音 ID：")}<code>{id}</code><br/>{note
      ? t("源音演奏：{value1}—{value2} 秒 · {value3}", {value1: uiValue(note.startSec), value2: uiValue(note.startSec + note.durationSec), value3: uiValue(pitchName(note.pitch))})
      : t("源音演奏起止不可用")}</p>;
  })}</>;
}
function NoteIds({ids, locations}: {ids: string[]; locations: Map<string, NoteLocation>}) {
  useLocale();
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.max(0, Math.ceil(ids.length / PAGE_SIZE) - 1));
  return <>{ids.length ? <ul>{ids.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(id => {
    const location = locations.get(id);
    return <li key={id}>{t("候选音符 ID：")}<code>{id}</code><br/>{location?.performance &&
      <span>{t("演奏：{value1}—{value2} 秒", {value1: uiValue(location.performance.startSec), value2: uiValue(location.performance.startSec + location.performance.durationSec)})}</span>}
      <SourceNoteDetails location={location}/></li>;
  })}</ul> : <p>{t("整个区间")}</p>}
    <Pager page={current} count={ids.length} onChange={setPage} label={t("音符标识分页")}/></>;
}
function ScoreTokenTable({score, noteIds}: {score: JianpuScore; noteIds: string[]}) {
  useLocale();
  const [page, setPage] = useState(0);
  const tokens = useMemo(() => {
    const included = new Set(noteIds);
    return score.tokens.filter(token => token.pitches.some(pitch => included.has(pitch.noteId)));
  }, [score, noteIds]);
  const current = Math.min(page, Math.max(0, Math.ceil(tokens.length / PAGE_SIZE) - 1));
  return <details><summary>{t("本页涉及音符的谱面片段（{value1}条，可含跨页延续）", {value1: uiValue(tokens.length)})}</summary>
    <p className="hint">{t("每四分音符为960 tick。按本页音符ID列出其全部片段，同一音符跨拍或跨小节时可出现多行。")}</p>
    <div className="gz-table-scroll"><table className="gz-table"><thead><tr><th>{t("声部 / 起点 tick")}</th><th>{t("时值 tick")}</th><th>{t("数字唱名 / 八度")}</th><th>{t("内部音符ID")}</th></tr></thead>
      <tbody>{tokens.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((token, index) => <tr key={current * PAGE_SIZE + index}>
        <th scope="row">{token.voiceId}<br/>{token.startTick}</th><td>{token.durationTick}</td>
        <td>{token.pitches.map(pitch => (pitch.accidental ? '♯' : '') + pitch.degree + ' / ' + (pitch.octave >= 0 ? '+' : '') + pitch.octave).join(t("、"))}
          {(token.tieFromPrevious || token.tieToNext) && <><br/>{token.tieFromPrevious ? t("接前") : ''}{token.tieFromPrevious && token.tieToNext ? ' / ' : ''}{token.tieToNext ? t("连后") : ''}</>}</td>
        <td>{token.pitches.map(pitch => <code key={pitch.noteId}>{pitch.noteId}<br/></code>)}</td></tr>)}</tbody></table></div>
    <Pager page={current} count={tokens.length} onChange={setPage} label={t("谱面时值对应分页")}/>
  </details>;
}
function StringTable({assignments, document, sourceDocument, mappings, changes}: {
  assignments: GuzhengStringAssignment[]; document?: NoteDocument | null; sourceDocument?: NoteDocument;
  mappings: ArrangementNoteMap[]; changes: NoteChange[];
}) {
  useLocale();
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.max(0, Math.ceil(assignments.length / PAGE_SIZE) - 1));
  const locations = useMemo(() => noteLocations(document, sourceDocument, mappings, changes), [document, sourceDocument, mappings, changes]);
  return <details><summary>{t("逐音弦位与按弦窗口（{value1}音）", {value1: uiValue(assignments.length)})}</summary>
    <div className="gz-table-scroll"><table className="gz-table"><thead><tr><th>{t("候选音符 / 演奏秒")}</th><th>{t("源音 ID / 演奏秒")}</th><th>{t("音高")}</th><th>{t("弦位")}</th><th>{t("手与技法")}</th><th>{t("按弦占用 / 秒")}</th></tr></thead>
      <tbody>{assignments.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => {
        const location = locations.get(row.outputNoteId), note = location?.performance;
        return <tr key={row.outputNoteId}><th scope="row"><code>{row.outputNoteId}</code><br/>{note ? note.startSec + '—' + (note.startSec + note.durationSec) : t("演奏起止不可用")}</th>
          <td><SourceNoteDetails location={location}/></td>
          <td>{pitchName(row.soundingPitch)}</td><td>{row.stringPosition === null ? t("未分配") : row.stringPosition + ' · ' + row.stringId}</td>
          <td>{row.hand === 'right' ? t("右手") : t("左手")} · {row.technique === 'muted' ? t("静音") : row.technique === 'press' ? t("按升 {value1} 半音", {value1: uiValue(row.pressSemitones)}) : t("空弦")}</td>
          <td>{row.pressStartSec === null ? t("无") : row.pressStartSec + '—' + row.pressEndSec}</td></tr>;
      })}</tbody></table></div>
    <Pager page={current} count={assignments.length} onChange={setPage} label={t("弦位分页")}/>
  </details>;
}
function PreviewDetails({bound, sourceDocument}: {bound: BoundPreview; sourceDocument?: NoteDocument}) {
  useLocale();
  const [conflictPage, setConflictPage] = useState(0), [changePage, setChangePage] = useState(0);
  const preview = bound.prepared.preview;
  const locations = useMemo(() => noteLocations(preview.document, sourceDocument, preview.mappings, preview.changes), [preview, sourceDocument]);
  const selected = new Set(bound.prepared.command.request.kind === 'guzheng' ? bound.prepared.command.request.melodyVoiceIds : []);
  const participating = sourceDocument?.notes.filter(note => selected.has(note.voiceId)).length;
  const assigned = preview.guzhengStrings?.filter(row => row.stringId !== null).length ?? 0;
  const errors = preview.conflicts.filter(conflict => conflict.severity === 'error').length;
  const submittable = !!bound.prepared.record && !!preview.document && errors === 0;
  return <div className="gz-preview-details">
    <h4>{t("固定候选预览")}</h4>
    <p aria-label={t("古筝候选状态")}>{t("参与源音：{value1}{value2} · 已分配弦位：{value3} / {value4} · 可提交结果：{value5}", {value1: uiValue(participating ?? t("信息不可用")), value2: uiValue(sourceDocument ? t(" / 来源 {value1} 音", {value1: uiValue(sourceDocument.notes.length)}) : ''), value3: uiValue(assigned), value4: uiValue(preview.guzhengStrings?.length ?? 0), value5: uiValue(submittable ? t("已生成，共 {value1} 音", {value1: uiValue(preview.document!.notes.length)}) : t("未生成（{value1} 项错误）", {value1: uiValue(errors)}))})}</p>
    <h4>{t("冲突与复核 · {value1}项", {value1: uiValue(preview.conflicts.length)})}</h4>
    {!preview.conflicts.length && <p className="hint">{t("所填规则未报告冲突；真人试弹与听感确认尚未进行。")}</p>}
    <ol start={conflictPage * PAGE_SIZE + 1}>{preview.conflicts.slice(conflictPage * PAGE_SIZE, (conflictPage + 1) * PAGE_SIZE).map((conflict, i) =>
      <li key={conflictPage * PAGE_SIZE + i}><p><strong>{conflict.severity === 'error' ? t("错误，阻止提交") : t("需要复核")}</strong>{t(" · {value1}—{value2}秒：{value3}", {value1: uiValue(conflict.startSec), value2: uiValue(conflict.endSec), value3: uiValue(displayMessage(conflict.message))})}</p>
        <details><summary>{t("涉及音符（{value1}个）与建议", {value1: uiValue(conflict.noteIds.length)})}</summary><NoteIds ids={conflict.noteIds} locations={locations}/>
          <ul>{conflict.suggestions.map((suggestion, j) => <li key={j}>{m(suggestion)}</li>)}</ul></details></li>)}</ol>
    <Pager page={conflictPage} count={preview.conflicts.length} onChange={setConflictPage} label={t("冲突分页")}/>
    <StringTable assignments={preview.guzhengStrings ?? []} document={preview.document} sourceDocument={sourceDocument}
      mappings={preview.mappings} changes={preview.changes}/>
    <details><summary>{t("省略、移调与新增记录（{value1}项）", {value1: uiValue(preview.changes.length)})}</summary>
      <ol start={changePage * PAGE_SIZE + 1}>{preview.changes.slice(changePage * PAGE_SIZE, (changePage + 1) * PAGE_SIZE).map((change, i) =>
        <li key={changePage * PAGE_SIZE + i}><p>{m(change.reason)}</p><p className="hint">{t("来源音符：{value1}", {value1: uiValue(change.sourceNoteId ?? t("无"))})}<br/>{t("候选音符：{value1}", {value1: uiValue(change.outputNoteId ?? t("未保留"))})}</p>
          <pre>{canonicalJson({before: change.before, after: change.after})}</pre></li>)}</ol>
      <Pager page={changePage} count={preview.changes.length} onChange={setChangePage} label={t("改动分页")}/>
    </details>
  </div>;
}

export function GuzhengPanel({project, libraryIdentity, onApply, onQuantize, onExportJianpu, onPerformerReviewCall, disabled = false,showPerformerReview=true, compact = false, onBusyChange}: GuzhengPanelProps) {
  useLocale();
  const composition = project.branches.find(branch => branch.id === project.activeBranchId)?.working;
  const document = composition?.noteDocument;
  const record = composition?.noteArrangement?.request.kind === 'guzheng' ? composition.noteArrangement : undefined;
  const currentDocument = composition?.category === 'guzheng' && record ? document : undefined;
  const owner = canonicalJson([libraryIdentity, project.id, project.activeBranchId, currentDocument?.id ?? null]);
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const profileInspection = useMemo(() => {
    try {const profile = profileFromForm(draft.profile); return {json: JSON.stringify(profile, null, 2), issue: '', profile};}
    catch (error) {return {json: '', issue: errorText(error), profile: null};}
  }, [draft.profile]);
  const [preview, setPreview] = useState<BoundPreview | null>(null);
  const [scorePreview, setScorePreview] = useState<BoundScore | null>(null);
  const [scoreState, setScoreState] = useState<ScoreDraft>(() => initialScoreDraft(owner, project.name, record?.request.kind === 'guzheng' ? record.request.tonicMidi : 62));
  const scoreDraft = scoreState.owner === owner ? scoreState : initialScoreDraft(owner, project.name, record?.request.kind === 'guzheng' ? record.request.tonicMidi : 62);
  const [scorePage, setScorePage] = useState(0);
  const [busy, setBusy] = useState<Busy>(null), [pending, setPending] = useState<Pending | null>(null);
  const [status, setStatus] = useState(''), [issue, setIssue] = useState('');
  const previewRef = useRef<BoundPreview | null>(null), scoreRef = useRef<BoundScore | null>(null), pendingRef = useRef<Pending | null>(null);
  const lock = useRef<Busy>(null), serial = useRef(0), live = useRef(false);
  const sources = useMemo(() => arrangementSources(project), [project]);
  const source = sources.find(revision => revision.id === draft.sourceId), sourceDocument = source?.composition.noteDocument;
  const binding = useMemo(() => bindingFor(project, libraryIdentity, draft), [project, libraryIdentity, draft]);
  const scoreBinding = useMemo(() => scoreBindingFor(project, libraryIdentity, scoreDraft), [project, libraryIdentity, scoreDraft]);
  const latest = useRef({project, libraryIdentity, draft, scoreDraft, disabled, onApply, onQuantize, onExportJianpu, binding, scoreBinding, owner});
  latest.current = {project, libraryIdentity, draft, scoreDraft, disabled, onApply, onQuantize, onExportJianpu, binding, scoreBinding, owner};
  const locked = disabled || !libraryIdentity || busy !== null || pending !== null;
  const ownBusy = busy !== null || pending !== null;
  const busyChangeRef = useRef(onBusyChange);
  busyChangeRef.current = onBusyChange;
  useEffect(() => {onBusyChange?.(ownBusy);}, [onBusyChange, ownBusy]);
  useEffect(() => () => {busyChangeRef.current?.(false);}, []);
  const previewCurrent = !!preview && preview.binding === binding;
  const scoreCurrent = !!scorePreview && scorePreview.owner === owner && scorePreview.binding === scoreBinding;
  const scoreVisible = scorePreview?.owner === owner ? scorePreview : null;
  const scoreImagePage = scoreVisible?.score.pages[Math.min(scorePage, scoreVisible.score.pages.length - 1)];
  const ready = previewCurrent && !!preview?.prepared.record && !!preview.prepared.preview.document &&
    !preview.prepared.preview.conflicts.some(conflict => conflict.severity === 'error');
  const history = useMemo(() => {
    if (!composition || !record) return {current: false, issue: ''};
    try {return {current: arrangementIsCurrent(composition), issue: ''};}
    catch (error) {return {current: false, issue: errorText(error)};}
  }, [composition, record]);

  function edit(update: (previous: Draft) => Draft) {
    if (lock.current || pendingRef.current || latest.current.disabled) return;
    const had = previewRef.current !== null;
    previewRef.current = null; setPreview(null); setIssue(''); setStatus(had ? '参数已变化，请重新预览弦位与冲突。' : '');
    setDraft(update);
  }
  function editProfile(update: (previous: ProfileDraft) => ProfileDraft) {
    edit(previous => previous.profileJson === null ? {...previous, profile: update(previous.profile)} : previous);
  }
  function editString(id: string, key: Exclude<keyof StringDraft, 'id'>, value: string) {
    editProfile(previous => ({...previous, strings: previous.strings.map(string => string.id === id ? {...string, [key]: value} : string)}));
  }
  function addString() {
    const id = uid();
    editProfile(previous => {
      if (previous.strings.length >= 64) return previous;
      const used = new Set(previous.strings.map(string => string.position.trim()).filter(Boolean).map(Number));
      let position = 1; while (position < 64 && used.has(position)) position++;
      return {...previous, strings: [...previous.strings, {id, label: '弦 ' + position, position: String(position), openPitch: '', maxPressSemitones: '2'}]};
    });
  }
  function applyProfileJson() {
    const now = latest.current;
    if (lock.current || pendingRef.current || now.disabled || now.draft.profileJson === null) return;
    try {
      const profile = profileFromJson(now.draft.profileJson);
      edit(previous => ({...previous, profile: profileDraftFrom(profile), profileJson: null}));
      setStatus('高级配置已应用到定弦表和中文规则表单；配置仍标记未验证，已有范围声明请查看下方记录。');
    } catch (error) {setIssue('高级配置未应用：' + errorText(error)); setStatus('请修正高级输入或撤销高级编辑，原表单仍保留。');}
  }
  function editScore(update: (previous: ScoreDraft) => ScoreDraft) {
    if (lock.current || pendingRef.current || latest.current.disabled) return;
    setScoreState(update(latest.current.scoreDraft)); setIssue('');
    if (scoreRef.current) setStatus('简谱设置已变化，旧谱面已过期，请重新预览。');
  }
  function finishPending(request: Pending, message: string, failed = false) {
    if (!live.current || pendingRef.current?.token !== request.token) return;
    pendingRef.current = null; lock.current = null; previewRef.current = null;
    setPending(null); setBusy(null); setPreview(null);
    setIssue(failed ? message : ''); setStatus(failed ? '' : message);
  }
  useEffect(() => {
    live.current = true;
    return () => {live.current = false; serial.current++; previewRef.current = null; scoreRef.current = null; pendingRef.current = null; lock.current = null;};
  }, []);
  useLayoutEffect(() => {
    if (previewRef.current && previewRef.current.binding !== binding) {
      previewRef.current = null; setPreview(null);
      if (!pendingRef.current) {setIssue(''); setStatus('工程、库、来源或参数已变化，弦位预览已失效。');}
    }
    const request = pendingRef.current;
    if (request?.phase === 'readback') {
      try {
        if (readbackMatches(project, libraryIdentity, request.bound)) finishPending(request, '已从工程回读确认独立古筝候选分支。下一步可明确量化并预览简谱。');
        else if (binding !== request.bound.binding) finishPending(request, '工程或库已变化，尚未确认对应候选已保存；请检查当前分支与固定来源。', true);
      } catch (error) {finishPending(request, '结果回读未通过：' + errorText(error), true);}
    }
  });

  function makePreview() {
    const now = latest.current;
    if (lock.current || pendingRef.current || now.disabled || !now.libraryIdentity) return;
    previewRef.current = null; setPreview(null); setIssue('');
    try {
      const fixed = arrangementSources(now.project).find(revision => revision.id === now.draft.sourceId);
      if (!fixed?.composition.noteDocument) throw new Error('请选择固定的原曲校订快照');
      const command: ArrangeCommand = {sourceRevisionId: fixed.id, documentId: uid(), revisionId: uid(), branchId: uid(), arrangementId: uid(),
        name: now.draft.name.trim() || fixed.name + ' · 古筝' + (now.draft.mode === 'melody-simple' ? '旋律简易版' : '基础独奏版'),
        request: requestFrom(now.draft, fixed.composition.noteDocument)};
      const prepared = prepareNoteArrangement(now.project, command);
      const bound: BoundPreview = {prepared, binding: bindingFor(now.project, now.libraryIdentity, now.draft),
        library: now.libraryIdentity, projectId: now.project.id, version: now.project.version};
      previewRef.current = bound; setPreview(bound);
      setStatus(prepared.record && prepared.preview.document && !prepared.preview.conflicts.some(conflict => conflict.severity === 'error')
        ? '候选预览已固定，尚未写入工程。请核对弦位、变化与复核事项。'
        : '预览含错误或无可提交结果，请调整参数后重新预览。');
    } catch (error) {setIssue(errorText(error)); setStatus('预览未生成，输入已保留。');}
  }
  async function submit() {
    const now = latest.current, bound = previewRef.current;
    if (lock.current || pendingRef.current || now.disabled || !now.libraryIdentity) return;
    try {
      if (!bound || bound.binding !== bindingFor(now.project, now.libraryIdentity, now.draft)) throw new Error('预览已失效，请重新预览');
      if (!bound.prepared.record || !bound.prepared.preview.document || bound.prepared.preview.conflicts.some(conflict => conflict.severity === 'error'))
        throw new Error('含错误的预览不能提交');
      // Recheck the exact command without allocating new IDs or substituting changed inputs.
      if (canonicalJson(prepareNoteArrangement(now.project, bound.prepared.command)) !== canonicalJson(bound.prepared))
        throw new Error('固定来源或生成结果已变化，请重新预览');
    } catch (error) {previewRef.current = null; setPreview(null); setIssue(errorText(error)); return;}
    if (!bound) return;
    const request: Pending = {token: ++serial.current, bound, phase: 'sending'};
    pendingRef.current = request; lock.current = 'submit'; setPending(request); setBusy('submit'); setIssue(''); setStatus('正在提交固定古筝候选…');
    try {
      await now.onApply(structuredClone(bound.prepared.command));
      if (!live.current || pendingRef.current?.token !== request.token) return;
      const waiting: Pending = {...request, phase: 'readback'};
      pendingRef.current = waiting; setPending(waiting); setStatus('提交请求已返回，等待工程回读；保存结果尚未确认。');
    } catch (error) {
      if (!live.current || pendingRef.current?.token !== request.token) return;
      pendingRef.current = null; lock.current = null; setPending(null); setBusy(null);
      setIssue('候选提交失败：' + errorText(error)); setStatus('');
      if (latest.current.binding !== bound.binding) {previewRef.current = null; setPreview(null);}
    }
  }
  function makeScorePreview() {
    const now = latest.current;
    if (lock.current || pendingRef.current || now.disabled || !now.libraryIdentity) return;
    setIssue('');
    try {
      const current = now.project.branches.find(branch => branch.id === now.project.activeBranchId)?.working;
      if (current?.category !== 'guzheng' || current.noteArrangement?.request.kind !== 'guzheng' || !current.noteDocument)
        throw new Error('请先提交并切换到古筝候选分支');
      if (!current.noteDocument.score) throw new Error('请先明确确认谱面量化；简谱预览不会代为量化');
      const score = renderJianpu(current.noteDocument, optionsFrom(now.scoreDraft));
      safeScoreImages(score);
      const bound: BoundScore = {score, binding: scoreBindingFor(now.project, now.libraryIdentity, now.scoreDraft), owner: now.owner, version: now.project.version};
      scoreRef.current = bound; setScorePreview(bound); setScorePage(0);
      setStatus('简谱已按当前量化时值生成；音符对应可在下方查看，演奏秒未改动。');
    } catch (error) {scoreRef.current = null; setScorePreview(null); setIssue(errorText(error)); setStatus('简谱预览未生成。');}
  }
  async function quantize() {
    const now = latest.current;
    if (lock.current || pendingRef.current || now.disabled || !now.libraryIdentity || !now.onQuantize) return;
    const current = now.project.branches.find(branch => branch.id === now.project.activeBranchId)?.working;
    if (current?.category !== 'guzheng' || current.noteArrangement?.request.kind !== 'guzheng' || !current.noteDocument) return;
    const grid = Number(now.scoreDraft.grid);
    if (![240, 480, 960].includes(grid)) {setIssue('请选择支持的量化网格'); return;}
    if (!current.noteDocument.tempoMap.length || !current.noteDocument.timeSignatures.length) {setIssue('请先在音符编辑区明确确认速度和拍号'); return;}
    const token = ++serial.current;
    lock.current = 'quantize'; setBusy('quantize'); setIssue(''); setStatus('正在提交明确选择的谱面量化…');
    try {
      await now.onQuantize(grid);
      if (!live.current || token !== serial.current) return;
      if (latest.current.owner !== now.owner) throw new Error('量化期间库或当前文档已变化，请核对原分支结果');
      setStatus('量化请求已返回；待当前文档回读出现谱面数据后，可点击预览简谱。');
    } catch (error) {if (live.current && token === serial.current) {setIssue(errorText(error)); setStatus('量化结果尚未确认。');}}
    finally {if (token === serial.current) {lock.current = null; if (live.current) setBusy(null);}}
  }
  async function exportScore() {
    const now = latest.current, bound = scoreRef.current;
    if (lock.current || pendingRef.current || now.disabled || !now.libraryIdentity || !now.onExportJianpu) return;
    if (!bound || bound.owner !== now.owner || bound.binding !== scoreBindingFor(now.project, now.libraryIdentity, now.scoreDraft)) {
      setIssue('简谱预览已过期，请重新预览后导出'); return;
    }
    const token = ++serial.current;
    lock.current = 'export'; setBusy('export'); setIssue(''); setStatus('正在交由桌面服务保存固定简谱包…');
    try {
      await now.onExportJianpu(structuredClone(bound.score.options));
      if (!live.current || token !== serial.current) return;
      setStatus(latest.current.owner === now.owner ? '简谱包导出操作已返回，请以固定导出任务的完成状态为准。' : '导出期间库或文档已切换，请在原库核对固定导出任务结果。');
    } catch (error) {if (live.current && token === serial.current) {setIssue('简谱包导出失败：' + errorText(error)); setStatus('');}}
    finally {if (token === serial.current) {lock.current = null; if (live.current) setBusy(null);}}
  }

  return <section className="category-config guzheng-panel" aria-label={t("古筝编配与简谱")} aria-busy={busy !== null || pending !== null}>
    <h3>{t("从原曲校订快照生成古筝候选")}</h3>
    <p className="hint">{t("固定来源 → 填写定弦与旋律 → 核对弦位及冲突 → 保存独立候选 → 确认量化并查看简谱。")}</p>
    {!libraryIdentity && <p role="alert" className="nr-error">{t("当前库身份不可用，暂不能生成、提交或导出。")}</p>}
    <fieldset disabled={locked}>
      <legend>{t("来源与演奏版本")}</legend>
      <div className="config-fields">
        <label className="field"><span>{t("固定原曲校订快照")}</span><select value={draft.sourceId} onChange={event => {
          const sourceId = event.target.value; edit(previous => ({...previous, sourceId, melodyVoices: []}));
        }}><option value="">{t("请选择来源")}</option>{sources.map(revision => <option key={revision.id} value={revision.id}>{revision.name} · {revision.createdAt}</option>)}
          {draft.sourceId && !source && <option value={draft.sourceId}>{t("原选择已不可用，请重新选择")}</option>}</select></label>
        <label className="field"><span>{t("版本")}</span><select value={draft.mode} onChange={event => {const mode = event.target.value as Draft['mode']; edit(previous => ({...previous, mode}));}}>
          <option value="melody-simple">{t("旋律简易版")}</option><option value="basic-solo">{t("基础独奏版")}</option></select></label>
        <label className="field gz-wide-field"><span>{t("新候选名称（可留空）")}</span><input value={draft.name} maxLength={200}
          onChange={event => {const name = event.target.value; edit(previous => ({...previous, name}));}}/></label>
      </div>
      {!sources.length && <p className="hint">{t("请先校订原曲并保存快照；游戏或既有改编结果不能作为来源。")}</p>}
      {sourceDocument && <p className="hint">{t("来源：{value1}音 / {value2}声部 / 0—{value3}秒。{value4}{value5}", {value1: uiValue(sourceDocument.notes.length), value2: uiValue(sourceDocument.voices.length), value3: uiValue(sourceDocument.durationSec), value4: uiValue(sourceDocument.tempoMap.length ? t("已含明确速度。") : t("速度未确认。")), value5: uiValue(sourceDocument.timeSignatures.length ? t("已含拍号。") : t("拍号未确认。"))})}</p>}
      <VoicePicker label={t("明确选择旋律声部")} voices={sourceDocument?.voices ?? []} notes={sourceDocument?.notes ?? []} selected={draft.melodyVoices}
        onChange={melodyVoices => edit(previous => ({...previous, melodyVoices}))}/>
      <p className="hint">{t("仅保留选定旋律；来源中的其他音符会列入省略记录。基础独奏另按你填写的和声生成左手空弦伴奏。")}</p>
      <div className="config-fields">
        <label className="field"><span>{t("整体移调（半音）")}</span><input type="number" step="1" value={draft.transpose}
          onChange={event => {const transpose = event.target.value; edit(previous => ({...previous, transpose}));}}/></label>
        <label className="field"><span>{t("简谱 1 对应音高")}</span><input value={draft.tonic} maxLength={8}
          onChange={event => {const tonic = event.target.value; edit(previous => ({...previous, tonic}));}}/></label>
        <label className="field"><span>{t("踏板处理")}</span><select value={draft.pedal} onChange={event => {const pedal = event.target.value as Draft['pedal']; edit(previous => ({...previous, pedal}));}}>
          <option value="reject">{t("有踏板时阻止生成")}</option><option value="omit">{t("明确省略踏板并记录")}</option></select></label>
      </div>
      <p className="hint">{t("移调同时作用于旋律和用户和声音高；来源不变，不自动折八度。简谱主音只定义数字唱名，不推断调性。")}</p>
      <AdvancedSettings compact={compact}><h4>{t("自定义弦表与规则 · 未验证")}</h4>
      <p className="hint">{t("初始21弦方案与规则数字仅供填写参考，预设本身未被认证。请按实琴和演奏者意见修改，已有定弦与试弹声明请查看下方记录。 右手可用空弦或按升，左手伴奏仅用空弦；首版不提供滑音或摇指模拟。")}</p>
      <fieldset className="gz-tuning-form" disabled={draft.profileJson !== null}>
        <legend>{t("填写实际定弦方案")}</legend>
        <label className="field"><span>{t("定弦方案名称")}</span><input value={draft.profile.name} maxLength={200}
          onChange={event => {const name = event.target.value; editProfile(previous => ({...previous, name}));}}/></label>
        <label className="field"><span>{t("参数来源与待确认事项")}</span><textarea rows={2} value={draft.profile.sourceNote} maxLength={2000}
          onChange={event => {const sourceNote = event.target.value; editProfile(previous => ({...previous, sourceNote}));}}/></label>
        <div className="gz-table-scroll gz-tuning-scroll"><table className="gz-table gz-tuning-table">
          <caption>{t("弦表 · {value1} / 64根", {value1: uiValue(draft.profile.strings.length)})}</caption>
          <thead><tr><th scope="col">{t("弦位")}</th><th scope="col">{t("显示名称")}</th><th scope="col">{t("空弦音高")}</th><th scope="col">{t("允许按升")}</th><th scope="col">{t("操作")}</th></tr></thead>
          <tbody>{draft.profile.strings.map((string, index) => <tr key={string.id}>
            <td><input type="number" min="1" max="64" step="1" value={string.position} aria-label={t("第{value1}行弦位", {value1: uiValue(index + 1)})}
              onChange={event => editString(string.id, 'position', event.target.value)}/></td>
            <td><input value={string.label} maxLength={200} aria-label={t("第{value1}行弦显示名称", {value1: uiValue(index + 1)})}
              onChange={event => editString(string.id, 'label', event.target.value)}/></td>
            <td><input value={string.openPitch} maxLength={8} placeholder={t("如 D4")} spellCheck={false} aria-label={t("第{value1}行空弦音高", {value1: uiValue(index + 1)})}
              onChange={event => editString(string.id, 'openPitch', event.target.value)}/></td>
            <td><select value={string.maxPressSemitones} aria-label={t("第{value1}行允许按升量", {value1: uiValue(index + 1)})}
              onChange={event => editString(string.id, 'maxPressSemitones', event.target.value)}>
              <option value="0">{t("不按升")}</option><option value="1">{t("最多1半音")}</option><option value="2">{t("最多2半音")}</option></select></td>
            <td><button type="button" disabled={draft.profile.strings.length <= 1} aria-label={t("删除第{value1}行弦", {value1: uiValue(index + 1)})}
              onClick={() => editProfile(previous => ({...previous, strings: previous.strings.length > 1 ? previous.strings.filter(item => item.id !== string.id) : previous.strings}))}>{t("删除")}</button></td>
          </tr>)}</tbody>
        </table></div>
        <div className="nr-actions"><button type="button" disabled={draft.profile.strings.length >= 64} onClick={addString}>{t("添加一根弦")}</button>
          <span>{t("至少1根，最多64根；新增后请填写空弦音高。")}</span></div>
        <p className="hint">{t("弦位使用1—64之间的不重复整数；删除弦不会自动重排其余弦位。音高可写 D4、F#4 或 Bb3，字母后的数字表示八度。")}</p>
        <h4>{t("演奏规则")}</h4>
        <p className="hint">{t("以下数值用于有限规则检查，配置本身仍标记未验证。弦位跨度按最大与最小弦位之差计算；按弦准备到释放期间占用左手。")}</p>
        {ruleGroups.map(group => <div className="gz-rule-group" key={group.title}>
          <h5>{m(group.title)}</h5><div className="config-fields">{group.fields.map(field => <label className="field" key={field.key}>
            <span>{m(field.label)}</span><input type="number" min={field.min} max={field.max} step={field.step} value={draft.profile.limits[field.key]}
              onChange={event => {const value = event.target.value; editProfile(previous => ({...previous, limits: {...previous.limits, [field.key]: value}}));}}/>
          </label>)}</div>
        </div>)}
      </fieldset>
      {!compact && profileInspection.issue && <p className="nr-error" role="status">{t("定弦或规则尚未完整：{value1}", {value1: uiValue(displayMessage(profileInspection.issue))})}</p>}
      {!compact && draft.profileJson !== null && <p className="nr-error" role="status">{t("高级配置有未应用的输入；请先应用或撤销，下方预览暂不可用。")}</p>}
      <details className="gz-profile"><summary>{t("高级查看 / 编辑 JSON（可选）")}</summary>
        <p className="hint">{t("通常直接使用上方表单。高级配置须完整通过检查后才能应用；编辑期间保留并暂停原表单。")}</p>
        <label className="field"><span>{t("完整配置，最多128KiB")}</span><textarea rows={16} value={draft.profileJson ?? profileInspection.json} maxLength={PROFILE_BYTES}
          placeholder={t("表单完整后可在此查看配置，也可粘贴完整配置后应用。")} spellCheck={false}
          onChange={event => {const profileJson = event.target.value; edit(previous => ({...previous, profileJson}));}}/></label>
        <div className="nr-actions"><button type="button" disabled={draft.profileJson === null} onClick={applyProfileJson}>{t("检查并应用高级配置")}</button>
          <button type="button" disabled={draft.profileJson === null} onClick={() => edit(previous => ({...previous, profileJson: null}))}>{t("撤销高级编辑")}</button></div>
      </details>
      {draft.mode === 'basic-solo' && <div>
        <h4>{t("用户和声与左手伴奏")}</h4>
        <p className="hint">{t("按时间段明确填写和声音高，音名间用空格分隔，如 C3 E3 G3。段落不能重叠或超出来源范围；此处不会自动识别原曲和声。")}</p>
        <div className="config-fields"><label className="field"><span>{t("左手节奏")}</span><select value={draft.pattern} onChange={event => {const pattern = event.target.value as Draft['pattern']; edit(previous => ({...previous, pattern}));}}>
          <option value="sparse">{t("稀疏：每段首音")}</option><option value="regular">{t("规律：按已确认速度逐拍轮转")}</option></select></label></div>
        {draft.harmony.map((row, index) => <div className="config-fields gz-harmony-row" key={row.id}>
          <label className="field"><span>{t("第{value1}段开始（秒）", {value1: uiValue(index + 1)})}</span><input type="number" min="0" step="0.01" value={row.start}
            onChange={event => {const start = event.target.value; edit(previous => ({...previous, harmony: previous.harmony.map(item => item.id === row.id ? {...item, start} : item)}));}}/></label>
          <label className="field"><span>{t("结束（秒）")}</span><input type="number" min="0" step="0.01" value={row.end}
            onChange={event => {const end = event.target.value; edit(previous => ({...previous, harmony: previous.harmony.map(item => item.id === row.id ? {...item, end} : item)}));}}/></label>
          <label className="field gz-wide-field"><span>{t("依次轮转的音高")}</span><input value={row.pitches} maxLength={1000} placeholder="C3 E3 G3"
            onChange={event => {const pitches = event.target.value; edit(previous => ({...previous, harmony: previous.harmony.map(item => item.id === row.id ? {...item, pitches} : item)}));}}/></label>
          <button type="button" onClick={() => edit(previous => ({...previous, harmony: previous.harmony.filter(item => item.id !== row.id)}))}>{t("删除第{value1}段", {value1: uiValue(index + 1)})}</button>
        </div>)}
        <button type="button" disabled={draft.harmony.length >= 256} onClick={() => edit(previous => ({...previous, harmony: [...previous.harmony,
          {id: uid(), start: '', end: '', pitches: ''}]}))}>{t("添加和声段")}</button>
        <label className="field"><span>{t("和声方案来源与说明")}</span><textarea rows={2} maxLength={2000} value={draft.harmonyNote}
          onChange={event => {const harmonyNote = event.target.value; edit(previous => ({...previous, harmonyNote}));}}/></label>
      </div>}
      </AdvancedSettings>
      {compact && profileInspection.issue && <p className="nr-error" role="status">{t("定弦或规则尚未完整：{value1}", {value1: uiValue(displayMessage(profileInspection.issue))})}</p>}
      {compact && draft.profileJson !== null && <p className="nr-error" role="status">{t("高级配置有未应用的输入；请先应用或撤销，下方预览暂不可用。")}</p>}
      <div className="nr-actions"><button type="button" disabled={!sourceDocument || !!profileInspection.issue || draft.profileJson !== null} onClick={makePreview}>{t("预览弦位与冲突")}</button>
        <button type="button" disabled={!ready} onClick={() => void submit()}>{t("保存独立古筝候选")}</button></div>
    </fieldset>
    {previewCurrent && preview && <section aria-label={t("固定古筝预览")} className="gz-section">
      <p className="hint">{t("此处只展示有限规则与确定性弦位分配。实际试弹声明及其范围请查看下方记录；该预览不提供试听或音色质量结论。")}</p>
      <details><summary>{t("固定来源与候选标识")}</summary><pre>{canonicalJson(preview.prepared.command)}</pre></details>
      <PreviewDetails key={preview.prepared.command.arrangementId} bound={preview} sourceDocument={sourceDocument}/>
    </section>}
    {record && <section className="gz-section" aria-label={t("当前古筝弦位记录")}>
      <h4>{t("当前分支的历史弦位记录")}</h4>
      <p className="hint">{t("来源：{value1}。 生成时记录了{value2}项变化、{value3}项复核事项。", {value1: uiValue(project.revisions.find(revision => revision.id === record.sourceRevisionId)?.name ?? record.sourceRevisionId), value2: uiValue(record.changes.length), value3: uiValue(record.conflicts.length)})}</p>
      <p className={history.current ? 'hint' : 'nr-error'}>{history.issue ? t("记录核对失败：{value1}", {value1: uiValue(m(history.issue))}) : history.current
        ? t("当前演奏音符与生成记录一致；这是规则层记录。定弦和试弹声明的适用范围请查看下方历史。")
        : t("历史弦位记录已过期：当前音符与生成结果不同，该记录不证明当前文档仍满足约束。")}</p>
      <StringTable assignments={record.guzhengStrings ?? []} document={project.revisions.find(revision => revision.id === record.resultRevisionId)?.composition.noteDocument}
        sourceDocument={project.revisions.find(revision => revision.id === record.sourceRevisionId)?.composition.noteDocument}
        mappings={record.mappings} changes={record.changes}/>
    </section>}
    <section className="gz-section" aria-label={t("古筝简谱预览与导出")}>
      <h3>{t("确认谱面时值后查看简谱")}</h3>
      {!currentDocument ? <p className="hint">{t("提交古筝候选后，在该分支确认速度、拍号与量化时值，再生成简谱。")}</p> : <>
        <p className="hint">{t("当前文档：{value1}音。{value2}简谱使用现有谱面时值；量化保留原演奏秒。若需修改速度或拍号，请使用音符编辑区。", {value1: uiValue(currentDocument.notes.length), value2: uiValue(currentDocument.score ? t("已存在明确生成的量化谱面。") : t("尚未生成量化谱面。"))})}</p>
        <fieldset disabled={locked}>
          <legend>{t("明确量化与简谱设置")}</legend>
          <div className="config-fields"><label className="field"><span>{t("谱面量化网格")}</span><select value={scoreDraft.grid}
            onChange={event => {const grid = event.target.value; editScore(previous => ({...previous, grid}));}}>
            <option value="240">{t("十六分音符")}</option><option value="480">{t("八分音符")}</option><option value="960">{t("四分音符")}</option></select></label>
            <button type="button" disabled={!onQuantize || !currentDocument.tempoMap.length || !currentDocument.timeSignatures.length} onClick={() => void quantize()}>
              {currentDocument.score ? t("按所选网格重新量化") : t("确认并生成量化谱面")}</button></div>
          {!onQuantize && <p className="hint">{t("此环境未连接量化写入操作，可在音符编辑区明确量化后回到这里。")}</p>}
          <div className="config-fields">
            <label className="field gz-wide-field"><span>{t("本次简谱标题")}</span><input maxLength={1000} value={scoreDraft.title}
              onChange={event => {const title = event.target.value; editScore(previous => ({...previous, title}));}}/></label>
            <label className="field"><span>{t("1 对应音高（含八度）")}</span><input value={scoreDraft.tonic} maxLength={8}
              onChange={event => {const tonic = event.target.value; editScore(previous => ({...previous, tonic}));}}/></label>
            <label className="field"><span>{t("每行小节")}</span><select value={scoreDraft.barsPerLine}
              onChange={event => {const barsPerLine = Number(event.target.value) as 2 | 4; editScore(previous => ({...previous, barsPerLine}));}}>
              <option value="2">{t("2小节")}</option><option value="4">{t("4小节")}</option></select></label>
          </div>
          <VoicePicker label={t("简谱包含的声部（明确选择1—4个）")} voices={currentDocument.voices} notes={currentDocument.notes} selected={scoreDraft.voiceIds} maximum={4}
            onChange={voiceIds => editScore(previous => ({...previous, voiceIds}))}/>
          <p className="hint">{t("未选声部：{value1}。 数字按明确主音的大调自然级数与升号标记，不自动判断原调。", {value1: uiValue(currentDocument.voices.filter(voice => !scoreDraft.voiceIds.includes(voice.id)).map(voice => voice.name).join('、') || t("无"))})}</p>
          <div className="nr-actions"><button type="button" disabled={!currentDocument.score || !scoreDraft.voiceIds.length} onClick={makeScorePreview}>{t("预览当前简谱")}</button>
            <button type="button" disabled={!onExportJianpu || !scoreCurrent} onClick={() => void exportScore()}>{t("导出固定简谱包")}</button></div>
          <p className="hint">{t("简谱包包含全部SVG页、可编辑音符文档、谱面时值和来源信息，并保存独立来源清单。文件由桌面服务写入明确选择的目录。")}</p>
          {!onExportJianpu && <p className="hint">{t("此环境未连接简谱包导出服务。")}</p>}
        </fieldset>
      </>}
      {scoreVisible && <div aria-label={t("简谱图像预览")}>
        <p className={scoreCurrent ? 'hint' : 'nr-error'}>{t("{value1} · 固定工程版本{value2}", {value1: uiValue(scoreCurrent ? t("当前简谱预览") : t("历史简谱已过期：工程、文档或简谱设置已变化，不能导出。")), value2: uiValue(scoreVisible.version)})}</p>
        <p className="hint">{t("未包含声部：{value1}。简谱生成本身不代表演奏者确认，已有范围声明请查看下方记录。", {value1: uiValue(scoreVisible.score.excludedVoiceIds.join('、') || t("无"))})}</p>
        {scoreImagePage && <figure className="gz-score-sheet"><img alt={t("{value1}，第{value2}页简谱", {value1: uiValue(scoreVisible.score.options.title), value2: uiValue(scorePage + 1)})}
          src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(scoreImagePage.svg)} width={scoreImagePage.width} height={scoreImagePage.height}/>
          <figcaption>{t("第{value1} / {value2}页 · {value3}个音符标识", {value1: uiValue(scorePage + 1), value2: uiValue(scoreVisible.score.pages.length), value3: uiValue(scoreImagePage.noteIds.length)})}</figcaption></figure>}
        {scoreVisible.score.pages.length > 1 && <div className="nr-actions"><button type="button" disabled={scorePage === 0} onClick={() => setScorePage(page => page - 1)}>{t("上一页谱面")}</button>
          <button type="button" disabled={scorePage + 1 >= scoreVisible.score.pages.length} onClick={() => setScorePage(page => page + 1)}>{t("下一页谱面")}</button></div>}
        {scoreImagePage && <ScoreTokenTable key={scoreImagePage.index} score={scoreVisible.score} noteIds={scoreImagePage.noteIds}/>}
      </div>}
    </section>
    {showPerformerReview&&<PerformerReviewPanel project={project} libraryIdentity={libraryIdentity}
      profile={draft.profileJson === null ? profileInspection.profile : null} disabled={locked} call={onPerformerReviewCall}/>}
    {status && <p className="nr-status" role="status">{displayMessage(status)}</p>}
    {issue && <p className="nr-error" role="alert">{displayMessage(issue)}</p>}
  </section>;
}
