import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyDroppedFile } from "./local/file-choice";
import { hasDraggedFiles, routeDroppedFile } from "./DropIntakeZone";
import {
  WAVEFORM_BAR_COUNT,
  clampTrimRange,
  decodeBlobPeaks,
  extractWaveformPeaksFromChannels,
  fallbackRulerPeaks,
  formatTrimClock,
} from "./WaveformTrimmer";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("clampTrimRange invariants and modes", () => {
  it("preserves a valid selection inside duration and maxSpanSec", () => {
    expect(clampTrimRange(12.5, 55, 240, 180, "end")).toEqual({
      startSec: 12.5,
      endSec: 55,
    });
  });

  it("enforces minimum 0.5s span and maximum 180s span when dragging start handle", () => {
    expect(clampTrimRange(-8, 40, 240, 180, "start")).toEqual({
      startSec: 0,
      endSec: 40,
    });
    // Start handle colliding with end handle stops 0.5s before endSec
    expect(clampTrimRange(62, 60, 240, 180, "start")).toEqual({
      startSec: 59.5,
      endSec: 60,
    });
    // Pulling start left beyond 180s pulls endSec inward to cap span at 180s
    expect(clampTrimRange(15, 225, 240, 180, "start")).toEqual({
      startSec: 15,
      endSec: 195,
    });
  });

  it("enforces minimum 0.5s span and maximum 180s span when dragging end handle", () => {
    expect(clampTrimRange(30, 300, 200, 180, "end")).toEqual({
      startSec: 30,
      endSec: 200,
    });
    // End handle colliding with start handle stops 0.5s after startSec
    expect(clampTrimRange(25, 20, 240, 180, "end")).toEqual({
      startSec: 25,
      endSec: 25.5,
    });
    // Pulling end right beyond 180s advances startSec so span stays <= 180s
    expect(clampTrimRange(0, 215, 240, 180, "end")).toEqual({
      startSec: 35,
      endSec: 215,
    });
  });

  it("translates the window smoothly in move mode without shrinking at boundaries", () => {
    // Panning a 180s chorus window inside a 240s song
    expect(clampTrimRange(42, 222, 240, 180, "move")).toEqual({
      startSec: 42,
      endSec: 222,
    });
    // Clamping against 0s preserves full 180s window width
    expect(clampTrimRange(-18, 162, 240, 180, "move")).toEqual({
      startSec: 0,
      endSec: 180,
    });
    // Clamping against durationSec preserves full 180s window width
    expect(clampTrimRange(85, 265, 240, 180, "move")).toEqual({
      startSec: 60,
      endSec: 240,
    });
  });

  it("supports clips shorter than 0.5s via min(0.5, durationSec) and guards non-finite inputs", () => {
    expect(clampTrimRange(0, 10, 0.32, 180, "end")).toEqual({
      startSec: 0,
      endSec: 0.32,
    });
    expect(clampTrimRange(0.29, 0.3, 0.32, 180, "start")).toEqual({
      startSec: 0,
      endSec: 0.32,
    });
    expect(clampTrimRange(0, 10, 0, 180, "end")).toEqual({
      startSec: 0,
      endSec: 0,
    });
    expect(clampTrimRange(Number.NaN, Number.POSITIVE_INFINITY, 120)).toEqual({
      startSec: 0,
      endSec: 120,
    });
  });

  it("never exceeds maxSpanSec due to IEEE-754 floating-point drift", () => {
    const trickyStarts = [0.1, 0.2, 0.3, 0.7, 14.37, 59.93, 119.99];
    for (const s of trickyStarts) {
      for (const mode of ["start", "end", "move"] as const) {
        const res = clampTrimRange(s, s + 180.4, 300, 180, mode);
        expect(res.startSec).toBeGreaterThanOrEqual(0);
        expect(res.endSec).toBeLessThanOrEqual(300);
        expect(res.endSec).toBeGreaterThan(res.startSec);
        expect(res.endSec - res.startSec).toBeLessThanOrEqual(180);
      }
    }
  });
});

describe("waveform peak extraction, WeakMap cache, and fallback", () => {
  it("extracts 160 normalized bars reflecting quiet and loud regions", () => {
    const length = 16000;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const amp = i < length / 2 ? 0.12 : 0.9;
      left[i] = Math.sin(i * 0.2) * amp;
      right[i] = Math.cos(i * 0.2) * amp;
    }
    const peaks = extractWaveformPeaksFromChannels([left, right]);
    expect(peaks).toHaveLength(WAVEFORM_BAR_COUNT);
    expect(peaks.every((p) => p >= 0.08 && p <= 1)).toBe(true);
    const quietAvg =
      peaks.slice(0, 60).reduce((sum, v) => sum + v, 0) / 60;
    const loudAvg =
      peaks.slice(100, 160).reduce((sum, v) => sum + v, 0) / 60;
    expect(loudAvg).toBeGreaterThan(quietAvg * 2);
  });

  it("falls back gracefully to uniform ruler ticks when AudioContext is unavailable or fails", async () => {
    vi.stubGlobal("OfflineAudioContext", undefined);
    vi.stubGlobal("AudioContext", undefined);
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: "audio/mpeg",
    });
    const res = await decodeBlobPeaks(blob);
    expect(res.kind).toBe("fallback");
    expect(res.peaks).toEqual(fallbackRulerPeaks(WAVEFORM_BAR_COUNT));
  });

  it("caches decoded peaks per Blob reference via WeakMap to prevent duplicate decodeAudioData calls", async () => {
    const decodeSpy = vi.fn(async () => ({
      length: 3200,
      numberOfChannels: 1,
      getChannelData: () => {
        const ch = new Float32Array(3200);
        for (let i = 0; i < ch.length; i++) ch[i] = (i % 20) / 20;
        return ch;
      },
    }));

    class MockOfflineAudioContext {
      decodeAudioData = decodeSpy;
    }
    vi.stubGlobal("OfflineAudioContext", MockOfflineAudioContext);

    const blob = new Blob([new Uint8Array(64)], { type: "audio/wav" });
    const [first, second] = await Promise.all([
      decodeBlobPeaks(blob),
      decodeBlobPeaks(blob),
    ]);
    expect(first.kind).toBe("decoded");
    expect(first.peaks).toHaveLength(WAVEFORM_BAR_COUNT);
    expect(second).toEqual(first);
    expect(decodeSpy).toHaveBeenCalledTimes(1);
  });

  it("formats clock labels cleanly", () => {
    expect(formatTrimClock(0)).toBe("00:00.0");
    expect(formatTrimClock(65.44)).toBe("01:05.4");
    expect(formatTrimClock(180, false)).toBe("03:00");
  });
});

describe("classifyDroppedFile and DropIntakeZone routing", () => {
  const makeFile = (name: string, type = "") =>
    new File(["stub"], name, { type });

  it("classifies MIDI before generic audio/* MIME prefixes", () => {
    expect(classifyDroppedFile(makeFile("sonata.mid", ""))).toBe("midi");
    expect(classifyDroppedFile(makeFile("ETUDE.MIDI", "application/octet-stream"))).toBe("midi");
    expect(classifyDroppedFile(makeFile("untitled", "audio/midi"))).toBe("midi");
    expect(classifyDroppedFile(makeFile("untitled", "audio/x-midi"))).toBe("midi");
  });

  it("classifies backup ZIP archives by extension or MIME", () => {
    expect(classifyDroppedFile(makeFile("astrune-backup.zip", ""))).toBe("backup");
    expect(classifyDroppedFile(makeFile("archive", "application/zip"))).toBe("backup");
    expect(classifyDroppedFile(makeFile("archive", "application/x-zip-compressed"))).toBe("backup");
  });

  it("classifies supported audio formats and audio/* MIMEs while rejecting unsupported files", () => {
    for (const ext of ["mp3", "wav", "m4a", "aac", "ogg", "flac", "webm", "opus"]) {
      expect(classifyDroppedFile(makeFile(`track.${ext.toUpperCase()}`, ""))).toBe("audio");
    }
    expect(classifyDroppedFile(makeFile("voice-note", "audio/mp4; codecs=mp4a.40.2"))).toBe("audio");
    expect(classifyDroppedFile(makeFile("clip.mp4", "video/mp4"))).toBeNull();
    expect(classifyDroppedFile(makeFile("score.pdf", "application/pdf"))).toBeNull();
    expect(classifyDroppedFile(makeFile("readme.txt", "text/plain"))).toBeNull();
  });

  it("routes dropped files to audio/midi, backup, or unsupported callbacks accurately", () => {
    const onDropAudioOrMidi = vi.fn();
    const onDropBackup = vi.fn();
    const onUnsupportedFile = vi.fn();

    const audioFile = makeFile("theme.flac", "audio/flac");
    expect(
      routeDroppedFile(audioFile, {
        onDropAudioOrMidi,
        onDropBackup,
        onUnsupportedFile,
      }),
    ).toBe("audio");
    expect(onDropAudioOrMidi).toHaveBeenCalledWith(audioFile, "audio");

    const zipFile = makeFile("project.zip", "application/zip");
    expect(
      routeDroppedFile(zipFile, {
        onDropAudioOrMidi,
        onDropBackup,
        onUnsupportedFile,
      }),
    ).toBe("backup");
    expect(onDropBackup).toHaveBeenCalledWith(zipFile);

    // Without onDropBackup handler, dropping a ZIP falls back to onUnsupportedFile
    expect(
      routeDroppedFile(zipFile, {
        onDropAudioOrMidi,
        onUnsupportedFile,
      }),
    ).toBe("unsupported");
    expect(onUnsupportedFile).toHaveBeenCalledWith("project.zip");
  });

  it("detects file drag payloads without false positives on text selections", () => {
    expect(hasDraggedFiles({ types: ["text/plain", "Files"] })).toBe(true);
    expect(hasDraggedFiles({ types: ["text/plain", "text/uri-list"] })).toBe(false);
    expect(hasDraggedFiles(null)).toBe(false);
  });
});
