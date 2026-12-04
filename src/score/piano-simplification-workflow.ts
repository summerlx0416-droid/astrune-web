import type {Composition,Project,Revision} from '../domain/model';
import type {NoteDocument} from './types';
import type {PianoSimplificationCommand,PianoSimplificationPreview,PianoSimplificationRecord,PreparedPianoSimplification} from './piano-simplification-types';
import {parseNoteDocument} from './notes';import {sha256Utf8} from '../domain/command-digest';
import {arrangementAssert as ok,object,exactKeys,array,stableId,text,finite,unique,canonicalJson,arrangementDocumentHash} from './arrangement-common';
import {parsePianoSimplificationRequest,previewPianoSimplification} from './piano-simplification';

/** Full document identity includes the independent score: a preview cannot overwrite
 * a newly quantized score while keeping the same performance-note hash. */
export function pianoSimplificationDocumentHash(input:NoteDocument):string{return sha256Utf8(canonicalJson(parseNoteDocument(input)));}
function originalGenerated(project:Project,composition:Composition):NoteDocument {
  const record=composition.noteArrangement,doc=composition.noteDocument;
  ok(composition.category==='piano'&&record?.request.kind==='piano'&&doc?.stage==='arranged'&&record.pianoHands?.leftVoiceId,'请先生成含明确左手的钢琴候选');
  ok(doc.id===record.documentId,'当前钢琴文档身份与原编配记录不符');
  const original=project.revisions.find(r=>r.id===record.resultRevisionId)?.composition.noteDocument;
  ok(original&&original.id===doc.id&&arrangementDocumentHash(original)===record.resultDocumentHash,'原生成快照缺失或已变化，不能判断哪些音符经过手改');
  return original;
}
function makeRecord(composition:Composition,command:PianoSimplificationCommand,preview:PianoSimplificationPreview):PianoSimplificationRecord|null {
  if(!preview.changed||!preview.removed.length)return null;
  return {format:'shengxu-piano-local-simplification/1',algorithmVersion:'preserve-edits-1',id:command.simplificationId,
    arrangementId:composition.noteArrangement!.id,documentId:composition.noteDocument!.id,
    sourceRevisionId:command.sourceRevisionId,resultRevisionId:command.resultRevisionId,
    sourceDocumentHash:pianoSimplificationDocumentHash(composition.noteDocument!),resultDocumentHash:pianoSimplificationDocumentHash(preview.document),
    request:structuredClone(command.request),removed:structuredClone(preview.removed),protectedSummary:structuredClone(preview.protectedSummary),
    beforeConflicts:structuredClone(preview.beforeConflicts),afterConflicts:structuredClone(preview.afterConflicts),reviewRequired:true};
}
export function preparePianoSimplification(project:Project,value:unknown):PreparedPianoSimplification {
  const p=object(value,'pianoSimplification');exactKeys(p,['expectedDocumentHash','sourceRevisionId','resultRevisionId','simplificationId','name','request'],[],'pianoSimplification');
  ok(typeof p.expectedDocumentHash==='string'&&/^[a-f0-9]{64}$/.test(p.expectedDocumentHash),'当前文档摘要无效');
  for(const key of ['sourceRevisionId','resultRevisionId','simplificationId'])stableId(p[key],key);text(p.name,'name',180);
  ok(p.sourceRevisionId!==p.resultRevisionId,'前后快照必须使用不同ID');
  const composition=project.branches.find(b=>b.id===project.activeBranchId)?.working;ok(composition?.noteDocument,'当前分支没有音符文档');
  ok(pianoSimplificationDocumentHash(composition.noteDocument)===p.expectedDocumentHash,'文档已变化，请重新预览','CONFLICT');
  ok((composition.pianoSimplifications?.length??0)<64,'最多保留64次局部简化，请另建明确来源','PIANO_SIMPLIFICATION_LIMIT');
  ok(!project.revisions.some(r=>r.id===p.sourceRevisionId||r.id===p.resultRevisionId),'简化快照ID已经使用');
  const all=[...project.revisions.map(r=>r.composition),...project.branches.map(b=>b.working)];
  ok(!all.some(c=>c.pianoSimplifications?.some(r=>r.id===p.simplificationId)),'简化记录ID已经使用');
  const command={...p,request:parsePianoSimplificationRequest(p.request)} as unknown as PianoSimplificationCommand;
  const generated=originalGenerated(project,composition),preview=previewPianoSimplification(composition,generated,command.request);
  return {command:structuredClone(command),preview,record:makeRecord(composition,command,preview)};
}
function digest(value:unknown,path:string){ok(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),path+'摘要无效');}
function conflicts(value:unknown,path:string){let count=0;for(const item of array(value,path,513)){const c=object(item,path);exactKeys(c,['code','severity','noteIds','startSec','endSec','message','suggestions'],[],path);text(c.code,path+'.code');ok(c.code!=='PIANO_ANALYSIS_LIMIT','超过分析预算的结果不能保存为完整局部简化记录');ok(c.severity==='error'||c.severity==='review',path+'严重度无效');const ids=array(c.noteIds,path+'.noteIds',50000);count+=ids.length;ok(count<=200000,'诊断引用超限');ids.forEach(id=>stableId(id,path));const start=finite(c.startSec,0,600,path);finite(c.endSec,start,600,path);text(c.message,path+'.message',2000);array(c.suggestions,path,20).forEach(s=>text(s,path,2000));}}
export function parsePianoSimplificationRecords(value:unknown):PianoSimplificationRecord[] {
  const records=array(value,'pianoSimplifications',64,1),ids:string[]=[];
  for(const item of records){const r=object(item,'pianoSimplificationRecord');exactKeys(r,['format','algorithmVersion','id','arrangementId','documentId','sourceRevisionId','resultRevisionId','sourceDocumentHash','resultDocumentHash','request','removed','protectedSummary','beforeConflicts','afterConflicts','reviewRequired'],[],'pianoSimplificationRecord');
    ok(r.format==='shengxu-piano-local-simplification/1'&&r.algorithmVersion==='preserve-edits-1'&&r.reviewRequired===true,'局部简化版本或复核标记无效');
    for(const key of ['id','arrangementId','documentId','sourceRevisionId','resultRevisionId'])stableId(r[key],key);ids.push(r.id as string);
    digest(r.sourceDocumentHash,'sourceDocumentHash');digest(r.resultDocumentHash,'resultDocumentHash');parsePianoSimplificationRequest(r.request);
    const removedIds:string[]=[];for(const value of array(r.removed,'removed',50000,1)){const removed=object(value,'removed');exactKeys(removed,['noteId','role','harmonyId','reason'],[],'removed');removedIds.push(stableId(removed.noteId,'removed.noteId'));stableId(removed.harmonyId,'harmonyId');ok(removed.role==='bass'||removed.role==='accompaniment','只能删明确左手低音或伴奏');text(removed.reason,'removed.reason',2000);}unique(removedIds,'removed');
    const summary=object(r.protectedSummary,'protectedSummary'),keys=['right','other-voice','outside','cross-boundary','explicit','modified-or-added','kept-bass'];exactKeys(summary,keys,[],'protectedSummary');let protectedCount=0;for(const key of keys)protectedCount+=finite(summary[key],0,50000,'protectedSummary.'+key,true);ok(protectedCount+removedIds.length<=50000,'保护与删除总数超出音符上限');conflicts(r.beforeConflicts,'beforeConflicts');conflicts(r.afterConflicts,'afterConflicts');
  }unique(ids,'pianoSimplifications');return structuredClone(value) as PianoSimplificationRecord[];
}
export function pianoSimplificationIsCurrent(composition:Composition):boolean {
  const record=composition.pianoSimplifications?.at(-1);return !!record&&!!composition.noteDocument&&pianoSimplificationDocumentHash(composition.noteDocument)===record.resultDocumentHash;
}
export function verifyPianoSimplificationBindings(project:Project):void {
  const compositions=[...project.revisions.map(r=>r.composition),...project.branches.map(b=>b.working)],uniqueRecords=new Map<string,PianoSimplificationRecord>();
  const revisions=new Map(project.revisions.map(r=>[r.id,r]));
  for(const composition of compositions){if(!Object.hasOwn(composition,'pianoSimplifications'))continue;
    const records=parsePianoSimplificationRecords(composition.pianoSimplifications);
    for(const [index,record]of records.entries()){
      ok(composition.category==='piano'&&composition.noteArrangement?.id===record.arrangementId&&composition.noteDocument?.id===record.documentId,'局部简化记录不属于当前钢琴文档');
      const previous=uniqueRecords.get(record.id);if(previous)ok(canonicalJson(previous)===canonicalJson(record),'同一简化ID存在不同记录');else uniqueRecords.set(record.id,record);
      const source=revisions.get(record.sourceRevisionId),result=revisions.get(record.resultRevisionId);
      ok(source&&result&&source.id!==result.id&&source.kind==='snapshot'&&result.kind==='snapshot'&&source.branchId===result.branchId&&result.parentRevisionId===source.id,'局部简化前后固定快照缺失或关系不符');
      ok(canonicalJson(source.composition.pianoSimplifications??[])===canonicalJson(records.slice(0,index))&&canonicalJson(result.composition.pianoSimplifications)===canonicalJson(records.slice(0,index+1)),'局部简化历史前缀不一致');
    }
  }
  for(const record of uniqueRecords.values()){
    const source=revisions.get(record.sourceRevisionId)!,result=revisions.get(record.resultRevisionId)!,before=source.composition,after=result.composition;
    ok(before.noteArrangement?.id===record.arrangementId&&before.noteDocument?.id===record.documentId&&after.noteDocument?.id===record.documentId,'固定简化文档身份不一致');
    ok(pianoSimplificationDocumentHash(before.noteDocument)===record.sourceDocumentHash&&pianoSimplificationDocumentHash(after.noteDocument)===record.resultDocumentHash,'固定简化前后文档内容已变化');
    const preview=previewPianoSimplification(before,originalGenerated(project,before),record.request),expected=makeRecord(before,{expectedDocumentHash:record.sourceDocumentHash,sourceRevisionId:record.sourceRevisionId,resultRevisionId:record.resultRevisionId,simplificationId:record.id,name:'Fixed record verification',request:record.request},preview);
    ok(expected&&canonicalJson(expected)===canonicalJson(record),'局部简化记录无法由固定输入重现');
    const expectedComposition={...structuredClone(before),noteDocument:preview.document,pianoSimplifications:[...(before.pianoSimplifications??[]),record]};
    ok(canonicalJson(after)===canonicalJson(expectedComposition),'固定简化结果改动了删除清单以外的内容');
  }
}
export function pianoSimplificationExportTrace(project:Project,revision:Revision){
  const records=revision.composition.pianoSimplifications;if(!records)return undefined;
  return {format:'shengxu-piano-simplification-trace/1' as const,records:structuredClone(records),current:pianoSimplificationIsCurrent(revision.composition),reviewRequired:true as const,
    sources:records.map(record=>({revisionId:record.sourceRevisionId,document:structuredClone(project.revisions.find(r=>r.id===record.sourceRevisionId)!.composition.noteDocument!)}))};
}
