import { assert } from "../domain/errors";

// A slice offset is cumulative within its current decoded blob. It is not an
// offset in the original song when the blob is a separated/processed output.
export interface AudioCoordinates {
  song_revision_id: string;
  song_hash: string;
  blob_origin_song_sec: number;
  blob_slice_offset_sec: number;
  duration_sec: number;
  sample_rate: number;
}
export interface ActualExtraction {
  start_sec: number;
  end_sec: number;
  source_start_frame: number;
  source_end_frame: number;
  sample_rate: number;
}
// Multiplying a frame-derived time by Fs can land one ULP above an integer.
// Absorb only IEEE-754 representation error, capped below one millionth frame;
// genuine sub-frame selections retain floor(start)/ceil(end) semantics.
export function sourceFrameAt(seconds: number, sampleRate: number, edge: "start" | "end"): number {
  assert(Number.isFinite(seconds) && seconds >= 0 && Number.isInteger(sampleRate) &&
    sampleRate >= 8000 && sampleRate <= 192000, "采样帧坐标无效");
  const scaled = seconds * sampleRate, nearest = Math.round(scaled);
  const representationError = Math.min(1e-6, Number.EPSILON * Math.max(1, Math.abs(scaled)) * 4);
  if (Math.abs(scaled - nearest) <= representationError) return nearest;
  return edge === "start" ? Math.floor(scaled) : Math.ceil(scaled);
}
export function assetLocalToFrames(m: AudioCoordinates, startSec: number, endSec: number) {
  assert(endSec > startSec, "素材选区为空");
  return { source_start_frame: sourceFrameAt(assetLocalToBlob(m, startSec), m.sample_rate, "start"),
    source_end_frame: sourceFrameAt(assetLocalToBlob(m, endSec), m.sample_rate, "end"), sample_rate: m.sample_rate };
}
export function validateExtraction(m: ActualExtraction): void {
  assert(Number.isInteger(m.sample_rate) && m.sample_rate >= 8000 && m.sample_rate <= 192000,
    "实际提取采样率无效");
  assert(Number.isSafeInteger(m.source_start_frame) && m.source_start_frame >= 0 &&
    Number.isSafeInteger(m.source_end_frame) && m.source_end_frame > m.source_start_frame,
    "实际提取帧范围无效");
  const epsilon = Number.EPSILON * Math.max(1, m.end_sec) * 8;
  assert(Number.isFinite(m.start_sec) && Number.isFinite(m.end_sec) &&
    Math.abs(m.start_sec - m.source_start_frame / m.sample_rate) <= epsilon &&
    Math.abs(m.end_sec - m.source_end_frame / m.sample_rate) <= epsilon,
    "实际提取秒与采样帧不一致");
}
export function validateCoordinates(m: AudioCoordinates): void {
  assert(!!m.song_revision_id && /^[a-f0-9]{64}$/.test(m.song_hash), "歌曲根身份无效");
  for (const n of [m.blob_origin_song_sec, m.blob_slice_offset_sec, m.duration_sec])
    assert(Number.isFinite(n) && n >= 0, "音频坐标无效");
  assert(m.duration_sec > 0 && Number.isInteger(m.sample_rate) && m.sample_rate >= 8000 && m.sample_rate <= 192000,
    "音频坐标规格无效");
}
export function assetLocalToBlob(m: AudioCoordinates, localSec: number): number {
  validateCoordinates(m);
  assert(Number.isFinite(localSec) && localSec >= 0 && localSec <= m.duration_sec,
    "素材本地坐标越界");
  return m.blob_slice_offset_sec + localSec;
}
export function assetLocalToSong(m: AudioCoordinates, localSec: number): number {
  return m.blob_origin_song_sec + assetLocalToBlob(m, localSec);
}
export function songToAssetLocal(m: AudioCoordinates, songSec: number): number {
  validateCoordinates(m);
  assert(Number.isFinite(songSec), "歌曲根坐标必须为有限值");
  // This is an inverse transform. Coverage is checked by mapSourceRangeToAsset.
  return songSec - m.blob_origin_song_sec - m.blob_slice_offset_sec;
}
export function mapSourceRangeToAsset(source: AudioCoordinates, target: AudioCoordinates,
  startSec: number, endSec: number): { start_sec: number; end_sec: number } {
  assert(source.song_revision_id === target.song_revision_id && source.song_hash === target.song_hash,
    "声部分轨与源素材不属于同一歌曲根", "needs_review");
  assert(endSec > startSec, "源选区为空");
  const start = songToAssetLocal(target, assetLocalToSong(source, startSec));
  const end = songToAssetLocal(target, assetLocalToSong(source, endSec));
  // Only floating point representation error is accepted; never a nearby frame.
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(start), Math.abs(end), target.duration_sec) * 16;
  assert(start >= -epsilon && end <= target.duration_sec + epsilon,
    "所选分轨未覆盖完整源选区", "needs_review");
  return { start_sec: Math.max(0, start), end_sec: Math.min(target.duration_sec, end) };
}
export function blobToProject(blobSec: number, selectedBlobStart: number, projectStart = 0): number {
  assert([blobSec, selectedBlobStart, projectStart].every(Number.isFinite), "工程坐标无效");
  return projectStart + (blobSec - selectedBlobStart);
}
