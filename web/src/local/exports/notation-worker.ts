/// <reference lib="webworker" />
import {serializeMusicXml, type MusicXmlOptions} from '../../../../src/score/musicxml';
import type {NoteDocument} from '../../../../src/score/types';
const port = self as unknown as DedicatedWorkerGlobalScope;
const runtime = '/assets/runtime-local/exports/verovio-6.3.0-425dd7b6/';
let started = false;
port.onmessage = async (event: MessageEvent<{document: NoteDocument; options: MusicXmlOptions}>) => {
  if (started) return;
  started = true; let toolkit: {destroy(): void} | undefined;
  try {
    const written = serializeMusicXml(event.data.document, event.data.options);
    if (new TextEncoder().encode(written.xml).length > 4 * 1024 * 1024 || written.manifest.measureCount > 1024) throw Error('谱面过长，请缩短片段或减少音符后重试。');
    const [module, proxy] = await Promise.all([import(/* @vite-ignore */ runtime + 'verovio-module.mjs'), import(/* @vite-ignore */ runtime + 'verovio.mjs')]);
    const engine = await module.default();
    const vrv = new proxy.VerovioToolkit(engine); toolkit = vrv;
    if (!/^6\.3\.0(?:[-+.]|$)/.test(vrv.getVersion())) throw Error('本机谱面引擎版本不匹配。');
    vrv.setOptions({inputFrom: 'musicxml', pageWidth: 2100, pageHeight: 2970, scale: 40,
      pageMarginTop: 60, pageMarginBottom: 60, pageMarginLeft: 60, pageMarginRight: 60,
      adjustPageHeight: false, breaks: 'auto', font: 'Leipzig', fontFallback: 'Leipzig',
      smuflTextFont: 'none', fontTextLiberation: false, svgViewBox: true, footer: 'none'});
    if (!vrv.loadData(written.xml)) throw Error('本机谱面引擎无法读取当前谱面。');
    const count = vrv.getPageCount();
    if (!Number.isSafeInteger(count) || count < 1 || count > 64) throw Error('本机谱面最多支持 64 页，请缩短片段后重试。');
    const pages: string[] = []; let bytes = 0;
    for (let page = 1; page <= count; page++) {
      const svg: unknown = vrv.renderToSVG(page, false);
      if (typeof svg !== 'string') throw Error('本机谱面引擎返回无效页面。');
      bytes += new TextEncoder().encode(svg).length;
      if (bytes > 16 * 1024 * 1024) throw Error('本机谱面结果过大，请缩短片段后重试。');
      pages.push(svg);
    }
    vrv.destroy(); toolkit = undefined;
    port.postMessage({type: 'done', xml: written.xml, pages});
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 2000) : '本机谱面生成失败。';
    port.postMessage({type: 'error', message});
  } finally {try {toolkit?.destroy();} catch {/* Worker termination frees WASM memory even if cleanup fails. */} port.close();}
};
