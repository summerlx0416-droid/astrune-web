import {
  audibleTracks,
  clipFadeEnvelope,
  clone,
  LIMITS,
  type Asset,
  type Clip,
  type Composition,
  type Project,
  type Subtitle,
  type Track,
} from "../domain/model";
import { assert, finite } from "../domain/errors";
import { comparisonAt, validateVideoPlan } from "./plan";
import { DEFAULT_VIDEO_LAYOUT, VIDEO_TEMPLATE_NAMES } from "./config";

export interface FrameSpec {
  project: Project;
  revision_id: string;
  start_sec: number;
  end_sec: number;
  width: 720 | 1080;
  height: 1280 | 1920;
  fps: 30;
  /** Peaks of the actual mixed audio, uniformly covering start_sec..end_sec. */
  mix_peaks: number[];
}

export interface FrameState {
  time_sec: number;
  playhead_x: number;
  subtitle_ids: string[];
  visible_track_ids: string[];
  warnings: string[];
  /** White for one frame after a composition marker; useful for A/V tests. */
  sync_pulse: boolean;
  marker_ids: string[];
  comparison_mode?: "original" | "adapted";
  visual_event_ids?: string[];
}

/** Coordinates are in 720×1280 units; multiply by width / 720 for pixels. */
export const FRAME_LAYOUT = Object.freeze({
  width: 720,
  height: 1280,
  margin: 40,
  timeline_left: 194,
  timeline_right: 680,
  mix_top: 278,
  mix_height: 70,
  track_top: 400,
  track_height: 76,
  track_step: 86,
  max_tracks: 7,
  subtitle_top: 1030,
  subtitle_height: 174,
  sync_x: 40,
  sync_y: 1230,
  sync_width: 32,
  sync_height: 24,
});

const FONT = '"Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const COLORS: Record<string, string> = {
  sage: "#8fbcad",
  sand: "#e1bf84",
  slate: "#8baeca",
  rose: "#d3a0a8",
};

/**
 * A synchronous renderer of a captured revision, with no playback or wall clock.
 * The host should await document.fonts.ready and pass a decoded background first.
 * Use a renderer-owned canvas without a caller-installed clipping region.
 */
export class FrameRenderer {
  private readonly composition: Composition;
  private readonly assets: Record<string, Asset>;
  private readonly peaks: number[];
  private readonly warnings: string[] = [];
  private readonly background?: OffscreenCanvas | HTMLCanvasElement;
  private readonly visuals: Record<string, OffscreenCanvas | HTMLCanvasElement> = {};
  private readonly audible: Set<string>;
  private readonly start: number;
  private readonly end: number;
  private readonly width: number;
  private readonly height: number;
  private readonly fps: number;

  constructor(spec: FrameSpec, background?: CanvasImageSource, visuals: Record<string, CanvasImageSource> = {}) {
    finite(spec.start_sec, 0, LIMITS.projectSec, "视频起点");
    finite(spec.end_sec, 0, LIMITS.projectSec, "视频终点");
    assert(spec.end_sec > spec.start_sec, "视频时间窗口无效");
    assert(
      spec.fps === 30 &&
        ((spec.width === 720 && spec.height === 1280) ||
          (spec.width === 1080 && spec.height === 1920)),
      "视频必须为 720×1280 或 1080×1920、9:16、30 fps",
    );
    const revision = spec.project.revisions.find(
      (item) => item.id === spec.revision_id,
    );
    assert(revision, "视频快照不存在", "not_found");
    this.composition = clone(revision.composition);
    this.assets = clone(spec.project.assets);
    this.peaks = [...spec.mix_peaks];
    this.start = spec.start_sec;
    this.end = spec.end_sec;
    this.width = spec.width;
    this.height = spec.height;
    this.fps = spec.fps;
    this.audible = new Set(audibleTracks(this.composition).map((t) => t.id));
    validateComposition(this.composition, this.assets);
    assert(
      this.peaks.every((peak) => Number.isFinite(peak) && peak >= 0),
      "混音波形包含无效峰值",
    );
    if (!this.peaks.length) this.warnings.push("mix_peaks_missing");
    if (this.peaks.some((peak) => peak > 1))
      this.warnings.push("mix_peak_above_one");
    for (const track of this.composition.tracks)
      for (const clip of track.clips)
        if (
          clip.startSec < this.end &&
          clip.startSec + clip.durationSec > this.start
        ) {
          if (!this.assets[clip.assetId].peaks.length)
            this.warnings.push(`asset_peaks_missing:${clip.assetId}`);
          if (
            track.gain > 1 &&
            this.assets[clip.assetId].peaks.some((p) => p * track.gain > 1)
          )
            this.warnings.push(`waveform_gain_clipped:${track.id}`);
        }
    if (this.composition.video.template === "project" && this.composition.tracks.length > FRAME_LAYOUT.max_tracks)
      this.warnings.push(
        `tracks_cropped:${this.composition.tracks
          .slice(FRAME_LAYOUT.max_tracks)
          .map((t) => t.id)
          .join(",")}`,
      );
    const sample = [
      this.composition.video.title,
      ...this.composition.tracks.map((track) => track.name),
      ...this.composition.tracks.flatMap((track) =>
        track.clips.map((clip) => clip.name),
      ),
      ...this.composition.video.subtitles.map((subtitle) => subtitle.text),
    ].join(" ");
    if (typeof document === "undefined" || !document.fonts)
      this.warnings.push("font_check_unavailable");
    else if (!document.fonts.check('40px "Microsoft YaHei"', sample))
      this.warnings.push("font_unavailable:Microsoft YaHei");
    const backgroundId = this.composition.video.backgroundAssetId;
    if (backgroundId && !background)
      this.warnings.push(`background_missing:${backgroundId}`);
    if (background) {
      // Copy even canvas/video input now, so later host edits cannot alter a render.
      const surface =
        typeof OffscreenCanvas === "undefined"
          ? document.createElement("canvas")
          : new OffscreenCanvas(this.width, this.height);
      surface.width = this.width;
      surface.height = this.height;
      const context = surface.getContext("2d") as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null;
      assert(context, "背景画布不可用", "unavailable");
      drawImageFit(context, background, 0, 0, this.width, this.height, this.composition.video.layout?.backgroundFit ?? "cover");
      this.background = surface;
    }
    for (const event of this.composition.video.visuals ?? []) {
      if (this.visuals[event.assetId]) continue;
      const source = visuals[event.assetId];
      assert(source, `视觉素材未解码：${event.assetId}`, "unavailable");
      const surface = typeof OffscreenCanvas === "undefined" ? document.createElement("canvas") : new OffscreenCanvas(640, 640);
      surface.width = 640; surface.height = 640;
      const context = surface.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      assert(context, "视觉素材画布不可用", "unavailable");
      drawImageFit(context, source, 0, 0, 640, 640, "contain");
      this.visuals[event.assetId] = surface;
    }
  }

  /** timeSec is absolute project time, not seconds elapsed since export began. */
  draw(ctx: CanvasRenderingContext2D, timeSec: number): FrameState {
    finite(timeSec, this.start, this.end, "帧时间");
    assert(
      ctx.canvas.width === this.width && ctx.canvas.height === this.height,
      "帧画布尺寸与视频配置不一致",
    );
    const warnings = new Set(this.warnings);
    const tracks = this.composition.tracks.slice(0, FRAME_LAYOUT.max_tracks);
    const subtitles = this.composition.video.subtitles.filter(
      (subtitle) => timeSec >= subtitle.startSec && timeSec < subtitle.endSec,
    );
    const markers = this.composition.markers.filter(
      (marker) =>
        marker.timeSec >= this.start &&
        marker.timeSec < this.end &&
        timeSec + 1e-9 >= marker.timeSec &&
        timeSec < marker.timeSec + 1 / this.fps - 1e-9,
    );
    const scale = this.width / FRAME_LAYOUT.width;
    const x = this.timeX(timeSec);
    ctx.save();
    try {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.filter = "none";
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineCap = "butt";
      ctx.lineJoin = "miter";
      ctx.miterLimit = 10;
      ctx.setLineDash([]);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.direction = "ltr";
      ctx.fontKerning = "normal";
      ctx.fontStretch = "normal";
      ctx.fontVariantCaps = "normal";
      ctx.letterSpacing = "0px";
      ctx.wordSpacing = "0px";
      ctx.textRendering = "auto";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = "#0b141b";
      ctx.fillRect(0, 0, 720, 1280);
      if (this.background) {
        ctx.drawImage(this.background, 0, 0, 720, 1280);
        ctx.fillStyle = "rgba(8, 15, 20, 0.78)";
        ctx.fillRect(0, 0, 720, 1280);
      }
      text(ctx, `声序  /  ${VIDEO_TEMPLATE_NAMES[this.composition.video.template]}`, 40, 42, 19, "#9cb6b4");
      this.drawText(
        ctx,
        this.composition.video.title,
        40,
        90,
        640,
        40,
        52,
        2,
        "title_overflow",
        warnings,
      );
      text(
        ctx,
        `固定版本  ${this.composition.tracks.length} 条轨道`,
        40,
        216,
        17,
        "#9caeb6",
      );
      if (this.composition.video.template === "project") {
      text(ctx, "混音", 40, 292, 18, "#dce6e8");
      ctx.fillStyle = "#14232b";
      ctx.fillRect(
        FRAME_LAYOUT.timeline_left,
        FRAME_LAYOUT.mix_top,
        FRAME_LAYOUT.timeline_right - FRAME_LAYOUT.timeline_left,
        FRAME_LAYOUT.mix_height,
      );
      this.drawPeaks(
        ctx,
        this.peaks,
        this.end - this.start,
        this.start,
        this.end,
        FRAME_LAYOUT.mix_top + FRAME_LAYOUT.mix_height / 2,
        27,
        COLORS[this.composition.video.layout?.accent ?? "sage"],
      );
      const bottom =
        FRAME_LAYOUT.track_top +
        Math.max(1, tracks.length) * FRAME_LAYOUT.track_step -
        10;
      for (let tick = 0; tick <= 4; tick++) {
        const time = this.start + (tick / 4) * (this.end - this.start);
        const tickX = this.timeX(time);
        ctx.strokeStyle = "#23343d";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tickX, FRAME_LAYOUT.track_top);
        ctx.lineTo(tickX, bottom);
        ctx.stroke();
        const label = `${time.toFixed(2)}s`;
        ctx.font = `14px ${FONT}`;
        text(
          ctx,
          label,
          Math.min(tickX, 680 - ctx.measureText(label).width),
          365,
          14,
          "#a2b4bc",
        );
      }
      for (const marker of this.composition.markers) {
        if (marker.timeSec < this.start || marker.timeSec > this.end) continue;
        const markerX = this.timeX(marker.timeSec);
        ctx.fillStyle = "#e1bf84";
        ctx.fillRect(markerX - 1, 385, 2, 9);
      }
      tracks.forEach((track, index) =>
        this.drawTrack(ctx, track, index, warnings),
      );
      ctx.strokeStyle = "#f4f8f7";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, FRAME_LAYOUT.mix_top - 8);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.fillStyle = "#f4f8f7";
      ctx.fillRect(x - 4, FRAME_LAYOUT.mix_top - 14, 8, 7);
      } else this.drawPresentation(ctx, timeSec, warnings);
      this.drawSubtitles(ctx, subtitles, warnings);
      text(ctx, `${timeSec.toFixed(3)} s`, 40, 1210, 14, "#a2b4bc");
      text(
        ctx,
        `${this.width}×${this.height}  /  ${this.fps} fps`,
        447,
        1233,
        14,
        "#a2b4bc",
      );
      ctx.fillStyle = markers.length ? "#ffffff" : "#000000";
      ctx.fillRect(
        FRAME_LAYOUT.sync_x,
        FRAME_LAYOUT.sync_y,
        FRAME_LAYOUT.sync_width,
        FRAME_LAYOUT.sync_height,
      );
    } finally {
      ctx.restore();
    }
    return {
      time_sec: timeSec,
      playhead_x: x * scale,
      subtitle_ids: subtitles.map((subtitle) => subtitle.id),
      visible_track_ids: this.composition.video.template === "project" ? tracks.map((track) => track.id) : [],
      warnings: [...warnings],
      sync_pulse: markers.length > 0,
      marker_ids: markers.map((marker) => marker.id),
      ...(this.composition.video.template === "comparison" ? { comparison_mode: comparisonAt(this.composition.video, timeSec)?.mode } : {}),
      ...(this.composition.video.template === "meme" ? { visual_event_ids: (this.composition.video.visuals ?? []).filter(v => timeSec >= v.startSec && timeSec < v.endSec).map(v => v.id) } : {}),
    };
  }

  private drawPresentation(ctx: CanvasRenderingContext2D, time: number, warnings: Set<string>) {
    const video = this.composition.video;
    const accent = COLORS[video.layout?.accent ?? DEFAULT_VIDEO_LAYOUT.accent];
    if (video.template === "meme") {
      const events = (video.visuals ?? []).filter(v => time >= v.startSec && time < v.endSec);
      if (!events.length) text(ctx, "字幕与视觉随工程时间播放", 40, 380, 24, "#b8c3c2");
      // Later events have the upper layer; ordering is part of the frozen plan.
      for (const event of events) {
        const elapsed = time - event.startSec;
        const pulse = event.motion === "pulse" ? 1 + 0.025 * Math.sin(Math.min(1, elapsed / .3) * Math.PI) : 1;
        const slide = event.motion === "slide" ? (1 - Math.min(1, elapsed / .2)) * 36 : 0;
        const size = 640 * pulse;
        ctx.drawImage(this.visuals[event.assetId], 40 - (size - 640) / 2 + slide, 300 - (size - 640) / 2, size, size);
        if (event.caption.trim()) {
          // Keep lettering readable over light user images without altering the image or other text.
          ctx.fillStyle = "rgba(7, 14, 19, 0.86)";
          ctx.fillRect(48, 900, 624, 76);
        }
        this.drawText(ctx, event.caption, 58, 910, 604, 24, 32, 2, `visual_caption_overflow:${event.id}`, warnings);
      }
    } else {
      const segment = comparisonAt(video, time), original = segment?.mode === "original";
      const plan = video.comparison!, source = this.assets[plan.sourceAssetId];
      ctx.fillStyle = "#17201f"; ctx.fillRect(40, 300, 640, 300);
      text(ctx, "原版", 64, 330, 30, original ? accent : "#a6afae");
      text(ctx, "改编", 380, 330, 30, !original ? accent : "#a6afae");
      ctx.fillStyle = accent; ctx.fillRect(original ? 64 : 380, 380, 250, 4);
      text(ctx, original ? "正在播放原版" : "正在播放改编", 64, 435, 34, "#edf1ef");
      this.drawText(ctx, original ? source.name : "当前固定工程混音", 64, 500, 570, 22, 30, 2, "comparison_label_overflow", warnings);
      text(ctx, "切换计划 / 工程秒", 40, 650, 19, "#b8c3c2");
      plan.segments.forEach((s, i) => {
        const active = s.id === segment?.id;
        text(ctx, `${active ? "▶ " : "   "}${s.startSec.toFixed(2)}–${s.endSec.toFixed(2)}  ${s.mode === "original" ? "原版" : "改编"}`,
          40 + (i % 2) * 330, 700 + Math.floor(i / 2) * 42, 18, active ? accent : "#b8c3c2");
      });
    }
    ctx.fillStyle = "#394442"; ctx.fillRect(40, 1000, 640, 3);
    ctx.fillStyle = accent; ctx.fillRect(40, 1000, 640 * (time - this.start) / (this.end - this.start), 3);
  }

  private timeX(time: number) {
    return (
      FRAME_LAYOUT.timeline_left +
      ((time - this.start) / (this.end - this.start)) *
        (FRAME_LAYOUT.timeline_right - FRAME_LAYOUT.timeline_left)
    );
  }

  private drawTrack(
    ctx: CanvasRenderingContext2D,
    track: Track,
    index: number,
    warnings: Set<string>,
  ) {
    const y = FRAME_LAYOUT.track_top + index * FRAME_LAYOUT.track_step;
    const color = COLORS[track.color] ?? "#8fbcad";
    this.drawText(
      ctx,
      track.name,
      40,
      y + 4,
      142,
      18,
      23,
      2,
      `track_label_overflow:${track.id}`,
      warnings,
    );
    text(
      ctx,
      `${track.mute ? "静音 " : ""}${track.solo ? "独奏 " : ""}${track.gain.toFixed(2)}×`,
      40,
      y + 54,
      14,
      "#a2b4bc",
    );
    ctx.fillStyle = "rgba(19, 33, 41, 0.85)";
    ctx.fillRect(
      FRAME_LAYOUT.timeline_left,
      y,
      FRAME_LAYOUT.timeline_right - FRAME_LAYOUT.timeline_left,
      FRAME_LAYOUT.track_height,
    );
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      FRAME_LAYOUT.timeline_left,
      y,
      FRAME_LAYOUT.timeline_right - FRAME_LAYOUT.timeline_left,
      FRAME_LAYOUT.track_height,
    );
    ctx.clip();
    if (!this.audible.has(track.id)) ctx.globalAlpha = 0.35;
    for (const clip of track.clips) {
      const from = Math.max(clip.startSec, this.start);
      const to = Math.min(clip.startSec + clip.durationSec, this.end);
      if (from >= to) continue;
      const left = this.timeX(from);
      const right = this.timeX(to);
      ctx.fillStyle = "#1f3439";
      ctx.fillRect(left, y, right - left, FRAME_LAYOUT.track_height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(
        left + 0.5,
        y + 0.5,
        Math.max(0, right - left - 1),
        FRAME_LAYOUT.track_height - 1,
      );
      this.drawText(
        ctx,
        clip.name,
        left + 6,
        y + 6,
        Math.max(0, right - left - 12),
        14,
        18,
        1,
        `clip_label_overflow:${clip.id}`,
        warnings,
      );
      const asset = this.assets[clip.assetId];
      this.drawPeaks(
        ctx,
        asset.peaks,
        asset.durationSec,
        from,
        to,
        y + 51,
        21,
        color,
        clip,
        track.gain * (clip.gain ?? 1),
      );
    }
    ctx.restore();
  }

  private drawPeaks(
    ctx: CanvasRenderingContext2D,
    peaks: number[],
    duration: number,
    from: number,
    to: number,
    center: number,
    height: number,
    color: string,
    clip?: Clip,
    gain = 1,
  ) {
    if (!peaks.length) return;
    const left = this.timeX(from);
    const right = this.timeX(to);
    const secondsPerPixel =
      (this.end - this.start) /
      (FRAME_LAYOUT.timeline_right - FRAME_LAYOUT.timeline_left);
    ctx.fillStyle = color;
    for (let x = left; x < right; x += 2) {
      const t0 = from + (x - left) * secondsPerPixel;
      const t1 = Math.min(to, t0 + 2 * secondsPerPixel);
      const source0 = clip
        ? clip.sourceOffsetSec + t0 - clip.startSec
        : t0 - this.start;
      const source1 = clip
        ? clip.sourceOffsetSec + t1 - clip.startSec
        : t1 - this.start;
      const first = Math.max(
        0,
        Math.floor((source0 / duration) * peaks.length),
      );
      const last = Math.min(
        peaks.length,
        Math.ceil((source1 / duration) * peaks.length),
      );
      let peak = 0;
      for (let i = first; i < last; i++) peak = Math.max(peak, peaks[i]);
      const local = (t0 + t1) / 2 - (clip?.startSec ?? this.start);
      const envelope = clip ? fadeGain(clip, local) : 1;
      const amplitude = Math.min(1, peak * envelope * gain) * height;
      if (amplitude > 0)
        ctx.fillRect(
          x,
          center - amplitude,
          Math.min(1.5, right - x),
          amplitude * 2,
        );
    }
  }

  private drawText(
    ctx: CanvasRenderingContext2D,
    value: string,
    x: number,
    y: number,
    width: number,
    size: number,
    lineHeight: number,
    maxLines: number,
    warning: string,
    warnings: Set<string>,
  ) {
    ctx.font = `${size}px ${FONT}`;
    const wrapped = wrapText(ctx, value, width, maxLines);
    if (wrapped.overflow) warnings.add(warning);
    ctx.fillStyle = "#eef4f4";
    wrapped.lines.forEach((line, index) =>
      ctx.fillText(line, x, y + index * lineHeight),
    );
  }

  private drawSubtitles(
    ctx: CanvasRenderingContext2D,
    subtitles: Subtitle[],
    warnings: Set<string>,
  ) {
    if (!subtitles.length) return;
    ctx.fillStyle = "rgba(7, 14, 19, 0.86)";
    const top = this.composition.video.layout?.subtitlePlacement === "center" ? 710 : FRAME_LAYOUT.subtitle_top;
    ctx.fillRect(
      40,
      top,
      640,
      FRAME_LAYOUT.subtitle_height,
    );
    const linesPerSubtitle = Math.max(1, Math.floor(4 / subtitles.length));
    subtitles.forEach((subtitle, index) => {
      if (index >= 4) {
        warnings.add(`subtitle_overflow:${subtitle.id}`);
        return;
      }
      this.drawText(
        ctx,
        subtitle.text,
        58,
        top + 12 + index * linesPerSubtitle * 38,
        604,
        28,
        38,
        linesPerSubtitle,
        `subtitle_overflow:${subtitle.id}`,
        warnings,
      );
    });
  }
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  ctx.font = `${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function drawImageFit(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource, x: number, y: number, width: number, height: number, fit: "cover" | "contain",
) {
  const dimensions = source as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number; width?: number; height?: number };
  const sw = dimensions.naturalWidth ?? dimensions.videoWidth ?? dimensions.displayWidth ?? dimensions.width ?? width;
  const sh = dimensions.naturalHeight ?? dimensions.videoHeight ?? dimensions.displayHeight ?? dimensions.height ?? height;
  const ratio = fit === "cover" ? Math.max(width / sw, height / sh) : Math.min(width / sw, height / sh);
  context.save(); context.beginPath(); context.rect(x, y, width, height); context.clip();
  context.drawImage(source, x + (width - sw * ratio) / 2, y + (height - sh * ratio) / 2, sw * ratio, sh * ratio);
  context.restore();
}

function fadeGain(clip: Clip, elapsed: number) {
  const curve = clipFadeEnvelope(clip);
  const local = curve.offsetSec + elapsed;
  return Math.max(
    0,
    Math.min(
      1,
      curve.fadeInSec > 0 ? local / curve.fadeInSec : 1,
      curve.fadeOutSec > 0 ? (curve.durationSec - local) / curve.fadeOutSec : 1,
    ),
  );
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  value: string,
  width: number,
  maxLines: number,
) {
  const lines: string[] = [];
  let current = "";
  let overflow = false;
  const segments = new Intl.Segmenter("zh", {
    granularity: "grapheme",
  }).segment(value.replace(/\r\n?/g, "\n"));
  for (const { segment } of segments) {
    if (segment === "\n" || ctx.measureText(current + segment).width > width) {
      lines.push(current);
      current = "";
      if (lines.length >= maxLines) {
        overflow = true;
        break;
      }
      if (segment === "\n") continue;
      if (ctx.measureText(segment).width > width) {
        overflow = true;
        continue;
      }
    }
    current += segment;
  }
  if (lines.length < maxLines) lines.push(current);
  if (overflow && lines.length) {
    const last = lines.length - 1;
    const characters = Array.from(lines[last]);
    while (
      characters.length &&
      ctx.measureText(characters.join("") + "…").width > width
    )
      characters.pop();
    lines[last] =
      ctx.measureText("…").width <= width ? characters.join("") + "…" : "";
  }
  return { lines, overflow };
}

function validateComposition(
  composition: Composition,
  assets: Record<string, Asset>,
) {
  validateVideoPlan(composition.video, assets, composition.tracks.length, true);
  for (const track of composition.tracks) {
    finite(track.gain, 0, 2, "轨道音量");
    for (const clip of track.clips) {
      finite(clip.startSec, 0, LIMITS.projectSec, "片段起点");
      finite(clip.durationSec, 1 / 48000, LIMITS.audioSec, "片段时长");
      finite(clip.sourceOffsetSec, 0, LIMITS.audioSec, "源偏移");
      const asset = assets[clip.assetId];
      assert(
        asset?.kind === "audio",
        `音频素材不存在：${clip.assetId}`,
        "unavailable",
      );
      finite(asset.durationSec, 1 / 48000, LIMITS.audioSec, "素材时长");
      assert(
        clip.sourceOffsetSec + clip.durationSec <=
          asset.durationSec + 1 / 48000,
        "片段超出真实素材时长",
      );
      assert(
        [...asset.peaks].every((p) => Number.isFinite(p) && p >= 0 && p <= 1),
        "素材波形包含无效峰值",
      );
      const curve = clipFadeEnvelope(clip);
      finite(curve.offsetSec, 0, LIMITS.audioSec, "淡变包络偏移");
      finite(curve.durationSec, 1 / 48000, LIMITS.audioSec, "淡变包络时长");
      finite(curve.fadeInSec, 0, curve.durationSec, "淡入时长");
      finite(curve.fadeOutSec, 0, curve.durationSec, "淡出时长");
      assert(
        curve.offsetSec + clip.durationSec <= curve.durationSec + 1 / 48000,
        "片段超出淡变包络时长",
      );
    }
  }
  for (const marker of composition.markers)
    finite(marker.timeSec, 0, LIMITS.projectSec, "标记时间");
  for (const subtitle of composition.video.subtitles) {
    finite(subtitle.startSec, 0, LIMITS.projectSec, "字幕起点");
    finite(subtitle.endSec, subtitle.startSec, LIMITS.projectSec, "字幕终点");
    assert(subtitle.endSec > subtitle.startSec, "字幕时间窗口无效");
  }
}
