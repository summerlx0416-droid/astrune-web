const QUARTER_METRONOME = '\uECA5';

/** Verovio emits the SMuFL metronome-quarter character as live Leipzig text,
 * while the actual score glyphs are embedded paths. Without a text font that
 * one character becomes a missing-glyph box. Use ordinary BPM text only for
 * the exact quarter-note tempo context verified against the unchanged XML. */
export function normalizeMetronomeDisplay(svg: string, musicXml: string): string {
  // Keep declarations intact so the existing SVG sanitizer can reject them;
  // parsing and reserializing first must never erase a security boundary.
  if (/<!DOCTYPE|<!ENTITY/i.test(svg) || /<!DOCTYPE|<!ENTITY/i.test(musicXml)) return svg;
  if (!svg.includes(QUARTER_METRONOME)) return svg;
  const parser = new DOMParser(), xml = parser.parseFromString(musicXml, 'application/xml');
  if (xml.querySelector('parsererror')) return svg;
  const quarterTempos = new Set<number>();
  for (const metronome of xml.querySelectorAll('metronome')) {
    const units = metronome.querySelectorAll('beat-unit'), values = metronome.querySelectorAll('per-minute');
    if (units.length !== 1 || units[0].textContent?.trim() !== 'quarter' ||
      values.length !== 1 || metronome.querySelector('beat-unit-dot, metronome-relation')) continue;
    const text = values[0].textContent?.trim() ?? '', value = Number(text);
    if (/^\d+(?:\.\d+)?$/.test(text) && Number.isFinite(value) && value > 0) quarterTempos.add(value);
  }
  if (!quarterTempos.size) return svg;
  const parsed = parser.parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) return svg;
  let changed = false;
  for (const text of parsed.querySelectorAll('g.tempo text')) {
    const match = text.textContent?.replace(/\s/g, '').match(/^\uECA5=(\d+(?:\.\d+)?)$/);
    if (!match || !quarterTempos.has(Number(match[1]))) continue;
    const leaves = [...text.querySelectorAll('tspan')].filter(node => node.childElementCount === 0);
    const symbols = leaves.filter(node => node.textContent === QUARTER_METRONOME);
    const value = leaves.find(node => node.textContent?.trim() === match[1]);
    const size = value?.getAttribute('font-size');
    if (symbols.length !== 1 || !size || !/^\d+(?:\.\d+)?(?:px)?$/.test(size)) continue;
    symbols[0].textContent = 'BPM';
    symbols[0].setAttribute('font-family', 'Arial, sans-serif');
    symbols[0].setAttribute('font-size', size);
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(parsed.documentElement) : svg;
}
