import {t, m, LANGUAGES, setLocale, localeTag, type Locale} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,type ReactNode} from 'react';
import {uid, working, type Project} from '../../src/domain/model';
import type {TaskIntakeIntent} from '../../src/domain/task-intake';
import type {LibraryAsset} from '../../src/storage/desktop';
import type {WorkbenchController} from '../../src/features/controller';
import {useAudioClock, useBlobUrl} from '../../src/features/hooks';
import {arrangementSources} from '../../src/score/arrangement-workflow';
import type {ArrangeCommand} from '../../src/score/arrangement-types';
import type {PianoSimplificationCommand} from '../../src/score/piano-simplification-types';
import type {JianpuOptions, JianpuScore} from '../../src/score/guzheng-types';
import type {LocalDownloads} from './local/downloads';
import {CelestialHorizon, Glyph, Guide, Modal, Welcome} from './WorkbenchChrome';
import {deferFeature} from './deferred-feature';
import {BotanicalSpecimen} from './BotanicalSpecimen';
import type {EditorSection} from './EditorWindow';
import {DockIcon, MobileTabDock, MobileUtilitySheet} from './WorkbenchControls';
import {CategoryIcon} from './CategoryIcons';
import {categoryCopy} from './CategoryStage';
import {DeferredImage} from './DeferredImage';
import {StarScore, demoMelody, starMode} from './StarScore';
import {DropIntakeZone} from './DropIntakeZone';
import {publishStarCue} from './star-cue';
import sproutStart from './assets/botanical-v1/sprout-start.webp';
import leafCorner from './assets/botanical-v1/leaf-corner.webp';

const CategoryScorePanel = deferFeature(async () => ({default: (await import('./CategoryScorePanel')).CategoryScorePanel}));
const EditorWindow = deferFeature(async () => ({default: (await import('./EditorWindow')).EditorWindow}));
const Mp4ToMp3 = deferFeature(async () => ({default: (await import('./Mp4ToMp3')).Mp4ToMp3}));
const NotesWorkspace = deferFeature(async () => ({default: (await import('../../src/features/NotesWorkspace')).NotesWorkspace}));
const ArrangementPanel = deferFeature(async () => ({default: (await import('../../src/features/ArrangementPanel')).ArrangementPanel}));
const PianoSimplificationPanel = deferFeature(async () => ({default: (await import('../../src/features/PianoSimplificationPanel')).PianoSimplificationPanel}));
const GuzhengPanel = deferFeature(async () => ({default: (await import('../../src/features/GuzhengPanel')).GuzhengPanel}));

type MusicPage = 'notes' | 'game' | 'piano' | 'guzheng';
type Page = MusicPage | 'home' | 'converter';
const musicPages: {id: MusicPage; number: string; title: string; detail: string}[] = [
  {id: 'notes', number: '1', title: '原曲与校对', detail: '转录、校对与 MIDI 下载'},
  {id: 'game', number: '2', title: '游戏谱', detail: '原神与光遇按键谱'},
  {id: 'piano', number: '3', title: '钢琴谱', detail: '双谱表与模拟演奏'},
  {id: 'guzheng', number: '4', title: '古筝谱', detail: '简谱与拨弦模拟'},
];
const pages: {id: Page; number: string; title: string; detail: string}[] = [
  {id:'home',number:'0',title:'主页',detail:'星弦主页'},...musicPages,
  {id: 'converter', number: '5', title: 'MP4 转 MP3', detail: '提取视频中的声音'},
];
const PAGE_ORDER: Record<Page, number> = {home: 0, notes: 1, game: 2, piano: 3, guzheng: 4, converter: 5};
const gamePresetIds = ['genshin-windsong-lyre', 'genshin-floral-zither'];
function message(error: unknown) {return error instanceof Error ? error.message : String(error);}
/** One browser-history entry per page, so the browser back button and the in-page one agree. */
type PageEntry = {astrune: 1; page: Page; from?: Page; scroll?: number; depth: number};
function pageEntry(value: unknown): PageEntry | undefined {
  const entry = value as PageEntry | null;
  return entry && entry.astrune === 1 && pages.some(item => item.id === entry.page) ? entry : undefined;
}

function PageTrail({number, back, locked, onBack}: {number: string; back: Page; locked: boolean; onBack: () => void}) {
  return <div className="web-page-trail">
    <button className="web-back-button" disabled={locked} onClick={onBack}><span className="web-back-mark" aria-hidden="true"><Glyph name="arrow"/></span>
      {t('返回{v0}', {v0: t(pages.find(item => item.id === back)!.title)})}</button>
    <span className="web-eyebrow">{number} / {t("工作区")}</span>
  </div>;
}

const generateLabels: Record<MusicPage, string> = {notes: '一键转为 MIDI', game: '一键生成游戏乐谱', piano: '一键生成钢琴谱', guzheng: '一键生成古筝谱'};
// Reading pages carry only a known task, never files or commands to execute.
const intakeHashTargets = new Map<string, MusicPage>([
  ['#upload', 'notes'], ['#upload-piano', 'piano'],
  ['#upload-guzheng', 'guzheng'], ['#upload-game', 'game'],
]);

function EmptyMusicPage({page, ready, unavailable, locked, back, projectCount = 0, onBack, onCreate, onRestore, onOpenProjects}: {
  page: MusicPage; ready: boolean; unavailable: boolean; locked: boolean; back: Page; projectCount?: number; onBack: () => void; onCreate: () => void; onRestore: () => void; onOpenProjects?: () => void;
}) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) => locale === 'zh' ? zh : locale === 'en' ? en : es;
  const descriptions = {notes:'选择音频或 MIDI，转录、校对并下载 MIDI。',game: '选择音频或 MIDI，一键生成游戏按键谱，再试听、下载或编辑。', piano: '选择音频或 MIDI，一键生成钢琴双谱表，再试听、下载或编辑。', guzheng: '选择音频或 MIDI，一键生成古筝简谱，再试听、下载或编辑。'};
  const current = musicPages.find(item => item.id === page)!;
  const plates = useMemo(() => [{id: 'empty', mode: starMode(page), notes: demoMelody}], [page]);
  const steps: {icon: 'file' | 'generate' | 'listen'; title: string; detail: string}[] = [
    {icon: 'file', title: '选择原曲', detail: '音频或 MIDI，只在本机读取'},
    {icon: 'generate', title: generateLabels[page], detail: page === 'notes' ? '音频先在本机转录成音符' : '没有音符时先在本机转录'},
    {icon: 'listen', title: '试听 · 下载 · 编辑', detail: '结果不满意可逐音校对'},
  ];
  return <section className="web-empty-music" data-category={page} aria-labelledby={`web-empty-${page}-title`}>
    <div className="web-empty-copy">
      <PageTrail number={current.number} back={back} locked={locked} onBack={onBack}/><h1 id={`web-empty-${page}-title`}>{t(current.title)}</h1><p className="web-empty-description">{t(descriptions[page])}</p>
      <div className="web-actions"><button className="primary" disabled={!ready || locked} onClick={onCreate}>{unavailable ? t("本机工作区不可用") : ready ? t("选择原曲") : t("正在读取本机工程…")}<Glyph name="arrow"/></button>
        {projectCount > 0 && onOpenProjects && <button type="button" className="web-mobile-open-projects" disabled={!ready || locked} onClick={onOpenProjects}><DockIcon kind="folder"/>{say(`打开工程 (${projectCount})`, `Open work (${projectCount})`, `Abrir obra (${projectCount})`)}</button>}
        <button className="web-text-button" disabled={!ready || locked} onClick={onRestore}>{t("恢复已有工程")}</button></div>
      <p className="hint web-desktop-project-hint">{t("已有工程也可以从左侧“我的工程”打开。")}</p>
    </div>
    <figure className="web-empty-art" aria-hidden="true">
      <svg viewBox="0 0 320 320" fill="none"><ellipse cx="160" cy="168" rx="146" ry="62" transform="rotate(-18 160 168)"/><circle cx="160" cy="160" r="118"/><circle cx="34" cy="214" r="2.4"/><circle cx="287" cy="118" r="2.4"/><path d="M56 70h9m-4.5-4.5v9M262 262h7m-3.5-3.5v7"/></svg>
      <DeferredImage src={sproutStart} width={360} height={473} alt=""/>
    </figure>
    <StarScore className="web-empty-stars" plates={plates} interactive label={t('旋律星图：示例旋律的每颗星是一个音符，随乐谱类型重新排列。')}>
      <span className="star-score-caption">{t('示例旋律 · 点星试音')}</span></StarScore>
    <ol className="web-empty-steps">{steps.map((step, index) => <li key={step.icon}><span className="web-empty-step-icon"><CategoryIcon kind={step.icon}/></span>
      <span className="web-step">0{index + 1}</span><strong>{t(step.title)}</strong><small>{t(step.detail)}</small></li>)}</ol>
  </section>;
}

function NewProject({controller, target, initialSource = null, onClose, onCreated}: {controller: WorkbenchController; target: MusicPage; initialSource?: LibraryAsset | null; onClose: () => void; onCreated: () => void}) {
  const [source, setSource] = useState<LibraryAsset | null>(initialSource);
  const [name, setName] = useState(() => initialSource ? initialSource.name.replace(/\.[^.]+$/, '') : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fixed = useRef<TaskIntakeIntent | null>(null);
  const submitting = useRef(false);
  async function choose(kind: 'audio' | 'midi') {
    setBusy(true); setError('');
    try {
      const selected = await controller.chooseIntakeLocal(kind);
      if (selected) {setSource(selected); setName(selected.name.replace(/\.[^.]+$/, '')); fixed.current = null;}
    } catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  async function acceptDropped(file: File, kind: 'audio' | 'midi') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const selected = await controller.acceptIntakeFile(file, kind);
      if (selected) {setSource(selected); setName(selected.name.replace(/\.[^.]+$/, '')); fixed.current = null;}
    } catch (e) {setError(message(e));} finally {setBusy(false);}
  }
  async function create() {
    if (busy || submitting.current || !source || !name.trim()) return;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      const libraryId = controller.state.desktopStatus?.library_id;
      if (!libraryId) throw new Error('本机工作区尚未就绪，请稍后重试。');
      fixed.current ??= {name: name.trim(), target: 'transcribe', template: 'light',
        source: {kind: 'library', revisionId: source.revision_id, origin: 'local'}, libraryId, operationId: uid()};
      await controller.startIntake(fixed.current); onCreated();
    } catch (e) {setError(message(e));} finally {submitting.current = false; setBusy(false);}
  }
  return <Modal title={t("导入原曲")} titleId="new-project-title" busy={busy} onClose={onClose} decoration={leafCorner}>
    <DropIntakeZone disabled={busy} onDropAudioOrMidi={(file, kind) => void acceptDropped(file, kind)} onUnsupportedFile={() => setError(t("音频：最多 64 MiB、300 秒；MIDI：最多 1 MiB。单次转录最多 180 秒。"))}>
    <form onSubmit={event => {event.preventDefault(); void create();}} onKeyDown={event => {
      if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
    }}>
    <p>{t("文件在此浏览器读取、计算与生成，不上传服务器。请选择有权使用的音频；MIDI 可直接进入音符校订。")}</p>
    <p className="hint" id="intake-file-limits">{t("音频：最多 64 MiB、300 秒；MIDI：最多 1 MiB。单次转录最多 180 秒。")}</p>
    <div className="web-intake-options web-actions"><button type="button" className="primary" data-modal-autofocus aria-describedby="intake-file-limits" disabled={busy} onClick={() => void choose('audio')}>{t("选择本机音频")}<Glyph name="plus"/></button>
      <button type="button" aria-describedby="intake-file-limits" disabled={busy} onClick={() => void choose('midi')}>{t("选择本机 MIDI")}</button></div>
    {source && <div className="web-selected-source"><strong>{source.name}</strong><span>{source.kind === 'audio' ? t("{v0} 秒", {v0: source.duration_sec.toFixed(2)}) : t("MIDI 音符素材")} {t("· 已在本机读取")}</span>
      <label className="field"><span>{t("工程名称")}</span><input autoFocus maxLength={200} value={name} disabled={busy} onChange={event => {setName(event.target.value); fixed.current = null;}}/></label></div>}
    <p className="web-intake-target"><CategoryIcon kind={target === 'notes' ? 'midi' : target}/><span>{t("导入后进入「{v0}」，点击“{v1}”。", {v0: t(musicPages.find(item => item.id === target)!.title), v1: t(generateLabels[target])})}</span></p>
    <p className="hint">{t("导入后选择对应分类，一键生成、试听与下载。")}</p>
    {busy && <p role="status">{t("正在处理，请稍候…")}</p>}{error && <p role="alert" className="nr-error">{m(error)}</p>}
    <div className="web-dialog-footer"><button type="submit" className="primary" disabled={busy || !source || !name.trim()}>{t("使用这个文件")}</button></div>
    </form>
    </DropIntakeZone>
  </Modal>;
}

function SourcePlayer({controller, project}: {controller: WorkbenchController; project: Project}) {
  const assets = Object.values(project.assets).filter(asset => asset.kind === 'audio');
  const [selected, setSelected] = useState('');
  const asset = assets.find(item => item.id === selected) ?? assets[0];
  const url = useBlobUrl(asset ? controller.blobs.get(asset.id) : undefined);
  if (!assets.length) return null;
  return <details className="web-source-player"><summary>{t("原音频试听")}</summary><div className="web-actions">
    <label className="field"><span>{t("试听来源")}</span><select value={asset?.id ?? ''} onChange={event => setSelected(event.target.value)}>{assets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    {url ? <audio key={asset?.id} controls preload="metadata" src={url}/> : <p>{t("音频仍在读取，请稍候。")}</p>}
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
  const previewOperation=useRef<AbortController|null>(null);
  useEffect(()=>()=>previewOperation.current?.abort(),[]);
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
  async function previewScore(){
    if(!doc||busy)return;
    const operation=new AbortController();previewOperation.current?.abort();previewOperation.current=operation;setBusy(true);setError('');
    try{
      const [{renderJianpu},{finishScorePages},{removeJianpuMetadata}]=await Promise.all([
        import('../../src/score/jianpu'),
        import('./local/exports/score-folio'),
        import('./local/exports/category-pages'),
      ]);
      const score=renderJianpu(doc,options());
      const pages=await finishScorePages(score.pages.map(page=>removeJianpuMetadata(page.svg,doc.id)),'jianpu',operation.signal);
      if(!operation.signal.aborted)setPreview({binding,score:{...score,pages:score.pages.map((page,index)=>({...page,svg:pages[index],width:1200,height:1640}))}});
    }catch(e){if(!operation.signal.aborted)setError(message(e));}finally{if(previewOperation.current===operation){previewOperation.current=null;setBusy(false);}}
  }
  return <details className="web-jianpu"><summary>{t("当前版本的简谱预览与导出")}</summary>
    <p className="hint">{t("先在音符区确认速度与拍号，再明确生成独立十六分网格谱面。简谱由所选声部和主音生成。")}</p>
    <div className="config-fields"><label className="field"><span>{t("简谱标题")}</span><input maxLength={200} value={title} onChange={event => setTitle(event.target.value)}/></label>
      <label className="field"><span>{t("主音 MIDI 音高（含八度）")}</span><input type="number" min={0} max={127} step={1} placeholder={t("如 C4 = 60")} value={tonic} onChange={event => setTonic(event.target.value)}/></label>
      <label className="field"><span>{t("每行小节")}</span><select value={bars} onChange={event => setBars(Number(event.target.value) as 2 | 4)}><option value={2}>{t("2 小节")}</option><option value={4}>{t("4 小节")}</option></select></label></div>
    <fieldset><legend>{t("明确选择声部（1—4 个）")}</legend><div className="web-actions">{doc.voices.map(voice => <label key={voice.id}><input type="checkbox" checked={voices.includes(voice.id)} disabled={!voices.includes(voice.id) && voices.length >= 4} onChange={event => setVoices(event.target.checked ? [...voices, voice.id] : voices.filter(id => id !== voice.id))}/> {voice.name}</label>)}</div></fieldset>
    <div className="web-actions"><button disabled={busy || !doc.score} onClick={() => void previewScore()}>{t("预览简谱")}</button>
      <button disabled={busy || !current} className="primary" onClick={() => void exportScore()}>{t("导出固定简谱包")}</button></div>
    {!doc.score && <p className="hint">{t("当前版本尚未生成独立量化谱面。")}</p>}{preview && !current && <p className="hint">{t("文档或设置已变化，请重新预览。")}</p>}
    {error && <p role="alert" className="nr-error">{m(error)}</p>}
    {current && <div className="web-score-pages">{current.pages.map(page => <img key={page.index} loading="lazy" alt={t("{v0}，第 {v1} 页简谱", {v0: current.options.title, v1: page.index})} src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(page.svg)} width={page.width} height={page.height}/>)}</div>}
  </details>;
}

function Downloads({downloads, projectId, reveal}: {downloads: LocalDownloads; projectId?: string; reveal: number}) {
  const locale=useLocale(),[requested,setRequested]=useState<string|null>(null);
  const files = useSyncExternalStore(downloads.subscribe, downloads.getSnapshot);
  const [open,setOpen]=useState(false);
  const summary=useRef<HTMLElement>(null),seenFiles=useRef(new Set<string>());
  useEffect(()=>{if(!reveal)return;setOpen(true);requestAnimationFrame(()=>{summary.current?.focus();summary.current?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});},[reveal]);
  const visible=files.filter(file=>!projectId||file.projectId===projectId);
  const fileIds=visible.map(file=>file.id).join(',');
  useEffect(()=>{const ids=fileIds.split(',').filter(Boolean);if(ids.some(id=>!seenFiles.current.has(id)))setOpen(true);seenFiles.current=new Set(ids);},[fileIds]);
  // Without a project, an empty list only adds noise until files exist or the header asks for it.
  if(!projectId&&!visible.length&&!reveal)return null;
  return <details id="web-downloads" className="web-downloads" open={open} onToggle={event=>setOpen(event.currentTarget.open)}><summary ref={summary}><Glyph name="download"/>{t("导出与下载")}{visible.length?t(" · {count} 个文件",{count:visible.length}):''}<span className="web-summary-hint">{open?t("收起"):t("展开")}</span></summary>
    <p className="hint">{t("此处列出本次页面内生成的文件，关闭或刷新后列表会清空。请下载到设备；已下载文件不受影响。")}</p>
    {!visible.length&&<p className="hint">{t("本机生成完成后，文件会显示在这里。")}</p>}
    {visible.map(file=><div className="web-download-job" key={file.id}><div><strong>{m(file.label)}</strong><span>{t("已在本机生成")}</span></div>
      <button className="web-download-link" onClick={()=>{downloads.download(file);setRequested(file.id);}}><span>{t('下载文件：{name}',{name:file.name})}</span><small>{(file.bytes/1024).toFixed(1)} KB</small></button>
    </div>)}
    {visible.some(file=>file.id===requested)&&<p className="category-download-confirmation" role="status"><span aria-hidden="true">✓</span>{locale==='zh'?'已发起下载，可在浏览器下载列表查看。':locale==='en'?'Download requested. Check your browser downloads.':'Descarga iniciada. Revisa las descargas del navegador.'}</p>}
  </details>;
}

/** Hidden tools retain local fields; expensive tools mount only on their first visit. */
function PreservedTool({active,children}:{active:boolean;children:ReactNode}) {
  const [visited,setVisited]=useState(active);
  if(active&&!visited)setVisited(true);
  return active||visited?<div hidden={!active}>{children}</div>:null;
}

export function WebApp({controller, downloads}: {controller: WorkbenchController; downloads: LocalDownloads}) {
  const locale = useLocale();
  const readingPrefix = locale === 'zh' ? '' : '/en';
  const [changingLanguage,setChangingLanguage] = useState(false);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const clock = useAudioClock(controller);
  const [page, setPage] = useState<Page>('home');
  const [musicPage, setMusicPage] = useState<MusicPage>('notes');
  const [navigationRequest, setNavigationRequest] = useState(0);
  const [cameFrom, setCameFrom] = useState<Page>('home');
  const returnTo = useRef<{top: number; focus: Page} | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [droppedSource, setDroppedSource] = useState<LibraryAsset | null>(null);
  const intakePage=useRef<MusicPage>('notes');
  const [guideOpen,setGuideOpen]=useState(false),[projectQuery,setProjectQuery]=useState(''),[projectsExpanded,setProjectsExpanded]=useState(false);
  const [mobileSheetMode,setMobileSheetMode]=useState<'menu'|'projects'|null>(null);
  const downloadFiles = useSyncExternalStore(downloads.subscribe, downloads.getSnapshot);
  const [downloadReveal,setDownloadReveal]=useState(0),[dismissedError,setDismissedError]=useState(''),[opening,setOpening]=useState(false);
  const [initialized, setInitialized] = useState(false);
  const [initializationError, setInitializationError] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotName,setSnapshotName]=useState('');
  const [arranging, setArranging] = useState(false);
  const [categoryBusy,setCategoryBusy]=useState(false);
  const categoryBusyChanged=useCallback((value:boolean)=>setCategoryBusy(value),[]);
  const [editorOpen,setEditorOpen]=useState(false),[editorVisited,setEditorVisited]=useState(false);
  const [editorSection,setEditorSection]=useState<EditorSection>('notes');
  const [windowMode,setWindowMode]=useState<'edit'|'transcribe'|'listen'|'save'>('edit');
  const [instrumentTool,setInstrumentTool]=useState<'arrange'|'simplify'>('arrange');
  const [toolState,setToolState]=useState<{owner:string;values:Record<string,boolean>}>({owner:'',values:{}});
  const [localError, setLocalError] = useState('');
  const [notice, setNotice] = useState('');
  const pack = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const prevPageRef = useRef<Page>(page);
  const gliderInitRef = useRef(false);
  const project = state.project, library = state.desktopStatus;
  const composition = project ? working(project) : null;
  const libraryIdentity = library ? JSON.stringify([library.root, library.library_id]) : '';
  const sources = project ? arrangementSources(project) : [];
  const editorOwner=JSON.stringify([library?.root,library?.library_id,project?.id,project?.activeBranchId,composition?.noteDocument?.id]);
  const ownerRef=useRef(editorOwner);ownerRef.current=editorOwner;
  const ownBusy=toolState.owner===editorOwner&&Object.values(toolState.values).some(Boolean);
  const externalLocked=state.busy||state.exporting||state.saveStatus==='saving'||arranging||opening||savingSnapshot||state.noteReferencePreparing||state.notationPreparing;
  const locked = externalLocked||ownBusy||categoryBusy;
  const reportBusy=useCallback((tool:string,value:boolean)=>{if(ownerRef.current!==editorOwner)return;setToolState(previous=>({owner:editorOwner,values:{...(previous.owner===editorOwner?previous.values:{}),[tool]:value}}));},[editorOwner]);
  const notesBusy=useCallback((value:boolean)=>reportBusy('notes',value),[reportBusy]);
  const arrangementBusy=useCallback((value:boolean)=>reportBusy('game-arrange',value),[reportBusy]);
  const pianoArrangementBusy=useCallback((value:boolean)=>reportBusy('piano-arrange',value),[reportBusy]);
  const pianoBusy=useCallback((value:boolean)=>reportBusy('piano',value),[reportBusy]);
  const guzhengBusy=useCallback((value:boolean)=>reportBusy('guzheng',value),[reportBusy]);
  const currentPage=musicPages.find(item=>item.id===musicPage)!;
  const filteredProjects=state.projects.filter(item=>item.name.toLocaleLowerCase().includes(projectQuery.trim().toLocaleLowerCase()));
  const alertMessage=localError||state.error||state.saveError||'';
  const activeBranch=project?.branches.find(branch=>branch.id===project.activeBranchId);
  const sourceNames=project?Object.values(project.assets).filter(a=>a.kind==='audio'||a.kind==='midi').map(a=>a.name).join(' · '):'';
  // Imported MIDI or a finished transcription lives in a read-only snapshot until a correction copy exists.
  const shownNotes=composition?.noteDocument??project?.revisions.filter(r=>r.kind==='snapshot'&&r.composition.noteDocument?.stage==='raw'&&(r.midiImport||r.transcriptionImport)).at(-1)?.composition.noteDocument;
  const say=(zh:string,en:string,es:string)=>locale==='zh'?zh:locale==='en'?en:es;
  const projectDownloadCount = useMemo(() => downloadFiles.filter(file => !project?.id || file.projectId === project.id).length, [downloadFiles, project?.id]);
  const headingPlates=useMemo(()=>[{id:'heading',mode:starMode(musicPage),notes:shownNotes?.notes.length?shownNotes.notes:demoMelody}],[musicPage,shownNotes?.notes]);
  useEffect(()=>publishStarCue('notes',clock.playing,clock.position),[clock.playing,clock.position]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const syncGlider = () => {
      const activeBtn = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!activeBtn) return;
      nav.style.setProperty('--glider-y', `${activeBtn.offsetTop}px`);
      nav.style.setProperty('--glider-h', `${activeBtn.offsetHeight}px`);
      if (!gliderInitRef.current) {
        nav.dataset.gliderInit = 'true';
        nav.style.setProperty('--glider-ready', '1');
        gliderInitRef.current = true;
        requestAnimationFrame(() => {
          delete nav.dataset.gliderInit;
        });
      }
    };
    syncGlider();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncGlider) : null;
    ro?.observe(nav);
    for (const btn of nav.querySelectorAll('button')) ro?.observe(btn);
    return () => ro?.disconnect();
  }, [page, locale]);
  useEffect(() => {
    let raf = 0;
    const syncHeaderContrast = () => {
      raf = 0;
      const header = headerRef.current;
      if (!header) return;
      const hero = page === 'home' ? document.querySelector<HTMLElement>('.welcome-lead') : null;
      if (!hero) {
        delete header.dataset.overDark;
        return;
      }
      const hb = header.getBoundingClientRect();
      const kb = hero.getBoundingClientRect();
      const probeY = hb.top + hb.height * 0.52;
      if (kb.top <= probeY + 8 && kb.bottom >= probeY - 8) header.dataset.overDark = 'true';
      else delete header.dataset.overDark;
    };
    const schedule = () => {if (!raf) raf = requestAnimationFrame(syncHeaderContrast);};
    syncHeaderContrast();
    window.addEventListener('scroll', schedule, {passive: true});
    window.addEventListener('resize', schedule, {passive: true});
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [page]);
  function requestNew(target:MusicPage=page==='home'||page==='converter'?'notes':musicPage){if(!initialized||locked)return;setDroppedSource(null);intakePage.current=target;setNewOpen(true);}
  async function handleGlobalFileDrop(file: File, kind: 'audio' | 'midi', target: MusicPage = page === 'home' || page === 'converter' ? 'notes' : musicPage) {
    if (!initialized || locked) return;
    setLocalError(''); setDismissedError('');
    try {
      const selected = await controller.acceptIntakeFile(file, kind);
      if (selected) {
        intakePage.current = target;
        setDroppedSource(selected);
        setNewOpen(true);
      }
    } catch (error) { setLocalError(message(error)); }
  }
  async function restoreProject(file: File) {
    if (!initialized || locked) return;
    const previousId = controller.state.project?.id;
    setOpening(true); setLocalError(''); setDismissedError(''); controller.clearError(); pauseAll();
    try {
      await controller.importBackup(file);
      // This operation reports failure in controller state; resolving is not success.
      if (!controller.state.error && controller.state.project && controller.state.project.id !== previousId)
        navigate('notes');
    } catch (error) {setLocalError(message(error));}
    finally {setOpening(false);}
  }
  function pauseAll(){controller.cancelNoteAudition();document.querySelectorAll<HTMLMediaElement>('.web-shell audio,.editor-window audio').forEach(media=>media.pause());}
  function openTool(mode:typeof windowMode,section:EditorSection=mode==='edit'?'notes':mode==='save'?'export':mode){if(locked)return;pauseAll();setWindowMode(mode);setEditorSection(section);setEditorVisited(true);setEditorOpen(true);}
  function closeEditor(){if(locked)return;pauseAll();setEditorOpen(false);}
  function changeEditor(section:EditorSection){if(locked)return;pauseAll();setEditorSection(section);}
  function assertOwner(){const p=controller.state.project,l=controller.state.desktopStatus;if(!project||!p||!library||!l||p.id!==project.id||p.activeBranchId!==project.activeBranchId||p.version!==project.version||working(p).noteDocument?.id!==composition?.noteDocument?.id||l.root!==library.root||l.library_id!==library.library_id)throw new Error('工程或版本已变化，请重新打开当前工具。');}
  async function changeLanguage(value: Locale) {
    setChangingLanguage(true);
    try {
      await setLocale(value);
      // A deliberate menu selection takes over from the article's temporary language.
      const url = new URL(location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.delete('lang');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      }
    } catch {setLocalError('语言暂时无法加载，请重试。');}
    finally {setChangingLanguage(false);}
  }
  useEffect(()=>{if(!alertMessage)setDismissedError('');},[alertMessage]);
  useEffect(()=>{
    const historyKey=(event:KeyboardEvent)=>{
      const target=event.target;
      if(page==='converter'||page==='home'||locked||newOpen||guideOpen||editorOpen||event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey)||!controller.state.project||
        target instanceof HTMLElement&&target.closest('input,textarea,select,[contenteditable="true"]'))return;
      const key=event.key.toLowerCase(),redo=key==='y'||key==='z'&&event.shiftKey;
      if(key!=='z'&&key!=='y')return;
      if(redo?controller.state.canRedo:controller.state.canUndo){event.preventDefault();void controller.run(redo?'history.redo':'history.undo',{});}
    };
    window.addEventListener('keydown',historyKey);return()=>window.removeEventListener('keydown',historyKey);
  },[controller,locked,newOpen,guideOpen,editorOpen,page]);
  useEffect(() => {
    let active = true;
    void controller.initialize().then(() => {if (active) setInitialized(true);})
      .catch(error => {if (active) setInitializationError(message(error));});
    return () => {active = false;};
  }, [controller]);
  useEffect(()=>{
    if(!initialized||locked)return;
    const openRequestedTask=()=>{
      const target=intakeHashTargets.get(location.hash);
      if(target)requestNew(target);
      else if(location.hash==='#home'){setPage('home');setEditorOpen(false);setNavigationRequest(value=>value+1);}
      else if(location.hash==='#mp4-to-mp3'){setPage('converter');setNavigationRequest(value=>value+1);}
      else return;
      // Consume a reading-page handoff once; later form updates must not reopen it.
      const entry=pageEntry(history.state)??{astrune:1,page:'home',depth:0};
      history.replaceState(target?entry:{...entry,page:location.hash==='#home'?'home':'converter'},'',location.pathname+location.search);
    };
    openRequestedTask();window.addEventListener('hashchange',openRequestedTask);
    return()=>window.removeEventListener('hashchange',openRequestedTask);
  },[initialized,locked]);
  useEffect(()=>setSnapshotName(''),[project?.id,project?.activeBranchId]);
  useEffect(()=>{
    if(!navigationRequest)return;
    // Source: 前端知识库/02-动效交互/轻柔的叙事动效.md: stable layout, focused movement, reduced-motion support.
    const frame=requestAnimationFrame(()=>{
      const back=returnTo.current;returnTo.current=null;
      const target=document.querySelector<HTMLElement>(page==='home'?'#welcome-title':page==='converter'?'#mp4-converter-title':!project?
        `#web-empty-${musicPage}-title`:'.web-project-heading h1');
      if(!target)return;
      target.tabIndex=-1;
      if(back){
        // Going back lands where the visitor left, with focus on the link that opened the page they leave.
        window.scrollTo({top:back.top,behavior:'instant'});
        const link=document.querySelector<HTMLElement>(`.web-main [data-page-link="${back.focus}"]`),box=link?.getBoundingClientRect();
        (link&&box&&box.top>=0&&box.bottom<=innerHeight?link:target).focus({preventScroll:true});
        return;
      }
      target.focus({preventScroll:true});
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const isMobile = window.innerWidth <= 760;
      if (isMobile) {
        if (window.scrollY > 44) window.scrollTo({top: 0, behavior: 'instant'});
      } else {
        const header=document.querySelector<HTMLElement>('.web-header');
        const sticky=!!header&&['sticky','fixed'].includes(getComputedStyle(header).position);
        const anchor=document.querySelector<HTMLElement>(sticky?'#web-main':'.web-sidebar')??target;
        const offset=sticky?Math.max(0,header!.getBoundingClientRect().bottom):0;
        const behavior=reduced?'instant':'smooth';
        window.scrollTo({top:page==='home'?0:Math.max(0,window.scrollY+anchor.getBoundingClientRect().top-offset),behavior});
      }
      const prev = prevPageRef.current;
      prevPageRef.current = page;
      if (!reduced && prev !== page && mainRef.current) {
        const dir = PAGE_ORDER[page] >= PAGE_ORDER[prev] ? 1 : -1;
        const shift = isMobile ? 18 : 12;
        const selector = page === 'home'
          ? '.web-welcome'
          : page === 'converter'
            ? '.web-mp4, .web-deferred-loading'
            : !project
              ? '.web-empty-music'
              : '.web-project-title, .web-work-context, .category-score';
        const stages = mainRef.current.querySelectorAll<HTMLElement>(selector);
        stages.forEach((el, idx) => {
          el.animate(
            [
              {opacity: 0.32, transform: `translate3d(${dir * shift}px, 0, 0)`},
              {opacity: 1, transform: 'translate3d(0, 0, 0)'},
            ],
            {duration: 260 + idx * 25, easing: 'cubic-bezier(0.20, 0.92, 0.28, 1)'},
          );
        });
      }
    });
    return()=>cancelAnimationFrame(frame);
  },[navigationRequest,page,musicPage,project?.id]);
  useEffect(() => {
    const changed = (event: Event) => {if (event.target instanceof HTMLElement && event.target.closest('.web-workspace input,.web-workspace textarea,.web-workspace select,.editor-window input,.editor-window textarea,.editor-window select') && !event.target.matches('input[type="range"]')) controller.noteDraftInput(true);};
    const blurred = (event: Event) => {if (event.target instanceof HTMLElement && event.target.closest('.web-workspace input,.web-workspace textarea,.web-workspace select,.editor-window input,.editor-window textarea,.editor-window select')) setTimeout(() => controller.noteDraftInput(false), 0);};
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
  function show(next:Page){pauseAll();setEditorOpen(false);setInstrumentTool('arrange');if(next!=='converter'&&next!=='home')setMusicPage(next);setPage(next);setNavigationRequest(value=>value+1);setNotice('');}
  function navigate(next:Page,force=false){
    if(locked&&!force)return;
    if(next!==page){
      const current=pageEntry(history.state)??{astrune:1,page,depth:0};
      history.replaceState({...current,page,scroll:window.scrollY},'');
      history.pushState({astrune:1,page:next,from:page,depth:current.depth+1} satisfies PageEntry,'');
      setCameFrom(page);
    }
    show(next);
  }
  function goBack(){if(locked)return;if((pageEntry(history.state)?.depth??0)>0)history.back();else navigate('home');}
  const pageRef=useRef(page),lockedRef=useRef(locked),showRef=useRef(show);
  pageRef.current=page;lockedRef.current=locked;showRef.current=show;
  useEffect(()=>{
    if('scrollRestoration' in history)history.scrollRestoration='manual';
    // A reload starts on the home page; keep the depth so older in-app entries stay reachable.
    history.replaceState({astrune:1,page:'home',depth:pageEntry(history.state)?.depth??0} satisfies PageEntry,'');
    const popped=(event:PopStateEvent)=>{
      const entry=pageEntry(event.state);
      if(!entry||entry.page===pageRef.current)return;
      // Work in progress cannot be left; put the current page back on top of the history.
      if(lockedRef.current){history.pushState({astrune:1,page:pageRef.current,from:entry.page,depth:entry.depth+1} satisfies PageEntry,'');return;}
      returnTo.current={top:entry.scroll??0,focus:pageRef.current};
      setCameFrom(entry.from??'home');showRef.current(entry.page);
    };
    window.addEventListener('popstate',popped);return()=>window.removeEventListener('popstate',popped);
  },[]);
  async function openProject(id:string){
    if(locked)return;setOpening(true);setLocalError('');
    try{await controller.open(id);if(controller.state.project?.id===id){navigate('notes',true);setProjectsExpanded(false);}}
    catch(error){setLocalError(message(error));}finally{setOpening(false);}
  }
  function showDownloads(){
    if(page==='converter'){
      const history=document.getElementById('web-mp4-history');history?.focus();history?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }else{if(!locked){if(page==='home')navigate(musicPage);setEditorOpen(false);setDownloadReveal(value=>value+1);}}
  }
  async function finishEditing(){if(locked)return;setSavingSnapshot(true);setLocalError('');try{await controller.saveNow();if(controller.state.saveStatus!=='saved')throw new Error(controller.state.saveError||'本机保存未完成');pauseAll();setEditorOpen(false);}catch(error){setLocalError(message(error));}finally{setSavingSnapshot(false);}}
  async function editSource(){
    if(locked||!project)return;setOpening(true);setLocalError('');pauseAll();
    try{
      if(!working(controller.state.project!).noteDocument){
        const raw=controller.state.project!.revisions.filter(r=>r.kind==='snapshot'&&r.composition.noteDocument?.stage==='raw'&&(r.midiImport||r.transcriptionImport)).at(-1);
        if(!raw)throw Error('请先生成音符，再进行校对。');
        const result=await controller.run('notes.fromRaw',{revisionId:raw.id,documentId:uid()});
        if(result===undefined)throw Error(controller.state.error||'无法创建校对副本。');
      }
      setWindowMode('edit');setEditorSection('notes');setEditorVisited(true);setEditorOpen(true);
    }catch(error){setLocalError(message(error));}finally{setOpening(false);}
  }
  return <div className="web-shell">
    <a className="web-skip-link" href="#web-main">{t("跳到工作区")}</a>
    <header ref={headerRef} className="web-header"><button className="web-brand" onClick={()=>navigate('home')} aria-label={t("星弦 · Astrune 首页")}><span className="web-brand-name"><span className="web-wordmark">{t("星弦")}</span><span className="web-brand-separator" aria-hidden="true">·</span><span className="web-brand-latin web-latin-display" lang="en">Astrune</span></span><span className="web-brand-purpose">{t("原曲转谱工作台")}</span></button>
      <div className="web-header-actions"><span className="web-connection" data-connected={initialized} role="status">{initializationError?t("本机工作区不可用"):initialized?t("本机处理"):t("正在打开本机工作区…")}</span>
        <button className="web-help-button web-text-button" onClick={()=>setGuideOpen(true)}><Glyph name="book"/>{t("使用指引")}</button>
        <button className="web-download-shortcut" onClick={showDownloads}><Glyph name="download"/>{t("下载")}</button>
        <label className="web-language" aria-busy={changingLanguage}><Glyph name="globe"/><span className="sr-only">{t('界面语言')}</span><select aria-label={t('界面语言')} disabled={changingLanguage} value={locale} onChange={event => void changeLanguage(event.target.value as Locale)}>{LANGUAGES.map(item => <option key={item.value} value={item.value} lang={item.value}>{item.label}</option>)}</select></label>
        <button className="primary" disabled={!initialized || locked} onClick={() => requestNew()}><Glyph name="plus"/>{t("选择原曲")}</button><button className="web-restore-button" disabled={!initialized || locked} onClick={() => pack.current?.click()}>{t("恢复工程包")}</button>
        <button type="button" className="web-mobile-more-button" data-active={page === 'converter' || mobileSheetMode !== null ? 'true' : undefined} aria-label={say('工程与更多工具', 'Projects & Tools', 'Proyectos y herramientas')} aria-expanded={mobileSheetMode !== null} onClick={() => setMobileSheetMode('menu')}><DockIcon kind="more"/>{(projectDownloadCount > 0 || page === 'converter') && <span className="web-mobile-more-dot" aria-hidden="true"/>}</button></div>
      <input hidden ref={pack} type="file" accept=".zip,application/zip" onChange={event => {const file = event.target.files?.[0]; event.target.value = ''; if (file) void restoreProject(file);}}/>
    </header>
    {initializationError&&<div className="web-error web-startup-error" role="alert"><div><strong>{t("暂时无法打开本机工作区")}</strong><p>{t("请确认浏览器允许此网站存储数据，再重新打开页面；不要清除网站数据，以免移除尚未备份的本机工程。")}</p><p>{m(initializationError)}</p></div><button onClick={()=>location.reload()}>{t("重新打开")}</button></div>}
    {!initializationError&&alertMessage&&alertMessage!==dismissedError&&<div className="web-error" role="alert"><span>{m(alertMessage)}</span><button onClick={() => {setDismissedError(alertMessage);setLocalError('');controller.clearError();}}>{t("关闭提示")}</button></div>}
    <div className="web-layout"><aside className="web-sidebar"><div className="web-sidebar-inner"><span className="web-eyebrow">{t("工作区")}</span><nav ref={navRef} aria-label={t("原曲转谱与独立工具")} onPointerLeave={event => {event.currentTarget.style.setProperty('--hover-alpha', '0');}}><span className="web-nav-hover-glider" aria-hidden="true"/><span className="web-nav-glider" aria-hidden="true"/>{pages.map(item => <button key={item.id} aria-current={page === item.id ? 'page' : undefined} disabled={item.id!=='converter'&&locked} onPointerEnter={event => {if (event.pointerType !== 'mouse') return; const btn = event.currentTarget, nav = navRef.current; if (!nav) return; nav.style.setProperty('--hover-y', `${btn.offsetTop}px`); nav.style.setProperty('--hover-h', `${btn.offsetHeight}px`); nav.style.setProperty('--hover-alpha', page === item.id ? '0' : '1');}} onClick={() => {navRef.current?.style.setProperty('--hover-alpha', '0'); navigate(item.id);}}><span className="web-step">{item.number}</span><span className="web-nav-copy"><strong>{t(item.title)}</strong><small>{t(item.detail)}</small></span><BotanicalSpecimen kind={item.id}/></button>)}</nav>
      <a className="web-reading-shortcut" href={`${readingPrefix}/guides.html`}><Glyph name="book"/>{t("阅读指南")}<Glyph name="arrow"/></a>
      <button className="web-project-toggle" aria-expanded={projectsExpanded} aria-controls="web-projects" onClick={()=>setProjectsExpanded(value=>!value)}>{t("我的工程")}<span>{project?t("切换工程"):t("{v0} 项", {v0: state.projects.length})}</span></button>
      <div id="web-projects" className={`web-project-list${projectsExpanded?' is-expanded':''}`}><div className="web-section-heading"><h2>{t("我的工程")}<span>{state.projects.length}</span></h2><button aria-label={t("刷新工程列表")} disabled={!initialized||locked} onClick={() => void controller.refreshProjects()}>{t("刷新")}</button></div>
        {!!state.projects.length&&<label className="web-project-search"><Glyph name="search"/><input type="search" aria-label={t("搜索工程")} placeholder={t("搜索工程名称")} value={projectQuery} onChange={event=>setProjectQuery(event.target.value)}/></label>}
        {!state.projects.length && <p className="hint">{initializationError?t("本机工作区不可用"):initialized?t("暂无本机工程，请选择原曲或恢复工程包。"):t("正在读取本机工程…")}</p>}
        {!!state.projects.length&&!filteredProjects.length&&<p className="hint" role="status">{t("没有匹配的工程。")}<button className="web-text-button" onClick={()=>setProjectQuery('')}>{t("清除搜索")}</button></p>}
        <div className="web-project-items">{filteredProjects.map(item => <button className={project?.id === item.id ? 'selected' : ''} aria-current={project?.id===item.id?'true':undefined} key={item.id} disabled={locked} onClick={() => void openProject(item.id)}>{item.name}</button>)}</div></div>
      </div>
    </aside><main ref={mainRef} id="web-main" className="web-main" tabIndex={-1}>
      {page==='converter'&&<Mp4ToMp3/>}
      <div hidden={page==='converter'}>
        {page==='home'&&<DropIntakeZone disabled={!initialized||locked} onDropAudioOrMidi={(file,kind)=>void handleGlobalFileDrop(file,kind,'notes')} onDropBackup={file=>void restoreProject(file)} onUnsupportedFile={()=>setLocalError(t("音频：最多 64 MiB、300 秒；MIDI：最多 1 MiB。单次转录最多 180 秒。"))}><Welcome section="原曲与校订" ready={initialized} unavailable={!!initializationError} locked={locked} onCreate={()=>requestNew('notes')} onRestore={()=>pack.current?.click()} onGuide={()=>setGuideOpen(true)} onNavigate={navigate}/></DropIntakeZone>}
        <div hidden={page==='home'}>{!project ? <DropIntakeZone disabled={!initialized||locked} onDropAudioOrMidi={(file,kind)=>void handleGlobalFileDrop(file,kind,musicPage)} onDropBackup={file=>void restoreProject(file)} onUnsupportedFile={()=>setLocalError(t("音频：最多 64 MiB、300 秒；MIDI：最多 1 MiB。单次转录最多 180 秒。"))}><EmptyMusicPage page={musicPage} ready={initialized} unavailable={!!initializationError} locked={locked} back={cameFrom} projectCount={state.projects.length} onBack={goBack} onCreate={()=>requestNew()} onRestore={()=>pack.current?.click()} onOpenProjects={()=>setMobileSheetMode('projects')}/></DropIntakeZone> : <>
        <section className="web-project-heading" data-category={musicPage}><div className="web-project-title"><PageTrail number={currentPage.number} back={cameFrom} locked={locked} onBack={goBack}/><h1>{t(currentPage.title)}</h1><p>{categoryCopy[musicPage][locale].lede}</p></div>
          <StarScore className="web-heading-stars" plates={headingPlates} interactive label={t('旋律星图：作品的每颗星是一个音符，随乐谱类型重新排列。')}>
            <span className="star-score-caption">{shownNotes?.notes.length?t('旋律星图 · 点星试音'):t('示例旋律 · 转录后换成你的音符')}</span></StarScore>
          <div className="web-work-context"><span className="web-work-label">{say('当前作品','Current work','Obra actual')}</span><strong title={activeBranch?.name}>{project.name}</strong>
            <button type="button" className="web-mobile-project-chip" disabled={locked} onClick={() => setMobileSheetMode('projects')}><DockIcon kind="folder"/><span>{say('切换', 'Switch', 'Cambiar')}</span></button>
            <span>{shownNotes ? t("{v0} 个音符 · {v1} 秒", {v0: shownNotes.notes.length, v1: shownNotes.durationSec.toFixed(2)}) : say('尚未转录','Not transcribed yet','Sin transcribir')}</span>
            <span className="web-source-chip" data-stage={shownNotes?.stage ?? 'none'}>{shownNotes?.stage==='corrected'?say('校对副本','Correction copy','Copia corregida'):shownNotes?.stage==='arranged'?say('编配版本','Arrangement','Arreglo'):shownNotes?say('原始结果','Raw result','Resultado original'):say('待转录','To transcribe','Por transcribir')}</span>
            {sourceNames&&<span className="web-work-source" title={sourceNames}>{say('来源','Source','Origen')} · {sourceNames}</span>}
            <div className="web-save" data-save-status={state.saveStatus}><span>{t(({saved: '已保存到此浏览器', saving: '正在本机保存', unsaved: '待保存', failed: '本机保存失败'})[state.saveStatus])}</span>{state.saveStatus==='failed'&&<button onClick={()=>void controller.saveNow().catch(error=>setLocalError(message(error)))}>{t("重试保存")}</button>}</div></div></section>
        {clock.playing&&<div className="web-mini-transport" role="status"><span>{t('音符试听 · {seconds} 秒', {seconds:clock.position.toFixed(1)})}</span><button onClick={()=>controller.cancelNoteAudition()}><Glyph name="pause"/>{t("暂停试听")}</button></div>}
        {notice && <p className="web-notice" role="status">{m(notice)}</p>}
        <CategoryScorePanel key={'category:'+project.id} controller={controller} project={project} target={musicPage} active={page!=='converter'&&page!=='home'} downloads={downloads} disabled={externalLocked||ownBusy||editorOpen} downloadRequest={downloadReveal} onBusyChange={categoryBusyChanged} onEdit={()=>void editSource()} onBackup={()=>void controller.exportBackup().catch(error=>setLocalError(message(error)))}/>
        {editorVisited&&<EditorWindow key={'editor:'+project.id} open={editorOpen} title={say(windowMode==='transcribe'?'转录音频':windowMode==='listen'?'试听':windowMode==='save'?'保存与下载':'编辑作品',windowMode==='transcribe'?'Transcribe audio':windowMode==='listen'?'Listen':windowMode==='save'?'Save and download':'Edit your work',windowMode==='transcribe'?'Transcribir audio':windowMode==='listen'?'Escuchar':windowMode==='save'?'Guardar y descargar':'Editar obra')} section={editorSection} onSection={changeEditor} onClose={closeEditor} busy={locked} instrumentLabel={musicPage==='notes'?undefined:t(currentPage.title)} sections={windowMode==='edit'?undefined:[windowMode==='save'?'export':windowMode]}
          footer={<><span className="hint">{say('完成会保存已应用的修改，未应用输入保留在窗口。','Done saves applied changes; unsubmitted fields remain in this window.','Terminar guarda los cambios aplicados; los campos pendientes se conservan.')}</span><button disabled={locked||!state.canUndo} onClick={()=>void controller.run('history.undo',{})}>{t('撤销')}</button><button disabled={locked||!state.canRedo} onClick={()=>void controller.run('history.redo',{})}>{t('重做')}</button><button className="primary" disabled={locked} onClick={()=>void finishEditing()}>{say('完成并返回','Done','Terminar')}</button></>}>
          {alertMessage&&<p role="alert" className="nr-error">{m(alertMessage)}</p>}
          {editorSection==='export'&&<div className="web-compact-save"><button disabled={locked} onClick={()=>void controller.exportBackup()}>{say('下载完整工程','Download project','Descargar proyecto')}<Glyph name="download"/></button><p>{say('工程可在其他浏览器恢复；音符或谱面文件在下方生成。','Restore a project in another browser. Generate music files below.','Restaura el proyecto en otro navegador. Genera los archivos abajo.')}</p>{(!composition?.noteDocument||!composition.noteDocument.tempoMap.length)&&<p>{say('生成 MIDI 前，请先进入编辑，创建校订副本并确认速度。','Before MIDI export, open Edit, create a correction copy and confirm the tempo.','Antes de exportar MIDI, crea una copia editable y confirma el tempo.')} <button disabled={locked} onClick={()=>openTool('edit')}>{say('打开音符编辑','Open note editor','Abrir editor de notas')}</button></p>}</div>}
          <div className="web-workspace"><NotesWorkspace key={editorOwner} project={project} controller={controller} position={clock.position} showArrangements={false} view={!editorOpen?'none':editorSection==='notes'?'edit':editorSection==='transcribe'||editorSection==='listen'||editorSection==='export'?editorSection:'none'} active={editorOpen&&(editorSection==='notes'||editorSection==='listen')} onBusyChange={notesBusy}/></div>
          <PreservedTool active={editorOpen&&editorSection==='listen'&&!composition?.noteDocument}><SourcePlayer controller={controller} project={project}/></PreservedTool>
          <PreservedTool key={'guzheng:'+editorOwner} active={editorOpen&&editorSection==='instrument'&&musicPage==='guzheng'}><GuzhengPanel project={project} libraryIdentity={libraryIdentity} disabled={externalLocked||!library} compact showPerformerReview={controller.desktop} onBusyChange={guzhengBusy} onApply={async command=>{await applyArrangement(command);}} onQuantize={async gridTicks=>{assertOwner();const result=await controller.run('notes.quantize',{gridTicks});if(result===undefined)throw new Error(controller.state.error||'谱面量化尚未保存。');}} onExportJianpu={options=>{assertOwner();return controller.exportJianpu(options);}}/></PreservedTool>
          <PreservedTool key={'game:'+editorOwner} active={editorOpen&&editorSection==='instrument'&&musicPage==='game'}><ArrangementPanel project={project} preferredTarget="game" fixedTarget="game" presetIds={gamePresetIds} disabled={externalLocked||!library} compact onBusyChange={arrangementBusy} onArrange={applyArrangement}/></PreservedTool>
          <PreservedTool key={'piano:'+editorOwner} active={editorOpen&&editorSection==='instrument'&&musicPage==='piano'}>
            <div className="web-instrument-switch"><button disabled={locked} aria-pressed={instrumentTool==='arrange'} onClick={()=>setInstrumentTool('arrange')}>{say('钢琴编配','Piano arrangement','Arreglo de piano')}</button><button disabled={locked||!composition?.noteArrangement?.pianoHands?.leftVoiceId} aria-pressed={instrumentTool==='simplify'} onClick={()=>setInstrumentTool('simplify')}>{say('左手简化','Simplify left hand','Simplificar mano izquierda')}</button></div>
            {!composition?.noteArrangement?.pianoHands?.leftVoiceId&&<p className="hint">{say('左手简化需要先创建包含左手声部的钢琴编配。','Create a piano arrangement with a left-hand part before simplifying it.','Crea primero un arreglo de piano con parte de mano izquierda.')}</p>}
            <PreservedTool active={instrumentTool==='arrange'}><ArrangementPanel project={project} preferredTarget="piano" fixedTarget="piano" disabled={externalLocked||!library} compact onBusyChange={pianoArrangementBusy} onArrange={applyArrangement}/></PreservedTool>
            <PreservedTool active={instrumentTool==='simplify'&&!!composition?.noteArrangement?.pianoHands?.leftVoiceId}><PianoSimplificationPanel project={project} disabled={externalLocked||!library} onBusyChange={pianoBusy} onSimplify={simplifyPiano}/></PreservedTool>
          </PreservedTool>
          <PreservedTool active={editorOpen&&editorSection==='versions'}><section className="web-version-bar"><label className="field"><span>{t('当前分支')}</span><select value={project.activeBranchId} disabled={locked} onChange={event=>{if(event.target.value!==project.activeBranchId)void controller.run('branch.switch',{branchId:event.target.value});}}>{project.branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label><label className="field"><span>{t('校订版本名称')}</span><input maxLength={200} value={snapshotName} disabled={locked} onChange={event=>setSnapshotName(event.target.value)}/></label><button className="primary" disabled={locked||composition?.noteDocument?.stage!=='corrected'||!!composition.noteArrangement} onClick={()=>void snapshot()}>{t('保存校订快照')}</button><span className="hint">{t('{count} 个可派生的校订快照',{count:sources.length})}</span></section></PreservedTool>
          <PreservedTool active={editorOpen&&editorSection==='export'}><JianpuExport key={editorOwner} controller={controller} project={project}/><Downloads downloads={downloads} projectId={project.id} reveal={downloadReveal}/></PreservedTool>
        </EditorWindow>}
      </>}
      {!project&&<Downloads downloads={downloads} reveal={downloadReveal}/>}</div></div>
      <CelestialHorizon/>
    </main></div><section className="web-reading-section" aria-labelledby="web-reading-title">
      <div><span className="web-eyebrow">{t("使用与阅读")}</span><h2 id="web-reading-title">{t("转录之后，怎样校订与导出")}</h2><p>{t("按当前任务选择指南，也可以先下载一份输入与输出样例。")}</p><a href={`${readingPrefix}/guides.html`}>{t("阅读全部指南")}<span aria-hidden="true">→</span></a>
        <nav className="web-example-links" aria-label={t("可下载的操作实例")}><h3>{t("可下载的操作实例")}</h3>
          <a href={`${readingPrefix}/examples/game-midi.html`}>{t("游戏配键实例")}<span aria-hidden="true">↗</span></a>
          <a href={`${readingPrefix}/examples/piano-midi.html`}>{t("钢琴双谱表实例")}<span aria-hidden="true">↗</span></a>
          <a href={`${readingPrefix}/examples/octave-correction.html`}>{t("八度校对实例")}<span aria-hidden="true">↗</span></a>
        </nav>
      </div><ul><li><a href={`${readingPrefix}/mp3-to-midi.html`}><strong>{t("MP3转MIDI")}</strong><span>{t("输入范围、校订步骤与固定版本导出")}</span><Glyph name="arrow"/></a></li><li><a href="/guides/fix-automatic-transcription.html" hrefLang="zh-CN"><strong>{t("自动扒谱校订")}</strong><span>{t("按音高、八度与节奏逐项检查")}</span><Glyph name="arrow"/></a></li><li><a href={`${readingPrefix}/examples/guitar-transcription.html`}><strong>{t("真人吉他转录实测")}</strong><span>{t("四段录音、参考标注与原始预测")}</span><Glyph name="arrow"/></a></li></ul>
    </section><footer className="web-footer"><span className="web-brand-name"><span>{t("星弦")}</span><span className="web-brand-separator" aria-hidden="true">·</span><span className="web-brand-latin web-latin-display" lang="en">Astrune</span></span><span className="hint">{t('音频与计算留在本机。工程保存在此浏览器，清除网站数据会移除；下载工程包可备份。')}</span><button className="web-text-button" onClick={()=>setGuideOpen(true)}>{t("使用指引")}<Glyph name="arrow"/></button></footer>
    <MobileTabDock page={page} onNavigate={navigate} disabled={locked}/>
    <MobileUtilitySheet
      open={mobileSheetMode !== null}
      focusProjects={mobileSheetMode === 'projects'}
      page={page}
      locale={locale}
      changingLanguage={changingLanguage}
      initialized={initialized}
      initializationError={initializationError}
      locked={locked}
      projectId={project?.id}
      projectName={project?.name}
      projects={state.projects}
      filteredProjects={filteredProjects}
      projectQuery={projectQuery}
      downloadCount={projectDownloadCount}
      readingPrefix={readingPrefix}
      onProjectQuery={setProjectQuery}
      onRefreshProjects={() => void controller.refreshProjects()}
      onOpenProject={id => void openProject(id)}
      onNewProject={() => requestNew()}
      onRestoreProject={() => pack.current?.click()}
      onNavigate={navigate}
      onOpenGuide={() => setGuideOpen(true)}
      onShowDownloads={showDownloads}
      onChangeLanguage={val => void changeLanguage(val)}
      onClose={() => setMobileSheetMode(null)}
    />
    {newOpen && <NewProject controller={controller} target={intakePage.current} initialSource={droppedSource} onClose={() => {setNewOpen(false);setDroppedSource(null);}} onCreated={() => {setNewOpen(false);setDroppedSource(null);setEditorOpen(false);navigate(intakePage.current,true);}}/>}
    {guideOpen&&<Guide onClose={()=>setGuideOpen(false)}/>}
  </div>;
}
