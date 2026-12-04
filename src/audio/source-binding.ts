import { z } from "zod";
const id = z.string().uuid(), hash = z.string().regex(/^[a-f0-9]{64}$/);
const seconds = z.number().finite().nonnegative();
export const audioCoordinatesSchema = z.object({
  song_revision_id: id, song_hash: hash, blob_origin_song_sec: seconds,
  blob_slice_offset_sec: seconds, duration_sec: seconds.positive(),
  sample_rate: z.number().int().min(8000).max(192000),
}).strict();
export const extractionSchema = z.object({
  start_sec: seconds, end_sec: seconds,
  source_start_frame: z.number().int().nonnegative(),
  source_end_frame: z.number().int().positive(), sample_rate: z.number().int().min(8000).max(192000),
}).strict();
const separationFields = {
  source_revision_id: id, source_blob_hash: hash, input_wav_hash: hash,
  input_pcm_hash: hash.optional(),
  output_hash: hash, model_hash: hash, engine_id: z.string().min(1).max(200),
  extraction: extractionSchema,
  output_sample_rate: z.literal(44100), output_frames: z.number().int().positive(),
};
export const legacySeparationBindingSchema = z.object({
  schema_version: z.literal(1), job_id: id, role: z.enum(["vocal", "accompaniment"]), ...separationFields,
}).strict();
export const FOUR_STEM_OUTPUTS = [
  { role: "vocal", filename: "vocals.wav", model_source: "vocals" },
  { role: "drum", filename: "drums.wav", model_source: "drums" },
  { role: "bass", filename: "bass.wav", model_source: "bass" },
  { role: "other", filename: "other.wav", model_source: "other" },
] as const;
export type FourStemRole = typeof FOUR_STEM_OUTPUTS[number]["role"];
export const fourSeparationBindingSchema = z.object({
  schema_version: z.literal(2), job_id: id, stem_mode: z.literal("four"),
  role: z.enum(["vocal", "drum", "bass", "other"]), ...separationFields,
  input_pcm_hash: hash,
  output_index: z.number().int().min(0).max(3), source_index: z.number().int().min(0).max(3),
  model_source: z.enum(["vocals", "drums", "bass", "other"]),
  model_sources: z.array(z.enum(["vocals", "drums", "bass", "other"])).length(4),
  engine_worker_hash: hash, output_pcm_hash: hash, empty: z.boolean(),
}).strict().superRefine((binding, context) => {
  const expected = FOUR_STEM_OUTPUTS[binding.output_index];
  if (new Set(binding.model_sources).size !== 4 || expected.role !== binding.role ||
    expected.model_source !== binding.model_source || binding.model_sources[binding.source_index] !== binding.model_source)
    context.addIssue({ code: "custom", message: "Four-stem role, output index and actual model source must agree" });
});
export const separationBindingSchema = z.union([legacySeparationBindingSchema, fourSeparationBindingSchema]);
export type SeparationBinding = z.infer<typeof separationBindingSchema>;
