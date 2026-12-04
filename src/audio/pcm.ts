import { assert, finite } from "../domain/errors";
import { sourceFrameAt } from "./coordinates";

export interface AudioPcmSelection {
  channels: Float32Array[];
  sampleRate: number;
  length: number;
  sourceStartFrame: number;
  sourceEndFrame: number;
  startSec: number;
  endSec: number;
}

// Return copies of the selected source frames. The reported range is the actual
// source sample range, rather than the requested sub-sample boundaries.
export function extractAudioPcm(
  buffer: AudioBuffer,
  { startSec, endSec }: { startSec: number; endSec: number },
): AudioPcmSelection {
  finite(startSec, 0, buffer.duration, "源选区起点");
  finite(endSec, 0, buffer.duration, "源选区终点");
  assert(endSec > startSec, "源选区不能为空");
  const sourceStartFrame = Math.max(
    0,
    sourceFrameAt(startSec, buffer.sampleRate, "start"),
  );
  const sourceEndFrame = Math.min(
    buffer.length,
    sourceFrameAt(endSec, buffer.sampleRate, "end"),
  );
  assert(sourceEndFrame > sourceStartFrame, "源选区没有有效采样");
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) =>
    buffer.getChannelData(ch).slice(sourceStartFrame, sourceEndFrame),
  );
  const length = validatePcm(channels, buffer.sampleRate);
  return {
    channels,
    sampleRate: buffer.sampleRate,
    length,
    sourceStartFrame,
    sourceEndFrame,
    startSec: sourceStartFrame / buffer.sampleRate,
    endSec: sourceEndFrame / buffer.sampleRate,
  };
}

export function validatePcm(
  channels: Float32Array[],
  sampleRate: number,
): number {
  assert(
    Number.isInteger(sampleRate) && sampleRate >= 8000 && sampleRate <= 192000,
    "PCM 采样率无效",
  );
  assert(channels.length >= 1 && channels.length <= 8, "PCM 声道数无效");
  const length = channels[0].length;
  assert(
    length > 0 && channels.every((channel) => channel.length === length),
    "PCM 声道长度为空或不一致",
  );
  for (const channel of channels)
    for (const sample of channel)
      assert(Number.isFinite(sample), "PCM 包含非有限采样值");
  return length;
}
