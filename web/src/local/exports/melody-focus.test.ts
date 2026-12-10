import {describe, expect, it, vi} from 'vitest';
import type {PerformanceNote} from '../../../../src/score/types';
import {joinMelodyContinuations, measureMelodyEvidence, selectMelodyFocusIds} from './melody-focus';

const note = (id: string, pitch: number, startSec: number, durationSec = .34, velocity = .65): PerformanceNote =>
  ({id, pitch, startSec, durationSec, velocity, pitchCents: 0, voiceId: 'unclassified', sourceNoteIds: []});
const ids = (notes: readonly PerformanceNote[]) => new Set(notes.map(n => n.id));
type Tone = {note: PerformanceNote; left: number; right: number; octave?: number; third?: number};

function recording(tones: Tone[], offset = 0, rate = 12000) {
  const length = Math.ceil(rate * (offset + Math.max(...tones.map(t => t.note.startSec + t.note.durationSec)) + .05));
  const channels = [new Float32Array(length), new Float32Array(length)];
  for (const {note: n, left, right, octave = 0, third = 0} of tones) {
    const first = Math.round((n.startSec + offset) * rate), count = Math.floor(n.durationSec * rate);
    const angle = 2 * Math.PI * 440 * 2 ** ((n.pitch - 69) / 12) / rate;
    for (let k = 0; k < count; k++) {
      const value = Math.min(1, k / (.005 * rate), (count - k) / (.005 * rate))
        * (Math.sin(k * angle) + octave * Math.sin(2 * k * angle) + third * Math.sin(3 * k * angle));
      channels[0][first + k] += value * left;
      channels[1][first + k] += value * right;
    }
  }
  return {numberOfChannels: 2, length, sampleRate: rate, getChannelData: (i: number) => channels[i]};
}

const melody = [60, 62, 64, 65, 67, 65, 64, 62];
const harmony = [79, 77, 76, 74, 72, 74, 76, 77];
const measure = (source: ReturnType<typeof recording>, notes: PerformanceNote[], offset = 0) =>
  measureMelodyEvidence(source, notes, offset, new AbortController().signal);

describe('melody focus', () => {
  it('retains all 12 notes of an unaccompanied low phrase across E3, including soft releases', () => {
    const pitches = [48, 50, 52, 53, 55, 53, 52, 50, 48, 47, 48, 50];
    const notes = pitches.map((p, i) => note('low' + i, p, i * .18, i % 3 ? .194 : .055, i % 4 ? .62 : .16));
    for (const category of ['game', 'piano', 'guzheng'] as const) {
      expect(selectMelodyFocusIds([...notes].reverse(), category, 60)).toEqual(ids(notes));
    }
  });

  it('lets a fast, overlapping single line through even when its dynamics and pan vary', () => {
    const notes = melody.map((p, i) => note('fast' + i, p, i * .052, .068, i % 2 ? .18 : .85));
    const panning = new Map(notes.map((n, i) => [n.id, i % 2 ? -1 : 1]));
    expect(selectMelodyFocusIds(notes, 'game', 60, panning)).toEqual(ids(notes));
    const slow = notes.map((n, i) => ({...n, startSec: i * 1.8, durationSec: 1.90}));
    expect(selectMelodyFocusIds(slow, 'game', 60, panning)).toEqual(ids(slow));
  });

  it.each([
    {side: 'left', high: harmony, late: 0},
    {side: 'right', high: [76, 79, 76, 79, 76, 79, 76, 79], late: 0},
    {side: 'left', high: harmony, late: .130},
  ])('keeps the 8 centre notes against a $side high line delayed by $late seconds', async ({side, high, late}) => {
    // The note velocities deliberately favour the harmony. Only the recording gives its stereo position.
    const lead = melody.map((p, i) => note('lead' + i, p, i * .42, .34, .58));
    const backing = high.map((p, i) => note('back' + i, p, i * .42 + late, .25, .70));
    const notes = [...backing, ...lead], offset = 1.375;
    const source = recording([...lead.map(n => ({note: n, left: .55, right: .55})),
      ...backing.map(n => ({note: n, left: side === 'left' ? .46 : 0, right: side === 'right' ? .46 : 0}))], offset);
    const evidence = await measure(source, notes, offset);
    for (const n of lead) expect(evidence.get(n.id)).toBeGreaterThan(.5);
    for (const n of backing) expect(evidence.get(n.id)).toBeLessThan(-.45);
    for (const category of ['game', 'piano', 'guzheng'] as const) {
      expect(selectMelodyFocusIds(notes, category, 60, evidence)).toEqual(ids(lead));
    }
  });

  it('keeps two equally plausible lines with mono, dual mono or no audio', async () => {
    const notes = melody.flatMap((p, i) => [note('a' + i, p, i * .4), note('b' + i, harmony[i], i * .4)]);
    const dual = recording(notes.map(n => ({note: n, left: .2, right: .2})));
    const mono = {...dual, numberOfChannels: 1, getChannelData: vi.fn(() => dual.getChannelData(0))};
    expect((await measure(mono, notes)).size).toBe(0);
    expect(mono.getChannelData).not.toHaveBeenCalled();
    const evidence = await measure(dual, notes);
    expect(evidence.size).toBe(0);
    expect(selectMelodyFocusIds(notes, 'guzheng', 60, evidence)).toEqual(ids(notes));
    expect(selectMelodyFocusIds(notes, 'guzheng', 60)).toEqual(ids(notes));
  });

  it('can use a consistent, much more prominent lower contour when spatial evidence is unavailable', () => {
    const lead = melody.map((p, i) => note('lead' + i, p - 12, i * .4, .28, .88));
    const other = harmony.map((p, i) => note('other' + i, p, i * .4, .25, .31));
    expect(selectMelodyFocusIds([...other, ...lead], 'game', 60)).toEqual(ids(lead));
  });

  it('respects existing voice assignments and explicitly adopted notes', () => {
    const lead = melody.map((p, i) => note('a' + i, p, i * .4));
    const other = harmony.map((p, i) => ({...note('b' + i, p, i * .4), voiceId: 'second-part'}));
    const notes = [...lead, ...other], evidence = new Map(notes.map(n => [n.id, n.voiceId === 'second-part' ? -1 : 1]));
    expect(selectMelodyFocusIds(notes, 'guzheng', 60, evidence)).toEqual(ids(notes));
    const adopted = {...other[0], voiceId: 'unclassified', localSources: [{adoptionId: 'edit', candidateNoteId: 'pick'}]};
    expect(selectMelodyFocusIds([...lead, adopted], 'game', 60, evidence)).toContain(adopted.id);
  });

  it('restores only the lowest articulated support an octave or more under an identified piano lead', () => {
    const lead = [74, 76, 78].map((p, i) => note('lead' + i, p, i * .5, .35, .7));
    const bass = [45, 47, 48].map((p, i) => note('bass' + i, p, i * .5, .30, .52));
    const clutter = lead.flatMap((n, i) => [note('inner' + i, 55, n.startSec, .32, .54),
      note('short' + i, 35, n.startSec, .065, .6), note('late' + i, 41, n.startSec + .11, .25, .55)]);
    const notes = [...lead, ...bass, ...clutter], evidence = new Map(notes.map(n => [n.id, n.id.startsWith('lead') ? 1 : -1]));
    expect(selectMelodyFocusIds(notes, 'piano', 80, evidence)).toEqual(ids([...lead, ...bass]));
    expect(selectMelodyFocusIds(notes, 'game', 80, evidence)).toEqual(ids(lead));
  });

  it('abstains on simultaneous same-pitch sources but uses their isolated attacks or releases if available', async () => {
    const a = note('a', 60, 0, .30), b = {...note('b', 60, 0, .30), voiceId: 'second'};
    const pans = (n: PerformanceNote) => ({note: n, left: .4, right: n.id === 'a' ? .4 : 0});
    const simultaneous = await measure(recording([pans(a), pans(b)]), [a, b]);
    expect(simultaneous.size).toBe(0);
    expect(selectMelodyFocusIds([a, b], 'game', 60, simultaneous)).toEqual(ids([a, b]));
    const late = {...b, startSec: .15};
    const separate = await measure(recording([pans(a), pans(late)]), [a, late]);
    expect(separate.get('a')).toBeGreaterThan(.7);
    expect(separate.get('b')).toBeLessThan(-.7);
    const short = {...a, durationSec: .06}, intruder = {...b, startSec: .033};
    const partialOverlap = await measure(recording([pans(short), pans(intruder)]), [short, intruder]);
    expect(partialOverlap.has('a')).toBe(false);
  });

  it('does not count a lower instrument’s audible second harmonic as an independently centred upper note', async () => {
    const low = note('low', 60, 0), ghost = note('octave', 72, 0), side = note('side', 67, .5);
    const source = recording([{note: low, left: .4, right: .4, octave: .7}, {note: side, left: 0, right: .4}]);
    const evidence = await measure(source, [low, ghost, side]);
    expect(evidence.get(low.id)).toBeGreaterThan(.75);
    expect(evidence.has(ghost.id)).toBe(false);
    expect(evidence.get(side.id)).toBeLessThan(-.75);
  });

  it('joins an uninterrupted pitch at a competing attack and preserves its complete duration and source IDs', async () => {
    const sound = note('sound', 62, .06, .40), first = note('first', 62, .025, .15);
    const continuation = note('second', 62, .190, .28), backing = note('back', 79, .185, .23);
    const raw = [continuation, backing, first], before = structuredClone(raw);
    const pcm = recording([{note: sound, left: .45, right: .45, octave: .22},
      {note: backing, left: 0, right: .34}], .37, 44100);
    const pairs = new Map<string, string>();
    const evidence = await measureMelodyEvidence(pcm, raw, .37, new AbortController().signal, pairs);
    expect(pairs).toEqual(new Map([['second', 'first']]));
    const joined = joinMelodyContinuations(raw, pairs);
    expect(raw).toEqual(before);
    const remaining = joined.find(n => n.id === 'first')!;
    expect(remaining.sourceNoteIds).toEqual(['first', 'second']);
    expect(remaining.startSec).toBe(first.startSec);
    expect(remaining.durationSec).toBeCloseTo(continuation.startSec + continuation.durationSec - first.startSec);
    expect(selectMelodyFocusIds(joined, 'game', 60, evidence)).toEqual(new Set(['first']));
    expect(joinMelodyContinuations(raw.map(n => ({...n, voiceId: 'assigned'})), pairs)).toHaveLength(raw.length);
  });

  it.each(['new pluck', 'phase reset', 'upper harmonic attack', 'isolated repeat'] as const)(
    'keeps a genuine or unaccompanied repeated attack (%s)', async kind => {
      const first = note('first', 62, .035, .145), second = note('second', 62, .19, .26);
      const whole = note('long', 62, .04, .41), backing = note('back', 80, .185, .23);
      const played = kind === 'new pluck' ? [first, second] : [whole];
      const raw = kind === 'isolated repeat' ? [first, second] : [first, second, backing];
      const pcm = recording([...played.map(n => ({note: n, left: .40, right: .40, octave: .18})),
        {note: backing, left: 0, right: .3}], 0, 24000);
      if (kind === 'phase reset' || kind === 'upper harmonic attack') {
        const f = 440 * 2 ** ((second.pitch - 69) / 12);
        for (let k = Math.round(second.startSec * pcm.sampleRate); k < (whole.startSec + whole.durationSec) * pcm.sampleRate; k++) {
          const t = k / pcm.sampleRate, phase = 2 * Math.PI * f * (t - whole.startSec);
          const change = kind === 'phase reset' ? .40 * (Math.sin(phase + 1.1) - Math.sin(phase))
            : .18 * Math.exp(-18 * (t - second.startSec)) * Math.sin(2 * phase);
          for (const channel of [0, 1]) pcm.getChannelData(channel)[k] += change;
        }
      }
      const pairs = new Map<string, string>();
      await measureMelodyEvidence(pcm, raw, 0, new AbortController().signal, pairs);
      expect(pairs.size).toBe(0);
      expect(joinMelodyContinuations(raw, pairs)).toEqual(raw);
    });

  it('uses adjacent lateral notes on the same pulse for one masked upper pitch, while honouring a directly centred upper note', () => {
    const lead = melody.map((p, i) => note('lead' + i, p, i * .5 + .04, .42));
    const other = harmony.map((p, i) => note('side' + i, p, i * .5 + .18, .24));
    const raw = [...lead, ...other], spatial = new Map(raw.map(n => [n.id, n.id.startsWith('lead') ? 1 : -1]));
    spatial.delete(other[2].id);
    spatial.set(other[6].id, .9);
    expect(selectMelodyFocusIds(raw, 'game', 60, spatial)).toEqual(ids([...lead, other[6]]));
  });

  it('recovers eight attacks from the actual browser-model slices of a centred line with two delayed side parts', async () => {
    const tones = melody.flatMap((p, i) => [
      {note: note('sung' + i, p, i * .5 + .06, .40), left: .55, right: .55, octave: .28, third: .12},
      {note: note('left' + i, harmony[i], i * .5 + .19, .23), left: .46, right: 0, octave: .28, third: .12},
      {note: note('right' + i, [76, 79][i % 2], i * .5 + .19, .23), left: 0, right: .34, octave: .28, third: .12},
    ]);
    // Source events captured at the category worker in production Chrome, rounded to ms and percent.
    const slices = [
      [60,23,151,72],[60,186,313,74],[76,186,232,55],[79,186,244,56],
      [62,522,151,72],[77,673,255,59],[79,673,255,59],[62,685,313,68],
      [64,1033,139,72],[64,1184,313,68],[76,1184,244,60],[65,1556,131,77],
      [79,1675,255,66],[65,1687,313,62],[74,1687,244,66],[67,2023,151,75],
      [67,2186,313,70],[72,2186,232,60],[76,2186,232,63],[65,2522,464,66],
      [74,2673,255,65],[79,2673,255,66],[64,3184,305,69],[76,3184,247,59],
      [62,3524,151,72],[77,3675,244,59],[79,3675,255,60],[62,3687,325,68],
    ];
    const raw = slices.map(([p, start, duration, velocity], i) => note('model' + i, p, start / 1000, duration / 1000, velocity / 100));
    const pairs = new Map<string, string>();
    const spatial = await measureMelodyEvidence(recording(tones, 0, 24000), raw, 0, new AbortController().signal, pairs);
    expect(pairs.size).toBe(6);
    const joined = joinMelodyContinuations(raw, pairs), kept = selectMelodyFocusIds(joined, 'game', 60, spatial);
    const selected = joined.filter(n => kept.has(n.id));
    expect(selected.map(n => n.pitch)).toEqual(melody);
    expect(selected[6].startSec).toBe(3.184); // The model missed this note's first 124 ms.
  });

  it('aborts before reading audio and yields so the caller can cancel an in-flight measurement', async () => {
    const notes = [note('n', 60, 0)], source = recording([{note: notes[0], left: .4, right: 0}]);
    await expect(measureMelodyEvidence(source, notes, 0, AbortSignal.abort())).rejects.toMatchObject({name: 'AbortError'});
    const controller = new AbortController();
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 9));
    try {
      const pending = measureMelodyEvidence(source, notes, 0, controller.signal);
      controller.abort();
      await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    } finally { clock.mockRestore(); }
  });
});
