export type StarMode = 'melody' | 'game' | 'piano' | 'guzheng' | 'wave';
export interface StarNote {pitch: number; startSec: number; durationSec: number; velocity?: number}
export interface StarPlateSpec {id: string; mode: StarMode; notes: readonly StarNote[]; anchor?: HTMLElement; limit?: number; idle?: boolean; dim?: boolean; hideUnfocused?: boolean}
export interface StarScoreController {
  setActive?(active: boolean): void;
  setPlate(id: string, update: {mode?: StarMode; notes?: readonly StarNote[]}): void;
  setFocus(id: string | null): void;
  pointClient?(clientX: number, clientY: number, pointerType?: string): void;
  leavePointer?(): void;
  wake(): void;
  dispose(): void;
}
export function mountStarScore(host: HTMLElement, options: {
  plates: StarPlateSpec[]; interactive?: boolean; still?: boolean; compact?: boolean;
  pitchName?(pitch: number): string; cue?(): {playing: boolean; positionSec: number} | null; onState?(state: 'ready' | 'fallback'): void;
}): StarScoreController;
