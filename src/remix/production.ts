import { clone, type Composition, type Project } from "../domain/model";
import { compileRemix, inputSourceRange, remixCheck as check, type RemixAssetFact } from "./compiler";
import { remixPlanSchema, type RemixPlan, type RemixRequest } from "./schema";
import { productionEditSchema, type ProductionEdit } from "./production-schema";

type Binding = Omit<Parameters<typeof compileRemix>[2], "ids"> & { origin_plan_id?: string };
const overlaps = (a: number, b: number, c: number, d: number) => a < d && b > c;
export function productionName(plan: { request: unknown }) {
  const request = plan.request as RemixRequest;
  return request.production?.template === "emotion" ? "情绪混音" : request.production?.template === "meme" ? "梗音重编" : "熟歌轻量重编";
}
function validateProduction(r: RemixRequest) {
  const p = r.production!;
  check(!r.permissions.source_tempo && !r.permissions.source_pitch, "此模板保持原人声速度和音高；不能隐式允许变速或移调", "permission_denied");
  check(p.effects.length === 0 || (p.effects_allowed && !!r.accompaniment_revision_id && !!r.vocal_revision_id), "效果仅用于明确获准且有独立人声对应的伴奏", "permission_denied");
  check(p.template !== "emotion" || (p.effects_allowed && p.effects.length > 0 && !!r.accompaniment_revision_id), "情绪混音需要可用伴奏与获准的具体效果", "needs_review");
  check(p.template === "meme" || !p.phrase, "只有梗音模板使用人工确认句段", "invalid_params");
  for (const effect of p.effects)
    check(effect.end_sec > effect.start_sec && effect.end_sec <= r.source_end_sec - r.source_start_sec, "效果范围须在工程内，尾音收在允许范围内", "invalid_params");
  if (p.template !== "meme") return;
  const f = p.phrase;
  check(f && r.permissions.repeat && r.permissions.move, "梗音需要人工确认句段，并明确允许重复和节奏化移动", "permission_denied");
  check(f!.source_start_sec >= r.source_start_sec && f!.source_end_sec > f!.source_start_sec && f!.source_end_sec <= r.source_end_sec,
    "原始短句范围无效；不会把起音估计当作歌词边界", "invalid_params");
  check(f!.destination_start_sec >= f!.source_end_sec - r.source_start_sec && f!.destination_end_sec > f!.destination_start_sec &&
    f!.destination_end_sec <= r.source_end_sec - r.source_start_sec, "必须先完整播放原句，再在后面的明确范围重编", "needs_review");
  for (const range of r.protected_ranges)
    check(!overlaps(f!.destination_start_sec, f!.destination_end_sec, range.start_sec - r.source_start_sec, range.end_sec - r.source_start_sec),
      "切片目标与保护句段冲突；请修改目标范围或明确重选保护范围", "permission_denied");
}

/** Deterministic clip IDs make local edits reviewable and keep unaffected tracks stable.
 * Only the confirmed phrase may be sliced. All timing changes use clips, never source playback rate. */
export function compileProduction(request: RemixRequest, facts: RemixAssetFact[], binding: Binding, rawEdits: ProductionEdit[] = []): RemixPlan {
  check(request.production, "缺少制作模板合同", "invalid_params");
  const production = request.production!;
  validateProduction(request);
  const edits = rawEdits.map(edit => productionEditSchema.parse(edit));
  check(edits.length <= production.max_rounds, "已用完三轮局部修订；请保留候选并列出待解决问题", "limit_exceeded");
  const origin = binding.origin_plan_id ?? binding.plan_id;
  let serial = 0;
  const base = compileRemix({ ...request, production: undefined }, facts, { ...binding, ids: () => `${origin}-c${++serial}` });
  if (binding.sections) base.sections = clone(binding.sections);
  const plan: RemixPlan = { ...base, request: clone(request), template_version: "1.2.0", origin_plan_id: origin,
    template_id: production.template === "familiar" ? "light" : production.template,
    plan_revision: edits.length + 1, edit_history: clone(edits) };
  const voice = plan.tracks.find(track => track.role === "vocal" || track.role === "source_mix")!;
  const phrase = production.phrase;
  let slices = phrase?.slices ?? 2, repeats = phrase?.repeats ?? 1, removed = false;
  for (const edit of edits) {
    if (edit.kind === "meme_pattern") { slices = edit.slices; repeats = edit.repeats; removed = false; }
    if (edit.kind === "remove_repeat") removed = true;
  }
  if (production.template === "meme" && phrase && !removed) {
    const original = voice.clips[0], start = phrase.destination_start_sec, end = phrase.destination_end_sec,
      sourceRange = inputSourceRange(request, facts, request.vocal_revision_id ?? request.source_revision_id),
      phraseOffset = sourceRange.start_sec + phrase.source_start_sec - request.source_start_sec,
      count = binding.variant === "B" ? Math.min(8, slices * 2) : slices,
      piece = (phrase.source_end_sec - phrase.source_start_sec) / count,
      slot = 60 / request.rhythm.bpm / (binding.variant === "B" ? 2 : 1);
    const tail = plan.duration_sec - end;
    check(tail === 0 || tail >= 0.001,
      "梗音目标之后会留下不足1毫秒的范围外原声；请校正目标终点，原候选保持不变", "needs_review");
    // Keep the original source and fade clock intact: segmented playback showed
    // Float32 differences outside the allowed window in the Web Audio regression.
    // Only the explicitly permitted phrase destination is silenced in the PCM;
    // editable repeated clips supply the replacement inside that same window.
    voice.clips = [{ ...original, effects: [{ kind: "envelope", start_sec: start, end_sec: end,
      from_gain: 0, to_gain: 0 }] }];
    let at = start, index = 0;
    while (at < end - 0.001) {
      check(index < 90, "节奏切片超过可编辑片段预算，请缩短重编范围", "limit_exceeded");
      const sourceIndex = Math.floor(index / repeats) % count;
      const duration = Math.min(piece, slot * 0.82, end - at);
      voice.clips.push({ id: `${origin}-phrase-${index}`, input_key: "voice", start_sec: at,
        offset_sec: phraseOffset + sourceIndex * piece, duration_sec: duration, gain: 1,
        fade_in_sec: Math.min(0.003, duration / 4), fade_out_sec: Math.min(0.005, duration / 4) });
      at += slot; index++;
    }
  }
  const addEffect = (effect: NonNullable<RemixPlan["tracks"][number]["clips"][number]["effects"]>[number]) => {
    check(request.production!.effects_allowed && request.accompaniment_revision_id, "未允许伴奏效果或缺少伴奏；保护人声不参与效果", "permission_denied");
    check(effect.end_sec > effect.start_sec && effect.end_sec <= plan.duration_sec, "局部效果范围无效", "invalid_params");
    let affected = 0;
    for (const track of plan.tracks.filter(t => t.role === "accompaniment")) for (const clip of track.clips) {
      const start = Math.max(effect.start_sec, clip.start_sec), end = Math.min(effect.end_sec, clip.start_sec + clip.duration_sec);
      if (end <= start) continue;
      clip.effects ??= [];
      const localEffect = { ...effect, start_sec: start - clip.start_sec, end_sec: end - clip.start_sec };
      if (localEffect.kind === "envelope" && effect.kind === "envelope") {
        const rate = facts.find(f => f.revision_id === request.accompaniment_revision_id)!.asset.sampleRate,
          first = Math.round(effect.start_sec * rate), span = Math.max(1, Math.round(effect.end_sec * rate) - first - 1),
          at = (frame: number) => effect.from_gain + (effect.to_gain - effect.from_gain) * Math.max(0, Math.min(1, (frame - first) / span));
        localEffect.from_gain = at(Math.round(start * rate));
        localEffect.to_gain = at(Math.round(end * rate) - 1);
      }
      clip.effects.push(localEffect);
      check(clip.effects.length <= 8, "此片段已达到有限效果预算", "limit_exceeded");
      affected++;
    }
    check(affected > 0, "指定效果范围没有伴奏片段", "not_found");
  };
  for (const effect of production.effects) addEffect(effect);
  for (const edit of edits) {
    if (edit.kind === "effect_range") addEffect(edit.effect);
    else if (edit.kind === "gain_range") {
      check(request.permissions.accompaniment_gain, "未授权伴奏局部增益", "permission_denied");
      addEffect({ kind: "envelope", start_sec: edit.start_sec, end_sec: edit.end_sec,
        from_gain: 10 ** (edit.delta_db / 20), to_gain: 10 ** (edit.delta_db / 20) });
    } else if (edit.kind === "delay_drums") {
      const section = plan.sections.find(section => section.id === edit.section_id)!;
      check(section, "不存在该段落", "not_found");
      const delta = edit.beats * 60 / request.rhythm.bpm;
      for (const track of plan.tracks.filter(t => t.role === "drum")) {
        const clips: typeof track.clips = [];
        let shifted = 0;
        for (const c of track.clips) {
          const end = c.start_sec + c.duration_sec;
          if (!overlaps(c.start_sec, end, section.start_sec, section.end_sec)) { clips.push(c); continue; }
          const from = Math.max(c.start_sec, section.start_sec), to = Math.min(end, section.end_sec);
          check((from === c.start_sec || from - c.start_sec >= 0.001) && (to === end || end - to >= 0.001),
            "鼓局改边界会留下不足1毫秒的范围外片段；请校正段落边界，原候选保持不变", "needs_review");
          const segment = (start: number, stop: number, id: string, destination = start) => ({ ...c, id,
            start_sec: destination, offset_sec: c.offset_sec + start - c.start_sec, duration_sec: stop - start,
            fade_in_sec: 0, fade_out_sec: 0, fade_envelope: { offset_sec: (c.fade_envelope?.offset_sec ?? 0) + start - c.start_sec,
              duration_sec: c.fade_envelope?.duration_sec ?? c.duration_sec,
              fade_in_sec: c.fade_envelope?.fade_in_sec ?? c.fade_in_sec, fade_out_sec: c.fade_envelope?.fade_out_sec ?? c.fade_out_sec } });
          if (from - c.start_sec >= 0.001) clips.push(segment(c.start_sec, from, c.id + "-before"));
          const duration = Math.min(to - from, section.end_sec - from - delta);
          if (duration >= 0.001) {
            clips.push(segment(from, from + duration, c.id, from + delta));
            shifted++;
          }
          if (end - to >= 0.001) clips.push(segment(to, end, c.id + "-after"));
        }
        track.clips = clips;
        check(shifted > 0, "鼓延后超出作品，请缩小延迟", "needs_review");
      }
    } else check(production.template === "meme", "当前模板没有可编辑的句段重复", "invalid_params");
  }
  plan.required_capabilities.push("production_templates_v1", ...(plan.tracks.some(t => t.clips.some(c => c.effects?.length)) ? ["limited_audio_dsp_v1"] : []));
  plan.warnings.push("最多两个候选、三轮局部修订；已用 " + edits.length + "/3 轮", "有限效果的尾音止于允许范围；声音表达与切口仍需人工试听");
  return remixPlanSchema.parse(plan);
}

export function validateProductionBindings(plan: RemixPlan, facts: RemixAssetFact[]) {
  check(plan.request.production && plan.template_version === "1.2.0" && plan.origin_plan_id && plan.edit_history,
    "制作模板版本、原候选和修订历史必须完整", "conflict");
  const expected = compileProduction(plan.request, facts, { plan_id: plan.plan_id, project_id: plan.project_id,
    base_revision_id: plan.base_revision_id, expected_generation: plan.expected_generation, variant: plan.variant,
    origin_plan_id: plan.origin_plan_id, ...(plan.request.sections_binding ? { sections: plan.sections } : {}) }, plan.edit_history);
  const normalize = (value: RemixPlan) => ({ ...value, compiled_hash: "", sections: [], inputs: value.inputs.map(input => ({ ...input, license_notes: [] })), derived: value.derived.map(d => ({ ...d,
    result_revision_id: undefined, result_hash: undefined })) });
  check(JSON.stringify(normalize(plan)) === JSON.stringify(normalize(expected)) &&
    (!!plan.request.sections_binding || JSON.stringify(plan.sections) === JSON.stringify(expected.sections)), "制作方案与固定需求、许可或三轮修订历史不一致", "conflict");
  return plan.request;
}

/** Export and revision use the same plan-to-clip contract as playback. A manual
 * timeline edit cannot bypass the protected voice by changing an asset or effect. */
export function validateProductionComposition(comp: Composition, plan: RemixPlan, project: Pick<Project, "assets">) {
  check(plan.request.production, "没有制作模板", "invalid_params");
  check(comp.masterGain === plan.request.bus_gain && comp.tracks.length === plan.tracks.length && !comp.tracks.some(t => t.solo), "制作方案总线或声部不一致", "conflict");
  for (const track of plan.tracks) {
    const actual = comp.tracks.find(t => t.id === track.id);
    check(actual && actual.gain === track.gain && !actual.mute && actual.clips.length === track.clips.length, "制作方案声部被改写", "permission_denied");
    for (const c of track.clips) {
      const a = actual!.clips.find(a => a.id === c.id), input = plan.inputs.find(i => i.key === c.input_key), derived = plan.derived.find(d => d.key === c.input_key);
      check(a && (input ? a.assetId === input.asset_id && project.assets[a.assetId]?.hash === input.hash : project.assets[a.assetId]?.hash === derived?.result_hash) &&
        a.startSec === c.start_sec && a.durationSec === c.duration_sec && a.sourceOffsetSec === (input?.source_offset_sec ?? 0) + c.offset_sec &&
        (a.gain ?? 1) === c.gain && (a.fadeInSec ?? 0) === c.fade_in_sec && (a.fadeOutSec ?? 0) === c.fade_out_sec &&
        JSON.stringify(a.fadeEnvelope ? { offset_sec: a.fadeEnvelope.offsetSec, duration_sec: a.fadeEnvelope.durationSec,
          fade_in_sec: a.fadeEnvelope.fadeInSec, fade_out_sec: a.fadeEnvelope.fadeOutSec } : undefined) === JSON.stringify(c.fade_envelope) &&
        JSON.stringify(a.audioEffects ?? []) === JSON.stringify(c.effects ?? []), "实际片段不符合已许可的制作方案；请通过局部修改生成候选", "permission_denied");
    }
  }
}

/** Legacy plans have no effects permission contract; feature support is not consent. */
export function validateLegacyRemixEffects(comp: Composition, plan: RemixPlan) {
  if (plan.request.production) return;
  check(!comp.tracks.some(track => track.clips.some(clip => clip.audioEffects?.length)),
    "旧制作方案没有声明音频效果；请先创建明确授权的新制作候选", "permission_denied");
}
