import {checkCancelled, inspectMp4, localMediaLimits, LocalMediaError} from './mp4-inspector';
export {localMediaLimits} from './mp4-inspector';
export type LocalMediaPhase = 'validating' | 'decoding' | 'encoding';
export type LocalMediaProgress = {phase: LocalMediaPhase; progress: number};
export type LocalMediaResult = {blob: Blob; outputName: string; durationSeconds: number};
let busy = false;
const workerUrl = '/assets/runtime-local/media/lamejs-1.2.1-15d285e2587b3bdb/encoder-worker.js';

function readFile(file: File, signal: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const aborted = () => reader.abort();
    signal.addEventListener('abort', aborted, {once: true});
    const clear = () => signal.removeEventListener('abort', aborted);
    reader.onload = () => {clear(); resolve(reader.result as ArrayBuffer);};
    reader.onerror = () => {clear(); reject(new LocalMediaError('无法读取本机视频，请重新选择文件。'));};
    reader.onabort = () => {clear(); reject(new DOMException('Cancelled', 'AbortError'));};
    if (signal.aborted) {clear(); reject(new DOMException('Cancelled', 'AbortError'));} else reader.readAsArrayBuffer(file);
  });
}
function browserMetadata(file: File, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video'), url = URL.createObjectURL(file);
    video.preload = 'metadata'; video.muted = true;
    const clean = () => {clearTimeout(timer); signal.removeEventListener('abort', abort); video.onloadedmetadata = null; video.onerror = null; video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url);};
    const fail = (error: Error) => {clean(); reject(error);};
    const abort = () => fail(new DOMException('Cancelled', 'AbortError'));
    const timer = setTimeout(() => fail(new LocalMediaError('读取视频信息超时，请重新导出视频。')), 15000);
    video.onloadedmetadata = () => {
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0 || duration > localMediaLimits.seconds + 0.1) {fail(new LocalMediaError('视频最长支持 5 分钟。')); return;}
      clean(); resolve(duration);
    };
    video.onerror = () => fail(new LocalMediaError('浏览器无法读取此视频，请使用 AAC 音轨的 MP4。'));
    signal.addEventListener('abort', abort, {once: true});
    if (signal.aborted) abort(); else video.src = url;
  });
}
function encode(audio: AudioBuffer, signal: AbortSignal, onProgress: (value: LocalMediaProgress) => void): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, {name: 'astrune-local-mp3'});
    let settled = false;
    const clean = () => {worker.terminate(); clearTimeout(timer); signal.removeEventListener('abort', abort);};
    const fail = (error: Error) => {if (settled) return; settled = true; clean(); reject(error);};
    const abort = () => fail(new DOMException('Cancelled', 'AbortError'));
    const timer = setTimeout(() => fail(new LocalMediaError('本机编码超时，请改用更短的视频。')), 180000);
    worker.onerror = () => fail(new LocalMediaError('本机 MP3 编码失败，请重新选择视频。'));
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (settled || !event.data || typeof event.data !== 'object') return;
      const data = event.data as {type?: unknown; progress?: unknown; buffer?: unknown};
      if (data.type === 'progress' && typeof data.progress === 'number' && Number.isFinite(data.progress)) onProgress({phase: 'encoding', progress: .35 + .65 * Math.max(0, Math.min(1, data.progress))});
      if (data.type === 'error') fail(new LocalMediaError('本机 MP3 编码失败，请重新选择视频。'));
      if (data.type === 'done') {
        if (!(data.buffer instanceof ArrayBuffer) || data.buffer.byteLength < 4 || data.buffer.byteLength > 8 * 1024 * 1024) {fail(new LocalMediaError('本机生成结果无效，请使用更短的视频。')); return;}
        const bytes = new Uint8Array(data.buffer);
        if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) {fail(new LocalMediaError('本机生成结果无效，请使用更短的视频。')); return;}
        settled = true; clean(); resolve(new Blob([data.buffer], {type: 'audio/mpeg'}));
      }
    };
    signal.addEventListener('abort', abort, {once: true});
    if (signal.aborted) {abort(); return;}
    const channels = Array.from({length: audio.numberOfChannels}, (_, channel) => audio.getChannelData(channel).slice());
    worker.postMessage({type: 'encode', sampleRate: audio.sampleRate, channels}, channels.map(channel => channel.buffer));
  });
}

/** No fetch/XHR/session transport. Decoding and MP3 encoding stay on this device. */
export async function convertLocalMp4(file: File, signal: AbortSignal, onProgress: (value: LocalMediaProgress) => void): Promise<LocalMediaResult> {
  if (busy) throw new LocalMediaError('请先完成或取消当前本机转换。');
  busy = true;
  let context: AudioContext | undefined;
  const closeContext = () => {if (context && context.state !== 'closed') void context.close().catch(() => {});};
  try {
    onProgress({phase: 'validating', progress: 0});
    const declaredDuration = await inspectMp4(file, signal);
    const duration = await browserMetadata(file, signal);
    checkCancelled(signal);
    if (Math.abs(duration - declaredDuration) > 2) throw new LocalMediaError('视频与音轨时长不一致，请重新导出单音轨视频。');
    if (duration * localMediaLimits.sampleRate * localMediaLimits.channels * 4 > localMediaLimits.pcmBytes) throw new LocalMediaError('视频解码内存需求过大，请使用更短的视频。');
    if (typeof AudioContext === 'undefined' || typeof Worker === 'undefined') throw new LocalMediaError('此浏览器不支持本机转换，请使用新版 Chrome、Edge、Firefox 或 Safari。');
    onProgress({phase: 'decoding', progress: .1});
    context = new AudioContext({sampleRate: localMediaLimits.sampleRate});
    signal.addEventListener('abort', closeContext, {once: true});
    const source = await readFile(file, signal);
    checkCancelled(signal);
    const audio = await context.decodeAudioData(source).catch(() => {checkCancelled(signal); throw new LocalMediaError('浏览器无法解码此音轨，请使用 AAC 音轨的 MP4。');});
    checkCancelled(signal);
    if (audio.duration <= 0 || audio.duration > localMediaLimits.seconds + .1 || audio.numberOfChannels < 1 || audio.numberOfChannels > localMediaLimits.channels || audio.length * audio.numberOfChannels * 4 > localMediaLimits.pcmBytes) throw new LocalMediaError('视频解码结果超出本机转换限制。');
    if (Math.abs(audio.duration - declaredDuration) > 2) throw new LocalMediaError('视频与音轨时长不一致，请重新导出单音轨视频。');
    closeContext();
    onProgress({phase: 'encoding', progress: .35});
    const blob = await encode(audio, signal, onProgress);
    checkCancelled(signal);
    const base = file.name.replace(/\.mp4$/i, '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '_').slice(0, 160) || 'audio';
    return {blob, outputName: `${base}.mp3`, durationSeconds: audio.duration};
  } finally {signal.removeEventListener('abort', closeContext); closeContext(); busy = false;}
}
