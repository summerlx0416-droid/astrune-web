import type { Project, Revision } from '../domain/model';
import { validateProject } from '../domain/validation';
import type { NoteDocument } from './types';
import { writeMidi, type MidiWriteResult } from './midi';
import { hasExplicitPedalControllers } from './pedal-features';
import {arrangementExportTrace,type ArrangementExportTrace} from './arrangement-export';
import {pianoSimplificationExportTrace} from './piano-simplification-workflow';

export class MidiExportPreparationError extends Error {
  constructor(public readonly code: 'INVALID_REVISION_ID' | 'REVISION_NOT_FOUND' | 'NOTE_DOCUMENT_MISSING', message: string, public readonly context: { projectId: string; revisionId: string | null }) {
    super(message); this.name = 'MidiExportPreparationError';
  }
}
interface RevisionIdentity {
  id: string;
  branchId: string;
  parentRevisionId: string | null;
  kind: Revision['kind'];
  name: string;
  /** Stored snapshot metadata, never the export's current time. */
  createdAt: string;
}
interface LocalAdoptionSourceIdentity {
  adoptionId: string;
  baseRevision: RevisionIdentity;
  candidateRawRevision: RevisionIdentity;
  resultRevision: RevisionIdentity;
  candidateDocument: { id: string; stage: NoteDocument['stage']; source: NoteDocument['source'] };
  /** Hash-bound artifact/PCM/backend identity; not a claim that export re-read those bytes. */
  transcriptionImport: NonNullable<Revision['transcriptionImport']>;
}
export interface FixedMidiManifest {
  pianoSimplifications?:NonNullable<ReturnType<typeof pianoSimplificationExportTrace>>;
  arrangement?:ArrangementExportTrace;
  format: 'shengxu-fixed-midi-export/1';
  projectId: string;
  revision: RevisionIdentity;
  document: {
    id: string;
    stage: NoteDocument['stage'];
    source: NoteDocument['source'];
    sourceRawRevisionId: string | null;
    parentRevisionId: string | null;
  };
  rawSource: null | {
    revision: RevisionIdentity;
    document: null | { id: string; stage: NoteDocument['stage']; source: NoteDocument['source'] };
    legacyTranscription: null | { sourceAudioAssetId: string; origin: string; noteCount: number };
    /** Added only for documents using local adoption metadata. */
    transcriptionImport?: NonNullable<Revision['transcriptionImport']>;
  };
  performance: {
    content: 'performance-note-events';
    isOriginalScore: false;
    unit: 'seconds';
    origin: 'document-local-zero';
    selectedSourceRangeSec: null | { start: number; end: number };
    sourceOffsetAddedToMidi: false;
    durationSec: number;
    noteCount: number;
    emittedNoteCount: number;
    skippedZeroVelocityNoteIds: string[];
    scoreQuantizationUsed: false;
  };
  midi: { format: 1; ppq: 960; byteLength: number; lossless: false };
  timing: MidiWriteResult['timing'];
  /** Optional to preserve the exact manifest shape of older documents. */
  sourceDocument?: NoteDocument;
  localAdoptionSources?: LocalAdoptionSourceIdentity[];
}
export interface MidiExportPreparation {
  bytes: Uint8Array;
  warnings: MidiWriteResult['warnings'];
  timing: MidiWriteResult['timing'];
  manifest: FixedMidiManifest;
}
const identity = (r: Revision): RevisionIdentity => ({ id: r.id, branchId: r.branchId, parentRevisionId: r.parentRevisionId, kind: r.kind, name: r.name, createdAt: r.createdAt });

/** Pure fixed-revision preparation. Caller owns authorization, file publication and hashing.
 * Revision IDs are scoped to projectId; the manifest always carries both identities.
 * Full project validation is mandatory even when unrelated working state is invalid.
 */
export function prepareMidiExport(project: unknown, revisionId: string): MidiExportPreparation {
  const p: Project = validateProject(project);
  if (typeof revisionId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(revisionId)) {
    throw new MidiExportPreparationError('INVALID_REVISION_ID', 'A fixed revision ID is required', { projectId: p.id, revisionId: typeof revisionId === 'string' ? revisionId : null });
  }
  // Deliberately never select activeBranch/working, and never convert old notes implicitly.
  const revision = p.revisions.find(r => r.id === revisionId);
  if (!revision) throw new MidiExportPreparationError('REVISION_NOT_FOUND', 'The fixed revision does not belong to the supplied project', { projectId: p.id, revisionId });
  const document = revision.composition.noteDocument;
  if (!document) throw new MidiExportPreparationError('NOTE_DOCUMENT_MISSING', 'The fixed revision has no NoteDocument; create an explicit corrected snapshot first', { projectId: p.id, revisionId });
  // The writer's specific tempo, microtonal, overlap and precision diagnostics propagate intact.
  const written = writeMidi(document);
  const raw = document.sourceRawRevisionId ? p.revisions.find(r => r.id === document.sourceRawRevisionId)! : null;
  const manifest: FixedMidiManifest = {
    format: 'shengxu-fixed-midi-export/1',
    projectId: p.id,
    revision: identity(revision),
    document: { id: document.id, stage: document.stage, source: structuredClone(document.source), sourceRawRevisionId: document.sourceRawRevisionId, parentRevisionId: document.parentRevisionId },
    rawSource: raw ? {
      revision: identity(raw),
      document: raw.composition.noteDocument ? { id: raw.composition.noteDocument.id, stage: raw.composition.noteDocument.stage, source: structuredClone(raw.composition.noteDocument.source) } : null,
      legacyTranscription: raw.transcription ? { sourceAudioAssetId: raw.transcription.sourceAudioAssetId, origin: raw.transcription.origin, noteCount: raw.transcription.notes.length } : null,
    } : null,
    performance: {
      content: 'performance-note-events', isOriginalScore: false, unit: 'seconds', origin: 'document-local-zero',
      selectedSourceRangeSec: document.source.kind === 'transcription' ? { start: document.source.rangeStartSec, end: document.source.rangeEndSec } : null,
      sourceOffsetAddedToMidi: false, durationSec: document.durationSec, noteCount: document.notes.length,
      emittedNoteCount: document.notes.filter(n => n.velocity !== 0).length,
      skippedZeroVelocityNoteIds: document.notes.filter(n => n.velocity === 0).map(n => n.id), scoreQuantizationUsed: false,
    },
    midi: { format: written.format, ppq: written.ppq, byteLength: written.bytes.byteLength, lossless: written.lossless },
    timing: { ...written.timing },
  };
  const arrangement=arrangementExportTrace(p,revision);
  const simplified=pianoSimplificationExportTrace(p,revision);if(simplified)manifest.pianoSimplifications=simplified;
  if(arrangement){manifest.arrangement=arrangement;manifest.sourceDocument=structuredClone(document);}
  // SMF cannot carry our stable event IDs. Keep exact CC values/seconds in the
  // sidecar for the new controller shape without altering legacy sidecars.
  if (hasExplicitPedalControllers(document)) manifest.sourceDocument = structuredClone(document);
  if (Object.hasOwn(document, 'localAdoptions') || document.notes.some(note => Object.hasOwn(note, 'localSources'))) {
    // Full validation above owns graph reconstruction. Export its fixed identities
    // without copying unrelated Project history or treating primary IDs as aliases.
    manifest.sourceDocument = structuredClone(document);
    manifest.localAdoptionSources = (document.localAdoptions ?? []).map(adoption => {
      const base = p.revisions.find(r => r.id === adoption.baseRevisionId)!;
      const candidate = p.revisions.find(r => r.id === adoption.candidateRawRevisionId)!;
      const result = p.revisions.find(r => r.id === adoption.resultRevisionId)!;
      const candidateDocument = candidate.composition.noteDocument!;
      return {
        adoptionId: adoption.id,
        baseRevision: identity(base), candidateRawRevision: identity(candidate), resultRevision: identity(result),
        candidateDocument: { id: candidateDocument.id, stage: candidateDocument.stage, source: structuredClone(candidateDocument.source) },
        transcriptionImport: structuredClone(candidate.transcriptionImport!),
      };
    });
    if (raw?.transcriptionImport && manifest.rawSource) manifest.rawSource.transcriptionImport = structuredClone(raw.transcriptionImport);
  }
  return { bytes: written.bytes, warnings: written.warnings, timing: { ...written.timing }, manifest };
}
