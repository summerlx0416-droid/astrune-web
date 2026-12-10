import {MAX_PERFORMANCE_NOTES} from '../../../../src/score/types';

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
export interface ScorePlaybackTempoPoint {
  timeSec: number;
  beat: number;
  bpm: number;
}
export interface ScorePlaybackTimeSignature {
  beat: number;
  numerator: number;
  denominator: number;
}
export interface ScorePlaybackInput {
  events: readonly ScorePlaybackEvent[];
  durationSec: number;
  kind: ScoreToneKind;
  tempoMap?: readonly ScorePlaybackTempoPoint[];
  timeSignatures?: readonly ScorePlaybackTimeSignature[];
}
export interface ScorePlaybackState {
  positionSec: number;
  durationSec: number;
  playing: boolean;
  preparing: boolean;
  playbackRate: number;
  metronome: boolean;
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
interface MetronomeClick {timeSec: number; downbeat: boolean}
interface FixedInput {
  events: FixedEvent[];
  clicks: MetronomeClick[];
  durationSec: number;
  kind: ScoreToneKind;
  polyphony: number;
}
interface Voice {
  oscillator: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  start: number;
  end: number;
}

const MAX_SECONDS = 600, MAX_POLYPHONY = 32, MAX_CLICKS = 8000;
const LOOKAHEAD_SEC = .12, TICK_MS = 25, MAX_QUEUED_VOICES = 64, MAX_NEW_VOICES = 32, MAX_PREVIEW_VOICES = 12;
const MIN_RATE = .4, MAX_RATE = 2;
const MIN_GAIN = .00001;

export function scoreToneHarmonics(kind: ScoreToneKind): number[] {
  return kind === 'piano'
    ? [0, 1, .28, .13, .06, .025]
    : kind === 'guzheng'
      ? [0, 1, .58, .28, .17, .10, .05, .035, .015]
      : [0, 1, .06, .28, .03, .09, .012, .03];
}

/** Register-aware voicing so low bass notes warm the harmony without booming
 * over vocal/melody notes (MIDI 58..84), and smooth polyphony scaling prevents
 * a single dense chord from making an entire 3-minute song inaudible. */
export function scoreMasterGain(polyphony: number): number {
  return 0.48 / Math.sqrt(Math.max(1, Math.min(polyphony, 6)));
}

export function scoreVoiceParameters(pitch: number, velocity: number, ageSec: number, kind: ScoreToneKind): {
  decaySec: number;
  amplitude: number;
  cutoffHz: number;
} {
  const baseDecay = kind === 'piano' ? 1.35 : kind === 'guzheng' ? .76 : 2.2;
  const decaySec = pitch < 52 ? baseDecay * 0.76 : baseDecay;
  const regGain = pitch < 55
    ? 0.44 + 0.56 * Math.max(0, Math.min(1, (pitch - 30) / 25))
    : pitch <= 84
      ? 1.08
      : 0.88;
  const amplitude = Math.max(MIN_GAIN, velocity * 0.92 * regGain * Math.exp(-ageSec / decaySec));
  const baseCut = kind === 'guzheng' ? 9200 : kind === 'piano' ? 6600 : 4600;
  const pitchRatio = Math.max(0.42, Math.min(1.25, 0.45 + 0.55 * ((pitch - 36) / 36)));
  const cutoffHz = Math.min(14000, Math.max(1100, baseCut * pitchRatio));
  return {decaySec, amplitude, cutoffHz};
}

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

function beatToSec(tempos: readonly ScorePlaybackTempoPoint[], beat: number): number {
  let point = tempos[0];
  for (const next of tempos) {
    if (next.beat > beat + 1e-9) break;
    point = next;
  }
  return point.timeSec + (beat - point.beat) * 60 / point.bpm;
}

function buildMetronomeClicks(
  durationSec: number,
  rawTempos?: readonly ScorePlaybackTempoPoint[],
  rawSignatures?: readonly ScorePlaybackTimeSignature[],
): MetronomeClick[] {
  const validTempos = (rawTempos ?? [])
    .filter(p => p && Number.isFinite(p.timeSec) && p.timeSec >= 0 && Number.isFinite(p.beat) && p.beat >= 0 && Number.isFinite(p.bpm) && p.bpm >= 20 && p.bpm <= 360)
    .map(p => ({timeSec: p.timeSec, beat: p.beat, bpm: p.bpm}))
    .sort((a, b) => a.beat - b.beat || a.timeSec - b.timeSec);
  const tempos: ScorePlaybackTempoPoint[] = validTempos.length === 0
    ? [{timeSec: 0, beat: 0, bpm: 120}]
    : validTempos[0].beat > 0
      ? [{timeSec: 0, beat: 0, bpm: validTempos[0].bpm}, ...validTempos]
      : validTempos;

  const validSigs = (rawSignatures ?? [])
    .filter(s => s && Number.isFinite(s.beat) && s.beat >= 0 && Number.isInteger(s.numerator) && s.numerator >= 1 && s.numerator <= 32 && [1, 2, 4, 8, 16, 32].includes(s.denominator))
    .map(s => ({beat: s.beat, numerator: s.numerator, denominator: s.denominator}))
    .sort((a, b) => a.beat - b.beat);
  const signatures: ScorePlaybackTimeSignature[] = validSigs.length === 0
    ? [{beat: 0, numerator: 4, denominator: 4}]
    : validSigs[0].beat > 0
      ? [{beat: 0, numerator: 4, denominator: 4}, ...validSigs]
      : validSigs;

  const clicks: MetronomeClick[] = [];
  let sigIndex = 0, barStart = 0;
  while (clicks.length < MAX_CLICKS) {
    while (sigIndex + 1 < signatures.length && signatures[sigIndex + 1].beat <= barStart + 1e-9) sigIndex++;
    const sig = signatures[sigIndex];
    const barLength = sig.numerator * 4 / sig.denominator;
    const nextSigBeat = signatures[sigIndex + 1]?.beat ?? Infinity;
    const barEnd = Math.min(barStart + barLength, nextSigBeat);
    const step = sig.denominator === 8 && sig.numerator % 3 === 0 && sig.numerator > 3 ? 1.5 : 4 / sig.denominator;
    if (!(step > 0) || !(barEnd > barStart + 1e-9)) break;
    let pulse = 0;
    for (let beat = barStart; beat < barEnd - 1e-9 && clicks.length < MAX_CLICKS; beat += step, pulse++) {
      const sec = beatToSec(tempos, beat);
      if (sec >= durationSec - 1e-4) return clicks;
      if (sec >= 0) clicks.push({timeSec: sec, downbeat: pulse === 0});
    }
    if (beatToSec(tempos, barEnd) >= durationSec - 1e-4) break;
    barStart = barEnd;
  }
  return clicks;
}

/** Copies caller data before any async operation, so later editor changes
 * cannot change the fixed score that the visitor chose to hear. */
function fixInput(input: ScorePlaybackInput): FixedInput {
  requireValue(input && typeof input === 'object', '缺少可播放乐谱');
  requireValue(['piano', 'guzheng', 'game'].includes(input.kind), '不支持的模拟乐器');
  requireValue(Number.isFinite(input.durationSec) && input.durationSec > 0 && input.durationSec <= MAX_SECONDS, '模拟演奏时长必须大于0且不超过600秒');
  requireValue(Array.isArray(input.events) && input.events.length > 0 && input.events.length <= MAX_PERFORMANCE_NOTES, `模拟演奏需要1至${MAX_PERFORMANCE_NOTES}个音符`);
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
  const clicks = buildMetronomeClicks(input.durationSec, input.tempoMap, input.timeSignatures);
  return {events, clicks, durationSec: input.durationSec, kind: input.kind, polyphony: Math.max(1, polyphony)};
}

export class ScorePlayer {
  private input?: FixedInput;
  private rate = 1;
  private metronomeEnabled = false;
  private state: ScorePlaybackState = Object.freeze({
    positionSec: 0,
    durationSec: 0,
    playing: false,
    preparing: false,
    playbackRate: 1,
    metronome: false,
  });
  private readonly listeners = new Set<() => void>();
  private observer?: (state: ScorePlaybackState) => void;
  private context?: AudioContext;
  private master?: GainNode;
  private limiter?: DynamicsCompressorNode;
  private readonly waves = new Map<ScoreToneKind, PeriodicWave>();
  private readonly voices = new Set<Voice>();
  private readonly metronomeVoices = new Set<Voice>();
  private readonly previewVoices = new Set<Voice>();
  private readonly closing = new Set<Promise<void>>();
  private timer?: ReturnType<typeof setInterval>;
  private rafId?: number;
  private generation = 0;
  private disposed = false;
  private wallOrigin = 0;
  private baseScorePosition = 0;
  private position = 0;
  private pending: FixedEvent[] = [];
  private next = 0;
  private pendingClicks: MetronomeClick[] = [];
  private nextClick = 0;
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
    return {
      scheduledVoices: this.voices.size,
      activeNodes: (this.voices.size + this.metronomeVoices.size + this.previewVoices.size) * 3 + (this.master ? 1 : 0),
      timerActive: this.timer !== undefined || this.rafId !== undefined,
      contextState: this.context?.state ?? 'none',
      maxScheduledVoices: this.maxScheduledVoices,
    };
  }

  /** Resolves once playback starts, not when the complete score finishes. */
  async play(input: ScorePlaybackInput, onState?: (state: ScorePlaybackState) => void): Promise<void> {
    requireValue(!this.disposed, '播放器已释放，请重新打开模拟演奏');
    this.observer = onState;
    this.generation++;
    this.silence();
    this.position = 0;
    this.baseScorePosition = 0;
    this.input = undefined;
    try {this.input = fixInput(input);}
    catch (error) {
      this.publish({kind: undefined, positionSec: 0, durationSec: 0, playing: false, preparing: false, error: this.errorText(error)});
      throw error;
    }
    await this.begin();
  }

  pause(): void {
    if (this.disposed) return;
    this.position = this.currentPosition();
    this.baseScorePosition = this.position;
    this.generation++;
    this.silence();
    this.publish({playing: false, preparing: false, positionSec: this.position});
    this.suspendIfIdle();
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
    const shouldResume = this.state.playing || this.state.preparing;
    this.generation++;
    this.silence();
    this.position = positionSec;
    this.baseScorePosition = positionSec;
    this.publish({playing: false, preparing: false, positionSec});
    if (shouldResume && positionSec < this.input.durationSec) await this.begin();
    else this.suspendIfIdle();
  }

  async setPlaybackRate(rate: number): Promise<void> {
    requireValue(!this.disposed, '播放器已释放，请重新打开模拟演奏');
    requireValue(Number.isFinite(rate) && rate >= MIN_RATE && rate <= MAX_RATE, '播放倍速必须在0.4至2之间');
    if (this.state.playing && this.context && this.input) {
      const pos = this.currentPosition();
      this.rate = rate;
      this.releaseScheduledVoices();
      this.anchorSchedule(this.context, this.input, pos, .006);
      this.publish({playbackRate: rate, positionSec: pos});
      this.tick(false);
      return;
    }
    this.rate = rate;
    this.publish({playbackRate: rate});
  }

  setMetronome(enabled: boolean): void {
    if (this.disposed) return;
    const next = Boolean(enabled);
    this.metronomeEnabled = next;
    if (!next) {
      for (const voice of [...this.metronomeVoices]) this.releaseVoiceFrom(voice, this.metronomeVoices);
    } else if (this.state.playing && this.context && this.input) {
      const pos = this.currentPosition();
      while (this.nextClick < this.pendingClicks.length && this.pendingClicks[this.nextClick].timeSec < pos - .005) {
        this.nextClick++;
      }
      this.tick();
    }
    this.publish({metronome: next});
  }

  async playNotePreview(pitch: number, kind?: ScoreToneKind, durationSec = .42): Promise<void> {
    requireValue(!this.disposed, '播放器已释放，请重新打开模拟演奏');
    requireValue(Number.isInteger(pitch) && pitch >= 0 && pitch <= 127, '音高必须是0至127的整数');
    requireValue(Number.isFinite(durationSec) && durationSec > 0 && durationSec <= 5, '试弹时长必须在0至5秒之间');
    const toneKind: ScoreToneKind = kind ?? this.state.kind ?? 'game';
    requireValue(['piano', 'guzheng', 'game'].includes(toneKind), '不支持的模拟乐器');
    const context = this.ensureContext();
    if (context.state !== 'running') await context.resume();
    if (this.disposed || context !== this.context || context.state !== 'running') return;
    while (this.previewVoices.size >= MAX_PREVIEW_VOICES) {
      const oldest = this.previewVoices.values().next().value;
      if (!oldest) break;
      this.releaseVoiceFrom(oldest, this.previewVoices);
    }
    const start = context.currentTime + .002;
    const end = start + durationSec;
    const oscillator = context.createOscillator(), gain = context.createGain(), filter = context.createBiquadFilter();
    const voice: Voice = {oscillator, gain, filter, start, end};
    this.previewVoices.add(voice);
    try {
      const {decaySec: decay, cutoffHz} = scoreVoiceParameters(pitch, .85, 0, toneKind);
      const amplitude = .22;
      const attack = Math.min(.005, durationSec * .18), release = Math.min(.04, durationSec * .28);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(amplitude, start + attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, amplitude * Math.exp(-Math.max(0, durationSec - release) / decay)), end - release);
      gain.gain.linearRampToValueAtTime(0, end);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoffHz, start);
      filter.Q.value = .4;
      oscillator.setPeriodicWave(this.wave(toneKind, context));
      oscillator.frequency.value = 440 * Math.pow(2, (pitch - 69) / 12);
      oscillator.connect(filter); filter.connect(gain); gain.connect(context.destination);
      oscillator.onended = () => this.releaseVoiceFrom(voice, this.previewVoices);
      oscillator.start(start); oscillator.stop(end);
    } catch (error) {
      this.releaseVoiceFrom(voice, this.previewVoices);
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.generation++;
    this.silence();
    this.position = 0;
    this.baseScorePosition = 0;
    this.publish({positionSec: 0, playing: false, preparing: false, error: undefined});
    this.suspendIfIdle();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.generation++;
    this.silence(true);
    this.position = 0;
    this.baseScorePosition = 0;
    this.publish({positionSec: 0, playing: false, preparing: false, error: undefined});
    await this.closeContext();
    await Promise.all([...this.closing]);
    this.input = undefined;
    this.pending = [];
    this.pendingClicks = [];
    this.observer = undefined;
    this.listeners.clear();
  }

  private currentPosition(): number {
    if (!this.state.playing || !this.context || !this.input) return this.position;
    const elapsed = (this.context.currentTime - this.wallOrigin) * this.rate;
    return Math.min(this.input.durationSec, Math.max(this.baseScorePosition, this.baseScorePosition + elapsed));
  }

  private ensureContext(polyphony?: number): AudioContext {
    let context = this.context;
    if (!context || context.state === 'closed') {
      const g = globalThis as typeof globalThis & {AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext};
      const w = typeof window !== 'undefined' ? (window as Window & typeof globalThis & {webkitAudioContext?: typeof AudioContext}) : undefined;
      const Constructor = g.AudioContext ?? g.webkitAudioContext ?? w?.AudioContext ?? w?.webkitAudioContext;
      requireValue(Constructor, '浏览器不支持本机音频播放');
      this.waves.clear();
      context = new Constructor({latencyHint: 'interactive'});
      this.context = context;
      this.master = context.createGain();
      this.master.gain.value = scoreMasterGain(polyphony ?? 1);
      const ctxWithLimiter = context as AudioContext & {createDynamicsCompressor?: () => DynamicsCompressorNode};
      if (typeof ctxWithLimiter.createDynamicsCompressor === 'function') {
        const limiter = ctxWithLimiter.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.knee.value = 12;
        limiter.ratio.value = 4;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.14;
        this.limiter = limiter;
        this.master.connect(limiter);
        limiter.connect(context.destination);
      } else {
        this.master.connect(context.destination);
      }
    } else if (polyphony !== undefined && this.master) {
      this.master.gain.value = scoreMasterGain(polyphony);
    }
    return context;
  }

  private anchorSchedule(context: AudioContext, fixed: FixedInput, scorePosition: number, leadSec: number): void {
    this.position = scorePosition;
    this.baseScorePosition = scorePosition;
    this.wallOrigin = context.currentTime + leadSec;
    this.pending = fixed.events.filter(event => event.startSec + event.durationSec > scorePosition);
    this.next = 0;
    this.pendingClicks = fixed.clicks.filter(click => click.timeSec >= scorePosition - 1e-4);
    this.nextClick = 0;
  }

  private async begin(): Promise<void> {
    const fixed = this.input!;
    const generation = ++this.generation;
    this.publish({
      kind: fixed.kind,
      durationSec: fixed.durationSec,
      positionSec: this.position,
      playbackRate: this.rate,
      metronome: this.metronomeEnabled,
      playing: false,
      preparing: true,
      error: undefined,
    });
    try {
      const context = this.ensureContext(fixed.polyphony);
      if (context.state !== 'running') await context.resume();
      // A late Safari/permission resume belongs to the generation that
      // requested it. It must not schedule the next score or undo pause.
      if (generation !== this.generation || this.disposed || context !== this.context) return;
      requireValue(context.state === 'running', '浏览器尚未允许播放，请点击模拟演奏重试');
      this.anchorSchedule(context, fixed, this.position, .01);
      this.lastNotification = -Infinity;
      this.publish({playing: true, preparing: false, positionSec: this.position, playbackRate: this.rate, metronome: this.metronomeEnabled});
      this.tick(false);
      if (this.state.playing) {
        this.timer = globalThis.setInterval(() => this.tick(), TICK_MS);
        this.scheduleRaf();
      }
    } catch (error) {
      if (generation !== this.generation || this.disposed) return;
      this.fail(error);
      throw error;
    }
  }

  private scheduleRaf(): void {
    if (this.rafId !== undefined || !this.state.playing) return;
    if (typeof globalThis.requestAnimationFrame !== 'function') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    this.rafId = globalThis.requestAnimationFrame(() => {
      this.rafId = undefined;
      if (!this.state.playing) return;
      this.tick();
      this.scheduleRaf();
    });
  }

  private tick(allowNotify = true): void {
    const context = this.context, fixed = this.input;
    if (!context || !fixed || !this.state.playing) return;
    try {
      requireValue(context.state === 'running', '音频播放已被浏览器中断，请重新点击播放');
      const position = this.currentPosition(), horizon = position + LOOKAHEAD_SEC * this.rate;
      let created = 0;
      while (this.next < this.pending.length && this.pending[this.next].startSec <= horizon && this.voices.size < MAX_QUEUED_VOICES && created < MAX_NEW_VOICES) {
        const event = this.pending[this.next];
        // Zero velocity means silence; expired short notes after background timer jitter
        // are safely skipped rather than aborting the entire score playback.
        if (event.velocity === 0 || event.startSec + event.durationSec <= position) {
          this.next++;
          created++;
          continue;
        }
        this.schedule(event, fixed.kind, context);
        this.next++;
        created++;
      }
      if (this.metronomeEnabled) {
        while (this.nextClick < this.pendingClicks.length && this.pendingClicks[this.nextClick].timeSec <= horizon) {
          const click = this.pendingClicks[this.nextClick++];
          if (click.timeSec + .02 * this.rate < position) continue;
          this.scheduleMetronomeClick(click, context);
        }
      } else {
        while (this.nextClick < this.pendingClicks.length && this.pendingClicks[this.nextClick].timeSec < position) {
          this.nextClick++;
        }
      }
      this.position = position;
      if (position >= fixed.durationSec) {
        this.silence();
        this.publish({positionSec: fixed.durationSec, playing: false, preparing: false});
        this.suspendIfIdle();
      } else {
        const hidden = typeof document !== 'undefined' && document.hidden;
        if (allowNotify) {
          const now = nowMs();
          if (now - this.lastNotification >= (hidden ? 100 : 20)) {
            this.lastNotification = now;
            this.publish({positionSec: position});
          }
        }
        if (!hidden) this.scheduleRaf();
      }
    } catch (error) {this.fail(error);}
  }

  private wave(kind: ScoreToneKind, context: AudioContext): PeriodicWave {
    const existing = this.waves.get(kind);
    if (existing) return existing;
    const harmonics = scoreToneHarmonics(kind);
    const wave = context.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics));
    this.waves.set(kind, wave);
    return wave;
  }

  private schedule(event: FixedEvent, kind: ScoreToneKind, context: AudioContext): void {
    const rawStart = this.wallOrigin + (event.startSec - this.baseScorePosition) / this.rate;
    const start = Math.max(context.currentTime + .002, rawStart);
    const end = this.wallOrigin + (event.startSec + event.durationSec - this.baseScorePosition) / this.rate;
    if (end <= start) return;
    const age = Math.max(0, (start - rawStart) * this.rate), remaining = end - start;
    const oscillator = context.createOscillator(), gain = context.createGain(), filter = context.createBiquadFilter();
    const voice: Voice = {oscillator, gain, filter, start, end};
    this.voices.add(voice);
    this.maxScheduledVoices = Math.max(this.maxScheduledVoices, this.voices.size);
    try {
      const {decaySec: decay, amplitude, cutoffHz} = scoreVoiceParameters(event.pitch, event.velocity, age, kind);
      const attack = Math.min(.006, remaining * .2), release = Math.min(.035, remaining * .25);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(amplitude, start + attack);
      gain.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, amplitude * Math.exp(-Math.max(0, remaining - release) / decay)), end - release);
      gain.gain.linearRampToValueAtTime(0, end);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoffHz, start);
      filter.Q.value = .4;
      oscillator.setPeriodicWave(this.wave(kind, context));
      oscillator.frequency.value = 440 * Math.pow(2, (event.pitch - 69) / 12);
      oscillator.connect(filter); filter.connect(gain); gain.connect(this.master!);
      oscillator.onended = () => this.releaseVoiceFrom(voice, this.voices);
      oscillator.start(start); oscillator.stop(end);
    } catch (error) {this.releaseVoiceFrom(voice, this.voices); throw error;}
  }

  private scheduleMetronomeClick(click: MetronomeClick, context: AudioContext): void {
    const rawStart = this.wallOrigin + (click.timeSec - this.baseScorePosition) / this.rate;
    const start = Math.max(context.currentTime + .001, rawStart);
    const end = start + .022;
    const oscillator = context.createOscillator(), gain = context.createGain(), filter = context.createBiquadFilter();
    const voice: Voice = {oscillator, gain, filter, start, end};
    this.metronomeVoices.add(voice);
    try {
      const baseFreq = click.downbeat ? 1040 : 760;
      const peak = click.downbeat ? .15 : .095;
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(baseFreq * 1.05, start);
      oscillator.frequency.exponentialRampToValueAtTime(baseFreq, start + .012);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, start);
      filter.Q.value = .6;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + .0015);
      gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + .0195);
      gain.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(filter); filter.connect(gain); gain.connect(context.destination);
      oscillator.onended = () => this.releaseVoiceFrom(voice, this.metronomeVoices);
      oscillator.start(start); oscillator.stop(end);
    } catch (error) {
      this.releaseVoiceFrom(voice, this.metronomeVoices);
      throw error;
    }
  }

  private releaseVoiceFrom(voice: Voice, pool: Set<Voice>): void {
    if (!pool.delete(voice)) return;
    voice.oscillator.onended = null;
    try {voice.oscillator.stop();} catch {/* It may have already ended. */}
    voice.oscillator.disconnect(); voice.filter.disconnect(); voice.gain.disconnect();
  }

  private releaseScheduledVoices(includePreview = false): void {
    for (const voice of [...this.voices]) this.releaseVoiceFrom(voice, this.voices);
    for (const voice of [...this.metronomeVoices]) this.releaseVoiceFrom(voice, this.metronomeVoices);
    if (includePreview) {
      for (const voice of [...this.previewVoices]) this.releaseVoiceFrom(voice, this.previewVoices);
    }
  }

  private silence(includePreview = false): void {
    if (this.timer !== undefined) {globalThis.clearInterval(this.timer); this.timer = undefined;}
    if (this.rafId !== undefined && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(this.rafId);
      this.rafId = undefined;
    }
    this.rafId = undefined;
    this.releaseScheduledVoices(includePreview);
    this.pending = [];
    this.next = 0;
    this.pendingClicks = [];
    this.nextClick = 0;
  }

  private suspendIfIdle(): void {
    const context = this.context;
    if (!context || this.disposed || this.state.playing || this.state.preparing || this.previewVoices.size > 0) return;
    if (context.state === 'running' && typeof context.suspend === 'function') {
      void context.suspend().catch(() => { /* Best-effort power saving when idle. */ });
    }
  }

  private closeContext(): Promise<void> {
    const context = this.context;
    this.context = undefined;
    this.master?.disconnect(); this.master = undefined;
    this.limiter?.disconnect(); this.limiter = undefined;
    this.waves.clear();
    if (!context || context.state === 'closed') return Promise.resolve();
    const closing = context.close().catch(() => { /* Closing an interrupted context is best effort. */ });
    this.closing.add(closing);
    void closing.finally(() => this.closing.delete(closing));
    return closing;
  }

  private fail(error: unknown): void {
    this.position = this.currentPosition();
    this.baseScorePosition = this.position;
    this.generation++;
    this.silence();
    this.publish({positionSec: this.position, playing: false, preparing: false, error: this.errorText(error)});
    this.suspendIfIdle();
  }

  private errorText(error: unknown): string {return error instanceof Error ? error.message : '本机模拟演奏失败，请重试';}
  private publish(update: Partial<ScorePlaybackState>): void {
    this.state = Object.freeze({...this.state, ...update});
    // A view observer cannot break audio cleanup or the scheduler's timer.
    for (const listener of this.listeners) {try {listener();} catch { /* Isolate UI observers. */ }}
    try {this.observer?.(this.state);} catch { /* Isolate UI observers. */ }
  }
}
