import {t, m, LANGUAGES, setLocale, localeTag, type Locale} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {uid, working, type Project} from '../../src/domain/model';
import type {TaskIntakeIntent} from '../../src/domain/task-intake';
import type {LibraryAsset} from '../../src/storage/desktop';
import type {WorkbenchController} from '../../src/features/controller';
import {useAudioClock, useBlobUrl} from '../../src/features/hooks';
import {arrangementSources} from '../../src/score/arrangement-workflow';
import type {ArrangeCommand} from '../../src/score/arrangement-types';
import type {PianoSimplificationCommand} from '../../src/score/piano-simplification-types';
import {renderJianpu} from '../../src/score/jianpu';
import type {JianpuOptions, JianpuScore} from '../../src/score/guzheng-types';
import type {LocalDownloads} from './local/downloads';
import {DuneDecoration, Glyph, Guide, Modal, Welcome} from './WorkbenchChrome';
import {deferFeature} from './deferred-feature';
import {BotanicalSpecimen} from './BotanicalSpecimen';
import {Mp4ToMp3} from './Mp4ToMp3';

const NotesWorkspace = deferFeature(async () => ({default: (await import('../../src/features/NotesWorkspace')).NotesWorkspace}));
const ArrangementPanel = deferFeature(async () => ({default: (await import('../../src/features/ArrangementPanel')).ArrangementPanel}));
const PianoSimplificationPanel = deferFeature(async () => ({default: (await import('../../src/features/PianoSimplificationPanel')).PianoSimplificationPanel}));
const GuzhengPanel = deferFeature(async () => ({default: (await import('../../src/features/GuzhengPanel')).GuzhengPanel}));

type MusicPage = 'notes' | 'game' | 'piano' | 'guzheng';
type Page = MusicPage | 'converter';
const musicPages: {id: MusicPage; number: string; title: string; detail: string}[] = [
  {id: 'notes', number: '01', title: '原曲与校订', detail: '转录与校订音符'},
  {id: 'game', number: '02', title: '游戏谱', detail: '原神预设与自定义键位'},
  {id: 'piano', number: '03', title: '钢琴谱', detail: '旋律与双手编配'},
  {id: 'guzheng', number: '04', title: '古筝谱', detail: '弦位、技法与简谱'},
];
const pages: {id: Page; number: string; title: string; detail: string}[] = [...musicPages,
  {id: 'converter', number: '05', title: 'MP4 转 MP3', detail: '提取视频中的声音'},
];
const gamePresetIds = ['genshin-windsong-lyre', 'genshin-floral-zither'];
function message(error: unknown) {return error instanceof Error ? error.message : String(error);}

function EmptyMusicPage({page, ready, locked, onCreate, onRestore}: {
  page: Exclude<MusicPage, 'notes'>; ready: boolean; locked: boolean; onCreate: () => void; onRestore: () => void;
}) {
  const descriptions = {game: '把校订后的音符映射为游戏键位，预览音域与连按冲突。', piano: '从校订版本制作钢琴旋律或双手编配，逐段查看并调整。', guzheng: '按弦位与技法制作古筝谱，并生成独立简谱。'};
  const current = musicPages.find(item => item.id === page)!;
  return <section className="web-empty-music" aria-labelledby={`web-empty-${page}-title`}>
    <span className="web-eyebrow">{current.number} {t("/ 制作乐谱")}</span><h1 id={`web-empty-${page}-title`}>{t(current.title)}</h1><p className="web-empty-description">{t(descriptions[page])}</p>
    <div className="web-empty-prerequisite"><span>{t("开始之前")}</span><p>{t('先打开原曲工程，完成音符校订并保存校订版本，再选择这个固定来源制作{type}。', {type: t(current.title)})}</p></div>
    <div className="web-actions"><button className="primary" disabled={!ready || locked} onClick={onCreate}>{ready ? t("选择原曲，开始校订") : t("正在读取本机工程…")}<Glyph name="arrow"/></button>
      <button className="web-text-button" disabled={!ready || locked} onClick={onRestore}>{t("恢复已有工程")}</button></div>
    <p className="hint">{t("已有工程也可以从左侧“我的工程”打开。")}</p>
  </section>;
}

function NewProject({controller, onClose, onCreated}: {controller: WorkbenchController; onClose: () => void; onCreated: () => void}) {
  const [source, setSource] = useState<LibraryAsset | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fixed = useRef<TaskIntakeIntent | null>(null);
  async function choose(kind: 'audio' | 'midi') {
    setBusy(true); setError('');
    try {
      const selected = await controller.chooseIntakeLocal(kind);
      if (selected) {setSource(selected); setName(selected.name.replace(/\.[^.]+$/, '')); fixed.current = null;}
    } catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  async function create() {
    if (!source || !name.trim()) return;
    setBusy(true); setError('');
    try {
      const libraryId = controller.state.desktopStatus?.library_id;
      if (!libraryId) throw new Error('本机工作区尚未就绪，请稍后重试。');
      fixed.current ??= {name: name.trim(), target: 'transcribe', template: 'light',
        source: {kind: 'library', revisionId: source.revision_id, origin: 'local'}, libraryId, operationId: uid()};
      await controller.startIntake(fixed.current); onCreated();
    } catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  return <Modal title={t("导入原曲")} titleId="new-project-title" busy={busy} onClose={onClose}>
    <p>{t("文件在此浏览器读取、计算与生成，不上传服务器。请选择有权使用的音频；MIDI 可直接进入音符校订。")}</p>
    <div className="web-intake-options web-actions"><button className="primary" data-modal-autofocus disabled={busy} onClick={() => void choose('audio')}>{t("选择本机音频")}<Glyph name="plus"/></button>
      <button disabled={busy} onClick={() => void choose('midi')}>{t("选择本机 MIDI")}</button></div>
    {source && <div className="web-selected-source"><strong>{source.name}</strong><span>{source.kind === 'audio' ? t("{v0} 秒", {v0: source.duration_sec.toFixed(2)}) : t("MIDI 音符素材")} {t("· 已在本机读取")}</span>
      <label className="field"><span>{t("工程名称")}</span><input autoFocus maxLength={200} value={name} disabled={busy} onChange={event => {setName(event.target.value); fixed.current = null;}}/></label></div>}
    <p className="hint">{t("先保留只读原始结果，再创建校订分支。当前单次转录片段最多 180 秒。")}</p>
    {busy && <p role="status">{t("正在处理，请稍候…")}</p>}{error && <p role="alert" className="nr-error">{m(error)}</p>}
    <div className="web-dialog-footer"><button className="primary" disabled={busy || !source || !name.trim()} onClick={() => void create()}>{t("创建原曲工程")}</button></div>
  </Modal>;
}

function SourcePlayer({controller, project}: {controller: WorkbenchController; project: Project}) {
  const assets = Object.values(project.assets).filter(asset => asset.kind === 'audio');
  const [selected, setSelected] = useState('');
  const asset = assets.find(item => item.id === selected) ?? assets[0];
  const url = useBlobUrl(asset ? controller.blobs.get(asset.id) : undefined);
  const nativeAudio=useRef<HTMLAudioElement>(null);
  useEffect(()=>{const node=nativeAudio.current;return()=>node?.pause();},[asset?.id]);
  useEffect(()=>{if(controller.state.noteAudition?.preparing||controller.engine.playing)nativeAudio.current?.pause();},[controller,controller.state.noteAudition?.preparing,controller.engine.playing]);
  if (!assets.length) return null;
  return <details className="web-source-player"><summary>{t("原音频试听")}</summary><div className="web-actions">
    <label className="field"><span>{t("试听来源")}</span><select value={asset?.id ?? ''} onChange={event => setSelected(event.target.value)}>{assets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    {url ? <audio ref={nativeAudio} key={asset?.id} controls preload="metadata" src={url} onPlay={event=>{controller.cancelNoteAudition();document.querySelectorAll<HTMLMediaElement>('.flowshell audio').forEach(node=>{if(node!==event.currentTarget)node.pause();});}}/> : <p>{t("音频仍在读取，请稍候。")}</p>}
  </div><p className="hint">{t("这里播放原录音。校订后的音高与时值请在音符编辑区使用参考音色试听。")}</p></details>;
}

function JianpuExport({controller, project}: {controller: WorkbenchController; project: Project}) {
  const doc = working(project).noteDocument;
  const [title, setTitle] = useState(project.name);
  const [tonic, setTonic] = useState('');
  const [voices, setVoices] = useState<string[]>([]);
  const [bars, setBars] = useState<2 | 4>(2);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{binding: string; score: JianpuScore} | null>(null);
  const [busy, setBusy] = useState(false);
  const binding = JSON.stringify([project.id, project.version, doc?.id, title, tonic, voices, bars]);
  const current = preview?.binding === binding ? preview.score : null;
  if (!doc) return null;
  function options(): JianpuOptions {
    if (!tonic.trim() || !Number.isInteger(Number(tonic)) || Number(tonic) < 0 || Number(tonic) > 127) throw new Error('请明确填写主音 MIDI 音高（例如 C4 为 60、D4 为 62），不自动判断原调。');
    return {title, tonicMidi: Number(tonic), voiceIds: voices, barsPerLine: bars};
  }
  async function exportScore() {
    if (!current) return; setBusy(true); setError('');
    try {await controller.exportJianpu(options());} catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  return <details className="web-jianpu"><summary>{t("当前版本的简谱预览与导出")}</summary>
    <p className="hint">{t("先在音符区确认速度与拍号，再明确生成独立十六分网格谱面。简谱由所选声部和主音生成。")}</p>
    <div className="config-fields"><label className="field"><span>{t("简谱标题")}</span><input maxLength={200} value={title} onChange={event => setTitle(event.target.value)}/></label>
      <label className="field"><span>{t("主音 MIDI 音高（含八度）")}</span><input type="number" min={0} max={127} step={1} placeholder={t("如 C4 = 60")} value={tonic} onChange={event => setTonic(event.target.value)}/></label>
      <label className="field"><span>{t("每行小节")}</span><select value={bars} onChange={event => setBars(Number(event.target.value) as 2 | 4)}><option value={2}>{t("2 小节")}</option><option value={4}>{t("4 小节")}</option></select></label></div>
    <fieldset><legend>{t("明确选择声部（1—4 个）")}</legend><div className="web-actions">{doc.voices.map(voice => <label key={voice.id}><input type="checkbox" checked={voices.includes(voice.id)} disabled={!voices.includes(voice.id) && voices.length >= 4} onChange={event => setVoices(event.target.checked ? [...voices, voice.id] : voices.filter(id => id !== voice.id))}/> {voice.name}</label>)}</div></fieldset>
    <div className="web-actions"><button disabled={busy || !doc.score} onClick={() => {try {setPreview({binding, score: renderJianpu(doc, options())}); setError('');} catch (e) {setError(message(e));}}}>{t("预览简谱")}</button>
      <button disabled={busy || !current} className="primary" onClick={() => void exportScore()}>{t("导出固定简谱包")}</button></div>
    {!doc.score && <p className="hint">{t("当前版本尚未生成独立量化谱面。")}</p>}{preview && !current && <p className="hint">{t("文档或设置已变化，请重新预览。")}</p>}
    {error && <p role="alert" className="nr-error">{m(error)}</p>}
    {current && <div className="web-score-pages">{current.pages.map(page => <img key={page.index} loading="lazy" alt={t("{v0}，第 {v1} 页简谱", {v0: current.options.title, v1: page.index})} src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(page.svg)} width={page.width} height={page.height}/>)}</div>}
  </details>;
}

function Downloads({downloads, projectId, reveal}: {downloads: LocalDownloads; projectId?: string; reveal: number}) {
  const files = useSyncExternalStore(downloads.subscribe, downloads.getSnapshot);
  const [open,setOpen]=useState(false);
  const summary=useRef<HTMLElement>(null),seenFiles=useRef(new Set<string>());
  useEffect(()=>{if(!reveal)return;setOpen(true);requestAnimationFrame(()=>{summary.current?.focus();summary.current?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});},[reveal]);
  const visible=files.filter(file=>!projectId||file.projectId===projectId);
  const fileIds=visible.map(file=>file.id).join(',');
  useEffect(()=>{const ids=fileIds.split(',').filter(Boolean);if(ids.some(id=>!seenFiles.current.has(id)))setOpen(true);seenFiles.current=new Set(ids);},[fileIds]);
  return <details id="web-downloads" className="web-downloads" open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary ref={summary}><Glyph name="download"/>{t("导出与下载")}{visible.length?t(" · {count} 个文件",{count:visible.length}):''}<span className="web-summary-hint">{open?t("收起"):t("展开")}</span></summary>
    <p className="hint">{t("此处列出本次页面内生成的文件，关闭或刷新后列表会清空。请下载到设备；已下载文件不受影响。")}</p>
    {!visible.length&&<p className="hint">{t("本机生成完成后，文件会显示在这里。")}</p>}
    {visible.map(file=><div className="web-download-job" key={file.id}><div><strong>{m(file.label)}</strong><span>{t("已在本机生成")}</span></div>
      <button className="web-download-link" onClick={()=>downloads.download(file)}><span>{t('下载文件：{name}',{name:file.name})}</span><small>{(file.bytes/1024).toFixed(1)} KB</small></button>
    </div>)}
  </details>;
}

function WorkspacePages({page, active, project, controller, position, libraryIdentity, disabled, onArrange, onSimplify}: {
  page: MusicPage; active: boolean; project: Project; controller: WorkbenchController; position: number; libraryIdentity: string; disabled: boolean;
  onArrange: (command: ArrangeCommand) => Promise<unknown>; onSimplify: (command: PianoSimplificationCommand) => Promise<unknown>;
}) {
  const [visited,setVisited]=useState<MusicPage[]>([page]);
  const container=useRef<HTMLDivElement>(null);
  useEffect(()=>setVisited(previous=>previous.includes(page)?previous:[...previous,page]),[page]);
  useEffect(()=>{container.current?.querySelectorAll<HTMLAudioElement>(active?'[hidden] audio':'audio').forEach(audio=>audio.pause());},[page,active]);
  const composition=working(project);
  // Keep visited pages mounted so local notation/arrangement drafts survive navigation.
  // The parent still keys by library/project/branch; prepared previews retain their own version guards.
  return <div ref={container} className="web-workspace-pages">{musicPages.filter(item=>item.id===page||visited.includes(item.id)).map(item=><section key={item.id} hidden={item.id!==page}
    className="web-workspace-page" aria-label={t('{type}工作区', {type:t(item.title)})} data-workspace-page={item.id}>
    {item.id==='notes'?<><SourcePlayer controller={controller} project={project}/>
      <NotesWorkspace project={project} controller={controller} position={position} showArrangements={false}/>
      <JianpuExport key={composition.noteDocument?.id??'no-document'} controller={controller} project={project}/></>:
      item.id==='guzheng'?<><GuzhengPanel project={project} libraryIdentity={libraryIdentity} disabled={disabled} showPerformerReview={controller.desktop}
        onApply={async command=>{await onArrange(command);}}
        onQuantize={async gridTicks=>{const result=await controller.run('notes.quantize',{gridTicks});if(result===undefined)throw new Error(controller.state.error||'谱面量化尚未保存。');}}
        onExportJianpu={options=>controller.exportJianpu(options)}/></>:
        <><ArrangementPanel project={project} preferredTarget={item.id} fixedTarget={item.id} presetIds={gamePresetIds} disabled={disabled} onArrange={onArrange}/>
          {item.id==='piano'&&<PianoSimplificationPanel project={project} disabled={disabled} onSimplify={onSimplify}/>}</>}
  </section>)}</div>;
}

export function AdvancedWorkbench({controller, downloads, initialPage='notes',embedded=false,externalBusy=false}: {controller: WorkbenchController; downloads: LocalDownloads; initialPage?: MusicPage;embedded?:boolean;externalBusy?:boolean}) {
  const locale = useLocale();
  const [changingLanguage,setChangingLanguage] = useState(false);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const clock = useAudioClock(controller);
  const [page, setPage] = useState<Page>(initialPage);
  const [musicPage, setMusicPage] = useState<MusicPage>(initialPage);
  const [navigationRequest, setNavigationRequest] = useState(0);
  const [newOpen, setNewOpen] = useState(false);
  const [guideOpen,setGuideOpen]=useState(false),[projectQuery,setProjectQuery]=useState(''),[projectsExpanded,setProjectsExpanded]=useState(false);
  const [downloadReveal,setDownloadReveal]=useState(0),[dismissedError,setDismissedError]=useState(''),[opening,setOpening]=useState(false);
  const [initialized, setInitialized] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotName,setSnapshotName]=useState('');
  const [arranging, setArranging] = useState(false);
  const [localError, setLocalError] = useState('');
  const [notice, setNotice] = useState('');
  const pack = useRef<HTMLInputElement>(null);
  const project = state.project, library = state.desktopStatus;
  const composition = project ? working(project) : null;
  const libraryIdentity = library ? JSON.stringify([library.root, library.library_id]) : '';
  const sources = project ? arrangementSources(project) : [];
  const locked = externalBusy || state.busy || state.exporting || state.saveStatus==='saving' || arranging || opening;
  const currentPage=musicPages.find(item=>item.id===musicPage)!;
  const filteredProjects=state.projects.filter(item=>item.name.toLocaleLowerCase().includes(projectQuery.trim().toLocaleLowerCase()));
  const alertMessage=localError||state.error||state.saveError||'';
  const activeBranch=project?.branches.find(branch=>branch.id===project.activeBranchId);
  const kindName=composition?.category==='game'?'游戏谱':composition?.category==='piano'?'钢琴谱':composition?.category==='guzheng'?'古筝谱':'原曲校订';
  async function changeLanguage(value: Locale) {
    setChangingLanguage(true);
    try {await setLocale(value);} catch {setLocalError('语言暂时无法加载，请重试。');}
    finally {setChangingLanguage(false);}
  }
  useEffect(()=>{if(!alertMessage)setDismissedError('');},[alertMessage]);
  useEffect(()=>{
    const historyKey=(event:KeyboardEvent)=>{
      const target=event.target;
      if(page==='converter'||locked||newOpen||guideOpen||event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey)||!controller.state.project||
        target instanceof HTMLElement&&target.closest('input,textarea,select,[contenteditable="true"]'))return;
      const key=event.key.toLowerCase(),redo=key==='y'||key==='z'&&event.shiftKey;
      if(key!=='z'&&key!=='y')return;
      if(redo?controller.state.canRedo:controller.state.canUndo){event.preventDefault();void controller.run(redo?'history.redo':'history.undo',{});}
    };
    window.addEventListener('keydown',historyKey);return()=>window.removeEventListener('keydown',historyKey);
  },[controller,locked,newOpen,guideOpen,page]);
  useEffect(() => {if(embedded){setInitialized(true);return;}void controller.initialize().catch(error=>setLocalError(message(error))).finally(() => setInitialized(true));}, [controller,embedded]);
  useEffect(()=>{
    if(!initialized||locked)return;
    const openRequestedTask=()=>{
      if(location.hash==='#upload')setNewOpen(true);
      else if(location.hash==='#mp4-to-mp3'){setPage('converter');setNavigationRequest(value=>value+1);}
      else return;
      // Consume a reading-page handoff once; later form updates must not reopen it.
      history.replaceState(null,'',location.pathname+location.search);
    };
    openRequestedTask();window.addEventListener('hashchange',openRequestedTask);
    return()=>window.removeEventListener('hashchange',openRequestedTask);
  },[initialized,locked]);
  useEffect(()=>setSnapshotName(''),[project?.id,project?.activeBranchId]);
  useEffect(()=>{
    if(!navigationRequest)return;
    // Source: 前端知识库/02-动效交互/轻柔的叙事动效.md: stable layout, focused movement, reduced-motion support.
    const frame=requestAnimationFrame(()=>{
      const target=document.querySelector<HTMLElement>(page==='converter'?'#mp4-converter-title':!project?
        musicPage==='notes'?'#welcome-title':`#web-empty-${musicPage}-title`:musicPage==='notes'?'.web-project-heading h1':'.web-section-intro h2');
      if(!target)return;
      target.tabIndex=-1;target.focus({preventScroll:true});
      const header=document.querySelector<HTMLElement>('.web-header');
      const offset=header&&['sticky','fixed'].includes(getComputedStyle(header).position)?Math.max(0,header.getBoundingClientRect().bottom)+20:20;
      const behavior=matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
      window.scrollTo({top:Math.max(0,window.scrollY+target.getBoundingClientRect().top-offset),behavior});
      const nav=document.querySelector<HTMLElement>('.web-sidebar nav'),selected=nav?.querySelector<HTMLElement>('[aria-current="page"]');
      if(nav&&selected&&nav.scrollWidth>nav.clientWidth){
        const left=nav.scrollLeft+selected.getBoundingClientRect().left-nav.getBoundingClientRect().left-(nav.clientWidth-selected.getBoundingClientRect().width)/2;
        nav.scrollTo({left:Math.max(0,left),behavior});
      }
      if(behavior==='smooth')target.animate([{opacity:.55},{opacity:1}],{duration:220,easing:'ease-out'});
    });
    return()=>cancelAnimationFrame(frame);
  },[navigationRequest,page,musicPage,project?.id]);
  useEffect(() => {
    const changed = (event: Event) => {if (event.target instanceof HTMLElement && event.target.closest('.web-workspace input,.web-workspace textarea,.web-workspace select') && !event.target.matches('input[type="range"]')) controller.noteDraftInput(true);};
    const blurred = (event: Event) => {if (event.target instanceof HTMLElement && event.target.closest('.web-workspace input,.web-workspace textarea,.web-workspace select')) setTimeout(() => controller.noteDraftInput(false), 0);};
    const leave = (event: BeforeUnloadEvent) => {if (controller.state.project && controller.state.saveStatus !== 'saved') event.preventDefault();};
    document.addEventListener('input', changed); document.addEventListener('focusout', blurred); window.addEventListener('beforeunload', leave);
    return () => {document.removeEventListener('input', changed); document.removeEventListener('focusout', blurred); window.removeEventListener('beforeunload', leave);};
  }, [controller]);
  async function applyArrangement(command: ArrangeCommand) {
    if (!project || controller.state.project?.id !== project.id || controller.state.project.version !== project.version || controller.state.project.activeBranchId !== project.activeBranchId || controller.state.desktopStatus?.library_id !== library?.library_id || controller.state.desktopStatus?.root !== library?.root)
      throw new Error('工程或版本已变化，请重新预览。');
    setArranging(true); setLocalError('');
    try {const result = await controller.run('arrange', command); if (result === undefined) throw new Error(controller.state.error || '候选尚未保存。'); return result;}
    catch (e) {setLocalError(message(e)); throw e;} finally {setArranging(false);}
  }
  async function simplifyPiano(command: PianoSimplificationCommand) {
    const current = controller.state.project, currentLibrary = controller.state.desktopStatus;
    if (!project || !current || !library || !currentLibrary || current.id !== project.id || current.version !== project.version || current.activeBranchId !== project.activeBranchId ||
      currentLibrary.root !== library.root || currentLibrary.library_id !== library.library_id || working(current).noteDocument?.id !== composition?.noteDocument?.id)
      throw new Error('工程、分支或音符文档已变化，请重新预览左手简化。');
    setArranging(true); setLocalError('');
    try {const result = await controller.run('notes.simplifyPianoLeft', command); if (result === undefined) throw new Error(controller.state.error || '左手简化尚未保存。'); return result;}
    catch (e) {setLocalError(message(e)); throw e;} finally {setArranging(false);}
  }
  async function snapshot() {
    if (!project) return; setSavingSnapshot(true); setLocalError(''); setNotice('');
    try {
      await controller.saveNow();
      const id = await controller.run('revision.snapshot', {name:snapshotName.trim()||t('校订快照 · {v0}', {v0:new Date().toLocaleString(localeTag())})});
      if (typeof id !== 'string') throw new Error(controller.state.error || '校订快照尚未保存。');
      setNotice('校订快照已保存。可分别进入游戏谱、钢琴谱和古筝谱，选择这个固定来源生成候选；保存快照本身不代表音符或演奏效果已复核。');
    } catch (e) {setLocalError(message(e));} finally {setSavingSnapshot(false);}
  }
  function navigate(next:Page){if(next!=='converter')setMusicPage(next);else controller.cancelNoteAudition();setPage(next);setNavigationRequest(value=>value+1);setNotice('');}
  async function openProject(id:string){
    if(embedded||locked)return;setOpening(true);setLocalError('');
    try{await controller.open(id);if(controller.state.project?.id===id){navigate('notes');setProjectsExpanded(false);}}
    catch(error){setLocalError(message(error));}finally{setOpening(false);}
  }
  function showDownloads(){
    if(page==='converter'){
      const history=document.getElementById('web-mp4-history');history?.focus();history?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }else setDownloadReveal(value=>value+1);
  }
  function jumpToNotes(selector:string){
    const target=document.querySelector<HTMLElement>(`[data-workspace-page="notes"]:not([hidden]) ${selector}`);
    if(!target)return;target.tabIndex=-1;target.focus({preventScroll:true});
    target.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  return <div className="web-shell">
    <a className="web-skip-link" href="#web-main">{t("跳到工作区")}</a>
    <header className="web-header"><button className="web-brand" onClick={()=>navigate('notes')} aria-label={t("星弦 · Astrune 首页")}><span className="web-brand-name"><span className="web-wordmark">{t("星弦")}</span><span className="web-brand-separator" aria-hidden="true">·</span><span className="web-brand-latin web-latin-display" lang="en">Astrune</span></span><span className="web-brand-purpose">{t("原曲转谱工作台")}</span></button>
      <div className="web-header-actions"><span className="web-connection" data-connected={initialized} role="status">{initialized?t("本机处理"):t("正在打开本机工作区…")}</span>
        <button className="web-help-button web-text-button" onClick={()=>setGuideOpen(true)}><Glyph name="book"/>{t("使用指引")}</button>
        <button className="web-download-shortcut" onClick={showDownloads}><Glyph name="download"/>{t("下载")}</button>
        <label className="web-language" aria-busy={changingLanguage}><Glyph name="globe"/><span className="sr-only">{t('界面语言')}</span><select aria-label={t('界面语言')} disabled={changingLanguage} value={locale} onChange={event => void changeLanguage(event.target.value as Locale)}>{LANGUAGES.map(item => <option key={item.value} value={item.value} lang={item.value}>{item.label}</option>)}</select></label>
        <button className="primary" disabled={!initialized || locked} onClick={() => setNewOpen(true)}><Glyph name="plus"/>{t("选择原曲")}</button><button className="web-restore-button" disabled={!initialized || locked} onClick={() => pack.current?.click()}>{t("恢复工程包")}</button></div>
      <input hidden ref={pack} type="file" accept=".zip,application/zip" onChange={event => {const file = event.target.files?.[0]; event.target.value = ''; if (file) void controller.importBackup(file).then(() => navigate('notes'));}}/>
    </header>
    {alertMessage&&alertMessage!==dismissedError&&<div className="web-error" role="alert"><span>{m(alertMessage)}</span><button onClick={() => {setDismissedError(alertMessage);setLocalError('');controller.clearError();}}>{t("关闭提示")}</button></div>}
    <div className="web-layout"><aside className="web-sidebar"><div className="web-sidebar-inner"><span className="web-eyebrow">{t("工作区")}</span><nav aria-label={t("原曲转谱与独立工具")}>{pages.map(item => <button key={item.id} aria-current={page === item.id ? 'page' : undefined} disabled={item.id!=='converter'&&locked} onClick={() => navigate(item.id)}><span className="web-step">{item.number}</span><span className="web-nav-copy"><strong>{t(item.title)}</strong><small>{t(item.detail)}</small></span><BotanicalSpecimen kind={item.id}/></button>)}</nav>
      <a className="web-reading-shortcut" href="/guides.html"><Glyph name="book"/>{t("阅读指南")}<Glyph name="arrow"/></a>
      <button className="web-project-toggle" aria-expanded={projectsExpanded} aria-controls="web-projects" onClick={()=>setProjectsExpanded(value=>!value)}>{t("我的工程")}<span>{project?t("切换工程"):t("{v0} 项", {v0: state.projects.length})}</span></button>
      <div id="web-projects" className={`web-project-list${projectsExpanded?' is-expanded':''}`}><div className="web-section-heading"><h2>{t("我的工程")}<span>{state.projects.length}</span></h2><button aria-label={t("刷新工程列表")} disabled={locked} onClick={() => void controller.refreshProjects()}>{t("刷新")}</button></div>
        {!!state.projects.length&&<label className="web-project-search"><Glyph name="search"/><input type="search" aria-label={t("搜索工程")} placeholder={t("搜索工程名称")} value={projectQuery} onChange={event=>setProjectQuery(event.target.value)}/></label>}
        {!state.projects.length && <p className="hint">{initialized?t("暂无本机工程，请选择原曲或恢复工程包。"):t("正在读取本机工程…")}</p>}
        {!!state.projects.length&&!filteredProjects.length&&<p className="hint" role="status">{t("没有匹配的工程。")}<button className="web-text-button" onClick={()=>setProjectQuery('')}>{t("清除搜索")}</button></p>}
        <div className="web-project-items">{filteredProjects.map(item => <button className={project?.id === item.id ? 'selected' : ''} aria-current={project?.id===item.id?'true':undefined} key={item.id} disabled={locked} onClick={() => void openProject(item.id)}>{item.name}</button>)}</div></div>
      </div>
    </aside><main id="web-main" className="web-main" tabIndex={-1}>
      {page==='converter'&&<Mp4ToMp3/>}
      <div hidden={page==='converter'}>{!project ? musicPage==='notes'?<Welcome section={currentPage.title} ready={initialized} locked={locked} onCreate={()=>setNewOpen(true)} onRestore={()=>pack.current?.click()} onGuide={()=>setGuideOpen(true)} onNavigate={navigate}/>:<EmptyMusicPage page={musicPage} ready={initialized} locked={locked} onCreate={()=>setNewOpen(true)} onRestore={()=>pack.current?.click()}/> : <>
        <section className="web-project-heading"><div><span className="web-eyebrow">{currentPage.number} / {t(currentPage.title)}</span><h1>{project.name}</h1><p><span className="web-kind-label">{t(kindName)}</span>{composition?.noteDocument ? t("{v0} 个音符 · {v1} 秒", {v0: composition.noteDocument.notes.length, v1: composition.noteDocument.durationSec.toFixed(2)}) : t("选择原音频片段，生成只读原始转录。")}</p></div>
          <div className="web-save" data-save-status={state.saveStatus}><span>{t(({saved: '已保存到此浏览器', saving: '正在本机保存', unsaved: '待保存', failed: '本机保存失败'})[state.saveStatus])}</span>{state.saveStatus==='failed'&&<button onClick={()=>void controller.saveNow().catch(error=>setLocalError(message(error)))}>{t("重试保存")}</button>}<button disabled={locked} onClick={() => void controller.exportBackup()}>{t("导出完整工程包")}<Glyph name="download"/></button></div></section>
        {musicPage==='notes'&&<nav className="web-note-jumps" aria-label={t("校订区快捷定位")}><span>{t("本页工具")}</span><button onClick={()=>jumpToNotes(`[aria-label=${JSON.stringify(t('原音频片段转录'))}]`)}>{t("转录片段")}</button><button disabled={!composition?.noteDocument} onClick={()=>jumpToNotes('.note-roll')}>{t("音符编辑")}</button><button disabled={!composition?.noteDocument} onClick={()=>jumpToNotes(`[aria-label=${JSON.stringify(t('音符试听与原音对比'))}]`)}>{t("对照试听")}</button><button disabled={!composition?.noteDocument} onClick={()=>jumpToNotes(`[aria-label=${JSON.stringify(t('固定版本谱面导出'))}]`)}>{t("谱面导出")}<Glyph name="arrow"/></button></nav>}
        <section className="web-version-bar"><label className="field"><span>{t("当前分支")}</span><select value={project.activeBranchId} disabled={locked} onChange={event => {if(event.target.value!==project.activeBranchId)void controller.run('branch.switch', {branchId: event.target.value});}}>{project.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <div className="web-actions"><button disabled={locked || !state.canUndo} onClick={() => void controller.run('history.undo', {})}>{t("撤销")}</button><button disabled={locked || !state.canRedo} onClick={() => void controller.run('history.redo', {})}>{t("重做")}</button>
            <label className="field"><span>{t("校订版本名称")}</span><input maxLength={200} placeholder={t("如：副歌校订 · 待听审")} value={snapshotName} disabled={locked||savingSnapshot} onChange={event=>setSnapshotName(event.target.value)}/></label>
            <button className="primary" disabled={locked || savingSnapshot || composition?.noteDocument?.stage !== 'corrected' || !!composition.noteArrangement} onClick={() => void snapshot()}>{t("保存校订快照")}</button></div>
          <span className="hint">{t('{count} 个可派生的校订快照', {count:sources.length})}</span></section>
        {clock.playing&&<div className="web-mini-transport" role="status"><span>{t('音符试听 · {seconds} 秒', {seconds:clock.position.toFixed(1)})}</span><button onClick={()=>controller.cancelNoteAudition()}><Glyph name="pause"/>{t("暂停试听")}</button></div>}
        {notice && <p className="web-notice" role="status">{m(notice)}</p>}
        {musicPage!=='notes'&&<div className="web-section-intro"><div><h2>{t(currentPage.title)}</h2><p>{t("选择校订版本，预览后保存为新分支。")}</p></div><button onClick={()=>navigate('notes')}>{t("编辑或导出当前分支音符")}<Glyph name="arrow"/></button>
          {composition?.category!==musicPage&&<p className="web-branch-context">{t('当前打开的是「{name}」。这里制作新的{type}，不会覆盖原分支。', {name:activeBranch?.name??'',type:t(currentPage.title)})}</p>}
          {!!project.branches.filter(branch=>branch.working.category===musicPage).length&&<div className="web-related-branches"><span>{t('已有{type}版本', {type:t(currentPage.title)})}</span>{project.branches.filter(branch=>branch.working.category===musicPage).map(branch=><button key={branch.id} disabled={locked||branch.id===project.activeBranchId} onClick={()=>void controller.run('branch.switch',{branchId:branch.id})}>{branch.name}</button>)}</div>}
        </div>}
        <div className="web-workspace"><WorkspacePages key={`${library?.root}:${library?.library_id}:${project.id}:${project.activeBranchId}`} page={musicPage} active={page!=='converter'} project={project} controller={controller} position={clock.position} libraryIdentity={libraryIdentity} disabled={locked||!library} onArrange={applyArrangement} onSimplify={simplifyPiano}/></div>
      </>}
      <Downloads downloads={downloads} projectId={project?.id} reveal={downloadReveal}/>
      <aside className="web-custom-contact" aria-label={t("联系作者定制")}><div><p className="web-custom-contact-title">{t("对生成结果不满意？")}</p><p>{t("联系作者定制：")}<a href="mailto:summerlx0416@gmail.com">summerlx0416@gmail.com</a></p></div><BotanicalSpecimen kind="converter"/></aside></div>
      <div className="web-landscape-end" aria-hidden="true"><DuneDecoration/></div>
    </main></div><section className="web-reading-section" aria-labelledby="web-reading-title"><div><span className="web-eyebrow">{t("使用与阅读")}</span><h2 id="web-reading-title">{t("转录之后，怎样校订与导出")}</h2><p>{t("按当前任务选择指南，也可以先下载一份输入与输出样例。")}</p><a href="/guides.html">{t("全部七篇指南")}<span aria-hidden="true">→</span></a></div><ul><li><a href="/mp3-to-midi.html"><strong>{t("MP3转MIDI")}</strong><span>{t("输入范围、校订步骤与固定版本导出")}</span><Glyph name="arrow"/></a></li><li><a href="/guides/fix-automatic-transcription.html"><strong>{t("自动扒谱校订")}</strong><span>{t("按音高、八度与节奏逐项检查")}</span><Glyph name="arrow"/></a></li><li><a href={locale==='zh'?'/examples/guitar-transcription.html':'/en/examples/guitar-transcription.html'}><strong>{t("真人吉他转录实测")}</strong><span>{t("四段录音、参考标注与原始预测")}</span><Glyph name="arrow"/></a></li></ul></section><footer className="web-footer"><span className="web-brand-name"><span>{t("星弦")}</span><span className="web-brand-separator" aria-hidden="true">·</span><span className="web-brand-latin web-latin-display" lang="en">Astrune</span></span><span className="hint">{t('音频与计算留在本机。工程保存在此浏览器，清除网站数据会移除；下载工程包可备份。')}</span><button className="web-text-button" onClick={()=>setGuideOpen(true)}>{t("使用指引")}<Glyph name="arrow"/></button></footer>
    {newOpen && <NewProject controller={controller} onClose={() => setNewOpen(false)} onCreated={() => {setNewOpen(false); navigate('notes');}}/>}
    {guideOpen&&<Guide onClose={()=>setGuideOpen(false)}/>}
  </div>;
}
