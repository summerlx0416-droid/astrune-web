import { AudioEngine, computePeaks } from "./engine";
import type { Project } from "../domain/model";
import type { DesktopBridge } from "../storage/desktop";
import { WorkbenchError } from "../domain/errors";
import { extractAudioPcm } from "./pcm";
import { encodeFloatWav } from "./wav";
import { FrameRenderer, type FrameSpec } from "../video/frame-renderer";
const frameSessions = new Map<
  string,
  {
    renderer: FrameRenderer;
    canvas: HTMLCanvasElement;
    context: CanvasRenderingContext2D;
    spec: FrameSpec;
  }
>();
const cancellations = new Map<string, AbortController>();
export function initializeAudioWorker(bridge: DesktopBridge) {
  bridge.onAudio(async ({ id, task, payload }) => {
    if (task === "cancel") {
      cancellations.get(id)?.abort();
      return;
    }
    const abort = new AbortController();
    cancellations.set(id, abort);
    const engine = new AudioEngine();
    try {
      const p = payload as {
        bytes?: ArrayBuffer;
        project?: Project;
        media?: { id: string; bytes: ArrayBuffer; mime: string }[];
        start?: number;
        end?: number;
        format?: "pcm16" | "float32";
        bus_gain?: number;
      };
      let result: unknown;
      if (task === "video_prepare") {
        const input = payload as { spec: FrameSpec; background?: ArrayBuffer; visuals?: { assetId: string; bytes: ArrayBuffer }[] };
        await document.fonts.ready;
        let background: ImageBitmap | undefined;
        if (input.background)
          background = await createImageBitmap(new Blob([input.background]));
        const canvas = document.createElement("canvas");
        canvas.width = input.spec.width;
        canvas.height = input.spec.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Canvas渲染上下文不可用");
        const visuals: Record<string, ImageBitmap> = {};
        let renderer: FrameRenderer;
        try {
          for (const item of input.visuals ?? []) visuals[item.assetId] = await createImageBitmap(new Blob([item.bytes]));
          renderer = new FrameRenderer(input.spec, background, visuals);
        } finally {
          background?.close();
          Object.values(visuals).forEach(image => image.close());
        }
        const session = crypto.randomUUID();
        const warnings = new Set(renderer.draw(context, input.spec.start_sec).warnings);
        // Check later caption/visual entry points too, so export never silently
        // loses text that happens to start after the first frame.
        const composition = input.spec.project.revisions.find(r => r.id === input.spec.revision_id)!.composition;
        const entries = new Set([...composition.video.subtitles, ...(composition.video.visuals ?? [])].map(event => event.startSec));
        for (const time of entries) if (time > input.spec.start_sec && time < input.spec.end_sec)
          renderer.draw(context, time).warnings.forEach(warning => warnings.add(warning));
        frameSessions.set(session, {
          renderer,
          canvas,
          context,
          spec: input.spec,
        });
        result = { session_id: session, warnings: [...warnings] };
      } else if (task === "video_frame") {
        const input = payload as { session: string; index: number },
          session = frameSessions.get(input.session);
        if (!session) throw new Error("固定视频会话不存在");
        if (
          !Number.isInteger(input.index) ||
          input.index < 0 ||
          input.index >=
            Math.ceil(
              (session.spec.end_sec - session.spec.start_sec) *
                session.spec.fps,
            )
        )
          throw new Error("视频帧序号越界");
        session.renderer.draw(
          session.context,
          session.spec.start_sec + input.index / session.spec.fps,
        );
        result = {
          bytes: session.context.getImageData(
            0,
            0,
            session.canvas.width,
            session.canvas.height,
          ).data.buffer,
        };
      } else if (task === "video_release") {
        const input = payload as { session: string };
        const session = frameSessions.get(input.session);
        if (session) {
          session.canvas.width = 0;
          session.canvas.height = 0;
          frameSessions.delete(input.session);
        }
        result = { released: true };
      } else if (task === "probe") {
        const bytes = new Uint8Array(p.bytes!),
          header = String.fromCharCode(...bytes.slice(0, 4));
        if (header === "MThd") {
          if (bytes.length < 14) throw new Error("MIDI 文件头损坏");
          result = {
            kind: "midi",
            mime: "audio/midi",
            duration_sec: 0,
            sample_rate: 0,
            channels: 0,
            peaks: [],
          };
        } else if (
          (bytes[0] === 137 &&
            bytes[1] === 80 &&
            bytes[2] === 78 &&
            bytes[3] === 71) ||
          (bytes[0] === 255 && bytes[1] === 216) ||
          (header === "RIFF" &&
            String.fromCharCode(...bytes.slice(8, 12)) === "WEBP")
        ) {
          const mime =
            bytes[0] === 137
              ? "image/png"
              : bytes[0] === 255
                ? "image/jpeg"
                : "image/webp";
          if (bytes.length > 10 * 1024 * 1024) throw new Error("图片超过10MiB");
          const image = await createImageBitmap(new Blob([bytes]));
          if (image.width > 8192 || image.height > 8192)
            throw new Error("图片超出8192像素");
          image.close();
          result = {
            kind: "image",
            mime,
            duration_sec: 0,
            sample_rate: 0,
            channels: 0,
            peaks: [],
          };
        } else {
          const wav =
            header === "RIFF" &&
            String.fromCharCode(...bytes.slice(8, 12)) === "WAVE";
          const mp3 =
            (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) ||
            (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0);
          if (!wav && !mp3)
            throw new WorkbenchError(
              "unsupported",
              "此桌面阶段支持有效 WAV / MP3；该格式尚未接入",
            );
          const buffer = await engine.decode(id, new Blob([bytes]));
          result = {
            kind: "audio",
            mime: header === "RIFF" ? "audio/wav" : "audio/mpeg",
            duration_sec: buffer.duration,
            sample_rate: buffer.sampleRate,
            channels: buffer.numberOfChannels,
            peaks: computePeaks(buffer),
          };
        }
      } else if (task === "extract") {
        const buffer = await engine.decode(id, new Blob([p.bytes!]));
        const selected = extractAudioPcm(buffer, {
          startSec: p.start!,
          endSec: p.end!,
        });
        if (abort.signal.aborted) throw new Error("CANCELLED");
        result = {
          bytes: encodeFloatWav(selected.channels, selected.sampleRate),
          mapping: {
            start_sec: selected.startSec,
            end_sec: selected.endSec,
            source_start_frame: selected.sourceStartFrame,
            source_end_frame: selected.sourceEndFrame,
            sample_rate: selected.sampleRate,
          },
        };
      } else if (task === "render") {
        let memory = 0;
        for (const m of p.media!) {
          const buffer = await engine.decode(
            m.id,
            new Blob([m.bytes], { type: m.mime }),
          );
          memory += buffer.length * buffer.numberOfChannels * 4;
          if (memory > 384 * 1024 * 1024) throw new Error("工程解码超出384MiB");
        }
        if (p.format === "float32") {
          const buffer = await engine.renderAudio(
            p.project!,
            { startSec: p.start!, endSec: p.end!, busGain: p.bus_gain },
            abort.signal,
          );
          result = {
            bytes: encodeFloatWav(
              Array.from({ length: buffer.numberOfChannels }, (_, i) =>
                buffer.getChannelData(i),
              ),
              buffer.sampleRate,
            ),
          };
        } else
          result = {
            bytes: await (
              await engine.exportAudio(
                p.project!,
                { startSec: p.start!, endSec: p.end! },
                abort.signal,
              )
            ).arrayBuffer(),
          };
      } else throw new Error("未知音频任务");
      bridge.audioReply(id, { ok: true, value: result });
    } catch (e) {
      console.error("SX_AUDIO_FAILURE " + JSON.stringify({ id, task,
        message: e instanceof Error ? e.message : String(e),
        details: e instanceof WorkbenchError ? e.details : undefined }));
      bridge.audioReply(id, {
        ok: false,
        error: {
          code: abort.signal.aborted
            ? "CANCELLED"
            : e instanceof WorkbenchError
              ? e.code.toUpperCase()
              : "DECODE_FAILED",
          message: e instanceof Error ? e.message : String(e),
        },
      });
    } finally {
      cancellations.delete(id);
      await engine.close();
    }
  });
}
