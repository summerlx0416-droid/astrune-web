import type { Project } from '../domain/model';
import type { NoteDocument } from './types';

export const TRANSCRIPTION_MIME = 'application/vnd.shengxu.transcription+zip';
export type TranscriptionFocusMode = 'full' | 'vocal-focus';
export const TRANSCRIPTION_LIMITS = { artifactBytes: 64 * 1024 * 1024, rangeSec: 600, durationSec: 600, timeEpsilon: 1e-9 } as const;
export interface TranscriptionRecord {
  format: 'shengxu-transcription/1' | 'shengxu-browser-transcription/1';
  backendId: 'basic-pitch-onnx' | 'basic-pitch-onnx-web';
  backendVersion: '0.4.0' | '0.4.0-web1' | '0.4.0-web2' | '0.4.0-web3';
  weightsSha256: string;
  workerSha256: string;
  runtimeLockSha256: string;
  sourceAssetId: string;
  sourceSha256: string;
  rangeStartSec: number;
  rangeEndSec: number;
  /** Identity of source-frame-aligned decoded PCM delivered to the worker,
   * not its later resampled mono inference tensor or the WAV container. */
  pcm: { sha256: string; sampleRate: number; channels: number; frames: number };
  artifactAssetId: string;
  artifactSha256: string;
  parameters: {
    onsetThreshold: 0.5; frameThreshold: 0.3; minimumNoteFrames: 11;
    inferOnsets: true; melodiaTrick: true; includePitchBends: boolean; multiplePitchBends: false;
    focusMode?: TranscriptionFocusMode;
  };
}
export class TranscriptionRecordError extends Error {
  readonly code = 'INVALID_TRANSCRIPTION_RECORD';
  constructor(readonly path: string, detail: string) { super(`${path}: ${detail}`); this.name = 'TranscriptionRecordError'; }
}
const bad = (path: string, detail: string): never => { throw new TranscriptionRecordError(path, detail); };
function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad(path, 'Expected plain JSON object');
  if (Object.getOwnPropertySymbols(value).length || Object.values(Object.getOwnPropertyDescriptors(value)).some(d => !d.enumerable || !Object.hasOwn(d, 'value'))) bad(path, 'Expected enumerable JSON data properties');
  return value as Record<string, unknown>;
}
function keys(o: Record<string, unknown>, fields: string[], path: string) {
  for (const field of fields) if (!Object.hasOwn(o, field)) bad(`${path}.${field}`, 'Missing field');
  for (const field of Object.keys(o)) if (!fields.includes(field)) bad(`${path}.${field}`, 'Unknown field');
}
function hash(v: unknown, path: string) { if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) bad(path, 'Expected lowercase SHA256'); }
function id(v: unknown, path: string) { if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(v)) bad(path, 'Invalid stable ID'); }
function number(v: unknown, min: number, max: number, path: string, integer = false) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isSafeInteger(v))) bad(path, 'Number outside supported range');
}
/** Structural identity only: persistence must independently hash actual source,
 * PCM and artifact bytes and compare the artifact's raw document projection.
 * A well-formed backend/weights record is not proof of genuine inference. */
export function parseTranscriptionRecord(input: unknown): TranscriptionRecord {
  const p = 'transcriptionImport', r = object(input, p);
  keys(r, ['format', 'backendId', 'backendVersion', 'weightsSha256', 'workerSha256', 'runtimeLockSha256', 'sourceAssetId', 'sourceSha256', 'rangeStartSec', 'rangeEndSec', 'pcm', 'artifactAssetId', 'artifactSha256', 'parameters'], p);
  const browser = r.format === 'shengxu-browser-transcription/1';
  if (browser ? r.backendId !== 'basic-pitch-onnx-web' || !['0.4.0-web1', '0.4.0-web2', '0.4.0-web3'].includes(String(r.backendVersion)) :
      r.format !== 'shengxu-transcription/1' || r.backendId !== 'basic-pitch-onnx' || r.backendVersion !== '0.4.0') bad(p, 'Unsupported transcription format/backend/version');
  if(browser && r.weightsSha256 !== '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec') bad(p, 'Unapproved browser model');
  for (const k of ['weightsSha256', 'workerSha256', 'runtimeLockSha256', 'sourceSha256', 'artifactSha256']) hash(r[k], `${p}.${k}`);
  id(r.sourceAssetId, `${p}.sourceAssetId`); id(r.artifactAssetId, `${p}.artifactAssetId`);
  if (r.sourceAssetId === r.artifactAssetId) bad(p, 'Source audio and artifact must be distinct assets');
  number(r.rangeStartSec, 0, TRANSCRIPTION_LIMITS.rangeSec, `${p}.rangeStartSec`);
  number(r.rangeEndSec, 0, TRANSCRIPTION_LIMITS.rangeSec, `${p}.rangeEndSec`);
  if (Number(r.rangeEndSec) <= Number(r.rangeStartSec) || Number(r.rangeEndSec) - Number(r.rangeStartSec) > TRANSCRIPTION_LIMITS.durationSec + TRANSCRIPTION_LIMITS.timeEpsilon) bad(p, 'Source range must span >0 and at most 600 seconds');
  const pcm = object(r.pcm, `${p}.pcm`); keys(pcm, ['sha256', 'sampleRate', 'channels', 'frames'], `${p}.pcm`);
  hash(pcm.sha256, `${p}.pcm.sha256`);
  number(pcm.sampleRate, 8000, 192000, `${p}.pcm.sampleRate`, true);
  number(pcm.channels, 1, 8, `${p}.pcm.channels`, true);
  number(pcm.frames, 1, Number(pcm.sampleRate) * TRANSCRIPTION_LIMITS.durationSec, `${p}.pcm.frames`, true);
  const rate = Number(pcm.sampleRate), start = Number(r.rangeStartSec), end = Number(r.rangeEndSec);
  const epsilon = TRANSCRIPTION_LIMITS.timeEpsilon;
  if (Math.abs(Number(pcm.frames) / rate - (end - start)) > epsilon ||
      Math.abs(start - Math.round(start * rate) / rate) > epsilon || Math.abs(end - Math.round(end * rate) / rate) > epsilon) bad(`${p}.pcm`, 'PCM duration/range must match actual source frame boundaries (1e-9 seconds)');
  const params = object(r.parameters, `${p}.parameters`);
  const expected = { onsetThreshold: 0.5, frameThreshold: 0.3, minimumNoteFrames: 11, inferOnsets: true, melodiaTrick: true, includePitchBends: !browser, multiplePitchBends: false };
  const fields = Object.keys(expected);
  if (browser && r.backendVersion === '0.4.0-web3' && Object.hasOwn(params,'focusMode')) {
    fields.push('focusMode');
    if (params.focusMode !== 'full' && params.focusMode !== 'vocal-focus') bad(`${p}.parameters.focusMode`, 'Unknown preprocessing mode');
  }
  keys(params, fields, `${p}.parameters`);
  for (const [k, v] of Object.entries(expected)) if (params[k] !== v) bad(`${p}.parameters.${k}`, 'Unsupported inference parameter');
  return structuredClone(input) as TranscriptionRecord;
}
export function recordedFocusMode(record?:TranscriptionRecord):TranscriptionFocusMode|undefined {
  if (!record || record.format!=='shengxu-browser-transcription/1') return undefined;
  // Browser versions 1 and 2 always used the full mix. Early v3 files did not record the choice.
  return record.parameters.focusMode ?? (record.backendVersion==='0.4.0-web3' ? undefined : 'full');
}
const canonical = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const ensure = (condition: unknown, path: string, detail: string): void => { if (!condition) bad(path, detail); };
function sourceMatches(doc: NoteDocument, r: TranscriptionRecord): boolean {
  const s = doc.source;
  return s.kind === 'transcription' && s.assetId === r.sourceAssetId && s.sha256 === r.sourceSha256 &&
    s.backendId === r.backendId && s.backendVersion === r.backendVersion && s.weightsSha256 === r.weightsSha256 &&
    s.rangeStartSec === r.rangeStartSec && s.rangeEndSec === r.rangeEndSec &&
    Math.abs(doc.durationSec - (r.rangeEndSec - r.rangeStartSec)) <= TRANSCRIPTION_LIMITS.timeEpsilon;
}
/** Cross-reference checks after ordinary Project/NoteDocument parsing. Raw
 * snapshots/restores may reuse a byte-for-byte canonical document, but cannot
 * originate new model claims by dropping or transplanting the original record. */
export function verifyTranscriptionProjectBindings(project: Project): void {
  const origins = new Map<string, { document: NoteDocument; revisionId: string }>();
  for (const revision of project.revisions) {
    if (revision.transcriptionImport === undefined) continue;
    const p = `revisions.${revision.id}.transcriptionImport`, r = parseTranscriptionRecord(revision.transcriptionImport), doc = revision.composition.noteDocument;
    ensure(revision.kind === 'snapshot' && !revision.midiImport && !revision.transcription && doc?.stage === 'raw' &&
      doc.sourceRawRevisionId === null && doc.parentRevisionId === null && !doc.score && doc.notes.every(n => n.sourceNoteIds.length === 0) &&
      doc.tempoMap.length === 0 && doc.timeSignatures.length === 0 && revision.composition.category === 'transcribe' &&
      !revision.composition.remixPlan && revision.composition.tracks.every(t => t.clips.length === 0), p, 'Record belongs only to an independent immutable raw transcription snapshot');
    const raw = doc!;
    ensure(sourceMatches(raw, r), p, 'Raw document and source record differ');
    const source = project.assets[r.sourceAssetId], artifact = project.assets[r.artifactAssetId];
    ensure(source?.kind === 'audio' && source.hash === r.sourceSha256 && r.rangeEndSec <= source.durationSec + TRANSCRIPTION_LIMITS.timeEpsilon, p, 'Source audio/hash/range missing or inconsistent');
    ensure(artifact?.kind === 'score' && artifact.mime === TRANSCRIPTION_MIME && artifact.hash === r.artifactSha256 &&
      artifact.size > 0 && artifact.size <= TRANSCRIPTION_LIMITS.artifactBytes && artifact.durationSec === 0 && artifact.sampleRate === 0 &&
      artifact.channels === 0 && artifact.peaks.length === 0, p, 'Artifact identity/type/audio specification is inconsistent');
    const existing = origins.get(raw.id);
    ensure(!existing || canonical(existing.document) === canonical(raw), p, 'Raw document ID is reused with different content');
    origins.set(raw.id, { document: raw, revisionId: revision.id });
  }
  for (const comp of [...project.branches.map(b => b.working), ...project.revisions.map(r => r.composition)]) {
    const doc = comp.noteDocument;
    if (!doc || doc.source.kind !== 'transcription') continue;
    if (doc.stage === 'raw') {
      const origin = origins.get(doc.id);
      ensure(origin && canonical(origin.document) === canonical(doc), `noteDocument.${doc.id}`, 'Raw transcription has no identical record-backed origin');
      continue;
    }
    const rawRevision = project.revisions.find(r => r.id === doc.sourceRawRevisionId);
    // The previously shipped legacy adapter has a separate explicit contract.
    if (rawRevision?.kind === 'transcription' && rawRevision.transcription && !rawRevision.transcriptionImport) {
      ensure(doc.source.backendId === 'legacy-import' && doc.source.backendVersion === 'unrecorded' && doc.source.weightsSha256 === null,
        `noteDocument.${doc.id}`, 'Legacy output cannot impersonate a recorded model');
      continue;
    }
    ensure(rawRevision?.transcriptionImport && rawRevision.composition.noteDocument?.stage === 'raw', `noteDocument.${doc.id}`, 'Corrected transcription requires its original record-backed raw revision');
    const raw = rawRevision!;
    ensure(sourceMatches(doc, parseTranscriptionRecord(raw.transcriptionImport)), `noteDocument.${doc.id}`, 'Corrected document replaced the fixed source identity');
    const rawIds = new Set(raw.composition.noteDocument!.notes.map(n => n.id));
    ensure(doc.notes.every(n => n.sourceNoteIds.every(id => rawIds.has(id))), `noteDocument.${doc.id}`, 'Unknown raw source note ID');
    let parent = doc.parentRevisionId;
    const visited = new Set<string>();
    while (parent !== raw.id) {
      ensure(parent && !visited.has(parent), `noteDocument.${doc.id}`, 'Missing or cyclic transcription parent chain');
      visited.add(parent!);
      const ancestor = project.revisions.find(r => r.id === parent)?.composition.noteDocument;
      ensure(ancestor && ancestor.stage !== 'raw' && ancestor.sourceRawRevisionId === raw.id && canonical(ancestor.source) === canonical(doc.source), `noteDocument.${doc.id}`, 'Parent chain changed transcription origin');
      parent = ancestor!.parentRevisionId;
    }
  }
}
