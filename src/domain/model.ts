import type { AnyRemixPlan as RemixPlan } from "../remix/any-schema";
import type { LimitedEffect } from "../audio/limited-dsp";
import type { VideoConfig, ReferenceCard } from "../video/config";
import type { NoteDocument } from "../score/types";
import type { MidiImportRecord } from "../score/midi-source";
import type { TranscriptionRecord } from "../score/transcription";
import type { AnyNoteReferenceRetention } from "../score/reference-retention";
export type Category = "remix" | "transcribe" | "game" | "guzheng" | "piano";
export type Template = "meme" | "emotion" | "light" | "brazilian_funk";
export type Source = "user" | "template" | "agent";
export interface Asset {
  id: string;
  name: string;
  kind: "audio" | "image" | "midi" | "score";
  mime: string;
  size: number;
  durationSec: number;
  sampleRate: number;
  channels: number;
  hash: string;
  peaks: number[];
  provenance: string;
}
export interface Clip {
  id: string;
  assetId: string;
  name: string;
  startSec: number;
  sourceOffsetSec: number;
  durationSec: number;
  gain?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  // Splits retain the parent clip's envelope so a new boundary does not add a dip.
  fadeEnvelope?: FadeEnvelope;
  audioEffects?: LimitedEffect[];
}
export interface FadeEnvelope {
  offsetSec: number;
  durationSec: number;
  fadeInSec: number;
  fadeOutSec: number;
}
export const clipFades = (clip: Clip) => ({
  fadeInSec: clip.fadeInSec ?? Math.min(0.005, clip.durationSec / 2),
  fadeOutSec: clip.fadeOutSec ?? Math.min(0.005, clip.durationSec / 2),
});
export const clipFadeEnvelope = (clip: Clip): FadeEnvelope =>
  clip.fadeEnvelope ?? {
    offsetSec: 0,
    durationSec: clip.durationSec,
    ...clipFades(clip),
  };
export interface Track {
  id: string;
  name: string;
  gain: number;
  mute: boolean;
  solo: boolean;
  color: string;
  clips: Clip[];
}
export interface Marker {
  id: string;
  timeSec: number;
  label: string;
}
export interface Brief {
  targetSec: number;
  keep: string;
  allowed: string;
  forbidden: string;
  structure: string;
}
export interface Subtitle {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}
export type Video = VideoConfig;
export type Reference = ReferenceCard;
export interface Composition {
  noteArrangement?: import('../score/arrangement-types').NoteArrangementRecord;
  pianoSimplifications?: import('../score/piano-simplification-types').PianoSimplificationRecord[];
  noteDocument?: NoteDocument;
  masterGain?: number;
  remixPlan?: RemixPlan;
  category: Category;
  template: Template;
  tracks: Track[];
  markers: Marker[];
  brief: Brief;
  video: Video;
  references: Reference[];
  config: {
    game: string;
    tuning: string;
    difficulty: string;
    pianoMode: string;
    bpm: number | null;
  };
}
export interface Revision {
  id: string;
  name: string;
  createdAt: string;
  branchId: string;
  parentRevisionId: string | null;
  kind: "snapshot" | "restored" | "transcription";
  composition: Composition;
  midiImport?: MidiImportRecord;
  transcriptionImport?: TranscriptionRecord;
  transcription?: {
    sourceAudioAssetId: string;
    notes: {
      pitch: number;
      startSec: number;
      durationSec: number;
      velocity: number;
    }[];
    origin: string;
  };
}
export interface Branch {
  id: string;
  name: string;
  parentRevisionId: string | null;
  sourceTranscriptionId: string | null;
  status: "working" | "configuration";
  working: Composition;
}
export interface Change {
  commandId: string;
  command: string;
  source: Source;
  branchId: string;
  version: number;
  at: string;
  detail: string;
}
export interface Receipt {
  commandId: string;
  fingerprint: string;
  value: unknown;
  version: number;
}
export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  version: number;
  activeBranchId: string;
  assets: Record<string, Asset>;
  branches: Branch[];
  revisions: Revision[];
  changes: Change[];
  receipts: Receipt[];
  /** Explicitly retained reference WAV/manifest pairs; never an automatic export side effect. */
  noteReferenceRetentions?: AnyNoteReferenceRetention[];
}
export const uid = () => crypto.randomUUID();
export const clone = <T>(value: T): T => structuredClone(value);
export const working = (project: Project): Composition =>
  project.branches.find((b) => b.id === project.activeBranchId)!.working;
export const activeBranch = (project: Project): Branch =>
  project.branches.find((b) => b.id === project.activeBranchId)!;
export const timelineEnd = (composition: Composition): number =>
  Math.max(
    0,
    ...composition.tracks.flatMap((t) =>
      t.clips.map((c) => c.startSec + c.durationSec),
    ),
  );
export const audibleTracks = (composition: Composition): Track[] => {
  const hasSolo = composition.tracks.some((t) => t.solo);
  return composition.tracks.filter((t) => !t.mute && (!hasSolo || t.solo));
};
export const LIMITS = {
  fileBytes: 180 * 1024 * 1024,
  audioSec: 600,
  decodedBytes: 384 * 1024 * 1024,
  packageBytes: 384 * 1024 * 1024,
  files: 128,
  projectSec: 600,
};
export const TEMPLATES: Record<
  Template,
  { name: string; tracks: string[]; markers: [number, string][]; brief: Brief }
> = {
  meme: {
    name: "梗音重编",
    tracks: ["原曲 / 主体", "梗音 / 切片", "节奏 / 鼓组", "氛围 / 点缀"],
    markers: [
      [0, "引子"],
      [4, "记忆点"],
      [12, "反差"],
      [20, "收尾"],
    ],
    brief: {
      targetSec: 24,
      keep: "保留辨识度最高的旋律或句子",
      allowed: "切片、重排、叠加本地梗音",
      forbidden: "覆盖原素材；改变未授权人声",
      structure: "短引子 → 记忆点 → 反差 → 收尾",
    },
  },
  emotion: {
    name: "情绪混音",
    tracks: ["原曲 / 主体", "和声 / 铺底", "节奏 / 鼓组", "氛围 / 转场"],
    markers: [
      [0, "铺垫"],
      [8, "推进"],
      [16, "释放"],
    ],
    brief: {
      targetSec: 24,
      keep: "保留主旋律和情绪走向",
      allowed: "调整层次、音量、片段位置",
      forbidden: "覆盖原音频",
      structure: "铺垫 → 推进 → 释放",
    },
  },
  light: {
    name: "熟歌轻量重编",
    tracks: ["原曲 / 主体", "旋律 / 补充", "节奏 / 点缀", "过渡 / 尾音"],
    markers: [
      [0, "开场"],
      [6, "主题"],
      [18, "结尾"],
    ],
    brief: {
      targetSec: 24,
      keep: "保留熟悉的主题",
      allowed: "轻量重排与剪辑",
      forbidden: "破坏主题辨识度；覆盖原素材",
      structure: "开场 → 主题 → 结尾",
    },
  },
  brazilian_funk: {
    name: "巴西Funk重编", tracks: ["人声与钩子", "原歌其他声部", "Funk打击", "节奏贝斯"],
    markers: [[0, "原歌辨识段"], [6, "Funk律动"]],
    brief: { targetSec: 24, keep: "保留原歌辨识度和保护人声", allowed: "有限打击、贝斯与获准短人声切片",
      forbidden: "改动保护人声的映射、速度或音高", structure: "辨识段 → 律动与钩子 → 收尾" },
  },
};
export function createComposition(template: Template): Composition {
  const def = TEMPLATES[template];
  return {
    category: "remix",
    template,
    tracks: def.tracks.map((name, i) => ({
      id: uid(),
      name,
      gain: 0.8,
      mute: false,
      solo: false,
      color: ["sage", "sand", "slate", "rose"][i],
      clips: [],
    })),
    markers: def.markers.map(([timeSec, label]) => ({
      id: uid(),
      timeSec,
      label,
    })),
    brief: clone(def.brief),
    video: { title: "我的音乐片段", template: "project", subtitles: [] },
    references: [],
    config: {
      game: "原神",
      tuning: "D 调 / 1 2 3 5 6",
      difficulty: "入门",
      pianoMode: "旋律简易版",
      bpm: null,
    },
  };
}
