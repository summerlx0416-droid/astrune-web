/** Maximum performance events in one persisted note document. */
export const MAX_PERFORMANCE_NOTES = 50_000;

/** Contract owned by Root. Seconds are performance time; score ticks never replace them. */
export interface PerformanceNote {
  id: string;
  pitch: number;
  pitchCents: number;
  startSec: number;
  durationSec: number;
  velocity: number;
  voiceId: string;
  sourceNoteIds: string[];
  /** Qualified historical sources from explicit local adoption, never primary raw IDs. */
  localSources?: { adoptionId: string; candidateNoteId: string }[];
}
export type LocalNoteAction =
  | { kind: 'remove'; noteId: string }
  | { kind: 'replace'; noteId: string; candidateNoteId: string; voiceId: string }
  | { kind: 'add'; noteId: string; candidateNoteId: string; voiceId: string };
export interface LocalNoteAdoption {
  id: string;
  baseRevisionId: string;
  candidateRawRevisionId: string;
  resultRevisionId: string;
  startSec: number;
  endSec: number;
  actions: LocalNoteAction[];
}
export interface NoteVoice { id: string; name: string; channel: number; program: number }
export interface TempoPoint { timeSec: number; beat: number; bpm: number }
export interface TimeSignaturePoint { beat: number; numerator: number; denominator: number }
export interface PedalEvent {
  id: string; voiceId: string; timeSec: number; value: number;
  /** Omitted means legacy CC64. Never normalize old source snapshots by adding it. */
  controller?: 64 | 67;
}
export type NoteSource =
  | { kind: 'manual' }
  | { kind: 'midi'; assetId: string; sha256: string }
  | { kind: 'transcription'; assetId: string; sha256: string; rangeStartSec: number; rangeEndSec: number; backendId: string; backendVersion: string; weightsSha256: string | null };
export interface QuantizedNote { noteId: string; startTick: number; durationTick: number }
export interface NoteDocument {
  format: 'shengxu-note-document/1';
  id: string;
  stage: 'raw' | 'corrected' | 'arranged';
  source: NoteSource;
  sourceRawRevisionId: string | null;
  parentRevisionId: string | null;
  durationSec: number;
  notes: PerformanceNote[];
  voices: NoteVoice[];
  /** Empty means unconfirmed, so beat-based exports must fail explicitly. */
  tempoMap: TempoPoint[];
  timeSignatures: TimeSignaturePoint[];
  pedal: PedalEvent[];
  score?: { ppq: 960; gridTicks: number; notes: QuantizedNote[] };
  /** Append-only history whose original result snapshots remain in the Project. */
  localAdoptions?: LocalNoteAdoption[];
}
