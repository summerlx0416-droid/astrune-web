import { Inflate } from 'fflate';
import type { Project } from '../domain/model';
import { validateProject } from '../domain/validation';
import { sha256Bytes } from '../domain/command-digest';
import { parseNoteDocument } from './notes';
import type { NoteDocument } from './types';
import { parseTranscriptionRecord, verifyTranscriptionProjectBindings, type TranscriptionRecord } from './transcription';
import { NOTE_REFERENCE_MANIFEST_MIME, verifyNoteReferenceProjectArtifacts } from './reference-retention';

export interface TranscriptionArtifactBinding {
  format: 'shengxu-transcription-binding/1'; jobId: string; rawRevisionId: string; rawDocumentId: string;
  source: { assetId: string; sha256: string; rangeStartSec: number; rangeEndSec: number; pcm: TranscriptionRecord['pcm'] };
  backend: { id: 'basic-pitch-onnx'; version: '0.4.0'; weightsSha256: string; workerSha256: string; runtimeLockSha256: string };
  parameters: TranscriptionRecord['parameters'];
}
const MAX = 64 * 1024 * 1024, NPZ_MAX = 48 * 1024 * 1024, EPS = 1e-9;
const MODEL = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec';
const WORKER_FILES = ['manifest.json', 'result.json', 'events.json', 'tensors.npz', 'raw-events.txt', 'module-origins.json'];
const OUTER_FILES = ['binding.json', ...WORKER_FILES];
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
export class TranscriptionArtifactError extends Error {
  readonly code = 'INVALID_TRANSCRIPTION_ARTIFACT';
  constructor(readonly path: string, message: string) { super(`${path}: ${message}`); this.name = 'TranscriptionArtifactError'; }
}
function check(condition: unknown, path: string, message: string): asserts condition { if (!condition) throw new TranscriptionArtifactError(path, message); }
type Obj = Record<string, any>;
function object(v: unknown, p: string): Obj {
  check(v && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v)), p, 'Expected plain object');
  check(!Object.getOwnPropertySymbols(v).length && Object.values(Object.getOwnPropertyDescriptors(v)).every(d => d.enumerable && Object.hasOwn(d, 'value')), p, 'Only JSON data properties');
  return v as Obj;
}
function keys(v: Obj, required: string[], optional: string[], p: string) {
  for (const k of required) check(Object.hasOwn(v, k), `${p}.${k}`, 'Missing field');
  for (const k of Object.keys(v)) check(required.includes(k) || optional.includes(k), `${p}.${k}`, 'Unknown field');
}
function hash(v: unknown, p: string) { check(typeof v === 'string' && /^[a-f0-9]{64}$/.test(v), p, 'Expected lowercase SHA256'); }
function text(v: unknown, p: string, max = 32767) { check(typeof v === 'string' && v.length > 0 && v.length <= max && !v.includes('\0'), p, 'Invalid bounded text'); }
function int(v: unknown, min: number, max: number, p: string) { check(Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max, p, 'Integer outside supported range'); }
function finite(v: unknown, min: number, max: number, p: string) { check(typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max, p, 'Finite number outside supported range'); }
function bytes(v: unknown, p: string): asserts v is Uint8Array { check(v instanceof Uint8Array && v.byteLength <= MAX, p, 'Expected bounded bytes'); }
const canonical = (v: unknown): string => JSON.stringify(v, (_key, x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);
const same = (a: unknown, b: unknown, p: string) => check(canonical(a) === canonical(b), p, 'Fixed identity/content differs');

/** Bounded JSON parser rejects duplicate keys, nonfinite values and deep trees.
 * JSON.parse alone silently overwrites duplicate manifest/identity fields. */
function json(data: Uint8Array, p: string): any {
  bytes(data, p); let s: string;
  try { s = dec.decode(data); } catch { throw new TranscriptionArtifactError(p, 'Invalid UTF8'); }
  let at = 0, items = 0;
  const ws = () => { while (at < s.length && /[\x20\t\n\r]/.test(s[at])) at++; };
  const string = (): string => { const start = at++; while (at < s.length) { const c = s[at++]; if (c === '\\') { at++; continue; } if (c === '"') { const value = JSON.parse(s.slice(start, at)); check(value.length <= 32767, p, 'String too long'); return value; } } throw new TranscriptionArtifactError(p, 'Unterminated string'); };
  const value = (depth: number): any => {
    check(depth <= 24 && ++items <= 1500000, p, 'JSON nesting/item budget exceeded'); ws(); const c = s[at];
    if (c === '"') return string();
    if (c === '{') { at++; ws(); const o = Object.create(null); if (s[at] === '}') { at++; return o; } while (true) { ws(); check(s[at] === '"', p, 'Object key expected'); const k = string(); check(!Object.hasOwn(o, k), p, 'Duplicate JSON key'); ws(); check(s[at++] === ':', p, 'Colon expected'); o[k] = value(depth + 1); ws(); const end = s[at++]; if (end === '}') return o; check(end === ',', p, 'Object delimiter expected'); } }
    if (c === '[') { at++; ws(); const a: any[] = []; if (s[at] === ']') { at++; return a; } while (true) { check(a.length < 100000, p, 'Array budget exceeded'); a.push(value(depth + 1)); ws(); const end = s[at++]; if (end === ']') return a; check(end === ',', p, 'Array delimiter expected'); } }
    for (const [literal, result] of [['true', true], ['false', false], ['null', null]] as const) if (s.startsWith(literal, at)) { at += literal.length; return result; }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(at)); check(match, p, 'Invalid JSON value'); at += match[0].length; const n = Number(match[0]); check(Number.isFinite(n), p, 'Nonfinite JSON number'); return n;
  };
  try { const result = value(0); ws(); check(at === s.length, p, 'Trailing JSON'); return result; }
  catch (e) { if (e instanceof TranscriptionArtifactError) throw e; throw new TranscriptionArtifactError(p, e instanceof Error ? e.message : 'Invalid JSON'); }
}
function binding(input: unknown): TranscriptionArtifactBinding {
  const b = object(input, 'binding'); keys(b, ['format', 'jobId', 'rawRevisionId', 'rawDocumentId', 'source', 'backend', 'parameters'], [], 'binding');
  check(b.format === 'shengxu-transcription-binding/1', 'binding.format', 'Unsupported binding');
  check(typeof b.jobId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(b.jobId), 'binding.jobId', 'Invalid job ID');
  check(typeof b.rawRevisionId === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(b.rawRevisionId), 'binding.rawRevisionId', 'Invalid revision ID');
  check(typeof b.rawDocumentId === 'string' && /^[A-Za-z0-9-]{1,93}$/.test(b.rawDocumentId), 'binding.rawDocumentId', 'Document ID max93 reserves stable event ID suffix');
  const s = object(b.source, 'binding.source'), backend = object(b.backend, 'binding.backend');
  keys(s, ['assetId', 'sha256', 'rangeStartSec', 'rangeEndSec', 'pcm'], [], 'binding.source');
  keys(backend, ['id', 'version', 'weightsSha256', 'workerSha256', 'runtimeLockSha256'], [], 'binding.backend');
  parseTranscriptionRecord(recordFromBinding(b as TranscriptionArtifactBinding));
  check(backend.weightsSha256 === MODEL, 'binding.backend.weightsSha256', 'Unapproved Basic Pitch ONNX weights');
  return structuredClone(b) as TranscriptionArtifactBinding;
}
function recordFromBinding(b: TranscriptionArtifactBinding): TranscriptionRecord {
  return { format: 'shengxu-transcription/1', backendId: b.backend.id, backendVersion: b.backend.version, weightsSha256: b.backend.weightsSha256,
    workerSha256: b.backend.workerSha256, runtimeLockSha256: b.backend.runtimeLockSha256, sourceAssetId: b.source.assetId, sourceSha256: b.source.sha256,
    rangeStartSec: b.source.rangeStartSec, rangeEndSec: b.source.rangeEndSec, pcm: b.source.pcm,
    artifactAssetId: b.source.assetId === 'artifact-placeholder' ? 'artifact-placeholder-2' : 'artifact-placeholder', artifactSha256: '0'.repeat(64), parameters: b.parameters };
}
function recordMatches(b: TranscriptionArtifactBinding, r: TranscriptionRecord) {
  const expected = recordFromBinding(b), actual = { ...r, artifactAssetId: expected.artifactAssetId, artifactSha256: expected.artifactSha256 };
  same(actual, expected, 'binding/record');
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
function crc32(data: Uint8Array): number { let c = 0xffffffff; for (const b of data) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
interface Entry { name: string; size: number; compressed: number; crc: number; method: number; start: number; end: number; local: number }
/** Inspect every central/local header and output budget before any inflation.
 * Only local ZIP64 size extras emitted by numpy's force_zip64 are supported. */
function inspectZip(data: Uint8Array, allowed: string[], cap: number, p: string): Entry[] {
  bytes(data, p); check(data.length >= 22 && data.length <= MAX, p, 'ZIP byte size invalid');
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), eocd = data.length - 22;
  check(v.getUint32(eocd, true) === 0x06054b50 && v.getUint16(eocd + 20, true) === 0, p, 'Expected unambiguous EOCD without comment/trailing bytes');
  check(v.getUint16(eocd + 4, true) === 0 && v.getUint16(eocd + 6, true) === 0 && v.getUint16(eocd + 8, true) === allowed.length && v.getUint16(eocd + 10, true) === allowed.length, p, 'Unexpected ZIP disk/member count');
  const directory = v.getUint32(eocd + 16, true), directoryEnd = directory + v.getUint32(eocd + 12, true);
  check(directoryEnd === eocd, p, 'Invalid ZIP directory bounds');
  let pos = directory, total = 0; const entries: Entry[] = [], names = new Set<string>();
  for (let index = 0; index < allowed.length; index++) {
    check(pos + 46 <= directoryEnd && v.getUint32(pos, true) === 0x02014b50, p, 'Bad central entry');
    const flags = v.getUint16(pos + 8, true), method = v.getUint16(pos + 10, true), crc = v.getUint32(pos + 16, true), compressed = v.getUint32(pos + 20, true), size = v.getUint32(pos + 24, true);
    const nl = v.getUint16(pos + 28, true), xl = v.getUint16(pos + 30, true), cl = v.getUint16(pos + 32, true), local = v.getUint32(pos + 42, true), next = pos + 46 + nl + xl + cl;
    check(next <= directoryEnd && nl > 0 && nl <= 100 && xl === 0 && cl === 0 && v.getUint16(pos + 34, true) === 0, p, 'Unexpected central extras/comments/disk');
    const name = dec.decode(data.subarray(pos + 46, pos + 46 + nl));
    check(allowed.includes(name) && !names.has(name), p, 'Duplicate/extra/unsafe ZIP path'); names.add(name);
    check((flags & ~0x800) === 0 && (method === 0 || method === 8) && ((v.getUint32(pos + 38, true) >>> 16) & 0xf000) !== 0xa000, p, 'Unsupported ZIP flags/method/link');
    check(size !== 0xffffffff && compressed !== 0xffffffff && local !== 0xffffffff && size <= cap && compressed <= MAX && (method !== 0 || size === compressed), p, 'ZIP size declaration invalid');
    total += size; check(total <= cap, p, 'ZIP expanded budget exceeded');
    check(local + 30 <= directory && v.getUint32(local, true) === 0x04034b50, p, 'Bad local header');
    const lnl = v.getUint16(local + 26, true), lxl = v.getUint16(local + 28, true), start = local + 30 + lnl + lxl, end = start + compressed;
    check(lnl === nl && end <= directory && dec.decode(data.subarray(local + 30, local + 30 + lnl)) === name &&
      v.getUint16(local + 6, true) === flags && v.getUint16(local + 8, true) === method && v.getUint32(local + 14, true) === crc, p, 'Local/central identity differs');
    let localSize = v.getUint32(local + 22, true), localCompressed = v.getUint32(local + 18, true);
    if (localSize === 0xffffffff || localCompressed === 0xffffffff) {
      check(localSize === 0xffffffff && localCompressed === 0xffffffff && lxl === 20 && v.getUint16(local + 30 + lnl, true) === 1 && v.getUint16(local + 32 + lnl, true) === 16, p, 'Unsupported local ZIP64 extra');
      const x = local + 34 + lnl; check(v.getUint32(x + 4, true) === 0 && v.getUint32(x + 12, true) === 0, p, 'ZIP64 size exceeds bound');
      localSize = v.getUint32(x, true); localCompressed = v.getUint32(x + 8, true);
    } else check(lxl === 0, p, 'Unexpected local extra');
    check(localSize === size && localCompressed === compressed, p, 'Local/central sizes differ');
    entries.push({ name, size, compressed, crc, method, start, end, local }); pos = next;
  }
  check(pos === directoryEnd && allowed.every(name => names.has(name)), p, 'ZIP members incomplete');
  let end = 0; for (const entry of [...entries].sort((a, b) => a.local - b.local)) { check(entry.local === end, p, 'ZIP hidden/gapped/overlapping local entry'); end = entry.end; }
  check(end === directory, p, 'Unindexed ZIP data'); return entries;
}
function unzip(data: Uint8Array, allowed: string[], cap: number, p: string): Record<string, Uint8Array> {
  const entries = inspectZip(data, allowed, cap, p), out: Record<string, Uint8Array> = Object.create(null);
  for (const e of entries) {
    let result: Uint8Array;
    if (e.method === 0) result = data.slice(e.start, e.end);
    else {
      result = new Uint8Array(e.size); let written = 0, finished = false;
      const inflater = new Inflate((chunk, final) => { check(written + chunk.length <= e.size, `${p}/${e.name}`, 'Inflated bytes exceed declared size'); result.set(chunk, written); written += chunk.length; finished = final; });
      // Bound transient inflate output as well as final allocation. Wrong small
      // declarations cannot expand an entire bomb before the first size check.
      try { for (let offset = e.start; offset < e.end; offset += 1024) inflater.push(data.subarray(offset, Math.min(offset + 1024, e.end)), offset + 1024 >= e.end); }
      catch (error) { if (error instanceof TranscriptionArtifactError) throw error; throw new TranscriptionArtifactError(`${p}/${e.name}`, 'Invalid deflate stream'); }
      check(finished && written === e.size, `${p}/${e.name}`, 'Inflated byte count differs');
    }
    check(result.length === e.size && crc32(result) === e.crc, `${p}/${e.name}`, 'ZIP length/CRC differs'); out[e.name] = result;
  }
  return out;
}
/** Deterministic stored ZIP; no timestamps, filesystem, random IDs or ambient
 * environment participate in artifact identity. */
function zip(files: Record<string, Uint8Array>, order: string[]): Uint8Array {
  let localBytes = 0, directoryBytes = 0;
  for (const name of order) { const n = enc.encode(name).length; localBytes += 30 + n + files[name].length; directoryBytes += 46 + n; }
  check(localBytes + directoryBytes + 22 <= MAX, 'artifact', 'Packed artifact exceeds64MiB');
  const out = new Uint8Array(localBytes + directoryBytes + 22), v = new DataView(out.buffer); let local = 0, central = localBytes;
  for (const name of order) {
    const n = enc.encode(name), b = files[name], crc = crc32(b); v.setUint32(local, 0x04034b50, true); v.setUint16(local + 4, 20, true); v.setUint16(local + 12, 33, true);
    v.setUint32(local + 14, crc, true); v.setUint32(local + 18, b.length, true); v.setUint32(local + 22, b.length, true); v.setUint16(local + 26, n.length, true); out.set(n, local + 30); out.set(b, local + 30 + n.length);
    v.setUint32(central, 0x02014b50, true); v.setUint16(central + 4, 20, true); v.setUint16(central + 6, 20, true); v.setUint16(central + 14, 33, true); v.setUint32(central + 16, crc, true);
    v.setUint32(central + 20, b.length, true); v.setUint32(central + 24, b.length, true); v.setUint16(central + 28, n.length, true); v.setUint32(central + 42, local, true); out.set(n, central + 46);
    local += 30 + n.length + b.length; central += 46 + n.length;
  }
  v.setUint32(central, 0x06054b50, true); v.setUint16(central + 8, order.length, true); v.setUint16(central + 10, order.length, true); v.setUint32(central + 12, directoryBytes, true); v.setUint32(central + 16, localBytes, true); return out;
}
function records(input: unknown, expected: string[], files: Record<string, Uint8Array>, p: string) {
  check(Array.isArray(input) && input.length === expected.length, p, 'Manifest member count differs'); const seen = new Set<string>();
  for (const [i, entry] of input.entries()) { const e = object(entry, `${p}[${i}]`); keys(e, ['path', 'bytes', 'sha256'], [], p);
    check(typeof e.path === 'string' && expected.includes(e.path) && !seen.has(e.path), p, 'Unexpected/duplicate artifact record'); seen.add(e.path);
    int(e.bytes, 0, MAX, p); hash(e.sha256, p); check(files[e.path].length === e.bytes && sha256Bytes(files[e.path]) === e.sha256, `${p}/${e.path}`, 'Actual bytes/hash differs');
  }
}
function npy(data: Uint8Array, columns: number, rows: number, p: string) {
  check(data.length >= 10 && data[0] === 0x93 && dec.decode(data.subarray(1, 6)) === 'NUMPY', p, 'Missing NPY magic');
  const version = data[6], minor = data[7], v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  check((version === 1 || version === 2) && minor === 0 && data.length >= (version === 1 ? 10 : 12), p, 'Unsupported NPY version');
  const offset = version === 1 ? 10 : 12, length = version === 1 ? v.getUint16(8, true) : v.getUint32(8, true);
  check(length <= 4096 && offset + length <= data.length, p, 'Invalid bounded NPY header');
  const header = dec.decode(data.subarray(offset, offset + length));
  const m = /^\{\s*'descr'\s*:\s*'<f4'\s*,\s*'fortran_order'\s*:\s*False\s*,\s*'shape'\s*:\s*\(\s*(\d+)\s*,\s*(\d+)\s*,?\s*\)\s*,?\s*\}\s*\n$/.exec(header);
  check(m && Number(m[1]) === rows && Number(m[2]) === columns, p, 'Expected C-order little-endian float32 NxBins tensor');
  check(offset + length + rows * columns * 4 === data.length, p, 'NPY data/shape byte count differs');
  for (let at = offset + length; at < data.length; at += 4) check(Number.isFinite(v.getFloat32(at, true)), p, 'Nonfinite raw model tensor');
}
function worker(files: Record<string, Uint8Array>, b: TranscriptionArtifactBinding): Obj[] {
  const own = Object.keys(object(files, 'workerFiles')); check(own.length === WORKER_FILES.length && WORKER_FILES.every(f => own.includes(f)), 'workerFiles', 'Expected exactly six worker files');
  let total = 0; for (const name of own) { bytes(files[name], `workerFiles.${name}`); total += files[name].length; } check(total <= MAX, 'workerFiles', 'Worker files exceed unfolded budget');
  const manifest = object(json(files['manifest.json'], 'manifest.json'), 'manifest');
  keys(manifest, ['format', 'command_id', 'status', 'complete', 'files', 'environment', 'publication'], [], 'manifest');
  check(manifest.format === 'shengxu-transcription-artifacts/1' && manifest.command_id === b.jobId && manifest.status === 'SUCCEEDED' && manifest.complete === true, 'manifest', 'Worker not complete/successful or wrong job');
  records(manifest.files, WORKER_FILES.filter(f => f !== 'manifest.json'), files, 'manifest.files');
  const result = object(json(files['result.json'], 'result.json'), 'result');
  keys(result, ['format', 'command_id', 'status', 'started_utc', 'finished_utc', 'forward_calls', 'diagnostics', 'backend', 'parameters', 'tempo', 'output_dir', 'input', 'normalized', 'runtime', 'model_io', 'tensor_layout', 'tensors', 'event_count', 'artifacts'], [], 'result');
  check(result.format === 'shengxu-transcription-result/1' && result.status === 'SUCCEEDED' && result.command_id === b.jobId && result.tensor_layout === 'unwrapped_model_outputs', 'result', 'Unsupported/failed/partial result');
  check(Array.isArray(result.diagnostics) && result.diagnostics.length === 0, 'result.diagnostics', 'Successful output has diagnostics');
  int(result.forward_calls, 1, 1000, 'result.forward_calls'); text(result.started_utc, 'result.started_utc', 100); text(result.finished_utc, 'result.finished_utc', 100); text(result.output_dir, 'result.output_dir');
  same(result.backend, { id: 'basic-pitch', version: '0.4.0', upstream_commit: '9991303bba609a3b93089d13ec80d1d495083596', adapter: 'shengxu-basic-pitch-onnx/1', worker_sha256: b.backend.workerSha256, weights_sha256: MODEL, runtime_lock_sha256: b.backend.runtimeLockSha256, provider: 'CPUExecutionProvider' }, 'result.backend');
  same(result.parameters, { onset_thresh: b.parameters.onsetThreshold, frame_thresh: b.parameters.frameThreshold, infer_onsets: b.parameters.inferOnsets, min_note_len: b.parameters.minimumNoteFrames, include_pitch_bends: b.parameters.includePitchBends, multiple_pitch_bends: b.parameters.multiplePitchBends, melodia_trick: b.parameters.melodiaTrick, midi_tempo: 120 }, 'result.parameters');
  same(result.tempo, { status: 'UNKNOWN', reason: 'midi_tempo120 is not estimated song BPM' }, 'result.tempo');
  const input = object(result.input, 'result.input'); keys(input, ['path', 'expected_sha256', 'sha256', 'bytes', 'encoding', 'wav_format_tag', 'bits', 'channels', 'sample_rate', 'frames', 'duration_sec', 'source_payload_sha256', 'decoded_pcm_identity'], [], 'result.input');
  text(input.path, 'result.input.path'); hash(input.sha256, 'result.input.sha256'); hash(input.expected_sha256, 'result.input.expected_sha256'); hash(input.source_payload_sha256, 'result.input.source_payload_sha256');
  check(input.sha256 === input.expected_sha256 && ((input.encoding === 1 && input.bits === 16) || (input.encoding === 3 && input.bits === 32)) && [input.encoding, 0xfffe].includes(input.wav_format_tag), 'result.input', 'Captured WAV identity/format differs');
  int(input.bytes, 44, 192000 * 2 * 4 * 180 + 1024 * 1024, 'result.input.bytes');
  finite(input.duration_sec, 0, 180 + EPS, 'result.input.duration_sec');
  check(input.channels === b.source.pcm.channels && [1, 2].includes(input.channels) && input.sample_rate === b.source.pcm.sampleRate && input.frames === b.source.pcm.frames && Math.abs(input.duration_sec - input.frames / input.sample_rate) <= EPS, 'result.input', 'Input frame/rate/channel identity differs');
  same(input.decoded_pcm_identity, { sha256: b.source.pcm.sha256, encoding: 'interleaved-float32le', sample_rate: b.source.pcm.sampleRate, channels: b.source.pcm.channels, frames: b.source.pcm.frames }, 'result.input.decoded_pcm_identity');
  const normalized = object(result.normalized, 'result.normalized'), frames = Math.floor(b.source.pcm.frames * 22050 / b.source.pcm.sampleRate);
  keys(normalized, ['sample_rate', 'channels', 'frames', 'encoding', 'sha256', 'duration_sec', 'channel_mix', 'resampling', 'frame_count_rule'], [], 'result.normalized');
  finite(normalized.duration_sec, 0, 180 + EPS, 'result.normalized.duration_sec');
  check(frames > 0 && normalized.sample_rate === 22050 && normalized.channels === 1 && normalized.frames === frames && normalized.encoding === 'float32le' && Math.abs(normalized.duration_sec - frames / 22050) <= EPS, 'result.normalized', 'Resampling frame identity differs'); hash(normalized.sha256, 'result.normalized.sha256');
  check(normalized.channel_mix === 'arithmetic mean, float64 accumulation then float32' && normalized.resampling === (input.sample_rate === 22050 ? 'identity' : 'resampy0.4.2/kaiser_best/parallel=false') && normalized.frame_count_rule === 'floor(source_frames*22050/source_rate)', 'result.normalized', 'Normalization protocol differs');
  const rows = Math.floor(frames * 86 / 22050), expectedTensors = { note: { shape: [rows, 88], dtype: 'float32' }, onset: { shape: [rows, 88], dtype: 'float32' }, contour: { shape: [rows, 264], dtype: 'float32' } };
  same(result.tensors, expectedTensors, 'result.tensors');
  const arrays = unzip(files['tensors.npz'], ['note.npy', 'onset.npy', 'contour.npy'], NPZ_MAX, 'tensors.npz');
  for (const [name, bins] of [['note', 88], ['onset', 88], ['contour', 264]] as const) npy(arrays[`${name}.npy`], bins, rows, `tensors.npz/${name}`);
  records(result.artifacts, ['events.json', 'tensors.npz', 'raw-events.txt', 'module-origins.json'], files, 'result.artifacts');
  const origins = json(files['module-origins.json'], 'module-origins.json'); check(Array.isArray(origins) && origins.length > 0 && origins.length <= 10000, 'module-origins', 'Missing/bounded module observations');
  const seenModules = new Set<string>(); for (const origin of origins) { const o = object(origin, 'module-origin'); keys(o, ['module', 'path', 'sha256'], [], 'module-origin'); text(o.module, 'module-origin.module', 1000); text(o.path, 'module-origin.path'); check(!seenModules.has(o.module), 'module-origin', 'Duplicate module observation'); seenModules.add(o.module); if (o.sha256 !== null) hash(o.sha256, 'module-origin.sha256'); }
  check(files['raw-events.txt'].length > 0, 'raw-events.txt', 'Raw event representation missing'); dec.decode(files['raw-events.txt']);
  // Runtime origin/lock scope is preserved as observed JSON. Neither module
  // observations nor a schema2/3 lock claim a complete Python ABI closure.
  object(result.runtime, 'result.runtime'); object(result.model_io, 'result.model_io');
  const eventsFile = object(json(files['events.json'], 'events.json'), 'events');
  keys(eventsFile, ['format', 'ordinal_base', 'time_basis', 'amplitude_semantics', 'nonfinite_encoding', 'events', 'diagnostics'], [], 'events');
  check(eventsFile.format === 'shengxu-transcription-events/1' && eventsFile.ordinal_base === 0 && eventsFile.time_basis === 'selected input audio local seconds; no source offset added' && eventsFile.amplitude_semantics === 'uncalibrated model activation; not confidence' && eventsFile.nonfinite_encoding === 'tagged object preserves NaN/Infinity explicitly; invalid output fails', 'events', 'Unsupported event semantics');
  check(Array.isArray(eventsFile.events) && eventsFile.events.length <= 50000 && result.event_count === eventsFile.events.length && Array.isArray(eventsFile.diagnostics) && eventsFile.diagnostics.length === 0, 'events', 'Event count/diagnostics differs');
  for (const [ordinal, event] of eventsFile.events.entries()) {
    const e = object(event, `events[${ordinal}]`); keys(e, ['ordinal', 'onset_sec', 'offset_sec', 'pitch', 'amplitude', 'pitch_bends'], [], 'event'); check(e.ordinal === ordinal, 'event.ordinal', 'Noncontiguous original ordinal');
    finite(e.onset_sec, 0, input.duration_sec, 'event.onset'); finite(e.offset_sec, 0, input.duration_sec + EPS, 'event.offset'); check(e.offset_sec > e.onset_sec, 'event.duration', 'Nonpositive event');
    int(e.pitch, 21, 108, 'event.pitch'); finite(e.amplitude, 0, 1, 'event.amplitude');
    check(e.pitch_bends === null || (Array.isArray(e.pitch_bends) && e.pitch_bends.length <= 100000 && e.pitch_bends.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))), 'event.pitch_bends', 'Invalid original pitch bends');
  }
  return eventsFile.events;
}
function document(b: TranscriptionArtifactBinding, events: Obj[]): NoteDocument {
  return parseNoteDocument({ format: 'shengxu-note-document/1', id: b.rawDocumentId, stage: 'raw',
    source: { kind: 'transcription', assetId: b.source.assetId, sha256: b.source.sha256, rangeStartSec: b.source.rangeStartSec, rangeEndSec: b.source.rangeEndSec, backendId: b.backend.id, backendVersion: b.backend.version, weightsSha256: b.backend.weightsSha256 },
    sourceRawRevisionId: null, parentRevisionId: null, durationSec: b.source.rangeEndSec - b.source.rangeStartSec,
    notes: events.map(e => ({ id: `${b.rawDocumentId}-e${e.ordinal}`, pitch: e.pitch, pitchCents: 0, startSec: e.onset_sec, durationSec: e.offset_sec - e.onset_sec, velocity: e.amplitude, voiceId: 'unclassified', sourceNoteIds: [] })),
    voices: [{ id: 'unclassified', name: '未分类声部', channel: 0, program: 0 }], tempoMap: [], timeSignatures: [], pedal: [] });
}
/** Lossy editable projection only. Original pitch_bends, raw arrays, event
 * order/values and upstream repr remain untouched in the artifact. */
export function packTranscriptionArtifact(input: TranscriptionArtifactBinding, workerFiles: Record<string, Uint8Array>): Uint8Array {
  const b = binding(input); document(b, worker(workerFiles, b));
  return zip({ 'binding.json': enc.encode(JSON.stringify(b)), ...workerFiles }, OUTER_FILES);
}
export interface BrowserArtifactInput {
  record: TranscriptionRecord;
  revisionId: string;
  document: NoteDocument;
  diagnostics: string[];
}
/** Browser records preserve reproducible data, not a claim that a trusted
 * server executed the model. They never enter the Python artifact validator. */
function browserProjection(input: unknown): {record:TranscriptionRecord;revisionId:string;document:NoteDocument;diagnostics:string[]} {
  const value=object(input,'browserArtifact');
  keys(value,['format','producer','record','revisionId','document','diagnostics'],[],'browserArtifact');
  check(value.format==='shengxu-browser-artifact/1'&&value.producer==='visitor-browser-unverified','browserArtifact','Unsupported producer or format');
  check(typeof value.revisionId==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(value.revisionId),'browserArtifact.revisionId','Invalid raw revision ID');
  const record=parseTranscriptionRecord(value.record),doc=parseNoteDocument(value.document);
  check(record.format==='shengxu-browser-transcription/1'&&record.artifactSha256==='0'.repeat(64),'browserArtifact.record','Browser record must omit circular artifact identity');
  check(Array.isArray(value.diagnostics)&&value.diagnostics.length<=16&&value.diagnostics.every((x:unknown)=>typeof x==='string'&&/^[A-Z0-9_]{1,80}$/.test(x)), 'browserArtifact.diagnostics','Invalid bounded diagnostics');
  const s=doc.source;
  check(doc.stage==='raw'&&doc.parentRevisionId===null&&doc.sourceRawRevisionId===null&&!doc.score&&doc.tempoMap.length===0&&doc.timeSignatures.length===0&&doc.pedal.length===0&&
    doc.notes.every(n=>n.sourceNoteIds.length===0&&n.pitchCents===0)&&s.kind==='transcription'&&
    s.assetId===record.sourceAssetId&&s.sha256===record.sourceSha256&&s.backendId===record.backendId&&s.backendVersion===record.backendVersion&&s.weightsSha256===record.weightsSha256&&
    s.rangeStartSec===record.rangeStartSec&&s.rangeEndSec===record.rangeEndSec&&Math.abs(doc.durationSec-(record.rangeEndSec-record.rangeStartSec))<=EPS,
    'browserArtifact.document','Raw projection and browser source disagree');
  return {record,revisionId:value.revisionId,document:doc,diagnostics:[...value.diagnostics]};
}
export function packBrowserTranscriptionArtifact(input: BrowserArtifactInput): Uint8Array {
  const value={format:'shengxu-browser-artifact/1',producer:'visitor-browser-unverified',...input,record:{...input.record,artifactSha256:'0'.repeat(64)}};
  browserProjection(value);
  const content=enc.encode(canonical(value));check(content.byteLength<=16*1024*1024,'browserArtifact','Browser artifact exceeds 16MiB');
  return zip({'browser.json':content},['browser.json']);
}
function projectBrowserArtifact(data:Uint8Array,record:TranscriptionRecord,identity:{revisionId:string;documentId:string}):NoteDocument {
  const r=parseTranscriptionRecord(record);bytes(data,'artifact');
  check(sha256Bytes(data)===r.artifactSha256,'artifact','Actual browser artifact SHA differs');
  const files=unzip(data,['browser.json'],16*1024*1024,'browserArtifact'),content=json(files['browser.json'],'browser.json');
  const projected=browserProjection(content);
  same({...r,artifactSha256:'0'.repeat(64)},projected.record,'browserArtifact.record');
  check(projected.revisionId===identity.revisionId&&projected.document.id===identity.documentId,'browserArtifact.identity','Fixed browser revision/document differs');
  return projected.document;
}
export function projectTranscriptionArtifact(data: Uint8Array, record: TranscriptionRecord, identity: { revisionId: string; documentId: string }): NoteDocument {
  if(record.format === 'shengxu-browser-transcription/1') return projectBrowserArtifact(data,record,identity);
  const r = parseTranscriptionRecord(record); bytes(data, 'artifact'); check(sha256Bytes(data) === r.artifactSha256, 'artifact', 'Actual artifact SHA differs');
  const all = unzip(data, OUTER_FILES, MAX, 'artifact'), b = binding(json(all['binding.json'], 'binding.json'));
  check(b.rawRevisionId === identity.revisionId && b.rawDocumentId === identity.documentId, 'binding.identity', 'Fixed raw revision/document differs'); recordMatches(b, r);
  const files: Record<string, Uint8Array> = Object.create(null); for (const name of WORKER_FILES) files[name] = all[name];
  return document(b, worker(files, b));
}
/** Full self-contained format probe. This does not authorize an artifact as a
 * Project source: the external record, original audio and raw snapshot must
 * still pass verifyTranscriptionProjectArtifacts. Malformed/non-artifact throws. */
export function probeTranscriptionArtifact(data: Uint8Array): { binding: TranscriptionArtifactBinding; document: NoteDocument; sha256: string } {
  bytes(data, 'artifact'); const sha256 = sha256Bytes(data), all = unzip(data, OUTER_FILES, MAX, 'artifact');
  const b = binding(json(all['binding.json'], 'binding.json')), files: Record<string, Uint8Array> = Object.create(null);
  for (const name of WORKER_FILES) files[name] = all[name];
  return { binding: b, document: document(b, worker(files, b)), sha256 };
}
export function verifyTranscriptionProjectArtifacts(project: Project, source: (assetId: string) => { bytes: Uint8Array; sha256: string }): void {
  const p = validateProject(project); verifyTranscriptionProjectBindings(p);
  const artifactIds = new Set(p.revisions.flatMap(r => r.transcriptionImport ? [r.transcriptionImport.artifactAssetId] : []));
  for (const asset of Object.values(p.assets)) if (asset.kind === 'score') {
    if (asset.mime === 'application/vnd.shengxu.transcription+zip')
      check(artifactIds.has(asset.id), `asset.${asset.id}`, 'Project transcription artifact lacks a record-backed raw origin');
    else check(asset.mime === NOTE_REFERENCE_MANIFEST_MIME, `asset.${asset.id}`, 'Unsupported Project score MIME');
  }
  for (const revision of p.revisions) {
    if (!revision.transcriptionImport) continue;
    const r = revision.transcriptionImport;
    for (const assetId of [r.sourceAssetId, r.artifactAssetId]) {
      const asset = p.assets[assetId], actual = source(assetId); check(actual, `asset.${assetId}`, 'Actual bytes missing'); bytes(actual.bytes, `asset.${assetId}`);
      check(actual.bytes.length === asset.size && actual.sha256 === asset.hash && sha256Bytes(actual.bytes) === asset.hash, `asset.${assetId}`, 'Actual source/artifact byte identity differs');
    }
    const artifact = source(r.artifactAssetId); const projected = projectTranscriptionArtifact(artifact.bytes, r, { revisionId: revision.id, documentId: revision.composition.noteDocument!.id });
    same(projected, revision.composition.noteDocument, `revision.${revision.id}.raw`);
  }
  // The reference verifier does not call this function or validateProject.
  // All legacy raw projections above remain mandatory before typed dispatch.
  verifyNoteReferenceProjectArtifacts(p, source);
}
