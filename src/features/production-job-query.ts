import type { ProductionJobList, ProductionScope } from "./production-job-selection";

interface JobReader {
  libraryRequest<T>(tool: string, params?: Record<string, unknown>): Promise<T>;
}
const inFlight = new WeakMap<JobReader, Map<string, { limit: number; promise: Promise<ProductionJobList> }>>();

/** Reuse an outstanding read across refreshes/remounts; different limits wait their turn. */
export async function readProductionJobs(reader: JobReader, projectId: string, scope: ProductionScope, limit: number, fresh = false): Promise<ProductionJobList> {
  let requests = inFlight.get(reader);
  if (!requests) { requests = new Map(); inFlight.set(reader, requests); }
  const key = JSON.stringify([projectId, scope]);
  const previous = requests.get(key);
  if (fresh && previous) {
    // A submission or remount cannot use an earlier active_count snapshot.
    try { await previous.promise; } catch { /* Follow with the requested fresh read. */ }
  }
  for (;;) {
    const active = requests.get(key);
    if (active) {
      if (active.limit === limit) return active.promise;
      try { await active.promise; } catch { /* The new requested limit still deserves its own attempt. */ }
      continue;
    }
    const owned = requests;
    const promise = Promise.resolve().then(() => reader.libraryRequest<ProductionJobList>("phase4_job_list",
      { project_id: projectId, scope, limit })).finally(() => {
      if (owned.get(key)?.promise === promise) owned.delete(key);
    });
    requests.set(key, { limit, promise });
    return promise;
  }
}
