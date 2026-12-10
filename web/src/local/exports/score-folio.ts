import harp from '../../assets/export-v1/harp-small.svg?raw';
import type {ScoreCategory} from './category-core';
import {checkPageCount} from './score-page-budget';
import {sanitizeNotationSvg} from './svg-safety';

const NS = 'http://www.w3.org/2000/svg';
const moon = (x: number, y: number, scale: number) => `<g transform="translate(${x} ${y}) scale(${scale})" stroke="#717b83" stroke-width=".7" fill="none"><circle r="12" fill="#f8f9f8"/><path d="M-4-11C5-8 7 6 0 12A12 12 0 0 0-4-11" fill="#d8dde0" stroke="none"/><circle cx="-4" cy="-3" r="3"/><circle cx="2" cy="5" r="2.1"/><circle cx="4" cy="-6" r="1.4"/></g>`;
let sealTemplate: Element | undefined;
/** One validated vector master for the footer of every page. */
function exportSeal(document: Document, x: number, y: number, size: number) {
  if (!sealTemplate) {
    const source = new DOMParser().parseFromString(harp, 'image/svg+xml').documentElement;
    const orbit = new DOMParser().parseFromString(`<svg xmlns="${NS}"><g transform="rotate(-24 128 128)" fill="none"><ellipse cx="128" cy="128" rx="108" ry="43" stroke="#77828c" stroke-width="1"/>${moon(236,128,1)}${moon(20,128,.67)}</g></svg>`, 'image/svg+xml').documentElement.firstElementChild!;
    source.appendChild(orbit);
    const safe = sanitizeNotationSvg(new XMLSerializer().serializeToString(source), 'harp_');
    sealTemplate = new DOMParser().parseFromString(safe, 'image/svg+xml').documentElement;
  }
  const seal = document.importNode(sealTemplate, true);
  seal.setAttribute('x', String(x)); seal.setAttribute('y', String(y));
  seal.setAttribute('width', String(size)); seal.setAttribute('height', String(size));
  seal.setAttribute('data-export-seal', 'lunar-harp-v1');
  return seal;
}

/** Only validated notation enters this frame. Decorations use fixed local artwork. */
function framePage(notation: SVGSVGElement, index: number, count: number, category: ScoreCategory|'jianpu'): SVGSVGElement {
  let output: SVGSVGElement;
  if (category === 'game') {
    // The game page already has an atlas frame; its central footer is reserved for the seal.
    output = notation;
    output.appendChild(exportSeal(notation.ownerDocument, 576, 1520, 48));
  } else {
    const label = category === 'piano' ? '钢琴谱 · PIANO SCORE' : category==='jianpu'?'简谱 · NUMBERED SCORE':'古筝谱 · GUZHENG SCORE';
    const frame = new DOMParser().parseFromString(`<svg xmlns="${NS}" viewBox="0 0 1200 1640" width="210mm" height="287mm" fill="none" preserveAspectRatio="xMidYMid meet"><rect width="1200" height="1640" fill="white"/><rect x="18" y="18" width="1164" height="1604" stroke="#ccd3d8"/><rect x="25" y="25" width="1150" height="1590" stroke="#edf0f2"/><g fill="#626a73" font-family="Georgia,Microsoft YaHei,serif"><text x="50" y="56" font-size="14" letter-spacing="1">${label}</text><text x="1150" y="56" text-anchor="end" font-size="13">${String(index + 1).padStart(2,'0')} / ${String(count).padStart(2,'0')}</text><text x="50" y="1594" font-size="16">星弦 · Astrune</text></g><path d="M50 73H1150M50 1558H1150" stroke="#dce1e6"/><path d="m600 68 2 5-2 5-2-5Z" fill="#a74731"/></svg>`, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
    // Verovio relies on SVG's default black fill for glyphs. The decorative frame
    // uses fill="none", so explicitly preserve the original default at this boundary.
    notation.setAttribute('fill', notation.getAttribute('fill') ?? '#000');
    notation.setAttribute('data-folio-content','true');
    notation.setAttribute('x','50'); notation.setAttribute('y','88'); notation.setAttribute('width','1100'); notation.setAttribute('height','1448'); notation.setAttribute('preserveAspectRatio','xMidYMin meet');
    frame.appendChild(notation);
    frame.appendChild(exportSeal(frame.ownerDocument, 950, 1568, 42));
    output = frame;
  }
  // Keep the domain in the SVG artwork so downloads and printed pages match.
  const domain = output.ownerDocument.createElementNS(NS, 'text');
  domain.setAttribute('data-score-domain', 'true');
  domain.setAttribute('x', category === 'game' ? '1136' : '1150');
  domain.setAttribute('y', category === 'game' ? '1567' : '1594');
  domain.setAttribute('text-anchor', 'end');
  domain.setAttribute('font-family', 'Georgia,serif');
  domain.setAttribute('font-size', category === 'game' ? '12' : '14');
  domain.setAttribute('fill', '#71695d');
  domain.textContent = 'asavingtoken.com';
  output.appendChild(domain);
  return output;
}

export async function finishScorePages(pages: readonly string[], category: ScoreCategory|'jianpu',signal?:AbortSignal): Promise<string[]> {
  signal?.throwIfAborted();
  if (!pages.length) return [];
  checkPageCount(pages);
  const {addScoreWatermarks} = await import('./score-watermark');
  return addScoreWatermarks(pages, signal, (notation, index) => framePage(notation, index, pages.length, category));
}
