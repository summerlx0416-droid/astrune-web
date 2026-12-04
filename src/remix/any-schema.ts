import { z } from "zod";
import { remixPlanSchema, remixRequestSchema } from "./schema";
import { funkPlanSchema, funkRequestSchema } from "./funk-schema";
export const anyRemixPlanSchema = z.discriminatedUnion("schema_version", [remixPlanSchema, funkPlanSchema]);
export const anyRemixRequestSchema = z.union([remixRequestSchema, funkRequestSchema]);
export type AnyRemixPlan = z.infer<typeof anyRemixPlanSchema>;
export type AnyRemixRequest = z.infer<typeof anyRemixRequestSchema>;
