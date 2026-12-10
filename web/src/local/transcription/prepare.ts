import type {TranscriptionFocusMode} from '../../../../src/score/transcription';
export type {TranscriptionFocusMode} from '../../../../src/score/transcription';

/** Use ordinary task boundaries, including for timers and cancellation.
 * Prioritized scheduler continuations can starve ordinary timer tasks during
 * repeated yields even while rendering remains active. */
export async function yieldToInterface(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** The returned mono buffer is newly owned and may be transferred to a Worker.
 * Channel views are borrowed once, never detached or copied from the decoder.
 * In `vocal-focus` mode, stereo Mid/Side azimuth weighting + 135 Hz Butterworth
 * high-pass filtering suppresses wide side accompaniment and kick/bass energy so
 * Basic Pitch concentrates on center lead vocals / primary melody. */
export async function prepareTranscriptionPcm(
  buffer: Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'> & {sampleRate?: number},
  from: number,
  to: number,
  options: {signal?: AbortSignal; onProgress?: (fraction: number) => void; mode?: TranscriptionFocusMode} = {},
): Promise<Float32Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > buffer.length ||
      !Number.isSafeInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8) {
    throw new Error('LOCAL_PCM_INVALID');
  }
  const mode: TranscriptionFocusMode = options.mode ?? 'full';
  if (mode !== 'full' && mode !== 'vocal-focus') throw new Error('LOCAL_PCM_INVALID');
  checkAbort(options.signal);
  await yieldToInterface();
  checkAbort(options.signal);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
  if (channels.some(channel => !(channel instanceof Float32Array) || channel.length !== buffer.length)) throw new Error('LOCAL_PCM_INVALID');
  const samples = new Float32Array(to - from);
  let lastYield = performance.now(), lastReportedAt = -Infinity;

  const rate = typeof buffer.sampleRate === 'number' && Number.isFinite(buffer.sampleRate) && buffer.sampleRate >= 8000 ? buffer.sampleRate : 44100;
  const fc = 135;
  const w0 = (2 * Math.PI * fc) / rate;
  const cosw = Math.cos(w0), sinw = Math.sin(w0);
  const alphaBq = sinw / (2 * Math.SQRT1_2);
  const a0 = 1 + alphaBq;
  const b0 = ((1 + cosw) * 0.5) / a0, b1 = -(1 + cosw) / a0, b2 = ((1 + cosw) * 0.5) / a0;
  const a1 = (-2 * cosw) / a0, a2 = (1 - alphaBq) / a0;
  const envAlpha = 1 - Math.exp(-1 / (rate * 0.018));
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let m2 = 1e-8, s2 = 1e-8, peak = 0;

  for (let start = 0; start < samples.length; start += 4096) {
    const end = Math.min(start + 4096, samples.length);
    if (mode === 'vocal-focus') {
      const hasStereo = channels.length === 2;
      for (let i = start; i < end; i++) {
        let mid = 0;
        if (hasStereo) {
          const l = channels[0][from + i], r = channels[1][from + i];
          mid = (l + r) * 0.5;
          const side = (l - r) * 0.5;
          const hp = b0 * mid + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
          x2 = x1; x1 = mid; y2 = y1; y1 = hp;
          m2 += envAlpha * (hp * hp - m2);
          s2 += envAlpha * (side * side - s2);
          const centerRatio = m2 / (m2 + 1.35 * s2 + 1e-10);
          const v = hp * (0.32 + 0.68 * Math.sqrt(centerRatio));
          samples[i] = v;
          const av = Math.abs(v);
          if (av > peak) peak = av;
        } else {
          // AudioBuffer does not expose a speaker mask. Fold all channels for
          // non-stereo inputs so centre dialogue and discrete stems survive.
          for (const channel of channels) mid += channel[from + i];
          mid /= channels.length;
          const hp = b0 * mid + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
          x2 = x1; x1 = mid; y2 = y1; y1 = hp;
          samples[i] = hp;
          const av = Math.abs(hp);
          if (av > peak) peak = av;
        }
      }
    } else {
      for (let i = start; i < end; i++) {
        let sum = 0;
        for (let channel = 0; channel < channels.length; channel++) sum += channels[channel][from + i];
        samples[i] = sum / channels.length;
      }
    }
    const now = performance.now();
    if (now - lastYield >= 6 || end === samples.length) {
      checkAbort(options.signal);
      if (now - lastReportedAt >= 250 || end === samples.length) {
        options.onProgress?.(end / samples.length); lastReportedAt = now;
      }
      await yieldToInterface();
      checkAbort(options.signal);
      lastYield = performance.now();
    }
  }
  if (mode === 'vocal-focus' && peak > 1e-4) {
    const norm = Math.min(1.6, 0.82 / peak);
    for (let i = 0; i < samples.length; i++) samples[i] *= norm;
  }
  return samples;
}
