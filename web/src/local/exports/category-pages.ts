import type {NoteDocument} from '../../../../src/score/types';
import {sanitizeNotationSvg} from './svg-safety';

export interface CategoryKeyRow {noteId: string; key: string | null; pitch: number; startSec: number; durationSec: number}
export interface CategoryPageInput {
  kind: 'game' | 'guzheng';
  document: NoteDocument;
  title: string;
  tonicMidi: number;
  keyRows?: CategoryKeyRow[];
  presetTitle?: string;
  /** The preset's keys, drawn as a legend of numbered buttons over keyboard letters. */
  keyLegend?: {label: string; pitch: number}[];
}
const MAX_INPUT = 4 * 1024 * 1024, MAX_OUTPUT = 16 * 1024 * 1024;
let active = false;
const cancelled = () => new DOMException('Cancelled', 'AbortError');

function fixedInput(input: CategoryPageInput): CategoryPageInput {
  if (!input || typeof input !== 'object' || !['game', 'guzheng'].includes(input.kind) ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.length > 200 ||
    !Number.isInteger(input.tonicMidi) || input.tonicMidi < 0 || input.tonicMidi > 127) throw Error('分类谱面的标题、类别或主音无效。');
  const doc = input.document;
  if (!doc || !Array.isArray(doc.notes) || input.kind === 'guzheng' && !doc.notes.length || doc.notes.length > 5000 ||
    !Array.isArray(doc.voices) || doc.voices.length < 1 || doc.voices.length > 8 ||
    !Number.isFinite(doc.durationSec) || doc.durationSec <= 0 || doc.durationSec > 600) throw Error('分类谱面支持10分钟内、最多5000个音符和8个声部；古筝谱需要已有音符。');
  if (input.kind === 'game' && (!Array.isArray(input.keyRows) || !input.keyRows.length || input.keyRows.length > 5000)) throw Error('按键谱需要1至5000个完整映射事件。');
  let encoded: string;
  try {encoded = JSON.stringify(input);} catch {throw Error('分类谱面输入无法读取。');}
  if (new TextEncoder().encode(encoded).length > MAX_INPUT) throw Error('分类谱面输入超过2 MiB，请缩短片段。');
  // Freeze exactly the supplied generated result before the asynchronous job.
  return JSON.parse(encoded) as CategoryPageInput;
}

export function removeJianpuMetadata(svg: string, documentId: string): string {
  return svg.replace(/<metadata>([^<]*)<\/metadata>/g, (_all, text: string) => {
    const parsed = new DOMParser().parseFromString(`<root>${text}</root>`, 'application/xml');
    if (parsed.querySelector('parsererror') || parsed.documentElement.childElementCount) throw Error('简谱来源标记无效。');
    let metadata: {format?: unknown; documentId?: unknown};
    try {metadata = JSON.parse(parsed.documentElement.textContent ?? '');} catch {throw Error('简谱来源标记无效。');}
    if (!metadata || metadata.format !== 'shengxu-jianpu-page-source/1' || metadata.documentId !== documentId) throw Error('简谱来源标记不匹配。');
    return '';
  });
}

/** Renders only the explicitly supplied generated category result. The full
 * event/source manifest belongs in the caller's ZIP, not in executable SVG. */
export async function renderCategoryPages(input: CategoryPageInput, signal?: AbortSignal): Promise<string[]> {
  if (signal?.aborted) throw cancelled();
  if (active) throw Error('已有分类谱面正在生成，请先完成或取消。');
  const fixed = fixedInput(input);
  active = true;
  try {
    return await new Promise<string[]>((resolve, reject) => {
      let worker: Worker | undefined, settled = false;
      const cleanup = () => {worker?.terminate(); clearTimeout(timer); signal?.removeEventListener('abort', cancel);};
      const fail = (error: Error) => {if (settled) return; settled = true; cleanup(); reject(error);};
      const cancel = () => fail(cancelled());
      const timer = setTimeout(() => fail(Error('分类谱面生成超过90秒，请缩短片段重试。')), 90000);
      try {worker = new Worker(new URL('./category-pages-worker.ts', import.meta.url), {type: 'module', name: 'astrune-category-pages'});}
      catch {fail(Error('浏览器无法启动本机分类谱面处理器。')); return;}
      signal?.addEventListener('abort', cancel, {once: true});
      worker.onerror = () => fail(Error('分类谱面生成失败，请检查已生成音符和速度设置。'));
      worker.onmessageerror = () => fail(Error('分类谱面返回了无效消息。'));
      worker.onmessage = event => {
        const message: unknown = event.data;
        try {
          if (!message || typeof message !== 'object' || Array.isArray(message)) throw Error('分类谱面返回了无效消息。');
          const value = message as {type?: unknown; pages?: unknown; message?: unknown};
          if (value.type === 'error' && Object.keys(value).sort().join(',') === 'message,type' && typeof value.message === 'string') throw Error(value.message.slice(0, 1000));
          if (value.type !== 'done' || Object.keys(value).sort().join(',') !== 'pages,type' ||
            !Array.isArray(value.pages) || value.pages.length < 1 || value.pages.length > 64) throw Error('分类谱面返回了无效页面。');
          let bytes = 0, sanitizedBytes = 0;
          const pages = value.pages.map((page: unknown, index) => {
            if (typeof page !== 'string' || (bytes += new TextEncoder().encode(page).length) > MAX_OUTPUT) throw Error('分类谱面超过8 MiB，未返回部分页面。');
            const cleaned = fixed.kind === 'guzheng' ? removeJianpuMetadata(page, fixed.document.id) : page;
            const safe = sanitizeNotationSvg(cleaned, `categoryp${index + 1}_`);
            if ((sanitizedBytes += new TextEncoder().encode(safe).length) > MAX_OUTPUT) throw Error('分类谱面超过8 MiB，未返回部分页面。');
            return safe;
          });
          if (signal?.aborted) throw cancelled();
          settled = true; cleanup(); resolve(pages);
        } catch (error) {fail(error instanceof Error ? error : Error('分类谱面返回了无效页面。'));}
      };
      if (signal?.aborted) {cancel(); return;}
      try {worker.postMessage(fixed);} catch {fail(Error('分类谱面输入无法传递到本机处理器。'));}
    });
  } finally {active = false;}
}
