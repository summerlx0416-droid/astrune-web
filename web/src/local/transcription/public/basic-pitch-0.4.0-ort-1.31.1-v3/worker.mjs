import {validateInput, resampleMono, requireValue, decodeNotes} from './postprocess.mjs';

// Both the asset directory and the complete download budget are fixed here.
// No incoming message can specify code, paths, model URLs or runtime options.
const SHARED_ROOT = new URL('../basic-pitch-0.4.0-ort-1.31.1/', import.meta.url);
const MODEL_SHA = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec';
const ASSETS = Object.freeze({
  model: {name:'nmp.onnx', bytes:230444, sha256:MODEL_SHA},
  wasm: {name:'ort-wasm-simd-threaded.wasm', bytes:14848852, sha256:'4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'},
  module: {name:'ort.wasm.min.mjs', bytes:53725, sha256:'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234'},
  loader: {name:'ort-wasm-simd-threaded.mjs', bytes:24738, sha256:'30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3'},
});
const DOWNLOAD_BYTES = 15157759;
const OUTPUTS = ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'];
let started = false, downloadedBytes = 0, lastProgressBytes = 0, lastProgressTime = 0;
const deadline = performance.now() + 1200000;
const progress = (value, stage) => self.postMessage({type:'progress', progress:value, stage});
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');

function downloaded(count) {
  downloadedBytes += count;
  requireValue(Number.isSafeInteger(downloadedBytes) && downloadedBytes <= DOWNLOAD_BYTES, 'LOCAL_RUNTIME_SIZE');
  const now = performance.now();
  if (downloadedBytes - lastProgressBytes < 65536 && now - lastProgressTime < 100 && downloadedBytes !== DOWNLOAD_BYTES) return;
  lastProgressBytes = downloadedBytes; lastProgressTime = now;
  // Counts decoded response bytes, including cached responses. It is not a
  // measurement of compressed network traffic or a persistent cache promise.
  self.postMessage({type:'progress', progress:.04 + .20 * downloadedBytes / DOWNLOAD_BYTES,
    stage:'loading-runtime', downloadedBytes, downloadTotalBytes:DOWNLOAD_BYTES});
}

async function checkedAsset(asset) {
  const response = await fetch(new URL(asset.name, SHARED_ROOT), {credentials:'omit', cache:'force-cache', redirect:'error'});
  requireValue(response.ok && response.type !== 'opaque', 'LOCAL_RUNTIME_DOWNLOAD');
  const length = Number(response.headers.get('content-length'));
  requireValue(!length || length <= asset.bytes, 'LOCAL_RUNTIME_SIZE');
  const reader = response.body?.getReader();
  requireValue(reader, 'LOCAL_RUNTIME_STREAM');
  const chunks = []; let received = 0;
  while (true) {
    const {value, done} = await reader.read(); if (done) break;
    received += value.length;
    if (received > asset.bytes) {await reader.cancel(); throw new Error('LOCAL_RUNTIME_SIZE');}
    chunks.push(value); downloaded(value.length);
  }
  requireValue(received === asset.bytes, 'LOCAL_RUNTIME_SIZE');
  const result = new Uint8Array(received); let offset = 0;
  for (const chunk of chunks) {result.set(chunk, offset); offset += chunk.length;}
  requireValue(await digest(result) === asset.sha256, 'LOCAL_RUNTIME_INTEGRITY');
  return result;
}

self.onmessage = async event => {
  if (started) return;
  started = true;
  let session;
  try {
    const input = event.data;
    requireValue(input && typeof input === 'object' && !Array.isArray(input), 'LOCAL_WORKER_MESSAGE');
    const keys = Object.keys(input).sort().join(',');
    requireValue((keys === 'durationSec,sampleRate,samples,type' || keys === 'durationSec,preset,sampleRate,samples,type') && input.type === 'transcribe', 'LOCAL_WORKER_MESSAGE');
    const preset = Object.hasOwn(input, 'preset') ? input.preset : 'standard';
    requireValue(preset === 'standard' || preset === 'rapid', 'LOCAL_PARAMETER_INVALID');
    validateInput(input.samples, input.sampleRate, input.durationSec);
    // Hash the exact view received, before any channel-independent resampling.
    const inputPcmSha256 = await digest(input.samples);
    progress(.01, 'resampling');
    const mono = resampleMono(input.samples, input.sampleRate);
    input.samples = null;
    progress(.04, 'loading-runtime');
    const [model, wasm] = await Promise.all([
      checkedAsset(ASSETS.model), checkedAsset(ASSETS.wasm),
      checkedAsset(ASSETS.module), checkedAsset(ASSETS.loader),
    ]);
    requireValue(downloadedBytes === DOWNLOAD_BYTES, 'LOCAL_RUNTIME_SIZE');
    const ort = await import(new URL(ASSETS.module.name, SHARED_ROOT).href);
    requireValue(ort.env.versions.web === '1.31.1', 'LOCAL_RUNTIME_VERSION');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.simd = true;
    ort.env.wasm.wasmPaths = {mjs:new URL(ASSETS.loader.name, SHARED_ROOT).href};
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.initTimeout = 60000;
    ort.env.logLevel = 'error';
    progress(.25, 'loading-model');
    session = await ort.InferenceSession.create(model, {executionProviders:['wasm'], graphOptimizationLevel:'all', executionMode:'sequential', enableCpuMemArena:true});
    requireValue(session.inputNames.length === 1 && session.inputNames[0] === 'serving_default_input_2:0' && OUTPUTS.every(name => session.outputNames.includes(name)), 'LOCAL_MODEL_CONTRACT');
    const completeHops = Math.floor(mono.length / 36164), remainderSamples = mono.length % 36164;
    const frameCount = completeHops * 142 + Math.ceil(remainderSamples / 256);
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
      const tensor = new ort.Tensor('float32', window, [1,43844,1]);
      const output = await session.run({'serving_default_input_2:0':tensor}, OUTPUTS);
      const count = Math.min(142, frameCount - written);
      for (let k = 0; k < OUTPUTS.length; k++) {
        const value = output[OUTPUTS[k]];
        requireValue(value && value.type === 'float32' && value.dims.join(',') === '1,172,88' && value.data instanceof Float32Array, 'LOCAL_TENSOR_CONTRACT');
        (k === 0 ? notes : onsets).set(value.data.subarray(15 * 88, (15 + count) * 88), written * 88);
        value.dispose();
      }
      tensor.dispose(); written += count;
      progress(.28 + .66 * ((index + 1) / windows), 'transcribing');
    }
    requireValue(written === frameCount, 'LOCAL_UNWRAP_FRAMES');
    requireValue(performance.now() < deadline, 'LOCAL_TRANSCRIPTION_TIMEOUT');
    progress(.96, 'postprocessing');
    const events = decodeNotes(notes, onsets, frameCount, input.durationSec, preset === 'rapid' ? 6 : 11);
    self.postMessage({type:'result', result:{notes:events, backendId:'basic-pitch-browser', backendVersion:'0.4.0/ort-web-1.31.1-v3',
      weightsSha256:MODEL_SHA, inputPcmSha256, diagnostics:['LOCAL_CPU_SINGLE_THREAD','NO_PITCH_BEND_OUTPUT',
        ...(input.sampleRate === 22050 ? [] : [input.sampleRate <= 48000 ? 'RESAMPLE_WINDOWED_SINC_32TAP' : 'RESAMPLE_WINDOWED_SINC_ADAPTIVE']),
        ...(preset === 'rapid' ? ['RAPID_NOTES_MINIMUM_6_FRAMES'] : [])]}});
  } catch (error) {
    const candidate = error instanceof Error ? error.message : '';
    self.postMessage({type:'error', code:/^LOCAL_[A-Z_]{1,80}$/.test(candidate) ? candidate : 'LOCAL_INFERENCE_FAILED'});
  } finally {if (session) await session.release(); self.close();}
};
