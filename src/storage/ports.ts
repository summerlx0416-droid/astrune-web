import type { Project } from "../domain/model";
export interface ProjectStore {
  save(
    project: Project,
    blobs: Map<string, Blob>,
    expectedStoredVersion: number | null,
  ): Promise<void>;
  load(
    projectId: string,
  ): Promise<{ project: Project; blobs: Map<string, Blob> } | null>;
  list(): Promise<{ id: string; name: string; version: number }[]>;
}
