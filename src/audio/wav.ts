import { validatePcm } from "./pcm";

export function encodeWav(
  channels: Float32Array[],
  sampleRate: number,
): ArrayBuffer {
  return encode(channels, sampleRate, false);
}

export function encodeFloatWav(
  channels: Float32Array[],
  sampleRate: number,
): ArrayBuffer {
  return encode(channels, sampleRate, true);
}

function encode(
  channels: Float32Array[],
  sampleRate: number,
  floating: boolean,
): ArrayBuffer {
  const length = validatePcm(channels, sampleRate);
  const count = channels.length;
  const sampleBytes = floating ? 4 : 2;
  const data = new ArrayBuffer(44 + length * count * sampleBytes);
  const view = new DataView(data);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, data.byteLength - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, floating ? 3 : 1, true);
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * sampleBytes, true);
  view.setUint16(32, count * sampleBytes, true);
  view.setUint16(34, sampleBytes * 8, true);
  text(36, "data");
  view.setUint32(40, length * count * sampleBytes, true);
  for (let i = 0; i < length; i++)
    for (let ch = 0; ch < count; ch++) {
      const offset = 44 + (i * count + ch) * sampleBytes;
      if (floating) view.setFloat32(offset, channels[ch][i], true);
      else {
        const sample = Math.max(-1, Math.min(1, channels[ch][i]));
        view.setInt16(
          offset,
          Math.round(sample * (sample < 0 ? 32768 : 32767)),
          true,
        );
      }
    }
  return data;
}
