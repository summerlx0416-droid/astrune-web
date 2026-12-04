import { audibleTracks, clone, type Asset, type Composition, type Project, type Video } from "../domain/model";
import { assert } from "../domain/errors";
import { videoConfigSchema } from "./config";
import { withRenderWindows } from "../audio/render-clip";
import { productionEffectStages, withEffectStages, clipEffectStages, PRODUCTION_AUDIO_RENDERER_ID } from "../audio/production-render";

export function videoAssetIds(video: Video): string[] {
  return [...new Set([video.backgroundAssetId, ...(video.visuals ?? []).map(v => v.assetId),
    ...(video.template === "comparison" ? [video.comparison?.sourceAssetId] : [])].filter((v): v is string => !!v))];
}

/** Validates the complete plan before any heavy work or revision commit. */
export function validateVideoPlan(video: Video, assets: Record<string, Asset>, tracks = 0, allowTextOverflow = false): void {
  // The renderer can display an overflow warning for older/diagnostic long text;
  // saved projects and commands still obey the strict authoring limits.
  const fields = allowTextOverflow ? { ...video, title: typeof video.title === "string" ? video.title.slice(0, 200) : video.title,
    subtitles: video.subtitles.map(s => ({ ...s, text: typeof s.text === "string" ? s.text.slice(0, 200) : s.text })) } : video;
  assert(videoConfigSchema.safeParse(fields).success, "视频配置无效");
  const unique = (values: string[]) => new Set(values).size === values.length;
  assert(unique(video.subtitles.map(s => s.id)), "字幕 ID 重复");
  for (const s of video.subtitles) assert(s.endSec > s.startSec, "字幕范围无效");
  if (video.backgroundAssetId) assert(assets[video.backgroundAssetId]?.kind === "image", "背景图不存在");
  const visuals = video.visuals ?? [];
  assert(unique(visuals.map(v => v.id)), "视觉事件 ID 重复");
  for (const v of visuals) {
    assert(assets[v.assetId]?.kind === "image", "视觉素材不存在");
    assert(v.endSec > v.startSec, "视觉事件范围无效");
  }
  const r = video.render;
  if (r) assert(r.height * 9 === r.width * 16 && r.end_sec > r.start_sec && r.end_sec - r.start_sec <= 60,
    "视频需为 9:16、不超过 60 秒的固定范围");
  if (video.template !== "comparison") return;
  const c = video.comparison;
  assert(c, "请设置原版音频及对比切换计划");
  assert(tracks < 16, "对比视频需保留一条原版音轨容量，请先减少至 15 条轨道");
  const source = assets[c.sourceAssetId];
  assert(source?.kind === "audio", "原版音频不存在");
  assert(unique(c.segments.map(s => s.id)), "对比片段 ID 重复");
  assert(c.segments.some(s => s.mode === "original") && c.segments.some(s => s.mode === "adapted"), "对比必须同时包含原版与改编");
  let cursor = r?.start_sec ?? c.segments[0].startSec;
  for (const s of c.segments) {
    assert(s.endSec > s.startSec && Math.abs(s.startSec - cursor) < 1 / 48000, "对比片段须按顺序连续覆盖导出范围");
    cursor = s.endSec;
  }
  if (r) {
    assert(Math.abs(cursor - r.end_sec) < 1 / 48000, "对比切换未覆盖完整导出范围");
    assert(c.sourceOffsetSec + r.end_sec - r.start_sec <= source.durationSec + 1 / 48000, "原版片段超出实际音频时长");
  }
}

export function comparisonAt(video: Video, timeSec: number) {
  return video.template === "comparison" ? video.comparison?.segments.find(s => timeSec >= s.startSec && timeSec < s.endSec) : undefined;
}

/** An internal render view of the same fixed revision; never saved as a new project. */
export function videoAudioProject(project: Project): Project {
  const output = clone(project);
  const comp = output.branches.find(b => b.id === output.activeBranchId)!.working;
  if (comp.video.template !== "comparison") return output;
  validateVideoPlan(comp.video, output.assets, comp.tracks.length);
  const { comparison: plan, render } = comp.video;
  assert(plan && render, "请先固定对比视频范围");
  const usedRenderIds = new Set(comp.tracks.flatMap(track => [track.id, ...track.clips.map(clip => clip.id)]));
  const reserveRenderId = (base: string) => {
    let candidate = base;
    for (let suffix = 1; usedRenderIds.has(candidate); suffix++) candidate = `${base}-${suffix}`;
    usedRenderIds.add(candidate);
    return candidate;
  };
  const originalTrackId = reserveRenderId("video-original-track"),
    originalClipId = reserveRenderId("video-original");
  const audible = audibleTracks(comp);
  const stages = productionEffectStages(comp);
  comp.tracks = audible.map(track => ({ ...track, solo: false, mute: false,
    clips: track.clips.map(clip => withRenderWindows(stages.has(clip.id) ? withEffectStages(clip, stages.get(clip.id)!) : clip, plan.segments.flatMap(segment => {
      if (segment.mode !== "adapted") return [];
      const startSec = Math.max(segment.startSec, clip.startSec), endSec = Math.min(segment.endSec, clip.startSec + clip.durationSec);
      return endSec > startSec ? [{ startSec, endSec }] : [];
    }))).filter(clip => clip.renderWindows!.length > 0) }));
  comp.tracks.push({ id: originalTrackId, name: "原版 · 固定切换", gain: 1, mute: false, solo: false, color: "sand",
    clips: [withRenderWindows({
      id: originalClipId, assetId: plan.sourceAssetId, name: "原版", startSec: render.start_sec,
      sourceOffsetSec: plan.sourceOffsetSec, durationSec: render.end_sec - render.start_sec,
      fadeInSec: 0, fadeOutSec: 0,
    }, plan.segments.filter(segment => segment.mode === "original").map(({ startSec, endSec }) => ({ startSec, endSec })))] });
  // The editable composition and its remix plan remain untouched; this view uses the existing PCM renderer.
  delete comp.remixPlan;
  return output;
}

export function audioCacheDescriptor(comp: Composition, assets: Record<string, Asset>, renderer: string) {
  const r = comp.video.render!;
  const stages = productionEffectStages(comp);
  const staged = stages.size > 0 || comp.tracks.some(track => track.clips.some(clip => clipEffectStages(clip)));
  const contracts = comp.tracks.flatMap(track => track.clips.flatMap(clip => {
    const contract = clipEffectStages(clip) ?? stages.get(clip.id);
    return contract ? [[clip.id, contract] as const] : [];
  })).sort(([a], [b]) => a.localeCompare(b));
  return { ...(comp.video.template === "comparison" ? { video_audio_renderer: "full-clock-window-gate-v2" } : {}),
    ...(staged ? { production_audio_renderer: PRODUCTION_AUDIO_RENDERER_ID, production_effect_stages: contracts } : {}),
    tracks: comp.tracks, assets: [...new Set(comp.tracks.flatMap(t => t.clips.map(c => c.assetId)))].sort().map(id => [id, assets[id].hash]),
    range: { start: r.start_sec, end: r.end_sec, gain: r.bus_gain }, renderer };
}
