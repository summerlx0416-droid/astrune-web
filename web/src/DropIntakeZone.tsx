import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useLocale } from "../../src/i18n/react";
import {
  classifyDroppedFile,
  type DroppedIntakeKind,
} from "./local/file-choice";
import "./drop-intake.css";

export interface DropIntakeZoneProps {
  disabled?: boolean;
  compact?: boolean;
  onDropAudioOrMidi: (file: File, kind: "audio" | "midi") => void;
  onDropBackup?: (file: File) => void;
  onUnsupportedFile?: (fileName: string) => void;
  className?: string;
  children?: ReactNode;
}

/** Checks whether a drag gesture carries actual filesystem files. */
export function hasDraggedFiles(
  dataTransfer: Pick<DataTransfer, "types"> | null | undefined,
): boolean {
  if (!dataTransfer || !dataTransfer.types) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

/** Routes a dropped local file to the matching intake callback without mutating state. */
export function routeDroppedFile(
  file: File,
  handlers: Pick<
    DropIntakeZoneProps,
    "onDropAudioOrMidi" | "onDropBackup" | "onUnsupportedFile"
  >,
): DroppedIntakeKind | "unsupported" {
  const kind = classifyDroppedFile(file);
  if (kind === "audio" || kind === "midi") {
    handlers.onDropAudioOrMidi(file, kind);
    return kind;
  }
  if (kind === "backup" && handlers.onDropBackup) {
    handlers.onDropBackup(file);
    return "backup";
  }
  handlers.onUnsupportedFile?.(file.name);
  return "unsupported";
}

function CelestialCardEmblem() {
  return (
    <svg viewBox="0 0 56 56" fill="none" aria-hidden="true">
      <circle
        cx="28"
        cy="28"
        r="24"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeDasharray="2.5 4"
        opacity="0.72"
      />
      <ellipse
        cx="28"
        cy="28"
        rx="23"
        ry="10.5"
        transform="rotate(-22 28 28)"
        stroke="#9A4630"
        strokeWidth="0.85"
        opacity="0.68"
      />
      <circle cx="9" cy="35" r="1.8" fill="#9A4630" />
      <circle cx="47" cy="21" r="1.6" fill="currentColor" />
      <path
        d="M28 17.5L30.2 25.8L38.5 28L30.2 30.2L28 38.5L25.8 30.2L17.5 28L25.8 25.8L28 17.5Z"
        fill="#B88946"
        stroke="#9A4630"
        strokeWidth="0.6"
      />
    </svg>
  );
}

function CelestialOverlayRing() {
  return (
    <svg
      className="drop-orbit-ring"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <g className="drop-orbit-wheel">
        <circle
          cx="32"
          cy="32"
          r="28"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="3 4.5"
          opacity="0.82"
        />
        <circle cx="32" cy="4" r="2" fill="#F3DBAD" />
        <circle cx="60" cy="32" r="1.5" fill="#B88946" />
        <circle cx="9.5" cy="48.5" r="1.6" fill="#F3DBAD" />
      </g>
      <ellipse
        cx="32"
        cy="32"
        rx="24"
        ry="11"
        transform="rotate(-24 32 32)"
        stroke="#B88946"
        strokeWidth="0.9"
        strokeDasharray="2 3"
        opacity="0.78"
      />
      <path
        className="drop-orbit-star"
        d="M32 19L34.7 29.3L45 32L34.7 34.7L32 45L29.3 34.7L19 32L29.3 29.3L32 19Z"
        fill="#F3DBAD"
      />
    </svg>
  );
}

export function DropIntakeZone({
  disabled = false,
  compact = false,
  onDropAudioOrMidi,
  onDropBackup,
  onUnsupportedFile,
  className = "",
  children,
}: DropIntakeZoneProps) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) =>
    locale === "zh" ? zh : locale === "en" ? en : es;

  const rootRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);

  const hasChildren =
    children !== undefined && children !== null && children !== false;

  const updatePointerGlow = useCallback((clientX: number, clientY: number) => {
    const node = rootRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
    node.style.setProperty("--drop-x", `${Math.round(x)}px`);
    node.style.setProperty("--drop-y", `${Math.round(y)}px`);
  }, []);

  const resetDrag = useCallback(() => {
    dragDepthRef.current = 0;
    setDragActive(false);
  }, []);

  useEffect(() => {
    if (disabled) {
      resetDrag();
    }
  }, [disabled, resetDrag]);

  useEffect(() => {
    if (!dragActive || typeof window === "undefined") return;
    const clear = () => resetDrag();
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
      window.removeEventListener("blur", clear);
    };
  }, [dragActive, resetDrag]);

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    updatePointerGlow(event.clientX, event.clientY);
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) {
      event.dataTransfer.dropEffect = "none";
      return;
    }
    event.dataTransfer.dropEffect = "copy";
    updatePointerGlow(event.clientX, event.clientY);
    if (dragDepthRef.current === 0) {
      dragDepthRef.current = 1;
    }
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (dragDepthRef.current === 0 && !hasDraggedFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (
      typeof Node !== "undefined" &&
      nextTarget instanceof Node &&
      rootRef.current
    ) {
      if (rootRef.current.contains(nextTarget)) {
        dragDepthRef.current = Math.max(1, dragDepthRef.current - 1);
        return;
      }
      resetDrag();
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const carriesFiles = hasDraggedFiles(event.dataTransfer);
    resetDrag();
    if (!carriesFiles && !event.dataTransfer?.files?.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    routeDroppedFile(file, {
      onDropAudioOrMidi,
      onDropBackup,
      onUnsupportedFile,
    });
  };

  const handleCardMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (disabled || hasChildren) return;
    updatePointerGlow(event.clientX, event.clientY);
  };

  const supportsBackup = Boolean(onDropBackup);
  const rootClassName = ["drop-intake-zone", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={rootRef}
      className={rootClassName}
      data-drag-active={dragActive ? "true" : "false"}
      data-disabled={disabled ? "true" : "false"}
      data-compact={compact ? "true" : "false"}
      data-has-children={hasChildren ? "true" : "false"}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onMouseMove={!hasChildren ? handleCardMouseMove : undefined}
    >
      {hasChildren ? (
        children
      ) : (
        <div className="drop-intake-card">
          <span className="drop-corner drop-corner-tl" aria-hidden="true" />
          <span className="drop-corner drop-corner-tr" aria-hidden="true" />
          <span className="drop-corner drop-corner-bl" aria-hidden="true" />
          <span className="drop-corner drop-corner-br" aria-hidden="true" />
          <div className="drop-card-emblem">
            <CelestialCardEmblem />
          </div>
          <div className="drop-card-copy">
            <span className="drop-card-eyebrow">
              {say("星轨磁吸导入", "LOCAL DROP INTAKE", "ENTRADA LOCAL")}
            </span>
            <p className="drop-card-title">
              {supportsBackup
                ? say(
                    "将音频、MIDI 或工程备份包拖入此处",
                    "Drop an audio file, MIDI, or project backup archive here",
                    "Arrastra aquí un archivo de audio, MIDI o copia de respaldo",
                  )
                : say(
                    "将本机音频或 MIDI 文件拖入此处",
                    "Drop a local audio or MIDI file here",
                    "Arrastra aquí un archivo local de audio o MIDI",
                  )}
            </p>
            <p className="drop-card-hint">
              {supportsBackup
                ? say(
                    "仅在此浏览器本机读取 · 支持 MP3、WAV、FLAC、M4A、AAC、OGG、Opus、WebM、MIDI 与 ZIP 备份",
                    "Processed locally in this browser · MP3, WAV, FLAC, M4A, AAC, OGG, Opus, WebM, MIDI & ZIP",
                    "Lectura local en este navegador · MP3, WAV, FLAC, M4A, AAC, OGG, Opus, WebM, MIDI y ZIP",
                  )
                : say(
                    "仅在此浏览器本机读取 · 支持 MP3、WAV、FLAC、M4A、AAC、OGG、Opus、WebM 与 MIDI",
                    "Processed locally in this browser · MP3, WAV, FLAC, M4A, AAC, OGG, Opus, WebM & MIDI",
                    "Lectura local en este navegador · MP3, WAV, FLAC, M4A, AAC, OGG, Opus, WebM y MIDI",
                  )}
            </p>
          </div>
        </div>
      )}

      <div className="drop-intake-overlay" aria-hidden={!dragActive}>
        <span className="drop-corner drop-corner-tl" aria-hidden="true" />
        <span className="drop-corner drop-corner-tr" aria-hidden="true" />
        <span className="drop-corner drop-corner-bl" aria-hidden="true" />
        <span className="drop-corner drop-corner-br" aria-hidden="true" />
        <div className="drop-overlay-panel">
          <CelestialOverlayRing />
          <div>
            <p className="drop-overlay-title">
              {say(
                "松开即可在本机读取音频、MIDI 或工程备份包",
                "Release to read audio, MIDI, or project backup locally",
                "Suelta para leer audio, MIDI o respaldo del proyecto en local",
              )}
            </p>
            <p className="drop-overlay-subtitle">
              {supportsBackup
                ? say(
                    "全程在本机浏览器解析，不上传外部服务器",
                    "Parsed locally in your browser without server upload",
                    "Procesado localmente en tu navegador sin subir al servidor",
                  )
                : say(
                    "当前窗口接收音频与 MIDI 素材 · 全程本机解析",
                    "This dialog accepts audio & MIDI files · Local only",
                    "Esta ventana acepta audio y MIDI · Solo local",
                  )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
