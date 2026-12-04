export type ProductionScope = "video" | "remix";
export interface ProductionJobSummary {
  sequence: number | null;
  order_source: "operation_request" | "legacy_unknown";
  job_id: string;
  project_id: string;
  revision_id?: string;
  kind: string;
  status: string;
  progress?: number | null;
  stage?: string;
  error?: { code?: string; message?: string };
}
export interface ProductionJobList {
  project_id: string;
  scope: ProductionScope;
  limit: number;
  has_more: boolean;
  active_count: number;
  items: ProductionJobSummary[];
}
export interface JobSelection {
  mode: "latest" | "history";
  epoch: number;
  job_id?: string;
  sequence?: number | null;
  awaiting_id?: string;
  after_sequence?: number;
}
export const initialJobSelection: JobSelection = { mode: "latest", epoch: 0 };
export const terminalProductionStatuses = new Set(["completed", "succeeded", "failed", "cancelled", "interrupted"]);
export function belongsToProductionScope(kind: unknown, scope: ProductionScope) {
  return (scope === "video" ? ["video_render", "production_export"] : ["remix_preview", "remix_apply"]).includes(String(kind));
}
export function sameJobSelection(a: JobSelection, b: JobSelection) {
  return a.mode === b.mode && a.epoch === b.epoch && a.job_id === b.job_id &&
    a.sequence === b.sequence && a.awaiting_id === b.awaiting_id && a.after_sequence === b.after_sequence;
}
export function validateProductionJobList(value: ProductionJobList, projectId: string, scope: ProductionScope) {
  if (!value || value.project_id !== projectId || value.scope !== scope ||
      !Number.isInteger(value.limit) || value.limit < 1 || value.limit > 50 ||
      !Number.isSafeInteger(value.active_count) || value.active_count < 0 ||
      typeof value.has_more !== "boolean" || !Array.isArray(value.items) || value.items.length > value.limit)
    throw new Error("任务列表身份或范围无效");
  const ids = new Set<string>();
  let previous = Infinity;
  for (const item of value.items) {
    if (!item || typeof item.job_id !== "string" || !item.job_id || ids.has(item.job_id) ||
        item.project_id !== projectId || !belongsToProductionScope(item.kind, scope) ||
        typeof item.status !== "string" || !item.status ||
        (item.sequence !== null && (!Number.isSafeInteger(item.sequence) || item.sequence <= 0)) ||
        item.order_source !== (item.sequence === null ? "legacy_unknown" : "operation_request"))
      throw new Error("任务列表含错误工程、类型或序号");
    const sequence = item.sequence ?? 0;
    if (sequence > previous) throw new Error("任务列表顺序无效");
    previous = sequence;
    ids.add(item.job_id);
  }
  if (value.active_count < value.items.filter(item => !terminalProductionStatuses.has(item.status)).length)
    throw new Error("任务列表活动数量不一致");
  return value;
}
/** Missing legacy receipts never become invented creation order. */
export function followLatestJob(selection: JobSelection, items: ProductionJobSummary[]): JobSelection {
  if (selection.mode === "history") return selection;
  const awaited = selection.awaiting_id && items.find(item => item.job_id === selection.awaiting_id);
  if (selection.awaiting_id && !awaited) return selection;
  const current = awaited ? { ...selection, sequence: awaited.sequence, awaiting_id: undefined } : selection;
  const latest = items.find(item => item.sequence !== null);
  if (!latest || latest.sequence! <= (current.after_sequence ?? 0)) return current;
  if (current.sequence != null && latest.sequence! < current.sequence) return current;
  if (latest.job_id === current.job_id) return { ...current, sequence: latest.sequence };
  if (current.sequence != null && latest.sequence === current.sequence) return current;
  return { mode: "latest", epoch: current.epoch + 1, job_id: latest.job_id, sequence: latest.sequence };
}
export function selectHistoricalJob(selection: JobSelection, jobId: string, sequence?: number | null): JobSelection {
  return { mode: "history", epoch: selection.epoch + 1, job_id: jobId, sequence };
}
export function selectSubmittedJob(selection: JobSelection, jobId: string): JobSelection {
  return { mode: "latest", epoch: selection.epoch + 1, job_id: jobId, awaiting_id: jobId };
}
export function resumeLatestJobs(selection: JobSelection, items: ProductionJobSummary[]): JobSelection {
  const fresh: JobSelection = { mode: "latest", epoch: selection.epoch + 1 };
  return followLatestJob(fresh, items);
}
export function clearJobsForNewPlan(selection: JobSelection, latestSequence: number): JobSelection {
  return { mode: "latest", epoch: selection.epoch + 1,
    after_sequence: Math.max(latestSequence, selection.sequence ?? 0, selection.after_sequence ?? 0) };
}
export function acceptsProductionDetail(selection: JobSelection, epoch: number,
  job: { job_id: string; project_id?: string; kind?: string; status: string },
  projectId: string, scope: ProductionScope, previous?: { job_id: string; status: string }) {
  return selection.epoch === epoch && selection.job_id === job.job_id && job.project_id === projectId &&
    belongsToProductionScope(job.kind, scope) && !(previous?.job_id === job.job_id &&
      terminalProductionStatuses.has(previous.status) && !terminalProductionStatuses.has(job.status));
}
