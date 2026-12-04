import { z } from "zod";
import { remixPlanSchema, rhythmSchema } from "./schema";

const id = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/);
const sec = z.number().finite().min(0).max(600);
const frame = z.number().int().min(0).max(1440000);
const range = z.object({ start_sec: sec, end_sec: sec }).strict();
export const funkOneShotSchema = z.object({
  key: z.enum(["kick", "snare", "hat", "tom"]), revision_id: id,
  start_sec: sec, end_sec: sec,
}).strict();
export const funkRequestSchema = z.object({
  mode: z.literal("brazilian_funk"), source_revision_id: id,
  source_start_sec: sec, source_end_sec: sec,
  stems: z.object({ job_id: id, vocal_revision_id: id, drum_revision_id: id,
    bass_revision_id: id, other_revision_id: id }).strict(),
  one_shots: z.array(funkOneShotSchema).min(3).max(4),
  sections_binding: z.object({ analysis_id: id, correction_id: id,
    candidate_ids: z.array(id).min(2).max(20) }).strict().optional(),
  protected_ranges: z.array(range).min(1).max(20), recognition_range: range,
  target_min_sec: z.number().min(8).max(30), target_max_sec: z.number().min(8).max(30),
  section_start_sec: sec, rhythm: rhythmSchema,
  hook: z.object({ source_start_sec: sec, source_end_sec: sec,
    pattern: z.enum(["two_hits", "stutter"]) }).strict(),
  percussion: z.object({ gain: z.number().min(0.05).max(1),
    entry_beat: z.number().min(0).max(150), fill_every_bars: z.union([z.literal(1), z.literal(2), z.literal(4)]),
  }).strict(),
  bass: z.object({ base_gain: z.number().min(0).max(2), gate_floor: z.number().min(0).max(1),
    duck_depth: z.number().min(0).max(1) }).strict(),
  permissions: z.object({ repeat: z.boolean(), move: z.boolean(),
    source_tempo: z.literal(false), source_pitch: z.literal(false), add_drums: z.literal(true),
  }).strict(),
  ending: z.enum(["preserve", "fade"]), fade_out_sec: z.number().min(0).max(2),
  bus_gain: z.number().min(0.05).max(1), preview_start_sec: sec, preview_end_sec: sec,
  title: z.string().min(1).max(200), max_previews: z.literal(2), max_derived: z.literal(2),
}).strict();

export const percussionEventSchema = z.object({
  sample_key: z.enum(["kick", "snare", "hat", "tom"]), frame,
  gain: z.number().finite().min(0).max(2),
}).strict();
export const bassEnvelopeSchema = z.object({
  base_gain: z.number().min(0).max(2), gate_floor: z.number().min(0).max(1),
  gate_pulses: z.array(z.object({ frame, gain: z.number().min(0).max(1) }).strict()).max(2048),
  gate_attack_frames: frame, gate_hold_frames: frame, gate_release_frames: frame,
  kick_frames: z.array(frame).max(2048), duck_depth: z.number().min(0).max(1),
  duck_attack_frames: frame, duck_hold_frames: frame, duck_release_frames: frame,
}).strict();
export const funkLocalEditSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("percussion_density"), start_sec: sec, end_sec: sec,
    value: z.enum(["dense", "sparse"]) }).strict(),
  z.object({ kind: z.literal("bass_gain"), start_sec: sec, end_sec: sec,
    value: z.number().min(0).max(2) }).strict(),
  z.object({ kind: z.literal("duck_depth"), start_sec: sec, end_sec: sec,
    value: z.number().min(0).max(1) }).strict(),
  z.object({ kind: z.literal("percussion_delay"), start_sec: sec, end_sec: sec,
    value: z.number().finite().positive().max(8) }).strict(),
]);
export const funkPercussionStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("delay"), start_frame: frame, end_frame: frame.positive(), delay_frames: frame.positive() }).strict(),
  z.object({ kind: z.literal("density"), start_frame: frame, end_frame: frame.positive(),
    events: z.array(percussionEventSchema).min(1).max(2048) }).strict(),
]);
export type FunkPercussionStep = z.infer<typeof funkPercussionStepSchema>;
export const funkPercussionRecipeSchema = z.object({
  dsp_id: z.literal("funk-percussion-pcm-v1"), sample_rate: z.literal(48000),
  patch_fade_frames: z.literal(240),
  target_frames: frame.positive(),
  one_shots: z.array(z.object({ sample_key: z.enum(["kick", "snare", "hat", "tom"]), input_key: id }).strict()).min(3).max(4),
  events: z.array(percussionEventSchema).min(1).max(2048),
  patches: z.array(z.object({ start_frame: frame, end_frame: frame.positive(),
    events: z.array(percussionEventSchema).min(1).max(2048) }).strict()).max(10),
  steps_renderer_id: z.literal("funk-percussion-steps-v1").optional(),
  steps: z.array(funkPercussionStepSchema).min(1).max(10).optional(),
}).strict().superRefine((recipe, context) => {
  if (Boolean(recipe.steps) !== Boolean(recipe.steps_renderer_id))
    context.addIssue({ code: "custom", message: "Ordered percussion steps require their renderer identity" });
});
export const funkBassRecipeSchema = z.object({
  dsp_id: z.literal("funk-bass-envelope-pcm-v1"), sample_rate: z.literal(48000),
  patch_fade_frames: z.literal(240),
  target_frames: frame.positive(), input_key: z.literal("bass"), parameters: bassEnvelopeSchema,
  patches: z.array(z.object({ start_frame: frame, end_frame: frame.positive(),
    field: z.enum(["base_gain", "duck_depth"]), value: z.number().finite().min(0).max(2),
  }).strict().superRefine((patch, context) => {
    if (patch.field === "duck_depth" && patch.value > 1)
      context.addIssue({ code: "custom", message: "duck_depth cannot exceed one" });
  })).max(10),
}).strict();
const generated = {
  parent_revision_ids: z.array(id).min(1).max(4), target_frames: frame.positive(),
};
const generatedResult = {
  result_revision_id: id.optional(), result_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  result_asset_id: id.optional(),
};
export const funkDerivedSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("funk_percussion"), key: z.literal("funk-percussion"),
    ...generated, recipe: funkPercussionRecipeSchema, ...generatedResult }).strict(),
  z.object({ kind: z.literal("funk_bass"), key: z.literal("funk-bass"),
    ...generated, recipe: funkBassRecipeSchema, ...generatedResult }).strict(),
]);
const input = remixPlanSchema.shape.inputs.element.extend({
  role: z.enum(["source", "vocal", "drum", "bass", "other", "one_shot"]),
}).strict();
const track = remixPlanSchema.shape.tracks.element.extend({
  role: z.enum(["vocal", "drum", "bass", "other"]),
}).strict();
export const funkPlanSchema = remixPlanSchema.omit({ request: true, inputs: true, tracks: true, derived: true }).extend({
  schema_version: z.literal(2), template_id: z.literal("brazilian_funk"), template_version: z.enum(["1.0.0", "1.0.1"]),
  request: funkRequestSchema, inputs: z.array(input).max(9), tracks: z.array(track).max(4),
  derived: z.array(funkDerivedSchema).length(2), local_edits: z.array(funkLocalEditSchema).max(10),
}).strict();
export type FunkRequest = z.infer<typeof funkRequestSchema>;
export type FunkPlan = z.infer<typeof funkPlanSchema>;
export type FunkDerived = z.infer<typeof funkDerivedSchema>;
export type FunkLocalEdit = z.infer<typeof funkLocalEditSchema>;
