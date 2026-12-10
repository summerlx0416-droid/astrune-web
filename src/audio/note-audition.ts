import {parseNoteDocument} from '../score/notes';
import type {PedalEvent} from '../score/types';

export const NOTE_AUDITION_SAMPLE_RATE = 48000 as const;
export const NOTE_AUDITION_TIMBRE = 'shengxu-fixed-harmonic-reference/1' as const;
const MAX_SECONDS = 600;
const MAX_NOTE_FRAMES = 72_000_000;
const QUANTUM = 16384;
const ATTACK_FRAMES = 240;
const RELEASE_FRAMES = 1440;
// The largest Float32 below 0.8. Rounding the decimal 0.8 itself exceeds 0.8.
const SOFT_LIMIT = 0.7999999523162842;
const TAU = 2 * Math.PI;
const frameAt = (seconds: number): number => Math.round(seconds * NOTE_AUDITION_SAMPLE_RATE);

export class NoteAuditionError extends Error {
  constructor(public readonly code: string, message: string, public readonly details?: Readonly<Record<string, unknown>>) {
    super(message); this.name = 'NoteAuditionError';
  }
}
export interface NoteAuditionOptions { startSec: number; endSec: number; signal?: AbortSignal }
export interface NoteAuditionResult {
  pcm: {sampleRate: 48000; channels: 2; frames: number; interleaved: Float32Array};
  range: {requestedStartSec: number; requestedEndSec: number; startFrame: number; endFrame: number; startSec: number; endSec: number; frameRounding: 'Math.round(seconds*48000)'};
  timbre: {version: typeof NOTE_AUDITION_TIMBRE; stereo: 'dual-mono'; midiProgramIsInstrument: false; attackFrames: number; releaseFrames: number; softLimit: number; excludedHarmonics: 'frequency>=24000Hz'};
  pedal: {policy: 'voice-CC64-inclusive-rounded-key-end/1'; halfPedal: false; repedalAfterKeyRelease: false; sameTimeDifferentValues: 'rejected'; withinFrameOrder: 'chronological-last'; mergedSameValueEvents: number; roundedEventPoints: number; sustainedScheduledNotes: number; documentClippedScheduledTails: number};
  workload: {noteFrames: number; renderedNoteFrames: number; maxNoteFrames: number; documentNotes: number; scheduledNotes: number; outputFrames: number; yieldEveryNoteFrames: number; yields: {preflight: number; render: number; output: number}};
  peakAbs: number; nonZeroSamples: number; silent: boolean; finite: true;
}
interface Point {frame: number; value: number}
interface Timeline {points: Point[]; releases: number[]}
interface PlannedNote {start: number; release: number; from: number; to: number; frequency: number; velocity: number; harmonics: number[]}
function upperBound(values: readonly number[], target: number): number {
  let lo = 0, hi = values.length;
  while (lo < hi) {const mid = Math.floor((lo + hi) / 2); if (values[mid] <= target) lo = mid + 1; else hi = mid;}
  return lo;
}

/** Pure reference audio: performance seconds only; no device, source audio or persistence. */
export async function renderNoteAudition(input: unknown, options: NoteAuditionOptions): Promise<NoteAuditionResult> {
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => !['startSec', 'endSec', 'signal'].includes(key))) {
    throw new NoteAuditionError('INVALID_AUDITION_OPTIONS', 'Expected startSec/endSec and optional AbortSignal');
  }
  const {startSec, endSec, signal} = options;
  if (signal !== undefined && (!signal || typeof signal !== 'object' || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new NoteAuditionError('INVALID_AUDITION_OPTIONS', 'signal must be an AbortSignal');
  }
  const checkCancelled = (): void => {if (signal?.aborted) throw new NoteAuditionError('CANCELLED', 'Note audition cancelled; no partial result');};
  checkCancelled();
  const document = parseNoteDocument(input);
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec < startSec || endSec > document.durationSec || endSec - startSec > MAX_SECONDS) {
    throw new NoteAuditionError('INVALID_AUDITION_RANGE', 'Expected 0 <= startSec <= endSec <= document duration, at most 600 seconds');
  }
  const startFrame = frameAt(startSec), endFrame = frameAt(endSec), documentEnd = frameAt(document.durationSec), frames = endFrame - startFrame;
  if (frames > MAX_SECONDS * NOTE_AUDITION_SAMPLE_RATE) throw new NoteAuditionError('INVALID_AUDITION_RANGE', 'Aligned range exceeds 600 seconds');
  const yields = {preflight: 0, render: 0, output: 0};
  const yieldTurn = async (phase: keyof typeof yields): Promise<void> => {
    checkCancelled(); await new Promise<void>(resolve => setTimeout(resolve, 0)); yields[phase]++; checkCancelled();
  };

  // Resolve full-document pedal state before clipping a requested window. Exact
  // same-time conflicts are rejected even when outside the requested window.
  const grouped = new Map<string, PedalEvent[]>();
  for (let i = 0; i < document.pedal.length; i++) {
    const event = document.pedal[i];
    // CC67 is retained performance data, not sustain. This reference timbre
    // deliberately does not emulate soft-pedal mechanics or instrument colour.
    if ((event.controller ?? 64) === 64) {
      const group = grouped.get(event.voiceId) ?? [];
      group.push(event); grouped.set(event.voiceId, group);
    }
    if ((i + 1) % 512 === 0) await yieldTurn('preflight');
  }
  const timelines = new Map<string, Timeline>(); let mergedSameValueEvents = 0, roundedEventPoints = 0, inspectedEvents = 0;
  for (const [voice, sourceEvents] of grouped) {
    const events = sourceEvents.slice().sort((a, b) => a.timeSec - b.timeSec), points: Point[] = [];
    let previous: PedalEvent | undefined;
    for (const event of events) {
      if (previous && previous.timeSec === event.timeSec) {
        if (previous.value !== event.value) throw new NoteAuditionError('AMBIGUOUS_PEDAL', 'Different CC64 values at the same voice/time', {voiceId: voice, timeSec: event.timeSec, values: [previous.value, event.value]});
        mergedSameValueEvents++;
      } else {
        const frame = frameAt(event.timeSec), last = points.at(-1);
        // Distinct seconds within one output frame retain chronological order;
        // neither source-array order nor event ID selects the pedal value.
        if (last?.frame === frame) last.value = event.value; else points.push({frame, value: event.value});
        previous = event;
      }
      if (++inspectedEvents % 512 === 0) await yieldTurn('preflight');
    }
    roundedEventPoints += points.length;
    timelines.set(voice, {points, releases: points.filter(point => point.value < 64).map(point => point.frame)});
  }
  const plan: PlannedNote[] = []; let noteFrames = 0, sustainedScheduledNotes = 0, documentClippedScheduledTails = 0;
  for (let i = 0; i < document.notes.length; i++) {
    const note = document.notes[i], start = frameAt(note.startSec), keyEnd = Math.min(documentEnd, frameAt(note.startSec + note.durationSec));
    let release = keyEnd;
    const timeline = timelines.get(note.voiceId);
    if (timeline) {
      let lo = 0, hi = timeline.points.length;
      while (lo < hi) {const mid = Math.floor((lo + hi) / 2); if (timeline.points[mid].frame <= keyEnd) lo = mid + 1; else hi = mid;}
      if (lo > 0 && timeline.points[lo - 1].value >= 64) release = timeline.releases[upperBound(timeline.releases, keyEnd)] ?? documentEnd;
    }
    const from = Math.max(startFrame, start), to = Math.min(endFrame, documentEnd, release + RELEASE_FRAMES);
    if (to > from) {
      noteFrames += to - from;
      if (noteFrames > MAX_NOTE_FRAMES) throw new NoteAuditionError('NOTE_FRAME_BUDGET_EXCEEDED', 'Requested note/tail workload exceeds 24 million note-frames before PCM allocation', {noteFrames, maxNoteFrames: MAX_NOTE_FRAMES, phase: 'preflight'});
      const frequency = 440 * 2 ** ((note.pitch - 69 + note.pitchCents / 100) / 12);
      const harmonics = [1, 2, 3].filter(harmonic => frequency * harmonic < NOTE_AUDITION_SAMPLE_RATE / 2);
      plan.push({start, release, from, to, frequency, velocity: note.velocity, harmonics});
      if (release > keyEnd) sustainedScheduledNotes++;
      if (release + RELEASE_FRAMES > documentEnd) documentClippedScheduledTails++;
    }
    if ((i + 1) % 512 === 0) await yieldTurn('preflight');
  }
  // Stable numerical mixing order, without depending on note IDs or input order.
  plan.sort((a, b) => a.start - b.start || a.release - b.release || a.frequency - b.frequency || a.velocity - b.velocity);
  checkCancelled();
  const pcm = new Float32Array(frames * 2);
  let untilYield = QUANTUM, renderedNoteFrames = 0;
  for (const note of plan) {
    let frame = note.from;
    while (frame < note.to) {
      checkCancelled(); const blockEnd = Math.min(note.to, frame + untilYield), count = blockEnd - frame;
      for (; frame < blockEnd; frame++) {
        const age = frame - note.start, attack = Math.min(1, age / ATTACK_FRAMES), release = frame < note.release ? 1 : Math.max(0, 1 - (frame - note.release) / RELEASE_FRAMES);
        const phase = TAU * note.frequency * age / NOTE_AUDITION_SAMPLE_RATE;
        let wave = 0;
        for (const harmonic of note.harmonics) wave += (harmonic === 1 ? 1 : harmonic === 2 ? 0.22 : 0.08) * Math.sin(phase * harmonic);
        const index = (frame - startFrame) * 2;
        pcm[index] += wave * attack * release * note.velocity * (0.18 / 1.3);
        pcm[index + 1] = pcm[index];
      }
      untilYield -= count; renderedNoteFrames += count;
      if (untilYield === 0) {await yieldTurn('render'); untilYield = QUANTUM;}
    }
  }
  let peakAbs = 0, nonZeroSamples = 0;
  // Silence and final soft limiting are also cancellable in bounded blocks.
  for (let from = 0; from < frames; from += QUANTUM) {
    checkCancelled(); const end = Math.min(frames, from + QUANTUM);
    for (let frame = from; frame < end; frame++) {
      const index = frame * 2, value = SOFT_LIMIT * Math.tanh(pcm[index] / SOFT_LIMIT);
      if (!Number.isFinite(value)) throw new NoteAuditionError('NON_FINITE_PCM', 'Reference synthesis produced a non-finite sample');
      pcm[index] = value; pcm[index + 1] = pcm[index];
      const actual = Math.abs(pcm[index]); peakAbs = Math.max(peakAbs, actual); if (actual !== 0) nonZeroSamples += 2;
    }
    await yieldTurn('output');
  }
  checkCancelled();
  return {
    pcm: {sampleRate: NOTE_AUDITION_SAMPLE_RATE, channels: 2, frames, interleaved: pcm},
    range: {requestedStartSec: startSec, requestedEndSec: endSec, startFrame, endFrame, startSec: startFrame / NOTE_AUDITION_SAMPLE_RATE, endSec: endFrame / NOTE_AUDITION_SAMPLE_RATE, frameRounding: 'Math.round(seconds*48000)'},
    timbre: {version: NOTE_AUDITION_TIMBRE, stereo: 'dual-mono', midiProgramIsInstrument: false, attackFrames: ATTACK_FRAMES, releaseFrames: RELEASE_FRAMES, softLimit: SOFT_LIMIT, excludedHarmonics: 'frequency>=24000Hz'},
    pedal: {policy: 'voice-CC64-inclusive-rounded-key-end/1', halfPedal: false, repedalAfterKeyRelease: false, sameTimeDifferentValues: 'rejected', withinFrameOrder: 'chronological-last', mergedSameValueEvents, roundedEventPoints, sustainedScheduledNotes, documentClippedScheduledTails},
    workload: {noteFrames, renderedNoteFrames, maxNoteFrames: MAX_NOTE_FRAMES, documentNotes: document.notes.length, scheduledNotes: plan.length, outputFrames: frames, yieldEveryNoteFrames: QUANTUM, yields},
    peakAbs, nonZeroSamples, silent: nonZeroSamples === 0, finite: true,
  };
}
