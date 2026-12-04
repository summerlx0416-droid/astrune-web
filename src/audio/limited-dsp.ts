export const LIMITED_DSP_ID = "limited-audio-pcm-v1";

type EffectRange = { start_sec: number; end_sec: number };

export type LimitedEffect = EffectRange & (
  | { kind: "eq"; low_db: number; mid_db: number; high_db: number }
  | { kind: "delay"; delay_sec: number; feedback: number; wet: number }
  | { kind: "reverb"; room_sec: number; wet: number }
  | { kind: "envelope"; from_gain: number; to_gain: number }
);

type PreparedEffect = { effect: LimitedEffect; start: number; end: number };

const MAX_EFFECTS = 8;
// Counts channel frames times the fixed number of signal paths, before copying
// or scanning PCM. Rings make delay feedback O(frames), regardless of repeats.
const MAX_FRAME_OPERATIONS = 128_000_000;
const EFFECT_COST = { eq: 3, delay: 2, reverb: 7, envelope: 1 } as const;
const REVERB_TAPS = [0.17, 0.29, 0.43, 0.61, 0.79, 1] as const;
const REVERB_WEIGHTS = [0.28, 0.23, 0.18, 0.14, 0.1, 0.07] as const;

function finiteInRange(value: unknown, minimum: number, maximum: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be finite and in [${minimum}, ${maximum}]`);
  }
  return value;
}

function prepareEffect(value: unknown, frames: number, sampleRate: number): PreparedEffect {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Each limited effect must be an object");
  }
  const effect = value as Record<string, unknown>;
  const duration = frames / sampleRate;
  const startSec = finiteInRange(effect.start_sec, 0, duration, "start_sec");
  // A validated endpoint can differ from frames / rate by floating-point
  // roundoff after the scheduler rounds its frame count. Canonicalize only
  // that representation error at the same final frame.
  const rawEnd = effect.end_sec;
  const endValue = typeof rawEnd === "number" && Number.isFinite(rawEnd) && rawEnd > duration &&
    rawEnd - duration <= 2 * Number.EPSILON * Math.max(1, duration) &&
    Math.round(rawEnd * sampleRate) === frames ? duration : rawEnd;
  const endSec = finiteInRange(endValue, 0, duration, "end_sec");
  const start = Math.round(startSec * sampleRate);
  const end = Math.round(endSec * sampleRate);
  if (endSec <= startSec || end <= start || start < 0 || end > frames) {
    throw new RangeError("Effect range must contain at least one rounded frame within the clip");
  }
  switch (effect.kind) {
    case "eq":
      return { start, end, effect: { kind: "eq", start_sec: startSec, end_sec: endSec,
        low_db: finiteInRange(effect.low_db, -9, 9, "low_db"),
        mid_db: finiteInRange(effect.mid_db, -9, 9, "mid_db"),
        high_db: finiteInRange(effect.high_db, -9, 9, "high_db") } };
    case "delay":
      return { start, end, effect: { kind: "delay", start_sec: startSec, end_sec: endSec,
        delay_sec: finiteInRange(effect.delay_sec, 0.03, 0.75, "delay_sec"),
        feedback: finiteInRange(effect.feedback, 0, 0.45, "feedback"),
        wet: finiteInRange(effect.wet, 0, 0.35, "wet") } };
    case "reverb":
      return { start, end, effect: { kind: "reverb", start_sec: startSec, end_sec: endSec,
        room_sec: finiteInRange(effect.room_sec, 0.08, 0.8, "room_sec"),
        wet: finiteInRange(effect.wet, 0, 0.25, "wet") } };
    case "envelope":
      return { start, end, effect: { kind: "envelope", start_sec: startSec, end_sec: endSec,
        from_gain: finiteInRange(effect.from_gain, 0, 1.5, "from_gain"),
        to_gain: finiteInRange(effect.to_gain, 0, 1.5, "to_gain") } };
    default:
      throw new TypeError("Unknown limited effect kind");
  }
}

function writeSample(channel: Float32Array, frame: number, value: number): void {
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded)) throw new RangeError("Limited DSP output overflowed Float32 PCM");
  channel[frame] = rounded;
}

function equalize(channel: Float32Array, start: number, end: number, sampleRate: number,
  effect: Extract<LimitedEffect, { kind: "eq" }>): void {
  if (effect.low_db === 0 && effect.mid_db === 0 && effect.high_db === 0) return;
  const lowGain = 10 ** (effect.low_db / 20);
  const midGain = 10 ** (effect.mid_db / 20);
  const highGain = 10 ** (effect.high_db / 20);
  // Complementary one-pole crossovers reconstruct the dry signal at unity.
  // Filter state starts at this range; no samples from another edit are read.
  const lowDecay = Math.exp(-2 * Math.PI * 250 / sampleRate);
  const upperDecay = Math.exp(-2 * Math.PI * 2500 / sampleRate);
  let low = 0;
  let upper = 0;
  for (let frame = start; frame < end; frame++) {
    const dry = channel[frame];
    low = dry + lowDecay * (low - dry);
    upper = dry + upperDecay * (upper - dry);
    writeSample(channel, frame, lowGain * low + midGain * (upper - low) + highGain * (dry - upper));
  }
}

function delay(channel: Float32Array, start: number, end: number, sampleRate: number,
  effect: Extract<LimitedEffect, { kind: "delay" }>): void {
  if (effect.wet === 0) return;
  const delayFrames = Math.round(effect.delay_sec * sampleRate);
  // Double precision retains a finite feedback state even if an intermediate
  // state exceeds Float32; only the actual emitted PCM is range checked.
  const ring = new Float64Array(delayFrames);
  let cursor = 0;
  for (let frame = start; frame < end; frame++) {
    const dry = channel[frame];
    const echo = ring[cursor];
    ring[cursor] = dry + effect.feedback * echo;
    writeSample(channel, frame, (1 - effect.wet) * dry + effect.wet * echo);
    if (++cursor === delayFrames) cursor = 0;
  }
}

function reverb(channel: Float32Array, start: number, end: number, sampleRate: number,
  effect: Extract<LimitedEffect, { kind: "reverb" }>): void {
  if (effect.wet === 0) return;
  const tapFrames = REVERB_TAPS.map(fraction => Math.max(1, Math.round(effect.room_sec * sampleRate * fraction)));
  const ring = new Float32Array(tapFrames[tapFrames.length - 1] + 1);
  let cursor = 0;
  for (let frame = start; frame < end; frame++) {
    const dry = channel[frame];
    let reflection = 0;
    for (let tap = 0; tap < tapFrames.length; tap++) {
      let read = cursor - tapFrames[tap];
      if (read < 0) read += ring.length;
      reflection += ring[read] * REVERB_WEIGHTS[tap];
    }
    ring[cursor] = dry;
    writeSample(channel, frame, (1 - effect.wet) * dry + effect.wet * reflection);
    if (++cursor === ring.length) cursor = 0;
  }
}

function envelope(channel: Float32Array, start: number, end: number,
  effect: Extract<LimitedEffect, { kind: "envelope" }>): void {
  if (effect.from_gain === 1 && effect.to_gain === 1) return;
  const span = end - start - 1;
  for (let frame = start; frame < end; frame++) {
    // A one-frame window uses from_gain. For longer windows both stated gains
    // are exact at the first/last included sample, without an extra edge fade.
    const gain = span === 0 || frame === start ? effect.from_gain
      : frame === end - 1 ? effect.to_gain
      : effect.from_gain + (effect.to_gain - effect.from_gain) * (frame - start) / span;
    writeSample(channel, frame, channel[frame] * gain);
  }
}

/**
 * Process finite PCM in supplied effect order, with independent channel state.
 * Seconds address the full supplied clip and round to [start, end) frames.
 * Delay/reverb use conventional dry/wet mixing and tails stop at range end.
 * No normalization, clipping, resampling, or writes to caller-owned arrays.
 */
export function processLimitedEffects(channels: Float32Array[], sampleRate: number,
  effects: LimitedEffect[]): Float32Array[] {
  finiteInRange(sampleRate, 8000, 192000, "sampleRate");
  if (!Number.isInteger(sampleRate)) throw new RangeError("sampleRate must be an integer");
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 8) {
    throw new RangeError("PCM must contain 1..8 channels");
  }
  if (!(channels[0] instanceof Float32Array)) throw new TypeError("PCM channels must be Float32Array");
  const frames = channels[0].length;
  if (frames < 1 || frames > sampleRate * 60) throw new RangeError("PCM duration must be positive and at most 60 seconds");
  for (const channel of channels) {
    if (!(channel instanceof Float32Array)) throw new TypeError("PCM channels must be Float32Array");
    if (channel.length !== frames) throw new RangeError("PCM channel lengths differ");
  }
  if (!Array.isArray(effects) || effects.length > MAX_EFFECTS) throw new RangeError("At most 8 limited effects are allowed");
  const prepared = effects.map(effect => prepareEffect(effect, frames, sampleRate));
  const operations = prepared.reduce((sum, { effect, start, end }) =>
    sum + (end - start) * channels.length * EFFECT_COST[effect.kind], 0);
  if (operations > MAX_FRAME_OPERATIONS) throw new RangeError("Limited DSP frame operation budget exceeded");
  for (const channel of channels) {
    for (let frame = 0; frame < frames; frame++) {
      if (!Number.isFinite(channel[frame])) throw new RangeError("PCM samples must be finite");
    }
  }
  const output = channels.map(channel => channel.slice());
  for (const { effect, start, end } of prepared) {
    for (const channel of output) {
      switch (effect.kind) {
        case "eq": equalize(channel, start, end, sampleRate, effect); break;
        case "delay": delay(channel, start, end, sampleRate, effect); break;
        case "reverb": reverb(channel, start, end, sampleRate, effect); break;
        case "envelope": envelope(channel, start, end, effect); break;
      }
    }
  }
  return output;
}
