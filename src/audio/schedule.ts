import {
  audibleTracks,
  clipFadeEnvelope,
  type Composition,
} from "../domain/model";
import { WorkbenchError } from "../domain/errors";
import { processLimitedEffects } from "./limited-dsp";
import { clipRenderWindows } from "./render-clip";
import { clipEffectStages, productionEffectStages, type EffectStages } from "./production-render";
export const SHARED_AUDIO_RENDERER_ID = "shared-schedule-0.5.0-ordered-binary-sum-v1";
export type EffectBufferCache = Map<string, { source: AudioBuffer; signature: string; buffer: AudioBuffer }>;
interface PreparedStages { base?: AudioBuffer; windows: (EffectStages["windows"][number] & { buffer: AudioBuffer; identity: boolean })[] }
type PreparedEffects = Map<string, AudioBuffer> & { stages?: Map<string, PreparedStages> };

/** Prepare every active effect before any source starts. Real-time callers must
 * choose their shared clock origin after this synchronous, bounded CPU work. */
export function prepareAudioEffects(context: BaseAudioContext, composition: Composition, buffers: Map<string, AudioBuffer>,
  position: number, end: number, cache?: EffectBufferCache) {
  const prepared: PreparedEffects = new Map<string, AudioBuffer>();
  const contracts = productionEffectStages(composition);
  prepared.stages = new Map();
  for (const track of audibleTracks(composition)) for (const clip of track.clips) {
    if (!clip.audioEffects?.length || track.gain === 0 || clip.startSec >= end || clip.startSec + clip.durationSec <= position) continue;
    const source = buffers.get(clip.assetId);
    if (!source) throw new WorkbenchError("unavailable", `音频素材缺失：${clip.name}`);
    const contract = clipEffectStages(clip) ?? contracts.get(clip.id);
    const prepare = (count: number, key: string) => {
    const prefix = clip.audioEffects!.slice(0, count);
    const signature = JSON.stringify([clip.sourceOffsetSec, clip.durationSec, prefix]), existing = cache?.get(key);
    if (existing?.source === source && existing.signature === signature) {
      cache!.delete(key); cache!.set(key, existing);
      return existing.buffer;
    }
    const offset = Math.round(clip.sourceOffsetSec * source.sampleRate), length = Math.round(clip.durationSec * source.sampleRate);
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 1 || length > source.sampleRate * 60 ||
      offset + length > source.length + 1) throw new WorkbenchError("invalid_params", "效果片段超出固定音频范围或60秒预算");
    const channels = Array.from({ length: source.numberOfChannels }, (_, ch) => {
      const view = source.getChannelData(ch).subarray(offset, offset + length);
      if (view.length === length) return view;
      const padded = new Float32Array(length); padded.set(view); return padded;
    });
    const output = processLimitedEffects(channels, source.sampleRate, prefix), processed = context.createBuffer(output.length, length, source.sampleRate);
    output.forEach((channel, ch) => processed.copyToChannel(channel as Float32Array<ArrayBuffer>, ch));
    if (cache && processed.length * processed.numberOfChannels * 4 <= 64 * 1024 * 1024) {
      cache.delete(key); cache.set(key, { source, signature, buffer: processed });
      const bytes = () => [...cache.values()].reduce((sum, value) => sum + value.buffer.length * value.buffer.numberOfChannels * 4, 0);
      while (cache.size > 8 || bytes() > 64 * 1024 * 1024) cache.delete(cache.keys().next().value!);
    }
    return processed;
    };
    if (contract) {
      const prefix = (count: number) => prepare(count, JSON.stringify(["production-prefix", clip.id, count]));
      const staged: PreparedStages = { base: contract.baseEffectCount ? prefix(contract.baseEffectCount) : undefined,
        windows: contract.windows.map(window => {
          const effect = clip.audioEffects![window.effectCount - 1];
          return { ...window, buffer: prefix(window.effectCount),
            identity: effect.kind === "envelope" ? effect.from_gain === 1 && effect.to_gain === 1
              : effect.kind === "eq" ? effect.low_db === 0 && effect.mid_db === 0 && effect.high_db === 0
                : effect.wet === 0 };
        }) };
      prepared.stages.set(clip.id, staged);
      prepared.set(clip.id, staged.windows.at(-1)!.buffer);
    } else prepared.set(clip.id, prepare(clip.audioEffects.length, clip.id));
  }
  return prepared;
}

// Shared by real-time playback and offline rendering. Clip fades are evaluated in
// clip-local time, so seeking into the middle does not replay the clip's full fade.
export function scheduleAudio(
  context: BaseAudioContext,
  composition: Composition,
  buffers: Map<string, AudioBuffer>,
  position: number,
  end: number,
  origin: number,
  destination: AudioNode = context.destination,
  effects: PreparedEffects = prepareAudioEffects(context, composition, buffers, position, end),
): AudioBufferSourceNode[] {
  const sources: AudioBufferSourceNode[] = [];
  const createdSources: AudioBufferSourceNode[] = [];
  const createdNodes: AudioNode[] = [];
  let schedulingFailed = false;
  const createGain = () => {
    const gain = context.createGain();
    createdNodes.push(gain);
    return gain;
  };
  const summingNodes: GainNode[] = [];
  let summingTail: AudioNode | undefined;
  let activeSources = 0;
  for (const track of audibleTracks(composition))
    for (const clip of track.clips)
      if (
        track.gain > 0 &&
        clip.startSec < end &&
        clip.startSec + clip.durationSec > position &&
        !buffers.has(clip.assetId)
      )
        throw new WorkbenchError("unavailable", `音频素材缺失：${clip.name}`);
  try {
  for (const track of audibleTracks(composition))
    for (const clip of track.clips) {
      const from = Math.max(position, clip.startSec);
      const to = Math.min(end, clip.startSec + clip.durationSec);
      if (to <= from || track.gain === 0) continue;
      const buffer = buffers.get(clip.assetId);
      if (!buffer)
        throw new WorkbenchError("unavailable", `音频素材缺失：${clip.name}`);
      const gain = createGain();
      const windows = clipRenderWindows(clip);
      const staged = effects.stages?.get(clip.id), effected = staged ? staged.base : effects.get(clip.id);
      const clipSources: { source: AudioBufferSourceNode; sourceOffset: number }[] = [];
      const clipNodes: AudioNode[] = [gain];
      const addSource = (processed?: AudioBuffer) => {
        const source = context.createBufferSource();
        createdSources.push(source); createdNodes.push(source);
        source.buffer = processed ?? buffer;
        clipSources.push({ source, sourceOffset: processed ? 0 : clip.sourceOffsetSec }); return source;
      };
      let selected: AudioNode = addSource(effected);
      for (const window of staged?.windows ?? []) {
        // Every DSP-defined neutral effect keeps the parent graph itself. An
        // equivalent cropped source can change resampler phase at a fractional seek.
        if (window.identity) continue;
        const parent = createGain(), wet = createGain(), sum = createGain();
        clipNodes.push(parent, wet, sum);
        parent.gain.setValueAtTime(1, origin); wet.gain.setValueAtTime(0, origin); sum.gain.setValueAtTime(1, origin);
        const start = Math.max(position, window.startSec), stop = Math.min(end, window.endSec);
        if (stop > start) {
          const first = origin + Math.round((start - position) * context.sampleRate) / context.sampleRate;
          const last = origin + Math.round((stop - position) * context.sampleRate) / context.sampleRate;
          parent.gain.setValueAtTime(0, first); parent.gain.setValueAtTime(1, last);
          wet.gain.setValueAtTime(1, first); wet.gain.setValueAtTime(0, last);
        }
        selected.connect(parent); addSource(window.buffer).connect(wet);
        parent.connect(sum); wet.connect(sum); selected = sum;
      }
      selected.connect(gain);
      const mask = windows === undefined ? undefined : createGain();
      if (mask) {
        clipNodes.push(mask);
        gain.connect(mask);
        mask.gain.setValueAtTime(0, origin);
        for (const window of windows!) {
          const start = Math.max(position, window.startSec), stop = Math.min(end, window.endSec);
          if (stop <= start) continue;
          // One shared frame grid prevents floating subtraction from keeping
          // the outgoing source audible for one sample at a switch boundary.
          mask.gain.setValueAtTime(1, origin + Math.round((start - position) * context.sampleRate) / context.sampleRate);
          mask.gain.setValueAtTime(0, origin + Math.round((stop - position) * context.sampleRate) / context.sampleRate);
        }
      }
      const output = mask ?? gain;
      // Parallel Web Audio sums can vary with node allocation. A fixed fold of
      // two-input sums keeps immutable renders independent of that order.
      if (summingTail) {
        const sum = createGain();
        sum.gain.setValueAtTime(1, origin);
        summingTail.connect(sum);
        output.connect(sum);
        summingNodes.push(sum);
        summingTail = sum;
      } else summingTail = output;
      const when = origin + from - position;
      const elapsed = from - clip.startSec;
      const curve = clipFadeEnvelope(clip);
      const envelope = (clipLocal: number) => {
        const local = curve.offsetSec + clipLocal;
        return (
          Math.max(
            0,
            Math.min(
              1,
              curve.fadeInSec > 0 ? local / curve.fadeInSec : 1,
              curve.fadeOutSec > 0
                ? (curve.durationSec - local) / curve.fadeOutSec
                : 1,
            ),
          ) * track.gain * (clip.gain ?? 1)
        );
      };
      gain.gain.setValueAtTime(envelope(elapsed), when);
      const checkpoints = [
        curve.fadeInSec - curve.offsetSec,
        curve.durationSec - curve.fadeOutSec - curve.offsetSec,
        to - clip.startSec,
      ];
      for (const point of [...new Set(checkpoints)].sort((a, b) => a - b))
        if (point > elapsed && point <= to - clip.startSec)
          gain.gain.linearRampToValueAtTime(
            envelope(point),
            when + point - elapsed,
          );
      let clipActive = clipSources.length;
      for (const { source, sourceOffset } of clipSources) {
      source.start(when, sourceOffset + elapsed, to - from);
      activeSources++;
      let ended = false;
      source.onended = () => {
        if (ended || schedulingFailed) return;
        ended = true;
        source.disconnect();
        if (--clipActive === 0) for (const node of clipNodes) node.disconnect();
        if (--activeSources === 0)
          for (const sum of summingNodes) sum.disconnect();
      };
      sources.push(source);
      }
    }
  summingTail?.connect(destination);
  return sources;
  } catch (error) {
    // The engine cannot own this partial graph until scheduling returns.
    // Reclaim nodes created before any connect/start failure, keeping its cause.
    schedulingFailed = true;
    for (const source of createdSources) {
      try { source.onended = null; } catch { /* The context may already be gone. */ }
      try { source.stop(); } catch { /* A source may not have started. */ }
    }
    for (const node of createdNodes) {
      try { node.disconnect(); } catch { /* Continue reclaiming the other nodes. */ }
    }
    throw error;
  }
}
