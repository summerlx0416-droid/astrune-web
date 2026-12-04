import type { NoteDocument, TempoPoint, PerformanceNote, PedalEvent } from './types';
import { parseNoteDocument, secondsToBeat } from './notes';

export const MIDI_LIMITS = Object.freeze({ bytes: 1_048_576, notes: 50_000, events: 250_000, tracks: 256, ppq: 960 });
export interface MidiDiagnostic {
  code: string;
  message: string;
  noteIds?: string[];
  eventIds?: string[];
  track?: number;
  tick?: number;
  offset?: number;
  details?: Record<string, unknown>;
}
export class MidiError extends Error {
  constructor(public readonly code: string, message: string, public readonly context: Omit<MidiDiagnostic, 'code' | 'message'> = {}) {
    super(message); this.name = 'MidiError';
  }
}
const fail = (code: string, message: string, context: MidiError['context'] = {}): never => { throw new MidiError(code, message, context); };
const MAX_DELTA = 0x0fff_ffff;
type Event = { tick: number; order: number; sequence: number; bytes: number[] };
const ascii = (s: string): number[] => Array.from(s, c => c.charCodeAt(0));
function u32(n: number): number[] { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function vlq(n: number): number[] {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_DELTA) fail('DELTA_OUT_OF_RANGE', 'SMF delta must fit an unsigned 28-bit VLQ', { details: { value: n } });
  const bytes = [n & 127]; while ((n = Math.floor(n / 128)) > 0) bytes.unshift((n & 127) | 128); return bytes;
}
function chunk(tag: string, bytes: number[]): number[] { return [...ascii(tag), ...u32(bytes.length), ...bytes]; }
function meta(type: number, bytes: number[]): number[] { return [255, type, ...vlq(bytes.length), ...bytes]; }
function trackBytes(events: Event[], endTick: number): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order || a.sequence - b.sequence);
  const result: number[] = []; let previous = 0;
  for (const e of events) { result.push(...vlq(e.tick - previous), ...e.bytes); previous = e.tick; }
  result.push(...vlq(endTick - previous), 255, 47, 0);
  return chunk('MTrk', result);
}
export interface MidiWriteResult {
  bytes: Uint8Array;
  format: 1;
  ppq: 960;
  warnings: MidiDiagnostic[];
  /** Both tick-rounding and encoded-tempo error are exposed; score ticks are never used. */
  timing: { eventCount: number; maximumTickRounding: number; maximumPerformanceErrorSec: number; encodedDurationSec: number };
  lossless: false;
}

/** Pure serialization. Validates through the shared NoteDocument contract; never mutates input. */
export function writeMidi(input: unknown): MidiWriteResult {
  const d = parseNoteDocument(input);
  if (!d.tempoMap.length) fail('TEMPO_UNCONFIRMED', 'Confirm a tempo map before MIDI export');
  if (!d.timeSignatures.length) fail('SIGNATURE_UNCONFIRMED', 'Confirm a time signature before MIDI export');
  const warnings: MidiDiagnostic[] = [{ code: 'DOCUMENT_METADATA_NOT_EXPORTED', message: 'SMF preserves performance events, not source hashes, revision IDs, note IDs, or separate score quantization' }];
  const cents = d.notes.filter(n => n.pitchCents !== 0);
  if (cents.length) fail('MICROTONAL_UNSUPPORTED', 'This MIDI writer cannot preserve pitchCents', { noteIds: cents.map(n => n.id) });
  const voices = new Map(d.voices.map(v => [v.id, v]));
  const emitted = d.notes.filter(n => n.velocity !== 0);
  const skipped = d.notes.filter(n => n.velocity === 0);
  if (skipped.length) warnings.push({ code: 'ZERO_VELOCITY_SKIPPED', message: 'Velocity-zero document notes were not encoded as note-on events', noteIds: skipped.map(n => n.id) });
  const keyed = new Map<string, PerformanceNote[]>();
  for (const n of emitted) { const key = `${voices.get(n.voiceId)!.channel}:${n.pitch}`; const group = keyed.get(key) ?? []; group.push(n); keyed.set(key, group); }
  // One MIDI channel/pitch cannot identify two simultaneously held keys, including cross-voice data.
  for (const [key, group] of keyed) {
    group.sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
    for (let i = 1; i < group.length; i++) if (group[i].startSec < group[i - 1].startSec + group[i - 1].durationSec) {
      fail('SAME_PITCH_OVERLAP', 'Overlapping notes on the same channel and pitch cannot be represented unambiguously', { noteIds: [group[i - 1].id, group[i].id], details: { channelPitch: key } });
    }
  }
  let sequence = 0, maximumTickRounding = 0, maximumPerformanceErrorSec = 0, eventCount = 0;
  const rawTick = (sec: number) => secondsToBeat(d.tempoMap, sec) * MIDI_LIMITS.ppq;
  const tickAt = (sec: number) => { const raw = rawTick(sec), tick = Math.round(raw); maximumTickRounding = Math.max(maximumTickRounding, Math.abs(tick - raw)); return tick; };
  const encodedTempos = d.tempoMap.map((t, i) => {
    const micros = Math.round(60_000_000 / t.bpm), tick = tickAt(t.timeSec);
    if (micros < 1 || micros > 0xffffff) fail('TEMPO_OUT_OF_RANGE', 'Tempo does not fit the SMF 24-bit microsecond field', { details: { index: i } });
    if (60_000_000 / t.bpm !== micros) warnings.push({ code: 'TEMPO_MICROSECOND_ROUNDING', message: 'SMF tempo uses integer microseconds per quarter note', tick, details: { index: i, bpm: t.bpm, encodedMicroseconds: micros } });
    return { tick, micros };
  });
  for (let i = 1; i < encodedTempos.length; i++) if (encodedTempos[i].tick <= encodedTempos[i - 1].tick) fail('TEMPO_TICK_COLLISION', 'Distinct tempo points collapse to one PPQ960 tick', { details: { indices: [i - 1, i] } });
  const encodedSeconds = (tick: number) => {
    let sec = 0, previous = encodedTempos[0];
    for (let i = 1; i < encodedTempos.length && encodedTempos[i].tick <= tick; i++) { const next = encodedTempos[i]; sec += (next.tick - previous.tick) * previous.micros / 1_000_000 / MIDI_LIMITS.ppq; previous = next; }
    return sec + (tick - previous.tick) * previous.micros / 1_000_000 / MIDI_LIMITS.ppq;
  };
  const timedTick = (sec: number) => { const tick = tickAt(sec); maximumPerformanceErrorSec = Math.max(maximumPerformanceErrorSec, Math.abs(encodedSeconds(tick) - sec)); return tick; };
  const conductor: Event[] = [];
  for (const t of encodedTempos) conductor.push({ tick: t.tick, order: 0, sequence: sequence++, bytes: meta(81, [(t.micros >>> 16) & 255, (t.micros >>> 8) & 255, t.micros & 255]) });
  let previousSignatureTick = -1;
  for (const s of d.timeSignatures) {
    const tick = Math.round(s.beat * MIDI_LIMITS.ppq);
    if (tick <= previousSignatureTick) fail('SIGNATURE_TICK_COLLISION', 'Distinct signatures collapse to one PPQ960 tick');
    if (s.beat > secondsToBeat(d.tempoMap, d.durationSec)) fail('SIGNATURE_AFTER_END', 'A time signature lies after the document duration', { tick });
    maximumTickRounding = Math.max(maximumTickRounding, Math.abs(tick - s.beat * MIDI_LIMITS.ppq));
    conductor.push({ tick, order: 1, sequence: sequence++, bytes: meta(88, [s.numerator, Math.log2(s.denominator), 24, 8]) }); previousSignatureTick = tick;
  }
  const endTick = timedTick(d.durationSec);
  const tracks: number[][] = [trackBytes(conductor, endTick)];
  for (const voice of d.voices) {
    const text = Array.from(new TextEncoder().encode(voice.name));
    if (text.some(x => x > 127)) warnings.push({ code: 'UTF8_TRACK_NAME', message: 'Non-ASCII track name is encoded as UTF-8; SMF does not declare text encoding', details: { voiceId: voice.id } });
    const events: Event[] = [{ tick: 0, order: 0, sequence: sequence++, bytes: meta(3, text) }, { tick: 0, order: 1, sequence: sequence++, bytes: [192 | voice.channel, voice.program] }];
    for (const n of emitted.filter(n => n.voiceId === voice.id)) {
      const start = timedTick(n.startSec), end = timedTick(n.startSec + n.durationSec);
      if (end <= start) fail('NOTE_SUBTICK_DURATION', 'A note has no positive duration after MIDI tick rounding', { noteIds: [n.id], details: { startTick: start, endTick: end } });
      const roundedVelocity = Math.round(n.velocity * 127);
      // Positive sub-step velocities stay audible; this lossy mapping is always diagnosed.
      const velocity = Math.max(1, roundedVelocity);
      if (velocity / 127 !== n.velocity) warnings.push({ code: 'VELOCITY_QUANTIZED', message: 'Velocity mapped to the MIDI 1..127 integer range', noteIds: [n.id], details: { original: n.velocity, encoded: velocity } });
      events.push({ tick: start, order: 4, sequence: sequence++, bytes: [144 | voice.channel, n.pitch, velocity] }, { tick: end, order: 2, sequence: sequence++, bytes: [128 | voice.channel, n.pitch, 0] });
    }
    for (const p of d.pedal.filter(p => p.voiceId === voice.id)) events.push({ tick: timedTick(p.timeSec), order: 3, sequence: sequence++, bytes: [176 | voice.channel, p.controller ?? 64, p.value] });
    const boundaryTicks = new Set(events.filter(e => (e.bytes[0] & 0xf0) === 0x80 || (e.bytes[0] & 0xf0) === 0x90).map(e => e.tick));
    const pedalTies = events.filter(e => (e.bytes[0] & 0xf0) === 0xb0 && boundaryTicks.has(e.tick));
    if (pedalTies.length) warnings.push({ code: 'SIMULTANEOUS_PEDAL_NOTE_ORDER', message: pedalTies.some(e => e.bytes[1] === 67) ? 'NoteDocument has no cross-event order; equal MIDI ticks use note-off, then CC64/CC67 in document order, then note-on' : 'NoteDocument has no cross-event order; equal MIDI ticks use note-off, then CC64, then note-on', details: { voiceId: voice.id, ticks: [...new Set(pedalTies.map(e => e.tick))] } });
    tracks.push(trackBytes(events, endTick)); eventCount += events.length + 1;
  }
  eventCount += conductor.length + 1;
  const size = 14 + tracks.reduce((n, t) => n + t.length, 0);
  if (size > MIDI_LIMITS.bytes) fail('FILE_SIZE_LIMIT', 'MIDI export exceeds the 1MiB bounded import/export limit', { details: { bytes: size } });
  const bytes = new Uint8Array(size); bytes.set([...ascii('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length, 3, 192]);
  let offset = 14; for (const t of tracks) { bytes.set(t, offset); offset += t.length; }
  if (maximumTickRounding > 0 || maximumPerformanceErrorSec > 1e-12) warnings.push({ code: 'PERFORMANCE_TIME_QUANTIZED', message: 'Performance seconds were rounded to MIDI ticks and integer-tempo timing; the source document is unchanged', details: { maximumTickRounding, maximumPerformanceErrorSec } });
  return { bytes, format: 1, ppq: 960, warnings, timing: { eventCount, maximumTickRounding, maximumPerformanceErrorSec, encodedDurationSec: encodedSeconds(endTick) }, lossless: false };
}

type ParsedEvent = { tick: number; track: number; offset: number; sequence: number; kind: 'on' | 'off' | 'program' | 'pedal' | 'tempo' | 'signature'; channel: number; a: number; b: number };
export interface MidiReadSource { documentId: string; assetId: string; sha256: string }
export interface MidiReadResult {
  document: NoteDocument;
  diagnostics: MidiDiagnostic[];
  format: 0 | 1;
  inputPpq: number;
  tracks: number;
  lossless: false;
}

/** Bounded semantic import, not a universal/lossless MIDI editor. Unsupported performance events fail closed. */
export function readMidi(input: Uint8Array, source: MidiReadSource): MidiReadResult {
  if (!(input instanceof Uint8Array)) fail('INVALID_BYTES', 'Expected Uint8Array');
  if (!source || typeof source.documentId !== 'string' || typeof source.assetId !== 'string' || typeof source.sha256 !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(source.documentId) || !/^[A-Za-z0-9-]{1,100}$/.test(source.assetId) || !/^[a-f0-9]{64}$/.test(source.sha256)) fail('INVALID_IMPORT_SOURCE', 'Import requires a 1..64-character document ID, stable asset ID and lowercase SHA256');
  if (input.byteLength > MIDI_LIMITS.bytes) fail('FILE_SIZE_LIMIT', 'MIDI input exceeds 1MiB');
  const bytes = input; let position = 0, trackEnd = bytes.length, activeTrack = -1, tick = 0, eventCounter = 0, noteCounter = 0;
  const diagnostics: MidiDiagnostic[] = [{ code: 'SEMANTIC_IMPORT_NOT_LOSSLESS', message: 'SMF is imported into the supported NoteDocument subset; original bytes must remain attached as the source asset' }];
  const warn = (code: string, message: string, details: Record<string, unknown> = {}) => {
    if (diagnostics.length < 1000) diagnostics.push({ code, message, track: activeTrack, tick, offset: position, details });
    else if (diagnostics.at(-1)?.code !== 'DIAGNOSTIC_LIMIT') diagnostics.push({ code: 'DIAGNOSTIC_LIMIT', message: 'Further repeated non-performance diagnostics were suppressed', details: { maximum: 1000 } });
  };
  const bad = (code: string, message: string, details: Record<string, unknown> = {}): never => fail(code, message, { track: activeTrack, tick, offset: position, details });
  const need = (count: number) => { if (!Number.isSafeInteger(count) || count < 0 || position + count > trackEnd) bad('TRUNCATED', 'SMF event or chunk exceeds its declared byte boundary', { requested: count, remaining: trackEnd - position }); };
  const byte = () => { need(1); return bytes[position++]; };
  const uint16 = () => byte() * 256 + byte();
  const uint32 = () => byte() * 0x1000000 + byte() * 0x10000 + byte() * 256 + byte();
  const tag = () => String.fromCharCode(byte(), byte(), byte(), byte());
  const readVlq = () => { let n = 0; for (let i = 0; i < 4; i++) { const b = byte(); n = n * 128 + (b & 127); if (!(b & 128)) return n; } return bad('VLQ_TOO_LONG', 'SMF VLQ exceeds four bytes'); };
  const dataByte = () => { const b = byte(); if (b > 127) bad('INVALID_DATA_BYTE', 'MIDI channel data bytes must be less than 128'); return b; };
  if (tag() !== 'MThd') bad('HEADER_TAG', 'Expected MThd header');
  const headerSize = uint32(); if (headerSize < 6) bad('HEADER_LENGTH', 'MThd must contain at least six bytes'); need(headerSize);
  const formatNumber = uint16(), ntracks = uint16(), division = uint16();
  if (formatNumber === 2) bad('FORMAT2_UNSUPPORTED', 'Asynchronous SMF format 2 patterns cannot be represented by one NoteDocument');
  if (formatNumber !== 0 && formatNumber !== 1) bad('FORMAT_UNSUPPORTED', 'Only SMF formats 0 and 1 are supported', { format: formatNumber });
  const format = formatNumber as 0 | 1;
  if (ntracks < 1 || ntracks > MIDI_LIMITS.tracks || (format === 0 && ntracks !== 1)) bad('TRACK_COUNT', 'Invalid or unsupported track count', { tracks: ntracks });
  if (division & 0x8000) bad('SMPTE_UNSUPPORTED', 'SMPTE time division is not a confirmed beat tempo map');
  if (division === 0) bad('DIVISION_ZERO', 'PPQN division cannot be zero');
  if (headerSize > 6) { warn('HEADER_EXTENSION_NOT_PRESERVED', 'Additional MThd fields are not retained', { bytes: headerSize - 6 }); position += headerSize - 6; }
  const events: ParsedEvent[] = [], names = new Map<number, string>(); let maxEndTick = 0;
  for (let tr = 0; tr < ntracks; tr++) {
    activeTrack = tr; trackEnd = bytes.length; tick = 0;
    if (tag() !== 'MTrk') bad('TRACK_TAG', 'Expected declared MTrk chunk');
    const length = uint32(); need(length); trackEnd = position + length;
    let running = 0, ended = false;
    while (position < trackEnd) {
      tick += readVlq(); if (!Number.isSafeInteger(tick)) bad('TICK_OVERFLOW', 'Absolute MIDI tick is not a safe integer');
      if (++eventCounter > MIDI_LIMITS.events) bad('EVENT_LIMIT', 'MIDI exceeds the bounded 250000-event limit');
      const offset = position; let status = byte();
      if (status < 128) { if (!running) bad('RUNNING_STATUS_MISSING', 'Data byte has no preceding channel running status'); position--; status = running; }
      if (status >= 128 && status <= 239) {
        running = status; const kind = status >> 4, channel = status & 15, a = dataByte(), b = kind === 12 || kind === 13 ? 0 : dataByte();
        let eventKind: ParsedEvent['kind'];
        if (kind === 8 || (kind === 9 && b === 0)) { eventKind = 'off'; if (kind === 8 && b !== 0) warn('RELEASE_VELOCITY_NOT_PRESERVED', 'NoteDocument does not model note-off velocity', { channel, pitch: a, velocity: b }); }
        else if (kind === 9) { eventKind = 'on'; if (++noteCounter > MIDI_LIMITS.notes) bad('NOTE_LIMIT', 'MIDI exceeds 50000 note-on events'); }
        else if (kind === 12) eventKind = 'program';
        else if (kind === 11 && (a === 64 || a === 67)) eventKind = 'pedal';
        else bad('CHANNEL_EVENT_UNSUPPORTED', 'This channel event affects performance but is not representable by NoteDocument', { status, channel, data: [a, b] });
        events.push({ tick, track: tr, offset, sequence: eventCounter, kind: eventKind!, channel, a, b });
      } else if (status === 255) {
        running = 0;
        const type = byte(); if (type > 127) bad('META_TYPE', 'SMF meta event type must be less than 128');
        const size = readVlq(); need(size); const payload = bytes.subarray(position, position + size); position += size;
        if (type === 47) { if (size !== 0) bad('EOT_LENGTH', 'End-of-track payload must be empty'); if (position !== trackEnd) bad('AFTER_EOT', 'Data remains after end-of-track'); ended = true; }
        else if (type === 81) {
          if (size < 3) bad('TEMPO_LENGTH', 'Tempo meta event needs three bytes');
          const micros = payload[0] * 65536 + payload[1] * 256 + payload[2]; if (micros === 0) bad('TEMPO_ZERO', 'Tempo microseconds cannot be zero');
          if (size > 3) warn('META_EXTENSION_NOT_PRESERVED', 'Additional tempo payload bytes are not retained', { type, byteLength: size });
          events.push({ tick, track: tr, offset, sequence: eventCounter, kind: 'tempo', channel: -1, a: micros, b: 0 });
        } else if (type === 88) {
          if (size < 4) bad('SIGNATURE_LENGTH', 'Time signature meta event needs four bytes');
          const denominator = 2 ** payload[1];
          if (payload[0] < 1 || payload[0] > 32 || ![1, 2, 4, 8, 16, 32].includes(denominator)) bad('SIGNATURE_UNSUPPORTED', 'Time signature exceeds the NoteDocument range', { numerator: payload[0], denominator });
          if (size > 4 || payload[2] !== 24 || payload[3] !== 8) warn('SIGNATURE_AUXILIARY_NOT_PRESERVED', 'Metronome and notated-32nd fields are not represented by NoteDocument', { bytes: Array.from(payload) });
          events.push({ tick, track: tr, offset, sequence: eventCounter, kind: 'signature', channel: -1, a: payload[0], b: denominator });
        } else if ([32, 33, 84, 127].includes(type)) {
          bad('META_SEMANTICS_UNSUPPORTED', 'Channel prefix, MIDI port, SMPTE offset or sequencer-specific semantics cannot be preserved', { type, byteLength: size });
        } else if (type === 3 && tick === 0 && !names.has(tr)) {
          let name: string; try { name = new TextDecoder('utf-8', { fatal: true }).decode(payload); } catch { name = Array.from(payload, x => String.fromCharCode(x)).join(''); warn('TEXT_ENCODING_ASSUMED_LATIN1', 'Invalid UTF-8 track name was read byte-for-codepoint'); }
          if (payload.some(x => x > 127)) warn('TEXT_ENCODING_UNDECLARED', 'SMF does not declare a track-name encoding');
          if (name.length >= 1 && name.length <= 200) names.set(tr, name); else warn('TRACK_NAME_NOT_PRESERVED', 'Track name is empty or exceeds the document length limit', { byteLength: size });
        } else warn('META_NOT_PRESERVED', 'Non-performance meta event is not represented by NoteDocument', { type, byteLength: size });
      } else if (status === 240 || status === 247) {
        running = 0; const length = readVlq(); need(length); bad('SYSEX_UNSUPPORTED', 'SysEx or escaped system bytes may change playback and cannot be preserved', { status, byteLength: length });
      } else bad('STATUS_UNSUPPORTED', 'System-common/realtime bytes are not direct SMF events', { status });
    }
    if (!ended) bad('EOT_MISSING', 'Each declared track must end with FF 2F 00');
    maxEndTick = Math.max(maxEndTick, tick);
  }
  trackEnd = bytes.length; if (position !== bytes.length) bad('TRAILING_BYTES', 'Bytes remain after the declared tracks');
  events.sort((a, b) => a.tick - b.tick || a.track - b.track || a.sequence - b.sequence);
  const collapse = (kind: 'tempo' | 'signature'): ParsedEvent[] => {
    const result: ParsedEvent[] = [];
    for (const e of events.filter(e => e.kind === kind)) {
      if (format === 1 && e.track !== 0) { activeTrack = e.track; tick = e.tick; warn('GLOBAL_META_OUTSIDE_CONDUCTOR', 'Global timing metadata was merged from another track', { kind }); }
      const last = result.at(-1);
      if (last?.tick === e.tick) {
        if (last.a !== e.a || last.b !== e.b) fail('GLOBAL_META_CONFLICT', 'Conflicting timing events at one tick', { track: e.track, tick: e.tick, offset: e.offset, details: { kind } });
        activeTrack = e.track; tick = e.tick; warn('DUPLICATE_GLOBAL_META', 'Identical timing event is represented once', { kind });
      } else result.push(e);
    }
    return result;
  };
  const tempos = collapse('tempo'), signatures = collapse('signature');
  if (!tempos.length || tempos[0].tick !== 0) fail('TEMPO_UNCONFIRMED', 'Import requires an explicit tempo at tick zero; no implicit 120 BPM');
  if (!signatures.length || signatures[0].tick !== 0) fail('SIGNATURE_UNCONFIRMED', 'Import requires an explicit signature at tick zero; no implicit 4/4');
  const tempoMap: TempoPoint[] = []; let sec = 0, previousTick = 0, micros = tempos[0].a;
  for (const e of tempos) { sec += (e.tick - previousTick) * micros / 1_000_000 / division; const bpm = 60_000_000 / e.a; if (bpm < 20 || bpm > 300) fail('TEMPO_CONTRACT_RANGE', 'Tempo exceeds the shared NoteDocument 20..300 BPM range', { tick: e.tick, details: { bpm } }); tempoMap.push({ timeSec: sec, beat: e.tick / division, bpm }); previousTick = e.tick; micros = e.a; }
  const timeAt = (t: number) => { let result = 0, last = tempos[0]; for (let i = 1; i < tempos.length && tempos[i].tick <= t; i++) { const next = tempos[i]; result += (next.tick - last.tick) * last.a / 1_000_000 / division; last = next; } return result + (t - last.tick) * last.a / 1_000_000 / division; };
  const programEvents = events.filter(e => e.kind === 'program');
  const channels = [...new Set(events.filter(e => e.channel >= 0).map(e => e.channel))].sort((a, b) => a - b);
  if (!channels.length) fail('VOICE_UNCONFIRMED', 'Conductor-only MIDI has no explicit channel/program; provide a voice before importing it');
  const voices = channels.map(channel => {
    const programs = programEvents.filter(e => e.channel === channel), first = programs[0];
    if (!first || first.tick !== 0) fail('PROGRAM_UNCONFIRMED', 'Each used channel requires an explicit tick-zero program', { details: { channel } });
    const firstOn = events.find(e => e.channel === channel && e.kind === 'on');
    if (firstOn && firstOn.tick === 0 && (firstOn.track < first.track || (firstOn.track === first.track && firstOn.sequence < first.sequence))) fail('PROGRAM_AFTER_INITIAL_NOTE', 'Tick-zero program follows the first note-on; its initial instrument cannot be confirmed', { track: first.track, tick: 0, offset: first.offset, details: { channel } });
    if (programs.some(e => e.a !== first.a || e.tick !== 0)) fail('PROGRAM_CHANGE_UNSUPPORTED', 'Program changes over time cannot be represented by one NoteVoice', { details: { channel, events: programs.map(e => ({ tick: e.tick, program: e.a })) } });
    if (programs.length > 1) { activeTrack = first.track; tick = 0; warn('DUPLICATE_PROGRAM', 'Identical tick-zero channel programs are represented once', { channel }); }
    const channelTracks = [...new Set(events.filter(e => e.channel === channel).map(e => e.track))];
    if (channelTracks.length > 1) { activeTrack = first.track; tick = 0; warn('CHANNEL_TRACKS_MERGED', 'One channel spans multiple source tracks; original track partition is not retained', { channel, tracks: channelTracks }); }
    return { id: `${source.documentId}-ch${channel}`, name: names.get(first.track) ?? `MIDI channel ${channel + 1}`, channel, program: first.a };
  });
  const open = new Map<string, ParsedEvent>(), notes: PerformanceNote[] = [], pedal: PedalEvent[] = [];
  const softPedalEvents = events.filter(e => e.kind === 'pedal' && e.a === 67);
  if (softPedalEvents.length) warn('CC67_RETAINED_NOT_SIMULATED', 'CC67 values and times are retained for MIDI and notation; the fixed harmonic reference timbre does not simulate soft pedal', { count: softPedalEvents.length });
  const noteBoundaryKeys = new Set(events.filter(e => e.kind === 'on' || e.kind === 'off').map(e => `${e.channel}:${e.tick}`));
  const pedalBoundaryTies = events.filter(e => e.kind === 'pedal' && noteBoundaryKeys.has(`${e.channel}:${e.tick}`));
  if (pedalBoundaryTies.length) { activeTrack = pedalBoundaryTies[0].track; tick = pedalBoundaryTies[0].tick; warn('SIMULTANEOUS_PEDAL_NOTE_ORDER_NOT_PRESERVED', pedalBoundaryTies.some(e => e.a === 67) ? 'Source equal-tick CC64/CC67/note ordering is not retained by NoteDocument; export uses note-off, CC64/CC67 in document order, note-on' : 'Source equal-tick CC64/note ordering is not retained by NoteDocument; export uses note-off, CC64, note-on', { events: pedalBoundaryTies.slice(0, 100).map(e => ({ track: e.track, tick: e.tick, offset: e.offset })), count: pedalBoundaryTies.length }); }
  for (const e of events) {
    const key = `${e.channel}:${e.a}`, voiceId = `${source.documentId}-ch${e.channel}`, eventId = `${source.documentId}-t${e.track}-e${e.sequence}`;
    if (e.kind === 'on') {
      const previous = open.get(key);
      if (previous) fail('SAME_PITCH_OVERLAP', 'MIDI has overlapping note-ons on the same channel and pitch', { noteIds: [`${source.documentId}-t${previous.track}-e${previous.sequence}`, eventId], eventIds: [`${source.documentId}-t${previous.track}-e${previous.sequence}`, eventId], track: e.track, tick: e.tick, offset: e.offset });
      open.set(key, e);
    } else if (e.kind === 'off') {
      const start = open.get(key) ?? fail('UNMATCHED_NOTE_OFF', 'Note-off has no preceding active note-on', { eventIds: [eventId], track: e.track, tick: e.tick, offset: e.offset });
      const id = `${source.documentId}-t${start.track}-e${start.sequence}`, startSec = timeAt(start.tick), durationSec = timeAt(e.tick) - startSec;
      if (durationSec < 0.001) fail('NOTE_DURATION_CONTRACT_RANGE', 'Imported note is shorter than the shared 1ms minimum', { noteIds: [id], track: e.track, tick: e.tick, details: { durationSec } });
      notes.push({ id, pitch: start.a, pitchCents: 0, startSec, durationSec, velocity: start.b / 127, voiceId, sourceNoteIds: [] }); open.delete(key);
    } else if (e.kind === 'pedal') pedal.push({ id: eventId, voiceId, timeSec: timeAt(e.tick), value: e.b, ...(e.a === 67 ? { controller: 67 as const } : {}) });
  }
  if (open.size) fail('UNTERMINATED_NOTES', 'Active notes remain at end-of-track/file', { eventIds: [...open.values()].map(e => `${source.documentId}-t${e.track}-e${e.sequence}`) });
  notes.sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
  const document = parseNoteDocument({ format: 'shengxu-note-document/1', id: source.documentId, stage: 'raw', source: { kind: 'midi', assetId: source.assetId, sha256: source.sha256 }, sourceRawRevisionId: null, parentRevisionId: null, durationSec: timeAt(maxEndTick), voices, notes, tempoMap, timeSignatures: signatures.map(e => ({ beat: e.tick / division, numerator: e.a, denominator: e.b })), pedal });
  return { document, diagnostics, format, inputPpq: division, tracks: ntracks, lossless: false };
}
