import {t,m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {TaskSpaceSummary} from "./TaskSpaceSummary";
import {uid,working,timelineEnd,type Project} from '../domain/model';
import type {WorkbenchController} from './controller';
import type {NoteDocument} from '../score/types';
import type {NoteEdit} from '../score/notes';
import {NoteRoll} from './NoteRoll';
import {VoiceManager} from './VoiceManager';
import {NoteSelectionPanel} from './NoteSelectionPanel';
import {ArrangementPanel} from './ArrangementPanel';
import {PianoSimplificationPanel} from './PianoSimplificationPanel';
import type {PianoSimplificationCommand} from '../score/piano-simplification-types';
import type {ArrangeCommand} from '../score/arrangement-types';
import {sourceFrameAt} from '../audio/coordinates';
import type {MusicXmlOptions} from '../score/musicxml';
import type {NoteAuditionMode} from './note-audition-player';
import {LocalNoteComparison} from './LocalNoteComparison';
import {TranscriptionLoading} from './TranscriptionLoading';


type PianoStaffRoles={rightVoiceId:string;leftVoiceId:string|null};
type NotationDraft={
  owner:string;title:string;clefs:Record<string,string>;layout:'voices'|'piano';
  rightVoiceId:string;leftVoiceId:string|null|undefined;roleSource:string|null;
};
const emptyNotationDraft=(owner:string):NotationDraft=>({owner,title:'',clefs:{},layout:'voices',rightVoiceId:'',leftVoiceId:undefined,roleSource:null});
function notationVoiceIssue(document:NoteDocument):string {
  const ids=document.voices.map(v=>v.id),known=new Set(ids);
  if(!ids.length)return '当前文档没有声部，请先确认声部';
  if(known.size!==ids.length)return '当前文档的声部标识重复，请先修正，不能合并或忽略重复声部';
  if(document.notes.some(n=>!known.has(n.voiceId))||document.pedal.some(p=>!known.has(p.voiceId)))
    return '部分音符或踏板指向不存在的声部，请先修正声部归属';
  return '';
}
function pianoStaffIssue(document:NoteDocument,right:string,left:string|null|undefined):string {
  const issue=notationVoiceIssue(document);if(issue)return issue;
  const voices=document.voices;
  if(voices.length>2)return '当前有'+voices.length+'个声部；钢琴双谱表须由一至两个明确声部完整覆盖，请先显式调整声部，不会忽略多余声部';
  if(!right)return '请明确选择右手声部';
  if(!voices.some(v=>v.id===right))return '原右手声部已不存在，请重新选择右手';
  if(left===undefined)return '请明确选择左手声部，或明确选择空左手';
  if(left===null)return voices.length===1&&voices[0].id===right?'':'空左手只适用于仅有一个右手声部的文档；当前其余声部不能省略';
  if(left===right)return '左右手不能使用同一个声部';
  if(!voices.some(v=>v.id===left))return '原左手声部已不存在，请重新选择左手';
  const missing=voices.filter(v=>v.id!==right&&v.id!==left);
  return missing.length?'仍有声部未映射：'+missing.map(v=>v.name).join('、'):'';
}
function notationDraftIssue(document:NoteDocument|undefined,draft:NotationDraft):string {
  if(!document)return '请先创建或校订音符文档';
  const voiceIssue=notationVoiceIssue(document);if(voiceIssue)return voiceIssue;
  if(!document.tempoMap.length)return '请先明确确认速度';
  if(!document.timeSignatures.length)return '请先明确确认拍号';
  if(!document.score)return '请先生成独立量化谱面';
  if(!draft.title.trim()||draft.title.length>1000)return '请填写1—1000字的本次谱面标题';
  if(document.voices.some(v=>!['G:2','F:4','C:3','C:4'].includes(draft.clefs[v.id])))return '请为当前每个声部明确选择有效谱号';
  return draft.layout==='piano'?pianoStaffIssue(document,draft.rightVoiceId,draft.leftVoiceId):'';
}

export type NotesWorkspaceView='all'|'transcribe'|'edit'|'listen'|'export'|'none';
/** Visit tools on demand, retaining their unsubmitted fields between visits. */
function WorkspacePane({active,children}:{active:boolean;children:ReactNode}) {
  const [visited,setVisited]=useState(active);
  if(active&&!visited)setVisited(true);
  return active||visited?<div hidden={!active}>{children}</div>:null;
}

export function NotesWorkspace({project,controller,position,showArrangements=true,view='all',active=true,onBusyChange}:{project:Project;controller:WorkbenchController;position:number;showArrangements?:boolean;view?:NotesWorkspaceView;active?:boolean;onBusyChange?:(busy:boolean)=>void}) {
  const locale=useLocale();
  const say=(zh:string,en:string,es:string)=>locale==='zh'?zh:locale==='en'?en:es;
  const localBrowser=controller.localBrowser,localCapable=controller.desktop||localBrowser;
  const comp=working(project),doc=comp.noteDocument;
  const [selection,setSelection]=useState<string|null>(null);
  const [duration,setDuration]=useState(String(Math.max(1,timelineEnd(comp)||30)));
  const [bpm,setBpm]=useState('');
  const [meter,setMeter]=useState('4/4');
  const [rawId,setRawId]=useState('');
  const [noteRawId,setNoteRawId]=useState('');
  const [audioId,setAudioId]=useState('');
  const [rangeStart,setRangeStart]=useState('0');
  const [rangeEnd,setRangeEnd]=useState('');
  const [vocalFocus,setVocalFocus]=useState(true);
  const [message,setMessage]=useState('');
  const [localBusy,setBusy]=useState(false);
  const [cancelling,setCancelling]=useState(false);
  const [transcriptionPending,setTranscriptionPending]=useState<{projectId:string;startedAt:number;previousToken?:string}|null>(null);
  const transcriptionSubmitRef=useRef<{projectId:string;startedAt:number;cancelled:boolean}|null>(null);
  const [dismissedCompletion,setDismissedCompletion]=useState<string|null>(null);
  const busy=localBusy||controller.state.saveStatus==='saving';
  const notationLibrary=controller.state.desktopStatus,notationVersion=project.version;
  const notationOwner=JSON.stringify([notationLibrary?.root,notationLibrary?.library_id,project.id,project.activeBranchId,doc?.id]);
  const [notationState,setNotationState]=useState<NotationDraft>(()=>emptyNotationDraft(notationOwner));
  // Reject an old owner's draft during render, before the reset effect can run.
  const notationDraft=notationState.owner===notationOwner?notationState:emptyNotationDraft(notationOwner);
  const notationDraftRef=useRef(notationDraft),notationOwnerRef=useRef(notationOwner),notationSubmitRef=useRef(false);
  notationDraftRef.current=notationDraft;notationOwnerRef.current=notationOwner;
  const [notationSubmitting,setNotationSubmitting]=useState(false);
  useEffect(()=>{onBusyChange?.(localBusy||notationSubmitting||cancelling);return()=>onBusyChange?.(false);},[localBusy,notationSubmitting,cancelling,onBusyChange]);
  const notationTitle=notationDraft.title,clefs=notationDraft.clefs;
  function updateNotation(update:(draft:NotationDraft)=>NotationDraft) {
    if(notationOwnerRef.current!==notationOwner||notationSubmitRef.current)return;
    const previous=notationDraftRef.current.owner===notationOwner?notationDraftRef.current:emptyNotationDraft(notationOwner);
    const next=update(previous);notationDraftRef.current=next;setNotationState(next);
  }
  const [referenceStart,setReferenceStart]=useState('0');
  const [referenceEnd,setReferenceEnd]=useState('');
  const [referenceBounded,setReferenceBounded]=useState(false);
  const raw=project.revisions.filter(r=>r.kind==='transcription');
  const noteRaw=project.revisions.filter(r=>r.kind==='snapshot'&&r.composition.noteDocument?.stage==='raw'&&
    (r.composition.noteDocument.source.kind==='midi'&&r.midiImport||r.composition.noteDocument.source.kind==='transcription'&&r.transcriptionImport));
  const rawIdentity=noteRaw.map(r=>r.id).join(',');
  const selectedRaw=noteRaw.find(r=>r.id===noteRawId),selectedSource=selectedRaw?.composition.noteDocument?.source;
  const audioAssets=Object.values(project.assets).filter(a=>a.kind==='audio'),audio=audioAssets.find(a=>a.id===audioId);
  const maxTranscribeSec=localBrowser?600:180;
  let actualRange:{startSec:number;endSec:number}|null=null;
  if(audio&&rangeStart.trim()&&rangeEnd.trim())try{const start=Number(rangeStart),end=Number(rangeEnd);if(end>start&&start>=0&&end<=audio.durationSec){const startSec=sourceFrameAt(start,audio.sampleRate,'start')/audio.sampleRate,endSec=sourceFrameAt(end,audio.sampleRate,'end')/audio.sampleRate;if(endSec>startSec&&endSec<=audio.durationSec+1e-9&&endSec-startSec<=maxTranscribeSec)actualRange={startSec,endSec};}}catch{/* Invalid input stays editable; submission performs the same strict check. */}
  const backend=controller.state.noteBackend;
  const session=controller.state.noteTranscription?.binding.projectId===project.id?controller.state.noteTranscription:null;
  const history=controller.state.noteTranscriptionHistory?.projectId===project.id?controller.state.noteTranscriptionHistory:null;
  const activeJob=!!session&&!['completed','failed','cancelled','interrupted'].includes(session.job.status);
  const localProgress=typeof session?.job.progress==='number'&&Number.isFinite(session.job.progress)?Math.max(0,Math.min(1,session.job.progress)):undefined;
  const observedTranscriptionStart=useMemo(()=>Date.now(),[session?.token]);
  const pendingHere=transcriptionPending?.projectId===project.id?transcriptionPending:null;
  const completionToken=session?.job.status==='completed'&&session.acceptedRawRevisionId?session.token:null;
  const showLocalComplete=localBrowser&&!!completionToken&&dismissedCompletion!==completionToken&&(!pendingHere||session?.token!==pendingHere.previousToken);
  const showLocalLoading=localBrowser&&!!(activeJob||pendingHere&&(!session||session.token===pendingHere.previousToken));
  const localStages:Record<string,string>={preparing:'准备本地音频',resampling:'准备本地音频','loading-runtime':'下载本地转录组件','loading-model':'校验本地模型',transcribing:'正在本机转录',postprocessing:'校验音符结果','saving-local':'正在本机保存原始结果'};
  const notation=controller.state.notationExport?.binding.projectId===project.id?controller.state.notationExport:null;
  const notationHistory=controller.state.notationExportHistory?.projectId===project.id?controller.state.notationExportHistory:null;
  const activeNotation=!!notation&&!['completed','failed','cancelled','interrupted'].includes(notation.job.status);
  const reference=controller.state.noteReferenceExport?.binding.projectId===project.id?controller.state.noteReferenceExport:null;
  const referenceHistory=controller.state.noteReferenceExportHistory?.projectId===project.id?controller.state.noteReferenceExportHistory:null;
  const retention=reference?controller.getNoteReferenceRetentionState(reference.job.job_id):null;
  const activeReference=!!reference&&!['completed','failed','cancelled','interrupted'].includes(reference.job.status);
  const referenceStartSec=referenceStart.trim()?Number(referenceStart):NaN,referenceEndSec=referenceEnd.trim()?Number(referenceEnd):NaN;
  const maxRefSec=localBrowser?600:180;
  const referenceIssue=!doc?'请先创建或校订音符文档':!Number.isFinite(referenceStartSec)||!Number.isFinite(referenceEndSec)?'请填写参考 WAV 的开始与结束秒数':
    referenceStartSec<0||referenceEndSec<=referenceStartSec||referenceEndSec>doc.durationSec||referenceEndSec-referenceStartSec>maxRefSec?`范围须在文档内、大于0且最多${maxRefSec}秒`:
    Math.round(referenceEndSec*48000)<=Math.round(referenceStartSec*48000)||Math.round(referenceEndSec*48000)-Math.round(referenceStartSec*48000)>maxRefSec*48000?`范围须至少包含一个48kHz采样帧且最多${maxRefSec}秒`:'';
  const referenceDisabled=busy||!localCapable||!!referenceIssue||controller.state.noteReferencePreparing||activeReference;
  const referenceJobNames:Record<string,string>={queued:'等待生成参考 WAV',running:'正在生成参考 WAV，文件尚未导出',cancel_requested:'正在请求取消',completed:'固定音符参考 WAV 文件已导出',failed:'参考 WAV 文件导出失败',cancelled:'参考 WAV 任务已取消',interrupted:'参考 WAV 任务已中断'};
  const scoreEngine=controller.state.scoreEngine;
  const audition=controller.state.noteAudition;
  const notationIssue=useMemo(()=>notationDraftIssue(doc,notationDraft),[doc,doc?.voices,project.version,notationDraft]);
  const grandStaffIssue=useMemo(()=>doc&&notationDraft.layout==='piano'?pianoStaffIssue(doc,notationDraft.rightVoiceId,notationDraft.leftVoiceId):'',[doc,doc?.voices,project.version,notationDraft]);
  const savedHands=comp.noteArrangement?.documentId===doc?.id?comp.noteArrangement?.pianoHands:undefined;
  const savedHandsIssue=useMemo(()=>doc&&savedHands?pianoStaffIssue(doc,savedHands.rightVoiceId,savedHands.leftVoiceId):'',[doc,doc?.voices,project.version,savedHands]);
  const notationDisabled=busy||notationSubmitting||!localCapable||!!notationIssue||controller.state.notationPreparing||activeNotation;
  const jobNames:Record<string,string>={queued:'等待转录',running:'正在转录',cancel_requested:'正在请求取消',completed:'任务已完成',failed:'转录失败',cancelled:'已取消',interrupted:'已中断'};
  useEffect(()=>{let live=true;void controller.refreshNoteBackend().catch(error=>{if(live)setMessage(error instanceof Error?error.message:String(error));});return()=>{live=false;};},[controller]);
  useEffect(()=>{if(!active)return;controller.enterNotesWorkspace();return()=>controller.leaveNotesWorkspace();},[controller,active]);
  useEffect(()=>{const first=view!=='all'&&audioAssets.length===1?audioAssets[0]:undefined;setAudioId(first?.id??'');setRangeStart('0');setRangeEnd(first?String(Math.min(maxTranscribeSec,first.durationSec)):'');setNoteRawId(view!=='all'?noteRaw.at(-1)?.id??'':'');setMessage('');},[project.id]);
  useEffect(()=>{if(view==='all')return;setNoteRawId(previous=>noteRaw.some(r=>r.id===previous)?previous:noteRaw.at(-1)?.id??'');},[project.id,rawIdentity]);
  useEffect(()=>()=>{if(transcriptionSubmitRef.current?.projectId===project.id)transcriptionSubmitRef.current.cancelled=true;},[project.id]);
  useEffect(()=>{if(!localBrowser||!completionToken)return;const timer=setTimeout(()=>setDismissedCompletion(completionToken),1500);return()=>clearTimeout(timer);},[localBrowser,completionToken]);
  useEffect(()=>{if(controller.desktop)void controller.refreshNoteTranscriptionJobs();},[controller,project.id]);
  useEffect(()=>{void controller.refreshScoreEngine();if(controller.desktop)void controller.refreshNotationExportJobs();},[controller,project.id]);
  useEffect(()=>{setNotationState(previous=>previous.owner===notationOwner?previous:emptyNotationDraft(notationOwner));},[notationOwner]);
  useEffect(()=>{setReferenceStart('0');setReferenceEnd(doc&&doc.durationSec>0?String(Math.min(doc.durationSec,maxRefSec)):'');setReferenceBounded(false);},[project.id,project.activeBranchId,doc?.id]);
  useEffect(()=>{if(controller.desktop)void controller.refreshNoteReferenceExportJobs();},[controller,project.id,project.activeBranchId,doc?.id,project.version]);
  useEffect(()=>{
    if(!controller.desktop||!reference||reference.error||!activeReference)return;
    const timer=setTimeout(()=>void controller.refreshNoteReferenceExport(),1000);return()=>clearTimeout(timer);
  },[controller,reference,activeReference]);
  useEffect(()=>{
    if(!controller.desktop||!notation||notation.error||!activeNotation)return;
    const timer=setTimeout(()=>void controller.refreshNotationExport(),1000);return()=>clearTimeout(timer);
  },[controller,notation,activeNotation]);
  useEffect(()=>{setSelection(null);setBpm(doc?.tempoMap[0]?String(doc.tempoMap[0].bpm):'');const signature=doc?.timeSignatures[0];setMeter(signature?`${signature.numerator}/${signature.denominator}`:'4/4');},[doc?.id]);
  useEffect(()=>{if(session?.acceptedRawRevisionId){setNoteRawId(session.acceptedRawRevisionId);if(controller.desktop)void controller.refreshNoteTranscriptionJobs();}},[controller,session?.acceptedRawRevisionId]);
  useEffect(()=>{
    if(!controller.desktop||!session||session.error||['failed','cancelled','interrupted'].includes(session.job.status)||session.acceptedRawRevisionId)return;
    const timer=setTimeout(()=>void controller.refreshNoteTranscription(),1000);return()=>clearTimeout(timer);
  },[controller,project.id,session]);
  async function run(type:'notes.initialize'|'notes.fromLegacy'|'notes.fromRaw'|'notes.edit'|'notes.quantize'|'arrange'|'notes.simplifyPianoLeft',params:unknown) {
    setBusy(true);setMessage('');
    try {
      // Controller reports failures and resolves undefined. Propagate failure to
      // the editor so it preserves its draft instead of waiting for a false save.
      const result=await controller.run(type,params as never);
      if(result===undefined)throw new Error(controller.state.error||'操作未提交，请查看工程状态');
      return result;
    } catch(error) {setMessage(error instanceof Error?error.message:String(error));throw error;}
    finally {setBusy(false);}
  }
  const voiceLibrary=controller.state.desktopStatus;
  async function editSelectedNotes(edits:NoteEdit[]) {
    const current=controller.state.project,library=controller.state.desktopStatus;
    if(!current||current.id!==project.id||current.version!==project.version||
      current.activeBranchId!==project.activeBranchId||working(current).noteDocument?.id!==doc?.id||
      localCapable&&(!voiceLibrary||!library||library.root!==voiceLibrary.root||library.library_id!==voiceLibrary.library_id))
      throw new Error('工程、文档或素材库已变化，请在当前文档重新选择音符。');
    return run('notes.edit',{edits});
  }
  async function editVoices(edits:NoteEdit[]) {
    const state=controller.state,current=state.project,library=state.desktopStatus;
    if(!localCapable||!voiceLibrary||!library)throw new Error('请先打开有效的本机工程，再编辑声部。');
    if(library.root!==voiceLibrary.root||library.library_id!==voiceLibrary.library_id||
      !current||current.id!==project.id||current.version!==project.version||current.activeBranchId!==project.activeBranchId||working(current).noteDocument?.id!==doc?.id)
      throw new Error('工程或素材库已切换，请在当前工程重新选择声部。');
    return run('notes.edit',{edits});
  }
  async function arrangeNotes(command:ArrangeCommand) {
    const current=controller.state.project,library=controller.state.desktopStatus;
    if(!localCapable||!voiceLibrary||!library)throw new Error('请先打开有效的本机工程，再生成编配候选。');
    if(library.root!==voiceLibrary.root||library.library_id!==voiceLibrary.library_id||!current||current.id!==project.id||
      current.activeBranchId!==project.activeBranchId||current.version!==project.version)
      throw new Error('工程或素材库已变化，请重新预览后提交。');
    return run('arrange',command);
  }
  async function simplifyPiano(command:PianoSimplificationCommand){
    const current=controller.state.project,library=controller.state.desktopStatus;
    if(!localCapable||!voiceLibrary||!library)throw new Error('请先打开有效的本机工程，再简化左手。');
    if(library.root!==voiceLibrary.root||library.library_id!==voiceLibrary.library_id||!current||current.id!==project.id||
      current.activeBranchId!==project.activeBranchId||current.version!==project.version||working(current).noteDocument?.id!==doc?.id)
      throw new Error('工程、文档或素材库已变化，请重新预览后提交。');
    return run('notes.simplifyPianoLeft',command);
  }
  function timing(){
    if(!bpm.trim())return [];
    const speed=Number(bpm);if(!Number.isFinite(speed)||speed<20||speed>300)throw new Error('速度须为20—300 BPM，未确认可留空');
    return[{timeSec:0,beat:0,bpm:speed}];
  }
  function signatures(){const[numerator,denominator]=meter.split('/').map(Number);return[{beat:0,numerator,denominator}];}
  async function initialize(){
    try {
      const seconds=Number(duration);if(!Number.isFinite(seconds)||seconds<1||seconds>600)throw new Error('区间时长须为1—600秒');
      const document:NoteDocument={format:'shengxu-note-document/1',id:uid(),stage:'corrected',source:{kind:'manual'},sourceRawRevisionId:null,parentRevisionId:null,durationSec:seconds,notes:[],voices:[{id:'melody',name:'旋律',channel:0,program:0}],tempoMap:timing(),timeSignatures:signatures(),pedal:[]};
      await run('notes.initialize',{document});
    } catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  async function fromLegacy(){
    try {await run('notes.fromLegacy',{revisionId:rawId,documentId:uid(),voice:{id:'melody',name:'未分声部',channel:0,program:0},tempoMap:timing(),timeSignatures:signatures()});}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  async function importMidi(){
    setBusy(true);setMessage('');
    try{const revisionId=await controller.importNoteMidi();if(revisionId)setNoteRawId(revisionId);}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
    finally{setBusy(false);}
  }
  async function fromRaw(){
    try{await run('notes.fromRaw',{revisionId:noteRawId,documentId:uid()});}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  async function submitTranscription(request:()=>Promise<unknown>){
    if(transcriptionSubmitRef.current)return;
    const submission={projectId:project.id,startedAt:Date.now(),previousToken:session?.token,cancelled:false};
    transcriptionSubmitRef.current=submission;
    setBusy(true);setMessage('');
    if(localBrowser)setTranscriptionPending(submission);
    try{
      // Paint the loading region before preparing PCM or loading the runtime.
      // Cancellation during these two frames prevents starting the request.
      if(localBrowser)await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      if(submission.cancelled||controller.state.project?.id!==submission.projectId)return;
      await request();
    } catch(error){if(!submission.cancelled)setMessage(error instanceof Error?error.message:String(error));}
    finally{if(transcriptionSubmitRef.current===submission){transcriptionSubmitRef.current=null;setTranscriptionPending(null);setBusy(false);}}
  }
  async function transcribe(){
    await submitTranscription(async()=>{if(!rangeStart.trim()||!rangeEnd.trim())throw new Error('请填写片段开始与结束秒数');const submitted=await controller.startNoteTranscription(audioId,Number(rangeStart),Number(rangeEnd),localBrowser&&vocalFocus?'vocal-focus':'full');if(!submitted&&controller.state.error)setMessage(controller.state.error);});
  }
  async function jobAction(action:'refresh'|'cancel'|'retry'){
    // Transcription can hold localBusy until inference finishes. Cancellation
    // must bypass that lock so the running worker can always be terminated.
    if(action==='cancel'){
      if(cancelling)return;
      if(transcriptionSubmitRef.current)transcriptionSubmitRef.current.cancelled=true;
      setCancelling(true);setMessage('');
      try{await controller.cancelNoteTranscription();}
      catch(error){setMessage(error instanceof Error?error.message:String(error));}
      finally{setCancelling(false);}
      return;
    }
    if(action==='retry'&&localBrowser){await submitTranscription(()=>controller.retryNoteTranscription());return;}
    setBusy(true);setMessage('');
    try{if(action==='refresh')await controller.refreshNoteTranscription();else await controller.retryNoteTranscription();}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
    finally{setBusy(false);}
  }
  async function restoreJob(jobId:string){
    setBusy(true);setMessage('');
    try{await controller.restoreNoteTranscriptionJob(jobId);if(controller.state.error)setMessage(controller.state.error);}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
    finally{setBusy(false);}
  }
  async function confirmTiming(){
    try{if(!doc||doc.stage==='raw')throw new Error('请先创建校订分支，原始结果只读');const points=timing();if(!points.length)throw new Error('请明确填写并确认20—300 BPM');const edits:NoteEdit[]=[{kind:'tempo',points},{kind:'meter',points:signatures()}];await run('notes.edit',{edits});}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  const auditionBound=!!doc&&audition?.projectId===project.id&&audition.branchId===project.activeBranchId&&audition.documentId===doc.id;
  const documentTime=auditionBound?Math.max(0,Math.min(position,doc!.durationSec)):0;
  const canAddAtCurrent=!!doc&&auditionBound&&documentTime<=doc.durationSec-.001;
  function seek(seconds:number){void controller.seek(seconds).catch(error=>setMessage(error instanceof Error?error.message:String(error)));}
  async function addNote(){
    if(!doc)return;
    if(!canAddAtCurrent){setMessage('当前播放时间无法对应到可编辑音符区间，请先定位到区间内。');return;}
    const start=documentTime,id=uid();
    const edit:NoteEdit={kind:'add',note:{id,pitch:60,pitchCents:0,startSec:start,durationSec:Math.max(.001,Math.min(.5,doc.durationSec-start)),velocity:.8,voiceId:doc.voices[0].id,sourceNoteIds:[]}};
    try{await run('notes.edit',{edits:[edit]});setSelection(id);}catch{/* Specific error already displayed; input preserved. */}
  }
  async function exportMidi(){
    setBusy(true);
    try{await controller.exportNoteMidi();}
    finally{setBusy(false);}
  }
  async function exportNotation(includePdf:boolean){
    if(notationSubmitRef.current)return;
    const owner=notationOwner,draft=notationDraftRef.current;
    setMessage('');
    try{
      const current=controller.state.project,library=controller.state.desktopStatus;
      if(!localCapable||!notationLibrary||!library)throw new Error('请先打开有效的本机工程，再导出谱面。');
      if(notationOwnerRef.current!==owner||draft.owner!==owner||library.root!==notationLibrary.root||
        library.library_id!==notationLibrary.library_id||!current||current.id!==project.id||
        current.activeBranchId!==project.activeBranchId||current.version!==notationVersion)
        throw new Error('素材库、工程或版本已变化，请在当前文档重新确认导出设置');
      const currentDocument=working(current).noteDocument;
      if(!doc||!currentDocument||currentDocument.id!==doc.id)throw new Error('音符文档已切换，请重新确认导出设置');
      if(JSON.stringify([library.root,library.library_id,current.id,current.activeBranchId,currentDocument.id])!==owner)
        throw new Error('导出草稿不属于当前素材库或文档，请重新填写');
      const issue=notationDraftIssue(currentDocument,draft);if(issue)throw new Error(issue);
      if(busy||controller.state.notationPreparing||activeNotation)throw new Error('当前谱面任务尚未结束，请稍后再导出');
      const selected:MusicXmlOptions['clefs']={};
      for(const voice of currentDocument.voices){const [sign,line]=draft.clefs[voice.id].split(':');selected[voice.id]={sign:sign as 'G'|'F'|'C',line:Number(line)};}
      let pianoGrandStaff:PianoStaffRoles|undefined;
      if(draft.layout==='piano'){
        if(draft.leftVoiceId===undefined)throw new Error('请明确选择左手声部或空左手');
        pianoGrandStaff={rightVoiceId:draft.rightVoiceId,leftVoiceId:draft.leftVoiceId};
      }
      const options:MusicXmlOptions={title:draft.title,clefs:selected,...(pianoGrandStaff?{pianoGrandStaff}:{})};
      notationSubmitRef.current=true;setNotationSubmitting(true);
      await controller.exportNoteNotation(options,includePdf);
      if(notationOwnerRef.current===owner&&controller.state.error)setMessage(controller.state.error);
    }catch(error){if(notationOwnerRef.current===owner)setMessage(error instanceof Error?error.message:String(error));}
    finally{notationSubmitRef.current=false;setNotationSubmitting(false);}
  }
  async function notationAction(action:'refresh'|'cancel'|'retry',jobId?:string){
    setMessage('');
    try{if(jobId)await controller.restoreNotationExportJob(jobId);else if(action==='refresh')await controller.refreshNotationExport();else if(action==='cancel')await controller.cancelNotationExport();else await controller.retryNotationExport();}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  async function exportReference(){
    setMessage('');
    try{if(referenceIssue)throw new Error(referenceIssue);await controller.exportNoteReferenceWav(referenceStartSec,referenceEndSec,referenceBounded);if(controller.state.error)setMessage(controller.state.error);}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  async function referenceAction(action:'refresh'|'cancel'|'retry',jobId?:string){
    setMessage('');
    try{if(jobId)await controller.restoreNoteReferenceExportJob(jobId);else if(action==='refresh')await controller.refreshNoteReferenceExport();else if(action==='cancel')await controller.cancelNoteReferenceExport();else await controller.retryNoteReferenceExport();}
    catch(error){setMessage(error instanceof Error?error.message:String(error));}
  }
  const visible=(tool:NotesWorkspaceView)=>view==='all'||view===tool;
  return <div className="category-config notes-workspace" data-view={view} hidden={view==='none'}>
    {view==='all'&&<>
    <header><span className="eyebrow">{t("音符与乐谱")}</span><h2>{t("可校订的音符版本")}</h2><p className="hint">{t("音频转录与 MIDI 导入先保存只读原始快照，再由你明确创建校订分支；当前作品保留。手动音符会保留手动来源。")}</p></header>
    {localBrowser&&<p className="hint">{t("音频、计算与结果均留在当前浏览器，不上传服务器。工程保存在此浏览器，清除网站数据会移除；下载工程包可备份。关闭页面会中止计算。")}</p>}
    </>}
    <WorkspacePane active={visible('transcribe')}>
    <section className="config-fields" aria-label={t("原音频片段转录")}>
      <h3>{t("从原音频转录音符")}</h3>
      <p role="status">{localBrowser?(!backend?t("正在检查本机转录能力…"):backend.state==='ready'?t("本机转录就绪；首次使用时按需下载组件，速度取决于设备。"):t("本机转录不可用：{reason}",{reason:m(backend.reason||'尚未就绪')})):!backend?t("正在读取转录后端状态…"):backend.state==='ready'?t("转录后端可用 · {value0} {value1}",{value0:backend.backend_id,value1:backend.version}):t("转录后端不可用：{value0}",{value0:m(backend.reason||'尚未就绪')})}</p>
      {controller.desktop&&<button disabled={busy} onClick={()=>{void controller.refreshNoteBackend().catch(error=>setMessage(error instanceof Error?error.message:String(error)));}}>{t("刷新转录后端状态")}</button>}
      <label className="field">{t("选择原音频")}<select aria-label={t("选择原音频")} value={audioId} onChange={e=>{const id=e.target.value,a=audioAssets.find(x=>x.id===id);setAudioId(id);setRangeStart('0');setRangeEnd(a?String(Math.min(maxTranscribeSec,a.durationSec)):'');}}><option value="">{t("请选择当前工程中的音频")}</option>{audioAssets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label className="field">{t("片段开始 / 秒")}<input aria-label={t("转录片段开始秒")} type="number" min="0" max={audio?.durationSec} step="0.001" value={rangeStart} onChange={e=>setRangeStart(e.target.value)}/></label>
      <label className="field">{t("片段结束 / 秒")}<input aria-label={t("转录片段结束秒")} type="number" min="0" max={audio?.durationSec} step="0.001" value={rangeEnd} onChange={e=>setRangeEnd(e.target.value)}/></label>
      {localBrowser&&<label className="field"><span><input type="checkbox" checked={vocalFocus} disabled={busy||activeJob} onChange={e=>setVocalFocus(e.target.checked)}/>{' '}{say('混音人声增强（抑制两侧伴奏与底鼓低频，流行歌曲推荐）','Vocal & melody focus (suppress side accompaniment & sub-bass)','Realce vocal (suprimir acompañamiento lateral y graves)')}</span></label>}
      <p className="hint">{localBrowser?say('每次最多600秒（10分钟），默认覆盖整曲；开启“混音人声增强”可突出立体声中置主唱并抑制伴奏与底鼓干扰，独奏钢琴或指弹吉他可关闭此项以保留全频低音。','Up to 600 seconds (10 minutes), full track by default. Vocal focus highlights center lead vocals; uncheck for solo piano or guitar.','Hasta 600 segundos; el realce vocal destaca la voz principal.'):t("每次最多180秒，可选择非零起点。结果从片段的0秒记时，并保留原音频范围。限定单乐器或单人声尝试，不保证混合热歌的多乐器与全声部转录。")}</p>
      {actualRange&&<p className="hint">{t("实际采样范围：{value0}—{value1}秒；提交与保存使用这个范围。",{value0:actualRange.startSec.toFixed(6),value1:actualRange.endSec.toFixed(6)})}</p>}
      {!audioAssets.length&&<p className="hint">{t("请先把原音频导入当前工程；MIDI 与图片不会列为音频来源。")}</p>}
      <button className="primary" disabled={busy||!localCapable||backend?.state!=='ready'||!audio||!actualRange||activeJob} onClick={()=>void transcribe()}>{localBrowser?t("在本机转录所选片段"):t("固定所选片段并转录")}</button>
      {(showLocalLoading||showLocalComplete)&&<TranscriptionLoading
        stage={activeJob?session?.job.stage:'preparing'}
        progress={activeJob?localProgress:0}
        startedAt={pendingHere?.startedAt??observedTranscriptionStart}
        cancelling={cancelling||session?.job.status==='cancel_requested'}
        completed={showLocalComplete}
        canCancel={!cancelling&&session?.job.status!=='cancel_requested'&&(!activeJob||session?.job.stage!=='saving-local')}
        onCancel={()=>void jobAction('cancel')}
      />}
      {session&&<div className="nr-notice" aria-label={t("当前音频转录任务")}>
        {!showLocalLoading&&<p role="status">{session.acceptedRawRevisionId?t("原始快照已验证并保存；创建校订分支后可编辑"):session.error?t("任务结果未采用，请查看原因"):session.job.status==='completed'?t("任务已完成，正在核对原始结果"):m(jobNames[session.job.status]??session.job.status)}{session.job.stage?` · ${localBrowser?t(localStages[session.job.stage]??session.job.stage):m(session.job.stage)}`:''}</p>}
        {controller.desktop&&<TaskSpaceSummary job={session.job}/>}
        <p>{t("固定片段：{value0}—{value1}秒",{value0:session.binding.rangeStartSec,value1:session.binding.rangeEndSec})}</p>
        <details><summary>{t("任务与固定来源")}</summary><p>{t("任务 {value0}",{value0:session.job.job_id})}</p><p>{t("固定版本 {value0}",{value0:session.binding.revisionId})}</p></details>
        <div className="nr-actions">{controller.desktop&&<button disabled={busy} onClick={()=>void jobAction('refresh')}>{t("刷新转录任务")}</button>}{activeJob&&!localBrowser&&<button disabled={cancelling||session.job.status==='cancel_requested'} onClick={()=>void jobAction('cancel')}>{cancelling?t("正在请求取消"):t("取消转录任务")}</button>}{['failed','cancelled','interrupted'].includes(session.job.status)&&<button disabled={busy} onClick={()=>void jobAction('retry')}>{t("重试原固定转录任务")}</button>}</div>
        {(session.error||session.job.error)&&<p role="alert" className="nr-error">{m((session.error||session.job.error?.message)??'')}</p>}
      </div>}
    </section>
    {controller.desktop&&<section className="config-fields" aria-label={t("已保存音频转录任务")}><h3>{t("已保存的转录任务")}</h3><p className="hint">{t("重启后可在这里查看失败、中断或完成的原任务。查看不会重新转录或创建快照；只有明确点击原任务重试才会继续处理。")}</p><button disabled={busy||history?.loading} onClick={()=>void controller.refreshNoteTranscriptionJobs()}>{t("刷新转录历史")}</button>{history?.loading&&<p role="status">{t("正在读取已保存任务…")}</p>}{history?.error&&<p role="alert" className="nr-error">{m((history.error)??'')}</p>}{history&&!history.loading&&!history.error&&!history.items.length&&<p>{t("当前工程尚无已保存的转录任务。")}</p>}{history?.items.map(job=><div className="nr-notice" key={job.job_id}><p>{t("{value0} · {value1}—{value2}秒",{value0:m(jobNames[job.status]??job.status),value1:(job.request?.range_start_sec??''),value2:(job.request?.range_end_sec??'')})}</p><details><summary>{t("原任务来源")}</summary><p>{t("任务 {value0}",{value0:job.job_id})}</p><p>{t("固定版本 {value0}",{value0:job.revision_id})}</p></details><button disabled={busy||activeJob&&session?.job.job_id!==job.job_id} onClick={()=>void restoreJob(job.job_id)}>{t("查看／恢复原固定任务")}</button></div>)}{history?.hasMore&&<p className="hint">{t("仅显示最近20项转录任务；更早任务仍保存在工程库中。")}</p>}</section>}
    <div className="nr-actions"><button data-testid="notes-import-midi" disabled={busy||!localCapable} onClick={()=>void importMidi()}>{t("导入 MIDI 原始素材")}</button></div>
    <p className="hint">{t("{value0}MIDI 不含录音，可使用下方参考音色试听演奏事件。",{value0:localCapable?t("选择本机 MIDI 文件后先保存只读原始快照，再明确创建校订分支；当前分支与已有作品保留。"):t("请先打开有效的本机工程。")})}</p>
    </WorkspacePane>
    {message&&<p role="alert" className="nr-error">{m(message)}</p>}
    <WorkspacePane active={visible('edit')}>
    <details open={view==='all'||!doc||doc.stage==='raw'}><summary>{say('原始结果与速度设置','Source result and tempo','Resultado original y tempo')}</summary>
    {noteRaw.length>0&&<div className="config-fields"><label className="field">{t("只读原始音符快照")}<select aria-label={t("只读原始音符快照")} value={noteRawId} onChange={e=>setNoteRawId(e.target.value)}><option value="">{t("请选择已保存的原始结果")}</option>{noteRaw.map(r=><option key={r.id} value={r.id}>{r.composition.noteDocument!.source.kind==='midi'?'MIDI':t("音频转录")} · {r.name}</option>)}</select></label>{selectedSource?.kind==='midi'&&<p className="hint">{t("原始快照只读 · {value0}  条读取诊断 · 不保证无损还原 MIDI。",{value0:selectedRaw!.midiImport!.diagnostics.length})}</p>}{selectedSource?.kind==='transcription'&&<p className="hint">{t("原始快照只读 · {value0} {value1}  · 原音频 {value2}—{value3}秒。校订时保留原始结果。",{value0:selectedSource.backendId,value1:selectedSource.backendVersion,value2:selectedSource.rangeStartSec,value3:selectedSource.rangeEndSec})}</p>}<button disabled={busy||!selectedRaw} onClick={()=>void fromRaw()}>{t("从所选原始快照创建校订分支")}</button></div>}
    <details open={view==='all'}><summary>{say('高级：局部重跑与比较','Advanced: rerun and compare','Avanzado: repetir y comparar')}</summary><LocalNoteComparison project={project} controller={controller} disabled={busy} onBusyChange={setBusy}/></details>
    {!doc?<div className="config-fields">
      <label className="field">{t("手动区间时长 / 秒")}<input type="number" min="1" max="600" value={duration} onChange={e=>setDuration(e.target.value)}/></label>
      <label className="field">{t("已确认速度 / BPM")}<input type="text" inputMode="decimal" placeholder={t("未确认可留空")} value={bpm} onChange={e=>setBpm(e.target.value)}/></label>
      <label className="field">{t("拍号")}<select value={meter} onChange={e=>setMeter(e.target.value)}><option>4/4</option><option>3/4</option><option>6/8</option></select></label>
      <p className="hint">{t("手动文档从单旋律声部开始，可用参考音色检查音高与时长。MIDI 乐器编号不会改变参考音色。")}</p>
      <button className="primary" disabled={busy} onClick={()=>void initialize()}>{t("创建空白手动音符文档")}</button>
      {raw.length>0&&<><label className="field">{t("已有原始转录快照")}<select value={rawId} onChange={e=>setRawId(e.target.value)}><option value="">{t("请选择已保存的原始输出")}</option>{raw.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label><button disabled={busy||!rawId} onClick={()=>void fromLegacy()}>{t("从所选快照创建校订副本")}</button></>}
    </div>:<>
      {doc.stage!=='raw'&&<fieldset className="config-fields"><legend>{t("由你确认速度与拍号")}</legend><label className="field">{t("确认速度 / BPM")}<input aria-label={t("校订确认速度BPM")} type="number" min="20" max="300" step="0.01" value={bpm} onChange={e=>setBpm(e.target.value)}/></label><label className="field">{t("确认拍号")}<select aria-label={t("校订确认拍号")} value={meter} onChange={e=>setMeter(e.target.value)}><option>4/4</option><option>3/4</option><option>6/8</option></select></label><p className="hint">{t("这里由你确认，不是自动测量。确认会替换当前速度与拍号，保留音符演奏秒；已有独立谱面需要重新生成。")}</p><button disabled={busy||!bpm.trim()} onClick={()=>void confirmTiming()}>{t("确认速度与拍号")}</button></fieldset>}
      {doc.stage==='raw'&&<p className="nr-notice">{t("原始结果只读，请先创建校订分支再确认速度与拍号。")}</p>}
      <div className="nr-actions"><button disabled={busy||doc.stage==='raw'||!canAddAtCurrent} onClick={()=>void addNote()}>{t("在当前时间新增音符")}</button><button disabled={busy||doc.stage==='raw'||!doc.tempoMap.length} onClick={()=>{void run('notes.quantize',{gridTicks:240}).catch(()=>{});}}>{t("生成独立十六分网格谱面")}</button><button disabled={busy||!localCapable||!doc.tempoMap.length} onClick={()=>void exportMidi()}>{t("导出固定版本 MIDI")}</button><span>{doc.score?t("已有独立量化谱面，演奏时间保持"):t("演奏时间未量化")}</span></div>
    </>}
    </details>
    </WorkspacePane>
    {doc&&<>
      <WorkspacePane active={visible('listen')}>
      <section className="config-fields" aria-label={t("音符试听与原音对比")}>
        <h3>{t("试听音符修改")}</h3>
        <label className="field">{t("试听方式")}<select aria-label={t("音符试听方式")} disabled={!auditionBound} value={auditionBound?audition.mode:'reference'} onChange={event=>controller.setNoteAuditionMode(event.target.value as NoteAuditionMode)}>
          <option value="reference">{t("参考音色 · 随音符修改变化")}</option><option value="source" disabled={!audition?.sourceAvailable}>{t("原录音 · 保持原来的声音")}</option>
        </select></label>
        <p role="status">{t("文档位置 {value0} / {value1}  秒 · {value2}",{value0:documentTime.toFixed(3),value1:doc.durationSec.toFixed(3),value2:audition?.preparing?t("正在准备试听，可取消"):controller.engine.playing?t("正在试听"):t("已暂停")})}</p>
        <div className="nr-actions"><button disabled={busy||!auditionBound||doc.durationSec<=0||audition.preparing} onClick={()=>void controller.playNotes('segment')}>{t("试听当前位置起30秒")}</button><button disabled={busy||!auditionBound||doc.durationSec<=0||doc.durationSec>600||audition.preparing} onClick={()=>void controller.playNotes('whole')}>{say('试听完整音符（最多10分钟）','Play whole document (max 10 min)','Escuchar documento completo (máx. 10 min)')}</button><button disabled={!auditionBound||!audition.preparing&&!controller.engine.playing} onClick={()=>controller.cancelNoteAudition()}>{t("取消生成／暂停试听")}</button><button disabled={!auditionBound} onClick={()=>controller.stop()}>{t("回到文档开头")}</button></div>
        <p className="hint">{t("参考音色按演奏秒、音高、力度与 CC64 基础延音发声，用于校订比对；CC67 弱音踏板保留供 MIDI／谱面导出，参考音色暂不模拟。音色不模拟钢琴、古筝或 MIDI 指定乐器。原录音不随音符修改变化。编排页的 WAV 导出保存工程音轨混音。")}</p>
        {!audition?.sourceAvailable&&<p className="hint">{m((audition?.sourceReason)??'')}</p>}
        {doc.durationSec>600&&<p className="hint">{say('文档超过10分钟，请定位后分段试听；完整试听不会截短作品。','Over 10 minutes; seek and play 30-second segments.','Más de 10 minutos; reproduce por segmentos.')}</p>}
        {audition?.lastRange&&<p className="hint">{t("最近实际排程：{value0}  · 文档 {value1}—{value2}  秒 · 来源帧 {value3}—{value4} / {value5} Hz{value6}",{value0:audition.lastRange.mode==='source'?t("原录音"):t("参考音色"),value1:audition.lastRange.documentStartSec.toFixed(6),value2:audition.lastRange.documentEndSec.toFixed(6),value3:audition.lastRange.sourceStartFrame,value4:audition.lastRange.sourceEndFrame,value5:audition.lastRange.sampleRate,value6:audition.lastRange.silent===true?t(" · 此段参考音色为静音"):''})}</p>}
        {audition?.error&&<p role="alert" className="nr-error">{m((audition.error)??'')}</p>}
      </section>
      </WorkspacePane>
      <WorkspacePane active={visible('export')}>
      {view!=='all'&&<div className="nr-actions"><button className="primary" disabled={busy||!localCapable||!doc.tempoMap.length} onClick={()=>void exportMidi()}>{t("导出固定版本 MIDI")}</button></div>}
      <details open={view==='all'}><summary>{say('参考音频 WAV','Reference audio WAV','Audio de referencia WAV')}</summary>
      <section className="config-fields" aria-label={t("固定音符参考WAV保存")}>
        <h3>{t("导出固定音符参考 WAV 文件")}</h3>
        <label className="field">{t("文档开始秒")}<input aria-label={t("参考WAV开始秒")} type="number" min="0" max={doc.durationSec} step="0.001" value={referenceStart} onChange={event=>setReferenceStart(event.target.value)}/></label>
        <label className="field">{t("文档结束秒")}<input aria-label={t("参考WAV结束秒")} type="number" min="0" max={doc.durationSec} step="0.001" value={referenceEnd} onChange={event=>setReferenceEnd(event.target.value)}/></label>
        {controller.desktop&&<><label className="field"><span><input type="checkbox" checked={referenceBounded} disabled={busy||!localCapable||controller.state.noteReferencePreparing||activeReference} aria-describedby="note-reference-bounded-help" onChange={event=>setReferenceBounded(event.target.checked)}/>{' '}{t("分段渲染长片段")}</span></label>
        <p className="hint" id="note-reference-bounded-help">{t("勾选后按小段生成同一份参考音色 WAV，最长180秒。只影响新导出；查看或重试已有任务时，沿用原任务的生成方式。")}</p></>}
        <p className="hint">{localBrowser?t("按当前固定音符在本机生成参考音色 WAV，最多180秒；无需确认速度或生成谱面。文件下载到你的设备，后续编辑不会改变已下载文件。"):t("按当前音符的演奏秒生成参考音色，最多180秒；无需确认速度或生成谱面。固定快照、PCM16 WAV 与来源清单随本次文件导出保留；导出完成后可另行保存到素材库，继续编辑不替换固定输入。")}</p>
        <p className="hint">{t("此文件用于校订比对，不包含原录音，也不是编排页的音轨混音；音色不模拟钢琴、古筝或 MIDI 指定乐器。静音范围会如实记录，音乐质量仍需试听。")}</p>
        {referenceIssue&&<p className="hint">{m(referenceIssue)}。</p>}
        <button disabled={referenceDisabled} onClick={()=>void exportReference()}>{t("导出固定音符参考WAV文件")}</button>
        {controller.state.noteReferencePreparing&&<p role="status">{localBrowser?t("正在本机生成参考 WAV…"):t("正在处理固定参考 WAV 请求；可在下方查看已建立的任务。")}</p>}
      </section>
      </details>
      <details open={view==='all'}><summary>{say('五线谱与 PDF','Staff notation and PDF','Pentagrama y PDF')}</summary>
      <section className="config-fields" aria-label={t("固定版本谱面导出")}>
        <h3>{t("导出固定版本谱面")}</h3>
        <label className="field">{t("谱面标题")}<input aria-label={t("谱面导出标题")} maxLength={1000} value={notationTitle} disabled={notationSubmitting} onChange={e=>{const title=e.target.value;updateNotation(d=>({...d,title}));}}/></label>
        <label className="field">{t("谱表排列")}<select aria-label={t("谱表排列")} value={notationDraft.layout} disabled={notationSubmitting}
          onChange={e=>{const layout=e.target.value as NotationDraft['layout'];updateNotation(d=>({...d,layout}));}}>
          <option value="voices">{t("分声部谱表")}</option><option value="piano">{t("钢琴双谱表")}</option>
        </select></label>
        {notationDraft.layout==='piano'&&<div aria-label={t("钢琴双谱表声部映射")}>
          <p className="hint">{t("所有现有声部必须明确分配给右手和左手，同属一个钢琴声部的上下两行谱表；不按名称或音高猜测，也不会略去未分配的声部。")}</p>
          <div className="config-fields">
            <label className="field">{t("右手声部")}<select aria-label={t("右手谱表声部")} value={notationDraft.rightVoiceId} disabled={notationSubmitting}
              onChange={e=>{const rightVoiceId=e.target.value;updateNotation(d=>({...d,rightVoiceId,roleSource:null}));}}>
              <option value="">{t("请明确选择右手")}</option>{doc.voices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
              {!!notationDraft.rightVoiceId&&!doc.voices.some(v=>v.id===notationDraft.rightVoiceId)&&<option value={notationDraft.rightVoiceId}>{t("原右手声部已不存在")}</option>}
            </select></label>
            <label className="field">{t("左手声部")}<select aria-label={t("左手谱表声部或空左手")} disabled={notationSubmitting}
              value={notationDraft.leftVoiceId===undefined?'':notationDraft.leftVoiceId===null?'empty':'voice:'+notationDraft.leftVoiceId}
              onChange={e=>{const value=e.target.value,leftVoiceId=value==='empty'?null:value.startsWith('voice:')?value.slice(6):undefined;updateNotation(d=>({...d,leftVoiceId,roleSource:null}));}}>
              <option value="">{t("请选择左手或明确空左手")}</option><option value="empty">{t("空左手（只适用于仅一个右手声部）")}</option>
              {doc.voices.map(v=><option key={v.id} value={'voice:'+v.id}>{v.name}</option>)}
              {typeof notationDraft.leftVoiceId==='string'&&!doc.voices.some(v=>v.id===notationDraft.leftVoiceId)&&<option value={'voice:'+notationDraft.leftVoiceId}>{t("原左手声部已不存在")}</option>}
            </select></label>
          </div>
          {savedHands&&<div><p className="hint">{t("已保存钢琴改编记录的分手建议：右手“{value0}”； 左手{value1}。这是生成时的角色记录，可修改。",{value0:doc.voices.find(v=>v.id===savedHands.rightVoiceId)?.name??t("当前不存在的声部"),value1:savedHands.leftVoiceId===null?t("为空"):'“'+(doc.voices.find(v=>v.id===savedHands.leftVoiceId)?.name??t("当前不存在的声部"))+'”'})}</p>
            <button type="button" disabled={notationSubmitting||!!savedHandsIssue} onClick={()=>updateNotation(d=>({...d,rightVoiceId:savedHands.rightVoiceId,leftVoiceId:savedHands.leftVoiceId,roleSource:comp.noteArrangement?.id??null}))}>{t("采用已保存记录的左右手建议")}</button>
            {savedHandsIssue&&<p className="hint">{t("此建议与当前声部不匹配：{value0}。请手动选择。",{value0:m(savedHandsIssue)})}</p>}
          </div>}
          {notationDraft.roleSource&&<p className="hint">{t("当前左右手取自已保存的钢琴改编记录；修改任一角色后按你的选择导出。")}</p>}
          {grandStaffIssue&&<p className="nr-error" role="alert">{m(grandStaffIssue)}。</p>}
          <p className="hint">{t("选择空左手只适用于一个右手声部；将保留使用低音谱号 F4 的空下谱表。现有各声部的谱号仍须在下方逐项明确选择。")}</p>
        </div>}
        {doc.voices.map(voice=><label className="field" key={voice.id}>{t("{voice} 的谱号",{voice:voice.name})}<select aria-label={t("声部 {value0} 谱号",{value0:voice.name})} value={clefs[voice.id]||''} disabled={notationSubmitting} onChange={e=>{const value=e.target.value;updateNotation(d=>({...d,clefs:{...d.clefs,[voice.id]:value}}));}}>
          <option value="">{t("请明确选择谱号")}</option><option value="G:2">{t("高音谱号 G2")}</option><option value="F:4">{t("低音谱号 F4")}</option><option value="C:3">{t("中音谱号 C3")}</option><option value="C:4">{t("次中音谱号 C4")}</option>
        </select></label>)}
        {notationIssue&&<p className="hint">{t("{value0}。导出会保留演奏秒与独立谱面，不暗填速度或谱号。",{value0:m(notationIssue)})}</p>}
        <p role="status">{localBrowser?t("MusicXML 在本机生成；PDF 由浏览器打印保存，排版仍需核对。"):!scoreEngine?t("正在读取谱面引擎状态…"):scoreEngine.state==='ready'?t("谱面 PDF 引擎可用；排版与音乐质量仍待人工核对"):t("谱面 PDF 引擎不可用：{value0}",{value0:m(scoreEngine.reason??'')})}</p>
        {controller.desktop&&<button disabled={busy} onClick={()=>void controller.refreshScoreEngine()}>{t("刷新谱面引擎状态")}</button>}
        <div className="nr-actions"><button disabled={notationDisabled} onClick={()=>void exportNotation(false)}>{t("导出固定版本 MusicXML")}</button><button disabled={notationDisabled||scoreEngine?.state!=='ready'} onClick={()=>void exportNotation(true)}>{localBrowser?t("生成五线谱并打印／另存 PDF"):t("导出固定版本 MusicXML 与 PDF")}</button></div>
        <p className="hint">{t("MusicXML 使用已确认的独立谱面；PDF 另外需要真实排版与打印引擎。原音频试听不会随着音符修改改变。")}</p>
      </section>
      </details>
      </WorkspacePane>
      <WorkspacePane active={visible('edit')}>
      {(!localCapable||!voiceLibrary)&&<p className="hint">{t("请先打开有效的本机工程，再编辑声部。")}</p>}
      <details open={view==='all'}><summary>{say('声部与批量修改','Voices and batch editing','Voces y edición por lotes')}</summary>
      <VoiceManager key={JSON.stringify([voiceLibrary?.root,voiceLibrary?.library_id,project.id,project.activeBranchId,doc.id])} doc={doc} disabled={busy||!localCapable||!voiceLibrary} onEdit={editVoices}/>
      {voiceLibrary&&<NoteSelectionPanel key={'selection:'+notationOwner} doc={doc}
        owner={{libraryId:voiceLibrary.library_id,projectId:project.id,branchId:project.activeBranchId,docId:doc.id,version:project.version}}
        disabled={busy||!localCapable} onEdit={editVoices}/>}
      </details>
      {doc.stage==='corrected'&&<p className="hint">{t("当前是可编辑的校订副本；创建副本不代表已核验准确。请对照原录音检查音高、起止与声部，再保存命名快照供游戏和乐器分别派生。")}</p>}
      <NoteRoll key={'roll:'+notationOwner} doc={doc} currentTime={documentTime} selection={selection} onSelect={setSelection} onSeek={seek}
        onEdit={async edit=>{await editSelectedNotes([edit]);}}
        onRemove={async id=>{const owner=notationOwner;await editSelectedNotes([{kind:'remove',id}]);
          if(notationOwnerRef.current===owner)setSelection(current=>current===id?null:current);}}/>
      <p className="hint">{t("可分别保存音符参考 WAV、演奏 MIDI 与派生的 MusicXML／谱面 PDF；导出绑定固定版本，继续编辑不改本次固定输入。谱面仍需人工读谱核对。")}</p>
      </WorkspacePane>
    </>}
    {showArrangements&&<ArrangementPanel key={JSON.stringify([voiceLibrary?.root,voiceLibrary?.library_id,project.id,project.activeBranchId])} project={project} disabled={busy||!localCapable||!voiceLibrary} onArrange={arrangeNotes}/>}
    {showArrangements&&<PianoSimplificationPanel key={JSON.stringify([voiceLibrary?.root,voiceLibrary?.library_id,project.id,project.activeBranchId,doc?.id])} project={project} disabled={busy||!localCapable||!voiceLibrary} onSimplify={simplifyPiano}/>}
    {controller.desktop&&<section className="config-fields" aria-label={t("音符参考WAV任务与恢复")}>
      <h3>{t("固定参考 WAV 任务与恢复")}</h3>
      {reference&&<div className="nr-notice" aria-label={t("当前音符参考WAV任务")}>
        <p role="status">{reference.error?t("参考 WAV 任务需要核实"):m(referenceJobNames[reference.job.status]??reference.job.status)}{reference.job.stage?` · ${m(reference.job.stage)}`:''}</p>
        <TaskSpaceSummary job={reference.job}/>
        <p>{t("固定文档范围：{value0}—{value1}  秒 · 参考音色 · PCM16 / 48kHz",{value0:reference.binding.request.start_sec,value1:reference.binding.request.end_sec})}</p>
        <p>{t("固定生成方式：{value0}；重试沿用此方式。",{value0:reference.binding.request.render_policy?t("分段渲染长片段"):t("常规渲染")})}</p>
        <details><summary>{t("查看固定任务来源")}</summary><p>{t("任务 {value0}",{value0:reference.job.job_id})}</p><p>{t("固定版本 {value0}",{value0:reference.binding.request.revision_id})}</p><p>{t("原分支 {value0}  · 音符文档 {value1}",{value0:reference.binding.branchId,value1:reference.binding.documentId})}</p><p>{t("文件 {value0}",{value0:reference.binding.request.output_name})}</p></details>
        <div className="nr-actions"><button disabled={busy} onClick={()=>void referenceAction('refresh')}>{t("刷新参考 WAV 任务")}</button>{activeReference&&<button disabled={busy||reference.job.status==='cancel_requested'} onClick={()=>void referenceAction('cancel')}>{t("取消当前参考 WAV 任务")}</button>}{['failed','cancelled','interrupted'].includes(reference.job.status)&&<button disabled={busy||controller.state.noteReferencePreparing} onClick={()=>void referenceAction('retry')}>{t("重新批准原目标并重试参考 WAV")}</button>}</div>
        {(reference.error||reference.job.error)&&<p role="alert" className="nr-error">{m((reference.error||reference.job.error?.message)??'')}</p>}
        {reference.job.status==='completed'&&!reference.error&&reference.job.result?.outputs&&<>
          <details><summary>{t("查看已导出文件与凭据")}</summary>{Object.entries(reference.job.result.outputs).map(([name,output])=><div key={name}><p>{t("{value0} · {value1}  字节",{value0:name,value1:output.bytes})}</p><p>{output.path}</p><p>SHA256 {output.hash}</p></div>)}</details>
          <p className="hint">{t("文件导出完成不代表已回库。下方按钮会将固定 WAV 和来源清单一起保存到素材库并附到工程。")}</p>
          <p role="status" aria-label={t("参考WAV回库状态")}>{retention?.status==='saved'?t("参考音色 WAV 与来源清单已保存到素材库，并附到工程"):retention?.status==='saving'?t("正在保存参考 WAV 与来源清单，尚未确认回库"):retention?.status==='commit_unknown'?t("回库提交结果尚未核定，请先核对状态；不会显示已保存"):retention?.status==='failed'?t("参考 WAV 回库未完成"):t("此任务尚未确认保存到素材库")}</p>
          <div className="nr-actions"><button disabled={busy||retention?.status==='saving'||retention?.status==='saved'||!controller.state.desktopStatus?.library_id}
            onClick={()=>void controller.retainNoteReference(reference.job.job_id)}>{retention?.status==='failed'||retention?.status==='commit_unknown'?t("重试保存到素材库（原请求）"):t("保存参考音色 WAV 到素材库并附到工程")}</button>
            <button disabled={busy||retention?.status==='saving'} onClick={()=>void controller.refreshNoteReferenceRetention(reference.job.job_id)}>{t("核对素材库保存状态")}</button></div>
          {retention?.error&&<p role="alert" className="nr-error">{m((retention.error)??'')}</p>}
          {retention?.status==='saved'&&retention.record&&<details><summary>{t("查看持久回库记录")}</summary><p>{t("记录 {value0}",{value0:retention.record.id})}</p><p>{t("来源任务 {value0}",{value0:retention.record.sourceJobId})}</p><p>{t("WAV 素材 {value0}",{value0:retention.record.wavAssetId})}</p><p>{t("来源清单素材 {value0}",{value0:retention.record.manifestAssetId})}</p></details>}
        </>}
      </div>}
      <button disabled={busy||referenceHistory?.loading} onClick={()=>void controller.refreshNoteReferenceExportJobs()}>{t("刷新参考 WAV 历史")}</button>
      <p className="hint">{t("查看历史不会生成声音或切换工程。失败、取消或中断任务须回到原分支与文档明确重试，保留原快照、范围、音色和文件名，重新批准原目录；不会把后来编辑替换进原任务。")}</p>
      {referenceHistory?.loading&&<p role="status">{t("正在读取参考 WAV 历史…")}</p>}{referenceHistory?.error&&<p role="alert" className="nr-error">{m((referenceHistory.error)??'')}</p>}
      {referenceHistory&&!referenceHistory.loading&&!referenceHistory.error&&!referenceHistory.items.length&&<p>{t("当前工程尚无参考 WAV 文件导出任务。")}</p>}
      {referenceHistory?.items.map(job=><div className="nr-notice" key={job.job_id}><p>{job.request?.output_name} · {job.status==='completed'?t("文件已导出"):job.status==='failed'?t("失败"):job.status==='cancelled'?t("已取消"):job.status==='interrupted'?t("已中断"):t("执行中")}</p><details><summary>{t("任务与固定版本")}</summary><p>{t("任务 {value0}",{value0:job.job_id})}</p><p>{t("固定版本 {value0}",{value0:job.revision_id})}</p><p>{t("文档范围 {value0}—{value1}  秒",{value0:(job.request?.start_sec??''),value1:(job.request?.end_sec??'')})}</p><p>{t("固定生成方式：{value0}",{value0:job.request?.render_policy?t("分段渲染长片段"):t("常规渲染")})}</p></details><button disabled={busy||controller.state.noteReferencePreparing||activeReference&&reference?.job.job_id!==job.job_id} onClick={()=>void referenceAction('refresh',job.job_id)}>{t("查看固定参考 WAV 任务")}</button></div>)}
      {referenceHistory?.hasMore&&<p className="hint">{t("仅显示最近20项；更早任务仍保存在本地库中。")}</p>}
    </section>}
    {controller.desktop&&<section className="config-fields" aria-label={t("谱面导出任务")}>
      <h3>{t("固定谱面任务与恢复")}</h3>
      {notation&&<div className="nr-notice" aria-label={t("当前谱面导出任务")}><p role="status">{notation.job.status==='completed'?t("固定谱面成果已保存"):({queued:t("等待谱面导出"),running:t("正在生成固定谱面"),cancel_requested:t("正在请求取消"),failed:t("谱面导出失败"),cancelled:t("谱面导出已取消"),interrupted:t("谱面导出已中断")}[notation.job.status])}{notation.job.stage?` · ${m(notation.job.stage)}`:''}</p><TaskSpaceSummary job={notation.job}/><p>{t("固定标题：{value0} · {value1}",{value0:notation.binding.request.notation.title,value1:notation.binding.request.include_pdf?t("MusicXML 与 PDF"):'MusicXML'})}</p><details><summary>{t("查看固定任务来源")}</summary><p>{t("任务 {value0}",{value0:notation.job.job_id})}</p><p>{t("固定版本 {value0}",{value0:notation.binding.request.revision_id})}</p><p>{t("文件 {value0}",{value0:notation.binding.request.output_name})}</p></details><div className="nr-actions"><button disabled={busy} onClick={()=>void notationAction('refresh')}>{t("刷新谱面任务")}</button>{activeNotation&&<button disabled={busy||notation.job.status==='cancel_requested'} onClick={()=>void notationAction('cancel')}>{t("取消当前谱面任务")}</button>}{['failed','cancelled','interrupted'].includes(notation.job.status)&&<button disabled={busy||controller.state.notationPreparing} onClick={()=>void notationAction('retry')}>{t("重新批准原目标并重试")}</button>}</div>{(notation.error||notation.job.error)&&<p role="alert" className="nr-error">{m((notation.error||notation.job.error?.message)??'')}</p>}</div>}
      <button disabled={busy||notationHistory?.loading} onClick={()=>void controller.refreshNotationExportJobs()}>{t("刷新谱面导出历史")}</button>
      <p className="hint">{t("查看已保存任务不会重新计算；仅失败、取消或中断任务可在原分支明确重试。重试保留原快照、标题、谱号与文件名，重新批准原目录。")}</p>
      {notationHistory?.loading&&<p role="status">{t("正在读取谱面导出历史…")}</p>}{notationHistory?.error&&<p role="alert" className="nr-error">{m((notationHistory.error)??'')}</p>}
      {notationHistory&&!notationHistory.loading&&!notationHistory.error&&!notationHistory.items.length&&<p>{t("当前工程尚无已保存的谱面导出任务。")}</p>}
      {notationHistory?.items.map(job=><div className="nr-notice" key={job.job_id}><p>{job.request?.notation.title} · {job.status==='completed'?t("已完成"):job.status==='failed'?t("失败"):job.status==='cancelled'?t("已取消"):job.status==='interrupted'?t("已中断"):t("执行中")}</p><details><summary>{t("任务与固定版本")}</summary><p>{t("任务 {value0}",{value0:job.job_id})}</p><p>{t("固定版本 {value0}",{value0:job.revision_id})}</p></details><button disabled={busy||controller.state.notationPreparing||activeNotation&&notation?.job.job_id!==job.job_id} onClick={()=>void notationAction('refresh',job.job_id)}>{t("查看固定谱面任务")}</button></div>)}
      {notationHistory?.hasMore&&<p className="hint">{t("仅显示最近20项；更早任务仍保存在本地库中。")}</p>}
    </section>}
  </div>;
}
