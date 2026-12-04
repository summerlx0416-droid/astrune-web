import type { Clip, Composition } from "../domain/model";
import { WorkbenchError } from "../domain/errors";

export const PRODUCTION_AUDIO_RENDERER_ID = "ordered-parent-window-v2";
export interface EffectStages {
  baseEffectCount: number;
  windows: { startSec: number; endSec: number; effectCount: number }[];
}
type RenderClip = Clip & { renderEffectStages?: EffectStages };
const reject = () => { throw new WorkbenchError("conflict", "局部效果渲染合同与固定制作方案不一致"); };

/** Internal view only: persisted strict clips cannot supply this metadata. */
export function clipEffectStages(clip: Clip): EffectStages | undefined {
  const value = (clip as RenderClip).renderEffectStages;
  if (value === undefined) return;
  if (!value || !Number.isInteger(value.baseEffectCount) || value.baseEffectCount < 0 ||
    !Array.isArray(value.windows) || value.windows.length < 1 || value.windows.length > 3) return reject();
  let count = value.baseEffectCount;
  for (const window of value.windows) {
    if (!window || !Number.isFinite(window.startSec) || !Number.isFinite(window.endSec) ||
      window.startSec < clip.startSec || window.endSec > clip.startSec + clip.durationSec ||
      window.endSec <= window.startSec || window.effectCount !== ++count) return reject();
  }
  if (count !== clip.audioEffects?.length || count > 8) return reject();
  return value;
}

export function withEffectStages(clip: Clip, stages: EffectStages): RenderClip {
  const result = { ...clip, renderEffectStages: { baseEffectCount: stages.baseEffectCount,
    windows: stages.windows.map(window => ({ ...window })) } };
  clipEffectStages(result);
  return result;
}

/** Preserve the parent at the final sample grid. Source-grid DSP alone cannot
 * implement a rounded target-grid half-open edit when sample rates differ. */
export function productionEffectStages(comp: Composition): Map<string, EffectStages> {
  const result = new Map<string, EffectStages>(), plan = comp.remixPlan;
  if (!plan || !("production" in plan.request) || !plan.request.production ||
    !plan.edit_history?.some(edit => edit.kind === "gain_range" || edit.kind === "effect_range")) return result;
  if (plan.template_version !== "1.2.0" || plan.edit_history.length > 3) return reject();
  for (const plannedTrack of plan.tracks.filter(track => track.role === "accompaniment")) {
    const actualTrack = comp.tracks.find(track => track.id === plannedTrack.id);
    if (!actualTrack || actualTrack.clips.length !== plannedTrack.clips.length) return reject();
    for (const planned of plannedTrack.clips) {
      const clip = actualTrack.clips.find(clip => clip.id === planned.id), input = plan.inputs.find(input => input.key === planned.input_key);
      if (!clip || !input || clip.assetId !== input.asset_id || clip.startSec !== planned.start_sec ||
        clip.durationSec !== planned.duration_sec || clip.sourceOffsetSec !== input.source_offset_sec + planned.offset_sec ||
        JSON.stringify(clip.audioEffects ?? []) !== JSON.stringify(planned.effects ?? [])) return reject();
      const intersection = (start: number, end: number) => ({ startSec: Math.max(start, clip.startSec),
        endSec: Math.min(end, clip.startSec + clip.durationSec) });
      const overlaps = (range: {startSec: number; endSec: number}) => range.endSec > range.startSec;
      const baseEffectCount = plan.request.production.effects.filter(effect => overlaps(intersection(effect.start_sec, effect.end_sec))).length;
      let effectCount = baseEffectCount;
      const windows: EffectStages["windows"] = [];
      for (const edit of plan.edit_history) {
        if (edit.kind !== "gain_range" && edit.kind !== "effect_range") continue;
        const effect = edit.kind === "effect_range" ? edit.effect : edit;
        const window = intersection(effect.start_sec, effect.end_sec);
        if (overlaps(window)) windows.push({ ...window, effectCount: ++effectCount });
      }
      if (effectCount !== (clip.audioEffects?.length ?? 0)) return reject();
      if (windows.length) {
        const value = { baseEffectCount, windows };
        withEffectStages(clip, value);
        result.set(clip.id, value);
      }
    }
  }
  return result;
}
