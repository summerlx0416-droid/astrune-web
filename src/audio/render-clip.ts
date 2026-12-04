import type { Clip } from "../domain/model";
import { WorkbenchError } from "../domain/errors";

/** Internal render-view metadata; the persisted strict clip schema rejects it.
 * Keep original source, effects and fade clocks intact. A separate gain stage
 * only opens these half-open project-time windows after their full processing. */
export interface RenderWindow { startSec: number; endSec: number }
type RenderClip = Clip & { renderWindows?: RenderWindow[] };

export function clipRenderWindows(clip: Clip): RenderWindow[] | undefined {
  const windows = (clip as RenderClip).renderWindows;
  if (windows === undefined) return undefined;
  if (!Array.isArray(windows) || windows.length > 12)
    throw new WorkbenchError("invalid_params", "视频播放窗口无效");
  let cursor = -Infinity;
  for (const window of windows) {
    if (!window || !Number.isFinite(window.startSec) || !Number.isFinite(window.endSec) ||
      window.startSec < clip.startSec || window.endSec > clip.startSec + clip.durationSec ||
      window.endSec <= window.startSec || window.startSec < cursor)
      throw new WorkbenchError("invalid_params", "视频播放窗口超出固定原片段或发生重叠");
    cursor = window.endSec;
  }
  return windows;
}

export function withRenderWindows(clip: Clip, windows: RenderWindow[]): RenderClip {
  const result = { ...clip, renderWindows: windows.map(window => ({ ...window })) };
  clipRenderWindows(result);
  return result;
}
