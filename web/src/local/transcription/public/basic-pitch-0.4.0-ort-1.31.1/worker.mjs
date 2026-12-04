import {validateInput, resampleMono, requireValue, decodeNotes} from './postprocess.mjs';

// No message can specify a URL, module, runtime option, or execution provider.
const MODEL_SHA = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec';
const WASM_SHA = '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d';
const OUTPUTS = ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'];
let started = false;
const deadline = performance.now() + 600000;
const progress = (value, stage) => self.postMessage({type: 'progress', progress: value, stage});
async function checkedAsset(name, bytes, digest) {
  const response = await fetch(new URL(name, import.meta.url), {credentials: 'omit', cache: 'force-cache', redirect: 'error'});
  requireValue(response.ok && response.type !== 'opaque', 'LOCAL_RUNTIME_DOWNLOAD');
  const length = Number(response.headers.get('content-length'));
  requireValue(!length || length <= bytes, 'LOCAL_RUNTIME_SIZE');
  const reader = response.body?.getReader();
  requireValue(reader, 'LOCAL_RUNTIME_STREAM');
  const chunks = []; let received = 0;
  while (true) {
    const {value, done} = await reader.read(); if (done) break;
    received += value.length;
    if (received > bytes) {await reader.cancel(); throw new Error('LOCAL_RUNTIME_SIZE');}
    chunks.push(value);
  }
  requireValue(received === bytes, 'LOCAL_RUNTIME_SIZE');
  const result = new Uint8Array(received); let offset = 0;
  for (const chunk of chunks) {result.set(chunk, offset); offset += chunk.length;}
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', result)), b => b.toString(16).padStart(2, '0')).join('');
  requireValue(hash === digest, 'LOCAL_RUNTIME_INTEGRITY');
  return result;
}
self.onmessage = async event => {
  if (started) return;
  started = true;
  let session;
  try {
    const input = event.data;
    requireValue(input && Object.keys(input).sort().join(',') === 'durationSec,sampleRate,samples,type' && input.type === 'transcribe', 'LOCAL_WORKER_MESSAGE');
    validateInput(input.samples, input.sampleRate, input.durationSec);
    progress(.01, 'resampling');
    const mono = resampleMono(input.samples, input.sampleRate);
    // Release the transferred input before the model's working memory is allocated.
    input.samples = null;
    progress(.04, 'loading-runtime');
    const [ort, model, wasm] = await Promise.all([
      import('./ort.wasm.min.mjs'),
      checkedAsset('nmp.onnx', 230444, MODEL_SHA),
      checkedAsset('ort-wasm-simd-threaded.wasm', 14848852, WASM_SHA),
    ]);
    requireValue(ort.env.versions.web === '1.31.1', 'LOCAL_RUNTIME_VERSION');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.simd = true;
    ort.env.wasm.wasmPaths = {mjs: new URL('./ort-wasm-simd-threaded.mjs', import.meta.url).href};
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.initTimeout = 60000;
    ort.env.logLevel = 'error';
    progress(.08, 'loading-model');
    session = await ort.InferenceSession.create(model, {executionProviders: ['wasm'], graphOptimizationLevel: 'all', executionMode: 'sequential', enableCpuMemArena: true});
    requireValue(session.inputNames.length === 1 && session.inputNames[0] === 'serving_default_input_2:0' && OUTPUTS.every(name => session.outputNames.includes(name)), 'LOCAL_MODEL_CONTRACT');
    const frameCount = Math.floor(mono.length * 86 / 22050);
    requireValue(frameCount > 1, 'LOCAL_PCM_TOO_SHORT');
    const notes = new Float32Array(frameCount * 88), onsets = new Float32Array(frameCount * 88);
    const windows = Math.ceil((mono.length + 3840) / 36164);
    let written = 0;
    for (let index = 0; index < windows; index++) {
      requireValue(performance.now() < deadline, 'LOCAL_TRANSCRIPTION_TIMEOUT');
      const window = new Float32Array(43844);
      const start = index * 36164 - 3840;
      const sourceStart = Math.max(0, start), sourceEnd = Math.min(mono.length, start + 43844);
      if (sourceEnd > sourceStart) window.set(mono.subarray(sourceStart, sourceEnd), sourceStart - start);
      const tensor = new ort.Tensor('float32', window, [1, 43844, 1]);
      const output = await session.run({'serving_default_input_2:0': tensor}, OUTPUTS);
      const count = Math.min(142, frameCount - written);
      for (let k = 0; k < OUTPUTS.length; k++) {
        const value = output[OUTPUTS[k]];
        requireValue(value && value.type === 'float32' && value.dims.join(',') === '1,172,88' && value.data instanceof Float32Array, 'LOCAL_TENSOR_CONTRACT');
        (k === 0 ? notes : onsets).set(value.data.subarray(15 * 88, (15 + count) * 88), written * 88);
        value.dispose();
      }
      tensor.dispose(); written += count;
      progress(.1 + .84 * ((index + 1) / windows), 'transcribing');
    }
    requireValue(written === frameCount, 'LOCAL_UNWRAP_FRAMES');
    requireValue(performance.now() < deadline, 'LOCAL_TRANSCRIPTION_TIMEOUT');
    progress(.96, 'postprocessing');
    const events = decodeNotes(notes, onsets, frameCount, input.durationSec);
    self.postMessage({type: 'result', result: {notes: events, backendId: 'basic-pitch-browser', backendVersion: '0.4.0/ort-web-1.31.1', weightsSha256: MODEL_SHA,
      diagnostics: ['LOCAL_CPU_SINGLE_THREAD', 'NO_PITCH_BEND_OUTPUT', ...(input.sampleRate === 22050 ? [] : ['RESAMPLE_WINDOWED_SINC_32TAP'])]}});
  } catch (error) {
    // Error codes only: do not echo file names, source audio, URLs, or engine traces.
    const candidate = error instanceof Error ? error.message : '';
    self.postMessage({type: 'error', code: /^LOCAL_[A-Z_]{1,80}$/.test(candidate) ? candidate : 'LOCAL_INFERENCE_FAILED'});
  } finally {if (session) await session.release(); self.close();}
};
