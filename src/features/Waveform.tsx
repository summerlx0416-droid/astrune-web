import { memo, useEffect, useRef, useState } from "react";
interface Props {
  peaks: number[];
  color?: string;
  offset?: number;
  duration?: number;
  sourceDuration?: number;
}
export const Waveform = memo(function Waveform({
  peaks,
  color = "#a7b9ac",
  offset = 0,
  duration,
  sourceDuration,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let failed = false, disconnected = false;
    let observer: ResizeObserver | undefined;
    const disconnect = () => {
      if (disconnected) return;
      disconnected = true;
      observer?.disconnect();
    };
    const draw = () => {
      if (failed) return;
      try {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, width * ratio);
      canvas.height = Math.max(1, height * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("音频波形画布暂不可用");
      ctx.scale(ratio, ratio);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      const source = sourceDuration || 1;
      const start = offset / source;
      const span = duration === undefined ? 1 : duration / source;
      for (let x = 0; x < width; x += 2) {
        const a = Math.floor((start + (x / width) * span) * peaks.length);
        const b = Math.min(
          peaks.length - 1,
          Math.ceil((start + ((x + 2) / width) * span) * peaks.length),
        );
        let peak = 0;
        for (let i = a; i <= b; i++) peak = Math.max(peak, peaks[i] || 0);
        const h = Math.max(1, peak * height * 0.88);
        ctx.fillRect(x, (height - h) / 2, 1, h);
      }
      setUnavailable(false);
      } catch {
        // A missing/lost drawing surface must not throw from a React effect or
        // resize callback. A new source/window starts a new drawing attempt.
        failed = true;
        setUnavailable(true);
        disconnect();
      }
    };
    try {
      observer = new ResizeObserver(draw);
      observer.observe(canvas);
      draw();
    } catch {
      failed = true;
      setUnavailable(true);
      disconnect();
    }
    return () => { failed = true; disconnect(); };
  }, [peaks, color, offset, duration, sourceDuration]);
  return <canvas ref={ref} className="waveform" aria-label={unavailable ? "音频波形暂不可用" : "真实音频波形"}
    title={unavailable ? "波形暂不可用，音频素材仍保留" : undefined} />;
});
