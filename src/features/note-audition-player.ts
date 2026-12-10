import { AudioEngine } from '../audio/engine';
import { renderNoteAudition } from '../audio/note-audition';
import { assert, finite } from '../domain/errors';
import { LIMITS, working, type Project } from '../domain/model';
import { parseNoteDocument } from '../score/notes';
import type { NoteDocument } from '../score/types';

export type NoteAuditionMode = 'reference' | 'source';
export interface NoteAuditionState {
  projectId: string;
  branchId: string;
  documentId: string;
  durationSec: number;
  mode: NoteAuditionMode;
  sourceAvailable: boolean;
  sourceReason: string;
  preparing: boolean;
  error: string;
  lastRange?: {
    mode: NoteAuditionMode;
    documentStartSec: number;
    documentEndSec: number;
    sourceStartFrame: number;
    sourceEndFrame: number;
    sampleRate: number;
    silent: boolean | null;
  };
}
interface Binding {
  key: string;
  projectId: string;
  branchId: string;
  document: NoteDocument;
}

/** Transient audition only. Project/library writes remain in CommandService. */
export class NoteAuditionPlayer {
  private workspace = false;
  private binding?: Binding;
  private view: NoteAuditionState | null = null;
  private generation = 0;
  private abort?: AbortController;
  private arrangementPosition = 0;
  private arrangementProjectId?: string;

  constructor(
    private readonly engine: AudioEngine,
    private readonly currentProject: () => Project | null,
    private readonly changed: (state: NoteAuditionState | null) => void,
    private readonly stopOtherPreview: () => void,
  ) {}

  get active() { return this.workspace; }

  private key(project: Project, document: NoteDocument): string {
    // A new export snapshot/head is irrelevant; changed notes or source identity
    // invalidate an in-flight render even when the document ID is unchanged.
    const asset = document.source.kind === 'transcription' ? project.assets[document.source.assetId] : null;
    return JSON.stringify([project.id, project.activeBranchId, document, asset?.hash, asset?.kind]);
  }

  private publish(state: NoteAuditionState | null) {
    this.view = state;
    this.changed(state);
  }

  private source(project: Project, document: NoteDocument): { buffer?: AudioBuffer; reason: string } {
    if (document.source.kind !== 'transcription') return { reason: '此文档没有原录音；可使用参考音色试听。' };
    const source = document.source, asset = project.assets[source.assetId], buffer = this.engine.buffers.get(source.assetId);
    if (!asset || asset.kind !== 'audio' || asset.hash !== source.sha256 || !buffer) {
      return { reason: '原录音身份或已解码音频不匹配，不能用其他音轨代替。' };
    }
    if (buffer.sampleRate !== asset.sampleRate || buffer.numberOfChannels !== asset.channels ||
        source.rangeStartSec < 0 || source.rangeEndSec > buffer.duration + 1e-9 ||
        // Same source-duration contract as parseNoteDocument (seconds).
        Math.abs(source.rangeEndSec - source.rangeStartSec - document.durationSec) > 1e-8) {
      return { reason: '原录音范围或实际采样参数不匹配。' };
    }
    return { buffer, reason: '' };
  }

  enter(project: Project | null) {
    if (this.workspace) return;
    this.arrangementPosition = this.engine.position;
    this.arrangementProjectId = project?.id;
    this.workspace = true;
    this.stopOtherPreview();
    this.engine.pause();
    this.sync(project);
  }

  /** Call before publishing a new project to the UI, including remote edits. */
  sync(project: Project | null) {
    if (!this.workspace) return;
    // A project without notes still owns its own arrangement clock. Handle it
    // before the no-document return so it cannot inherit another project's seek.
    if (this.arrangementProjectId !== project?.id) {
      this.arrangementPosition = 0;
      this.arrangementProjectId = project?.id;
    }
    const input = project ? working(project).noteDocument : undefined;
    const nextKey = project && input ? this.key(project, input) : undefined;
    if (this.binding?.key === nextKey && (nextKey !== undefined || this.view === null)) return;
    const previous = this.binding;
    const position = this.engine.position;
    this.cancel();
    this.stopOtherPreview();
    if (!project || !input) {
      this.binding = undefined;
      this.engine.seek(0);
      this.publish(null);
      return;
    }
    const document = parseNoteDocument(input);
    const sameDocument = previous?.projectId === project.id && previous.branchId === project.activeBranchId && previous.document.id === document.id;
    this.binding = { key: nextKey!, projectId: project.id, branchId: project.activeBranchId, document };
    const source = this.source(project, document);
    const mode = sameDocument && this.view?.mode === 'reference' ? 'reference' : source.buffer ? 'source' : 'reference';
    this.engine.seek(sameDocument ? Math.min(position, document.durationSec) : 0);
    this.publish({ projectId: project.id, branchId: project.activeBranchId, documentId: document.id,
      durationSec: document.durationSec, mode, sourceAvailable: !!source.buffer, sourceReason: source.reason,
      preparing: false, error: '' });
  }

  leave() {
    if (!this.workspace) return;
    const binding = this.binding, position = this.engine.position, project = this.currentProject();
    this.cancel();
    this.stopOtherPreview();
    let restore = project?.id === this.arrangementProjectId ? this.arrangementPosition : 0;
    if (binding && project?.id === binding.projectId && project.activeBranchId === binding.branchId && binding.document.source.kind === 'transcription') {
      const source = binding.document.source;
      const clips = working(project).tracks.flatMap(track => track.clips).filter(clip => clip.assetId === source.assetId &&
        clip.sourceOffsetSec <= source.rangeStartSec && clip.sourceOffsetSec + clip.durationSec >= source.rangeEndSec);
      if (clips.length === 1) restore = clips[0].startSec + source.rangeStartSec - clips[0].sourceOffsetSec + position;
    }
    this.workspace = false;
    this.binding = undefined;
    this.engine.seek(Math.max(0, Math.min(LIMITS.projectSec, restore)));
    this.publish(null);
  }

  cancel() {
    this.generation++;
    this.abort?.abort();
    this.abort = undefined;
    this.engine.pause();
    if (this.view) this.publish({ ...this.view, preparing: false, error: '' });
  }

  setMode(mode: NoteAuditionMode) {
    assert(mode === 'source' || mode === 'reference', '未知试听方式');
    assert(this.view, '请先创建或打开音符文档');
    assert(mode !== 'source' || this.view.sourceAvailable, this.view.sourceReason || '原录音不可用', 'unavailable');
    this.cancel();
    this.publish({ ...this.view!, mode, lastRange: undefined });
  }

  stop() {
    this.cancel();
    this.engine.seek(0);
  }

  async seek(position: number) {
    assert(this.binding, '请先创建或打开音符文档');
    finite(position, 0, this.binding.document.durationSec, '音符定位时间');
    const wasPlaying = this.engine.playing;
    this.cancel();
    this.engine.seek(position);
    if (wasPlaying && position < this.binding.document.durationSec) await this.play('segment');
  }

  async toggle() {
    if (this.engine.playing || this.view?.preparing) this.cancel();
    else await this.play('segment');
  }

  private current(token: number, binding: Binding) {
    const project = this.currentProject(), document = project ? working(project).noteDocument : undefined;
    return this.workspace && token === this.generation && this.binding === binding && !!project && !!document &&
      this.key(project, document) === binding.key;
  }

  async play(kind: 'segment' | 'whole') {
    const binding = this.binding, view = this.view, project = this.currentProject();
    assert(this.workspace && binding && view && project, '请先创建或打开音符文档');
    const document = binding.document;
    const startSec = kind === 'whole' || this.engine.position >= document.durationSec ? 0 : this.engine.position;
    const endSec = kind === 'whole' ? document.durationSec : Math.min(document.durationSec, startSec + 30);
    assert(endSec > startSec && endSec - startSec <= 600, '完整试听最多10分钟；较长文档请分段试听', 'limit_exceeded');
    this.cancel();
    this.stopOtherPreview();
    const token = this.generation, abort = new AbortController(), mode = view.mode;
    this.abort = abort;
    this.publish({ ...this.view!, preparing: true, error: '' });
    try {
      // Resume in the click's user-activation turn, before a long PCM render.
      const context = this.engine.audioContext;
      await context.resume();
      if (!this.current(token, binding)) return;
      assert(context.state === 'running', '音频设备尚未就绪，请再次点击试听', 'unavailable');
      let buffer: AudioBuffer, sourceStartSec: number, sourceEndSec: number, clockStartSec: number, silent: boolean | null;
      if (mode === 'source') {
        const source = this.source(project, document);
        assert(source.buffer && document.source.kind === 'transcription', source.reason || '原录音不可用', 'unavailable');
        buffer = source.buffer;
        sourceStartSec = document.source.rangeStartSec + startSec;
        sourceEndSec = document.source.rangeStartSec + endSec;
        clockStartSec = Math.round(sourceStartSec * buffer.sampleRate) / buffer.sampleRate - document.source.rangeStartSec;
        // The first document sample can round to a few microseconds below zero.
        clockStartSec = Math.max(0, clockStartSec);
        silent = null;
      } else {
        const rendered = await renderNoteAudition(document, { startSec, endSec, signal: abort.signal });
        if (!this.current(token, binding)) return;
        assert(rendered.pcm.frames > 0, '试听范围未覆盖一个实际采样帧');
        buffer = context.createBuffer(2, rendered.pcm.frames, rendered.pcm.sampleRate);
        const left = buffer.getChannelData(0), right = buffer.getChannelData(1), pcm = rendered.pcm.interleaved;
        for (let frame = 0; frame < rendered.pcm.frames; frame++) {
          left[frame] = pcm[2 * frame]; right[frame] = pcm[2 * frame + 1];
          if ((frame + 1) % 262144 === 0) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            if (!this.current(token, binding)) return;
          }
        }
        sourceStartSec = 0; sourceEndSec = buffer.duration; clockStartSec = rendered.range.startSec; silent = rendered.silent;
      }
      if (!this.current(token, binding)) return;
      const scheduled = await this.engine.playBufferRange(buffer, { sourceStartSec, sourceEndSec, clockStartSec });
      if (!scheduled.started || !this.current(token, binding)) return;
      this.publish({ ...this.view!, preparing: false, lastRange: { mode, documentStartSec: scheduled.clockStartSec,
        documentEndSec: scheduled.clockEndSec, sourceStartFrame: scheduled.sourceStartFrame,
        sourceEndFrame: scheduled.sourceEndFrame, sampleRate: scheduled.sampleRate, silent } });
    } catch (error) {
      if (!this.current(token, binding)) return;
      this.engine.pause();
      this.publish({ ...this.view!, preparing: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      if (this.current(token, binding)) {
        this.abort = undefined;
        if (this.view?.preparing) this.publish({ ...this.view, preparing: false });
      }
    }
  }
}
