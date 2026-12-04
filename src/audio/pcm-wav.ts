// Plain PCM only needs deinterleaving. Avoid submitting it to the codec; other
// containers and WAV encodings keep the browser codec path.
export interface PcmWavLayout {
  channels: number;
  sampleRate: number;
  frames: number;
  sampleBytes: 2 | 4;
  floating: boolean;
  dataOffset: number;
}

// Match the bound Chromium decoder's Float32 reciprocal/multiply for positive
// signed PCM16 values. Negative values use the exact binary scale 1/32768.
const PCM16_POSITIVE_SCALE = Math.fround(1 / 32767);

export function pcmWavLayout(bytes: ArrayBuffer): PcmWavLayout | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes);
  if (view.getUint32(0, false) !== 0x52494646 ||
      view.getUint32(8, false) !== 0x57415645 ||
      view.getUint32(4, true) + 8 !== bytes.byteLength) return null;
  let format: Omit<PcmWavLayout, "frames" | "dataOffset"> | undefined;
  let dataOffset: number | undefined, dataBytes = 0, factFrames: number | undefined;
  let chunks = 0;
  for (let position = 12; position < bytes.byteLength;) {
    if (++chunks > 16384 || position + 8 > bytes.byteLength) return null;
    const tag = view.getUint32(position, false), size = view.getUint32(position + 4, true);
    const start = position + 8, end = start + size;
    if (end + size % 2 > bytes.byteLength) return null;
    if (tag === 0x666d7420) {
      if (format || (size !== 16 && (size !== 18 || view.getUint16(start + 16, true) !== 0))) return null;
      const code = view.getUint16(start, true), channels = view.getUint16(start + 2, true);
      const sampleRate = view.getUint32(start + 4, true), bits = view.getUint16(start + 14, true);
      if (!((code === 1 && bits === 16) || (code === 3 && bits === 32)) ||
          channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 192000) return null;
      const sampleBytes = bits === 16 ? 2 : 4;
      if (view.getUint16(start + 12, true) !== channels * sampleBytes ||
          view.getUint32(start + 8, true) !== sampleRate * channels * sampleBytes) return null;
      format = { channels, sampleRate, sampleBytes, floating: code === 3 };
    } else if (tag === 0x64617461) {
      if (dataOffset !== undefined || !size) return null;
      dataOffset = start;
      dataBytes = size;
    } else if (tag === 0x66616374) {
      if (size !== 4 || factFrames !== undefined) return null;
      factFrames = view.getUint32(start, true);
    }
    position = end + size % 2;
  }
  if (!format || dataOffset === undefined || dataBytes % (format.channels * format.sampleBytes)) return null;
  const frames = dataBytes / (format.channels * format.sampleBytes);
  if (factFrames !== undefined && factFrames !== frames) return null;
  return { ...format, frames, dataOffset };
}

export function copyPcmWav(bytes: ArrayBuffer, layout: PcmWavLayout, buffer: AudioBuffer): void {
  const view = new DataView(bytes);
  for (let channel = 0; channel < layout.channels; channel++) {
    const output = buffer.getChannelData(channel);
    for (let frame = 0; frame < layout.frames; frame++) {
      const position = layout.dataOffset + (frame * layout.channels + channel) * layout.sampleBytes;
      const integer = layout.floating ? 0 : view.getInt16(position, true);
      const sample = layout.floating ? view.getFloat32(position, true)
        : integer < 0 ? integer / 32768 : integer * PCM16_POSITIVE_SCALE;
      if (!Number.isFinite(sample)) throw new Error("PCM contains a nonfinite sample");
      output[frame] = sample;
    }
  }
}
