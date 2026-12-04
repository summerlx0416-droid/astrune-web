import { MIDI_LIMITS, type MidiDiagnostic } from './midi';

export interface MidiImportRecord {
  format: 'shengxu-midi-source/1';
  reader: 'shengxu-smf-reader/1';
  assetId: string;
  sha256: string;
  inputFormat: 0 | 1;
  inputPpq: number;
  tracks: number;
  diagnostics: MidiDiagnostic[];
  lossless: false;
}
export class MidiImportRecordError extends Error {
  readonly code = 'INVALID_MIDI_IMPORT_RECORD';
  constructor(readonly path: string, detail: string) { super(`${path}: ${detail}`); this.name = 'MidiImportRecordError'; }
}
const bad = (path: string, detail: string): never => { throw new MidiImportRecordError(path, detail); };
function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad(path, 'Expected plain object');
  if (Object.getOwnPropertySymbols(value).length) bad(path, 'Symbol keys cannot be archived');
  if (Object.values(Object.getOwnPropertyDescriptors(value)).some(d => !d.enumerable || !Object.hasOwn(d, 'value'))) bad(path, 'Expected enumerable JSON data properties');
  return value as Record<string, unknown>;
}
function jsonArray(value: unknown[], path: string) {
  if (Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length ||
    Object.keys(value).length !== value.length || !Object.keys(value).every((k, i) => k === String(i))) bad(path, 'Expected dense JSON array without extra properties');
}
function keys(value: Record<string, unknown>, required: string[], optional: string[], path: string) {
  for (const k of required) if (!Object.hasOwn(value, k)) bad(path + '.' + k, 'Missing field');
  for (const k of Object.keys(value)) if (!required.includes(k) && !optional.includes(k)) bad(path + '.' + k, 'Unknown field');
}
function integer(value: unknown, min: number, max: number, path: string) { if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) bad(path, 'Integer outside supported range'); }
function stableId(value: unknown, path: string) { if (typeof value !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(value)) bad(path, 'Invalid stable ID'); }
function ids(value: unknown, path: string) {
  if (!Array.isArray(value) || value.length > MIDI_LIMITS.events) bad(path, 'Invalid ID array');
  jsonArray(value as unknown[], path);
  for (const [i, v] of (value as unknown[]).entries()) stableId(v, `${path}[${i}]`);
}
function finiteJson(value: unknown, path: string, ancestors: Set<object>, depth = 0): void {
  // Reader diagnostics have shallow JSON details. Reject shapes that would lose
  // data (undefined, NaN, classes, cycles) when the source record is archived.
  if (depth > 16) bad(path, 'Diagnostic JSON is nested beyond the reader shape');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object') return bad(path, 'Expected finite JSON value');
  if (ancestors.has(value)) bad(path, 'Circular diagnostic JSON');
  ancestors.add(value);
  if (Array.isArray(value)) {
    jsonArray(value, path);
    for (let i = 0; i < value.length; i++) { if (!Object.hasOwn(value, i)) bad(path, 'Sparse arrays cannot be archived'); finiteJson(value[i], `${path}[${i}]`, ancestors, depth + 1); }
  } else for (const [k, v] of Object.entries(object(value, path))) finiteJson(v, path + '.' + k, ancestors, depth + 1);
  ancestors.delete(value);
}
/** Strict structural/JSON validation only. The trusted persistence boundary
 * must compare this record and its raw document with the actual source bytes. */
export function parseMidiImportRecord(input: unknown): MidiImportRecord {
  const record = object(input, 'midiImport');
  keys(record, ['format', 'reader', 'assetId', 'sha256', 'inputFormat', 'inputPpq', 'tracks', 'diagnostics', 'lossless'], [], 'midiImport');
  if (record.format !== 'shengxu-midi-source/1' || record.reader !== 'shengxu-smf-reader/1' || record.lossless !== false) bad('midiImport', 'Unsupported format/reader or lossless claim');
  stableId(record.assetId, 'midiImport.assetId');
  if (typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.sha256)) bad('midiImport.sha256', 'Expected lowercase SHA256');
  if (record.inputFormat !== 0 && record.inputFormat !== 1) bad('midiImport.inputFormat', 'Only synchronous SMF0/1');
  integer(record.inputPpq, 1, 32767, 'midiImport.inputPpq'); integer(record.tracks, 1, MIDI_LIMITS.tracks, 'midiImport.tracks');
  if (record.inputFormat === 0 && record.tracks !== 1) bad('midiImport.tracks', 'SMF0 has one track');
  if (!Array.isArray(record.diagnostics) || record.diagnostics.length > 1001) bad('midiImport.diagnostics', 'Reader diagnostics exceed their original bound');
  jsonArray(record.diagnostics as unknown[], 'midiImport.diagnostics');
  for (const [i, diagnostic] of (record.diagnostics as unknown[]).entries()) {
    const p = `midiImport.diagnostics[${i}]`, d = object(diagnostic, p);
    keys(d, ['code', 'message'], ['noteIds', 'eventIds', 'track', 'tick', 'offset', 'details'], p);
    if (typeof d.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,99}$/.test(d.code)) bad(p + '.code', 'Invalid diagnostic code');
    if (typeof d.message !== 'string' || d.message.length === 0 || d.message.length > 5000) bad(p + '.message', 'Invalid diagnostic message');
    if (Object.hasOwn(d, 'noteIds')) ids(d.noteIds, p + '.noteIds');
    if (Object.hasOwn(d, 'eventIds')) ids(d.eventIds, p + '.eventIds');
    if (Object.hasOwn(d, 'track')) integer(d.track, 0, MIDI_LIMITS.tracks - 1, p + '.track');
    if (Object.hasOwn(d, 'tick')) integer(d.tick, 0, Number.MAX_SAFE_INTEGER, p + '.tick');
    if (Object.hasOwn(d, 'offset')) integer(d.offset, 0, MIDI_LIMITS.bytes, p + '.offset');
    if (Object.hasOwn(d, 'details')) { object(d.details, p + '.details'); finiteJson(d.details, p + '.details', new Set()); }
  }
  return structuredClone(input) as MidiImportRecord;
}
