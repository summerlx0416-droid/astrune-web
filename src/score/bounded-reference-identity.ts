import type {Project} from '../domain/model';
import {BOUNDED_NOTE_AUDITION_POLICY} from '../audio/bounded-note-audition';
import {NOTE_AUDITION_TIMBRE} from '../audio/note-audition';
import {sha256Bytes} from '../domain/command-digest';
import {NoteReferenceExportError, noteReferenceCanonicalBytes, noteReferenceRevisionIdentity,
  selectFixedNoteReferenceRequest, assertNoteReferenceOptions, type NoteReferenceExportOptions, type NoteReferenceRevisionIdentity} from './reference-identity';

export const BOUNDED_REFERENCE_EXPORT_FORMAT='shengxu-fixed-note-reference-wav/2' as const;
export const BOUNDED_REFERENCE_REQUEST_FORMAT='shengxu-note-reference-request/2' as const;
export const BOUNDED_REFERENCE_RETENTION_FORMAT='shengxu-note-reference-retention/2' as const;
export const BOUNDED_REFERENCE_RENDER_POLICY=BOUNDED_NOTE_AUDITION_POLICY;
export const BOUNDED_REFERENCE_REQUIRED_FEATURE='note_reference_bounded_windows_v1' as const;
export interface BoundedReferenceExportOptions extends NoteReferenceExportOptions {renderPolicy:typeof BOUNDED_REFERENCE_RENDER_POLICY}
export interface BoundedReferenceRequestIdentity {
  format:typeof BOUNDED_REFERENCE_REQUEST_FORMAT;requestHash:string;documentHash:string;
  timbreVersion:typeof NOTE_AUDITION_TIMBRE;encoding:'pcm16';renderPolicy:typeof BOUNDED_REFERENCE_RENDER_POLICY;
}
export function assertBoundedReferenceOptions(value:BoundedReferenceExportOptions):void {
  captureBoundedReferenceOptions(value);
}
/** Capture data descriptors once; accessors cannot bind different ranges. */
export function captureBoundedReferenceOptions(value:BoundedReferenceExportOptions):BoundedReferenceExportOptions {
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).sort().join(',')!=='encoding,endSec,renderPolicy,startSec,timbreVersion') {
    throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS','An explicit supported bounded render policy and the fixed reference options are required');
  }
  const descriptors=Object.getOwnPropertyDescriptors(value);
  if(Object.keys(descriptors).sort().join(',')!=='encoding,endSec,renderPolicy,startSec,timbreVersion'||
    Object.values(descriptors).some(d=>!Object.hasOwn(d,'value')||!d.enumerable))
    throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS','Bounded options require own enumerable data properties');
  const captured={startSec:descriptors.startSec.value,endSec:descriptors.endSec.value,timbreVersion:descriptors.timbreVersion.value,
    encoding:descriptors.encoding.value,renderPolicy:descriptors.renderPolicy.value} as BoundedReferenceExportOptions;
  if(captured.renderPolicy!==BOUNDED_REFERENCE_RENDER_POLICY)throw new NoteReferenceExportError('INVALID_REFERENCE_OPTIONS','Unsupported bounded policy');
  // The original selector validates the unchanged four legacy fields/range.
  assertNoteReferenceOptions(legacyBoundedReferenceOptions(captured));return captured;
}
export function legacyBoundedReferenceOptions(value:BoundedReferenceExportOptions):NoteReferenceExportOptions {
  return {startSec:value.startSec,endSec:value.endSec,timbreVersion:value.timbreVersion,encoding:value.encoding};
}
export function selectFixedBoundedReferenceRequest(project:Project,revisionId:string,options:BoundedReferenceExportOptions) {
  const captured=captureBoundedReferenceOptions(options);
  return selectFixedNoteReferenceRequest(project,revisionId,legacyBoundedReferenceOptions(captured));
}
export function boundedReferenceRequestPayload(projectId:string,revision:NoteReferenceRevisionIdentity,documentHash:string,options:BoundedReferenceExportOptions) {
  options=captureBoundedReferenceOptions(options);
  return {format:BOUNDED_REFERENCE_REQUEST_FORMAT,projectId,revision,documentHash,startSec:options.startSec,endSec:options.endSec,
    timbreVersion:options.timbreVersion,encoding:options.encoding,renderPolicy:options.renderPolicy};
}
/** Nonrecursive, synchronous identity for already validated Project bindings. */
export function boundedReferenceIdentityFromValidatedProject(project:Project,revisionId:string,options:BoundedReferenceExportOptions):BoundedReferenceRequestIdentity {
  options=captureBoundedReferenceOptions(options);
  const fixed=selectFixedBoundedReferenceRequest(project,revisionId,options);
  const documentHash=sha256Bytes(noteReferenceCanonicalBytes(fixed.document));
  const requestHash=sha256Bytes(noteReferenceCanonicalBytes(boundedReferenceRequestPayload(project.id,noteReferenceRevisionIdentity(fixed.revision),documentHash,options)));
  return {format:BOUNDED_REFERENCE_REQUEST_FORMAT,requestHash,documentHash,timbreVersion:options.timbreVersion,encoding:options.encoding,renderPolicy:options.renderPolicy};
}
