import type { InitialCandidateSeed } from "./analysis-candidates";
import type { AudioAnalysis, CandidateMethod } from "../storage/processing";

export interface CandidateSuggestions {
  seeds: InitialCandidateSeed[];
  tempo_basis: "manual_correction" | "estimated" | "unavailable";
}

/** Suggestions use this analysis's decoded-blob time space, never an inferred song identity. */
export function suggestAnalysisCandidates(
  analysis: AudioAnalysis,
  method: CandidateMethod,
  min_duration_sec = 0.02,
): CandidateSuggestions {
  const start = analysis.range.root_start_sec,
    end = analysis.range.root_end_sec;
  const rate = analysis.measurements.sample_rate;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    !Number.isSafeInteger(rate) ||
    rate <= 0 ||
    !Number.isFinite(min_duration_sec) ||
    min_duration_sec <= 0
  ) {
    throw new Error("Invalid fixed analysis range or source frame rate");
  }
  const minimum = Math.max(min_duration_sec, 1 / rate);
  const last = analysis.corrections.at(-1);
  const bpm = last ? last.bpm : analysis.tempo.bpm;
  const hasManualTempo = analysis.corrections.some(
    (correction) =>
      correction.tempo_corrected === true ||
      correction.kind === undefined ||
      correction.kind === "manual",
  );
  const tempo_basis =
    bpm === null
      ? "unavailable"
      : hasManualTempo
        ? "manual_correction"
        : "estimated";
  const seeds: InitialCandidateSeed[] = [];
  const add = (a: number, b: number, discriminator: string, basis: string) => {
    if (b - a < minimum) return;
    // The stable key identifies original boundaries, not a filtered array's index.
    seeds.push({
      seed_key: [
        analysis.analysis_id,
        method,
        discriminator,
        Math.round(a * rate),
        Math.round(b * rate),
      ].join("|"),
      start_sec: a,
      end_sec: b,
      basis,
    });
    if (seeds.length > 2000)
      throw new Error("Candidate suggestions exceed the 2000-range limit");
  };
  if (method !== "grid") {
    const points =
      method === "silence"
        ? analysis.measurements.silence_intervals.map(
            (interval) => interval.end_sec,
          )
        : analysis.onset_times;
    if (points.some((time) => !Number.isFinite(time)))
      throw new Error("Analysis boundaries must be finite");
    const boundaries = [
      ...new Set([
        start,
        ...points.filter((time) => time > start && time < end),
        end,
      ]),
    ].sort((a, b) => a - b);
    for (let index = 0; index < boundaries.length - 1; index++) {
      add(
        boundaries[index],
        boundaries[index + 1],
        "adjacent",
        method === "silence"
          ? "silence boundary; not word recognition"
          : "onset/backtracking boundary; not a beat or semantic sentence",
      );
    }
    return { seeds, tempo_basis };
  }
  if (!Number.isFinite(bpm) || bpm === null || bpm <= 0)
    return { seeds, tempo_basis: "unavailable" };
  const beats = last?.beat_times ?? analysis.beat_times;
  const anchor =
    beats.find(
      (time) => Number.isFinite(time) && time >= start && time < end,
    ) ?? start;
  const beat_sec = 60 / bpm;
  const nearby = (time: number) => {
    const within = Math.min(0.1, beat_sec / 4);
    const evidence: string[] = [];
    if (analysis.onset_times.some((point) => Math.abs(point - time) <= within))
      evidence.push("near onset");
    if (
      analysis.measurements.silence_intervals.some(
        (interval) =>
          Math.min(
            Math.abs(interval.start_sec - time),
            Math.abs(interval.end_sec - time),
          ) <= within,
      )
    )
      evidence.push("near silence boundary");
    const energy = analysis.measurements.energy_curve.reduce<{
      time_sec: number;
      rms: number;
    } | null>(
      (best, point) =>
        !best ||
        Math.abs(point.time_sec - time) < Math.abs(best.time_sec - time)
          ? point
          : best,
      null,
    );
    if (
      energy &&
      Math.abs(energy.time_sec - time) <=
        Math.max(within, analysis.measurements.window_sec)
    ) {
      evidence.push("local RMS=" + energy.rms.toPrecision(5));
    }
    return evidence.length ? "; " + evidence.join(", ") : "";
  };
  // Corrected beat locations take priority. Estimated beat times remain estimates, not phrase recognition.
  const explicit = beats.filter(
    (time) => Number.isFinite(time) && time >= start && time <= end,
  );
  const hasManualBeats = analysis.corrections.some(
    (correction) =>
      correction.beats_corrected === true || correction.kind === undefined,
  );
  const grid =
    explicit.length >= 2 && (!hasManualTempo || hasManualBeats)
      ? explicit
      : Array.from(
          { length: Math.min(10000, Math.ceil((end - anchor) / beat_sec) + 1) },
          (_, index) => anchor + index * beat_sec,
        );
  for (let index = 0; index < grid.length; index += 4) {
    for (const count of [4, 8]) {
      const boundary = grid[index + count];
      if (boundary === undefined || boundary > end) continue;
      add(
        grid[index],
        boundary,
        count + "-beats",
        count +
          " beat suggestion; " +
          tempo_basis +
          "; no verse/chorus or phrase recognition" +
          nearby(grid[index]) +
          nearby(boundary),
      );
    }
  }
  return { seeds, tempo_basis };
}
