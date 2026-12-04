import { z } from "zod";

const sec = z.number().finite().min(0).max(60);
const window = { start_sec: sec, end_sec: sec };
export const limitedEffectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("eq"), ...window, low_db: z.number().min(-9).max(9), mid_db: z.number().min(-9).max(9), high_db: z.number().min(-9).max(9) }).strict(),
  z.object({ kind: z.literal("delay"), ...window, delay_sec: z.number().min(0.03).max(0.75), feedback: z.number().min(0).max(0.45), wet: z.number().min(0).max(0.35) }).strict(),
  z.object({ kind: z.literal("reverb"), ...window, room_sec: z.number().min(0.08).max(0.8), wet: z.number().min(0).max(0.25) }).strict(),
  z.object({ kind: z.literal("envelope"), ...window, from_gain: z.number().min(0).max(1.5), to_gain: z.number().min(0).max(1.5) }).strict(),
]);
export const productionSchema = z.object({
  template: z.enum(["familiar", "emotion", "meme"]), version: z.literal("1.0.0"),
  // Effects apply only to an explicitly available accompaniment, never inferred vocals.
  effects_allowed: z.boolean(), effects: z.array(limitedEffectSchema).max(4),
  phrase: z.object({ source_start_sec: z.number().finite().min(0).max(600), source_end_sec: z.number().finite().min(0).max(600),
    confirmed: z.literal(true), boundary_source: z.literal("manual"),
    destination_start_sec: sec, destination_end_sec: sec,
    slices: z.number().int().min(2).max(8), repeats: z.number().int().min(1).max(4) }).strict().optional(),
  max_rounds: z.literal(3),
}).strict();
export const productionEditSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("effect_range"), role: z.literal("accompaniment"), effect: limitedEffectSchema }).strict(),
  z.object({ kind: z.literal("delay_drums"), section_id: z.literal("second"), beats: z.number().finite().positive().max(8) }).strict(),
  z.object({ kind: z.literal("gain_range"), role: z.literal("accompaniment"), ...window, delta_db: z.number().finite().min(-24).max(3) }).strict(),
  z.object({ kind: z.literal("meme_pattern"), slices: z.number().int().min(2).max(8), repeats: z.number().int().min(1).max(4) }).strict(),
  z.object({ kind: z.literal("remove_repeat") }).strict(),
]);
export type ProductionEdit = z.infer<typeof productionEditSchema>;
