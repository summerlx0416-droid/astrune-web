import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLocale } from "../../src/i18n/react";
import "./waveform-trimmer.css";

export interface WaveformTrimmerProps {
  blob?: Blob;
  durationSec: number;
  startSec: number;
  endSec: number;
  maxSpanSec?: number; // 默认 600
  disabled?: boolean;
  onChange: (startSec: number, endSec: number) => void;
}

export type TrimClampMode = "start" | "end" | "move";

export interface TrimRange {
  startSec: number;
  endSec: number;
}

export interface WaveformPeakData {
  kind: "decoded" | "fallback";
  peaks: number[];
}

export const WAVEFORM_BAR_COUNT = 160;
export const DEFAULT_MAX_TRIM_SPAN_SEC = 600;
export const MIN_TRIM_SPAN_SEC = 0.5;

const blobPeakCache = new WeakMap<Blob, Promise<WaveformPeakData>>();

/**
 * Clamps [startSec, endSec] strictly within [0, durationSec] while enforcing:
 * - minimum span >= min(0.5, durationSec, effectiveMaxSpan)
 * - maximum span <= maxSpanSec (default 180s)
 * - mode-aware handle or window translation semantics without floating-point overflow
 */
export function clampTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
  maxSpanSec = DEFAULT_MAX_TRIM_SPAN_SEC,
  mode: TrimClampMode = "end",
): TrimRange {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { startSec: 0, endSec: 0 };
  }
  const total = durationSec;
  const maxSpan =
    Number.isFinite(maxSpanSec) && maxSpanSec > 0
      ? Math.min(maxSpanSec, total)
      : Math.min(DEFAULT_MAX_TRIM_SPAN_SEC, total);
  const minSpan = Math.min(MIN_TRIM_SPAN_SEC, total, maxSpan);

  if (total <= minSpan) {
    return { startSec: 0, endSec: total };
  }

  let s = Number.isFinite(startSec) ? startSec : 0;
  let e = Number.isFinite(endSec) ? endSec : maxSpan;

  if (mode === "move") {
    const rawSpan =
      Number.isFinite(startSec) && Number.isFinite(endSec)
        ? endSec - startSec
        : maxSpan;
    const span = Math.max(minSpan, Math.min(maxSpan, rawSpan));
    if (s < 0) {
      s = 0;
      e = span;
    } else if (s + span > total) {
      e = total;
      s = Math.max(0, total - span);
    } else {
      e = s + span;
    }
  } else if (mode === "start") {
    e = Math.max(minSpan, Math.min(total, e));
    s = Math.max(0, Math.min(total - minSpan, s));
    if (s > e - minSpan) {
      s = Math.max(0, e - minSpan);
    }
    if (e - s > maxSpan) {
      e = Math.min(total, s + maxSpan);
    }
  } else {
    s = Math.max(0, Math.min(total - minSpan, s));
    e = Math.max(minSpan, Math.min(total, e));
    if (e < s + minSpan) {
      e = Math.min(total, s + minSpan);
    }
    if (e - s > maxSpan) {
      s = Math.max(0, e - maxSpan);
    }
  }

  s = Math.max(0, Math.min(total, s));
  e = Math.max(0, Math.min(total, e));

  if (e - s > maxSpan) {
    if (mode === "start" || mode === "move") {
      e = Math.min(total, s + maxSpan);
      while (e - s > maxSpan && e > s) {
        e -= Number.EPSILON * Math.max(1, Math.abs(e));
      }
    } else {
      s = Math.max(0, e - maxSpan);
      while (e - s > maxSpan && s < e) {
        s += Number.EPSILON * Math.max(1, Math.abs(e));
      }
    }
  }

  if (e - s < minSpan - 1e-12) {
    if (s + minSpan <= total) {
      e = s + minSpan;
    } else {
      e = total;
      s = Math.max(0, total - minSpan);
    }
  }

  return { startSec: s, endSec: e };
}

/** Deterministic brass vernier ruler ticks used during skeleton loading or decode fallback. */
export function fallbackRulerPeaks(barCount = WAVEFORM_BAR_COUNT): number[] {
  const count = Math.max(1, Math.floor(barCount));
  return Array.from({ length: count }, (_, index) => {
    if (index % 10 === 0) return 0.58;
    if (index % 5 === 0) return 0.38;
    if (index % 2 === 0) return 0.24;
    return 0.16;
  });
}

/** Extracts normalized copperplate amplitude bars from decoded PCM channel arrays. */
export function extractWaveformPeaksFromChannels(
  channels: readonly Float32Array[],
  barCount = WAVEFORM_BAR_COUNT,
): number[] {
  const count = Math.max(1, Math.floor(barCount));
  if (!channels.length) return fallbackRulerPeaks(count);
  const frameCount = channels[0]?.length ?? 0;
  if (frameCount <= 0) return fallbackRulerPeaks(count);

  const raw = new Float64Array(count);
  let globalMax = 0;

  for (let bar = 0; bar < count; bar++) {
    const from = Math.floor((bar * frameCount) / count);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * frameCount) / count));
    const clampedTo = Math.min(frameCount, to);
    const span = clampedTo - from;
    if (span <= 0) continue;

    const stride = Math.max(1, Math.floor(span / 512));
    let peak = 0;
    let sumSq = 0;
    let sampled = 0;

    for (let i = from; i < clampedTo; i += stride) {
      let mixed = 0;
      for (let ch = 0; ch < channels.length; ch++) {
        const sample = channels[ch][i] ?? 0;
        mixed += Number.isFinite(sample) ? sample : 0;
      }
      mixed /= channels.length;
      const abs = Math.abs(mixed);
      if (abs > peak) peak = abs;
      sumSq += mixed * mixed;
      sampled++;
    }

    const rms = sampled > 0 ? Math.sqrt(sumSq / sampled) : 0;
    const combined = peak * 0.65 + rms * 0.35;
    raw[bar] = combined;
    if (combined > globalMax) globalMax = combined;
  }

  if (globalMax <= 1e-6) {
    return Array.from({ length: count }, () => 0.1);
  }

  return Array.from({ length: count }, (_, bar) => {
    const normalized = Math.pow(raw[bar] / globalMax, 0.85);
    return Math.max(0.08, Math.min(1, Number(normalized.toFixed(4))));
  });
}

type BrowserAudioGlobal = typeof globalThis & {
  OfflineAudioContext?: typeof OfflineAudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

async function decodeAudioBuffer(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  const g = globalThis as BrowserAudioGlobal;
  const OfflineCtor = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  const AudioCtor = g.AudioContext ?? g.webkitAudioContext;

  if (typeof OfflineCtor === "function") {
    try {
      const offline = new OfflineCtor(1, 44100, 44100);
      const input =
        typeof AudioCtor === "function" ? arrayBuffer.slice(0) : arrayBuffer;
      return await offline.decodeAudioData(input);
    } catch {
      // Fall back to standard AudioContext if OfflineAudioContext rejects this container
    }
  }

  if (typeof AudioCtor === "function") {
    const ctx = new AudioCtor();
    try {
      return await ctx.decodeAudioData(arrayBuffer);
    } finally {
      void ctx.close().catch(() => {});
    }
  }

  throw new Error("AUDIO_CONTEXT_UNAVAILABLE");
}

/** Decodes waveform bars once per Blob reference via WeakMap cache; never throws. */
export function decodeBlobPeaks(
  blob: Blob,
  barCount = WAVEFORM_BAR_COUNT,
): Promise<WaveformPeakData> {
  if (barCount === WAVEFORM_BAR_COUNT) {
    const cached = blobPeakCache.get(blob);
    if (cached) return cached;
  }

  const task = (async (): Promise<WaveformPeakData> => {
    try {
      if (!blob || blob.size <= 0 || typeof blob.arrayBuffer !== "function") {
        return { kind: "fallback", peaks: fallbackRulerPeaks(barCount) };
      }
      const buffer = await blob.arrayBuffer();
      if (buffer.byteLength <= 0) {
        return { kind: "fallback", peaks: fallbackRulerPeaks(barCount) };
      }
      const decoded = await decodeAudioBuffer(buffer);
      const channelCount = Math.min(8, Math.max(0, decoded.numberOfChannels));
      if (channelCount <= 0 || decoded.length <= 0) {
        return { kind: "fallback", peaks: fallbackRulerPeaks(barCount) };
      }
      const channels = Array.from({ length: channelCount }, (_, ch) =>
        decoded.getChannelData(ch),
      );
      return {
        kind: "decoded",
        peaks: extractWaveformPeaksFromChannels(channels, barCount),
      };
    } catch {
      return { kind: "fallback", peaks: fallbackRulerPeaks(barCount) };
    }
  })();

  if (barCount === WAVEFORM_BAR_COUNT) {
    blobPeakCache.set(blob, task);
  }
  return task;
}

export function formatTrimClock(seconds: number, showTenths = true): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const minText = String(mins).padStart(2, "0");
  if (!showTenths) {
    const whole = Math.floor(rem + 1e-6);
    return `${minText}:${String(whole).padStart(2, "0")}`;
  }
  const tenths = Math.min(59.9, Math.round(rem * 10) / 10);
  const secWhole = Math.floor(tenths);
  const frac = Math.round((tenths - secWhole) * 10);
  return `${minText}:${String(secWhole).padStart(2, "0")}.${frac}`;
}

interface DragSession {
  pointerId: number;
  kind: TrimClampMode;
  startX: number;
  originStart: number;
  originEnd: number;
  moved: boolean;
}

const SVG_WIDTH = 640;
const SVG_HEIGHT = 88;
const AXIS_Y = 55;
const UPPER_MAX = 45;
const LOWER_MAX = 22;

export function WaveformTrimmer({
  blob,
  durationSec,
  startSec,
  endSec,
  maxSpanSec = DEFAULT_MAX_TRIM_SPAN_SEC,
  disabled = false,
  onChange,
}: WaveformTrimmerProps) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) =>
    locale === "zh" ? zh : locale === "en" ? en : es;

  const rawUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `wt-clip-${rawUid}`;
  const gradUpperId = `wt-grad-up-${rawUid}`;
  const gradLowerId = `wt-grad-lo-${rawUid}`;

  const effectiveMaxSpan =
    Number.isFinite(maxSpanSec) && maxSpanSec > 0
      ? maxSpanSec
      : DEFAULT_MAX_TRIM_SPAN_SEC;

  const clamped = useMemo(
    () =>
      clampTrimRange(startSec, endSec, durationSec, effectiveMaxSpan, "end"),
    [startSec, endSec, durationSec, effectiveMaxSpan],
  );

  const latestRangeRef = useRef(clamped);
  latestRangeRef.current = clamped;

  const [waveState, setWaveState] = useState<"decoding" | "decoded" | "fallback">(
    () => (blob ? "decoding" : "fallback"),
  );
  const [peaks, setPeaks] = useState<number[]>(() =>
    fallbackRulerPeaks(WAVEFORM_BAR_COUNT),
  );
  const [activeDrag, setActiveDrag] = useState<TrimClampMode | null>(null);
  const [audioUrl, setAudioUrl] = useState<string>("");
  const [playing, setPlaying] = useState(false);
  const [probeSec, setProbeSec] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragSession | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const rafRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const cancelProbeLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopAudition = useCallback(
    (resetProbe = false) => {
      cancelProbeLoop();
      pendingSeekRef.current = null;
      const node = audioRef.current;
      if (node && !node.paused) {
        node.pause();
      }
      setPlaying(false);
      if (resetProbe) {
        setProbeSec(null);
      }
    },
    [cancelProbeLoop],
  );

  // Decode waveform peaks with WeakMap cache
  useEffect(() => {
    if (!blob) {
      setWaveState("fallback");
      setPeaks(fallbackRulerPeaks(WAVEFORM_BAR_COUNT));
      return;
    }
    let alive = true;
    setWaveState("decoding");
    setPeaks(fallbackRulerPeaks(WAVEFORM_BAR_COUNT));
    void decodeBlobPeaks(blob, WAVEFORM_BAR_COUNT).then((result) => {
      if (!alive) return;
      setPeaks(result.peaks);
      setWaveState(result.kind);
    });
    return () => {
      alive = false;
    };
  }, [blob]);

  // Controlled ObjectURL lifecycle: pause and revoke on blob change or unmount
  useEffect(() => {
    stopAudition(true);
    if (!blob || typeof URL.createObjectURL !== "function") {
      setAudioUrl("");
      return;
    }
    const url = URL.createObjectURL(blob);
    setAudioUrl(url);
    return () => {
      cancelProbeLoop();
      const node = audioRef.current;
      if (node) {
        node.pause();
        node.removeAttribute("src");
        node.load();
      }
      URL.revokeObjectURL(url);
    };
  }, [blob, cancelProbeLoop, stopAudition]);

  // Automatically pause audition when disabled (e.g. transcription starts)
  useEffect(() => {
    if (disabled) {
      stopAudition(false);
      dragRef.current = null;
      setActiveDrag(null);
    }
  }, [disabled, stopAudition]);

  // Keep probe and playback strictly inside [startSec, endSec] when range changes
  useEffect(() => {
    const node = audioRef.current;
    if (!node) return;
    if (!node.paused) {
      if (node.currentTime < clamped.startSec - 0.02) {
        node.currentTime = clamped.startSec;
        setProbeSec(clamped.startSec);
      } else if (node.currentTime >= clamped.endSec - 0.01) {
        stopAudition(false);
        setProbeSec(clamped.startSec);
      }
    } else if (
      probeSec !== null &&
      (probeSec < clamped.startSec || probeSec > clamped.endSec)
    ) {
      setProbeSec(null);
    }
  }, [clamped.startSec, clamped.endSec, probeSec, stopAudition]);

  const startProbeLoop = useCallback(() => {
    cancelProbeLoop();
    const tick = () => {
      const node = audioRef.current;
      const range = latestRangeRef.current;
      if (!node || node.paused) {
        setPlaying(false);
        rafRef.current = null;
        return;
      }
      if (pendingSeekRef.current !== null && node.readyState >= 1) {
        try {
          node.currentTime = pendingSeekRef.current;
          pendingSeekRef.current = null;
        } catch {
          // Wait for next frame if browser media pipeline is still priming
        }
      }
      if (node.currentTime >= range.endSec - 0.008) {
        node.pause();
        setPlaying(false);
        setProbeSec(range.startSec);
        rafRef.current = null;
        return;
      }
      setProbeSec(
        Math.max(range.startSec, Math.min(range.endSec, node.currentTime)),
      );
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [cancelProbeLoop]);

  const playFrom = useCallback(
    (targetSec: number) => {
      const node = audioRef.current;
      if (!node || !audioUrl || disabled || durationSec <= 0) return;
      const range = latestRangeRef.current;
      const safeStart = Math.max(
        range.startSec,
        Math.min(Math.max(range.startSec, range.endSec - 0.05), targetSec),
      );
      // Pause other workbench audio elements so previews never overlap
      if (typeof document !== "undefined") {
        document
          .querySelectorAll<HTMLMediaElement>(
            ".web-shell audio, .editor-window audio",
          )
          .forEach((other) => {
            if (other !== node) other.pause();
          });
      }
      pendingSeekRef.current = safeStart;
      if (node.readyState >= 1) {
        try {
          node.currentTime = safeStart;
          pendingSeekRef.current = null;
        } catch {
          // Keep pendingSeekRef so onLoadedMetadata / rAF applies the exact start offset
        }
      }
      setProbeSec(safeStart);
      void node
        .play()
        .then(() => {
          setPlaying(true);
          startProbeLoop();
        })
        .catch(() => {
          pendingSeekRef.current = null;
          setPlaying(false);
          cancelProbeLoop();
        });
    },
    [audioUrl, cancelProbeLoop, disabled, durationSec, startProbeLoop],
  );

  const toggleAudition = useCallback(() => {
    if (playing) {
      stopAudition(false);
      return;
    }
    const range = latestRangeRef.current;
    const resumePoint =
      probeSec !== null &&
      probeSec >= range.startSec &&
      probeSec < range.endSec - 0.08
        ? probeSec
        : range.startSec;
    playFrom(resumePoint);
  }, [playFrom, playing, probeSec, stopAudition]);

  const emitChange = useCallback(
    (next: TrimRange) => {
      const prev = latestRangeRef.current;
      if (
        Math.abs(next.startSec - prev.startSec) > 1e-4 ||
        Math.abs(next.endSec - prev.endSec) > 1e-4
      ) {
        onChange(next.startSec, next.endSec);
      }
    },
    [onChange],
  );

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    kind: TrimClampMode,
  ) => {
    if (disabled || durationSec <= 0) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;

    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in headless environments may omit capture support
    }
    dragRef.current = {
      pointerId: event.pointerId,
      kind,
      startX: event.clientX,
      originStart: clamped.startSec,
      originEnd: clamped.endSec,
      moved: false,
    };
    if (kind !== "move") {
      setActiveDrag(kind);
    }
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || disabled) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;

    if (drag.kind === "move") {
      const dx = event.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        setActiveDrag("move");
      }
      const deltaSec = (dx / rect.width) * durationSec;
      const originSpan = drag.originEnd - drag.originStart;
      const rawStart = Math.round((drag.originStart + deltaSec) * 100) / 100;
      const next = clampTrimRange(
        rawStart,
        rawStart + originSpan,
        durationSec,
        effectiveMaxSpan,
        "move",
      );
      emitChange(next);
      return;
    }

    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width),
    );
    const targetSec =
      ratio <= 0
        ? 0
        : ratio >= 1
          ? durationSec
          : Math.round(ratio * durationSec * 100) / 100;

    const current = latestRangeRef.current;
    const next =
      drag.kind === "start"
        ? clampTrimRange(
            targetSec,
            current.endSec,
            durationSec,
            effectiveMaxSpan,
            "start",
          )
        : clampTrimRange(
            current.startSec,
            targetSec,
            durationSec,
            effectiveMaxSpan,
            "end",
          );
    emitChange(next);
  };

  const finishDrag = (
    event: ReactPointerEvent<HTMLElement>,
    allowClickSeek: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors on detached or synthetic targets
    }

    const wasClickInsideWindow =
      allowClickSeek && drag.kind === "move" && !drag.moved && !disabled;
    dragRef.current = null;
    setActiveDrag(null);

    if (wasClickInsideWindow && audioUrl && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width > 0) {
        const ratio = Math.max(
          0,
          Math.min(1, (event.clientX - rect.left) / rect.width),
        );
        const clickSec = ratio * durationSec;
        playFrom(clickSec);
      }
    }
  };

  const handleSliderKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    handle: "start" | "end",
  ) => {
    if (disabled || durationSec <= 0) return;
    const step = event.shiftKey ? 5 : 0.5;
    const current = latestRangeRef.current;
    const minSpan = Math.min(MIN_TRIM_SPAN_SEC, durationSec, effectiveMaxSpan);

    let next: TrimRange | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next =
        handle === "start"
          ? clampTrimRange(
              Math.round((current.startSec - step) * 100) / 100,
              current.endSec,
              durationSec,
              effectiveMaxSpan,
              "start",
            )
          : clampTrimRange(
              current.startSec,
              Math.round((current.endSec - step) * 100) / 100,
              durationSec,
              effectiveMaxSpan,
              "end",
            );
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next =
        handle === "start"
          ? clampTrimRange(
              Math.round((current.startSec + step) * 100) / 100,
              current.endSec,
              durationSec,
              effectiveMaxSpan,
              "start",
            )
          : clampTrimRange(
              current.startSec,
              Math.round((current.endSec + step) * 100) / 100,
              durationSec,
              effectiveMaxSpan,
              "end",
            );
    } else if (event.key === "Home") {
      next =
        handle === "start"
          ? clampTrimRange(
              0,
              current.endSec,
              durationSec,
              effectiveMaxSpan,
              "start",
            )
          : clampTrimRange(
              current.startSec,
              current.startSec + minSpan,
              durationSec,
              effectiveMaxSpan,
              "end",
            );
    } else if (event.key === "End") {
      next =
        handle === "start"
          ? clampTrimRange(
              current.endSec - minSpan,
              current.endSec,
              durationSec,
              effectiveMaxSpan,
              "start",
            )
          : clampTrimRange(
              current.startSec,
              Math.min(durationSec, current.startSec + effectiveMaxSpan),
              durationSec,
              effectiveMaxSpan,
              "end",
            );
    }

    if (next) {
      event.preventDefault();
      emitChange(next);
    }
  };

  const safeDuration = durationSec > 0 ? durationSec : 1;
  const startPct = Math.max(
    0,
    Math.min(100, (clamped.startSec / safeDuration) * 100),
  );
  const endPct = Math.max(
    startPct,
    Math.min(100, (clamped.endSec / safeDuration) * 100),
  );
  const selectedSpan = Math.max(0, clamped.endSec - clamped.startSec);
  const capDisplay = Math.min(
    effectiveMaxSpan,
    durationSec > 0 ? Math.max(effectiveMaxSpan, 0) : effectiveMaxSpan,
  );
  const atCap =
    durationSec > effectiveMaxSpan &&
    selectedSpan >= Math.min(effectiveMaxSpan, durationSec) - 0.05;

  const probePct =
    probeSec !== null &&
    durationSec > 0 &&
    probeSec >= clamped.startSec - 1e-3 &&
    probeSec <= clamped.endSec + 1e-3
      ? Math.max(startPct, Math.min(endPct, (probeSec / safeDuration) * 100))
      : null;

  const barRects = useMemo(() => {
    const count = peaks.length || WAVEFORM_BAR_COUNT;
    const slot = SVG_WIDTH / count;
    const barW = Math.max(1.3, slot * 0.58);
    const offset = (slot - barW) / 2;
    return peaks.map((amp, index) => {
      const x = Number((index * slot + offset).toFixed(2));
      const upH = Number(Math.max(2, amp * UPPER_MAX).toFixed(2));
      const loH = Number(Math.max(1.2, amp * LOWER_MAX).toFixed(2));
      return {
        x,
        w: Number(barW.toFixed(2)),
        upY: Number((AXIS_Y - upH).toFixed(2)),
        upH,
        loY: AXIS_Y + 1.5,
        loH,
      };
    });
  }, [peaks]);

  const clipX = (startPct / 100) * SVG_WIDTH;
  const clipW = Math.max(0, ((endPct - startPct) / 100) * SVG_WIDTH);

  const minSpanForAria = Math.min(
    MIN_TRIM_SPAN_SEC,
    Math.max(0, durationSec),
    effectiveMaxSpan,
  );

  const rulerMarks = useMemo(() => {
    if (!(durationSec > 0)) return ["00:00", "00:00"];
    return [0, 0.25, 0.5, 0.75, 1].map((fraction) =>
      formatTrimClock(durationSec * fraction, durationSec < 20),
    );
  }, [durationSec]);

  return (
    <div
      className="wt-trimmer"
      data-disabled={disabled ? "true" : "false"}
      role="group"
      aria-label={say(
        "音频转录片段裁剪器",
        "Audio transcription range trimmer",
        "Recortador de fragmento de audio",
      )}
    >
      <div className="wt-header">
        <div className="wt-readout">
          <span className="wt-eyebrow">
            {say("铜尺选段", "RANGE TRIM", "SELECCIÓN")}
          </span>
          <span className="wt-time-range">
            {formatTrimClock(clamped.startSec)}
            <span className="wt-time-sep" aria-hidden="true">
              —
            </span>
            {formatTrimClock(clamped.endSec)}
          </span>
          {waveState === "decoding" && (
            <span className="wt-mode-tag" role="status">
              {say("正在解析波形…", "Analyzing waveform…", "Analizando onda…")}
            </span>
          )}
          {waveState === "fallback" && blob && (
            <span className="wt-mode-tag">
              {say("等分标尺视图", "Uniform scale", "Escala uniforme")}
            </span>
          )}
        </div>

        <div className="wt-controls">
          <span
            className="wt-span-badge"
            data-at-cap={atCap ? "true" : "false"}
          >
            {say(
              `已选 ${selectedSpan.toFixed(1)}s / 上限 ${Math.round(capDisplay)}s`,
              `Selected ${selectedSpan.toFixed(1)}s / Max ${Math.round(capDisplay)}s`,
              `Elegido ${selectedSpan.toFixed(1)}s / Máx ${Math.round(capDisplay)}s`,
            )}
          </span>
          <button
            type="button"
            className="wt-audition-btn"
            data-playing={playing ? "true" : "false"}
            disabled={disabled || !audioUrl || durationSec <= 0}
            onClick={toggleAudition}
          >
            {playing ? (
              <svg
                className="wt-audition-icon"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="2.2" y="2" width="2.5" height="8" rx="0.5" />
                <rect x="7.3" y="2" width="2.5" height="8" rx="0.5" />
              </svg>
            ) : (
              <svg
                className="wt-audition-icon"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M2.6 1.8L10.2 6L2.6 10.2V1.8Z" />
              </svg>
            )}
            <span>
              {playing
                ? say("暂停试听", "Pause preview", "Pausar vista previa")
                : say("试听片段", "Preview range", "Escuchar fragmento")}
            </span>
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className="wt-stage"
        data-wave-state={waveState}
      >
        <div className="wt-viewport" aria-hidden="true">
          <div className="wt-axis-line" />
          <svg
            className="wt-wave-svg"
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={gradUpperId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#9A4630" />
                <stop offset="62%" stopColor="#B0683C" />
                <stop offset="100%" stopColor="#B88946" />
              </linearGradient>
              <linearGradient id={gradLowerId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#B88946" stopOpacity="0.62" />
                <stop offset="100%" stopColor="#9A4630" stopOpacity="0.18" />
              </linearGradient>
              <clipPath id={clipId}>
                <rect
                  x={clipX}
                  y={0}
                  width={clipW}
                  height={SVG_HEIGHT}
                />
              </clipPath>
            </defs>

            <g fill="rgba(29, 35, 42, 0.20)">
              {barRects.map((bar, idx) => (
                <rect
                  key={`mu-${idx}`}
                  x={bar.x}
                  y={bar.upY}
                  width={bar.w}
                  height={bar.upH}
                  rx="0.65"
                />
              ))}
            </g>
            <g fill="rgba(29, 35, 42, 0.10)">
              {barRects.map((bar, idx) => (
                <rect
                  key={`ml-${idx}`}
                  x={bar.x}
                  y={bar.loY}
                  width={bar.w}
                  height={bar.loH}
                  rx="0.5"
                />
              ))}
            </g>

            <g clipPath={`url(#${clipId})`}>
              <g fill={`url(#${gradUpperId})`}>
                {barRects.map((bar, idx) => (
                  <rect
                    key={`au-${idx}`}
                    x={bar.x}
                    y={bar.upY}
                    width={bar.w}
                    height={bar.upH}
                    rx="0.65"
                  />
                ))}
              </g>
              <g fill={`url(#${gradLowerId})`}>
                {barRects.map((bar, idx) => (
                  <rect
                    key={`al-${idx}`}
                    x={bar.x}
                    y={bar.loY}
                    width={bar.w}
                    height={bar.loH}
                    rx="0.5"
                  />
                ))}
              </g>
            </g>
          </svg>

          {startPct > 0.05 && (
            <div
              className="wt-shade wt-shade-left"
              style={{ width: `${startPct}%` }}
            />
          )}
          {endPct < 99.95 && (
            <div
              className="wt-shade wt-shade-right"
              style={{ width: `${100 - endPct}%` }}
            />
          )}
        </div>

        <div
          className="wt-window"
          data-dragging={activeDrag === "move" ? "true" : "false"}
          style={{
            left: `${startPct}%`,
            width: `${Math.max(0, endPct - startPct)}%`,
          }}
          title={say(
            "拖动平移选段窗口 · 单击定位试听",
            "Drag to pan selection · Click to preview from here",
            "Arrastra para mover · Haz clic para escuchar desde aquí",
          )}
          onPointerDown={(event) => beginDrag(event, "move")}
          onPointerMove={moveDrag}
          onPointerUp={(event) => finishDrag(event, true)}
          onPointerCancel={(event) => finishDrag(event, false)}
          onLostPointerCapture={(event) => finishDrag(event, false)}
        />

        {probePct !== null && (
          <div
            className="wt-probe"
            style={{ left: `${probePct}%` }}
            aria-hidden="true"
          />
        )}

        <div
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={say("选段起点", "Selection start", "Inicio del fragmento")}
          aria-valuemin={0}
          aria-valuemax={Number(
            Math.max(0, clamped.endSec - minSpanForAria).toFixed(2),
          )}
          aria-valuenow={Number(clamped.startSec.toFixed(2))}
          aria-valuetext={say(
            `${clamped.startSec.toFixed(1)} 秒`,
            `${clamped.startSec.toFixed(1)} seconds`,
            `${clamped.startSec.toFixed(1)} segundos`,
          )}
          aria-disabled={disabled ? "true" : undefined}
          className="wt-handle wt-handle-start"
          data-active={activeDrag === "start" ? "true" : "false"}
          style={{ left: `${startPct}%` }}
          onKeyDown={(event) => handleSliderKeyDown(event, "start")}
          onPointerDown={(event) => beginDrag(event, "start")}
          onPointerMove={moveDrag}
          onPointerUp={(event) => finishDrag(event, false)}
          onPointerCancel={(event) => finishDrag(event, false)}
          onLostPointerCapture={(event) => finishDrag(event, false)}
        >
          <span className="wt-handle-stem" aria-hidden="true" />
          <span className="wt-handle-grip" aria-hidden="true" />
        </div>

        <div
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={say("选段终点", "Selection end", "Fin del fragmento")}
          aria-valuemin={Number(
            Math.min(durationSec, clamped.startSec + minSpanForAria).toFixed(2),
          )}
          aria-valuemax={Number(Math.max(0, durationSec).toFixed(2))}
          aria-valuenow={Number(clamped.endSec.toFixed(2))}
          aria-valuetext={say(
            `${clamped.endSec.toFixed(1)} 秒`,
            `${clamped.endSec.toFixed(1)} seconds`,
            `${clamped.endSec.toFixed(1)} segundos`,
          )}
          aria-disabled={disabled ? "true" : undefined}
          className="wt-handle wt-handle-end"
          data-active={activeDrag === "end" ? "true" : "false"}
          style={{ left: `${endPct}%` }}
          onKeyDown={(event) => handleSliderKeyDown(event, "end")}
          onPointerDown={(event) => beginDrag(event, "end")}
          onPointerMove={moveDrag}
          onPointerUp={(event) => finishDrag(event, false)}
          onPointerCancel={(event) => finishDrag(event, false)}
          onLostPointerCapture={(event) => finishDrag(event, false)}
        >
          <span className="wt-handle-stem" aria-hidden="true" />
          <span className="wt-handle-grip" aria-hidden="true" />
        </div>
      </div>

      <div className="wt-footer">
        <div className="wt-ticks" aria-hidden="true">
          {rulerMarks.map((label, idx) => (
            <span key={idx}>{label}</span>
          ))}
        </div>
        <p className="wt-hint">
          {say(
            "拖动黄铜手柄调整起止（方向键 ±0.5s，Shift+方向键 ±5s）· 拖动亮区整体平移 · 点按亮区定位试听",
            "Drag brass handles to trim (Arrow ±0.5s, Shift+Arrow ±5s) · Drag window to pan · Click window to preview",
            "Arrastra las asas para recortar (Flechas ±0.5s, Shift+Flechas ±5s) · Arrastra la ventana para mover · Haz clic para escuchar",
          )}
        </p>
      </div>

      <audio
        ref={audioRef}
        hidden
        preload="metadata"
        src={audioUrl || undefined}
        onLoadedMetadata={(event) => {
          if (pendingSeekRef.current !== null) {
            try {
              event.currentTarget.currentTime = pendingSeekRef.current;
              pendingSeekRef.current = null;
            } catch {
              // Deferred to playback tick
            }
          }
        }}
        onTimeUpdate={(event) => {
          const node = event.currentTarget;
          if (node.paused) return;
          const range = latestRangeRef.current;
          if (node.currentTime >= range.endSec - 0.008) {
            node.pause();
            setPlaying(false);
            setProbeSec(range.startSec);
            cancelProbeLoop();
          } else {
            setProbeSec(
              Math.max(range.startSec, Math.min(range.endSec, node.currentTime)),
            );
          }
        }}
        onPause={() => {
          cancelProbeLoop();
          setPlaying(false);
        }}
        onEnded={() => {
          cancelProbeLoop();
          setPlaying(false);
          setProbeSec(latestRangeRef.current.startSec);
        }}
      />
    </div>
  );
}
