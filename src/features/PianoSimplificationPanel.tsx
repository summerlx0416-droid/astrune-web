import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {uid,type Project} from '../domain/model';
import type {NoteDocument,PerformanceNote} from '../score/types';
import type {ArrangementConflict,NoteArrangementRecord} from '../score/arrangement-types';
import type {
  PianoProtectionReason,PianoSimplificationCommand,PianoSimplificationRecord,
  PreparedPianoSimplification,
} from '../score/piano-simplification-types';
import {canonicalJson} from '../score/arrangement-common';
import {preparePianoSimplification,pianoSimplificationDocumentHash} from '../score/piano-simplification-workflow';

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}

/** Only known system-error envelopes are unpacked; captured user values stay verbatim. */
function displayMessage(source: string | null | undefined): string {
  if (!source) return '';
  const prefixes = [
    '提交失败，输入已保留：', '保存结果尚未确认，输入已保留：', '高级配置未应用：',
    '结果回读未通过：', '候选提交失败：', '简谱包导出失败：',
    '来源文档无效：', '来源检查未完成，不能判定输入无效或发布候选：',
    '音符来源无效：', '结果文档校验失败：', '派生结果未通过文档校验：',
    '固定钢琴规则无效，未能评估：', '当前音符文档无效，未能评估：',
    '当前左右手绑定无效，未能评估：', '实际按键约束分析未完成：',
  ];
  for (const prefix of prefixes) {
    if (source.startsWith(prefix)) return t(prefix + '{error}', {error: m(source.slice(prefix.length))});
  }
  const suffix = '。本次结果未显示为已记录；保持原填写内容重试会沿用同一请求，也可先刷新历史。';
  if (source.endsWith(suffix)) return t('{error}' + suffix, {error: m(source.slice(0, -suffix.length))});
  const physicalWindow = /^(.*) 物理窗口延续至(.+)秒，报告区间显示到曲尾。$/.exec(source);
  if (physicalWindow) return t('{message} 物理窗口延续至{end}秒，报告区间显示到曲尾。', {message: m(physicalWindow[1]), end: physicalWindow[2]});
  return m(source);
}


type Props={project:Project;disabled?:boolean;onSimplify:(command:PianoSimplificationCommand)=>Promise<unknown>;onBusyChange?:(busy:boolean)=>void};
type Draft={start:string;end:string;mode:'bass-only'|'sparse-bass';protectedText:string;name:string};
type Bound={
  prepared:PreparedPianoSimplification;binding:string;before:NoteDocument;
  projectId:string;branchId:string;documentId:string;arrangementId:string;version:number;
};
type Pending={token:number;phase:'sending'|'readback';bound:Bound};
const PAGE_SIZE=20;
const protectionLabels:Record<PianoProtectionReason,string>={
  right:'右手', 'other-voice':'其他声部', outside:'选区外', 'cross-boundary':'跨越选区边界',
  explicit:'额外指定保护', 'modified-or-added':'手工改动或新增', 'kept-bass':'保留的低音',
};
const protectionOrder:PianoProtectionReason[]=['right','other-voice','outside','cross-boundary','explicit','modified-or-added','kept-bass'];

function errorText(error:unknown){return error instanceof Error?error.message:String(error);}
function pitchName(pitch:number){return ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][pitch%12]+(Math.floor(pitch/12)-1);}
function noteLabel(note:PerformanceNote|undefined){
  return note?pitchName(note.pitch)+(note.pitchCents?' '+(note.pitchCents>0?'+':'')+String(note.pitchCents)+'音分':'')+' · '+String(note.startSec)+'—'+String(note.startSec+note.durationSec)+'秒':'原音符信息暂不可见';
}
function tokens(text:string):string[]{return text.trim()?text.trim().split(/[\s,，]+/):[];}
function protectedIds(text:string,known:Map<string,PerformanceNote>):string[]{
  if(text.length>2000000)throw new Error('额外保护列表过长，请减少输入');
  const ids=tokens(text),seen=new Set<string>();
  if(ids.length>50000)throw new Error('额外保护列表最多50000项');
  for(const id of ids){
    if(!known.has(id))throw new Error('保护音符 ID“'+id.slice(0,100)+'”不属于当前文档；本次不会忽略它，请核对后重试');
    if(seen.has(id))throw new Error('保护音符 ID“'+id+'”重复，请保留一项');
    seen.add(id);
  }
  return ids;
}
function parseRange(draft:Draft,duration:number){
  if(!draft.start.trim()||!draft.end.trim())throw new Error('请明确填写简化范围的开始和结束秒数');
  const startSec=Number(draft.start),endSec=Number(draft.end);
  if(!Number.isFinite(startSec)||!Number.isFinite(endSec)||startSec<0||endSec<=startSec||endSec>duration)
    throw new Error('范围须在当前文档内，开始不早于0，结束晚于开始');
  return {startSec,endSec};
}
function readback(project:Project,bound:Bound):'missing'|'confirmed'|'mismatch'{
  if(project.id!==bound.projectId||project.activeBranchId!==bound.branchId)return 'mismatch';
  if(project.version<=bound.version)return 'missing';
  const command=bound.prepared.command,expected=bound.prepared.record;
  const composition=project.branches.find(b=>b.id===bound.branchId)?.working;
  if(!expected||composition?.noteDocument?.id!==bound.documentId||composition.noteArrangement?.id!==bound.arrangementId)return 'mismatch';
  const source=project.revisions.find(r=>r.id===command.sourceRevisionId);
  const result=project.revisions.find(r=>r.id===command.resultRevisionId);
  const currentRecord=composition.pianoSimplifications?.find(r=>r.id===command.simplificationId);
  const resultRecord=result?.composition.pianoSimplifications?.find(r=>r.id===command.simplificationId);
  if(!source||!result||!currentRecord||!resultRecord)return 'missing';
  if(source.kind!=='snapshot'||result.kind!=='snapshot'||source.branchId!==bound.branchId||result.branchId!==bound.branchId||
    result.parentRevisionId!==source.id||source.composition.noteDocument?.id!==bound.documentId||
    result.composition.noteDocument?.id!==bound.documentId)return 'mismatch';
  try{
    if(canonicalJson(currentRecord)!==canonicalJson(expected)||canonicalJson(resultRecord)!==canonicalJson(expected))return 'mismatch';
    if(pianoSimplificationDocumentHash(source.composition.noteDocument)!==command.expectedDocumentHash||
      pianoSimplificationDocumentHash(result.composition.noteDocument)!==expected.resultDocumentHash)return 'mismatch';
  }catch{return 'mismatch';}
  return 'confirmed';
}
function Pager({page,count,onChange,label,size=PAGE_SIZE}:{page:number;count:number;onChange:(page:number)=>void;label:string;size?:number}){
  useLocale();
  const pages=Math.ceil(count/size);if(pages<=1)return null;
  return <div className="nr-actions"><button type="button" disabled={page<=0} onClick={()=>onChange(page-1)}>{t("上一页{value1}", {value1: uiValue(m(label))})}</button>
    <span>{page+1} / {pages}</span><button type="button" disabled={page+1>=pages} onClick={()=>onChange(page+1)}>{t("下一页{value1}", {value1: uiValue(m(label))})}</button></div>;
}
function NoteIds({ids}:{ids:string[]}){
  useLocale();
  const [page,setPage]=useState(0),size=50;
  if(!ids.length)return <p className="hint">{t("未指定单个音符，请查看所述区间。")}</p>;
  return <details><summary>{t("涉及音符 ID（{value1}个）", {value1: uiValue(ids.length)})}</summary>
    <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{ids.slice(page*size,(page+1)*size).join('\n')}</pre>
    <Pager page={page} count={ids.length} size={size} onChange={setPage} label="ID"/>
  </details>;
}
function ConflictList({title,conflicts}:{title:string;conflicts:ArrangementConflict[]}){
  useLocale();
  const [page,setPage]=useState(0);
  return <details><summary>{t("{value1}：错误{value2}项，待复核{value3}项", {value1: uiValue(title), value2: uiValue(conflicts.filter(c=>c.severity==='error').length), value3: uiValue(conflicts.filter(c=>c.severity==='review').length)})}</summary>
    {!conflicts.length&&<p className="hint">{t("这次检查未列出冲突，仍需人工复核。")}</p>}
    <ol start={page*PAGE_SIZE+1}>{conflicts.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE).map((c,i)=><li key={page*PAGE_SIZE+i}>
      <p><strong>{c.severity==='error'?t("错误"):t("需复核")}</strong>{t(" · {value1}—{value2}秒：{value3}", {value1: uiValue(String(c.startSec)), value2: uiValue(String(c.endSec)), value3: uiValue(displayMessage(c.message))})}</p>
      <NoteIds ids={c.noteIds}/>
      {!!c.suggestions.length&&<ul aria-label={t("处理建议")}>{c.suggestions.map((s,j)=><li key={j}>{m(s)}</li>)}</ul>}
    </li>)}</ol>
    <Pager page={page} count={conflicts.length} onChange={setPage} label={t("冲突")}/>
  </details>;
}
function PreviewDetails({bound}:{bound:Bound}){
  useLocale();
  const [removedPage,setRemovedPage]=useState(0),[protectedPage,setProtectedPage]=useState(0);
  const preview=bound.prepared.preview;
  const beforeNotes=useMemo(()=>new Map(bound.before.notes.map(n=>[n.id,n])),[bound.before]);
  return <div>
    <p>{t("本次拟删除")}<strong>{preview.removed.length}</strong>{t("个音符，保留或保护")}<strong>{preview.protectedNotes.length}</strong>{t("个音符。")}</p>
    <ul className="hint">{protectionOrder.map(reason=><li key={reason}>{m(protectionLabels[reason])}: {preview.protectedSummary[reason]}</li>)}</ul>
    <details><summary>{t("拟删除的音符（{value1}个）", {value1: uiValue(preview.removed.length)})}</summary>
      <ol start={removedPage*PAGE_SIZE+1}>{preview.removed.slice(removedPage*PAGE_SIZE,(removedPage+1)*PAGE_SIZE).map(item=><li key={item.noteId}>
        <p>{t("{value1} · {value2}：{value3}", {value1: uiValue(m(noteLabel(beforeNotes.get(item.noteId)))), value2: uiValue(item.role==='bass'?t("低音"):t("伴奏")), value3: uiValue(m(item.reason))})}</p>
        <details><summary>{t("音符与和声段标识")}</summary><p className="hint" style={{overflowWrap:'anywhere'}}>{t("音符 ID：{value1}", {value1: uiValue(item.noteId)})}<br/>{t("和声段 ID：{value1}", {value1: uiValue(item.harmonyId)})}</p></details>
      </li>)}</ol>
      <Pager page={removedPage} count={preview.removed.length} onChange={setRemovedPage} label={t("删除")}/>
    </details>
    <details><summary>{t("保留与保护的音符（{value1}个）", {value1: uiValue(preview.protectedNotes.length)})}</summary>
      <ol start={protectedPage*PAGE_SIZE+1}>{preview.protectedNotes.slice(protectedPage*PAGE_SIZE,(protectedPage+1)*PAGE_SIZE).map(item=><li key={item.noteId}>
        <p>{m(noteLabel(beforeNotes.get(item.noteId)))} · {m(protectionLabels[item.reason])}</p>
        <p className="hint" style={{overflowWrap:'anywhere'}}>{t("音符 ID：{value1}", {value1: uiValue(item.noteId)})}</p>
      </li>)}</ol>
      <Pager page={protectedPage} count={preview.protectedNotes.length} onChange={setProtectedPage} label={t("保护")}/>
    </details>
    <ConflictList title={t("简化前的实际检查")} conflicts={preview.beforeConflicts}/>
    <ConflictList title={t("简化后的实际检查")} conflicts={preview.afterConflicts}/>
    <p className="hint">{t("检查中的错误仍需处理；保存只保留本次简化草稿，不保证真人可演奏。分页只改变显示，不改变删除或保护列表。")}</p>
    {bound.before.score&&!preview.document.score&&<p className="hint">{t("这次删音会使原量化谱面失效；保存后需重新量化再导出乐谱。")}</p>}
  </div>;
}
function SavedRecords({project,records}:{project:Project;records:PianoSimplificationRecord[]}){
  useLocale();
  const [page,setPage]=useState(0),current=Math.min(page,Math.max(0,Math.ceil(records.length/PAGE_SIZE)-1));
  if(!records.length)return null;
  return <details><summary>{t("本分支已保存的局部简化记录（{value1}次）", {value1: uiValue(records.length)})}</summary>
    <p className="hint">{t("下列记录说明各次生成时的结果；之后的手工编辑不会被这些记录替换，也不代表当前约束仍满足。")}</p>
    <ol start={current*PAGE_SIZE+1}>{records.slice(current*PAGE_SIZE,(current+1)*PAGE_SIZE).map(record=><li key={record.id}>
      <p>{t("{value1} · {value2}—{value3}秒 ·{value4} · 删除{value5}音。", {value1: uiValue(project.revisions.find(r=>r.id===record.resultRevisionId)?.name??t("左手局部简化")), value2: uiValue(record.request.startSec), value3: uiValue(record.request.endSec), value4: uiValue(record.request.mode==='bass-only'?t("只保留低音"):t("每段保留首个低音")), value5: uiValue(record.removed.length)})}</p>
      <p className="hint">{t("当次简化后仍有{value1}项错误，均需复核。", {value1: uiValue(record.afterConflicts.filter(c=>c.severity==='error').length)})}</p>
      <details><summary>{t("固定结果标识")}</summary><p className="hint" style={{overflowWrap:'anywhere'}}>{t("记录 ID：{value1}", {value1: uiValue(record.id)})}<br/>{t("结果快照 ID：{value1}", {value1: uiValue(record.resultRevisionId)})}</p></details>
    </li>)}</ol><Pager page={current} count={records.length} onChange={setPage} label={t("保存记录")}/>
  </details>;
}

/** Parent key: library root/id + project/branch/document. The callback must guard
 * that owner and the captured version, reject failures, and retry the same command id. */
export function PianoSimplificationPanel(props:Props){
  useLocale();
  const composition=props.project.branches.find(b=>b.id===props.project.activeBranchId)?.working;
  const document=composition?.noteDocument,arrangement=composition?.noteArrangement;
  if(!document||composition?.category!=='piano'||arrangement?.request.kind!=='piano'||!arrangement.pianoHands?.leftVoiceId)return null;
  return <PianoSimplificationEditor key={JSON.stringify([props.project.id,props.project.activeBranchId,document.id])}
    {...props} document={document} arrangement={arrangement} records={composition.pianoSimplifications??[]}/>;
}
function PianoSimplificationEditor({project,disabled=false,onSimplify,onBusyChange,document,arrangement,records}:Props&{
  document:NoteDocument;arrangement:NoteArrangementRecord;records:PianoSimplificationRecord[];
}){
  useLocale();
  const [draft,setDraft]=useState<Draft>({start:'0',end:'',mode:'bass-only',protectedText:'',name:''});
  const [preview,setPreview]=useState<Bound|null>(null),[pending,setPending]=useState<Pending|null>(null);
  const [busy,setBusy]=useState(false),[issue,setIssue]=useState(''),[status,setStatus]=useState('');
  const [notePage,setNotePage]=useState(0);
  const previewRef=useRef<Bound|null>(null),pendingRef=useRef<Pending|null>(null),lock=useRef(false),serial=useRef(0),live=useRef(false);
  const leftId=arrangement.pianoHands?.leftVoiceId,left=document.voices.find(v=>v.id===leftId);
  const knownNotes=useMemo(()=>new Map(document.notes.map(n=>[n.id,n])),[document.notes,project.version]);
  const documentIdentity=useMemo(()=>{
    try{return {hash:pianoSimplificationDocumentHash(document),issue:''};}
    catch(error){return {hash:'',issue:errorText(error)};}
  },[document,document.score,project.version]);
  const arrangementIdentity=useMemo(()=>canonicalJson(arrangement),[arrangement,project.version]);
  const binding=useMemo(()=>canonicalJson([project.id,project.activeBranchId,project.version,document.id,documentIdentity.hash,arrangementIdentity,draft]),
    [project.id,project.activeBranchId,project.version,document.id,documentIdentity.hash,arrangementIdentity,draft]);
  const latest=useRef({project,disabled,onSimplify,binding,documentHash:documentIdentity.hash});
  latest.current={project,disabled,onSimplify,binding,documentHash:documentIdentity.hash};
  const range=useMemo(()=>{
    try{return {...parseRange(draft,document.durationSec),issue:''};}
    catch(error){return {startSec:0,endSec:0,issue:errorText(error)};}
  },[draft.start,draft.end,document.durationSec]);
  const listedNotes=useMemo(()=>document.notes.filter(note=>note.voiceId===leftId&&
    (!!range.issue||(note.startSec<range.endSec&&note.startSec+note.durationSec>range.startSec))),
    [document.notes,leftId,range.startSec,range.endSec,range.issue,project.version]);
  const selectedIds=useMemo(()=>new Set(tokens(draft.protectedText)),[draft.protectedText]);
  const visiblePage=Math.min(notePage,Math.max(0,Math.ceil(listedNotes.length/PAGE_SIZE)-1));
  const contextIssue=!left?'当前记录中的左手声部已不存在，请先修正声部归属':documentIdentity.issue;
  const current=!!preview&&preview.binding===binding;
  const canSubmit=current&&!!preview?.prepared.record&&preview.prepared.preview.changed&&preview.prepared.preview.removed.length>0;
  const locked=disabled||busy||pending!==null;
  const ownBusy=busy||pending!==null;
  const busyChangeRef=useRef(onBusyChange);
  busyChangeRef.current=onBusyChange;
  useEffect(()=>{onBusyChange?.(ownBusy);},[onBusyChange,ownBusy]);
  useEffect(()=>()=>{busyChangeRef.current?.(false);},[]);

  function invalidate(message=''){
    const had=previewRef.current!==null;previewRef.current=null;setPreview(null);setIssue('');
    setStatus(message||(had?'输入已变化，请重新预览。':''));
  }
  function edit(update:(previous:Draft)=>Draft){
    if(lock.current||pendingRef.current||latest.current.disabled)return;
    invalidate();setDraft(update);
  }
  function change(update:Partial<Draft>){edit(previous=>({...previous,...update}));}
  function protect(id:string,checked:boolean){
    edit(previous=>{
      const ids=tokens(previous.protectedText);
      return {...previous,protectedText:(checked?(ids.includes(id)?ids:[...ids,id]):ids.filter(value=>value!==id)).join('\n')};
    });
  }
  function finish(request:Pending,message:string,error=false){
    if(!live.current||pendingRef.current?.token!==request.token)return;
    pendingRef.current=null;lock.current=false;setPending(null);setBusy(false);previewRef.current=null;setPreview(null);
    setIssue(error?message:'');setStatus(error?'':message);
  }
  useEffect(()=>{
    live.current=true;return()=>{live.current=false;serial.current++;previewRef.current=null;pendingRef.current=null;lock.current=false;};
  },[]);
  useEffect(()=>{setNotePage(0);},[draft.start,draft.end,document.id,leftId,project.version]);
  useLayoutEffect(()=>{
    const request=pendingRef.current;
    if(request?.phase==='readback'){
      const result=readback(project,request.bound);
      if(result==='confirmed'){
        const same=latest.current.documentHash===request.bound.prepared.record?.resultDocumentHash;
        finish(request,'已从工程回读确认这次简化的结果快照和保存记录。'+(same?'仍需人工复核。':'当前文档还包含后续改动，请以当前文档为准。'));return;
      }
      if(result==='mismatch'||binding!==request.bound.binding){
        finish(request,'工程已变化，尚未确认本次结果；输入已保留，请核对当前文档后重新预览。',true);return;
      }
    }
    const old=previewRef.current;
    if(old&&old.binding!==binding)invalidate('工程、文档或设置已变化，请重新预览。');
  });
  function makePreview(){
    if(lock.current||pendingRef.current||latest.current.disabled)return;
    lock.current=true;setBusy(true);invalidate();
    try{
      if(contextIssue)throw new Error(contextIssue);
      const {startSec,endSec}=parseRange(draft,document.durationSec);
      if(draft.mode!=='bass-only'&&draft.mode!=='sparse-bass')throw new Error('请选择支持的简化方式');
      const protectedNoteIds=protectedIds(draft.protectedText,knownNotes);
      const name=draft.name.trim()||'左手局部简化 '+String(startSec)+'—'+String(endSec)+'秒';
      if(!name||name.length>180)throw new Error('简化名称须为1—180字');
      const command:PianoSimplificationCommand={expectedDocumentHash:documentIdentity.hash,
        sourceRevisionId:uid(),resultRevisionId:uid(),simplificationId:uid(),name,
        request:{startSec,endSec,mode:draft.mode,protectedNoteIds}};
      const prepared=preparePianoSimplification(project,command);
      const bound:Bound={prepared,binding,before:structuredClone(document),projectId:project.id,branchId:project.activeBranchId,
        documentId:document.id,arrangementId:arrangement.id,version:project.version};
      previewRef.current=bound;setPreview(bound);
      setStatus(!prepared.preview.changed||!prepared.record?'没有实际删除音符，本次不能提交；请查看保留原因。':
        '预览已固定，尚未保存。即使仍有检查错误，也可保存为待处理草稿。');
    }catch(error){setIssue(errorText(error));setStatus('预览未生成，输入已保留。');}
    finally{lock.current=false;setBusy(false);}
  }
  async function submit(){
    const bound=previewRef.current,now=latest.current;
    if(lock.current||pendingRef.current||now.disabled)return;
    if(!bound||bound.binding!==now.binding){invalidate('预览已失效，请重新预览。');return;}
    if(!bound.prepared.preview.changed||!bound.prepared.preview.removed.length||!bound.prepared.record){setIssue('没有实际删除音符，不能提交。');return;}
    const request:Pending={token:++serial.current,phase:'sending',bound};
    pendingRef.current=request;lock.current=true;setBusy(true);setPending(request);setIssue('');setStatus('正在保存这次固定的简化草稿…');
    const dispatch=now.onSimplify;
    try{
      // Reuse the complete command. No new IDs, hash, range or preparation on retry.
      await dispatch(structuredClone(bound.prepared.command));
      if(!live.current||pendingRef.current?.token!==request.token)return;
      const waiting:Pending={...request,phase:'readback'};pendingRef.current=waiting;setPending(waiting);
      setStatus('请求已返回，等待工程回读；尚未确认保存。');
    }catch(error){
      if(!live.current||pendingRef.current?.token!==request.token)return;
      if(readback(latest.current.project,bound)==='confirmed'){
        finish(request,'请求回复未能完整返回，但已从工程确认固定结果和简化记录已保存；仍需人工复核。');return;
      }
      pendingRef.current=null;lock.current=false;setPending(null);setBusy(false);
      setIssue('保存结果尚未确认，输入已保留：'+errorText(error));setStatus('工程未变化时，可用同一预览和同一请求重试。');
      if(latest.current.binding!==bound.binding){previewRef.current=null;setPreview(null);setStatus('工程已变化，请重新预览。');}
    }
  }

  return <section className="category-config" aria-label={t("钢琴左手局部简化")} aria-busy={busy||pending!==null}>
    <h3>{t("简化当前钢琴左手的指定片段")}</h3>
    <p className="hint">{t("当前左手：{value1}。只处理所选片段；右手及需要保护的音符由实际预览列出。保存仍在当前分支，并保留简化前后的固定版本。", {value1: uiValue(left?.name??t("声部暂不可用"))})}</p>
    <p className="hint">{t("手工改动或新增的音符不会被本次规则替换；结果仍需人工复核，不保证真人可演奏。")}</p>
    <fieldset disabled={locked} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <legend>{t("选择简化范围与规则")}</legend>
      <div className="config-fields">
        <label className="field"><span>{t("开始（秒）")}</span><input type="number" min="0" max={document.durationSec} step="0.001" value={draft.start} onChange={e=>change({start:e.target.value})}/></label>
        <label className="field"><span>{t("结束（秒）")}</span><input type="number" min="0" max={document.durationSec} step="0.001" value={draft.end} onChange={e=>change({end:e.target.value})}/></label>
        <label className="field"><span>{t("简化方式")}</span><select value={draft.mode} onChange={e=>change({mode:e.target.value as Draft['mode']})}>
          <option value="bass-only">{t("只保留低音")}</option><option value="sparse-bass">{t("每个和声段仅保留选区内首个低音")}</option>
        </select></label>
        <label className="field" style={{flex:1}}><span>{t("简化名称（留空按范围命名）")}</span><input maxLength={180} value={draft.name} onChange={e=>change({name:e.target.value})}/></label>
      </div>
      <p className="hint">{t("当前文档0—{value1}秒。保护规则优先，因此实际删除与保留数量以点击预览后的清单为准。", {value1: uiValue(String(document.durationSec))})}</p>
      <label className="field"><span>{t("额外保护音符 ID（可留空，每行一个，或用空格、逗号分隔）")}</span>
        <textarea rows={3} maxLength={2000000} spellCheck={false} value={draft.protectedText} onChange={e=>change({protectedText:e.target.value})}/>
      </label>
      <p className="hint">{t("也可在下方勾选音符，ID会同步到上方。不存在或重复的ID会明确报错，整次预览不会忽略它们。")}</p>
      <details><summary>{t("选择额外保护的左手音符（当前列表{value1}个）", {value1: uiValue(listedNotes.length)})}</summary>
        <p className="hint">{t("{value1}翻页不改变已有保护选择。", {value1: uiValue(range.issue?t("范围尚未填完整，先显示当前全部左手音符。"):t("下列为与所选范围相交的左手音符。"))})}</p>
        {!listedNotes.length&&<p className="hint">{t("当前列表没有左手音符；可先核对范围。")}</p>}
        <ol start={visiblePage*PAGE_SIZE+1}>{listedNotes.slice(visiblePage*PAGE_SIZE,(visiblePage+1)*PAGE_SIZE).map(note=><li key={note.id}>
          <label><input type="checkbox" checked={selectedIds.has(note.id)} onChange={e=>protect(note.id,e.target.checked)}/>{t("{value1}额外保护 {value2}", {value1: uiValue(' '), value2: uiValue(m(noteLabel(note)))})}</label>
          <details><summary>{t("查看音符 ID")}</summary><p className="hint" style={{overflowWrap:'anywhere'}}>{note.id}</p></details>
        </li>)}</ol><Pager page={visiblePage} count={listedNotes.length} onChange={setNotePage} label={t("左手音符")}/>
      </details>
    </fieldset>
    {!!contextIssue&&<p className="nr-error" role="alert">{displayMessage(contextIssue)}</p>}
    <div className="nr-actions">
      <button type="button" disabled={locked||!!contextIssue} onClick={makePreview}>{t("预览局部简化")}</button>
      <button type="button" className="primary" disabled={locked||!canSubmit} onClick={()=>void submit()}>{t("保存这次简化草稿")}</button>
      {pending&&<span>{pending.phase==='sending'?t("正在提交…"):t("等待固定结果和保存记录读回…")}</span>}
    </div>
    {!!issue&&<p className="nr-error" role="alert">{displayMessage(issue)}</p>}
    {!!status&&<p className="nr-status" role="status" aria-live="polite">{displayMessage(status)}</p>}
    {current&&preview&&<div aria-label={t("固定局部简化预览")}>
      <h4>{preview.prepared.command.name}</h4>
      <p className="hint">{t("固定范围{value1}—{value2}秒； 额外指定保护{value3}个音符。尚未提交到工程。", {value1: uiValue(preview.prepared.command.request.startSec), value2: uiValue(preview.prepared.command.request.endSec), value3: uiValue(preview.prepared.command.request.protectedNoteIds.length)})}</p>
      <PreviewDetails key={preview.prepared.command.simplificationId} bound={preview}/>
    </div>}
    <SavedRecords project={project} records={records}/>
  </section>;
}
