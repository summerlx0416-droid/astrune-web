import type {NoteDocument} from './types';
import type {ArrangementConflict} from './arrangement-types';

export interface PianoSimplificationRequest {
  startSec:number;endSec:number;mode:'bass-only'|'sparse-bass';protectedNoteIds:string[];
}
export interface PianoSimplificationRemoval {noteId:string;role:'bass'|'accompaniment';harmonyId:string;reason:string}
export type PianoProtectionReason='right'|'other-voice'|'outside'|'cross-boundary'|'explicit'|'modified-or-added'|'kept-bass';
export type PianoProtectionSummary=Record<PianoProtectionReason,number>;
export interface PianoSimplificationPreview {
  document:NoteDocument;removed:PianoSimplificationRemoval[];
  protectedNotes:{noteId:string;reason:PianoProtectionReason}[];protectedSummary:PianoProtectionSummary;
  beforeConflicts:ArrangementConflict[];afterConflicts:ArrangementConflict[];
  changed:boolean;reviewRequired:true;
}
export interface PianoSimplificationCommand {
  expectedDocumentHash:string;sourceRevisionId:string;resultRevisionId:string;simplificationId:string;name:string;
  request:PianoSimplificationRequest;
}
export interface PianoSimplificationRecord {
  format:'shengxu-piano-local-simplification/1';algorithmVersion:'preserve-edits-1';id:string;
  arrangementId:string;documentId:string;sourceRevisionId:string;resultRevisionId:string;
  sourceDocumentHash:string;resultDocumentHash:string;request:PianoSimplificationRequest;
  removed:PianoSimplificationRemoval[];protectedSummary:PianoProtectionSummary;
  beforeConflicts:ArrangementConflict[];afterConflicts:ArrangementConflict[];reviewRequired:true;
}
export interface PreparedPianoSimplification {
  command:PianoSimplificationCommand;preview:PianoSimplificationPreview;record:PianoSimplificationRecord|null;
}
