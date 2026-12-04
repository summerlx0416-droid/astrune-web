/* Windowing and note decoding adapted from Spotify Basic Pitch 0.4.0,
 * commit 9991303bba609a3b93089d13ec80d1d495083596, Apache-2.0.
 * See BasicPitch-LICENSE and BasicPitch-NOTICE in this directory.
 * The heap replaces repeated global argmax scans without changing their order.
 */
export const LIMITS = Object.freeze({seconds: 180, sampleRate: 192000, notes: 50000});
export function requireValue(value, code) { if (!value) throw new Error(code); }

export function validateInput(samples, sampleRate, durationSec) {
  requireValue(samples instanceof Float32Array && samples.length > 0, 'LOCAL_PCM_INVALID');
  requireValue(Number.isInteger(sampleRate) && sampleRate >= 8000 && sampleRate <= LIMITS.sampleRate, 'LOCAL_SAMPLE_RATE');
  requireValue(Number.isFinite(durationSec) && durationSec > 0 && durationSec <= LIMITS.seconds, 'LOCAL_DURATION_LIMIT');
  requireValue(samples.length <= sampleRate * LIMITS.seconds && Math.abs(samples.length / sampleRate - durationSec) <= 1 / sampleRate + 1e-9, 'LOCAL_PCM_LENGTH');
  for (let i = 0; i < samples.length; i++) requireValue(Number.isFinite(samples[i]) && Math.abs(samples[i]) <= 8, 'LOCAL_PCM_NONFINITE_OR_RANGE');
}

// A fixed 512-phase windowed-sinc filter uses 32 taps through 48 kHz and
// scales support to 128 taps at 192 kHz. This is not desktop resampy kaiser_best.
// Keep <=48 kHz bit-identical to v1; scale filter support above 48 kHz.
export function resampleMono(samples, rate) {
  if (rate === 22050) return samples;
  const size = Math.floor(samples.length * 22050 / rate);
  requireValue(size > 0, 'LOCAL_PCM_TOO_SHORT');
  const output = new Float32Array(size), taps = Math.max(32, Math.ceil(32 * rate / 48000 / 2) * 2), phases = 512;
  const half = taps / 2;
  const cutoff = Math.min(1, 22050 / rate) * .94;
  const table = new Float64Array(phases * taps);
  for (let phase = 0; phase < phases; phase++) {
    let total = 0;
    for (let tap = 0; tap < taps; tap++) {
      const distance = tap - (half - 1) - phase / phases;
      const x = Math.PI * cutoff * distance;
      const coefficient = cutoff * (Math.abs(x) < 1e-12 ? 1 : Math.sin(x) / x) * (.5 + .5 * Math.cos(Math.PI * distance / half));
      table[phase * taps + tap] = coefficient; total += coefficient;
    }
    for (let tap = 0; tap < taps; tap++) table[phase * taps + tap] /= total;
  }
  for (let i = 0; i < size; i++) {
    const position = i * rate / 22050, center = Math.floor(position);
    const offset = Math.min(phases - 1, Math.floor((position - center) * phases)) * taps;
    let value = 0;
    for (let tap = 0; tap < taps; tap++) {
      const index = center + tap - (half - 1);
      if (index >= 0 && index < samples.length) value += samples[index] * table[offset + tap];
    }
    output[i] = value;
  }
  return output;
}

function frameTime(frame) {
  // Physical input-window coordinates. Do not also apply upstream's magic offset.
  return (Math.floor(frame / 142) * 36164 + (frame % 142) * 256) / 22050;
}

export function decodeNotes(frames, onsets, frameCount, durationSec, minimumNoteFrames = 11) {
  requireValue(minimumNoteFrames === 6 || minimumNoteFrames === 11, 'LOCAL_PARAMETER_INVALID');
  requireValue(frames.length === frameCount * 88 && onsets.length === frames.length, 'LOCAL_TENSOR_SIZE');
  const remaining = new Float32Array(frames), inferred = new Float32Array(onsets);
  let onsetMax = 0, differenceMax = 0;
  const differences = new Float32Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    requireValue(Number.isFinite(frames[i]) && Number.isFinite(onsets[i]) && frames[i] >= 0 && frames[i] <= 1 && onsets[i] >= 0 && onsets[i] <= 1, 'LOCAL_TENSOR_NONFINITE_OR_RANGE');
    onsetMax = Math.max(onsetMax, onsets[i]);
    if (i >= 176) {
      differences[i] = Math.max(0, Math.min(frames[i] - frames[i - 88], frames[i] - frames[i - 176]));
      differenceMax = Math.max(differenceMax, differences[i]);
    }
  }
  if (differenceMax > 0) for (let i = 176; i < inferred.length; i++) inferred[i] = Math.max(inferred[i], differences[i] * onsetMax / differenceMax);
  const events = [];
  const clear = (frame, frequency) => {
    remaining[frame * 88 + frequency] = 0;
    if (frequency > 0) remaining[frame * 88 + frequency - 1] = 0;
    if (frequency < 87) remaining[frame * 88 + frequency + 1] = 0;
  };
  const add = (start, end, frequency) => {
    if (end - start <= minimumNoteFrames) return;
    let amplitude = 0;
    for (let i = start; i < end; i++) amplitude += frames[i * 88 + frequency];
    amplitude /= end - start;
    const startSec = frameTime(start), endSec = frameTime(end);
    requireValue(startSec >= 0 && endSec > startSec && endSec <= durationSec + 1e-9 && Number.isFinite(amplitude), 'LOCAL_EVENT_BOUNDS');
    events.push({pitch: frequency + 21, pitchCents: 0, startSec, durationSec: endSec - startSec, velocity: amplitude});
    requireValue(events.length <= LIMITS.notes, 'LOCAL_NOTE_LIMIT');
  };
  // Reverse row-major strict local maxima matches scipy.signal.argrelmax ordering.
  for (let time = frameCount - 2; time > 0; time--) for (let frequency = 87; frequency >= 0; frequency--) {
    const index = time * 88 + frequency;
    if (inferred[index] < .5 || inferred[index] <= inferred[index - 88] || inferred[index] <= inferred[index + 88]) continue;
    let end = time + 1, low = 0;
    while (end < frameCount - 1 && low < 11) {
      low = remaining[end * 88 + frequency] < .3 ? low + 1 : 0; end++;
    }
    end -= low;
    if (end - time <= minimumNoteFrames) continue;
    for (let frame = time; frame < end; frame++) clear(frame, frequency);
    add(time, end, frequency);
  }
  // Each cell only decreases. Stale heap entries can be skipped safely.
  const heap = [];
  for (let i = 0; i < remaining.length; i++) if (remaining[i] > .3) heap.push(i);
  // Store immutable priorities: clearing a cell must not invalidate heap order.
  const priority = new Float32Array(remaining);
  const higher = (a, b) => priority[a] > priority[b] || (priority[a] === priority[b] && a < b);
  const sift = start => {
    let parent = start;
    while (parent * 2 + 1 < heap.length) {
      let child = parent * 2 + 1;
      if (child + 1 < heap.length && higher(heap[child + 1], heap[child])) child++;
      if (higher(heap[parent], heap[child])) break;
      [heap[parent], heap[child]] = [heap[child], heap[parent]]; parent = child;
    }
  };
  for (let i = Math.floor(heap.length / 2) - 1; i >= 0; i--) sift(i);
  while (heap.length) {
    const index = heap[0], last = heap.pop();
    if (heap.length) {heap[0] = last; sift(0);}
    if (remaining[index] <= .3) continue;
    const middle = Math.floor(index / 88), frequency = index % 88;
    remaining[index] = 0;
    let i = middle + 1, low = 0;
    while (i < frameCount - 1 && low < 11) {low = remaining[i * 88 + frequency] < .3 ? low + 1 : 0; clear(i, frequency); i++;}
    const end = i - 1 - low;
    i = middle - 1; low = 0;
    while (i > 0 && low < 11) {low = remaining[i * 88 + frequency] < .3 ? low + 1 : 0; clear(i, frequency); i--;}
    const start = i + 1 + low;
    add(start, end, frequency);
  }
  return events.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch);
}
