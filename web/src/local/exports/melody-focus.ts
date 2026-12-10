import type {PerformanceNote} from '../../../../src/score/types';
import type {ScoreCategory} from './category-core';

type Recording = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>;
const end = (note: PerformanceNote) => note.startSec + note.durationSec;
const pitch = (note: PerformanceNote) => note.pitch + note.pitchCents / 100;
const bounded = (n: number) => Math.max(-1, Math.min(1, n));

interface Candidate {
  note: PerformanceNote;
  measured: number;
  spatial: number;
  continuity: number;
  rivals: Candidate[];
}

function competing(a: PerformanceNote, b: PerformanceNote): boolean {
  const overlap = Math.min(end(a), end(b)) - Math.max(a.startSec, b.startSec);
  const shorter = Math.min(a.durationSec, b.durationSec);
  // A few milliseconds of release usually belong to a single legato line.
  return overlap > 0 && (Math.abs(a.startSec - b.startSec) < Math.min(.012, shorter * .15)
    || overlap >= Math.max(.025, shorter * .22, Math.min(.075, shorter * .36)));
}

/** Examine the closest continuation in both directions, regardless of absolute register. */
function contour(line: Candidate[], i: number, direction: -1 | 1) {
  const current = line[i].note;
  let fit = 0, spatial = 0, interval = 0, steps = Infinity;
  for (let step = 1; step <= 48; step++) {
    const other = line[i + step * direction];
    if (!other) break;
    const [earlier, later] = direction < 0 ? [other.note, current] : [current, other.note];
    const gap = later.startSec - end(earlier);
    if (later.startSec - earlier.startSec > (direction > 0 ? current.durationSec : 0) + 1.3) break;
    if (Math.abs(earlier.startSec - later.startSec) < .012 || competing(earlier, later)) continue;
    const affinity = Math.exp(-Math.abs(pitch(current) - pitch(other.note)) / 6 - Math.max(0, gap) / .55);
    if (affinity > fit) {
      fit = affinity; spatial = other.measured;
      interval = later.startSec - earlier.startSec;
      steps = Math.abs(pitch(current) - pitch(other.note));
    }
  }
  return {fit, spatial, interval, steps};
}

function dominates(lead: Candidate, other: Candidate): boolean {
  // A single coincident pitch has one stereo image, even if two instruments play it.
  if (Math.abs(pitch(lead.note) - pitch(other.note)) < .5) return false;
  if (lead.spatial > .30 && other.spatial < -.20 && lead.spatial - other.spatial >= .78) return true;
  if (other.spatial > lead.spatial + .2 || lead.continuity < .40) return false;
  const velocityLead = lead.note.velocity - other.note.velocity;
  const shortAccent = other.note.durationSec < Math.min(.16, lead.note.durationSec * .53);
  const similarLengths = lead.note.durationSec < 1.85 * other.note.durationSec &&
    other.note.durationSec < 1.85 * lead.note.durationSec;
  // With no contrasting stereo image, require independent timing/contour or a
  // large, sustained prominence difference. Equally plausible lines both survive.
  return velocityLead >= .18 && (shortAccent || lead.continuity - other.continuity >= .27)
    || similarLengths && velocityLead >= .32 && other.note.velocity <= lead.note.velocity * .55;
}

function restorePianoBass(line: Candidate[], leadIds: ReadonlySet<string>, kept: Set<string>, splitPitch: number) {
  let nextBassTime = -Infinity;
  const bass = line.filter(({note, rivals}) => {
    if (leadIds.has(note.id) || pitch(note) >= splitPitch || note.durationSec < .20 || note.velocity < .28) return false;
    return rivals.some(({note: lead}) => leadIds.has(lead.id) && pitch(lead) - pitch(note) >= 12
      && Math.abs(lead.startSec - note.startSec) <= .075 && note.velocity >= lead.velocity * .45
      && note.durationSec >= Math.min(.32, lead.durationSec * .55));
  });
  // The lowest sustained, articulated support under an identified lead can serve
  // the left hand. Do not restore arbitrary notes merely because they fall below the split.
  for (let i = 0; i < bass.length;) {
    const first = bass[i].note;
    let lowest = first;
    i++;
    while (i < bass.length && bass[i].note.startSec - first.startSec <= .075) {
      if (pitch(bass[i].note) < pitch(lowest)) lowest = bass[i].note;
      i++;
    }
    if (lowest.startSec < nextBassTime) continue;
    kept.add(lowest.id);
    nextBassTime = lowest.startSec + Math.max(.24, lowest.durationSec * .85);
  }
}

function focusVoice(line: Candidate[], category: ScoreCategory, splitPitch: number, kept: Set<string>) {
  line.sort((a, b) => a.note.startSec - b.note.startSec);
  let active: Candidate[] = [], hasCompetition = false;
  for (const item of line) {
    active = active.filter(other => end(other.note) > item.note.startSec);
    // Above normal playable polyphony, avoid both speculative deletion and a quadratic chord graph.
    if (active.length >= 32) { line.forEach(c => kept.add(c.note.id)); return; }
    for (const other of active) {
      if (!competing(item.note, other.note)) continue;
      item.rivals.push(other);
      other.rivals.push(item);
      hasCompetition = true;
    }
    active.push(item);
  }
  if (!hasCompetition) { line.forEach(c => kept.add(c.note.id)); return; }

  for (let i = 0; i < line.length; i++) {
    const item = line[i], before = contour(line, i, -1), after = contour(line, i, 1);
    item.continuity = (before.fit + after.fit) / (before.fit > 0 && after.fit > 0 ? 2 : 1);
    // Fill a single masked/weak observation only when both adjacent parts of the
    // contour independently agree. A directly observed conflicting pan takes precedence.
    const fit = Math.min(before.fit, after.fit);
    const samePulse = Math.min(before.interval, after.interval) > .75 * Math.max(before.interval, after.interval)
      && Math.max(before.steps, after.steps) <= 4;
    if (Math.abs(item.measured) < .16 && (fit >= .50 || fit >= .35 && samePulse)
      && before.spatial * after.spatial > .32) {
      item.spatial = .75 * Math.sign(before.spatial) * Math.min(Math.abs(before.spatial), Math.abs(after.spatial));
    }
  }
  const priority = (c: Candidate) => 2.3 * c.spatial + c.note.velocity + .42 * c.continuity;
  const ranked = [...line].sort((a, b) => priority(b) - priority(a));
  const leadIds = new Set<string>();
  for (const c of ranked) {
    if (!c.note.localSources?.length && c.rivals.some(r => leadIds.has(r.note.id) && dominates(r, c))) continue;
    leadIds.add(c.note.id);
    kept.add(c.note.id);
  }
  if (category === 'piano') restorePianoBass(line, leadIds, kept, splitPitch);
}

/** Derive a conservative subset of the source notes while preserving independently assigned voices. */
export function selectMelodyFocusIds(notes: readonly PerformanceNote[], category: ScoreCategory, splitPitch: number,
  evidence?: ReadonlyMap<string, number>): Set<string> {
  if (category === 'notes') return new Set(notes.map(note => note.id));
  const voices = new Map<string, Candidate[]>();
  for (const note of notes) {
    const value = evidence?.get(note.id);
    const measured = value !== undefined && Number.isFinite(value) ? bounded(value) : 0;
    let line = voices.get(note.voiceId);
    if (!line) { line = []; voices.set(note.voiceId, line); }
    line.push({note, measured, spatial: measured, continuity: 0, rivals: []});
  }
  const kept = new Set<string>();
  for (const line of voices.values()) focusVoice(line, category, splitPitch, kept);
  return kept;
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
interface Probe {note: PerformanceNote; first: number; length: number; time: number}

function probesFor(notes: readonly PerformanceNote[], rate: number, length: number, offset: number): Probe[] {
  const probes: Probe[] = [];
  for (const note of notes) {
    const first = Math.max(0, Math.ceil((note.startSec + offset) * rate));
    const limit = Math.min(length, Math.floor((end(note) + offset) * rate));
    const available = limit - first;
    if (available <= 0) continue;
    const frequency = hz(pitch(note));
    const inset = Math.floor(Math.min(.006 * rate, available * .06));
    const count = Math.floor(Math.min(available - 2 * inset, rate * Math.min(.14, Math.max(.040, 22 / frequency))));
    if (count < 16 || count * frequency / rate < 3.5) continue;
    const early = first + inset, late = limit - inset - count;
    const starts = late - early >= count * .55 ? [early, late] : [Math.floor((early + late) / 2)];
    for (const start of starts) probes.push({note, first: start, length: count, time: (start + count / 2) / rate - offset});
  }
  return probes.sort((a, b) => a.time - b.time);
}

interface Frame {
  l: Float64Array; r: Float64Array; count: number; rate: number; energy: number;
  difference: number; weightSum: number;
}

/** Reuse the same two short buffers. An integrate-and-dump decimator keeps the
 * target partials well below Nyquist and the projection cost bounded at high sample rates. */
function readFrame(frame: Frame, left: Float32Array, right: Float32Array, rate: number, probe: Probe) {
  const stride = Math.max(1, Math.floor(rate / Math.max(16000, 10 * hz(pitch(probe.note)))));
  const count = Math.floor(probe.length / stride);
  const step = 2 * Math.PI / (count - 1), cosStep = Math.cos(step), sinStep = Math.sin(step);
  let cos = 1, sin = 0, energy = 0, difference = 0, weightSum = 0, index = probe.first;
  for (let i = 0; i < count; i++) {
    let l = 0, r = 0;
    for (let j = 0; j < stride; j++, index++) { l += left[index]; r += right[index]; }
    l /= stride;
    r /= stride;
    const weight = .5 - .5 * cos; // Hann window
    frame.l[i] = l * weight;
    frame.r[i] = r * weight;
    energy += (l * l + r * r) * weight;
    difference += (l - r) ** 2 * weight;
    weightSum += weight;
    const nextCos = cos * cosStep - sin * sinStep;
    sin = sin * cosStep + cos * sinStep;
    cos = nextCos;
  }
  frame.count = count;
  frame.rate = rate / stride;
  frame.energy = energy / weightSum;
  frame.difference = difference / weightSum;
  frame.weightSum = weightSum;
}

/** Goertzel projection at one actual frequency. Comparing the complex L-R
 * projection also distinguishes an in-phase centre from out-of-phase stereo. */
function bandAt(frame: Frame, frequency: number) {
  const coefficient = 2 * Math.cos(2 * Math.PI * frequency / frame.rate);
  let l1 = 0, l2 = 0, r1 = 0, r2 = 0;
  for (let i = 0; i < frame.count; i++) {
    const l = frame.l[i] + coefficient * l1 - l2;
    const r = frame.r[i] + coefficient * r1 - r2;
    l2 = l1; l1 = l; r2 = r1; r1 = r;
  }
  const power = (a: number, b: number) => Math.max(0, a * a + b * b - coefficient * a * b);
  const both = power(l1, l2) + power(r1, r2);
  const spatial = bounded(1 - 2.3 * Math.sqrt(power(l1 - r1, l2 - r2) / (both || 1)));
  const share = 2 * both / (frame.weightSum ** 2 * frame.energy);
  return {spatial, share};
}

const midiFrequencies = Array.from({length: 130}, (_, i) => hz(i - 1));
const pitchBin = (note: PerformanceNote) => Math.round(pitch(note)) + 1;
interface PitchTimes {starts: number[]; ends: number[]}

function through(points: number[], time: number): number {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (points[mid] <= time) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function overlapping(times: PitchTimes, start: number, stop: number): number {
  return through(times.starts, stop - 1e-9) - through(times.ends, start);
}

function observe(frame: Frame, note: PerformanceNote, active: ReadonlyMap<number, number>) {
  const own = pitchBin(note), fundamental = hz(pitch(note));
  if ((active.get(own) ?? 0) > 1 || frame.energy < 1e-10) return;
  const bandwidth = 1.35 * frame.rate / frame.count;
  let weighted = 0, total = 0, strongest = 0;
  for (let partial = 1; partial <= 3; partial++) {
    const frequency = fundamental * partial;
    if (frequency > frame.rate * .43) break;
    let masked = false, lower = 0;
    for (const [bin] of active) {
      if (bin === own) continue;
      const other = midiFrequencies[bin], harmonic = Math.round(frequency / other);
      if (harmonic < 1 || harmonic > 6 || Math.abs(frequency - harmonic * other) > bandwidth) continue;
      // An unresolved adjacent pitch or an upper note on this partial cannot
      // supply independent evidence. For a lower note's overtone, check its pan below.
      if (partial === 1 && harmonic > 1 && !lower) lower = other;
      else { masked = true; break; }
    }
    if (masked) continue;
    const band = bandAt(frame, frequency);
    if (band.share < .008) continue;
    if (lower) {
      const masking = bandAt(frame, lower);
      if (masking.share < .02 || Math.abs(band.spatial - masking.spatial) < .65) continue;
    }
    const weight = band.share / partial;
    weighted += weight * band.spatial;
    total += weight;
    strongest = Math.max(strongest, band.share);
  }
  if (total) return {value: weighted / total * Math.min(1, strongest / .045), weight: total * frame.energy};
}

/** Complex demodulation with an absolute phase reference. A genuine new attack
 * can reset phase or change the envelope even if the nominal pitch is identical. */
function centrePartial(left: Float32Array, right: Float32Array, rate: number, time: number,
  frequency: number, span: number) {
  const count = Math.round(span * rate), first = Math.round(time * rate) - Math.floor(count / 2);
  if (first < 0 || first + count > Math.min(left.length, right.length)) return;
  const step = 2 * Math.PI * frequency / rate, cr = Math.cos(step), sr = Math.sin(step);
  const windowStep = 2 * Math.PI / (count - 1), cw = Math.cos(windowStep), sw = Math.sin(windowStep);
  let c = Math.cos(first * step), s = Math.sin(first * step), wCos = 1, wSin = 0, x = 0, y = 0;
  for (let i = 0; i < count; i++) {
    const sample = (left[first + i] + right[first + i]) * (.5 - .5 * wCos);
    x += sample * c; y += sample * s;
    const nextC = c * cr - s * sr, nextW = wCos * cw - wSin * sw;
    s = s * cr + c * sr; c = nextC;
    wSin = wSin * cw + wCos * sw; wCos = nextW;
  }
  return {x, y, amplitude: Math.hypot(x, y) / count};
}

function uninterruptedAt(left: Float32Array, right: Float32Array, rate: number, time: number,
  fundamental: number, otherFrequencies: number[]): boolean {
  const span = Math.min(.052, Math.max(.028, 9 / fundamental));
  if (fundamental * span < 5) return false;
  let mainAmplitude = 0;
  for (let h = 1; h <= 3; h++) {
    const f = fundamental * h;
    if (f >= rate * .43) break;
    const overlapsOther = otherFrequencies.some(other => {
      const partial = Math.round(f / other);
      return partial >= 1 && partial <= 5 && Math.abs(f - partial * other) < 1.85 / span;
    });
    if (overlapsOther) { if (h === 1) return false; continue; }
    const samples = [];
    for (let k = -4; k <= 4; k++) {
      const sample = centrePartial(left, right, rate, time + k * .013, f, span);
      if (!sample) return false;
      samples.push(sample);
    }
    const ref = samples[0], amplitudes = samples.map(s => s.amplitude), peak = Math.max(...amplitudes);
    if (h === 1) {
      if (peak < .004) return false;
      mainAmplitude = peak;
    } else if (peak < mainAmplitude * .075) continue;
    // Require a smooth voiced signal over the full onset uncertainty interval.
    // A dip, a transient in a clean overtone, or a phase reset all preserve the repeat.
    if (Math.min(...amplitudes) < peak * (h === 1 ? .87 : .70)) return false;
    const coherence = h === 1 ? .975 : .90;
    if (samples.some(s => ref.x * s.x + ref.y * s.y < coherence * Math.hypot(ref.x, ref.y) * Math.hypot(s.x, s.y))) return false;
  }
  return mainAmplitude > 0;
}

async function findContinuations(starts: PerformanceNote[], left: Float32Array, right: Float32Array, rate: number,
  offset: number, spatial: ReadonlyMap<string, number>, byPitch: ReadonlyMap<number, PitchTimes>,
  signal: AbortSignal): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (starts.some(n => n.voiceId !== 'unclassified' || n.localSources?.length)) return result;
  const last = new Map<number, PerformanceNote>();
  let lastYield = performance.now();
  for (let i = 0; i < starts.length; i++) {
    if (performance.now() - lastYield >= 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      lastYield = performance.now();
    }
    const next = starts[i], previous = last.get(pitch(next));
    last.set(pitch(next), next);
    if (!previous || Math.min(next.durationSec, previous.durationSec) < .095
      || Math.abs(next.startSec - end(previous)) > .042 || next.startSec <= previous.startSec
      || (spatial.get(next.id) ?? 0) < .56 || (spatial.get(previous.id) ?? 0) < .56) continue;
    // Only investigate a possible model split at another pitch's attack.
    // A pure line, however fast it repeats, never enters the audio test.
    const own = pitchBin(next), time = next.startSec, others: number[] = [];
    if (overlapping(byPitch.get(own)!, time - .08, time + .08) > 2) continue;
    let otherAttack = false;
    for (const [bin, times] of byPitch) {
      if (bin === own || !overlapping(times, time - .08, time + .08)) continue;
      others.push(midiFrequencies[bin]);
      otherAttack ||= through(times.starts, time + .045) > through(times.starts, time - .045);
    }
    if (otherAttack && uninterruptedAt(left, right, rate, offset + time, hz(pitch(next)), others)) {
      result.set(next.id, previous.id);
    }
  }
  return result;
}

/** Merge verified continuation IDs into the first attack in a derived copy.
 * Preserve onset, total sounding extent and raw lineage, including unsorted inputs. */
export function joinMelodyContinuations(notes: readonly PerformanceNote[], continuations?: ReadonlyMap<string, string>): PerformanceNote[] {
  if (!continuations?.size || notes.some(n => n.voiceId !== 'unclassified' || n.localSources?.length)) return [...notes];
  const original = new Map(notes.map(n => [n.id, n])), roots = new Map<string, string>(), joined = new Map<string, PerformanceNote>();
  for (const next of [...notes].sort((a, b) => a.startSec - b.startSec)) {
    const previous = original.get(continuations.get(next.id) ?? '');
    if (!previous || pitch(previous) !== pitch(next) || next.startSec <= previous.startSec
      || Math.abs(next.startSec - end(previous)) > .042) continue;
    const root = roots.get(previous.id) ?? previous.id;
    const first = joined.get(root) ?? previous;
    const sources = [...new Set([...(first.sourceNoteIds.length ? first.sourceNoteIds : [first.id]),
      ...(next.sourceNoteIds.length ? next.sourceNoteIds : [next.id])])];
    if (sources.length > 32) continue;
    joined.set(root, {...first, durationSec: Math.max(end(first), end(next)) - first.startSec, sourceNoteIds: sources});
    roots.set(next.id, root);
  }
  return notes.filter(n => !roots.has(n.id)).map(n => joined.get(n.id) ?? n);
}

/**
 * Measure note-local stereo evidence in the original two-channel recording.
 * Audio time equals offsetSec + note.startSec. Missing entries denote insufficient
 * evidence, including mono/dual-mono, unresolved unisons and out-of-range notes.
 * For an unchanged automatic transcription only, an optional fresh map receives
 * confirmed continuation note ID -> previous note ID after measurement completes.
 */
export async function measureMelodyEvidence(buffer: Recording, notes: readonly PerformanceNote[], offsetSec: number,
  signal: AbortSignal, continuations?: Map<string, string>): Promise<Map<string, number>> {
  signal.throwIfAborted();
  const result = new Map<string, number>();
  if (buffer.numberOfChannels !== 2 || !notes.length || !Number.isFinite(offsetSec) || !(buffer.sampleRate > 0)) return result;
  const rate = buffer.sampleRate, left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  if (left === right) return result;
  const probes = probesFor(notes, rate, Math.min(buffer.length, left.length, right.length), offsetSec);
  const starts = [...notes].sort((a, b) => a.startSec - b.startSec), ends = [...notes].sort((a, b) => end(a) - end(b));
  const active = new Map<number, number>(), sums = new Map<string, {value: number; weight: number}>();
  const byPitch = new Map<number, PitchTimes>();
  for (const n of starts) {
    const bin = pitchBin(n), times = byPitch.get(bin) ?? {starts: [], ends: []};
    times.starts.push(n.startSec);
    byPitch.set(bin, times);
  }
  for (const n of ends) byPitch.get(pitchBin(n))!.ends.push(end(n));
  const maxFrame = Math.ceil(rate * .14);
  const frame: Frame = {l: new Float64Array(maxFrame), r: new Float64Array(maxFrame), count: 0,
    rate, energy: 0, difference: 0, weightSum: 0};
  let started = 0, finished = 0, stereo = false, lastYield = performance.now();
  for (const probe of probes) {
    if (performance.now() - lastYield >= 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      lastYield = performance.now();
    }
    while (started < starts.length && starts[started].startSec <= probe.time) {
      const bin = pitchBin(starts[started++]);
      active.set(bin, (active.get(bin) ?? 0) + 1);
    }
    while (finished < ends.length && end(ends[finished]) <= probe.time) {
      const bin = pitchBin(ends[finished++]), remaining = (active.get(bin) ?? 1) - 1;
      if (remaining) active.set(bin, remaining);
      else active.delete(bin);
    }
    const from = probe.first / rate - offsetSec, to = from + probe.length / rate;
    if (overlapping(byPitch.get(pitchBin(probe.note))!, from, to) > 1) continue;
    readFrame(frame, left, right, rate, probe);
    stereo ||= frame.energy > 1e-10 && frame.difference > .0004 * frame.energy;
    const observed = observe(frame, probe.note, active);
    if (!observed) continue;
    const sum = sums.get(probe.note.id) ?? {value: 0, weight: 0};
    sum.value += observed.value * observed.weight;
    sum.weight += observed.weight;
    sums.set(probe.note.id, sum);
  }
  if (stereo) for (const [id, sum] of sums) result.set(id, bounded(sum.value / sum.weight));
  if (continuations && result.size) {
    const confirmed = await findContinuations(starts, left, right, rate, offsetSec, result, byPitch, signal);
    for (const [id, previous] of confirmed) continuations.set(id, previous);
  }
  return result;
}
