import type {Project} from '../domain/model';
import {assert} from '../domain/errors';
import {parseNoteDocument,parseLocalNoteActions} from './notes';
import {parseTranscriptionRecord,TRANSCRIPTION_MIME} from './transcription';
import type {NoteDocument,PerformanceNote,LocalNoteAdoption} from './types';

/** Stable JSON comparison also covers provenance-only changes. */
export const localNoteIdentity=(value:unknown):string=>JSON.stringify(value,(_key,v:unknown)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export interface PreparedLocalNoteComparison {
  baseRevisionId:string;candidateRawRevisionId:string;startSec:number;endSec:number;
  baseDocument:NoteDocument;candidateDocument:NoteDocument;
  eligibleBase:PerformanceNote[];lockedBase:PerformanceNote[];candidateNotes:PerformanceNote[];
}
const contained=(n:PerformanceNote,start:number,end:number)=>n.startSec>=start&&n.startSec<end&&n.startSec+n.durationSec<=end;

function recordedRaw(project:Project,revisionId:string):NoteDocument {
  const revision=project.revisions.find(r=>r.id===revisionId),doc=revision?.composition.noteDocument;
  assert(revision?.kind==='snapshot'&&revision.transcriptionImport&&doc?.stage==='raw'&&doc.source.kind==='transcription',
    '局部重跑必须选择有完整来源记录的原始转录快照','corrupt_package');
  const raw=parseNoteDocument(doc),record=parseTranscriptionRecord(revision.transcriptionImport),s=raw.source;
  assert(s.kind==='transcription'&&raw.sourceRawRevisionId===null&&raw.parentRevisionId===null&&raw.notes.every(n=>n.sourceNoteIds.length===0),
    '原始转录不能含派生音符来源','corrupt_package');
  assert(s.assetId===record.sourceAssetId&&s.sha256===record.sourceSha256&&s.backendId===record.backendId&&
    s.backendVersion===record.backendVersion&&s.weightsSha256===record.weightsSha256&&s.rangeStartSec===record.rangeStartSec&&s.rangeEndSec===record.rangeEndSec,
    '原始转录文档与固定来源记录不一致','corrupt_package');
  const audio=project.assets[record.sourceAssetId],artifact=project.assets[record.artifactAssetId];
  assert(audio?.kind==='audio'&&audio.hash===record.sourceSha256&&record.rangeEndSec<=audio.durationSec+1e-9&&
    artifact?.kind==='score'&&artifact.hash===record.artifactSha256&&artifact.mime===TRANSCRIPTION_MIME,
    '局部重跑的原音或原始结果资产缺失、哈希不一致','corrupt_package');
  return raw;
}

/** No writes, clipping, implicit voice assignment, or model-quality assertions. */
export function prepareLocalNoteComparison(project:Project,baseRevisionId:string,candidateRawRevisionId:string,startSec:number,endSec:number):PreparedLocalNoteComparison {
  const revision=project.revisions.find(r=>r.id===baseRevisionId),input=revision?.composition.noteDocument;
  assert(revision?.kind==='snapshot'&&input?.stage==='corrected'&&input.source.kind==='transcription'&&input.sourceRawRevisionId,
    '请先固定有原始转录来源的校订版本；手动、MIDI和旧转录暂不支持局部采纳','unsupported');
  const base=parseNoteDocument(input),source=base.source;
  assert(source.kind==='transcription','固定版本必须来自转录音频','unsupported');
  const primary=recordedRaw(project,base.sourceRawRevisionId!);
  assert(localNoteIdentity(primary.source)===localNoteIdentity(source)&&primary.durationSec===base.durationSec,
    '固定校订版本改变了主原始来源','corrupt_package');
  assert(Number.isFinite(startSec)&&Number.isFinite(endSec)&&startSec>=0&&endSec>startSec&&endSec<=base.durationSec&&endSec-startSec<=180,
    '局部范围须在文档内、大于0且最多180秒');
  const candidate=recordedRaw(project,candidateRawRevisionId),cs=candidate.source;
  assert(cs.kind==='transcription'&&cs.assetId===source.assetId&&cs.sha256===source.sha256,
    '局部重跑必须使用同一固定原音和哈希','conflict');
  assert(Math.abs(cs.rangeStartSec-(source.rangeStartSec+startSec))<=1e-9&&
    Math.abs(cs.rangeEndSec-(source.rangeStartSec+endSec))<=1e-9,
    '新原始结果的实际源范围与本次局部范围不一致','conflict');
  const rate=project.assets[source.assetId].sampleRate;
  assert(Number.isInteger(rate)&&rate>0,'原音采样率不可核定','corrupt_package');
  // Subtract integer source frames, not two large decimal source seconds.
  // e.g. 44.3-40 can undershoot 4.3 and misclassify a genuine boundary onset.
  const originFrame=Math.round(source.rangeStartSec*rate),startFrame=Math.round(cs.rangeStartSec*rate),endFrame=Math.round(cs.rangeEndSec*rate);
  assert(Math.abs(source.rangeStartSec-originFrame/rate)<=1e-9&&Math.abs(cs.rangeStartSec-startFrame/rate)<=1e-9&&
    Math.abs(cs.rangeEndSec-endFrame/rate)<=1e-9,'源范围没有对齐原音采样帧','corrupt_package');
  const shift=(startFrame-originFrame)/rate,actualEnd=(endFrame-originFrame)/rate;
  assert(startSec===shift&&endSec===actualEnd,'请选择显示的实际采样帧范围再比较','conflict');
  const candidateNotes=candidate.notes.map(n=>({...structuredClone(n),startSec:n.startSec+shift}));
  // No epsilon here: a crossing note cannot become editable through tolerance.
  assert(candidateNotes.every(n=>contained(n,startSec,endSec)),
    '局部原始结果含跨越边界的音符，未裁剪或采纳；请选择完整覆盖的范围','conflict');
  return {baseRevisionId,candidateRawRevisionId,startSec,endSec,baseDocument:base,candidateDocument:candidate,
    eligibleBase:base.notes.filter(n=>contained(n,startSec,endSec)),
    lockedBase:base.notes.filter(n=>!contained(n,startSec,endSec)),candidateNotes};
}

/** Reconstruct the initial result from immutable base/raw and explicit choices.
 * This same function is used by import validation, not just by the command. */
export function buildLocalAdoptedDocument(prepared:PreparedLocalNoteComparison,entry:LocalNoteAdoption,documentId:string):NoteDocument {
  const {baseDocument:base,candidateNotes}=prepared;
  assert(entry.baseRevisionId===prepared.baseRevisionId&&entry.candidateRawRevisionId===prepared.candidateRawRevisionId&&
    entry.startSec===prepared.startSec&&entry.endSec===prepared.endSec,'采纳记录与固定比较范围不一致','corrupt_package');
  assert(documentId!==base.id&&documentId!==prepared.candidateDocument.id,'采纳结果必须使用新文档ID','conflict');
  assert(entry.resultRevisionId!==entry.baseRevisionId&&entry.resultRevisionId!==entry.candidateRawRevisionId&&
    !base.localAdoptions?.some(a=>a.id===entry.id||a.resultRevisionId===entry.resultRevisionId),
    '采纳记录或结果版本ID重复、循环','conflict');
  const actions=parseLocalNoteActions(entry.actions),eligible=new Map(prepared.eligibleBase.map(n=>[n.id,n])),
    originals=new Set(base.notes.map(n=>n.id)),candidates=new Map(candidateNotes.map(n=>[n.id,n])),
    voices=new Set(base.voices.map(v=>v.id)),updates=new Map<string,PerformanceNote|null>(),added:PerformanceNote[]=[];
  for(const action of actions){
    if(action.kind==='add')assert(!originals.has(action.noteId),'新增音符ID不能复用任何原有音符ID','conflict');
    else assert(eligible.has(action.noteId),'范围外或跨边界的音符已锁定，不能删除或替换','conflict');
    if(action.kind==='remove'){updates.set(action.noteId,null);continue;}
    const candidate=candidates.get(action.candidateNoteId);
    assert(candidate&&voices.has(action.voiceId),'候选音符或明确目标声部不存在','conflict');
    const old=action.kind==='replace'?eligible.get(action.noteId):undefined;
    const localSources=[...(old?.localSources??[]),{adoptionId:entry.id,candidateNoteId:action.candidateNoteId}];
    const note:PerformanceNote={...(old??candidate),id:action.noteId,pitch:candidate.pitch,pitchCents:candidate.pitchCents,
      startSec:candidate.startSec,durationSec:candidate.durationSec,velocity:candidate.velocity,voiceId:action.voiceId,
      sourceNoteIds:structuredClone(old?.sourceNoteIds??[]),localSources};
    if(action.kind==='replace')updates.set(action.noteId,note);else added.push(note);
  }
  const result=structuredClone(base);result.id=documentId;result.parentRevisionId=entry.baseRevisionId;delete result.score;
  result.notes=base.notes.flatMap(n=>updates.has(n.id)?(updates.get(n.id)?[updates.get(n.id)!]:[]):[structuredClone(n)]).concat(added);
  result.localAdoptions=[...(base.localAdoptions??[]),structuredClone({...entry,actions})];
  return parseNoteDocument(result);
}

/** Project-level history is mandatory even after adopted notes are edited or removed. */
export function verifyLocalNoteAdoptionBindings(project:Project):void {
  const docs=[...project.revisions.map(r=>r.composition.noteDocument),...project.branches.map(b=>b.working.noteDocument)]
    .filter((d):d is NoteDocument=>!!d);
  const histories=new Map<string,string>(),entries=new Map<string,LocalNoteAdoption>(),entryOutputs=new Map<string,Set<string>>();
  for(const doc of docs){
    const identity=localNoteIdentity(doc.localAdoptions??[]),previous=histories.get(doc.id);
    assert(previous===undefined||previous===identity,'同一文档ID的局部采纳历史被改写或移除','corrupt_package');histories.set(doc.id,identity);
    for(const entry of doc.localAdoptions??[]){
      const existing=entries.get(entry.id);assert(!existing||localNoteIdentity(existing)===localNoteIdentity(entry),'采纳ID关联了不同历史','corrupt_package');
      entries.set(entry.id,entry);
      if(!entryOutputs.has(entry.id))entryOutputs.set(entry.id,new Set(entry.actions.flatMap(a=>a.kind==='remove'?[]:[a.noteId+'/'+a.candidateNoteId])));
    }
    const parent=project.revisions.find(r=>r.id===doc.parentRevisionId)?.composition.noteDocument;
    if(parent?.localAdoptions?.length)assert(doc.localAdoptions&&
      localNoteIdentity(doc.localAdoptions.slice(0,parent.localAdoptions.length))===localNoteIdentity(parent.localAdoptions),
      '派生文档移除了固定父版本的采纳历史','corrupt_package');
    const localEntryIds=new Set(doc.localAdoptions?.map(a=>a.id)??[]);
    for(const note of doc.notes)for(const ref of note.localSources??[]){
      assert(localEntryIds.has(ref.adoptionId)&&entryOutputs.get(ref.adoptionId)?.has(note.id+'/'+ref.candidateNoteId),
        '音符局部来源没有对应的显式采纳动作','corrupt_package');
    }
  }
  for(const entry of entries.values()){
    const revision=project.revisions.find(r=>r.id===entry.resultRevisionId),result=revision?.composition.noteDocument;
    assert(revision?.kind==='snapshot'&&result?.stage==='corrected'&&revision.parentRevisionId===entry.baseRevisionId&&
      result.localAdoptions?.at(-1)?.id===entry.id,'局部采纳缺少固定的初次结果版本','corrupt_package');
    const prepared=prepareLocalNoteComparison(project,entry.baseRevisionId,entry.candidateRawRevisionId,entry.startSec,entry.endSec);
    const rebuilt=buildLocalAdoptedDocument(prepared,entry,result.id);
    assert(localNoteIdentity(result)===localNoteIdentity(rebuilt),'初次采纳结果与原始来源、明确动作或范围外数据不一致','corrupt_package');
  }
  for(const doc of docs)if(doc.localAdoptions?.length){
    const last=doc.localAdoptions.at(-1)!;
    const fixed=project.revisions.find(r=>r.id===last.resultRevisionId)?.composition.noteDocument;
    assert(fixed&&localNoteIdentity(fixed.localAdoptions)===localNoteIdentity(doc.localAdoptions),
      '当前采纳历史没有完整的固定结果凭据','corrupt_package');
    assert(fixed&&doc.sourceRawRevisionId===fixed.sourceRawRevisionId&&doc.parentRevisionId===fixed.parentRevisionId&&
      doc.durationSec===fixed.durationSec&&localNoteIdentity(doc.source)===localNoteIdentity(fixed.source),
      '后续校订不能替换既有采纳的源时钟、主来源或固定父版本','corrupt_package');
    const originalNotes=new Map(fixed.notes.map(n=>[n.id,n]));
    for(const note of doc.notes){
      const original=originalNotes.get(note.id);
      if(original?.localSources)assert(localNoteIdentity(note.localSources)===localNoteIdentity(original.localSources),
        '存活的同ID音符不能移除或改挂已确认的局部来源；新增音符须使用新ID','corrupt_package');
    }
  }
}
