/** Pure candidate editing. The caller owns analysis identity, persistence and receipts. */
export interface AnalysisCandidateRange {
  readonly candidate_id: string;
  readonly start_sec: number;
  readonly end_sec: number;
  readonly label: string;
  readonly basis: string;
  readonly confirmed: boolean;
  readonly source_candidate_ids: readonly string[];
}

export interface CandidateRevision {
  readonly base_correction_id: string | null;
  readonly candidate_ranges: readonly AnalysisCandidateRange[];
}

export interface CandidateBaseSnapshot {
  readonly correction_id: string | null;
  readonly candidate_ranges: readonly AnalysisCandidateRange[];
}

export interface CandidateDomainContext {
  readonly root_start_sec: number;
  readonly root_end_sec: number;
  readonly sample_rate: number;
  readonly min_duration_sec?: number;
  /** All IDs issued for this analysis; the caller also verifies deleted parents' full history closure. */
  readonly historical_candidate_ids: readonly string[];
  /** IDs owned by other analyses that are involved in the request. */
  readonly foreign_candidate_ids: readonly string[];
}

export interface InitialCandidateSeed {
  /** Stable analysis/method/raw-boundary identity, never the filtered array index. */
  readonly seed_key: string;
  readonly start_sec: number;
  readonly end_sec: number;
  readonly basis: string;
  readonly label?: string;
}

/** The caller must persist key-to-ID assignment and replay the same ID for each key. */
export type CandidateIdFactory = (stable_seed_key: string) => string;

export type CandidateEdit =
  | { readonly kind: "move"; readonly candidate_id: string; readonly start_sec: number; readonly end_sec: number }
  | { readonly kind: "label"; readonly candidate_id: string; readonly label: string }
  | { readonly kind: "confirm"; readonly candidate_ids: readonly string[]; readonly confirmed: boolean }
  | { readonly kind: "split"; readonly candidate_id: string; readonly split_sec: number; readonly new_candidate_ids: readonly [string, string] }
  | { readonly kind: "merge"; readonly candidate_ids: readonly string[]; readonly new_candidate_id: string; readonly label?: string }
  | { readonly kind: "add"; readonly candidate: AnalysisCandidateRange }
  | { readonly kind: "delete"; readonly candidate_ids: readonly string[] };

export class CandidateDomainError extends Error {
  constructor(
    readonly code: "INVALID_CANDIDATE" | "STALE_BASE_CORRECTION" | "OVERLAPPING_SELECTION",
    message: string,
  ) {
    super(message);
    this.name = "CandidateDomainError";
  }
}

const ID = /^[a-zA-Z0-9-]{1,100}$/;
const MAX_CANDIDATES = 2000;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CandidateDomainError("INVALID_CANDIDATE", message);
}

function validId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function idSet(values: readonly string[], description: string): Set<string> {
  check(Array.isArray(values), `${description} must be an array`);
  check([...values].every(validId), `${description} contains an invalid ID`);
  const result = new Set(values);
  check(result.size === values.length, `${description} contains duplicate IDs`);
  return result;
}

function scope(context: CandidateDomainContext) {
  check(context && typeof context === "object", "Candidate context is required");
  check(Number.isFinite(context.root_start_sec) && context.root_start_sec >= 0,
    "Analysis root start must be finite and nonnegative");
  check(Number.isFinite(context.root_end_sec) && context.root_end_sec > context.root_start_sec,
    "Analysis root end must be finite and greater than start");
  check(Number.isSafeInteger(context.sample_rate) && context.sample_rate > 0,
    "Sample rate must be a positive safe integer");
  check(context.min_duration_sec === undefined ||
    (Number.isFinite(context.min_duration_sec) && context.min_duration_sec > 0),
    "Minimum duration must be finite and positive");
  const historical = idSet(context.historical_candidate_ids, "Historical candidate IDs");
  const foreign = idSet(context.foreign_candidate_ids, "Foreign candidate IDs");
  check([...historical].every((id) => !foreign.has(id)), "Candidate ownership is contradictory");
  return {
    historical,
    foreign,
    minimum: Math.max(1 / context.sample_rate, context.min_duration_sec ?? 0),
  };
}

function copy(candidate: AnalysisCandidateRange): AnalysisCandidateRange {
  return { ...candidate, source_candidate_ids: [...candidate.source_candidate_ids] };
}

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id) => right.includes(id));
}

/** Overlapping alternatives are valid here; adoption has its own overlap check. */
export function validateCandidateRanges(
  ranges: readonly AnalysisCandidateRange[],
  context: CandidateDomainContext,
): void {
  const { historical, foreign, minimum } = scope(context);
  check(Array.isArray(ranges) && ranges.length <= MAX_CANDIDATES,
    `Candidate snapshot must be an array of at most ${MAX_CANDIDATES} ranges`);
  const ids = idSet(ranges.map((candidate) => candidate?.candidate_id), "Candidate IDs");
  const known = new Set([...historical, ...ids]);
  const byId = new Map(ranges.map((candidate) => [candidate.candidate_id, candidate]));
  for (const candidate of ranges) {
    check(candidate && typeof candidate === "object", "Candidate must be an object");
    check(!foreign.has(candidate.candidate_id), "Candidate ID belongs to another analysis");
    check(Number.isFinite(candidate.start_sec) && Number.isFinite(candidate.end_sec),
      "Candidate bounds must be finite");
    check(candidate.start_sec >= context.root_start_sec && candidate.end_sec <= context.root_end_sec &&
      candidate.end_sec > candidate.start_sec, "Candidate range is reversed or outside analysis range");
    // This tolerance only absorbs floating-point subtraction at nonzero roots; no sample snapping.
    const rounding = Math.min(
      Number.EPSILON * Math.max(1, Math.abs(candidate.start_sec), Math.abs(candidate.end_sec)) * 4,
      minimum * 1e-6,
    );
    check(candidate.end_sec - candidate.start_sec + rounding >= minimum,
      "Candidate is shorter than the minimum duration (at least one source frame)");
    check(typeof candidate.label === "string" && candidate.label.length <= 200,
      "Candidate label must be a string of at most 200 characters");
    check(typeof candidate.basis === "string" && candidate.basis.trim().length > 0 && candidate.basis.length <= 2000,
      "Candidate basis must be a nonempty string of at most 2000 characters");
    check(typeof candidate.confirmed === "boolean", "Candidate confirmation must be a boolean");
    const sources = idSet(candidate.source_candidate_ids, "Source candidate IDs");
    check(!sources.has(candidate.candidate_id), "Candidate cannot be its own source");
    check([...sources].every((id) => known.has(id) && !foreign.has(id)),
      "Source candidate ID is unknown or belongs to another analysis");
  }
  for (const candidate of ranges) {
    const sources = new Set(candidate.source_candidate_ids);
    for (const sourceId of sources) {
      const parent = byId.get(sourceId);
      check(!parent || parent.source_candidate_ids.every((id: string) => sources.has(id)),
        "Candidate must retain the visible source candidate's ancestral lineage");
    }
  }
  // Current-snapshot parent links must not make a cycle; historical closure is the caller's authority.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    check(!visiting.has(id), "Candidate lineage contains a cycle");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const parent of byId.get(id)?.source_candidate_ids ?? []) {
      if (byId.has(parent)) visit(parent);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) visit(id);
}

/** Validate a full proposed snapshot against the fixed base before the caller's atomic write. */
export function validateCandidateRevision(
  revision: CandidateRevision,
  base: CandidateBaseSnapshot,
  context: CandidateDomainContext,
  expected_base_correction_id?: string | null,
): void {
  check(revision && base && typeof revision === "object" && typeof base === "object",
    "Revision and base snapshots are required");
  const expectedBase = expected_base_correction_id === undefined ? base.correction_id : expected_base_correction_id;
  for (const correctionId of [revision.base_correction_id, base.correction_id, expectedBase]) {
    check(correctionId === null || validId(correctionId), "Correction ID is invalid");
  }
  if (revision.base_correction_id !== expectedBase || base.correction_id !== expectedBase) {
    throw new CandidateDomainError("STALE_BASE_CORRECTION", "Candidate revision does not match the expected latest correction");
  }
  validateCandidateRanges(base.candidate_ranges, context);
  const { historical } = scope(context);
  const baseById = new Map(base.candidate_ranges.map((candidate) => [candidate.candidate_id, candidate]));
  const validationContext = {
    ...context,
    historical_candidate_ids: [...new Set([...historical, ...baseById.keys()])],
  };
  validateCandidateRanges(revision.candidate_ranges, validationContext);
  for (const candidate of revision.candidate_ranges) {
    const previous = baseById.get(candidate.candidate_id);
    check(previous || !historical.has(candidate.candidate_id), "Deleted historical candidate ID cannot be reused");
    if (previous) {
      check(sameIds(candidate.source_candidate_ids, previous.source_candidate_ids),
        "An existing candidate ID cannot replace its lineage");
      check(candidate.basis === previous.basis, "An existing candidate ID cannot replace its original suggestion basis");
    }
    const sources = new Set(candidate.source_candidate_ids);
    for (const sourceId of sources) {
      const parent = baseById.get(sourceId);
      check(!parent || parent.source_candidate_ids.every((id: string) => sources.has(id)),
        "Candidate must retain the fixed base parent's ancestral lineage");
    }
  }
}

function chosen(ranges: readonly AnalysisCandidateRange[], requested: readonly string[]) {
  const ids = idSet(requested, "Selected candidate IDs");
  check(ids.size > 0, "At least one candidate ID is required");
  const byId = new Map(ranges.map((candidate) => [candidate.candidate_id, candidate]));
  return [...ids].map((id) => {
    const candidate = byId.get(id);
    check(candidate, "Selected candidate ID is not present in this fixed snapshot");
    return candidate;
  });
}

function timeOrder(left: AnalysisCandidateRange, right: AnalysisCandidateRange) {
  return left.start_sec - right.start_sec || left.end_sec - right.end_sec ||
    (left.candidate_id < right.candidate_id ? -1 : left.candidate_id > right.candidate_id ? 1 : 0);
}

/** Adopt exact fixed ranges. A positive-length overlap is always rejected, including one frame. */
export function selectCandidateRanges(
  ranges: readonly AnalysisCandidateRange[],
  candidate_ids: readonly string[],
  context: CandidateDomainContext,
  options: { readonly require_confirmed?: boolean } = {},
): AnalysisCandidateRange[] {
  validateCandidateRanges(ranges, context);
  check(options && typeof options === "object" &&
    (options.require_confirmed === undefined || typeof options.require_confirmed === "boolean"),
    "Selection confirmation option is invalid");
  const selected = chosen(ranges, candidate_ids).sort(timeOrder);
  check(!options.require_confirmed || selected.every((candidate) => candidate.confirmed),
    "Selected candidate has not been confirmed");
  for (let index = 1; index < selected.length; index++) {
    if (selected[index].start_sec < selected[index - 1].end_sec) {
      throw new CandidateDomainError("OVERLAPPING_SELECTION", "Selected candidate ranges overlap");
    }
  }
  return selected.map(copy);
}

/** One edit returns a full independent snapshot and never changes the input or raw measurements. */
export function reviseCandidateRanges(
  ranges: readonly AnalysisCandidateRange[],
  edit: CandidateEdit,
  context: CandidateDomainContext,
): AnalysisCandidateRange[] {
  validateCandidateRanges(ranges, context);
  check(edit && typeof edit === "object", "Candidate edit is required");
  const { historical, foreign } = scope(context);
  const issued = new Set([...historical, ...ranges.map((candidate) => candidate.candidate_id)]);
  const fresh = (id: string) => {
    check(validId(id), "New candidate ID is invalid");
    check(!issued.has(id) && !foreign.has(id), "New candidate ID was already issued or belongs to another analysis");
    issued.add(id);
    return id;
  };
  const lineage = (parents: readonly AnalysisCandidateRange[]) =>
    [...new Set(parents.flatMap((candidate) => [candidate.candidate_id, ...candidate.source_candidate_ids]))];
  let result = ranges.map(copy);
  switch (edit.kind) {
    case "move": {
      const [candidate] = chosen(ranges, [edit.candidate_id]);
      result = result.map((item) => item.candidate_id === candidate.candidate_id
        ? { ...item, start_sec: edit.start_sec, end_sec: edit.end_sec,
            confirmed: item.start_sec === edit.start_sec && item.end_sec === edit.end_sec ? item.confirmed : false }
        : item);
      break;
    }
    case "label": {
      chosen(ranges, [edit.candidate_id]);
      result = result.map((item) => item.candidate_id === edit.candidate_id ? { ...item, label: edit.label } : item);
      break;
    }
    case "confirm": {
      check(typeof edit.confirmed === "boolean", "Confirmation must be a boolean");
      const ids = new Set(chosen(ranges, edit.candidate_ids).map((candidate) => candidate.candidate_id));
      result = result.map((item) => ids.has(item.candidate_id) ? { ...item, confirmed: edit.confirmed } : item);
      break;
    }
    case "split": {
      const [candidate] = chosen(ranges, [edit.candidate_id]);
      check(Number.isFinite(edit.split_sec) && edit.split_sec > candidate.start_sec && edit.split_sec < candidate.end_sec,
        "Split must be finite and strictly inside the candidate");
      check(Array.isArray(edit.new_candidate_ids) && edit.new_candidate_ids.length === 2, "Split requires exactly two new IDs");
      const ids = edit.new_candidate_ids.map(fresh);
      result = result.flatMap((item) => item.candidate_id === candidate.candidate_id
        ? [
            { ...item, candidate_id: ids[0], end_sec: edit.split_sec, confirmed: false, source_candidate_ids: lineage([candidate]) },
            { ...item, candidate_id: ids[1], start_sec: edit.split_sec, confirmed: false, source_candidate_ids: lineage([candidate]) },
          ]
        : [item]);
      break;
    }
    case "merge": {
      const parents = chosen(ranges, edit.candidate_ids).sort(timeOrder);
      check(parents.length >= 2, "Merge requires at least two candidates");
      let end = parents[0].end_sec;
      let includesGap = false;
      for (const parent of parents.slice(1)) {
        if (parent.start_sec > end) includesGap = true;
        end = Math.max(end, parent.end_sec);
      }
      const merged: AnalysisCandidateRange = {
        candidate_id: fresh(edit.new_candidate_id), start_sec: parents[0].start_sec, end_sec: end,
        label: edit.label ?? (parents.every((item) => item.label === parents[0].label) ? parents[0].label : ""),
        basis: includesGap ? "manual merge; includes gaps between selected ranges" : "manual merge",
        confirmed: false, source_candidate_ids: lineage(parents),
      };
      const parentIds = new Set(parents.map((item) => item.candidate_id));
      const first = result.findIndex((item) => parentIds.has(item.candidate_id));
      result = result.filter((item) => !parentIds.has(item.candidate_id));
      result.splice(first, 0, merged);
      break;
    }
    case "add":
      check(edit.candidate && typeof edit.candidate === "object", "Added candidate is required");
      fresh(edit.candidate.candidate_id);
      validateCandidateRanges([edit.candidate], {
        ...context, historical_candidate_ids: [...new Set([...historical, ...ranges.map((item) => item.candidate_id)])],
      });
      result.push(copy(edit.candidate));
      break;
    case "delete": {
      const ids = new Set(chosen(ranges, edit.candidate_ids).map((candidate) => candidate.candidate_id));
      result = result.filter((item) => !ids.has(item.candidate_id));
      break;
    }
    default:
      throw new CandidateDomainError("INVALID_CANDIDATE", "Unknown candidate edit kind");
  }
  validateCandidateRanges(result, {
    ...context, historical_candidate_ids: [...new Set([...historical, ...ranges.map((item) => item.candidate_id)])],
  });
  return result;
}

/** Call only when creating initial candidates; persisted snapshots are read directly on replay. */
export function createInitialCandidateRanges(
  seeds: readonly InitialCandidateSeed[],
  candidate_id_factory: CandidateIdFactory,
  context: CandidateDomainContext,
): AnalysisCandidateRange[] {
  const { historical, foreign } = scope(context);
  check(Array.isArray(seeds) && seeds.length <= MAX_CANDIDATES, "Initial seeds must be an array within the candidate limit");
  check(typeof candidate_id_factory === "function", "Initial candidate ID factory is required");
  const keys = new Set<string>();
  const ids = new Set<string>();
  const ranges = seeds.map((seed) => {
    check(seed && typeof seed.seed_key === "string" && seed.seed_key.length > 0 && seed.seed_key.length <= 2000,
      "Initial seed key must be a nonempty stable identity");
    check(!keys.has(seed.seed_key), "Initial seeds contain a duplicate stable key");
    keys.add(seed.seed_key);
    const id = candidate_id_factory(seed.seed_key);
    check(validId(id) && !ids.has(id) && !historical.has(id) && !foreign.has(id),
      "Initial factory returned an invalid, duplicate or already issued ID");
    ids.add(id);
    return {
      candidate_id: id, start_sec: seed.start_sec, end_sec: seed.end_sec,
      label: seed.label ?? "", basis: seed.basis, confirmed: false, source_candidate_ids: [],
    };
  });
  validateCandidateRanges(ranges, context);
  return ranges;
}
