import harp from '../../assets/export-v1/harp-small.svg?raw';
import {sanitizeNotationSvg} from './svg-safety';
import type {ScoreCategory} from './category-core';

const NS = 'http://www.w3.org/2000/svg';
const moon = (x: number, y: number, scale: number) => `<g transform="translate(${x} ${y}) scale(${scale})" stroke="#717b83" stroke-width=".7" fill="none"><circle r="12" fill="#f8f9f8"/><path d="M-4-11C5-8 7 6 0 12A12 12 0 0 0-4-11" fill="#d8dde0" stroke="none"/><circle cx="-4" cy="-3" r="3"/><circle cx="2" cy="5" r="2.1"/><circle cx="4" cy="-6" r="1.4"/></g>`;
/** Self-contained vectors: printing allows no remote images, fonts or executable SVG. */
function exportSeal(document: Document, x: number, y: number, size: number) {
  const seal = new DOMParser().parseFromString(harp, 'image/svg+xml').documentElement;
  seal.setAttribute('x', String(x)); seal.setAttribute('y', String(y));
  seal.setAttribute('width', String(size)); seal.setAttribute('height', String(size));
  seal.setAttribute('data-export-seal', 'lunar-harp-v1');
  const orbit = new DOMParser().parseFromString(`<svg xmlns="${NS}"><g transform="rotate(-24 128 128)" fill="none"><ellipse cx="128" cy="128" rx="108" ry="43" stroke="#77828c" stroke-width="1"/>${moon(236,128,1)}${moon(20,128,.67)}</g></svg>`, 'image/svg+xml').documentElement.firstElementChild!;
  seal.appendChild(orbit);
  return document.importNode(seal, true);
}

/** Frame the intact notation in its own viewport; no note, pitch or timing is edited. */
export async function finishScorePages(pages: readonly string[], category: ScoreCategory|'jianpu',signal?:AbortSignal): Promise<string[]> {
  let totalBytes = 0;
  const framed=pages.map((source, index) => {
    const document = new DOMParser().parseFromString(source, 'image/svg+xml');
    const notation = document.documentElement;
    if (document.querySelector('parsererror') || notation.localName !== 'svg') throw Error('谱面页面无效。');
    let output: Element;
    if (category === 'game') {
      // The game page already has an atlas frame; its central footer is reserved for the seal.
      output = notation;
      output.appendChild(exportSeal(document, 576, 1520, 48));
    } else {
      const label = category === 'piano' ? '钢琴谱 · PIANO SCORE' : category==='jianpu'?'简谱 · NUMBERED SCORE':'古筝谱 · GUZHENG SCORE';
      const frame = new DOMParser().parseFromString(`<svg xmlns="${NS}" viewBox="0 0 1200 1640" width="210mm" height="287mm" fill="none"><rect width="1200" height="1640" fill="white"/><rect x="18" y="18" width="1164" height="1604" stroke="#ccd3d8"/><rect x="25" y="25" width="1150" height="1590" stroke="#edf0f2"/><g fill="#626a73" font-family="Georgia,Microsoft YaHei,serif"><text x="50" y="56" font-size="14" letter-spacing="1">${label}</text><text x="1150" y="56" text-anchor="end" font-size="13">${String(index + 1).padStart(2,'0')} / ${String(pages.length).padStart(2,'0')}</text><text x="50" y="1594" font-size="16">星弦 · Astrune</text></g><path d="M50 73H1150M50 1558H1150" stroke="#dce1e6"/><path d="m600 68 2 5-2 5-2-5Z" fill="#a74731"/></svg>`, 'image/svg+xml').documentElement;
      const content = frame.ownerDocument.importNode(notation, true);
      // Verovio relies on SVG's default black fill for glyphs. The decorative frame
      // uses fill="none", so explicitly preserve the original default at this boundary.
      content.setAttribute('fill', notation.getAttribute('fill') ?? '#000');
      content.setAttribute('data-folio-content','true');
      content.setAttribute('x','50'); content.setAttribute('y','88'); content.setAttribute('width','1100'); content.setAttribute('height','1448'); content.setAttribute('preserveAspectRatio','xMidYMin meet');
      frame.appendChild(content);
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
    const safe = sanitizeNotationSvg(new XMLSerializer().serializeToString(output), `folio${index + 1}_`);
    totalBytes += new TextEncoder().encode(safe).length;
    if (totalBytes > 16 * 1024 * 1024) throw Error('谱面超过16 MiB，请缩短片段。');
    return safe;
  });
  if(!framed.length)return framed;
  const {addScoreWatermarks}=await import('./score-watermark');
  return addScoreWatermarks(framed,signal);
}
