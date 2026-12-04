import type {NoteDocument, PerformanceNote, NoteVoice, PedalEvent} from './types';
import type {GuzhengArrangementRequest,GuzhengStringAssignment} from './guzheng-types';

export interface ArrangementContext { documentId:string; sourceRevisionId:string }
export interface ArrangementConflict {
  code:string; severity:'error'|'review'; noteIds:string[]; startSec:number; endSec:number;
  message:string; suggestions:string[];
}
export interface NoteChange {
  kind:'transpose'|'octave'|'simplify'|'split'|'duration'|'voice'|'generate'|'omit'|'pedal_omitted';
  sourceNoteId:string|null; outputNoteId:string|null; reason:string;
  before?:Partial<Pick<PerformanceNote,'pitch'|'startSec'|'durationSec'|'voiceId'>>;
  after?:Partial<Pick<PerformanceNote,'pitch'|'startSec'|'durationSec'|'voiceId'>>;
}
export interface ArrangementNoteMap {
  outputNoteId:string; sourceNoteIds:string[]; role:'melody'|'bass'|'accompaniment'|'game'; harmonyId:string|null;
}
export interface GameLimits {
  maxSimultaneousKeys:number; minTriggerIntervalSec:number; minRepeatGapSec:number;
  minHoldSec:number; maxHoldSec:number; holdMode:'hold'|'trigger'; triggerDurationSec:number;
}
export interface GameProfile {
  format:'shengxu-game-profile/1'; id:string; name:string; game:string; gameVersion:string; instrument:string;
  verification:'unverified'; sourceNote:string;
  keys:{id:string;label:string;pitch:number}[];
  manual:GameLimits; player:GameLimits|null;
}
export interface GameArrangementRequest {
  kind:'game'; profile:GameProfile; mode:'manual-practice'|'player-data'; transposeSemitones:number;
  octavePolicy:'none'|'fit'; chordPolicy:'keep'|'simplify'|'split'; splitIntervalSec:number;
  criticalNoteIds:string[]; voicePriority:string[]; pedalPolicy:'reject'|'omit';
  includedVoiceIds?:string[];
  simplifyTiming?:boolean;
}
export interface GameKeyEvent {noteId:string;sourceNoteId:string;keyId:string;keyLabel:string;pitch:number;startSec:number;durationSec:number}
export interface HandLimits {
  minPitch:number; maxPitch:number; maxSpanSemitones:number; maxJumpSemitones:number;
  minJumpSec:number; maxOnsetsPerSecond:number; maxHeldKeys:number;
}
export interface PianoHarmony {id:string;startSec:number;endSec:number;bassPitch:number;pitches:number[]}
export interface PianoArrangementRequest {
  kind:'piano'; mode:'melody-simple'|'basic-solo'; melodyVoiceIds:string[];
  harmonyBasis:{kind:'user-input';note:string}; harmony:PianoHarmony[];
  leftPattern:'sparse'|'regular'; simplifyRange:{startSec:number;endSec:number}|null;
  right:HandLimits; left:HandLimits; allowHandCrossing:boolean; pedalPolicy:'preserve-melody'|'omit';
}
export type NoteArrangementRequest=GameArrangementRequest|PianoArrangementRequest|GuzhengArrangementRequest;
export interface ArrangementPreview {
  document:NoteDocument|null; mappings:ArrangementNoteMap[]; changes:NoteChange[]; conflicts:ArrangementConflict[];
  gameEvents?:GameKeyEvent[]; pianoHands?:{rightVoiceId:string;leftVoiceId:string|null};
  guzhengStrings?:GuzhengStringAssignment[];
}
export interface ArrangeCommand {
  sourceRevisionId:string;documentId:string;revisionId:string;branchId:string;arrangementId:string;
  name:string;request:NoteArrangementRequest;
}
export interface NoteArrangementRecord {
  format:'shengxu-note-arrangement/1'; algorithmVersion:'rules-1'; id:string;
  sourceRevisionId:string;sourceDocumentId:string;sourceDocumentHash:string;
  resultRevisionId:string;documentId:string;resultDocumentHash:string;
  request:NoteArrangementRequest;mappings:ArrangementNoteMap[];changes:NoteChange[];conflicts:ArrangementConflict[];
  gameEvents?:GameKeyEvent[];pianoHands?:{rightVoiceId:string;leftVoiceId:string|null};
  guzhengStrings?:GuzhengStringAssignment[];
}
export interface PreparedArrangement {preview:ArrangementPreview;record:NoteArrangementRecord|null;command:ArrangeCommand}
export type DerivedPerformance={notes:PerformanceNote[];voices:NoteVoice[];pedal:PedalEvent[]};
