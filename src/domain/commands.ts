import {
  activeBranch,
  clone,
  clipFades,
  clipFadeEnvelope,
  createComposition,
  LIMITS,
  TEMPLATES,
  uid,
  working,
  type Asset,
  type Brief,
  type Category,
  type Composition,
  type Marker,
  type Project,
  type Reference,
  type Source,
  type Template,
  type Video,
} from "./model";
import {
  assert,
  failure,
  finite,
  nonempty,
  type Result,
  WorkbenchError,
} from "./errors";
import { validateProject } from "./validation";
import { validateVideoPlan } from "../video/plan";
import { referenceCardSchema } from "../video/config";
import { parseNoteDocument, applyNoteEdits, quantizeForScore, beginCorrection } from "../score/notes";
import { parseMidiImportRecord, type MidiImportRecord } from "../score/midi-source";
import { parseTranscriptionRecord, TRANSCRIPTION_MIME, type TranscriptionRecord } from "../score/transcription";
import { MIDI_LIMITS } from "../score/midi";
import { sha256Utf8 } from "./command-digest";
import type { NoteDocument, NoteVoice, TempoPoint, TimeSignaturePoint, LocalNoteAdoption } from "../score/types";
import type { NoteEdit } from "../score/notes";
import type { ArrangeCommand } from "../score/arrangement-types";
import { prepareNoteArrangement } from "../score/arrangement-workflow";
import {preparePianoSimplification} from '../score/piano-simplification-workflow';
import type {PianoSimplificationCommand} from '../score/piano-simplification-types';
import {prepareLocalNoteComparison,buildLocalAdoptedDocument,localNoteIdentity} from "../score/local-adoption";
import { parseNoteReferenceRetention, type NoteReferenceRetentionAssets } from "../score/reference-retention";
import { taskRevisionIssue } from "./task-intake";

export interface CommandMap {
  "notes.importTranscriptionRaw": { revisionId: string; document: NoteDocument; record: TranscriptionRecord; name: string };
  "notes.importMidiRaw": { revisionId: string; document: NoteDocument; record: MidiImportRecord; name: string };
  "notes.fromRaw": { revisionId: string; documentId: string; category?: Category; name?: string };
  "notes.adoptLocal": Omit<LocalNoteAdoption,'id'> & {adoptionId:string;documentId:string;name:string};
  "notes.initialize": { document: NoteDocument };
  "notes.edit": { edits: NoteEdit[] };
  "notes.simplifyPianoLeft": PianoSimplificationCommand;
  "notes.quantize": { gridTicks: number };
  "notes.fromLegacy": { revisionId: string; documentId: string; voice: NoteVoice; tempoMap: TempoPoint[]; timeSignatures: TimeSignaturePoint[] };
  "timeline.applyRemix": { composition: Composition };
  "project.create": { name: string; template: Template; category?: Category };
  "task.fromRevision": { revisionId: string; name: string; category: Category };
  "project.rename": { name: string };
  "asset.import": { asset: Asset };
  /** Internal retain transaction only; desktop ui_command must refuse this type. */
  "asset.retainNoteReference": NoteReferenceRetentionAssets;
  "timeline.addClip": {
    trackId: string;
    assetId: string;
    startSec: number;
    sourceOffsetSec?: number;
    durationSec?: number;
  };
  "timeline.moveClip": { clipId: string; startSec: number; trackId?: string };
  "timeline.trimClip": {
    clipId: string;
    startSec: number;
    sourceOffsetSec: number;
    durationSec: number;
  };
  "timeline.splitClip": { clipId: string; atSec: number };
  "timeline.setFades": {
    clipId: string;
    fadeInSec: number;
    fadeOutSec: number;
  };
  "timeline.deleteClip": { clipId: string };
  "timeline.applyAnalysis": {
    markers?: Marker[];
    trackId?: string;
    assetId?: string;
    ranges?: {
      startSec: number;
      sourceOffsetSec: number;
      durationSec: number;
    }[];
  };
  "track.add": { name: string };
  "track.rename": { trackId: string; name: string };
  "track.setGain": { trackId: string; gain: number };
  "track.setMute": { trackId: string; mute: boolean };
  "track.setSolo": { trackId: string; solo: boolean };
  "revision.snapshot": { name: string };
  "revision.branch": { revisionId: string; name: string; category?: Category };
  "revision.restore": { revisionId: string; name: string };
  "branch.switch": { branchId: string };
  "template.apply": { template: Template; name: string };
  "brief.update": { brief: Brief };
  "config.update": { config: Composition["config"] };
  "category.configure": { category: Category; name: string };
  "markers.update": { markers: Marker[] };
  "video.update": { video: Video };
  "reference.add": { reference: Reference };
  "reference.update": { reference: Reference };
  "reference.delete": { referenceId: string };
  "history.undo": Record<string, never>;
  "history.redo": Record<string, never>;
  "audio.export": { startSec: number; endSec: number };
  transcribe: Record<string, unknown>;
  arrange: ArrangeCommand;
  "remix.plan": Record<string, unknown>;
  "remix.preview": Record<string, unknown>;
  "video.render": Record<string, unknown>;
}
export type CommandName = keyof CommandMap;
export interface Envelope<K extends CommandName> {
  commandId: string;
  projectId: string;
  expectedRevision: number;
  source: Source;
  type: K;
  params: CommandMap[K];
}
export interface ExportPort {
  exportAudio(
    project: Project,
    params: CommandMap["audio.export"],
    signal?: AbortSignal,
  ): Promise<Blob>;
}
interface UndoEntry {
  branchId: string;
  before: Composition;
  after: Composition;
}
const unavailable = new Set([
  "transcribe",
  "remix.plan",
  "remix.preview",
  "video.render",
]);
const undoable = (type: string) =>
  (type.startsWith("notes.") && !["notes.importMidiRaw", "notes.importTranscriptionRaw", "notes.fromRaw", "notes.adoptLocal"].includes(type)) ||
  type.startsWith("timeline.") ||
  type.startsWith("track.") ||
  [
    "brief.update",
    "config.update",
    "video.update",
    "reference.add",
    "reference.update",
    "reference.delete",
    "markers.update",
  ].includes(type);

// This service has no DOM, IndexedDB, or Web Audio dependency. Adapters supply the ports.
export class CommandService {
  project: Project | null;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private pending = new Set<string>();
  constructor(
    project: Project | null = null,
    private exporter?: ExportPort,
  ) {
    this.project = project ? clone(project) : null;
  }
  get canUndo() {
    return this.undoStack.some(
      (e) => e.branchId === this.project?.activeBranchId,
    );
  }
  get canRedo() {
    return this.redoStack.some(
      (e) => e.branchId === this.project?.activeBranchId,
    );
  }
  fork(): CommandService {
    const candidate = new CommandService(this.project, this.exporter);
    candidate.undoStack = clone(this.undoStack);
    candidate.redoStack = clone(this.redoStack);
    return candidate;
  }
  execute<K extends Exclude<CommandName, "audio.export">>(
    command: Envelope<K>,
  ): Result<unknown> {
    const oldUndo = this.undoStack.slice();
    const oldRedo = this.redoStack.slice();
    try {
      const replay = this.check(command);
      if (replay) return replay;
      if (unavailable.has(command.type))
        throw new WorkbenchError(
          command.type === "video.render" ? "unsupported" : "unavailable",
          command.type === "video.render"
            ? "视频编码尚未接入"
            : "Agent / 模型后端未连接",
        );
      if (command.type === "project.create") {
        const p = command.params as CommandMap["project.create"];
        nonempty(p.name, "工程名");
        assert(Object.hasOwn(TEMPLATES, p.template), "未知模板");
        const category = p.category ?? "remix";
        assert(["remix", "transcribe", "game", "guzheng", "piano"].includes(category), "未知任务目标");
        const composition = createComposition(p.template);
        composition.category = category;
        const branchId = uid();
        const created: Project = {
          schemaVersion: 1,
          id: command.projectId,
          name: p.name.trim(),
          version: 0,
          activeBranchId: branchId,
          assets: {},
          branches: [
            {
              id: branchId,
              name: "主分支",
              parentRevisionId: null,
              sourceTranscriptionId: null,
              status: category === "remix" ? "working" : "configuration",
              working: composition,
            },
          ],
          revisions: [],
          changes: [],
          receipts: [],
        };
        this.record(command, created.id, created);
        this.project = created;
        return { ok: true, value: created.id, version: created.version };
      }
      const previous = this.project!;
      const project = clone(previous);
      const before = clone(working(project));
      const value = this.apply(project, command.type, command.params);
      this.record(command, value, project);
      this.project = project;
      if (undoable(command.type)) {
        this.undoStack.push({
          branchId: project.activeBranchId,
          before,
          after: clone(working(project)),
        });
        if (this.undoStack.length > 100) this.undoStack.shift();
        this.redoStack = this.redoStack.filter(
          (e) => e.branchId !== project.activeBranchId,
        );
      }
      return { ok: true, value, version: project.version };
    } catch (error) {
      this.undoStack = oldUndo;
      this.redoStack = oldRedo;
      return failure(error);
    }
  }
  async executeExport(
    command: Envelope<"audio.export">,
    signal?: AbortSignal,
  ): Promise<Result<Blob>> {
    let acquired = false;
    try {
      this.check(command, false);
      assert(
        !this.project!.receipts.some(
          (r) => r.commandId === command.commandId,
        ) && !this.pending.has(command.commandId),
        "此导出命令已执行或正在执行",
        "duplicate",
      );
      finite(command.params.startSec, 0, LIMITS.projectSec, "导出起点");
      finite(command.params.endSec, 0, LIMITS.projectSec, "导出终点");
      assert(
        command.params.endSec > command.params.startSec,
        "导出范围不能为空",
      );
      assert(this.exporter, "音频导出适配器未连接", "unavailable");
      this.pending.add(command.commandId);
      acquired = true;
      const project = clone(this.project!);
      const blob = await this.exporter.exportAudio(
        project,
        command.params,
        signal,
      );
      if (signal?.aborted) throw new WorkbenchError("cancelled", "导出已取消");
      assert(
        this.project?.id === project.id,
        "工程已切换，忽略过期导出",
        "conflict",
      );
      const candidate = clone(this.project!);
      this.record(
        command,
        { renderedRevision: project.version, bytes: blob.size },
        candidate,
        project.activeBranchId,
      );
      this.project = candidate;
      return { ok: true, value: blob, version: this.project!.version };
    } catch (e) {
      return failure(e);
    } finally {
      if (acquired) this.pending.delete(command.commandId);
    }
  }
  private check<K extends CommandName>(
    c: Envelope<K>,
    replay = true,
  ): Result<unknown> | null {
    nonempty(c.commandId, "commandId");
    nonempty(c.projectId, "projectId");
    assert(
      /^[a-zA-Z0-9-]{1,100}$/.test(c.commandId) &&
        /^[a-zA-Z0-9-]{1,100}$/.test(c.projectId),
      "命令与工程 ID 格式无效",
    );
    assert(!this.pending.has(c.commandId), "此命令 ID 正在执行", "duplicate");
    assert(["user", "template", "agent"].includes(c.source), "无效命令来源");
    finite(c.expectedRevision, 0, Number.MAX_SAFE_INTEGER, "expectedRevision");
    assert(Number.isInteger(c.expectedRevision), "expectedRevision 必须为整数");
    assert(c.params && typeof c.params === "object", "命令参数必须是对象");
    if (this.project) {
      assert(this.project.id === c.projectId, "工程 ID 不匹配", "conflict");
      const receipt = this.project.receipts.find(
        (r) => r.commandId === c.commandId,
      );
      if (receipt && replay) {
        assert(
          receipt.fingerprint === this.fingerprint(c),
          "commandId 已用于另一条命令",
          "duplicate",
        );
        return {
          ok: true,
          value: clone(receipt.value),
          version: receipt.version,
          replayed: true,
        };
      }
      assert(
        this.project.version === c.expectedRevision,
        "工程已更新，请刷新版本后重试",
        "conflict",
      );
      assert(
        c.type !== "project.create",
        "不能在已有工程内重复创建工程",
        "conflict",
      );
    } else
      assert(
        c.type === "project.create" && c.expectedRevision === 0,
        "尚未创建工程",
        "not_found",
      );
    return null;
  }
  private fingerprint(c: Envelope<CommandName>) {
    const body = JSON.stringify([c.type, c.params, c.source, c.projectId]);
    return ["notes.importMidiRaw", "notes.importTranscriptionRaw", "notes.adoptLocal", "asset.retainNoteReference", "arrange", "notes.simplifyPianoLeft"].includes(c.type) ? "sha256:" + sha256Utf8(body) : body;
  }
  private record(
    c: Envelope<CommandName>,
    value: unknown,
    p = this.project!,
    branchId = p.activeBranchId,
  ) {
    p.version++;
    p.changes.push({
      commandId: c.commandId,
      command: c.type,
      source: c.source,
      branchId,
      version: p.version,
      at: new Date().toISOString(),
      detail: JSON.stringify(c.params).slice(0, 320),
    });
    p.receipts.push({
      commandId: c.commandId,
      fingerprint: this.fingerprint(c),
      value: clone(value ?? null),
      version: p.version,
    });
    try {
      validateProject(p);
    } catch (e) {
      throw new WorkbenchError(
        "invalid_params",
        e instanceof Error ? e.message : "命令产生无效工程",
      );
    }
  }
  private apply(p: Project, type: string, raw: unknown): unknown {
    const comp = working(p);
    const params = raw as Record<string, never>;
    const track = (id: string) => {
      const t = comp.tracks.find((t) => t.id === id);
      assert(t, "找不到音轨", "not_found");
      return t;
    };
    const locate = (id: string) => {
      const t = comp.tracks.find((t) => t.clips.some((c) => c.id === id));
      assert(t, "找不到片段", "not_found");
      return { t, c: t.clips.find((c) => c.id === id)! };
    };
    switch (type) {
      case "notes.importTranscriptionRaw": {
        assert(Object.keys(params).every(k => ["revisionId", "document", "record", "name"].includes(k)), "未知转录原始导入参数");
        const request = raw as CommandMap["notes.importTranscriptionRaw"];
        assert(typeof request.revisionId === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(request.revisionId), "原始快照ID无效");
        assert(!p.revisions.some(r => r.id === request.revisionId), "原始快照ID已存在，不能覆盖", "conflict");
        nonempty(request.name, "原始转录快照名称");
        const document = parseNoteDocument(request.document), record = parseTranscriptionRecord(request.record);
        assert(document.stage === "raw" && document.source.kind === "transcription" && document.sourceRawRevisionId === null && document.parentRevisionId === null,
          "仅导入真实转录原始文档，不能冒充校订副本");
        const composition = createComposition("light"); composition.category = "transcribe"; composition.noteDocument = document;
        p.revisions.push({ id: request.revisionId, name: request.name.trim(), createdAt: new Date().toISOString(), branchId: p.activeBranchId,
          parentRevisionId: activeBranch(p).parentRevisionId, kind: "snapshot", composition, transcriptionImport: record });
        // record() validates all source/artifact/raw bindings before publishing.
        return request.revisionId;
      }
      case "notes.importMidiRaw": {
        assert(Object.keys(params).every(k => ["revisionId", "document", "record", "name"].includes(k)), "未知MIDI原始导入参数");
        const request = raw as CommandMap["notes.importMidiRaw"];
        assert(typeof request.revisionId === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(request.revisionId), "原始快照ID无效");
        assert(!p.revisions.some(r => r.id === request.revisionId), "原始快照ID已存在，不能覆盖", "conflict");
        nonempty(request.name, "原始MIDI快照名称");
        const document = parseNoteDocument(request.document), record = parseMidiImportRecord(request.record);
        assert(document.stage === "raw" && document.source.kind === "midi" && document.sourceRawRevisionId === null && document.parentRevisionId === null,
          "仅导入实际MIDI原始文档，不能冒充校订副本");
        assert(document.source.assetId === record.assetId && document.source.sha256 === record.sha256,
          "MIDI来源记录与原始文档不一致");
        const asset = p.assets[record.assetId];
        assert(asset?.kind === "midi" && asset.hash === record.sha256, "固定MIDI源资产不存在或哈希不匹配", "not_found");
        // A new MIDI source is independent of the current remix's compiled plan/audio.
        const composition = createComposition("light"); composition.category = "transcribe"; composition.noteDocument = document;
        p.revisions.push({ id: request.revisionId, name: request.name.trim(), createdAt: new Date().toISOString(), branchId: p.activeBranchId,
          parentRevisionId: activeBranch(p).parentRevisionId, kind: "snapshot", composition, midiImport: record });
        return request.revisionId;
      }
      case "notes.fromRaw": {
        assert(Object.keys(params).every(k => ["revisionId", "documentId", "category", "name"].includes(k)), "未知原始音符校订参数");
        const request = raw as CommandMap["notes.fromRaw"], revision = p.revisions.find(r => r.id === request.revisionId), original = revision?.composition.noteDocument;
        assert(revision?.kind === "snapshot" && original?.stage === "raw" &&
          ((revision.midiImport && original.source.kind === "midi") || (revision.transcriptionImport && original.source.kind === "transcription")),
          "请选择有固定来源记录的MIDI或转录原始快照", "not_found");
        assert(typeof request.documentId === "string" && request.documentId !== original.id &&
          !p.revisions.some(r => r.composition.noteDocument?.id === request.documentId) &&
          !p.branches.some(b => b.working.noteDocument?.id === request.documentId), "校订文档必须使用新的ID", "conflict");
        const corrected = beginCorrection(original, request.documentId, revision.id, revision.id);
        corrected.notes = corrected.notes.map(n => ({ ...n, sourceNoteIds: [n.id] }));
        const document = parseNoteDocument(corrected), composition = clone(revision.composition), branchId = uid();
        const category = request.category ?? composition.category;
        assert(["transcribe", "game", "guzheng", "piano"].includes(category), "原始音符校订需要音符目标");
        if (request.name !== undefined) nonempty(request.name, "任务名称");
        composition.category = category;
        composition.noteDocument = document;
        // Only this explicitly created branch gains an audition clip. The raw
        // prediction and the existing remix remain immutable source versions.
        if(document.source.kind==='transcription'&&composition.tracks.every(track=>track.clips.length===0)){
          const source=document.source,audio=p.assets[source.assetId],track=composition.tracks[0];
          assert(audio?.kind==='audio'&&audio.hash===source.sha256&&track,
            '固定原音频来源缺失或变化，未创建校订试听片段','corrupt_package');
          assert(source.rangeEndSec<=audio.durationSec&&source.rangeEndSec>source.rangeStartSec,
            '固定原音频片段越界，未创建校订试听片段','corrupt_package');
          track.name='原音频片段';track.gain=1;track.mute=false;track.solo=false;
          track.clips.push({id:uid(),assetId:audio.id,name:audio.name,startSec:0,
            sourceOffsetSec:source.rangeStartSec,durationSec:source.rangeEndSec-source.rangeStartSec,
            gain:1,fadeInSec:0,fadeOutSec:0});
        }
        p.branches.push({ id: branchId, name: (request.name ?? ("校订 · " + revision.name)).slice(0, 200), parentRevisionId: revision.id,
          sourceTranscriptionId: null, status: "working", working: composition });
        p.activeBranchId = branchId;
        return { branchId, documentId: document.id };
      }
      case "notes.adoptLocal": {
        assert(Object.keys(params).every(k=>['adoptionId','baseRevisionId','candidateRawRevisionId','resultRevisionId','documentId','startSec','endSec','actions','name'].includes(k)),
          '未知局部采纳参数');
        const request=raw as CommandMap['notes.adoptLocal'];
        for(const key of ['adoptionId','baseRevisionId','candidateRawRevisionId','resultRevisionId','documentId'] as const)
          assert(typeof request[key]==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(request[key]),'局部采纳稳定ID无效');
        nonempty(request.name,'局部校订候选名称');
        const base=p.revisions.find(r=>r.id===request.baseRevisionId);
        assert(base?.branchId===p.activeBranchId&&localNoteIdentity(base.composition)===localNoteIdentity(comp),
          '工程或校订内容已变化，请重新固定版本并比较；未采用过期结果','conflict');
        assert(!p.revisions.some(r=>r.id===request.resultRevisionId),'结果版本ID已存在','conflict');
        assert(![...p.revisions.map(r=>r.composition),...p.branches.map(b=>b.working)].some(c=>c.noteDocument?.id===request.documentId),
          '结果文档ID已存在','conflict');
        const prepared=prepareLocalNoteComparison(p,request.baseRevisionId,request.candidateRawRevisionId,request.startSec,request.endSec);
        const entry:LocalNoteAdoption={id:request.adoptionId,baseRevisionId:request.baseRevisionId,candidateRawRevisionId:request.candidateRawRevisionId,
          resultRevisionId:request.resultRevisionId,startSec:request.startSec,endSec:request.endSec,actions:request.actions};
        const document=buildLocalAdoptedDocument(prepared,entry,request.documentId),composition=clone(base.composition),branchId=uid();
        composition.noteDocument=document;
        p.branches.push({id:branchId,name:request.name.trim(),parentRevisionId:base.id,sourceTranscriptionId:null,status:'working',working:composition});
        p.revisions.push({id:request.resultRevisionId,name:request.name.trim(),createdAt:new Date().toISOString(),branchId,
          parentRevisionId:base.id,kind:'snapshot',composition:clone(composition)});
        p.activeBranchId=branchId;
        return {branchId,revisionId:request.resultRevisionId,documentId:document.id,scoreInvalidated:prepared.baseDocument.score!==undefined};
      }
      case "arrange": {
        const prepared=prepareNoteArrangement(p,raw),request=prepared.command;
        if(!prepared.record||!prepared.preview.document)
          throw new WorkbenchError('needs_review','适配存在未解决的约束冲突，请先检查预览',{conflicts:prepared.preview.conflicts});
        const base=p.revisions.find(r=>r.id===request.sourceRevisionId)!;
        const sourceBranch=p.branches.find(b=>b.id===base.branchId)!;
        const composition=clone(base.composition);
        composition.category=request.request.kind;
        if(request.request.kind==='game')composition.config.game=request.request.profile.game;
        else if(request.request.kind==='piano'){composition.config.pianoMode=request.request.mode==='melody-simple'?'旋律简易版':'双手基础独奏版';composition.config.difficulty=request.request.leftPattern==='sparse'?'左手稀疏':'左手规则伴奏';}
        else {composition.config.tuning=request.request.profile.name;composition.config.difficulty=request.request.mode==='melody-simple'?'旋律简易版':'基础独奏版';}
        composition.noteDocument=prepared.preview.document;
        composition.noteArrangement=prepared.record;
        p.branches.push({id:request.branchId,name:request.name.trim(),parentRevisionId:base.id,
          sourceTranscriptionId:sourceBranch.sourceTranscriptionId,status:'working',working:composition});
        p.revisions.push({id:request.revisionId,name:request.name.trim(),createdAt:new Date().toISOString(),branchId:request.branchId,
          parentRevisionId:base.id,kind:'snapshot',composition:clone(composition)});
        p.activeBranchId=request.branchId;
        return {branchId:request.branchId,revisionId:request.revisionId,documentId:request.documentId,arrangementId:request.arrangementId,
          warnings:prepared.preview.conflicts,availability:'candidate-unverified'};
      }
      case "notes.simplifyPianoLeft": {
        const prepared=preparePianoSimplification(p,raw),request=prepared.command;
        assert(prepared.record&&prepared.preview.changed,'此范围没有可简化且未被保护的左手音符','needs_review');
        const branch=activeBranch(p),before=clone(comp),at=new Date().toISOString();
        p.revisions.push({id:request.sourceRevisionId,name:request.name.trim()+' · 简化前',createdAt:at,branchId:branch.id,parentRevisionId:branch.parentRevisionId,kind:'snapshot',composition:before});
        comp.noteDocument=prepared.preview.document;
        comp.pianoSimplifications=[...(comp.pianoSimplifications??[]),prepared.record];
        p.revisions.push({id:request.resultRevisionId,name:request.name.trim()+' · 简化后',createdAt:at,branchId:branch.id,parentRevisionId:request.sourceRevisionId,kind:'snapshot',composition:clone(comp)});
        branch.parentRevisionId=request.resultRevisionId;
        return {simplificationId:request.simplificationId,sourceRevisionId:request.sourceRevisionId,resultRevisionId:request.resultRevisionId,
          documentId:comp.noteDocument.id,removed:prepared.preview.removed,protectedSummary:prepared.preview.protectedSummary,
          conflicts:prepared.preview.afterConflicts,reviewRequired:true,availability:'candidate-unverified'};
      }
      case "notes.initialize": {
        assert(Object.keys(params).every(k => k === "document"), "未知音符初始化参数");
        assert(!comp.noteDocument, "当前分支已有音符文档；请先建立新分支", "conflict");
        const document = parseNoteDocument((raw as CommandMap["notes.initialize"]).document);
        assert(document.stage === "corrected" && document.source.kind === "manual" && document.sourceRawRevisionId === null && document.parentRevisionId === null, "手动初始化不能冒充模型原始输出或已有素材来源");
        comp.noteDocument = document;
        return document.id;
      }
      case "notes.edit": {
        assert(Object.keys(params).every(k => k === "edits"), "未知音符编辑参数");
        assert(comp.noteDocument, "请先创建或导入音符文档", "unavailable");
        const result = applyNoteEdits(comp.noteDocument, (raw as CommandMap["notes.edit"]).edits);
        comp.noteDocument = result.document;
        return { documentId: result.document.id, scoreInvalidated: result.scoreInvalidated };
      }
      case "notes.quantize": {
        assert(Object.keys(params).every(k => k === "gridTicks"), "未知谱面量化参数");
        assert(comp.noteDocument, "请先创建或导入音符文档", "unavailable");
        const result = quantizeForScore(comp.noteDocument, (raw as CommandMap["notes.quantize"]).gridTicks);
        comp.noteDocument = result.document;
        return { documentId: result.document.id, shifts: result.shifts };
      }
      case "notes.fromLegacy": {
        assert(Object.keys(params).every(k => ["revisionId", "documentId", "voice", "tempoMap", "timeSignatures"].includes(k)), "未知转录校订参数");
        assert(!comp.noteDocument, "当前分支已有音符文档；请先建立新分支", "conflict");
        const request = raw as CommandMap["notes.fromLegacy"];
        const revision = p.revisions.find(r => r.id === request.revisionId);
        assert(revision?.kind === "transcription" && revision.transcription, "请选择真实已保存的转录快照", "not_found");
        const source = p.assets[revision.transcription.sourceAudioAssetId];
        assert(source?.kind === "audio", "转录原音频不存在", "corrupt_package");
        // Stable note IDs are scoped by the immutable raw revision and index.
        // Unknown legacy backend metadata stays explicitly unrecorded.
        comp.noteDocument = parseNoteDocument({
          format: "shengxu-note-document/1", id: request.documentId, stage: "corrected",
          source: {kind: "transcription", assetId: source.id, sha256: source.hash, rangeStartSec: 0, rangeEndSec: source.durationSec, backendId: "legacy-import", backendVersion: "unrecorded", weightsSha256: null},
          sourceRawRevisionId: revision.id, parentRevisionId: revision.id, durationSec: source.durationSec,
          notes: revision.transcription.notes.map((n, i) => ({...n, id: `legacy-note-${i}`, pitchCents: 0, voiceId: request.voice.id, sourceNoteIds: [`legacy-note-${i}`]})),
          voices: [request.voice], tempoMap: request.tempoMap, timeSignatures: request.timeSignatures, pedal: [],
        });
        return comp.noteDocument.id;
      }
      case "timeline.applyRemix": {
        const incoming = (raw as CommandMap["timeline.applyRemix"]).composition;
        assert(
          incoming.category === "remix" &&
            ["light", "emotion", "meme", "brazilian_funk"].includes(incoming.template) &&
            incoming.remixPlan,
          "需要已校验的重编方案",
        );
        Object.assign(comp, clone(incoming));
        validateProject(p);
        break;
      }
      case "project.rename":
        nonempty(params.name, "工程名");
        p.name = (params.name as string).trim();
        break;
      case "asset.retainNoteReference": {
        assert(Object.keys(params).sort().join(',') === 'manifestAsset,retention,wavAsset', '未知参考音色回库参数');
        const request = raw as CommandMap['asset.retainNoteReference'], retention = parseNoteReferenceRetention(request.retention);
        assert(request.wavAsset?.id === retention.wavAssetId && request.manifestAsset?.id === retention.manifestAssetId,
          '参考音色双素材ID与回库记录不一致');
        assert(!p.assets[retention.wavAssetId] && !p.assets[retention.manifestAssetId], '参考音色素材不可覆盖', 'conflict');
        const previous = p.noteReferenceRetentions ?? [];
        assert(Array.isArray(previous) && !previous.some(r => r.id === retention.id ||
          r.sourceLibraryId === retention.sourceLibraryId && (r.sourceJobId === retention.sourceJobId || r.sourceArtifactId === retention.sourceArtifactId)),
          '该参考任务或回库记录已存在；必须由服务核定已提交的原双素材', 'conflict');
        // No intermediate Project is exposed or validated: record() validates the complete pair once.
        p.assets[retention.wavAssetId] = clone(request.wavAsset);
        p.assets[retention.manifestAssetId] = clone(request.manifestAsset);
        p.noteReferenceRetentions = [...previous, retention];
        return { retention_id: retention.id, source_job_id: retention.sourceJobId,
          wav_asset_id: retention.wavAssetId, manifest_asset_id: retention.manifestAssetId, already_retained: false };
      }
      case "asset.import": {
        const a = (raw as CommandMap["asset.import"]).asset;
        nonempty(a.id, "素材 ID");
        nonempty(a.name, "素材名");
        assert(!p.assets[a.id], "素材不可覆盖", "conflict");
        finite(a.size, 1, LIMITS.fileBytes, "素材大小");
        assert(a.kind === "audio" || a.kind === "image" || a.kind === "midi" || a.kind === "score", "未知素材类型");
        assert(/^[a-f0-9]{64}$/.test(a.hash), "素材缺少 SHA-256");
        if (a.kind === "audio") {
          finite(a.durationSec, 0.001, LIMITS.audioSec, "素材时长");
          finite(a.sampleRate, 8000, 192000, "采样率");
          finite(a.channels, 1, 8, "声道数");
        }
        if (a.kind === "midi") assert(a.mime === "audio/midi" && a.size <= MIDI_LIMITS.bytes && a.durationSec === 0 &&
          a.sampleRate === 0 && a.channels === 0 && a.peaks.length === 0, "MIDI资产不是音频，或超过原MIDI文件限额");
        if (a.kind === "score") assert(a.mime === TRANSCRIPTION_MIME && a.durationSec === 0 && a.sampleRate === 0 && a.channels === 0 && a.peaks.length === 0,
          "转录成果资产必须使用指定ZIP类型及非音频规格");
        assert(
          Array.isArray(a.peaks) &&
            a.peaks.every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
          "波形数据无效",
        );
        p.assets[a.id] = clone(a);
        return a.id;
      }
      case "timeline.addClip": {
        const a = p.assets[params.assetId];
        assert(a?.kind === "audio", "找不到音频素材", "not_found");
        const offset = (params.sourceOffsetSec as number | undefined) ?? 0;
        const duration =
          (params.durationSec as number | undefined) ?? a.durationSec - offset;
        this.clipBounds(params.startSec, offset, duration, a.durationSec);
        const id = uid();
        track(params.trackId).clips.push({
          id,
          assetId: a.id,
          name: a.name,
          startSec: params.startSec,
          sourceOffsetSec: offset,
          durationSec: duration,
        });
        return id;
      }
      case "timeline.moveClip": {
        const { t, c } = locate(params.clipId);
        finite(
          params.startSec,
          0,
          LIMITS.projectSec - c.durationSec,
          "开始位置",
        );
        const dest = params.trackId ? track(params.trackId) : t;
        c.startSec = params.startSec;
        if (dest !== t) {
          t.clips = t.clips.filter((x) => x.id !== c.id);
          dest.clips.push(c);
        }
        break;
      }
      case "timeline.trimClip": {
        const { c } = locate(params.clipId);
        assert(!c.audioEffects?.length,
          "此片段的效果尚未固化，直接裁剪会改变延迟或滤波历史。请先在时间轴点击“保存已处理声音”，选择该轨并覆盖完整片段；将新声音拖入普通工程后再裁剪，原候选保留。",
          "needs_review");
        this.clipBounds(
          params.startSec,
          params.sourceOffsetSec,
          params.durationSec,
          p.assets[c.assetId].durationSec,
        );
        const fades = clipFades(c);
        const sum = fades.fadeInSec + fades.fadeOutSec;
        // Keep fade lengths when possible; shrink both proportionally for short trims.
        const scale = sum > params.durationSec ? params.durationSec / sum : 1;
        Object.assign(c, {
          startSec: params.startSec,
          sourceOffsetSec: params.sourceOffsetSec,
          durationSec: params.durationSec,
          fadeInSec: fades.fadeInSec * scale,
          fadeOutSec: fades.fadeOutSec * scale,
        });
        delete c.fadeEnvelope;
        break;
      }
      case "timeline.setFades": {
        const { c } = locate(params.clipId);
        finite(params.fadeInSec, 0, c.durationSec, "淡入时长");
        finite(params.fadeOutSec, 0, c.durationSec, "淡出时长");
        assert(
          params.fadeInSec + params.fadeOutSec <= c.durationSec,
          "淡入淡出总时长不能超过片段时长",
        );
        c.fadeInSec = params.fadeInSec;
        c.fadeOutSec = params.fadeOutSec;
        delete c.fadeEnvelope;
        break;
      }
      case "timeline.splitClip": {
        const { t, c } = locate(params.clipId);
        assert(!c.audioEffects?.length,
          "此片段的效果尚未固化，直接切分会重新触发效果。请先在时间轴点击“保存已处理声音”，选择该轨并覆盖完整片段；将新声音拖入普通工程后再切分，原候选保留。",
          "needs_review");
        finite(
          params.atSec,
          c.startSec + 0.001,
          c.startSec + c.durationSec - 0.001,
          "切分位置",
        );
        const left = params.atSec - c.startSec;
        const right = c.durationSec - left;
        const inherited = clipFadeEnvelope(c);
        const remainingFades = (offset: number, duration: number) => ({
          fadeInSec: Math.min(
            duration,
            Math.max(0, inherited.fadeInSec - offset),
          ),
          fadeOutSec: Math.min(
            duration,
            Math.max(
              0,
              offset +
                duration -
                (inherited.durationSec - inherited.fadeOutSec),
            ),
          ),
        });
        const id = uid();
        t.clips.push({
          ...c,
          id,
          startSec: params.atSec,
          sourceOffsetSec: c.sourceOffsetSec + left,
          durationSec: right,
          ...remainingFades(inherited.offsetSec + left, right),
          fadeEnvelope: { ...inherited, offsetSec: inherited.offsetSec + left },
        });
        c.durationSec = left;
        Object.assign(c, remainingFades(inherited.offsetSec, left));
        c.fadeEnvelope = { ...inherited };
        return id;
      }
      case "timeline.deleteClip": {
        const { t, c } = locate(params.clipId);
        t.clips = t.clips.filter((x) => x.id !== c.id);
        break;
      }
      case "timeline.applyAnalysis": {
        const batch = raw as CommandMap["timeline.applyAnalysis"];
        if (batch.markers) {
          assert(
            comp.markers.length + batch.markers.length <= 100,
            "最多100个标记",
          );
          for (const marker of batch.markers) {
            nonempty(marker.label, "标记名");
            finite(marker.timeSec, 0, LIMITS.projectSec, "标记位置");
          }
          comp.markers.push(...clone(batch.markers));
        }
        if (batch.ranges) {
          assert(
            batch.ranges.length > 0 && batch.ranges.length <= 100,
            "一次最多100个片段",
          );
          const asset = p.assets[batch.assetId!];
          assert(asset?.kind === "audio", "找不到固定音频素材", "not_found");
          const target = track(batch.trackId!);
          for (const range of batch.ranges) {
            this.clipBounds(
              range.startSec,
              range.sourceOffsetSec,
              range.durationSec,
              asset.durationSec,
            );
            target.clips.push({
              id: uid(),
              assetId: asset.id,
              name: asset.name,
              ...range,
            });
          }
        }
        return {
          markers: batch.markers?.length ?? 0,
          clips: batch.ranges?.length ?? 0,
        };
      }
      case "track.add":
        nonempty(params.name, "音轨名");
        assert(comp.tracks.length < 16, "最多支持 16 条音轨");
        {
          const id = uid();
          comp.tracks.push({
            id,
            name: params.name,
            gain: 1,
            mute: false,
            solo: false,
            color: ["sage", "sand", "slate", "rose"][comp.tracks.length % 4],
            clips: [],
          });
          return id;
        }
      case "track.rename":
        nonempty(params.name, "音轨名");
        track(params.trackId).name = params.name;
        break;
      case "track.setGain":
        finite(params.gain, 0, 2, "轨道音量");
        track(params.trackId).gain = params.gain;
        break;
      case "track.setMute":
        assert(typeof params.mute === "boolean", "静音参数必须为布尔值");
        track(params.trackId).mute = params.mute;
        break;
      case "track.setSolo":
        assert(typeof params.solo === "boolean", "独奏参数必须为布尔值");
        track(params.trackId).solo = params.solo;
        break;
      case "revision.snapshot":
        nonempty(params.name, "快照名");
        return this.snapshot(p, params.name, "snapshot");
      case "revision.restore": {
        nonempty(params.name, "新版本名");
        const rev = p.revisions.find((r) => r.id === params.revisionId);
        assert(rev, "找不到快照", "not_found");
        const sourceBranch = p.branches.find((b) => b.id === rev.branchId)!;
        const id = uid();
        p.branches.push({
          id,
          name: params.name,
          parentRevisionId: rev.id,
          sourceTranscriptionId:
            rev.kind === "transcription"
              ? rev.id
              : sourceBranch.sourceTranscriptionId,
          status: sourceBranch.status,
          working: clone(rev.composition),
        });
        p.activeBranchId = id;
        return this.snapshot(p, params.name, "restored");
      }
      case "task.fromRevision": {
        const request = raw as CommandMap["task.fromRevision"];
        assert(Object.keys(params).every(k => ["revisionId", "name", "category"].includes(k)), "未知新建任务参数");
        nonempty(request.name, "任务名称");
        assert(["remix", "transcribe", "game", "guzheng", "piano"].includes(request.category), "未知任务目标");
        const revision = p.revisions.find(r => r.id === request.revisionId);
        assert(revision, "固定来源版本不存在", "not_found");
        const issue = taskRevisionIssue(request.category, p, revision);
        assert(!issue, issue, "unavailable");
        assert(request.category === "remix" || revision.composition.noteDocument?.stage !== "raw", "请先从原始音符创建独立校订副本");
        const composition = clone(revision.composition), id = uid();
        composition.category = request.category;
        p.branches.push({ id, name: request.name.trim(), parentRevisionId: revision.id,
          sourceTranscriptionId: revision.kind === "transcription" ? revision.id : p.branches.find(b => b.id === revision.branchId)?.sourceTranscriptionId ?? null,
          status: request.category === "remix" ? "working" : "configuration", working: composition });
        p.activeBranchId = id;
        return id;
      }
      case "revision.branch": {
        nonempty(params.name, "分支名");
        const rev = p.revisions.find((r) => r.id === params.revisionId);
        assert(rev, "找不到源快照", "not_found");
        const category =
          (params.category as Category | undefined) ?? rev.composition.category;
        assert(
          ["remix", "transcribe", "game", "guzheng", "piano"].includes(
            category,
          ),
          "未知分类",
        );
        const sourceBranch = p.branches.find((b) => b.id === rev.branchId)!;
        assert(!rev.composition.noteArrangement || category===rev.composition.noteArrangement.request.kind,
          "跨目标改编请重新选择原曲校订快照，不能沿用已有适配结果", "unavailable");
        if (["game", "guzheng", "piano"].includes(category))
          assert(
            rev.kind === "transcription" ||
              rev.composition.noteDocument?.stage === "corrected" ||
              rev.composition.noteDocument?.stage === "arranged" ||
              category === rev.composition.category,
            "乐谱派生必须选择真实原曲转录版本；当前尚无转录结果",
            "unavailable",
          );
        const id = uid();
        const composition = clone(rev.composition);
        composition.category = category;
        p.branches.push({
          id,
          name: params.name,
          parentRevisionId: rev.id,
          sourceTranscriptionId:
            rev.kind === "transcription"
              ? rev.id
              : sourceBranch.sourceTranscriptionId,
          status: category === "remix" ? "working" : "configuration",
          working: composition,
        });
        p.activeBranchId = id;
        return id;
      }
      case "branch.switch":
        assert(
          p.branches.some((b) => b.id === params.branchId),
          "找不到分支",
          "not_found",
        );
        p.activeBranchId = params.branchId;
        break;
      case "template.apply": {
        nonempty(params.name, "分支名");
        assert(
          Object.hasOwn(TEMPLATES, params.template),
          "未知模板",
        );
        const parentRevisionId = this.snapshot(p, "套用模板前", "snapshot");
        const id = uid();
        p.branches.push({
          id,
          name: params.name,
          parentRevisionId,
          sourceTranscriptionId: null,
          status: "working",
          working: createComposition(params.template),
        });
        p.activeBranchId = id;
        return id;
      }
      case "brief.update": {
        const b = (raw as CommandMap["brief.update"]).brief;
        finite(b.targetSec, 1, LIMITS.projectSec, "目标时长");
        for (const v of [b.keep, b.allowed, b.forbidden, b.structure])
          assert(
            typeof v === "string" && v.length <= 5000,
            "制作要求过长或无效",
          );
        comp.brief = clone(b);
        break;
      }
      case "config.update": {
        const c = (raw as CommandMap["config.update"]).config;
        if (c.bpm !== null) finite(c.bpm, 20, 300, "手动 BPM");
        for (const v of [c.game, c.tuning, c.difficulty, c.pianoMode])
          nonempty(v, "配置");
        comp.config = clone(c);
        break;
      }
      case "category.configure": {
        nonempty(params.name, "配置分支名");
        assert(
          ["transcribe", "game", "guzheng", "piano"].includes(params.category),
          "此类别不需要配置分支",
        );
        const parentRevisionId = this.snapshot(p, "创建配置分支前", "snapshot");
        const id = uid();
        const composition = createComposition(comp.template);
        composition.category = params.category;
        composition.config = clone(comp.config);
        p.branches.push({
          id,
          name: params.name,
          parentRevisionId,
          sourceTranscriptionId: null,
          status: "configuration",
          working: composition,
        });
        p.activeBranchId = id;
        return id;
      }
      case "markers.update": {
        const m = (raw as CommandMap["markers.update"]).markers;
        assert(m.length <= 100, "最多 100 个标记");
        for (const x of m) {
          nonempty(x.label, "段落名");
          finite(x.timeSec, 0, LIMITS.projectSec, "标记位置");
        }
        comp.markers = clone(m);
        break;
      }
      case "video.update": {
        const v = (raw as CommandMap["video.update"]).video;
        nonempty(v.title, "视频标题");
        validateVideoPlan(v, p.assets, comp.tracks.length);
        if (v.backgroundAssetId)
          assert(
            p.assets[v.backgroundAssetId]?.kind === "image",
            "背景图片不存在",
          );
        assert(v.subtitles.length <= 200, "最多 200 条字幕");
        for (const s of v.subtitles) {
          finite(s.startSec, 0, LIMITS.projectSec, "字幕开始");
          finite(s.endSec, s.startSec + 1 / 48000, LIMITS.projectSec, "字幕结束");
          nonempty(s.text, "字幕");
        }
        comp.video = clone(v);
        if (v.render) comp.masterGain = v.render.bus_gain;
        break;
      }
      case "reference.add":
      case "reference.update": {
        const ref = (raw as CommandMap["reference.add"]).reference;
        assert(referenceCardSchema.safeParse(ref).success, "参考卡字段无效");
        if (ref.excerpt) assert(ref.excerpt.endSec > ref.excerpt.startSec, "参考片段范围无效");
        nonempty(ref.id, "参考 ID");
        nonempty(ref.title, "参考标题");
        if (ref.url) {
          const url = new URL(ref.url);
          assert(
            ["http:", "https:"].includes(url.protocol),
            "只接受 HTTP/HTTPS 参考链接",
          );
        }
        if (ref.imageAssetId)
          assert(
            p.assets[ref.imageAssetId]?.kind === "image",
            "参考截图不存在",
          );
        if (ref.reusableVideo?.backgroundAssetId) assert(p.assets[ref.reusableVideo.backgroundAssetId]?.kind === "image", "复用背景图不存在");
        const index = comp.references.findIndex(r => r.id === ref.id);
        assert(type === "reference.update" ? index >= 0 : comp.references.length < 100 && index < 0,
          "参考卡不存在、数量超限或 ID 重复");
        for (const v of [ref.observation, ref.audioNote, ref.videoNote])
          assert(typeof v === "string" && v.length <= 5000, "参考备注无效");
        if (type === "reference.update") comp.references[index] = clone(ref);
        else comp.references.push(clone(ref));
        return ref.id;
      }
      case "reference.delete":
        comp.references = comp.references.filter(
          (r) => r.id !== params.referenceId,
        );
        break;
      case "history.undo":
      case "history.redo": {
        const from = type === "history.undo" ? this.undoStack : this.redoStack;
        const to = type === "history.undo" ? this.redoStack : this.undoStack;
        const idx = from.findLastIndex((e) => e.branchId === p.activeBranchId);
        assert(idx >= 0, "没有可撤销或重做的操作");
        const entry = from.splice(idx, 1)[0];
        activeBranch(p).working = clone(
          type === "history.undo" ? entry.before : entry.after,
        );
        to.push(entry);
        break;
      }
      default:
        throw new WorkbenchError("unsupported", `不支持的命令：${type}`);
    }
    return null;
  }
  private snapshot(p: Project, name: string, kind: "snapshot" | "restored") {
    const branch = activeBranch(p);
    const id = uid();
    p.revisions.push({
      id,
      name,
      kind,
      createdAt: new Date().toISOString(),
      branchId: branch.id,
      parentRevisionId: branch.parentRevisionId,
      composition: clone(branch.working),
    });
    branch.parentRevisionId = id;
    return id;
  }
  private clipBounds(
    start: number,
    offset: number,
    duration: number,
    sourceDuration: number,
  ) {
    finite(start, 0, LIMITS.projectSec, "工程开始");
    finite(offset, 0, sourceDuration, "源偏移");
    finite(duration, 0.001, sourceDuration, "片段时长");
    assert(offset + duration <= sourceDuration + 0.00001, "裁剪超出原素材边界");
    assert(start + duration <= LIMITS.projectSec, "工程最长 600 秒");
  }
}
