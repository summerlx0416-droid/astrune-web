import {validateProject} from '../domain/validation';
import {renderBoundedNoteAudition,type BoundedNoteAuditionResult} from '../audio/bounded-note-audition';
import {encodeReferencePcm16,type NoteReferenceManifest} from './prepare-note-reference-export';
import {NOTE_REFERENCE_MAX_MANIFEST_BYTES,NOTE_REFERENCE_MAX_WAV_BYTES,NoteReferenceExportError,
  noteReferenceCanonical,noteReferenceRevisionIdentity} from './reference-identity';
import {BOUNDED_REFERENCE_EXPORT_FORMAT,captureBoundedReferenceOptions,boundedReferenceIdentityFromValidatedProject,
  selectFixedBoundedReferenceRequest,type BoundedReferenceExportOptions,type BoundedReferenceRequestIdentity} from './bounded-reference-identity';

export interface BoundedNoteReferenceManifest extends Omit<NoteReferenceManifest,'format'|'request'|'workload'|'pedal'> {
  format:typeof BOUNDED_REFERENCE_EXPORT_FORMAT;
  renderPolicy:BoundedReferenceExportOptions['renderPolicy'];
  request:Omit<BoundedReferenceRequestIdentity,'format'>;
  windows:BoundedNoteAuditionResult['windows'];
  workload:BoundedNoteAuditionResult['workload'];
}
export interface PreparedBoundedNoteReferenceExport {
  bytes:Uint8Array;manifestBytes:Uint8Array;manifest:BoundedNoteReferenceManifest;requestIdentity:BoundedReferenceRequestIdentity;
  actualOutput:{wav:{hash:string;bytes:number};manifest:{hash:string;bytes:number}};
}
function cancel(signal?:AbortSignal):void{if(signal?.aborted)throw new NoteReferenceExportError('CANCELLED','Bounded reference cancelled; no partial result');}
function signalValid(signal?:AbortSignal):void {
  if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))
    throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS','Expected an AbortSignal');
}
async function digest(bytes:Uint8Array,signal?:AbortSignal):Promise<string>{
  cancel(signal);if(!globalThis.crypto?.subtle)throw new NoteReferenceExportError('SHA256_UNAVAILABLE','Web Crypto SHA-256 is required');
  const d=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as BufferSource));cancel(signal);
  return Array.from(d,b=>b.toString(16).padStart(2,'0')).join('');
}
function select(input:unknown,revisionId:string,options:BoundedReferenceExportOptions,signal?:AbortSignal){
  signalValid(signal);cancel(signal);options=captureBoundedReferenceOptions(options);
  const selected=selectFixedBoundedReferenceRequest(validateProject(input),revisionId,options);
  return {...selected,identity:boundedReferenceIdentityFromValidatedProject(selected.validated,revisionId,options)};
}
export async function prepareBoundedNoteReferenceRequestIdentity(input:unknown,revisionId:string,options:BoundedReferenceExportOptions,signal?:AbortSignal):Promise<BoundedReferenceRequestIdentity>{
  return select(input,revisionId,options,signal).identity;
}
/** Full private preparation only. DesktopService owns publication and retention. */
export async function prepareBoundedNoteReferenceExport(input:unknown,revisionId:string,options:BoundedReferenceExportOptions,signal?:AbortSignal):Promise<PreparedBoundedNoteReferenceExport>{
  const {validated,revision,document,startSec,endSec,startFrame,endFrame,identity}=select(input,revisionId,options,signal);
  const rendered=await renderBoundedNoteAudition(document,{startSec,endSec,signal});cancel(signal);
  const bytes=await encodeReferencePcm16(rendered.pcm.interleaved,signal);cancel(signal);
  if(bytes.length>NOTE_REFERENCE_MAX_WAV_BYTES||rendered.pcm.frames!==endFrame-startFrame)throw new NoteReferenceExportError('INVALID_REFERENCE_OUTPUT','Bounded WAV frame/byte envelope differs');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let peakAbsInteger=0,nonZeroSamples=0;
  for(let from=0;from<rendered.pcm.frames;from+=16384){cancel(signal);const end=Math.min(rendered.pcm.frames,from+16384);
    for(let frame=from;frame<end;frame++){const n=view.getInt16(44+frame*4,true);peakAbsInteger=Math.max(peakAbsInteger,Math.abs(n));if(n!==0)nonZeroSamples+=2;}
    await new Promise<void>(resolve=>setTimeout(resolve,0));cancel(signal);
  }
  const wavHash=await digest(bytes,signal),raw=document.sourceRawRevisionId?validated.revisions.find(r=>r.id===document.sourceRawRevisionId)!:null;
  const manifest:BoundedNoteReferenceManifest={
    format:BOUNDED_REFERENCE_EXPORT_FORMAT,renderPolicy:identity.renderPolicy,projectId:validated.id,revision:noteReferenceRevisionIdentity(revision),
    request:{requestHash:identity.requestHash,documentHash:identity.documentHash,timbreVersion:identity.timbreVersion,encoding:identity.encoding,renderPolicy:identity.renderPolicy},
    document:{id:document.id,stage:document.stage,source:structuredClone(document.source),sourceRawRevisionId:document.sourceRawRevisionId,parentRevisionId:document.parentRevisionId,sha256:identity.documentHash},
    rawSource:raw?{revision:noteReferenceRevisionIdentity(raw),document:raw.composition.noteDocument?{id:raw.composition.noteDocument.id,stage:raw.composition.noteDocument.stage,source:structuredClone(raw.composition.noteDocument.source)}:null,
      legacyTranscription:raw.transcription?{sourceAudioAssetId:raw.transcription.sourceAudioAssetId,origin:raw.transcription.origin,noteCount:raw.transcription.notes.length}:null}:null,
    sourceDocument:structuredClone(document),performance:{origin:'document-local-zero',unit:'seconds',scoreQuantizationUsed:false,sourceOffsetAddedToPerformance:false,
      selectedSourceRangeSec:document.source.kind==='transcription'?{start:document.source.rangeStartSec,end:document.source.rangeEndSec}:null,isOriginalScore:false},
    range:rendered.range,timbre:rendered.timbre,windows:rendered.windows,workload:rendered.workload,
    signal:{basis:'rendered-float32',peakAbs:rendered.peakAbs,nonZeroSamples:rendered.nonZeroSamples,silent:rendered.silent,finite:rendered.finite},
    wav:{mime:'audio/wav',encoding:'pcm16',sampleRate:48000,channels:2,stereo:'dual-mono',bitsPerSample:16,frames:rendered.pcm.frames,bytes:bytes.length,sha256:wavHash,dither:false,
      quantization:'clamp[-1,1];Math.round(x*(x<0?32768:32767))',audioOrigin:'requested-document-range-start',
      signal:{basis:'encoded-pcm16',peakAbsInteger,nonZeroSamples,silent:nonZeroSamples===0,samples:rendered.pcm.frames*2}},
  };
  const manifestBytes=new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(manifest),null,2)+'\n');
  if(manifestBytes.length>NOTE_REFERENCE_MAX_MANIFEST_BYTES)throw new NoteReferenceExportError('MANIFEST_BUDGET_EXCEEDED','Bounded provenance exceeds8MiB; not truncated');
  const manifestHash=await digest(manifestBytes,signal);cancel(signal);
  return {bytes,manifestBytes,manifest,requestIdentity:identity,actualOutput:{wav:{hash:wavHash,bytes:bytes.length},manifest:{hash:manifestHash,bytes:manifestBytes.length}}};
}
