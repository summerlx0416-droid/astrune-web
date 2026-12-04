import type { Category, Project, Revision, Template } from "./model";

export const TASK_TARGETS: ReadonlyArray<{ id: Category; name: string }> = [
  { id: "remix", name: "热歌二创" },
  { id: "transcribe", name: "转录与校订" },
  { id: "game", name: "游戏演奏" },
  { id: "piano", name: "钢琴编配" },
  { id: "guzheng", name: "古筝简谱" },
];
export type TaskIntakeSource =
  | { kind: "library"; revisionId: string; origin: "local" | "library" }
  | { kind: "projectRevision"; projectId: string; revisionId: string; expectedGeneration: number };
export interface TaskIntakeIntent {
  name: string;
  target: Category;
  template: Template;
  source: TaskIntakeSource;
  libraryId: string;
  operationId: string;
}
export interface TaskIntakeReady {
  status: "ready";
  projectId: string;
  branchId: string;
  target: Category;
  workspace: "arrange" | "notes";
  phase: "audio-ready" | "transcription-required" | "notes-ready";
}
export function taskAssetIssue(target: Category, asset: { kind: string; availability: string }): string {
  if (asset.availability !== "available") return "来源文件缺失或损坏，请先修复来源";
  if (asset.kind === "audio") return "";
  if (asset.kind === "midi" && target !== "remix") return "";
  return target === "remix" ? "热歌二创需要真实音频来源" : "请选择音频或 MIDI 原文件";
}
export function taskRevisionIssue(target: Category, project: Project, revision: Revision): string {
  const c = revision.composition;
  const audio = c.tracks.some(t => t.clips.some(clip => project.assets[clip.assetId]?.kind === "audio"));
  if (c.noteArrangement && c.noteArrangement.request.kind !== target)
    return "请从原曲校订版本开始，已有适配结果不能改称另一种编配";
  if (target === "remix") return audio ? "" : "这个固定版本没有音频片段";
  if (c.noteDocument?.stage === "raw")
    return revision.midiImport || revision.transcriptionImport ? "" : "原始音符缺少固定来源记录";
  if (c.noteDocument?.stage === "corrected" || c.noteDocument?.stage === "arranged" || revision.kind === "transcription" || audio) return "";
  return "这个固定版本没有可复用音符或音频片段";
}
