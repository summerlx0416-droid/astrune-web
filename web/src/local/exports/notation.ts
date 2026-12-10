import type {NoteDocument} from '../../../../src/score/types';
import type {MusicXmlOptions} from '../../../../src/score/musicxml';
import {normalizeMetronomeDisplay} from './metronome-display';
import {byteLength, checkPageCount, checkPianoInput} from './score-page-budget';
import {validateWorkerPages} from './validated-score-pages';
export type LocalNotationResult = {xml: string; pages: string[]};
let rendering = false;
export function renderNotationLocal(document: NoteDocument, options: MusicXmlOptions, signal?: AbortSignal): Promise<LocalNotationResult> {
  if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  if (rendering) return Promise.reject(new Error('请先完成或取消当前谱面生成。'));
  // Lightweight bounds precede cloning; full schema validation and engraving run
  // in a disposable worker, away from the interface and the server.
  try {
    checkPianoInput(document);
    if (byteLength(JSON.stringify({document, options})) > 4 * 1024 * 1024) throw Error('五线谱输入超过 4 MiB。');
  } catch (error) {return Promise.reject(error);}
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
    worker.onmessageerror = () => fail(new Error('本机谱面引擎返回了无效消息。'));
    worker.onmessage = async (event: MessageEvent<unknown>) => {
      if (settled || !event.data || typeof event.data !== 'object') return;
      const data = event.data as {type?: unknown; message?: unknown; xml?: unknown; pages?: unknown};
      if (data.type === 'error') {fail(new Error(typeof data.message === 'string' ? data.message.slice(0, 2000) : '本机谱面生成失败。')); return;}
      if (data.type !== 'done') return;
      try {
        const {xml, pages} = data;
        if (typeof xml !== 'string' || xml.length > 4 * 1024 * 1024 || byteLength(xml) > 4 * 1024 * 1024) throw Error('本机谱面引擎返回了无效的 MusicXML。');
        checkPageCount(pages);
        worker.terminate(); clearTimeout(timer);
        // The local writer emits complete metronome elements. The display check
        // only needs those directions, not a second DOM for a multi-megabyte score.
        const marks = xml.match(/<metronome\b[^>]*>[\s\S]*?<\/metronome>/g) ?? [];
        const directions = /<!DOCTYPE|<!ENTITY/i.test(xml) ? xml : `<directions>${marks.join('')}</directions>`;
        await validateWorkerPages(pages, 'scorep', svg => normalizeMetronomeDisplay(svg, directions), signal);
        if (settled) return;
        settled = true; clean(); resolve({xml, pages});
      } catch (error) {fail(error instanceof Error ? error : new Error('本机谱面引擎返回无效页面。'));}
    };
    if (signal?.aborted) {cancel(); return;}
    try {worker.postMessage({document, options});} catch {fail(new Error('谱面输入无效。'));}
  });
}
