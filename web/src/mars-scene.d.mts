export type SceneMode = 'notes' | 'game' | 'piano' | 'guzheng';
export interface MarsSceneController {setPaused(value: boolean): void; setMode(value: SceneMode): void; reset(): void; dispose(): void;}
export function mountMarsScene(host: HTMLElement, options: {paused: boolean; mode: SceneMode; compact?: boolean; onState(state: 'ready' | 'fallback'): void}): MarsSceneController;
