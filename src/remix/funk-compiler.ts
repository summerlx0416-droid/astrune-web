import { mapSourceRangeToAsset } from "../audio/coordinates";
import { WorkbenchError } from "../domain/errors";
import { fourSeparationBindingSchema } from "../audio/source-binding";
import type { RemixAssetFact } from "./compiler";
import { funkPlanSchema, funkRequestSchema, type FunkRequest, type FunkPlan, type FunkLocalEdit, type FunkPercussionStep } from "./funk-schema";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new WorkbenchError("needs_review", message);
}
const overlap = (a: number, b: number, c: number, d: number) => a < d && c < b;
const eq = (a: number, b: number) => Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 32;
const keys = ["vocal", "drum", "bass", "other"] as const;
export function funkInputIds(r: FunkRequest): string[] {
  return [...new Set([r.source_revision_id, ...keys.map((role) => r.stems[`${role}_revision_id`]),
    ...r.one_shots.map((sample) => sample.revision_id)])];
}
export function funkSourceRange(r: Pick<FunkRequest, "source_revision_id" | "source_start_sec" | "source_end_sec">,
  facts: RemixAssetFact[], revision: string) {
  const source = facts.find((fact) => fact.revision_id === r.source_revision_id),
    target = facts.find((fact) => fact.revision_id === revision);
  check(source?.coordinates && target?.coordinates, "固定声部缺少歌曲时间映射");
  return mapSourceRangeToAsset(source.coordinates, target.coordinates, r.source_start_sec, r.source_end_sec);
}
export function validateFunkRequest(raw: unknown, facts: RemixAssetFact[]): FunkRequest {
  const r = funkRequestSchema.parse(raw), duration = r.source_end_sec - r.source_start_sec;
  check(duration >= r.target_min_sec && duration <= r.target_max_sec && r.target_max_sec >= r.target_min_sec,
    "源选区须在8–30秒目标范围内");
  const source = facts.find((fact) => fact.revision_id === r.source_revision_id);
  check(source?.coordinates && r.source_end_sec <= source.duration_sec && r.source_end_sec > r.source_start_sec,
    "固定歌曲或源选区无效");
  check(r.preview_end_sec > r.preview_start_sec && r.preview_end_sec - r.preview_start_sec <= 12 &&
    r.preview_end_sec <= duration, "比较窗口须在作品内且不超过12秒");
  check(r.section_start_sec >= 2 && r.section_start_sec < duration - 2, "请保留有效的开头和第二段");
  const beat = 60 / r.rhythm.bpm, phase = (r.section_start_sec - r.rhythm.first_beat_sec + r.source_start_sec) / beat;
  check(Math.abs(phase - Math.round(phase)) < 0.02, "第二段未贴合已确认的拍点，请先校正");
  check(eq(r.recognition_range.start_sec, r.source_start_sec) && r.recognition_range.end_sec > r.source_start_sec &&
    r.recognition_range.end_sec <= r.source_end_sec, "识别段须从当前源选区开头开始");
  for (const range of r.protected_ranges) check(range.start_sec >= r.source_start_sec &&
    range.end_sec > range.start_sec && range.end_sec <= r.source_end_sec, "保护范围超出当前歌曲选区");
  const voice = facts.find((fact) => fact.revision_id === r.stems.vocal_revision_id)?.separation_binding;
  check(voice?.schema_version === 2 && voice.role === "vocal" && voice.job_id === r.stems.job_id,
    "Funk须使用已完成的同一四声部作业");
  for (const role of keys) {
    const fact = facts.find((value) => value.revision_id === r.stems[`${role}_revision_id`]), binding = fact?.separation_binding;
    check(fourSeparationBindingSchema.safeParse(binding).success, "四声部的实际模型索引或PCM身份不完整");
    check(binding?.schema_version === 2 && binding.role === role && binding.job_id === voice.job_id &&
      binding.source_revision_id === voice.source_revision_id && binding.source_blob_hash === voice.source_blob_hash &&
      binding.input_wav_hash === voice.input_wav_hash && binding.input_pcm_hash === voice.input_pcm_hash &&
      binding.model_hash === voice.model_hash && binding.engine_worker_hash === voice.engine_worker_hash &&
      binding.engine_id === voice.engine_id && binding.output_frames === voice.output_frames &&
      binding.output_hash === fact?.asset.hash && fact.asset.sampleRate === binding.output_sample_rate &&
      binding.output_frames / binding.output_sample_rate + 1 / binding.output_sample_rate >= fact.offset_sec + fact.duration_sec &&
      JSON.stringify(binding.extraction) === JSON.stringify(voice.extraction), "四声部的角色、父源、模型或选区不一致");
    funkSourceRange(r, facts, fact!.revision_id);
  }
  check(!voice.empty, "当前估计人声为空，无法从这段生成可听钩子");
  const shotKeys = r.one_shots.map((sample) => sample.key);
  check(new Set(shotKeys).size === shotKeys.length && ["kick", "snare", "hat"].every((key) => shotKeys.includes(key as typeof shotKeys[number])),
    "请选择不同角色的底鼓、军鼓和踩镲");
  check(new Set(r.one_shots.map((sample) => sample.revision_id)).size === r.one_shots.length,
    "打击素材不能把同一固定音频当作多个角色");
  for (const sample of r.one_shots) {
    const fact = facts.find((value) => value.revision_id === sample.revision_id);
    check(fact?.asset.kind === "audio" && sample.end_sec > sample.start_sec && sample.end_sec <= fact.duration_sec &&
      sample.end_sec - sample.start_sec <= 1, "单击素材须为不超过1秒的有效固定选区");
  }
  const left = r.preview_start_sec * 48000, right = r.preview_end_sec * 48000,
    aEvents = percussionEvents(r, "A"), bEvents = percussionEvents(r, "B");
  const signature = (event: typeof aEvents[number]) => `${event.frame}/${event.sample_key}`;
  const aKeys = new Set(aEvents.map(signature)), bKeys = new Set(bEvents.map(signature));
  check([...aEvents.filter((event) => !bKeys.has(signature(event))), ...bEvents.filter((event) => !aKeys.has(signature(event)))].some((event) => {
    const sample = r.one_shots.find((sample) => sample.key === event.sample_key)!;
    return event.frame < right && event.frame + (sample.end_sec - sample.start_sec) * 48000 > left;
  }), "比较窗口未覆盖A/B的实际节奏结构变化");
  check(r.permissions.move && r.permissions.repeat, "切片钩子需要明确允许移动和重复");
  check(r.hook.source_start_sec >= r.source_start_sec && r.hook.source_end_sec <= r.source_end_sec &&
    r.hook.source_end_sec - r.hook.source_start_sec >= 0.08 && r.hook.source_end_sec - r.hook.source_start_sec <= 2,
    "钩子候选须为当前源选区内0.08–2秒的短片段");
  check(!r.protected_ranges.some((p) => overlap(p.start_sec, p.end_sec, r.hook.source_start_sec, r.hook.source_end_sec)),
    "钩子候选与保护范围冲突，请改选范围");
  if (r.ending === "fade" && r.fade_out_sec > 0)
    check(r.protected_ranges.every((p) => p.end_sec <= r.source_end_sec - r.fade_out_sec), "末尾淡出会进入保护人声");
  return r;
}
function percussionEvents(r: FunkRequest, variant: "A" | "B", density?: "dense" | "sparse") {
  const duration = r.source_end_sec - r.source_start_sec, beat = 60 / r.rhythm.bpm,
    anchor = r.rhythm.first_beat_sec - r.source_start_sec, frames = Math.round(duration * 48000);
  const events: { sample_key: "kick" | "snare" | "hat" | "tom"; frame: number; gain: number }[] = [];
  const add = (sample_key: "kick" | "snare" | "hat" | "tom", atBeat: number, gain: number) => {
    const at = anchor + atBeat * beat, frame = Math.round(at * 48000);
    if (at >= r.percussion.entry_beat * beat && frame >= 0 && frame < frames)
      events.push({ sample_key, frame, gain: gain * r.percussion.gain });
  };
  const maxBeats = (duration - anchor) / beat;
  // A bar with a negative absolute song anchor is skipped by event bounds.
  for (let bar = Math.floor(-anchor / beat / 4) - 1; bar * 4 < maxBeats; bar++) {
    const start = bar * 4, sparse = density === "sparse" || (density === undefined && variant === "B");
    for (const at of (variant === "A" ? [0, 0.75, 1.5, 2, 2.75, 3.5] : [0, 0.5, 1.75, 2.5, 3.25])) add("kick", start + at, 0.95);
    for (const at of (variant === "A" ? [1, 3] : [1.25, 3])) add("snare", start + at, 0.55);
    for (let slot = 0; slot < (sparse ? 8 : 16); slot++) add("hat", start + slot / (sparse ? 2 : 4), slot % 2 ? 0.17 : 0.28);
    if ((bar + 1) % r.percussion.fill_every_bars === 0 && r.one_shots.some((sample) => sample.key === "tom"))
      for (const at of [3, 3.25, 3.5, 3.75]) add("tom", start + at, variant === "A" ? 0.4 : 0.55);
  }
  check(events.length > 0 && events.length <= 2048, "打击进入位置或事件数量不适合当前短片段");
  return events.sort((a, b) => a.frame - b.frame);
}
function bassParameters(r: FunkRequest, variant: "A" | "B", events: ReturnType<typeof percussionEvents>) {
  const beatFrames = 48000 * 60 / r.rhythm.bpm, kicks = events.filter((event) => event.sample_key === "kick").map((event) => event.frame);
  return { ...r.bass, gate_pulses: kicks.map((frame, index) => ({ frame, gain: index % 2 === 0 ? 1 : variant === "A" ? 0.85 : 0.65 })),
    gate_attack_frames: 96, gate_hold_frames: Math.max(1, Math.round(beatFrames * 0.2)),
    gate_release_frames: Math.max(1, Math.round(beatFrames * (variant === "A" ? 0.65 : 0.35))),
    kick_frames: kicks, duck_attack_frames: 96, duck_hold_frames: 1440, duck_release_frames: 7680 };
}
export function compileFunk(raw: unknown, facts: RemixAssetFact[], binding: {
  plan_id: string; project_id: string; base_revision_id: string; expected_generation: number; variant: "A" | "B";
  template_version?: FunkPlan["template_version"];
}, localEdits: FunkLocalEdit[] = []): FunkPlan {
  const r = validateFunkRequest(raw, facts), duration = r.source_end_sec - r.source_start_sec,
    frames = Math.round(duration * 48000), beat = 60 / r.rhythm.bpm, id = (key: string) => `${binding.plan_id}-${key}`,
    version = binding.template_version ?? "1.0.1", gapFade = version === "1.0.1" ? 0.002 : 0;
  const checkedEdits = funkPlanSchema.shape.local_edits.parse(localEdits);
  const inputs: FunkPlan["inputs"] = [];
  const add = (key: string, role: FunkPlan["inputs"][number]["role"], revision: string, range: { start_sec: number; end_sec: number }) => {
    const fact = facts.find((value) => value.revision_id === revision)!;
    inputs.push({ key, role, revision_id: revision, asset_id: fact.asset.id, hash: fact.asset.hash, ...range,
      source_offset_sec: fact.offset_sec, license_notes: fact.license_notes,
      ...(fact.coordinates ? { coordinates: fact.coordinates } : {}),
      ...(fact.separation_binding ? { separation_binding: fact.separation_binding } : {}) });
  };
  add("source", "source", r.source_revision_id, { start_sec: r.source_start_sec, end_sec: r.source_end_sec });
  for (const role of keys) add(role, role, r.stems[`${role}_revision_id`], funkSourceRange(r, facts, r.stems[`${role}_revision_id`]));
  for (const sample of r.one_shots) add(`one-shot-${sample.key}`, "one_shot", sample.revision_id,
    { start_sec: sample.start_sec, end_sec: sample.end_sec });
  const events = percussionEvents(r, binding.variant), parameters = bassParameters(r, binding.variant, events);
  const percussionPatches: { start_frame: number; end_frame: number; events: typeof events }[] = [],
    bassPatches: { start_frame: number; end_frame: number; field: "base_gain" | "duck_depth"; value: number }[] = [],
    steps: FunkPercussionStep[] = [];
  for (const edit of checkedEdits) {
    const bounds = { start_frame: Math.round(edit.start_sec * 48000), end_frame: Math.round(edit.end_sec * 48000) };
    // The contract is a fixed 48k frame interval. Decimal seconds such as
    // 4.02 - 4 must not reject a valid 960-frame interval through cancellation.
    check(bounds.end_frame - bounds.start_frame >= 960 && bounds.end_frame <= frames && edit.end_sec <= duration,
      "局部调整范围须在作品内且至少20毫秒");
    if (edit.kind === "percussion_density") {
      const alternative = percussionEvents(r, binding.variant, edit.value);
      // Preserve the exact pre-delay patch protocol, including its Float32
      // boundary blends. New density edits follow the ordered PCM delays.
      if (steps.length) steps.push({ kind: "density", ...bounds, events: alternative });
      else percussionPatches.push({ ...bounds, events: alternative });
    } else if (edit.kind === "percussion_delay") {
      const delay = Math.round(edit.value * beat * 48000);
      check(delay > 0 && delay <= 1440000, "延后拍数映射后不足一帧或超出支持范围");
      steps.push({ kind: "delay", ...bounds, delay_frames: delay });
    }
    else {
      bassPatches.push({ ...bounds, field: edit.kind === "bass_gain" ? "base_gain" : "duck_depth", value: edit.value });
    }
  }
  const voice = inputs.find((input) => input.key === "vocal")!, other = inputs.find((input) => input.key === "other")!;
  const hookRange = funkSourceRange({ ...r, source_start_sec: r.hook.source_start_sec, source_end_sec: r.hook.source_end_sec }, facts, voice.revision_id);
  const hookLength = hookRange.end_sec - hookRange.start_sec, short = r.hook.pattern === "stutter" && binding.variant === "B";
  const hookDuration = short ? Math.max(0.08, hookLength / 2) : hookLength;
  const hookStart = r.section_start_sec + (binding.variant === "B" ? beat / 2 : 0), hookCount = short ? 3 : 2;
  const destinations = Array.from({ length: hookCount }, (_, index) => ({ start: hookStart + index * hookDuration, end: hookStart + (index + 1) * hookDuration }));
  for (const destination of destinations) check(destination.end <= duration - (r.ending === "fade" ? r.fade_out_sec : 0) && !r.protected_ranges.some((p) =>
    overlap(destination.start - 0.003, destination.end + 0.003, p.start_sec - r.source_start_sec, p.end_sec - r.source_start_sec)),
    "钩子目标会越界或进入保护人声，请调整段落或钩子范围");
  const clip = (key: string, input_key: string, start: number, offset: number, length: number, fadeIn = 0, fadeOut = 0) => ({
    id: id(key), input_key, start_sec: start, offset_sec: offset, duration_sec: length, gain: 1,
    fade_in_sec: fadeIn, fade_out_sec: fadeOut,
  });
  const vocalClips: FunkPlan["tracks"][number]["clips"] = [];
  let cursor = 0;
  for (const [index, destination] of destinations.entries()) {
    // Both sides of a cut ramp inside the unprotected margin. Fading only the
    // inserted hook would leave the preceding original phrase ending abruptly.
    if (destination.start > cursor) vocalClips.push(clip(`voice-original-${index}`, "vocal", cursor, voice.start_sec + cursor,
      destination.start - cursor, cursor > 0 ? 0.002 : 0, 0.002));
    vocalClips.push(clip(`voice-hook-${index}`, "vocal", destination.start, hookRange.start_sec, hookDuration, 0.002, 0.002));
    cursor = destination.end;
  }
  if (cursor < duration) vocalClips.push(clip("voice-original-tail", "vocal", cursor, voice.start_sec + cursor, duration - cursor,
    cursor > 0 ? 0.002 : 0, r.ending === "fade" ? r.fade_out_sec : 0));
  if (binding.variant === "B" && gapFade) check(!r.protected_ranges.some((range) =>
    overlap(r.section_start_sec - beat / 2 - gapFade, r.section_start_sec + gapFade,
      range.start_sec - r.source_start_sec, range.end_sec - r.source_start_sec)),
    "B的留白与淡变边界进入保护范围，请调整第二段或保护范围");
  const otherClips = binding.variant === "A" ? [clip("other-full", "other", 0, other.start_sec, duration)] : [
    clip("other-opening", "other", 0, other.start_sec, r.section_start_sec - beat / 2, 0, gapFade),
    clip("other-return", "other", r.section_start_sec, other.start_sec + r.section_start_sec, duration - r.section_start_sec, gapFade, 0),
  ];
  const percussion = { kind: "funk_percussion" as const, key: "funk-percussion" as const,
    parent_revision_ids: r.one_shots.map((sample) => sample.revision_id), target_frames: frames,
    recipe: { dsp_id: "funk-percussion-pcm-v1" as const, sample_rate: 48000 as const, patch_fade_frames: 240 as const, target_frames: frames,
      one_shots: r.one_shots.map((sample) => ({ sample_key: sample.key, input_key: `one-shot-${sample.key}` })), events, patches: percussionPatches,
      ...(steps.length ? { steps_renderer_id: "funk-percussion-steps-v1" as const, steps } : {}) } };
  const bass = { kind: "funk_bass" as const, key: "funk-bass" as const,
    parent_revision_ids: [r.stems.bass_revision_id], target_frames: frames,
    recipe: { dsp_id: "funk-bass-envelope-pcm-v1" as const, sample_rate: 48000 as const, patch_fade_frames: 240 as const, target_frames: frames,
      input_key: "bass" as const, parameters, patches: bassPatches } };
  check(events.some((event) => event.frame >= Math.round(r.preview_start_sec * 48000) && event.frame < Math.round(r.preview_end_sec * 48000)),
    "比较窗口未覆盖实际打击，请重新选择");
  return funkPlanSchema.parse({ ...binding, schema_version: 2, plan_revision: 1 + checkedEdits.length,
    template_id: "brazilian_funk", template_version: version, request: r, duration_sec: duration,
    sections: [{ id: "opening", label: "原歌辨识段", start_sec: 0, end_sec: r.section_start_sec },
      { id: "second", label: binding.variant === "A" ? "密集Funk律动" : "留白与钩子变化", start_sec: r.section_start_sec, end_sec: duration }],
    inputs, tracks: [
      { id: id("vocal"), name: "人声与钩子", role: "vocal", gain: 0.8, clips: vocalClips },
      { id: id("other"), name: "原歌其他声部", role: "other", gain: 0.25, clips: otherClips },
      { id: id("percussion"), name: "Funk打击", role: "drum", gain: 0.7, clips: [clip("percussion-clip", "funk-percussion", 0, 0, frames / 48000)] },
      { id: id("bass"), name: "节奏贝斯", role: "bass", gain: 0.65, clips: [clip("bass-clip", "funk-bass", 0, 0, frames / 48000)] },
    ], derived: [percussion, bass], local_edits: checkedEdits,
    required_capabilities: ["four_stem_v2", "funk_dsp_v1", "funk_plan_v2", ...(steps.length ? ["funk_delay_v1"] : [])],
    warnings: ["分离声部为估计结果；人声短句与整体效果尚待试听", "低频处理保留原贝斯音高；鼓触发增益包络仅作用贝斯"],
    provenance: "明确事件、来源和保护范围的Brazilian Funk候选；未自动识别歌词或推断和声", compiled_hash: "0".repeat(64),
  });
}
export function validateFunkPlanBindings(plan: FunkPlan, facts: RemixAssetFact[]) {
  const expected = compileFunk(plan.request, facts, { plan_id: plan.plan_id, project_id: plan.project_id,
    base_revision_id: plan.base_revision_id, expected_generation: plan.expected_generation, variant: plan.variant,
    template_version: plan.template_version }, plan.local_edits);
  const normalized = (value: FunkPlan) => ({ ...value, compiled_hash: undefined,
    ...(value.request.sections_binding ? { sections: [] } : {}),
    derived: value.derived.map((dependency) => ({ ...dependency, result_revision_id: undefined, result_hash: undefined, result_asset_id: undefined })) });
  check(JSON.stringify(normalized(plan)) === JSON.stringify(normalized(expected)), "Funk固定输入、事件、钩子或局部调整与请求不一致");
  return plan.request;
}
