import type {NoteDocument} from '../../../../src/score/types';

export const SCORE_PAGE_LIMIT = 64;
export const SCORE_PAGE_BYTES = 16 * 1024 * 1024;
// Same per-document parse bound as sanitizeNotationSvg, independent of the book's size.
export const SCORE_PAGE_MAX_CHARS = 8 * 1024 * 1024;
const encoder = new TextEncoder();

/** The complete schema, including any existing grid, is validated in the worker. */
export function checkPianoInput(document: NoteDocument): void {
  if (!document || !Array.isArray(document.notes) || document.notes.length > 5000 ||
      !Array.isArray(document.voices) || document.voices.length > 8 ||
      !Array.isArray(document.pedal) || document.pedal.length > 10000 ||
      !Number.isFinite(document.durationSec) || document.durationSec > 600 ||
      (document.score !== undefined && (!Array.isArray(document.score?.notes) || document.score.notes.length > 5000))) {
    throw Error('本机五线谱支持 10 分钟内、最多 5000 个音符和 8 个声部。');
  }
}

export function checkPageCount(pages: unknown): asserts pages is string[] {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > SCORE_PAGE_LIMIT) {
    throw Error('本机谱面需要 1 至 64 页，未返回部分页面。');
  }
  if (pages.some(page => typeof page !== 'string')) throw Error('本机谱面引擎返回了无效的 SVG 页面。');
}

export const byteLength = (text: string) => encoder.encode(text).byteLength;

export function addPageBytes(total: number, page: unknown): number {
  if (typeof page !== 'string') throw Error('本机谱面引擎返回了无效的 SVG 页面。');
  if (page.length > SCORE_PAGE_MAX_CHARS) throw Error('单页 SVG 超出可处理的大小。');
  const next = total + byteLength(page);
  if (next > SCORE_PAGE_BYTES) throw Error('完整谱面的 SVG 总量超过 16 MiB。');
  return next;
}

/** Let input, painting and cancellation run between pages. */
export async function nextScorePage(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}

/** Replace the caller-owned strings as they are processed, retaining one set of pages. */
export async function prepareScorePages(pages: string[], prepare: (page: string, index: number) => string | Promise<string>, signal?: AbortSignal): Promise<number> {
  checkPageCount(pages);
  let inputBytes = 0, outputBytes = 0;
  for (let index = 0; index < pages.length; index++) {
    if (index) await nextScorePage(signal);
    signal?.throwIfAborted();
    inputBytes = addPageBytes(inputBytes, pages[index]);
    const safe = await prepare(pages[index], index);
    outputBytes = addPageBytes(outputBytes, safe);
    pages[index] = safe;
  }
  return outputBytes;
}
