import {t, m} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {uid, type Project} from '../../src/domain/model';
import {sha256Bytes} from '../../src/domain/command-digest';
import type {WorkbenchController} from '../../src/features/controller';
import {acceptsJobUpdate} from '../../src/features/session-store';
import type {DesktopStatus, LibraryAsset} from '../../src/storage/desktop';
import type {EngineStatus, ProcessingJob} from '../../src/storage/processing';

export interface SeparationOwner {projectId: string; branchId: string; version: number; libraryId: string}
export interface SourceSeparationProps {
  controller: WorkbenchController;
  project: Project;
  /** Must guard the captured owner and use the existing DesktopService write transaction. */
  onAttach: (revisionId: string, owner: SeparationOwner) => Promise<void>;
}
type ControllerPort = Pick<WorkbenchController, 'libraryRequest' | 'state'>;
export type SeparationEngineInfo = {state: EngineStatus['state'] | 'unavailable'; root: string | null;
  capabilities: string[]; error?: {code: string; message: string}; reason?: string};
export type SeparationOutput = Pick<LibraryAsset, 'revision_id' | 'name' | 'blob_hash' | 'size' | 'duration_sec' | 'mime' | 'tags'>;
const states = ['queued', 'waiting_for_engine', 'running', 'succeeded', 'failed', 'cancel_requested', 'cancelled', 'interrupted'];
const activeStates = new Set(['queued', 'running', 'cancel_requested']);
const jobNames: Record<ProcessingJob['status'], string> = {queued: '等待处理', running: '正在处理', succeeded: '处理完成，待试听校订',
  waiting_for_engine: '组件尚未就绪，本次未完成', failed: '处理失败', cancel_requested: '正在请求取消', cancelled: '已取消', interrupted: '已中断'};
const engineNames: Record<SeparationEngineInfo['state'], string> = {not_installed: '本站未部署分轨组件', unavailable: '本站分轨组件不可用',
  installing: '本站组件正在准备', needs_self_test: '已部署，待实际自检', runtime_ready: '运行时就绪，模型未就绪', ready: '分轨组件就绪', invalid: '组件校验失败', failed: '组件不可用'};
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (error: unknown) => error instanceof Error ? error.message : String(error);

export function separationOwner(controller: ControllerPort, project: Project): SeparationOwner {
  const current = controller.state.project, library = controller.state.desktopStatus;
  if (!current || !library || current.id !== project.id || current.activeBranchId !== project.activeBranchId || current.version !== project.version)
    throw new Error('工程、分支或版本已变化，请重新确认当前工作区。');
  return {projectId: project.id, branchId: project.activeBranchId, version: project.version, libraryId: library.library_id};
}
export function separationOwnerIsCurrent(controller: ControllerPort, owner: SeparationOwner, includeVersion = true): boolean {
  const project = controller.state.project;
  return !!project && controller.state.desktopStatus?.library_id === owner.libraryId && project.id === owner.projectId &&
    project.activeBranchId === owner.branchId && (!includeVersion || project.version === owner.version);
}
function requireOwner(controller: ControllerPort, owner: SeparationOwner) {
  if (!separationOwnerIsCurrent(controller, owner)) throw new Error('操作期间工程、分支或版本已变化，本次未向新工作区提交。');
}
export function parseSeparationRange(startText: string, endText: string, duration: number): {start: number; end: number} {
  const numeric = (value: string) => value.trim() && /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value));
  if (!numeric(startText) || !numeric(endText)) throw new Error('请填写片段开始和结束秒数。');
  const start = Number(startText), end = Number(endText);
  if (!Number.isFinite(duration) || start < 0 || end <= start || end > duration || end - start > 30)
    throw new Error('片段须在原音频内，大于 0 秒且最多 30 秒。');
  return {start, end};
}
export function readSeparationEngine(value: unknown): SeparationEngineInfo {
  if (!object(value) || typeof value.state !== 'string' || !Object.hasOwn(engineNames, value.state)) throw new Error('服务未返回可识别的分轨组件状态。');
  const capabilities = Array.isArray(value.capabilities) && value.capabilities.every(item => typeof item === 'string') ? value.capabilities as string[] : [];
  const root = typeof value.root === 'string' ? value.root : null;
  if (value.state === 'ready' && (!root || !Array.isArray(value.capabilities))) throw new Error('分轨组件就绪信息不完整，未启用处理。');
  return {state: value.state as SeparationEngineInfo['state'], root, capabilities,
    ...(object(value.error) && typeof value.error.code === 'string' && typeof value.error.message === 'string' ? {error: {code: value.error.code, message: value.error.message}} : {}),
    ...(typeof value.reason === 'string' ? {reason: value.reason} : {})};
}
export function separationReady(engine: SeparationEngineInfo | null): boolean {return engine?.state === 'ready' && engine.capabilities.includes('separate');}
export function readSeparationJob(value: unknown, expectedId?: string, sourceRevisionId?: string): ProcessingJob {
  if (!object(value) || typeof value.job_id !== 'string' || !value.job_id || expectedId && value.job_id !== expectedId ||
    !['audio_separate', 'engine_self_test'].includes(String(value.kind)) || !states.includes(String(value.status)) || typeof value.stage !== 'string' ||
    value.progress !== null && (typeof value.progress !== 'number' || !Number.isFinite(value.progress) || value.progress < 0 || value.progress > 1))
    throw new Error('分轨任务状态或身份无效，未采用该结果。');
  if (sourceRevisionId && (value.kind !== 'audio_separate' || !Array.isArray(value.source_revision_ids) || !value.source_revision_ids.includes(sourceRevisionId)))
    throw new Error('任务来源与所选原音频版本不一致，未采用该结果。');
  return value as unknown as ProcessingJob;
}
export function sourceSeparationHistory(jobs: readonly ProcessingJob[], sourceRevisionId: string): ProcessingJob[] {
  return jobs.filter(job => job.kind === 'audio_separate' && !!sourceRevisionId && job.source_revision_ids?.includes(sourceRevisionId) || job.kind === 'engine_self_test')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 20);
}
export function mergeSeparationJob(previous: readonly ProcessingJob[], incoming: ProcessingJob): ProcessingJob[] {
  const known = previous.find(job => job.job_id === incoming.job_id);
  const next = known && !acceptsJobUpdate(known, incoming) ? known : incoming;
  return [next, ...previous.filter(job => job.job_id !== incoming.job_id)].slice(0, 20);
}
export function separationOutputs(job: ProcessingJob): SeparationOutput[] {
  if (job.kind !== 'audio_separate' || job.status !== 'succeeded') return [];
  const assets = job.result?.assets;
  if (!Array.isArray(assets) || assets.length !== 2) throw new Error('本入口需要完整的人声／伴奏两份声音清单；当前结果不完整或不是双轨模式。');
  const seen = new Set<string>();
  return assets.map(asset => {
    if (!asset || asset.kind !== 'audio' || asset.availability !== 'available' || typeof asset.revision_id !== 'string' || !asset.revision_id ||
      seen.has(asset.revision_id) || typeof asset.name !== 'string' || !/^[a-f0-9]{64}$/i.test(asset.blob_hash) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || !Number.isFinite(asset.duration_sec) || asset.duration_sec <= 0 ||
      typeof asset.mime !== 'string' || !asset.mime.startsWith('audio/') || !Array.isArray(asset.tags) || asset.tags.some(tag => typeof tag !== 'string'))
      throw new Error('分轨声音的身份或可用性未通过检查，未开放试听与加入。');
    seen.add(asset.revision_id);
    return {revision_id: asset.revision_id, name: asset.name, blob_hash: asset.blob_hash, size: asset.size,
      duration_sec: asset.duration_sec, mime: asset.mime, tags: [...asset.tags]};
  });
}

export async function submitSourceSeparation(controller: ControllerPort, owner: SeparationOwner, assetId: string,
  startText: string, endText: string): Promise<{job: ProcessingJob; sourceRevisionId: string}> {
  requireOwner(controller, owner);
  const asset = controller.state.project!.assets[assetId];
  if (!asset || asset.kind !== 'audio') throw new Error('请选择当前工程中的原音频。');
  const range = parseSeparationRange(startText, endText, asset.durationSec), sourceIdentity = JSON.stringify([asset.hash, asset.size, asset.durationSec]);
  const mapping = await controller.libraryRequest<{revision_id: string}>('project_asset_revision', {project_id: owner.projectId, asset_id: assetId});
  requireOwner(controller, owner);
  const current = controller.state.project!.assets[assetId];
  if (!current || JSON.stringify([current.hash, current.size, current.durationSec]) !== sourceIdentity || typeof mapping?.revision_id !== 'string' || !mapping.revision_id)
    throw new Error('所选原音频版本已变化或未读回，本次未提交。');
  const value = await controller.libraryRequest<ProcessingJob>('audio_separate', {asset_revision_id: mapping.revision_id,
    start_sec: range.start, end_sec: range.end, model_id: 'htdemucs', stem_mode: 'two',
    parameters: {segment_sec: 4, overlap: .25, shifts: 0, threads: 4}, operation_id: uid()});
  return {job: readSeparationJob(value, undefined, mapping.revision_id), sourceRevisionId: mapping.revision_id};
}
export async function attachSeparatedSource(controller: ControllerPort, owner: SeparationOwner, jobId: string,
  sourceRevisionId: string, output: SeparationOutput, onAttach: SourceSeparationProps['onAttach']): Promise<boolean> {
  requireOwner(controller, owner);
  if (!sourceRevisionId) throw new Error('原音频版本尚未确认，本次未加入工程。');
  const job = readSeparationJob(await controller.libraryRequest('job_status', {job_id: jobId}), jobId, sourceRevisionId);
  const actual = separationOutputs(job).find(item => item.revision_id === output.revision_id);
  if (!actual || actual.blob_hash !== output.blob_hash || actual.size !== output.size) throw new Error('原分轨声音已变化或任务尚未成功，本次未加入工程。');
  requireOwner(controller, owner);
  await onAttach(actual.revision_id, {...owner});
  if (!separationOwnerIsCurrent(controller, owner, false)) throw new Error('加入请求已返回，但当前工作区已切换；请到原工程核对结果。');
  return Object.values(controller.state.project!.assets).some(asset => asset.kind === 'audio' && asset.hash === actual.blob_hash && asset.size === actual.size);
}

/** View-only polling. Disposing it never cancels a real service task. */
export function pollSeparationJobs(controller: ControllerPort, jobs: () => readonly ProcessingJob[],
  onUpdate: (job: ProcessingJob) => void, onError: (error: unknown) => void, interval = 1500): () => void {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  async function poll() {
    for (const previous of jobs().filter(job => activeStates.has(job.status))) {
      if (stopped) return;
      try {
        const next = readSeparationJob(await controller.libraryRequest('job_status', {job_id: previous.job_id}), previous.job_id,
          previous.kind === 'audio_separate' ? previous.source_revision_ids?.[0] : undefined);
        if (next.kind !== previous.kind) throw new Error('任务类型与原请求不一致，未采用更新。');
        if (!stopped) onUpdate(next);
      } catch (error) {if (!stopped) onError(error);}
    }
    if (!stopped) timer = setTimeout(() => void poll(), interval);
  }
  void poll();
  return () => {stopped = true; if (timer) clearTimeout(timer);};
}

function StemResult({output, job, sourceRevisionId, controller, project, onAttach}: {
  output: SeparationOutput; job: ProcessingJob; sourceRevisionId: string; controller: WorkbenchController; project: Project;
  onAttach: SourceSeparationProps['onAttach'];
}) {
  useLocale();
  const [audio, setAudio] = useState(''), [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const live = useRef(false), pending = useRef(false), url = useRef('');
  const latest = useRef({project, output, onAttach}); latest.current = {project, output, onAttach};
  useEffect(() => {live.current = true; return () => {live.current = false; if (url.current) URL.revokeObjectURL(url.current);};}, []);
  async function listen() {
    if (pending.current) return; pending.current = true; setBusy(true); setError('');
    try {
      const owner = separationOwner(controller, latest.current.project), expected = latest.current.output;
      const media = await controller.libraryRequest<{bytes: Uint8Array; mime: string}>('media_get', {revision_id: expected.revision_id});
      const bytes = new Uint8Array(media.bytes);
      if (bytes.byteLength !== expected.size || sha256Bytes(bytes) !== expected.blob_hash) throw new Error('试听声音校验不匹配，未播放。');
      if (!live.current || !separationOwnerIsCurrent(controller, owner)) return;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(new Blob([bytes], {type: media.mime})); setAudio(url.current); setStatus('试听音频已载入，请点击播放。分轨仍需聆听与校订。');
    } catch (failure) {if (live.current) setError(text(failure));}
    finally {pending.current = false; if (live.current) setBusy(false);}
  }
  async function attach() {
    if (pending.current) return; pending.current = true; setBusy(true); setError(''); setStatus('');
    try {
      const now = latest.current, owner = separationOwner(controller, now.project);
      const confirmed = await attachSeparatedSource(controller, owner, job.job_id, sourceRevisionId, now.output, now.onAttach);
      if (live.current) setStatus(confirmed ? '当前工程已读回这份分轨声音。请在转录区明确选择它并确认片段；尚未自动转录。' : '加入请求已返回，但当前工程尚未读回该声音，未确认完成。');
    } catch (failure) {if (live.current) setError(text(failure));}
    finally {pending.current = false; if (live.current) setBusy(false);}
  }
  return <div style={{borderTop: '1px solid var(--border)', padding: '12px 0'}}><strong>{output.name}</strong>
    <p className="hint">{t('{seconds} 秒', {seconds: output.duration_sec.toFixed(3)})}{output.tags.length ? ` · ${output.tags.join(' / ')}` : ''}</p>
    <div className="nr-actions"><button disabled={busy} onClick={() => void listen()}>{t("加载试听音频")}</button>
      <button disabled={busy} onClick={() => void attach()}>{t("作为转录音频加入当前工程")}</button></div>
    {audio && <audio controls preload="metadata" src={audio} aria-label={t('试听分轨声音 {name}', {name: output.name})} style={{display: 'block', maxWidth: '100%', marginTop: 12}}/>}
    {status && <p className="nr-status" role="status">{m(status)}</p>}{error && <p className="nr-error" role="alert">{m(error)}</p>}
  </div>;
}

export function SourceSeparation(props: SourceSeparationProps) {
  useLocale();
  const state = useSyncExternalStore(props.controller.subscribe, props.controller.getSnapshot);
  return <SeparationEditor key={JSON.stringify([state.desktopStatus?.library_id, props.project.id, props.project.activeBranchId])} {...props}/>;
}
function SeparationEditor({controller, project, onAttach}: SourceSeparationProps) {
  useLocale();
  const [engine, setEngine] = useState<SeparationEngineInfo | null>(null), [engineError, setEngineError] = useState('');
  const [assetId, setAssetId] = useState(''), [start, setStart] = useState('0'), [end, setEnd] = useState('');
  const [sourceRevisionId, setSourceRevisionId] = useState(''), [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('');
  const live = useRef(false), pending = useRef(false), read = useRef(0), engineRead = useRef(0), entries = useRef(jobs);
  const latest = useRef({project, assetId, sourceRevisionId}); latest.current = {project, assetId, sourceRevisionId}; entries.current = jobs;
  const audioAssets = Object.values(project.assets).filter(asset => asset.kind === 'audio'), asset = audioAssets.find(asset => asset.id === assetId);
  const active = jobs.some(job => activeStates.has(job.status));
  let rangeIssue = '';
  try {if (asset) parseSeparationRange(start, end, asset.durationSec); else rangeIssue = '请选择原音频。';} catch (failure) {rangeIssue = text(failure);}
  const canSelfTest = !!engine?.root && !['not_installed', 'unavailable', 'installing'].includes(engine.state);
  function remember(job: ProcessingJob) {setJobs(previous => mergeSeparationJob(previous, job));}
  async function refreshEngine() {
    const token = ++engineRead.current;
    try {const value = readSeparationEngine(await controller.libraryRequest('engine_status')); if (live.current && token === engineRead.current) {setEngine(value); setEngineError('');}}
    catch (failure) {if (live.current && token === engineRead.current) {setEngine(null); setEngineError(text(failure));}}
  }
  async function refreshHistory() {
    const token = ++read.current;
    try {
      const now = latest.current, owner = separationOwner(controller, now.project);
      const [serviceStatus, mapping] = await Promise.all([
        controller.libraryRequest<DesktopStatus>('status'),
        now.assetId ? controller.libraryRequest<{revision_id: string}>('project_asset_revision', {project_id: owner.projectId, asset_id: now.assetId}) : Promise.resolve(null),
      ]);
      if (!live.current || token !== read.current || !separationOwnerIsCurrent(controller, owner) || latest.current.assetId !== now.assetId) return;
      if (serviceStatus.library_id !== owner.libraryId) throw new Error('工作区身份已变化，未读取其他工作区的分轨历史。');
      const revision = mapping?.revision_id ?? '';
      if (now.assetId && !revision) throw new Error('原音频版本尚未读回，无法恢复对应任务。');
      setSourceRevisionId(revision);
      const saved = sourceSeparationHistory(serviceStatus.processing_jobs ?? [], revision);
      const verified: ProcessingJob[] = [];
      for (const previous of saved) {
        const fresh = readSeparationJob(await controller.libraryRequest('job_status', {job_id: previous.job_id}), previous.job_id,
          previous.kind === 'audio_separate' ? revision : undefined);
        if (!live.current || token !== read.current || !separationOwnerIsCurrent(controller, owner) || latest.current.assetId !== now.assetId) return;
        verified.push(fresh);
      }
      if (live.current && token === read.current) {
        setJobs(previous => verified.map(job => {
          const known = previous.find(item => item.job_id === job.job_id);
          return known && !acceptsJobUpdate(known, job) ? known : job;
        }));
        setError('');
      }
    } catch (failure) {if (live.current && token === read.current) setError(text(failure));}
  }
  useEffect(() => {live.current = true; void refreshEngine(); return () => {live.current = false; read.current++;};}, [controller]);
  useEffect(() => {void refreshHistory();}, [controller, project.id, project.activeBranchId, assetId]);
  useEffect(() => pollSeparationJobs(controller, () => entries.current, job => {
    if (!live.current) return; remember(job);
    if (job.kind === 'engine_self_test' && !activeStates.has(job.status)) void refreshEngine();
  }, failure => {if (live.current) setError('任务状态暂时无法读取：' + text(failure));}), [controller]);
  async function action(callback: () => Promise<void>) {
    if (pending.current) return; read.current++; pending.current = true; setBusy(true); setError(''); setStatus('');
    try {await callback();} catch (failure) {if (live.current) setError(text(failure));}
    finally {pending.current = false; if (live.current) setBusy(false);}
  }
  async function separate() {
    const owner = separationOwner(controller, project);
    if (!separationReady(engine)) throw new Error('分轨组件尚未就绪，本次未提交。');
    const submitted = await submitSourceSeparation(controller, owner, assetId, start, end);
    if (live.current && separationOwnerIsCurrent(controller, owner, false)) {setSourceRevisionId(submitted.sourceRevisionId); remember(submitted.job); setStatus('已取得实际分轨任务。离开本页不会取消任务，可回到同一原音频查看历史。');}
  }
  async function selfTest() {
    const owner = separationOwner(controller, project);
    if (!canSelfTest) throw new Error('本站尚无可自检的已部署组件。');
    const job = readSeparationJob(await controller.libraryRequest('engine_self_test', {operation_id: uid()}));
    if (job.kind !== 'engine_self_test') throw new Error('未获得本次组件自检任务。');
    if (live.current && separationOwnerIsCurrent(controller, owner, false)) {remember(job); if (!activeStates.has(job.status)) await refreshEngine();}
  }
  async function cancel(job: ProcessingJob) {
    const owner = separationOwner(controller, project);
    await controller.libraryRequest('job_cancel', {job_id: job.job_id});
    const updated = readSeparationJob(await controller.libraryRequest('job_status', {job_id: job.job_id}), job.job_id,
      job.kind === 'audio_separate' ? sourceRevisionId : undefined);
    if (live.current && separationOwnerIsCurrent(controller, owner, false)) remember(updated);
  }
  const pollFailurePrefix = '任务状态暂时无法读取：';
  const translatedError = error.startsWith(pollFailurePrefix)
    ? t('任务状态暂时无法读取：{detail}', {detail: m(error.slice(pollFailurePrefix.length))})
    : m(error);
  return <details className="web-source-separation" style={{borderTop: '1px solid var(--border)', padding: '12px 0', marginBottom: 16}}>
    <summary>{t("可选：先提取人声再转录")}</summary>
    <p className="hint">{t("这里只估计人声与伴奏，不保证得到主旋律。当前 CPU 单次片段最多 30 秒；原音频保留，分轨仍需试听和校订。")}</p>
    <p role="status">{engine ? engine.state === 'ready' && !separationReady(engine) ? t("组件可运行，但尚未验证分轨能力") : t(engineNames[engine.state]) : engineError ? t("分轨状态读取失败") : t("正在读取分轨组件状态")}</p>
    {(engineError || engine?.error || engine?.reason) && <p className="nr-error" role="alert">{engineError ? m(engineError) : engine?.error ? `${engine.error.code}: ${m(engine.error.message)}` : m(engine?.reason)}</p>}
    {engine && ['not_installed', 'unavailable'].includes(engine.state) && <p className="hint">{t("本站未提供可用分轨服务，可继续使用原音频转录。部署与组件授权由站点管理员处理。")}</p>}
    <div className="nr-actions"><button disabled={busy} onClick={() => void refreshEngine()}>{t("刷新分轨状态")}</button>
      <button disabled={busy || active || !canSelfTest} onClick={() => void action(selfTest)}>{t("自检已部署组件")}</button></div>
    <fieldset disabled={busy || active} style={{marginTop: 16}}><legend>{t("明确选择原音频片段")}</legend><div className="config-fields">
      <label className="field"><span>{t("分轨原音频")}</span><select value={assetId} onChange={event => {setAssetId(event.target.value); setSourceRevisionId(''); setJobs([]); setStart('0'); setEnd(''); setError('');}}><option value="">{t("请选择当前工程中的音频")}</option>{audioAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>
      <label className="field"><span>{t("分轨开始 / 秒")}</span><input type="text" inputMode="decimal" value={start} onChange={event => setStart(event.target.value)}/></label>
      <label className="field"><span>{t("分轨结束 / 秒")}</span><input type="text" inputMode="decimal" value={end} placeholder={t("明确填写，单次最多30秒")} onChange={event => setEnd(event.target.value)}/></label></div>
      {asset && <p className="hint">{t('原音频 {seconds} 秒。输出为本次片段的人声／伴奏估计，起点相对于该音频。', {seconds: asset.durationSec.toFixed(3)})}</p>}
      {rangeIssue && <p className="hint">{m(rangeIssue)}</p>}
      <button className="primary" disabled={!asset || !!rangeIssue || !separationReady(engine)} onClick={() => void action(separate)}>{t("按此片段生成人声与伴奏估计")}</button>
    </fieldset>
    <div className="nr-actions"><button disabled={busy} onClick={() => void refreshHistory()}>{t("刷新当前原音频的分轨历史")}</button><span>{t("不会重新执行历史任务；离开页面只停止轮询，不取消已提交任务。")}</span></div>
    {status && <p className="nr-status" role="status">{m(status)}</p>}{error && <p className="nr-error" role="alert">{translatedError}</p>}
    {!jobs.length && <p className="hint">{sourceRevisionId ? t("当前原音频尚无可恢复的分轨任务。") : t("选择原音频后可查看对应任务。")}</p>}
    {jobs.map(job => {
      let outputs: SeparationOutput[] = [], outputError = '';
      try {outputs = separationOutputs(job);} catch (failure) {outputError = text(failure);}
      return <details key={job.job_id} open={activeStates.has(job.status) || job.status === 'succeeded'} style={{marginTop: 16}}>
        <summary>{job.kind === 'engine_self_test' ? t("组件自检") : t("人声／伴奏分轨")} · {job.kind === 'engine_self_test' && job.status === 'succeeded' ? t("自检完成") : t(jobNames[job.status])}</summary><p>{m(job.stage)}</p>
        {job.progress !== null && <progress max={1} value={job.progress} aria-label={t("分轨任务实际进度")}/>}
        {job.cached && <p className="hint">{t("服务返回复用的已完成结果，未重新推理。")}</p>}
        {job.error && <p className="nr-error" role="alert">{job.error.code}: {m(job.error.message)}</p>}
        {job.status === 'waiting_for_engine' && <p className="hint">{t("本次未生成可采用声音。组件就绪后需明确重新提交，不会自动续跑。")}</p>}
        {(activeStates.has(job.status) || job.status === 'waiting_for_engine') && <button disabled={busy || job.status === 'cancel_requested'} onClick={() => void action(() => cancel(job))}>{t("取消此任务")}</button>}
        <p className="hint" style={{overflowWrap: 'anywhere'}}>{t('任务 {id}', {id: job.job_id})}</p>
        {outputError && <p className="nr-error" role="alert">{m(outputError)}</p>}
        {outputs.map(output => <StemResult key={`${job.job_id}:${output.revision_id}:${output.blob_hash}`} output={output} job={job} sourceRevisionId={sourceRevisionId} controller={controller} project={project} onAttach={onAttach}/>)}
      </details>;
    })}
  </details>;
}
