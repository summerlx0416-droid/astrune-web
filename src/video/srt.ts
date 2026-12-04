import type { Subtitle } from "../domain/model";

const MAX_SRT_BYTES = 256 * 1024;
const MAX_SUBTITLES = 200;
const MAX_TEXT_LENGTH = 200;
const MAX_TIME_SEC = 600;
const timestampPattern = "([0-9]{2}):([0-9]{2}):([0-9]{2})[,.]([0-9]{3})";
const timingPattern = new RegExp(
  `^[ \\t]*${timestampPattern}[ \\t]*-->[ \\t]*${timestampPattern}[ \\t]*$`,
);

export interface SrtOptions {
  offsetSec?: number;
}

function offsetFrom(options?: SrtOptions): number {
  const offset = options?.offsetSec === undefined ? 0 : options.offsetSec;
  if (!Number.isFinite(offset)) {
    throw new Error("SRT 时间偏移必须是有限数字");
  }
  return offset;
}

function assertSize(value: string): void {
  if (
    value.length > MAX_SRT_BYTES ||
    new TextEncoder().encode(value).byteLength > MAX_SRT_BYTES
  ) {
    throw new Error("SRT 文件不能超过 256 KiB");
  }
}

function assertTimeRange(startSec: number, endSec: number): void {
  if (
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    startSec < 0 ||
    endSec > MAX_TIME_SEC ||
    startSec >= endSec
  ) {
    throw new Error("SRT 字幕时间必须在 0–600 秒内，且结束时间必须晚于开始时间");
  }
}

function normalizeText(text: string): string {
  if (typeof text !== "string") {
    throw new Error("SRT 字幕文本必须是字符串");
  }
  const normalized = text.replace(/\r\n/g, "\n");
  if (
    normalized.length === 0 ||
    normalized.length > MAX_TEXT_LENGTH ||
    normalized.includes("\r") ||
    normalized.split("\n").some((line) => /^[ \t]*$/.test(line))
  ) {
    throw new Error("SRT 单条字幕须包含文本、不含空行，且不能超过 200 个字符");
  }
  return normalized;
}

function readTimestamp(parts: string[]): number {
  const [hours, minutes, seconds, milliseconds] = parts.map(Number);
  if (minutes > 59 || seconds > 59) {
    throw new Error("SRT 时间格式无效：分和秒必须在 00–59 之间");
  }
  return (hours * 3_600_000 + minutes * 60_000 + seconds * 1_000 + milliseconds) / 1_000;
}

/**
 * Import times are project-absolute seconds by default. For selection-relative
 * files, offsetSec adds the selection's project start; results must remain 0–600.
 * Overlapping cues and cues with the same start are valid, but starts cannot go
 * backwards. SRT markup is retained as plain text and is never interpreted here.
 */
export function parseSrt(input: string, options?: SrtOptions): Subtitle[] {
  if (typeof input !== "string") {
    throw new Error("SRT 输入必须是字符串");
  }
  assertSize(input);
  const offsetSec = offsetFrom(options);
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (normalized.includes("\r")) {
    throw new Error("SRT 换行必须使用 LF 或 CRLF");
  }
  const lines = normalized.split("\n");
  let first = 0;
  let last = lines.length;
  while (first < last && /^[ \t]*$/.test(lines[first])) first += 1;
  while (last > first && /^[ \t]*$/.test(lines[last - 1])) last -= 1;
  if (first === last) return [];

  const blocks = lines.slice(first, last).join("\n").split(/\n(?:[ \t]*\n)+/);
  if (blocks.length > MAX_SUBTITLES) {
    throw new Error("SRT 字幕不能超过 200 条");
  }
  const seenNumbers = new Set<number>();
  let previousStartSec = -Infinity;
  return blocks.map((block, index) => {
    const cueLines = block.split("\n");
    const numberMatch = /^[ \t]*([0-9]+)[ \t]*$/.exec(cueLines[0]);
    const cueNumber = numberMatch ? Number(numberMatch[1]) : NaN;
    if (!Number.isSafeInteger(cueNumber) || cueNumber < 1) {
      throw new Error(`SRT 第 ${index + 1} 条缺少有效的正整数序号`);
    }
    if (seenNumbers.has(cueNumber)) {
      throw new Error(`SRT 字幕序号 ${cueNumber} 重复`);
    }
    seenNumbers.add(cueNumber);

    const match = timingPattern.exec(cueLines[1] ?? "");
    if (!match) {
      throw new Error(`SRT 第 ${index + 1} 条时间格式无效，须为 HH:MM:SS,mmm --> HH:MM:SS,mmm`);
    }
    const sourceStartSec = readTimestamp(match.slice(1, 5));
    const sourceEndSec = readTimestamp(match.slice(5, 9));
    assertTimeRange(sourceStartSec, sourceEndSec);
    const startSec = sourceStartSec + offsetSec;
    const endSec = sourceEndSec + offsetSec;
    assertTimeRange(startSec, endSec);
    if (startSec < previousStartSec) {
      throw new Error("SRT 字幕须按开始时间递增排列；允许重叠或同一时刻开始");
    }
    previousStartSec = startSec;

    return {
      id: `srt-${cueNumber}`,
      startSec,
      endSec,
      text: normalizeText(cueLines.slice(2).join("\n")),
    };
  });
}

function writeTimestamp(milliseconds: number): string {
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  const fraction = milliseconds % 1_000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(fraction).padStart(3, "0")}`;
}

/**
 * Export is stably sorted by project start. offsetSec subtracts the selection's
 * project start for relative export. Millisecond rounding must retain a positive
 * duration; impossible-to-represent cues are rejected instead of shortened.
 */
export function formatSrt(subtitles: Subtitle[], options?: SrtOptions): string {
  if (!Array.isArray(subtitles) || subtitles.length > MAX_SUBTITLES) {
    throw new Error("SRT 字幕必须是数组，且不能超过 200 条");
  }
  const offsetSec = offsetFrom(options);
  // Array.from visits sparse entries so malformed input cannot silently lose cues.
  const cues = Array.from(subtitles, (subtitle, index) => {
    if (!subtitle || typeof subtitle !== "object") {
      throw new Error(`SRT 第 ${index + 1} 条字幕无效`);
    }
    assertTimeRange(subtitle.startSec, subtitle.endSec);
    const relativeStartSec = subtitle.startSec - offsetSec;
    const relativeEndSec = subtitle.endSec - offsetSec;
    assertTimeRange(relativeStartSec, relativeEndSec);
    const startMs = Math.round(relativeStartSec * 1_000);
    const endMs = Math.round(relativeEndSec * 1_000);
    if (endMs <= startMs) {
      throw new Error(`SRT 第 ${index + 1} 条字幕过短，四舍五入到毫秒后必须仍有正时长`);
    }
    return {
      index,
      projectStartSec: subtitle.startSec,
      startMs,
      endMs,
      text: normalizeText(subtitle.text),
    };
  });
  cues.sort((left, right) => left.projectStartSec - right.projectStartSec || left.index - right.index);
  const result = cues.map((cue, index) =>
    `${index + 1}\n${writeTimestamp(cue.startMs)} --> ${writeTimestamp(cue.endMs)}\n${cue.text}`,
  ).join("\n\n");
  const output = result ? `${result}\n` : "";
  assertSize(output);
  return output;
}
