import type {Project} from '../domain/model';
import type {NoteReferenceRetention} from './reference-retention';
import type {BoundedNoteReferenceManifest} from './prepare-bounded-note-reference-export';
import {parseNoteReferenceRetention,referenceContractCheck as check,referenceContractExact as exact,
  referenceContractSame as same,referenceContractNumber as num,referenceContractId as id,referenceContractHash as hash,
  referenceRevisionMetadata,referenceRawSourceMetadata,verifyReferenceWindowMetadata,verifyReferenceWavBytes} from './reference-retention';
import {parseNoteDocument} from './notes';
import {boundedReferenceWorkload} from './bounded-reference-workload';
import {sha256Bytes} from '../domain/command-digest';
import {BOUNDED_NOTE_AUDITION_LIMITS} from '../audio/bounded-note-audition';
import {NOTE_AUDITION_TIMBRE} from '../audio/note-audition';
import {NOTE_REFERENCE_MAX_MANIFEST_BYTES,noteReferenceCanonical,noteReferenceCanonicalBytes,
  noteReferenceFrames,noteReferenceRevisionIdentity} from './reference-identity';
import {BOUNDED_REFERENCE_EXPORT_FORMAT,BOUNDED_REFERENCE_RETENTION_FORMAT,BOUNDED_REFERENCE_RENDER_POLICY,
  boundedReferenceRequestPayload,boundedReferenceIdentityFromValidatedProject,selectFixedBoundedReferenceRequest,
  type BoundedReferenceExportOptions} from './bounded-reference-identity';

export interface BoundedNoteReferenceRetention extends NoteReferenceRetention {
  format:typeof BOUNDED_REFERENCE_RETENTION_FORMAT;
  renderPolicy:typeof BOUNDED_REFERENCE_RENDER_POLICY;
}
export function hasBoundedRetentionMarker(value:unknown):boolean {
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&(Object.hasOwn(value,'format')||Object.hasOwn(value,'renderPolicy'));
}
export function parseBoundedNoteReferenceRetention(input:unknown):BoundedNoteReferenceRetention {
  check(!!input&&typeof input==='object'&&!Array.isArray(input),'retention','Expected bounded retention object');
  const {format,renderPolicy,...legacy}=input as Record<string,unknown>;
  check(Object.hasOwn(input,'format')&&Object.hasOwn(input,'renderPolicy')&&format===BOUNDED_REFERENCE_RETENTION_FORMAT&&renderPolicy===BOUNDED_REFERENCE_RENDER_POLICY,'retention.policy','Explicit bounded retention format/policy required');
  return {...parseNoteReferenceRetention(legacy),format,renderPolicy};
}
function boundedOptions(r:NoteReferenceRetention):BoundedReferenceExportOptions {
  const bounded=r as BoundedNoteReferenceRetention;
  return {startSec:r.startSec,endSec:r.endSec,timbreVersion:r.timbreVersion,encoding:r.encoding,renderPolicy:bounded.renderPolicy};
}
const floatFields=['peakAbs','nonZeroSamples','silent','finite'];
function floatSignal(input:unknown,frames:number,path:string):{peakAbs:number;nonZeroSamples:number;silent:boolean;finite:true} {
  const s=exact(input,floatFields,path);
  num(s.peakAbs,0,.7999999523162842,path+'.peakAbs');const nonzero=num(s.nonZeroSamples,0,frames*2,path+'.nonZeroSamples',true);
  check(nonzero%2===0&&s.silent===(nonzero===0)&&(nonzero===0)===(s.peakAbs===0)&&s.finite===true,path,'Invalid finite dual-mono Float32 signal');
  return s as unknown as {peakAbs:number;nonZeroSamples:number;silent:boolean;finite:true};
}
function quantizedSignalConsistent(floatPeak:number,floatNonzero:number,integerPeak:number,integerNonzero:number,path:string):void {
  // PCM16 quantization may discard tiny nonzero Float32 values, but cannot
  // create energy. Magnitude bounds allow both positive32767/negative32768
  // scales and round-to-positive-infinity ties; no quality tolerance is used.
  const maximum=Math.floor(floatPeak*32768+.5),minimum=Math.max(0,Math.floor(floatPeak*32767-.5));
  check(integerNonzero<=floatNonzero&&integerPeak<=maximum&&integerPeak>=minimum,path,'Encoded samples cannot contradict declared Float32 energy');
}
/** Structural/source identity validation. Does not re-render or authorize a Job. */
export function probeBoundedNoteReferenceManifest(bytes:Uint8Array):{manifest:BoundedNoteReferenceManifest;sha256:string} {
  check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=NOTE_REFERENCE_MAX_MANIFEST_BYTES,'manifest.bytes','Expected1..8MiB actual bytes');
  let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{check(false,'manifest.bytes','Invalid UTF8 or JSON');}
  const m=exact(value,['format','renderPolicy','projectId','revision','request','document','rawSource','sourceDocument','performance','range','timbre','windows','workload','signal','wav'],'manifest');
  check(m.format===BOUNDED_REFERENCE_EXPORT_FORMAT&&m.renderPolicy===BOUNDED_REFERENCE_RENDER_POLICY,'manifest.policy','Unsupported explicit bounded format/policy');
  id(m.projectId,'manifest.projectId');referenceRevisionMetadata(m.revision,'manifest.revision');
  const document=parseNoteDocument(m.sourceDocument),documentHash=sha256Bytes(noteReferenceCanonicalBytes(document));
  same(m.document,{id:document.id,stage:document.stage,source:document.source,sourceRawRevisionId:document.sourceRawRevisionId,parentRevisionId:document.parentRevisionId,sha256:documentHash},'manifest.document');
  referenceRawSourceMetadata(m.rawSource,document.sourceRawRevisionId);
  const range=exact(m.range,['requestedStartSec','requestedEndSec','startFrame','endFrame','startSec','endSec','frameRounding'],'manifest.range');
  check(typeof range.requestedStartSec==='number'&&typeof range.requestedEndSec==='number','manifest.range','Requested seconds must be numbers');
  const options:BoundedReferenceExportOptions={startSec:range.requestedStartSec as number,endSec:range.requestedEndSec as number,timbreVersion:NOTE_AUDITION_TIMBRE,encoding:'pcm16',renderPolicy:BOUNDED_REFERENCE_RENDER_POLICY};
  const {renderPolicy:_,...legacyOptions}=options;void _;const frames=noteReferenceFrames(document,legacyOptions),count=frames.endFrame-frames.startFrame;
  same(range,{requestedStartSec:options.startSec,requestedEndSec:options.endSec,startFrame:frames.startFrame,endFrame:frames.endFrame,startSec:frames.startFrame/48000,endSec:frames.endFrame/48000,frameRounding:'Math.round(seconds*48000)'},'manifest.range');
  const requestHash=sha256Bytes(noteReferenceCanonicalBytes(boundedReferenceRequestPayload(String(m.projectId),m.revision as BoundedNoteReferenceManifest['revision'],documentHash,options)));
  same(m.request,{requestHash,documentHash,timbreVersion:NOTE_AUDITION_TIMBRE,encoding:'pcm16',renderPolicy:BOUNDED_REFERENCE_RENDER_POLICY},'manifest.request');
  same(m.performance,{origin:'document-local-zero',unit:'seconds',scoreQuantizationUsed:false,sourceOffsetAddedToPerformance:false,
    selectedSourceRangeSec:document.source.kind==='transcription'?{start:document.source.rangeStartSec,end:document.source.rangeEndSec}:null,isOriginalScore:false},'manifest.performance');
  same(m.timbre,{version:NOTE_AUDITION_TIMBRE,stereo:'dual-mono',midiProgramIsInstrument:false,attackFrames:240,releaseFrames:1440,softLimit:.7999999523162842,excludedHarmonics:'frequency>=24000Hz'},'manifest.timbre');
  const expectedWindows=Math.ceil(count/BOUNDED_NOTE_AUDITION_LIMITS.windowFrames);
  check(Array.isArray(m.windows)&&m.windows.length===expectedWindows&&expectedWindows>=1&&expectedWindows<=6,'manifest.windows','Expected fixed disjoint windows');
  const expectedWorkload=boundedReferenceWorkload(document);
  let cursor=frames.startFrame,total=0,rendered=0,scheduled=0,peak=0,nonzero=0;
  for(let i=0;i<m.windows.length;i++){
    const w=exact(m.windows[i],['range','timbre','pedal','workload',...floatFields],`manifest.windows[${i}]`),end=Math.min(frames.endFrame,cursor+1440000),n=end-cursor;
    same(w.range,{requestedStartSec:i===0?options.startSec:cursor/48000,requestedEndSec:i===expectedWindows-1?options.endSec:end/48000,
      startFrame:cursor,endFrame:end,startSec:cursor/48000,endSec:end/48000,frameRounding:'Math.round(seconds*48000)'},`manifest.windows[${i}].range`);
    same(w.timbre,m.timbre,`manifest.windows[${i}].timbre`);
    const workload=verifyReferenceWindowMetadata(w.workload,w.pedal,document,n,`manifest.windows[${i}]`);
    const expected=expectedWorkload(cursor,end);
    same(workload,expected.workload,`manifest.windows[${i}].workload.source`);same(w.pedal,expected.pedal,`manifest.windows[${i}].pedal.source`);
    total+=workload.noteFrames;rendered+=workload.renderedNoteFrames;scheduled+=workload.scheduledNotes;
    const s=floatSignal(Object.fromEntries(floatFields.map(k=>[k,w[k]])),n,`manifest.windows[${i}].signal`);peak=Math.max(peak,s.peakAbs);nonzero+=s.nonZeroSamples;cursor=end;
  }
  check(cursor===frames.endFrame&&total<=144000000,'manifest.workload','Window coverage/resource limit differs');
  same(m.workload,{totalNoteFrames:total,totalRenderedNoteFrames:rendered,scheduledNoteOccurrences:scheduled,documentNotes:document.notes.length,outputFrames:count,limits:BOUNDED_NOTE_AUDITION_LIMITS},'manifest.workload');
  same(m.signal,{basis:'rendered-float32',peakAbs:peak,nonZeroSamples:nonzero,silent:nonzero===0,finite:true},'manifest.signal');
  const wav=exact(m.wav,['mime','encoding','sampleRate','channels','stereo','bitsPerSample','frames','bytes','sha256','dither','quantization','audioOrigin','signal'],'manifest.wav');
  check(wav.mime==='audio/wav'&&wav.encoding==='pcm16'&&wav.sampleRate===48000&&wav.channels===2&&wav.stereo==='dual-mono'&&wav.bitsPerSample===16&&wav.frames===count&&wav.bytes===44+count*4&&wav.dither===false&&wav.quantization==='clamp[-1,1];Math.round(x*(x<0?32768:32767))'&&wav.audioOrigin==='requested-document-range-start','manifest.wav','Fixed WAV contract differs');
  hash(wav.sha256,'manifest.wav.sha256');
  const encoded=exact(wav.signal,['basis','peakAbsInteger','nonZeroSamples','silent','samples'],'manifest.wav.signal');
  check(encoded.basis==='encoded-pcm16'&&encoded.samples===count*2,'manifest.wav.signal','Encoded signal domain differs');
  const encodedNonzero=num(encoded.nonZeroSamples,0,count*2,'manifest.wav.signal.nonZeroSamples',true);num(encoded.peakAbsInteger,0,32768,'manifest.wav.signal.peakAbsInteger',true);
  check(encodedNonzero%2===0&&encoded.silent===(encodedNonzero===0)&&(encodedNonzero===0)===(encoded.peakAbsInteger===0),'manifest.wav.signal','Encoded signal counters differ');
  quantizedSignalConsistent(peak,nonzero,Number(encoded.peakAbsInteger),encodedNonzero,'manifest.signal.encoding');
  const canonical=new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(m),null,2)+'\n');
  check(bytes.length===canonical.length&&bytes.every((b,i)=>b===canonical[i]),'manifest.bytes','Expected complete canonical bounded JSON');
  return {manifest:structuredClone(m) as unknown as BoundedNoteReferenceManifest,sha256:sha256Bytes(bytes)};
}
export function verifyBoundedNoteReferencePair(manifestBytes:Uint8Array,wavBytes:Uint8Array){
  const parsed=probeBoundedNoteReferenceManifest(manifestBytes),m=parsed.manifest,wavHash=verifyReferenceWavBytes(m,wavBytes);
  const view=new DataView(wavBytes.buffer,wavBytes.byteOffset,wavBytes.byteLength);
  for(let i=0;i<m.windows.length;i++){
    const w=m.windows[i],from=w.range.startFrame-m.range.startFrame,to=w.range.endFrame-m.range.startFrame;
    let peak=0,nonzero=0;for(let frame=from;frame<to;frame++){const n=view.getInt16(44+frame*4,true);peak=Math.max(peak,Math.abs(n));if(n!==0)nonzero+=2;}
    quantizedSignalConsistent(w.peakAbs,w.nonZeroSamples,peak,nonzero,`wav.windows[${i}].signal`);
  }
  return {manifest:m,manifestHash:parsed.sha256,wavHash,frames:m.wav.frames};
}
export function verifyBoundedRetentionIdentity(project:Project,r:NoteReferenceRetention):void {
  const fixed=selectFixedBoundedReferenceRequest(project,r.revisionId,boundedOptions(r)),identity=boundedReferenceIdentityFromValidatedProject(project,r.revisionId,boundedOptions(r));
  check(fixed.document.id===r.documentId&&identity.requestHash===r.requestHash&&identity.documentHash===r.documentHash,'retention.fixed','Bounded fixed document/request differs');
}
export function verifyBoundedFixedManifest(project:Project,r:NoteReferenceRetention,m:BoundedNoteReferenceManifest):void {
  verifyBoundedRetentionIdentity(project,r);
  const fixed=selectFixedBoundedReferenceRequest(project,r.revisionId,boundedOptions(r)),document=fixed.document;
  check(m.projectId===project.id,'manifest.projectId','Manifest belongs to another Project');same(m.revision,noteReferenceRevisionIdentity(fixed.revision),'manifest.revision');
  same(m.sourceDocument,document,'manifest.sourceDocument');same(m.request,{requestHash:r.requestHash,documentHash:r.documentHash,timbreVersion:r.timbreVersion,encoding:r.encoding,renderPolicy:BOUNDED_REFERENCE_RENDER_POLICY},'manifest.request');
  check(m.document.id===r.documentId&&m.range.requestedStartSec===r.startSec&&m.range.requestedEndSec===r.endSec&&m.range.startFrame===r.startFrame&&m.range.endFrame===r.endFrame,'manifest.range','Bounded fixed range differs');
  const raw=document.sourceRawRevisionId?project.revisions.find(x=>x.id===document.sourceRawRevisionId):null;
  check(!document.sourceRawRevisionId||raw,'manifest.rawSource','Original raw revision missing');
  same(m.rawSource,raw?{revision:noteReferenceRevisionIdentity(raw),document:raw.composition.noteDocument?{id:raw.composition.noteDocument.id,stage:raw.composition.noteDocument.stage,source:raw.composition.noteDocument.source}:null,
    legacyTranscription:raw.transcription?{sourceAudioAssetId:raw.transcription.sourceAudioAssetId,origin:raw.transcription.origin,noteCount:raw.transcription.notes.length}:null}:null,'manifest.rawSource');
}
