import type {NoteDocument} from '../../../../src/score/types';
import type {MusicXmlOptions} from '../../../../src/score/musicxml';
import {sanitizeNotationSvg} from './svg-safety';
import {normalizeMetronomeDisplay} from './metronome-display';
export type LocalNotationResult = {xml: string; pages: string[]};
let rendering = false;
export function renderNotationLocal(document: NoteDocument, options: MusicXmlOptions, signal?: AbortSignal): Promise<LocalNotationResult> {
  if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  if (rendering) return Promise.reject(new Error('请先完成或取消当前谱面生成。'));
  // Lightweight bounds precede cloning; full schema validation and engraving run
  // in a disposable worker, away from the interface and the server.
  if (!document || !Array.isArray(document.notes) || document.notes.length > 5000 || !Array.isArray(document.voices) || document.voices.length > 8 || !Array.isArray(document.pedal) || document.pedal.length > 10000 || !Array.isArray(document.score?.notes) || document.score.notes.length > 5000 || typeof document.durationSec !== 'number' || !Number.isFinite(document.durationSec) || document.durationSec > 600 || document.score.notes.some(note => !Number.isFinite(note.startTick) || !Number.isFinite(note.durationTick) || note.startTick + note.durationTick > 960 * 2400)) return Promise.reject(new Error('本机谱面支持 10 分钟内、最多 5000 个音符和 8 个声部。'));
  let bytes: number;
  try {bytes = new TextEncoder().encode(JSON.stringify({document, options})).length;} catch {return Promise.reject(new Error('谱面输入无效。'));}
  if (bytes > 4 * 1024 * 1024) return Promise.reject(new Error('谱面输入过大，请缩短片段后重试。'));
  rendering = true;
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {worker = new Worker(new URL('./notation-worker.ts', import.meta.url), {type: 'module', name: 'astrune-local-notation'});}
    catch {rendering = false; reject(new Error('此浏览器无法启动本机谱面引擎。')); return;}
    let settled = false;
    const clean = () => {worker.terminate(); clearTimeout(timer); signal?.removeEventListener('abort', cancel); rendering = false;};
    const fail = (error: Error) => {if (settled) return; settled = true; clean(); reject(error);};
    const cancel = () => fail(new DOMException('Cancelled', 'AbortError'));
    const timer = setTimeout(() => fail(new Error('本机谱面生成超时，请缩短片段后重试。')), 90000);
    signal?.addEventListener('abort', cancel, {once: true});
    worker.onerror = () => fail(new Error('本机谱面生成失败，请重新尝试。'));
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (settled || !event.data || typeof event.data !== 'object') return;
      const data = event.data as {type?: unknown; message?: unknown; xml?: unknown; pages?: unknown};
      if (data.type === 'error') {fail(new Error(typeof data.message === 'string' ? data.message.slice(0, 2000) : '本机谱面生成失败。')); return;}
      if (data.type !== 'done') return;
      try {
        if (typeof data.xml !== 'string' || data.xml.length > 4 * 1024 * 1024 || !Array.isArray(data.pages) || data.pages.length < 1 || data.pages.length > 64 || data.pages.some(svg => typeof svg !== 'string') || data.pages.reduce((bytes, svg: string) => bytes + new TextEncoder().encode(svg).length, 0) > 16 * 1024 * 1024) throw Error('本机谱面引擎返回无效页面。');
        const pages = (data.pages as string[]).map((svg, index) => sanitizeNotationSvg(normalizeMetronomeDisplay(svg, data.xml as string), `scorep${index + 1}_`));
        settled = true; clean(); resolve({xml: data.xml, pages});
      } catch (error) {fail(error instanceof Error ? error : new Error('本机谱面引擎返回无效页面。'));}
    };
    if (signal?.aborted) {cancel(); return;}
    try {worker.postMessage({document, options});} catch {fail(new Error('谱面输入无效。'));}
  });
}
