/** Playback position shared with the melody star chart, without re-rendering the page heading. */
export type StarCueSource = 'score' | 'notes' | 'convert';
const cues = new Map<StarCueSource, {playing: boolean; positionSec: number; at: number}>();
const listeners = new Set<() => void>();

export function publishStarCue(source: StarCueSource, playing: boolean, positionSec: number) {
  const previous = cues.get(source);
  cues.set(source, {playing, positionSec, at: performance.now()});
  if (previous?.playing !== playing) listeners.forEach(listener => listener());
}
/** Players report every ~100 ms; the chart extrapolates between reports for a smooth playhead. */
export function readStarCue(sources: readonly StarCueSource[]) {
  for (const source of sources) {const cue = cues.get(source); if (cue?.playing) return {playing: true, positionSec: cue.positionSec + Math.min(.2, (performance.now() - cue.at) / 1000)};}
  return null;
}
export function subscribeStarCue(listener: () => void) {listeners.add(listener); return () => {listeners.delete(listener);};}
