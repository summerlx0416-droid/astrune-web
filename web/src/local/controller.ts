import {
  WorkbenchController,
  type NoteBackendStatus,
  type NoteTranscriptionSession,
} from "../../../src/features/controller";
import { assert } from "../../../src/domain/errors";
import {
  clone,
  uid,
  working,
  type Asset,
  type Template,
} from "../../../src/domain/model";
import {
  CommandService,
  type CommandMap,
  type CommandName,
} from "../../../src/domain/commands";
import type { LibraryAsset } from "../../../src/storage/desktop";
import type {
  TaskIntakeIntent,
  TaskIntakeReady,
} from "../../../src/domain/task-intake";
import { sha256 } from "../../../src/storage/package";
import { sourceFrameAt } from "../../../src/audio/coordinates";
import { parseNoteDocument } from "../../../src/score/notes";
import { readMidi, writeMidi } from "../../../src/score/midi";
import {
  TRANSCRIPTION_MIME,
  type TranscriptionRecord,
} from "../../../src/score/transcription";
import { packBrowserTranscriptionArtifact } from "../../../src/score/transcription-artifact";
import type { JianpuOptions } from "../../../src/score/guzheng-types";
import { renderJianpu, parseJianpuOptions } from "../../../src/score/jianpu";
import {
  serializeMusicXml,
  type MusicXmlOptions,
} from "../../../src/score/musicxml";
import type { ScoreEngineStatus } from "../../../desktop/score-render-port";
import { LocalDownloads } from "./downloads";
import { chooseLocalFile, audioMetadata } from "./file-choice";
import { BROWSER_RUNTIME_IDENTITY } from "./runtime-identity";
import { prepareTranscriptionPcm, type TranscriptionFocusMode } from "./transcription/prepare";

const LOCAL_LIBRARY = "visitor-browser-indexeddb";
const terminal = new Set(["completed", "failed", "cancelled", "interrupted"]);
const message = (error: unknown) => {
  const value = error instanceof Error ? error.message : String(error);
  if (/^LOCAL_(?:PCM|SAMPLE_RATE|DURATION|LENGTH)/.test(value))
    return "音频范围或采样数据无效";
  if (value === "LOCAL_BROWSER_UNSUPPORTED") return "当前浏览器不支持本机转录";
  if (value === "LOCAL_TRANSCRIPTION_BUSY") return "本机已有转录任务";
  if (value === "LOCAL_TRANSCRIPTION_TIMEOUT")
    return "本机转录超时，请缩短片段";
  if (/^LOCAL_(?:RUNTIME|MODEL|WASM)/.test(value))
    return "本地转录组件下载或校验失败，请重试";
  if (value.startsWith("LOCAL_")) return "本机转录未完成，可重试或缩短片段";
  return value;
};
const binaryBlob = (bytes: Uint8Array, type: string) =>
  new Blob([new Uint8Array(bytes).buffer], { type });
/** No bridge, credentials, server workspace or network write is used here.
 * Client results are untrusted portable data, never server attestations. */
export class BrowserWorkbenchController extends WorkbenchController {
  override readonly localBrowser = true;
  private epoch = 0;
  private selected: { id: string; file: File; kind: "audio" | "midi" } | null =
    null;
  private intakeBusy = false;
  private completedIntakes = new Map<
    string,
    { fingerprint: string; ready: TaskIntakeReady }
  >();
  private inference: AbortController | null = null;
  private committingInference = false;
  private generating = false;
  private outputOwner: {
    epoch: number;
    projectId: string;
    branchId: string;
    abort: AbortController;
  } | null = null;
  constructor(readonly downloads: LocalDownloads) {
    super({ localOnly: true });
  }
  override get navigationRevision() {
    return this.epoch;
  }
  override run<K extends Exclude<CommandName, "audio.export">>(
    type: K,
    params: CommandMap[K],
    source: "user" | "template" | "agent" = "user",
  ): unknown {
    if (
      [
        "branch.switch",
        "revision.branch",
        "revision.restore",
        "category.configure",
      ].includes(type)
    )
      this.invalidate();
    return super.run(type, params, source);
  }
  override async initialize() {
    this.patch({
      desktopStatus: {
        root: "browser://local",
        library_id: LOCAL_LIBRARY,
        generation: 0,
        enabled: true,
        imports: [],
        exports: [],
        branch_ids: [],
        operations: [],
      },
    });
    await super.initialize();
    // Base initialization reports errors in state instead of rejecting. Do not
    // enable file intake until persistent storage has actually opened.
    if (!this.localWorkspaceReady)
      throw new Error(this.state.error || "暂时无法打开本机工作区");
    await this.refreshNoteBackend();
  }
  private invalidate() {
    ++this.epoch;
    this.inference?.abort();
    this.outputOwner?.abort.abort();
    this.patch({ noteTranscription: null });
  }
  override async create(name: string, template: Template, demo = false) {
    this.invalidate();
    await super.create(name, template, demo);
  }
  override async open(id: string) {
    this.invalidate();
    await super.open(id);
  }
  override async importBackup(file: File) {
    this.invalidate();
    await super.importBackup(file);
  }
  private async command<K extends Exclude<CommandName, "audio.export">>(
    type: K,
    params: CommandMap[K],
  ) {
    const version = this.state.project?.version;
    const value = await this.run(type, params);
    assert(
      this.state.project && this.state.project.version !== version,
      this.state.error || "本机操作未完成",
    );
    return value;
  }
  private preflightRawImport<
    K extends "notes.importMidiRaw" | "notes.importTranscriptionRaw",
  >(asset: Asset, type: K, params: CommandMap[K]) {
    assert(this.state.project, "请先创建工程");
    const candidate = new CommandService(clone(this.state.project));
    const apply = <T extends Exclude<CommandName,'audio.export'>>(type: T, params: CommandMap[T]) => {
      const result = candidate.execute({
        commandId: uid(),
        projectId: candidate.project!.id,
        expectedRevision: candidate.project!.version,
        source: "user",
        type,
        params,
      });
      assert(result.ok, result.ok ? "" : result.error.message);
    };
    // Validate both operations, including revision quotas, before publishing
    // an asset which would otherwise lack its required raw-origin record.
    apply("asset.import", { asset });
    apply(type, params);
  }
  override async acceptIntakeFile(
    file: File,
    kind: "audio" | "midi",
  ): Promise<LibraryAsset> {
    assert(!this.intakeBusy, "正在读取来源，请稍候");
    assert(
      file.size > 0 &&
        file.size <= (kind === "midi" ? 1024 * 1024 : 128 * 1024 * 1024),
      kind === "midi" ? "MIDI 文件须在1 MiB以内。" : "音频文件须在128 MiB以内。",
    );
    const id = uid(),
      hash = await sha256(file),
      duration = kind === "audio" ? await audioMetadata(file) : 0;
    if (kind === "midi") {
      readMidi(new Uint8Array(await file.arrayBuffer()), {
        documentId: uid(),
        assetId: id,
        sha256: hash,
      });
    } else if (this.state.noteBackend?.state === "ready") {
      // Choosing a file and dropping one meet here, before the user trims the range.
      void import("./transcription").then(module => module.preloadTranscriptionAssets()).catch(() => {});
    }
    this.selected = { id, file, kind };
    return {
      asset_id: id,
      revision_id: id,
      name: file.name,
      kind,
      blob_hash: hash,
      size: file.size,
      mime: file.type || "application/octet-stream",
      duration_sec: duration,
      sample_rate: 0,
      channels: 0,
      peaks: [],
      tags: [],
      collections: [],
      favorite: false,
      archived: false,
      imported_at: new Date().toISOString(),
      last_used: null,
      bpm: null,
      bpm_source: null,
      key: null,
      availability: "available",
      slice: null,
      sources: [],
      references: [],
    };
  }
  override async chooseIntakeLocal(
    kind: "audio" | "midi",
  ): Promise<LibraryAsset | null> {
    assert(!this.intakeBusy, "正在读取来源，请稍候");
    const file = await chooseLocalFile(
      kind === "audio"
        ? ".mp3,.wav,.m4a,.aac,.ogg,.flac,.webm,audio/*"
        : ".mid,.midi",
    );
    if (!file) return null;
    return this.acceptIntakeFile(file, kind);
  }
  override async startIntake(
    intent: TaskIntakeIntent,
  ): Promise<TaskIntakeReady> {
    const fingerprint = JSON.stringify(intent),
      old = this.completedIntakes.get(intent.operationId);
    if (old) {
      assert(old.fingerprint === fingerprint, "重复请求的来源发生变化");
      return old.ready;
    }
    assert(!this.intakeBusy, "正在创建本机工程，请稍候");
    assert(
      intent.libraryId === LOCAL_LIBRARY &&
        intent.source.kind === "library" &&
        intent.source.origin === "local",
      "请选择本机原文件",
    );
    const selected = this.selected;
    assert(
      selected && selected.id === intent.source.revisionId,
      "来源已变化，请重新选择文件",
    );
    assert(intent.target === "transcribe", "请先从原曲转谱建立校订工程");
    this.intakeBusy = true;
    try {
      await this.create(intent.name, intent.template);
      assert(
        this.state.project && !this.state.error,
        this.state.error || "创建工程失败",
      );
      await this.command("category.configure", {
        category: "transcribe",
        name: "原曲校订",
      });
      if (selected.kind === "audio") {
        const before = new Set(Object.keys(this.state.project!.assets));
        await this.importAudio([selected.file]);
        assert(
          Object.keys(this.state.project!.assets).some((id) => !before.has(id)),
          this.state.error || "读取音频未完成",
        );
      } else await this.importMidiFile(selected.file);
      await this.saveNow();
      assert(
        this.state.saveStatus === "saved",
        this.state.saveError || "本浏览器保存失败，请检查可用空间",
      );
      const project = this.state.project!,
        ready: TaskIntakeReady = {
          status: "ready",
          projectId: project.id,
          branchId: project.activeBranchId,
          target: "transcribe",
          workspace: "notes",
          phase:
            selected.kind === "audio"
              ? "transcription-required"
              : "notes-ready",
        };
      this.completedIntakes.set(intent.operationId, { fingerprint, ready });
      if (this.completedIntakes.size > 20)
        this.completedIntakes.delete(
          this.completedIntakes.keys().next().value!,
        );
      return ready;
    } finally {
      this.intakeBusy = false;
    }
  }
  override async refreshNoteBackend(): Promise<NoteBackendStatus> {
    const supported =
      typeof Worker !== "undefined" &&
      typeof WebAssembly !== "undefined" &&
      !!globalThis.crypto?.subtle;
    const value: NoteBackendStatus = {
      state: supported ? "ready" : "unavailable",
      backend_id: "basic-pitch-onnx-web",
      version: "0.4.0-web3",
      ...(!supported ? { reason: "当前浏览器不支持本机转录" } : {}),
    };
    this.patch({ noteBackend: value });
    return value;
  }
  override async startNoteTranscription(
    assetId: string,
    startSec: number,
    endSec: number,
    focusMode: TranscriptionFocusMode = "vocal-focus",
  ): Promise<NoteTranscriptionSession | undefined> {
    assert(!this.inference, "本机已有转录任务，请先取消或等待完成");
    const project = this.state.project,
      epoch = this.epoch;
    assert(project, "请先创建工程");
    const asset = project.assets[assetId],
      buffer = this.engine.buffers.get(assetId);
    assert(asset?.kind === "audio" && buffer, "请选择已在本机读取的音频");
    assert(
      Number.isFinite(startSec) &&
        Number.isFinite(endSec) &&
        startSec >= 0 &&
        endSec > startSec &&
        endSec <= buffer.duration &&
        endSec - startSec <= 600,
      "转录片段须在原音频内，最多600秒",
    );
    const from = sourceFrameAt(startSec, buffer.sampleRate, "start"),
      to = sourceFrameAt(endSec, buffer.sampleRate, "end");
    assert(
      to > from &&
        to <= buffer.length &&
        (to - from) / buffer.sampleRate <= 600,
      "请稍微缩短转录选区",
    );
    const abort = new AbortController();
    this.inference = abort;
    try {
      const originalVersion = project.version,
        branch = project.activeBranchId;
      const original = () =>
        this.epoch === epoch &&
        this.state.project?.id === project.id &&
        this.state.project.activeBranchId === branch;
      const revisionId = (await this.command("revision.snapshot", {
        name: "本机转录固定来源",
      })) as string;
      assert(
        original() && this.state.project!.version === originalVersion + 1,
        "工程已变化，请重新选择片段",
      );
      const generation = this.state.project!.version,
        rawRevisionId = uid(),
        rawDocumentId = uid();
      const same = () =>
        original() &&
        this.state.project?.version === generation &&
        !abort.signal.aborted;
      const binding = Object.freeze({
        projectId: project.id,
        branchId: branch,
        revisionId,
        expectedGeneration: generation,
        assetId,
        assetSha256: asset.hash,
        rangeStartSec: from / buffer.sampleRate,
        rangeEndSec: to / buffer.sampleRate,
        backendId: "basic-pitch-onnx-web",
        backendVersion: "0.4.0-web3",
        backendIdentity: BROWSER_RUNTIME_IDENTITY,
        rawRevisionId,
        rawDocumentId,
        focusMode,
      });
      const token = uid();
      let session: NoteTranscriptionSession = {
        token,
        binding,
        job: {
          job_id: uid(),
          kind: "note_transcribe",
          project_id: project.id,
          revision_id: revisionId,
          status: "running",
          stage: "preparing",
          progress: 0,
        },
        error: "",
      };
      this.patch({ noteTranscription: session, error: "" });
      const frames = to - from, durationSec = frames / buffer.sampleRate;
      const samples = await prepareTranscriptionPcm(buffer, from, to, {
        mode: focusMode,
        signal: abort.signal,
        onProgress: fraction => {
          assert(same(), "工程、分支或版本已变化，未采用转录结果");
          session = {...session, job: {...session.job, stage: "preparing", progress: fraction * .03}};
          this.patch({noteTranscription: session});
        },
      });
      assert(same(), "工程、分支或版本已变化，未采用转录结果");
      const { transcribeLocal } = await import("./transcription");
      const result = await transcribeLocal(
        {
          samples,
          sampleRate: buffer.sampleRate,
          durationSec,
        },
        {
          signal: abort.signal,
          transferOwnership: true,
          onProgress: (progress, stage) => {
            if (same() && this.state.noteTranscription?.token === token) {
              session = {
                ...session,
                job: { ...session.job, progress: .03 + progress * .94, stage },
              };
              this.patch({ noteTranscription: session });
            }
          },
        },
      );
      assert(same(), "工程、分支或版本已变化，未采用迟到的转录结果");
      const doc = parseNoteDocument({
        format: "shengxu-note-document/1",
        id: rawDocumentId,
        stage: "raw",
        source: {
          kind: "transcription",
          assetId,
          sha256: asset.hash,
          rangeStartSec: binding.rangeStartSec,
          rangeEndSec: binding.rangeEndSec,
          backendId: binding.backendId,
          backendVersion: binding.backendVersion,
          weightsSha256: result.weightsSha256,
        },
        sourceRawRevisionId: null,
        parentRevisionId: null,
        durationSec,
        notes: result.notes.map((n, i) => ({
          ...n,
          id: `${rawDocumentId}-e${i}`,
          voiceId: "unclassified",
          sourceNoteIds: [],
        })),
        voices: [
          { id: "unclassified", name: "未分类声部", channel: 0, program: 0 },
        ],
        tempoMap: [],
        timeSignatures: [],
        pedal: [],
      });
      const artifactId = uid(),
        record: TranscriptionRecord = {
          format: "shengxu-browser-transcription/1",
          backendId: "basic-pitch-onnx-web",
          backendVersion: "0.4.0-web3",
          ...BROWSER_RUNTIME_IDENTITY,
          sourceAssetId: assetId,
          sourceSha256: asset.hash,
          rangeStartSec: binding.rangeStartSec,
          rangeEndSec: binding.rangeEndSec,
          pcm: {
            sha256: result.inputPcmSha256,
            sampleRate: buffer.sampleRate,
            channels: 1,
            frames,
          },
          artifactAssetId: artifactId,
          artifactSha256: "0".repeat(64),
          parameters: {
            focusMode,
            onsetThreshold: 0.5,
            frameThreshold: 0.3,
            minimumNoteFrames: 11,
            inferOnsets: true,
            melodiaTrick: true,
            includePitchBends: false,
            multiplePitchBends: false,
          },
        };
      const artifact = packBrowserTranscriptionArtifact({
          record,
          revisionId: rawRevisionId,
          document: doc,
          diagnostics: result.diagnostics,
        }),
        blob = binaryBlob(artifact, TRANSCRIPTION_MIME);
      record.artifactSha256 = await sha256(blob);
      assert(same(), "工程已变化，未采用迟到的转录结果");
      // This is the commit point: cancellation may terminate inference up to
      // here. Once raw data enters the local project, report saving honestly.
      this.committingInference = true;
      session = {
        ...session,
        job: { ...session.job, stage: "saving-local", progress: .98 },
      };
      this.patch({ noteTranscription: session });
      const artifactAsset: Asset = {
        id: artifactId,
        name: "本机原始转录.transcription.zip",
        kind: "score",
        mime: TRANSCRIPTION_MIME,
        size: blob.size,
        durationSec: 0,
        sampleRate: 0,
        channels: 0,
        hash: record.artifactSha256,
        peaks: [],
        provenance:
          "visitor-browser-unverified; " +
          result.backendId +
          " " +
          result.backendVersion,
      };
      const rawImport: CommandMap["notes.importTranscriptionRaw"] = {
        revisionId: rawRevisionId,
        document: doc,
        record,
        name: "本机原始转录",
      };
      this.preflightRawImport(
        artifactAsset,
        "notes.importTranscriptionRaw",
        rawImport,
      );
      this.blobs.set(artifactId, blob);
      await this.command("asset.import", { asset: artifactAsset });
      await this.command("notes.importTranscriptionRaw", rawImport);
      await this.saveNow();
      assert(
        this.state.saveStatus === "saved",
        this.state.saveError || "转录已生成，但本浏览器保存失败，请导出工程包",
      );
      session = {
        ...session,
        acceptedRawRevisionId: rawRevisionId,
        job: {
          ...session.job,
          status: "completed",
          stage: "postprocessing",
          progress: 1,
          result: { raw_revision_id: rawRevisionId },
        },
      };
      if (original()) this.patch({ noteTranscription: session });
      return session;
    } catch (error) {
      const session = this.state.noteTranscription;
      if (
        session &&
        session.binding.projectId === project.id &&
        this.epoch === epoch
      ) {
        const cancelled = abort.signal.aborted;
        this.patch({
          noteTranscription: {
            ...session,
            job: { ...session.job, status: cancelled ? "cancelled" : "failed" },
            error: cancelled ? "" : message(error),
          },
        });
      }
      if (!abort.signal.aborted) throw new Error(message(error), {cause: error});
      return this.state.noteTranscription ?? undefined;
    } finally {
      if (this.inference === abort) this.inference = null;
      this.committingInference = false;
    }
  }
  override async refreshNoteTranscription() {
    return this.state.noteTranscription ?? undefined;
  }
  override async cancelNoteTranscription() {
    assert(!this.committingInference, "原始结果正在本机保存，请等待完成");
    this.inference?.abort();
  }
  override async retryNoteTranscription() {
    const session = this.state.noteTranscription;
    assert(
      session &&
        terminal.has(session.job.status) &&
        session.job.status !== "completed",
      "当前没有可重试的本机任务",
    );
    assert(
      this.state.project?.id === session.binding.projectId &&
        this.state.project.activeBranchId === session.binding.branchId,
      "请回到原工程与分支后重试",
    );
    await this.startNoteTranscription(
      session.binding.assetId,
      session.binding.rangeStartSec,
      session.binding.rangeEndSec,
      session.binding.focusMode ?? "vocal-focus",
    );
  }
  private async importMidiFile(file: File): Promise<string> {
    assert(
      file.size > 0 && file.size <= 1024 * 1024,
      "MIDI 文件须在1 MiB以内。",
    );
    const project = this.state.project,
      epoch = this.epoch;
    assert(project, "请先创建工程");
    const branch = project.activeBranchId,
      version = project.version;
    const bytes = new Uint8Array(await file.arrayBuffer()),
      hash = await sha256(file),
      assetId = uid(),
      revisionId = uid(),
      result = readMidi(bytes, { documentId: uid(), assetId, sha256: hash });
    assert(
      this.epoch === epoch &&
        this.state.project?.id === project.id &&
        this.state.project.activeBranchId === branch &&
        this.state.project.version === version,
      "工程已变化，未导入 MIDI",
    );
    const asset: Asset = {
      id: assetId,
      name: file.name,
      kind: "midi",
      mime: "audio/midi",
      size: file.size,
      durationSec: 0,
      sampleRate: 0,
      channels: 0,
      hash,
      peaks: [],
      provenance: "本机原文件；shengxu-smf-reader/1",
    };
    const rawImport: CommandMap["notes.importMidiRaw"] = {
      revisionId,
      document: result.document,
      record: {
        format: "shengxu-midi-source/1",
        reader: "shengxu-smf-reader/1",
        assetId,
        sha256: hash,
        inputFormat: result.format,
        inputPpq: result.inputPpq,
        tracks: result.tracks,
        diagnostics: result.diagnostics,
        lossless: false,
      },
      name: "MIDI 原始音符",
    };
    this.preflightRawImport(asset, "notes.importMidiRaw", rawImport);
    this.blobs.set(assetId, file);
    await this.command("asset.import", { asset });
    await this.command("notes.importMidiRaw", rawImport);
    await this.saveNow();
    return revisionId;
  }
  override async importNoteMidi() {
    const project = this.state.project,
      epoch = this.epoch;
    assert(project, "请先创建工程");
    const file = await chooseLocalFile(".mid,.midi");
    if (!file) return;
    assert(
      this.epoch === epoch &&
        this.state.project?.id === project.id &&
        this.state.project.version === project.version,
      "工程已变化，请重新选择 MIDI",
    );
    return this.importMidiFile(file);
  }
  private async exportFixed(
    label: string,
    generate: (
      doc: NonNullable<ReturnType<typeof working>["noteDocument"]>,
      name: string,
      revisionId: string,
    ) => Promise<void>,
  ) {
    assert(!this.generating, "已有本机文件正在生成");
    this.generating = true;
    this.patch({ exporting: true, error: "" });
    try {
      const project = this.state.project;
      assert(project && working(project).noteDocument, "请先创建音符文档");
      this.outputOwner = {
        epoch: this.epoch,
        projectId: project.id,
        branchId: project.activeBranchId,
        abort: new AbortController(),
      };
      const doc = clone(working(project).noteDocument!),
        revisionId = (await this.command("revision.snapshot", {
          name: label + "固定来源",
        })) as string;
      await this.saveNow();
      assert(
        this.state.saveStatus === "saved",
        this.state.saveError || "本机保存失败",
      );
      this.assertOutputOwner();
      await generate(doc, project.name, revisionId);
    } finally {
      this.generating = false;
      this.outputOwner = null;
      this.patch({ exporting: false });
    }
  }
  private assertOutputOwner() {
    const owner = this.outputOwner;
    assert(
      owner &&
        !owner.abort.signal.aborted &&
        owner.epoch === this.epoch &&
        this.state.project?.id === owner.projectId &&
        this.state.project.activeBranchId === owner.branchId,
      "工程或分支已变化，已停止原本机文件生成",
    );
    return owner;
  }
  private async offer(
    name: string,
    blob: Blob,
    label: string,
    projectId: string,
  ) {
    this.assertOutputOwner();
    const item = await this.downloads.add(projectId, name, blob, label);
    this.assertOutputOwner();
    this.downloads.download(item);
  }
  override async exportNoteMidi() {
    const id = this.state.project?.id;
    await this.exportFixed("MIDI", async (doc, name) => {
      const result = writeMidi(doc);
      await this.offer(
        name + ".mid",
        binaryBlob(result.bytes, "audio/midi"),
        "MIDI",
        id!,
      );
    });
  }
  override async exportJianpu(options: JianpuOptions) {
    const id = this.state.project?.id;
    await this.exportFixed("简谱", async (doc, name, revisionId) => {
      const result = renderJianpu(doc, parseJianpuOptions(clone(options))),
        { zipSync, strToU8 } = await import("fflate");
      const files: Record<string, Uint8Array> = {
        "manifest.json": strToU8(
          JSON.stringify(
            {
              format: "astrune-local-jianpu/1",
              projectId: id,
              revisionId,
              document: doc,
              options: result.options,
              warning: result.warning,
            },
            null,
            2,
          ),
        ),
      };
      const {finishScorePages}=await import('./exports/score-folio');
      const {removeJianpuMetadata}=await import('./exports/category-pages');
      const decorated=await finishScorePages(result.pages.map(page=>removeJianpuMetadata(page.svg,doc.id)),'jianpu',this.assertOutputOwner().abort.signal);
      for (const page of result.pages){
        files[`page-${page.index + 1}.svg`] = strToU8(decorated[page.index]);
        // Keep the original per-page provenance alongside the decorated, passive SVG.
        const parsed=new DOMParser().parseFromString(page.svg,'image/svg+xml');
        const metadata=parsed.querySelector('metadata')?.textContent;
        if(metadata)files[`page-${page.index + 1}.source.json`]=strToU8(metadata);
      }
      await this.offer(
        name + ".jianpu.zip",
        binaryBlob(zipSync(files), "application/zip"),
        "简谱",
        id!,
      );
    });
  }
  override async refreshScoreEngine(): Promise<ScoreEngineStatus> {
    const value: ScoreEngineStatus = {
      state: "ready",
      identity: {
        format: "shengxu-browser-score-render-identity/1",
        engine: { name: "Verovio", version: "6.3.0" },
        printer: { name: "Browser", layout: "a4-portrait-v1" },
      },
      quality: "NOT_EVALUATED",
    };
    this.patch({ scoreEngine: value });
    return value;
  }
  override async exportNoteNotation(
    options: MusicXmlOptions,
    includePdf: boolean,
  ) {
    const id = this.state.project?.id;
    this.patch({ notationPreparing: true });
    try {
      await this.exportFixed("谱面", async (doc, name) => {
        const captured = clone(options),
          xml = serializeMusicXml(doc, captured).xml;
        await this.offer(
          name + ".musicxml",
          new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }),
          "MusicXML",
          id!,
        );
        if (includePdf) {
          const { renderNotationLocal } = await import("./exports/notation"),
            { printNotationPages } = await import("./exports/print");
          const result = await renderNotationLocal(
            doc,
            captured,
            this.assertOutputOwner().abort.signal,
          );
          const {finishScorePages}=await import('./exports/score-folio');
          result.pages=await finishScorePages(result.pages,'piano',this.assertOutputOwner().abort.signal);
          const { zipSync, strToU8 } = await import("fflate");
          await this.offer(
            name + ".score.zip",
            binaryBlob(
              zipSync(
                Object.fromEntries(
                  result.pages.map((svg, i) => [
                    `page-${i + 1}.svg`,
                    strToU8(svg),
                  ]),
                ),
              ),
              "application/zip",
            ),
            "五线谱 SVG",
            id!,
          );
          await printNotationPages(
            result.pages,
            captured.title,
            this.assertOutputOwner().abort.signal,
          );
        }
      });
    } finally {
      this.patch({ notationPreparing: false });
    }
  }
  override async exportNoteReferenceWav(
    startSec: number,
    endSec: number,
    _bounded = false,
  ) {
    assert(_bounded===false,'请使用本机参考 WAV 导出；分段渲染仅适用于桌面版');
    const id = this.state.project?.id;
    this.patch({ noteReferencePreparing: true });
    try {
      await this.exportFixed("参考 WAV", async (doc, name, revisionId) => {
        const { renderNoteAudition } = await import(
            "../../../src/audio/note-audition"
          ),
          { encodeWav } = await import("../../../src/audio/wav");
        const result = await renderNoteAudition(doc, {
          startSec,
          endSec,
          signal: this.assertOutputOwner().abort.signal,
        });
        const channels = [
          new Float32Array(result.pcm.frames),
          new Float32Array(result.pcm.frames),
        ];
        for (let i = 0; i < result.pcm.frames; i++) {
          channels[0][i] = result.pcm.interleaved[i * 2];
          channels[1][i] = result.pcm.interleaved[i * 2 + 1];
        }
        await this.offer(
          name + "-reference.wav",
          new Blob([encodeWav(channels, result.pcm.sampleRate)], {
            type: "audio/wav",
          }),
          "参考 WAV",
          id!,
        );
        const { pcm, ...metadata } = result;
        this.assertOutputOwner();
        await this.downloads.add(
          id!,
          name + "-reference.json",
          new Blob(
            [
              JSON.stringify(
                {
                  format: "astrune-local-reference/1",
                  projectId: id,
                  revisionId,
                  document: doc,
                  pcm: {
                    sampleRate: pcm.sampleRate,
                    channels: pcm.channels,
                    frames: pcm.frames,
                  },
                  ...metadata,
                },
                null,
                2,
              ),
            ],
            { type: "application/json" },
          ),
          "参考 WAV 来源",
        );
      });
    } finally {
      this.patch({ noteReferencePreparing: false });
    }
  }
}
