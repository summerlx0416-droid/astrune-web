import {MAX_PERFORMANCE_NOTES} from './types';
import type {NoteDocument, NoteVoice, PerformanceNote, TempoPoint, TimeSignaturePoint, PedalEvent, LocalNoteAction} from './types';

export class NoteDocumentError extends Error {
  constructor(public readonly code: string, public readonly path: string, detail: string) {
    super(`${path}: ${detail}`); this.name='NoteDocumentError';
  }
}
const bad=(path:string,detail:string):never=>{throw new NoteDocumentError('INVALID_NOTE_DOCUMENT',path,detail);};
const obj=(v:unknown,p:string):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))bad(p,'Expected object');return v as Record<string,unknown>;};
function keys(v:Record<string,unknown>,required:string[],optional:string[],p:string){for(const k of required)if(!Object.hasOwn(v,k))bad(`${p}.${k}`,'Missing field');for(const k of Object.keys(v))if(!required.includes(k)&&!optional.includes(k))bad(`${p}.${k}`,'Unknown field');}
function number(v:unknown,min:number,max:number,p:string,integer=false):number {if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))bad(p,'Number outside supported range');return v as number;}
function text(v:unknown,p:string,min=1,max=200):string{if(typeof v!=='string'||v.length<min||v.length>max)bad(p,'Invalid text');return v as string;}
function id(v:unknown,p:string):string{const s=text(v,p,1,100);if(!/^[A-Za-z0-9-]+$/.test(s))bad(p,'Invalid stable ID');return s;}
function nullableId(v:unknown,p:string){if(v!==null)id(v,p);}
function list(v:unknown,p:string,max:number,min=0):unknown[]{if(!Array.isArray(v)||v.length<min||v.length>max)bad(p,'Invalid array length');return v as unknown[];}
function digest(v:unknown,p:string){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))bad(p,'Expected SHA256');}
function unique(values:string[],p:string){if(new Set(values).size!==values.length)bad(p,'Duplicate IDs');}

export function parseLocalNoteActions(value:unknown):LocalNoteAction[] {
  const actions=list(value,'actions',1000,1).map((value,i)=>{
    const p=`actions[${i}]`,a=obj(value,p);
    if(a.kind==='remove')keys(a,['kind','noteId'],[],p);
    else if(a.kind==='add'||a.kind==='replace'){
      keys(a,['kind','noteId','candidateNoteId','voiceId'],[],p);id(a.candidateNoteId,p+'.candidateNoteId');id(a.voiceId,p+'.voiceId');
    }else bad(p+'.kind','Unknown local adoption action');
    id(a.noteId,p+'.noteId');return a as unknown as LocalNoteAction;
  });
  unique(actions.map(a=>a.noteId),'actions.noteId');
  unique(actions.flatMap(a=>a.kind==='remove'?[]:[a.candidateNoteId]),'actions.candidateNoteId');
  return structuredClone(actions);
}

/** Read-only validation, including all lineage/grid bounds. Does not allocate a full clone. */
export function validateNoteDocument(value:unknown):asserts value is NoteDocument {
  const d=obj(value,'document');
  keys(d,['format','id','stage','source','sourceRawRevisionId','parentRevisionId','durationSec','notes','voices','tempoMap','timeSignatures','pedal'],['score','localAdoptions'],'document');
  if(d.format!=='shengxu-note-document/1')bad('document.format','Unsupported format');id(d.id,'document.id');
  if(!['raw','corrected','arranged'].includes(d.stage as string))bad('document.stage','Unknown stage');
  nullableId(d.sourceRawRevisionId,'document.sourceRawRevisionId');nullableId(d.parentRevisionId,'document.parentRevisionId');
  if(d.stage==='raw'&&d.sourceRawRevisionId!==null)bad('document.sourceRawRevisionId','Raw output cannot derive from itself');
  if(d.stage==='raw'&&Object.hasOwn(d,'score'))bad('document.score','Quantization cannot be added to immutable raw output');
  const duration=number(d.durationSec,0,600,'document.durationSec');
  const source=obj(d.source,'document.source');
  if(source.kind==='manual')keys(source,['kind'],[],'document.source');
  else if(source.kind==='midi'){keys(source,['kind','assetId','sha256'],[],'document.source');id(source.assetId,'document.source.assetId');digest(source.sha256,'document.source.sha256');if(d.stage!=='raw'&&d.sourceRawRevisionId===null)bad('document.sourceRawRevisionId','Corrected MIDI needs immutable raw revision');}
  else if(source.kind==='transcription'){
    keys(source,['kind','assetId','sha256','rangeStartSec','rangeEndSec','backendId','backendVersion','weightsSha256'],[],'document.source');
    id(source.assetId,'document.source.assetId');digest(source.sha256,'document.source.sha256');text(source.backendId,'document.source.backendId');text(source.backendVersion,'document.source.backendVersion');
    if(source.weightsSha256!==null)digest(source.weightsSha256,'document.source.weightsSha256');
    const start=number(source.rangeStartSec,0,600,'document.source.rangeStartSec'),end=number(source.rangeEndSec,0,600,'document.source.rangeEndSec');
    if(end<=start||Math.abs(end-start-duration)>1e-8)bad('document.source','Selected source range must equal document duration');
    if(d.stage!=='raw'&&d.sourceRawRevisionId===null)bad('document.sourceRawRevisionId','Corrected transcription needs immutable raw revision');
  } else bad('document.source.kind','Unknown source');
  const voices=list(d.voices,'document.voices',16,1).map((v,i)=>{const p=`document.voices[${i}]`,x=obj(v,p);keys(x,['id','name','channel','program'],[],p);id(x.id,p+'.id');text(x.name,p+'.name');number(x.channel,0,15,p+'.channel',true);number(x.program,0,127,p+'.program',true);return x;});
  unique(voices.map(v=>String(v.id)),'document.voices');unique(voices.map(v=>String(v.channel)),'document.voices.channel');const voiceIds=new Set(voices.map(v=>v.id));
  const notes=list(d.notes,'document.notes',MAX_PERFORMANCE_NOTES).map((n,i)=>{const p=`document.notes[${i}]`,x=obj(n,p);keys(x,['id','pitch','pitchCents','startSec','durationSec','velocity','voiceId','sourceNoteIds'],['localSources'],p);id(x.id,p+'.id');id(x.voiceId,p+'.voiceId');if(!voiceIds.has(x.voiceId))bad(p+'.voiceId','Unknown voice');number(x.pitch,0,127,p+'.pitch',true);number(x.pitchCents,-100,100,p+'.pitchCents');number(x.velocity,0,1,p+'.velocity');const start=number(x.startSec,0,duration,p+'.startSec'),len=number(x.durationSec,0.001,600,p+'.durationSec');if(start+len>duration+1e-9)bad(p+'.durationSec','Note ends after document');const origins=list(x.sourceNoteIds,p+'.sourceNoteIds',32).map((x,j)=>id(x,p+`.sourceNoteIds[${j}]`));unique(origins,p+'.sourceNoteIds');return x;});
  unique(notes.map(n=>String(n.id)),'document.notes');
  if(Object.hasOwn(d,'localAdoptions')){
    if(d.stage!=='corrected'||source.kind!=='transcription')bad('document.localAdoptions','Local adoption requires corrected transcription');
    const ledger=list(d.localAdoptions,'document.localAdoptions',64,1);
    const ids=ledger.map((value,i)=>{
      const p=`document.localAdoptions[${i}]`,a=obj(value,p);
      keys(a,['id','baseRevisionId','candidateRawRevisionId','resultRevisionId','startSec','endSec','actions'],[],p);
      for(const key of ['id','baseRevisionId','candidateRawRevisionId','resultRevisionId'])id(a[key],p+'.'+key);
      const start=number(a.startSec,0,duration,p+'.startSec'),end=number(a.endSec,0,duration,p+'.endSec');
      if(end<=start||end-start>180)bad(p,'Local range must be positive and at most 180 seconds');
      parseLocalNoteActions(a.actions);return String(a.id);
    });unique(ids,'document.localAdoptions');
    unique(ledger.map(v=>String(obj(v,'adoption').resultRevisionId)),'document.localAdoptions.resultRevisionId');
  }
  for(const [i,n]of notes.entries())if(Object.hasOwn(n,'localSources')){
    const p=`document.notes[${i}].localSources`;
    if(d.stage==='raw'||!Object.hasOwn(d,'localAdoptions'))bad(p,'Local source requires adoption history on a corrected document');
    const refs=list(n.localSources,p,32,1).map((value,j)=>{const q=p+`[${j}]`,r=obj(value,q);keys(r,['adoptionId','candidateNoteId'],[],q);id(r.adoptionId,q+'.adoptionId');id(r.candidateNoteId,q+'.candidateNoteId');return String(r.adoptionId)+'/'+String(r.candidateNoteId);});
    unique(refs,p);
  }
  const tempos=list(d.tempoMap,'document.tempoMap',1000).map((t,i)=>{const p=`document.tempoMap[${i}]`,x=obj(t,p);keys(x,['timeSec','beat','bpm'],[],p);number(x.timeSec,0,duration,p+'.timeSec');number(x.beat,0,3000,p+'.beat');number(x.bpm,20,300,p+'.bpm');return x as unknown as TempoPoint;});
  if(tempos.length&&(tempos[0].timeSec!==0||tempos[0].beat!==0))bad('document.tempoMap[0]','Tempo origin must be 0sec/0beat');
  for(let i=1;i<tempos.length;i++){const a=tempos[i-1],b=tempos[i];if(b.timeSec<=a.timeSec||Math.abs(b.beat-(a.beat+(b.timeSec-a.timeSec)*a.bpm/60))>1e-8)bad(`document.tempoMap[${i}]`,'Tempo beat and seconds are inconsistent');}
  const signatures=list(d.timeSignatures,'document.timeSignatures',1000).map((s,i)=>{const p=`document.timeSignatures[${i}]`,x=obj(s,p);keys(x,['beat','numerator','denominator'],[],p);number(x.beat,0,3000,p+'.beat');number(x.numerator,1,32,p+'.numerator',true);if(![1,2,4,8,16,32].includes(x.denominator as number))bad(p+'.denominator','Unsupported denominator');return x;});
  if(signatures.length&&signatures[0].beat!==0)bad('document.timeSignatures[0]','Signature origin must be beat 0');
  for(let i=1;i<signatures.length;i++)if(Number(signatures[i].beat)<=Number(signatures[i-1].beat))bad(`document.timeSignatures[${i}]`,'Signature beats must increase');
  const pedal=list(d.pedal,'document.pedal',20000).map((e,i)=>{const p=`document.pedal[${i}]`,x=obj(e,p);keys(x,['id','voiceId','timeSec','value'],['controller'],p);id(x.id,p+'.id');id(x.voiceId,p+'.voiceId');if(!voiceIds.has(x.voiceId))bad(p+'.voiceId','Unknown voice');number(x.timeSec,0,duration,p+'.timeSec');number(x.value,0,127,p+'.value',true);if(Object.hasOwn(x,'controller')&&x.controller!==64&&x.controller!==67)bad(p+'.controller','Expected CC64 or CC67');return x;});unique(pedal.map(x=>String(x.id)),'document.pedal');
  if(Object.hasOwn(d,'score')){
    const s=obj(d.score,'document.score');keys(s,['ppq','gridTicks','notes'],[],'document.score');
    if(s.ppq!==960)bad('document.score.ppq','Expected PPQ 960');
    const grid=number(s.gridTicks,1,3840,'document.score.gridTicks',true);
    if(!tempos.length)bad('document.score','Score needs confirmed tempo map');
    // Nearest-grid onset may move forward by half a grid; a short final note
    // still needs one whole grid. Bound the end, rather than each field alone.
    const lastAllowedTick=Math.round(secondsToBeat(tempos,duration)*960/grid)*grid+grid;
    const ids=new Set(notes.map(n=>n.id)),qn=list(s.notes,'document.score.notes',MAX_PERFORMANCE_NOTES);
    if(qn.length!==notes.length)bad('document.score.notes','Score must explicitly map every note');
    const mapped:string[]=[];
    for(const [i,n]of qn.entries()){
      const p=`document.score.notes[${i}]`,x=obj(n,p);keys(x,['noteId','startTick','durationTick'],[],p);id(x.noteId,p+'.noteId');
      if(!ids.has(x.noteId))bad(p+'.noteId','Unknown performance note');
      const start=number(x.startTick,0,lastAllowedTick-1,p+'.startTick',true),length=number(x.durationTick,1,lastAllowedTick,p+'.durationTick',true);
      if(start+length>lastAllowedTick)bad(p+'.durationTick','Score note ends outside quantized document bound');
      mapped.push(String(x.noteId));
    }
    unique(mapped,'document.score.notes');
  }
}

/** Validates, then returns an independent copy; unknown fields are never silently discarded. */
export function parseNoteDocument(value:unknown):NoteDocument {
  validateNoteDocument(value);
  return structuredClone(value);
}

export function secondsToBeat(tempos:readonly TempoPoint[],seconds:number):number {
  if(!tempos.length)throw new NoteDocumentError('TEMPO_UNCONFIRMED','tempoMap','Confirm tempo before beat-based export');
  number(seconds,0,600,'seconds');let t=tempos[0];for(const point of tempos){if(point.timeSec>seconds)break;t=point;}return t.beat+(seconds-t.timeSec)*t.bpm/60;
}
export function beatToSeconds(tempos:readonly TempoPoint[],beat:number):number {
  if(!tempos.length)throw new NoteDocumentError('TEMPO_UNCONFIRMED','tempoMap','Confirm tempo before beat-based import');
  // 600sec at 300BPM gives 3000 beats, plus at most 1.5 of a four-beat grid.
  number(beat,0,3006,'beat');let t=tempos[0];for(const point of tempos){if(point.beat>beat)break;t=point;}return t.timeSec+(beat-t.beat)*60/t.bpm;
}
export type NoteEdit =
  | {kind:'add';note:PerformanceNote}
  | {kind:'update';id:string;patch:Partial<Pick<PerformanceNote,'pitch'|'pitchCents'|'startSec'|'durationSec'|'velocity'|'voiceId'>>}
  | {kind:'remove';id:string}
  | {kind:'voice.add';voice:NoteVoice}
  | {kind:'voice.update';id:string;patch:Partial<Pick<NoteVoice,'name'|'channel'|'program'>>}
  | {kind:'voice.remove';id:string}
  | {kind:'tempo';points:TempoPoint[]}
  | {kind:'meter';points:TimeSignaturePoint[]}
  | {kind:'pedal';events:PedalEvent[]};

/** Caller must use the existing CommandEngine transaction for persistence/undo/idempotency. */
export function applyNoteEdits(input:unknown,edits:readonly NoteEdit[]):{document:NoteDocument;scoreInvalidated:boolean} {
  const d=parseNoteDocument(input);if(d.stage==='raw')throw new NoteDocumentError('RAW_IMMUTABLE','stage','Create a corrected copy before editing');
  if(!Array.isArray(edits)||edits.length<1||edits.length>1000)bad('edits','Expected 1..1000 edits');
  const hadScore=d.score!==undefined;delete d.score;
  for(const [i,edit]of edits.entries()){
    const e=obj(edit,`edits[${i}]`),p=`edits[${i}]`;
    if(e.kind==='add'){keys(e,['kind','note'],[],p);d.notes.push(structuredClone(e.note) as PerformanceNote);}
    else if(e.kind==='update'){keys(e,['kind','id','patch'],[],p);const n=d.notes.find(n=>n.id===e.id)??bad(p+'.id','Unknown note');const patch=obj(e.patch,p+'.patch');keys(patch,[],['pitch','pitchCents','startSec','durationSec','velocity','voiceId'],p+'.patch');if(!Object.keys(patch).length)bad(p+'.patch','Empty edit');Object.assign(n,patch);}
    else if(e.kind==='remove'){keys(e,['kind','id'],[],p);const index=d.notes.findIndex(n=>n.id===e.id);if(index<0)bad(p+'.id','Unknown note');d.notes.splice(index,1);}
    else if(e.kind==='voice.add'){
      keys(e,['kind','voice'],[],p);
      d.voices.push(structuredClone(e.voice) as NoteVoice);
    }
    else if(e.kind==='voice.update'){
      keys(e,['kind','id','patch'],[],p);
      const voice=d.voices.find(v=>v.id===e.id)??bad(p+'.id','Unknown voice');
      const patch=obj(e.patch,p+'.patch');
      keys(patch,[],['name','channel','program'],p+'.patch');
      if(!Object.keys(patch).length)bad(p+'.patch','Empty edit');
      Object.assign(voice,patch);
    }
    else if(e.kind==='voice.remove'){
      keys(e,['kind','id'],[],p);
      const index=d.voices.findIndex(v=>v.id===e.id);
      if(index<0)bad(p+'.id','Unknown voice');
      // The final document check rejects dangling note/pedal references. A
      // batch may explicitly reassign those events without changing their IDs.
      d.voices.splice(index,1);
    }
    else if(e.kind==='tempo'){keys(e,['kind','points'],[],p);d.tempoMap=structuredClone(e.points) as TempoPoint[];}
    else if(e.kind==='meter'){keys(e,['kind','points'],[],p);d.timeSignatures=structuredClone(e.points) as TimeSignaturePoint[];}
    else if(e.kind==='pedal'){keys(e,['kind','events'],[],p);d.pedal=structuredClone(e.events) as PedalEvent[];}
    else bad(p+'.kind','Unknown edit');
  }
  return{document:parseNoteDocument(d),scoreInvalidated:hadScore};
}
export function beginCorrection(input:unknown,newDocumentId:string,rawRevisionId:string|null,parentRevisionId:string|null):NoteDocument {
  const d=parseNoteDocument(input);d.id=newDocumentId;d.stage='corrected';d.sourceRawRevisionId=rawRevisionId;d.parentRevisionId=parentRevisionId;return parseNoteDocument(d);
}
export function quantizeForScore(input:unknown,gridTicks:number):{document:NoteDocument;shifts:{noteId:string;startShiftSec:number;endShiftSec:number}[]} {
  const d=parseNoteDocument(input);number(gridTicks,1,3840,'gridTicks',true);if(d.stage==='raw')throw new NoteDocumentError('RAW_IMMUTABLE','stage','Quantization belongs to a corrected score');if(!d.tempoMap.length)throw new NoteDocumentError('TEMPO_UNCONFIRMED','tempoMap','Confirm tempo before quantization');
  const shifts:{noteId:string;startShiftSec:number;endShiftSec:number}[]=[];
  const notes=d.notes.map(n=>{const startTick=Math.round(secondsToBeat(d.tempoMap,n.startSec)*960/gridTicks)*gridTicks,endTick=Math.max(startTick+gridTicks,Math.round(secondsToBeat(d.tempoMap,n.startSec+n.durationSec)*960/gridTicks)*gridTicks);shifts.push({noteId:n.id,startShiftSec:beatToSeconds(d.tempoMap,startTick/960)-n.startSec,endShiftSec:beatToSeconds(d.tempoMap,endTick/960)-(n.startSec+n.durationSec)});return{noteId:n.id,startTick,durationTick:endTick-startTick};});
  d.score={ppq:960,gridTicks,notes};return{document:parseNoteDocument(d),shifts};
}
