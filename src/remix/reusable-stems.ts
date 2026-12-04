import { z } from "zod";
import { fourSeparationBindingSchema, type FourStemRole } from "../audio/source-binding";

const id = z.string().min(1).max(200), sha = z.string().regex(/^[a-f0-9]{64}$/);
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const reusableStemRequestSchema = z.object({
  library_root: z.string().min(1).max(4000), library_id: id,
  project_id: id, branch_id: id, expected_generation: generation,
  source_revision_id: z.string().uuid(), source_hash: sha,
}).strict();
const memberSchema = z.object({
  revision_id: z.string().uuid(), hash: sha, execution_identity: sha, binding: fourSeparationBindingSchema,
}).strict();
export type ReusableStemMember = z.infer<typeof memberSchema>;

// Only common identity belongs here; output PCM/hash and empty may differ by role.
function commonIdentity(b: ReusableStemMember["binding"]): string {
  const r = b.extraction;
  return JSON.stringify([b.job_id, b.source_revision_id, b.source_blob_hash,
    b.input_wav_hash, b.input_pcm_hash, b.model_hash, b.engine_id, b.engine_worker_hash,
    b.output_frames, b.output_sample_rate, b.model_sources,
    [r.start_sec, r.end_sec, r.source_start_frame, r.source_end_frame, r.sample_rate]]);
}
export const reusableStemGroupSchema = z.object({
  job_id: z.string().uuid(), source_revision_id: z.string().uuid(), source_hash: sha,
  origin: z.literal("processing_provenance"), members: z.array(memberSchema).length(4),
}).strict().superRefine((group, context) => {
  const first = group.members[0];
  if (!first) return;
  const roles = new Set(group.members.map(m => m.binding.role));
  if (roles.size !== 4 || new Set(group.members.map(m => m.revision_id)).size !== 4 ||
    group.members.some(m => m.binding.job_id !== group.job_id ||
      m.binding.source_revision_id !== group.source_revision_id ||
      m.binding.source_blob_hash !== group.source_hash || m.binding.output_hash !== m.hash ||
      m.execution_identity !== first.execution_identity ||
      commonIdentity(m.binding) !== commonIdentity(first.binding)) ||
    group.members.find(m => m.binding.role === "vocal")?.binding.empty !== false) {
    context.addIssue({ code: "custom", message: "Four distinct roles must share the complete fixed source/execution identity" });
  }
});
export const reusableStemReplySchema = z.object({
  format: z.literal("shengxu-reusable-four-stems/1"), request: reusableStemRequestSchema,
  library_generation: generation, metadata_only: z.literal(true), media_verified: z.literal(false),
  groups: z.array(reusableStemGroupSchema).max(256),
  rejected_candidates: z.number().int().nonnegative().max(1024),
  rejected_groups: z.number().int().nonnegative().max(1024),
}).strict().superRefine((reply, context) => {
  if (new Set(reply.groups.map(g => g.job_id)).size !== reply.groups.length ||
    reply.groups.some(g => g.source_revision_id !== reply.request.source_revision_id ||
      g.source_hash !== reply.request.source_hash))
    context.addIssue({ code: "custom", message: "Discovery groups must belong to the echoed source and have unique job identities" });
});
export type ReusableStemRequest = z.infer<typeof reusableStemRequestSchema>;
export type ReusableStemGroup = z.infer<typeof reusableStemGroupSchema>;
export type ReusableStemReply = z.infer<typeof reusableStemReplySchema>;
export function sameStemRequest(a: ReusableStemRequest, b: ReusableStemRequest): boolean {
  return JSON.stringify(reusableStemRequestSchema.parse(a)) === JSON.stringify(reusableStemRequestSchema.parse(b));
}
export function reusableStemChoices(groups: ReusableStemGroup[]) {
  return groups.map((group, index) => {
    const r = group.members[0].binding.extraction;
    return { job_id: group.job_id,
      label: "已保存声部 " + (index + 1) + " · 源文件 " + r.start_sec.toFixed(2) + "–" + r.end_sec.toFixed(2) + " 秒",
      roles: Object.fromEntries(group.members.map(m => [m.binding.role, m.revision_id])) as Record<FourStemRole, string> };
  });
}
