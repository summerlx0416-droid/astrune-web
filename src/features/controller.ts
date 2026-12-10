import { videoAudioProject } from "../video/plan";
import {
  CommandService,
  type CommandMap,
  type CommandName,
  type Envelope,
} from "../domain/commands";
import {
  clone,
  LIMITS,
  timelineEnd,
  uid,
  working,
  type Asset,
  type Project,
  type Source,
  type Template,
} from "../domain/model";
import { assert, WorkbenchError } from "../domain/errors";
import { validateProject } from "../domain/validation";
import {canonicalJson} from '../score/arrangement-common';
import {sha256Utf8} from '../domain/command-digest';
import { AudioEngine, computePeaks } from "../audio/engine";
import { createDemoAudio } from "../audio/demo";
import { IndexedDbStore } from "../storage/indexeddb";
import { exportPackage, importPackage, sha256 } from "../storage/package";
import { verifyMidiProjectSources } from "../score/midi-verification";
import { verifyTranscriptionProjectArtifacts } from "../score/transcription-artifact";
import { NOTE_REFERENCE_MANIFEST_MIME, probeAnyNoteReferenceManifest as probeNoteReferenceManifest, verifyNoteReferenceRetentionProjectBlobs, type NoteReferenceRetention } from "../score/reference-retention";
import {BOUNDED_REFERENCE_RENDER_POLICY,BOUNDED_REFERENCE_EXPORT_FORMAT,BOUNDED_REFERENCE_RETENTION_FORMAT} from '../score/bounded-reference-identity';
import {hasBoundedReferenceManifest} from '../score/bounded-reference-features';
import { noteReferenceCanonical, noteReferenceRevisionIdentity } from "../score/reference-identity";
import { sourceFrameAt } from "../audio/coordinates";
import { serializeMusicXml, type MusicXmlOptions } from "../score/musicxml";
import {parseJianpuOptions,renderJianpu} from '../score/jianpu';
import type {JianpuOptions} from '../score/guzheng-types';
import type { ScoreEngineStatus } from "../../desktop/score-render-port";
import { NoteAuditionPlayer, type NoteAuditionState, type NoteAuditionMode } from "./note-audition-player";
import type { TaskIntakeIntent, TaskIntakeReady } from "../domain/task-intake";
import type {
  DesktopProject,
  DesktopStatus,
  LibraryAsset,
  LibraryResult,
} from "../storage/desktop";
function hasAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 32) return true;
  return false;
}
export interface Task {
  id: string;
  label: string;
  status: "running" | "done" | "failed" | "cancelled";
  at: string;
  detail?: string;
}
export interface AnalysisCandidateRequest {
  projectId: string;
  expectedGeneration: number;
  branchId: string;
  analysisId: string;
  method: "grid" | "onset" | "silence";
  minDurationSec: number;
  mode: "markers" | "slices";
  indices?: number[];
  correctionId?: string;
  candidateIds?: string[];
  timelineStartSec: number;
  trackId?: string;
  name: string;
}
export interface NoteBackendStatus {
  state: "ready" | "unavailable";
  backend_id: string;
  version: string;
  reason?: string;
}
export interface NoteTranscriptionJob {
  job_id: string;
  kind: "note_transcribe";
  project_id: string;
  revision_id: string;
  status: "queued" | "running" | "cancel_requested" | "completed" | "failed" | "cancelled" | "interrupted";
  stage?: string;
  progress?: number | null;
  result?: { raw_revision_id?: string };
  error?: { code: string; message: string };
  request?: {
    project_id: string; revision_id: string; expected_generation: number;
    asset_id: string; range_start_sec: number; range_end_sec: number; source_sha256: string;
    request_id: string; raw_revision_id: string; raw_document_id: string;
    backend_identity: { weightsSha256: string; workerSha256: string; runtimeLockSha256: string };
  };
}
export interface NoteTranscriptionBinding {
  projectId: string; branchId: string; revisionId: string; expectedGeneration: number;
  assetId: string; assetSha256: string; rangeStartSec: number; rangeEndSec: number;
  backendId: string; backendVersion: string;
  backendIdentity?: Readonly<{ weightsSha256: string; workerSha256: string; runtimeLockSha256: string }>;
  requestId?: string; rawRevisionId?: string; rawDocumentId?: string;
  focusMode?: "full" | "vocal-focus";
}
export interface NoteTranscriptionSession {
  token: string;
  binding: NoteTranscriptionBinding;
  job: NoteTranscriptionJob;
  acceptedRawRevisionId?: string;
  error: string;
  fromHistory?: boolean;
}
export interface NoteTranscriptionHistory {
  projectId: string; items: NoteTranscriptionJob[]; hasMore: boolean; loading: boolean; error: string;
}
export interface NotationExportRequest {
  format: "notation"; include_pdf: boolean;
  notation: MusicXmlOptions & { layout_preset: "a4-portrait-v1" };
  project_id: string; revision_id: string; expected_generation: number;
  output_directory: string; output_name: string;
}
export interface JianpuExportRequest {
  format:'jianpu';notation:JianpuOptions;project_id:string;revision_id:string;expected_generation:number;
  output_directory:string;output_name:string;
}
export interface JianpuExportJob extends Omit<NotationExportJob,'request'> {request?:JianpuExportRequest}
export interface JianpuExportState {projectId:string;job:JianpuExportJob|null;history:JianpuExportJob[];error:string;loading:boolean}
export interface NotationExportJob {
  job_id: string; kind: "score_export"; project_id: string; revision_id: string;
  status: NoteTranscriptionJob["status"]; stage?: string; progress?: number | null;
  request?: NotationExportRequest; error?: { code?: string; message: string };
  result?: Record<string, unknown>;
}
export interface NotationExportBinding { projectId: string; branchId: string; documentId: string; request: NotationExportRequest }
export interface NotationExportSession { token: string; binding: NotationExportBinding; job: NotationExportJob; error: string; fromHistory?: boolean }
export interface NotationExportHistory { projectId: string; items: NotationExportJob[]; hasMore: boolean; loading: boolean; error: string }
export interface NoteReferenceExportRequest {
  format: "reference_wav"; project_id: string; revision_id: string; expected_generation: number;
  output_directory: string; output_name: string; start_sec: number; end_sec: number;
  timbre_version: "shengxu-fixed-harmonic-reference/1"; encoding: "pcm16";
  render_policy?:typeof BOUNDED_REFERENCE_RENDER_POLICY;
}
export interface NoteReferenceOutput { path: string; hash: string; bytes: number }
export interface NoteReferenceExportJob {
  job_id: string; kind: "score_export"; project_id: string; revision_id: string;
  status: NoteTranscriptionJob["status"]; stage?: string; progress?: number | null;
  request?: NoteReferenceExportRequest; error?: { code?: string; message: string };
  artifact?: NoteReferenceOutput & { revision_id: string };
  result?: { outputs?: Record<string, NoteReferenceOutput>; manifest?: unknown };
}
export interface NoteReferenceExportBinding {
  projectId: string; branchId: string; documentId: string; documentContent: string; request: NoteReferenceExportRequest;
}
export interface NoteReferenceExportSession { token: string; binding: NoteReferenceExportBinding; job: NoteReferenceExportJob; error: string; fromHistory?: boolean }
export interface NoteReferenceExportHistory { projectId: string; items: NoteReferenceExportJob[]; hasMore: boolean; loading: boolean; error: string }
export interface NoteReferenceRetainState {
  projectId: string; libraryId: string; jobId: string;
  status: "idle" | "saving" | "saved" | "failed" | "commit_unknown";
  error: string; errorCode?: string; operationId?: string; record?: NoteReferenceRetention;
}
interface NoteReferenceRetainIntent {
  request: { project_id: string; job_id: string; expected_generation: number; operation_id: string; name?: string };
  state: NoteReferenceRetainState; inFlight: boolean; sent: boolean;
}
interface NoteReferenceRetainReply {
  project: Project; canUndo: boolean; canRedo: boolean; generation: number;
  value: { retention_id: string; source_job_id: string; wav_asset_id: string; manifest_asset_id: string; already_retained: boolean };
}
class NoteReferenceRetainRequestError extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); }
}
interface NoteReferenceView { projectId: string; branchId: string; documentId: string | null; documentContent: string | null; epoch: number }
interface NoteReferenceObservation { epoch: number; order: number }
export interface WorkbenchState {
  project: Project | null;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  saveStatus: "unsaved" | "saving" | "saved" | "failed";
  saveError: string;
  error: string;
  tasks: Task[];
  busy: boolean;
  exporting: boolean;
  projects: { id: string; name: string; version: number }[];
  importLimits: { fileMiB: number; audioSec: number };
  library: LibraryResult;
  desktopStatus: DesktopStatus | null;
  canUndo: boolean;
  canRedo: boolean;
  importing: boolean;
  importResults: {
    path: string;
    status: string;
    error?: { message: string };
  }[];
  noteBackend: NoteBackendStatus | null;
  noteTranscription: NoteTranscriptionSession | null;
  noteTranscriptionHistory: NoteTranscriptionHistory | null;
  scoreEngine: ScoreEngineStatus | null;
  notationExport: NotationExportSession | null;
  notationExportHistory: NotationExportHistory | null;
  notationPreparing: boolean;
  jianpuExport:JianpuExportState|null;
  noteReferenceExport: NoteReferenceExportSession | null;
  noteReferenceExportHistory: NoteReferenceExportHistory | null;
  noteReferencePreparing: boolean;
  noteReferenceRetention: NoteReferenceRetainState | null;
  noteAudition: NoteAuditionState | null;
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export class WorkbenchController {
  readonly desktop: boolean;
  readonly localBrowser: boolean = false;
  constructor(options: {localOnly?: boolean} = {}) {this.desktop = !options.localOnly && !!window.shengxu;}
  readonly engine = new AudioEngine();
  private store = new IndexedDbStore();
  private localWorkspaceOpened = false;
  /** Listing succeeded even if reopening the last project subsequently fails. */
  get localWorkspaceReady() { return this.localWorkspaceOpened; }
  service = new CommandService(null, this.engine);
  readonly blobs = new Map<string, Blob>();
  // Desktop media is copied into immutable Blobs. Re-reading those same bytes
  // on every snapshot allocates another full PCM file before GC can reclaim it.
  // Cache the actual digest by object identity, never by asset ID or claimed hash.
  private readonly nativeBlobHashes = new WeakMap<Blob, Promise<string>>();
  private readonly nativeAudioMetadata = new WeakMap<Blob,
    Pick<AudioBuffer, "duration" | "length" | "numberOfChannels" | "sampleRate">>();
  private listeners = new Set<() => void>();
  private savedVersions = new Map<string, number>();
  private saveChain: Promise<void> = Promise.resolve();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private exportAbort?: AbortController;
  private nativeQueue: Promise<unknown> = Promise.resolve();
  private intakeQueue?: Promise<unknown>;
  private nativePending = 0;
  private nativeChanged = false;
  private libraryFilters: Record<string, unknown> = {};
  private librarySearchId = 0;
  private previewSource?: AudioBufferSourceNode;
  private previewGeneration = 0;
  private nativeActivating = false;
  private nativeViewEpoch = 0;
  // One current preview intent, retained even when a committed reply is lost.
  // Queued actions capture their own value; a new preview cannot rewrite it.
  private arrangementIntent?: {
    id:string; digest:string; root:string; libraryId:string; epoch:number; branchId:string;
    request:{project_id:string;expected_generation:number;type:'arrange';params:CommandMap['arrange'];operation_id:string};
  };
  private pianoSimplificationIntent?: {
    id:string;digest:string;root:string;libraryId:string;epoch:number;branchId:string;
    request:{project_id:string;expected_generation:number;type:'notes.simplifyPianoLeft';params:CommandMap['notes.simplifyPianoLeft'];operation_id:string};
  };
  /** Read-only navigation identity; own project commands do not advance it. */
  get navigationRevision() { return this.nativeViewEpoch; }
  private noteBackendRead = 0;
  private noteHistoryRead = 0;
  private scoreEngineRead = 0;
  private notationHistoryRead = 0;
  private notationMutation = false;
  private jianpuMutation=false;
  private jianpuRead=0;
  private jianpuSelection=0;
  private noteReferenceHistoryRead = 0;
  private noteReferenceMutation = false;
  // An uncertain reply retains the exact request, including generation and operation ID.
  private readonly noteReferenceRetainIntents = new Map<string, NoteReferenceRetainIntent>();
  private noteReferenceObservationEpoch = 0;
  private noteReferenceObservationOrder = 0;
  private noteReferenceAppliedOrder = 0;
  private editingProjectId?: string;
  private readonly notePlayer = new NoteAuditionPlayer(this.engine, () => this.state.project,
    noteAudition => this.patch({ noteAudition }), () => this.stopPreview());
  state: WorkbenchState = {
    project: null,
    selectedClipId: null,
    selectedTrackId: null,
    saveStatus: "unsaved",
    saveError: "",
    error: "",
    tasks: [],
    busy: false,
    exporting: false,
    projects: [],
    importLimits: { fileMiB: 128, audioSec: 600 },
    library: { items: [], total: 0, generation: 0 },
    desktopStatus: null,
    canUndo: false,
    canRedo: false,
    importing: false,
    importResults: [],
    noteBackend: null,
    noteTranscription: null,
    noteTranscriptionHistory: null,
    scoreEngine: null,
    notationExport: null,
    jianpuExport:null,
    notationExportHistory: null,
    notationPreparing: false,
    noteReferenceExport: null,
    noteReferenceExportHistory: null,
    noteReferencePreparing: false,
    noteReferenceRetention: null,
    noteAudition: null,
  };
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.state;
  protected patch(patch: Partial<WorkbenchState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
  clearError() {
    this.patch({ error: "" });
  }
  clearImportResults() {
    this.patch({ importResults: [] });
  }
  noteDraftInput(pending: boolean) {
    if (!this.desktop || !this.state.project) return;
    if (pending) {
      this.editingProjectId = this.state.project.id;
      void this.libraryRequest("ui_state", {
        project_id: this.editingProjectId,
        pending: true,
      }).catch((e) => this.report(e));
    } else {
      const id = this.editingProjectId;
      if (id)
        void this.saveNow()
          .then(() =>
            this.libraryRequest("ui_state", { project_id: id, pending: false }),
          )
          .then(() => {
            this.editingProjectId = undefined;
          })
          .catch((e) => this.report(e));
    }
  }
  async refreshProjects() {
    try {
      this.patch({
        projects: this.desktop
          ? await this.libraryRequest("project_list")
          : await this.store.list(),
      });
    } catch (e) {
      this.report(e);
    }
  }
  setImportLimits(limits: WorkbenchState["importLimits"]) {
    if (
      !Number.isFinite(limits.fileMiB) ||
      limits.fileMiB < 1 ||
      limits.fileMiB > 128 ||
      !Number.isFinite(limits.audioSec) ||
      limits.audioSec < 1 ||
      limits.audioSec > 600
    ) {
      this.report("导入上限需为 1–128 MiB、1–600 秒");
      return;
    }
    this.patch({ importLimits: limits });
  }
  report(e: unknown) {
    this.patch({ error: e instanceof Error ? e.message : String(e) });
  }
  selectClip(id: string | null) {
    const t =
      this.state.project &&
      working(this.state.project).tracks.find((t) =>
        t.clips.some((c) => c.id === id),
      );
    this.patch({ selectedClipId: id, ...(t ? { selectedTrackId: t.id } : {}) });
  }
  selectTrack(id: string) {
    this.patch({ selectedTrackId: id });
  }
  private envelope<K extends CommandName>(
    type: K,
    params: CommandMap[K],
    source: Source = "user",
  ): Envelope<K> {
    return {
      commandId: uid(),
      projectId: this.service.project?.id ?? uid(),
      expectedRevision: this.service.project?.version ?? 0,
      source,
      type,
      params,
    };
  }
  run<K extends Exclude<CommandName, "audio.export">>(
    type: K,
    params: CommandMap[K],
    source: Source = "user",
  ): unknown {
    if (this.notePlayer.active && type.startsWith("timeline.")) {
      this.report("请切到编排页编辑音轨；音符页的位置属于当前音符文档");
      return undefined;
    }
    if (this.desktop) {
      if(type==='arrange')return this.runArrangement(params as CommandMap['arrange']).catch(e=>{this.report(e);return undefined;});
      if(type==='notes.simplifyPianoLeft')return this.runPianoSimplification(params as CommandMap['notes.simplifyPianoLeft']).catch(e=>{this.report(e);return undefined;});
      const expected = this.state.project?.version;
      const projectId = this.state.project?.id;
      const branchId = this.state.project?.activeBranchId;
      const followsOwnQueue =
        this.nativePending > 0 &&
        [
          "track.setGain",
          "track.setMute",
          "track.setSolo",
          "track.rename",
          "history.undo",
          "history.redo",
          "project.rename",
        ].includes(type);
      return this.nativeMutation(async () => {
        assert(this.state.project, "请先创建工程");
        assert(
          this.state.project.id === projectId && this.state.project.activeBranchId === branchId,
          "工程或分支已切换，请重新操作",
          "conflict",
        );
        const result = await this.libraryRequest<
          DesktopProject & { value: unknown }
        >("ui_command", {
          project_id: this.state.project.id,
          // While queued, only our committed replies update the projection. A
          // remote write still changes the server generation and causes conflict.
          expected_generation:
            followsOwnQueue && this.state.project.activeBranchId === branchId
              ? this.state.project.version
              : expected,
          type,
          params,
          operation_id: uid(),
        });
        await this.acceptNative(result);
        return result.value;
      }).catch((e) => {
        this.report(e);
        return undefined;
      });
    }
    const result = this.service.execute(this.envelope(type, params, source));
    if (!result.ok) {
      this.report(new WorkbenchError(result.error.code, result.error.message));
      return undefined;
    }
    this.notePlayer.sync(this.service.project!);
    this.patch({
      project: clone(this.service.project!),
      saveStatus: "unsaved",
      error: "",
    });
    this.scheduleSave();
    if (
      [
        "branch.switch",
        "revision.branch",
        "revision.restore",
        "template.apply",
        "category.configure",
      ].includes(type)
    ) {
      this.engine.stop();
      this.selectClip(null);
      this.selectTrack(working(this.service.project!).tracks[0].id);
    } else
      void this.updatePlayback(this.service.project!).catch((e) => this.report(e));
    return result.value;
  }
  private async runArrangement(params:CommandMap['arrange']):Promise<unknown> {
    const project=this.state.project,library=this.state.desktopStatus;
    assert(project&&library,'请先在桌面版打开工程');
    const digest=sha256Utf8(canonicalJson(params));
    let intent=this.arrangementIntent;
    if(intent?.id===params.arrangementId){
      assert(intent.digest===digest,'同一编配预览的请求内容已变化，请重新预览','conflict');
    }else{
      intent={id:params.arrangementId,digest,root:library.root,libraryId:library.library_id,
        epoch:this.nativeViewEpoch,branchId:project.activeBranchId,
        request:{project_id:project.id,expected_generation:project.version,type:'arrange',params:clone(params),operation_id:uid()}};
      this.arrangementIntent=intent;
    }
    const fixed=intent;
    const sameView=()=>this.state.desktopStatus?.root===fixed.root&&this.state.desktopStatus.library_id===fixed.libraryId&&
      this.state.project?.id===fixed.request.project_id&&this.nativeViewEpoch===fixed.epoch;
    assert(sameView(),'工程或素材库已切换，请重新预览','conflict');
    return this.nativeMutation(async()=>{
      assert(sameView(),'工程或素材库已切换，请重新预览','conflict');
      const current=this.state.project!;
      assert(current.activeBranchId===fixed.branchId||
        (current.activeBranchId===fixed.request.params.branchId&&working(current).noteArrangement?.id===fixed.id),
        '当前分支已变化，请重新预览','conflict');
      const result=await this.libraryRequest<DesktopProject & {value:unknown}>('ui_command',clone(fixed.request));
      assert(sameView(),'请求已返回，但当前工程已变化，请回到原工程核对结果','conflict');
      await this.acceptNative(result,sameView);
      return result.value;
    },sameView);
  }
  private async runPianoSimplification(params:CommandMap['notes.simplifyPianoLeft']):Promise<unknown> {
    const project=this.state.project,library=this.state.desktopStatus;
    assert(project&&library,'请先在桌面版打开工程');const digest=sha256Utf8(canonicalJson(params));
    let intent=this.pianoSimplificationIntent;
    if(intent?.id===params.simplificationId)assert(intent.digest===digest,'同一简化预览内容已变化，请重新预览','conflict');
    else{
      intent={id:params.simplificationId,digest,root:library.root,libraryId:library.library_id,epoch:this.nativeViewEpoch,branchId:project.activeBranchId,
        request:{project_id:project.id,expected_generation:project.version,type:'notes.simplifyPianoLeft',params:clone(params),operation_id:uid()}};
      this.pianoSimplificationIntent=intent;
    }
    const fixed=intent,sameView=()=>this.state.desktopStatus?.root===fixed.root&&this.state.desktopStatus.library_id===fixed.libraryId&&
      this.state.project?.id===fixed.request.project_id&&this.state.project.activeBranchId===fixed.branchId&&this.nativeViewEpoch===fixed.epoch;
    assert(sameView(),'工程、分支或素材库已切换，请重新预览','conflict');
    return this.nativeMutation(async()=>{
      assert(sameView(),'工程、分支或素材库已切换，请重新预览','conflict');
      const result=await this.libraryRequest<DesktopProject & {value:unknown}>('ui_command',clone(fixed.request));
      assert(sameView(),'简化请求已返回，但当前工程已变化，请回到原工程核对结果','conflict');
      await this.acceptNative(result,sameView);return result.value;
    },sameView);
  }
  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.saveNow().catch(() => {});
    }, 600);
  }
  saveNow(): Promise<void> {
    if (this.desktop) return this.nativeQueue.then(() => {});
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const job = this.saveChain
      .catch(() => {})
      .then(async () => {
        if (!this.service.project) return;
        const p = clone(this.service.project);
        const blobs = new Map(this.blobs);
        this.patch({ saveStatus: "saving", saveError: "" });
        try {
          await this.store.save(p, blobs, this.savedVersions.get(p.id) ?? null);
          this.savedVersions.set(p.id, p.version);
          localStorage.setItem("shengxu-last-project", p.id);
          if (this.service.project?.id === p.id)
            this.patch({
              saveStatus:
                this.service.project.version === p.version
                  ? "saved"
                  : "unsaved",
            });
        } catch (e) {
          this.patch({
            saveStatus: "failed",
            saveError: e instanceof Error ? e.message : String(e),
          });
          throw e;
        }
      });
    this.saveChain = job;
    return job;
  }
  async initialize() {
    if (this.desktop) {
      window.shengxu!.onChange((event) => {
        this.nativeChanged = true;
        if (!this.nativePending && !this.nativeActivating)
          void this.syncNative(event.project_id).catch((e) => this.report(e));
      });
      try {
        await this.refreshProjects();
        const last = localStorage.getItem("shengxu-last-project");
        if (last && this.state.projects.some((p) => p.id === last))
          await this.open(last);
        await this.refreshLibrary();
        if (this.state.project)
          await this.libraryRequest("ui_state", {
            project_id: this.state.project.id,
            pending: false,
          });
      } catch (e) {
        this.report(e);
      }
      return;
    }
    try {
      const projects = await this.store.list();
      this.localWorkspaceOpened = true;
      this.patch({ projects });
      const last = localStorage.getItem("shengxu-last-project");
      if (last && projects.some((p) => p.id === last)) await this.open(last);
    } catch (e) {
      this.report(e);
    }
  }
  async intakeLibrarySources(query: string): Promise<LibraryAsset[]> {
    assert(this.desktop, "来源选择需要桌面版");
    const result = await this.libraryRequest<LibraryResult>("library_search", { query, limit: 100, offset: 0 });
    return result.items.filter(a => a.kind === "audio" || a.kind === "midi");
  }
  async intakeProjects(): Promise<Array<{ id: string; name: string }>> {
    assert(this.desktop, "来源选择需要桌面版");
    return this.libraryRequest("project_list");
  }
  async intakeProject(projectId: string): Promise<Project> {
    assert(this.desktop, "来源选择需要桌面版");
    const result = await this.libraryRequest<DesktopProject>("project_read", { project_id: projectId });
    return validateProject(result.project);
  }
  async acceptIntakeFile(_file: File, _kind: "audio" | "midi"): Promise<LibraryAsset | null> {
    assert(false, "拖拽导入需要浏览器本机工作区");
  }
  async chooseIntakeLocal(kind: "audio" | "midi"): Promise<LibraryAsset | null> {
    assert(this.desktop, "本地来源选择需要桌面版");
    const libraryId = this.state.desktopStatus?.library_id;
    const result = await this.libraryRequest<{ cancelled?: boolean; revision_id?: string }>("choose_intake_source", { kind, operation_id: uid() });
    if (result.cancelled) return null;
    assert(this.state.desktopStatus?.library_id === libraryId, "素材库已切换，请重新选择来源", "conflict");
    assert(result.revision_id, "尚未获得固定来源素材");
    return this.libraryRequest("library_get", { asset_id: result.revision_id });
  }
  async startIntake(intent: TaskIntakeIntent): Promise<TaskIntakeReady> {
    assert(this.desktop, "五方向新建入口需要桌面版");
    assert(intent.libraryId === this.state.desktopStatus?.library_id, "素材库已切换，请重新选择来源", "conflict");
    let epoch = this.nativeViewEpoch;
    const sameContext = () => this.nativeViewEpoch === epoch && this.state.desktopStatus?.library_id === intent.libraryId;
    // Errors propagate to the dialog. A resolved task() is not proof of a durable creation.
    // Only an intake's own failed barrier may be retried. An unrelated edit
    // still has to finish saving before we can leave its current workspace.
    const barrier = this.nativeQueue;
    if (barrier === this.intakeQueue) await barrier.catch(() => {});
    else await this.saveNow();
    assert(sameContext(), "工程已切换，请重新确认新建来源", "conflict");
    const { operationId, ...request } = intent;
    const pending = this.nativeMutation(async () => {
      assert(sameContext(), "工程已切换，请重新确认新建来源", "conflict");
      const result = await this.libraryRequest<DesktopProject & { ready: TaskIntakeReady }>("project_intake", { ...request, operation_id: operationId });
      const ready = result.ready;
      assert(ready?.status === "ready" && ready.target === intent.target && result.project.id === ready.projectId &&
        result.project.activeBranchId === ready.branchId && working(result.project).category === ready.target &&
        ready.workspace === (intent.target === "remix" ? "arrange" : "notes") &&
        (intent.target === "remix" ? ready.phase === "audio-ready" : ["notes-ready", "transcription-required"].includes(ready.phase)),
        "任务已保存但当前分支已变化，请打开工程检查原任务；重复提交不会新建副本", "conflict");
      assert(sameContext(), "任务已保存；当前工程已切换，请从工程列表打开它", "conflict");
      this.nativeActivating = true;
      try {
        await this.acceptNative(result, sameContext, () => {
          // Mount reads must see the new epoch. Advance only at publication,
          // after verification, and keep it for replay of an already active task.
          if (this.state.project?.id !== ready.projectId || this.state.project.activeBranchId !== ready.branchId)
            epoch = ++this.nativeViewEpoch;
        });
        assert(sameContext() && this.state.project?.id === ready.projectId && this.state.project.activeBranchId === ready.branchId,
          "任务已保存；尚未完成当前工作区加载，请重试原请求", "conflict");
        await this.refreshProjects();
        await this.refreshLibrary();
        return ready;
      } finally { this.nativeActivating = false; this.nativeChanged = false; }
    }, sameContext);
    this.intakeQueue = this.nativeQueue;
    return pending;
  }
  async create(name: string, template: Template, demo = false) {
    if (this.desktop) {
      ++this.nativeViewEpoch;
      this.patch({jianpuExport:null});
      await this.task("创建桌面工程", async () => {
        await this.saveNow();
        this.nativeActivating = true;
        try {
          const created = await this.libraryRequest<DesktopProject>(
            "project_create",
            { name, template, operation_id: uid() },
          );
          await this.acceptNative(created);
          if (demo) {
            const tracks = working(created.project).tracks;
            const files = createDemoAudio();
            for (let i = 0; i < files.length; i++) {
              const assetId = await this.importAudioBlob(
                files[i].blob,
                files[i].name,
                "本地数学合成演示；非商业歌曲",
              );
              await this.run(
                "timeline.addClip",
                {
                  trackId: tracks[i].id,
                  assetId,
                  startSec: i === 3 ? 4 : 0,
                  durationSec: i === 3 ? 20 : 24,
                },
                "template",
              );
            }
            await this.run(
              "revision.snapshot",
              { name: "演示初始版本" },
              "template",
            );
          }
          await this.saveNow();
          await this.refreshProjects();
          await this.refreshLibrary();
        } finally {
          this.nativeActivating = false;
          this.nativeChanged = false;
        }
      });
      return;
    }
    await this.task("创建工程", async () => {
      const candidate = new CommandService(null, this.engine);
      const created = candidate.execute({
        commandId: uid(),
        projectId: uid(),
        expectedRevision: 0,
        source: demo ? "template" : "user",
        type: "project.create",
        params: { name, template },
      });
      if (!created.ok)
        throw new WorkbenchError(created.error.code, created.error.message);
      await this.saveNow();
      this.notePlayer.cancel();
      this.stopPreview();
      this.engine.clear();
      this.blobs.clear();
      this.service = candidate;
      this.notePlayer.sync(candidate.project!);
      this.patch({
        project: clone(candidate.project!),
        saveStatus: "unsaved",
        error: "",
      });
      assert(this.service.project, "创建工程失败");
      this.savedVersions.delete(this.service.project.id);
      this.selectTrack(working(this.service.project).tracks[0].id);
      this.selectClip(null);
      if (demo) {
        const files = createDemoAudio();
        const tracks = working(this.service.project).tracks;
        for (let i = 0; i < files.length; i++) {
          const assetId = await this.importAudioBlob(
            files[i].blob,
            files[i].name,
            "本地数学合成演示；非商业歌曲",
          );
          this.run(
            "timeline.addClip",
            {
              trackId: tracks[i].id,
              assetId,
              startSec: i === 3 ? 4 : 0,
              durationSec: i === 3 ? 20 : 24,
            },
            "template",
          );
        }
        this.run(
          "video.update",
          {
            video: {
              title: "声序 / 合成练习 01",
              template: "project",
              subtitles: [
                {
                  id: uid(),
                  startSec: 0,
                  endSec: 6,
                  text: "本地合成演示 · 可以自由剪辑",
                },
                {
                  id: uid(),
                  startSec: 12,
                  endSec: 20,
                  text: "让层次在时间轴上发生",
                },
              ],
            },
          },
          "template",
        );
        this.run("revision.snapshot", { name: "演示初始版本" }, "template");
      }
      await this.saveNow();
      this.patch({ projects: await this.store.list() });
    });
  }
  async open(id: string) {
    if (this.desktop) {
      ++this.nativeViewEpoch;
      this.patch({jianpuExport:null});
      await this.task("恢复桌面工程", async () => {
        await this.saveNow();
        this.nativeActivating = true;
        try {
          const result = await this.libraryRequest<DesktopProject>(
            "project_read",
            { project_id: id },
          );
          await this.acceptNative(result);
          await this.refreshLibrary();
        } finally {
          this.nativeActivating = false;
          this.nativeChanged = false;
        }
      });
      return;
    }
    await this.task("恢复本地工程", async () => {
      if (this.service.project) await this.saveNow();
      const stored = await this.store.load(id);
      assert(stored, "工程不存在", "not_found");
      const p = validateProject(stored.project);
      // Decode into a temporary engine so failed recovery preserves the current project.
      const temp = new AudioEngine();
      try {
        await this.verifyAndDecode(p, stored.blobs, temp);
        this.activate(p, stored.blobs, temp);
        this.savedVersions.set(p.id, p.version);
        this.patch({ saveStatus: "saved" });
      } finally {
        await temp.close();
      }
    });
  }
  private activate(p: Project, blobs: Map<string, Blob>, decoded: AudioEngine) {
    this.notePlayer.cancel();
    this.stopPreview();
    this.engine.clear();
    for (const [id, buffer] of decoded.buffers)
      this.engine.buffers.set(id, buffer);
    this.blobs.clear();
    for (const [id, blob] of blobs) this.blobs.set(id, blob);
    this.service = new CommandService(p, this.engine);
    this.notePlayer.sync(p);
    this.patch({
      project: clone(p),
      selectedClipId: null,
      selectedTrackId: working(p).tracks[0].id,
      error: "",
    });
  }
  private async verifyAndDecode(
    p: Project,
    blobs: Map<string, Blob>,
    engine: AudioEngine,
  ) {
    let decodedBytes = 0;
    const midiSources = new Map<string, { bytes: Uint8Array; sha256: string }>();
    const transcriptionAssets = new Map<string, { bytes: Uint8Array; sha256: string }>();
    const referenceAssets = new Map<string, Uint8Array>();
    const referenceIds = new Set((p.noteReferenceRetentions ?? []).flatMap(r => [r.wavAssetId, r.manifestAssetId]));
    const transcriptionIds = new Set(p.revisions.flatMap(r => r.transcriptionImport ?
      [r.transcriptionImport.sourceAssetId, r.transcriptionImport.artifactAssetId] : []));
    for (const a of Object.values(p.assets)) {
      const blob = blobs.get(a.id);
      const actualHash = blob ? await sha256(blob) : "";
      assert(
        blob && blob.size === a.size && actualHash === a.hash,
        `素材缺失或损坏：${a.name}`,
        "corrupt_package",
      );
      if (a.mime === NOTE_REFERENCE_MANIFEST_MIME) assert(a.kind === "score", "参考音色来源清单必须是非音频素材", "corrupt_package");
      if (a.kind === "audio") {
        const b = await engine.decode(a.id, blob);
        decodedBytes += b.length * b.numberOfChannels * 4;
        assert(
          decodedBytes <= LIMITS.decodedBytes * 2,
          "工程解码后超出内存预算",
          "limit_exceeded",
        );
        assert(
          Math.abs(b.duration - a.durationSec) < 0.05 &&
            b.numberOfChannels === a.channels &&
            b.sampleRate === a.sampleRate,
          `音频元数据不匹配：${a.name}`,
          "corrupt_package",
        );
      } else if (a.kind === "image") await this.verifyImage(blob);
      else if (a.kind === "midi")
        midiSources.set(a.id, { bytes: new Uint8Array(await blob.arrayBuffer()), sha256: actualHash });
      else if (a.kind === "score") {
        const limit = a.mime === NOTE_REFERENCE_MANIFEST_MIME ? 8 * 1024 ** 2 : a.mime === "application/vnd.shengxu.transcription+zip" ? 64 * 1024 ** 2 : 0;
        assert(limit > 0 && a.size > 0 && a.size <= limit && a.durationSec === 0 && a.sampleRate === 0 && a.channels === 0 && a.peaks.length === 0,
          "来源清单或转录原始数据包的类型、大小或非音频参数无效", "corrupt_package");
      }
      else assert(false, `当前版本不能验证此素材类型：${a.name}`, "unsupported");
      const reference = a.kind === "score" && a.mime === NOTE_REFERENCE_MANIFEST_MIME || referenceIds.has(a.id);
      if (reference || a.kind === "score" && a.mime === "application/vnd.shengxu.transcription+zip" || transcriptionIds.has(a.id)) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        // The shared verifier dispatches by exact MIME; only legacy record ZIPs
        // reach the ZIP parser. Both verifiers use the same verified assetId bytes.
        transcriptionAssets.set(a.id, { bytes, sha256: actualHash });
        if (reference) referenceAssets.set(a.id, bytes);
      }
    }
    await verifyMidiProjectSources(p, (assetId) => {
      const source = midiSources.get(assetId);
      assert(source, "MIDI 来源素材缺失", "corrupt_package");
      return source;
    });
    await verifyTranscriptionProjectArtifacts(p, (assetId) => {
      const source = transcriptionAssets.get(assetId);
      assert(source, "转录来源或原始数据包缺失", "corrupt_package"); return source;
    });
    verifyNoteReferenceRetentionProjectBlobs(p, referenceAssets);
  }
  async importAudio(files: File[]) {
    if (this.desktop) {
      this.patch({ importing: true, importResults: [] });
      try {
        await this.task("托管导入素材", async () => {
          const results = await this.libraryRequest<{
            items: {
              path: string;
              status: string;
              asset?: LibraryAsset;
              error?: { message: string };
            }[];
          }>("library_import", {
            paths: files.map((f) => window.shengxu!.filePath(f)),
            local_limits: {
              file_bytes: this.state.importLimits.fileMiB * 1024 * 1024,
              audio_sec: this.state.importLimits.audioSec,
            },
            operation_id: uid(),
          });
          this.patch({ importResults: results.items });
          for (const item of results.items)
            if (item.status === "failed")
              this.report(item.error?.message ?? "导入失败");
          await this.refreshLibrary();
        });
      } finally {
        this.patch({ importing: false });
      }
      return;
    }
    await this.task("导入音频", async () => {
      assert(files.length > 0, "没有选择文件");
      for (const f of files)
        await this.importAudioBlob(f, f.name, "用户导入的本地素材");
    });
  }
  async attachTranscriptionSource(revisionId:string,owner:{projectId:string;branchId:string;version:number;libraryId:string}):Promise<void> {
    const epoch=this.nativeViewEpoch,root=this.state.desktopStatus?.root;
    const same=()=>this.nativeViewEpoch===epoch&&this.state.desktopStatus?.root===root&&
      this.state.desktopStatus?.library_id===owner.libraryId&&this.state.project?.id===owner.projectId&&this.state.project.activeBranchId===owner.branchId;
    assert(same()&&this.state.project!.version===owner.version,'工程、分支或版本已变化，请重新选择分轨结果','conflict');
    await this.saveNow();
    await this.nativeMutation(async()=>{
      assert(same()&&this.state.project!.version===owner.version,'保存期间工程已变化，请重新选择分轨结果','conflict');
      const attached=await this.libraryRequest<DesktopProject & {asset_id:string}>('project_add_asset',{
        project_id:owner.projectId,revision_id:revisionId,expected_generation:owner.version,operation_id:uid()});
      assert(same(),'加入请求已返回，但视图已切换；请回原工程核对','conflict');
      await this.acceptNative(attached,same);
      assert(same()&&!!this.state.project!.assets[attached.asset_id],'分轨素材未在当前工程中读回','conflict');
      await this.refreshLibrary();
    },same);
  }
  private async importAudioBlob(
    blob: Blob,
    name: string,
    provenance: string,
  ): Promise<string> {
    if (this.desktop) {
      const result = await this.libraryRequest<{ asset: LibraryAsset }>(
        "library_import_bytes",
        {
          bytes: await blob.arrayBuffer(),
          name,
          source_type: provenance,
          operation_id: uid(),
        },
      );
      assert(
        result.asset.duration_sec <= this.state.importLimits.audioSec,
        `音频超过当前 ${this.state.importLimits.audioSec} 秒上限`,
      );
      const attached = await this.libraryRequest<
        DesktopProject & { asset_id: string }
      >("project_add_asset", {
        project_id: this.state.project!.id,
        revision_id: result.asset.revision_id,
        expected_generation: this.state.project!.version,
        operation_id: uid(),
      });
      await this.acceptNative(attached);
      await this.refreshLibrary();
      return attached.asset_id;
    }
    assert(this.service.project, "请先创建工程");
    assert(
      Object.keys(this.service.project.assets).length < LIMITS.files - 1,
      "素材数量超限",
      "limit_exceeded",
    );
    assert(
      blob.size > 0 &&
        blob.size <= this.state.importLimits.fileMiB * 1024 * 1024,
      `文件为空或超过当前 ${this.state.importLimits.fileMiB} MiB 上限`,
      "limit_exceeded",
    );
    const id = uid();
    try {
      const buffer = await this.engine.decode(id, blob);
      assert(
        buffer.duration <= this.state.importLimits.audioSec,
        `音频超过当前 ${this.state.importLimits.audioSec} 秒上限`,
        "limit_exceeded",
      );
      const memory = [...this.engine.buffers.values()].reduce(
        (n, b) => n + b.length * b.numberOfChannels * 4,
        0,
      );
      assert(
        memory <= LIMITS.decodedBytes * 2,
        "工程音频解码内存超限",
        "limit_exceeded",
      );
      const asset: Asset = {
        id,
        name,
        kind: "audio",
        mime: blob.type || "application/octet-stream",
        size: blob.size,
        durationSec: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
        hash: await sha256(blob),
        peaks: computePeaks(buffer),
        provenance,
      };
      this.blobs.set(id, blob);
      const result = this.run("asset.import", { asset });
      assert(result, this.state.error || "素材导入失败");
      return id;
    } catch (e) {
      this.engine.buffers.delete(id);
      this.blobs.delete(id);
      throw e;
    }
  }
  private async verifyImage(blob: Blob) {
    assert(
      ["image/png", "image/jpeg", "image/webp"].includes(blob.type) &&
        blob.size > 0 &&
        blob.size <= 10 * 1024 * 1024,
      "图片需为 PNG/JPEG/WebP，大小不超过 10 MiB",
    );
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      throw new WorkbenchError("decode_failed", "图片解码失败");
    }
    const valid = bitmap.width <= 8192 && bitmap.height <= 8192;
    bitmap.close();
    assert(valid, "图片边长不能超过 8192 像素", "limit_exceeded");
  }
  async importImage(file: File): Promise<string | undefined> {
    if (this.desktop) {
      const imported = await this.libraryRequest<{
        items: { asset?: LibraryAsset; error?: { message: string } }[];
      }>("library_import", {
        paths: [window.shengxu!.filePath(file)],
        operation_id: uid(),
      });
      const a = imported.items[0]?.asset;
      assert(a, imported.items[0]?.error?.message ?? "图片导入失败");
      const attached = await this.libraryRequest<
        DesktopProject & { asset_id: string }
      >("project_add_asset", {
        project_id: this.state.project!.id,
        revision_id: a.revision_id,
        expected_generation: this.state.project!.version,
        operation_id: uid(),
      });
      await this.acceptNative(attached);
      await this.refreshLibrary();
      return attached.asset_id;
    }
    let assetId: string | undefined;
    await this.task("导入图片", async () => {
      assert(this.service.project, "请先创建工程");
      await this.verifyImage(file);
      const id = uid();
      this.blobs.set(id, file);
      const result = this.run("asset.import", {
        asset: {
          id,
          name: file.name,
          kind: "image",
          mime: file.type,
          size: file.size,
          durationSec: 0,
          sampleRate: 0,
          channels: 0,
          hash: await sha256(file),
          peaks: [],
          provenance: "用户导入的本地图片",
        },
      });
      if (!result) {
        this.blobs.delete(id);
        throw new WorkbenchError("invalid_params", this.state.error);
      }
      assetId = id;
    });
    return assetId;
  }
  async exportWav(startSec: number, endSec: number) {
    if (this.desktop) {
      if (this.state.exporting) return;
      this.patch({ exporting: true });
      this.exportAbort = new AbortController();
      await this.task(
        "固定版本导出 WAV",
        async () => {
          await this.saveNow();
          const revisionId = await this.run("revision.snapshot", {
            name: "WAV导出来源",
          });
          assert(typeof revisionId === "string", "无法冻结导出版本");
          const destination = await this.libraryRequest<{
            directory?: string;
            name?: string;
            cancelled?: boolean;
          }>("choose_export", { name: `${this.state.project!.name}-混音.wav` });
          if (destination.cancelled) return;
          const job = await this.libraryRequest<{ job_id: string }>(
            "audio_export",
            {
              project_id: this.state.project!.id,
              revision_id: revisionId,
              start_sec: startSec,
              end_sec: endSec,
              output_name: destination.name,
              output_directory: destination.directory,
              operation_id: uid(),
            },
          );
          await this.waitNativeJob(job.job_id, this.exportAbort!.signal);
        },
        false,
      );
      this.patch({ exporting: false });
      this.exportAbort = undefined;
      return;
    }
    if (this.state.exporting) {
      this.report("已有音频导出正在执行");
      return;
    }
    this.exportAbort = new AbortController();
    const signal = this.exportAbort.signal;
    this.patch({ exporting: true });
    await this.task(
      "混合并导出 WAV",
      async () => {
        const result = await this.service.executeExport(
          this.envelope("audio.export", { startSec, endSec }),
          signal,
        );
        if (!result.ok)
          throw new WorkbenchError(result.error.code, result.error.message);
        if (signal.aborted) throw new WorkbenchError("cancelled", "导出已取消");
        this.patch({
          project: clone(this.service.project!),
          saveStatus: "unsaved",
        });
        this.scheduleSave();
        download(result.value, `${this.service.project!.name}-混音.wav`);
      },
      false,
    );
    this.patch({ exporting: false });
    this.exportAbort = undefined;
  }
  cancelExport() {
    this.exportAbort?.abort();
  }
  async refreshNoteBackend(): Promise<NoteBackendStatus> {
    const request = ++this.noteBackendRead;
    if (!this.desktop) {
      const value: NoteBackendStatus = { state: "unavailable", backend_id: "", version: "", reason: "真实音频转录需要桌面版" };
      this.patch({ noteBackend: value }); return value;
    }
    try {
      const value = await this.libraryRequest<NoteBackendStatus>("note_backend_status");
      assert(value && ["ready", "unavailable"].includes(value.state) && typeof value.backend_id === "string" &&
        typeof value.version === "string" && (value.reason === undefined || typeof value.reason === "string") &&
        (value.state !== "ready" || !!value.backend_id && !!value.version), "转录后端状态无效");
      if (request === this.noteBackendRead) this.patch({ noteBackend: value });
      return value;
    } catch (error) {
      if (request === this.noteBackendRead) this.patch({ noteBackend: { state: "unavailable", backend_id: "", version: "",
        reason: `后端状态读取失败：${error instanceof Error ? error.message : String(error)}` } });
      throw error;
    }
  }
  private async readNoteTranscriptionJob(jobId: string, binding: NoteTranscriptionBinding): Promise<NoteTranscriptionJob> {
    const job = await this.libraryRequest<NoteTranscriptionJob>("job_status", { job_id: jobId });
    assert(job && job.job_id === jobId && job.kind === "note_transcribe" && job.project_id === binding.projectId &&
      job.revision_id === binding.revisionId && ["queued", "running", "cancel_requested", "completed", "failed", "cancelled", "interrupted"].includes(job.status),
      "服务返回了其他转录任务、工程或固定版本，未采用结果");
    return job;
  }
  private noteHistoryBinding(job: NoteTranscriptionJob, project: Project): NoteTranscriptionBinding {
    const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9-]{1,100}$/.test(value);
    const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
    const request = job?.request, revision = project.revisions.find(r => r.id === request?.revision_id),
      asset = request ? project.assets[request.asset_id] : undefined, identity = request?.backend_identity;
    assert(job && id(job.job_id) && job.kind === "note_transcribe" && job.project_id === project.id &&
      ["queued", "running", "cancel_requested", "completed", "failed", "cancelled", "interrupted"].includes(job.status) &&
      request && request.project_id === project.id && job.revision_id === request.revision_id &&
      id(request.revision_id) && id(request.asset_id) && id(request.request_id) && id(request.raw_revision_id) && id(request.raw_document_id) &&
      request.raw_revision_id !== request.revision_id && Number.isSafeInteger(request.expected_generation) &&
      request.expected_generation >= 0 && request.expected_generation <= project.version &&
      revision?.kind === "snapshot" && project.branches.some(b => b.id === revision.branchId) &&
      asset?.kind === "audio" && [1, 2].includes(asset.channels) && Number.isSafeInteger(asset.sampleRate) && asset.sampleRate >= 8000 && asset.sampleRate <= 192000 &&
      hash(request.source_sha256) && request.source_sha256 === asset.hash &&
      Number.isFinite(request.range_start_sec) && Number.isFinite(request.range_end_sec) && request.range_start_sec >= 0 &&
      request.range_end_sec > request.range_start_sec && request.range_end_sec <= 300 && request.range_end_sec <= asset.durationSec + 1e-9 &&
      request.range_end_sec - request.range_start_sec <= 180 && identity && hash(identity.weightsSha256) && hash(identity.workerSha256) && hash(identity.runtimeLockSha256),
      "历史转录任务的固定工程、版本、源音频或后端身份无效，未恢复");
    assert(Math.abs(sourceFrameAt(request.range_start_sec, asset.sampleRate, "start") / asset.sampleRate - request.range_start_sec) <= 1e-9 &&
      Math.abs(sourceFrameAt(request.range_end_sec, asset.sampleRate, "end") / asset.sampleRate - request.range_end_sec) <= 1e-9,
      "历史任务的源音频范围未按采样格固定，未恢复");
    return Object.freeze({ projectId: project.id, branchId: revision.branchId, revisionId: request.revision_id,
      expectedGeneration: request.expected_generation, assetId: request.asset_id, assetSha256: request.source_sha256,
      rangeStartSec: request.range_start_sec, rangeEndSec: request.range_end_sec, backendId: "basic-pitch-onnx", backendVersion: "0.4.0",
      backendIdentity: Object.freeze({ ...identity }), requestId: request.request_id, rawRevisionId: request.raw_revision_id, rawDocumentId: request.raw_document_id });
  }
  async refreshNoteTranscriptionJobs(limit = 20): Promise<void> {
    const project = this.state.project, epoch = this.nativeViewEpoch, read = ++this.noteHistoryRead;
    if (!this.desktop || !project) return;
    const current = this.state.noteTranscriptionHistory;
    this.patch({ noteTranscriptionHistory: { projectId: project.id, items: current?.projectId === project.id ? current.items : [],
      hasMore: current?.projectId === project.id ? current.hasMore : false, loading: true, error: "" } });
    const sameContext = () => read === this.noteHistoryRead && this.nativeViewEpoch === epoch && this.state.project?.id === project.id;
    try {
      assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 20, "历史任务读取数量须为1—20");
      const result = await this.libraryRequest<{ project_id: string; has_more: boolean; items: NoteTranscriptionJob[] }>(
        "note_transcription_jobs", { project_id: project.id, limit });
      assert(result?.project_id === project.id && typeof result.has_more === "boolean" && Array.isArray(result.items) && result.items.length <= limit,
        "历史任务列表的工程或数量无效");
      const ids = new Set<string>();
      for (const job of result.items) { this.noteHistoryBinding(job, project); assert(!ids.has(job.job_id), "历史任务列表包含重复任务"); ids.add(job.job_id); }
      if (sameContext()) this.patch({ noteTranscriptionHistory: { projectId: project.id, items: result.items, hasMore: result.has_more, loading: false, error: "" } });
    } catch (error) {
      if (sameContext()) this.patch({ noteTranscriptionHistory: { ...this.state.noteTranscriptionHistory!, loading: false,
        error: error instanceof Error ? error.message : String(error) } });
    }
  }
  async restoreNoteTranscriptionJob(jobId: string): Promise<void> {
    const project = this.state.project, epoch = this.nativeViewEpoch, previousToken = this.state.noteTranscription?.token;
    const sameContext = () => this.state.project?.id === project?.id && this.nativeViewEpoch === epoch && this.state.noteTranscription?.token === previousToken;
    await this.task("查看原固定转录任务", async () => {
      assert(this.desktop && project, "请先在桌面版打开工程");
      const active = this.state.noteTranscription;
      assert(!active || active.binding.projectId !== project.id || active.job.job_id === jobId ||
        ["completed", "failed", "cancelled", "interrupted"].includes(active.job.status), "当前转录任务仍在执行，请先查看或取消当前任务", "conflict");
      const job = await this.libraryRequest<NoteTranscriptionJob>("job_status", { job_id: jobId });
      if (!sameContext()) return;
      assert(job?.job_id === jobId, "服务返回了其他历史任务，未恢复");
      const binding = this.noteHistoryBinding(job, project);
      const session: NoteTranscriptionSession = { token: uid(), binding, job, error: "", fromHistory: true };
      this.patch({ noteTranscription: session });
      await this.refreshNoteTranscription();
    });
  }
  async startNoteTranscription(assetId: string, startSec: number, endSec: number, _focusMode?: "full" | "vocal-focus"): Promise<NoteTranscriptionSession | undefined> {
    const selected = this.state.project, epoch = this.nativeViewEpoch;
    const original = selected ? Object.freeze({ projectId: selected.id, branchId: selected.activeBranchId, generation: selected.version }) : null;
    let submitted: NoteTranscriptionSession | undefined;
    await this.task("提交固定片段转录", async () => {
      assert(this.desktop && selected && original, "请先在桌面版打开工程");
      const asset = selected.assets[assetId];
      assert(asset?.kind === "audio", "请选择当前工程的原音频");
      assert(Number.isFinite(startSec) && Number.isFinite(endSec) && startSec >= 0 && endSec > startSec &&
        endSec <= asset.durationSec && endSec - startSec <= 600, "转录片段须在原音频内，时长大于0且最多600秒");
      const actualStart = sourceFrameAt(startSec, asset.sampleRate, "start") / asset.sampleRate,
        actualEnd = sourceFrameAt(endSec, asset.sampleRate, "end") / asset.sampleRate;
      assert(actualEnd <= asset.durationSec + 1e-9 && actualEnd > actualStart && actualEnd - actualStart <= 600,
        "按采样格规范化后的片段须在原音频内且最多600秒，请稍微缩短选区");
      const active = this.state.noteTranscription;
      assert(!active || active.binding.projectId !== original.projectId || ["completed", "failed", "cancelled", "interrupted"].includes(active.job.status),
        "当前工程已有转录任务，请先取消或等待完成", "conflict");
      const sameContext = () => this.state.project?.id === original.projectId &&
        this.state.project.activeBranchId === original.branchId && this.nativeViewEpoch === epoch;
      const sameGeneration = () => sameContext() && this.state.project?.version === original.generation;
      const backend = await this.refreshNoteBackend();
      assert(backend.state === "ready", backend.reason || "转录后端尚不可用", "unavailable");
      assert(sameGeneration(), "工程、分支或版本已切换，请重新选择转录片段", "conflict");
      submitted = await this.nativeMutation(async () => {
        if (!sameContext()) return undefined;
        assert(sameGeneration(), "工程、分支或版本已切换，请重新选择转录片段", "conflict");
        const snapshot = await this.libraryRequest<DesktopProject & { value: string }>("ui_command", {
          project_id: original.projectId, expected_generation: original.generation,
          type: "revision.snapshot", params: { name: "音频转录固定来源" }, operation_id: uid(),
        });
        // An open() already waits for this queue. Rejecting an obsolete reply
        // here would also reject that navigation's saveNow() wait.
        if (!sameContext()) return undefined;
        const revision = snapshot.project.revisions.find(r => r.id === snapshot.value);
        assert(snapshot.project.id === original.projectId && snapshot.project.activeBranchId === original.branchId &&
          typeof snapshot.value === "string" && revision?.kind === "snapshot" && revision.branchId === original.branchId &&
          snapshot.project.assets[assetId]?.hash === asset.hash, "未获得所选工程、分支和音频的固定版本");
        const binding: NoteTranscriptionBinding = Object.freeze({ projectId: original.projectId, branchId: original.branchId,
          revisionId: snapshot.value, expectedGeneration: snapshot.project.version, assetId, assetSha256: asset.hash,
          rangeStartSec: actualStart, rangeEndSec: actualEnd, backendId: backend.backend_id, backendVersion: backend.version });
        assert(sameGeneration(), "工程或分支已切换，固定来源已保留；请重新提交", "conflict");
        await this.acceptNative(snapshot, sameGeneration);
        if (!sameContext()) return undefined;
        assert(sameContext() && this.state.project?.version === binding.expectedGeneration,
          "工程或版本已切换，固定来源已保留；请重新提交", "conflict");
        const response = await this.libraryRequest<{ job_id: string; status: string }>("note_transcribe", {
          project_id: binding.projectId, revision_id: binding.revisionId, expected_generation: binding.expectedGeneration,
          asset_id: binding.assetId, range_start_sec: binding.rangeStartSec, range_end_sec: binding.rangeEndSec, operation_id: uid(),
        });
        assert(typeof response.job_id === "string" && response.job_id.length > 0, "未获得转录任务标识");
        const job = await this.readNoteTranscriptionJob(response.job_id, binding);
        if (!sameContext()) return undefined;
        const session: NoteTranscriptionSession = { token: uid(), binding, job, error: "" };
        this.patch({ noteTranscription: session }); return session;
      }, sameContext);
    });
    return submitted;
  }
  async refreshNoteTranscription(): Promise<NoteTranscriptionSession | undefined> {
    const session = this.state.noteTranscription, epoch = this.nativeViewEpoch;
    if (!session || this.state.project?.id !== session.binding.projectId) return;
    const sameSession = () => this.state.project?.id === session.binding.projectId && this.nativeViewEpoch === epoch &&
      this.state.noteTranscription?.token === session.token;
    try {
      const job = await this.readNoteTranscriptionJob(session.job.job_id, session.binding);
      if (!sameSession()) return;
      let next: NoteTranscriptionSession = { ...session, job, error: "" };
      this.patch({ noteTranscription: next });
      if (job.status === "completed" && !session.acceptedRawRevisionId) {
        const rawId = job.result?.raw_revision_id;
        assert(typeof rawId === "string" && rawId.length > 0, "任务完成但缺少原始快照，未报告已保存");
        const view = await this.libraryRequest<DesktopProject>("project_read", { project_id: session.binding.projectId });
        const raw = view.project.revisions.find(r => r.id === rawId), source = raw?.composition.noteDocument?.source,
          record = raw?.transcriptionImport, b = session.binding;
        assert(view.project.id === b.projectId && raw?.kind === "snapshot" && raw.branchId === b.branchId &&
          raw.composition.noteDocument?.stage === "raw" && "transcriptionImport" in raw && !!raw.transcriptionImport &&
          source?.kind === "transcription" && source.assetId === b.assetId && source.sha256 === b.assetSha256 &&
          Math.abs(source.rangeStartSec - b.rangeStartSec) <= 1e-9 && Math.abs(source.rangeEndSec - b.rangeEndSec) <= 1e-9 &&
          source.backendId === b.backendId && source.backendVersion === b.backendVersion &&
          record?.sourceAssetId === b.assetId && record.sourceSha256 === b.assetSha256 &&
          Math.abs(record.rangeStartSec - source.rangeStartSec) <= 1e-9 && Math.abs(record.rangeEndSec - source.rangeEndSec) <= 1e-9 &&
          record.backendId === source.backendId && record.backendVersion === source.backendVersion && record.weightsSha256 === source.weightsSha256 &&
          raw.composition.noteDocument.tempoMap.length === 0 && raw.composition.noteDocument.timeSignatures.length === 0 && !raw.composition.noteDocument.score &&
          (!b.rawRevisionId || rawId === b.rawRevisionId) && (!b.rawDocumentId || raw.composition.noteDocument.id === b.rawDocumentId) &&
          (!b.backendIdentity || record.weightsSha256 === b.backendIdentity.weightsSha256 && record.workerSha256 === b.backendIdentity.workerSha256 && record.runtimeLockSha256 === b.backendIdentity.runtimeLockSha256) &&
          Math.abs(raw.composition.noteDocument.durationSec - (b.rangeEndSec - b.rangeStartSec)) <= 1e-9,
          "转录原始快照的来源、范围或后端不匹配，未采用结果");
        if (!sameSession()) return;
        if (session.fromHistory) {
          // Viewing a saved historical result never publishes a whole project
          // reply or changes the branch/working document currently being edited.
          const current = this.state.project!, localRaw = current.revisions.find(r => r.id === rawId);
          const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
            ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
          assert(localRaw?.kind === "snapshot" && localRaw.branchId === raw.branchId &&
            canonical(localRaw.composition.noteDocument) === canonical(raw.composition.noteDocument) && canonical(localRaw.transcriptionImport) === canonical(record),
            "原始结果尚未在当前已读工程中，请重新打开工程后再查看该历史任务；当前编辑保持");
          const ids = new Set(current.revisions.flatMap(r => r.transcriptionImport ? [r.transcriptionImport.sourceAssetId, r.transcriptionImport.artifactAssetId] : []));
          const assets = new Map<string, { bytes: Uint8Array; sha256: string }>();
          const referenceAssets = new Map<string, Uint8Array>();
          const referenceIds = new Set((current.noteReferenceRetentions ?? []).flatMap(r => [r.wavAssetId, r.manifestAssetId]));
          for (const a of Object.values(current.assets)) if (a.kind === "score" || a.mime === NOTE_REFERENCE_MANIFEST_MIME || ids.has(a.id) || referenceIds.has(a.id)) {
            const blob = this.blobs.get(a.id), actual = blob ? await sha256(blob) : "";
            assert(blob && blob.size === a.size && actual === a.hash, `历史转录素材缺失或损坏：${a.name}`, "corrupt_package");
            if (a.mime === NOTE_REFERENCE_MANIFEST_MIME) assert(a.kind === "score", "历史参考音色来源清单必须是非音频素材", "corrupt_package");
            if (a.kind === "score") {
              const limit = a.mime === NOTE_REFERENCE_MANIFEST_MIME ? 8 * 1024 ** 2 : a.mime === "application/vnd.shengxu.transcription+zip" ? 64 * 1024 ** 2 : 0;
              assert(limit > 0 && a.size > 0 && a.size <= limit && a.durationSec === 0 && a.sampleRate === 0 && a.channels === 0 && a.peaks.length === 0,
                "历史来源清单或转录包的类型、大小或非音频参数无效", "corrupt_package");
            }
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const reference = a.kind === "score" && a.mime === NOTE_REFERENCE_MANIFEST_MIME || referenceIds.has(a.id);
            if (reference || a.kind === "score" && a.mime === "application/vnd.shengxu.transcription+zip" || ids.has(a.id)) assets.set(a.id, { bytes, sha256: actual });
            if (reference) referenceAssets.set(a.id, bytes);
          }
          verifyTranscriptionProjectArtifacts(current, id => { const value = assets.get(id); assert(value, "历史转录成果或来源缺失"); return value; });
          verifyNoteReferenceRetentionProjectBlobs(current, referenceAssets);
          if (sameSession() && this.state.project === current) {
            next = { ...next, acceptedRawRevisionId: rawId }; this.patch({ noteTranscription: next });
          }
          return next;
        }
        assert(this.state.project?.activeBranchId === b.branchId && view.project.activeBranchId === b.branchId,
          "已切换分支；原始结果保留在固定工程，请回原分支后刷新", "conflict");
        const canPublish = () => sameSession() && this.state.project?.activeBranchId === b.branchId && !this.nativePending && !this.nativeActivating;
        if (!canPublish()) return next;
        await this.acceptNative(view, canPublish);
        if (!canPublish() || !this.state.project?.revisions.some(r => r.id === rawId)) return;
        next = { ...next, acceptedRawRevisionId: rawId };
        this.patch({ noteTranscription: next });
      }
      return next;
    } catch (error) {
      if (sameSession()) this.patch({ noteTranscription: { ...this.state.noteTranscription!,
        error: error instanceof Error ? error.message : String(error) } });
      return undefined;
    }
  }
  async cancelNoteTranscription(): Promise<void> {
    const session = this.state.noteTranscription, epoch = this.nativeViewEpoch;
    if (!session || this.state.project?.id !== session.binding.projectId) return;
    try {
      assert(["queued", "running", "cancel_requested"].includes(session.job.status), "该转录任务已经结束");
      await this.libraryRequest("job_cancel", { job_id: session.job.job_id });
      if (this.nativeViewEpoch === epoch && this.state.noteTranscription?.token === session.token)
        await this.refreshNoteTranscription();
    } catch (error) {
      if (this.nativeViewEpoch === epoch && this.state.project?.id === session.binding.projectId && this.state.noteTranscription?.token === session.token)
        this.patch({ noteTranscription: { ...session, error: error instanceof Error ? error.message : String(error) } });
    }
  }
  async retryNoteTranscription(): Promise<void> {
    const session = this.state.noteTranscription, epoch = this.nativeViewEpoch;
    if (!session || this.state.project?.id !== session.binding.projectId) return;
    const sameSession = () => this.nativeViewEpoch === epoch && this.state.project?.id === session.binding.projectId &&
      this.state.noteTranscription?.token === session.token;
    try {
      assert(["failed", "cancelled", "interrupted"].includes(session.job.status), "仅失败、取消或中断的原任务可重试");
      assert(this.state.project?.activeBranchId === session.binding.branchId, "请回到原固定分支后重试", "conflict");
      const response = await this.libraryRequest<{ job_id: string }>("job_retry", { job_id: session.job.job_id, operation_id: uid() });
      assert(typeof response.job_id === "string" && response.job_id.length > 0, "未获得重试任务标识");
      const job = await this.readNoteTranscriptionJob(response.job_id, session.binding);
      if (sameSession()) this.patch({ noteTranscription: { token: uid(), binding: session.binding, job, error: "" } });
    } catch (error) {
      if (sameSession()) this.patch({ noteTranscription: { ...session, error: error instanceof Error ? error.message : String(error) } });
    }
  }
  async importNoteMidi(): Promise<string | undefined> {
    // Capture before opening the native dialog. A later selection cannot rebase
    // this import onto a different project, branch or generation.
    const selected = this.state.project;
    const binding = selected ? Object.freeze({ projectId: selected.id,
      branchId: selected.activeBranchId, expectedGeneration: selected.version,
      viewEpoch: this.nativeViewEpoch, operationId: uid() }) : null;
    let importedRawId: string | undefined;
    await this.task("导入 MIDI 原始音符", async () => {
      assert(this.desktop, "MIDI 素材导入需要桌面版");
      assert(binding && selected, "请先创建工程");
      const sameContext = () => this.state.project?.id === binding.projectId &&
        this.state.project.activeBranchId === binding.branchId && this.nativeViewEpoch === binding.viewEpoch;
      const sameGeneration = () => sameContext() && this.state.project?.version === binding.expectedGeneration;
      const chosen = await this.libraryRequest<{ cancelled?: boolean; revision_id?: string }>(
        "choose_midi_import", { operation_id: uid() });
      if (chosen.cancelled) throw new WorkbenchError("cancelled", "已取消 MIDI 素材选择");
      assert(typeof chosen.revision_id === "string" && chosen.revision_id.length > 0, "尚未获得托管 MIDI 素材");
      assert(sameGeneration(), "工程、分支或版本已切换，请重新导入 MIDI", "conflict");
      importedRawId = await this.nativeMutation(async () => {
        assert(sameGeneration(), "工程、分支或版本已切换，请重新导入 MIDI", "conflict");
        const result = await this.libraryRequest<DesktopProject & { raw_revision_id: string }>("project_import_midi", {
          project_id: binding.projectId, expected_generation: binding.expectedGeneration,
          revision_id: chosen.revision_id, operation_id: binding.operationId,
        });
        const raw = result.project.revisions.find(r => r.id === result.raw_revision_id);
        assert(result.project.id === binding.projectId && result.project.activeBranchId === binding.branchId &&
          typeof result.raw_revision_id === "string" && raw?.kind === "snapshot" &&
          raw.composition.noteDocument?.stage === "raw" && raw.composition.noteDocument.source.kind === "midi" &&
          "midiImport" in raw && !!raw.midiImport &&
          (working(result.project).noteDocument?.id ?? null) === (working(selected).noteDocument?.id ?? null),
          "未获得所选工程的只读 MIDI 原始快照");
        // A native commit may complete after the user opens another project.
        // Keep that saved raw result on the server without publishing its old reply.
        if (!sameGeneration()) return undefined;
        await this.acceptNative(result, sameGeneration);
        if (!sameContext() || this.state.project?.version !== result.project.version) return undefined;
        return result.raw_revision_id;
      }, sameContext);
    });
    return importedRawId;
  }
  private jianpuLibraryIdentity():string{
    const library=this.state.desktopStatus;return library?JSON.stringify([library.root,library.library_id]):'';
  }
  private validateJianpuJob(job:JianpuExportJob,project:Project):JianpuExportRequest{
    const r=job?.request,revision=project.revisions.find(v=>v.id===r?.revision_id),doc=revision?.composition.noteDocument;
    assert(job?.kind==='score_export'&&/^[A-Za-z0-9-]{1,100}$/.test(job.job_id)&&job.project_id===project.id&&
      ['queued','running','cancel_requested','completed','failed','cancelled','interrupted'].includes(job.status)&&
      r?.format==='jianpu'&&r.project_id===project.id&&r.revision_id===job.revision_id&&revision?.kind==='snapshot'&&doc&&
      Number.isSafeInteger(r.expected_generation)&&r.expected_generation>=0&&r.expected_generation<=project.version&&
      typeof r.output_directory==='string'&&!!r.output_directory.trim()&&typeof r.output_name==='string'&&/^[^\\/:*?"<>|]+\.jianpu\.zip$/.test(r.output_name)&&!hasAsciiControl(r.output_name),
      '简谱任务与当前工程的固定版本不一致');
    const notation=parseJianpuOptions(r.notation);renderJianpu(doc,notation);
    return {format:'jianpu',project_id:r.project_id,revision_id:r.revision_id,expected_generation:r.expected_generation,
      output_directory:r.output_directory,output_name:r.output_name,notation};
  }
  async refreshJianpuJobs():Promise<void>{
    const project=this.state.project,epoch=this.nativeViewEpoch,library=this.jianpuLibraryIdentity(),read=++this.jianpuRead;
    if(!this.desktop||!project)return;
    const same=()=>this.state.project?.id===project.id&&this.nativeViewEpoch===epoch&&this.jianpuLibraryIdentity()===library&&read===this.jianpuRead;
    const prior=this.state.jianpuExport?.projectId===project.id?this.state.jianpuExport:null;
    this.patch({jianpuExport:{projectId:project.id,job:prior?.job??null,history:prior?.history??[],error:'',loading:true}});
    try{const result=await this.libraryRequest<{project_id:string;items:JianpuExportJob[];has_more:boolean}>('score_export_jobs',{project_id:project.id,format:'jianpu',limit:20});
      assert(result.project_id===project.id&&Array.isArray(result.items)&&result.items.length<=20,'简谱历史回复无效');
      const ids=new Set<string>();for(const job of result.items){this.validateJianpuJob(job,project);assert(!ids.has(job.job_id),'简谱历史任务重复');ids.add(job.job_id);}
      if(same()){const current=this.state.jianpuExport?.projectId===project.id?this.state.jianpuExport:null;
        this.patch({jianpuExport:{projectId:project.id,job:current?.job??null,history:result.items,error:result.has_more?'当前仅显示最近20项任务':'',loading:false}});}
    }catch(error){if(same()){const current=this.state.jianpuExport?.projectId===project.id?this.state.jianpuExport:null;
      this.patch({jianpuExport:{projectId:project.id,job:current?.job??null,history:current?.history??[],loading:false,error:error instanceof Error?error.message:String(error)}});}}
  }
  async selectJianpuJob(jobId:string):Promise<void>{
    const project=this.state.project,epoch=this.nativeViewEpoch,library=this.jianpuLibraryIdentity(),selection=++this.jianpuSelection;if(!project)return;
    const job=await this.libraryRequest<JianpuExportJob>('job_status',{job_id:jobId});
    if(this.state.project?.id!==project.id||this.nativeViewEpoch!==epoch||this.jianpuLibraryIdentity()!==library||selection!==this.jianpuSelection)return;
    assert(job.job_id===jobId,'服务返回了其他简谱任务');this.validateJianpuJob(job,this.state.project);
    this.patch({jianpuExport:{projectId:project.id,job,history:this.state.jianpuExport?.projectId===project.id?this.state.jianpuExport.history:[],error:'',loading:false}});
  }
  async cancelJianpuJob(jobId:string):Promise<void>{
    const project=this.state.project,epoch=this.nativeViewEpoch,library=this.jianpuLibraryIdentity(),selection=this.jianpuSelection;
    const job=this.state.jianpuExport?.job;assert(project&&job?.job_id===jobId,'请先查看要取消的简谱任务');
    this.validateJianpuJob(job,project);assert(['queued','running','cancel_requested'].includes(job.status),'简谱任务已结束');
    await this.libraryRequest('job_cancel',{job_id:jobId});
    if(this.state.project?.id===project.id&&this.nativeViewEpoch===epoch&&this.jianpuLibraryIdentity()===library&&selection===this.jianpuSelection)await this.selectJianpuJob(jobId);
  }
  private async submitJianpu(request:JianpuExportRequest,epoch:number,retryJobId?:string):Promise<void>{
    const selection=++this.jianpuSelection;
    const library=this.jianpuLibraryIdentity();
    const response=await this.libraryRequest<{job_id:string}>('score_export',{...clone(request),...(retryJobId?{retry_job_id:retryJobId}:{}),operation_id:uid()});
    assert(typeof response.job_id==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(response.job_id),'没有取得简谱任务ID，请刷新历史核对');
    const observe=async(value:unknown)=>{if(this.state.project?.id!==request.project_id||this.nativeViewEpoch!==epoch||this.jianpuLibraryIdentity()!==library)return;
      const job=value as JianpuExportJob;assert(job.job_id===response.job_id,'服务返回其他简谱任务');
      assert(canonicalJson(this.validateJianpuJob(job,this.state.project))===canonicalJson(request),'简谱固定请求已经变化');
      if(selection===this.jianpuSelection)this.patch({jianpuExport:{projectId:request.project_id,job,history:this.state.jianpuExport?.projectId===request.project_id?this.state.jianpuExport.history:[],error:'',loading:false}});
    };
    await observe(await this.libraryRequest('job_status',{job_id:response.job_id}));
    try{await this.waitNativeJob(response.job_id,undefined,observe);}finally{
      if(this.state.project?.id===request.project_id&&this.nativeViewEpoch===epoch&&this.jianpuLibraryIdentity()===library)await this.refreshJianpuJobs();
    }
  }
  async exportJianpu(options:JianpuOptions):Promise<void>{
    assert(!this.jianpuMutation,'已有简谱请求正在处理');this.jianpuMutation=true;
    const selected=this.state.project,epoch=this.nativeViewEpoch,library=this.jianpuLibraryIdentity(),branchId=selected?.activeBranchId,doc=selected?working(selected).noteDocument:null;
    const same=()=>!!selected&&this.state.project?.id===selected.id&&this.nativeViewEpoch===epoch&&this.jianpuLibraryIdentity()===library&&this.state.project.activeBranchId===branchId&&working(this.state.project).noteDocument?.id===doc?.id;
    try{
      assert(this.desktop&&selected&&doc,'请在桌面版打开音符文档');
      const captured=parseJianpuOptions(clone(options));renderJianpu(doc,captured);
      await this.saveNow();assert(same()&&this.state.project!.version===selected.version,'工程已变化，请重新导出','conflict');
      const fixed=await this.nativeMutation(async()=>{
        assert(same()&&this.state.project!.version===selected.version,'固定前工程已变化','conflict');
        const result=await this.libraryRequest<DesktopProject&{value:string}>('ui_command',{project_id:selected.id,expected_generation:selected.version,
          type:'revision.snapshot',params:{name:'简谱导出固定来源'},operation_id:uid()});
        const revision=result.project.revisions.find(r=>r.id===result.value);
        assert(result.project.id===selected.id&&result.project.activeBranchId===branchId&&revision?.branchId===branchId&&revision.kind==='snapshot'&&
          revision.composition.noteDocument?.id===doc.id&&canonicalJson(revision.composition.noteDocument)===canonicalJson(doc),'固定版本不是所选音符文档');
        assert(same(),'已切换工程，固定来源保留','conflict');await this.acceptNative(result,same);assert(same(),'工程已切换','conflict');
        return {revisionId:result.value,generation:result.project.version};
      },same);
      const destination=await this.libraryRequest<{cancelled?:boolean;directory?:string;name?:string}>('choose_export',{name:selected.name+'-简谱.jianpu.zip'});
      if(destination.cancelled)throw new WorkbenchError('cancelled','已取消简谱保存选择');
      assert(same()&&this.state.project!.version===fixed.generation,'选择目录期间工程已变化，固定来源保留','conflict');
      assert(destination.directory&&destination.name,'没有批准简谱输出位置');
      await this.submitJianpu({format:'jianpu',notation:captured,project_id:selected.id,revision_id:fixed.revisionId,expected_generation:fixed.generation,
        output_directory:destination.directory,output_name:destination.name},epoch);
    }finally{this.jianpuMutation=false;}
  }
  async retryJianpuJob(jobId:string):Promise<void>{
    assert(!this.jianpuMutation,'已有简谱请求正在处理');this.jianpuMutation=true;
    const project=this.state.project,epoch=this.nativeViewEpoch,library=this.jianpuLibraryIdentity();
    const same=()=>!!project&&this.state.project?.id===project.id&&this.nativeViewEpoch===epoch&&this.jianpuLibraryIdentity()===library;
    try{
      assert(this.desktop&&project,'请在桌面版打开原工程');
      const job=await this.libraryRequest<JianpuExportJob>('job_status',{job_id:jobId});assert(same()&&job.job_id===jobId,'工程或任务已变化');
      const request=this.validateJianpuJob(job,project);assert(['failed','cancelled','interrupted'].includes(job.status),'只能明确重试失败、取消或中断的任务');
      const revision=project.revisions.find(r=>r.id===request.revision_id)!;
      assert(project.activeBranchId===revision.branchId,'请回到原简谱分支后重试');
      await this.saveNow();assert(same(),'工程已切换');const generation=this.state.project!.version;
      const destination=await this.libraryRequest<{cancelled?:boolean;directory?:string;name?:string}>('choose_export',{name:request.output_name,retry_job_id:jobId});
      if(destination.cancelled)throw new WorkbenchError('cancelled','已取消原简谱目标批准');
      const folder=(s:string)=>s.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase();
      assert(destination.directory&&destination.name===request.output_name&&folder(destination.directory)===folder(request.output_directory),'重试须选择原目录与名称');
      assert(same()&&this.state.project!.version===generation&&this.state.project!.activeBranchId===revision.branchId,'批准期间工程已变化');
      await this.submitJianpu({...request,expected_generation:generation},epoch,jobId);
    }finally{this.jianpuMutation=false;}
  }
  async refreshScoreEngine(): Promise<ScoreEngineStatus> {
    const read = ++this.scoreEngineRead;
    try {
      assert(this.desktop, "谱面 PDF 需要桌面版");
      const value = await this.libraryRequest<ScoreEngineStatus>("score_engine_status");
      assert(value && value.quality === "NOT_EVALUATED" &&
        (value.state === "unavailable" && typeof value.reason === "string" || value.state === "ready" &&
          value.identity?.format === "shengxu-score-render-identity/1" && value.identity.engine?.name === "Verovio" &&
          typeof value.identity.engine.toolkitSha256 === "string" && value.identity.printer?.layout === "a4-portrait-v1"),
        "谱面引擎状态无效");
      if (read === this.scoreEngineRead) this.patch({ scoreEngine: value });
      return value;
    } catch (error) {
      const unavailable: ScoreEngineStatus = { state: "unavailable", reason: error instanceof Error ? error.message : String(error), quality: "NOT_EVALUATED" };
      if (read === this.scoreEngineRead) this.patch({ scoreEngine: unavailable });
      return unavailable;
    }
  }
  private notationBindingFromJob(job: NotationExportJob, project: Project, verifyContent = true): NotationExportBinding {
    const id = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9-]{1,100}$/.test(v);
    const r = job?.request, revision = project.revisions.find(v => v.id === r?.revision_id), doc = revision?.composition.noteDocument;
    assert(job && id(job.job_id) && job.kind === "score_export" && job.project_id === project.id &&
      ["queued", "running", "cancel_requested", "completed", "failed", "cancelled", "interrupted"].includes(job.status) &&
      r?.format === "notation" && typeof r.include_pdf === "boolean" && r.project_id === project.id &&
      job.revision_id === r.revision_id && id(r.revision_id) && Number.isSafeInteger(r.expected_generation) &&
      r.expected_generation >= 0 && r.expected_generation <= project.version && revision?.kind === "snapshot" &&
      project.branches.some(b => b.id === revision.branchId) && doc && r.notation?.layout_preset === "a4-portrait-v1" &&
      typeof r.output_directory === "string" && !!r.output_directory.trim() && typeof r.output_name === "string" &&
      /^[^\\/:*?"<>|]+\.musicxml$/i.test(r.output_name)&&!hasAsciiControl(r.output_name), "谱面任务的工程、固定版本或原请求无效，未采用");
    const options = clone({ title: r.notation.title, clefs: r.notation.clefs,
      ...(Object.hasOwn(r.notation,'pianoGrandStaff')?{pianoGrandStaff:r.notation.pianoGrandStaff}:{}) });
    if (verifyContent) serializeMusicXml(doc, options);
    return { projectId: project.id, branchId: revision.branchId, documentId: doc.id,
      request: { format: "notation", include_pdf: r.include_pdf, project_id: r.project_id, revision_id: r.revision_id,
        expected_generation: r.expected_generation, output_directory: r.output_directory, output_name: r.output_name,
        notation: { ...options, layout_preset: "a4-portrait-v1" } } };
  }
  private notationRequestIdentity(binding: NotationExportBinding): string {
    return JSON.stringify(binding, (_key, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
  }
  private async observeNotationJob(session: NotationExportSession, epoch: number, value?: unknown): Promise<void> {
    const project = this.state.project;
    if (!project || project.id !== session.binding.projectId || this.nativeViewEpoch !== epoch || this.state.notationExport?.token !== session.token) return;
    const job = value as NotationExportJob | undefined ?? await this.libraryRequest<NotationExportJob>("job_status", { job_id: session.job.job_id });
    assert(job.job_id === session.job.job_id, "服务返回了其他谱面任务，未采用");
    const binding = this.notationBindingFromJob(job, project, false);
    assert(this.notationRequestIdentity(binding) === this.notationRequestIdentity(session.binding), "固定谱面请求已变化，未采用任务结果");
    if (this.state.project?.id === project.id && this.nativeViewEpoch === epoch && this.state.notationExport?.token === session.token)
      this.patch({ notationExport: { ...session, job, error: "" } });
  }
  async refreshNotationExport(): Promise<void> {
    const session = this.state.notationExport, epoch = this.nativeViewEpoch;
    if (!session || this.state.project?.id !== session.binding.projectId) return;
    try { await this.observeNotationJob(session, epoch); }
    catch (error) {
      if (this.state.project?.id === session.binding.projectId && this.nativeViewEpoch === epoch && this.state.notationExport?.token === session.token)
        this.patch({ notationExport: { ...session, error: error instanceof Error ? error.message : String(error) } });
    }
  }
  async refreshNotationExportJobs(limit = 20): Promise<void> {
    const project = this.state.project, epoch = this.nativeViewEpoch, read = ++this.notationHistoryRead;
    if (!this.desktop || !project) return;
    const prior = this.state.notationExportHistory, same = () => this.state.project?.id === project.id && this.nativeViewEpoch === epoch && read === this.notationHistoryRead;
    this.patch({ notationExportHistory: { projectId: project.id, items: prior?.projectId === project.id ? prior.items : [], hasMore: false, loading: true, error: "" } });
    try {
      assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 20, "历史任务读取数量须为1—20");
      const history = await this.libraryRequest<{ project_id: string; has_more: boolean; items: NotationExportJob[] }>("score_export_jobs", { project_id: project.id, format: "notation", limit });
      assert(history?.project_id === project.id && typeof history.has_more === "boolean" && Array.isArray(history.items) && history.items.length <= limit, "谱面历史列表的工程或数量无效");
      const ids = new Set<string>();
      for (const job of history.items) { this.notationBindingFromJob(job, project); assert(!ids.has(job.job_id), "谱面历史列表包含重复任务"); ids.add(job.job_id); }
      if (same()) this.patch({ notationExportHistory: { projectId: project.id, items: history.items, hasMore: history.has_more, loading: false, error: "" } });
    } catch (error) {
      if (same()) this.patch({ notationExportHistory: { ...this.state.notationExportHistory!, loading: false, error: error instanceof Error ? error.message : String(error) } });
    }
  }
  async restoreNotationExportJob(jobId: string): Promise<void> {
    const project = this.state.project, epoch = this.nativeViewEpoch, token = this.state.notationExport?.token;
    const same = () => this.state.project?.id === project?.id && this.nativeViewEpoch === epoch && this.state.notationExport?.token === token;
    await this.task("查看固定谱面任务", async () => {
      try {
        assert(this.desktop && project, "请先在桌面版打开工程");
        const current = this.state.notationExport;
        assert(!current || current.binding.projectId !== project.id || current.job.job_id === jobId ||
          ["completed", "failed", "cancelled", "interrupted"].includes(current.job.status), "当前谱面任务仍在执行，请先查看或取消它", "conflict");
        const job = await this.libraryRequest<NotationExportJob>("job_status", { job_id: jobId });
        if (!same()) return;
        assert(job?.job_id === jobId, "服务返回了其他历史任务");
        const binding = this.notationBindingFromJob(job, project);
        this.patch({ notationExport: { token: uid(), binding, job, error: "", fromHistory: true } });
      } catch (error) { if (same()) throw error; }
    }, false);
  }
  async cancelNotationExport(): Promise<void> {
    const session = this.state.notationExport, epoch = this.nativeViewEpoch;
    if (!session || this.state.project?.id !== session.binding.projectId) return;
    try {
      assert(["queued", "running", "cancel_requested"].includes(session.job.status), "该谱面任务已经结束");
      await this.libraryRequest("job_cancel", { job_id: session.job.job_id });
      await this.observeNotationJob(session, epoch);
    } catch (error) {
      if (this.state.project?.id === session.binding.projectId && this.nativeViewEpoch === epoch && this.state.notationExport?.token === session.token)
        this.patch({ notationExport: { ...session, error: error instanceof Error ? error.message : String(error) } });
    }
  }
  private async submitNotation(request: NotationExportRequest, branchId: string, documentId: string, epoch: number, retryJobId?: string): Promise<void> {
    const response = await this.libraryRequest<{ job_id: string }>("score_export", { ...clone(request), ...(retryJobId ? { retry_job_id: retryJobId } : {}), operation_id: uid() });
    assert(typeof response.job_id === "string" && response.job_id.length > 0, "未获得谱面导出任务标识；可刷新历史查看原固定任务");
    const job = await this.libraryRequest<NotationExportJob>("job_status", { job_id: response.job_id });
    // The saved task may outlive a view change. Never publish its reply into another project.
    if (this.state.project?.id !== request.project_id || this.nativeViewEpoch !== epoch) return;
    assert(job.job_id === response.job_id, "服务返回了其他谱面导出任务");
    const binding = this.notationBindingFromJob(job, this.state.project);
    const wanted: NotationExportBinding = { projectId: request.project_id, branchId, documentId, request };
    assert(this.notationRequestIdentity(binding) === this.notationRequestIdentity(wanted), "服务未保存本次固定谱面请求");
    const session: NotationExportSession = { token: uid(), binding, job, error: "" };
    this.patch({ notationExport: session });
    try { await this.waitNativeJob(job.job_id, undefined, value => this.observeNotationJob(session, epoch, value)); }
    finally { if (this.state.project?.id === request.project_id && this.nativeViewEpoch === epoch) await this.refreshNotationExportJobs(); }
  }
  async exportNoteNotation(options: MusicXmlOptions, includePdf: boolean): Promise<void> {
    if (this.notationMutation) { this.report("已有谱面导出请求正在处理，请查看当前任务"); return; }
    const selected = this.state.project, epoch = this.nativeViewEpoch, branchId = selected?.activeBranchId, documentId = selected ? working(selected).noteDocument?.id : undefined;
    const same = () => !!selected && this.state.project?.id === selected.id && this.nativeViewEpoch === epoch && this.state.project.activeBranchId === branchId && working(this.state.project).noteDocument?.id === documentId;
    this.notationMutation = true; this.patch({ notationPreparing: true, error: "" });
    try { await this.task(includePdf ? "固定版本导出 MusicXML 与 PDF" : "固定版本导出 MusicXML", async () => {
      try {
        assert(this.desktop && selected && documentId, "请先在桌面版创建音符文档");
        const current = this.state.notationExport;
        assert(!current || ["completed", "failed", "cancelled", "interrupted"].includes(current.job.status), "当前谱面任务尚未结束，请先查看或取消", "conflict");
        assert(typeof includePdf === "boolean", "谱面导出格式无效");
        const captured = clone(options); serializeMusicXml(working(selected).noteDocument, captured);
        await this.saveNow(); assert(same() && this.state.project!.version === selected.version, "工程、分支或文档已变化，请重新导出", "conflict");
        if (includePdf) { const engine = await this.refreshScoreEngine(); assert(engine.state === "ready", engine.state === "unavailable" ? engine.reason : "谱面引擎未就绪"); }
        const fixed = await this.nativeMutation(async () => {
          assert(same() && this.state.project!.version === selected.version, "固定前工程已变化，请重新导出", "conflict");
          const snapshot = await this.libraryRequest<DesktopProject & { value: string }>("ui_command", { project_id: selected.id, expected_generation: selected.version,
            type: "revision.snapshot", params: { name: "谱面导出固定来源" }, operation_id: uid() });
          const revision = snapshot.project.revisions.find(r => r.id === snapshot.value);
          assert(snapshot.project.id === selected.id && snapshot.project.activeBranchId === branchId && revision?.kind === "snapshot" && revision.branchId === branchId &&
            revision.composition.noteDocument?.id === documentId, "未获得所选分支与音符文档的固定版本");
          serializeMusicXml(revision.composition.noteDocument, captured);
          assert(same(), "已切换工程、分支或文档；固定来源保留，请重新导出", "conflict");
          await this.acceptNative(snapshot, same); assert(same(), "已切换工程，固定来源保留", "conflict");
          return { revisionId: snapshot.value, generation: snapshot.project.version };
        }, same);
        const destination = await this.libraryRequest<{ cancelled?: boolean; directory?: string; name?: string }>("choose_export", { name: `${selected.name}-谱面.musicxml` });
        if (destination.cancelled) throw new WorkbenchError("cancelled", "已取消谱面保存选择");
        assert(same() && this.state.project!.version === fixed.generation, "保存选择期间工程已变化；固定来源保留，请重新导出", "conflict");
        assert(destination.directory && destination.name, "尚未批准谱面输出位置");
        await this.submitNotation({ format: "notation", include_pdf: includePdf, notation: { ...captured, layout_preset: "a4-portrait-v1" },
          project_id: selected.id, revision_id: fixed.revisionId, expected_generation: fixed.generation, output_directory: destination.directory, output_name: destination.name }, branchId!, documentId, epoch);
      } catch (error) { if (same()) throw error; }
    }, false); } finally { this.notationMutation = false; this.patch({ notationPreparing: false }); }
  }
  async retryNotationExport(): Promise<void> {
    if (this.notationMutation) { this.report("已有谱面导出请求正在处理"); return; }
    const session = this.state.notationExport, project = this.state.project, epoch = this.nativeViewEpoch;
    if (!session || !project || project.id !== session.binding.projectId) return;
    const sameView = () => this.state.project?.id === project.id && this.nativeViewEpoch === epoch && this.state.notationExport?.token === session.token;
    const same = () => sameView() && this.state.project!.activeBranchId === session.binding.branchId &&
      working(this.state.project!).noteDocument?.id === session.binding.documentId;
    this.notationMutation = true; this.patch({ notationPreparing: true, error: "" });
    try { await this.task("显式重试原固定谱面任务", async () => {
      try {
        assert(["failed", "cancelled", "interrupted"].includes(session.job.status), "仅失败、取消或中断的原任务可重试");
        assert(same(), "请回到原固定分支与音符文档后重试", "conflict");
        await this.saveNow(); assert(same(), "工程已切换，未提交重试", "conflict");
        const generation = this.state.project!.version, request = clone(session.binding.request);
        if (request.include_pdf) { const engine = await this.refreshScoreEngine(); assert(engine.state === "ready", engine.state === "unavailable" ? engine.reason : "谱面引擎未就绪"); }
        const destination = await this.libraryRequest<{ cancelled?: boolean; directory?: string; name?: string }>("choose_export", { name: request.output_name, retry_job_id: session.job.job_id });
        if (destination.cancelled) throw new WorkbenchError("cancelled", "已取消原谱面目标批准");
        const folder = (s: string) => s.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
        assert(destination.directory && destination.name === request.output_name && folder(destination.directory) === folder(request.output_directory), "重试必须重新批准原目录和原文件名；未创建新快照或覆盖成果");
        assert(same() && this.state.project!.version === generation, "批准期间工程已变化，请重新查看原任务", "conflict");
        await this.submitNotation({ ...request, expected_generation: generation }, session.binding.branchId, session.binding.documentId, epoch, session.job.job_id);
      } catch (error) {
        if (sameView()) { this.patch({ notationExport: { ...session, error: error instanceof Error ? error.message : String(error) } }); throw error; }
      }
    }, false); } finally { this.notationMutation = false; this.patch({ notationPreparing: false }); }
  }
  private noteReferenceRetainKey(projectId: string, libraryId: string, jobId: string): string {
    return JSON.stringify([libraryId, projectId, jobId]);
  }
  private retainedNoteReference(project: Project, libraryId: string, jobId: string): NoteReferenceRetention | undefined {
    const record = project.noteReferenceRetentions?.find(r => r.sourceLibraryId === libraryId && r.sourceJobId === jobId);
    if (!record) return undefined;
    const wav = project.assets[record.wavAssetId], manifest = project.assets[record.manifestAssetId];
    assert(wav?.kind === "audio" && wav.hash === record.wavHash && wav.size === record.wavBytes &&
      manifest?.kind === "score" && manifest.mime === NOTE_REFERENCE_MANIFEST_MIME &&
      manifest.hash === record.manifestHash && manifest.size === record.manifestBytes,
      "持久回库记录与两份托管素材不一致，不能显示已保存", "corrupt_package");
    return record;
  }
  getNoteReferenceRetentionState(jobId: string): NoteReferenceRetainState {
    const project = this.state.project, libraryId = this.state.desktopStatus?.library_id ?? "";
    const empty: NoteReferenceRetainState = { projectId: project?.id ?? "", libraryId, jobId, status: "idle", error: "" };
    if (!project || !libraryId) return empty;
    try {
      // Project projections were accepted only after strict managed-pair byte verification.
      const record = this.retainedNoteReference(project, libraryId, jobId);
      if (record) return { ...empty, status: "saved", record };
    } catch (error) { return { ...empty, status: "failed", error: error instanceof Error ? error.message : String(error) }; }
    const pending = this.noteReferenceRetainIntents.get(this.noteReferenceRetainKey(project.id, libraryId, jobId))?.state;
    const visible = this.state.noteReferenceRetention;
    const state = pending ?? (visible?.projectId === project.id && visible.libraryId === libraryId && visible.jobId === jobId ? visible : empty);
    // Cached UI success alone can never replace the current persistent pair record.
    return state.status === "saved" ? { ...state, status: "commit_unknown", record: undefined,
      error: "当前工程尚无对应的持久回库记录，请核对素材库状态。" } : state;
  }
  async retainNoteReference(jobId: string): Promise<void> {
    const selected = this.state.project, view = this.noteReferenceView(), libraryId = this.state.desktopStatus?.library_id;
    if (!selected || !view || !libraryId || !this.desktop) { this.report("请先在桌面版打开工程并读取当前素材库身份"); return; }
    if (this.getNoteReferenceRetentionState(jobId).status === "saved") return;
    const key = this.noteReferenceRetainKey(selected.id, libraryId, jobId);
    let intent = this.noteReferenceRetainIntents.get(key);
    if (intent?.inFlight) return;
    const sameContext = () => this.sameNoteReferenceView(view) && this.state.desktopStatus?.library_id === libraryId;
    const publish = () => { if (sameContext() && intent) this.patch({ noteReferenceRetention: { ...intent.state } }); };
    try {
      const session = this.state.noteReferenceExport;
      assert(session?.job.job_id === jobId && session.job.status === "completed" && !session.error,
        "请先明确查看一个完整导出的参考 WAV 任务");
      const fixedBinding = this.noteReferenceBindingFromJob(session.job, selected);
      assert(this.noteReferenceRequestIdentity(fixedBinding) === this.noteReferenceRequestIdentity(session.binding),
        "所选参考任务的固定文档或请求已变化，未发送回库请求", "conflict");
      if (!intent) {
        intent = { request: Object.freeze({ project_id: selected.id, job_id: jobId, expected_generation: selected.version, operation_id: uid() }),
          state: { projectId: selected.id, libraryId, jobId, status: "idle", error: "" }, inFlight: false, sent: false };
        intent.state.operationId = intent.request.operation_id;
        this.noteReferenceRetainIntents.set(key, intent);
      }
      const own = intent;
      own.inFlight = true; own.state = { ...own.state, status: "saving", error: "" }; publish();
      await this.nativeMutation(async () => {
        assert(sameContext() && this.state.project?.version === selected.version,
          "排队期间工程、分支或文档已变化，未发送回库请求", "conflict");
        const generationBeforeRead = this.state.project.version;
        own.sent = true;
        // This one new call preserves structured errors; the shared libraryRequest is unchanged.
        const response = await window.shengxu!.call("note_reference_retain", clone(own.request));
        if (!response.ok) throw new NoteReferenceRetainRequestError(response.error.code, response.error.message);
        const reply = response.value as NoteReferenceRetainReply;
        assert(reply && reply.project?.id === selected.id && Number.isSafeInteger(reply.generation) &&
          reply.generation === reply.project.version && typeof reply.canUndo === "boolean" && typeof reply.canRedo === "boolean" &&
          reply.value?.source_job_id === jobId && typeof reply.value.retention_id === "string" &&
          typeof reply.value.wav_asset_id === "string" && typeof reply.value.manifest_asset_id === "string" &&
          typeof reply.value.already_retained === "boolean", "回库回复的持久记录或工程身份无法核定");
        const returned = this.retainedNoteReference(validateProject(reply.project), libraryId, jobId);
        const manifestName = session.binding.request.output_name.slice(0, -4) + "-note-reference-manifest.json";
        const exportedManifest = session.job.result?.outputs?.[manifestName];
        const originalManifestBytes = new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(session.job.result?.manifest), null, 2) + "\n");
        const originalManifest = probeNoteReferenceManifest(originalManifestBytes), m = originalManifest.manifest;
        assert(session.binding.request.render_policy?
          m.format===BOUNDED_REFERENCE_EXPORT_FORMAT&&m.renderPolicy===session.binding.request.render_policy:
          m.format==='shengxu-fixed-note-reference-wav/1','原参考任务的计算策略与来源清单不一致');
        const fixedRevision = selected.revisions.find(r => r.id === session.binding.request.revision_id)!;
        assert(exportedManifest && originalManifest.sha256 === exportedManifest.hash && originalManifestBytes.length === exportedManifest.bytes &&
          m.projectId === selected.id && JSON.stringify(noteReferenceCanonical(m.revision)) === JSON.stringify(noteReferenceCanonical(noteReferenceRevisionIdentity(fixedRevision))) &&
          JSON.stringify(noteReferenceCanonical(m.sourceDocument)) === JSON.stringify(noteReferenceCanonical(fixedRevision.composition.noteDocument)) &&
          m.range.requestedStartSec === session.binding.request.start_sec && m.range.requestedEndSec === session.binding.request.end_sec &&
          m.request.timbreVersion === session.binding.request.timbre_version && m.request.encoding === session.binding.request.encoding &&
          m.wav.sha256 === session.job.artifact?.hash && m.wav.bytes === session.job.artifact?.bytes,
          "原参考任务的完整规范清单与固定文档或双成果凭据不一致");
        assert(returned?.id === reply.value.retention_id && returned.wavAssetId === reply.value.wav_asset_id &&
          returned.manifestAssetId === reply.value.manifest_asset_id && returned.revisionId === session.binding.request.revision_id &&
          returned.sourceArtifactId === session.job.job_id && returned.requestHash === m.request.requestHash &&
          returned.documentHash === m.request.documentHash && returned.startFrame === m.range.startFrame && returned.endFrame === m.range.endFrame &&
          returned.documentId === session.binding.documentId && returned.startSec === session.binding.request.start_sec &&
          returned.endSec === session.binding.request.end_sec && returned.encoding === session.binding.request.encoding &&
          returned.timbreVersion === session.binding.request.timbre_version && returned.wavHash === session.job.artifact?.hash &&
          returned.wavBytes === session.job.artifact?.bytes && returned.manifestHash === exportedManifest?.hash &&
          returned.manifestBytes === exportedManifest?.bytes, "回库回复未包含与原任务一致的完整持久双素材记录");
        if(session.binding.request.render_policy)assert(returned&&
          (returned as unknown as Record<string,unknown>).format===BOUNDED_REFERENCE_RETENTION_FORMAT&&
          (returned as unknown as Record<string,unknown>).renderPolicy===session.binding.request.render_policy,'新参考任务的持久记录缺少原计算策略');
        const canPublish = () => sameContext() && this.state.project?.version === generationBeforeRead;
        if (!canPublish()) { own.state = { ...own.state, status: "commit_unknown", error: "保存回复已到达，但视图已变化；回原工程核对持久记录。" }; return; }
        const repliedDocument = working(reply.project).noteDocument;
        assert(reply.project.activeBranchId === view.branchId &&
          (repliedDocument ? JSON.stringify(repliedDocument) : null) === view.documentContent,
          "回库回复改变了当前分支或音符文档，未投影到当前编辑");
        await this.acceptNative(reply, canPublish);
        const current = this.state.project;
        const retained = sameContext() && current ? this.retainedNoteReference(current, libraryId, jobId) : undefined;
        if (retained?.id === returned.id) own.state = { ...own.state, status: "saved", error: "", record: retained };
        else own.state = { ...own.state, status: "commit_unknown", error: "回库提交尚未在当前已验证工程中确认，请核对状态。" };
        publish();
      }, sameContext);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (intent) { intent.state = { ...intent.state, status: intent.sent ? "commit_unknown" : "failed", error: text,
        errorCode: error instanceof NoteReferenceRetainRequestError ? error.code : undefined }; publish(); }
      else if (sameContext()) this.patch({ noteReferenceRetention: { projectId: selected.id, libraryId, jobId, status: "failed", error: text } });
    } finally { if (intent) { intent.inFlight = false; publish(); } }
  }
  async refreshNoteReferenceRetention(jobId: string): Promise<void> {
    const selected = this.state.project, view = this.noteReferenceView(), libraryId = this.state.desktopStatus?.library_id;
    if (!selected || !view || !libraryId || !this.desktop || this.nativePending || this.nativeActivating) return;
    const canPublish = () => this.sameNoteReferenceView(view) && this.state.desktopStatus?.library_id === libraryId &&
      this.state.project?.version === selected.version && !this.nativePending && !this.nativeActivating;
    try {
      const result = await this.libraryRequest<DesktopProject>("project_read", { project_id: selected.id });
      if (!canPublish()) return;
      const document = working(result.project).noteDocument;
      assert(result.project.id === selected.id && result.project.activeBranchId === view.branchId &&
        (document ? JSON.stringify(document) : null) === view.documentContent,
        "核对回复的工程、分支或文档已变化，未替换当前编辑");
      await this.acceptNative(result, canPublish);
      if (this.sameNoteReferenceView(view) && this.state.desktopStatus?.library_id === libraryId)
        this.patch({ noteReferenceRetention: this.getNoteReferenceRetentionState(jobId) });
    } catch (error) {
      if (canPublish()) {
        const state = { ...this.getNoteReferenceRetentionState(jobId), error: error instanceof Error ? error.message : String(error) };
        const intent = this.noteReferenceRetainIntents.get(this.noteReferenceRetainKey(selected.id, libraryId, jobId));
        if (intent) intent.state = state;
        this.patch({ noteReferenceRetention: state });
      }
    }
  }
  private noteReferenceView(): NoteReferenceView | null {
    const project = this.state.project;
    if (!project) return null;
    const document = working(project).noteDocument;
    return { projectId: project.id, branchId: project.activeBranchId, documentId: document?.id ?? null,
      documentContent: document ? JSON.stringify(document) : null, epoch: this.nativeViewEpoch };
  }
  private sameNoteReferenceView(view: NoteReferenceView | null): boolean {
    const current = this.noteReferenceView();
    return !!view && !!current && current.projectId === view.projectId && current.branchId === view.branchId &&
      current.documentId === view.documentId && current.documentContent === view.documentContent && current.epoch === view.epoch;
  }
  private noteReferenceRange(duration: number, start: number, end: number): void {
    assert(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && end <= duration && end - start <= 600 &&
      Math.round(end * 48000) > Math.round(start * 48000) && Math.round(end * 48000) - Math.round(start * 48000) <= 28800000,
      "参考 WAV 范围须在文档内、大于0且最多600秒，并至少包含一个48kHz采样帧");
  }
  private noteReferenceBindingFromJob(job: NoteReferenceExportJob, project: Project): NoteReferenceExportBinding {
    const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9-]{1,100}$/.test(value);
    const request = job?.request, revision = project.revisions.find(item => item.id === request?.revision_id), document = revision?.composition.noteDocument;
    assert(job && id(job.job_id) && job.kind === "score_export" && job.project_id === project.id &&
      ["queued", "running", "cancel_requested", "completed", "failed", "cancelled", "interrupted"].includes(job.status) &&
      request?.format === "reference_wav" && request.project_id === project.id && job.revision_id === request.revision_id &&
      id(request.revision_id) && Number.isSafeInteger(request.expected_generation) && request.expected_generation >= 0 && request.expected_generation <= project.version &&
      revision && project.branches.some(branch => branch.id === revision.branchId) && document &&
      request.timbre_version === "shengxu-fixed-harmonic-reference/1" && request.encoding === "pcm16" &&
      (!Object.hasOwn(request,'render_policy')||request.render_policy===BOUNDED_REFERENCE_RENDER_POLICY) &&
      typeof request.output_directory === "string" && !!request.output_directory.trim() && typeof request.output_name === "string" &&
      request.output_name.length <= 100 && /^[^\\/:*?"<>|]+\.wav$/.test(request.output_name)&&!hasAsciiControl(request.output_name) &&
      !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(request.output_name),
      "参考 WAV 任务的固定工程、版本、音符文档或原请求无效，未采用");
    this.noteReferenceRange(document.durationSec, request.start_sec, request.end_sec);
    if (job.status === "completed") {
      // A first history read has no earlier session binding to catch a removed
      // policy. Detect new-format markers before choosing the legacy path.
      if(hasBoundedReferenceManifest(job.result?.manifest))
        assert(request.render_policy===BOUNDED_REFERENCE_RENDER_POLICY,
          '长片段任务的原请求缺少同一计算策略，未采用完整来源清单');
      if(request.render_policy){
        const bytes=new TextEncoder().encode(JSON.stringify(noteReferenceCanonical(job.result?.manifest),null,2)+'\n');
        const probed=probeNoteReferenceManifest(bytes),m=probed.manifest;
        assert(m.format===BOUNDED_REFERENCE_EXPORT_FORMAT&&m.renderPolicy===request.render_policy&&
          m.request.renderPolicy===request.render_policy&&m.projectId===project.id&&m.revision.id===request.revision_id&&
          JSON.stringify(noteReferenceCanonical(m.revision))===JSON.stringify(noteReferenceCanonical(noteReferenceRevisionIdentity(revision)))&&
          JSON.stringify(noteReferenceCanonical(m.sourceDocument))===JSON.stringify(noteReferenceCanonical(document))&&
          m.range.requestedStartSec===request.start_sec&&m.range.requestedEndSec===request.end_sec&&
          m.request.timbreVersion===request.timbre_version&&m.request.encoding===request.encoding&&
          m.wav.sha256===job.result?.outputs?.[request.output_name]?.hash&&
          m.wav.bytes===job.result?.outputs?.[request.output_name]?.bytes&&
          probed.sha256===job.result?.outputs?.[request.output_name.slice(0,-4)+'-note-reference-manifest.json']?.hash&&
          bytes.length===job.result?.outputs?.[request.output_name.slice(0,-4)+'-note-reference-manifest.json']?.bytes,
          '长片段任务尚未返回同一计算策略的完整来源清单');
      }
      const prefix = request.output_name.slice(0, -4), names = [request.output_name, prefix + "-note-reference-manifest.json"], outputs = job.result?.outputs;
      const pathKey = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
      const target = (name: string) => pathKey(request.output_directory) + "/" + name.toLowerCase();
      const wavBytes = 44 + (Math.round(request.end_sec * 48000) - Math.round(request.start_sec * 48000)) * 4;
      assert(outputs && !Array.isArray(outputs) && Object.keys(outputs).length === 2 && names.every((name, index) => {
        const output = outputs[name];
        return output && typeof output.path === "string" && pathKey(output.path) === target(name) &&
          typeof output.hash === "string" && /^[a-f0-9]{64}$/.test(output.hash) && Number.isSafeInteger(output.bytes) &&
          (index === 0 ? output.bytes === wavBytes && output.bytes <= 34560044 : output.bytes > 0 && output.bytes <= 8 * 1024 ** 2);
      }) && job.artifact && job.artifact.revision_id === request.revision_id && typeof job.artifact.path === "string" &&
        pathKey(job.artifact.path) === target(names[0]) && job.artifact.hash === outputs[names[0]].hash && job.artifact.bytes === wavBytes,
        "服务尚未返回完整固定 WAV 与来源清单的保存凭据；未确认已保存");
    }
    return { projectId: project.id, branchId: revision.branchId, documentId: document.id, documentContent: JSON.stringify(document),
      request: { format: "reference_wav", project_id: request.project_id, revision_id: request.revision_id, expected_generation: request.expected_generation,
        output_directory: request.output_directory, output_name: request.output_name, start_sec: request.start_sec, end_sec: request.end_sec,
        timbre_version: request.timbre_version, encoding: request.encoding,
        ...(request.render_policy?{render_policy:request.render_policy}:{}) } };
  }
  private noteReferenceRequestIdentity(binding: NoteReferenceExportBinding): string {
    return JSON.stringify(binding, (_key, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
  }
  private invalidateNoteReferenceObservations(): void { ++this.noteReferenceObservationEpoch; }
  private beginNoteReferenceObservation(): NoteReferenceObservation {
    return { epoch: this.noteReferenceObservationEpoch, order: ++this.noteReferenceObservationOrder };
  }
  private noteReferenceTerminal(status: NoteReferenceExportJob["status"]): boolean {
    return ["completed", "failed", "cancelled", "interrupted"].includes(status);
  }
  private currentNoteReferenceSession(session: NoteReferenceExportSession, view: NoteReferenceView): NoteReferenceExportSession | null {
    const current = this.state.noteReferenceExport;
    return this.sameNoteReferenceView(view) && current?.token === session.token && current.job.job_id === session.job.job_id ? current : null;
  }
  private noteReferenceObservationError(session: NoteReferenceExportSession, view: NoteReferenceView, observation: NoteReferenceObservation, error: unknown): void {
    const current = this.currentNoteReferenceSession(session, view);
    if (!current || this.noteReferenceTerminal(current.job.status) || observation.epoch !== this.noteReferenceObservationEpoch || observation.order < this.noteReferenceAppliedOrder) return;
    this.noteReferenceAppliedOrder = observation.order;
    this.patch({ noteReferenceExport: { ...current, error: error instanceof Error ? error.message : String(error) } });
  }
  private async observeNoteReferenceJob(session: NoteReferenceExportSession, view: NoteReferenceView): Promise<NoteReferenceExportJob> {
    // Capture before job_status starts, including the reference-specific wait loop.
    const observation = this.beginNoteReferenceObservation();
    try {
      const job = await this.libraryRequest<NoteReferenceExportJob>("job_status", { job_id: session.job.job_id });
      assert(job?.job_id === session.job.job_id, "服务返回了其他参考 WAV 任务，未采用");
      const current = this.currentNoteReferenceSession(session, view);
      if (!current) return job;
      const binding = this.noteReferenceBindingFromJob(job, this.state.project!);
      assert(this.noteReferenceRequestIdentity(binding) === this.noteReferenceRequestIdentity(current.binding), "固定参考 WAV 请求或来源已变化，未采用结果");
      // A strictly verified completion outranks request order, including recovery
      // of an earlier failed/unknown commit. Other terminal states are sticky.
      if (current.job.status === "completed" || this.noteReferenceTerminal(current.job.status) && job.status !== "completed") return current.job;
      if (!this.noteReferenceTerminal(job.status) && (observation.epoch !== this.noteReferenceObservationEpoch || observation.order < this.noteReferenceAppliedOrder)) return current.job;
      this.noteReferenceAppliedOrder = Math.max(this.noteReferenceAppliedOrder, observation.order);
      this.patch({ noteReferenceExport: { ...current, job, error: "" } });
      return job;
    } catch (error) {
      const current = this.currentNoteReferenceSession(session, view);
      if (current && (this.noteReferenceTerminal(current.job.status) || observation.epoch !== this.noteReferenceObservationEpoch || observation.order < this.noteReferenceAppliedOrder)) return current.job;
      this.noteReferenceObservationError(session, view, observation, error);
      throw error;
    }
  }
  private async waitNoteReferenceJob(session: NoteReferenceExportSession, view: NoteReferenceView): Promise<void> {
    for (;;) {
      const observed = await this.observeNoteReferenceJob(session, view), current = this.currentNoteReferenceSession(session, view);
      const job = current && this.noteReferenceTerminal(current.job.status) ? current.job : observed;
      if (job.status === "completed") return;
      if (job.status === "cancelled") throw new WorkbenchError("cancelled", job.error?.message ?? "参考 WAV 导出已取消");
      if (job.status === "interrupted" || job.status === "failed") throw new Error(job.error?.message ?? "参考 WAV 任务未完成，未报告已保存");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  async refreshNoteReferenceExport(): Promise<void> {
    const session = this.state.noteReferenceExport, view = this.noteReferenceView();
    if (!session || !view || view.projectId !== session.binding.projectId) return;
    try { await this.observeNoteReferenceJob(session, view); }
    catch { /* Current errors were recorded by the observation; stale errors cannot replace terminal evidence. */ }
  }
  async refreshNoteReferenceExportJobs(limit = 20): Promise<void> {
    const project = this.state.project, view = this.noteReferenceView(), read = ++this.noteReferenceHistoryRead;
    if (!this.desktop || !project || !view) return;
    const same = () => this.sameNoteReferenceView(view) && read === this.noteReferenceHistoryRead;
    const prior = this.state.noteReferenceExportHistory;
    this.patch({ noteReferenceExportHistory: { projectId: project.id, items: prior?.projectId === project.id ? prior.items : [], hasMore: false, loading: true, error: "" } });
    try {
      assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 20, "历史任务读取数量须为1—20");
      const history = await this.libraryRequest<{ project_id: string; has_more: boolean; items: NoteReferenceExportJob[] }>("score_export_jobs", { project_id: project.id, format: "reference_wav", limit });
      if (!same()) return;
      assert(history?.project_id === project.id && typeof history.has_more === "boolean" && Array.isArray(history.items) && history.items.length <= limit, "参考 WAV 历史的工程或数量无效");
      const ids = new Set<string>();
      for (const job of history.items) { this.noteReferenceBindingFromJob(job, project); assert(!ids.has(job.job_id), "参考 WAV 历史包含重复任务"); ids.add(job.job_id); }
      if (same()) this.patch({ noteReferenceExportHistory: { projectId: project.id, items: history.items, hasMore: history.has_more, loading: false, error: "" } });
    } catch (error) { if (same()) this.patch({ noteReferenceExportHistory: { ...this.state.noteReferenceExportHistory!, loading: false, error: error instanceof Error ? error.message : String(error) } }); }
  }
  async restoreNoteReferenceExportJob(jobId: string): Promise<void> {
    const project = this.state.project, view = this.noteReferenceView(), token = this.state.noteReferenceExport?.token;
    const same = () => this.sameNoteReferenceView(view) && this.state.noteReferenceExport?.token === token;
    this.invalidateNoteReferenceObservations();
    await this.task("查看固定音符参考 WAV 任务", async () => {
      try {
        assert(this.desktop && project && view, "请先在桌面版打开工程");
        const current = this.state.noteReferenceExport;
        assert(!current || current.binding.projectId !== project.id || current.job.job_id === jobId ||
          ["completed", "failed", "cancelled", "interrupted"].includes(current.job.status), "当前参考 WAV 任务尚未结束，请先查看或取消它", "conflict");
        const job = await this.libraryRequest<NoteReferenceExportJob>("job_status", { job_id: jobId });
        if (!same()) return;
        assert(job?.job_id === jobId, "服务返回了其他历史任务");
        const binding = this.noteReferenceBindingFromJob(job, project);
        const latest = this.state.noteReferenceExport;
        let restoredJob = job, restoredBinding = binding;
        if (latest?.job.job_id === jobId && latest.token === token) {
          assert(this.noteReferenceRequestIdentity(binding) === this.noteReferenceRequestIdentity(latest.binding), "历史任务的固定请求已变化，未采用");
          if (latest.job.status === "completed" || this.noteReferenceTerminal(latest.job.status) && job.status !== "completed") {
            restoredJob = latest.job; restoredBinding = latest.binding;
          }
        }
        if (same()) { this.invalidateNoteReferenceObservations(); this.patch({ noteReferenceExport: { token: uid(), binding: restoredBinding, job: restoredJob, error: "", fromHistory: true } }); }
      } catch (error) { if (same()) throw error; }
    }, false);
  }
  async cancelNoteReferenceExport(): Promise<void> {
    const session = this.state.noteReferenceExport, view = this.noteReferenceView();
    if (!session || !view || view.projectId !== session.binding.projectId) return;
    this.invalidateNoteReferenceObservations();
    const cancellation = this.beginNoteReferenceObservation();
    try {
      assert(["queued", "running", "cancel_requested"].includes(session.job.status), "该参考 WAV 任务已经结束");
      await this.libraryRequest("job_cancel", { job_id: session.job.job_id });
      if (this.sameNoteReferenceView(view)) await this.observeNoteReferenceJob(session, view);
    } catch (error) { this.noteReferenceObservationError(session, view, cancellation, error); }
  }
  private async submitNoteReference(request: NoteReferenceExportRequest, branchId: string, documentId: string, documentContent: string, view: NoteReferenceView, retryJobId?: string): Promise<void> {
    const previousToken = this.state.noteReferenceExport?.token;
    const same = () => this.sameNoteReferenceView(view) && this.state.noteReferenceExport?.token === previousToken;
    this.invalidateNoteReferenceObservations();
    const response = await this.libraryRequest<{ job_id: string }>("score_export", { ...clone(request), ...(retryJobId ? { retry_job_id: retryJobId } : {}), operation_id: uid() });
    if (!same()) return;
    assert(response && typeof response.job_id === "string" && response.job_id.length > 0, "未获得参考 WAV 任务标识；可刷新历史查看固定任务");
    const job = await this.libraryRequest<NoteReferenceExportJob>("job_status", { job_id: response.job_id });
    if (!same()) return;
    assert(job?.job_id === response.job_id, "服务返回了其他参考 WAV 导出任务");
    const binding = this.noteReferenceBindingFromJob(job, this.state.project!);
    assert(this.noteReferenceRequestIdentity(binding) === this.noteReferenceRequestIdentity({ projectId: request.project_id, branchId, documentId, documentContent, request }), "服务未保存本次固定音符参考 WAV 请求");
    const session: NoteReferenceExportSession = { token: uid(), binding, job, error: "" };
    this.invalidateNoteReferenceObservations();
    this.patch({ noteReferenceExport: session });
    try { await this.waitNoteReferenceJob(session, view); }
    finally { if (this.sameNoteReferenceView(view)) await this.refreshNoteReferenceExportJobs(); }
  }
  async exportNoteReferenceWav(startSec: number, endSec: number, bounded=false): Promise<void> {
    if (this.noteReferenceMutation) { this.report("已有参考 WAV 请求正在处理，请查看当前任务"); return; }
    const selected = this.state.project, view = this.noteReferenceView();
    const same = () => this.sameNoteReferenceView(view);
    this.noteReferenceMutation = true; this.patch({ noteReferencePreparing: true, error: "" });
    try { await this.task("请求保存固定音符参考 WAV", async () => {
      try {
        assert(this.desktop && selected && view?.documentId && view.documentContent, "请先在桌面版创建音符文档");
        const document = working(selected).noteDocument!;
        assert(typeof bounded==='boolean','参考WAV计算方式无效');
        this.noteReferenceRange(document.durationSec, startSec, endSec);
        const current = this.state.noteReferenceExport;
        assert(!current || ["completed", "failed", "cancelled", "interrupted"].includes(current.job.status), "当前参考 WAV 任务尚未结束，请先查看或取消", "conflict");
        await this.saveNow(); assert(same() && this.state.project!.version === selected.version, "工程、分支或音符内容已变化，请重新保存参考 WAV", "conflict");
        const fixed = await this.nativeMutation(async () => {
          assert(same() && this.state.project!.version === selected.version, "固定前工程或音符已变化，请重新保存", "conflict");
          const snapshot = await this.libraryRequest<DesktopProject & { value: string }>("ui_command", { project_id: selected.id, expected_generation: selected.version,
            type: "revision.snapshot", params: { name: "音符参考 WAV 固定来源" }, operation_id: uid() });
          const revision = snapshot.project.revisions.find(item => item.id === snapshot.value), fixedDocument = revision?.composition.noteDocument;
          assert(snapshot.project.id === selected.id && snapshot.project.activeBranchId === view.branchId && revision?.kind === "snapshot" && revision.branchId === view.branchId &&
            fixedDocument?.id === view.documentId && JSON.stringify(fixedDocument) === view.documentContent, "未获得所选分支与完整音符内容的固定版本");
          assert(same() && this.state.project!.version === selected.version, "快照返回期间音符已变化；固定来源保留，未替换当前内容", "conflict");
          await this.acceptNative(snapshot, () => same() && this.state.project!.version === selected.version);
          assert(same() && this.state.project!.version === snapshot.project.version, "已切换或编辑音符，固定来源保留，请重新保存", "conflict");
          return { revisionId: snapshot.value, generation: snapshot.project.version };
        }, same);
        const destination = await this.libraryRequest<{ cancelled?: boolean; directory?: string; name?: string }>("choose_export", { name: `${selected.name}-音符参考.wav` });
        if (destination.cancelled) throw new WorkbenchError("cancelled", "已取消参考 WAV 保存选择");
        assert(same() && this.state.project!.version === fixed.generation, "保存选择期间工程或音符已变化；固定来源保留，请重新保存", "conflict");
        assert(destination.directory && destination.name, "尚未批准参考 WAV 输出位置");
        await this.submitNoteReference({ format: "reference_wav", project_id: selected.id, revision_id: fixed.revisionId, expected_generation: fixed.generation,
          output_directory: destination.directory, output_name: destination.name, start_sec: startSec, end_sec: endSec,
          timbre_version: "shengxu-fixed-harmonic-reference/1", encoding: "pcm16",
          ...(bounded?{render_policy:BOUNDED_REFERENCE_RENDER_POLICY}:{}) }, view.branchId, view.documentId, view.documentContent, view);
      } catch (error) { if (same()) throw error; }
    }, false); } finally { this.noteReferenceMutation = false; this.patch({ noteReferencePreparing: false }); }
  }
  async retryNoteReferenceExport(): Promise<void> {
    if (this.noteReferenceMutation) { this.report("已有参考 WAV 请求正在处理"); return; }
    const session = this.state.noteReferenceExport, project = this.state.project, view = this.noteReferenceView();
    if (!session || !project || !view || project.id !== session.binding.projectId) return;
    const same = () => this.sameNoteReferenceView(view) && this.state.noteReferenceExport?.token === session.token && this.state.noteReferenceExport.job.status !== "completed";
    this.invalidateNoteReferenceObservations();
    this.noteReferenceMutation = true; this.patch({ noteReferencePreparing: true, error: "" });
    try { await this.task("请求重试原固定音符参考 WAV", async () => {
      try {
        assert(["failed", "cancelled", "interrupted"].includes(session.job.status), "仅失败、取消或中断的原任务可重试");
        assert(view.branchId === session.binding.branchId && view.documentId === session.binding.documentId, "请回到原任务分支与音符文档后明确重试", "conflict");
        await this.saveNow(); assert(same(), "音符或视图已变化，未提交重试", "conflict");
        const generation = this.state.project!.version, request = clone(session.binding.request);
        const destination = await this.libraryRequest<{ cancelled?: boolean; directory?: string; name?: string }>("choose_export", { name: request.output_name, retry_job_id: session.job.job_id });
        if (destination.cancelled) throw new WorkbenchError("cancelled", "已取消原参考 WAV 目标批准");
        const folder = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
        assert(destination.directory && destination.name === request.output_name && folder(destination.directory) === folder(request.output_directory), "重试必须重新批准原目录和文件名；原固定快照与范围保持");
        assert(same() && this.state.project!.version === generation, "批准期间工程或音符已变化，请重新查看原任务", "conflict");
        await this.submitNoteReference({ ...request, expected_generation: generation }, session.binding.branchId, session.binding.documentId, session.binding.documentContent, view, session.job.job_id);
      } catch (error) { if (same()) { const current = this.state.noteReferenceExport!; this.patch({ noteReferenceExport: { ...current, error: error instanceof Error ? error.message : String(error) } }); throw error; } }
    }, false); } finally { this.noteReferenceMutation = false; this.patch({ noteReferencePreparing: false }); }
  }
  async exportNoteMidi() {
    const selectedProjectId = this.state.project?.id;
    const selectedBranchId = this.state.project?.activeBranchId;
    await this.task("固定版本导出 MIDI", async () => {
      assert(this.desktop, "MIDI 导出需要桌面版");
      await this.saveNow();
      const fixed = await this.nativeMutation(async () => {
        const project = this.state.project;
        assert(project, "请先创建工程");
        assert(project.id === selectedProjectId && project.activeBranchId === selectedBranchId,
          "工程或分支已切换，请重新选择 MIDI 导出", "conflict");
        const doc = working(project).noteDocument;
        assert(doc && doc.tempoMap.length > 0, "请先创建音符文档并确认演奏速度");
        const snapshot = await this.libraryRequest<DesktopProject & { value: string }>("ui_command", {
          project_id: project.id,
          expected_generation: project.version,
          type: "revision.snapshot",
          params: { name: "MIDI导出来源" },
          operation_id: uid(),
        });
        const revision = snapshot.project.revisions.find(r => r.id === snapshot.value);
        assert(snapshot.project.id === project.id && typeof snapshot.value === "string" &&
          revision?.branchId === selectedBranchId && revision.composition.noteDocument &&
          revision.composition.noteDocument.tempoMap.length > 0,
          "未获得所选工程与分支的固定音符版本");
        // Bind to the snapshot reply before the dialog. Later UI changes cannot rebase this request.
        const binding = Object.freeze({ projectId: snapshot.project.id, revisionId: snapshot.value,
          expectedGeneration: snapshot.project.version, name: snapshot.project.name });
        const sameContext = () => this.state.project?.id === selectedProjectId &&
          this.state.project.activeBranchId === selectedBranchId;
        assert(sameContext(), "工程或分支已切换，固定版本已保留；请重新导出", "conflict");
        await this.acceptNative(snapshot, sameContext);
        assert(sameContext(), "工程或分支已切换，固定版本已保留；请重新导出", "conflict");
        return binding;
      });
      const destination = await this.libraryRequest<{
        directory?: string; name?: string; cancelled?: boolean;
      }>("choose_export", { name: `${fixed.name}-演奏.mid` });
      if (destination.cancelled) throw new WorkbenchError("cancelled", "已取消 MIDI 保存选择");
      assert(destination.directory && destination.name, "尚未选择 MIDI 输出位置");
      const job = await this.libraryRequest<{ job_id: string }>("score_export", {
        project_id: fixed.projectId,
        revision_id: fixed.revisionId,
        expected_generation: fixed.expectedGeneration,
        output_name: destination.name,
        output_directory: destination.directory,
        operation_id: uid(),
      });
      assert(typeof job.job_id === "string", "未获得 MIDI 导出任务");
      await this.waitNativeJob(job.job_id);
    }, false);
  }
  async exportBackup() {
    if (this.desktop) {
      await this.task(
        "固定版本导出完整工程包",
        async () => {
          await this.saveNow();
          const revisionId = await this.run("revision.snapshot", {
            name: "工程包导出来源",
          });
          assert(typeof revisionId === "string", "无法保存快照");
          const destination = await this.libraryRequest<{
            directory?: string;
            name?: string;
            cancelled?: boolean;
          }>("choose_export", {
            name: `${this.state.project!.name}.shengxu.zip`,
          });
          if (destination.cancelled) return;
          const job = await this.libraryRequest<{ job_id: string }>(
            "project_export",
            {
              project_id: this.state.project!.id,
              revision_id: revisionId,
              output_name: destination.name,
              output_directory: destination.directory,
              operation_id: uid(),
            },
          );
          await this.waitNativeJob(job.job_id);
        },
        false,
      );
      return;
    }
    await this.task(
      "导出完整工程包",
      async () => {
        assert(this.service.project, "未打开工程");
        const project = clone(this.service.project);
        const blob = await exportPackage(project, new Map(this.blobs));
        download(blob, `${project.name}.shengxu.zip`);
      },
      false,
    );
  }
  async importBackup(file: File) {
    if (this.desktop) {
      ++this.nativeViewEpoch;
      this.patch({jianpuExport:null});
      await this.task("备份并迁移完整工程包", async () => {
        await this.saveNow();
        this.nativeActivating = true;
        try {
          const result = await this.libraryRequest<DesktopProject>(
            "native_import_project",
            { path: window.shengxu!.filePath(file), operation_id: uid() },
          );
          await this.acceptNative(result);
          await this.refreshProjects();
          await this.refreshLibrary();
        } finally {
          this.nativeActivating = false;
          this.nativeChanged = false;
        }
      });
      return;
    }
    await this.task("导入完整工程包", async () => {
      await this.saveNow();
      const imported = await importPackage(file);
      // The package verifier has already checked the feature and its actual pair.
      const preserveFixedIdentity = Object.hasOwn(imported.project, "noteReferenceRetentions");
      if (preserveFixedIdentity) {
        assert(
          !(await this.store.list()).some((project) => project.id === imported.project.id),
          "本地已存在同 ID 的固定来源工程，不能覆盖或改换身份。请在其他浏览器存储中恢复此包。",
          "conflict",
        );
      }
      const temp = new AudioEngine();
      try {
        await this.verifyAndDecode(imported.project, imported.blobs, temp);
        if (preserveFixedIdentity) {
          // null is the existing atomic create-only check, including another window.
          await this.store.save(imported.project, imported.blobs, null);
          this.savedVersions.set(imported.project.id, imported.project.version);
          this.activate(imported.project, imported.blobs, temp);
          this.patch({ saveStatus: "saved", saveError: "" });
          localStorage.setItem("shengxu-last-project", imported.project.id);
        } else {
          // Legacy backups retain their existing new-local-project import behavior.
          imported.project.id = uid();
          imported.project.name = `${imported.project.name.slice(0, 190)}（导入）`;
          imported.project.receipts = [];
          this.activate(imported.project, imported.blobs, temp);
          await this.saveNow();
        }
        this.patch({ projects: await this.store.list() });
      } finally {
        await temp.close();
      }
    });
  }
  private videoPreviewMode = false;
  enterNotesWorkspace() {
    this.videoPreviewMode = false;
    this.selectClip(null);
    this.notePlayer.enter(this.state.project);
  }
  leaveNotesWorkspace() { this.notePlayer.leave(); }
  setNoteAuditionMode(mode: NoteAuditionMode) {
    try { this.notePlayer.setMode(mode); } catch (error) { this.report(error); }
  }
  async playNotes(kind: "segment" | "whole") {
    try { await this.notePlayer.play(kind); } catch (error) { this.report(error); }
  }
  cancelNoteAudition() { this.notePlayer.cancel(); }
  setVideoPreviewMode(enabled: boolean) {
    if (enabled) this.notePlayer.leave();
    if (this.videoPreviewMode !== enabled) this.engine.pause();
    this.videoPreviewMode = enabled;
    if (enabled && this.service.project) {
      const range = this.videoPlaybackRange(this.service.project)!;
      if (this.engine.position < range.start_sec || this.engine.position >= range.end_sec) this.engine.seek(range.start_sec);
    }
  }
  private playbackComposition(project: Project) {
    return working(this.videoPreviewMode && working(project).video.template === "comparison" ? videoAudioProject(project) : project);
  }
  private videoPlaybackRange(project: Project) {
    if (!this.videoPreviewMode) return undefined;
    const comp = working(project);
    return comp.video.render ?? { start_sec: 0, end_sec: Math.min(60, Math.max(1, timelineEnd(comp) || comp.brief.targetSec)) };
  }
  private async updatePlayback(project: Project) {
    if (this.notePlayer.active) return;
    const range = this.videoPlaybackRange(project), at = this.engine.position;
    if (range && (at < range.start_sec || at >= range.end_sec)) {
      const wasPlaying = this.engine.playing;
      this.engine.pause(); this.engine.seek(range.start_sec);
      if (wasPlaying) await this.engine.play(this.playbackComposition(project), range.start_sec, range.end_sec);
    } else await this.engine.update(this.playbackComposition(project), range?.end_sec);
  }
  async playPause() {
    this.stopPreview();
    try {
      if (this.notePlayer.active) { await this.notePlayer.toggle(); return; }
      if (this.engine.playing) this.engine.pause();
      else if (this.service.project) {
        const comp = this.playbackComposition(this.service.project);
        const range = this.videoPlaybackRange(this.service.project);
        const at = range ? (this.engine.position < range.start_sec || this.engine.position >= range.end_sec ? range.start_sec : this.engine.position) :
          this.engine.position >= timelineEnd(comp) ? 0 : this.engine.position;
        if (range) await this.engine.play(comp, at, range.end_sec);
        else await this.engine.play(comp, at);
      }
    } catch (e) {
      this.report(e);
    }
  }
  stop() {
    if (this.notePlayer.active) { this.stopPreview(); this.notePlayer.stop(); return; }
    this.stopPreview(); this.engine.stop();
    if (this.service.project) {
      const range = this.videoPlaybackRange(this.service.project);
      if (range) this.engine.seek(range.start_sec);
    }
  }
  async seek(at: number) {
    if (!this.service.project) return;
    if (this.notePlayer.active) { await this.notePlayer.seek(at); return; }
    const playing = this.engine.playing;
    this.engine.pause();
    const range = this.videoPlaybackRange(this.service.project);
    if (range) at = Math.max(range.start_sec, Math.min(range.end_sec, at));
    this.engine.seek(Math.max(0, at));
    if (playing) {
      try {
        if (range) await this.engine.play(this.playbackComposition(this.service.project), at, range.end_sec);
        else await this.engine.play(this.playbackComposition(this.service.project), at);
      } catch (e) {
        this.report(e);
      }
    }
  }
  private async task(label: string, action: () => Promise<void>, busy = true) {
    const id = uid();
    const task: Task = {
      id,
      label,
      status: "running",
      at: new Date().toISOString(),
    };
    this.patch({
      tasks: [...this.state.tasks.slice(-49), task],
      ...(busy ? { busy: true } : {}),
    });
    try {
      await action();
      this.patch({
        tasks: this.state.tasks.map((t) =>
          t.id === id ? { ...t, status: "done" } : t,
        ),
      });
    } catch (e) {
      const cancelled = e instanceof WorkbenchError && e.code === "cancelled";
      this.patch({
        tasks: this.state.tasks.map((t) =>
          t.id === id
            ? {
                ...t,
                status: cancelled ? "cancelled" : "failed",
                detail: e instanceof Error ? e.message : String(e),
              }
            : t,
        ),
      });
      if (!cancelled) this.report(e);
    } finally {
      if (busy) this.patch({ busy: false });
    }
  }
  async libraryRequest<T>(
    tool: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    assert(window.shengxu, "桌面服务未运行");
    const result = await window.shengxu.call(tool, params);
    if (!result.ok)
      throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value as T;
  }
  private nativeMutation<T>(action: () => Promise<T>, canPublishState: () => boolean = () => true): Promise<T> {
    this.nativePending++;
    if (this.state.project)
      void this.libraryRequest("ui_state", {
        project_id: this.state.project.id,
        pending: true,
      }).catch((e) => this.report(e));
    if (canPublishState()) this.patch({ saveStatus: "saving" });
    const task = this.nativeQueue.catch(() => {}).then(action);
    this.nativeQueue = task;
    void task.catch((e) => {
      if (canPublishState()) this.patch({
        saveStatus: "failed",
        saveError: e instanceof Error ? e.message : String(e),
      });
    });
    return task.finally(() => {
      this.nativePending--;
      if (!this.nativePending && !this.editingProjectId && this.state.project)
        void this.libraryRequest("ui_state", {
          project_id: this.state.project.id,
          pending: false,
        }).catch((e) => this.report(e));
      if (!this.nativePending && !this.nativeActivating && this.nativeChanged)
        void this.syncNative().catch((e) => this.report(e));
    });
  }
  private nativeBlobHash(blob: Blob): Promise<string> {
    let digest = this.nativeBlobHashes.get(blob);
    if (!digest) {
      digest = sha256(blob).catch(error => {
        this.nativeBlobHashes.delete(blob);
        throw error;
      });
      this.nativeBlobHashes.set(blob, digest);
    }
    return digest;
  }
  private async acceptNative(result: DesktopProject, canPublish: () => boolean = () => true, beforePublish?: () => void) {
    if (!canPublish()) return;
    const p = validateProject(result.project);
    const previous = this.state.project;
    if (previous?.id === p.id && previous.version > p.version) return;
    const decoded = new AudioEngine(),
      candidateBlobs = new Map<string, Blob>(),
      candidateBuffers = new Map<string, AudioBuffer>(),
      midiSources = new Map<string, { bytes: Uint8Array; sha256: string }>(),
      transcriptionAssets = new Map<string, { bytes: Uint8Array; sha256: string }>();
    const referenceAssets = new Map<string, Uint8Array>();
    // Keep every asset-ID mapping and its byte verification. Only share audio
    // after those checks; source PCM consumers never mutate the cached buffer.
    const verifiedAudio = new Map<string, { blob: Blob; buffer?: WeakRef<AudioBuffer> }>();
    const composition = working(p);
    const resident = new Set(composition.tracks.flatMap(track => track.clips.map(clip => clip.assetId)));
    if (composition.video.comparison) resident.add(composition.video.comparison.sourceAssetId);
    if (composition.noteDocument?.source.kind === "transcription") resident.add(composition.noteDocument.source.assetId);
    const pcmBytes = (asset: Asset) => Math.ceil(asset.durationSec * asset.sampleRate) * asset.channels * 4;
    let residentBytes = Object.values(p.assets).filter(asset => asset.kind === "audio" && resident.has(asset.id))
      .reduce((sum, asset) => sum + pcmBytes(asset), 0);
    // Current playback/source consumers stay resident even above this cache
    // target. History is still fully verified below, then released when unused.
    for (const asset of Object.values(p.assets)) if (asset.kind === "audio" && !resident.has(asset.id) &&
      residentBytes + pcmBytes(asset) <= 48 * 1024 ** 2) {
      resident.add(asset.id);
      residentBytes += pcmBytes(asset);
    }
    const referenceIds = new Set((p.noteReferenceRetentions ?? []).flatMap(r => [r.wavAssetId, r.manifestAssetId]));
    const transcriptionIds = new Set(p.revisions.flatMap(r => r.transcriptionImport ?
      [r.transcriptionImport.sourceAssetId, r.transcriptionImport.artifactAssetId] : []));
    let memory = 0;
    try {
      for (const a of Object.values(p.assets)) {
        let blob = this.blobs.get(a.id),
          buffer = this.engine.buffers.get(a.id);
        let actualHash: string | undefined;
        if (blob) {
          actualHash = await this.nativeBlobHash(blob);
          if (blob.size !== a.size || actualHash !== a.hash) {
            blob = undefined; buffer = undefined; actualHash = undefined;
          }
        }
        if (!blob) {
          buffer = undefined;
          // Imported v1 packages keep their original IDs; media_get resolves the mapping.
          const media = await this.libraryRequest<{
            bytes: Uint8Array;
            mime: string;
          }>("project_media", { project_id: p.id, asset_id: a.id });
          blob = new Blob([new Uint8Array(media.bytes)], { type: media.mime });
          actualHash = await this.nativeBlobHash(blob);
          assert(
            blob.size === a.size && actualHash === a.hash,
            `托管素材校验失败：${a.name}`,
          );
        }
        if (a.mime === NOTE_REFERENCE_MANIFEST_MIME) assert(a.kind === "score", "参考音色来源清单必须是非音频素材", "corrupt_package");
        if (a.kind === "audio") {
          const contentKey = JSON.stringify([a.hash, a.size, blob.type]);
          const shared = verifiedAudio.get(contentKey);
          buffer = shared?.buffer?.deref() ?? buffer;
          const verified = this.nativeAudioMetadata.get(blob) ??
            (shared ? this.nativeAudioMetadata.get(shared.blob) : undefined);
          if (!buffer && (resident.has(a.id) || !verified)) buffer = await decoded.decode(a.id, blob);
          const actual = buffer ? { duration: buffer.duration, length: buffer.length,
            numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate } : verified!;
          assert(
            Math.abs(actual.duration - a.durationSec) < 0.05 &&
              actual.numberOfChannels === a.channels &&
              actual.sampleRate === a.sampleRate,
            `实际音频元数据不匹配：${a.name}`,
          );
          memory += actual.length * actual.numberOfChannels * 4;
          assert(memory <= 384 * 1024 * 1024, "工程解码超出384 MiB预算");
          this.nativeAudioMetadata.set(blob, actual);
          if (shared) blob = shared.blob;
          if (!shared?.buffer?.deref()) verifiedAudio.set(contentKey, { blob, ...(buffer ? { buffer: new WeakRef(buffer) } : {}) });
          if (resident.has(a.id)) candidateBuffers.set(a.id, buffer!);
          decoded.buffers.delete(a.id);
        } else if (a.kind === "image") await this.verifyImage(blob);
        else if (a.kind === "midi")
          midiSources.set(a.id, { bytes: new Uint8Array(await blob.arrayBuffer()), sha256: actualHash! });
        else if (a.kind === "score") {
          const limit = a.mime === NOTE_REFERENCE_MANIFEST_MIME ? 8 * 1024 ** 2 : a.mime === "application/vnd.shengxu.transcription+zip" ? 64 * 1024 ** 2 : 0;
          assert(limit > 0 && a.size > 0 && a.size <= limit && a.durationSec === 0 && a.sampleRate === 0 && a.channels === 0 && a.peaks.length === 0,
            "来源清单或转录原始数据包的类型、大小或非音频参数无效", "corrupt_package");
        }
        else assert(false, `当前版本不能验证此素材类型：${a.name}`, "unsupported");
        candidateBlobs.set(a.id, blob);
        const reference = a.kind === "score" && a.mime === NOTE_REFERENCE_MANIFEST_MIME || referenceIds.has(a.id);
        if (reference || a.kind === "score" && a.mime === "application/vnd.shengxu.transcription+zip" || transcriptionIds.has(a.id)) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          transcriptionAssets.set(a.id, { bytes, sha256: actualHash! });
          if (reference) referenceAssets.set(a.id, bytes);
        }
      }
      await verifyMidiProjectSources(p, (assetId) => {
        const source = midiSources.get(assetId);
        assert(source, "MIDI 来源素材缺失", "corrupt_package");
        return source;
      });
      await verifyTranscriptionProjectArtifacts(p, (assetId) => {
        const source = transcriptionAssets.get(assetId);
        assert(source, "转录来源或原始数据包缺失", "corrupt_package"); return source;
      });
      verifyNoteReferenceRetentionProjectBlobs(p, referenceAssets);
      if (!canPublish()) return;
      if (
        this.state.project?.id === p.id &&
        this.state.project.version > p.version
      )
        return;
      beforePublish?.();
      if (previous?.id !== p.id) {
        this.engine.clear();
        this.blobs.clear();
      }
      for (const [id, blob] of candidateBlobs) this.blobs.set(id, blob);
      for (const asset of Object.values(p.assets))
        if (asset.kind !== "audio") this.engine.buffers.delete(asset.id);
      for (const [id, buffer] of candidateBuffers)
        this.engine.buffers.set(id, buffer);
      this.engine.retainBuffers(resident);
      this.notePlayer.sync(p);
      this.service = new CommandService(p, this.engine);
      this.patch({
        project: clone(p),
        saveStatus: this.nativePending > 1 ? "saving" : "saved",
        saveError: "",
        canUndo: result.canUndo,
        canRedo: result.canRedo,
        ...(previous?.id !== p.id ||
        previous.activeBranchId !== p.activeBranchId
          ? { selectedClipId: null, selectedTrackId: working(p).tracks[0].id }
          : {}),
      });
      localStorage.setItem("shengxu-last-project", p.id);
      if (previous?.activeBranchId !== p.activeBranchId && !this.notePlayer.active) this.engine.stop();
      else await this.updatePlayback(p);
    } finally {
      await decoded.close();
    }
  }
  private async syncNative(projectId?: string) {
    if (this.nativePending || this.nativeActivating) {
      this.nativeChanged = true;
      return;
    }
    this.nativeChanged = false;
    const currentId = this.state.project?.id;
    const viewEpoch = this.nativeViewEpoch;
    if (currentId && (!projectId || projectId === currentId)) {
      const result = await this.libraryRequest<DesktopProject>("project_read", {
        project_id: currentId,
      });
      if (
        this.state.project?.id === currentId &&
        !this.nativePending &&
        !this.nativeActivating
      )
        await this.acceptNative(result, () =>
          this.state.project?.id === currentId &&
          this.nativeViewEpoch === viewEpoch &&
          !this.nativePending && !this.nativeActivating,
        );
    }
    await this.refreshLibrary();
    await this.refreshProjects();
  }
  async refreshLibrary(filters?: Record<string, unknown>) {
    if (!this.desktop) return;
    if (filters) this.libraryFilters = filters;
    const id = ++this.librarySearchId;
    const [library, status] = await Promise.all([
      this.libraryRequest<LibraryResult>("library_search", this.libraryFilters),
      this.libraryRequest<DesktopStatus>("status"),
    ]);
    if (id === this.librarySearchId){
      const previous=this.state.desktopStatus;
      const changed=!!previous&&(previous.root!==status.root||previous.library_id!==status.library_id);
      if(changed){++this.nativeViewEpoch;++this.jianpuSelection;++this.jianpuRead;}
      this.patch({ library, desktopStatus: status,...(changed?{jianpuExport:null}:{}) });
    }
  }
  async nativeAction(action: string, options: { propagateErrors?: boolean } = {}) {
    // Existing callers keep task reporting; modal callers can also display the
    // same failure in front of the native dialog instead of silently closing.
    const failure: { happened: boolean; value?: unknown } = { happened: false };
    if (action.startsWith("choose-import"))
      this.patch({ importing: true, importResults: [] });
    try {
      await this.task("素材库操作", async () => {
        try {
        if (action === "mcp-config") {
          const config = await this.libraryRequest("native_action", { action });
          download(
            new Blob([JSON.stringify(config, null, 2)], {
              type: "application/json",
            }),
            "shengxu-mcp.json",
          );
          return;
        }
        if (["export-library", "backup-library"].includes(action)) {
          const result = await this.libraryRequest<{ bytes: Uint8Array }>(
            action === "export-library" ? "library_export" : "library_backup",
            { operation_id: uid() },
          );
          download(
            new Blob([new Uint8Array(result.bytes)], {
              type: "application/zip",
            }),
            action === "export-library"
              ? "素材包.shengxu-library.zip"
              : "素材库备份.shengxu-backup.zip",
          );
        } else if (action === "import-library") {
          const result = await this.libraryRequest("native_import_library");
          void result;
        } else if (action === "verify-library")
          await this.libraryRequest("library_verify", { operation_id: uid() });
        else {
          const result = await this.libraryRequest<{
            items?: WorkbenchState["importResults"];
            cancelled?: boolean;
          }>("native_action", ["choose-cache", "import-engine", "import-model", "download-engine", "reuse-engine", "detach-engine"].includes(action)
            ? { action } : { action, project_id: this.state.project?.id });
          if (result?.cancelled) throw new WorkbenchError("cancelled", "操作已取消");
          if (result?.items) this.patch({ importResults: result.items });
        }
        await this.refreshLibrary();
        } catch (error) { failure.happened = true; failure.value = error; throw error; }
      });
      if (options.propagateErrors && failure.happened) throw failure.value;
    } finally {
      if (action.startsWith("choose-import")) this.patch({ importing: false });
    }
  }
  async createAnalysisCandidate(
    input: AnalysisCandidateRequest,
  ): Promise<string> {
    const source = this.state.project;
    assert(
      source && source.id === input.projectId,
      "当前工程已切换，请重新确认采用计划",
    );
    assert(
      source.version === input.expectedGeneration &&
        source.activeBranchId === input.branchId,
      "工程版本或分支已变化，请重新确认采用计划",
    );
    const expected = input.expectedGeneration;
    return this.nativeMutation(async () => {
      assert(
        this.state.project?.id === source.id,
        "当前工程已切换，未采用分析候选",
      );
      const snapshot = await this.libraryRequest<
        DesktopProject & { value: string }
      >("ui_command", {
        project_id: source.id,
        expected_generation: expected,
        type: "revision.snapshot",
        params: { name: "采用分析候选前 · 固定来源" },
        operation_id: uid(),
      });
      assert(typeof snapshot.value === "string", "未获得固定来源快照");
      await this.acceptNative(snapshot);
      const candidate = await this.libraryRequest<
        DesktopProject & { value: string }
      >("ui_command", {
        project_id: source.id,
        expected_generation: snapshot.project.version,
        type: "revision.branch",
        params: { revisionId: snapshot.value, name: input.name },
        operation_id: uid(),
      });
      assert(typeof candidate.value === "string", "未获得新候选分支");
      await this.acceptNative(candidate);
      const applied = await this.libraryRequest<DesktopProject>(
        "analysis_apply",
        {
          project_id: source.id,
          branch_id: candidate.value,
          base_revision_id: snapshot.value,
          expected_generation: candidate.project.version,
          analysis_id: input.analysisId,
          mode: input.mode,
          ...(input.candidateIds
            ? { correction_id: input.correctionId, candidate_ids: input.candidateIds }
            : { method: input.method, min_duration_sec: input.minDurationSec, indices: input.indices }),
          timeline_start_sec: input.timelineStartSec,
          ...(input.mode === "slices" ? { track_id: input.trackId } : {}),
          operation_id: uid(),
        },
      );
      await this.acceptNative(applied);
      return candidate.value;
    });
  }
  async addLibraryClip(
    revisionId: string,
    trackId: string,
    startSec: number,
    range?: { start_sec: number; end_sec: number },
  ) {
    assert(!this.notePlayer.active, "请切到编排页向音轨添加素材");
    const target = this.state.project;
    assert(target, "请先创建工程");
    const projectId = target.id, branchId = target.activeBranchId;
    await this.nativeMutation(async () => {
      assert(!this.notePlayer.active, "页面已切换，请回到编排页重新添加素材", "conflict");
      assert(this.state.project, "请先创建工程");
      assert(
        this.state.project.id === projectId && this.state.project.activeBranchId === branchId,
        "工程或分支已切换，请重新拖入素材",
        "conflict",
      );
      const result = await this.libraryRequest<
        DesktopProject & { value: string }
      >("project_add_library_clip", {
        project_id: this.state.project.id,
        expected_generation: this.state.project.version,
        revision_id: revisionId,
        track_id: trackId,
        start_sec: startSec,
        ...(range
          ? { source_start: range.start_sec, source_end: range.end_sec }
          : {}),
        operation_id: uid(),
      });
      await this.acceptNative(result);
      this.selectClip(result.value);
    }).catch((e) => this.report(e));
  }
  async previewAsset(asset: LibraryAsset, start: number, end: number) {
    this.notePlayer.cancel();
    this.stopPreview();
    this.engine.pause();
    const generation = this.previewGeneration;
    assert(
      asset.kind === "audio" &&
        start >= 0 &&
        end > start &&
        end <= asset.duration_sec &&
        end - start <= 30,
      "试听选区最多30秒",
    );
    const media = await this.libraryRequest<{
      bytes: Uint8Array;
      mime: string;
    }>("media_get", { revision_id: asset.revision_id });
    const temp = new AudioEngine();
    try {
      const buffer = await temp.decode(
        asset.revision_id,
        new Blob([new Uint8Array(media.bytes)], { type: media.mime }),
      );
      await this.engine.audioContext.resume();
      if (generation !== this.previewGeneration) return;
      const source = this.engine.audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(this.engine.audioContext.destination);
      const offset = asset.slice?.start_sec ?? 0;
      source.start(0, offset + start, end - start);
      source.onended = () => source.disconnect();
      this.previewSource = source;
      await this.libraryRequest("library_used", {
        revision_id: asset.revision_id,
        operation_id: uid(),
      });
    } finally {
      await temp.close();
    }
  }
  stopPreview() {
    this.previewGeneration++;
    if (this.previewSource) {
      try {
        this.previewSource.stop();
      } catch {
        /* Already stopped */
      }
      this.previewSource.disconnect();
      this.previewSource = undefined;
    }
  }
  async saveClipSlice() {
    const p = this.state.project;
    assert(p, "未打开工程");
    const clip = working(p)
      .tracks.flatMap((t) => t.clips)
      .find((c) => c.id === this.state.selectedClipId);
    assert(clip, "请先选择时间轴片段");
    const detail = await this.libraryRequest<{
      revision_id: string;
      offset: number;
    }>("project_asset_revision", { project_id: p.id, asset_id: clip.assetId });
    await this.libraryRequest("library_create_slice", {
      asset_revision_id: detail.revision_id,
      start_sec: clip.sourceOffsetSec - detail.offset,
      end_sec: clip.sourceOffsetSec - detail.offset + clip.durationSec,
      name: `${clip.name.slice(0, 170)} · 选区`,
      expected_generation: this.state.library.generation,
      operation_id: uid(),
    });
    await this.refreshLibrary();
  }
  private async waitNativeJob(id: string, signal?: AbortSignal, onJob?: (job: unknown) => void | Promise<void>) {
    while (true) {
      if (signal?.aborted)
        await this.libraryRequest("job_cancel", { job_id: id });
      const job = await this.libraryRequest<{
        status: string;
        error?: { message: string };
      }>("job_status", { job_id: id });
      if (onJob) await onJob(job);
      if (job.status === "completed") return;
      if (job.status === "cancelled")
        throw new WorkbenchError(
          "cancelled",
          job.error?.message ?? "导出已取消",
        );
      if (job.status === "interrupted")
        throw new Error(job.error?.message ?? "任务已中断，未报告已保存；请核实固定任务后明确重试");
      if (job.status === "failed")
        throw new Error(job.error?.message ?? job.status);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
