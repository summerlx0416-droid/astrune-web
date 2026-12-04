import {parseNoteDocument} from './notes';
import {sha256Utf8} from '../domain/command-digest';
import type {NoteDocument} from './types';
import type {ArrangementContext, DerivedPerformance} from './arrangement-types';

export class ArrangementError extends Error {constructor(public readonly code:string,message:string){super(message);this.name='ArrangementError';}}
export function arrangementAssert(condition:unknown,message:string,code='INVALID_ARRANGEMENT'):asserts condition {if(!condition)throw new ArrangementError(code,message);}
export function object(value:unknown,path:string):Record<string,unknown>{arrangementAssert(!!value&&typeof value==='object'&&!Array.isArray(value),path+'必须是对象');return value as Record<string,unknown>;}
export function exactKeys(value:Record<string,unknown>,required:string[],optional:string[],path:string){for(const k of required)arrangementAssert(Object.hasOwn(value,k),path+'.'+k+'缺失');for(const k of Object.keys(value))arrangementAssert(required.includes(k)||optional.includes(k),path+'.'+k+'不是支持的字段');}
export function finite(value:unknown,min:number,max:number,path:string,integer=false):number{arrangementAssert(typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max&&(!integer||Number.isInteger(value)),path+'超出支持范围');return value;}
export function text(value:unknown,path:string,max=200):string{arrangementAssert(typeof value==='string'&&value.trim().length>0&&value.length<=max,path+'必须填写有效文字');return value;}
export function stableId(value:unknown,path:string):string{const s=text(value,path,100);arrangementAssert(/^[A-Za-z0-9-]+$/.test(s),path+'不是稳定ID');return s;}
export function array(value:unknown,path:string,max:number,min=0):unknown[]{arrangementAssert(Array.isArray(value)&&value.length>=min&&value.length<=max,path+'数量超出范围');return value;}
export function unique(values:readonly string[],path:string){arrangementAssert(new Set(values).size===values.length,path+'不能重复');}
export function canonicalJson(value:unknown):string{return JSON.stringify(value,(_key,v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v);}
export function arrangementDocumentHash(input:unknown):string {const doc=parseNoteDocument(input);delete doc.score;return sha256Utf8(canonicalJson(doc));}
export function generatedNoteId(sourceDocumentId:string,...parts:(string|number)[]):string {return 'arr-'+sha256Utf8(canonicalJson([sourceDocumentId,...parts])).slice(0,40);}

/** Local-adoption ledgers remain on the immutable parent. Per-output mappings
 * point to that parent's note IDs, including its qualified local provenance. */
export function derivedNoteDocument(input:unknown,performance:DerivedPerformance,context:ArrangementContext):NoteDocument {
  const source=parseNoteDocument(input);arrangementAssert(source.stage!=='raw','请先确认并校订原始音符','SOURCE_UNCONFIRMED');
  stableId(context.documentId,'documentId');stableId(context.sourceRevisionId,'sourceRevisionId');
  const document:NoteDocument={...source,id:context.documentId,stage:'arranged',parentRevisionId:context.sourceRevisionId,
    notes:performance.notes.map(note=>{const copy=structuredClone(note);delete copy.localSources;return copy;}),
    voices:structuredClone(performance.voices),pedal:structuredClone(performance.pedal)};
  delete document.score;delete document.localAdoptions;
  return parseNoteDocument(document);
}
