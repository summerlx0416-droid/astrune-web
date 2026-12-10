import {yieldToInterface} from './prepare';
import {sharedFiles} from './public/basic-pitch-0.4.0-ort-1.31.1-v3/runtime-manifest.json';

export interface LocalTranscriptionNote {
  pitch: number;
  pitchCents: number;
  startSec: number;
  durationSec: number;
  /** Uncalibrated model activation, not a confidence probability. */
  velocity: number;
}
export interface LocalTranscriptionResult {
  notes: LocalTranscriptionNote[];
  backendId: string;
  backendVersion: string;
  weightsSha256: string;
  inputPcmSha256: string;
  diagnostics: string[];
}
export interface LocalTranscriptionInput {samples: Float32Array; sampleRate: number; durationSec: number}
export interface LocalTranscriptionOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number, stage: string) => void;
  /** Only for a newly owned, complete ArrayBuffer. It is detached on dispatch. */
  transferOwnership?: boolean;
}
export const LOCAL_TRANSCRIPTION_MAX_SECONDS = 600;
export const LOCAL_TRANSCRIPTION_WEIGHTS_SHA256 = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec';
const WORKER_URL = '/assets/runtime-local/transcription/basic-pitch-0.4.0-ort-1.31.1-v3/worker.mjs';
const STAGES = new Set(['resampling', 'loading-runtime', 'loading-model', 'transcribing', 'postprocessing']);
let busy = false;
let preload: Promise<void> | undefined;

async function cacheRuntimeAsset(url: URL): Promise<void> {
  // Use the inference worker's request options so the browser can share an in-flight download.
  const response = await fetch(url, {credentials: 'omit', cache: 'force-cache', redirect: 'error'});
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('LOCAL_RUNTIME_DOWNLOAD');
  }
  // Drain the response into the HTTP cache without retaining a second WASM buffer on the page.
  await response.body.pipeTo(new WritableStream<Uint8Array>());
}

/** After an audio selection, warm the browser cache. The worker still checks each asset before use. */
export function preloadTranscriptionAssets(): Promise<void> {
  if ((navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) return Promise.resolve();
  if (!preload) {
    const workerUrl = new URL(WORKER_URL, location.origin);
    preload = Promise.allSettled(sharedFiles.map(file => cacheRuntimeAsset(new URL(file.relativeUrl, workerUrl))))
      .then(results => {if (results.some(result => result.status === 'rejected')) preload = undefined;});
  }
  return preload;
}

function validateInput(input: LocalTranscriptionInput): void {
  const {samples, sampleRate, durationSec} = input;
  if (!(samples instanceof Float32Array) || !samples.length || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
      !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > LOCAL_TRANSCRIPTION_MAX_SECONDS || samples.length > sampleRate * LOCAL_TRANSCRIPTION_MAX_SECONDS ||
      Math.abs(samples.length / sampleRate - durationSec) > 1 / sampleRate + 1e-9) throw new Error('LOCAL_PCM_INVALID');
  // The Worker validates every sample before use. Repeating that scan here
  // blocks rendering for long selections without strengthening the boundary.
}
function validateResult(value: unknown, durationSec: number): LocalTranscriptionResult {
  if (!value || typeof value !== 'object') throw new Error('LOCAL_RESULT_INVALID');
  const result = value as LocalTranscriptionResult;
  if (Object.keys(result).sort().join(',') !== 'backendId,backendVersion,diagnostics,inputPcmSha256,notes,weightsSha256' ||
      result.backendId !== 'basic-pitch-browser' || !['0.4.0/ort-web-1.31.1-v2', '0.4.0/ort-web-1.31.1-v3'].includes(result.backendVersion) || result.weightsSha256 !== LOCAL_TRANSCRIPTION_WEIGHTS_SHA256 ||
      typeof result.inputPcmSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.inputPcmSha256) ||
      !Array.isArray(result.notes) || result.notes.length > 50000 || !Array.isArray(result.diagnostics) || result.diagnostics.length > 10 ||
      result.diagnostics.some(item => typeof item !== 'string' || !/^[A-Z0-9_]{1,80}$/.test(item))) throw new Error('LOCAL_RESULT_INVALID');
  for (const note of result.notes) {
    if (!note || Object.keys(note).sort().join(',') !== 'durationSec,pitch,pitchCents,startSec,velocity' ||
        !Number.isInteger(note.pitch) || note.pitch < 21 || note.pitch > 108 || note.pitchCents !== 0 ||
        !Number.isFinite(note.startSec) || note.startSec < 0 || !Number.isFinite(note.durationSec) || note.durationSec <= 0 ||
        note.startSec + note.durationSec > durationSec + 1e-9 || !Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) throw new Error('LOCAL_RESULT_INVALID');
  }
  return result;
}

/** Runs locally in one disposable worker; keeps caller PCM unless ownership is explicit. */
export async function transcribeLocal(input: LocalTranscriptionInput, options: LocalTranscriptionOptions = {}): Promise<LocalTranscriptionResult> {
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (busy) throw new Error('LOCAL_TRANSCRIPTION_BUSY');
  validateInput(input);
  if (options.transferOwnership !== undefined && typeof options.transferOwnership !== 'boolean') throw new Error('LOCAL_PCM_INVALID');
  if (options.transferOwnership && (!(input.samples.buffer instanceof ArrayBuffer) || input.samples.byteOffset !== 0 ||
      input.samples.byteLength !== input.samples.buffer.byteLength)) throw new Error('LOCAL_PCM_INVALID');
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' || !globalThis.crypto?.subtle) throw new Error('LOCAL_BROWSER_UNSUPPORTED');
  busy = true;
  let worker: Worker | undefined;
  try {
    let samples = input.samples;
    if (!options.transferOwnership) {
      // Preserve the public API without an uninterruptible full-size clone.
      samples = new Float32Array(input.samples.length);
      let lastYield = performance.now();
      await yieldToInterface();
      for (let offset = 0; offset < samples.length; offset += 32768) {
        if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        samples.set(input.samples.subarray(offset, offset + 32768), offset);
        if (performance.now() - lastYield >= 6) {await yieldToInterface(); lastYield = performance.now();}
      }
    }
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return await new Promise<LocalTranscriptionResult>((resolve, reject) => {
      let settled = false;
      let lastProgressAt = -Infinity, lastStage = '';
      const cleanup = () => {clearTimeout(timer); options.signal?.removeEventListener('abort', abort); worker?.terminate();};
      const finish = (error?: unknown, result?: LocalTranscriptionResult) => {
        if (settled) return; settled = true; cleanup();
        if (error) reject(error); else resolve(result!);
      };
      const abort = () => finish(new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => finish(new Error('LOCAL_TRANSCRIPTION_TIMEOUT')), 1200000);
      options.signal?.addEventListener('abort', abort, {once: true});
      try {
        worker = new Worker(WORKER_URL, {type: 'module', name: 'astrune-local-transcription'});
        worker.onerror = event => {event.preventDefault(); finish(new Error('LOCAL_WORKER_FAILED'));};
        worker.onmessageerror = () => finish(new Error('LOCAL_WORKER_MESSAGE'));
        worker.onmessage = event => {
          const data: unknown = event.data;
          if (!data || typeof data !== 'object') {finish(new Error('LOCAL_WORKER_MESSAGE')); return;}
          const message = data as {type?: string; progress?: number; stage?: string; result?: unknown; code?: string};
          if (message.type === 'progress' && typeof message.progress === 'number' && Number.isFinite(message.progress) && message.progress >= 0 && message.progress <= 1 && typeof message.stage === 'string' && STAGES.has(message.stage)) {
            const now = performance.now();
            if (message.stage === lastStage && now - lastProgressAt < 250 && message.progress < 1) return;
            lastProgressAt = now; lastStage = message.stage;
            try {options.onProgress?.(message.progress, message.stage);} catch { /* Observers cannot leave a running worker behind. */ }
          } else if (message.type === 'result') {
            try {finish(undefined, validateResult(message.result, input.durationSec));} catch (error) {finish(error);}
          } else if (message.type === 'error' && typeof message.code === 'string' && /^LOCAL_[A-Z_]{1,80}$/.test(message.code)) finish(new Error(message.code));
          else finish(new Error('LOCAL_WORKER_MESSAGE'));
        };
        worker.postMessage({type: 'transcribe', samples, sampleRate: input.sampleRate, durationSec: input.durationSec}, [samples.buffer]);
      } catch (error) {finish(error);}
    });
  } finally {worker?.terminate(); busy = false;}
}

