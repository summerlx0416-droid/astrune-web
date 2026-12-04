import { z } from "zod";
const id = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/);
const sec = z.number().finite().min(0).max(600);
const note = z.string().max(5000);
export const videoTemplateSchema = z.enum(["project", "meme", "comparison"]);
export const videoLayoutSchema = z.object({
  version: z.literal("1.0.0"),
  accent: z.enum(["sage", "sand", "slate", "rose"]),
  backgroundFit: z.enum(["cover", "contain"]),
  subtitlePlacement: z.enum(["bottom", "center"]),
}).strict();
export const videoConfigSchema = z.object({
  title: z.string().min(1).max(200),
  template: videoTemplateSchema,
  layout: videoLayoutSchema.optional(),
  backgroundAssetId: id.optional(),
  subtitles: z.array(z.object({ id, startSec: sec, endSec: sec,
    text: z.string().min(1).max(200) }).strict()).max(200),
  visuals: z.array(z.object({ id, assetId: id, startSec: sec, endSec: sec,
    motion: z.enum(["none", "pulse", "slide"]), caption: z.string().max(200) }).strict()).max(50).optional(),
  comparison: z.object({
    sourceAssetId: id, sourceOffsetSec: sec,
    segments: z.array(z.object({ id, startSec: sec, endSec: sec,
      mode: z.enum(["original", "adapted"]) }).strict()).min(2).max(12),
  }).strict().optional(),
  render: z.object({ width: z.union([z.literal(720), z.literal(1080)]),
    height: z.union([z.literal(1280), z.literal(1920)]), fps: z.literal(30),
    start_sec: sec, end_sec: sec, bus_gain: z.number().min(0.05).max(1) }).strict().optional(),
}).strict();

export const referenceCardSchema = z.object({
  id, title: z.string().min(1).max(200), url: z.string().max(2000),
  imageAssetId: id.optional(), observation: note, audioNote: note, videoNote: note,
  source: z.string().max(500).optional(),
  observedAt: z.string().datetime({ offset: true }).optional(),
  license: z.enum(["UNKNOWN", "USER_AUTHORIZED", "CC0-1.0", "CC-BY-4.0"]).optional(),
  inference: note.optional(),
  excerpt: z.object({ startSec: sec, endSec: sec }).strict().optional(),
  reusableVideo: z.object({ template: videoTemplateSchema, layout: videoLayoutSchema, backgroundAssetId: id.optional(),
    notes: note }).strict().optional(),
}).strict();

export const DEFAULT_VIDEO_LAYOUT = { version: "1.0.0", accent: "sage",
  backgroundFit: "cover", subtitlePlacement: "bottom" } as const;
export const VIDEO_TEMPLATE_NAMES = { project: "真实工程展示", meme: "梗图字幕", comparison: "原版 / 改编对比" } as const;
export type VideoConfig = z.infer<typeof videoConfigSchema>;
export type ReferenceCard = z.infer<typeof referenceCardSchema>;
