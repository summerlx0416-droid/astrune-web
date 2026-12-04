import type {Composition, Project, Revision} from '../domain/model';
import type {NoteDocument} from './types';
import type {ArrangeCommand, ArrangementPreview, NoteArrangementRecord, NoteArrangementRequest, PreparedArrangement} from './arrangement-types';
import {arrangementAssert as ok, array, canonicalJson, exactKeys, finite, object, stableId, text, unique, arrangementDocumentHash} from './arrangement-common';
import {adaptGameNotes, parseGameArrangementRequest} from './game-adaptation';
import {arrangePianoNotes, parsePianoArrangementRequest} from './piano-arrangement';
import {arrangeGuzhengNotes, parseGuzhengArrangementRequest} from './guzheng-arrangement';

export function parseArrangementRequest(value:unknown):NoteArrangementRequest {
  const r=object(value,'request');if(r.kind==='game')return parseGameArrangementRequest(value);
  if(r.kind==='piano')return parsePianoArrangementRequest(value);
  if(r.kind==='guzheng')return parseGuzhengArrangementRequest(value);
  ok(false,'不支持的音符适配目标');
}
export function arrangementSources(project:Project):Revision[] {
  return project.revisions.filter(r=>r.composition.noteDocument?.stage==='corrected'&&!r.composition.noteArrangement&&r.composition.category!=='game'&&r.composition.category!=='guzheng');
}
function derive(source:NoteDocument,request:NoteArrangementRequest,documentId:string,sourceRevisionId:string):ArrangementPreview {
  const context={documentId,sourceRevisionId};
  return request.kind==='game'?adaptGameNotes(source,request,context):request.kind==='piano'?arrangePianoNotes(source,request,context):arrangeGuzhengNotes(source,request,context);
}
function makeRecord(source:NoteDocument,sourceRevisionId:string,documentId:string,revisionId:string,id:string,request:NoteArrangementRequest,preview:ArrangementPreview):NoteArrangementRecord|null {
  if(!preview.document||preview.conflicts.some(c=>c.severity==='error'))return null;
  return {format:'shengxu-note-arrangement/1',algorithmVersion:'rules-1',id,sourceRevisionId,sourceDocumentId:source.id,
    sourceDocumentHash:arrangementDocumentHash(source),resultRevisionId:revisionId,documentId,resultDocumentHash:arrangementDocumentHash(preview.document),
    request:structuredClone(request),mappings:structuredClone(preview.mappings),changes:structuredClone(preview.changes),conflicts:structuredClone(preview.conflicts),
    ...(preview.gameEvents?{gameEvents:structuredClone(preview.gameEvents)}:{}),...(preview.pianoHands?{pianoHands:structuredClone(preview.pianoHands)}:{}),
    ...(preview.guzhengStrings?{guzhengStrings:structuredClone(preview.guzhengStrings)}:{})};
}
export function prepareNoteArrangement(project:Project,value:unknown):PreparedArrangement {
  const p=object(value,'arrange');exactKeys(p,['sourceRevisionId','documentId','revisionId','branchId','arrangementId','name','request'],[],'arrange');
  for(const key of ['sourceRevisionId','documentId','revisionId','branchId','arrangementId'])stableId(p[key],key);text(p.name,'name');
  const command={...p,request:parseArrangementRequest(p.request)} as unknown as ArrangeCommand;
  const source=arrangementSources(project).find(r=>r.id===command.sourceRevisionId);
  ok(source?.composition.noteDocument,'请选择固定的原曲校订快照，不从游戏或既有改编结果继续生成','SOURCE_UNCONFIRMED');
  ok(command.documentId!==source.composition.noteDocument.id,'候选文档必须使用新ID');
  ok(!project.revisions.some(r=>r.id===command.revisionId),'候选快照ID已存在');ok(!project.branches.some(b=>b.id===command.branchId),'候选分支ID已存在');
  const compositions=[...project.revisions.map(r=>r.composition),...project.branches.map(b=>b.working)];
  ok(!compositions.some(c=>c.noteDocument?.id===command.documentId||c.noteArrangement?.id===command.arrangementId),'候选文档或编配记录ID已存在');
  const preview=derive(source.composition.noteDocument,command.request,command.documentId,source.id);
  return {command:structuredClone(command),preview,record:makeRecord(source.composition.noteDocument,source.id,command.documentId,command.revisionId,command.arrangementId,command.request,preview)};
}
function nullableId(value:unknown,p:string){if(value!==null)stableId(value,p);}
function digest(value:unknown,p:string){ok(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),p+'不是有效摘要');}
function changeState(value:unknown,p:string){const x=object(value,p);exactKeys(x,[],['pitch','startSec','durationSec','voiceId'],p);if('pitch'in x)finite(x.pitch,-128,255,p+'.pitch',true);if('startSec'in x)finite(x.startSec,0,600,p+'.startSec');if('durationSec'in x)finite(x.durationSec,.001,600,p+'.durationSec');if('voiceId'in x)stableId(x.voiceId,p+'.voiceId');}
export function parseNoteArrangementRecord(value:unknown):NoteArrangementRecord {
  const r=object(value,'noteArrangement');exactKeys(r,['format','algorithmVersion','id','sourceRevisionId','sourceDocumentId','sourceDocumentHash','resultRevisionId','documentId','resultDocumentHash','request','mappings','changes','conflicts'],['gameEvents','pianoHands','guzhengStrings'],'noteArrangement');
  ok(r.format==='shengxu-note-arrangement/1'&&r.algorithmVersion==='rules-1','不支持的编配记录版本');
  for(const k of ['id','sourceRevisionId','sourceDocumentId','resultRevisionId','documentId'])stableId(r[k],k);
  digest(r.sourceDocumentHash,'sourceDocumentHash');digest(r.resultDocumentHash,'resultDocumentHash');const request=parseArrangementRequest(r.request);
  if(request.kind==='guzheng')ok(Object.hasOwn(r,'guzhengStrings')&&!Object.hasOwn(r,'gameEvents')&&!Object.hasOwn(r,'pianoHands'),'古筝弦位记录缺失或混用其他目标');
  else ok(!Object.hasOwn(r,'guzhengStrings'),'非古筝编配不能携带古筝弦位记录');
  const mappings=array(r.mappings,'mappings',50000);const ids:string[]=[];
  for(const [i,v] of mappings.entries()){const p=`mappings[${i}]`,x=object(v,p);exactKeys(x,['outputNoteId','sourceNoteIds','role','harmonyId'],[],p);ids.push(stableId(x.outputNoteId,p));const sources=array(x.sourceNoteIds,p+'.sourceNoteIds',32).map(v=>stableId(v,p));unique(sources,p);nullableId(x.harmonyId,p);ok(['melody','bass','accompaniment','game'].includes(String(x.role)),p+'角色无效');}unique(ids,'mappings');
  for(const [i,v] of array(r.changes,'changes',200000).entries()){const p=`changes[${i}]`,x=object(v,p);exactKeys(x,['kind','sourceNoteId','outputNoteId','reason'],['before','after'],p);ok(['transpose','octave','simplify','split','duration','voice','generate','omit','pedal_omitted'].includes(String(x.kind)),p+'动作无效');nullableId(x.sourceNoteId,p);nullableId(x.outputNoteId,p);text(x.reason,p+'.reason',2000);if('before'in x)changeState(x.before,p+'.before');if('after'in x)changeState(x.after,p+'.after');}
  let conflictReferences=0;
  for(const [i,v] of array(r.conflicts,'conflicts',1000).entries()){const p=`conflicts[${i}]`,x=object(v,p);exactKeys(x,['code','severity','noteIds','startSec','endSec','message','suggestions'],[],p);text(x.code,p+'.code');ok(x.severity==='review','有未解决错误的编配不能发布');const refs=array(x.noteIds,p+'.noteIds',50000);conflictReferences+=refs.length;ok(conflictReferences<=200000,'编配诊断引用超出预算','ARRANGEMENT_LIMIT');refs.forEach(v=>stableId(v,p));const start=finite(x.startSec,0,600,p+'.startSec');finite(x.endSec,start,600,p+'.endSec');text(x.message,p+'.message',2000);array(x.suggestions,p+'.suggestions',20).forEach(v=>text(v,p,2000));}
  if('gameEvents'in r)for(const [i,v] of array(r.gameEvents,'gameEvents',50000).entries()){const p=`gameEvents[${i}]`,x=object(v,p);exactKeys(x,['noteId','sourceNoteId','keyId','keyLabel','pitch','startSec','durationSec'],[],p);for(const k of ['noteId','sourceNoteId','keyId'])stableId(x[k],p+'.'+k);text(x.keyLabel,p+'.keyLabel');finite(x.pitch,0,127,p+'.pitch',true);const start=finite(x.startSec,0,600,p+'.startSec'),duration=finite(x.durationSec,.001,600,p+'.durationSec');ok(start+duration<=600+1e-9,p+'结束超出文档上限');}
  if('pianoHands'in r){const x=object(r.pianoHands,'pianoHands');exactKeys(x,['rightVoiceId','leftVoiceId'],[],'pianoHands');stableId(x.rightVoiceId,'rightVoiceId');nullableId(x.leftVoiceId,'leftVoiceId');}
  if('guzhengStrings'in r){const assigned:string[]=[];for(const [i,v] of array(r.guzhengStrings,'guzhengStrings',50000).entries()){
    const p=`guzhengStrings[${i}]`,x=object(v,p);exactKeys(x,['outputNoteId','stringId','stringPosition','openPitch','soundingPitch','hand','technique','pressSemitones','pressStartSec','pressEndSec'],[],p);
    assigned.push(stableId(x.outputNoteId,p+'.outputNoteId'));ok(x.hand==='right'||x.hand==='left',p+'手部无效');
    finite(x.soundingPitch,x.technique==='muted'?-1:0,x.technique==='muted'?128:127,p+'.soundingPitch');finite(x.pressSemitones,0,2,p+'.pressSemitones',true);
    if(x.technique==='muted')ok(x.stringId===null&&x.stringPosition===null&&x.openPitch===null&&x.pressSemitones===0&&x.pressStartSec===null&&x.pressEndSec===null,p+'零力度音不能声明弦位或按弦');
    else {ok(x.technique==='open'||x.technique==='press',p+'技法无效');stableId(x.stringId,p+'.stringId');finite(x.stringPosition,1,64,p+'.stringPosition',true);finite(x.openPitch,0,127,p+'.openPitch',true);
      ok(x.soundingPitch===(x.openPitch as number)+(x.pressSemitones as number),p+'弦位与目标音高不一致');
      if(x.technique==='open')ok(x.pressSemitones===0&&x.pressStartSec===null&&x.pressEndSec===null,p+'开放弦不能声明按弦窗口');
      else {ok(x.hand==='right'&&(x.pressSemitones as number)>0,p+'伴奏不支持按弦');const start=finite(x.pressStartSec,0,600,p+'.pressStartSec');finite(x.pressEndSec,start,620,p+'.pressEndSec');}
    }
  }unique(assigned,'guzhengStrings');const mapped=new Set(ids);ok(assigned.length===ids.length&&assigned.every(id=>mapped.has(id)),'弦位必须完整覆盖输出音符');}
  return structuredClone(value) as NoteArrangementRecord;
}
/** Historical generation record, not a claim that later manual edits passed its checks. */
export function arrangementIsCurrent(composition:Composition):boolean {
  return !!composition.noteArrangement&&!!composition.noteDocument&&arrangementDocumentHash(composition.noteDocument)===composition.noteArrangement.resultDocumentHash;
}
export function verifyNoteArrangementBindings(project:Project):void {
  const compositions=[...project.revisions.map(r=>r.composition),...project.branches.map(b=>b.working)],records=new Map<string,NoteArrangementRecord>(),owners=new Map<string,Composition[]>();
  for(const comp of compositions){if(!Object.hasOwn(comp,'noteArrangement'))continue;const record=parseNoteArrangementRecord(comp.noteArrangement),doc=comp.noteDocument;
    ok(doc?.stage==='arranged'&&doc.id===record.documentId&&doc.parentRevisionId===record.sourceRevisionId,'编配文档与记录身份不一致');ok(comp.category===record.request.kind,'编配目标与分支类别不一致');
    const old=records.get(record.id);if(old)ok(canonicalJson(old)===canonicalJson(record),'同一编配记录出现不同内容');else records.set(record.id,record);
    const group=owners.get(record.id)??[];group.push(comp);owners.set(record.id,group);
  }
  const revisions=new Map(project.revisions.map(r=>[r.id,r])),sources=new Set(arrangementSources(project).map(r=>r.id));
  for(const record of records.values()){
    const source=revisions.get(record.sourceRevisionId),result=revisions.get(record.resultRevisionId);
    ok(source&&sources.has(source.id)&&source.composition.noteDocument,'编配固定来源不存在或不是原曲校订版');const doc=source.composition.noteDocument;
    ok(doc.id===record.sourceDocumentId&&arrangementDocumentHash(doc)===record.sourceDocumentHash,'编配来源内容已变化');
    ok(result&&result.id!==source.id&&result.parentRevisionId===source.id&&result.composition.noteDocument&&result.composition.noteArrangement,'编配固定结果快照缺失');
    ok(canonicalJson(result.composition.noteArrangement)===canonicalJson(record),'编配固定结果记录不一致');
    const preview=derive(doc,record.request,record.documentId,record.sourceRevisionId),expected=makeRecord(doc,source.id,record.documentId,record.resultRevisionId,record.id,record.request,preview);
    ok(expected&&preview.document&&canonicalJson(expected)===canonicalJson(record),'编配记录不能由固定来源及请求复现');
    ok(arrangementDocumentHash(result.composition.noteDocument)===record.resultDocumentHash,'固定编配结果音符已变化');
    for(const comp of owners.get(record.id)!){const current=comp.noteDocument!;ok(current.durationSec===preview.document.durationSec&&current.sourceRawRevisionId===preview.document.sourceRawRevisionId&&canonicalJson(current.source)===canonicalJson(preview.document.source),'后续编辑不能替换编配来源');}
  }
}
