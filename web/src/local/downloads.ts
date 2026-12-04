import { sha256 } from "../../../src/storage/package";

export interface LocalDownload {
  id: string;
  projectId: string;
  label: string;
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}
export function safeDownloadName(value: string): string {
  return (
    value
      .replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, "_")
      .slice(0, 190)
      .trim() || "astrune-export"
  );
}
/** Session-only object URLs. Project persistence remains in the existing IDB
 * transaction store; exported media is never sent to a service. */
export class LocalDownloads {
  private state: readonly LocalDownload[] = [];
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;
  async add(
    projectId: string,
    name: string,
    blob: Blob,
    label: string,
  ): Promise<LocalDownload> {
    if (
      !(blob instanceof Blob) ||
      blob.size <= 0 ||
      blob.size > 256 * 1024 * 1024
    )
      throw new Error("生成文件为空或超过本机导出上限。");
    const digest = await sha256(blob),
      item = {
        id: crypto.randomUUID(),
        projectId,
        label,
        name: safeDownloadName(name),
        url: URL.createObjectURL(blob),
        bytes: blob.size,
        sha256: digest,
      };
    const next = [...this.state, item];
    let total = next.reduce((sum, file) => sum + file.bytes, 0);
    while (next.length > 32 || total > 256 * 1024 * 1024) {
      const old = next.shift()!;
      total -= old.bytes;
      URL.revokeObjectURL(old.url);
    }
    this.state = next;
    for (const listener of this.listeners) listener();
    return item;
  }
  download(item: LocalDownload) {
    const anchor = document.createElement("a");
    anchor.href = item.url;
    anchor.download = item.name;
    anchor.click();
  }
  dispose() {
    for (const file of this.state) URL.revokeObjectURL(file.url);
    this.state = [];
    this.listeners.clear();
  }
}
