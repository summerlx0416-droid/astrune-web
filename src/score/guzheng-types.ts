import type {ArrangementPreview} from './arrangement-types';

/** User-supplied instrument rules. A rule check never supplies performer verification. */
export interface GuzhengString {id:string;label:string;position:number;openPitch:number;maxPressSemitones:number}
export interface GuzhengLimits {
  maxRightPlucks:number;maxLeftPlucks:number;maxRightSpanStrings:number;maxLeftSpanStrings:number;
  minAttackGapSec:number;pluckOccupancySec:number;minRepeatGapSec:number;
  maxConcurrentPresses:number;maxPressSpanStrings:number;pressPrepareSec:number;pressReleaseSec:number;
}
export interface GuzhengProfile {
  format:'shengxu-guzheng-profile/1';id:string;name:string;verification:'unverified';sourceNote:string;
  strings:GuzhengString[];limits:GuzhengLimits;
}
export interface GuzhengHarmony {id:string;startSec:number;endSec:number;pitches:number[]}
export interface GuzhengArrangementRequest {
  kind:'guzheng';mode:'melody-simple'|'basic-solo';profile:GuzhengProfile;melodyVoiceIds:string[];
  transposeSemitones:number;harmonyBasis:{kind:'user-input';note:string};harmony:GuzhengHarmony[];
  leftPattern:'sparse'|'regular';pedalPolicy:'reject'|'omit';tonicMidi:number;
}
export interface GuzhengStringAssignment {
  outputNoteId:string;stringId:string|null;stringPosition:number|null;openPitch:number|null;
  soundingPitch:number;hand:'right'|'left';technique:'open'|'press'|'muted';pressSemitones:number;
  pressStartSec:number|null;pressEndSec:number|null;
}
export interface GuzhengPreview extends ArrangementPreview {guzhengStrings:GuzhengStringAssignment[]}

export interface JianpuOptions {title:string;tonicMidi:number;voiceIds:string[];barsPerLine:2|4}
export interface JianpuPitch {noteId:string;degree:1|2|3|4|5|6|7;accidental:0|1;octave:number;tieFromPrevious:boolean;tieToNext:boolean}
export interface JianpuToken {
  kind:'note'|'rest';voiceId:string;startTick:number;durationTick:number;pitches:JianpuPitch[];
  tieFromPrevious:boolean;tieToNext:boolean;
}
export interface JianpuPage {index:number;width:number;height:number;svg:string;noteIds:string[]}
export interface JianpuScore {
  format:'shengxu-jianpu/1';documentId:string;options:JianpuOptions;ppq:960;
  pages:JianpuPage[];tokens:JianpuToken[];excludedVoiceIds:string[];
  warning:'numbered-score-only-not-performance-validation';
}
