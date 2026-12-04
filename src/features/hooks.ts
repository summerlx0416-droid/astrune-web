import { useEffect, useState } from "react";
import type { WorkbenchController } from "./controller";
export function useAudioClock(controller: WorkbenchController) {
  const [clock, setClock] = useState({ position: 0, playing: false });
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const position = controller.engine.position;
      const playing = controller.engine.playing;
      if (Math.abs(position - last) > 0.008 || !playing) {
        setClock((prev) =>
          prev.position === position && prev.playing === playing
            ? prev
            : { position, playing },
        );
        last = position;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [controller]);
  return clock;
}
export function useBlobUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(blob);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return url;
}
export const formatTime = (s: number) =>
  `${Math.floor(s / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(s % 60)
    .toString()
    .padStart(2, "0")}.${Math.floor((s % 1) * 100)
    .toString()
    .padStart(2, "0")}`;
