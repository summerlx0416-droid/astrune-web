import type { NoteDocument, PerformanceNote } from '../score/types';
import {t} from '../i18n/core';

export interface RollLayout { width: number; height: number; pixelsPerSecond: number; rowHeight: number; keyWidth: number; rulerHeight: number; minPitch: number; maxPitch: number; durationSec: number }
export interface NoteDraft { pitch: string; startSec: string; endSec: string; velocity: string; voiceId: string }
export type DraftField = keyof NoteDraft;
export interface NoteUpdate { kind: 'update'; id: string; patch: Partial<Pick<PerformanceNote, 'pitch'|'startSec'|'durationSec'|'velocity'|'voiceId'>> }
export type DraftResult = { ok: true; edit: NoteUpdate } | { ok: false; errors: Partial<Record<DraftField, string>>; message: string };
const finite = (n: number, label: string) => { if (!Number.isFinite(n)) throw new RangeError(`${label}必须是有限数值`); return n; };
export function clampTime(seconds: number, duration: number): number {
  finite(seconds, '时间'); finite(duration, '总时长'); if (duration < 0 || duration > 600) throw new RangeError('总时长须在0—600秒');
  return Math.max(0, Math.min(duration, seconds));
}
export function createRollLayout(doc: Pick<NoteDocument, 'notes'|'durationSec'>, pixelsPerSecond = 48): RollLayout {
  clampTime(0, doc.durationSec); finite(pixelsPerSecond, '缩放'); if (pixelsPerSecond < 16 || pixelsPerSecond > 160) throw new RangeError('缩放须在16—160像素/秒');
  let low = 48, high = 84;
  if (doc.notes.length) { low = 127; high = 0; for (const n of doc.notes) { finite(n.pitch, '音高'); finite(n.pitchCents, '音分'); low = Math.min(low, n.pitch - 2); high = Math.max(high, n.pitch + 2); } low = Math.max(0, low); high = Math.min(127, high); while (high - low < 11 && (low > 0 || high < 127)) { if (low > 0) low--; if (high - low < 11 && high < 127) high++; } }
  const keyWidth = 76, rowHeight = 22, rulerHeight = 32;
  return { durationSec: doc.durationSec, pixelsPerSecond, rowHeight, keyWidth, rulerHeight, minPitch: low, maxPitch: high, width: keyWidth + Math.max(640, doc.durationSec * pixelsPerSecond), height: rulerHeight + (high - low + 1) * rowHeight };
}
export function timeToX(seconds: number, layout: RollLayout): number { return layout.keyWidth + clampTime(seconds, layout.durationSec) * layout.pixelsPerSecond; }
export function clientXToTime(clientX: number, renderedLeft: number, renderedWidth: number, layout: RollLayout): number {
  finite(clientX, '指针位置'); finite(renderedLeft, '视口位置'); finite(renderedWidth, '视口宽度'); if (renderedWidth <= 0) throw new RangeError('视口宽度须大于0');
  const x = (clientX - renderedLeft) * layout.width / renderedWidth;
  return clampTime((x - layout.keyWidth) / layout.pixelsPerSecond, layout.durationSec);
}
export function noteGeometry(note: PerformanceNote, layout: RollLayout) {
  const x = timeToX(note.startSec, layout), exactWidth = note.durationSec * layout.pixelsPerSecond;
  // Rows are MIDI semitones; exact cents remain in labels, never rounded in data.
  return { x, y: layout.rulerHeight + (layout.maxPitch - note.pitch) * layout.rowHeight + 3, width: exactWidth, height: layout.rowHeight - 6 };
}
export function pitchLabel(pitch: number, cents = 0): string {
  const names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
  return `${names[pitch % 12]}${Math.floor(pitch / 12) - 1}${cents ? ` ${cents > 0 ? '+' : ''}${t('{cents}音分',{cents})}` : ''}`;
}
export function secondTicks(duration: number, pixelsPerSecond: number): number[] {
  clampTime(0, duration); finite(pixelsPerSecond, '缩放'); const step = pixelsPerSecond < 32 ? 5 : pixelsPerSecond > 80 ? 1 : 2;
  const ticks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step); if (ticks.at(-1) !== duration) ticks.push(duration); return ticks;
}
export function draftFromNote(n: PerformanceNote): NoteDraft { return { pitch: String(n.pitch), startSec: String(n.startSec), endSec: String(n.startSec + n.durationSec), velocity: String(n.velocity), voiceId: n.voiceId }; }
export function noteFingerprint(n: PerformanceNote): string {
  const fields: unknown[] = [n.id,n.pitch,n.pitchCents,n.startSec,n.durationSec,n.velocity,n.voiceId,n.sourceNoteIds];
  // Preserve the legacy fingerprint exactly when no new marker is present.
  if (Object.hasOwn(n, 'localSources')) fields.push(n.localSources);
  return JSON.stringify(fields);
}
export function validateDraft(doc: NoteDocument, baseline: PerformanceNote, draft: NoteDraft): DraftResult {
  const errors: Partial<Record<DraftField,string>> = {};
  const read = (field: Exclude<DraftField,'voiceId'>, label: string) => { const s = draft[field].trim(); if (!s || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s))) { errors[field] = `${label}须填写有限数值`; return NaN; } return Number(s); };
  const pitch = read('pitch','音高'), startSec = read('startSec','开始时间'), endSec = read('endSec','结束时间'), velocity = read('velocity','力度');
  if (Number.isFinite(pitch) && (!Number.isInteger(pitch) || pitch < 0 || pitch > 127)) errors.pitch = '音高须为0—127的整数';
  if (Number.isFinite(startSec) && (startSec < 0 || startSec > doc.durationSec)) errors.startSec = `开始时间须在0—${doc.durationSec}秒`;
  if (Number.isFinite(endSec) && endSec > doc.durationSec) errors.endSec = `结束时间不能超过${doc.durationSec}秒`;
  let durationSec=endSec-startSec;
  // Subtracting decimal endpoints can undershoot exactly1ms by a few ULPs.
  // Normalize that subtraction artifact only; the emitted duration remains >=1ms.
  if(durationSec>0&&durationSec<.001&&.001-durationSec<=Number.EPSILON*Math.max(1,Math.abs(startSec),Math.abs(endSec))*4)durationSec=.001;
  if (Number.isFinite(startSec) && Number.isFinite(endSec) && durationSec < .001) errors.endSec = '结束须比开始至少晚0.001秒';
  if (Number.isFinite(velocity) && (velocity < 0 || velocity > 1)) errors.velocity = '力度须在0—1；0会保留为静音音符';
  if (!doc.voices.some(v => v.id === draft.voiceId)) errors.voiceId = '请选择当前工程中的声部';
  if (Object.keys(errors).length) return { ok:false,errors,message:Object.values(errors)[0]! };
  const patch: NoteUpdate['patch'] = {};
  if (pitch !== baseline.pitch) patch.pitch = pitch;
  if (startSec !== baseline.startSec) patch.startSec = startSec;
  // Keeping endpoints unchanged must not introduce floating-point duration drift.
  if (startSec !== baseline.startSec || endSec !== baseline.startSec + baseline.durationSec) patch.durationSec = durationSec;
  if (velocity !== baseline.velocity) patch.velocity = velocity;
  if (draft.voiceId !== baseline.voiceId) patch.voiceId = draft.voiceId;
  if (!Object.keys(patch).length) return { ok:false,errors:{},message:'没有尚未提交的修改' };
  return { ok:true,edit:{kind:'update',id:baseline.id,patch} };
}
