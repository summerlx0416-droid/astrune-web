import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ringUntilRepeat, scoreMasterGain, scoreVoiceParameters, ScorePlayer, type ScorePlaybackInput} from './score-player';

interface MockOscillatorRecord {
  type: OscillatorType;
  frequency: {
    value: number;
    setValueAtTime: ReturnType<typeof vi.fn>;
    exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  };
  startAt?: number;
  stopAt?: number;
  stopped: boolean;
  disconnected: boolean;
  periodicWaveSet: boolean;
  onended: (() => void) | null;
}

class MockAudioParam {
  value = 0;
  setValueAtTime = vi.fn((val: number) => {
    this.value = val;
  });
  linearRampToValueAtTime = vi.fn((val: number) => {
    this.value = val;
  });
  exponentialRampToValueAtTime = vi.fn((val: number) => {
    this.value = val;
  });
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  currentTime = 0;
  state: AudioContextState = 'suspended';
  readonly destination = {};
  readonly oscillators: MockOscillatorRecord[] = [];
  createWaveCalls = 0;
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;

  constructor() {
    MockAudioContext.instances.push(this);
  }

  resume = vi.fn(async () => {
    this.resumeCalls++;
    if (this.state !== 'closed') this.state = 'running';
  });

  suspend = vi.fn(async () => {
    this.suspendCalls++;
    if (this.state === 'running') this.state = 'suspended';
  });

  close = vi.fn(async () => {
    this.closeCalls++;
    this.state = 'closed';
  });

  createGain = vi.fn(() => ({
    gain: new MockAudioParam(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));

  createBiquadFilter = vi.fn(() => ({
    type: 'lowpass' as BiquadFilterType,
    frequency: new MockAudioParam(),
    Q: {value: 0},
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));

  createPeriodicWave = vi.fn(() => {
    this.createWaveCalls++;
    return {} as PeriodicWave;
  });

  createOscillator = vi.fn(() => {
    const record: MockOscillatorRecord = {
      type: 'sine',
      frequency: new MockAudioParam(),
      stopped: false,
      disconnected: false,
      periodicWaveSet: false,
      onended: null,
    };
    this.oscillators.push(record);
    return {
      get type() {
        return record.type;
      },
      set type(val: OscillatorType) {
        record.type = val;
      },
      frequency: record.frequency,
      get onended() {
        return record.onended;
      },
      set onended(fn: (() => void) | null) {
        record.onended = fn;
      },
      setPeriodicWave: vi.fn(() => {
        record.periodicWaveSet = true;
      }),
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        record.disconnected = true;
      }),
      start: vi.fn((when = 0) => {
        record.startAt = when;
      }),
      stop: vi.fn((when?: number) => {
        if (when !== undefined) record.stopAt = when;
        else record.stopped = true;
      }),
    };
  });

  advance(seconds: number): void {
    this.currentTime += seconds;
    for (const osc of this.oscillators) {
      if (!osc.stopped && osc.stopAt !== undefined && osc.stopAt <= this.currentTime) {
        osc.stopped = true;
        osc.onended?.();
      }
    }
  }
}

const sampleInput = (overrides: Partial<ScorePlaybackInput> = {}): ScorePlaybackInput => ({
  kind: 'piano',
  durationSec: 4,
  events: [
    {pitch: 60, startSec: 0, durationSec: .5, velocity: .8},
    {pitch: 64, startSec: 1, durationSec: .5, velocity: .75},
    {pitch: 67, startSec: 2, durationSec: 1, velocity: .85},
  ],
  ...overrides,
});

describe('ScorePlayer and ringUntilRepeat', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('extends short game trigger notes up to repeat, 1.5s, or score end', () => {
    const raw = [
      {pitch: 60, startSec: .8, durationSec: .05, velocity: .7},
      {pitch: 60, startSec: .2, durationSec: .05, velocity: .9},
      {pitch: 67, startSec: 1.4, durationSec: .05},
    ];
    const extended = ringUntilRepeat(raw, 2);
    expect(extended).toHaveLength(3);
    expect(extended[0]).toMatchObject({pitch: 60, startSec: .2, velocity: .9});
    expect(extended[0].durationSec).toBeCloseTo(.6, 6);
    expect(extended[1]).toMatchObject({pitch: 60, startSec: .8, velocity: .7});
    expect(extended[1].durationSec).toBeCloseTo(1.2, 6);
    expect(extended[2]).toMatchObject({pitch: 67, startSec: 1.4});
    expect(extended[2].durationSec).toBeCloseTo(.6, 6);
  });

  it('validates score input parameters and publishes clean error state on failure', async () => {
    const player = new ScorePlayer();
    await expect(player.play({kind: 'piano', durationSec: 2, events: []})).rejects.toThrow('1至50000个音符');
    expect(player.snapshot.playing).toBe(false);
    expect(player.snapshot.error).toContain('1至50000个音符');

    await expect(player.play({kind: 'piano', durationSec: 1, events: [{pitch: 60, startSec: .8, durationSec: .5}]})).rejects.toThrow('超出固定乐谱时长');
    await expect(player.play({kind: 'piano', durationSec: 2, events: [{pitch: 128, startSec: 0, durationSec: .5}]})).rejects.toThrow('0至127');

    const denseChord = Array.from({length: 33}, (_, i) => ({pitch: 40 + i, startSec: 0, durationSec: .5}));
    await expect(player.play({kind: 'piano', durationSec: 2, events: denseChord})).rejects.toThrow('超过32音');
    await player.dispose();
  });

  it('supports >180s full-song scores up to 600s and balances bass vs melody register gain', async () => {
    expect(scoreMasterGain(12)).toBeGreaterThan(0.18);
    const lowBass = scoreVoiceParameters(36, 0.8, 0, 'piano');
    const vocalLead = scoreVoiceParameters(67, 0.8, 0, 'piano');
    expect(vocalLead.amplitude).toBeGreaterThan(lowBass.amplitude * 1.5);
    expect(vocalLead.cutoffHz).toBeGreaterThan(lowBass.cutoffHz);

    const player = new ScorePlayer();
    await player.play({
      kind: 'piano',
      durationSec: 185.5,
      events: [
        {pitch: 43, startSec: 0, durationSec: 0.8, velocity: 0.75},
        {pitch: 67, startSec: 180.2, durationSec: 0.6, velocity: 0.85},
      ],
    });
    expect(player.snapshot.playing).toBe(true);
    expect(player.snapshot.durationSec).toBe(185.5);
    await player.dispose();
  });

  it('reuses a single AudioContext and PeriodicWave across play/pause/resume/seek/stop and closes only on dispose', async () => {
    const player = new ScorePlayer();
    await player.play(sampleInput());
    expect(MockAudioContext.instances).toHaveLength(1);
    const ctx = MockAudioContext.instances[0];
    expect(player.snapshot.playing).toBe(true);
    expect(ctx.createWaveCalls).toBe(1);
    expect(ctx.closeCalls).toBe(0);

    ctx.advance(.5);
    vi.advanceTimersByTime(50);
    player.pause();
    expect(player.snapshot.playing).toBe(false);
    expect(player.snapshot.positionSec).toBeCloseTo(.49, 2);
    expect(ctx.closeCalls).toBe(0);
    expect(ctx.suspendCalls).toBeGreaterThanOrEqual(1);

    await player.resume();
    expect(player.snapshot.playing).toBe(true);
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(ctx.createWaveCalls).toBe(1);

    await player.seek(1.5);
    expect(player.snapshot.playing).toBe(true);
    expect(player.snapshot.positionSec).toBeCloseTo(1.5, 4);

    await player.stop();
    expect(player.snapshot.playing).toBe(false);
    expect(player.snapshot.positionSec).toBe(0);
    expect(ctx.closeCalls).toBe(0);

    await player.play(sampleInput());
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(ctx.createWaveCalls).toBe(1);

    await player.dispose();
    expect(ctx.closeCalls).toBe(1);
    await expect(player.play(sampleInput())).rejects.toThrow('已释放');
  });

  it('tolerates background timer jitter by skipping expired short notes without aborting playback', async () => {
    const player = new ScorePlayer();
    await player.play({
      kind: 'game',
      durationSec: 3,
      events: [
        {pitch: 60, startSec: 0, durationSec: .1},
        {pitch: 62, startSec: .4, durationSec: .03},
        {pitch: 64, startSec: .45, durationSec: .001},
        {pitch: 67, startSec: 1.2, durationSec: .5},
      ],
    });
    const ctx = MockAudioContext.instances[0];
    // Simulate heavy background timer stall jumping past the 0.4s and 0.45s short notes.
    ctx.advance(1.15);
    vi.advanceTimersByTime(25);
    expect(player.snapshot.playing).toBe(true);
    expect(player.snapshot.error).toBeUndefined();
    expect(player.snapshot.positionSec).toBeGreaterThan(1.1);
    // The 1.2s note within lookahead should still be scheduled cleanly.
    expect(ctx.oscillators.length).toBeGreaterThanOrEqual(2);
    await player.dispose();
  });

  it('supports live playbackRate switching and keeps currentPosition aligned to score seconds', async () => {
    const player = new ScorePlayer();
    expect(player.snapshot.playbackRate).toBe(1);
    await expect(player.setPlaybackRate(.2)).rejects.toThrow('0.4至2');
    await expect(player.setPlaybackRate(2.5)).rejects.toThrow('0.4至2');

    await player.play({
      kind: 'piano',
      durationSec: 4,
      events: [
        {pitch: 60, startSec: 0, durationSec: .4},
        {pitch: 64, startSec: 1.05, durationSec: .4},
        {pitch: 67, startSec: 2, durationSec: .5},
      ],
    });
    const ctx = MockAudioContext.instances[0];
    // Advance 1.01 wall seconds from wallOrigin (0.01) => score position = 1.00s.
    ctx.advance(1.01);
    vi.advanceTimersByTime(30);
    expect(player.snapshot.positionSec).toBeCloseTo(1, 2);

    const beforeSwitchCount = ctx.oscillators.length;
    await player.setPlaybackRate(.5);
    expect(player.snapshot.playbackRate).toBe(.5);
    expect(player.snapshot.positionSec).toBeCloseTo(1, 2);
    // At 0.5x rate, the note at 1.05s is (1.05 - 1.00) / 0.5 = 0.10s after new wallOrigin.
    const newlyScheduled = ctx.oscillators.slice(beforeSwitchCount);
    expect(newlyScheduled.length).toBeGreaterThanOrEqual(1);
    expect(newlyScheduled[0].startAt!).toBeCloseTo(ctx.currentTime + .006 + .1, 2);

    // Advance 1.006 wall seconds at 0.5x => score advances by ~0.50s to ~1.50s.
    ctx.advance(1.006);
    vi.advanceTimersByTime(30);
    expect(player.snapshot.positionSec).toBeCloseTo(1.5, 2);

    // Switch to 1.25x and finish the remaining 2.5s of score in ~2.01 wall seconds.
    await player.setPlaybackRate(1.25);
    ctx.advance(2.05);
    vi.advanceTimersByTime(30);
    expect(player.snapshot.playing).toBe(false);
    expect(player.snapshot.positionSec).toBe(4);
    await player.dispose();
  });

  it('schedules metronome pulses on beats and supports playNotePreview on the shared AudioContext', async () => {
    const player = new ScorePlayer();
    player.setMetronome(true);
    expect(player.snapshot.metronome).toBe(true);

    await player.play({
      kind: 'guzheng',
      durationSec: 2,
      tempoMap: [{timeSec: 0, beat: 0, bpm: 120}],
      timeSignatures: [{beat: 0, numerator: 3, denominator: 4}],
      events: [{pitch: 62, startSec: 0, durationSec: .4}],
    });
    const ctx = MockAudioContext.instances[0];
    // Initial tick schedules note (periodicWave) + beat 0 strong metronome click (triangle ~1040 Hz).
    const triangleClicks = ctx.oscillators.filter(o => o.type === 'triangle');
    expect(triangleClicks.length).toBeGreaterThanOrEqual(1);
    expect(triangleClicks[0].frequency.value).toBeCloseTo(1040, 0);

    // Advance to beat 1 (0.5s) to schedule weak beat (~760 Hz).
    ctx.advance(.48);
    vi.advanceTimersByTime(30);
    const allClicks = ctx.oscillators.filter(o => o.type === 'triangle');
    expect(allClicks.some(c => Math.abs(c.frequency.value - 760) < 1)).toBe(true);

    player.setMetronome(false);
    expect(player.snapshot.metronome).toBe(false);
    player.pause();
    const pausedPos = player.snapshot.positionSec;

    // Preview single note while paused: reuses same context, does not change main playback state.
    await player.playNotePreview(72, 'game', .35);
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(player.snapshot.playing).toBe(false);
    expect(player.snapshot.positionSec).toBe(pausedPos);
    const previewOsc = ctx.oscillators.at(-1)!;
    expect(previewOsc.periodicWaveSet).toBe(true);
    expect(previewOsc.stopAt! - previewOsc.startAt!).toBeCloseTo(.35, 3);

    await player.dispose();
  });
});
