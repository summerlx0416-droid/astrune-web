import type { LibraryAsset } from "./desktop";
import type { AudioCoordinates, ActualExtraction } from "../audio/coordinates";
import type {
  AnalysisCandidateRange,
  CandidateEdit,
} from "../audio/analysis-candidates";
export type CandidateMethod = "onset" | "silence" | "grid";
export interface AnalysisCorrection {
  correction_id: string;
  bpm: number | null;
  beat_times: number[];
  created_at: string;
  method: "manual";
  kind?: "manual" | "candidate_seed" | "candidate_revision";
  candidate_schema_version?: 1;
  base_correction_id?: string | null;
  candidate_method?: CandidateMethod;
  candidate_ranges?: AnalysisCandidateRange[];
  candidate_edit?: CandidateEdit;
  seed_mapping?: { seed_key: string; candidate_id: string }[];
  suggestion_min_duration_sec?: number;
  suggestion_tempo_basis?: "manual_correction" | "estimated" | "unavailable";
  tempo_corrected?: boolean;
  bpm_corrected?: boolean;
  beats_corrected?: boolean;
}
export interface AnalysisCandidates {
  analysis_id: string;
  range: AudioAnalysis["range"];
  method: CandidateMethod;
  base_correction_id: string | null;
  snapshot_correction_id: string | null;
  persisted: boolean;
  candidate_ranges: AnalysisCandidateRange[];
  /** Compatibility view; stable IDs are available on both views. */
  candidates: (AnalysisCandidateRange & { reason: string })[];
  tempo_basis: "manual_correction" | "estimated" | "unavailable";
}
export interface ProcessingJob {
  space?: import("../../desktop/workspace-space").SpaceBudgetReport;
  job_id: string;
  kind: string;
  status:
    | "queued"
    | "waiting_for_engine"
    | "running"
    | "succeeded"
    | "failed"
    | "cancel_requested"
    | "cancelled"
    | "interrupted";
  stage: string;
  created_at: string;
  started_at?: string;
  ended_at?: string;
  progress: number | null;
  operation_id: string;
  source_revision_ids?: string[];
  project_id?: string;
  cached?: boolean;
  result?: {
    assets?: LibraryAsset[];
    analysis_id?: string;
    [key: string]: unknown;
  };
  error?: { code: string; message: string };
}
export interface EngineStatus {
  source?: "managed" | "external_reference";
  reference_revision?: string;
  deployment?: { encoder: { state: string; error?: { code: string; message: string } } };
  model_state?: "model_missing" | "needs_self_test" | "verified";
  state:
    | "not_installed"
    | "installing"
    | "needs_self_test"
    | "runtime_ready"
    | "ready"
    | "invalid"
    | "failed";
  root: string | null;
  backend_version: string | null;
  runtime_version: string | null;
  model_id: "htdemucs";
  model_hash: string | null;
  device: "cpu";
  capabilities: string[];
  error?: { code: string; message: string };
  preset: {
    id: string;
    estimated_bytes: number;
    code_license: string;
    model_terms: string;
    source_urls: string[];
  };
}
export interface AudioAnalysis {
  coordinates?: AudioCoordinates;
  extraction?: ActualExtraction;
  input_wav_hash?: string;
  input_pcm_identity?: { sha256: string; encoding: "interleaved-float32le"; sample_rate: number; channels: number; frames: number };
  song_mapping_status?: "bound" | "unavailable";
  analysis_id: string;
  asset_revision_id: string;
  blob_hash: string;
  algorithm: string;
  algorithm_version: string;
  created_at: string;
  parameters: Record<string, unknown>;
  range: {
    asset_start_sec: number;
    asset_end_sec: number;
    root_start_sec: number;
    root_end_sec: number;
    song_start_sec?: number;
    song_end_sec?: number;
  };
  measurements: {
    duration_sec: number;
    sample_rate: number;
    channels: number;
    sample_peak: number;
    sample_peak_dbfs: number | null;
    rms: number;
    rms_dbfs: number | null;
    window_sec: number;
    energy_curve: { time_sec: number; rms: number }[];
    silence_intervals: { start_sec: number; end_sec: number }[];
  };
  tempo: {
    status: "available" | "unavailable" | "insufficient_evidence";
    bpm: number | null;
    method: string;
    confidence: null;
    ambiguity: string | null;
  };
  beat_times: number[];
  onset_times: number[];
  corrections: AnalysisCorrection[];
}
