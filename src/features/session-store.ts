export interface SessionStore<T extends object> {
  read: () => T;
  update: (change: Partial<T> | ((current: T) => Partial<T> | null)) => void;
  subscribe: (listener: () => void) => () => void;
}
export interface SessionRegistry<T extends object> {
  for: (owner: object, key: string, initial: () => T) => SessionStore<T>;
}

const terminalJobs = new Set(["completed", "succeeded", "failed", "cancelled", "interrupted"]);
/** A late response cannot replace another task or move a finished task backwards. */
export function acceptsJobUpdate(previous: { job_id: string; status: string }, incoming: { job_id: string; status: string }) {
  return previous.job_id === incoming.job_id &&
    !(terminalJobs.has(previous.status) && !terminalJobs.has(incoming.status));
}
export function acceptsJobRetry(previous: { job_id: string; status: string }, incoming: { job_id: string }, replacesJobId: string) {
  return previous.job_id === replacesJobId && incoming.job_id !== replacesJobId &&
    ["failed", "cancelled", "interrupted"].includes(previous.status);
}

/** Async completions may outlive the component that started them. Read and merge
 * the current shared value, then notify whichever component now owns the view. */
export function createSessionRegistry<T extends object>(): SessionRegistry<T> {
  const owners = new WeakMap<object, Map<string, SessionStore<T>>>();
  return { for(owner, key, initial) {
    let records = owners.get(owner);
    if (!records) { records = new Map(); owners.set(owner, records); }
    const existing = records.get(key);
    if (existing) return existing;
    let value = initial();
    const listeners = new Set<() => void>();
    const store: SessionStore<T> = {
      read: () => value,
      update: change => {
        const patch = typeof change === "function" ? change(value) : change;
        if (patch === null) return;
        value = { ...value, ...patch };
        for (const listener of listeners) listener();
      },
      subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    records.set(key, store);
    return store;
  } };
}
