import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {TaskSpaceSummary} from "./TaskSpaceSummary";
import { useReusableFunkStems, recheckReusableStemSelection } from "./use-reusable-funk-stems";
import {
  activeBranch,
  timelineEnd,
  uid,
  working,
  type Project,
} from "../domain/model";
import { remixRequestSchema } from "../remix/schema";
import {
  anyRemixPlanSchema as remixPlanSchema,
  type AnyRemixPlan as RemixPlan,
  type AnyRemixRequest as RemixRequest,
} from "../remix/any-schema";
import { funkLocalEditSchema, funkRequestSchema, type FunkLocalEdit } from "../remix/funk-schema";
import { FunkControls, type FunkDraft } from "./FunkControls";
import { productionSchema, productionEditSchema, type ProductionEdit } from "../remix/production-schema";
import { ProductionControls, ProductionLocalControls, ProductionSummary, defaultEffect,
  defaultProductionDraft, type ProductionDraft } from "./ProductionControls";
import { acceptsJobRetry, acceptsJobUpdate, createSessionRegistry, type SessionRegistry } from "./session-store";
import { ProductionJobs, useProductionJobDetail, type ProductionListState } from "./ProductionJobs";
import { acceptsProductionDetail, belongsToProductionScope, clearJobsForNewPlan, initialJobSelection,
  sameJobSelection, selectSubmittedJob, type JobSelection } from "./production-job-selection";
import { comparisonCoversStructure } from "../remix/compiler";
import type { LibraryAsset, LibraryResult } from "../storage/desktop";
import type { WorkbenchController } from "./controller";
import type { AudioAnalysis, ProcessingJob } from "../storage/processing";
import {
  selectCandidateRanges,
  type AnalysisCandidateRange,
} from "../audio/analysis-candidates";
import "./remix.css";

interface Candidate {
  variant: "A" | "B";
  branch_id: string;
  revision_id: string;
  plan_id: string;
  base_revision_id?: string;
  preview?: { path: string; hash: string; asset_revision_id?: string };
}
interface ProductionJob {
  kind?: string;
  project_id?: string;
  revision_id?: string;
  job_id: string;
  status: string;
  progress?: number | null;
  stage?: string;
  error?: { code?: string; message?: string };
  result?: {
    outputs?: Record<string, { path: string; hash: string; bytes: number }>;
    candidates?: Candidate[];
    generation?: number;
    path?: string;
    hash?: string;
    files?: { path: string; hash?: string }[];
    [key: string]: unknown;
  };
}
interface PlanValidation {
  valid: boolean;
  changes?: unknown;
  warnings?: string[];
}
interface Draft {
  mode: "light" | "emotion" | "meme" | "brazilian_funk";
  funk: FunkDraft;
  production: ProductionDraft;
  source: string;
  start: number;
  end: number;
  recognitionEnd: number;
  protected: { start_sec: number; end_sec: number }[];
  useStems: boolean;
  vocal: string;
  accompaniment: string;
  bpm: number;
  firstBeat: number;
  rhythmConfirmed: boolean;
  rhythmSource: "manual" | "correction";
  analysisId: string;
  correctionId: string;
  stable: boolean;
  fourFour: boolean;
  section: number;
  drum: string;
  drumBpm: number;
  drumFirstBeat: number;
  loopStart: number;
  loopEnd: number;
  beats: number;
  drumTempo: boolean;
  drumSource: "manual" | "generator";
  drumConfirmed: boolean;
  gap: boolean;
  gain: boolean;
  min: number;
  max: number;
  ending: "preserve" | "fade";
  fade: number;
  busGain: number;
  previewStart: number;
  previewEnd: number;
  title: string;
  rights: boolean;
  sectionsBinding?: {
    analysis_id: string;
    correction_id: string;
    candidate_ids: string[];
  };
}
type SectionAnalysis = Omit<AudioAnalysis, "corrections"> & {
  corrections: (AudioAnalysis["corrections"][number] & {
    kind?: "manual" | "candidate_seed" | "candidate_revision";
    candidate_ranges?: AnalysisCandidateRange[];
    candidate_method?: "grid" | "onset" | "silence";
  })[];
};
interface RemixSession {
  draft: Draft;
  plans: RemixPlan[];
  validations: Record<string, PlanValidation>;
  binding?: { revisionId: string; generation: number };
  previewJob?: ProductionJob;
  previewKind?: "ab" | "apply";
  previewSelection?: JobSelection;
  plansStale?: boolean;
  intentRevision?: number;
  generationOperation?: {
    id: string; viewId: string; intentRevision: number; scope: string;
    navigationRevision: number; request: RemixRequest;
  };
  planIntent?: { operationId: string; intentRevision: number; scope: string; phase: "validating" | "ready" };
  localDiff?: unknown;
  comparison?: SameWindowComparison;
  separationJob?: ProcessingJob;
  funkRevision?: {
    job: ProductionJob;
    beforeRevisionId: string;
    sourceBranchId: string;
    edit: FunkLocalEdit | ProductionEdit;
    family: "funk" | "production";
    finishing: boolean;
    attention: boolean;
  };
}
interface FixedComparisonPreview {
  label: string;
  revisionId: string;
  job?: ProcessingJob;
  asset?: LibraryAsset;
}
interface SameWindowComparison {
  id: string;
  start: number;
  end: number;
  busGain: number;
  submitting: boolean;
  before: FixedComparisonPreview;
  after: FixedComparisonPreview;
}
interface HumanReviewRecord {
  id: string;
  human_status: "DECLARED_HEARD" | "IMPORTED_NOT_REVERIFIED";
  created_at: string;
  author: string;
  note: string;
  preference: string;
  ratings: {
    recognizability: number;
    artifacts: number;
    rhythm: number;
    transition: number;
  };
  items: {
    label: string;
    revision_id: string;
    preview_asset_revision_id: string;
    preview_hash: string;
  }[];
}
interface FrozenVideo {
  revisionId: string;
  branchName: string;
  title: string;
  width: 720 | 1080;
  height: 1280 | 1920;
  start: number;
  end: number;
}
interface VideoSession {
  width: 720 | 1080;
  start: number;
  end: number;
  busGain: number;
  name: string;
  directory: string;
  frozen?: FrozenVideo;
  job?: ProductionJob;
  selection?: JobSelection;
}

// The existing workspace remounts when a branch changes. Keep only this controller's
// in-session review state so choosing A does not discard B or its fixed preview.
const sessions = createSessionRegistry<RemixSession>();
const videoSessions = createSessionRegistry<VideoSession>();
function useSession<T extends object>(
  registry: SessionRegistry<T>,
  controller: WorkbenchController,
  key: string,
  initial: () => T,
) {
  const store = registry.for(controller, key, initial);
  const session = useSyncExternalStore(store.subscribe, store.read, store.read);
  return [session, store.update, store.read] as const;
}
const terminal = new Set(["completed", "succeeded", "failed", "cancelled", "interrupted"]);
const statusNames: Record<string, string> = {
  running: "正在处理",
  queued: "等待处理",
  completed: "已完成",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  ready: "可用",
  running_app: "已启动",
  model_missing: "缺少模型权重",
  missing: "缺失",
  not_installed: "未安装",
  runtime_missing: "缺少音频运行时",
  unavailable: "不可用",
  verified: "已核验",
};
function useJobPolling<T extends ProductionJob>(
  controller: WorkbenchController,
  job: T | undefined,
  update: (job: T) => void,
) {
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    if (!controller.desktop || !job || terminal.has(job.status)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await controller.libraryRequest<T>(
          "job_status",
          { job_id: job.job_id },
        );
        if (stopped) return;
        if (next.job_id !== job.job_id)
          throw new Error("服务返回其他任务，未采用该状态。");
        updateRef.current(next);
        if (!terminal.has(next.status))
          timer = setTimeout(() => void poll(), 1000);
      } catch (failure) {
        if (!stopped) {
          controller.report(failure);
          // Keep the job ID and its running status; a failed status read is not a failed render.
          timer = setTimeout(() => void poll(), 4000);
        }
      }
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [controller, job?.job_id, job?.status]);
}
function useAction(controller: WorkbenchController) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const action = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (failure) {
      const message =
        failure instanceof Error ? failure.message : String(failure);
      setError(message);
      controller.report(failure);
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return { pending, error, action };
}
function SecondsField({
  label,
  value,
  onChange,
  max = 600,
  min = 0,
  step = 0.01,
  required = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  max?: number;
  min?: number;
  step?: number | "any";
  required?: boolean;
}) {
  return (
    <label className="remix-field">
      <span>{label}</span>
      <input
        type="number"
        required={required}
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) =>
          onChange(event.target.value === "" ? NaN : Number(event.target.value))
        }
      />
    </label>
  );
}
function Check({
  children,
  checked,
  onChange,
  disabled,
}: {
  children: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="remix-check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}
function AssetSelect({
  label,
  assets,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  assets: LibraryAsset[];
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
}) {
  return (
    <label className="remix-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{optional ? "不使用" : "选择固定素材版本"}</option>
        {assets.map((asset) => (
          <option key={asset.revision_id} value={asset.revision_id}>
            {asset.name} · {asset.duration_sec.toFixed(2)} 秒
          </option>
        ))}
      </select>
      {value && <small className="mono">版本 {value}</small>}
    </label>
  );
}
function JobCard<T extends ProductionJob>({
  controller,
  job,
  onUpdate,
  onRetry,
  showIdentity = true,
}: {
  controller: WorkbenchController;
  job?: T;
  onUpdate: (job: T) => void;
  onRetry?: (job: T, replacesJobId: string) => void;
  showIdentity?: boolean;
}) {
  const { pending, error, action } = useAction(controller);
  const [videoUrl, setVideoUrl] = useState<string>();
  const liveMedia = useRef(true);
  const mediaJobId = useRef(job?.job_id);
  mediaJobId.current = job?.job_id;
  useEffect(() => {
    liveMedia.current = true;
    return () => { liveMedia.current = false; };
  }, []);
  useEffect(() => setVideoUrl(undefined), [job?.job_id]);
  useEffect(
    () => () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    },
    [videoUrl],
  );
  if (!job) return null;
  return (
    <div className="remix-job" role="status">
      <div>
        <strong>{statusNames[job.status] ?? job.status}</strong>
        {job.stage && <span>{job.stage}</span>}
        <TaskSpaceSummary job={job}/>
        {showIdentity && <small className="mono">任务 {job.job_id}</small>}
        {showIdentity && <small className="mono">固定版本 {job.revision_id ?? "未知"}</small>}
      </div>
      {!terminal.has(job.status) && (
        <button
          disabled={pending}
          onClick={() =>
            void action(async () => {
              await controller.libraryRequest("job_cancel", {
                job_id: job.job_id,
              });
              onUpdate(
                await controller.libraryRequest<T>("job_status", {
                  job_id: job.job_id,
                }),
              );
            })
          }
        >
          取消任务
        </button>
      )}
      <button
        disabled={pending}
        onClick={() =>
          void action(async () =>
            onUpdate(
              await controller.libraryRequest<T>("job_status", {
                job_id: job.job_id,
              }),
            ),
          )
        }
      >
        刷新结果
      </button>
      {(job.error?.message || error) && (
        <p className="remix-error">{job.error?.message || error}</p>
      )}
      {job.status === "completed" && job.result && !job.result.candidates && (
        <div className="remix-delivery-files">
          {Object.entries(job.result.outputs ?? {}).map(([name, file]) => (
            <div key={name}>
              <b>{name}</b>
              <small>{file.path}</small>
              <button
                onClick={() =>
                  void action(async () => {
                    await controller.libraryRequest("native_action", {
                      action: "show-production-file",
                      job_id: job.job_id,
                      output_name: name,
                    });
                  })
                }
              >
                打开文件位置
              </button>
            </div>
          ))}
          <button
            disabled={pending}
            onClick={() =>
              void action(async () => {
                const result = await controller.libraryRequest<{
                  bytes: Uint8Array;
                  mime: string;
                }>("artifact_media", { job_id: job.job_id });
                if (!liveMedia.current || mediaJobId.current !== job.job_id) return;
                const bytes = new Uint8Array(result.bytes);
                setVideoUrl(
                  URL.createObjectURL(
                    new Blob([bytes.buffer], { type: result.mime }),
                  ),
                );
              })
            }
          >
            播放已编码的固定 MP4
          </button>
          {videoUrl && (
            <video
              aria-label="已编码固定工程视频"
              src={videoUrl}
              controls
              style={{ maxWidth: 300, maxHeight: 530 }}
            />
          )}
        </div>
      )}
      {job.status === "completed" && job.result && !job.result.candidates && (
        <details className="remix-result">
          <summary>查看成果位置与核验记录</summary>
          <pre>{JSON.stringify(job.result, null, 2)}</pre>
        </details>
      )}
      {job.status === "interrupted" && (
        <p className="hint">
          任务已中断。保留此任务记录，检查条件后可重新提交固定版本。
        </p>
      )}
      {["failed", "cancelled", "interrupted"].includes(job.status) &&
        job.kind && (
          <button
            disabled={pending}
            onClick={() =>
              void action(async () => {
                const retry = await controller.libraryRequest<T>("job_retry", {
                  job_id: job.job_id, operation_id: uid(),
                });
                if (onRetry) onRetry(retry, job.job_id);
                else onUpdate(retry);
              })
            }
          >
            从已验证阶段重试
          </button>
        )}
    </div>
  );
}

function DeploymentStatus({ controller }: { controller: WorkbenchController }) {
  const [deployment, setDeployment] = useState<Record<
    string,
    { state?: string; message?: string }
  > | null>(null);
  const [error, setError] = useState("");
  const refresh = async () => {
    try {
      const result = await controller.libraryRequest<{
        deployment?: Record<string, { state?: string; message?: string }>;
      }>("engine_status");
      setDeployment(result.deployment ?? null);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  useEffect(() => {
    if (controller.desktop) void refresh();
  }, [controller]);
  if (!controller.desktop)
    return (
      <p className="hint">
        改编处理与真实 MP4 导出需桌面服务。当前可继续本地时间轴编辑。
      </p>
    );
  return (
    <div className="remix-deployment">
      <div className="remix-status-row">
        {[
          ["app", "桌面程序"],
          ["audio_runtime", "音频运行时"],
          ["model", "分离模型"],
          ["encoder", "视频编码器"],
        ].map(([key, label]) => (
          <span key={key} title={deployment?.[key]?.message}>
            <b>{label}</b>
            {deployment?.[key]?.state
              ? key === "app" && deployment[key].state === "running"
                ? "已启动"
                : (statusNames[deployment[key].state!] ?? deployment[key].state)
              : "尚未确认"}
          </span>
        ))}
      </div>
      <button onClick={() => void refresh()}>检查部署状态</button>
      {error && <p className="remix-error">{error}</p>}
      <p className="hint">
        已有分轨、已渲染小样和工程导出无需重新分离；模型与运行时分别检测。
      </p>
    </div>
  );
}

function defaultDraft(project: Project): Draft {
  const current = working(project).remixPlan;
  const production = current?.schema_version === 1 ? current.request.production : undefined;
  const phrase = production?.phrase;
  return {
    mode: current?.schema_version === 2 ? "brazilian_funk"
      : production?.template === "emotion" ? "emotion" : production?.template === "meme" ? "meme" : "light",
    production: {
      ...defaultProductionDraft(),
      ...(production ? { effectsAllowed: production.effects_allowed, effects: production.effects,
        ...(phrase ? { phraseStart: phrase.source_start_sec, phraseEnd: phrase.source_end_sec,
          destinationStart: phrase.destination_start_sec, destinationEnd: phrase.destination_end_sec,
          slices: phrase.slices, repeats: phrase.repeats,
          // A reopened draft must be confirmed against its newly selected source.
          phraseConfirmed: false } : {}) } : {}),
    },
    funk: {
      jobId: "", kick: "", snare: "", hat: "", tom: "",
      hookStart: 4, hookEnd: 4.5, hookPattern: "two_hits",
      repeat: false, move: false,
      percussionGain: 0.7, entryBeat: 0, bassGain: 1,
      gateFloor: 0.15, duckDepth: 0.6, fillEveryBars: 2,
    },
    source: "",
    start: 0,
    end: 24,
    recognitionEnd: 4,
    protected: [{ start_sec: 0, end_sec: 24 }],
    useStems: false,
    vocal: "",
    accompaniment: "",
    bpm: working(project).config.bpm ?? 120,
    firstBeat: 0,
    rhythmConfirmed: false,
    rhythmSource: "manual",
    analysisId: "",
    correctionId: "",
    stable: false,
    fourFour: false,
    section: 8,
    drum: "",
    drumBpm: 120,
    drumFirstBeat: 0,
    loopStart: 0,
    loopEnd: 4,
    beats: 8,
    drumTempo: false,
    drumSource: "manual",
    drumConfirmed: false,
    gap: false,
    gain: false,
    min: 20,
    max: 30,
    ending: "preserve",
    fade: 0.5,
    busGain: 0.7,
    previewStart: 6,
    previewEnd: 16,
    title: working(project).video.title,
    rights: false,
  };
}
async function snapshot(
  controller: WorkbenchController,
  projectId: string,
  name: string,
) {
  if (controller.state.project?.id !== projectId)
    throw new Error("当前工程已切换，请从当前工程重新开始。");
  const revisionId = await controller.run("revision.snapshot", { name });
  const current = controller.state.project;
  if (
    typeof revisionId !== "string" ||
    current?.id !== projectId ||
    !current.revisions.some((revision) => revision.id === revisionId)
  )
    throw new Error("固定快照未保存成功，请检查工程冲突与保存状态。");
  return { revisionId, project: current };
}
const safeName = (value: string) => {
  const name = value.trim();
  if (
    !name ||
    name.length > 80 ||
    /[\\/:*?"<>|]/.test(name) ||
    [...name].some((character) => character.charCodeAt(0) < 32) ||
    /[. ]$/.test(name) ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)
  )
    throw new Error(
      "导出名称需为 1–80 字，不能包含路径字符或 Windows 保留名称。",
    );
  return name;
};
function checkExportDirectory(directory: string, directories: string[]) {
  if (!directory || !directories.includes(directory))
    throw new Error("请先选择并批准导出目录。");
}


export function RemixPanel({
  project,
  controller,
}: {
  project: Project;
  controller: WorkbenchController;
}) {
  const [session, update, readSession] = useSession<RemixSession>(
    sessions,
    controller,
    project.id,
    () => ({
      draft: defaultDraft(project),
      plans: [],
      validations: {},
    }),
  );
  const draft = session.draft;
  const edit = (change: Partial<Draft>) =>
    update(current => ({
      draft: {
        ...current.draft,
        ...change,
        ...(["source", "start", "end", "recognitionEnd", "protected", "vocal", "accompaniment", "useStems"].some(
          (key) => Object.hasOwn(change, key),
        ) ? { production: { ...(change.production ?? current.draft.production), phraseConfirmed: false } } : {}),
        ...(["source", "start", "end", "recognitionEnd", "section"].some(
          (key) => Object.hasOwn(change, key),
        ) && !Object.hasOwn(change, "sectionsBinding")
          ? { sectionsBinding: undefined }
          : {}),
      },
      plansStale: true,
      intentRevision: (current.intentRevision ?? 0) + 1,
      generationOperation: undefined,
    }));
  const viewScope = JSON.stringify([controller.state.desktopStatus?.root ?? "", controller.state.desktopStatus?.library_id ?? "",
    project.id, project.activeBranchId, draft.mode]);
  // Do not include project.version or library generation: our own snapshot advances them.
  const viewLease = useMemo(() => ({ id: uid(), active: true }), [controller, viewScope]);
  useEffect(() => {
    viewLease.active = true;
    return () => {
      viewLease.active = false;
      update(current => current.generationOperation?.viewId === viewLease.id
        ? { generationOperation: undefined, plansStale: true } : null);
    };
  }, [viewLease, update]);
  const liveScope = (mode: Draft["mode"]) => JSON.stringify([controller.state.desktopStatus?.root ?? "",
    controller.state.desktopStatus?.library_id ?? "", controller.state.project?.id ?? "",
    controller.state.project?.activeBranchId ?? "", mode]);
  const acceptsPlanIntent = (current: RemixSession) => !!current.planIntent &&
    current.planIntent.intentRevision === (current.intentRevision ?? 0) &&
    current.planIntent.scope === liveScope(current.draft.mode) && current.planIntent.scope === viewScope &&
    current.planIntent.phase === "ready" && !current.generationOperation &&
    controller.state.project?.version === current.binding?.generation;
  const { pending, error, action } = useAction(controller);
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [assetError, setAssetError] = useState("");
  const funkControlsRoot = useRef<HTMLDivElement>(null);
  const funkLocalRoot = useRef<HTMLFieldSetElement>(null);
  const [funkDensity, setFunkDensity] = useState<"dense" | "sparse">("sparse");
  const [funkBassGain, setFunkBassGain] = useState(0.8);
  const [funkDuckDepth, setFunkDuckDepth] = useState(0.7);
  const [delayBeats, setDelayBeats] = useState(2);
  const [gainStart, setGainStart] = useState(8);
  const [gainEnd, setGainEnd] = useState(12);
  const [gainDb, setGainDb] = useState(-3);
  const [analyses, setAnalyses] = useState<SectionAnalysis[]>([]);
  const [sectionAnalysisId, setSectionAnalysisId] = useState("");
  const [sectionCorrectionId, setSectionCorrectionId] = useState("");
  const [sectionCandidateIds, setSectionCandidateIds] = useState<string[]>([]);
  const [analysisError, setAnalysisError] = useState("");
  const [reviews, setReviews] = useState<HumanReviewRecord[]>([]);
  const [reviewError, setReviewError] = useState("");
  const [reviewHeard, setReviewHeard] = useState(false);
  const [reviewAuthor, setReviewAuthor] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewPreference, setReviewPreference] = useState("无偏好");
  const [reviewRecognizability, setReviewRecognizability] = useState(3);
  const [reviewArtifacts, setReviewArtifacts] = useState(3);
  const [reviewRhythm, setReviewRhythm] = useState(3);
  const [reviewTransition, setReviewTransition] = useState(3);
  const [reviewScope, setReviewScope] = useState<"initial" | "same-window">(
    "initial",
  );
  const [comparisonRevisionId, setComparisonRevisionId] = useState("");
  const [comparisonStart, setComparisonStart] = useState(draft.previewStart);
  const [comparisonEnd, setComparisonEnd] = useState(draft.previewEnd);
  const [comparisonGain, setComparisonGain] = useState(draft.busGain);
  const humanSaveOperation = useRef<{ signature: string; id: string } | null>(
    null,
  );
  const currentPlan = working(project).remixPlan;
  const currentProduction = currentPlan?.schema_version === 1 ? currentPlan.request.production : undefined;
  const candidates =
    session.previewJob?.status === "completed"
      ? (session.previewJob.result?.candidates ?? [])
      : [];
  const previewSelection = session.previewSelection ?? initialJobSelection;
  const [previewTasks, setPreviewTasks] = useState<ProductionListState>({ ready: false, active: 0, latestSequence: 0 });
  const [previewRefresh, setPreviewRefresh] = useState(0);
  const running =
    !previewTasks.ready || previewTasks.active > 0 ||
    (!!session.previewJob && !terminal.has(session.previewJob.status)) ||
    (!!session.separationJob && !terminal.has(session.separationJob.status)) ||
    (!!session.funkRevision && (!terminal.has(session.funkRevision.job.status) || session.funkRevision.finishing)) ||
    !!session.comparison?.submitting ||
    [session.comparison?.before, session.comparison?.after].some(
      (preview) =>
        preview?.job &&
        !["succeeded", "failed", "cancelled", "interrupted"].includes(
          preview.job.status,
        ),
    );
  const choosePreviewJob = (next: JobSelection, expected?: JobSelection) => update(current => {
    if (expected && !sameJobSelection(current.previewSelection ?? initialJobSelection, expected)) return null;
    const job = current.previewJob?.job_id === next.job_id ? current.previewJob : undefined;
    return { previewSelection: next, previewJob: job, previewKind: job ? (job.kind === "remix_preview" ? "ab" : "apply") : undefined };
  });
  const updateJob = (job: ProductionJob, epoch = previewSelection.epoch) => update(current =>
    acceptsProductionDetail(current.previewSelection ?? initialJobSelection, epoch, job, project.id, "remix", current.previewJob)
      ? { previewJob: job, previewKind: job.kind === "remix_preview" ? "ab" : "apply" } : null);
  const submittedPreviewJob = (job: ProductionJob, epoch: number, replacesJobId?: string) => {
    if (job.project_id !== project.id || !belongsToProductionScope(job.kind, "remix"))
      throw new Error("服务返回其他工程或类型的任务，未切换选择");
    setPreviewTasks(current => ({ ...current, ready: false }));
    setPreviewRefresh(value => value + 1);
    update(current => {
      const before = current.previewSelection ?? initialJobSelection;
      if (before.epoch !== epoch || (replacesJobId && (!current.previewJob || !acceptsJobRetry(current.previewJob, job, replacesJobId)))) return null;
      return { previewSelection: selectSubmittedJob(before, job.job_id), previewJob: job,
        previewKind: job.kind === "remix_preview" ? "ab" : "apply" };
    });
  };
  const previewDetailError = useProductionJobDetail(controller, project.id, "remix", previewSelection,
    session.previewJob, updateJob, previewRefresh);
  useJobPolling(controller, session.previewJob, updateJob);
  useJobPolling(controller, session.separationJob, (job) => update({ separationJob: job }));
  const updateFunkJob = (job: ProductionJob) => update(current => {
    const revision = current.funkRevision;
    if (!revision || !acceptsJobUpdate(revision.job, job)) return null;
    return { funkRevision: { ...revision, job } };
  });
  const retryFunkJob = (job: ProductionJob, replacesJobId: string) => update(current => {
    const revision = current.funkRevision;
    if (!revision || job.project_id !== project.id || !acceptsJobRetry(revision.job, job, replacesJobId)) return null;
    return { funkRevision: { ...revision, job, finishing: false, attention: false } };
  });
  useJobPolling(controller, session.funkRevision?.job, updateFunkJob);
  const loadAssets = async () => {
    try {
      const result = await controller.libraryRequest<LibraryResult>(
        "library_search",
        { kind: "audio", limit: 100 },
      );
      setAssets(
        result.items.filter(
          (asset) =>
            asset.kind === "audio" &&
            asset.availability === "available" &&
            !asset.archived,
        ),
      );
      setAssetError("");
    } catch (failure) {
      setAssetError(
        failure instanceof Error ? failure.message : String(failure),
      );
    }
  };
  useEffect(() => {
    if (controller.desktop) void loadAssets();
  }, [controller, project.id]);
  useEffect(() => {
    if (session.separationJob?.status === "succeeded") void loadAssets();
  }, [session.separationJob?.job_id, session.separationJob?.status]);
  const sourceAsset = assets.find(
    (asset) => asset.revision_id === draft.source,
  );
  const stemDiscovery = useReusableFunkStems(controller, project, sourceAsset,
    draft.mode === "brazilian_funk",
    (session.separationJob?.job_id ?? "") + ":" + (session.separationJob?.status ?? ""));
  const fourJobs = stemDiscovery.choices;
  const selectedFourJob = stemDiscovery.selected;
  const oneShotAssets = assets.filter((asset) => Number.isFinite(asset.duration_sec) &&
    asset.duration_sec > 0 && asset.duration_sec <= 1);
  const hookConflicts = draft.protected.some((range) =>
    range.start_sec < draft.funk.hookEnd && draft.funk.hookStart < range.end_sec);
  const drumAsset = assets.find((asset) => asset.revision_id === draft.drum);
  const selectedAnalysis = analyses.find(
    (item) => item.analysis_id === draft.analysisId,
  );
  const selectedCorrection = selectedAnalysis?.corrections.find(
    (item) => item.correction_id === draft.correctionId,
  );
  useEffect(() => {
    let current = true;
    setAnalyses([]);
    if (!draft.source || !controller.desktop) return;
    setSectionAnalysisId("");
    setSectionCorrectionId("");
    setSectionCandidateIds([]);
    void controller
      .libraryRequest<{ items: SectionAnalysis[] }>("analysis_list", {
        asset_revision_id: draft.source,
        limit: 20,
      })
      .then((result) => {
        if (current) {
          setAnalyses(result.items);
          setAnalysisError("");
        }
      })
      .catch((failure) => {
        if (current) setAnalysisError(String(failure));
      });
    return () => {
      current = false;
    };
  }, [controller, draft.source]);
  const sectionAnalysis = analyses.find(
    (item) => item.analysis_id === sectionAnalysisId,
  );
  const sectionCorrection = sectionAnalysis?.corrections.find(
    (item) => item.correction_id === sectionCorrectionId,
  );
  const readReviews = async () => {
    const result = await controller.libraryRequest<{
      items: HumanReviewRecord[];
    }>("ui_review_read", { project_id: project.id });
    setReviews(result.items);
    setReviewError("");
  };
  useEffect(() => {
    let current = true;
    if (!controller.desktop) return;
    void controller
      .libraryRequest<{ items: HumanReviewRecord[] }>("ui_review_read", {
        project_id: project.id,
      })
      .then((result) => {
        if (current) {
          setReviews(result.items);
          setReviewError("");
        }
      })
      .catch((failure) => {
        if (current) setReviewError(String(failure));
      });
    return () => {
      current = false;
    };
  }, [controller, project.id]);
  const initialReviewItems: HumanReviewRecord["items"] = candidates
    .filter((item) => item.preview?.asset_revision_id)
    .map((item) => ({
      label: item.variant,
      revision_id: item.revision_id,
      preview_asset_revision_id: item.preview!.asset_revision_id!,
      preview_hash: item.preview!.hash,
    }));
  const comparisonReviewItems: HumanReviewRecord["items"] = [
    session.comparison?.before,
    session.comparison?.after,
  ].flatMap((preview) =>
    preview?.asset
      ? [
          {
            label: preview.label,
            revision_id: preview.revisionId,
            preview_asset_revision_id: preview.asset.revision_id,
            preview_hash: preview.asset.blob_hash,
          },
        ]
      : [],
  );
  const reviewItems =
    reviewScope === "same-window"
      ? comparisonReviewItems.length === 2
        ? comparisonReviewItems
        : []
      : initialReviewItems;
  useEffect(() => {
    if (session.comparison) setReviewScope("same-window");
  }, [session.comparison?.id]);
  const reviewBinding = JSON.stringify(reviewItems);
  useEffect(() => {
    setReviewHeard(false);
    setReviewPreference("无偏好");
  }, [reviewBinding]);
  const commonPermitted =
    controller.desktop &&
    draft.rights &&
    draft.rhythmConfirmed &&
    draft.stable &&
    draft.fourFour;
  const permitted = commonPermitted && (draft.mode === "brazilian_funk"
    ? !!selectedFourJob && !!draft.funk.kick && !!draft.funk.snare && !!draft.funk.hat &&
      draft.funk.repeat && draft.funk.move && !hookConflicts
    : draft.drumConfirmed &&
      (draft.mode !== "emotion" || (draft.useStems && !!draft.vocal && !!draft.accompaniment &&
        draft.production.effectsAllowed && draft.production.effects.length > 0)) &&
      (draft.mode !== "meme" || (draft.production.phraseConfirmed && draft.production.repeat && draft.production.move)));
  const canExecutePlans =
    acceptsPlanIntent(session) &&
    !session.plansStale &&
    session.plans.length === 2 &&
    session.plans.every((plan) => session.validations[plan.plan_id]?.valid);
  const sourceChanged =
    session.binding && project.version !== session.binding.generation;

  const request = (): RemixRequest => {
    if (!permitted)
      throw new Error(draft.mode === "brazilian_funk"
        ? "请确认来源权限、节奏、完整声部、短句动作权限和非保护短句。"
        : draft.mode === "emotion" ? "请确认来源、节奏与鼓循环；情绪混音还需独立人声、伴奏及明确获准的伴奏效果。"
        : draft.mode === "meme" ? "请确认来源、节奏与鼓循环，试听确认句段边界，并明确允许短句重复和移动。"
        : "请确认来源使用权限、人工节奏配置和鼓循环元数据。");
    if (
      draft.mode !== "brazilian_funk" &&
      draft.useStems &&
      (!draft.vocal ||
        !draft.accompaniment ||
        draft.vocal === draft.accompaniment ||
        [draft.vocal, draft.accompaniment].includes(draft.source))
    )
      throw new Error(
        "分轨重组需分别选择不同的人声与伴奏版本，原混音只作来源引用。",
      );
    if (
      draft.rhythmSource === "correction" &&
      (!selectedAnalysis ||
        !selectedCorrection ||
        (selectedCorrection.kind !== undefined &&
          selectedCorrection.kind !== "manual") ||
        selectedCorrection.bpm === null ||
        !selectedCorrection.beat_times.length)
    )
      throw new Error("请读取并选择当前来源已保存的 BPM 和拍点校正记录。");
    if (draft.mode === "brazilian_funk") {
      if (!sourceAsset || !selectedFourJob)
        throw new Error("请选择当前歌曲可复用的完整四声部。");
      const keys = ["kick", "snare", "hat", "tom"] as const;
      const shots = keys.filter((key) => key !== "tom" || !!draft.funk.tom).map((key) => {
        const asset = oneShotAssets.find((item) => item.revision_id === draft.funk[key]);
        if (!asset) throw new Error("请为底鼓、军鼓和踩镲选择可用的短素材；通鼓可不选。");
        return { key, revision_id: asset.revision_id, start_sec: 0, end_sec: asset.duration_sec };
      });
      if (new Set(shots.map((shot) => shot.revision_id)).size !== shots.length)
        throw new Error("每种打击乐角色须选择不同的固定声音。");
      if (draft.funk.hookEnd - draft.funk.hookStart < 0.08 || draft.funk.hookEnd - draft.funk.hookStart > 2)
        throw new Error("原歌短句须为 0.08–2 秒，且不进入人声保护范围。");
      return funkRequestSchema.parse({
        mode: "brazilian_funk", source_revision_id: draft.source,
        source_start_sec: draft.start, source_end_sec: draft.end,
        stems: { job_id: selectedFourJob.job_id,
          vocal_revision_id: selectedFourJob.roles.vocal, drum_revision_id: selectedFourJob.roles.drum,
          bass_revision_id: selectedFourJob.roles.bass, other_revision_id: selectedFourJob.roles.other },
        one_shots: shots, protected_ranges: draft.protected,
        recognition_range: { start_sec: draft.start, end_sec: draft.recognitionEnd },
        target_min_sec: draft.min, target_max_sec: draft.max, section_start_sec: draft.section,
        rhythm: { bpm: draft.bpm, first_beat_sec: draft.firstBeat, time_signature: 4,
          confirmed: true, stable: true, source: draft.rhythmSource,
          version: draft.rhythmSource === "correction" ? draft.correctionId : `manual-${uid()}`,
          ...(draft.rhythmSource === "correction" ? { analysis_id: draft.analysisId, correction_id: draft.correctionId } : {}) },
        hook: { source_start_sec: draft.funk.hookStart, source_end_sec: draft.funk.hookEnd, pattern: draft.funk.hookPattern },
        percussion: { gain: draft.funk.percussionGain, entry_beat: draft.funk.entryBeat, fill_every_bars: draft.funk.fillEveryBars },
        bass: { base_gain: draft.funk.bassGain, gate_floor: draft.funk.gateFloor, duck_depth: draft.funk.duckDepth },
        permissions: { repeat: draft.funk.repeat, move: draft.funk.move, source_tempo: false, source_pitch: false, add_drums: true },
        ending: draft.ending, fade_out_sec: draft.ending === "fade" ? draft.fade : 0,
        bus_gain: draft.busGain, preview_start_sec: draft.previewStart, preview_end_sec: draft.previewEnd,
        title: draft.title.trim(), max_previews: 2, max_derived: 2,
        ...(draft.sectionsBinding ? { sections_binding: draft.sectionsBinding } : {}),
      });
    }
    const production = productionSchema.parse({
      template: draft.mode === "light" ? "familiar" : draft.mode,
      version: "1.0.0",
      effects_allowed: draft.production.effectsAllowed,
      effects: draft.production.effectsAllowed ? draft.production.effects : [],
      ...(draft.mode === "meme" ? { phrase: {
        source_start_sec: draft.production.phraseStart, source_end_sec: draft.production.phraseEnd,
        confirmed: draft.production.phraseConfirmed, boundary_source: "manual",
        destination_start_sec: draft.production.destinationStart, destination_end_sec: draft.production.destinationEnd,
        slices: draft.production.slices, repeats: draft.production.repeats,
      } } : {}),
      max_rounds: 3,
    });
    if (production.effects.length > 0 && (!draft.useStems || !draft.vocal || !draft.accompaniment))
      throw new Error("伴奏效果需要独立且相互对应的人声与伴奏版本。");
    if (production.phrase) {
      const phrase = production.phrase;
      if (phrase.source_start_sec < draft.start || phrase.source_end_sec <= phrase.source_start_sec || phrase.source_end_sec > draft.end)
        throw new Error("请在当前源选区内标记有效的原句，并重新试听确认。");
      if (phrase.destination_start_sec < phrase.source_end_sec - draft.start ||
        phrase.destination_end_sec <= phrase.destination_start_sec || phrase.destination_end_sec > draft.end - draft.start)
        throw new Error("重编范围须在原句完整播放之后，且在当前作品内。");
      if (draft.protected.some(range => phrase.destination_start_sec < range.end_sec - draft.start &&
        phrase.destination_end_sec > range.start_sec - draft.start))
        throw new Error("句段重编目标与保护范围冲突；请修改目标范围或明确调整保护标记。");
    }
    const parsed = remixRequestSchema.parse({
      source_revision_id: draft.source,
      source_start_sec: draft.start,
      source_end_sec: draft.end,
      ...(draft.useStems
        ? {
            vocal_revision_id: draft.vocal,
            accompaniment_revision_id: draft.accompaniment,
          }
        : {}),
      protected_ranges: draft.protected,
      recognition_range: {
        start_sec: draft.start,
        end_sec: draft.recognitionEnd,
      },
      target_min_sec: draft.min,
      target_max_sec: draft.max,
      section_start_sec: draft.section,
      rhythm: {
        bpm: draft.bpm,
        first_beat_sec: draft.firstBeat,
        time_signature: 4,
        confirmed: true,
        stable: true,
        source: draft.rhythmSource,
        version:
          draft.rhythmSource === "correction"
            ? draft.correctionId
            : `manual-${uid()}`,
        ...(draft.rhythmSource === "correction"
          ? { analysis_id: draft.analysisId, correction_id: draft.correctionId }
          : {}),
      },
      drum: {
        revision_id: draft.drum,
        bpm: draft.drumBpm,
        first_beat_sec: draft.drumFirstBeat,
        loop_start_sec: draft.loopStart,
        loop_end_sec: draft.loopEnd,
        beats: draft.beats,
        tempo_allowed: draft.drumTempo,
        tone: "percussion",
        source: draft.drumSource,
      },
      permissions: {
        repeat: draft.mode === "meme" && draft.production.repeat,
        move: draft.mode === "meme" && draft.production.move,
        source_tempo: false,
        source_pitch: false,
        accompaniment_gap: draft.useStems && draft.gap,
        accompaniment_gain: draft.useStems && draft.gain,
        add_drums: true,
      },
      ending: draft.ending,
      fade_out_sec: draft.ending === "fade" ? draft.fade : 0,
      bus_gain: draft.busGain,
      preview_start_sec: draft.previewStart,
      preview_end_sec: draft.previewEnd,
      title: draft.title.trim(),
      max_previews: 2,
      max_derived: 2,
      production,
      ...(draft.sectionsBinding
        ? { sections_binding: draft.sectionsBinding }
        : {}),
    });
    if (!comparisonCoversStructure(parsed))
      throw new Error(
        "A/B 比较窗口须覆盖实际鼓进入差异或已授权伴奏留白；请调整小样范围。",
      );
    return parsed;
  };
  function validateFunkControls() {
    if (draft.mode !== "brazilian_funk") return true;
    const root = funkControlsRoot.current;
    if (!root) return false;
    for (const field of root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
      if (!field.checkValidity()) {
        field.reportValidity();
        return false;
      }
    }
    return true;
  }
  function validateFunkLocalControls() {
    const root = funkLocalRoot.current;
    if (!root) return false;
    for (const field of root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
      if (!field.checkValidity()) {
        field.reportValidity();
        return false;
      }
    }
    return true;
  }
  async function separateFour() {
    if (!controller.desktop || !sourceAsset || !draft.rights ||
      ![draft.start, draft.end].every(Number.isFinite) || draft.start < 0 ||
      draft.end <= draft.start || draft.end > sourceAsset.duration_sec || draft.end - draft.start > 30)
      throw new Error("请确认歌曲使用权限，并选择歌曲内不超过 30 秒的有效范围。");
    const job = await controller.libraryRequest<ProcessingJob>("audio_separate", {
      asset_revision_id: draft.source, start_sec: draft.start, end_sec: draft.end,
      model_id: "htdemucs", stem_mode: "four", operation_id: uid(),
    });
    if (job.kind !== "audio_separate" || !job.source_revision_ids?.includes(draft.source))
      throw new Error("服务返回的分离任务与当前歌曲不一致，未采用。");
    update({ separationJob: job });
  }
  function adoptSections() {
    if (
      !sectionAnalysis ||
      !sectionCorrection?.candidate_ranges ||
      sectionCandidateIds.length < 2 ||
      sectionCandidateIds.length > 20
    )
      throw new Error("请选择同一固定候选快照中的 2–20 个已确认段落。");
    const ranges = selectCandidateRanges(
      sectionCorrection.candidate_ranges,
      sectionCandidateIds,
      {
        root_start_sec: sectionAnalysis.range.root_start_sec,
        root_end_sec: sectionAnalysis.range.root_end_sec,
        sample_rate: sectionAnalysis.measurements.sample_rate,
        historical_candidate_ids: [
          ...new Set(
            sectionAnalysis.corrections.flatMap(
              (item) =>
                item.candidate_ranges?.flatMap((range) => [
                  range.candidate_id,
                  ...range.source_candidate_ids,
                ]) ?? [],
            ),
          ),
        ],
        foreign_candidate_ids: [],
      },
      { require_confirmed: true },
    );
    if (
      ranges.some(
        (range, index) =>
          index > 0 && range.start_sec !== ranges[index - 1].end_sec,
      )
    )
      throw new Error("采用段落须连续覆盖；请先回分析面板调整相邻边界并保存。");
    const start =
      sectionAnalysis.range.asset_start_sec +
      ranges[0].start_sec -
      sectionAnalysis.range.root_start_sec;
    const end =
      sectionAnalysis.range.asset_start_sec +
      ranges.at(-1)!.end_sec -
      sectionAnalysis.range.root_start_sec;
    const section = ranges[1].start_sec - ranges[0].start_sec;
    const maximumDuration = draft.mode === "brazilian_funk" ? 30 : 60;
    if (end - start > maximumDuration)
      throw new Error(`当前改编方式的已采用段落整体不能超过 ${maximumDuration} 秒。`);
    if (draft.protected.some((range) => range.start_sec < start || range.end_sec > end))
      throw new Error("采用范围不包含已有保护区。请先明确调整来源范围或保护标记，再采用段落。");
    edit({
      start,
      end,
      recognitionEnd:
        sectionAnalysis.range.asset_start_sec +
        ranges[0].end_sec -
        sectionAnalysis.range.root_start_sec,
      protected: draft.protected,
      section,
      previewStart: Math.max(0, section - 2),
      previewEnd: Math.min(end - start, section + 6),
      sectionsBinding: {
        analysis_id: sectionAnalysis.analysis_id,
        correction_id: sectionCorrection.correction_id,
        candidate_ids: ranges.map((range) => range.candidate_id),
      },
    });
  }
  async function generate() {
    const selectionEpoch = previewSelection.epoch;
    const previousComparisonId = session.comparison?.id;
    const stemProof = draft.mode === "brazilian_funk" ? stemDiscovery.capture() : undefined;
    const value = structuredClone(request());
    const initial = controller.state.project;
    if (!initial || initial.id !== project.id || liveScope(draft.mode) !== viewScope)
      throw new Error("当前工程或素材库已切换，请重新生成。");
    const navigationRevision = controller.navigationRevision;
    if (!Number.isSafeInteger(navigationRevision) || navigationRevision < 0)
      throw new Error("桌面导航身份不可用，请重新打开工程。");
    const operation = { id: uid(), viewId: viewLease.id, intentRevision: session.intentRevision ?? 0,
      scope: viewScope, navigationRevision, request: value };
    update(current => ({ generationOperation: operation, plansStale: true, validations: {} }));
    const stillOwns = (current: RemixSession, version: number) => viewLease.active &&
      current.generationOperation?.id === operation.id && current.generationOperation.viewId === operation.viewId &&
      (current.intentRevision ?? 0) === operation.intentRevision && liveScope(current.draft.mode) === operation.scope &&
      controller.navigationRevision === operation.navigationRevision && controller.state.project?.version === version;
    const currentOrThrow = (version: number) => {
      if (!viewLease.active) return false;
      if (!stillOwns(readSession(), version)) throw new Error("工程、分支或制作需求已变化，旧操作已失效，请重新生成。");
      return true;
    };
    try {
    if (!currentOrThrow(initial.version)) return;
    const fixed = await snapshot(controller, project.id, "改编方案 · 固定来源");
    const expectedVersion = initial.version + 1;
    if (!currentOrThrow(expectedVersion)) return;
    const ownSnapshot = fixed.project.revisions.find(revision => revision.id === fixed.revisionId);
    if (fixed.project.version !== expectedVersion || fixed.project.activeBranchId !== initial.activeBranchId ||
      ownSnapshot?.kind !== "snapshot" || ownSnapshot.branchId !== initial.activeBranchId)
      throw new Error("固定快照回复不属于本次版本推进，未继续生成。");
    if (stemProof) await recheckReusableStemSelection(controller, stemProof, fixed.project);
    if (!currentOrThrow(expectedVersion)) return;
    const binding = {
      revisionId: fixed.revisionId,
      generation: fixed.project.version,
    };
    const result = await controller.libraryRequest<{ plans: RemixPlan[] }>(
      "remix_plan",
      {
        project_id: project.id,
        base_revision_id: binding.revisionId,
        expected_generation: binding.generation,
        operation_id: uid(),
        request: operation.request,
      },
    );
    if (!currentOrThrow(expectedVersion)) return;
    const plans = result.plans.map((plan) => remixPlanSchema.parse(plan));
    if (
      plans.length !== 2 ||
      new Set(plans.map((plan) => plan.variant)).size !== 2
    )
      throw new Error("服务未返回完整的 A/B 方案，未提交小样。");
    update(current => stillOwns(current, expectedVersion) ? ({
      plans,
      binding,
      validations: {},
      ...((current.previewSelection ?? initialJobSelection).epoch === selectionEpoch ? {
        previewJob: undefined,
        previewKind: undefined,
        previewSelection: clearJobsForNewPlan(current.previewSelection ?? initialJobSelection, previewTasks.latestSequence),
      } : {}),
      plansStale: false,
      planIntent: { operationId: operation.id, intentRevision: operation.intentRevision,
        scope: operation.scope, phase: "validating" },
      localDiff: undefined,
      comparison: current.comparison?.id === previousComparisonId ? undefined : current.comparison,
    }) : null);
    const validations: Record<string, PlanValidation> = {};
    for (const plan of plans) {
      if (!currentOrThrow(expectedVersion)) return;
      validations[plan.plan_id] =
        await controller.libraryRequest<PlanValidation>("remix_validate", {
          project_id: project.id,
          plan_id: plan.plan_id,
        });
      if (!currentOrThrow(expectedVersion)) return;
    }
    update(current => stillOwns(current, expectedVersion) && current.planIntent?.operationId === operation.id &&
      current.binding?.revisionId === binding.revisionId && current.plans.length === plans.length &&
      current.plans.every(plan => plans.some(proposed => proposed.plan_id === plan.plan_id))
      ? { validations, generationOperation: undefined, planIntent: { ...current.planIntent, phase: "ready" } } : null);
    } finally {
      update(current => current.generationOperation?.id === operation.id
        ? { generationOperation: undefined, plansStale: true } : null);
    }
  }
  async function renderPreviews() {
    const selectionEpoch = previewSelection.epoch;
    const current = readSession();
    if (!current.binding || !acceptsPlanIntent(current) || current.plansStale ||
      current.plans.length !== 2 || !current.plans.every(plan => current.validations[plan.plan_id]?.valid))
      throw new Error("请先生成并通过 A/B 方案检查。");
    const directories = controller.state.desktopStatus?.exports ?? [];
    const directory = directories[0];
    if (!directory) throw new Error("请先批准一个导出目录，用于保存固定小样。");
    checkExportDirectory(directory, directories);
    const job = await controller.libraryRequest<ProductionJob>(
      "remix_preview",
      {
        project_id: project.id,
        base_revision_id: current.binding.revisionId,
        expected_generation: current.binding.generation,
        operation_id: uid(),
        plan_ids: current.plans.map((plan) => plan.plan_id),
        output_prefix: `remix-ab-${uid().slice(0, 8)}`,
      },
    );
    submittedPreviewJob(job, selectionEpoch);
  }
  async function selectCandidate(candidate: Candidate) {
    await controller.open(project.id);
    if (controller.state.project?.id !== project.id)
      throw new Error("工程已切换，未选择候选。");
    await controller.run("branch.switch", { branchId: candidate.branch_id });
    if (controller.state.project?.activeBranchId !== candidate.branch_id)
      throw new Error("候选分支未切换成功。");
  }
  async function listen(candidate: Candidate) {
    if (!candidate.preview?.asset_revision_id)
      throw new Error("小样缺少托管素材版本，无法安全播放；导出位置已保留。");
    const asset = await controller.libraryRequest<LibraryAsset>("library_get", {
      asset_id: candidate.preview.asset_revision_id,
    });
    await controller.previewAsset(asset, 0, Math.min(30, asset.duration_sec));
  }
  async function apply(plan: RemixPlan) {
    const selectionEpoch = previewSelection.epoch;
    const current = readSession();
    if (
      !current.binding ||
      !acceptsPlanIntent(current) ||
      current.plansStale ||
      !current.plans.some(selected => selected.plan_id === plan.plan_id) ||
      !current.validations[plan.plan_id]?.valid
    )
      throw new Error("此方案尚未通过检查。");
    const job = await controller.libraryRequest<ProductionJob>("remix_apply", {
      project_id: project.id,
      base_revision_id: current.binding.revisionId,
      expected_generation: current.binding.generation,
      operation_id: uid(),
      plan_id: plan.plan_id,
    });
    submittedPreviewJob(job, selectionEpoch);
  }
  async function revise(change: Record<string, unknown>) {
    const previousComparisonId = session.comparison?.id;
    const fixed = await snapshot(
      controller,
      project.id,
      "局部修改前 · 固定候选",
    );
    if (!working(fixed.project).remixPlan)
      throw new Error("请选择已生成的改编候选分支。");
    const result = await controller.libraryRequest<{ diff?: unknown }>(
      "remix_revise",
      {
        project_id: project.id,
        branch_id: fixed.project.activeBranchId,
        base_revision_id: fixed.revisionId,
        expected_generation: fixed.project.version,
        operation_id: uid(),
        change,
      },
    );
    update(current => current.comparison?.id === previousComparisonId ? {
      localDiff: result.diff ?? result, comparison: undefined,
    } : null);
    if (
      controller.state.project?.id !== project.id ||
      controller.state.project.activeBranchId !== fixed.project.activeBranchId
    )
      throw new Error(
        "工程或分支已切换；局部修改结果已保存，请返回对应候选再生成试听。",
      );
    await controller.open(project.id);
    const revised = await snapshot(
      controller,
      project.id,
      "局部修改后 · 固定试听版本",
    );
    const composition = working(revised.project);
    const changedStart =
      change.kind === "gain_range" && typeof change.start_sec === "number"
        ? change.start_sec
        : composition.remixPlan?.sections.find(
            (section) => section.id === "second",
          )?.start_sec;
    const previewStart =
      changedStart === undefined
        ? draft.previewStart
        : Math.max(0, changedStart - 1);
    const previewEnd =
      changedStart === undefined
        ? draft.previewEnd
        : Math.min(timelineEnd(composition), previewStart + 12);
    if (!(previewEnd > previewStart))
      throw new Error("局改后的实际变化范围没有可渲染的声音，请检查候选。");
    setComparisonRevisionId(fixed.revisionId);
    setComparisonStart(previewStart);
    setComparisonEnd(previewEnd);
    const busGain = composition.masterGain ?? draft.busGain;
    setComparisonGain(busGain);
    await renderSameWindow(
      fixed.revisionId,
      revised.revisionId,
      previewStart,
      previewEnd,
      busGain,
      "修改前同窗",
      "局改后",
    );
  }
  async function reviseFunk(raw: FunkLocalEdit) {
    await reviseRendered(raw, "funk");
  }
  async function reviseProduction(raw: ProductionEdit) {
    await reviseRendered(raw, "production");
  }
  function renderedChangeStart(change: FunkLocalEdit | ProductionEdit, plan: RemixPlan) {
    if ("start_sec" in change) return change.start_sec;
    if (change.kind === "effect_range") return change.effect.start_sec;
    if (change.kind === "delay_drums") return plan.sections.find(section => section.id === "second")?.start_sec ?? 0;
    return plan.schema_version === 1 ? plan.request.production?.phrase?.destination_start_sec ?? 0 : 0;
  }
  async function reviseRendered(raw: FunkLocalEdit | ProductionEdit, family: "funk" | "production") {
    const change = family === "funk" ? funkLocalEditSchema.parse(raw) : productionEditSchema.parse(raw);
    const plan = working(project).remixPlan;
    if (!plan || (family === "funk" ? plan.schema_version !== 2 : plan.schema_version !== 1 || !plan.request.production))
      throw new Error("请选择与此次局改对应的真实候选，未提交修改。");
    if (family === "production" && plan.schema_version === 1 && (plan.edit_history?.length ?? 0) >= 3)
      throw new Error("三轮局改预算已用完；请保留当前候选，并记录尚未解决的问题。");
    const start = renderedChangeStart(change, plan);
    const end = "end_sec" in change ? change.end_sec : change.kind === "effect_range"
      ? change.effect.end_sec : plan.duration_sec;
    const startFrame = Math.round(start * 48000);
    const endFrame = Math.round(end * 48000);
    const totalFrames = Math.round(timelineEnd(working(project)) * 48000);
    if (!Number.isFinite(start) || !Number.isFinite(end) ||
      startFrame < 0 || endFrame - startFrame < 960 || endFrame > totalFrames)
      throw new Error("局改范围须在当前作品内，并至少包含 0.02 秒声音。");
    const fixed = await snapshot(controller, project.id, `${family === "funk" ? "Funk " : ""}局改前 · 固定候选`);
    if (working(fixed.project).remixPlan?.plan_id !== plan.plan_id)
      throw new Error("当前候选已变化，请重新选择修改范围。");
    const job = await controller.libraryRequest<ProductionJob>("remix_revise", {
      project_id: project.id, branch_id: fixed.project.activeBranchId,
      base_revision_id: fixed.revisionId, expected_generation: fixed.project.version,
      operation_id: uid(), change: { kind: family === "funk" ? "funk_local" : "production_local", edit: change },
    });
    if (!job.job_id || job.project_id !== project.id)
      throw new Error("局改任务缺少当前工程身份，未采用返回结果。");
    update({ funkRevision: { job, beforeRevisionId: fixed.revisionId,
      sourceBranchId: fixed.project.activeBranchId, edit: change, family, finishing: false, attention: false } });
  }
  async function finishFunkRevision(context: NonNullable<RemixSession["funkRevision"]>, allowNavigation = false) {
    if (!context || context.job.status !== "completed")
      throw new Error("局改尚未成功完成，未切换候选。");
    const candidate = context.job.result?.candidates?.[0];
    const generation = context.job.result?.generation;
    if (context.job.project_id !== project.id || context.job.result?.candidates?.length !== 1 ||
      !candidate || candidate.base_revision_id !== candidate.revision_id ||
      !Number.isSafeInteger(generation) || (generation ?? -1) < 0)
      throw new Error("局改结果缺少对应的基础版本或新候选身份，请检查任务结果。");
    if (controller.state.project?.id !== project.id)
      throw new Error("当前工程已切换；局改成果已保留，请返回该工程再打开。");
    await controller.open(project.id);
    const current = controller.state.project;
    if (!current || current.id !== project.id)
      throw new Error("当前工程已切换，未打开局改候选。");
    if (!allowNavigation && (current.activeBranchId !== context.sourceBranchId || current.version !== generation))
      throw new Error("局改成果已保存；当前分支或工程已有后续操作，请点击打开新候选后比较。");
    const branch = current.branches.find((item) => item.id === candidate.branch_id);
    const published = current.revisions.find((item) => item.id === candidate.revision_id);
    const publishedPlan = published?.composition.remixPlan;
    if (!branch || !published || published.kind !== "snapshot" ||
      !publishedPlan || (context.family === "funk" ? publishedPlan.schema_version !== 2
        : publishedPlan.schema_version !== 1 || !publishedPlan.request.production) ||
      publishedPlan.base_revision_id !== context.beforeRevisionId || publishedPlan.plan_id !== candidate.plan_id ||
      branch.working.remixPlan?.plan_id !== candidate.plan_id ||
      JSON.stringify(branch.working) !== JSON.stringify(published.composition) ||
      !current.revisions.some((item) => item.id === context.beforeRevisionId && item.kind === "snapshot"))
      throw new Error("新候选或固定版本已变化，未覆盖现有编辑；请从已保存版本手动比较。");
    await controller.run("branch.switch", { branchId: candidate.branch_id });
    if (controller.state.project?.id !== project.id || controller.state.project.activeBranchId !== candidate.branch_id)
      throw new Error("候选分支未切换成功，未生成比较声音。");
    const label = context.family === "funk" ? "Funk 局改" : "局改";
    const revised = await snapshot(controller, project.id, `${label}后 · 固定试听版本`);
    const composition = working(revised.project);
    const start = Math.max(0, renderedChangeStart(context.edit, publishedPlan) - 1);
    const end = Math.min(timelineEnd(composition), start + 12);
    if (end <= start) throw new Error("局改范围没有可比较的声音。");
    const busGain = composition.masterGain ?? composition.remixPlan?.request.bus_gain ?? draft.busGain;
    setComparisonRevisionId(context.beforeRevisionId);
    setComparisonStart(start);
    setComparisonEnd(end);
    setComparisonGain(busGain);
    await renderSameWindow(context.beforeRevisionId, revised.revisionId, start, end, busGain, `${label}前同窗`, `${label}后同窗`);
    update(current => current.funkRevision?.job.job_id === context.job.job_id ? { funkRevision: undefined, localDiff: { change: context.edit,
      source_branch_id: context.sourceBranchId, branch_id: candidate.branch_id,
      before_revision_id: context.beforeRevisionId, after_revision_id: revised.revisionId,
      job_id: context.job.job_id } } : null);
  }
  const completeFunkRevision = async (allowNavigation = false) => {
    let claimed: RemixSession["funkRevision"];
    update(current => {
      const context = current.funkRevision;
      if (!context || context.job.status !== "completed" || context.finishing || (!allowNavigation && context.attention)) return null;
      claimed = context;
      return { funkRevision: { ...context, finishing: true, attention: false } };
    });
    if (!claimed) return;
    const context = claimed;
    try {
      await finishFunkRevision(context, allowNavigation);
    } catch (failure) {
      update(current => current.funkRevision?.job.job_id === context.job.job_id ? {
        funkRevision: { ...current.funkRevision, finishing: false, attention: true },
      } : null);
      throw failure;
    }
  };
  useEffect(() => {
    const context = session.funkRevision;
    if (!context || context.job.status !== "completed" || context.finishing || context.attention || pending) return;
    void action(() => completeFunkRevision());
  }, [session.funkRevision?.job.job_id, session.funkRevision?.job.status,
    session.funkRevision?.finishing, session.funkRevision?.attention, pending]);
  async function renderSameWindow(
    beforeId: string,
    afterId: string,
    start: number,
    end: number,
    busGain: number,
    beforeLabel = "所选旧版本同窗",
    afterLabel = "当前固定版本同窗",
  ) {
    const current = controller.state.project;
    if (!current || current.id !== project.id)
      throw new Error("当前工程已切换，未提交同窗试听。");
    if (
      ![start, end, busGain].every(Number.isFinite) ||
      start < 0 ||
      end <= start ||
      end - start > 12 ||
      busGain < 0.05 ||
      busGain > 1
    )
      throw new Error("同窗试听范围须为 0–12 秒有效窗口，总增益须为 0.05–1。");
    const before = current.revisions.find(
      (revision) => revision.id === beforeId,
    );
    const after = current.revisions.find((revision) => revision.id === afterId);
    if (
      !before ||
      !after ||
      before.kind !== "snapshot" ||
      after.kind !== "snapshot"
    )
      throw new Error("请选择同一工程内存在的固定快照。");
    if (beforeId === afterId)
      throw new Error("同窗比较需要两个不同的固定版本。");
    if (
      end > timelineEnd(before.composition) ||
      end > timelineEnd(after.composition)
    )
      throw new Error(
        "试听窗口超出其中一个固定版本，请选择两个版本都覆盖的范围。",
      );
    let comparison: SameWindowComparison = {
      id: uid(),
      start,
      end,
      busGain,
      submitting: true,
      before: { label: beforeLabel, revisionId: beforeId },
      after: { label: afterLabel, revisionId: afterId },
    };
    update({ comparison });
    try {
      for (const key of ["before", "after"] as const) {
        const preview = comparison[key];
        const revision = key === "before" ? before : after;
        const job = await controller.libraryRequest<ProcessingJob>(
          "asset_from_render",
          {
            project_id: project.id,
            revision_id: revision.id,
            start_sec: start,
            end_sec: end,
            track_ids: revision.composition.tracks.map((track) => track.id),
            routing: "respect",
            bus_gain: busGain,
            name: `${preview.label} · ${revision.id.slice(0, 8)}`,
            operation_id: uid(),
          },
        );
        comparison = {
          ...comparison,
          [key]: {
            ...preview,
            job,
            asset:
              job.status === "succeeded" ? job.result?.assets?.[0] : undefined,
          },
        };
        update(current => current.comparison?.id === comparison.id ? { comparison: {
          ...current.comparison, [key]: comparison[key],
        } } : null);
      }
    } finally {
      update(current => current.comparison?.id === comparison.id ? {
        comparison: { ...current.comparison, submitting: false },
      } : null);
    }
  }
  async function compareSelectedSnapshot() {
    const current = controller.state.project;
    if (
      !current ||
      current.id !== project.id ||
      !current.revisions.some(
        (revision) =>
          revision.id === comparisonRevisionId && revision.kind === "snapshot",
      )
    )
      throw new Error("请选择当前工程已保存的旧快照。");
    const branchId = current.activeBranchId;
    const fixed = await snapshot(
      controller,
      project.id,
      "同窗比较 · 当前固定版本",
    );
    if (fixed.project.activeBranchId !== branchId)
      throw new Error("保存比较版本时分支已切换，请重新选择。");
    await renderSameWindow(
      comparisonRevisionId,
      fixed.revisionId,
      comparisonStart,
      comparisonEnd,
      comparisonGain,
    );
  }
  useEffect(() => {
    const comparison = session.comparison;
    if (!comparison || comparison.submitting) return;
    if (
      ![comparison.before, comparison.after].some(
        (preview) =>
          preview.job &&
          !["succeeded", "failed", "cancelled", "interrupted"].includes(
            preview.job.status,
          ),
      )
    )
      return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const responses: { key: "before" | "after"; job: ProcessingJob }[] = [];
        for (const key of ["before", "after"] as const) {
          const preview = comparison[key];
          if (
            !preview.job ||
            ["succeeded", "failed", "cancelled", "interrupted"].includes(
              preview.job.status,
            )
          )
            continue;
          const job = await controller.libraryRequest<ProcessingJob>(
            "job_status",
            { job_id: preview.job.job_id },
          );
          if (cancelled) return;
          if (job.job_id !== preview.job.job_id)
            throw new Error("服务返回其他试听任务，已拒绝采用结果。");
          responses.push({ key, job });
        }
        if (!cancelled) update(current => {
          if (current.comparison?.id !== comparison.id) return null;
          let next = current.comparison;
          for (const { key, job } of responses) {
            const preview = next[key];
            if (!preview.job || !acceptsJobUpdate(preview.job, job)) continue;
            next = { ...next, [key]: { ...preview, job,
              asset: job.status === "succeeded" ? job.result?.assets?.[0] : undefined } };
          }
          return { comparison: next };
        });
      } catch (failure) {
        if (!cancelled) {
          controller.report(failure);
          timer = setTimeout(() => void poll(), 4000);
        }
      }
    };
    timer = setTimeout(() => void poll(), 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [controller, session.comparison]);
  async function saveHumanReview() {
    if (!reviewHeard || !reviewAuthor.trim())
      throw new Error("听完固定声音后，请填写评价人并勾选听过的确认。");
    const items = reviewItems;
    if (!items.length) throw new Error("没有可绑定的固定试听声音。");
    const params = {
      project_id: project.id,
      items,
      heard: true,
      author: reviewAuthor.trim(),
      note: reviewNote.trim(),
      preference: reviewPreference,
      ratings: {
        recognizability: reviewRecognizability,
        artifacts: reviewArtifacts,
        rhythm: reviewRhythm,
        transition: reviewTransition,
      },
    };
    const signature = JSON.stringify(params);
    if (humanSaveOperation.current?.signature !== signature)
      humanSaveOperation.current = { signature, id: uid() };
    await controller.libraryRequest("ui_review_append", {
      ...params,
      operation_id: humanSaveOperation.current.id,
    });
    await readReviews();
    setReviewHeard(false);
  }

  return (
    <section className="remix-panel" data-testid="remix-panel">
      <div className="remix-heading">
        <div>
          <span className="eyebrow">热歌改编 · 可编辑模板方案</span>
          <h3>{draft.mode === "brazilian_funk" ? "Brazilian Funk 重编"
            : draft.mode === "emotion" ? "情绪混音" : draft.mode === "meme" ? "梗音重编" : "熟歌轻量重编"}</h3>
        </div>
        <span className="remix-pending">
          人工听感 {reviews.length ? "见固定版本记录" : "NOT_RUN"}
        </span>
      </div>
      <p className="hint">
        {draft.mode === "brazilian_funk"
          ? "保护范围内的人声保持原句、原速度和原音高。仅在明确允许后，编排保护区之外的短句。"
          : draft.mode === "meme" ? "先完整保留已确认的原句，再在非保护范围内切片与重复。原句、重编落点和每轮修改均可定位。"
          : draft.mode === "emotion" ? "用明确段落的伴奏疏密、EQ、混响、延迟与包络塑造情绪；独立人声与保护范围保持完整。"
          : "源人声保持原速度、原音高与原句，不重复、不移动；保护范围不切分、不删除、不缩短。"}
      </p>
      <label className="remix-field" htmlFor={`remix-mode-${project.id}`}>
        <span>改编方式</span>
        <select id={`remix-mode-${project.id}`} value={draft.mode} disabled={pending || running}
          onChange={(event) => {
            const mode = event.currentTarget.value;
            if (mode === "light" || mode === "emotion" || mode === "meme" || mode === "brazilian_funk") {
              const duration = draft.end - draft.start;
              const effectEnd = Number.isFinite(duration) && duration > 0 ? Math.min(60, duration) : 24;
              const effectStart = Math.min(Math.max(0, draft.section), Math.max(0, effectEnd - 0.02));
              edit({ mode,
                ...(mode === "emotion" ? { useStems: true } : {}),
                production: { ...draft.production, phraseConfirmed: false,
                  ...(mode === "emotion" && draft.production.effects.length === 0 ? {
                    effects: [defaultEffect("eq", effectStart, effectEnd),
                      defaultEffect("reverb", effectStart, effectEnd), defaultEffect("envelope", effectStart, effectEnd)],
                  } : {}),
                },
              });
            }
          }}>
          <option value="light">熟歌轻量重编 · 保留识别与结构差异</option>
          <option value="emotion">情绪混音 · 伴奏与有限效果</option>
          <option value="meme">梗音重编 · 人工确认句段与节奏切片</option>
          <option value="brazilian_funk">Brazilian Funk · 鼓点、低音与短句</option>
        </select>
      </label>
      <DeploymentStatus controller={controller} />
      <details className="remix-step" open={!session.plans.length}>
        <summary>1. 来源、保护范围与使用权限</summary>
        <fieldset disabled={pending || running}>
          <AssetSelect
            label="来源固定素材"
            assets={assets}
            value={draft.source}
            onChange={(source) => {
              const asset = assets.find((item) => item.revision_id === source);
              const end = Math.min(24, asset?.duration_sec ?? 24);
              edit({
                source,
                funk: { ...draft.funk, jobId: "" },
                start: 0,
                end,
                recognitionEnd: Math.min(4, end),
                protected: [{ start_sec: 0, end_sec: end }],
                rights: false,
                firstBeat: 0,
                rhythmConfirmed: false,
                stable: false,
                fourFour: false,
                rhythmSource: "manual",
                analysisId: "",
                correctionId: "",
              });
            }}
          />
          <button
            type="button"
            disabled={!controller.desktop}
            onClick={() => void loadAssets()}
          >
            刷新可用音频
          </button>
          {assetError && <p className="remix-error">{assetError}</p>}
          {sourceAsset && (
            <p className="hint">
              来源：
              {sourceAsset.sources
                .map(
                  (source) =>
                    `${source.type} · ${source.license || "许可未填写"}`,
                )
                .join("；") || "未登记来源"}
            </p>
          )}
          <details className="remix-sections">
            <summary>采用分析中已保存、确认的段落</summary>
            <p className="hint">
              候选确认用于段落采用，不代表人工听感。选择 2–20
              个连续、不重叠段落；保留源人声完整，第二段采用已保存的真实边界。
            </p>
            <button
              disabled={pending || !draft.source}
              onClick={() =>
                void action(async () => {
                  const result = await controller.libraryRequest<{
                    items: SectionAnalysis[];
                  }>("analysis_list", {
                    asset_revision_id: draft.source,
                    limit: 20,
                  });
                  setAnalyses(result.items);
                })
              }
            >
              重读来源分析
            </button>
            <label className="remix-field">
              <span>段落固定分析</span>
              <select
                aria-label="段落固定分析"
                value={sectionAnalysisId}
                onChange={(event) => {
                  setSectionAnalysisId(event.target.value);
                  setSectionCorrectionId("");
                  setSectionCandidateIds([]);
                }}
              >
                <option value="">选择当前来源固定分析</option>
                {analyses.map((item) => (
                  <option key={item.analysis_id} value={item.analysis_id}>
                    {item.analysis_id}
                  </option>
                ))}
              </select>
            </label>
            <label className="remix-field">
              <span>已保存候选快照</span>
              <select
                aria-label="段落固定候选快照"
                value={sectionCorrectionId}
                onChange={(event) => {
                  setSectionCorrectionId(event.target.value);
                  setSectionCandidateIds([]);
                }}
              >
                <option value="">选择候选校正版本</option>
                {sectionAnalysis?.corrections
                  .filter((item) => item.candidate_ranges)
                  .map((item) => (
                    <option key={item.correction_id} value={item.correction_id}>
                      {item.correction_id} · {item.candidate_method} ·{" "}
                      {
                        item.candidate_ranges!.filter(
                          (range) => range.confirmed,
                        ).length
                      }{" "}
                      已确认
                    </option>
                  ))}
              </select>
            </label>
            {sectionCorrection?.candidate_ranges?.map((range) => (
              <Check
                key={range.candidate_id}
                disabled={!range.confirmed}
                checked={sectionCandidateIds.includes(range.candidate_id)}
                onChange={(checked) =>
                  setSectionCandidateIds((ids) =>
                    checked
                      ? [...ids, range.candidate_id]
                      : ids.filter((id) => id !== range.candidate_id),
                  )
                }
              >
                {range.label || "未命名候选"} · 分析文件{" "}
                {range.start_sec.toFixed(3)}–{range.end_sec.toFixed(3)} 秒 ·{" "}
                {range.confirmed ? "已确认" : "未确认"}
              </Check>
            ))}
            <button
              disabled={pending || sectionCandidateIds.length < 2}
              onClick={() => void action(async () => adoptSections())}
            >
              采用这些段落
            </button>
            {draft.sectionsBinding && (
              <p className="remix-fixed">
                固定段落快照 {draft.sectionsBinding.correction_id} ·{" "}
                {draft.sectionsBinding.candidate_ids.join("、")}
                。改变源范围或第二段位置会清除此绑定。
              </p>
            )}
          </details>
          <div className="remix-grid">
            <SecondsField
              label="源开始 / 秒"
              value={draft.start}
              onChange={(start) => edit({ start })}
            />
            <SecondsField
              label="源结束 / 秒"
              value={draft.end}
              onChange={(end) => edit({ end })}
            />
            <SecondsField
              label="开头识别片段结束 / 源秒"
              value={draft.recognitionEnd}
              onChange={(recognitionEnd) => edit({ recognitionEnd })}
            />
          </div>
          <p className="hint">
            来源与保护范围使用素材内时间；第二段、小样和后续局部修改使用输出工程时间。识别片段由你标记，不自动推断完整歌词。
          </p>
          <div className="remix-protection">
            {draft.protected.map((range, index) => (
              <div className="remix-grid" key={index}>
                <SecondsField
                  label={`保护 ${index + 1} 开始 / 源秒`}
                  value={range.start_sec}
                  onChange={(start_sec) =>
                    edit({
                      protected: draft.protected.map((item, i) =>
                        i === index ? { ...item, start_sec } : item,
                      ),
                    })
                  }
                />
                <SecondsField
                  label={`保护 ${index + 1} 结束 / 源秒`}
                  value={range.end_sec}
                  onChange={(end_sec) =>
                    edit({
                      protected: draft.protected.map((item, i) =>
                        i === index ? { ...item, end_sec } : item,
                      ),
                    })
                  }
                />
                <button
                  disabled={draft.protected.length === 1}
                  onClick={() =>
                    edit({
                      protected: draft.protected.filter((_, i) => i !== index),
                    })
                  }
                >
                  删除此范围
                </button>
              </div>
            ))}
          </div>
          <button
            disabled={draft.protected.length >= 20}
            onClick={() =>
              edit({
                protected: [
                  ...draft.protected,
                  { start_sec: draft.start, end_sec: draft.end },
                ],
              })
            }
          >
            ＋ 保护范围
          </button>
          {draft.mode !== "brazilian_funk" && <>
          <Check
            checked={draft.useStems}
            onChange={(useStems) => edit({ useStems, gap: false, gain: false })}
          >
            使用已有人声与伴奏分轨重组
          </Check>
          {draft.useStems && (
            <>
              <div className="remix-grid">
                <AssetSelect
                  label="已分离人声固定版本"
                  assets={assets}
                  value={draft.vocal}
                  onChange={(vocal) => edit({ vocal })}
                />
                <AssetSelect
                  label="已分离伴奏固定版本"
                  assets={assets}
                  value={draft.accompaniment}
                  onChange={(accompaniment) => edit({ accompaniment })}
                />
              </div>
              <p className="hint">
                原混音只作为来源引用；播放人声与伴奏两轨。降低伴奏会影响其中全部内容，包含原鼓。
              </p>
            </>
          )}
          {!draft.useStems && (
            <p className="hint">
              保留完整原混音，其中原鼓仍存在；新增循环作为节奏层，不声称单独去除原鼓。
            </p>
          )}
          </>}
          <Check checked={draft.rights} onChange={(rights) => edit({ rights })}>
            我已核对并有权使用所选来源、声部与打击乐素材
          </Check>
        </fieldset>
      </details>
      {draft.mode !== "brazilian_funk" && <ProductionControls mode={draft.mode} draft={draft.production}
        sourceStart={draft.start} sourceEnd={draft.end} duration={draft.end - draft.start} section={draft.section}
        protectedRanges={draft.protected} hasStems={draft.useStems && !!draft.vocal && !!draft.accompaniment}
        disabled={pending || running} onChange={patch => edit({ production: { ...draft.production, ...patch } })}
        onListenPhrase={() => void action(async () => {
          if (!sourceAsset || !Number.isFinite(draft.production.phraseStart) || !Number.isFinite(draft.production.phraseEnd) ||
            draft.production.phraseStart < draft.start || draft.production.phraseEnd <= draft.production.phraseStart ||
            draft.production.phraseEnd > draft.end)
            throw new Error("请先在当前来源范围内填写有效原句边界。");
          await controller.previewAsset(sourceAsset, draft.production.phraseStart, draft.production.phraseEnd);
        })} />}
      {draft.mode === "brazilian_funk" && (
        <details className="remix-step" open>
          <summary>Funk 声部、鼓点、低音与短句</summary>
          <div className="remix-funk-settings" ref={funkControlsRoot}>
            {stemDiscovery.status === "loading" && <p role="status">正在查找可复用歌曲声部…</p>}
            {stemDiscovery.error && <p role="alert" className="remix-error">{stemDiscovery.error}</p>}
            {stemDiscovery.status === "ready" && !fourJobs.length &&
              <p className="hint">未找到可复用的完整声部；可检查导入结果或重新分离。</p>}
            {!!draft.funk.jobId && !selectedFourJob && !!fourJobs.length &&
              <p className="hint">请为当前歌曲重新选择一组声部。</p>}
            <FunkControls oneShotAssets={oneShotAssets} fourJobs={fourJobs}
              draft={{ ...draft.funk, jobId: selectedFourJob?.job_id ?? "" }}
              sourceStart={draft.start} sourceEnd={draft.end} disabled={pending || running}
              separating={!!session.separationJob && !terminal.has(session.separationJob.status)}
              onSeparate={() => void action(separateFour)}
              onChange={(patch) => {
                if (Object.hasOwn(patch, "jobId")) stemDiscovery.select(patch.jobId ?? "");
                edit({ funk: { ...draft.funk, ...patch },
                  ...(["kick", "snare", "hat", "tom"].some((key) => Object.hasOwn(patch, key)) ? { rights: false } : {}) });
              }} />
            {hookConflicts && <p className="remix-warning">
              当前短句与已有人声保护范围重叠。请选择保护区以外的短句；切换方式不会缩小或删除保护范围。
            </p>}
            <p className="hint">短句需为 0.08–2 秒，原片段和新的落点都不能进入保护区。若全段受保护，请先明确调整保护标记或另选歌曲范围。</p>
            <button type="button" disabled={pending || running}
              onClick={() => void action(async () => {
                update(current => ({ plansStale: true, intentRevision: (current.intentRevision ?? 0) + 1,
                  generationOperation: undefined }));
                stemDiscovery.refresh();
                await loadAssets();
              })}>
              刷新素材与可复用声部
            </button>
            <JobCard controller={controller} job={session.separationJob} showIdentity={false}
              onUpdate={(job) => update({ separationJob: job })} />
          </div>
        </details>
      )}
      <details className="remix-step">
        <summary>2. 分析校正、节奏与允许改动</summary>
        <fieldset disabled={pending || running}>
          <label className="remix-field">
            <span>节奏来源</span>
            <select
              aria-label="改编节奏来源"
              value={draft.rhythmSource}
              onChange={(event) =>
                edit({
                  rhythmSource: event.target.value as "manual" | "correction",
                  rhythmConfirmed: false,
                  analysisId: "",
                  correctionId: "",
                })
              }
            >
              <option value="manual">手动设置</option>
              <option value="correction">来源素材已保存的分析校正</option>
            </select>
          </label>
          {draft.rhythmSource === "correction" && (
            <>
              <label className="remix-field">
                <span>固定分析</span>
                <select
                  aria-label="改编固定分析"
                  value={draft.analysisId}
                  onChange={(event) =>
                    edit({
                      analysisId: event.target.value,
                      correctionId: "",
                      rhythmConfirmed: false,
                    })
                  }
                >
                  <option value="">选择当前来源的分析</option>
                  {analyses.map((item) => (
                    <option key={item.analysis_id} value={item.analysis_id}>
                      {item.analysis_id} · 算法估计 {item.tempo.bpm ?? "未知"}{" "}
                      BPM
                    </option>
                  ))}
                </select>
              </label>
              {selectedAnalysis && (
                <>
                  <p className="hint">
                    算法估计 {selectedAnalysis.tempo.bpm ?? "未知"} BPM ·
                    confidence {selectedAnalysis.tempo.confidence ?? "未知"}。
                    {selectedAnalysis.tempo.ambiguity ?? "没有提供节奏歧义说明"}
                    。人工校正与原始估计分别保留。
                  </p>
                  <label className="remix-field">
                    <span>已保存节奏校正</span>
                    <select
                      aria-label="改编节奏校正"
                      value={draft.correctionId}
                      onChange={(event) => {
                        const correction = selectedAnalysis.corrections.find(
                          (item) => item.correction_id === event.target.value,
                        );
                        const beat = correction?.beat_times.find(
                          (time) =>
                            time >= selectedAnalysis.range.root_start_sec,
                        );
                        edit({
                          correctionId: event.target.value,
                          bpm: correction?.bpm ?? NaN,
                          firstBeat:
                            beat === undefined
                              ? NaN
                              : selectedAnalysis.range.asset_start_sec +
                                beat -
                                selectedAnalysis.range.root_start_sec,
                          rhythmConfirmed: false,
                        });
                      }}
                    >
                      <option value="">选择有 BPM 与拍点的固定记录</option>
                      {selectedAnalysis.corrections
                        .filter(
                          (item) =>
                            (item.kind === undefined ||
                              item.kind === "manual") &&
                            item.bpm !== null &&
                            item.beat_times.length,
                        )
                        .map((item) => (
                          <option
                            key={item.correction_id}
                            value={item.correction_id}
                          >
                            {item.bpm} BPM · {item.beat_times.length} 拍点 ·{" "}
                            {item.correction_id}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              {analysisError && <p className="remix-error">{analysisError}</p>}
              <p className="hint">
                采用此固定校正的 BPM
                与首拍。若需改变数值，请先回素材分析面板保存新校正；候选确认不代表人耳评价。
              </p>
            </>
          )}
          <div className="remix-grid">
            <SecondsField
              label="人工 BPM"
              value={draft.bpm}
              min={20}
              max={300}
              onChange={(bpm) =>
                edit({
                  bpm,
                  rhythmConfirmed: false,
                  rhythmSource: "manual",
                  analysisId: "",
                  correctionId: "",
                })
              }
            />
            <SecondsField
              label="第一拍锚点 / 源秒"
              value={draft.firstBeat}
              onChange={(firstBeat) =>
                edit({
                  firstBeat,
                  rhythmConfirmed: false,
                  rhythmSource: "manual",
                  analysisId: "",
                  correctionId: "",
                })
              }
            />
            <SecondsField
              label="第二段开始 / 工程秒"
              value={draft.section}
              onChange={(section) => edit({ section })}
            />
          </div>
          <Check
            checked={draft.rhythmConfirmed}
            onChange={(rhythmConfirmed) => edit({ rhythmConfirmed })}
          >
            我已核对所选 BPM 与第一拍锚点（不是自动听感结论）
          </Check>
          <Check
            checked={draft.fourFour}
            onChange={(fourFour) => edit({ fourFour })}
          >
            此方案按人工确认的 4/4 编排
          </Check>
          <Check checked={draft.stable} onChange={(stable) => edit({ stable })}>
            所选片段速度近似恒定
          </Check>
          {draft.mode !== "brazilian_funk" && <>
          <AssetSelect
            label="获准鼓循环固定版本"
            assets={assets}
            value={draft.drum}
            onChange={(drum) => {
              const asset = assets.find((item) => item.revision_id === drum);
              const generated =
                asset?.bpm_source === "生成参数" &&
                asset.sources.some(
                  (source) => source.type === "local-synthesis",
                ) &&
                asset.tags.includes("循环");
              const bpm = generated ? (asset.bpm ?? 120) : 120;
              edit({
                drum,
                drumBpm: bpm,
                beats: 8,
                loopStart: 0,
                loopEnd: (8 * 60) / bpm,
                drumFirstBeat: 0,
                drumSource: generated ? "generator" : "manual",
                drumTempo: false,
                drumConfirmed: false,
                rights: false,
              });
            }}
          />
          {drumAsset && (
            <p className="hint">
              素材 BPM 来源：{drumAsset.bpm_source ?? "未登记"}
              。基础合成循环可预填生成参数；仍须确认有效范围与首拍。
            </p>
          )}
          <div className="remix-grid">
            <SecondsField
              label="鼓原始 BPM"
              value={draft.drumBpm}
              min={20}
              max={300}
              onChange={(drumBpm) => edit({ drumBpm, drumConfirmed: false })}
            />
            <SecondsField
              label="鼓首拍 / 素材秒"
              value={draft.drumFirstBeat}
              onChange={(drumFirstBeat) =>
                edit({ drumFirstBeat, drumConfirmed: false })
              }
            />
            <SecondsField
              label="有效循环开始 / 素材秒"
              value={draft.loopStart}
              onChange={(loopStart) =>
                edit({ loopStart, drumConfirmed: false })
              }
            />
            <SecondsField
              label="有效循环结束 / 素材秒"
              value={draft.loopEnd}
              onChange={(loopEnd) => edit({ loopEnd, drumConfirmed: false })}
            />
            <SecondsField
              label="循环拍数"
              value={draft.beats}
              min={1}
              max={64}
              step={1}
              onChange={(beats) => edit({ beats, drumConfirmed: false })}
            />
            <label className="remix-field">
              <span>鼓元数据来源</span>
              <select
                aria-label="鼓元数据来源"
                value={draft.drumSource}
                onChange={(event) =>
                  edit({
                    drumSource: event.target.value as Draft["drumSource"],
                    drumConfirmed: false,
                  })
                }
              >
                <option value="manual">人工标注</option>
                <option value="generator">原始生成参数</option>
              </select>
            </label>
          </div>
          <Check
            checked={draft.drumTempo}
            onChange={(drumTempo) => edit({ drumTempo, drumConfirmed: false })}
          >
            允许仅对鼓素材生成变速音频（比值限 0.85–1.18）
          </Check>
          <Check
            checked={draft.drumConfirmed}
            onChange={(drumConfirmed) => edit({ drumConfirmed })}
          >
            我已确认该素材为打击乐，及 BPM、首拍、循环范围、拍数与来源
          </Check>
          <Check
            checked={draft.gap}
            disabled={!draft.useStems}
            onChange={(gap) => edit({ gap })}
          >
            允许伴奏短停顿（人声不动）
          </Check>
          <Check
            checked={draft.gain}
            disabled={!draft.useStems}
            onChange={(gain) => edit({ gain })}
          >
            允许后续指定范围内调整伴奏增益（人声不动）
          </Check>
          </>}
        </fieldset>
      </details>
      <details className="remix-step">
        <summary>3. 目标时长、结尾与小样范围</summary>
        <fieldset disabled={pending || running}>
          <label className="remix-field">
            <span>作品标题</span>
            <input
              aria-label="改编作品标题"
              maxLength={200}
              value={draft.title}
              onChange={(event) => edit({ title: event.target.value })}
            />
          </label>
          <div className="remix-grid">
            <SecondsField
              label="目标最短 / 秒"
              value={draft.min}
              min={8}
              max={draft.mode === "brazilian_funk" ? 30 : 60}
              onChange={(min) => edit({ min })}
            />
            <SecondsField
              label="目标最长 / 秒"
              value={draft.max}
              min={8}
              max={draft.mode === "brazilian_funk" ? 30 : 60}
              onChange={(max) => edit({ max })}
            />
            <label className="remix-field">
              <span>结尾策略</span>
              <select
                aria-label="结尾策略"
                value={draft.ending}
                onChange={(event) =>
                  edit({ ending: event.target.value as Draft["ending"] })
                }
              >
                <option value="preserve">完整保留收尾</option>
                <option value="fade">明确淡出（须避开保护人声）</option>
              </select>
            </label>
            {draft.ending === "fade" && (
              <SecondsField
                label="淡出 / 秒"
                value={draft.fade}
                max={2}
                onChange={(fade) => edit({ fade })}
              />
            )}
            <SecondsField
              label="小样开始 / 工程秒"
              value={draft.previewStart}
              onChange={(previewStart) => edit({ previewStart })}
            />
            <SecondsField
              label="小样结束 / 工程秒"
              value={draft.previewEnd}
              onChange={(previewEnd) => edit({ previewEnd })}
            />
            <SecondsField
              label="混音总线增益"
              value={draft.busGain}
              min={0.05}
              max={1}
              onChange={(busGain) => edit({ busGain })}
            />
          </div>
          <p className="hint">
            目标默认 20–30 秒；源选区与目标冲突时需调整范围。A/B
            使用同一工程范围，最多 12 秒，不会为凑时长截断保护区。
          </p>
        </fieldset>
      </details>
      <div className="remix-actions">
        <button
          className="primary"
          disabled={pending || running || !permitted}
          onClick={() => {
            if (validateFunkControls()) void action(generate);
          }}
        >
          生成并检查 A/B 方案
        </button>
        <button
          disabled={pending || !controller.desktop}
          onClick={() =>
            void action(() => controller.nativeAction("approve-export"))
          }
        >
          选择并批准导出目录
        </button>
        <button
          disabled={pending || running || !canExecutePlans}
          onClick={() => void action(renderPreviews)}
        >
          渲染 A/B 固定小样
        </button>
      </div>
      <p className="hint">
        A/B 小样保存目录：
        {controller.state.desktopStatus?.exports[0] ?? "尚未批准目录"}
      </p>
      {error && (
        <p className="remix-error" role="alert">
          {error}
        </p>
      )}
      {session.plansStale && !!session.plans.length && (
        <p className="remix-warning">
          制作输入已修改。旧方案与已完成小样仍保留；执行新的改编前请重新生成并检查方案。
        </p>
      )}
      {sourceChanged && !candidates.length && (
        <p className="remix-warning">
          工程 generation
          已变化。旧方案仍保留；执行时会再次检查版本，发生冲突需重新生成方案。
        </p>
      )}
      <div className="remix-plans">
        {session.plans.map((plan) => (
          <article key={plan.plan_id}>
            <div className="remix-heading">
              <h4>方案 {plan.variant}</h4>
              <span className="mono">
                {plan.duration_sec.toFixed(2)} 秒 · {plan.schema_version === 2 ? "Brazilian Funk"
                  : `${plan.template_id === "emotion" ? "情绪混音" : plan.template_id === "meme" ? "梗音重编" : "熟歌轻量重编"} v${plan.template_version}`}
              </span>
            </div>
            <p>
              {plan.sections
                .map(
                  (section) =>
                    `${section.label} ${section.start_sec.toFixed(2)}–${section.end_sec.toFixed(2)} 秒`,
                )
                .join(" → ")}
            </p>
            {plan.schema_version === 1 && plan.request.production &&
              <ProductionSummary production={plan.request.production} history={plan.edit_history} variant={plan.variant} />}
            <ul>
              {plan.tracks.map((track) => (
                <li key={track.id}>
                  {track.name}：
                  {track.clips
                    .map(
                      (clip) =>
                        `${clip.start_sec.toFixed(2)}–${(clip.start_sec + clip.duration_sec).toFixed(2)} 秒`,
                    )
                    .join("、")}
                </li>
              ))}
            </ul>
            <p
              className={
                session.validations[plan.plan_id]?.valid
                  ? "hint"
                  : "remix-warning"
              }
            >
              {session.validations[plan.plan_id]
                ? session.validations[plan.plan_id].valid
                  ? "方案检查通过"
                  : "方案存在冲突，不能执行"
                : "尚未完成方案检查"}
            </p>
            {[
              ...plan.warnings,
              ...(session.validations[plan.plan_id]?.warnings ?? []),
            ].map((warning, i) => (
              <p className="remix-warning" key={i}>
                {warning}
              </p>
            ))}
            <details>
              <summary>查看实际编辑变化与固定输入</summary>
              <pre>
                {JSON.stringify(
                  {
                    changes: session.validations[plan.plan_id]?.changes,
                    inputs: plan.inputs,
                    derived: plan.derived,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>
            <button
              disabled={
                pending ||
                running ||
                session.plansStale ||
                !session.validations[plan.plan_id]?.valid
              }
              onClick={() => void action(() => apply(plan))}
            >
              只采用方案 {plan.variant} 为候选分支
            </button>
          </article>
        ))}
      </div>
      <ProductionJobs controller={controller} projectId={project.id} scope="remix" selection={previewSelection}
        refreshToken={previewRefresh} onSelect={choosePreviewJob} onList={setPreviewTasks}
        onRefresh={() => setPreviewRefresh(value => value + 1)} detailError={previewDetailError} />
      <JobCard
        key={`${session.previewJob?.job_id ?? "none"}:${previewSelection.epoch}`}
        controller={controller}
        job={session.previewJob}
        onUpdate={updateJob}
        onRetry={(job, oldId) => submittedPreviewJob(job, previewSelection.epoch, oldId)}
      />
      {!!candidates.length && (
        <div className="remix-candidates">
          <p className="mono">所选任务 {session.previewJob?.job_id} 的候选成果 · 固定版本 {session.previewJob?.revision_id ?? "未知"}</p>
          {candidates.map((candidate) => (
            <article key={candidate.branch_id}>
              <h4>
                {candidate.preview ? "小样" : "候选"} {candidate.variant} ·{" "}
                {candidate.preview ? "已渲染固定版本" : "已保存可编辑分支"}
              </h4>
              <p className="mono">固定版本 {candidate.revision_id}</p>
              {candidate.preview && (
                <>
                  <p className="mono">{candidate.preview.path}</p>
                  <small className="mono">
                    SHA256 {candidate.preview.hash}
                  </small>
                </>
              )}
              <div className="remix-actions">
                {candidate.preview && (
                  <button
                    disabled={pending || !candidate.preview.asset_revision_id}
                    onClick={() => void action(() => listen(candidate))}
                  >
                    试听 {candidate.variant}
                  </button>
                )}
                {candidate.preview && (
                  <button
                    disabled={pending}
                    onClick={() => controller.stopPreview()}
                  >
                    停止试听
                  </button>
                )}
                <button
                  className={
                    project.activeBranchId === candidate.branch_id
                      ? "active"
                      : ""
                  }
                  disabled={pending}
                  onClick={() => void action(() => selectCandidate(candidate))}
                >
                  {project.activeBranchId === candidate.branch_id
                    ? `正在编辑 ${candidate.variant}`
                    : `选择 ${candidate.variant} 并编辑`}
                </button>
              </div>
              {candidate.preview && !candidate.preview.asset_revision_id && (
                <p className="remix-warning">
                  服务未返回托管试听资源，可按上述位置查看文件。
                </p>
              )}
            </article>
          ))}
        </div>
      )}
      {currentPlan && (
        <details className="remix-step" open>
          <summary>4. 当前候选局部修改 · {activeBranch(project).name}</summary>
          <p className="hint">
            修改针对当前真实候选；固定版本与差异保留。已有 A/B
            小样仍代表修改前版本；每次局改会保存新快照并生成新的固定试听声音。
          </p>
          {currentPlan.schema_version === 1 && !currentProduction && <>
          <div className="remix-grid">
            <SecondsField
              label="第二段鼓延后 / 拍"
              value={delayBeats}
              min={1}
              max={8}
              step={1}
              onChange={setDelayBeats}
            />
            <button
              disabled={pending || running}
              onClick={() =>
                void action(() =>
                  revise({
                    kind: "delay_drums",
                    section_id: "second",
                    beats: delayBeats,
                  }),
                )
              }
            >
              仅延后第二段鼓
            </button>
          </div>
          <div className="remix-grid">
            <SecondsField
              label="伴奏调整开始 / 工程秒"
              value={gainStart}
              onChange={setGainStart}
            />
            <SecondsField
              label="伴奏调整结束 / 工程秒"
              value={gainEnd}
              onChange={setGainEnd}
            />
            <SecondsField
              label="伴奏变化 / dB"
              value={gainDb}
              min={-24}
              max={6}
              onChange={setGainDb}
            />
            <button
              disabled={
                pending ||
                running ||
                !currentPlan.request.permissions.accompaniment_gain ||
                !currentPlan.request.accompaniment_revision_id
              }
              onClick={() =>
                void action(() =>
                  revise({
                    kind: "gain_range",
                    role: "accompaniment",
                    start_sec: gainStart,
                    end_sec: gainEnd,
                    delta_db: gainDb,
                  }),
                )
              }
            >
              仅调整此范围伴奏
            </button>
          </div>
          {currentPlan.schema_version === 1 && !currentPlan.request.permissions.accompaniment_gain && (
            <p className="hint">当前方案未授权伴奏局部增益。</p>
          )}
          </>}
          {currentPlan.schema_version === 1 && currentProduction && <>
            <ProductionSummary production={currentProduction} history={currentPlan.edit_history} variant={currentPlan.variant} />
            <ProductionLocalControls key={currentPlan.plan_id} template={currentProduction.template}
              history={currentPlan.edit_history ?? []} duration={currentPlan.duration_sec}
              section={currentPlan.sections.find(section => section.id === "second")?.start_sec ?? draft.section}
              hasAccompaniment={!!currentPlan.request.accompaniment_revision_id}
              effectsAllowed={currentProduction.effects_allowed}
              gainAllowed={currentPlan.request.permissions.accompaniment_gain}
              disabled={pending || running} onRevise={change => void action(() => reviseProduction(change))} />
          </>}
          {currentPlan.schema_version === 2 && (
            <fieldset ref={funkLocalRoot} disabled={pending || running} className="remix-funk-local">
              <p className="hint">只调整指定范围内的鼓点或低音。原候选和旧小样保留，完成后在新候选中比较。</p>
              <div className="remix-grid">
                <SecondsField label="局改开始 / 工程秒" value={gainStart} max={timelineEnd(working(project))} step="any" required onChange={setGainStart} />
                <SecondsField label="局改结束 / 工程秒" value={gainEnd} max={timelineEnd(working(project))} step="any" required onChange={setGainEnd} />
              </div>
              <div className="remix-grid">
                <SecondsField label="第二段鼓延后 / 拍" value={delayBeats} min={0.01} max={8} step="any" required onChange={setDelayBeats} />
                <button type="button" onClick={() => {
                  const section = currentPlan.sections.find(section => section.id === "second") ?? currentPlan.sections[1];
                  if (!section) { controller.report(new Error("当前方案缺少第二段，请先保存明确的段落方案。")); return; }
                  if (validateFunkLocalControls()) void action(() => reviseFunk({
                    kind: "percussion_delay", start_sec: section.start_sec, end_sec: section.end_sec, value: delayBeats,
                  }));
                }}>仅让第二段鼓延后</button>
              </div>
              <p className="hint">鼓延后按当前方案拍速移动第二段鼓声，开头补静音，超出该段末尾的鼓声截去；其他声部不动。非静音切口可能可听，边界听感需试听。</p>
              <div className="remix-grid">
                <label className="remix-field" htmlFor={`funk-density-${project.id}`}>
                  <span>此范围鼓点疏密</span>
                  <select id={`funk-density-${project.id}`} value={funkDensity} onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === "dense" || value === "sparse") setFunkDensity(value);
                  }}>
                    <option value="sparse">稀疏，留出空间</option>
                    <option value="dense">密集，加强推进</option>
                  </select>
                </label>
                <button type="button" onClick={() => {
                  if (validateFunkLocalControls()) void action(() => reviseFunk({
                    kind: "percussion_density", start_sec: gainStart, end_sec: gainEnd, value: funkDensity,
                  }));
                }}>仅修改此范围鼓点</button>
              </div>
              <div className="remix-grid">
                <SecondsField label="此范围低音音量" value={funkBassGain} min={0} max={2} step="any" required onChange={setFunkBassGain} />
                <button type="button" onClick={() => {
                  if (validateFunkLocalControls()) void action(() => reviseFunk({
                    kind: "bass_gain", start_sec: gainStart, end_sec: gainEnd, value: funkBassGain,
                  }));
                }}>仅修改此范围低音音量</button>
              </div>
              <div className="remix-grid">
                <SecondsField label="此范围底鼓避让" value={funkDuckDepth} min={0} max={1} step="any" required onChange={setFunkDuckDepth} />
                <button type="button" onClick={() => {
                  if (validateFunkLocalControls()) void action(() => reviseFunk({
                    kind: "duck_depth", start_sec: gainStart, end_sec: gainEnd, value: funkDuckDepth,
                  }));
                }}>仅修改此范围底鼓避让</button>
              </div>
            </fieldset>
          )}
          {session.funkRevision && (
            <div className="remix-funk-revision">
              <JobCard controller={controller} job={session.funkRevision.job} showIdentity={false}
                onUpdate={updateFunkJob} onRetry={retryFunkJob} />
              {session.funkRevision.job.status === "completed" && !session.funkRevision.finishing && (
                <button type="button" disabled={pending || running}
                  onClick={() => void action(() => completeFunkRevision(true))}>
                  打开新候选并比较局改前后
                </button>
              )}
              {["failed", "cancelled", "interrupted"].includes(session.funkRevision.job.status) && (
                <p className="remix-warning">本次局改未完成；界面未切换到新的候选。请查看任务说明后再调整。</p>
              )}
            </div>
          )}
          {session.localDiff !== undefined && (
            <details open>
              <summary>本次局部变化</summary>
              <pre>{JSON.stringify(session.localDiff, null, 2)}</pre>
            </details>
          )}
        </details>
      )}
      <details className="remix-step" open={!!session.comparison}>
        <summary>固定版本同窗比较 · 可重新生成</summary>
        <p className="hint">
          两个固定版本使用同一工程范围和同一总增益。旧 A/B
          只代表初始小样；下面的声音用于本次版本比较。
          重启或重新打开工程后，请从已保存快照中选择旧版本，重新生成同窗试听；此入口不表示旧试听已经恢复。
        </p>
        <fieldset disabled={pending || running || !controller.desktop}>
          <label className="remix-field">
            <span>同工程的旧固定快照</span>
            <select
              aria-label="同窗旧固定快照"
              value={comparisonRevisionId}
              onChange={(event) => setComparisonRevisionId(event.target.value)}
            >
              <option value="">选择已保存的固定快照</option>
              {project.revisions
                .filter((revision) => revision.kind === "snapshot")
                .slice()
                .reverse()
                .map((revision) => (
                  <option key={revision.id} value={revision.id}>
                    {revision.name} · {revision.id}
                  </option>
                ))}
            </select>
          </label>
          <div className="remix-grid">
            <SecondsField
              label="同窗开始 / 工程秒"
              value={comparisonStart}
              onChange={setComparisonStart}
            />
            <SecondsField
              label="同窗结束 / 工程秒"
              value={comparisonEnd}
              onChange={setComparisonEnd}
            />
            <SecondsField
              label="同窗总增益"
              value={comparisonGain}
              min={0.05}
              max={1}
              onChange={setComparisonGain}
            />
          </div>
          <button
            disabled={!comparisonRevisionId}
            onClick={() => void action(compareSelectedSnapshot)}
          >
            生成当前与所选版本同窗试听
          </button>
        </fieldset>
        {session.comparison && (
          <div className="remix-comparison" aria-live="polite">
            <p className="remix-fixed">
              同一窗口 {session.comparison.start.toFixed(3)}–
              {session.comparison.end.toFixed(3)} 秒 · 总增益{" "}
              {session.comparison.busGain} · 两个独立固定声音
            </p>
            <div className="remix-comparison-grid">
              {[session.comparison.before, session.comparison.after].map(
                (preview) => (
                  <article key={preview.revisionId}>
                    <h4>{preview.label}</h4>
                    <p className="mono">固定版本 {preview.revisionId}</p>
                    <p>
                      {preview.job
                        ? (statusNames[preview.job.status] ??
                          preview.job.status)
                        : session.comparison!.submitting
                          ? "等待提交"
                          : "未返回任务 ID"}
                    </p>
                    {preview.job && (
                      <small className="mono">
                        任务 {preview.job.job_id}
                        {preview.job.cached ? " · 复用缓存结果" : ""}
                      </small>
                    )}
                    {preview.asset && (
                      <>
                        <p className="mono">
                          声音 SHA256 {preview.asset.blob_hash}
                        </p>
                        <button
                          disabled={pending}
                          onClick={() =>
                            void action(async () => {
                              const asset =
                                await controller.libraryRequest<LibraryAsset>(
                                  "library_get",
                                  { asset_id: preview.asset!.revision_id },
                                );
                              await controller.previewAsset(
                                asset,
                                0,
                                asset.duration_sec,
                              );
                            })
                          }
                        >
                          试听{preview.label}
                        </button>
                      </>
                    )}
                    {preview.job?.status === "succeeded" && !preview.asset && (
                      <p className="remix-warning">
                        任务已完成但未返回托管声音，不能确认可试听。
                      </p>
                    )}
                    {preview.job?.error && (
                      <p className="remix-error">{preview.job.error.message}</p>
                    )}
                    {!!preview.job?.result?.render_binding && (
                      <details>
                        <summary>查看固定渲染绑定</summary>
                        <pre>
                          {JSON.stringify(
                            preview.job.result.render_binding,
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    )}
                  </article>
                ),
              )}
            </div>
            <button disabled={pending} onClick={() => controller.stopPreview()}>
              停止同窗试听
            </button>
          </div>
        )}
      </details>
      <details className="remix-step">
        <summary>固定声音的人工听感评价</summary>
        <p className="hint">
          技术检查、Agent
          检查和人工听感分别记录。人工记录保存评价人的声明；未保存人工评价的声音为
          NOT_RUN，改编后新声音不会继承旧评价。
        </p>
        <label className="remix-field">
          <span>本次听感评价对象</span>
          <select
            aria-label="听感评价对象"
            value={reviewScope}
            onChange={(event) =>
              setReviewScope(event.target.value as "initial" | "same-window")
            }
          >
            <option value="initial">初始固定 A/B</option>
            <option value="same-window">本次固定同窗比较</option>
          </select>
        </label>
        <p className="mono">
          本次绑定：
          {reviewItems
            .map(
              (item) =>
                `${item.label} · ${item.revision_id} · ${item.preview_hash}`,
            )
            .join("；")}
        </p>
        <Check
          checked={reviewHeard}
          onChange={setReviewHeard}
          disabled={pending || !reviewItems.length}
        >
          我本人已听过上述所有固定声音，并愿意保存以下评价
        </Check>
        <label className="remix-field">
          <span>评价人</span>
          <input
            aria-label="听感评价人"
            value={reviewAuthor}
            maxLength={100}
            onChange={(event) => setReviewAuthor(event.target.value)}
          />
        </label>
        <label className="remix-field">
          <span>听感说明</span>
          <textarea
            aria-label="听感说明"
            value={reviewNote}
            maxLength={5000}
            onChange={(event) => setReviewNote(event.target.value)}
          />
        </label>
        <div className="remix-grid">
          <SecondsField
            label="原曲辨识度 / 1–5"
            value={reviewRecognizability}
            min={1}
            max={5}
            step={1}
            onChange={setReviewRecognizability}
          />
          <SecondsField
            label="声音干净 / 1–5"
            value={reviewArtifacts}
            min={1}
            max={5}
            step={1}
            onChange={setReviewArtifacts}
          />
          <SecondsField
            label="节奏自然 / 1–5"
            value={reviewRhythm}
            min={1}
            max={5}
            step={1}
            onChange={setReviewRhythm}
          />
          <SecondsField
            label="段落过渡 / 1–5"
            value={reviewTransition}
            min={1}
            max={5}
            step={1}
            onChange={setReviewTransition}
          />
        </div>
        <label className="remix-field">
          <span>偏好</span>
          <select
            aria-label="试听版本偏好"
            value={reviewPreference}
            onChange={(event) => setReviewPreference(event.target.value)}
          >
            <option value="无偏好">无偏好</option>
            {reviewItems.map((item) => (
              <option value={item.label} key={item.label}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={
            pending ||
            !reviewHeard ||
            !reviewAuthor.trim() ||
            !reviewItems.length ||
            ![
              reviewRecognizability,
              reviewArtifacts,
              reviewRhythm,
              reviewTransition,
            ].every(
              (value) => Number.isInteger(value) && value >= 1 && value <= 5,
            )
          }
          onClick={() => void action(saveHumanReview)}
        >
          追加固定版本听感记录
        </button>
        {reviewError && (
          <p className="remix-error">记录读取失败：{reviewError}</p>
        )}
        {reviews.map((review) => (
          <article className="remix-review" key={review.id}>
            <p>
              {review.author} · {review.created_at} · {review.preference} ·{" "}
              {review.human_status === "DECLARED_HEARD"
                ? "本人声明已听"
                : "导入记录，未重新听感核验"}
            </p>
            <p>{review.note}</p>
            <p>
              原曲辨识度 {review.ratings.recognizability}/5 · 声音干净{" "}
              {review.ratings.artifacts}/5 · 节奏自然 {review.ratings.rhythm}/5
              · 过渡 {review.ratings.transition}/5
            </p>
            <small className="mono">
              {review.items
                .map(
                  (item) =>
                    `${item.label} · ${item.revision_id} · ${item.preview_hash}`,
                )
                .join("；")}
            </small>
          </article>
        ))}
      </details>
      <details className="remix-step">
        <summary>5. 固定版本视频与成果包</summary>
        <p className="hint">
          先在视频预览中编辑标题、手动字幕和背景，再保存视频固定版本。WAV、MP4
          与工程包使用同一快照。
        </p>
        <FrozenVideoExport
          controller={controller}
          project={project}
          previewJobId={
            session.previewJob?.kind === "remix_preview" &&
            session.previewJob?.status === "completed"
              ? session.previewJob.job_id
              : undefined
          }
        />
      </details>
    </section>
  );
}

export function FrozenVideoExport({
  project,
  controller,
  previewJobId,
}: {
  project: Project;
  controller: WorkbenchController;
  previewJobId?: string;
}) {
  const composition = working(project);
  const [session, update] = useSession<VideoSession>(
    videoSessions,
    controller,
    project.id,
    () => ({
      width: composition.video.render?.width ?? 1080,
      start: composition.video.render?.start_sec ?? 0,
      end: composition.video.render?.end_sec ?? Math.min(
        60,
        timelineEnd(composition) || composition.brief.targetSec,
      ),
      busGain:
        composition.masterGain ??
        composition.remixPlan?.request.bus_gain ??
        0.7,
      name: "我的作品",
      directory: controller.state.desktopStatus?.exports.at(-1) ?? "",
    }),
  );
  const { pending, error, action } = useAction(controller);
  const selection = session.selection ?? initialJobSelection;
  const [taskList, setTaskList] = useState<ProductionListState>({ ready: false, active: 0, latestSequence: 0 });
  const [taskRefresh, setTaskRefresh] = useState(0);
  const chooseJob = (next: JobSelection, expected?: JobSelection) => update(current => {
    if (expected && !sameJobSelection(current.selection ?? initialJobSelection, expected)) return null;
    return { selection: next, job: current.job?.job_id === next.job_id ? current.job : undefined };
  });
  const updateJob = (job: ProductionJob, epoch = selection.epoch) => update(current =>
    acceptsProductionDetail(current.selection ?? initialJobSelection, epoch, job, project.id, "video", current.job) ? { job } : null);
  const submittedJob = (job: ProductionJob, epoch: number, replacesJobId?: string) => {
    if (job.project_id !== project.id || !belongsToProductionScope(job.kind, "video"))
      throw new Error("服务返回其他工程或类型的任务，未切换选择");
    setTaskList(current => ({ ...current, ready: false }));
    setTaskRefresh(value => value + 1);
    update(current => {
      const before = current.selection ?? initialJobSelection;
      if (before.epoch !== epoch || (replacesJobId && (!current.job || !acceptsJobRetry(current.job, job, replacesJobId)))) return null;
      return { selection: selectSubmittedJob(before, job.job_id), job };
    });
  };
  const detailError = useProductionJobDetail(controller, project.id, "video", selection, session.job, updateJob, taskRefresh);
  useJobPolling(controller, session.job, updateJob);
  const running = !taskList.ready || taskList.active > 0 || (!!session.job && !terminal.has(session.job.status));
  const directories = controller.state.desktopStatus?.exports ?? [];
  const directory = directories.includes(session.directory)
    ? session.directory
    : (directories.at(-1) ?? "");
  async function freezeVideo() {
    if (
      !controller.desktop ||
      !Number.isFinite(session.start) ||
      !Number.isFinite(session.end) ||
      session.start < 0 ||
      session.end <= session.start ||
      session.end > 600 ||
      !Number.isFinite(session.busGain) ||
      session.busGain < 0.05 ||
      session.busGain > 1
    )
      throw new Error("请检查视频范围与混音总线增益。");
    const before = await snapshot(
      controller,
      project.id,
      "视频设置前 · 固定来源",
    );
    const height = session.width === 720 ? 1280 : 1920;
    await controller.libraryRequest("video_plan", {
      project_id: project.id,
      branch_id: before.project.activeBranchId,
      base_revision_id: before.revisionId,
      expected_generation: before.project.version,
      operation_id: uid(),
      video: {
        ...working(before.project).video,
        render: {
          width: session.width,
          height,
          fps: 30,
          start_sec: session.start,
          end_sec: session.end,
          bus_gain: session.busGain,
        },
      },
    });
    await controller.open(project.id);
    if (
      controller.state.project?.activeBranchId !== before.project.activeBranchId
    )
      throw new Error("视频设置时分支已切换，未冻结导出版本。");
    const fixed = await snapshot(
      controller,
      project.id,
      "视频与成果 · 固定版本",
    );
    update({
      frozen: {
        revisionId: fixed.revisionId,
        branchName: activeBranch(fixed.project).name,
        title: working(fixed.project).video.title,
        width: session.width,
        height,
        start: session.start,
        end: session.end,
      },
    });
  }
  async function render(production: boolean) {
    const selectionEpoch = selection.epoch;
    if (!session.frozen) throw new Error("请先保存视频固定版本。");
    const name = safeName(session.name);
    checkExportDirectory(directory, directories);
    const job = await controller.libraryRequest<ProductionJob>(
      production ? "production_export" : "video_render",
      {
        project_id: project.id,
        revision_id: session.frozen.revisionId,
        operation_id: uid(),
        output_directory: directory,
        ...(production
          ? {
              output_prefix: name,
              ...(previewJobId ? { preview_job_id: previewJobId } : {}),
            }
          : { output_name: `${name}.mp4` }),
      },
    );
    submittedJob(job, selectionEpoch);
  }
  return (
    <div className="remix-video-export" data-testid="video-export-panel">
      <fieldset disabled={pending || running || !controller.desktop}>
        <div className="remix-grid">
          <label className="remix-field">
            <span>真实 MP4 尺寸 / 30 fps</span>
            <select
              aria-label="视频导出尺寸"
              value={session.width}
              onChange={(event) =>
                update({ width: Number(event.target.value) as 720 | 1080 })
              }
            >
              <option value={720}>720×1280 · 预览档</option>
              <option value={1080}>1080×1920 · 主规格</option>
            </select>
          </label>
          <SecondsField
            label="视频开始 / 工程秒"
            value={session.start}
            onChange={(start) => update({ start })}
          />
          <SecondsField
            label="视频结束 / 工程秒"
            value={session.end}
            onChange={(end) => update({ end })}
          />
          <SecondsField
            label="固定工程总增益 · 试听与导出共用"
            value={session.busGain}
            min={0.05}
            max={1}
            onChange={(busGain) => update({ busGain })}
          />
        </div>
        <button onClick={() => void action(freezeVideo)}>
          保存视频设置与固定快照
        </button>
        <label className="remix-field">
          <span>成果名称</span>
          <input
            aria-label="视频成果名称"
            value={session.name}
            maxLength={80}
            onChange={(event) => update({ name: event.target.value })}
          />
        </label>
        <label className="remix-field">
          <span>已批准导出目录</span>
          <select
            aria-label="已批准导出目录"
            value={directory}
            onChange={(event) => update({ directory: event.target.value })}
          >
            <option value="">先选择目录</option>
            {directories.map((path) => (
              <option value={path} key={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() =>
            void action(() => controller.nativeAction("approve-export"))
          }
        >
          选择并批准导出目录
        </button>
      </fieldset>
      {session.frozen && (
        <p className="remix-fixed">
          固定版本 {session.frozen.revisionId}
          <br />
          {session.frozen.branchName} · {session.frozen.title} ·{" "}
          {session.frozen.width}×{session.frozen.height} / 30 fps ·{" "}
          {session.frozen.start.toFixed(2)}–{session.frozen.end.toFixed(2)} 秒
        </p>
      )}
      <div className="remix-actions">
        <button
          disabled={
            pending ||
            running ||
            !controller.desktop ||
            !session.frozen ||
            !directory
          }
          onClick={() => void action(() => render(false))}
        >
          编码 {session.frozen?.width ?? session.width}×
          {session.frozen?.height ?? (session.width === 720 ? 1280 : 1920)} MP4
        </button>
        <button
          className="primary"
          disabled={
            pending ||
            running ||
            !controller.desktop ||
            !session.frozen ||
            !directory
          }
          onClick={() => void action(() => render(true))}
        >
          导出同版本 WAV、MP4 与完整工程包
        </button>
      </div>
      <p className="hint">
        后续修改不会进入已固定版本；需再次保存快照。视频工作区可选择工程展示、梗图字幕或原版/改编对比。人工听感与目标播放器检查仍需单独完成。
      </p>
      {error && (
        <p className="remix-error" role="alert">
          {error}
        </p>
      )}
      <ProductionJobs controller={controller} projectId={project.id} scope="video" selection={selection}
        refreshToken={taskRefresh} onSelect={chooseJob} onList={setTaskList}
        onRefresh={() => setTaskRefresh(value => value + 1)} detailError={detailError} />
      <JobCard key={`${session.job?.job_id ?? "none"}:${selection.epoch}`} controller={controller}
        job={session.job} onUpdate={updateJob}
        onRetry={(job, oldId) => submittedJob(job, selection.epoch, oldId)} />
    </div>
  );
}
