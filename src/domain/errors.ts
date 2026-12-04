export type ErrorCode =
  | "needs_review"
  | "permission_denied"
  | "invalid_params"
  | "not_found"
  | "conflict"
  | "unsupported"
  | "unavailable"
  | "duplicate"
  | "decode_failed"
  | "limit_exceeded"
  | "storage_failed"
  | "cancelled"
  | "corrupt_package";
export class WorkbenchError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "WorkbenchError";
  }
}
export type Result<T> =
  | { ok: true; value: T; version: number; replayed?: boolean }
  | {
      ok: false;
      error: { code: ErrorCode; message: string; details?: unknown };
    };
export function assert(
  condition: unknown,
  message: string,
  code: ErrorCode = "invalid_params",
): asserts condition {
  if (!condition) throw new WorkbenchError(code, message);
}
export const finite = (v: number, min: number, max: number, field: string) =>
  assert(
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max,
    `${field} 必须在 ${min}–${max} 范围内`,
  );
export const nonempty = (v: string, field: string) =>
  assert(
    typeof v === "string" && v.trim().length > 0 && v.length <= 200,
    `${field} 不能为空且不能超过 200 字`,
  );
export const failure = (e: unknown): Result<never> => ({
  ok: false,
  error:
    e instanceof WorkbenchError
      ? { code: e.code, message: e.message, details: e.details }
      : {
          code: "invalid_params",
          message: e instanceof Error ? e.message : String(e),
        },
});
