import type { Composition, Asset } from "../domain/model";
import { WorkbenchError } from "../domain/errors";
import { materializePlan } from "./compiler";
import type { FunkPlan } from "./funk-schema";

function audioSchedule(comp: Composition) {
  return { template: comp.template, masterGain: comp.masterGain,
    tracks: comp.tracks.map((track) => ({ id: track.id, gain: track.gain, mute: track.mute, solo: track.solo,
      clips: track.clips.map((clip) => ({ id: clip.id, assetId: clip.assetId, startSec: clip.startSec,
        sourceOffsetSec: clip.sourceOffsetSec, durationSec: clip.durationSec, gain: clip.gain ?? 1,
        fadeInSec: clip.fadeInSec ?? 0, fadeOutSec: clip.fadeOutSec ?? 0, fadeEnvelope: clip.fadeEnvelope, audioEffects: clip.audioEffects })) })) };
}
export function validateFunkComposition(comp: Composition, plan: FunkPlan,
  assets: Record<string, Asset>, mapping: (assetId: string) => string | undefined) {
  const resolved = new Map<string, { asset: Asset; offset_sec: number }>();
  for (const input of plan.inputs) {
    const asset = assets[input.asset_id];
    if (!asset || asset.hash !== input.hash || mapping(asset.id) !== input.revision_id)
      throw new WorkbenchError("conflict", "Funk输入不在固定工程映射内");
    resolved.set(input.key, { asset, offset_sec: input.source_offset_sec });
  }
  for (const dependency of plan.derived) {
    const asset = dependency.result_asset_id ? assets[dependency.result_asset_id] : undefined;
    if (!asset || asset.hash !== dependency.result_hash || mapping(asset.id) !== dependency.result_revision_id)
      throw new WorkbenchError("conflict", "Funk派生声音不在固定工程映射内");
    resolved.set(dependency.key, { asset, offset_sec: 0 });
  }
  const expected = materializePlan(plan, resolved);
  if (JSON.stringify(audioSchedule(comp)) !== JSON.stringify(audioSchedule(expected)))
    throw new WorkbenchError("needs_review", "Funk实际音轨与固定方案不一致，请通过局部调整生成新声音");
}
