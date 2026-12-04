/** Pure, deterministic fixed-PCM operations. No filtering, time stretch or limiting. */
export interface Pcm {
  sample_rate: 48000;
  channels: [Float32Array, Float32Array];
}

export interface PercussionInput {
  key: string;
  pcm: Pcm;
}

export interface PercussionEvent {
  sample_key: string;
  frame: number;
  gain: number;
}

/** Delay only these already-rendered percussion samples. Clear the exact entry
 * interval rather than blending the old attack back in; discard the window tail.
 * A nonzero cut can be audible and is deliberately not a click-free guarantee. */
export function delayPercussionWindow(pcm: Pcm, start_frame: number, end_frame: number, delay_frames: number): void {
  const frames = validatePcm(pcm, "percussion delay input", MAX_TARGET_FRAMES);
  integer(start_frame, "delay start_frame", 0, frames - 1);
  integer(end_frame, "delay end_frame", start_frame + 1, frames);
  integer(delay_frames, "delay_frames", 1, MAX_TARGET_FRAMES);
  const amount = Math.min(delay_frames, end_frame - start_frame);
  for (const channel of pcm.channels) {
    channel.copyWithin(start_frame + amount, start_frame, end_frame - amount);
    channel.fill(0, start_frame, start_frame + amount);
  }
}

export interface GatePulse {
  frame: number;
  gain: number;
}

export interface BassEnvelopeRecipe {
  base_gain: number;
  gate_floor: number;
  gate_pulses: GatePulse[];
  gate_attack_frames: number;
  gate_hold_frames: number;
  gate_release_frames: number;
  kick_frames: number[];
  duck_depth: number;
  duck_attack_frames: number;
  duck_hold_frames: number;
  duck_release_frames: number;
  parameter_sections?: {
    start_frame: number;
    end_frame: number;
    base_gain?: number;
    duck_depth?: number;
    fade_frames?: number;
  }[];
}

export interface PcmInspection {
  sample_peak: number;
  rms: number;
  nonzero_samples: number;
}

const SAMPLE_RATE = 48000;
const MAX_TARGET_FRAMES = 1440000;
const MAX_SAMPLE_FRAMES = SAMPLE_RATE;
const MAX_EVENTS = 2048;
const MAX_FRAME_OPERATIONS = 32000000;

function finiteNumber(value: number, name: string, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be finite and in [${minimum}, ${maximum}]`);
  }
  return value;
}

function integer(value: number, name: string, minimum: number, maximum: number): number {
  finiteNumber(value, name, minimum, maximum);
  if (!Number.isInteger(value)) throw new RangeError(`${name} must be an integer`);
  return value;
}

function key(value: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${name} must be a nonempty string`);
  return value;
}

function validatePcm(pcm: Pcm, name: string, maximumFrames: number): number {
  if (pcm === null || typeof pcm !== "object" || pcm.sample_rate !== SAMPLE_RATE) {
    throw new TypeError(`${name} must use 48000 Hz PCM`);
  }
  if (!Array.isArray(pcm.channels) || pcm.channels.length !== 2
    || !(pcm.channels[0] instanceof Float32Array) || !(pcm.channels[1] instanceof Float32Array)) {
    throw new TypeError(`${name}.channels must contain exactly two Float32Array channels`);
  }
  const frames = pcm.channels[0].length;
  integer(frames, `${name} frame count`, 1, maximumFrames);
  if (pcm.channels[1].length !== frames) throw new RangeError(`${name} channel lengths differ`);
  for (let channel = 0; channel < 2; channel += 1) {
    for (let frame = 0; frame < frames; frame += 1) {
      if (!Number.isFinite(pcm.channels[channel][frame])) {
        throw new RangeError(`${name}.channels[${channel}][${frame}] must be finite`);
      }
    }
  }
  return frames;
}

function outputPcm(frames: number): Pcm {
  return { sample_rate: SAMPLE_RATE, channels: [new Float32Array(frames), new Float32Array(frames)] };
}

function requireFiniteOutput(value: number, kind: "percussion" | "bass", channel: number, frame: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${kind} output channel ${channel}, frame ${frame} overflowed finite Float32 PCM`);
  }
  return value;
}

function addFrameOperations(total: number, additional: number, kind: "percussion" | "bass"): number {
  const next = total + additional;
  if (next > MAX_FRAME_OPERATIONS) {
    throw new RangeError(`${kind} exceeds the ${MAX_FRAME_OPERATIONS} frame operation budget`);
  }
  return next;
}

/**
 * Events add in ascending (frame, original submission index) order. Each add is
 * rounded once to Float32. A sample tail crossing target_frames is truncated;
 * no other sample is removed, normalized or clipped. Clipped event spans must
 * sum to at most 32000000 frames, checked before output allocation or rendering.
 */
export function renderPercussion(inputs: PercussionInput[], events: PercussionEvent[], target_frames: number): Pcm {
  integer(target_frames, "target_frames", 1, MAX_TARGET_FRAMES);
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 4) {
    throw new RangeError("inputs must contain 1 to 4 samples");
  }
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_EVENTS) {
    throw new RangeError(`events must contain 1 to ${MAX_EVENTS} events`);
  }
  const samples = new Map<string, Pcm>();
  inputs.forEach((input, index) => {
    if (input === null || typeof input !== "object") throw new TypeError(`inputs[${index}] must be an object`);
    const sampleKey = key(input.key, `inputs[${index}].key`);
    if (samples.has(sampleKey)) throw new RangeError(`inputs[${index}].key is duplicated`);
    validatePcm(input.pcm, `inputs[${index}].pcm`, MAX_SAMPLE_FRAMES);
    samples.set(sampleKey, input.pcm);
  });
  const ordered = events.map((event, index) => {
    if (event === null || typeof event !== "object") throw new TypeError(`events[${index}] must be an object`);
    const sampleKey = key(event.sample_key, `events[${index}].sample_key`);
    const sample = samples.get(sampleKey);
    if (!sample) throw new RangeError(`events[${index}] references an unknown sample`);
    const frame = integer(event.frame, `events[${index}].frame`, 0, target_frames - 1);
    const gain = finiteNumber(event.gain, `events[${index}].gain`, 0, 2);
    return { sample, frame, gain, index };
  }).sort((left, right) => left.frame - right.frame || left.index - right.index);

  let frameOperations = 0;
  for (const event of ordered) {
    frameOperations = addFrameOperations(
      frameOperations,
      Math.min(event.sample.channels[0].length, target_frames - event.frame),
      "percussion",
    );
  }
  const output = outputPcm(target_frames);
  for (const event of ordered) {
    const copyFrames = Math.min(event.sample.channels[0].length, target_frames - event.frame);
    for (let channel = 0; channel < 2; channel += 1) {
      const source = event.sample.channels[channel];
      const destination = output.channels[channel];
      for (let offset = 0; offset < copyFrames; offset += 1) {
        const frame = event.frame + offset;
        destination[frame] = requireFiniteOutput(
          Math.fround(destination[frame] + source[offset] * event.gain),
          "percussion", channel, frame,
        );
      }
    }
  }
  if (inspectValidatedPcm(output, target_frames).nonzero_samples === 0) {
    throw new RangeError("percussion output is entirely silent");
  }
  return output;
}

interface EnvelopeDurations {
  attack: number;
  hold: number;
  release: number;
  total: number;
}

function durations(attack: number, hold: number, release: number, name: string): EnvelopeDurations {
  integer(attack, `${name}_attack_frames`, 0, MAX_TARGET_FRAMES);
  integer(hold, `${name}_hold_frames`, 0, MAX_TARGET_FRAMES);
  integer(release, `${name}_release_frames`, 0, MAX_TARGET_FRAMES);
  const total = attack + hold + release;
  integer(total, `${name} total envelope frames`, 1, MAX_TARGET_FRAMES);
  if (hold + release === 0) {
    throw new RangeError(`${name} hold+release must be positive; attack-only envelopes are unsupported`);
  }
  return { attack, hold, release, total };
}

/**
 * The event origin has age 0. For nonzero attack A, ages [0,A) use
 * baseline+(peak-baseline)*age/A; age A reaches peak. Hold occupies
 * [A,A+H); nonzero release R occupies [A+H,A+H+R), interpolating from
 * peak at its first sample to baseline at age A+H+R. Outside: baseline.
 * A=0 reaches peak immediately, H=0 has no plateau, R=0 returns to the
 * baseline immediately at the end of attack/hold. Hold+release must be >0;
 * attack-only envelopes are rejected because their peak endpoint is unsampled.
 */
function envelopeAt(age: number, baseline: number, peak: number, timing: EnvelopeDurations): number {
  if (age < timing.attack) return baseline + (peak - baseline) * (age / timing.attack);
  if (age < timing.attack + timing.hold) return peak;
  if (age < timing.total) {
    return peak + (baseline - peak) * ((age - timing.attack - timing.hold) / timing.release);
  }
  return baseline;
}

/**
 * This creates a new PCM buffer and changes only sample gains, preserving frame
 * count, sample rate and timing. Gate overlaps take max with gate_floor; duck
 * overlaps take min with 1. Pulses below gate_floor therefore have no effect.
 * A naturally silent bass stem is accepted and remains silent. All clipped
 * gate/kick spans together must cover at most 32000000 frame operations,
 * checked before envelope/output allocation or rendering.
 */
export function renderBassEnvelope(source: Pcm, recipe: BassEnvelopeRecipe): Pcm {
  const frames = validatePcm(source, "source", MAX_TARGET_FRAMES);
  if (recipe === null || typeof recipe !== "object") throw new TypeError("recipe must be an object");
  const baseGain = finiteNumber(recipe.base_gain, "base_gain", 0, 2);
  const floor = finiteNumber(recipe.gate_floor, "gate_floor", 0, 1);
  const depth = finiteNumber(recipe.duck_depth, "duck_depth", 0, 1);
  const gateTiming = durations(recipe.gate_attack_frames, recipe.gate_hold_frames, recipe.gate_release_frames, "gate");
  const duckTiming = durations(recipe.duck_attack_frames, recipe.duck_hold_frames, recipe.duck_release_frames, "duck");
  if (!Array.isArray(recipe.gate_pulses) || recipe.gate_pulses.length > MAX_EVENTS) {
    throw new RangeError(`gate_pulses must contain 0 to ${MAX_EVENTS} pulses`);
  }
  if (!Array.isArray(recipe.kick_frames) || recipe.kick_frames.length > MAX_EVENTS) {
    throw new RangeError(`kick_frames must contain 0 to ${MAX_EVENTS} frames`);
  }
  const pulses = recipe.gate_pulses.map((pulse, index) => {
    if (pulse === null || typeof pulse !== "object") throw new TypeError(`gate_pulses[${index}] must be an object`);
    return {
      frame: integer(pulse.frame, `gate_pulses[${index}].frame`, 0, frames - 1),
      gain: finiteNumber(pulse.gain, `gate_pulses[${index}].gain`, 0, 1),
    };
  });
  const kicks = recipe.kick_frames.map((frame, index) => integer(frame, `kick_frames[${index}]`, 0, frames - 1));
  const rawSections = recipe.parameter_sections ?? [];
  if (!Array.isArray(rawSections) || rawSections.length > 10)
    throw new RangeError("parameter_sections must contain 0 to 10 edits");
  const sections = rawSections.map((section, index) => {
    if (section === null || typeof section !== "object") throw new TypeError(`parameter_sections[${index}] must be an object`);
    const start = integer(section.start_frame, `parameter_sections[${index}].start_frame`, 0, frames - 1);
    const end = integer(section.end_frame, `parameter_sections[${index}].end_frame`, start + 1, frames);
    if (section.base_gain === undefined && section.duck_depth === undefined)
      throw new RangeError("parameter_sections needs base_gain or duck_depth");
    const fade = integer(section.fade_frames ?? 0, "section.fade_frames", 0, Math.floor((end - start - 1) / 2));
    return { start, end, fade,
      base_gain: section.base_gain === undefined ? undefined : finiteNumber(section.base_gain, "section.base_gain", 0, 2),
      duck_depth: section.duck_depth === undefined ? undefined : finiteNumber(section.duck_depth, "section.duck_depth", 0, 1) };
  });
  const depths = [...new Set([depth, ...sections.flatMap((section) => section.duck_depth === undefined ? [] : [section.duck_depth])])];
  let frameOperations = 0;
  for (const pulse of pulses) {
    frameOperations = addFrameOperations(frameOperations, Math.min(gateTiming.total, frames - pulse.frame), "bass");
  }
  for (const kick of kicks) {
    frameOperations = addFrameOperations(frameOperations, Math.min(duckTiming.total, frames - kick) * depths.length, "bass");
  }
  for (const section of sections) frameOperations = addFrameOperations(frameOperations,
    (section.end - section.start) * (Number(section.base_gain !== undefined) + Number(section.duck_depth !== undefined)), "bass");
  const gate = new Float64Array(frames).fill(floor);
  const ducks = new Map(depths.map((value) => [value, new Float64Array(frames).fill(1)]));
  const gains = sections.some((section) => section.base_gain !== undefined) ? new Float64Array(frames).fill(baseGain) : undefined;
  const effectiveDuck = sections.some((section) => section.duck_depth !== undefined) ? new Float64Array(frames) : undefined;
  for (const pulse of pulses) {
    const end = Math.min(frames, pulse.frame + gateTiming.total);
    for (let frame = pulse.frame; frame < end; frame += 1) {
      gate[frame] = Math.max(gate[frame], envelopeAt(frame - pulse.frame, floor, pulse.gain, gateTiming));
    }
  }
  // Each distinct depth follows the original arithmetic. Reusing its exact
  // envelope preserves every outside-range Float32 sample during local edits.
  for (const [value, duck] of ducks) {
    for (const kick of kicks) {
      const end = Math.min(frames, kick + duckTiming.total);
      for (let frame = kick; frame < end; frame += 1) {
        duck[frame] = Math.min(duck[frame], envelopeAt(frame - kick, 1, 1 - value, duckTiming));
      }
    }
  }
  if (effectiveDuck) effectiveDuck.set(ducks.get(depth)!);
  for (const section of sections) {
    const blend = (profile: Float64Array, target: number | Float64Array) => {
      for (let frame = section.start; frame < section.end; frame++) {
        const alpha = section.fade === 0 ? 1 : Math.min(1, (frame - section.start) / section.fade,
          (section.end - 1 - frame) / section.fade);
        const next = typeof target === "number" ? target : target[frame];
        if (alpha === 1) profile[frame] = next;
        else if (alpha > 0) profile[frame] += (next - profile[frame]) * alpha;
      }
    };
    if (section.base_gain !== undefined) blend(gains!, section.base_gain);
    if (section.duck_depth !== undefined) blend(effectiveDuck!, ducks.get(section.duck_depth)!);
  }
  const output = outputPcm(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const duck = effectiveDuck ?? ducks.get(depth)!;
    const coefficient = (gains?.[frame] ?? baseGain) * gate[frame] * duck[frame];
    for (let channel = 0; channel < 2; channel += 1) {
      output.channels[channel][frame] = requireFiniteOutput(
        Math.fround(source.channels[channel][frame] * coefficient),
        "bass", channel, frame,
      );
    }
  }
  return output;
}

function inspectValidatedPcm(pcm: Pcm, frames: number): PcmInspection {
  let peak = 0;
  let squareSum = 0;
  let nonzero = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < 2; channel += 1) {
      const value = pcm.channels[channel][frame];
      peak = Math.max(peak, Math.abs(value));
      squareSum += value * value;
      if (value !== 0) nonzero += 1;
    }
  }
  return { sample_peak: peak, rms: Math.sqrt(squareSum / (frames * 2)), nonzero_samples: nonzero };
}

/** Sample-domain measures only; these are not LUFS, true peak or listening scores. */
export function inspectPcm(pcm: Pcm): PcmInspection {
  return inspectValidatedPcm(pcm, validatePcm(pcm, "pcm", MAX_TARGET_FRAMES));
}
