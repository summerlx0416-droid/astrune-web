import { z } from "zod";
import { audioCoordinatesSchema, separationBindingSchema } from "../audio/source-binding";
import { limitedEffectSchema, productionSchema, productionEditSchema } from "./production-schema";
const id = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
  sec = z.number().finite().min(0).max(600);
const range = z.object({ start_sec: sec, end_sec: sec }).strict();
export const rhythmSchema = z
  .object({
    bpm: z.number().min(20).max(300),
    first_beat_sec: sec,
    time_signature: z.literal(4),
    confirmed: z.literal(true),
    stable: z.literal(true),
    source: z.enum(["manual", "correction", "generated_fixture"]),
    version: id,
    analysis_id: id.optional(),
    correction_id: id.optional(),
  })
  .strict();
export const drumSchema = z
  .object({
    revision_id: id,
    bpm: z.number().min(20).max(300),
    first_beat_sec: sec,
    loop_start_sec: sec,
    loop_end_sec: sec,
    beats: z.number().int().min(1).max(64),
    tempo_allowed: z.boolean(),
    tone: z.literal("percussion"),
    source: z.enum(["manual", "generator"]),
  })
  .strict();
export const remixRequestSchema = z
  .object({
    source_revision_id: id,
    source_start_sec: sec,
    source_end_sec: sec,
    vocal_revision_id: id.optional(),
    accompaniment_revision_id: id.optional(),
    sections_binding: z.object({ analysis_id: id, correction_id: id,
      candidate_ids: z.array(id).min(2).max(20) }).strict().optional(),
    protected_ranges: z.array(range).min(1).max(20),
    recognition_range: range,
    target_min_sec: z.number().min(8).max(60),
    target_max_sec: z.number().min(8).max(60),
    section_start_sec: sec,
    rhythm: rhythmSchema,
    drum: drumSchema,
    permissions: z
      .object({
        repeat: z.boolean(),
        move: z.boolean(),
        source_tempo: z.boolean(),
        source_pitch: z.boolean(),
        accompaniment_gap: z.boolean(),
        accompaniment_gain: z.boolean(),
        add_drums: z.literal(true),
      })
      .strict(),
    ending: z.enum(["preserve", "fade"]),
    fade_out_sec: z.number().min(0).max(2),
    bus_gain: z.number().min(0.05).max(1),
    preview_start_sec: sec,
    preview_end_sec: sec,
    title: z.string().min(1).max(200),
    max_previews: z.literal(2),
    max_derived: z.number().int().min(1).max(2),
    production: productionSchema.optional(),
  })
  .strict();
const input = z
  .object({
    key: id,
    role: z.enum(["source", "source_mix", "vocal", "accompaniment", "drum"]),
    revision_id: id,
    asset_id: id,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    start_sec: sec,
    end_sec: sec,
    source_offset_sec: sec,
    license_notes: z.array(z.string().max(5000)).max(100),
    coordinates: audioCoordinatesSchema.optional(),
    separation_binding: separationBindingSchema.optional(),
  })
  .strict();
const planClip = z
  .object({
    id,
    input_key: id,
    start_sec: sec,
    offset_sec: sec,
    duration_sec: sec.min(0.001),
    gain: z.number().min(0).max(2),
    fade_in_sec: sec,
    fade_out_sec: sec,
    effects: z.array(limitedEffectSchema).max(8).optional(),
    fade_envelope: z
      .object({
        offset_sec: sec,
        duration_sec: sec.min(0.001),
        fade_in_sec: sec,
        fade_out_sec: sec,
      })
      .strict()
      .optional(),
  })
  .strict();
export const remixPlanSchema = z
  .object({
    plan_id: id,
    schema_version: z.literal(1),
    plan_revision: z.number().int().min(1),
    project_id: id,
    base_revision_id: id,
    expected_generation: z.number().int().nonnegative(),
    template_id: z.enum(["light", "emotion", "meme"]),
    template_version: z.enum(["1.0.0", "1.1.0", "1.2.0"]),
    origin_plan_id: id.optional(),
    edit_history: z.array(productionEditSchema).max(3).optional(),
    variant: z.enum(["A", "B"]),
    request: remixRequestSchema,
    duration_sec: sec,
    sections: z
      .array(
        z
          .object({
            id,
            label: z.string().max(200),
            start_sec: sec,
            end_sec: sec,
          })
          .strict(),
      )
      .max(20),
    inputs: z.array(input).max(10),
    tracks: z
      .array(
        z
          .object({
            id,
            name: z.string().min(1).max(200),
            role: z.enum(["source_mix", "vocal", "accompaniment", "drum"]),
            gain: z.number().min(0).max(2),
            clips: z.array(planClip).max(100),
          })
          .strict(),
      )
      .max(8),
    derived: z
      .array(
        z
          .object({
            key: id,
            parent_revision_id: id,
            tempo_factor: z.number().min(0.85).max(1.18),
            start_sec: sec,
            end_sec: sec,
            target_frames: z.number().int().positive(),
            first_beat_sec: sec,
            beats: z.number().int().positive(),
            result_revision_id: id.optional(),
            result_hash: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
          })
          .strict(),
      )
      .max(2),
    required_capabilities: z.array(z.string().max(100)).max(20),
    warnings: z.array(z.string().max(1000)).max(50),
    provenance: z.string().max(5000),
    compiled_hash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type RemixRequest = z.infer<typeof remixRequestSchema>;
export type RemixPlan = z.infer<typeof remixPlanSchema>;
