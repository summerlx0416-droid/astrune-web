import type {Project,Revision} from '../domain/model';
import type {NoteDocument} from './types';
import type {NoteArrangementRecord} from './arrangement-types';
import {arrangementIsCurrent} from './arrangement-workflow';

export interface ArrangementExportTrace {
  format:'shengxu-note-arrangement-trace/1';record:NoteArrangementRecord;
  sourceRevisionId:string;sourceDocument:NoteDocument;generationChecksCurrent:boolean;
  reviewStatus:'rules-only-not-human-validated';
}
/** Caller has already validated the complete Project and selected a fixed revision. */
export function arrangementExportTrace(project:Project,revision:Revision):ArrangementExportTrace|undefined {
  const record=revision.composition.noteArrangement;if(!record)return undefined;
  const source=project.revisions.find(r=>r.id===record.sourceRevisionId)!;
  return {format:'shengxu-note-arrangement-trace/1',record:structuredClone(record),sourceRevisionId:source.id,
    sourceDocument:structuredClone(source.composition.noteDocument!),generationChecksCurrent:arrangementIsCurrent(revision.composition),reviewStatus:'rules-only-not-human-validated'};
}
