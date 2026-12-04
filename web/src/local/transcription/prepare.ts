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
 * No Blob or second full-size PCM copy is needed on the main thread. */
export async function prepareTranscriptionPcm(
  buffer: Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'>,
  from: number,
  to: number,
  options: {signal?: AbortSignal; onProgress?: (fraction: number) => void} = {},
): Promise<Float32Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > buffer.length ||
      !Number.isSafeInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8) {
    throw new Error('LOCAL_PCM_INVALID');
  }
  checkAbort(options.signal);
  await yieldToInterface();
  checkAbort(options.signal);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
  if (channels.some(channel => !(channel instanceof Float32Array) || channel.length !== buffer.length)) throw new Error('LOCAL_PCM_INVALID');
  const samples = new Float32Array(to - from);
  let lastYield = performance.now(), lastReportedAt = -Infinity;
  for (let start = 0; start < samples.length; start += 4096) {
    const end = Math.min(start + 4096, samples.length);
    for (let i = start; i < end; i++) {
      let sum = 0;
      for (let channel = 0; channel < channels.length; channel++) sum += channels[channel][from + i];
      samples[i] = sum / channels.length;
    }
    const now = performance.now();
    if (now - lastYield >= 6 || end === samples.length) {
      checkAbort(options.signal);
      // A global workbench notification re-renders more than this indicator.
      // Keep rendering work bounded independently from audio chunk frequency.
      if (now - lastReportedAt >= 250 || end === samples.length) {
        options.onProgress?.(end / samples.length); lastReportedAt = now;
      }
      await yieldToInterface();
      checkAbort(options.signal);
      lastYield = performance.now();
    }
  }
  return samples;
}
