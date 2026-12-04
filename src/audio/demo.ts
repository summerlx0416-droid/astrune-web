import { encodeWav } from "./wav";
export const DEMO_DURATION = 24;
export function createDemoAudio(): { name: string; blob: Blob }[] {
  const sr = 24000;
  const length = sr * DEMO_DURATION;
  const notes = [261.63, 329.63, 392, 440, 392, 329.63, 293.66, 261.63];
  const synth = (kind: number) => {
    const samples = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const step = t % 0.5;
      const n = Math.floor(t / 0.5);
      if (kind === 0)
        samples[i] =
          (Math.sin(2 * Math.PI * notes[n % notes.length] * t) +
            0.2 * Math.sin(2 * Math.PI * notes[n % notes.length] * 2 * t)) *
          0.19 *
          Math.min(1, step / 0.008) *
          Math.exp(-step * 4);
      if (kind === 1)
        samples[i] =
          Math.sin(2 * Math.PI * 65.4 * t) *
          0.18 *
          Math.min(1, step / 0.008) *
          Math.exp(-step * 6);
      if (kind === 2)
        samples[i] =
          Math.sin(
            2 * Math.PI * (48 * step + 0.7 * (1 - Math.exp(-step * 35))),
          ) *
            Math.exp(-step * 28) *
            0.42 +
          Math.sin(i * 19.17) * Math.exp(-(t % 0.25) * 75) * 0.04;
      if (kind === 3)
        samples[i] =
          (Math.sin(2 * Math.PI * 130.81 * t) +
            Math.sin(2 * Math.PI * 196 * t)) *
          0.045 *
          Math.min(1, t / 2, (DEMO_DURATION - t) / 2);
    }
    return new Blob([encodeWav([samples, samples], sr)], { type: "audio/wav" });
  };
  return ["合成主题.wav", "合成低音.wav", "合成鼓组.wav", "合成氛围.wav"].map(
    (name, i) => ({ name, blob: synth(i) }),
  );
}
