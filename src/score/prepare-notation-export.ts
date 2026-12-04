import type { Project, Revision } from '../domain/model';
import { validateProject } from '../domain/validation';
import { serializeMusicXml, type MusicXmlOptions, type MusicXmlResult } from './musicxml';
import type { FixedMidiManifest } from './prepare-midi-export';
import type { NoteDocument } from './types';
import {arrangementExportTrace,type ArrangementExportTrace} from './arrangement-export';
import {pianoSimplificationExportTrace} from './piano-simplification-workflow';

export class NotationExportPreparationError extends Error {
  constructor(
    public readonly code: 'INVALID_REVISION_ID' | 'REVISION_NOT_FOUND' | 'NOTE_DOCUMENT_MISSING',
    message: string,
    public readonly context: { projectId: string; revisionId: string | null },
  ) {
    super(message);
    this.name = 'NotationExportPreparationError';
  }
}

export interface FixedNotationManifest {
  pianoSimplifications?:NonNullable<ReturnType<typeof pianoSimplificationExportTrace>>;
  arrangement?:ArrangementExportTrace;
  format: 'shengxu-fixed-notation-export/1';
  projectId: string;
  revision: FixedMidiManifest['revision'];
  document: FixedMidiManifest['document'];
  rawSource: FixedMidiManifest['rawSource'];
  /** Exact editable source, including performance seconds and the separate score. */
  sourceDocument: NoteDocument;
  performance: {
    content: 'performance-note-events';
    isOriginalScore: false;
    unit: 'seconds';
    origin: 'document-local-zero';
    selectedSourceRangeSec: null | { start: number; end: number };
    sourceOffsetAddedToPerformance: false;
    durationSec: number;
    noteCount: number;
    silentNoteIds: string[];
    scoreQuantizationUsed: false;
  };
  notation: MusicXmlResult['manifest'] & {
    isDerived: true;
    isOriginalScore: false;
    options: MusicXmlOptions;
  };
}

export interface NotationExportPreparation {
  xml: string;
  manifest: FixedNotationManifest;
  warnings: string[];
}

const identity = (revision: Revision): FixedMidiManifest['revision'] => ({
  id: revision.id,
  branchId: revision.branchId,
  parentRevisionId: revision.parentRevisionId,
  kind: revision.kind,
  name: revision.name,
  createdAt: revision.createdAt,
});

/** Pure fixed-revision preparation; the host owns hashing, rendering and publication. */
export function prepareNotationExport(
  project: unknown,
  revisionId: string,
  options: MusicXmlOptions,
): NotationExportPreparation {
  const validated: Project = validateProject(project);
  if (typeof revisionId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(revisionId)) {
    throw new NotationExportPreparationError('INVALID_REVISION_ID', 'A fixed revision ID is required', {
      projectId: validated.id,
      revisionId: typeof revisionId === 'string' ? revisionId : null,
    });
  }
  // Never substitute activeBranch/working or infer quantization, tempo or clefs.
  const revision = validated.revisions.find(item => item.id === revisionId);
  if (!revision) {
    throw new NotationExportPreparationError('REVISION_NOT_FOUND', 'The fixed revision does not belong to the supplied project', {
      projectId: validated.id,
      revisionId,
    });
  }
  const document = revision.composition.noteDocument;
  if (!document) {
    throw new NotationExportPreparationError('NOTE_DOCUMENT_MISSING', 'The fixed revision has no NoteDocument; create an explicit corrected snapshot first', {
      projectId: validated.id,
      revisionId,
    });
  }
  // Preserve the serializer's precise code/path/noteIds diagnostics unchanged.
  const written = serializeMusicXml(document, options);
  const raw = document.sourceRawRevisionId
    ? validated.revisions.find(item => item.id === document.sourceRawRevisionId)!
    : null;
  const manifest: FixedNotationManifest = {
    ...(revision.composition.pianoSimplifications?{pianoSimplifications:pianoSimplificationExportTrace(validated,revision)}:{}),
    ...(revision.composition.noteArrangement?{arrangement:arrangementExportTrace(validated,revision)}:{}),
    format: 'shengxu-fixed-notation-export/1',
    projectId: validated.id,
    revision: identity(revision),
    document: {
      id: document.id,
      stage: document.stage,
      source: structuredClone(document.source),
      sourceRawRevisionId: document.sourceRawRevisionId,
      parentRevisionId: document.parentRevisionId,
    },
    rawSource: raw ? {
      revision: identity(raw),
      document: raw.composition.noteDocument ? {
        id: raw.composition.noteDocument.id,
        stage: raw.composition.noteDocument.stage,
        source: structuredClone(raw.composition.noteDocument.source),
      } : null,
      legacyTranscription: raw.transcription ? {
        sourceAudioAssetId: raw.transcription.sourceAudioAssetId,
        origin: raw.transcription.origin,
        noteCount: raw.transcription.notes.length,
      } : null,
    } : null,
    sourceDocument: structuredClone(document),
    performance: {
      content: 'performance-note-events',
      isOriginalScore: false,
      unit: 'seconds',
      origin: 'document-local-zero',
      selectedSourceRangeSec: document.source.kind === 'transcription'
        ? { start: document.source.rangeStartSec, end: document.source.rangeEndSec }
        : null,
      sourceOffsetAddedToPerformance: false,
      durationSec: document.durationSec,
      noteCount: document.notes.length,
      silentNoteIds: document.notes.filter(note => note.velocity === 0).map(note => note.id),
      scoreQuantizationUsed: false,
    },
    notation: {
      ...structuredClone(written.manifest),
      isDerived: true,
      isOriginalScore: false,
      options: structuredClone(options),
    },
  };
  return { xml: written.xml, manifest, warnings: [...written.manifest.warnings] };
}
