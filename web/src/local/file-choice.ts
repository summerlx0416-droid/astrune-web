/** Input is tied to this gesture and never posted to an upload endpoint. */
export function chooseLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.hidden = true;
    let finished = false;
    const finish = (value: File | null) => {
      if (finished) return;
      finished = true;
      input.remove();
      resolve(value);
    };
    input.onchange = () => finish(input.files?.[0] ?? null);
    input.addEventListener("cancel", () => finish(null), { once: true });
    document.body.append(input);
    input.click();
  });
}
export async function audioMetadata(file: File): Promise<number> {
  const audio = document.createElement("audio"),
    url = URL.createObjectURL(file);
  audio.preload = "metadata";
  try {
    return await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        audio.removeAttribute("src");
        audio.load();
        reject(new Error("本机读取音频信息超时，请换用较短片段。"));
      }, 12000);
      audio.onloadedmetadata = () => {
        clearTimeout(timer);
        Number.isFinite(audio.duration) &&
        audio.duration > 0 &&
        audio.duration <= 300
          ? resolve(audio.duration)
          : reject(new Error("音频时长无效或超过300秒。"));
      };
      audio.onerror = () => {
        clearTimeout(timer);
        reject(new Error("当前浏览器无法读取这份音频，请换用MP3或PCM WAV。"));
      };
      audio.src = url;
    });
  } finally {
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
  }
}

export type DroppedIntakeKind = "audio" | "midi" | "backup";

const MIDI_EXTENSIONS = new Set(["mid", "midi"]);
const MIDI_MIMES = new Set(["audio/midi", "audio/x-midi", "audio/mid"]);
const BACKUP_EXTENSIONS = new Set(["zip"]);
const BACKUP_MIMES = new Set([
  "application/zip",
  "application/x-zip-compressed",
]);
const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "flac",
  "webm",
  "opus",
]);

function fileExtension(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 && dot < trimmed.length - 1 ? trimmed.slice(dot + 1) : "";
}

function normalizedMime(type: string): string {
  return type.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function classifyDroppedFile(file: File): DroppedIntakeKind | null {
  const ext = fileExtension(file.name ?? "");
  const mime = normalizedMime(file.type ?? "");
  if (MIDI_EXTENSIONS.has(ext) || MIDI_MIMES.has(mime)) return "midi";
  if (BACKUP_EXTENSIONS.has(ext) || BACKUP_MIMES.has(mime)) return "backup";
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith("audio/")) return "audio";
  return null;
}
