/// <reference lib="webworker" />
import {serializeMusicXml, type MusicXmlOptions} from '../../../../src/score/musicxml';
import type {NoteDocument} from '../../../../src/score/types';
import {quantizeForScore, validateNoteDocument} from '../../../../src/score/notes';
import {addPageBytes, byteLength, checkPianoInput, SCORE_PAGE_LIMIT} from './score-page-budget';
const port = self as unknown as DedicatedWorkerGlobalScope;
// A fully qualified same-origin URL also loads the staged public files in Vite dev.
const runtime = new URL('/assets/runtime-local/exports/verovio-6.3.0-425dd7b6/', port.location.origin).href;
let started = false;
port.onmessage = async (event: MessageEvent<{document: NoteDocument; options: MusicXmlOptions}>) => {
  if (started) return;
  started = true; let toolkit: {destroy(): void} | undefined;
  try {
    const {document, options} = event.data;
    checkPianoInput(document);
    if (byteLength(JSON.stringify(event.data)) > 4 * 1024 * 1024) throw Error('五线谱输入超过 4 MiB。');
    validateNoteDocument(document);
    const engraved = document.score ? document : quantizeForScore(document, 240).document;
    const {xml, manifest: {measureCount}} = serializeMusicXml(engraved, options);
    if (byteLength(xml) > 4 * 1024 * 1024 || measureCount > 1024) throw Error('五线谱超过 1024 小节或 4 MiB MusicXML。');
    const [module, proxy] = await Promise.all([import(/* @vite-ignore */ runtime + 'verovio-module.mjs'), import(/* @vite-ignore */ runtime + 'verovio.mjs')]);
    const engine = await module.default();
    const vrv = new proxy.VerovioToolkit(engine); toolkit = vrv;
    if (!/^6\.3\.0(?:[-+.]|$)/.test(vrv.getVersion())) throw Error('本机谱面引擎版本不匹配。');
    vrv.setOptions({inputFrom: 'musicxml', pageWidth: 2100, pageHeight: 2970, scale: 40,
      pageMarginTop: 60, pageMarginBottom: 60, pageMarginLeft: 60, pageMarginRight: 60,
      adjustPageHeight: false, breaks: 'auto', font: 'Leipzig', fontFallback: 'Leipzig',
      smuflTextFont: 'none', fontTextLiberation: false, svgViewBox: true, footer: 'none'});
    if (!vrv.loadData(xml)) throw Error('本机谱面引擎无法读取当前谱面。');
    const count = vrv.getPageCount();
    if (!Number.isSafeInteger(count) || count < 1 || count > SCORE_PAGE_LIMIT) throw Error('本机谱面最多支持 64 页，请缩短片段后重试。');
    const pages: string[] = []; let bytes = 0;
    for (let page = 1; page <= count; page++) {
      const svg: unknown = vrv.renderToSVG(page, false);
      if (typeof svg !== 'string') throw Error('本机谱面引擎返回无效页面。');
      bytes = addPageBytes(bytes, svg);
      pages.push(svg);
    }
    vrv.destroy(); toolkit = undefined;
    port.postMessage({type: 'done', xml, pages});
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 2000) : '本机谱面生成失败。';
    port.postMessage({type: 'error', message});
  } finally {try {toolkit?.destroy();} catch {/* Worker termination frees WASM memory even if cleanup fails. */} port.close();}
};
