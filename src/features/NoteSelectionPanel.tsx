import {useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {sha256Utf8} from '../domain/command-digest';
import {applyNoteEdits, validateNoteDocument, type NoteEdit} from '../score/notes';
import type {NoteDocument} from '../score/types';
import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';

export interface NoteSelectionOwner {
  libraryId: string;
  projectId: string;
  branchId: string;
  docId: string;
  version: number;
}
export interface NoteSelectionPanelProps {
  doc: NoteDocument;
  owner: NoteSelectionOwner;
  disabled?: boolean;
  /** Capture this owner, reject failures, and persist through the existing notes.edit transaction. */
  onEdit: (edits: NoteEdit[]) => Promise<unknown>;
}
export interface NoteSelectionFilterDraft {
  sourceVoiceId: string;
  startSec: string;
  endSec: string;
  minimumPitch: string;
  maximumPitch: string;
}
export interface NoteSelectionMatch {id: string; voiceId: string; startSec: number; pitch: number; pitchCents: number}
export interface NoteSelectionPreview {
  owner: NoteSelectionOwner;
  documentFingerprint: string;
  matches: NoteSelectionMatch[];
}
export interface PreparedNoteVoiceAssignment {
  owner: NoteSelectionOwner;
  beforeFingerprint: string;
  expectedFingerprint: string;
  selectedIds: string[];
  edits: NoteEdit[];
}
export const NOTE_SELECTION_ASSIGNMENT_LIMIT = 1000;
const PAGE_SIZE = 50;
const identity = (owner: NoteSelectionOwner) => JSON.stringify([owner.libraryId, owner.projectId, owner.branchId, owner.docId]);
const ownerKey = (owner: NoteSelectionOwner) => JSON.stringify([identity(owner), owner.version]);
const failure = (detail: string): never => {throw new Error(detail);};
function ownerMatchesDocument(doc: NoteDocument, owner: NoteSelectionOwner) {
  if (![owner.libraryId, owner.projectId, owner.branchId, owner.docId].every(value => typeof value === 'string' && value.length > 0) ||
    !Number.isSafeInteger(owner.version) || owner.version < 0 || owner.docId !== doc.id) failure('当前工作区或音符文档身份不完整，请重新读取工程。');
}
export function noteSelectionDocumentFingerprint(doc: NoteDocument): string {
  return sha256Utf8(JSON.stringify(doc));
}
function numeric(value: string, label: string): number {
  const text = value.trim();
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text)))
    failure(`${label}须填写有限数值。`);
  return Number(text);
}

/** Time uses onset in [start, end); pitch bounds include both MIDI semitones. */
export function previewNoteSelection(doc: NoteDocument, owner: NoteSelectionOwner, draft: NoteSelectionFilterDraft): NoteSelectionPreview {
  validateNoteDocument(doc); ownerMatchesDocument(doc, owner);
  const start = numeric(draft.startSec, '开始时间'), end = numeric(draft.endSec, '结束时间');
  const minimum = numeric(draft.minimumPitch, '最低音高'), maximum = numeric(draft.maximumPitch, '最高音高');
  if (start < 0 || end <= start || end > doc.durationSec) failure(`时间范围须在 0—${doc.durationSec} 秒内，结束必须晚于开始。`);
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 0 || maximum > 127 || minimum > maximum)
    failure('音高范围须为 0—127 的整数，最低音不能高于最高音。');
  if (draft.sourceVoiceId && !doc.voices.some(voice => voice.id === draft.sourceVoiceId)) failure('筛选声部已不存在，请重新选择。');
  const matches = doc.notes.filter(note => (!draft.sourceVoiceId || note.voiceId === draft.sourceVoiceId) &&
    note.startSec >= start && note.startSec < end && note.pitch >= minimum && note.pitch <= maximum)
    .map(note => ({id: note.id, voiceId: note.voiceId, startSec: note.startSec, pitch: note.pitch, pitchCents: note.pitchCents}))
    .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch || a.id.localeCompare(b.id));
  return {owner: {...owner}, documentFingerprint: noteSelectionDocumentFingerprint(doc), matches};
}

export function prepareNoteVoiceAssignment(preview: NoteSelectionPreview, doc: NoteDocument, owner: NoteSelectionOwner,
  selectedIds: readonly string[], targetVoiceId: string): PreparedNoteVoiceAssignment {
  validateNoteDocument(doc); ownerMatchesDocument(doc, owner);
  if (doc.stage === 'raw') failure('原始音符只读，请先创建校订分支。');
  if (ownerKey(preview.owner) !== ownerKey(owner) || preview.documentFingerprint !== noteSelectionDocumentFingerprint(doc))
    failure('筛选预览已过期：工程、音符或声部发生变化，请重新预览并选择。');
  if (!selectedIds.length) failure('没有选中音符，请先预览并明确选择匹配音符。');
  if (selectedIds.length > NOTE_SELECTION_ASSIGNMENT_LIMIT) failure(`单次最多分配 ${NOTE_SELECTION_ASSIGNMENT_LIMIT} 个音符，请缩小筛选范围。`);
  if (new Set(selectedIds).size !== selectedIds.length) failure('所选音符 ID 重复，请重新选择。');
  const matched = new Set(preview.matches.map(note => note.id));
  if (selectedIds.some(id => !matched.has(id))) failure('所选音符不在这次筛选预览中，请重新选择。');
  if (!targetVoiceId || !doc.voices.some(voice => voice.id === targetVoiceId)) failure('请明确选择当前文档中的目标声部。');
  const notes = new Map(doc.notes.map(note => [note.id, note]));
  const edits: NoteEdit[] = [];
  for (const id of selectedIds) {
    const note = notes.get(id) ?? failure('所选音符已不存在，请重新预览。');
    if (note.voiceId !== targetVoiceId) edits.push({kind: 'update', id, patch: {voiceId: targetVoiceId}});
  }
  if (!edits.length) failure('所选音符已经全部属于目标声部，没有需要提交的修改。');
  // This is a read-only expected-result projection using the same existing edit rules.
  const expected = applyNoteEdits(doc, edits).document;
  return {owner: {...owner}, beforeFingerprint: preview.documentFingerprint, expectedFingerprint: noteSelectionDocumentFingerprint(expected), selectedIds: [...selectedIds], edits};
}

/** No await separates this final owner check from the captured callback invocation. */
export async function dispatchPreparedNoteVoiceAssignment(prepared: PreparedNoteVoiceAssignment,
  current: () => Pick<NoteSelectionPanelProps, 'doc' | 'owner' | 'disabled'>,
  onEdit: NoteSelectionPanelProps['onEdit']): Promise<void> {
  const now = current(); ownerMatchesDocument(now.doc, now.owner);
  if (now.disabled || now.doc.stage === 'raw') failure('当前音符不可修改，请稍后重试或先创建校订分支。');
  if (ownerKey(now.owner) !== ownerKey(prepared.owner) || noteSelectionDocumentFingerprint(now.doc) !== prepared.beforeFingerprint)
    failure('提交前工程、音符或声部已变化，本次未分配，请重新预览。');
  await onEdit(structuredClone(prepared.edits));
}

export function noteVoiceAssignmentReadback(prepared: PreparedNoteVoiceAssignment, doc: NoteDocument,
  owner: NoteSelectionOwner): 'waiting' | 'confirmed' | 'stale' {
  if (identity(owner) !== identity(prepared.owner) || owner.docId !== doc.id) return 'stale';
  const fingerprint = noteSelectionDocumentFingerprint(doc);
  if (owner.version > prepared.owner.version && fingerprint === prepared.expectedFingerprint) return 'confirmed';
  return owner.version === prepared.owner.version && fingerprint === prepared.beforeFingerprint ? 'waiting' : 'stale';
}

/** Identity changes reset this owner's drafts; ordinary version changes only invalidate its preview. */
export function NoteSelectionPanel(props: NoteSelectionPanelProps) {
  useLocale();
  return <NoteSelectionEditor key={identity(props.owner)} {...props}/>;
}
type Pending = {token: number; phase: 'submitting' | 'readback'; prepared: PreparedNoteVoiceAssignment};
function NoteSelectionEditor({doc, owner, disabled = false, onEdit}: NoteSelectionPanelProps) {
  useLocale();
  const id = useId();
  const [draft, setDraft] = useState<NoteSelectionFilterDraft>({sourceVoiceId: '', startSec: '0', endSec: String(doc.durationSec), minimumPitch: '0', maximumPitch: '127'});
  const [target, setTarget] = useState('');
  const [preview, setPreview] = useState<NoteSelectionPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const [issue, setIssue] = useState('');
  const [status, setStatus] = useState('');
  const latest = useRef({doc, owner, disabled, onEdit}); latest.current = {doc, owner, disabled, onEdit};
  const pendingRef = useRef<Pending | null>(null), live = useRef(false), serial = useRef(0);
  const fingerprint = useMemo(() => noteSelectionDocumentFingerprint(doc), [doc, doc.notes, doc.voices, doc.score]);
  const current = !!preview && ownerKey(preview.owner) === ownerKey(owner) && preview.documentFingerprint === fingerprint;
  const locked = disabled || !!pending;
  const raw = doc.stage === 'raw';
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const pages = Math.ceil((preview?.matches.length ?? 0) / PAGE_SIZE), shownPage = Math.min(page, Math.max(0, pages - 1));
  const changeCount = current ? doc.notes.filter(note => selectedSet.has(note.id) && note.voiceId !== target).length : 0;

  function complete(request: Pending) {
    if (!live.current || pendingRef.current?.token !== request.token) return;
    const now = latest.current, outcome = noteVoiceAssignmentReadback(request.prepared, now.doc, now.owner);
    if (outcome === 'waiting') return;
    pendingRef.current = null; setPending(null);
    if (outcome === 'confirmed') {
      setPreview(null); setSelected([]); setIssue('');
      setStatus(`已从工程读回 ${request.prepared.edits.length} 个音符的声部分配。音高和时间保持；已有谱面需要重新生成。`);
    } else {
      setStatus('请求已返回，但当前工程版本已变化，尚未在当前视图确认本次分配；请核对原分支后重新预览。');
    }
  }
  useLayoutEffect(() => {live.current = true; return () => {live.current = false; pendingRef.current = null;};}, []);
  useLayoutEffect(() => {const request = pendingRef.current; if (request?.phase === 'readback') complete(request);});

  function editFilter(patch: Partial<NoteSelectionFilterDraft>) {
    if (pendingRef.current || latest.current.disabled) return;
    setDraft(value => ({...value, ...patch})); setPreview(null); setSelected([]); setPage(0); setIssue(''); setStatus('');
  }
  function makePreview() {
    if (pendingRef.current || latest.current.disabled) return;
    try {setPreview(previewNoteSelection(latest.current.doc, latest.current.owner, draft)); setSelected([]); setPage(0); setIssue(''); setStatus('筛选结果已固定，请明确勾选需要分配的音符。');}
    catch (error) {setPreview(null); setSelected([]); setIssue(error instanceof Error ? error.message : String(error));}
  }
  function toggle(noteId: string, checked: boolean) {
    if (pendingRef.current || !current || raw || latest.current.disabled) return;
    if (checked && selected.length >= NOTE_SELECTION_ASSIGNMENT_LIMIT) {setIssue(`单次最多选择 ${NOTE_SELECTION_ASSIGNMENT_LIMIT} 个音符，请缩小范围。`); return;}
    setSelected(value => checked ? [...value, noteId] : value.filter(id => id !== noteId)); setIssue('');
  }
  async function submit() {
    if (pendingRef.current || !live.current || !preview) return;
    const now = latest.current;
    if (now.disabled) return;
    try {
      const prepared = prepareNoteVoiceAssignment(preview, now.doc, now.owner, selected, target);
      const request: Pending = {token: ++serial.current, phase: 'submitting', prepared};
      pendingRef.current = request; setPending(request); setIssue(''); setStatus('正在提交所选音符的声部分配…');
      try {
        await dispatchPreparedNoteVoiceAssignment(prepared, () => latest.current, now.onEdit);
        if (!live.current || pendingRef.current?.token !== request.token) return;
        const waiting: Pending = {...request, phase: 'readback'};
        pendingRef.current = waiting; setPending(waiting); setStatus('请求已返回，等待工程读回；尚未确认保存。'); complete(waiting);
      } catch (error) {
        if (!live.current || pendingRef.current?.token !== request.token) return;
        pendingRef.current = null; setPending(null); setStatus('');
        setIssue('本次分配未确认，筛选与选择草稿已保留：' + (error instanceof Error ? error.message : String(error)));
      }
    } catch (error) {setIssue(error instanceof Error ? error.message : String(error));}
  }
  const failurePrefix = '本次分配未确认，筛选与选择草稿已保留：';
  const translatedIssue = issue.startsWith(failurePrefix)
    ? t('本次分配未确认，筛选与选择草稿已保留：{detail}', {detail: m(issue.slice(failurePrefix.length))})
    : m(issue);
  return <details className="note-selection-panel" aria-label={t('批量筛选与声部分配')} style={{margin: '16px 0', borderTop: '1px solid var(--border)', paddingTop: 8}}>
    <summary>{t('批量整理声部 · 筛选、预览并分配音符')}</summary>
    <p className="hint">{t('只按你填写的条件筛选，不自动识别旋律。分配只改变声部，音高、起音、时长和原始快照保持。')}</p>
    {raw && <p className="nr-notice">{t('原始音符只读：可以查看筛选结果，创建校订分支后才能分配声部。')}</p>}
    <fieldset disabled={locked} style={{border: 0, padding: 0, minWidth: 0}}><legend>{t('筛选条件')}</legend>
      <div className="config-fields"><label className="field" htmlFor={`${id}-source`}><span>{t('现有声部')}</span><select id={`${id}-source`} value={draft.sourceVoiceId} onChange={event => editFilter({sourceVoiceId: event.target.value})}>
        <option value="">{t('全部现有声部')}</option>{doc.voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
        {draft.sourceVoiceId && !doc.voices.some(voice => voice.id === draft.sourceVoiceId) && <option value={draft.sourceVoiceId}>{t('原声部已不存在，请重选')}</option>}</select></label>
        {([{key: 'startSec', label: '起音开始 / 秒'}, {key: 'endSec', label: '起音结束 / 秒'}, {key: 'minimumPitch', label: '最低 MIDI 音高'}, {key: 'maximumPitch', label: '最高 MIDI 音高'}] as const).map(field =>
          <label className="field" key={field.key} htmlFor={`${id}-${field.key}`}><span>{t(field.label)}</span><input id={`${id}-${field.key}`} type="text" inputMode={field.key.includes('Pitch') ? 'numeric' : 'decimal'} value={draft[field.key]} onChange={event => editFilter({[field.key]: event.target.value})}/></label>)}
      </div><p className="hint">{t('按起音时间筛选：包含开始秒，不包含结束秒；音高包含上下界，按 MIDI 整数音高匹配，音分保持原值。')}</p>
      <button type="button" onClick={makePreview}>{t('预览匹配音符')}</button>
    </fieldset>
    {preview && <section aria-label={t('筛选结果')}><p role="status">{current
      ? t('匹配 {matched} 个音符 · 已选 {selected} 个', {matched: preview.matches.length, selected: selected.length})
      : t('匹配 {matched} 个音符 · 已选 {selected} 个 · 预览已过期，请重新预览', {matched: preview.matches.length, selected: selected.length})}</p>
      <div className="nr-actions"><button type="button" disabled={locked || raw || !current || !preview.matches.length || preview.matches.length > NOTE_SELECTION_ASSIGNMENT_LIMIT}
        onClick={() => {if (!pendingRef.current && current && !latest.current.disabled && !raw) {setSelected(preview.matches.map(note => note.id)); setIssue('');}}}>{t('选择全部匹配')}</button>
        <button type="button" disabled={locked || !selected.length} onClick={() => {if (!pendingRef.current) setSelected([]);}}>{t('清空选择')}</button>
        {preview.matches.length > NOTE_SELECTION_ASSIGNMENT_LIMIT && <span>{t('匹配超过 {limit} 个，请缩小范围或逐个选择，未截断结果。', {limit: NOTE_SELECTION_ASSIGNMENT_LIMIT})}</span>}</div>
      {!preview.matches.length ? <p className="hint">{t('没有匹配音符，请调整筛选条件。')}</p> : <div style={{overflow: 'auto', maxHeight: 260, marginTop: 12}}><table style={{width: '100%'}}><caption>{t('精确音符 ID（第 {page} / {pages} 页，每页 {pageSize} 项）', {page: shownPage + 1, pages, pageSize: PAGE_SIZE})}</caption><thead><tr><th scope="col">{t('选择')}</th><th scope="col">{t('音符 ID')}</th><th scope="col">{t('当前声部')}</th><th scope="col">{t('起音 / 秒')}</th><th scope="col">{t('MIDI 音高')}</th></tr></thead><tbody>
        {preview.matches.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE).map(note => <tr key={note.id}><td><input aria-label={t('选择音符 {id}', {id: note.id})} type="checkbox" checked={selectedSet.has(note.id)} disabled={locked || raw || !current} onChange={event => toggle(note.id, event.target.checked)}/></td>
          <td><code>{note.id}</code></td><td>{doc.voices.find(voice => voice.id === note.voiceId)?.name ?? t('声部已变化')}</td><td>{String(note.startSec)}</td><td>{note.pitch}{note.pitchCents ? t('（{cents} 音分）', {cents: note.pitchCents}) : ''}</td></tr>)}
      </tbody></table></div>}
      {pages > 1 && <div className="nr-actions"><button type="button" disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)}>{t('上一页匹配音符')}</button><button type="button" disabled={shownPage >= pages - 1} onClick={() => setPage(shownPage + 1)}>{t('下一页匹配音符')}</button></div>}
      {!!selected.length && <details><summary>{t('查看全部已选音符 ID（{count}）', {count: selected.length})}</summary><pre style={{maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{selected.join('\n')}</pre></details>}
    </section>}
    <fieldset disabled={locked || raw} style={{border: 0, padding: 0, marginTop: 16, minWidth: 0}}><legend>{t('分配到已有声部')}</legend><div className="config-fields">
      <label className="field" htmlFor={`${id}-target`}><span>{t('目标声部（明确选择）')}</span><select id={`${id}-target`} value={target} onChange={event => {setTarget(event.target.value); setIssue('');}}><option value="">{t('请选择目标声部')}</option>
        {doc.voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}{target && !doc.voices.some(voice => voice.id === target) && <option value={target}>{t('原目标声部已不存在，请重选')}</option>}</select></label>
      <button type="button" className="primary" disabled={!current || !selected.length || selected.length > NOTE_SELECTION_ASSIGNMENT_LIMIT || !doc.voices.some(voice => voice.id === target) || !changeCount} onClick={() => void submit()}>{t('一次分配所选音符')}</button>
    </div><p className="hint">{t('需要新声部时，先在声部管理中创建，再重新预览。单次最多 {limit} 个音符。', {limit: NOTE_SELECTION_ASSIGNMENT_LIMIT})}
      {current && selected.length > 0 && target ? ' ' + t('已选 {selected} 个，实际需改变声部 {changed} 个；已属于目标声部的音符保持。', {selected: selected.length, changed: changeCount}) : ''}</p></fieldset>
    {pending && <p role="status" className="nr-status">{m(status)}</p>}{!pending && status && <p role="status" className="nr-status">{m(status)}</p>}
    {issue && <p role="alert" className="nr-error">{translatedIssue}</p>}
  </details>;
}
