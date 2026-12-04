import {
  LIMITS,
  timelineEnd,
  working,
  type Composition,
  type Project,
} from "../domain/model";
import { assert, finite, WorkbenchError } from "../domain/errors";
import type { ExportPort } from "../domain/commands";
import { scheduleAudio, prepareAudioEffects, type EffectBufferCache } from "./schedule";
import { encodeWav } from "./wav";
import { copyPcmWav, pcmWavLayout } from "./pcm-wav";

export interface AudioRenderRange {
  startSec: number;
  endSec: number;
  busGain?: number;
}
export interface BufferPlaybackRange {
  sourceStartSec: number;
  sourceEndSec: number;
  clockStartSec: number;
}

export class AudioEngine implements ExportPort {
  private context?: AudioContext;
  private readonly decoders = new Map<number, OfflineAudioContext>();
  private master?: GainNode;
  readonly buffers = new Map<string, AudioBuffer>();
  private readonly effectBuffers: EffectBufferCache = new Map();
  private sources: AudioBufferSourceNode[] = [];
  private origin = 0;
  private offset = 0;
  private end = 0;
  private playbackEnd?: number;
  private generation = 0;
  playing = false;
  get audioContext() {
    return (this.context ??= new AudioContext());
  }
  get position() {
    if (!this.playing) return this.offset;
    const now = Math.min(
      this.end,
      this.offset + Math.max(0, this.audioContext.currentTime - this.origin),
    );
    if (now >= this.end) {
      this.playing = false;
      this.offset = this.end;
      this.release();
    }
    return now;
  }
  async decode(id: string, blob: Blob): Promise<AudioBuffer> {
    assert(
      blob.size > 0 && blob.size <= LIMITS.fileBytes,
      "音频为空或超过文件大小上限",
      "limit_exceeded",
    );
    let buffer: AudioBuffer;
    let inputBytes = 0;
    let header: number[] = [];
    try {
      const bytes = await blob.arrayBuffer();
      inputBytes = bytes.byteLength;
      header = Array.from(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
      const sampleRate = sourceSampleRate(bytes) ?? 48000;
      const pcm = pcmWavLayout(bytes);
      if (pcm) {
        assert(pcm.frames / pcm.sampleRate <= LIMITS.audioSec,
          `单个音频最长 ${LIMITS.audioSec} 秒`, "limit_exceeded");
        assert(pcm.frames * pcm.channels * 4 <= LIMITS.decodedBytes,
          "解码后的音频超出内存或声道限制", "limit_exceeded");
      }
      // decodeAudioData resamples to its context rate. Reuse a decoder at that
      // exact rate instead of creating an offline graph for every source file.
      let decoder = this.decoders.get(sampleRate);
      if (!decoder) {
        decoder = new OfflineAudioContext(2, 1, sampleRate);
        this.decoders.set(sampleRate, decoder);
      }
      if (pcm) {
        buffer = decoder.createBuffer(pcm.channels, pcm.frames, pcm.sampleRate);
        copyPcmWav(bytes, pcm, buffer);
      } else {
        buffer = await decoder.decodeAudioData(bytes);
      }
    } catch (error) {
      if (error instanceof WorkbenchError && error.code === "limit_exceeded") throw error;
      throw new WorkbenchError(
        "decode_failed",
        "音频解码失败，请使用有效的 WAV 或 MP3 文件",
        { blobBytes: blob.size, inputBytes, header,
          cause: error instanceof Error ? {name:error.name,message:error.message} : String(error) },
      );
    }
    assert(
      buffer.duration > 0 && buffer.duration <= LIMITS.audioSec,
      `单个音频最长 ${LIMITS.audioSec} 秒`,
      "limit_exceeded",
    );
    assert(
      buffer.length * buffer.numberOfChannels * 4 <= LIMITS.decodedBytes &&
        buffer.numberOfChannels <= 8,
      "解码后的音频超出内存或声道限制",
      "limit_exceeded",
    );
    this.buffers.set(id, buffer);
    return buffer;
  }
  async play(composition: Composition, position = this.position, endSec?: number) {
    const generation = ++this.generation;
    this.release();
    this.playing = false;
    this.offset = position;
    await this.audioContext.resume();
    if (generation !== this.generation) return;
    assert(
      this.audioContext.state === "running",
      "浏览器暂停了音频，请再次点击播放",
      "unavailable",
    );
    if (endSec !== undefined) finite(endSec, 0, LIMITS.projectSec, "播放范围终点");
    this.playbackEnd = endSec;
    this.end = endSec ?? timelineEnd(composition);
    if (position >= this.end || this.end === 0) return;
    try {
      const effects = prepareAudioEffects(this.audioContext, composition, this.buffers, position, this.end, this.effectBuffers);
      this.origin = this.audioContext.currentTime + 0.025;
      const level = composition.masterGain ?? 1;
      finite(level, 0, 2, "工程总增益");
      this.master = this.audioContext.createGain();
      this.master.gain.setValueAtTime(level, this.origin);
      this.master.connect(this.audioContext.destination);
      this.sources = scheduleAudio(
        this.audioContext,
        composition,
        this.buffers,
        position,
        this.end,
        this.origin,
        this.master,
        effects,
      );
      this.playing = true;
    } catch (e) {
      this.release();
      throw e;
    }
  }
  /** One playback clock for a fixed original-audio or reference-tone buffer. */
  async playBufferRange(buffer: AudioBuffer, range: BufferPlaybackRange) {
    // Keep the validated request fixed even if its caller reuses the object
    // while the audio device is resuming.
    const { sourceStartSec, sourceEndSec, clockStartSec } = range;
    finite(buffer.sampleRate, 8000, 192000, "试听采样率");
    assert(buffer.length > 0 && buffer.numberOfChannels >= 1 && buffer.numberOfChannels <= 8 &&
      buffer.length * buffer.numberOfChannels * 4 <= LIMITS.decodedBytes, "试听音频超出内存或声道范围", "limit_exceeded");
    finite(sourceStartSec, 0, buffer.duration, "试听来源起点");
    finite(sourceEndSec, 0, buffer.duration, "试听来源终点");
    finite(clockStartSec, 0, LIMITS.projectSec, "试听文档起点");
    const sourceStartFrame = Math.round(sourceStartSec * buffer.sampleRate);
    const sourceEndFrame = Math.round(sourceEndSec * buffer.sampleRate);
    const durationSec = (sourceEndFrame - sourceStartFrame) / buffer.sampleRate;
    assert(sourceEndFrame > sourceStartFrame && sourceEndFrame <= buffer.length &&
      clockStartSec + durationSec <= LIMITS.projectSec + 1e-9, "试听范围无效或超出文档时钟");
    const generation = ++this.generation;
    this.release(); this.playing = false;
    this.offset = clockStartSec; this.end = clockStartSec + durationSec; this.playbackEnd = undefined;
    await this.audioContext.resume();
    if (generation !== this.generation) return { started: false as const };
    assert(this.audioContext.state === "running", "音频设备尚未就绪，请再次点击播放", "unavailable");
    try {
      this.origin = this.audioContext.currentTime + 0.025;
      this.master = this.audioContext.createGain();
      this.master.gain.setValueAtTime(1, this.origin);
      this.master.connect(this.audioContext.destination);
      const source = this.audioContext.createBufferSource(); this.sources = [source];
      source.buffer = buffer; source.connect(this.master);
      source.start(this.origin, sourceStartFrame / buffer.sampleRate, durationSec);
      this.playing = true;
      return { started: true as const, sourceStartFrame, sourceEndFrame, sampleRate: buffer.sampleRate,
        clockStartSec, clockEndSec: this.end };
    } catch (error) {
      this.playing = false; this.release(); throw error;
    }
  }
  pause() {
    this.generation++;
    this.offset = this.position;
    this.playing = false;
    this.release();
  }
  stop() {
    this.pause();
    this.offset = 0;
  }
  seek(position: number) {
    assert(
      Number.isFinite(position) &&
        position >= 0 &&
        position <= LIMITS.projectSec,
      "定位时间无效",
    );
    assert(!this.playing, "请先暂停再定位，播放中定位需由工作台重新调度");
    // A resume may still be pending while playing is false. A new location
    // invalidates that old request before it can start the previous buffer.
    this.generation++;
    this.offset = position;
  }
  async update(composition: Composition, endSec = this.playbackEnd) {
    if (this.playing) await this.play(composition, this.position, endSec);
  }
  retainBuffers(ids: ReadonlySet<string>) {
    let removed = false;
    for (const id of this.buffers.keys()) if (!ids.has(id)) {
      this.buffers.delete(id);
      removed = true;
    }
    if (removed) this.effectBuffers.clear();
  }
  clear() {
    this.stop();
    this.buffers.clear();
    this.effectBuffers.clear();
    this.decoders.clear();
  }
  async close() {
    this.clear();
    if (this.context) {
      await this.context.close();
      this.context = undefined;
    }
  }
  private release() {
    this.master?.disconnect();
    this.master = undefined;
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* A source may already have ended. */
      }
      source.disconnect();
    }
    this.sources = [];
  }
  async exportAudio(
    project: Project,
    { startSec, endSec }: { startSec: number; endSec: number },
    signal?: AbortSignal,
  ): Promise<Blob> {
    const rendered = await this.renderAudio(
      project,
      { startSec, endSec },
      signal,
    );
    return new Blob(
      [
        encodeWav(
          [rendered.getChannelData(0), rendered.getChannelData(1)],
          48000,
        ),
      ],
      { type: "audio/wav" },
    );
  }
  async renderAudio(
    project: Project,
    { startSec, endSec, busGain }: AudioRenderRange,
    signal?: AbortSignal,
  ): Promise<AudioBuffer> {
    if (signal?.aborted) throw new WorkbenchError("cancelled", "渲染已取消");
    finite(startSec, 0, LIMITS.projectSec, "渲染起点");
    finite(endSec, 0, LIMITS.projectSec, "渲染终点");
    busGain ??= working(project).masterGain ?? 1;
    finite(busGain, 0, 2, "总线音量");
    const length = Math.ceil((endSec - startSec) * 48000);
    assert(
      length > 0 && length <= LIMITS.projectSec * 48000,
      "导出范围无效或过长",
    );
    const context = new OfflineAudioContext(2, length, 48000);
    const effects = prepareAudioEffects(context, working(project), this.buffers, startSec, endSec, this.effectBuffers);
    const bus = busGain === 1 ? undefined : context.createGain();
    if (bus) {
      bus.gain.setValueAtTime(busGain, 0);
      bus.connect(context.destination);
    }
    const sources: AudioBufferSourceNode[] = [];
    const cancel = () => {
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          /* Offline rendering may have finished. */
        }
      }
    };
    try {
      sources.push(
        ...scheduleAudio(
          context,
          working(project),
          this.buffers,
          startSec,
          endSec,
          0,
          bus ?? context.destination,
          effects,
        ),
      );
      signal?.addEventListener("abort", cancel, { once: true });
      const rendered = await context.startRendering();
      if (signal?.aborted) throw new WorkbenchError("cancelled", "渲染已取消");
      return rendered;
    } finally {
      signal?.removeEventListener("abort", cancel);
      bus?.disconnect();
    }
  }
}
function sourceSampleRate(bytes: ArrayBuffer): number | null {
  const view = new DataView(bytes);
  const data = new Uint8Array(bytes);
  if (
    bytes.byteLength >= 44 &&
    view.getUint32(0, false) === 0x52494646 &&
    view.getUint32(8, false) === 0x57415645
  ) {
    for (let pos = 12; pos + 16 < bytes.byteLength; ) {
      const len = view.getUint32(pos + 4, true);
      if (view.getUint32(pos, false) === 0x666d7420) {
        const rate = view.getUint32(pos + 12, true);
        return rate >= 8000 && rate <= 192000 ? rate : null;
      }
      pos += 8 + len + (len % 2);
    }
  }
  let start = 0;
  if (
    data[0] === 73 &&
    data[1] === 68 &&
    data[2] === 51 &&
    bytes.byteLength > 10
  )
    start =
      10 +
      ((data[6] & 127) << 21) +
      ((data[7] & 127) << 14) +
      ((data[8] & 127) << 7) +
      (data[9] & 127);
  for (
    let pos = start;
    pos < Math.min(bytes.byteLength - 4, start + 65536);
    pos++
  )
    if (data[pos] === 255 && (data[pos + 1] & 0xe0) === 0xe0) {
      const version = (data[pos + 1] >> 3) & 3;
      const layer = (data[pos + 1] >> 1) & 3;
      const bitrate = data[pos + 2] >> 4;
      const rateIndex = (data[pos + 2] >> 2) & 3;
      if (
        version !== 1 &&
        layer !== 0 &&
        bitrate > 0 &&
        bitrate < 15 &&
        rateIndex < 3
      )
        return (
          [44100, 48000, 32000][rateIndex] /
          (version === 3 ? 1 : version === 2 ? 2 : 4)
        );
    }
  return null;
}
export function computePeaks(buffer: AudioBuffer, count = 1024): number[] {
  const peaks = new Array<number>(count).fill(0);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const samples = buffer.getChannelData(ch);
    for (let i = 0; i < count; i++)
      for (
        let j = Math.floor((i * samples.length) / count);
        j < Math.floor(((i + 1) * samples.length) / count);
        j++
      )
        peaks[i] = Math.max(peaks[i], Math.min(1, Math.abs(samples[j])));
  }
  return peaks;
}
