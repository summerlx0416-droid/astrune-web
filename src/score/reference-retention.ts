import type { Asset, Project } from '../domain/model';
import type { NoteReferenceManifest } from './prepare-note-reference-export';
import type { NoteDocument } from './types';
import {hasBoundedRetentionMarker,parseBoundedNoteReferenceRetention,probeBoundedNoteReferenceManifest,
  verifyBoundedNoteReferencePair,verifyBoundedRetentionIdentity,verifyBoundedFixedManifest,
  type BoundedNoteReferenceRetention} from './bounded-reference-retention';
import { sha256Bytes } from '../domain/command-digest';
import { parseNoteDocument } from './notes';
import { verifyTranscriptionProjectBindings } from './transcription';
import { verifyLocalNoteAdoptionBindings } from './local-adoption';
import { NOTE_AUDITION_SAMPLE_RATE, NOTE_AUDITION_TIMBRE } from '../audio/note-audition';
import { NOTE_REFERENCE_EXPORT_FORMAT, NOTE_REFERENCE_MAX_MANIFEST_BYTES, NOTE_REFERENCE_MAX_WAV_BYTES,
  NOTE_REFERENCE_MAX_FRAMES, noteReferenceCanonical, noteReferenceCanonicalBytes, noteReferenceFrames,
  noteReferenceRequestPayload, noteReferenceRevisionIdentity, noteReferenceIdentityFromValidatedProject,
  selectFixedNoteReferenceRequest, type NoteReferenceExportOptions } from './reference-identity';

export const NOTE_REFERENCE_MANIFEST_MIME = 'application/vnd.shengxu.note-reference-manifest+json' as const;
export const NOTE_REFERENCE_RETENTION_FEATURE = 'note_reference_retention_v1' as const;
export interface NoteReferenceRetention {
  id: string; sourceLibraryId: string; sourceJobId: string; sourceArtifactId: string;
  revisionId: string; documentId: string; requestHash: string; documentHash: string;
  startSec: number; endSec: number; startFrame: number; endFrame: number;
  timbreVersion: typeof NOTE_AUDITION_TIMBRE; encoding: 'pcm16';
  wavAssetId: string; manifestAssetId: string; wavHash: string; wavBytes: number;
  manifestHash: string; manifestBytes: number;
}
export class NoteReferenceRetentionError extends Error {
  readonly code = 'INVALID_REFERENCE_RETENTION';
  constructor(public readonly path: string, detail: string) { super(`${path}: ${detail}`); this.name = 'NoteReferenceRetentionError'; }
}
const fail = (path: string, detail: string): never => { throw new NoteReferenceRetentionError(path, detail); };
function check(condition: unknown, path: string, detail: string): asserts condition { if (!condition) fail(path, detail); }
function object(value: unknown, path: string): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), path, 'Expected object'); return value as Record<string, unknown>;
}
function exact(value: unknown, fields: string[], path: string): Record<string, unknown> {
  const o = object(value, path); check(Object.keys(o).sort().join(',') === [...fields].sort().join(','), path, 'Missing or unknown fields'); return o;
}
function num(value: unknown, min: number, max: number, path: string, integer = false): number {
  check(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value)), path, 'Invalid finite number'); return value;
}
function id(value: unknown, path: string): string { check(typeof value === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(value), path, 'Invalid stable ID'); return value; }
function hash(value: unknown, path: string): string { check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), path, 'Invalid SHA256'); return value; }
function same(actual: unknown, expected: unknown, path: string): void {
  check(JSON.stringify(noteReferenceCanonical(actual)) === JSON.stringify(noteReferenceCanonical(expected)), path, 'Fixed identity or complete fields differ');
}
const retentionFields = ['id','sourceLibraryId','sourceJobId','sourceArtifactId','revisionId','documentId','requestHash','documentHash',
  'startSec','endSec','startFrame','endFrame','timbreVersion','encoding','wavAssetId','manifestAssetId','wavHash','wavBytes','manifestHash','manifestBytes'];
export type AnyNoteReferenceRetention=NoteReferenceRetention|BoundedNoteReferenceRetention;
export function parseNoteReferenceRetention(input: unknown): AnyNoteReferenceRetention {
  if(hasBoundedRetentionMarker(input))return parseBoundedNoteReferenceRetention(input);
  const r = exact(input, retentionFields, 'retention');
  for (const key of ['id','sourceLibraryId','sourceJobId','sourceArtifactId','revisionId','documentId','wavAssetId','manifestAssetId']) id(r[key], `retention.${key}`);
  for (const key of ['requestHash','documentHash','wavHash','manifestHash']) hash(r[key], `retention.${key}`);
  const start = num(r.startSec, 0, 600, 'retention.startSec'), end = num(r.endSec, 0, 600, 'retention.endSec');
  check(end > start && end - start <= 180, 'retention.range', 'Expected positive range at most180sec');
  num(r.startFrame, 0, 600 * NOTE_AUDITION_SAMPLE_RATE, 'retention.startFrame', true);
  num(r.endFrame, 1, 600 * NOTE_AUDITION_SAMPLE_RATE, 'retention.endFrame', true);
  check(r.startFrame === Math.round(start * NOTE_AUDITION_SAMPLE_RATE) && r.endFrame === Math.round(end * NOTE_AUDITION_SAMPLE_RATE) &&
    Number(r.endFrame) > Number(r.startFrame) && Number(r.endFrame) - Number(r.startFrame) <= NOTE_REFERENCE_MAX_FRAMES, 'retention.frames', 'Requested seconds and aligned frames differ');
  check(r.timbreVersion === NOTE_AUDITION_TIMBRE && r.encoding === 'pcm16', 'retention.timbre', 'Unsupported reference timbre/encoding');
  num(r.wavBytes, 48, NOTE_REFERENCE_MAX_WAV_BYTES, 'retention.wavBytes', true);
  num(r.manifestBytes, 1, NOTE_REFERENCE_MAX_MANIFEST_BYTES, 'retention.manifestBytes', true);
  check(r.wavBytes === 44 + (Number(r.endFrame) - Number(r.startFrame)) * 4, 'retention.wavBytes', 'PCM16 length differs from aligned frames');
  check(r.wavAssetId !== r.manifestAssetId, 'retention.assets', 'Two independent logical assets are required');
  return structuredClone(r) as unknown as NoteReferenceRetention;
}
function revisionMetadata(value: unknown, path: string) {
  const r = exact(value, ['id','branchId','parentRevisionId','kind','name','createdAt'], path);
  id(r.id, path+'.id'); id(r.branchId, path+'.branchId'); if (r.parentRevisionId !== null) id(r.parentRevisionId,path+'.parentRevisionId');
  check(['snapshot','restored','transcription'].includes(String(r.kind)), path+'.kind', 'Unknown fixed revision kind');
  check(typeof r.name === 'string' && r.name.length >= 1 && r.name.length <= 200, path+'.name', 'Invalid revision name');
  check(typeof r.createdAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(r.createdAt) && Number.isFinite(Date.parse(r.createdAt)), path+'.createdAt', 'Invalid revision UTC');
  return r;
}
function sourceMetadata(value: unknown, path: string): void {
  const source = object(value,path);
  if(source.kind==='manual'){exact(source,['kind'],path);return;}
  if(source.kind==='midi'){exact(source,['kind','assetId','sha256'],path);id(source.assetId,path+'.assetId');hash(source.sha256,path+'.sha256');return;}
  check(source.kind==='transcription',path+'.kind','Unknown primary source type');
  exact(source,['kind','assetId','sha256','rangeStartSec','rangeEndSec','backendId','backendVersion','weightsSha256'],path);
  id(source.assetId,path+'.assetId');hash(source.sha256,path+'.sha256');
  const start=num(source.rangeStartSec,0,600,path+'.rangeStartSec'),end=num(source.rangeEndSec,0,600,path+'.rangeEndSec');
  check(end>start,path,'Selected source range must be positive');
  for(const key of ['backendId','backendVersion']){const value=source[key];check(typeof value==='string'&&value.length>=1&&value.length<=200,path+'.'+key,'Invalid source backend text');}
  if(source.weightsSha256!==null)hash(source.weightsSha256,path+'.weightsSha256');
}
function rawSourceMetadata(value: unknown, sourceRawRevisionId: string | null): void {
  if (!sourceRawRevisionId) { check(value === null, 'manifest.rawSource', 'Unexpected raw origin'); return; }
  const r = exact(value, ['revision','document','legacyTranscription'], 'manifest.rawSource');
  const revision = revisionMetadata(r.revision, 'manifest.rawSource.revision'); check(revision.id === sourceRawRevisionId, 'manifest.rawSource.revision.id', 'Raw revision differs');
  if (r.document !== null) {
    const d = exact(r.document, ['id','stage','source'], 'manifest.rawSource.document'); id(d.id,'manifest.rawSource.document.id');
    check(['raw','corrected','arranged'].includes(String(d.stage)), 'manifest.rawSource.document.stage', 'Invalid stage');
    sourceMetadata(d.source,'manifest.rawSource.document.source');
  }
  if (r.legacyTranscription !== null) {
    const legacy = exact(r.legacyTranscription,['sourceAudioAssetId','origin','noteCount'],'manifest.rawSource.legacyTranscription');
    id(legacy.sourceAudioAssetId,'manifest.rawSource.legacyTranscription.sourceAudioAssetId');
    check(typeof legacy.origin === 'string' && legacy.origin.length >= 1 && legacy.origin.length <= 200,'manifest.rawSource.legacyTranscription.origin','Invalid origin');
    num(legacy.noteCount,0,50000,'manifest.rawSource.legacyTranscription.noteCount',true);
  }
  check(r.document !== null || r.legacyTranscription !== null, 'manifest.rawSource', 'Raw source proof is absent');
}
/** Strict standalone format/hash probe. It does not authorize a Job or a Project source. */
export function probeNoteReferenceManifest(bytes: Uint8Array): { manifest: NoteReferenceManifest; sha256: string } {
  check(bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= NOTE_REFERENCE_MAX_MANIFEST_BYTES, 'manifest.bytes','Expected1..8MiB actual bytes');
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); } catch { fail('manifest.bytes','Invalid UTF8 or JSON'); }
  const m = exact(parsed,['format','projectId','revision','request','document','rawSource','sourceDocument','performance','range','timbre','pedal','workload','signal','wav'],'manifest');
  check(m.format === NOTE_REFERENCE_EXPORT_FORMAT,'manifest.format','Unsupported format'); id(m.projectId,'manifest.projectId'); revisionMetadata(m.revision,'manifest.revision');
  const document = parseNoteDocument(m.sourceDocument), documentHash = sha256Bytes(noteReferenceCanonicalBytes(document));
  const d = exact(m.document,['id','stage','source','sourceRawRevisionId','parentRevisionId','sha256'],'manifest.document');
  same(d,{id:document.id,stage:document.stage,source:document.source,sourceRawRevisionId:document.sourceRawRevisionId,parentRevisionId:document.parentRevisionId,sha256:documentHash},'manifest.document');
  rawSourceMetadata(m.rawSource,document.sourceRawRevisionId);
  const range = exact(m.range,['requestedStartSec','requestedEndSec','startFrame','endFrame','startSec','endSec','frameRounding'],'manifest.range');
  const options: NoteReferenceExportOptions = {startSec:Number(range.requestedStartSec),endSec:Number(range.requestedEndSec),timbreVersion:NOTE_AUDITION_TIMBRE,encoding:'pcm16'};
  check(typeof range.requestedStartSec === 'number' && typeof range.requestedEndSec === 'number','manifest.range','Requested seconds must be numbers');
  const frames = noteReferenceFrames(document,options), count = frames.endFrame - frames.startFrame;
  same(range,{requestedStartSec:options.startSec,requestedEndSec:options.endSec,startFrame:frames.startFrame,endFrame:frames.endFrame,startSec:frames.startFrame/48000,endSec:frames.endFrame/48000,frameRounding:'Math.round(seconds*48000)'},'manifest.range');
  const request = exact(m.request,['requestHash','documentHash','timbreVersion','encoding'],'manifest.request');
  const expectedRequestHash = sha256Bytes(noteReferenceCanonicalBytes(noteReferenceRequestPayload(String(m.projectId),m.revision as unknown as NoteReferenceManifest['revision'],documentHash,options)));
  same(request,{requestHash:expectedRequestHash,documentHash,timbreVersion:NOTE_AUDITION_TIMBRE,encoding:'pcm16'},'manifest.request');
  same(m.performance,{origin:'document-local-zero',unit:'seconds',scoreQuantizationUsed:false,sourceOffsetAddedToPerformance:false,
    selectedSourceRangeSec:document.source.kind==='transcription'?{start:document.source.rangeStartSec,end:document.source.rangeEndSec}:null,isOriginalScore:false},'manifest.performance');
  same(m.timbre,{version:NOTE_AUDITION_TIMBRE,stereo:'dual-mono',midiProgramIsInstrument:false,attackFrames:240,releaseFrames:1440,softLimit:0.7999999523162842,excludedHarmonics:'frequency>=24000Hz'},'manifest.timbre');
  verifyReferenceWindowMetadata(m.workload,m.pedal,document,count);
  const signal = exact(m.signal,['basis','peakAbs','nonZeroSamples','silent','finite'],'manifest.signal');
  check(signal.basis==='rendered-float32' && signal.finite===true,'manifest.signal','Invalid declared float evidence');
  num(signal.peakAbs,0,0.7999999523162842,'manifest.signal.peakAbs'); const floatNonZero = num(signal.nonZeroSamples,0,count*2,'manifest.signal.nonZeroSamples',true);
  check(floatNonZero%2===0 && signal.silent===(floatNonZero===0) && (floatNonZero===0)===(signal.peakAbs===0),'manifest.signal','Dual mono declared signal differs');
  const wav = exact(m.wav,['mime','encoding','sampleRate','channels','stereo','bitsPerSample','frames','bytes','sha256','dither','quantization','audioOrigin','signal'],'manifest.wav');
  check(wav.mime==='audio/wav' && wav.encoding==='pcm16' && wav.sampleRate===48000 && wav.channels===2 && wav.stereo==='dual-mono' && wav.bitsPerSample===16 && wav.frames===count && wav.bytes===44+count*4 && wav.dither===false && wav.quantization==='clamp[-1,1];Math.round(x*(x<0?32768:32767))' && wav.audioOrigin==='requested-document-range-start','manifest.wav','Fixed WAV contract differs');
  hash(wav.sha256,'manifest.wav.sha256'); num(wav.bytes,48,NOTE_REFERENCE_MAX_WAV_BYTES,'manifest.wav.bytes',true);
  const encoded = exact(wav.signal,['basis','peakAbsInteger','nonZeroSamples','silent','samples'],'manifest.wav.signal');
  check(encoded.basis==='encoded-pcm16' && encoded.samples===count*2,'manifest.wav.signal','Encoded measurement domain differs');
  num(encoded.peakAbsInteger,0,32768,'manifest.wav.signal.peakAbsInteger',true); const nonZero = num(encoded.nonZeroSamples,0,count*2,'manifest.wav.signal.nonZeroSamples',true);
  check(nonZero%2===0 && encoded.silent===(nonZero===0) && (nonZero===0)===(encoded.peakAbsInteger===0),'manifest.wav.signal','Encoded signal counters differ');
  // Old exports are canonical UTF8 JSON. This also rejects duplicate JSON keys or discarded fields.
  const canonical = new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(m),null,2)+'\n');
  check(bytes.length===canonical.length && bytes.every((b,i)=>b===canonical[i]),'manifest.bytes','Expected original canonical export JSON bytes');
  return {manifest:structuredClone(m) as unknown as NoteReferenceManifest,sha256:sha256Bytes(bytes)};
}
export function verifyNoteReferencePair(manifestBytes: Uint8Array, wavBytes: Uint8Array): {
  manifest: NoteReferenceManifest; manifestHash: string; wavHash: string; frames: number;
} {
  const probed = probeNoteReferenceManifest(manifestBytes), m = probed.manifest;
  const wavHash=verifyReferenceWavBytes(m,wavBytes);
  return {manifest:m,manifestHash:probed.sha256,wavHash,frames:m.wav.frames};
}
/** Shared actual WAV contract; no invented legacy manifest or re-rendering. */
export function verifyReferenceWavBytes(m:Pick<NoteReferenceManifest,'wav'>,wavBytes:Uint8Array):string {
  check(wavBytes instanceof Uint8Array && wavBytes.length === m.wav.bytes && wavBytes.length <= NOTE_REFERENCE_MAX_WAV_BYTES,'wav.bytes','Actual WAV length differs');
  const view = new DataView(wavBytes.buffer,wavBytes.byteOffset,wavBytes.byteLength), ascii = (at:number,n:number)=>String.fromCharCode(...wavBytes.subarray(at,at+n));
  check(ascii(0,4)==='RIFF' && view.getUint32(4,true)===wavBytes.length-8 && ascii(8,4)==='WAVE' && ascii(12,4)==='fmt ' && view.getUint32(16,true)===16 && view.getUint16(20,true)===1 && view.getUint16(22,true)===2 && view.getUint32(24,true)===48000 && view.getUint32(28,true)===192000 && view.getUint16(32,true)===4 && view.getUint16(34,true)===16 && ascii(36,4)==='data' && view.getUint32(40,true)===m.wav.frames*4,'wav.header','Expected exact44-byte PCM16 stereo48kHz RIFF envelope');
  const wavHash = sha256Bytes(wavBytes); check(wavHash===m.wav.sha256,'wav.sha256','Actual WAV hash differs');
  let peakAbsInteger=0,nonZeroSamples=0;
  for(let frame=0;frame<m.wav.frames;frame++){const left=view.getInt16(44+frame*4,true),right=view.getInt16(46+frame*4,true);check(left===right,'wav.stereo','Reference channels must be actual dual-mono');peakAbsInteger=Math.max(peakAbsInteger,Math.abs(left));if(left!==0)nonZeroSamples+=2;}
  same(m.wav.signal,{basis:'encoded-pcm16',peakAbsInteger,nonZeroSamples,silent:nonZeroSamples===0,samples:m.wav.frames*2},'wav.signal');
  return wavHash;
}
function optionsOf(r: NoteReferenceRetention): NoteReferenceExportOptions { return {startSec:r.startSec,endSec:r.endSec,timbreVersion:r.timbreVersion,encoding:r.encoding}; }
function verifyAssets(project: Project, r: NoteReferenceRetention): void {
  const wav=project.assets[r.wavAssetId],manifest=project.assets[r.manifestAssetId];
  check(wav?.id===r.wavAssetId && wav.kind==='audio' && wav.mime==='audio/wav' && wav.hash===r.wavHash && wav.size===r.wavBytes && wav.sampleRate===48000 && wav.channels===2 && wav.durationSec===(r.endFrame-r.startFrame)/48000,'retention.wavAsset','Managed WAV metadata differs');
  check(manifest?.id===r.manifestAssetId && manifest.kind==='score' && manifest.mime===NOTE_REFERENCE_MANIFEST_MIME && manifest.hash===r.manifestHash && manifest.size===r.manifestBytes && manifest.durationSec===0 && manifest.sampleRate===0 && manifest.channels===0 && manifest.peaks.length===0,'retention.manifestAsset','Typed non-audio manifest metadata differs');
}
/** Non-recursive metadata graph gate, also called at the end of validateProject. */
export function verifyNoteReferenceRetentionProjectBindings(project: Project): void {
  const manifests=Object.values(project.assets).filter(a=>a.kind==='score'&&a.mime===NOTE_REFERENCE_MANIFEST_MIME);
  if(!Object.hasOwn(project,'noteReferenceRetentions')){check(manifests.length===0,'retentions','Orphan typed manifest');return;}
  check(Array.isArray(project.noteReferenceRetentions)&&project.noteReferenceRetentions.length>0 && project.noteReferenceRetentions.length<=63,'retentions','Expected1..63 paired records within original127-asset cap');
  const ids=new Set<string>(),jobs=new Set<string>(),artifacts=new Set<string>(),assets=new Set<string>(),manifestIds=new Set<string>();
  // Existing source/local-adoption validators are pure metadata checks, never the actual-byte dispatcher.
  verifyTranscriptionProjectBindings(project); verifyLocalNoteAdoptionBindings(project);
  for(const input of project.noteReferenceRetentions){const r=parseNoteReferenceRetention(input),job=r.sourceLibraryId+'/'+r.sourceJobId,artifact=r.sourceLibraryId+'/'+r.sourceArtifactId;
    check(!ids.has(r.id)&&!jobs.has(job)&&!artifacts.has(artifact),'retentions','Repeated logical retention/job/artifact');ids.add(r.id);jobs.add(job);artifacts.add(artifact);
    check(!assets.has(r.wavAssetId)&&!assets.has(r.manifestAssetId),'retentions.assets','Logical pair assets cannot be reused by another record');assets.add(r.wavAssetId);assets.add(r.manifestAssetId);manifestIds.add(r.manifestAssetId);
    const fixed=selectFixedNoteReferenceRequest(project,r.revisionId,optionsOf(r));
    if(hasBoundedRetentionMarker(r))verifyBoundedRetentionIdentity(project,r);
    else {const identity=noteReferenceIdentityFromValidatedProject(project,r.revisionId,optionsOf(r));
      check(fixed.document.id===r.documentId&&identity.requestHash===r.requestHash&&identity.documentHash===r.documentHash,'retention.fixed','Fixed project/revision/document identity differs');}
    if(fixed.document.source.kind!=='manual'){const original=fixed.document.source,source=project.assets[original.assetId];
      check(source?.id===original.assetId && source.hash===original.sha256 && source.kind===(original.kind==='midi'?'midi':'audio'),'retention.source','Original source asset absent or changed');}
    verifyAssets(project,r);
  }
  check(manifests.length===manifestIds.size&&manifests.every(a=>manifestIds.has(a.id)),'retentions.manifests','Typed manifest lacks exactly one paired record');
}
function verifyFixedManifest(project: Project,r:NoteReferenceRetention,m:NoteReferenceManifest):void {
  const fixed=selectFixedNoteReferenceRequest(project,r.revisionId,optionsOf(r)),document=fixed.document;
  check(m.projectId===project.id,'manifest.projectId','Manifest belongs to another Project');same(m.revision,noteReferenceRevisionIdentity(fixed.revision),'manifest.revision');
  same(m.sourceDocument,document,'manifest.sourceDocument');same(m.request,{requestHash:r.requestHash,documentHash:r.documentHash,timbreVersion:r.timbreVersion,encoding:r.encoding},'manifest.request');
  check(m.document.id===r.documentId&&m.range.requestedStartSec===r.startSec&&m.range.requestedEndSec===r.endSec&&m.range.startFrame===r.startFrame&&m.range.endFrame===r.endFrame,'manifest.range','Requested raw seconds or actual frame binding differs');
  const raw=document.sourceRawRevisionId?project.revisions.find(item=>item.id===document.sourceRawRevisionId):null;
  check(!document.sourceRawRevisionId||raw,'manifest.rawSource','Original raw revision missing');
  const expected=raw?{revision:noteReferenceRevisionIdentity(raw),document:raw.composition.noteDocument?{id:raw.composition.noteDocument.id,stage:raw.composition.noteDocument.stage,source:raw.composition.noteDocument.source}:null,legacyTranscription:raw.transcription?{sourceAudioAssetId:raw.transcription.sourceAudioAssetId,origin:raw.transcription.origin,noteCount:raw.transcription.notes.length}:null}:null;
  same(m.rawSource,expected,'manifest.rawSource');
}
export function verifyNoteReferenceProjectArtifacts(project: Project, source: (assetId: string) => {bytes: Uint8Array;sha256: string}): void {
  verifyNoteReferenceRetentionProjectBindings(project);
  for(const input of project.noteReferenceRetentions??[]){const r=parseNoteReferenceRetention(input),manifest=source(r.manifestAssetId),wav=source(r.wavAssetId);
    check(manifest&&wav,'retention.blobs','Actual pair missing');check(manifest.sha256===r.manifestHash&&wav.sha256===r.wavHash,'retention.blobs','Source callback identities differ');
    check(manifest.bytes.length===r.manifestBytes&&wav.bytes.length===r.wavBytes,'retention.blobs','Actual pair lengths differ');
    if(hasBoundedRetentionMarker(r)){
      const verified=verifyBoundedNoteReferencePair(manifest.bytes,wav.bytes);check(verified.manifestHash===r.manifestHash&&verified.wavHash===r.wavHash,'retention.blobs','Actual pair SHA differs');verifyBoundedFixedManifest(project,r,verified.manifest);
    }else{
      const verified=verifyNoteReferencePair(manifest.bytes,wav.bytes);check(verified.manifestHash===r.manifestHash&&verified.wavHash===r.wavHash,'retention.blobs','Actual pair SHA differs');verifyFixedManifest(project,r,verified.manifest);
    }
  }
}
/** Map keys are exact asset IDs, matching all three existing frontend loaders. No hash fallback. */
export function verifyNoteReferenceRetentionProjectBlobs(project: Project, blobs: Map<string,Uint8Array>): void {
  verifyNoteReferenceProjectArtifacts(project,assetId=>{const bytes=blobs.get(assetId);check(bytes instanceof Uint8Array,'asset.'+assetId,'Actual retained blob missing');return {bytes,sha256:sha256Bytes(bytes)};});
}
export type NoteReferenceRetentionAssets = {wavAsset: Asset;manifestAsset: Asset;retention: NoteReferenceRetention};

/** Same v1 numeric/pedal checks, reused per window without widening the limit. */
export function verifyReferenceWindowMetadata(workloadInput:unknown,pedalInput:unknown,document:NoteDocument,count:number,path='manifest'):NoteReferenceManifest['workload'] {
  const workload=exact(workloadInput,['noteFrames','renderedNoteFrames','maxNoteFrames','documentNotes','scheduledNotes','outputFrames','yieldEveryNoteFrames','yields'],path+'.workload');
  const noteFrames=num(workload.noteFrames,0,24_000_000,path+'.workload.noteFrames',true);
  check(workload.renderedNoteFrames===noteFrames&&workload.maxNoteFrames===24_000_000&&workload.documentNotes===document.notes.length&&workload.outputFrames===count&&workload.yieldEveryNoteFrames===16384,path+'.workload','Workload counters/old limits differ');
  const scheduled=num(workload.scheduledNotes,0,document.notes.length,path+'.workload.scheduledNotes',true);
  check(noteFrames>=scheduled&&(scheduled===0)===(noteFrames===0),path+'.workload','Scheduled-note/frame counters differ');
  const yields=exact(workload.yields,['preflight','render','output'],path+'.workload.yields');for(const key of ['preflight','render','output'])num(yields[key],0,Number.MAX_SAFE_INTEGER,path+'.workload.yields.'+key,true);
  const pedal=exact(pedalInput,['policy','halfPedal','repedalAfterKeyRelease','sameTimeDifferentValues','withinFrameOrder','mergedSameValueEvents','roundedEventPoints','sustainedScheduledNotes','documentClippedScheduledTails'],path+'.pedal');
  check(pedal.policy==='voice-CC64-inclusive-rounded-key-end/1'&&pedal.halfPedal===false&&pedal.repedalAfterKeyRelease===false&&pedal.sameTimeDifferentValues==='rejected'&&pedal.withinFrameOrder==='chronological-last',path+'.pedal','Pedal policy differs');
  for(const key of ['mergedSameValueEvents','roundedEventPoints'])num(pedal[key],0,document.pedal.length,path+'.pedal.'+key,true);
  for(const key of ['sustainedScheduledNotes','documentClippedScheduledTails'])num(pedal[key],0,scheduled,path+'.pedal.'+key,true);
  return workload as unknown as NoteReferenceManifest['workload'];
}
function boundedManifestMarker(bytes:Uint8Array):boolean {
  if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>NOTE_REFERENCE_MAX_MANIFEST_BYTES)return false;
  try {const m:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return !!m&&typeof m==='object'&&!Array.isArray(m)&&
    ((m as Record<string,unknown>).format==='shengxu-fixed-note-reference-wav/2'||Object.hasOwn(m,'renderPolicy')||Object.hasOwn(m,'windows'));}catch{return false;}
}
export function probeAnyNoteReferenceManifest(bytes:Uint8Array){return boundedManifestMarker(bytes)?probeBoundedNoteReferenceManifest(bytes):probeNoteReferenceManifest(bytes);}
export function verifyAnyNoteReferencePair(manifestBytes:Uint8Array,wavBytes:Uint8Array){return boundedManifestMarker(manifestBytes)?verifyBoundedNoteReferencePair(manifestBytes,wavBytes):verifyNoteReferencePair(manifestBytes,wavBytes);}
export {check as referenceContractCheck,exact as referenceContractExact,same as referenceContractSame,num as referenceContractNumber,
  id as referenceContractId,hash as referenceContractHash,revisionMetadata as referenceRevisionMetadata,rawSourceMetadata as referenceRawSourceMetadata};
