import {t,m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {uid,working,type Project,type Revision} from '../domain/model';
import {sourceFrameAt} from '../audio/coordinates';
import {localNoteIdentity} from '../score/local-adoption';
import {recordedFocusMode,type TranscriptionFocusMode} from '../score/transcription';
import {compareLocalNotes,type LocalNoteComparison as ComparisonResult} from '../score/local-comparison';
import type {LocalNoteAction,NoteDocument,PerformanceNote} from '../score/types';
import type {WorkbenchController} from './controller';

interface FixedBase {
  projectId:string;branchId:string;revisionId:string;documentId:string;
  revisionIdentity:string;compositionIdentity:string;
}
interface LocalRange {startSec:number;endSec:number;sourceStartSec:number;sourceEndSec:number}
interface ComparisonBinding {
  result:ComparisonResult;generation:number;candidateIdentity:string;nonce:string;
}
interface BaseChoice {kind:''|'remove'|'replace';candidateNoteId:string;voiceId:string}
interface AddChoice {enabled:boolean;voiceId:string;noteId:string}
const PAGE_SIZE=50;
const emptyChoice=():BaseChoice=>({kind:'',candidateNoteId:'',voiceId:''});
const errorText=(error:unknown)=>error instanceof Error?error.message:String(error);
const seconds=(value:number)=>value.toFixed(6);
const contained=(note:PerformanceNote,start:number,end:number)=>note.startSec>=start&&note.startSec<end&&note.startSec+note.durationSec<=end;
function pitch(note:PerformanceNote) {
  const names=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
  return `${names[note.pitch%12]}${Math.floor(note.pitch/12)-1}${note.pitchCents?` ${note.pitchCents>0?'+':''}${note.pitchCents} cent`:''}`;
}
function unsupported(project:Project):string {
  const doc=working(project).noteDocument;
  if(!doc)return '请先从有来源记录的音频转录创建校订分支。';
  if(doc.stage!=='corrected'||doc.source.kind!=='transcription'||!doc.sourceRawRevisionId)
    return '局部采纳目前需要来自音频转录的校订文档；只读原始结果、手动、MIDI 与旧版转录暂不支持。';
  const raw=project.revisions.find(revision=>revision.id===doc.sourceRawRevisionId);
  if(raw?.kind!=='snapshot'||!raw.transcriptionImport||raw.composition.noteDocument?.stage!=='raw')
    return '缺少这份校订文档对应的原始转录记录，不能固定局部采纳来源。';
  const asset=project.assets[doc.source.assetId];
  if(asset?.kind!=='audio'||asset.hash!==doc.source.sha256)return '固定原音频缺失或哈希不一致。';
  return '';
}
function fixedRevision(project:Project,base:FixedBase):Revision {
  if(project.id!==base.projectId||project.activeBranchId!==base.branchId)throw Error('工程或分支已变化，请重新保存固定基准。');
  const revision=project.revisions.find(item=>item.id===base.revisionId);
  if(revision?.kind!=='snapshot'||revision.branchId!==base.branchId||localNoteIdentity(revision)!==base.revisionIdentity)
    throw Error('固定基准内容或来源已变化，请重新保存固定基准。');
  if(localNoteIdentity(working(project))!==base.compositionIdentity)
    throw Error('当前草稿与固定基准已不同；请重新保存基准，再选择范围与比较。');
  const issue=unsupported(project);if(issue)throw Error(issue);
  return revision;
}
function actualRange(project:Project,base:FixedBase,startText:string,endText:string):LocalRange {
  const doc=fixedRevision(project,base).composition.noteDocument!;
  if(doc.source.kind!=='transcription')throw Error('固定基准没有音频转录来源。');
  if(!startText.trim()||!endText.trim())throw Error('请明确填写文档内的局部开始和结束秒数。');
  const start=Number(startText),end=Number(endText);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>doc.durationSec||end-start>180)
    throw Error('局部范围须在固定文档内，大于0且最多180秒。');
  const source=doc.source,asset=project.assets[source.assetId];
  if(asset?.kind!=='audio'||asset.hash!==source.sha256)throw Error('固定原音频不再可用。');
  // Add the source offset once, then derive document time from integer frame
  // differences; subtracting rounded source seconds can introduce boundary drift.
  const baseStartFrame=Math.round(source.rangeStartSec*asset.sampleRate);
  const sourceStartFrame=sourceFrameAt(source.rangeStartSec+start,asset.sampleRate,'start');
  const sourceEndFrame=sourceFrameAt(source.rangeStartSec+end,asset.sampleRate,'end');
  const sourceStartSec=sourceStartFrame/asset.sampleRate,sourceEndSec=sourceEndFrame/asset.sampleRate;
  const startSec=(sourceStartFrame-baseStartFrame)/asset.sampleRate,endSec=(sourceEndFrame-baseStartFrame)/asset.sampleRate;
  if(startSec<0||endSec>doc.durationSec||endSec<=startSec||endSec-startSec>180||sourceEndSec>asset.durationSec)
    throw Error('按采样帧确定的范围超出固定文档，请稍微缩小选区。');
  return {startSec,endSec,sourceStartSec,sourceEndSec};
}
function NoteTable({title,notes,resetKey,decision}:{title:string;notes:readonly PerformanceNote[];resetKey:string;decision?:(note:PerformanceNote,index:number)=>ReactNode}) {
  useLocale();
  const [page,setPage]=useState(0);
  useEffect(()=>setPage(0),[resetKey]);
  const pages=Math.max(1,Math.ceil(notes.length/PAGE_SIZE)),current=Math.min(page,pages-1),offset=current*PAGE_SIZE;
  return <div style={{width:'100%',marginTop:16}}>
    <h4>{t("{value0} · {value1}  个",{value0:title,value1:notes.length})}</h4>
    {!notes.length?<p className="hint">{t("此组没有音符。")}</p>:<>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left'}}>
        <caption style={{textAlign:'left',padding:'8px 0'}}>{t("时间为秒；本表显示第 {value0}—{value1}  个，全部 {value2}  个均可翻页查看。",{value0:offset+1,value1:Math.min(offset+PAGE_SIZE,notes.length),value2:notes.length})}</caption>
        <thead><tr><th scope="col">{t("音符 / 原值")}</th><th scope="col">{t("音高")}</th><th scope="col">{t("开始 / 结束")}</th><th scope="col">{t("力度 / 声部")}</th>{decision&&<th scope="col">{t("明确选择")}</th>}</tr></thead>
        <tbody>{notes.slice(offset,offset+PAGE_SIZE).map((note,index)=><tr key={note.id} data-note-id={note.id} style={{borderBottom:'1px solid currentColor',verticalAlign:'top'}}>
          <th scope="row" style={{padding:'8px 12px 8px 0',fontWeight:500}}>#{offset+index+1}<details><summary>{t("查看原值与来源")}</summary><pre style={{maxWidth:320,overflow:'auto',whiteSpace:'pre-wrap'}}>{JSON.stringify(note,null,2)}</pre></details></th>
          <td style={{padding:'8px 12px'}}>{pitch(note)}</td><td style={{padding:'8px 12px',fontVariantNumeric:'tabular-nums'}}>{seconds(note.startSec)} / {seconds(note.startSec+note.durationSec)}</td>
          <td style={{padding:'8px 12px'}}>{note.velocity.toFixed(3)} / {note.voiceId}</td>{decision&&<td style={{padding:'8px 0 8px 12px'}}>{decision(note,offset+index)}</td>}
        </tr>)}</tbody>
      </table></div>
      {pages>1&&<nav className="nr-actions" aria-label={t("{value0}分页",{value0:title})}><button disabled={current===0} onClick={()=>setPage(current-1)}>{t("上一页")}</button><span>{t("第 {value0} / {value1}  页",{value0:current+1,value1:pages})}</span><button disabled={current===pages-1} onClick={()=>setPage(current+1)}>{t("下一页")}</button></nav>}
    </>}
  </div>;
}

export function LocalNoteComparison({project,controller,disabled,onBusyChange}:{project:Project;controller:WorkbenchController;disabled:boolean;onBusyChange:(busy:boolean)=>void}) {
  useLocale();
  const localCapable=controller.desktop||controller.localBrowser;
  const [base,setBase]=useState<FixedBase|null>(null),[start,setStart]=useState('0'),[end,setEnd]=useState('');
  const [candidateId,setCandidateId]=useState(''),[comparison,setComparison]=useState<ComparisonBinding|null>(null);
  const [choices,setChoices]=useState<Record<string,BaseChoice>>({}),[additions,setAdditions]=useState<Record<string,AddChoice>>({});
  const [name,setName]=useState(''),[message,setMessage]=useState(''),[localBusy,setLocalBusy]=useState(false);
  const [rerunJobId,setRerunJobId]=useState(''),[suggestionPage,setSuggestionPage]=useState(0);
  const [legacyFocus,setLegacyFocus]=useState<TranscriptionFocusMode|''>('');
  const mounted=useRef(true),operation=useRef(0);
  const pendingSubmit=useRef<{identity:string;adoptionId:string;resultRevisionId:string;documentId:string}|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;operation.current++;onBusyChange(false);};},[onBusyChange]);
  useEffect(()=>{
    operation.current++;setBase(null);setComparison(null);setCandidateId('');setChoices({});setAdditions({});
    setStart('0');setEnd('');setName('');setMessage('');setRerunJobId('');setLocalBusy(false);pendingSubmit.current=null;onBusyChange(false);
  },[project.id,project.activeBranchId,onBusyChange]);
  const issue=unsupported(project),doc=working(project).noteDocument;
  let baseIssue='',rangeIssue='',range:LocalRange|null=null,baseDoc:NoteDocument|null=null;
  if(base)try{baseDoc=fixedRevision(project,base).composition.noteDocument!;}catch(error){baseIssue=errorText(error);}
  const baseRecord=baseDoc && project.revisions.find(r=>r.id===baseDoc?.sourceRawRevisionId)?.transcriptionImport;
  const inheritedFocus=recordedFocusMode(baseRecord??undefined);
  const chooseLegacyFocus=controller.localBrowser && !!baseDoc && !inheritedFocus;
  if(base&&!baseIssue)try{range=actualRange(project,base,start,end);}catch(error){rangeIssue=errorText(error);}
  const rawCandidates=project.revisions.filter(revision=>revision.kind==='snapshot'&&revision.transcriptionImport&&
    revision.composition.noteDocument?.stage==='raw'&&revision.composition.noteDocument.source.kind==='transcription');
  const selectedRaw=rawCandidates.find(revision=>revision.id===candidateId),selectedRawDoc=selectedRaw?.composition.noteDocument;
  const activeSession=controller.state.noteTranscription?.binding.projectId===project.id?controller.state.noteTranscription:null;
  const activeJob=!!activeSession&&!['completed','failed','cancelled','interrupted'].includes(activeSession.job.status);
  const backendReady=controller.state.noteBackend?.state==='ready';
  const blocked=disabled||localBusy;
  let staleIssue='';
  if(comparison){
    if(!base||baseIssue)staleIssue=baseIssue||'请重新保存固定基准。';
    else if(project.version!==comparison.generation)staleIssue='比较后工程版本已变化，请重新比较并逐项选择。';
    else if(!selectedRaw||localNoteIdentity(selectedRaw)!==comparison.candidateIdentity)staleIssue='所选原始快照已变化，请重新比较。';
    else if(!range||range.startSec!==comparison.result.startSec||range.endSec!==comparison.result.endSec)staleIssue='局部范围已变化，请重新比较。';
  }
  const result=comparison?.result;
  const candidateIndex=useMemo(()=>new Map<string,number>(result?.candidateNotes.map((note,index):[string,number]=>[note.id,index+1])??[]),[result]);
  const suggestions=useMemo(()=>{
    const byBase=new Map<string,ComparisonResult['suggestedPairs']>();
    for(const pair of result?.suggestedPairs??[]){const list=byBase.get(pair.baseNoteId)??[];list.push(pair);byBase.set(pair.baseNoteId,list);}
    return byBase;
  },[result]);
  function liveProject():Project {
    const current=controller.state.project;
    if(!current||current.id!==project.id||current.activeBranchId!==project.activeBranchId)throw Error('工程或分支已变化，请重新操作。');
    return current;
  }
  function liveComparison():{current:Project;base:FixedBase;binding:ComparisonBinding} {
    const current=liveProject();
    if(!base||!comparison)throw Error('请先保存固定基准并比较候选。');
    fixedRevision(current,base);
    if(current.version!==comparison.generation)throw Error('比较后工程版本已变化，请重新比较并逐项选择。');
    const raw=current.revisions.find(revision=>revision.id===comparison.result.candidateRawRevisionId);
    if(!raw||localNoteIdentity(raw)!==comparison.candidateIdentity)throw Error('候选原始快照已变化，请重新比较。');
    const actual=actualRange(current,base,start,end);
    if(actual.startSec!==comparison.result.startSec||actual.endSec!==comparison.result.endSec||candidateId!==raw.id)
      throw Error('范围或候选已变化，请重新比较。');
    return {current,base,binding:comparison};
  }
  function clearChoices(){setChoices({});setAdditions({});pendingSubmit.current=null;}
  function invalidate(){setComparison(null);clearChoices();setMessage('');setSuggestionPage(0);}
  function begin(){const token=++operation.current;setLocalBusy(true);onBusyChange(true);setMessage('');return token;}
  function finish(token:number){if(mounted.current&&operation.current===token){setLocalBusy(false);onBusyChange(false);}}
  function currentOperation(token:number){return mounted.current&&operation.current===token;}
  async function saveBase(){
    const token=begin();
    try{
      const current=liveProject(),problem=unsupported(current);if(problem)throw Error(problem);
      const projectId=current.id,branchId=current.activeBranchId,compositionIdentity=localNoteIdentity(working(current));
      const id=await controller.run('revision.snapshot',{name:'局部校订固定基准'});
      if(!currentOperation(token))return;
      if(typeof id!=='string')throw Error(controller.state.error||'固定基准未保存，请查看工程状态。');
      const after=liveProject(),revision=after.revisions.find(item=>item.id===id);
      if(after.id!==projectId||after.activeBranchId!==branchId||revision?.kind!=='snapshot'||revision.branchId!==branchId||
        localNoteIdentity(revision.composition)!==compositionIdentity||localNoteIdentity(working(after))!==compositionIdentity)
        throw Error('保存期间工程、分支或完整草稿已变化；快照保留，请重新固定。');
      const document=revision.composition.noteDocument;if(!document)throw Error('固定快照没有音符文档。');
      setBase({projectId,branchId,revisionId:id,documentId:document.id,revisionIdentity:localNoteIdentity(revision),compositionIdentity});
      setComparison(null);setCandidateId('');clearChoices();setStart('0');setEnd('');setName('');setRerunJobId('');setLegacyFocus('');
      setMessage('基准已固定。请填写文档内的局部范围，再明确提交同源转录。');
    }catch(error){if(currentOperation(token))setMessage(errorText(error));}finally{finish(token);}
  }
  async function rerun(){
    const token=begin();
    try{
      const current=liveProject();if(!base)throw Error('请先保存固定基准。');
      const fixed=fixedRevision(current,base).composition.noteDocument!,actual=actualRange(current,base,start,end);
      if(fixed.source.kind!=='transcription')throw Error('固定基准没有原音来源。');
      invalidate();setCandidateId('');
      const mode=inheritedFocus || legacyFocus || undefined;
      if(controller.localBrowser && !mode)throw Error(t('旧工程未记录预处理方式，请选择本次重跑模式。'));
      const submitted=await controller.startNoteTranscription(fixed.source.assetId,actual.sourceStartSec,actual.sourceEndSec,mode);
      if(!currentOperation(token))return;
      fixedRevision(liveProject(),base);
      if(!submitted)throw Error(controller.state.error||'局部转录未提交。');
      if(submitted.binding.projectId!==base.projectId||submitted.binding.branchId!==base.branchId||
        submitted.binding.assetId!==fixed.source.assetId||submitted.binding.assetSha256!==fixed.source.sha256||
        submitted.binding.rangeStartSec!==actual.sourceStartSec||submitted.binding.rangeEndSec!==actual.sourceEndSec)
        throw Error('收到的任务与本次固定原音或实际范围不一致，未选择任何候选。');
      setRerunJobId(submitted.job.job_id);setMessage('局部任务已提交。原始结果保存后，请自行选择候选并点击比较；不会自动采纳。');
    }catch(error){if(currentOperation(token))setMessage(errorText(error));}finally{finish(token);}
  }
  async function refreshRaw(){
    const token=begin();
    try{await controller.refreshNoteTranscription();if(!currentOperation(token))return;liveProject();setMessage('已刷新当前转录任务。请选择已保存的原始快照，再比较。');}
    catch(error){if(currentOperation(token))setMessage(errorText(error));}finally{finish(token);}
  }
  function compare(){
    try{
      const current=liveProject();if(!base)throw Error('请先保存固定基准。');
      const actual=actualRange(current,base,start,end),candidate=current.revisions.find(revision=>revision.id===candidateId);
      if(!candidate)throw Error('请明确选择一个已保存的候选原始快照。');
      const compared=compareLocalNotes(current,base.revisionId,candidate.id,actual.startSec,actual.endSec);
      if(controller.state.project?.id!==current.id||controller.state.project.activeBranchId!==current.activeBranchId||controller.state.project.version!==current.version)
        throw Error('比较期间工程已变化，请重新比较。');
      setComparison({result:compared,generation:current.version,candidateIdentity:localNoteIdentity(candidate),nonce:uid()});
      clearChoices();setSuggestionPage(0);setMessage(compared.matchingStatus==='too_dense'?
        '新旧音符完整保留；邻近搜索过密而未完成，已撤回全部建议。可缩小范围或手动逐项比较，当前没有选择任何动作。':
        '新旧音符与邻近建议已列出；所有动作仍为空，请逐项选择。建议不是正确答案。');
    }catch(error){setComparison(null);clearChoices();setMessage(errorText(error));}
  }
  function maySelect(){try{if(blocked)return false;liveComparison();return true;}catch(error){setMessage(errorText(error));return false;}}
  function changeChoice(noteId:string,update:(old:BaseChoice)=>BaseChoice){
    if(!maySelect())return;pendingSubmit.current=null;
    setChoices(values=>({...values,[noteId]:update(values[noteId]??emptyChoice())}));
  }
  function changeReplacementCandidate(noteId:string,value:string,badInput:boolean){
    if(!maySelect()||!result)return;pendingSubmit.current=null;
    const clear=()=>setChoices(values=>({...values,[noteId]:{...(values[noteId]??emptyChoice()),candidateNoteId:'',voiceId:''}}));
    const reject=(problem:string)=>{clear();setMessage(problem);};
    if(!value.trim()&&!badInput){clear();setMessage('');return;}
    const index=Number(value),candidate=result.candidateNotes[index-1];
    if(badInput||!/^\d+$/.test(value)||!Number.isSafeInteger(index)||index<1||index>result.candidateNotes.length||!candidate){
      reject(result.candidateNotes.length?`请输入候选表中的整数序号，范围为 1—${result.candidateNotes.length}；原替换选择已清除。`:'当前没有候选音符；原替换选择已清除。');return;
    }
    if(!contained(candidate,result.startSec,result.endSec)){reject('该候选跨越选区边界，不能替换；原替换选择已清除。');return;}
    if(candidateUse.has(candidate.id)&&candidateUse.get(candidate.id)!==noteId){reject('该候选已用于其他替换或新增，不能再次使用；原替换选择已清除。');return;}
    setChoices(values=>{const old=values[noteId]??emptyChoice();return {...values,[noteId]:{...old,candidateNoteId:candidate.id,voiceId:old.candidateNoteId===candidate.id?old.voiceId:''}};});
    setMessage('');
  }
  function changeAdd(noteId:string,enabled:boolean){
    if(!maySelect()||!result)return;pendingSubmit.current=null;
    const old=additions[noteId];let id=old?.noteId??'';
    if(enabled&&!id){const used=new Set([...result.baseDocument.notes.map(note=>note.id),...Object.values(additions).map(value=>value.noteId)]);
      for(let attempt=0;attempt<16;attempt++){const next=uid();if(!used.has(next)){id=next;break;}}
      if(!id){setMessage('无法生成独立音符ID，请重新比较。');return;}}
    setAdditions(values=>({...values,[noteId]:{enabled,noteId:id,voiceId:old?.voiceId??''}}));
  }
  function actionsFor(data:ComparisonResult):LocalNoteAction[] {
    const actions:LocalNoteAction[]=[],usedCandidates=new Set<string>(),voices=new Set(data.baseDocument.voices.map(voice=>voice.id));
    for(const note of data.eligibleBase){const choice=choices[note.id];if(!choice?.kind)continue;
      if(choice.kind==='remove'){actions.push({kind:'remove',noteId:note.id});continue;}
      const candidate=data.candidateNotes.find(candidate=>candidate.id===choice.candidateNoteId);
      if(!candidate||!voices.has(choice.voiceId))
        throw Error('每项替换都须明确选择候选音符与原有目标声部。');
      if(!contained(candidate,data.startSec,data.endSec))throw Error('跨越选区边界的候选不能替换原音符。');
      if(usedCandidates.has(choice.candidateNoteId))throw Error('同一候选只能用于一次替换或新增。');
      usedCandidates.add(choice.candidateNoteId);actions.push({kind:'replace',noteId:note.id,candidateNoteId:choice.candidateNoteId,voiceId:choice.voiceId});
    }
    const baseIds=new Set(data.baseDocument.notes.map(note=>note.id)),newIds=new Set<string>();
    for(const note of data.candidateNotes){const addition=additions[note.id];if(!addition?.enabled)continue;
      if(!contained(note,data.startSec,data.endSec))throw Error('跨越选区边界的候选不能新增。');
      if(!voices.has(addition.voiceId))throw Error('每项新增都须明确选择原有目标声部。');
      if(!addition.noteId||baseIds.has(addition.noteId)||newIds.has(addition.noteId))throw Error('新增音符必须使用独立的新ID。');
      if(usedCandidates.has(note.id))throw Error('同一候选只能用于一次替换或新增。');
      usedCandidates.add(note.id);newIds.add(addition.noteId);actions.push({kind:'add',noteId:addition.noteId,candidateNoteId:note.id,voiceId:addition.voiceId});
    }
    if(!actions.length)throw Error('尚未选择任何动作；不会自动采纳建议。');
    if(actions.length>1000)throw Error('一次最多明确选择1000项动作，请缩小本次范围。');
    return actions;
  }
  const actionCount=result?result.eligibleBase.filter(note=>!!choices[note.id]?.kind).length+
    result.candidateNotes.filter(note=>additions[note.id]?.enabled).length:0;
  let actionIssue='';
  if(result)try{actionsFor(result);}catch(error){actionIssue=errorText(error);}
  const candidateUse=new Map<string,string>();
  for(const [id,choice] of Object.entries(choices))if(choice.kind==='replace'&&choice.candidateNoteId)candidateUse.set(choice.candidateNoteId,id);
  for(const [id,addition] of Object.entries(additions))if(addition.enabled)candidateUse.set(id,'add');
  async function adopt(){
    const token=begin();
    try{
      const {current,base:fixed,binding}=liveComparison(),actions=actionsFor(binding.result);
      if(!name.trim())throw Error('请为独立候选填写名称。');
      const intent=localNoteIdentity({projectId:current.id,branchId:current.activeBranchId,generation:current.version,
        baseRevisionId:fixed.revisionId,candidateRawRevisionId:binding.result.candidateRawRevisionId,
        startSec:binding.result.startSec,endSec:binding.result.endSec,actions,name:name.trim()});
      if(!pendingSubmit.current||pendingSubmit.current.identity!==intent)pendingSubmit.current={identity:intent,adoptionId:uid(),resultRevisionId:uid(),documentId:uid()};
      const ids=pendingSubmit.current;
      const reply=await controller.run('notes.adoptLocal',{adoptionId:ids.adoptionId,baseRevisionId:fixed.revisionId,
        candidateRawRevisionId:binding.result.candidateRawRevisionId,resultRevisionId:ids.resultRevisionId,documentId:ids.documentId,
        startSec:binding.result.startSec,endSec:binding.result.endSec,actions,name:name.trim()});
      if(!currentOperation(token))return;
      if(reply===undefined)throw Error(controller.state.error||'候选未确认保存，请查看工程状态后重新比较。');
      if(!reply||typeof reply!=='object'||!('branchId' in reply)||typeof reply.branchId!=='string'||
        !('revisionId' in reply)||reply.revisionId!==ids.resultRevisionId||!('documentId' in reply)||reply.documentId!==ids.documentId||
        !('scoreInvalidated' in reply)||typeof reply.scoreInvalidated!=='boolean')throw Error('返回的候选身份无法核对，请查看固定版本记录。');
      const after=controller.state.project;
      if(!after||after.id!==fixed.projectId||after.activeBranchId!==reply.branchId||
        !after.branches.some(branch=>branch.id===reply.branchId&&branch.working.noteDocument?.id===ids.documentId)||
        !after.revisions.some(revision=>revision.id===ids.resultRevisionId&&revision.composition.noteDocument?.id===ids.documentId))
        throw Error('操作返回后工程已变化，请在版本列表核对原固定结果。');
      setBase(null);setComparison(null);clearChoices();setMessage('已创建独立候选与固定结果。原分支和原始快照保留，新谱面需重新生成。');
    }catch(error){if(currentOperation(token))setMessage(errorText(error));}finally{finish(token);}
  }
  const suggestionPages=Math.max(1,Math.ceil((result?.suggestedPairs.length??0)/PAGE_SIZE));
  const currentSuggestionPage=Math.min(suggestionPage,suggestionPages-1);
  const selectionDisabled=blocked||!!staleIssue;
  return <section aria-label={t("局部重跑比较与明确采纳")} style={{marginTop:24,borderTop:'1px solid currentColor',paddingTop:16}}>
    <h3>{t("局部重跑后，逐项创建独立候选")}</h3>
    <p className="hint">{t("先固定当前校订版本，再从同一原音重跑局部片段。新旧音符由你逐项比较；邻近建议不代表正确音，默认不选择任何改动。")}</p>
    {doc?.localAdoptions?.length?<p className="hint">{t("当前文档保留 {value0}  次明确局部采纳的来源记录。",{value0:doc.localAdoptions.length})}</p>:null}
    {issue&&<p className="hint">{m(issue)}</p>}
    <div className="nr-actions"><button disabled={blocked||!!issue} onClick={()=>void saveBase()}>{t("1. 保存当前局部校订基准")}</button></div>
    {base&&<>
      <details><summary>{t("查看固定基准与来源")}</summary><p>{t("工程 {value0}  · 分支 {value1}",{value0:base.projectId,value1:base.branchId})}</p><p>{t("固定版本 {value0}  · 文档 {value1}",{value0:base.revisionId,value1:base.documentId})}</p>{baseDoc?.source.kind==='transcription'&&<p>{t("原音范围 {value0}—{value1}  秒",{value0:seconds(baseDoc.source.rangeStartSec),value1:seconds(baseDoc.source.rangeEndSec)})}</p>}</details>
      {baseIssue&&<p role="alert" className="nr-error">{m(baseIssue)}</p>}
      <fieldset disabled={blocked||!!baseIssue} className="config-fields"><legend>{t("2. 明确选择文档内的局部范围")}</legend>
        <label className="field">{t("文档开始 / 秒")}<input aria-label={t("局部文档开始秒")} type="number" min="0" max={baseDoc?.durationSec} step="any" value={start} onChange={event=>{setStart(event.target.value);setCandidateId('');invalidate();}}/></label>
        <label className="field">{t("文档结束 / 秒")}<input aria-label={t("局部文档结束秒")} type="number" min="0" max={baseDoc?.durationSec} step="any" value={end} onChange={event=>{setEnd(event.target.value);setCandidateId('');invalidate();}}/></label>
        {chooseLegacyFocus && <label className="field">{t('旧工程未记录预处理方式，请选择本次重跑模式。')}
          <select value={legacyFocus} onChange={e=>setLegacyFocus(e.target.value as TranscriptionFocusMode|'')}>
            <option value="">{t('选择处理方式')}</option><option value="full">{t('完整混音')}</option><option value="vocal-focus">{t('人声聚焦')}</option>
          </select></label>}
        <button disabled={!localCapable||!backendReady||!!rangeIssue||!range||activeJob||(chooseLegacyFocus&&!legacyFocus)} onClick={()=>void rerun()}>{controller.localBrowser?t("在本机重跑所选局部片段"):t("按此范围提交同源局部转录")}</button>
      </fieldset>
      {range&&<p className="hint">{t("实际文档范围 [{value0}, {value1}) 秒；对应原音 {value2}—{value3}  秒，原音偏移只加一次。比较与采纳使用同一采样范围。",{value0:seconds(range.startSec),value1:seconds(range.endSec),value2:seconds(range.sourceStartSec),value3:seconds(range.sourceEndSec)})}</p>}
      {rangeIssue&&!baseIssue&&<p className="hint">{m(rangeIssue)}</p>}
      {!localCapable&&<p className="hint">{t("请先打开有效的本机工程，再重跑局部片段。")}</p>}
      {rerunJobId&&<div role="status"><p>{controller.localBrowser?t("本次局部片段在本机计算，可在上方取消或重试。完成后仍需手动选择候选，不会自动采纳。"):t("已提交本次局部任务，可在上方任务区刷新、取消或明确重试。完成后仍需手动选择候选。")}</p><details><summary>{t("任务标识")}</summary>{rerunJobId}</details></div>}
      <div className="config-fields"><label className="field">{t("3. 选择已保存的候选原始转录")}<select aria-label={t("局部候选原始快照")} disabled={blocked||!!baseIssue} value={candidateId} onChange={event=>{setCandidateId(event.target.value);invalidate();}}><option value="">{t("请选择，不会自动使用最新结果")}</option>{rawCandidates.map(revision=>{
        const source=revision.composition.noteDocument!.source;
        return <option key={revision.id} value={revision.id}>{revision.name}{source.kind==='transcription'?t(" · 原音 {value0}—{value1}秒",{value0:source.rangeStartSec,value1:source.rangeEndSec}):''}</option>;
      })}</select></label><button disabled={blocked||activeJob||!!baseIssue||!!rangeIssue||!range||!candidateId} onClick={compare}>{t("比较固定基准与所选原始结果")}</button>{controller.desktop&&<button disabled={blocked} onClick={()=>void refreshRaw()}>{t("刷新当前转录结果")}</button>}</div>
      {!rawCandidates.length&&<p className="hint">{t("当前工程没有带完整来源记录的原始转录快照。")}</p>}
      {selectedRawDoc&&!result&&<details><summary>{t("查看所选候选原始窗口内的全部音符")}</summary><p className="hint">{t("此处为候选自己的窗口内秒数，尚未比较或采纳。跨界结果会明确拒绝，不裁剪成可用音符。")}</p><NoteTable title={t("候选原始音符（窗口内秒）")} notes={selectedRawDoc.notes} resetKey={candidateId}/></details>}
    </>}
    {message&&<p role="status">{m(message)}</p>}
    {comparison&&result&&<>
      <h4>{t("4. 逐项选择动作与目标声部")}</h4>
      {staleIssue&&<p role="alert" className="nr-error">{t("{value0}  当前表格保留供查看，不能据此提交。",{value0:m(staleIssue)})}</p>}
      <p className="hint">{t("旧音符只有完整落在半开选区内才可删除或替换；范围外与跨界音符保留原字段和顺序。候选时间已由比较器平移到基准文档秒数，界面不再叠加偏移。")}</p>
      <p className="hint">{t("创建候选会使新文档的独立谱面失效，旧固定谱面保留。踏板原样保留，改音可能改变选区外延音或尾音；这里不保证范围外声音完全相同。")}</p>
      {result.warnings.map((warning,index)=><p className="hint" key={index}>{m(warning)}</p>)}
      <NoteTable title={t("范围内可选旧音符")} notes={result.eligibleBase} resetKey={comparison.nonce} decision={(note,index)=>{
        const choice=choices[note.id]??emptyChoice(),pairs=suggestions.get(note.id)??[];
        return <div><label>{t("旧音符 #{number} 的动作",{number:index+1})}<select aria-label={t("旧音符 {value0} 动作",{value0:index+1})} disabled={selectionDisabled} value={choice.kind} onChange={event=>{const value=event.target.value;changeChoice(note.id,()=>({kind:value==='remove'||value==='replace'?value:'',candidateNoteId:'',voiceId:''}));}}><option value="">{t("保留，不提交动作")}</option><option value="remove">{t("明确删除")}</option><option value="replace">{t("明确替换")}</option></select></label>
          {pairs.length>0&&<p className="hint">{t("{value0}{value1}  个邻近备选，均未自动选择。",{value0:pairs.some(pair=>pair.ambiguous)?t("存在歧义 · "):'',value1:pairs.length})}</p>}
          {choice.kind==='replace'&&<><label>{t("替换候选序号")}<input type="number" min={1} max={result.candidateNotes.length} step={1} aria-label={t("旧音符 {value0} 替换候选序号",{value0:index+1})} disabled={selectionDisabled} value={candidateIndex.get(choice.candidateNoteId)??''} placeholder={t("按下方候选表的 # 填写")} onChange={event=>{const input=event.currentTarget;changeReplacementCandidate(note.id,input.value,input.validity.badInput);}}/></label>
            <label>{t("目标原声部")}<select aria-label={t("旧音符 {value0} 目标声部",{value0:index+1})} disabled={selectionDisabled} value={choice.voiceId} onChange={event=>{const voiceId=event.target.value;changeChoice(note.id,old=>({...old,voiceId}));}}><option value="">{t("请明确选择原有声部")}</option>{result.baseDocument.voices.map(voice=><option key={voice.id} value={voice.id}>{voice.name}</option>)}</select></label></>}
        </div>;
      }}/>
      <NoteTable title={t("锁定旧音符（只读）")} notes={result.lockedBase} resetKey={comparison.nonce} decision={note=>{
        const crosses=note.startSec<result.endSec&&note.startSec+note.durationSec>result.startSec;
        return <span>{crosses?t("跨越选区边界，禁止删除或替换"):t("在选区外，保持原样")}</span>;
      }}/>
      <NoteTable title={t("全部候选音符（基准文档秒）")} notes={result.candidateNotes} resetKey={comparison.nonce} decision={(note,index)=>{
        const addition=additions[note.id],used=candidateUse.get(note.id),replaced=!!used&&used!=='add',inside=contained(note,result.startSec,result.endSec);
        return <div><label><input type="checkbox" aria-label={t("新增候选音符 {value0}",{value0:index+1})} disabled={selectionDisabled||replaced||!inside} checked={addition?.enabled??false} onChange={event=>changeAdd(note.id,event.target.checked)}/>{t("明确新增此音符")}</label>
          {!inside&&<p className="hint">{t("候选跨越选区边界，只读保留，不裁剪或采纳。")}</p>}
          {replaced&&<p className="hint">{t("此候选已用于替换，不能再次新增。")}</p>}
          {addition?.enabled&&<label>{t("目标原声部")}<select aria-label={t("新增候选 {value0} 目标声部",{value0:index+1})} disabled={selectionDisabled} value={addition.voiceId} onChange={event=>{if(!maySelect())return;pendingSubmit.current=null;const voiceId=event.target.value;setAdditions(values=>{const current=values[note.id];return current?.enabled?{...values,[note.id]:{...current,voiceId}}:values;});}}><option value="">{t("请明确选择原有声部")}</option>{result.baseDocument.voices.map(voice=><option key={voice.id} value={voice.id}>{voice.name}</option>)}</select></label>}
        </div>;
      }}/>
      <details style={{marginTop:16}}><summary>{t("查看全部邻近建议与歧义（{value0}  条，非自动采纳）",{value0:result.suggestedPairs.length})}</summary>
        <p className="hint">{t("{value0}  起点窗口 ±{value1}  秒，音高窗口 ±{value2}  cent；仍须明确选择目标声部。",{value0:result.matchingStatus==='complete'?t("邻近窗口搜索已完成；不等于音符质量通过。"):t("邻近搜索过密，未完成，已撤回全部建议；原音符表仍完整，可缩小范围或手动选择。"),value1:result.matchingLimits.onsetWindowSec,value2:result.matchingLimits.pitchWindowCents})}</p>
        {!!result.suggestedPairs.length&&<><div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left'}}><thead><tr><th>{t("原音符")}</th><th>{t("候选")}</th><th>{t("起点差 / 秒")}</th><th>{t("时长差 / 秒")}</th><th>{t("音高差 / cent")}</th><th>{t("歧义")}</th></tr></thead><tbody>{result.suggestedPairs.slice(currentSuggestionPage*PAGE_SIZE,(currentSuggestionPage+1)*PAGE_SIZE).map(pair=><tr key={`${pair.baseNoteId}:${pair.candidateNoteId}`}><td>{result.eligibleBase.findIndex(note=>note.id===pair.baseNoteId)+1}</td><td>{candidateIndex.get(pair.candidateNoteId)}</td><td>{seconds(pair.onsetDeltaSec)}</td><td>{seconds(pair.durationDeltaSec)}</td><td>{pair.pitchDeltaCents}</td><td>{pair.ambiguous?t("有多个可能，需手动判断"):t("邻近备选，仍未选择")}</td></tr>)}</tbody></table></div>{suggestionPages>1&&<nav className="nr-actions" aria-label={t("局部建议分页")}><button disabled={currentSuggestionPage===0} onClick={()=>setSuggestionPage(currentSuggestionPage-1)}>{t("上一页建议")}</button><span>{t("第 {value0} / {value1}  页，共 {value2}  条",{value0:currentSuggestionPage+1,value1:suggestionPages,value2:result.suggestedPairs.length})}</span><button disabled={currentSuggestionPage===suggestionPages-1} onClick={()=>setSuggestionPage(currentSuggestionPage+1)}>{t("下一页建议")}</button></nav>}</>}
      </details>
      <div className="config-fields"><label className="field">{t("独立候选名称")}<input aria-label={t("局部采纳候选名称")} maxLength={120} disabled={selectionDisabled} value={name} onChange={event=>{setName(event.target.value);pendingSubmit.current=null;}}/></label><button className="primary" disabled={selectionDisabled||activeJob||!!actionIssue||!name.trim()} onClick={()=>void adopt()}>{t("按所选 {value0}  项创建独立候选",{value0:actionCount})}</button><button disabled={selectionDisabled} onClick={clearChoices}>{t("清空全部动作")}</button></div>
      {actionIssue&&<p className="hint">{m(actionIssue)}</p>}
      <p className="hint">{t("原分支、兄弟分支和原始结果不覆盖；提交前若工程版本变化，必须重新比较与选择。")}</p>
    </>}
  </section>;
}
