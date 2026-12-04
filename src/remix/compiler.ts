import {
  clone,
  createComposition,
  type Composition,
  type Asset,
} from "../domain/model";
import { WorkbenchError, type ErrorCode } from "../domain/errors";
import { mapSourceRangeToAsset, type AudioCoordinates } from "../audio/coordinates";
import type { SeparationBinding } from "../audio/source-binding";
import type { AnyRemixPlan } from "./any-schema";
import { compileProduction, validateProductionBindings } from "./production";
import {
  remixRequestSchema,
  remixPlanSchema,
  type RemixRequest,
  type RemixPlan,
} from "./schema";
export interface RemixAssetFact {
  revision_id: string;
  asset: Asset;
  duration_sec: number;
  offset_sec: number;
  license_notes: string[];
  coordinates?: AudioCoordinates;
  separation_binding?: SeparationBinding;
}
export function inputSourceRange(r: RemixRequest, facts: RemixAssetFact[], revision: string) {
  const source = facts.find((f) => f.revision_id === r.source_revision_id),
    target = facts.find((f) => f.revision_id === revision);
  remixCheck(source && target, "固定素材不存在", "not_found");
  if (revision === r.source_revision_id || !source!.coordinates)
    return { start_sec: r.source_start_sec, end_sec: r.source_end_sec };
  remixCheck(target!.coordinates, "分轨没有可靠的歌曲时间映射", "needs_review");
  return mapSourceRangeToAsset(source!.coordinates!, target!.coordinates!, r.source_start_sec, r.source_end_sec);
}
export const remixCheck = (
  ok: unknown,
  message: string,
  code: ErrorCode = "conflict",
) => {
  if (!ok) throw new WorkbenchError(code, message);
};
export function structuralDifferenceWindows(r: RemixRequest) {
  const beat = 60 / r.rhythm.bpm, factor = r.rhythm.bpm / r.drum.bpm;
  const entry = r.section_start_sec - (r.drum.first_beat_sec - r.drum.loop_start_sec) / factor;
  return [ { start_sec: entry, end_sec: entry + 2 * beat },
    ...(r.accompaniment_revision_id && r.permissions.accompaniment_gap
      ? [{ start_sec: Math.max(0, r.section_start_sec - 2 * beat), end_sec: r.section_start_sec }] : []) ];
}
export function comparisonCoversStructure(r: RemixRequest) {
  return structuralDifferenceWindows(r).some((w) => r.preview_start_sec < w.end_sec && r.preview_end_sec > w.start_sec);
}
export function validateRequest(
  raw: unknown,
  facts: RemixAssetFact[],
): RemixRequest {
  const r = remixRequestSchema.parse(raw),
    length = r.source_end_sec - r.source_start_sec;
  remixCheck(
    length >= r.target_min_sec && length <= r.target_max_sec,
    "保护源片段与目标时长冲突；请延长目标时长或缩小源选区",
  );
  remixCheck(
    r.source_end_sec > r.source_start_sec &&
      r.target_max_sec >= r.target_min_sec,
    "目标或源范围无效",
    "invalid_params",
  );
  remixCheck(
    r.recognition_range.start_sec === r.source_start_sec &&
      r.recognition_range.end_sec > r.recognition_range.start_sec &&
      r.recognition_range.end_sec <= r.source_end_sec,
    "识别片段应位于源选区开头；请明确选择开头",
  );
  for (const range of r.protected_ranges)
    remixCheck(
      range.start_sec >= r.source_start_sec &&
        range.end_sec > range.start_sec &&
        range.end_sec <= r.source_end_sec,
      "保护范围不在源选区内；不会静默截断人声",
    );
  remixCheck(
    r.section_start_sec >= 2 && r.section_start_sec < length - 2,
    "需要有效的第二段人工标记",
  );
  remixCheck(
    r.preview_end_sec > r.preview_start_sec &&
      r.preview_end_sec - r.preview_start_sec <= 12 &&
      r.preview_end_sec <= length,
    "小样范围需为不超过12秒的有效可比段落",
  );
  remixCheck(
    !(r.accompaniment_revision_id && !r.vocal_revision_id),
    "单独伴奏需要对应人声；不能原混音和分离重组同时播放",
  );
  for (const [role, revision] of [
    ["source", r.source_revision_id], ["vocal", r.vocal_revision_id],
    ["accompaniment", r.accompaniment_revision_id], ["drum", r.drum.revision_id],
  ] as const) {
    if (!revision) continue;
    const fact = facts.find((f) => f.revision_id === revision);
    remixCheck(fact, "固定素材不存在", "not_found");
    remixCheck(
      fact!.asset.kind === "audio",
      "输入必须是音频",
      "invalid_params",
    );
    const end = role === "drum" ? r.drum.loop_end_sec :
      inputSourceRange(r, facts, revision!).end_sec;
    remixCheck(
      end <= fact!.duration_sec + 1e-5,
      "源范围超过固定素材时长",
      "invalid_params",
    );
  }
  const source = facts.find((f) => f.revision_id === r.source_revision_id)!;
  if (source.coordinates && r.vocal_revision_id) {
    const vocal = facts.find((f) => f.revision_id === r.vocal_revision_id)!,
      accompaniment = facts.find((f) => f.revision_id === r.accompaniment_revision_id);
    remixCheck(vocal.separation_binding?.role === "vocal", "人声须引用受控分离作业的人声输出", "needs_review");
    if (accompaniment) {
      const v = vocal.separation_binding!, a = accompaniment.separation_binding;
      remixCheck(a?.role === "accompaniment" && a.job_id === v.job_id &&
        a.source_revision_id === v.source_revision_id && a.source_blob_hash === v.source_blob_hash &&
        a.input_wav_hash === v.input_wav_hash && a.input_pcm_hash === v.input_pcm_hash && a.model_hash === v.model_hash &&
        JSON.stringify(a.extraction) === JSON.stringify(v.extraction),
        "人声与伴奏须来自同一固定父版本、选区和分离作业", "needs_review");
    }
  }
  const d = r.drum,
    factor = r.rhythm.bpm / d.bpm;
  remixCheck(
    factor >= 0.85 && factor <= 1.18,
    "鼓变速比超出0.85–1.18；请改选素材或校正节拍",
    "needs_review",
  );
  remixCheck(
    d.tempo_allowed || Math.abs(factor - 1) < 1e-9,
    "此鼓素材未获准变速",
    "needs_review",
  );
  remixCheck(
    d.loop_end_sec > d.loop_start_sec &&
      d.first_beat_sec >= d.loop_start_sec &&
      d.first_beat_sec < d.loop_end_sec,
    "循环范围与首拍无效",
    "invalid_params",
  );
  remixCheck(
    Math.abs(d.loop_end_sec - d.loop_start_sec - (d.beats * 60) / d.bpm) < 0.01,
    "循环拍数与有效时长不一致；请人工校正",
    "needs_review",
  );
  const anchor = r.rhythm.first_beat_sec - r.source_start_sec,
    beat = 60 / r.rhythm.bpm;
  if (source.coordinates) {
    remixCheck(comparisonCoversStructure(r),
      "比较窗口未覆盖 A/B 的声部结构差异，请重选试听范围", "needs_review");
  }
  remixCheck(
    Math.abs(
      (r.section_start_sec - anchor) / beat -
        Math.round((r.section_start_sec - anchor) / beat),
    ) < 0.02,
    "第二段标记未对齐已确认的拍点；请校正",
    "needs_review",
  );
  if (r.ending === "fade" && r.fade_out_sec > 0)
    for (const range of r.protected_ranges)
      remixCheck(
        range.end_sec <= r.source_end_sec - r.fade_out_sec,
        "末尾淡出会影响保护人声；请选择保留收尾或缩短淡出",
      );
  return r;
}
/** Hashes prove bytes; re-derive role bindings to prove their meaning as well.
 * Local accompaniment edits may change its clips, but cannot change fixed inputs,
 * the protected voice or the source loop used by the derived percussion.
 */
export function validatePlanBindings(plan: RemixPlan, facts: RemixAssetFact[]) {
  if (plan.request.production) return validateProductionBindings(plan, facts);
  remixCheck(plan.template_version !== "1.2.0" && !plan.origin_plan_id && !plan.edit_history &&
    plan.tracks.every(t => t.clips.every(c => !c.effects?.length)), "旧模板不能携带未声明的制作或效果参数");
  const r = validateRequest(plan.request, facts), duration = r.source_end_sec - r.source_start_sec;
  const expected = [
    { key: "source", role: "source", revision_id: r.source_revision_id, start_sec: r.source_start_sec, end_sec: r.source_end_sec },
    { key: "voice", role: r.vocal_revision_id ? "vocal" : "source_mix", revision_id: r.vocal_revision_id ?? r.source_revision_id,
      ...inputSourceRange(r, facts, r.vocal_revision_id ?? r.source_revision_id) },
    ...(r.accompaniment_revision_id ? [{ key: "accompaniment", role: "accompaniment", revision_id: r.accompaniment_revision_id,
      ...inputSourceRange(r, facts, r.accompaniment_revision_id) }] : []),
    { key: "drum", role: "drum", revision_id: r.drum.revision_id, start_sec: r.drum.loop_start_sec, end_sec: r.drum.loop_end_sec },
  ];
  remixCheck(plan.duration_sec === duration && plan.inputs.length === expected.length &&
    new Set(plan.inputs.map((input) => input.key)).size === expected.length, "方案时长或输入角色与固定请求不一致");
  for (const value of expected) {
    const input = plan.inputs.find((input) => input.key === value.key), fact = facts.find((fact) => fact.revision_id === value.revision_id)!;
    remixCheck(input && input.role === value.role && input.revision_id === value.revision_id &&
      input.asset_id === fact.asset.id && input.hash === fact.asset.hash && input.source_offset_sec === fact.offset_sec &&
      input.start_sec === value.start_sec && input.end_sec === value.end_sec, "方案固定角色、素材或提取范围不一致");
  }
  const voice = plan.tracks.filter((track) => track.role === "vocal" || track.role === "source_mix"), input = plan.inputs.find((input) => input.key === "voice")!, c = voice[0]?.clips[0];
  remixCheck(voice.length === 1 && voice[0].gain === 0.8 && voice[0].clips.length === 1 && c &&
    c.input_key === "voice" && c.start_sec === 0 && c.offset_sec === input.start_sec && c.duration_sec === duration && c.gain === 1 &&
    c.fade_in_sec === 0 && c.fade_out_sec === (r.ending === "fade" ? r.fade_out_sec : 0) && !c.fade_envelope,
    "方案保护声部几何或淡变包络不一致");
  const d = plan.derived[0], factor = r.rhythm.bpm / r.drum.bpm;
  remixCheck(plan.derived.length === 1 && d.key === "drum-derived" && d.parent_revision_id === r.drum.revision_id &&
    d.tempo_factor === factor && d.start_sec === r.drum.loop_start_sec && d.end_sec === r.drum.loop_end_sec &&
    d.target_frames === Math.round(r.drum.beats * (60 / r.rhythm.bpm) * 48000) &&
    d.first_beat_sec === (r.drum.first_beat_sec - r.drum.loop_start_sec) / factor && d.beats === r.drum.beats,
    "派生鼓的父选区、速度、首拍或帧数与固定请求不一致");
  return r;
}
export function compileRemix(
  request: RemixRequest,
  facts: RemixAssetFact[],
  binding: {
    plan_id: string;
    project_id: string;
    base_revision_id: string;
    expected_generation: number;
    variant: "A" | "B";
    ids: () => string;
    sections?: RemixPlan["sections"];
  },
): RemixPlan {
  if (request.production) return compileProduction(request, facts, binding);
  const r = validateRequest(request, facts),
    id = binding.ids,
    duration = r.source_end_sec - r.source_start_sec,
    beat = 60 / r.rhythm.bpm;
  const fact = (rid: string) => facts.find((f) => f.revision_id === rid)!;
  const inputs: RemixPlan["inputs"] = [];
  const add = (
    key: string,
    role: RemixPlan["inputs"][number]["role"],
    rid: string,
    start: number,
    end: number,
  ) => {
    const f = fact(rid);
    inputs.push({
      key,
      role,
      revision_id: rid,
      asset_id: f.asset.id,
      hash: f.asset.hash,
      start_sec: start,
      end_sec: end,
      source_offset_sec: f.offset_sec,
      license_notes: f.license_notes,
      ...(f.coordinates ? { coordinates: f.coordinates } : {}),
      ...(f.separation_binding ? { separation_binding: f.separation_binding } : {}),
    });
  };
  const voiceRange = inputSourceRange(r, facts, r.vocal_revision_id ?? r.source_revision_id);
  const accompanimentRange = r.accompaniment_revision_id ? inputSourceRange(r, facts, r.accompaniment_revision_id) : null;
  add(
    "source",
    "source",
    r.source_revision_id,
    r.source_start_sec,
    r.source_end_sec,
  );
  add(
    "voice",
    r.vocal_revision_id ? "vocal" : "source_mix",
    r.vocal_revision_id ?? r.source_revision_id,
    voiceRange.start_sec,
    voiceRange.end_sec,
  );
  if (r.accompaniment_revision_id)
    add(
      "accompaniment",
      "accompaniment",
      r.accompaniment_revision_id,
      accompanimentRange!.start_sec,
      accompanimentRange!.end_sec,
    );
  add(
    "drum",
    "drum",
    r.drum.revision_id,
    r.drum.loop_start_sec,
    r.drum.loop_end_sec,
  );
  const tracks: RemixPlan["tracks"] = [];
  const clip = (
    key: string,
    start: number,
    offset: number,
    len: number,
    gain = 1,
  ) => ({
    id: id(),
    input_key: key,
    start_sec: start,
    offset_sec: offset,
    duration_sec: len,
    gain,
    fade_in_sec: 0,
    fade_out_sec: 0,
  });
  const voice = clip("voice", 0, voiceRange.start_sec, duration);
  if (r.ending === "fade") voice.fade_out_sec = r.fade_out_sec;
  tracks.push({
    id: id(),
    name: r.vocal_revision_id ? "受保护人声" : "受保护原混音（含原鼓）",
    role: r.vocal_revision_id ? "vocal" : "source_mix",
    gain: 0.8,
    clips: [voice],
  });
  if (r.accompaniment_revision_id) {
    const clips = [clip("accompaniment", 0, accompanimentRange!.start_sec, duration)];
    if (binding.variant === "B" && r.permissions.accompaniment_gap) {
      const gapStart = Math.max(0, r.section_start_sec - beat * 2);
      clips.splice(
        0,
        1,
        clip("accompaniment", 0, accompanimentRange!.start_sec, gapStart),
        clip(
          "accompaniment",
          r.section_start_sec,
          accompanimentRange!.start_sec + r.section_start_sec,
          duration - r.section_start_sec,
        ),
      );
    }
    if (r.ending === "fade") clips.at(-1)!.fade_out_sec = r.fade_out_sec;
    tracks.push({
      id: id(),
      name: "伴奏（包含原伴奏中的鼓）",
      role: "accompaniment",
      gain: 0.45,
      clips,
    });
  }
  const factor = r.rhythm.bpm / r.drum.bpm,
    loopDuration = r.drum.beats * beat,
    firstBeat = (r.drum.first_beat_sec - r.drum.loop_start_sec) / factor;
  const entry = r.section_start_sec + (binding.variant === "B" ? beat * 2 : 0),
    firstStart = entry - firstBeat;
  remixCheck(
    firstStart >= 0,
    "首拍偏移导致循环提前到工程之前；请改选循环",
    "needs_review",
  );
  const drumClips: RemixPlan["tracks"][number]["clips"] = [];
  for (let at = firstStart; at < duration - 0.001; at += loopDuration)
    drumClips.push(
      clip("drum-derived", at, 0, Math.min(loopDuration, duration - at)),
    );
  remixCheck(drumClips.length > 0, "第二段没有足够时长加入鼓", "needs_review");
  if (r.ending === "fade")
    drumClips.at(-1)!.fade_out_sec = Math.min(
      r.fade_out_sec,
      drumClips.at(-1)!.duration_sec,
    );
  tracks.push({
    id: id(),
    name: "节奏增强 · " + binding.variant,
    role: "drum",
    gain: 0.35,
    clips: drumClips,
  });
  return remixPlanSchema.parse({
    plan_id: binding.plan_id,
    schema_version: 1,
    plan_revision: 1,
    project_id: binding.project_id,
    base_revision_id: binding.base_revision_id,
    expected_generation: binding.expected_generation,
    template_id: "light",
    template_version: fact(r.source_revision_id).coordinates ? "1.1.0" : "1.0.0",
    variant: binding.variant,
    request: r,
    duration_sec: duration,
    sections: [
      {
        id: "opening",
        label: "第一段 · 识别片段",
        start_sec: 0,
        end_sec: r.section_start_sec,
      },
      {
        id: "second",
        label: "第二段 · 节奏增强",
        start_sec: r.section_start_sec,
        end_sec: duration,
      },
    ],
    inputs,
    tracks,
    derived: [
      {
        key: "drum-derived",
        parent_revision_id: r.drum.revision_id,
        tempo_factor: factor,
        start_sec: r.drum.loop_start_sec,
        end_sec: r.drum.loop_end_sec,
        target_frames: Math.round(loopDuration * 48000),
        first_beat_sec: firstBeat,
        beats: r.drum.beats,
      },
    ],
    required_capabilities: ["editable_timeline", "float_mix", "atempo"],
    warnings: [
      ...(r.vocal_revision_id
        ? []
        : ["原混音中的人声与伴奏整体保留；未声称单独去除原鼓"]),
      "稳定速度、4/4与首拍来源：" + r.rhythm.source,
      "人工听感尚未验收",
    ],
    provenance: "确定性规则模板；来源许可随固定输入保留，不代表发布授权",
    compiled_hash: "0".repeat(64),
  });
}
export function materializePlan(
  plan: AnyRemixPlan,
  resolved: Map<string, { asset: Asset; offset_sec: number }>,
): Composition {
  const comp = createComposition(plan.schema_version === 2 ? "brazilian_funk" : plan.template_id);
  comp.masterGain = plan.request.bus_gain;
  comp.config.bpm = plan.request.rhythm.bpm;
  comp.video.title = plan.request.title;
  comp.brief = {
    targetSec: plan.duration_sec,
    keep: plan.schema_version === 2 ? "保留保护人声的原映射；不变速、不移调" : "完整保留指定人声范围；不变速、不移调",
    allowed: plan.schema_version === 2 ? "明确打击事件、节奏贝斯与获准钩子" : "批准的鼓循环及明确伴奏变化",
    forbidden: "破坏保护范围、覆盖主分支",
    structure: plan.sections.map((s) => s.label).join(" → "),
  };
  comp.markers = plan.sections.map((s) => ({
    id: s.id,
    timeSec: s.start_sec,
    label: s.label,
  }));
  comp.tracks = plan.tracks.map((t, i) => ({
    id: t.id,
    name: t.name,
    gain: t.gain,
    mute: false,
    solo: false,
    color: (["sage", "sand", "slate", "rose"] as const)[i % 4],
    clips: t.clips.map((c) => {
      const input = resolved.get(c.input_key);
      remixCheck(input, "派生依赖尚未完成", "unavailable");
      return {
        id: c.id,
        assetId: input!.asset.id,
        name: input!.asset.name,
        startSec: c.start_sec,
        sourceOffsetSec: input!.offset_sec + c.offset_sec,
        durationSec: c.duration_sec,
        gain: c.gain,
        fadeInSec: c.fade_in_sec,
        fadeOutSec: c.fade_out_sec,
        ...(c.effects?.length ? { audioEffects: clone(c.effects) } : {}),
        ...(c.fade_envelope
          ? {
              fadeEnvelope: {
                offsetSec: c.fade_envelope.offset_sec,
                durationSec: c.fade_envelope.duration_sec,
                fadeInSec: c.fade_envelope.fade_in_sec,
                fadeOutSec: c.fade_envelope.fade_out_sec,
              },
            }
          : {}),
      };
    }),
  }));
  comp.remixPlan = clone(plan);
  return comp;
}
