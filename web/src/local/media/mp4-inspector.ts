/** Bounded container inspection before handing media to the browser decoder. */
export const localMediaLimits = Object.freeze({bytes: 64 * 1024 * 1024, seconds: 300, channels: 2, sampleRate: 44100, pcmBytes: 112 * 1024 * 1024, results: 3});
export class LocalMediaError extends Error {}
function issue(message: string): never {throw new LocalMediaError(message);}
export function checkCancelled(signal: AbortSignal) {if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');}
const tag = (view: DataView, offset: number) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset, 4));
type Box = {type: string; start: number; end: number; content: number};
function boxes(view: DataView, start: number, end: number, budget: {remaining: number}): Box[] {
  const result: Box[] = [];
  for (let at = start; at < end;) {
    if (--budget.remaining < 0 || end - at < 8) issue('视频容器结构无效或过于复杂。');
    const raw = view.getUint32(at), large = raw === 1;
    if (large && end - at < 16) issue('视频容器结构无效或过于复杂。');
    const size = raw === 0 ? end - at : large ? view.getUint32(at + 8) * 4294967296 + view.getUint32(at + 12) : raw;
    const header = large ? 16 : 8;
    if (!Number.isSafeInteger(size) || size < header || size > end - at) issue('视频容器结构无效或过于复杂。');
    result.push({type: tag(view, at + 4), start: at, end: at + size, content: at + header});
    at += size;
  }
  return result;
}

export async function inspectMp4(file: File, signal: AbortSignal): Promise<number> {
  checkCancelled(signal);
  if (file.size <= 0 || file.size > localMediaLimits.bytes) issue('视频大小必须为 1 字节至 64 MB。');
  if (!/\.mp4$/i.test(file.name)) issue('请选择 MP4 视频文件。');
  const prefix = new DataView(await file.slice(0, 32).arrayBuffer());
  checkCancelled(signal);
  if (prefix.byteLength < 16 || tag(prefix, 4) !== 'ftyp') issue('文件不是有效的 MP4 视频。');
  let at = 0, moov: ArrayBuffer | undefined;
  // Read only headers and at most 2 MiB of metadata; never scan video payload.
  for (let count = 0; at < file.size && count < 512; count++) {
    const header = new DataView(await file.slice(at, Math.min(at + 16, file.size)).arrayBuffer());
    checkCancelled(signal);
    if (header.byteLength < 8) issue('视频容器结构无效或过于复杂。');
    const raw = header.getUint32(0), large = raw === 1;
    if (large && header.byteLength < 16) issue('视频容器结构无效或过于复杂。');
    const size = raw === 0 ? file.size - at : large ? header.getUint32(8) * 4294967296 + header.getUint32(12) : raw;
    if (!Number.isSafeInteger(size) || size < (large ? 16 : 8) || size > file.size - at) issue('视频容器结构无效或过于复杂。');
    if (tag(header, 4) === 'moov') {
      if (moov || size > 2 * 1024 * 1024) issue('视频元数据过大或重复，请重新导出视频。');
      moov = await file.slice(at, at + size).arrayBuffer();
    }
    at += size;
  }
  checkCancelled(signal);
  if (at !== file.size || !moov) issue('视频缺少可读取的完整元数据。');
  const view = new DataView(moov), budget = {remaining: 4096};
  const root = boxes(view, 0, view.byteLength, budget)[0];
  const children = (box: Box) => boxes(view, box.content, box.end, budget);
  const tracks = children(root).filter(box => box.type === 'trak');
  if (tracks.length > 8) issue('视频容器结构无效或过于复杂。');
  let audioCount = 0, duration = 0;
  for (const track of tracks) {
    const mdia = children(track).find(box => box.type === 'mdia');
    if (!mdia) continue;
    const items = children(mdia), handler = items.find(box => box.type === 'hdlr');
    if (!handler || handler.content + 12 > handler.end) issue('视频缺少可读取的完整元数据。');
    if (tag(view, handler.content + 8) !== 'soun') continue;
    audioCount++;
    const mdhd = items.find(box => box.type === 'mdhd');
    if (!mdhd || mdhd.content + 20 > mdhd.end) issue('视频缺少可读取的完整元数据。');
    const version = view.getUint8(mdhd.content), start = mdhd.content;
    if (version !== 0 && version !== 1) issue('视频缺少可读取的完整元数据。');
    if (version === 1 && start + 32 > mdhd.end) issue('视频缺少可读取的完整元数据。');
    const timescale = view.getUint32(start + (version ? 20 : 12));
    const ticks = version ? view.getUint32(start + 24) * 4294967296 + view.getUint32(start + 28) : view.getUint32(start + 16);
    duration = ticks / timescale;
    if (!Number.isFinite(duration) || duration <= 0 || duration > localMediaLimits.seconds) issue('视频音轨最长支持 5 分钟。');
    const minf = items.find(box => box.type === 'minf');
    const stbl = minf && children(minf).find(box => box.type === 'stbl');
    const sampleBoxes = stbl ? children(stbl) : [];
    const stsd = sampleBoxes.find(box => box.type === 'stsd');
    if (!stsd || stsd.content + 8 > stsd.end || view.getUint32(stsd.content + 4) !== 1) issue('此视频音轨格式暂不支持，请使用 AAC 单音轨 MP4。');
    const entries = boxes(view, stsd.content + 8, stsd.end, budget), entry = entries[0];
    if (entries.length !== 1 || entry.type !== 'mp4a' || entry.content + 28 > entry.end) issue('此视频音轨格式暂不支持，请使用 AAC 单音轨 MP4。');
    const channels = view.getUint16(entry.content + 16), sampleRate = view.getUint32(entry.content + 24) / 65536;
    if (channels < 1 || channels > localMediaLimits.channels || sampleRate < 8000 || sampleRate > 48000) issue('仅支持 1 至 2 声道、8 至 48 kHz 的视频音轨。');
    // Compare actual sample timing with the duration declaration. This stops a
    // tiny/forged duration field from authorizing a much longer decode.
    const stts = sampleBoxes.find(box => box.type === 'stts');
    if (!stts || stts.content + 8 > stts.end) issue('视频缺少可读取的完整元数据。');
    const entryCount = view.getUint32(stts.content + 4);
    if (entryCount < 1 || entryCount > 20000 || stts.content + 8 + entryCount * 8 !== stts.end) issue('视频容器结构无效或过于复杂。');
    let samples = 0, timedTicks = 0;
    for (let index = 0; index < entryCount; index++) {
      const offset = stts.content + 8 + index * 8, count = view.getUint32(offset), delta = view.getUint32(offset + 4);
      if (!count || !delta) issue('视频容器结构无效或过于复杂。');
      samples += count; timedTicks += count * delta;
      if (!Number.isSafeInteger(timedTicks) || timedTicks / timescale > localMediaLimits.seconds || samples > 60000) issue('视频音轨最长支持 5 分钟。');
    }
    if (Math.abs(timedTicks / timescale - duration) > 2) issue('视频与音轨时长不一致，请重新导出单音轨视频。');
    const stsz = sampleBoxes.find(box => box.type === 'stsz');
    if (!stsz || stsz.content + 12 > stsz.end || view.getUint32(stsz.content + 8) !== samples) issue('视频缺少可读取的完整元数据。');
    const fixedSize = view.getUint32(stsz.content + 4);
    if ((!fixedSize && stsz.content + 12 + samples * 4 !== stsz.end) || (fixedSize && (stsz.content + 12 !== stsz.end || fixedSize * samples > file.size))) issue('视频容器结构无效或过于复杂。');
    if (!fixedSize) {
      let payload = 0;
      for (let index = 0; index < samples; index++) {payload += view.getUint32(stsz.content + 12 + index * 4); if (payload > file.size) issue('视频容器结构无效或过于复杂。');}
    }
  }
  if (audioCount !== 1) issue('请选择仅含一个 AAC 音轨的 MP4 视频。');
  return duration;
}
