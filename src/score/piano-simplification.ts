import type {Composition} from '../domain/model';
import type {NoteDocument, PerformanceNote} from './types';
import type {ArrangementConflict, PianoArrangementRequest} from './arrangement-types';
import type {
  PianoProtectionReason, PianoProtectionSummary, PianoSimplificationPreview,
  PianoSimplificationRemoval, PianoSimplificationRequest,
} from './piano-simplification-types';
import {parseNoteDocument} from './notes';
import {assessPianoPerformance, parsePianoArrangementRequest} from './piano-arrangement';
import {
  arrangementAssert as ok, arrangementDocumentHash, array, canonicalJson,
  exactKeys, finite, object, stableId, unique,
} from './arrangement-common';

const MAX_NOTES = 50000;
const endOf = (note: PerformanceNote) => note.startSec + note.durationSec;
const ascii = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
type Mapping = {role: unknown; harmonyId: string | null};
type Deletable = {role: 'bass' | 'accompaniment'; harmonyId: string};
type Hands = {rightVoiceId: string; leftVoiceId: string};

export function parsePianoSimplificationRequest(value: unknown): PianoSimplificationRequest {
  const r = object(value, 'simplification');
  exactKeys(r, ['startSec', 'endSec', 'mode', 'protectedNoteIds'], [], 'simplification');
  const startSec = finite(r.startSec, 0, 600, 'simplification.startSec');
  const endSec = finite(r.endSec, 0, 600, 'simplification.endSec');
  ok(endSec > startSec, '局部简化结束必须晚于开始');
  ok(r.mode === 'bass-only' || r.mode === 'sparse-bass', '不支持的局部简化策略');
  const protectedNoteIds = array(r.protectedNoteIds, 'simplification.protectedNoteIds', MAX_NOTES)
    .map((id, index) => stableId(id, `simplification.protectedNoteIds[${index}]`));
  unique(protectedNoteIds, 'simplification.protectedNoteIds');
  return {startSec, endSec, mode: r.mode, protectedNoteIds};
}

function digest(value: unknown, path: string): string {
  ok(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), path + '不是有效摘要'); return value;
}
function boundInput(current: Composition, originalInput: NoteDocument) {
  ok(current?.category === 'piano', '局部简化仅用于钢琴草稿', 'PIANO_SIMPLIFICATION_UNAVAILABLE');
  const document = parseNoteDocument(current.noteDocument), generated = parseNoteDocument(originalInput);
  ok(document.stage === 'arranged' && generated.stage === 'arranged', '需要当前编配草稿及原生成快照', 'PIANO_SIMPLIFICATION_UNAVAILABLE');
  const record = object(current.noteArrangement, 'noteArrangement');
  ok(record.format === 'shengxu-note-arrangement/1' && record.algorithmVersion === 'rules-1', '不支持的原编配记录');
  for (const key of ['id', 'sourceRevisionId', 'sourceDocumentId', 'resultRevisionId', 'documentId']) stableId(record[key], 'noteArrangement.' + key);
  digest(record.sourceDocumentHash, 'sourceDocumentHash');
  const expectedHash = digest(record.resultDocumentHash, 'resultDocumentHash');
  const request = parsePianoArrangementRequest(record.request);
  ok(request.mode === 'basic-solo', '当前记录没有基础独奏左手', 'PIANO_SIMPLIFICATION_UNAVAILABLE');
  const rawHands = object(record.pianoHands, 'pianoHands');
  exactKeys(rawHands, ['rightVoiceId', 'leftVoiceId'], [], 'pianoHands');
  const hands: Hands = {rightVoiceId: stableId(rawHands.rightVoiceId, 'pianoHands.rightVoiceId'),
    leftVoiceId: stableId(rawHands.leftVoiceId, 'pianoHands.leftVoiceId')};
  ok(hands.rightVoiceId !== hands.leftVoiceId, '左右手必须绑定不同声部');
  for (const doc of [document, generated]) {
    const voices = new Set(doc.voices.map(voice => voice.id));
    ok(voices.has(hands.rightVoiceId) && voices.has(hands.leftVoiceId), '左右手绑定声部缺失', 'PIANO_SIMPLIFICATION_UNAVAILABLE');
  }
  ok(generated.id === record.documentId && document.id === record.documentId
    && generated.parentRevisionId === record.sourceRevisionId && document.parentRevisionId === record.sourceRevisionId,
  '当前文档或原生成快照的身份绑定已变化', 'PIANO_SIMPLIFICATION_REFERENCE_DRIFT');
  // Current notes may have user edits. Only the immutable generated reference is hash-bound.
  // This established hash excludes score; it does not attest to original score bytes.
  ok(arrangementDocumentHash(generated) === expectedHash, '原生成快照摘要不匹配', 'PIANO_SIMPLIFICATION_REFERENCE_DRIFT');
  ok(document.durationSec === generated.durationSec && document.sourceRawRevisionId === generated.sourceRawRevisionId
    && canonicalJson(document.source) === canonicalJson(generated.source),
  '当前草稿不能替换原编配来源或时长', 'PIANO_SIMPLIFICATION_REFERENCE_DRIFT');
  ok(request.harmony.length > 0, '基础独奏固定规则缺少明确和声');
  const harmonies = [...request.harmony].sort((a, b) => a.startSec - b.startSec || ascii(a.id, b.id));
  for (let index = 0; index < harmonies.length; index++) {
    const harmony = harmonies[index];
    ok(harmony.endSec <= document.durationSec, '固定和声范围超出文档，不能评估局部简化');
    if (index) ok(harmonies[index - 1].endSec <= harmony.startSec, '固定和声段重叠，不能评估局部简化');
  }
  if (request.simplifyRange) ok(request.simplifyRange.endSec <= document.durationSec, '固定生成简化范围超出文档');
  const harmonyIds = new Set(harmonies.map(harmony => harmony.id));
  const originalNotes = new Map(generated.notes.map(note => [note.id, note]));
  const mappings = new Map<string, Mapping>();
  for (const [index, value] of array(record.mappings, 'noteArrangement.mappings', MAX_NOTES).entries()) {
    const path = `noteArrangement.mappings[${index}]`, mapping = object(value, path);
    exactKeys(mapping, ['outputNoteId', 'sourceNoteIds', 'role', 'harmonyId'], [], path);
    const id = stableId(mapping.outputNoteId, path + '.outputNoteId');
    ok(!mappings.has(id) && originalNotes.has(id), '原映射重复或引用了原生成文档外的音符', 'PIANO_SIMPLIFICATION_REFERENCE_DRIFT');
    const sources = array(mapping.sourceNoteIds, path + '.sourceNoteIds', 32).map((source, i) => stableId(source, path + `.sourceNoteIds[${i}]`));
    unique(sources, path + '.sourceNoteIds');
    // Unknown roles or unresolved harmonies grant no deletion authority.
    const harmonyId = typeof mapping.harmonyId === 'string' && harmonyIds.has(mapping.harmonyId) ? mapping.harmonyId : null;
    mappings.set(id, {role: mapping.role, harmonyId});
  }
  return {document, generated, request, hands, originalNotes, mappings};
}

const UNAVAILABLE_ANALYSIS = new Set(['PIANO_ASSESSMENT_REQUEST_INVALID', 'PIANO_SOURCE_INVALID',
  'PIANO_HANDS_INVALID', 'PIANO_HANDS_VOICE_MISSING', 'PIANO_SOURCE_UNCONFIRMED', 'PIANO_ASSESSMENT_UNAVAILABLE']);
function assess(document: NoteDocument, request: PianoArrangementRequest, hands: Hands): ArrangementConflict[] {
  const conflicts = assessPianoPerformance(structuredClone(document), structuredClone(request), {...hands});
  ok(!conflicts.some(conflict => /LIMIT/i.test(conflict.code)), '钢琴分析达到资源或诊断上限，不能采用部分分析', 'PIANO_SIMPLIFICATION_ANALYSIS_LIMIT');
  ok(!conflicts.some(conflict => UNAVAILABLE_ANALYSIS.has(conflict.code)), '钢琴分析配置无效或未完成，不能准备局部简化', 'PIANO_SIMPLIFICATION_ANALYSIS_UNAVAILABLE');
  // Added other voices must remain protected. INCOMPLETE is retained explicitly:
  // the assessor stops before checkHands, so this is never a full playability review.
  return structuredClone(conflicts);
}

/** Delete only proved original LH events; never regenerate, retime or rewrite user notes. */
export function previewPianoSimplification(current: Composition, generated: NoteDocument,
  rawRequest: PianoSimplificationRequest): PianoSimplificationPreview {
  const selection = parsePianoSimplificationRequest(rawRequest);
  const bound = boundInput(current, generated), {document, request, hands, originalNotes, mappings} = bound;
  ok(selection.endSec <= document.durationSec, '局部简化范围超出来源文档');
  const currentIds = new Set(document.notes.map(note => note.id)), explicit = new Set(selection.protectedNoteIds);
  for (const id of explicit) ok(currentIds.has(id), '保护音符不属于当前草稿：' + id);
  const beforeConflicts = assess(document, request, hands);
  const fullyInside = (note: PerformanceNote) => note.startSec >= selection.startSec && endOf(note) <= selection.endSec;
  const keptBass = new Map<string, PerformanceNote>();
  if (selection.mode === 'sparse-bass') for (const note of document.notes) {
    const mapping = mappings.get(note.id), original = originalNotes.get(note.id);
    if (note.voiceId !== hands.leftVoiceId || !fullyInside(note) || mapping?.role !== 'bass'
      || !mapping.harmonyId || original?.voiceId !== hands.leftVoiceId) continue;
    const kept = keptBass.get(mapping.harmonyId);
    if (!kept || note.startSec < kept.startSec || (note.startSec === kept.startSec && ascii(note.id, kept.id) < 0)) keptBass.set(mapping.harmonyId, note);
  }
  const originalCanonical = new Map([...originalNotes].map(([id, note]) => [id, canonicalJson(note)]));
  const eligibility = (note: PerformanceNote): Deletable | null => {
    const mapping = mappings.get(note.id);
    if (!mapping || (mapping.role !== 'bass' && mapping.role !== 'accompaniment') || !mapping.harmonyId
      || originalCanonical.get(note.id) !== canonicalJson(note)) return null;
    return {role: mapping.role, harmonyId: mapping.harmonyId};
  };
  const removed: PianoSimplificationRemoval[] = [], protectedNotes: PianoSimplificationPreview['protectedNotes'] = [];
  const protectedSummary: PianoProtectionSummary = {right: 0, 'other-voice': 0, outside: 0, 'cross-boundary': 0,
    explicit: 0, 'modified-or-added': 0, 'kept-bass': 0};
  const protect = (note: PerformanceNote, reason: PianoProtectionReason) => {
    protectedNotes.push({noteId: note.id, reason}); protectedSummary[reason]++;
  };
  for (const note of document.notes) {
    if (note.voiceId === hands.rightVoiceId) {protect(note, 'right'); continue;}
    if (note.voiceId !== hands.leftVoiceId) {protect(note, 'other-voice'); continue;}
    if (endOf(note) <= selection.startSec || note.startSec >= selection.endSec) {protect(note, 'outside'); continue;}
    if (!fullyInside(note)) {protect(note, 'cross-boundary'); continue;}
    if (explicit.has(note.id)) {protect(note, 'explicit'); continue;}
    const original = eligibility(note);
    if (!original) {protect(note, 'modified-or-added'); continue;}
    if (original.role === 'bass' && (selection.mode === 'bass-only' || keptBass.get(original.harmonyId)?.id === note.id)) {
      protect(note, 'kept-bass'); continue;
    }
    removed.push({noteId: note.id, role: original.role, harmonyId: original.harmonyId,
      reason: original.role === 'accompaniment'
        ? `按${selection.mode}删除未手改的原和声${original.harmonyId}伴奏音，其他音符保持。`
        : `按sparse-bass删除未手改的原和声${original.harmonyId}后续低音；当前首个低音${keptBass.get(original.harmonyId)!.id}保持。`});
  }
  const removedIds = new Set(removed.map(removal => removal.noteId));
  const output: NoteDocument = {...document, notes: document.notes.filter(note => !removedIds.has(note.id))};
  if (document.score) output.score = {...document.score, notes: document.score.notes.filter(note => !removedIds.has(note.noteId))};
  const result = parseNoteDocument(output), afterConflicts = assess(result, request, hands);
  return {document: result, removed, protectedNotes, protectedSummary, beforeConflicts, afterConflicts,
    changed: removed.length > 0, reviewRequired: true};
}
