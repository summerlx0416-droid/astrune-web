import template from '../../assets/watermark-v3/astrune-score-watermark-v3.svg?raw';
import {sanitizeNotationSvg} from './svg-safety';
import {addScorePaper,paperImage} from './score-paper';
import {byteLength, nextScorePage, prepareScorePages, SCORE_PAGE_BYTES, SCORE_PAGE_MAX_CHARS} from './score-page-budget';
import {validatedPageBytes} from './validated-score-pages';

const parser = new DOMParser();
// Exact fixed build assets only. A data URL supplied by a score is never trusted by its MIME alone.
export const watermarkImages:ReadonlySet<string>=new Set([paperImage,...[...parser.parseFromString(template,'image/svg+xml').querySelectorAll('image')].map(image=>image.getAttribute('href')!)]);
let trustedTemplate: Element | undefined;

function viewBox(svg:SVGSVGElement){
  const values=svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if(!values||values.length!==4||values.some(v=>!Number.isFinite(v))||values[2]<=0||values[3]<=0)throw Error('谱面尺寸无效。');
  return values;
}

function musicBottom(svg:SVGSVGElement):number {
  const declared=Number(svg.getAttribute('data-notation-bottom'));
  if(svg.hasAttribute('data-notation-bottom')&&Number.isFinite(declared)&&declared>0)return declared;
  const content=svg.querySelectorAll<SVGGraphicsElement>('.system,[data-notation-content]');
  const inverse=svg.getScreenCTM()?.inverse();
  if(!content.length||!inverse)return viewBox(svg)[3];
  let bottom=0;
  for(const node of content){
    const box=node.getBBox(),matrix=node.getScreenCTM();if(!matrix)continue;
    for(const x of [box.x,box.x+box.width])for(const y of [box.y,box.y+box.height]){
      const point=new DOMPoint(x,y).matrixTransform(matrix).matrixTransform(inverse);bottom=Math.max(bottom,point.y);
    }
  }
  return bottom;
}

function waitForFonts(signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve,reject)=>{
      const cancel=()=>{signal?.removeEventListener('abort',cancel);reject(new DOMException('Cancelled','AbortError'));};
      if(signal?.aborted){cancel();return;}
      signal?.addEventListener('abort',cancel,{once:true});
      document.fonts.ready.then(()=>{signal?.removeEventListener('abort',cancel);resolve();},error=>{signal?.removeEventListener('abort',cancel);reject(error);});
  });
}

/** This mark occupies only the unused space below the engraved rows. */
function addLibraryMark(target: SVGSVGElement, end: number): Element | undefined {
  const [left, top, width, height] = viewBox(target), gap = width * .065;
  const limit = top + height - width * .1, start = Math.max(end + gap, top + height * .25);
  const available = limit - start;
  if (available < width * .24) return;
  trustedTemplate ??= parser.parseFromString(sanitizeNotationSvg(template, 'library_', watermarkImages), 'image/svg+xml').documentElement;
  const size = Math.min(width * .84, available / .9), mark = target.ownerDocument.importNode(trustedTemplate, true);
  mark.setAttribute('x', String(left + (width - size) / 2)); mark.setAttribute('y', String(start + (available - size * .9) / 2));
  mark.setAttribute('width', String(size)); mark.setAttribute('height', String(size * .9));
  mark.setAttribute('data-score-watermark', 'astrune-library-v3'); mark.setAttribute('data-music-bottom', end.toFixed(2));
  mark.setAttribute('data-clearance', gap.toFixed(2));
  target.appendChild(mark);
  return mark;
}

export async function addScoreWatermarks(
  pages: readonly string[], signal?: AbortSignal,
  frame: (root: SVGSVGElement, index: number) => SVGSVGElement = root => root,
): Promise<string[]> {
  // Validate untrusted notation before it can be attached. Each page keeps its own glyph IDs.
  const output = [...pages];
  const notationBytes = validatedPageBytes(pages, output) ??
    await prepareScorePages(output, (source, index) => sanitizeNotationSvg(source, `folio${index + 1}_`), signal);
  let remaining = SCORE_PAGE_BYTES - notationBytes;
  // A standalone SVG must carry its own images. Budget for the complete book before adding them.
  const detailed = pages.length * (template.length + paperImage.length + 16 * 1024) <= remaining;
  const host = detailed ? document.createElement('div') : undefined;
  const surface = host?.attachShadow({mode:'closed'});
  if (host) {
    host.setAttribute('aria-hidden','true'); host.inert = true;
    host.style.cssText='position:fixed;left:-20000px;top:0;width:1200px;visibility:hidden;pointer-events:none;contain:layout style;';
    document.body.appendChild(host);
  }
  const serializer = new XMLSerializer();
  try {
    for (let index = 0; index < output.length; index++) {
      await nextScorePage(signal);
      const safe = output[index], safeBytes = byteLength(safe);
      const notation = parser.parseFromString(safe,'image/svg+xml').documentElement as unknown as SVGSVGElement;
      const root = frame(notation, index), target = root.querySelector<SVGSVGElement>('svg[data-folio-content]') ?? root;
      let end: number | undefined;
      const style = root.getAttribute('style');
      if (surface) {
        root.style.width = '1200px'; root.style.height = 'auto';
        surface.appendChild(root);
        if (index === 0) await waitForFonts(signal);
        end = musicBottom(target);
      }
      // Only one page enters the measurement surface. Plain-paper books need no live layout.
      const paper = addScorePaper(root, target, end);
      const mark = end === undefined ? undefined : addLibraryMark(target, end);
      if (surface) {
        root.remove();
        if (style === null) root.removeAttribute('style'); else root.setAttribute('style', style);
      }
      let result = serializer.serializeToString(root), extra = byteLength(result) - safeBytes;
      if (detailed && (extra > remaining || result.length > SCORE_PAGE_MAX_CHARS)) {
        mark?.remove();
        paper.querySelector('image')?.remove();
        paper.querySelector('[data-reading-wash]')?.remove();
        paper.setAttribute('data-score-paper','warm-plain');
        result = serializer.serializeToString(root); extra = byteLength(result) - safeBytes;
      }
      // Reserve every remaining note page before spending bytes on optional artwork.
      if (extra <= remaining && result.length <= SCORE_PAGE_MAX_CHARS) {
        output[index] = result;
        remaining -= extra;
      }
    }
    return output;
  } finally {host?.remove();}
}
