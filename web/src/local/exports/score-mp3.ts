import {
  ringUntilRepeat,
  scoreMasterGain,
  scoreToneHarmonics,
  scoreVoiceParameters,
  type ScorePlaybackEvent,
  type ScoreToneKind,
} from '../playback/score-player';
import type {CategoryScore} from './category-score';

const MP3_SAMPLE_RATE = 44100;
const MIN_GAIN = 0.00001;
const MAX_SECONDS = 600;
const MAX_NOTES = 12000;
const ENCODER_WORKER_URL = '/assets/runtime-local/media/lamejs-1.2.1-15d285e2587b3bdb/encoder-worker-v2.js';

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

export async function renderCategoryScoreMp3(
  score: CategoryScore,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  checkAbort(signal);
  const notes = score.document.notes;
  if (!notes.length) throw new Error('当前谱面没有可导出的音符。');
  if (notes.length > MAX_NOTES || score.document.durationSec <= 0 || score.document.durationSec > MAX_SECONDS) {
    throw new Error('试听音频超出本机 600 秒或音符数量上限。');
  }
  const kind: ScoreToneKind = score.category === 'notes' ? 'piano' : score.category;
  const rawEvents: ScorePlaybackEvent[] = score.category === 'game'
    ? ringUntilRepeat(notes, score.document.durationSec)
    : notes;

  const events = rawEvents
    .map(ev => ({
      pitch: ev.pitch,
      startSec: ev.startSec,
      durationSec: Math.max(0.012, ev.durationSec),
      velocity: ev.velocity ?? 0.8,
    }))
    .filter(ev => ev.velocity > 0 && ev.durationSec > 0)
    .sort((a, b) => a.startSec - b.startSec);
  if (!events.length) throw new Error('当前谱面没有可发声的音符。');

  const boundaries = events.flatMap(ev => [
    {t: ev.startSec, d: 1},
    {t: ev.startSec + ev.durationSec, d: -1},
  ]).sort((a, b) => a.t - b.t || a.d - b.d);
  let active = 0, polyphony = 1;
  for (const b of boundaries) {
    active += b.d;
    if (active > polyphony) polyphony = active;
  }

  const lastNoteEnd = events.reduce((m, ev) => Math.max(m, ev.startSec + ev.durationSec), 0);
  const renderDuration = Math.min(MAX_SECONDS + 0.4, Math.max(0.25, Math.min(score.document.durationSec, lastNoteEnd + 0.35)));
  const totalFrames = Math.max(1, Math.ceil(renderDuration * MP3_SAMPLE_RATE));

  const OfflineCtx = globalThis.OfflineAudioContext;
  if (!OfflineCtx || typeof Worker === 'undefined') {
    throw new Error('当前浏览器不支持本机离线 MP3 渲染。');
  }
  const context = new OfflineCtx(2, totalFrames, MP3_SAMPLE_RATE);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-10, 0);
  limiter.knee.setValueAtTime(12, 0);
  limiter.ratio.setValueAtTime(4, 0);
  limiter.attack.setValueAtTime(0.003, 0);
  limiter.release.setValueAtTime(0.14, 0);
  limiter.connect(context.destination);

  const master = context.createGain();
  master.gain.setValueAtTime(scoreMasterGain(polyphony), 0);
  master.connect(limiter);

  const harmonics = scoreToneHarmonics(kind);
  const wave = context.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics));

  for (const ev of events) {
    const start = Math.max(0, ev.startSec);
    const end = Math.min(renderDuration, start + ev.durationSec);
    if (end - start <= 0.004) continue;
    const remaining = end - start;
    const {decaySec, amplitude, cutoffHz} = scoreVoiceParameters(ev.pitch, ev.velocity, 0, kind);
    const attack = Math.min(0.006, remaining * 0.2);
    const release = Math.min(0.035, remaining * 0.25);

    const osc = context.createOscillator();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const pan = context.createStereoPanner();

    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(amplitude, start + attack);
    gain.gain.exponentialRampToValueAtTime(
      Math.max(MIN_GAIN, amplitude * Math.exp(-Math.max(0, remaining - release) / decaySec)),
      Math.max(start + attack, end - release),
    );
    gain.gain.linearRampToValueAtTime(0, end);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, start);
    filter.Q.setValueAtTime(0.4, start);

    // Subtle natural stereo spread across pitch register (-0.22 low to +0.22 high)
    const panVal = Math.max(-0.24, Math.min(0.24, ((ev.pitch - 62) / 30) * 0.22));
    pan.pan.setValueAtTime(panVal, start);

    osc.setPeriodicWave(wave);
    osc.frequency.setValueAtTime(440 * Math.pow(2, (ev.pitch - 69) / 12), start);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(master);
    osc.start(start);
    osc.stop(end);
  }

  checkAbort(signal);
  const rendered = await context.startRendering();
  checkAbort(signal);

  return await new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(ENCODER_WORKER_URL, {name: 'astrune-score-mp3'});
    let settled = false;
    const clean = () => {
      worker.terminate();
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clean();
      reject(err);
    };
    const onAbort = () => fail(new DOMException('Cancelled', 'AbortError'));
    const timer = setTimeout(() => fail(new Error('本机 MP3 编码超时，请缩短片段后重试。')), 180000);
    signal?.addEventListener('abort', onAbort, {once: true});
    worker.onerror = () => fail(new Error('本机 MP3 编码失败，请重试。'));
    worker.onmessage = (event: MessageEvent<{type?: string; buffer?: ArrayBuffer}>) => {
      if (settled || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'error') {
        fail(new Error('本机 MP3 编码失败，请重试。'));
        return;
      }
      if (event.data.type === 'done') {
        const buf = event.data.buffer;
        if (!(buf instanceof ArrayBuffer) || buf.byteLength < 4 || buf.byteLength > 18 * 1024 * 1024) {
          fail(new Error('本机生成的 MP3 数据无效。'));
          return;
        }
        const bytes = new Uint8Array(buf);
        if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) {
          fail(new Error('本机生成的 MP3 帧头校验未通过。'));
          return;
        }
        settled = true;
        clean();
        resolve(bytes);
      }
    };
    const channels = [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
    worker.postMessage(
      {type: 'encode', sampleRate: MP3_SAMPLE_RATE, channels},
      channels.map(c => c.buffer),
    );
  });
}
