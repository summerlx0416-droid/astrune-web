import {parseNoteDocument} from '../score/notes';
import {NOTE_AUDITION_SAMPLE_RATE, NoteAuditionError, renderNoteAudition,
  type NoteAuditionOptions, type NoteAuditionResult} from './note-audition';

/** A separate resource policy. Its cumulative workload is not a v1 manifest. */
export const BOUNDED_NOTE_AUDITION_POLICY = 'shengxu-bounded-note-reference/1' as const;
export const BOUNDED_NOTE_AUDITION_LIMITS = Object.freeze({
  seconds: 180, windowFrames: 30 * NOTE_AUDITION_SAMPLE_RATE, windows: 6,
  noteFramesPerWindow: 24_000_000, totalNoteFrames: 144_000_000,
});
export interface BoundedNoteAuditionResult {
  policy: typeof BOUNDED_NOTE_AUDITION_POLICY;
  pcm: NoteAuditionResult['pcm'];
  range: NoteAuditionResult['range'];
  timbre: NoteAuditionResult['timbre'];
  windows: Omit<NoteAuditionResult, 'pcm'>[];
  workload: {
    totalNoteFrames: number; totalRenderedNoteFrames: number;
    scheduledNoteOccurrences: number; documentNotes: number; outputFrames: number;
    limits: typeof BOUNDED_NOTE_AUDITION_LIMITS;
  };
  peakAbs: number; nonZeroSamples: number; silent: boolean; finite: true;
}

/**
 * Disjoint output windows retain the complete performance document. In
 * particular, pedal state and oscillator age must not restart at each cut.
 * Only a complete private result is returned; no persistence or publication.
 * Durable requests/manifests need their own versioned integration first.
 */
export async function renderBoundedNoteAudition(input: unknown, options: NoteAuditionOptions): Promise<BoundedNoteAuditionResult> {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !['startSec', 'endSec', 'signal'].includes(key))) {
    throw new NoteAuditionError('INVALID_AUDITION_OPTIONS', 'Expected startSec/endSec and optional AbortSignal');
  }
  const {startSec, endSec, signal} = options;
  if (signal !== undefined && (!signal || typeof signal !== 'object' || typeof signal.aborted !== 'boolean' ||
      typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new NoteAuditionError('INVALID_AUDITION_OPTIONS', 'signal must be an AbortSignal');
  }
  const cancelled = (): void => {
    if (signal?.aborted) throw new NoteAuditionError('CANCELLED', 'Bounded reference cancelled; no partial result');
  };
  cancelled();
  // Own the input before the first yield, even if the caller edits its document.
  const document = structuredClone(parseNoteDocument(input));
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec < startSec ||
      endSec > document.durationSec || endSec - startSec > BOUNDED_NOTE_AUDITION_LIMITS.seconds) {
    throw new NoteAuditionError('INVALID_AUDITION_RANGE', 'Expected a document range of at most 180 seconds');
  }
  const startFrame = Math.round(startSec * NOTE_AUDITION_SAMPLE_RATE);
  const endFrame = Math.round(endSec * NOTE_AUDITION_SAMPLE_RATE), frames = endFrame - startFrame;
  const count = Math.max(1, Math.ceil(frames / BOUNDED_NOTE_AUDITION_LIMITS.windowFrames));
  if (frames > BOUNDED_NOTE_AUDITION_LIMITS.seconds * NOTE_AUDITION_SAMPLE_RATE || count > BOUNDED_NOTE_AUDITION_LIMITS.windows) {
    throw new NoteAuditionError('INVALID_AUDITION_RANGE', 'Aligned range exceeds the bounded policy');
  }
  let pcm: Float32Array | undefined, timbre: NoteAuditionResult['timbre'] | undefined;
  const windows: BoundedNoteAuditionResult['windows'] = [];
  let totalNoteFrames = 0, totalRenderedNoteFrames = 0, scheduledNoteOccurrences = 0, peakAbs = 0, nonZeroSamples = 0;
  for (let i = 0; i < count; i++) {
    cancelled();
    const from = startFrame + i * BOUNDED_NOTE_AUDITION_LIMITS.windowFrames;
    const to = Math.min(endFrame, from + BOUNDED_NOTE_AUDITION_LIMITS.windowFrames);
    const rendered = await renderNoteAudition(document, {
      startSec: i === 0 ? startSec : from / NOTE_AUDITION_SAMPLE_RATE,
      endSec: i === count - 1 ? endSec : to / NOTE_AUDITION_SAMPLE_RATE, signal,
    });
    cancelled();
    if (rendered.range.startFrame !== from || rendered.range.endFrame !== to || rendered.pcm.frames !== to - from ||
        rendered.workload.maxNoteFrames !== BOUNDED_NOTE_AUDITION_LIMITS.noteFramesPerWindow ||
        rendered.workload.noteFrames !== rendered.workload.renderedNoteFrames) {
      throw new NoteAuditionError('BOUNDED_WINDOW_CONTRACT', 'Window range or workload differs from the fixed renderer contract');
    }
    totalNoteFrames += rendered.workload.noteFrames;
    if (totalNoteFrames > BOUNDED_NOTE_AUDITION_LIMITS.totalNoteFrames) {
      throw new NoteAuditionError('NOTE_FRAME_BUDGET_EXCEEDED', 'Cumulative bounded policy exceeded');
    }
    totalRenderedNoteFrames += rendered.workload.renderedNoteFrames;
    scheduledNoteOccurrences += rendered.workload.scheduledNotes;
    // Allocate the complete private buffer only after the first window passed.
    pcm ??= new Float32Array(frames * 2);
    pcm.set(rendered.pcm.interleaved, (from - startFrame) * 2);
    const {pcm: _windowPcm, ...metadata} = rendered;
    windows.push(metadata); timbre ??= rendered.timbre;
    peakAbs = Math.max(peakAbs, rendered.peakAbs); nonZeroSamples += rendered.nonZeroSamples;
  }
  cancelled();
  return {
    policy: BOUNDED_NOTE_AUDITION_POLICY,
    pcm: {sampleRate: NOTE_AUDITION_SAMPLE_RATE, channels: 2, frames, interleaved: pcm!},
    range: {requestedStartSec: startSec, requestedEndSec: endSec, startFrame, endFrame,
      startSec: startFrame / NOTE_AUDITION_SAMPLE_RATE, endSec: endFrame / NOTE_AUDITION_SAMPLE_RATE,
      frameRounding: 'Math.round(seconds*48000)'},
    timbre: timbre!, windows,
    workload: {totalNoteFrames, totalRenderedNoteFrames, scheduledNoteOccurrences,
      documentNotes: document.notes.length, outputFrames: frames, limits: BOUNDED_NOTE_AUDITION_LIMITS},
    peakAbs, nonZeroSamples, silent: nonZeroSamples === 0, finite: true,
  };
}
