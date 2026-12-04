import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {TaskSpaceSummary} from "./TaskSpaceSummary";
import { createPortal } from "react-dom";
import { LIMITS, working, type Project } from "../domain/model";
import { WorkbenchError } from "../domain/errors";
import type {
  DesktopStatus,
  LibraryAsset,
  LibraryResult,
} from "../storage/desktop";
import type {
  AudioAnalysis,
  EngineStatus,
  ProcessingJob,
} from "../storage/processing";
import type { AnalysisCandidateRequest } from "./controller";
import {
  reviseCandidateRanges,
  selectCandidateRanges,
  type AnalysisCandidateRange,
  type CandidateEdit,
} from "../audio/analysis-candidates";
import "./processing.css";

export interface ProcessingController {
  libraryRequest<T>(tool: string, params?: Record<string, unknown>): Promise<T>;
  report(error: unknown): void;
  refreshLibrary(): Promise<void>;
  nativeAction(action: string, options?: { propagateErrors?: boolean }): Promise<void>;
  state: {
    project: Project | null;
    library: LibraryResult;
    desktopStatus: DesktopStatus | null;
  };
  run(type: "revision.snapshot", params: { name: string }): unknown;
  previewAsset(asset: LibraryAsset, start: number, end: number): Promise<void>;
  stopPreview(): void;
  createAnalysisCandidate(input: AnalysisCandidateRequest): Promise<string>;
}

export interface ProcessingEntry {
  job: ProcessingJob;
  label: string;
  source?: { asset: LibraryAsset; start: number; end: number };
}
// Preserve observed task IDs across closing and reopening a detail panel.
// Every reopened task is read again from the service before showing a new result.
const observedJobs = new WeakMap<
  ProcessingController,
  Map<string, ProcessingEntry[]>
>();
const terminal = new Set<ProcessingJob["status"]>([
  "waiting_for_engine",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);
const jobNames: Record<ProcessingJob["status"], string> = {
  queued: "排队中",
  waiting_for_engine: "等待引擎准备",
  running: "执行中",
  succeeded: "完成",
  failed: "失败",
  cancel_requested: "已请求取消",
  cancelled: "已取消",
  interrupted: "已中断",
};
const engineNames: Record<EngineStatus["state"], string> = {
  not_installed: "未安装",
  installing: "安装中",
  needs_self_test: "已检测到部署 · 待实际自检",
  runtime_ready: "运行时就绪 · 模型未就绪",
  ready: "引擎与模型就绪",
  invalid: "完整性校验失败",
  failed: "不可用",
};
export function seconds(value: number) {
  return value.toFixed(3);
}
function readableError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Only backend statuses advance the task. Completion callbacks run once per observed result. */
export function useProcessingJobs(
  controller: ProcessingController,
  completed?: (entry: ProcessingEntry) => Promise<void>,
  scope = "render",
) {
  const [entries, setEntries] = useState<ProcessingEntry[]>(
    () => observedJobs.get(controller)?.get(scope) ?? [],
  );
  const [error, setError] = useState("");
  const entriesRef = useRef(entries);
  const completeRef = useRef(completed);
  const handled = useRef(new Set<string>());
  const alive = useRef(true);
  entriesRef.current = entries;
  completeRef.current = completed;
  useEffect(() => {
    const fromService = (
      controller.state.desktopStatus?.processing_jobs ?? []
    ).filter(
      (job) =>
        job.kind.startsWith("engine_")
          ? scope === "engine-setup"
          : scope !== "engine-setup" &&
            (scope.startsWith("asset-")
              ? job.source_revision_ids?.includes(scope.slice(6))
              : job.kind === "asset_from_render" &&
                job.project_id === controller.state.project?.id),
    );
    if (fromService.length)
      setEntries((current) => {
        const known = new Map(current.map((e) => [e.job.job_id, e]));
        return fromService
          .map((job) => ({
            ...known.get(job.job_id),
            job,
            label:
              known.get(job.job_id)?.label ??
              (
                {
                  engine_import: "离线引擎导入",
                  engine_import_model: "固定模型导入",
                  engine_acquire_model: "固定模型获取",
                  engine_self_test: "引擎实际自检",
                  audio_analyze: "真实音频分析",
                  audio_process: "选区处理",
                  audio_separate: "人声与伴奏分离",
                  asset_from_render: "固定版本声音回库",
                  audio_recombine: "两轨重组",
                } as Record<string, string>
              )[job.kind] ??
              job.kind,
          }))
          .concat(
            current.filter(
              (e) => !fromService.some((j) => j.job_id === e.job.job_id),
            ),
          );
      });
  }, [
    controller,
    scope,
    controller.state.desktopStatus?.processing_jobs,
    controller.state.project?.id,
  ]);
  useEffect(() => {
    const scopes =
      observedJobs.get(controller) ?? new Map<string, ProcessingEntry[]>();
    scopes.set(scope, entries);
    observedJobs.set(controller, scopes);
  }, [controller, scope, entries]);

  useEffect(() => {
    alive.current = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      for (const entry of entriesRef.current) {
        if (stopped) return;
        if (
          terminal.has(entry.job.status) &&
          handled.current.has(entry.job.job_id)
        )
          continue;
        try {
          const job = await controller.libraryRequest<ProcessingJob>(
            "job_status",
            { job_id: entry.job.job_id },
          );
          if (stopped) return;
          setEntries((current) =>
            current.map((item) =>
              item.job.job_id === job.job_id ? { ...item, job } : item,
            ),
          );
          if (terminal.has(job.status) && !handled.current.has(job.job_id)) {
            handled.current.add(job.job_id);
            if (job.status === "succeeded")
              await completeRef.current?.({ ...entry, job });
          }
          if (!stopped) setError("");
        } catch (failure) {
          handled.current.delete(entry.job.job_id);
          if (!stopped) setError(readableError(failure));
        }
      }
      if (!stopped) timer = setTimeout(() => void poll(), 900);
    }
    void poll();
    return () => {
      stopped = true;
      alive.current = false;
      clearTimeout(timer);
    };
  }, [controller]);

  async function submit(
    tool: string,
    params: Record<string, unknown>,
    label: string,
    source?: ProcessingEntry["source"],
  ) {
    const reply = await controller.libraryRequest<{ job_id: string }>(tool, {
      ...params,
      operation_id: crypto.randomUUID(),
    });
    if (!reply || typeof reply.job_id !== "string")
      throw new Error("服务未返回任务 ID，不能确认已提交。");
    const job = await controller.libraryRequest<ProcessingJob>("job_status", {
      job_id: reply.job_id,
    });
    if (!alive.current) return;
    setEntries((current) => [
      { job, label, source },
      ...current.filter((item) => item.job.job_id !== job.job_id),
    ]);
    handled.current.delete(job.job_id);
  }
  async function cancel(id: string) {
    await controller.libraryRequest("job_cancel", {
      job_id: id,
    });
    const job = await controller.libraryRequest<ProcessingJob>("job_status", {
      job_id: id,
    });
    if (alive.current)
      setEntries((current) =>
        current.map((item) =>
          item.job.job_id === id ? { ...item, job } : item,
        ),
      );
  }
  async function retry(entry: ProcessingEntry) {
    await submit(
      "job_retry",
      { job_id: entry.job.job_id },
      entry.label,
      entry.source,
    );
  }
  return {
    entries,
    error,
    submit,
    cancel,
    retry,
    active: entries.some((entry) => !terminal.has(entry.job.status)),
  };
}

export function ProcessingTasks({
  entries,
  error,
  pending,
  cancel,
  retry,
}: {
  entries: ProcessingEntry[];
  error: string;
  pending: boolean;
  cancel: (id: string) => void;
  retry: (entry: ProcessingEntry) => void;
}) {
  if (!entries.length && !error) return null;
  return (
    <div
      className="processing-tasks"
      aria-live="polite"
      aria-label="音频处理任务"
    >
      {error && (
        <p className="processing-error" role="alert">
          任务状态或结果暂时无法读取：{error}
        </p>
      )}
      {entries.map(({ job, label, ...rest }) => {
        const runningSec = Math.max(
          0,
          (Date.parse(job.ended_at ?? new Date().toISOString()) -
            Date.parse(job.started_at ?? job.created_at)) /
            1000,
        );
        return (
          <article key={job.job_id} className={`processing-task ${job.status}`}>
            <div className="processing-heading">
              <strong>{label}</strong>
              <span>{jobNames[job.status]}</span>
            </div>
            <p>
              {job.stage || "服务尚未提供阶段"}
              {Number.isFinite(runningSec)
                ? ` · ${Math.floor(runningSec)} 秒`
                : ""}
              {job.cached ? " · 复用缓存结果" : ""}
            </p>
            {job.progress !== null && Number.isFinite(job.progress) && (
              <div className="processing-progress">
                <progress
                  max="1"
                  value={job.progress}
                  aria-label={`${label}实际进度`}
                />
                <span>{Math.round(job.progress * 100)}%</span>
              </div>
            )}
            <TaskSpaceSummary job={job}/>
            {job.error && (
              <p className="processing-error">
                {job.error.code}: {job.error.message}
              </p>
            )}
            {job.status === "waiting_for_engine" && <p className="processing-note">
              本次尝试已停止，尚未发布结果。请先在依赖准备中补齐并自检引擎，再点击“重新执行”；不会自动续跑。
            </p>}
            <div className="processing-actions">
              {(!terminal.has(job.status) || job.status === "waiting_for_engine") && (
                <button
                  disabled={pending || job.status === "cancel_requested"}
                  onClick={() => cancel(job.job_id)}
                >
                  {job.status === "waiting_for_engine" ? "取消等待" : "取消任务"}
                </button>
              )}
              {(job.status === "waiting_for_engine" || job.status === "failed" ||
                job.status === "interrupted" ||
                job.status === "cancelled") && (
                <button
                  disabled={pending}
                  onClick={() => retry({ job, label, ...rest })}
                >
                  重新执行
                </button>
              )}
              <code title={job.job_id}>{job.job_id}</code>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function ProcessingDialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="processing-dialog"
      aria-label={title}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={`关闭${title}`} onClick={close}>
          ×
        </button>
      </header>
      <div className="processing-dialog-content">{children}</div>
    </dialog>,
    document.body,
  );
}

type EngineInstallAction = "import-engine" | "import-model" | "download-engine" | "reuse-engine";
const engineInstallActions: Partial<Record<string, EngineInstallAction>> = {
  engine_import: "import-engine",
  engine_import_model: "import-model",
  engine_acquire_model: "download-engine",
};

/** Engine preparation is library-wide and does not require a source or project. */
export function EngineSetupPanel({
  controller,
  onEngineStatus,
  onBusyChange,
  refreshToken = 0,
}: {
  controller: ProcessingController;
  onEngineStatus?: (status: EngineStatus | null) => void;
  onBusyChange?: (busy: boolean) => void;
  refreshToken?: number;
}) {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [engineError, setEngineError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [installAction, setInstallAction] = useState<EngineInstallAction | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const mounted = useRef(true);
  const readSequence = useRef(0);
  const inFlight = useRef(false);
  const statusCallback = useRef(onEngineStatus);
  const busyCallback = useRef(onBusyChange);
  statusCallback.current = onEngineStatus;
  busyCallback.current = onBusyChange;
  const refreshEngine = useCallback(async () => {
    const sequence = ++readSequence.current;
    try {
      const result = await controller.libraryRequest<EngineStatus>("engine_status", {});
      if (!mounted.current || sequence !== readSequence.current) return;
      setEngine(result);
      setEngineError("");
      statusCallback.current?.(result);
    } catch (failure) {
      if (!mounted.current || sequence !== readSequence.current) return;
      setEngine(null);
      setEngineError(readableError(failure));
      statusCallback.current?.(null);
    }
  }, [controller]);
  const jobs = useProcessingJobs(controller, async () => {
    await controller.refreshLibrary();
  }, "engine-setup");
  // Failed and cancelled self-tests can change capabilities too. Read the engine
  // after observing each actual terminal state, not only successful installation.
  const settledJobs = jobs.entries.filter(entry => terminal.has(entry.job.status))
    .map(entry => `${entry.job.job_id}:${entry.job.status}`).sort().join("|");
  useEffect(() => {
    mounted.current = true;
    setEngine(null);
    statusCallback.current?.(null);
    void refreshEngine();
    return () => {
      mounted.current = false;
      readSequence.current++;
      busyCallback.current?.(false);
    };
  }, [refreshEngine, controller.state.desktopStatus?.library_id, controller.state.desktopStatus?.root, refreshToken]);
  const lastSettledJobs = useRef(settledJobs);
  useEffect(() => {
    if (lastSettledJobs.current === settledJobs) return;
    lastSettledJobs.current = settledJobs;
    if (settledJobs) void refreshEngine();
  }, [refreshEngine, settledJobs]);
  const busy = pending || jobs.active;
  const externalReference = engine?.source === "external_reference";
  useEffect(() => {
    busyCallback.current?.(busy);
  }, [busy]);
  async function action(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (failure) {
      if (failure instanceof WorkbenchError && failure.code === "cancelled") return;
      if (mounted.current) setError(readableError(failure));
      controller.report(failure);
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }
  function openInstall(value: EngineInstallAction) {
    if (externalReference && value !== "reuse-engine") {
      setError("请先解除引擎引用，再导入或获取运行时与模型。");
      return;
    }
    setAcknowledged(false);
    setError("");
    setInstallAction(value);
  }
  function closeInstall() {
    setAcknowledged(false);
    setInstallAction(null);
  }
  const runtimeState = engine ? {
    not_installed: "未安装",
    installing: "准备中",
    needs_self_test: "已检测到部署 · 待实际自检",
    runtime_ready: "运行时已通过实际自检",
    ready: "运行时已通过实际自检",
    invalid: "完整性校验失败",
    failed: "运行状态不可用 · 请查看错误",
  }[engine.state] : "尚未确认";
  const modelState = !engine ? "尚未确认" : engine.model_state === "verified"
    ? "已通过实际自检" : engine.model_state === "model_missing" ? "未准备"
      : engine.model_state === "needs_self_test" ? "已检测到文件 · 待实际自检" : "尚未确认";
  const selfTest = jobs.entries.find(entry => entry.job.kind === "engine_self_test")?.job;
  return (
    <section className="audio-processing" data-testid="engine-setup-panel" aria-label="分析与分离引擎设置">
      <div className="processing-heading">
        <span className="processing-tag">本地算法 / CPU</span>
        <span>{engine ? engineNames[engine.state] : engineError ? "引擎状态读取失败" : "正在读取引擎状态"}</span>
      </div>
      <details className="processing-section" open>
        <summary>引擎状态与安装</summary>
        <dl className="processing-facts">
          <dt>运行时安装与校验</dt><dd>{runtimeState}</dd>
          <dt>固定模型 htdemucs</dt><dd>{modelState}</dd>
          <dt>实际自检</dt>
          <dd>{externalReference && engine?.state === "needs_self_test" ? "当前外部引用尚未实际自检"
            : selfTest ? jobNames[selfTest.status] : engine?.capabilities.includes("separate")
            ? "已验证分析与分离能力" : engine?.capabilities.includes("analyze")
              ? "已验证分析能力 · 分离尚未就绪" : "尚无已验证能力"}</dd>
          <dt>实际设备</dt><dd>{engine?.device ?? "未知"}</dd>
          <dt>后端 / 运行时</dt>
          <dd>{engine?.backend_version ?? "未知"} / {engine?.runtime_version ?? "未知"}</dd>
          <dt>已验证能力</dt>
          <dd>{engine?.capabilities.length ? engine.capabilities.join("、") : "尚无已验证能力"}</dd>
          <dt>位置</dt><dd>{engine?.root ?? "未注册安装位置"}</dd>
          <dt>引擎来源</dt><dd>{externalReference ? "外部引用 · 原目录需保留" : engine ? "应用管理" : "尚未确认"}</dd>
          {externalReference && <><dt>引用修订</dt><dd>{engine?.reference_revision ?? "尚未确认"}</dd></>}
        </dl>
        {(engineError || engine?.error) && <p className="processing-error" role="alert">
          {engineError || `${engine?.error?.code}: ${engine?.error?.message}`}
        </p>}
        <div className="processing-actions">
          <button disabled={pending} onClick={() => void action(refreshEngine)}>刷新状态</button>
          <button disabled={busy} onClick={() => void action(() => jobs.submit("engine_self_test", {}, "引擎实际自检"))}>运行真实自检</button>
          <button disabled={busy || !engine || externalReference} onClick={() => openInstall("import-engine")}>导入离线引擎包</button>
          <button disabled={busy || !engine || externalReference} onClick={() => openInstall("import-model")}>导入固定模型文件</button>
          <button disabled={busy || !engine || externalReference || !engine.preset.source_urls.length} onClick={() => openInstall("download-engine")}>获取批准模型</button>
          <button disabled={busy || !engine} onClick={() => openInstall("reuse-engine")}>引用现有固定引擎</button>
          {externalReference && <button disabled={busy} onClick={() => void action(async () => {
            try { await controller.nativeAction("detach-engine", { propagateErrors: true }); }
            finally { await refreshEngine(); }
          })}>解除引擎引用</button>}
        </div>
        <p className="processing-note">
          运行时与模型分别管理；模型导入只接受固定清单中的哈希文件，导入后运行真实自检才能开放分离。素材包与工程包不携带模型权重。
        </p>
        {externalReference && <p className="processing-note">
          当前使用外部引擎引用，不复制运行时或模型；请保留原目录。引用期间暂停安装与模型写入，自检仍以实际结果为准；未知权重条款保持未确认。
        </p>}
      </details>
      {error && <p className="processing-error" role="alert">{error}</p>}
      <ProcessingTasks entries={jobs.entries} error={jobs.error} pending={pending}
        cancel={id => void action(() => jobs.cancel(id))}
        retry={entry => {
          const install = engineInstallActions[entry.job.kind];
          // Installation retries must repeat the existing terms and native
          // confirmation flow instead of reusing a previously approved path.
          if (install) openInstall(install);
          else void action(() => jobs.retry(entry));
        }} />
      {installAction && engine && <ProcessingDialog
        title={installAction === "reuse-engine" ? "引用现有固定引擎" : installAction === "download-engine" ? "获取批准模型" : installAction === "import-model" ? "导入固定模型文件" : "导入离线引擎包"}
        close={closeInstall}>
        <dl className="processing-facts">
          <dt>用途</dt><dd>本地节奏分析与人声 / 伴奏分离</dd>
          <dt>预设</dt><dd>{engine.preset.id}</dd>
          <dt>预设清单总大小</dt>
          <dd>{engine.preset.estimated_bytes > 0 ? `${(engine.preset.estimated_bytes / 1024 / 1024).toFixed(1)} MiB` : "未知 · 清单尚未确认"}</dd>
          <dt>代码许可</dt><dd>{engine.preset.code_license}</dd>
          <dt>权重条款</dt><dd>{engine.preset.model_terms}</dd>
          <dt>{installAction === "reuse-engine" ? "引用位置" : "安装位置"}</dt>
          <dd>{installAction === "reuse-engine" ? "由桌面管理器选择现有固定引擎目录" : engine.root ?? "桌面引擎管理器将显示应用专用位置"}</dd>
          <dt>批准来源</dt>
          <dd>{!engine.preset.source_urls.length && "批准来源尚未登记"}
            {engine.preset.source_urls.map(url => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
          </dd>
        </dl>
        {installAction === "reuse-engine" && <p className="processing-note">
          桌面管理器会按固定清单逐项校验现有目录，不复制运行时或模型。引用后原目录必须保留，完成引用仍需运行真实自检；未知权重条款保持未确认。
        </p>}
        <label className="processing-check">
          <input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
          {installAction === "reuse-engine"
            ? "我已阅读引用方式、来源与条款说明，继续选择已有目录；未知权重条款仍未确认。"
            : "我已阅读以上来源、用途及许可条款，继续由桌面管理器确认安装。"}
        </label>
        <p className="processing-note">安装、模型准备或引擎引用的重试会重新确认说明并选择来源；取消不会被记为完成。</p>
        <div className="processing-actions">
          <button disabled={pending} onClick={closeInstall} autoFocus>取消</button>
          <button className="primary" disabled={!acknowledged || busy}
            onClick={() => void action(async () => {
              try { await controller.nativeAction(installAction, { propagateErrors: true }); }
              finally { await refreshEngine(); }
              if (mounted.current) closeInstall();
            })}>
            继续{installAction === "reuse-engine" ? "选择现有引擎目录" : installAction === "download-engine" ? "获取批准模型" : installAction === "import-model" ? "选择固定哈希模型文件" : "选择引擎包"}
          </button>
        </div>
        {error && <p className="processing-error" role="alert">{error}</p>}
      </ProcessingDialog>}
    </section>
  );
}

type CandidateMethod = "grid" | "onset" | "silence";
type AnalysisCorrection = AudioAnalysis["corrections"][number] & {
  kind?: "manual" | "candidate_seed" | "candidate_revision";
  candidate_ranges?: AnalysisCandidateRange[];
  candidate_method?: CandidateMethod;
  suggestion_min_duration_sec?: number;
};
type SavedAnalysis = Omit<AudioAnalysis, "corrections"> & {
  corrections: AnalysisCorrection[];
};
interface CandidateResult {
  analysis_id: string;
  base_correction_id: string | null;
  snapshot_correction_id: string | null;
  candidate_ranges: AnalysisCandidateRange[];
  method: CandidateMethod;
}
interface CandidateSet {
  analysisId: string;
  method: CandidateMethod;
  minDurationSec: number;
  baseCorrectionId: string | null;
  snapshotCorrectionId: string | null;
  items: AnalysisCandidateRange[];
  selectedIds: string[];
  historyIds: string[];
  edits: CandidateEdit[];
}
interface CandidateAdoption extends AnalysisCandidateRequest {
  projectName: string;
  analysisRootStartSec: number;
  ranges: { start_sec: number; end_sec: number }[];
  tracks: { id: string; name: string }[];
}
interface CorrectionDraft {
  bpm: string;
  beats: string;
}
function latestValues(analysis: SavedAnalysis) {
  const correction = analysis.corrections
    .filter((item) => item.kind === undefined || item.kind === "manual")
    .at(-1);
  return {
    bpm: correction ? correction.bpm : analysis.tempo.bpm,
    beats: correction ? correction.beat_times : analysis.beat_times,
    correction,
  };
}
function draftFor(analysis: SavedAnalysis): CorrectionDraft {
  const current = latestValues(analysis);
  return {
    bpm: current.bpm === null ? "" : String(current.bpm),
    beats: current.beats.map(String).join(", "),
  };
}
function AnalysisOverlay({ analysis }: { analysis: SavedAnalysis }) {
  const { range, measurements } = analysis;
  const values = latestValues(analysis);
  const duration = range.root_end_sec - range.root_start_sec;
  const x = (time: number) => ((time - range.root_start_sec) / duration) * 600;
  const maximum = Math.max(
    0.000001,
    ...measurements.energy_curve.map((point) => point.rms),
  );
  const points = measurements.energy_curve
    .map((point) => `${x(point.time_sec)},${70 - (point.rms / maximum) * 52}`)
    .join(" ");
  return (
    <div className="processing-overlay">
      <svg
        viewBox="0 0 600 84"
        role="img"
        aria-label="实际窗口 RMS、拍点、起音与静音源时间覆盖层"
      >
        <defs>
          <clipPath id={`processing-plot-${analysis.analysis_id}`}>
            <rect width="600" height="84" />
          </clipPath>
        </defs>
        <g clipPath={`url(#processing-plot-${analysis.analysis_id})`}>
          {measurements.silence_intervals.map((item, index) => (
            <rect
              key={index}
              className="processing-silence"
              x={x(item.start_sec)}
              y="0"
              width={Math.max(0, x(item.end_sec) - x(item.start_sec))}
              height="84"
            />
          ))}
          <polyline className="processing-energy" points={points} fill="none" />
          {analysis.onset_times.map((time, index) => (
            <line
              key={`onset-${index}`}
              className="processing-onset"
              x1={x(time)}
              x2={x(time)}
              y1="46"
              y2="82"
            />
          ))}
          {values.beats.map((time, index) => (
            <line
              key={`beat-${index}`}
              className={
                values.correction
                  ? "processing-corrected-beat"
                  : "processing-beat"
              }
              x1={x(time)}
              x2={x(time)}
              y1="0"
              y2="28"
            />
          ))}
        </g>
      </svg>
      <div className="processing-legend">
        <span>RMS 相对高度</span>
        <span className="beat">
          {values.correction ? "人工拍点" : "算法拍点"}
        </span>
        <span className="onset">算法起音</span>
        <span>阴影：静音</span>
      </div>
      <div className="processing-heading mono">
        <span>{seconds(range.root_start_sec)} 秒</span>
        <span>{seconds(range.root_end_sec)} 秒</span>
      </div>
    </div>
  );
}

export function AudioProcessingPanel({
  controller,
  asset,
}: {
  controller: ProcessingController;
  asset: LibraryAsset;
}) {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [engineBusy, setEngineBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const candidateSaveOperation = useRef<{
    signature: string;
    id: string;
  } | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(Math.min(20, asset.duration_sec));
  const [threshold, setThreshold] = useState(-50);
  const [silenceSec, setSilenceSec] = useState(0.25);
  const [windowSec, setWindowSec] = useState(0.05);
  const [tempoMin, setTempoMin] = useState(40);
  const [tempoMax, setTempoMax] = useState(240);
  const [backtrack, setBacktrack] = useState(true);
  const [analyses, setAnalyses] = useState<SavedAnalysis[]>([]);
  const [analysisId, setAnalysisId] = useState("");
  const [readId, setReadId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, CorrectionDraft>>({});
  const [candidates, setCandidates] = useState<CandidateSet | null>(null);
  const [adoption, setAdoption] = useState<CandidateAdoption | null>(null);
  const [adoptedBranch, setAdoptedBranch] = useState("");
  const [method, setMethod] = useState<CandidateMethod>("onset");
  const [candidateDrafts, setCandidateDrafts] = useState<
    Record<string, { start: number; end: number; split: number; label: string }>
  >({});
  const [newCandidateStart, setNewCandidateStart] = useState(0);
  const [newCandidateEnd, setNewCandidateEnd] = useState(1);
  const [minimum, setMinimum] = useState(0.08);
  const [slicePrefix, setSlicePrefix] = useState(
    `${asset.name.slice(0, 140)} · 候选`,
  );
  const [savedSlices, setSavedSlices] = useState<LibraryAsset[]>([]);
  const [gain, setGain] = useState(1);
  const [fadeIn, setFadeIn] = useState(0.02);
  const [fadeOut, setFadeOut] = useState(0.02);
  const [processedName, setProcessedName] = useState(
    `${asset.name.slice(0, 150)} · 加工`,
  );
  const [separateOpen, setSeparateOpen] = useState(false);
  const analysis = analyses.find((item) => item.analysis_id === analysisId);
  const draft = analysis
    ? (drafts[analysis.analysis_id] ?? draftFor(analysis))
    : null;
  const sourceOffset = asset.slice?.start_sec ?? 0;
  const validRange =
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start &&
    end <= asset.duration_sec;
  const duration = end - start;
  const playable = asset.kind === "audio" && asset.availability === "available";
  const canSeparate =
    engine?.state === "ready" && engine.capabilities.includes("separate");
  const jobs = useProcessingJobs(
    controller,
    async (entry) => {
      if (entry.job.result?.analysis_id) {
        const result = await controller.libraryRequest<SavedAnalysis>(
          "analysis_read",
          { analysis_id: entry.job.result.analysis_id },
        );
        storeAnalysis(result, true);
      }
      await controller.refreshLibrary();
    },
    `asset-${asset.revision_id}`,
  );
  const processingBusy = jobs.active || engineBusy;
  useEffect(() => () => controller.stopPreview(), [controller]);
  useEffect(() => {
    let current = true;
    void controller
      .libraryRequest<{ items: SavedAnalysis[] }>("analysis_list", {
        asset_revision_id: asset.revision_id,
        limit: 20,
      })
      .then((result) => {
        if (!current) return;
        for (const item of result.items) storeAnalysis(item);
        if (result.items.length)
          setAnalysisId((id) => id || result.items[0].analysis_id);
      })
      .catch((failure) => {
        if (current) setError(`已保存分析读取失败：${readableError(failure)}`);
      });
    return () => {
      current = false;
    };
  }, [controller, asset.revision_id]);

  async function action(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (failure) {
      setError(readableError(failure));
      controller.report(failure);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function storeAnalysis(result: SavedAnalysis, select = false) {
    if (result.asset_revision_id !== asset.revision_id)
      throw new Error("分析属于其他素材固定版本，不能展示在当前素材上。");
    setAnalyses((current) => [
      result,
      ...current.filter((item) => item.analysis_id !== result.analysis_id),
    ]);
    // A rerun creates another result; it never resets an existing manual draft.
    setDrafts((current) =>
      current[result.analysis_id]
        ? current
        : { ...current, [result.analysis_id]: draftFor(result) },
    );
    if (select) setAnalysisId(result.analysis_id);
  }
  async function correct(bpmOverride?: number | null) {
    if (!analysis || !draft) return;
    if (candidates?.edits.length)
      throw new Error("请先保存或丢弃待提交候选编辑，再改变节奏校正。");
    const bpm =
      bpmOverride !== undefined
        ? bpmOverride
        : draft.bpm.trim()
          ? Number(draft.bpm)
          : null;
    if (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 300))
      throw new Error("人工 BPM 须在 20–300 内；留空表示未知。");
    const beats = draft.beats.trim()
      ? draft.beats.split(/[,，\s]+/).map(Number)
      : [];
    if (
      beats.some(
        (time, index) =>
          !Number.isFinite(time) ||
          time < analysis.range.root_start_sec ||
          time > analysis.range.root_end_sec ||
          (index > 0 && time <= beats[index - 1]),
      )
    )
      throw new Error("拍点使用源文件绝对秒，须在分析范围内且严格递增。");
    await controller.libraryRequest("analysis_correct", {
      analysis_id: analysis.analysis_id,
      base_correction_id: analysis.corrections.at(-1)?.correction_id ?? null,
      bpm,
      beat_times: beats,
      operation_id: crypto.randomUUID(),
    });
    const result = await controller.libraryRequest<SavedAnalysis>(
      "analysis_read",
      { analysis_id: analysis.analysis_id },
    );
    storeAnalysis(result);
    restoreCandidates(result);
    setDrafts((current) => ({
      ...current,
      [result.analysis_id]: draftFor(result),
    }));
  }
  async function preview(source: LibraryAsset, from: number, to: number) {
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from < 0 ||
      to <= from ||
      to > source.duration_sec
    )
      throw new Error("试听范围不合法。");
    controller.stopPreview();
    await controller.previewAsset(source, from, Math.min(to, from + 30));
  }
  async function getCandidates() {
    if (!analysis) return;
    const result = await controller.libraryRequest<CandidateResult>(
      "audio_slice_candidates",
      { analysis_id: analysis.analysis_id, method, min_duration_sec: minimum },
    );
    if (result.analysis_id !== analysis.analysis_id)
      throw new Error("候选范围与当前分析不匹配。");
    setCandidates({
      analysisId: analysis.analysis_id,
      method,
      minDurationSec: minimum,
      baseCorrectionId: result.base_correction_id,
      snapshotCorrectionId: result.snapshot_correction_id,
      items: result.candidate_ranges,
      selectedIds: [],
      historyIds: result.candidate_ranges.flatMap((item) => [
        item.candidate_id,
        ...item.source_candidate_ids,
      ]),
      edits: [],
    });
    setCandidateDrafts({});
    setMethod(result.method);
  }
  // root_* belongs to the decoded blob used by this analysis, including stems.
  const assetTime = (time: number) =>
    analysis
      ? analysis.range.asset_start_sec + time - analysis.range.root_start_sec
      : NaN;
  const legalCandidate = (item: AnalysisCandidateRange) =>
    !!analysis &&
    Number.isFinite(item.start_sec) &&
    Number.isFinite(item.end_sec) &&
    item.start_sec >= analysis.range.root_start_sec &&
    item.end_sec <= analysis.range.root_end_sec &&
    assetTime(item.start_sec) >= 0 &&
    assetTime(item.end_sec) <= asset.duration_sec &&
    item.end_sec - item.start_sec >= 1 / analysis.measurements.sample_rate;
  async function saveCandidates() {
    if (!candidates || candidates.analysisId !== analysisId) return;
    for (let index = 0; index < candidates.items.length; index++) {
      const item = candidates.items[index];
      if (!candidates.selectedIds.includes(item.candidate_id)) continue;
      if (!legalCandidate(item))
        throw new Error(
          `第 ${index + 1} 个候选不在当前素材范围内或短于一个采样帧。`,
        );
      const reply = await controller.libraryRequest<
        LibraryAsset | { asset: LibraryAsset }
      >("library_create_slice", {
        asset_revision_id: asset.revision_id,
        start_sec: assetTime(item.start_sec),
        end_sec: assetTime(item.end_sec),
        name: `${slicePrefix.trim()} ${index + 1}`,
        expected_generation: controller.state.library.generation,
        operation_id: crypto.randomUUID(),
      });
      const saved = "asset" in reply ? reply.asset : reply;
      setSavedSlices((current) => [...current, saved]);
      setCandidates(
        (current) =>
          current && {
            ...current,
            selectedIds: current.selectedIds.filter(
              (id) => id !== item.candidate_id,
            ),
          },
      );
      await controller.refreshLibrary();
    }
  }
  function candidateContext() {
    if (!analysis || !candidates) throw new Error("请先读取候选。");
    return {
      root_start_sec: analysis.range.root_start_sec,
      root_end_sec: analysis.range.root_end_sec,
      sample_rate: analysis.measurements.sample_rate,
      historical_candidate_ids: [...new Set(candidates.historyIds)],
      foreign_candidate_ids: [],
    };
  }
  function editCandidate(edit: CandidateEdit) {
    if (!candidates || pending) return;
    try {
      if (candidates.edits.length >= 100)
        throw new Error("待保存动作已达 100 个，请先保存再继续编辑。");
      const items = reviseCandidateRanges(
        candidates.items,
        edit,
        candidateContext(),
      );
      setCandidates({
        ...candidates,
        items,
        historyIds: [
          ...new Set([
            ...candidates.historyIds,
            ...items.map((item) => item.candidate_id),
          ]),
        ],
        selectedIds: candidates.selectedIds.filter((id) =>
          items.some((item) => item.candidate_id === id),
        ),
        edits: [...candidates.edits, edit],
      });
      setCandidateDrafts({});
      setError("");
    } catch (failure) {
      setError(readableError(failure));
    }
  }
  function candidateDraft(item: AnalysisCandidateRange) {
    return (
      candidateDrafts[item.candidate_id] ?? {
        start: item.start_sec,
        end: item.end_sec,
        split: (item.start_sec + item.end_sec) / 2,
        label: item.label,
      }
    );
  }
  function changeCandidateDraft(
    item: AnalysisCandidateRange,
    change: Partial<ReturnType<typeof candidateDraft>>,
  ) {
    setCandidateDrafts((current) => ({
      ...current,
      [item.candidate_id]: { ...candidateDraft(item), ...change },
    }));
  }
  function restoreCandidates(result: SavedAnalysis) {
    const correction = [...result.corrections]
      .reverse()
      .find((item) => item.candidate_ranges !== undefined);
    if (!correction?.candidate_ranges) {
      setCandidates(null);
      return;
    }
    setMethod(correction.candidate_method ?? "onset");
    setNewCandidateStart(result.range.root_start_sec);
    setNewCandidateEnd(
      Math.min(result.range.root_end_sec, result.range.root_start_sec + 1),
    );
    setCandidates({
      analysisId: result.analysis_id,
      method: correction.candidate_method ?? "onset",
      minDurationSec: correction.suggestion_min_duration_sec ?? minimum,
      baseCorrectionId: result.corrections.at(-1)?.correction_id ?? null,
      snapshotCorrectionId: correction.correction_id,
      items: correction.candidate_ranges,
      selectedIds: [],
      edits: [],
      historyIds: [
        ...new Set(
          result.corrections.flatMap(
            (item) =>
              item.candidate_ranges?.flatMap((range) => [
                range.candidate_id,
                ...range.source_candidate_ids,
              ]) ?? [],
          ),
        ),
      ],
    });
    setCandidateDrafts({});
  }
  async function saveCandidateEdits() {
    if (!analysis || !candidates) return;
    const selectedIds = candidates.selectedIds;
    const params = {
      analysis_id: analysis.analysis_id,
      base_correction_id: candidates.baseCorrectionId,
      method: candidates.method,
      min_duration_sec: candidates.minDurationSec,
      ...(candidates.edits.length
        ? { candidate_edits: candidates.edits }
        : { candidate_ranges: candidates.items }),
    };
    const signature = JSON.stringify(params);
    if (candidateSaveOperation.current?.signature !== signature)
      candidateSaveOperation.current = { signature, id: crypto.randomUUID() };
    await controller.libraryRequest("analysis_correct", {
      ...params,
      operation_id: candidateSaveOperation.current.id,
    });
    const result = await controller.libraryRequest<SavedAnalysis>(
      "analysis_read",
      { analysis_id: analysis.analysis_id },
    );
    storeAnalysis(result);
    restoreCandidates(result);
    setCandidates(
      (current) =>
        current && {
          ...current,
          selectedIds: selectedIds.filter((id) =>
            current.items.some((item) => item.candidate_id === id),
          ),
        },
    );
  }
  async function reloadSavedCandidates() {
    if (!analysis) return;
    const result = await controller.libraryRequest<SavedAnalysis>(
      "analysis_read",
      { analysis_id: analysis.analysis_id },
    );
    storeAnalysis(result);
    restoreCandidates(result);
  }
  useEffect(() => {
    if (analysis) restoreCandidates(analysis);
    else setCandidates(null);
  }, [analysisId]);
  const selectedCandidateIds = candidates?.selectedIds ?? [];
  const candidatesEdited = !!candidates?.edits.length;
  function prepareAdoption() {
    const project = controller.state.project;
    if (
      !analysis ||
      !candidates ||
      candidates.analysisId !== analysis.analysis_id ||
      !project ||
      !selectedCandidateIds.length ||
      candidatesEdited
    )
      return;
    const tracks = working(project).tracks.map(({ id, name }) => ({
      id,
      name,
    }));
    setAdoption({
      projectId: project.id,
      projectName: project.name,
      expectedGeneration: project.version,
      branchId: project.activeBranchId,
      analysisId: analysis.analysis_id,
      method: candidates.method,
      minDurationSec: candidates.minDurationSec,
      mode: "markers",
      correctionId: candidates.snapshotCorrectionId ?? undefined,
      candidateIds: selectedCandidateIds,
      timelineStartSec: 0,
      trackId: tracks[0]?.id,
      name: `${project.name.slice(0, 140)} · 分析候选`,
      analysisRootStartSec: analysis.range.root_start_sec,
      tracks,
      ranges: selectCandidateRanges(
        candidates.items,
        selectedCandidateIds,
        candidateContext(),
        { require_confirmed: true },
      ),
    });
  }
  async function adoptCandidates() {
    if (!adoption) return;
    const branchId = await controller.createAnalysisCandidate(adoption);
    setAdoptedBranch(branchId);
    setAdoption(null);
  }
  const taskControls = (
    <ProcessingTasks
      entries={jobs.entries}
      error={jobs.error}
      pending={pending}
      cancel={(id) => void action(() => jobs.cancel(id))}
      retry={(entry) => void action(() => jobs.retry(entry))}
    />
  );
  const results = jobs.entries.filter(
    (entry) =>
      entry.job.status === "succeeded" && entry.job.result?.assets?.length,
  );
  const resultPanel = results.map((entry) => (
    <div className="processing-result" key={entry.job.job_id}>
      <strong>{entry.label} · 已登记新素材</strong>
      <p className="processing-note">
        处理源范围{" "}
        {entry.source
          ? `${seconds((entry.source.asset.slice?.start_sec ?? 0) + entry.source.start)}–${seconds((entry.source.asset.slice?.start_sec ?? 0) + entry.source.end)} 秒`
          : "见任务来源记录"}
        。切换试听会停止上一个预览。
      </p>
      <div className="processing-actions">
        {entry.source && (
          <button
            disabled={pending}
            onClick={() =>
              void action(() =>
                preview(
                  entry.source!.asset,
                  entry.source!.start,
                  entry.source!.end,
                ),
              )
            }
          >
            A · 原始选区
          </button>
        )}
        {entry.job.result!.assets!.map((output) => (
          <button
            key={output.revision_id}
            disabled={pending || output.availability !== "available"}
            onClick={() =>
              void action(() => preview(output, 0, output.duration_sec))
            }
          >
            B · {output.name}
          </button>
        ))}
        {entry.label === "人声 / 伴奏分离" && (
          <button
            disabled={pending || processingBusy}
            onClick={() =>
              void action(() =>
                jobs.submit(
                  "audio_recombine",
                  {
                    job_id: entry.job.job_id,
                    name: `${entry.source?.asset.name.slice(0, 150) ?? "分轨"} · 分离重组`,
                  },
                  "固定分轨重组回库",
                  entry.source,
                ),
              )
            }
          >
            生成实际分轨重组供试听
          </button>
        )}
        <button onClick={() => controller.stopPreview()}>■ 停止</button>
      </div>
      {entry.label === "人声 / 伴奏分离" && (
        <p className="processing-note">
          原始选区、分轨与重组都使用实际音频资源。真人分离质量与人工听感仍待验证。
        </p>
      )}
    </div>
  ));

  if (asset.kind !== "audio") return null;
  return (
    <section className="audio-processing" data-testid="audio-processing-panel">
      <h4>音频分析与处理</h4>
      <EngineSetupPanel controller={controller} onEngineStatus={setEngine} onBusyChange={setEngineBusy} />
      <div className="processing-fields">
        <label>
          素材起点 / 秒
          <input
            aria-label="处理素材起点"
            type="number"
            min="0"
            max={asset.duration_sec}
            step="0.01"
            value={start}
            onChange={(event) => setStart(Number(event.target.value))}
          />
        </label>
        <label>
          素材终点 / 秒
          <input
            aria-label="处理素材终点"
            type="number"
            min="0"
            max={asset.duration_sec}
            step="0.01"
            value={end}
            onChange={(event) => setEnd(Number(event.target.value))}
          />
        </label>
      </div>
      <p className="processing-note">
        源文件范围 {seconds(sourceOffset + start)}–{seconds(sourceOffset + end)}{" "}
        秒；固定素材版本 <code>{asset.revision_id}</code>。
      </p>
      {!validRange && (
        <p role="alert" className="processing-error">
          选区须在素材内，终点大于起点。
        </p>
      )}
      <div className="processing-actions">
        <button
          disabled={pending || !playable || !validRange}
          onClick={() => void action(() => preview(asset, start, end))}
        >
          ▷ 试听原始选区{duration > 30 ? "前 30 秒" : ""}
        </button>
        <button onClick={() => controller.stopPreview()}>■ 停止</button>
      </div>
      <details className="processing-section" open>
        <summary>
          算法节奏分析 ·{" "}
          {analysis
            ? analysis.corrections.length
              ? "已计算 / 已人工校正"
              : "已计算"
            : "未载入结果"}
        </summary>
        <details>
          <summary>分析参数</summary>
          <div className="processing-fields">
            <label>
              静音阈值 / dBFS
              <input
                type="number"
                min="-100"
                max="-10"
                step="1"
                value={threshold}
                onChange={(event) => setThreshold(Number(event.target.value))}
              />
            </label>
            <label>
              最短静音 / 秒
              <input
                type="number"
                min="0.02"
                max="5"
                step="0.01"
                value={silenceSec}
                onChange={(event) => setSilenceSec(Number(event.target.value))}
              />
            </label>
            <label>
              RMS 窗口 / 秒
              <input
                type="number"
                min="0.005"
                max="0.2"
                step="0.005"
                value={windowSec}
                onChange={(event) => setWindowSec(Number(event.target.value))}
              />
            </label>
            <label>
              最低 BPM
              <input
                type="number"
                min="20"
                max="200"
                value={tempoMin}
                onChange={(event) => setTempoMin(Number(event.target.value))}
              />
            </label>
            <label>
              最高 BPM
              <input
                type="number"
                min="40"
                max="300"
                value={tempoMax}
                onChange={(event) => setTempoMax(Number(event.target.value))}
              />
            </label>
            <label className="processing-check">
              <input
                type="checkbox"
                checked={backtrack}
                onChange={(event) => setBacktrack(event.target.checked)}
              />
              起音回溯候选
            </label>
          </div>
        </details>
        <button
          disabled={pending || !playable || !validRange || processingBusy}
          onClick={() =>
            void action(async () => {
              if (
                ![threshold, silenceSec, windowSec, tempoMin, tempoMax].every(
                  Number.isFinite,
                ) ||
                threshold > -10 ||
                threshold < -100 ||
                silenceSec < 0.02 ||
                silenceSec > 5 ||
                windowSec < 0.005 ||
                windowSec > 0.2 ||
                tempoMin < 20 ||
                tempoMin > 200 ||
                tempoMax < 40 ||
                tempoMax > 300 ||
                tempoMax <= tempoMin
              )
                throw new Error("请检查静音、窗口与 BPM 分析参数。");
              await jobs.submit(
                "audio_analyze",
                {
                  asset_revision_id: asset.revision_id,
                  start_sec: start,
                  end_sec: end,
                  parameters: {
                    silence_threshold_db: threshold,
                    min_silence_sec: silenceSec,
                    window_sec: windowSec,
                    tempo_min: tempoMin,
                    tempo_max: tempoMax,
                    onset_backtrack: backtrack,
                  },
                },
                "选区音频分析",
                { asset, start, end },
              );
            })
          }
        >
          提交真实分析
        </button>
        {analyses.length > 0 && (
          <label className="processing-field">
            固定分析结果
            <select
              aria-label="选择固定分析结果"
              value={analysisId}
              disabled={pending}
              onChange={(event) => {
                controller.stopPreview();
                setAnalysisId(event.target.value);
              }}
            >
              {analyses.map((item) => (
                <option key={item.analysis_id} value={item.analysis_id}>
                  {new Date(item.created_at).toLocaleString("zh-CN")} ·{" "}
                  {seconds(item.range.root_start_sec)}–
                  {seconds(item.range.root_end_sec)} 秒
                  {item.corrections.length ? " · 已校正" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <details>
          <summary>读取已保存分析</summary>
          <div className="processing-actions">
            <input
              aria-label="已保存分析 ID"
              value={readId}
              placeholder="analysis_id"
              onChange={(event) => setReadId(event.target.value)}
            />
            <button
              disabled={pending || !readId.trim()}
              onClick={() =>
                void action(async () =>
                  storeAnalysis(
                    await controller.libraryRequest<SavedAnalysis>(
                      "analysis_read",
                      { analysis_id: readId.trim() },
                    ),
                    true,
                  ),
                )
              }
            >
              读取
            </button>
          </div>
        </details>
        {analysis && draft && (
          <>
            <dl className="processing-facts">
              <dt>算法</dt>
              <dd>
                {analysis.algorithm} {analysis.algorithm_version}
              </dd>
              <dt>计算时间</dt>
              <dd>{new Date(analysis.created_at).toLocaleString("zh-CN")}</dd>
              <dt>分析文件范围</dt>
              <dd>
                {seconds(analysis.range.root_start_sec)}–
                {seconds(analysis.range.root_end_sec)} 秒
              </dd>
              <dt>实际解码</dt>
              <dd>
                {seconds(analysis.measurements.duration_sec)} 秒 ·{" "}
                {analysis.measurements.sample_rate} Hz ·{" "}
                {analysis.measurements.channels} 声道
              </dd>
              <dt>采样峰值</dt>
              <dd>
                {analysis.measurements.sample_peak.toFixed(6)} FS ·{" "}
                {analysis.measurements.sample_peak_dbfs === null
                  ? "−∞ dBFS"
                  : `${analysis.measurements.sample_peak_dbfs.toFixed(2)} dBFS`}
              </dd>
              <dt>整体 RMS</dt>
              <dd>
                {analysis.measurements.rms.toFixed(6)} FS ·{" "}
                {analysis.measurements.rms_dbfs === null
                  ? "−∞ dBFS"
                  : `${analysis.measurements.rms_dbfs.toFixed(2)} dBFS`}
              </dd>
              <dt>能量窗口</dt>
              <dd>{seconds(analysis.measurements.window_sec)} 秒</dd>
              <dt>原始 BPM</dt>
              <dd>
                {analysis.tempo.bpm === null
                  ? `未知 · ${analysis.tempo.status === "insufficient_evidence" ? "节奏依据不足" : "无有效估计"}`
                  : `${analysis.tempo.bpm.toFixed(2)} BPM`}{" "}
                · {analysis.tempo.method}
              </dd>
              <dt>当前人工校正</dt>
              <dd>
                {latestValues(analysis).correction
                  ? `${latestValues(analysis).bpm ?? "未知"} BPM · ${analysis.corrections.filter((item) => item.kind === undefined || item.kind === "manual").length} 条节奏校正记录`
                  : "尚无人工校正"}
              </dd>
            </dl>
            {analysis.tempo.ambiguity && (
              <p className="processing-note">
                节奏歧义：{analysis.tempo.ambiguity}
              </p>
            )}
            <AnalysisOverlay analysis={analysis} />
            <details>
              <summary>拍点、起音、静音与分析参数</summary>
              <div className="processing-values">
                <p>
                  算法拍点 / 源秒：
                  {analysis.beat_times.map(seconds).join(", ") || "无"}
                </p>
                <p>
                  算法起音 / 源秒：
                  {analysis.onset_times.map(seconds).join(", ") || "无"}
                </p>
                <p>
                  静音区间 / 源秒：
                  {analysis.measurements.silence_intervals
                    .map(
                      (item) =>
                        `${seconds(item.start_sec)}–${seconds(item.end_sec)}`,
                    )
                    .join(", ") || "无"}
                </p>
                <pre>{JSON.stringify(analysis.parameters, null, 2)}</pre>
              </div>
            </details>
            <details>
              <summary>人工校正 · 保留原始结果</summary>
              <label className="processing-field">
                BPM · 留空表示未知
                <input
                  aria-label="人工校正 BPM"
                  type="number"
                  min="20"
                  max="300"
                  step="0.01"
                  value={draft.bpm}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [analysis.analysis_id]: {
                        ...draft,
                        bpm: event.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="processing-field">
                拍点 / 本分析解码文件秒 · 逗号分隔
                <textarea
                  aria-label="人工校正拍点"
                  value={draft.beats}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [analysis.analysis_id]: {
                        ...draft,
                        beats: event.target.value,
                      },
                    }))
                  }
                />
              </label>
              <div className="processing-actions">
                <button
                  disabled={pending}
                  onClick={() => void action(() => correct())}
                >
                  保存人工校正
                </button>
                <button
                  disabled={
                    pending ||
                    !latestValues(analysis).bpm ||
                    (latestValues(analysis).bpm ?? 0) < 40
                  }
                  onClick={() =>
                    void action(() =>
                      correct((latestValues(analysis).bpm ?? 0) / 2),
                    )
                  }
                >
                  BPM 半速
                </button>
                <button
                  disabled={
                    pending ||
                    !latestValues(analysis).bpm ||
                    (latestValues(analysis).bpm ?? 0) > 150
                  }
                  onClick={() =>
                    void action(() =>
                      correct((latestValues(analysis).bpm ?? 0) * 2),
                    )
                  }
                >
                  BPM 倍速
                </button>
              </div>
              <p className="processing-note">
                半速/倍速只改
                BPM，不自动重排拍点。拍点不是小节第一拍；起音也不等于拍点。
              </p>
              {analysis.corrections
                .filter(
                  (item) => item.kind === undefined || item.kind === "manual",
                )
                .map((item) => (
                  <p className="processing-note" key={item.correction_id}>
                    {new Date(item.created_at).toLocaleString("zh-CN")} · 人工
                    BPM {item.bpm ?? "未知"} · {item.beat_times.length} 个拍点
                  </p>
                ))}
            </details>
            <details>
              <summary>音乐切片建议 · 校正后保存与采用</summary>
              <div className="processing-fields">
                <label>
                  候选依据
                  <select
                    value={method}
                    disabled={pending || candidatesEdited}
                    onChange={(event) =>
                      setMethod(event.target.value as CandidateMethod)
                    }
                  >
                    <option value="grid">4/8 拍网格建议</option>
                    <option value="onset">起音边界</option>
                    <option value="silence">静音边界</option>
                  </select>
                </label>
                <label>
                  候选最短 / 秒
                  <input
                    type="number"
                    min="0.02"
                    max="10"
                    step="0.01"
                    value={minimum}
                    onChange={(event) => setMinimum(Number(event.target.value))}
                  />
                </label>
              </div>
              <button
                disabled={
                  pending ||
                  candidatesEdited ||
                  !Number.isFinite(minimum) ||
                  minimum < 0.02 ||
                  minimum > 10
                }
                onClick={() => void action(getCandidates)}
              >
                取得分析建议
              </button>
              {candidates?.analysisId === analysisId && (
                <>
                  <p className="processing-note">
                    {candidates.items.length}{" "}
                    个候选；下列边界为本分析解码文件秒。网格、起音与静音只是建议，不能保证完整乐句。
                  </p>
                  <p className="processing-note" aria-live="polite">
                    {candidatesEdited
                      ? `${candidates.edits.length} 个编辑动作待保存；关闭面板会丢弃这些动作。`
                      : candidates.snapshotCorrectionId
                        ? "当前显示服务已保存的固定候选。"
                        : "当前是未保存的分析建议。"}
                    候选确认只表示此范围可采用；人工听感仍单独记录。
                  </p>
                  <p className="processing-note">
                    编辑数字或标签后，先点击对应的“应用”按钮，再保存全部动作。初始建议也可直接保存为固定候选快照。
                  </p>
                  <button
                    disabled={
                      pending ||
                      (!candidatesEdited &&
                        (!!candidates.snapshotCorrectionId ||
                          !candidates.items.length))
                    }
                    onClick={() => void action(saveCandidateEdits)}
                  >
                    保存候选编辑
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => void action(reloadSavedCandidates)}
                  >
                    丢弃待保存编辑，重读服务已保存候选
                  </button>
                  <div className="processing-candidates">
                    {candidates.items.map((item, index) => (
                      <div
                        key={item.candidate_id}
                        className="processing-candidate"
                      >
                        <label className="processing-check">
                          <input
                            type="checkbox"
                            aria-label={`选择切片候选 ${index + 1}`}
                            checked={candidates.selectedIds.includes(
                              item.candidate_id,
                            )}
                            disabled={pending}
                            onChange={(event) =>
                              setCandidates({
                                ...candidates,
                                selectedIds: event.target.checked
                                  ? [
                                      ...candidates.selectedIds,
                                      item.candidate_id,
                                    ]
                                  : candidates.selectedIds.filter(
                                      (id) => id !== item.candidate_id,
                                    ),
                              })
                            }
                          />
                          <span>{index + 1}</span>
                        </label>
                        <input
                          aria-label={`候选 ${index + 1} 源起点`}
                          type="number"
                          step="0.001"
                          value={candidateDraft(item).start}
                          disabled={pending}
                          onChange={(event) =>
                            changeCandidateDraft(item, {
                              start:
                                event.target.value === ""
                                  ? NaN
                                  : Number(event.target.value),
                            })
                          }
                        />
                        <span>–</span>
                        <input
                          aria-label={`候选 ${index + 1} 源终点`}
                          type="number"
                          step="0.001"
                          value={candidateDraft(item).end}
                          disabled={pending}
                          onChange={(event) =>
                            changeCandidateDraft(item, {
                              end:
                                event.target.value === ""
                                  ? NaN
                                  : Number(event.target.value),
                            })
                          }
                        />
                        <button
                          disabled={pending || !legalCandidate(item)}
                          onClick={() =>
                            void action(() =>
                              preview(
                                asset,
                                assetTime(item.start_sec),
                                assetTime(item.end_sec),
                              ),
                            )
                          }
                        >
                          ▷
                        </button>
                        <small
                          className={
                            legalCandidate(item) ? "" : "processing-error"
                          }
                        >
                          {legalCandidate(item) ? item.basis : "范围无效"}
                        </small>
                        <button
                          disabled={pending}
                          onClick={() =>
                            editCandidate({
                              kind: "move",
                              candidate_id: item.candidate_id,
                              start_sec: candidateDraft(item).start,
                              end_sec: candidateDraft(item).end,
                            })
                          }
                        >
                          应用边界
                        </button>
                        <input
                          aria-label={`候选 ${index + 1} 标签`}
                          value={candidateDraft(item).label}
                          maxLength={200}
                          onChange={(event) =>
                            changeCandidateDraft(item, {
                              label: event.target.value,
                            })
                          }
                        />
                        <button
                          disabled={pending}
                          onClick={() =>
                            editCandidate({
                              kind: "label",
                              candidate_id: item.candidate_id,
                              label: candidateDraft(item).label,
                            })
                          }
                        >
                          应用标签
                        </button>
                        <label className="processing-check">
                          <input
                            type="checkbox"
                            checked={item.confirmed}
                            disabled={pending}
                            onChange={(event) =>
                              editCandidate({
                                kind: "confirm",
                                candidate_ids: [item.candidate_id],
                                confirmed: event.target.checked,
                              })
                            }
                          />
                          此范围已确认
                        </label>
                        <input
                          aria-label={`候选 ${index + 1} 拆分点`}
                          type="number"
                          step="0.001"
                          value={candidateDraft(item).split}
                          onChange={(event) =>
                            changeCandidateDraft(item, {
                              split: Number(event.target.value),
                            })
                          }
                        />
                        <button
                          disabled={pending}
                          onClick={() =>
                            editCandidate({
                              kind: "split",
                              candidate_id: item.candidate_id,
                              split_sec: candidateDraft(item).split,
                              new_candidate_ids: [
                                crypto.randomUUID(),
                                crypto.randomUUID(),
                              ],
                            })
                          }
                        >
                          在此拆分
                        </button>
                        <button
                          disabled={pending}
                          onClick={() =>
                            editCandidate({
                              kind: "delete",
                              candidate_ids: [item.candidate_id],
                            })
                          }
                        >
                          删除候选
                        </button>
                        <small>
                          固定 ID {item.candidate_id}
                          {item.source_candidate_ids.length
                            ? ` · 来源 ${item.source_candidate_ids.join("、")}`
                            : ""}
                        </small>
                      </div>
                    ))}
                  </div>
                  <div className="processing-actions">
                    <button
                      disabled={pending || candidates.selectedIds.length < 2}
                      onClick={() =>
                        editCandidate({
                          kind: "merge",
                          candidate_ids: candidates.selectedIds,
                          new_candidate_id: crypto.randomUUID(),
                        })
                      }
                    >
                      合并选中范围（间隙包含原音频）
                    </button>
                    <button
                      disabled={pending || !candidates.selectedIds.length}
                      onClick={() =>
                        editCandidate({
                          kind: "confirm",
                          candidate_ids: candidates.selectedIds,
                          confirmed: true,
                        })
                      }
                    >
                      确认选中候选
                    </button>
                  </div>
                  <div className="processing-fields">
                    <label>
                      新增起点 / 分析文件秒
                      <input
                        type="number"
                        step="0.001"
                        value={newCandidateStart}
                        onChange={(event) =>
                          setNewCandidateStart(Number(event.target.value))
                        }
                      />
                    </label>
                    <label>
                      新增终点 / 分析文件秒
                      <input
                        type="number"
                        step="0.001"
                        value={newCandidateEnd}
                        onChange={(event) =>
                          setNewCandidateEnd(Number(event.target.value))
                        }
                      />
                    </label>
                    <button
                      disabled={pending}
                      onClick={() =>
                        editCandidate({
                          kind: "add",
                          candidate: {
                            candidate_id: crypto.randomUUID(),
                            start_sec: newCandidateStart,
                            end_sec: newCandidateEnd,
                            label: "人工新增",
                            basis: "人工新增范围",
                            confirmed: false,
                            source_candidate_ids: [],
                          },
                        })
                      }
                    >
                      新增候选
                    </button>
                  </div>
                  <label className="processing-field">
                    切片名称前缀
                    <input
                      value={slicePrefix}
                      onChange={(event) => setSlicePrefix(event.target.value)}
                    />
                  </label>
                  <button
                    disabled={
                      pending ||
                      !slicePrefix.trim() ||
                      candidatesEdited ||
                      !candidates.selectedIds.length ||
                      candidates.items.some(
                        (item) =>
                          candidates.selectedIds.includes(item.candidate_id) &&
                          !legalCandidate(item),
                      )
                    }
                    onClick={() => void action(saveCandidates)}
                  >
                    仅将选中候选保存为库切片
                  </button>
                  <button
                    disabled={
                      pending ||
                      processingBusy ||
                      !controller.state.project ||
                      !selectedCandidateIds.length ||
                      !candidates.snapshotCorrectionId ||
                      candidatesEdited ||
                      candidates.items.some(
                        (item) =>
                          candidates.selectedIds.includes(item.candidate_id) &&
                          (!legalCandidate(item) || !item.confirmed),
                      )
                    }
                    onClick={() => {
                      try {
                        prepareAdoption();
                      } catch (failure) {
                        setError(readableError(failure));
                      }
                    }}
                  >
                    在新候选分支采用选中候选
                  </button>
                  {candidatesEdited && (
                    <p className="processing-note">
                      请先保存待提交编辑；采用将绑定固定校正 ID 与已确认的候选
                      ID，并使用保存后的精确边界。
                    </p>
                  )}
                </>
              )}
              {savedSlices.length > 0 && (
                <p className="processing-note">
                  本次已保存：{savedSlices.map((item) => item.name).join("、")}
                </p>
              )}
              <p className="processing-note">
                保存切片不修改工程；默认没有吸附或时间轴切分。
              </p>
              {adoptedBranch && (
                <p className="processing-note">
                  已创建并采用到候选分支 <code>{adoptedBranch}</code>
                  ；来源分支声音保持不变。
                </p>
              )}
            </details>
          </>
        )}
      </details>
      <details className="processing-section">
        <summary>确定性音频处理 · 新声音回库</summary>
        <label className="processing-field">
          新素材名称
          <input
            value={processedName}
            onChange={(event) => setProcessedName(event.target.value)}
            maxLength={180}
          />
        </label>
        <div className="processing-fields">
          <label>
            增益 / 线性
            <input
              type="number"
              min="0"
              max="2"
              step="0.01"
              value={gain}
              onChange={(event) => setGain(Number(event.target.value))}
            />
          </label>
          <label>
            淡入 / 秒
            <input
              type="number"
              min="0"
              step="0.01"
              value={fadeIn}
              onChange={(event) => setFadeIn(Number(event.target.value))}
            />
          </label>
          <label>
            淡出 / 秒
            <input
              type="number"
              min="0"
              step="0.01"
              value={fadeOut}
              onChange={(event) => setFadeOut(Number(event.target.value))}
            />
          </label>
        </div>
        <p className="processing-note">
          裁剪 {seconds(start)}–{seconds(end)} 素材秒 · 增益 {gain} · 淡入{" "}
          {fadeIn} 秒 / 淡出 {fadeOut} 秒。将实际生成独立音频。
        </p>
        <button
          disabled={
            pending ||
            processingBusy ||
            !playable ||
            !validRange ||
            !processedName.trim()
          }
          onClick={() =>
            void action(async () => {
              if (
                ![gain, fadeIn, fadeOut].every(Number.isFinite) ||
                gain < 0 ||
                gain > 2 ||
                fadeIn < 0 ||
                fadeOut < 0 ||
                fadeIn > duration ||
                fadeOut > duration
              )
                throw new Error("增益须为 0–2，淡入/淡出须在选区时长内。");
              await jobs.submit(
                "audio_process",
                {
                  asset_revision_id: asset.revision_id,
                  start_sec: start,
                  end_sec: end,
                  name: processedName.trim(),
                  gain,
                  fade_in_sec: fadeIn,
                  fade_out_sec: fadeOut,
                },
                "选区加工回库",
                { asset, start, end },
              );
            })
          }
        >
          生成已处理声音
        </button>
      </details>
      <button
        disabled={
          pending ||
          !playable ||
          !validRange ||
          duration > 30 ||
          processingBusy ||
          !canSeparate
        }
        onClick={() => setSeparateOpen(true)}
      >
        AI 音源分离 · 人声 / 伴奏
      </button>
      <p className="processing-note">
        本地 CPU、固定 htdemucs；先选约 20 秒，单次选区最多 30
        秒。可用性以实际引擎状态和任务结果为准。
      </p>
      {!canSeparate && (
        <p className="processing-note">
          分离尚未开放：请准备固定模型并运行引擎自检。
        </p>
      )}
      {error && (
        <p className="processing-error" role="alert">
          {error}
        </p>
      )}
      {taskControls}
      {resultPanel}
      {adoption && (
        <ProcessingDialog
          title="在新候选分支采用分析候选"
          close={() => setAdoption(null)}
        >
          <p>确认后先保存来源快照，再创建新候选分支并采用所选范围。</p>
          <dl className="processing-facts">
            <dt>来源工程</dt>
            <dd>
              {adoption.projectName} · v{adoption.expectedGeneration}
            </dd>
            <dt>来源分支</dt>
            <dd>
              <code>{adoption.branchId}</code>
            </dd>
            <dt>固定分析</dt>
            <dd>
              <code>{adoption.analysisId}</code>
            </dd>
            <dt>候选算法</dt>
            <dd>
              {adoption.method === "grid"
                ? "拍网格建议"
                : adoption.method === "onset"
                  ? "起音边界"
                  : "静音边界"}{" "}
              · 最短 {adoption.minDurationSec} 秒
            </dd>
            <dt>采用候选</dt>
            <dd>{adoption.candidateIds?.join("、")}</dd>
            <dt>固定校正</dt>
            <dd>
              <code>{adoption.correctionId}</code>
            </dd>
          </dl>
          <label className="processing-field">
            新候选分支名称
            <input
              aria-label="分析候选分支名称"
              maxLength={180}
              value={adoption.name}
              disabled={pending}
              onChange={(event) =>
                setAdoption({ ...adoption, name: event.target.value })
              }
            />
          </label>
          <label className="processing-field">
            采用方式
            <select
              aria-label="分析候选采用方式"
              value={adoption.mode}
              disabled={pending}
              onChange={(event) =>
                setAdoption({
                  ...adoption,
                  mode: event.target.value as "markers" | "slices",
                })
              }
            >
              <option value="markers">将候选起点创建为工程标记</option>
              <option value="slices">将选中候选添加为音轨片段</option>
            </select>
          </label>
          <label className="processing-field">
            分析范围在工程中的起点 / 秒
            <input
              aria-label="分析候选工程起点"
              type="number"
              min="0"
              max={LIMITS.projectSec}
              step="0.01"
              value={adoption.timelineStartSec}
              disabled={pending}
              onChange={(event) =>
                setAdoption({
                  ...adoption,
                  timelineStartSec: Number(event.target.value),
                })
              }
            />
          </label>
          {adoption.mode === "slices" && (
            <label className="processing-field">
              候选分支的目标音轨
              <select
                aria-label="分析候选目标音轨"
                value={adoption.trackId}
                disabled={pending}
                onChange={(event) =>
                  setAdoption({ ...adoption, trackId: event.target.value })
                }
              >
                {adoption.tracks.map((track) => (
                  <option value={track.id} key={track.id}>
                    {track.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="processing-summary">
            <strong>本次采用位置</strong>
            {adoption.ranges.map((range, index) => (
              <p key={adoption.candidateIds?.[index]}>
                候选 {index + 1}：分析文件 {seconds(range.start_sec)}–
                {seconds(range.end_sec)} 秒 → 工程{" "}
                {seconds(
                  adoption.timelineStartSec +
                    range.start_sec -
                    adoption.analysisRootStartSec,
                )}
                {adoption.mode === "slices"
                  ? `–${seconds(adoption.timelineStartSec + range.end_sec - adoption.analysisRootStartSec)}`
                  : ""}{" "}
                秒
              </p>
            ))}
            <p>只写新候选分支；不会修改来源分支的片段或标记。</p>
          </div>
          {!pending &&
            (controller.state.project?.id !== adoption.projectId ||
              controller.state.project?.version !==
                adoption.expectedGeneration ||
              controller.state.project?.activeBranchId !==
                adoption.branchId) && (
              <p className="processing-error" role="alert">
                工程版本或分支已变化；请关闭并重新确认采用计划。
              </p>
            )}
          <button
            className="primary"
            disabled={
              pending ||
              !adoption.name.trim() ||
              !Number.isFinite(adoption.timelineStartSec) ||
              adoption.timelineStartSec < 0 ||
              adoption.ranges.some(
                (range) =>
                  adoption.timelineStartSec +
                    (adoption.mode === "slices"
                      ? range.end_sec
                      : range.start_sec) -
                    adoption.analysisRootStartSec >
                  LIMITS.projectSec,
              ) ||
              (adoption.mode === "slices" && !adoption.trackId) ||
              controller.state.project?.id !== adoption.projectId ||
              controller.state.project?.version !==
                adoption.expectedGeneration ||
              controller.state.project?.activeBranchId !== adoption.branchId
            }
            onClick={() => void action(adoptCandidates)}
          >
            确认新建候选分支并采用
          </button>
          {error && (
            <p className="processing-error" role="alert">
              {error}
            </p>
          )}
        </ProcessingDialog>
      )}
      {separateOpen && (
        <ProcessingDialog
          title="AI 音源分离"
          close={() => {
            controller.stopPreview();
            setSeparateOpen(false);
          }}
        >
          <p>将原始选区分离为人声与伴奏两个新素材。</p>
          <dl className="processing-facts">
            <dt>固定来源</dt>
            <dd>
              {asset.name}
              <br />
              <code>{asset.revision_id}</code>
            </dd>
            <dt>素材范围</dt>
            <dd>
              {seconds(start)}–{seconds(end)} 秒 · {seconds(duration)} 秒
            </dd>
            <dt>源文件范围</dt>
            <dd>
              {seconds(sourceOffset + start)}–{seconds(sourceOffset + end)} 秒
            </dd>
            <dt>固定模型</dt>
            <dd>htdemucs</dd>
            <dt>实际引擎 / 设备</dt>
            <dd>
              {engine ? engineNames[engine.state] : "未知"} /{" "}
              {engine?.device ?? "未知"}
            </dd>
            <dt>分段参数</dt>
            <dd>segment 4 秒 · overlap 0.25 · shifts 0 · threads 4</dd>
          </dl>
          <p className="processing-note">
            仅处理以上节选。模型安装或自检未完成时，任务显示实际等待状态。两个输出不代表推理计算量减半。
          </p>
          <button
            className="primary"
            disabled={
              pending ||
              processingBusy ||
              !validRange ||
              duration > 30 ||
              !canSeparate
            }
            onClick={() =>
              void action(() =>
                jobs.submit(
                  "audio_separate",
                  {
                    asset_revision_id: asset.revision_id,
                    start_sec: start,
                    end_sec: end,
                    model_id: "htdemucs",
                    parameters: {
                      segment_sec: 4,
                      overlap: 0.25,
                      shifts: 0,
                      threads: 4,
                    },
                  },
                  "人声 / 伴奏分离",
                  { asset, start, end },
                ),
              )
            }
          >
            按此范围提交分离
          </button>
          {error && (
            <p className="processing-error" role="alert">
              {error}
            </p>
          )}
          {taskControls}
          {resultPanel}
        </ProcessingDialog>
      )}
    </section>
  );
}
