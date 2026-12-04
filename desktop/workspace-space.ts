import path from "node:path";
import { realpath, stat, statfs } from "node:fs/promises";

/** Internal arithmetic input. Public report byte fields use decimal strings. */
export interface SpaceDemand {
  path: string;
  bytes: bigint;
  label: string;
}

export interface SpaceObservation {
  requested_path: string;
  canonical_path: string | null;
  device_id: string | null;
  available_bytes: string | null;
  observed_at: string;
  error?: string;
}

export type SpaceObserver = (target: string) => Promise<SpaceObservation>;
export type SpaceBudgetErrorCode =
  | "SPACE_UNKNOWN"
  | "TASK_SPACE_LIMIT"
  | "DISK_SPACE_INSUFFICIENT";

export interface SpaceDemandReport {
  path: string;
  label: string;
  required_bytes: string;
  observation: SpaceObservation | null;
}

export interface SpaceVolumeReport {
  device_id: string;
  canonical_paths: string[];
  required_bytes: string;
  held_bytes: string;
  safety_bytes: string;
  minimum_available_bytes: string;
  required_with_held_and_safety_bytes: string;
  sufficient: boolean;
}

export interface SpaceBudgetReport {
  observed_at: string;
  policy: "OBSERVATION_NOT_WRITE_GUARANTEE";
  owner_id: string | null;
  total_required_bytes: string;
  task_limit_bytes: string;
  safety_bytes: string;
  demands: SpaceDemandReport[];
  volumes: SpaceVolumeReport[];
  outcome: "ok" | SpaceBudgetErrorCode;
}

export class SpaceBudgetError extends Error {
  readonly name = "SpaceBudgetError";
  constructor(
    readonly code: SpaceBudgetErrorCode,
    readonly report: SpaceBudgetReport,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validDecimal(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value);
}

/** Reads only: never creates a directory or probes write access by writing. */
export async function observeSpacePath(target: string): Promise<SpaceObservation> {
  const observation: SpaceObservation = {
    requested_path: target,
    canonical_path: null,
    device_id: null,
    available_bytes: null,
    observed_at: new Date().toISOString(),
  };
  try {
    if (typeof target !== "string" || !target.trim()) {
      throw new TypeError("Space path must be a non-empty string");
    }
    let candidate = path.resolve(target);
    for (;;) {
      try {
        const info = await stat(candidate, { bigint: true });
        if (!info.isDirectory()) throw new Error("Space target is not a directory");
        // Resolve junctions/symlinks before identifying the actual device.
        const canonical = await realpath(candidate);
        const canonicalInfo = await stat(canonical, { bigint: true });
        if (!canonicalInfo.isDirectory()) throw new Error("Canonical target is not a directory");
        observation.canonical_path = canonical;
        if (typeof canonicalInfo.dev !== "bigint" || canonicalInfo.dev < 0n) {
          throw new Error("Device identity is unavailable");
        }
        observation.device_id = canonicalInfo.dev.toString();
        const volume = await statfs(canonical, { bigint: true });
        if (typeof volume.bavail !== "bigint" || typeof volume.bsize !== "bigint" ||
            volume.bavail < 0n || volume.bsize <= 0n) {
          throw new Error("Available capacity is unavailable");
        }
        observation.available_bytes = (volume.bavail * volume.bsize).toString();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        const parent = path.dirname(candidate);
        if (parent === candidate) throw error;
        candidate = parent;
      }
    }
  } catch (error) {
    observation.error = messageOf(error);
  }
  observation.observed_at = new Date().toISOString();
  return observation;
}

interface Reservation {
  byDevice: Map<string, bigint>;
}

interface Evaluated {
  report: SpaceBudgetReport;
  byDevice: Map<string, bigint>;
}

export interface SpaceBudgetOptions {
  observer?: SpaceObserver;
  /** Applied once per involved device, not once per path or reservation. */
  safetyBytes?: bigint;
}

/** Process-local accounting. A reservation is not an OS disk-space reservation. */
export class SpaceBudget {
  private readonly observer: SpaceObserver;
  private readonly safetyBytes: bigint;
  private readonly reservations = new Map<string, Reservation>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: SpaceBudgetOptions = {}) {
    this.observer = options.observer ?? observeSpacePath;
    this.safetyBytes = options.safetyBytes ?? 256n * 1024n * 1024n;
    this.assertBytes(this.safetyBytes, "safetyBytes");
  }

  /** Caller must finish operation replay and verified cache-hit handling first. */
  check(demands: readonly SpaceDemand[], limit: bigint): Promise<SpaceBudgetReport> {
    const snapshot = this.snapshot(demands, limit);
    return this.exclusive(async () => (await this.evaluate(snapshot, limit, null)).report);
  }

  /** Same-instance reservations are serialized through observation and commit. */
  reserve(ownerId: string, demands: readonly SpaceDemand[], limit: bigint): Promise<SpaceBudgetReport> {
    if (typeof ownerId !== "string" || !ownerId.trim()) {
      throw new TypeError("Reservation owner ID must be a non-empty string");
    }
    const snapshot = this.snapshot(demands, limit);
    return this.exclusive(async () => {
      if (this.reservations.has(ownerId)) {
        throw new Error("Reservation owner already exists; release it before reserving again");
      }
      const evaluated = await this.evaluate(snapshot, limit, ownerId);
      this.reservations.set(ownerId, { byDevice: evaluated.byDevice });
      return evaluated.report;
    });
  }

  /** Call after reserve settles, in the owner's finally block. Safe to repeat. */
  release(ownerId: string): void {
    this.reservations.delete(ownerId);
  }

  private assertBytes(value: bigint, label: string): void {
    if (typeof value !== "bigint" || value < 0n) {
      throw new TypeError(label + " must be a non-negative bigint");
    }
  }

  private snapshot(demands: readonly SpaceDemand[], limit: bigint): SpaceDemand[] {
    this.assertBytes(limit, "limit");
    return demands.map(demand => {
      this.assertBytes(demand.bytes, "demand.bytes");
      if (typeof demand.path !== "string" || !demand.path.trim() || typeof demand.label !== "string") {
        throw new TypeError("Demand path must be non-empty and label must be a string");
      }
      return { path: demand.path, bytes: demand.bytes, label: demand.label };
    });
  }

  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  private async evaluate(demands: readonly SpaceDemand[], limit: bigint, ownerId: string | null): Promise<Evaluated> {
    const total = demands.reduce((sum, demand) => sum + demand.bytes, 0n);
    const report: SpaceBudgetReport = {
      observed_at: new Date().toISOString(),
      policy: "OBSERVATION_NOT_WRITE_GUARANTEE",
      owner_id: ownerId,
      total_required_bytes: total.toString(),
      task_limit_bytes: limit.toString(),
      safety_bytes: this.safetyBytes.toString(),
      demands: demands.map(demand => ({
        path: demand.path, label: demand.label,
        required_bytes: demand.bytes.toString(), observation: null,
      })),
      volumes: [],
      outcome: "ok",
    };
    const fail = (code: SpaceBudgetErrorCode, message: string): never => {
      report.outcome = code;
      report.observed_at = new Date().toISOString();
      throw new SpaceBudgetError(code, report, message);
    };
    // A known policy breach does not need any disk observation.
    if (total > limit) fail("TASK_SPACE_LIMIT", "本次任务预计空间超过设置上限；请提高上限或缩短处理范围");

    await Promise.all(report.demands.map(async demand => {
      try {
        const observed = await this.observer(demand.path);
        // Copy only public fields so an injected observer cannot leak bigint values.
        demand.observation = {
          requested_path: demand.path,
          canonical_path: typeof observed.canonical_path === "string" ? observed.canonical_path : null,
          device_id: validDecimal(observed.device_id) ? observed.device_id : null,
          available_bytes: validDecimal(observed.available_bytes) ? observed.available_bytes : null,
          observed_at: typeof observed.observed_at === "string" ? observed.observed_at : "",
          ...(typeof observed.error === "string" ? { error: observed.error } : {}),
        };
      } catch (error) {
        demand.observation = {
          requested_path: demand.path, canonical_path: null, device_id: null,
          available_bytes: null, observed_at: new Date().toISOString(), error: messageOf(error),
        };
      }
    }));

    const groups = new Map<string, { required: bigint; available: bigint; paths: Set<string> }>();
    let unknown = false;
    for (const demand of report.demands) {
      const observed = demand.observation!;
      if (!observed.canonical_path || observed.device_id === null || observed.available_bytes === null ||
          !Number.isFinite(Date.parse(observed.observed_at)) || observed.error !== undefined) {
        unknown = true;
        continue;
      }
      const available = BigInt(observed.available_bytes);
      const previous = groups.get(observed.device_id);
      if (previous) {
        previous.required += BigInt(demand.required_bytes);
        if (available < previous.available) previous.available = available;
        previous.paths.add(observed.canonical_path);
      } else {
        groups.set(observed.device_id, {
          required: BigInt(demand.required_bytes), available,
          paths: new Set([observed.canonical_path]),
        });
      }
    }

    const byDevice = new Map<string, bigint>();
    for (const [deviceId, group] of groups) {
      let held = 0n;
      for (const reservation of this.reservations.values()) {
        held += reservation.byDevice.get(deviceId) ?? 0n;
      }
      const required = group.required + held + this.safetyBytes;
      report.volumes.push({
        device_id: deviceId, canonical_paths: [...group.paths],
        required_bytes: group.required.toString(), held_bytes: held.toString(),
        safety_bytes: this.safetyBytes.toString(), minimum_available_bytes: group.available.toString(),
        required_with_held_and_safety_bytes: required.toString(), sufficient: group.available >= required,
      });
      byDevice.set(deviceId, group.required);
    }
    if (unknown) fail("SPACE_UNKNOWN", "无法确认目标磁盘身份或可用容量；请检查目录与磁盘连接后重试");
    if (report.volumes.some(volume => !volume.sufficient)) {
      fail("DISK_SPACE_INSUFFICIENT", "目标磁盘空间不足以容纳本次任务和已预留任务；请更换位置或释放空间后重试");
    }
    report.observed_at = new Date().toISOString();
    return { report, byDevice };
  }
}
