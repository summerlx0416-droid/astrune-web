/** Lightweight local reference timbres. These are synthesized sounds, not
 * recorded piano/guzheng samples or any game's original instrument sounds. */
export type ScoreToneKind = 'piano' | 'guzheng' | 'game';
export interface ScorePlaybackEvent {
  pitch: number;
  startSec: number;
  durationSec: number;
  /** Linear performance velocity, 0..1, matching PerformanceNote. */
  velocity?: number;
}
export interface ScorePlaybackInput {
  events: readonly ScorePlaybackEvent[];
  durationSec: number;
  kind: ScoreToneKind;
}
export interface ScorePlaybackState {
  positionSec: number;
  durationSec: number;
  playing: boolean;
  preparing: boolean;
  kind?: ScoreToneKind;
  error?: string;
}
/** Game scores record a 0.05 s key press, but a plucked lyre keeps sounding. For listening only, each
 * note rings until its key is pressed again or 1.5 s pass, so no more voices sound than there are keys. */
export function ringUntilRepeat(events: readonly ScorePlaybackEvent[], durationSec: number): ScorePlaybackEvent[] {
  const sorted = [...events].sort((a, b) => a.startSec - b.startSec), next = new Map<number, number>(), result: ScorePlaybackEvent[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const event = sorted[i], until = Math.min(next.get(event.pitch) ?? Infinity, event.startSec + 1.5, durationSec);
    result[i] = {pitch: event.pitch, startSec: event.startSec, velocity: event.velocity, durationSec: Math.max(event.durationSec, until - event.startSec)};
    next.set(event.pitch, event.startSec);
  }
  return result;
}
type FixedEvent = Required<ScorePlaybackEvent>;
interface FixedInput {events: FixedEvent[]; durationSec: number; kind: ScoreToneKind; polyphony: number}
interface Voice {oscillator: OscillatorNode; gain: GainNode; filter: BiquadFilterNode; start: number; end: number}
const MAX_NOTES = 5000, MAX_SECONDS = 300, MAX_POLYPHONY = 32;
const LOOKAHEAD_SEC = .12, TICK_MS = 25, MAX_QUEUED_VOICES = 64, MAX_NEW_VOICES = 32;
const MIN_GAIN = .00001;

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Copies caller data before any async operation, so later editor changes
 * cannot change the fixed score that the visitor chose to hear. */
function fixInput(input: ScorePlaybackInput): FixedInput {
  requireValue(input && typeof input === 'object', '缺少可播放乐谱');
  requireValue(['piano', 'guzheng', 'game'].includes(input.kind), '不支持的模拟乐器');
  requireValue(Number.isFinite(input.durationSec) && input.durationSec > 0 && input.durationSec <= MAX_SECONDS, '模拟演奏时长必须大于0且不超过300秒');
  requireValue(Array.isArray(input.events) && input.events.length > 0 && input.events.length <= MAX_NOTES, '模拟演奏需要1至5000个音符');
  const events = input.events.map(event => {
    requireValue(event && typeof event === 'object', '音符事件无效');
    const {pitch, startSec, durationSec} = event, velocity = event.velocity ?? .8;
    requireValue(Number.isInteger(pitch) && pitch >= 0 && pitch <= 127, '音高必须是0至127的整数');
    requireValue(Number.isFinite(startSec) && startSec >= 0 && Number.isFinite(durationSec) && durationSec > 0, '音符起点与时长必须是有效秒数');
    requireValue(startSec + durationSec <= input.durationSec + 1e-9, '音符超出固定乐谱时长');
    requireValue(Number.isFinite(velocity) && velocity >= 0 && velocity <= 1, '力度必须在0至1之间');
    return {pitch, startSec, durationSec, velocity};
  }).sort((a, b) => a.startSec - b.startSec);
  const boundaries = events.filter(event => event.velocity > 0).flatMap(event => [{time: event.startSec, change: 1}, {time: event.startSec + event.durationSec, change: -1}]);
  boundaries.sort((a, b) => a.time - b.time || a.change - b.change);
  let active = 0, polyphony = 0;
  for (const boundary of boundaries) {active += boundary.change; polyphony = Math.max(polyphony, active);}
  requireValue(polyphony <= MAX_POLYPHONY, '此乐谱超过32音同时发声，请先减少声部或和弦；尚未开始播放');
  return {events, durationSec: input.durationSec, kind: input.kind, polyphony: Math.max(1, polyphony)};
}

export class ScorePlayer {
  private input?: FixedInput;
  private state: ScorePlaybackState = Object.freeze({positionSec: 0, durationSec: 0, playing: false, preparing: false});
  private readonly listeners = new Set<() => void>();
  private observer?: (state: ScorePlaybackState) => void;
  private context?: AudioContext;
  private master?: GainNode;
  private readonly waves = new Map<ScoreToneKind, PeriodicWave>();
  private readonly voices = new Set<Voice>();
  private readonly closing = new Set<Promise<void>>();
  private timer?: number;
  private generation = 0;
  private disposed = false;
  private origin = 0;
  private position = 0;
  private pending: FixedEvent[] = [];
  private next = 0;
  private lastNotification = 0;
  private maxScheduledVoices = 0;

  getSnapshot = (): ScorePlaybackState => this.state;
  get snapshot(): ScorePlaybackState {return this.state;}
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {this.listeners.delete(listener);};
  };
  /** Operational diagnostics for resource verification, not product UI copy. */
  get diagnostics() {
    return {scheduledVoices: this.voices.size, activeNodes: this.voices.size * 3 + (this.master ? 1 : 0),
      timerActive: this.timer !== undefined, contextState: this.context?.state ?? 'none', maxScheduledVoices: this.maxScheduledVoices};
  }

  /** Resolves once playback starts, not when the complete score finishes. */
  async play(input: ScorePlaybackInput, onState?: (state: ScorePlaybackState) => void): Promise<void> {
    requireValue(!this.disposed, '播放器已释放，请重新打开模拟演奏');
    this.observer = onState;
    this.generation++;
    this.silence();
    void this.closeContext();
    this.position = 0;
    this.input = undefined;
    try {this.input = fixInput(input);}
    catch (error) {this.publish({kind: undefined, positionSec: 0, durationSec: 0, playing: false, preparing: false, error: this.errorText(error)}); throw error;}
    await this.begin();
  }

  pause(): void {
    if (this.disposed) return;
    this.position = this.currentPosition();
    this.generation++;
    this.silence();
    this.publish({playing: false, preparing: false, positionSec: this.position});
  }

  async resume(): Promise<void> {
    requireValue(!this.disposed, '播放器已释放，请重新打开模拟演奏');
    requireValue(this.input, '请先选择已经生成的乐谱');
    if (this.state.playing || this.state.preparing) return;
    if (this.position >= this.input.durationSec) this.position = 0;
    await this.begin();
  }

  async seek(positionSec: number): Promise<void> {
    requireValue(!this.disposed && this.input, '请先选择已经生成的乐谱');
    requireValue(Number.isFinite(positionSec) && positionSec >= 0 && positionSec <= this.input.durationSec, '播放位置超出乐谱范围');
    const resume = this.state.playing || this.state.preparing;
    this.generation++;
    this.silence();
    this.position = positionSec;
    this.publish({playing: false, preparing: false, positionSec});
    if (resume && positionSec < this.input.durationSec) await this.begin();
  }

  async stop(): Promise<void> {
    this.generation++;
    this.silence();
    this.position = 0;
    this.publish({positionSec: 0, playing: false, preparing: false, error: undefined});
    await this.closeContext();
    await Promise.all([...this.closing]);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.stop();
    this.input = undefined;
    this.pending = [];
    this.observer = undefined;
    this.listeners.clear();
  }

  private currentPosition(): number {
    return this.state.playing && this.context && this.input
      ? Math.min(this.input.durationSec, Math.max(0, this.context.currentTime - this.origin)) : this.position;
  }

  private async begin(): Promise<void> {
    const fixed = this.input!;
    const generation = ++this.generation;
    this.publish({kind: fixed.kind, durationSec: fixed.durationSec, positionSec: this.position, playing: false, preparing: true, error: undefined});
    try {
      let context = this.context;
      if (!context || context.state === 'closed') {
        const Constructor = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
        requireValue(Constructor, '浏览器不支持本机音频播放');
        context = new Constructor({latencyHint: 'interactive'});
        this.context = context;
        this.master = context.createGain();
        // Normalized periodic waves and a fixed maximum simultaneous count
        // keep the sum below clipping, without a heavyweight effects graph.
        this.master.gain.value = .72 / fixed.polyphony;
        this.master.connect(context.destination);
      }
      await context.resume();
      // A late Safari/permission resume belongs to the generation that
      // requested it. It must not schedule the next score or undo pause.
      if (generation !== this.generation || this.disposed || context !== this.context) return;
      requireValue(context.state === 'running', '浏览器尚未允许播放，请点击模拟演奏重试');
      this.pending = fixed.events.filter(event => event.startSec + event.durationSec > this.position);
      this.next = 0;
      this.origin = context.currentTime + .01 - this.position;
      this.lastNotification = 0;
      this.publish({playing: true, preparing: false, positionSec: this.position});
      this.tick();
      if (this.state.playing) this.timer = window.setInterval(() => this.tick(), TICK_MS);
    } catch (error) {
      if (generation !== this.generation || this.disposed) return;
      this.fail(error);
      throw error;
    }
  }

  private tick(): void {
    const context = this.context, fixed = this.input;
    if (!context || !fixed || !this.state.playing) return;
    try {
      requireValue(context.state === 'running', '音频播放已被浏览器中断，请重新点击播放');
      const position = this.currentPosition(), horizon = position + LOOKAHEAD_SEC;
      let created = 0;
      while (this.next < this.pending.length && this.pending[this.next].startSec <= horizon && this.voices.size < MAX_QUEUED_VOICES && created < MAX_NEW_VOICES) {
        const event = this.pending[this.next];
        // Zero velocity explicitly means silence, so it does not consume a
        // sounding voice or turn the exponential envelope's floor into audio.
        if (event.velocity === 0) {this.next++; created++; continue;}
        // Never silently skip score notes after throttled background timers
        // or a device that cannot meet this score's scheduling density.
        requireValue(event.startSec + event.durationSec > position, '设备未能及时安排全部音符，演奏已停止；请减少声部或缩短乐谱后重试');
        this.schedule(event, fixed.kind, context);
        this.next++;
        created++;
      }
      this.position = position;
      if (position >= fixed.durationSec) {
        this.silence();
        this.publish({positionSec: fixed.durationSec, playing: false, preparing: false});
        void this.closeContext();
      } else if (performance.now() - this.lastNotification >= 100) {
        this.lastNotification = performance.now();
        this.publish({positionSec: position});
      }
    } catch (error) {this.fail(error);}
  }

  private wave(kind: ScoreToneKind, context: AudioContext): PeriodicWave {
    const existing = this.waves.get(kind);
    if (existing) return existing;
    const harmonics = kind === 'piano' ? [0, 1, .28, .13, .06, .025] : kind === 'guzheng'
      ? [0, 1, .64, .32, .2, .12, .06, .045, .02] : [0, 1, .05, .3, .025, .1, .01, .035];
    const wave = context.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics));
    this.waves.set(kind, wave);
    return wave;
  }

  private schedule(event: FixedEvent, kind: ScoreToneKind, context: AudioContext): void {
    const start = Math.max(context.currentTime + .002, this.origin + event.startSec);
    const end = this.origin + event.startSec + event.durationSec;
    requireValue(end > start, '音符时间过密，设备无法完成本次模拟演奏');
    const age = Math.max(0, start - this.origin - event.startSec), remaining = end - start;
    const oscillator = context.createOscillator(), gain = context.createGain(), filter = context.createBiquadFilter();
    const voice: Voice = {oscillator, gain, filter, start, end};
    this.voices.add(voice);
    this.maxScheduledVoices = Math.max(this.maxScheduledVoices, this.voices.size);
    try {
      const decay = kind === 'piano' ? 1.35 : kind === 'guzheng' ? .72 : 2.4;
      const amplitude = Math.max(MIN_GAIN, event.velocity * .92 * Math.exp(-age / decay));
      const attack = Math.min(.006, remaining * .2), release = Math.min(.035, remaining * .25);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(amplitude, start + attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, amplitude * Math.exp(-(remaining - release) / decay)), end - release);
      gain.gain.linearRampToValueAtTime(0, end);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(kind === 'guzheng' ? 10500 : kind === 'piano' ? 7200 : 4700, start);
      filter.Q.value = .4;
      oscillator.setPeriodicWave(this.wave(kind, context));
      oscillator.frequency.value = 440 * Math.pow(2, (event.pitch - 69) / 12);
      oscillator.connect(filter); filter.connect(gain); gain.connect(this.master!);
      oscillator.onended = () => this.releaseVoice(voice);
      oscillator.start(start); oscillator.stop(end);
    } catch (error) {this.releaseVoice(voice); throw error;}
  }

  private releaseVoice(voice: Voice): void {
    if (!this.voices.delete(voice)) return;
    voice.oscillator.onended = null;
    try {voice.oscillator.stop();} catch {/* It may have already ended. */}
    voice.oscillator.disconnect(); voice.filter.disconnect(); voice.gain.disconnect();
  }

  private silence(): void {
    if (this.timer !== undefined) {window.clearInterval(this.timer); this.timer = undefined;}
    for (const voice of [...this.voices]) this.releaseVoice(voice);
    this.pending = [];
    this.next = 0;
  }

  private closeContext(): Promise<void> {
    const context = this.context;
    this.context = undefined;
    this.master?.disconnect(); this.master = undefined;
    this.waves.clear();
    if (!context || context.state === 'closed') return Promise.resolve();
    const closing = context.close().catch(() => { /* Closing an interrupted context is best effort. */ });
    this.closing.add(closing);
    void closing.finally(() => this.closing.delete(closing));
    return closing;
  }

  private fail(error: unknown): void {
    this.position = this.currentPosition();
    this.generation++;
    this.silence();
    this.publish({positionSec: this.position, playing: false, preparing: false, error: this.errorText(error)});
    void this.closeContext();
  }

  private errorText(error: unknown): string {return error instanceof Error ? error.message : '本机模拟演奏失败，请重试';}
  private publish(update: Partial<ScorePlaybackState>): void {
    this.state = Object.freeze({...this.state, ...update});
    // A view observer cannot break audio cleanup or the scheduler's timer.
    for (const listener of this.listeners) {try {listener();} catch { /* Isolate UI observers. */ }}
    try {this.observer?.(this.state);} catch { /* Isolate UI observers. */ }
  }
}
