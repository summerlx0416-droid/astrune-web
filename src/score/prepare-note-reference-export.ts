import { validateProject } from '../domain/validation';
import { NOTE_AUDITION_SAMPLE_RATE, renderNoteAudition, type NoteAuditionResult } from '../audio/note-audition';
import type { NoteDocument } from './types';

import { NOTE_REFERENCE_EXPORT_FORMAT, NOTE_REFERENCE_REQUEST_FORMAT, NOTE_REFERENCE_MAX_MANIFEST_BYTES, NOTE_REFERENCE_MAX_WAV_BYTES,
  NoteReferenceExportError, assertNoteReferenceOptions, selectFixedNoteReferenceRequest, noteReferenceRequestPayload,
  noteReferenceCanonical as canonical, noteReferenceCanonicalBytes as canonicalBytes, noteReferenceRevisionIdentity as revisionIdentity,
  type NoteReferenceRevisionIdentity as RevisionIdentity, type NoteReferenceExportOptions, type NoteReferenceRequestIdentity } from './reference-identity';
export { NOTE_REFERENCE_EXPORT_FORMAT, NOTE_REFERENCE_REQUEST_FORMAT, NOTE_REFERENCE_MAX_MANIFEST_BYTES, NOTE_REFERENCE_MAX_WAV_BYTES,
  NoteReferenceExportError, type NoteReferenceExportOptions, type NoteReferenceRequestIdentity } from './reference-identity';
const MAX_FRAMES = 180 * NOTE_AUDITION_SAMPLE_RATE;
const ENCODE_QUANTUM = 16_384;
const textEncoder = new TextEncoder();

export interface NoteReferenceManifest {
  format: typeof NOTE_REFERENCE_EXPORT_FORMAT;
  projectId: string;
  revision: RevisionIdentity;
  request: Omit<NoteReferenceRequestIdentity, 'format'>;
  document: { id: string; stage: NoteDocument['stage']; source: NoteDocument['source']; sourceRawRevisionId: string | null; parentRevisionId: string | null; sha256: string };
  rawSource: null | { revision: RevisionIdentity; document: null | { id: string; stage: NoteDocument['stage']; source: NoteDocument['source'] }; legacyTranscription: null | { sourceAudioAssetId: string; origin: string; noteCount: number } };
  sourceDocument: NoteDocument;
  performance: { origin: 'document-local-zero'; unit: 'seconds'; scoreQuantizationUsed: false; sourceOffsetAddedToPerformance: false; selectedSourceRangeSec: null | { start: number; end: number }; isOriginalScore: false };
  range: NoteAuditionResult['range'];
  timbre: NoteAuditionResult['timbre'];
  pedal: NoteAuditionResult['pedal'];
  workload: NoteAuditionResult['workload'];
  signal: Pick<NoteAuditionResult, 'peakAbs' | 'nonZeroSamples' | 'silent' | 'finite'> & { basis: 'rendered-float32' };
  wav: { mime: 'audio/wav'; encoding: 'pcm16'; sampleRate: 48000; channels: 2; stereo: 'dual-mono'; bitsPerSample: 16; frames: number; bytes: number; sha256: string; dither: false; quantization: 'clamp[-1,1];Math.round(x*(x<0?32768:32767))'; audioOrigin: 'requested-document-range-start'; signal: { basis: 'encoded-pcm16'; peakAbsInteger: number; nonZeroSamples: number; silent: boolean; samples: number } };
}
export interface PreparedNoteReferenceExport {
  bytes: Uint8Array;
  manifestBytes: Uint8Array;
  manifest: NoteReferenceManifest;
  requestIdentity: NoteReferenceRequestIdentity;
  actualOutput: { wav: { hash: string; bytes: number }; manifest: { hash: string; bytes: number } };
}
function cancelled(signal?: AbortSignal): void { if (signal?.aborted) throw new NoteReferenceExportError('CANCELLED', 'Fixed note reference export cancelled; no partial result'); }
function signalValid(signal?: AbortSignal): void {
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS', 'Expected an AbortSignal');
  }
}
async function digest(bytes: Uint8Array, signal?: AbortSignal): Promise<string> {
  cancelled(signal);
  if (!globalThis.crypto?.subtle) throw new NoteReferenceExportError('SHA256_UNAVAILABLE', 'Web Crypto SHA-256 is required');
  // All callers supply fresh ArrayBuffer-backed arrays; no platform-endian PCM reinterpretation is hashed.
  const value = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource));
  cancelled(signal);
  return Array.from(value, item => item.toString(16).padStart(2, '0')).join('');
}

/** Input is an owned interleaved stereo buffer. Does not allocate two full planar copies. */
async function encodeWithSignal(interleaved: Float32Array, signal?: AbortSignal): Promise<{ bytes: Uint8Array; signal: NoteReferenceManifest['wav']['signal'] }> {
  signalValid(signal); cancelled(signal);
  if (!(interleaved instanceof Float32Array) || interleaved.length % 2 !== 0 || interleaved.length < 2 || interleaved.length / 2 > MAX_FRAMES) {
    throw new NoteReferenceExportError('INVALID_REFERENCE_PCM', 'Expected 1 to 8,640,000 interleaved stereo frames');
  }
  const frames = interleaved.length / 2, bytes = new Uint8Array(44 + frames * 4), view = new DataView(bytes.buffer);
  const ascii = (at: number, value: string): void => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  ascii(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); ascii(8, 'WAVE'); ascii(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, NOTE_AUDITION_SAMPLE_RATE, true); view.setUint32(28, NOTE_AUDITION_SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, frames * 4, true);
  let peakAbsInteger = 0, nonZeroSamples = 0;
  for (let from = 0; from < frames; from += ENCODE_QUANTUM) {
    cancelled(signal);
    const to = Math.min(frames, from + ENCODE_QUANTUM);
    for (let frame = from; frame < to; frame++) for (let channel = 0; channel < 2; channel++) {
      const value = interleaved[frame * 2 + channel];
      if (!Number.isFinite(value)) throw new NoteReferenceExportError('NON_FINITE_PCM', 'Reference PCM contains a non-finite sample');
      const sample = Math.max(-1, Math.min(1, value));
      const encoded = Math.round(sample * (sample < 0 ? 32768 : 32767));
      view.setInt16(44 + (frame * 2 + channel) * 2, encoded, true);
      peakAbsInteger = Math.max(peakAbsInteger, Math.abs(encoded));
      if (encoded !== 0) nonZeroSamples++;
    }
    // Yield while retaining the private complete buffer; cancellation never returns partial WAV bytes.
    await new Promise<void>(resolve => setTimeout(resolve, 0)); cancelled(signal);
  }
  return { bytes, signal: { basis: 'encoded-pcm16', peakAbsInteger, nonZeroSamples, silent: nonZeroSamples === 0, samples: interleaved.length } };
}
export async function encodeReferencePcm16(interleaved: Float32Array, signal?: AbortSignal): Promise<Uint8Array> {
  return (await encodeWithSignal(interleaved, signal)).bytes;
}

/** Shared selection and hashing only. No reference render or PCM encoding occurs here. */
async function fixedReferenceRequest(project: unknown, revisionId: string, options: NoteReferenceExportOptions, signal?: AbortSignal) {
  signalValid(signal); cancelled(signal);
  assertNoteReferenceOptions(options);
  const { validated, revision, document, startSec, endSec, startFrame, endFrame } =
    selectFixedNoteReferenceRequest(validateProject(project), revisionId, options);
  const { timbreVersion, encoding } = options;
  const documentHash = await digest(canonicalBytes(document), signal);
  const requestHash = await digest(canonicalBytes(noteReferenceRequestPayload(validated.id, revisionIdentity(revision), documentHash, options)), signal);
  const requestIdentity: NoteReferenceRequestIdentity = { format: NOTE_REFERENCE_REQUEST_FORMAT, requestHash, documentHash, timbreVersion, encoding };
  return { validated, revision, document, startSec, endSec, startFrame, endFrame, requestIdentity };
}
/** Obtain the fixed identity before creating a durable job; this never renders or encodes audio. */
export async function prepareNoteReferenceRequestIdentity(project: unknown, revisionId: string, options: NoteReferenceExportOptions, signal?: AbortSignal): Promise<NoteReferenceRequestIdentity> {
  return (await fixedReferenceRequest(project, revisionId, options, signal)).requestIdentity;
}
/** Pure preparation. Host owns authorization, durable jobs and atomic file publication. */
export async function prepareNoteReferenceExport(project: unknown, revisionId: string, options: NoteReferenceExportOptions, signal?: AbortSignal): Promise<PreparedNoteReferenceExport> {
  const { validated, revision, document, startSec, endSec, startFrame, endFrame, requestIdentity } = await fixedReferenceRequest(project, revisionId, options, signal);
  const { requestHash, documentHash, timbreVersion, encoding } = requestIdentity;
  const rendered = await renderNoteAudition(document, { startSec, endSec, signal }); cancelled(signal);
  const encoded = await encodeWithSignal(rendered.pcm.interleaved, signal), bytes = encoded.bytes;
  if (bytes.length > NOTE_REFERENCE_MAX_WAV_BYTES || rendered.pcm.frames !== endFrame - startFrame) throw new NoteReferenceExportError('INVALID_REFERENCE_OUTPUT', 'Actual WAV exceeds the fixed frame/byte budget');
  const wavHash = await digest(bytes, signal);
  const raw = document.sourceRawRevisionId ? validated.revisions.find(item => item.id === document.sourceRawRevisionId)! : null;
  const manifest: NoteReferenceManifest = {
    format: NOTE_REFERENCE_EXPORT_FORMAT, projectId: validated.id, revision: revisionIdentity(revision),
    request: { requestHash, documentHash, timbreVersion, encoding },
    document: { id: document.id, stage: document.stage, source: structuredClone(document.source), sourceRawRevisionId: document.sourceRawRevisionId,
      parentRevisionId: document.parentRevisionId, sha256: documentHash },
    rawSource: raw ? { revision: revisionIdentity(raw), document: raw.composition.noteDocument ? { id: raw.composition.noteDocument.id, stage: raw.composition.noteDocument.stage, source: structuredClone(raw.composition.noteDocument.source) } : null,
      legacyTranscription: raw.transcription ? { sourceAudioAssetId: raw.transcription.sourceAudioAssetId, origin: raw.transcription.origin, noteCount: raw.transcription.notes.length } : null } : null,
    sourceDocument: structuredClone(document),
    performance: { origin: 'document-local-zero', unit: 'seconds', scoreQuantizationUsed: false, sourceOffsetAddedToPerformance: false,
      selectedSourceRangeSec: document.source.kind === 'transcription' ? { start: document.source.rangeStartSec, end: document.source.rangeEndSec } : null, isOriginalScore: false },
    range: rendered.range, timbre: rendered.timbre, pedal: rendered.pedal, workload: rendered.workload,
    signal: { basis: 'rendered-float32', peakAbs: rendered.peakAbs, nonZeroSamples: rendered.nonZeroSamples, silent: rendered.silent, finite: rendered.finite },
    wav: { mime: 'audio/wav', encoding: 'pcm16', sampleRate: NOTE_AUDITION_SAMPLE_RATE, channels: 2, stereo: 'dual-mono', bitsPerSample: 16,
      frames: rendered.pcm.frames, bytes: bytes.length, sha256: wavHash, dither: false,
      quantization: 'clamp[-1,1];Math.round(x*(x<0?32768:32767))', audioOrigin: 'requested-document-range-start', signal: encoded.signal },
  };
  const manifestBytes = textEncoder.encode(JSON.stringify(canonical(manifest), null, 2) + '\n');
  if (manifestBytes.length > NOTE_REFERENCE_MAX_MANIFEST_BYTES) throw new NoteReferenceExportError('MANIFEST_BUDGET_EXCEEDED', 'Reference provenance exceeds 8 MiB; it was not truncated');
  const manifestHash = await digest(manifestBytes, signal); cancelled(signal);
  return { bytes, manifestBytes, manifest, requestIdentity, actualOutput: { wav: { hash: wavHash, bytes: bytes.length }, manifest: { hash: manifestHash, bytes: manifestBytes.length } } };
}
