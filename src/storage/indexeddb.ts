import type { ProjectStore } from "./ports";
import type { Project } from "../domain/model";
import { WorkbenchError } from "../domain/errors";
export class IndexedDbStore implements ProjectStore {
  private database?: Promise<IDBDatabase>;
  private open() {
    return (this.database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("shengxu-workbench", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("projects", { keyPath: "id" });
        request.result.createObjectStore("blobs");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(
          new WorkbenchError(
            "storage_failed",
            "无法打开本地数据库",
            request.error?.message,
          ),
        );
      request.onblocked = () =>
        reject(
          new WorkbenchError(
            "storage_failed",
            "数据库被其他窗口占用，请关闭旧窗口",
          ),
        );
    }));
  }
  async save(
    project: Project,
    blobs: Map<string, Blob>,
    expectedStoredVersion: number | null,
  ) {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["projects", "blobs"], "readwrite");
      let reason: WorkbenchError | null = null;
      const records = tx.objectStore("projects");
      const check = records.get(project.id);
      check.onsuccess = () => {
        const existing = check.result as Project | undefined;
        if ((existing?.version ?? null) !== expectedStoredVersion) {
          reason = new WorkbenchError(
            "conflict",
            "另一个窗口已保存此工程。请导出工程包保留当前修改，再重新打开工程。",
          );
          tx.abort();
          return;
        }
        for (const id of Object.keys(project.assets)) {
          const blob = blobs.get(id);
          if (!blob) {
            reason = new WorkbenchError(
              "storage_failed",
              `缺少素材 ${project.assets[id].name}，无法完整保存`,
            );
            tx.abort();
            return;
          }
          tx.objectStore("blobs").put(blob, `${project.id}/${id}`);
        }
        records.put(project);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(
          reason ??
            new WorkbenchError(
              "storage_failed",
              "本地保存失败，可能是空间不足。请导出工程包备份。",
              tx.error?.message,
            ),
        );
    });
  }
  async load(projectId: string) {
    const db = await this.open();
    return new Promise<{ project: Project; blobs: Map<string, Blob> } | null>(
      (resolve, reject) => {
        const tx = db.transaction(["projects", "blobs"], "readonly");
        const req = tx.objectStore("projects").get(projectId);
        const blobs = new Map<string, Blob>();
        let project: Project | undefined;
        req.onsuccess = () => {
          project = req.result as Project | undefined;
          if (project)
            for (const id of Object.keys(project.assets)) {
              const read = tx.objectStore("blobs").get(`${projectId}/${id}`);
              read.onsuccess = () => {
                if (read.result) blobs.set(id, read.result);
              };
            }
        };
        tx.oncomplete = () => {
          if (
            project &&
            Object.keys(project.assets).some((id) => !blobs.has(id))
          )
            reject(
              new WorkbenchError(
                "storage_failed",
                "工程素材缺失，请从完整工程包恢复",
              ),
            );
          else resolve(project ? { project, blobs } : null);
        };
        tx.onabort = tx.onerror = () =>
          reject(
            new WorkbenchError(
              "storage_failed",
              "工程读取失败",
              tx.error?.message,
            ),
          );
      },
    );
  }
  async list() {
    const db = await this.open();
    return new Promise<{ id: string; name: string; version: number }[]>(
      (resolve, reject) => {
        const req = db
          .transaction("projects", "readonly")
          .objectStore("projects")
          .getAll();
        req.onsuccess = () =>
          resolve(
            (req.result as Project[]).map((p) => ({
              id: p.id,
              name: p.name,
              version: p.version,
            })),
          );
        req.onerror = () =>
          reject(new WorkbenchError("storage_failed", "工程列表读取失败"));
      },
    );
  }
}
