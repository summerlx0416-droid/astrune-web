import type { Project, Revision } from '../domain/model';
import type { NoteDocument } from './types';
import { NOTE_AUDITION_SAMPLE_RATE, NOTE_AUDITION_TIMBRE } from '../audio/note-audition';
import { sha256Bytes } from '../domain/command-digest';

// These are the existing export wire constants. No validator or renderer is called here.
export const NOTE_REFERENCE_EXPORT_FORMAT = 'shengxu-fixed-note-reference-wav/1' as const;
export const NOTE_REFERENCE_REQUEST_FORMAT = 'shengxu-note-reference-request/1' as const;
export const NOTE_REFERENCE_MAX_MANIFEST_BYTES = 8 * 1024 ** 2;
export const NOTE_REFERENCE_MAX_WAV_BYTES = 34_560_044;
export const NOTE_REFERENCE_MAX_FRAMES = 180 * NOTE_AUDITION_SAMPLE_RATE;

export class NoteReferenceExportError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'NoteReferenceExportError'; }
}
export interface NoteReferenceExportOptions {
  startSec: number; endSec: number; timbreVersion: typeof NOTE_AUDITION_TIMBRE; encoding: 'pcm16';
}
export interface NoteReferenceRequestIdentity {
  format: typeof NOTE_REFERENCE_REQUEST_FORMAT; requestHash: string; documentHash: string;
  timbreVersion: typeof NOTE_AUDITION_TIMBRE; encoding: 'pcm16';
}
export interface NoteReferenceRevisionIdentity {
  id: string; branchId: string; parentRevisionId: string | null;
  kind: Revision['kind']; name: string; createdAt: string;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Preserve the old UTF-16 key ordering, array order and JSON number encoding exactly. */
export function noteReferenceCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(noteReferenceCanonical);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => [key, noteReferenceCanonical(item)]));
  return value;
}
export const noteReferenceCanonicalBytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(value)));
export const noteReferenceRevisionIdentity = (revision: Revision): NoteReferenceRevisionIdentity => ({
  id: revision.id, branchId: revision.branchId, parentRevisionId: revision.parentRevisionId,
  kind: revision.kind, name: revision.name, createdAt: revision.createdAt,
});
export function assertNoteReferenceOptions(options: NoteReferenceExportOptions): void {
  if (!isRecord(options) || Object.keys(options).sort().join(',') !== 'encoding,endSec,startSec,timbreVersion' ||
    options.timbreVersion !== NOTE_AUDITION_TIMBRE || options.encoding !== 'pcm16') {
    throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS', 'Explicit startSec/endSec, current reference timbre and pcm16 are required');
  }
}
export function noteReferenceFrames(document: NoteDocument, options: NoteReferenceExportOptions) {
  assertNoteReferenceOptions(options);
  const { startSec, endSec } = options;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec ||
    endSec > document.durationSec || endSec - startSec > 180) {
    throw new NoteReferenceExportError('INVALID_REFERENCE_RANGE', 'Expected a positive document range no longer than 180 seconds');
  }
  const startFrame = Math.round(startSec * NOTE_AUDITION_SAMPLE_RATE), endFrame = Math.round(endSec * NOTE_AUDITION_SAMPLE_RATE);
  if (endFrame <= startFrame || endFrame - startFrame > NOTE_REFERENCE_MAX_FRAMES) {
    throw new NoteReferenceExportError('INVALID_REFERENCE_RANGE', 'Aligned output must contain 1 to 8,640,000 frames');
  }
  return { startSec, endSec, startFrame, endFrame };
}
/** Caller supplies a structurally/semantically validated Project; never validates recursively. */
export function selectFixedNoteReferenceRequest(project: Project, revisionId: string, options: NoteReferenceExportOptions) {
  assertNoteReferenceOptions(options);
  if (typeof revisionId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(revisionId)) {
    throw new NoteReferenceExportError('INVALID_REVISION_ID', 'A fixed revision ID is required');
  }
  const revision = project.revisions.find(item => item.id === revisionId);
  if (!revision) throw new NoteReferenceExportError('REVISION_NOT_FOUND', 'Fixed revision does not belong to this project');
  const document = revision.composition.noteDocument;
  if (!document) throw new NoteReferenceExportError('NOTE_DOCUMENT_MISSING', 'Fixed revision has no NoteDocument; working is never substituted');
  return { validated: project, revision, document, ...noteReferenceFrames(document, options) };
}
export function noteReferenceRequestPayload(projectId: string, revision: NoteReferenceRevisionIdentity, documentHash: string,
  options: NoteReferenceExportOptions) {
  return { format: NOTE_REFERENCE_REQUEST_FORMAT, projectId, revision, documentHash,
    startSec: options.startSec, endSec: options.endSec, timbreVersion: options.timbreVersion, encoding: options.encoding };
}
/** Synchronous SHA only. Used inside Project binding validation without validateProject recursion. */
export function noteReferenceIdentityFromValidatedProject(project: Project, revisionId: string, options: NoteReferenceExportOptions): NoteReferenceRequestIdentity {
  const selected = selectFixedNoteReferenceRequest(project, revisionId, options);
  const documentHash = sha256Bytes(noteReferenceCanonicalBytes(selected.document));
  const requestHash = sha256Bytes(noteReferenceCanonicalBytes(noteReferenceRequestPayload(project.id,
    noteReferenceRevisionIdentity(selected.revision), documentHash, options)));
  return { format: NOTE_REFERENCE_REQUEST_FORMAT, requestHash, documentHash,
    timbreVersion: options.timbreVersion, encoding: options.encoding };
}
