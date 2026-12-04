import type { Project } from "../domain/model";
import type { ProcessingJob } from "./processing";

export interface LibraryAsset {
  asset_id: string;
  revision_id: string;
  name: string;
  kind: "audio" | "image" | "midi" | "score" | "template";
  blob_hash: string;
  size: number;
  mime: string;
  duration_sec: number;
  sample_rate: number;
  channels: number;
  peaks: number[];
  tags: string[];
  collections: string[];
  favorite: boolean;
  archived: boolean;
  imported_at: string;
  last_used: string | null;
  bpm: number | null;
  bpm_source: string | null;
  key: string | null;
  availability: "available" | "missing" | "corrupt";
  slice: {
    parent_revision_id: string;
    start_sec: number;
    end_sec: number;
  } | null;
  sources: { path: string; type: string; license: string; at: string }[];
  source_declarations?: { id: string; asset_revision_id: string; blob_hash: string; declared_by: string;
    created_at: string; declaration: { title: string; creator: string; type: string; license_name: string;
      license_url?: string; source_url?: string; attribution: string; usage: string; modifications: string;
      authorized_for: string[] } }[];
  processing?: {
    kind: string;
    parent_revision_ids: string[];
    provenance: Record<string, unknown>;
  }[];
  references: {
    project_id: string;
    name: string;
    branch_id: string;
    revision_id: string | null;
  }[];
}
export interface LibraryResult {
  items: LibraryAsset[];
  total: number;
  generation: number;
}
export interface DesktopStatus {
  root: string;
  library_id: string;
  generation: number;
  enabled: boolean;
  imports: string[];
  exports: string[];
  branch_ids: string[];
  asset_ids?: string[];
  project_ids?: string[];
  active_requests?: number;
  processing_jobs?: ProcessingJob[];
  calls?: {
    tool: string;
    status: string;
    at: string;
    error?: { code: string; message: string };
  }[];
  operations: {
    operation_id: string;
    tool: string;
    at: string;
    status: string;
  }[];
}
export interface DesktopBridge {
  call(
    tool: string,
    params?: Record<string, unknown>,
  ): Promise<
    | { ok: true; value: unknown }
    | { ok: false; error: { code: string; message: string } }
  >;
  filePath(file: File): string;
  onChange(
    callback: (event: { type: string; project_id?: string }) => void,
  ): () => void;
  audioReply(id: string, result: unknown): void;
  onAudio(
    callback: (request: { id: string; task: string; payload: unknown }) => void,
  ): void;
}
declare global {
  interface Window {
    shengxu?: DesktopBridge;
  }
}
export interface DesktopProject {
  project: Project;
  canUndo: boolean;
  canRedo: boolean;
}
