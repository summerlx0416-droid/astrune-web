import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../domain/model";
import type { LibraryAsset } from "../storage/desktop";
import type { WorkbenchController } from "./controller";
import { reusableStemRequestSchema, reusableStemReplySchema, reusableStemChoices, sameStemRequest,
  type ReusableStemRequest, type ReusableStemReply, type ReusableStemGroup } from "../remix/reusable-stems";

interface ReadState {
  key: string; status: "idle" | "loading" | "ready" | "error";
  reply: ReusableStemReply | null; error: string;
}
export interface StemSelectionProof {
  query: ReusableStemRequest; group: ReusableStemGroup; checkedGeneration: number;
}
function requireOwner(controller: WorkbenchController, query: ReusableStemRequest, fixed: Project) {
  const status = controller.state.desktopStatus, current = controller.state.project;
  if (!status || status.root !== query.library_root || status.library_id !== query.library_id ||
    current?.id !== query.project_id || current.activeBranchId !== query.branch_id ||
    fixed.id !== query.project_id || fixed.activeBranchId !== query.branch_id || current.version !== fixed.version)
    throw new Error("素材库、工程或分支已切换，请重新选择歌曲声部");
  const observed = status.generation;
  if (!Number.isSafeInteger(observed) || observed < 0)
    throw new Error("素材库版本不可用，请刷新后重新选择歌曲声部");
  return observed;
}
export async function recheckReusableStemSelection(
  controller: WorkbenchController, proof: StemSelectionProof, fixed: Project,
): Promise<void> {
  requireOwner(controller, proof.query, fixed);
  const query = { ...proof.query, expected_generation: fixed.version };
  const reply = reusableStemReplySchema.parse(await controller.libraryRequest("reusable_four_stems", query));
  const observed = requireOwner(controller, query, fixed);
  const group = reply.groups.find(g => g.job_id === proof.group.job_id);
  if (!sameStemRequest(reply.request, query) || reply.library_generation < proof.checkedGeneration || reply.library_generation < observed ||
    !group || JSON.stringify(group) !== JSON.stringify(proof.group))
    throw new Error("已选歌曲声部的固定证据已变化，请重新选择");
}
export function useReusableFunkStems(
  controller: WorkbenchController, project: Project, source: LibraryAsset | undefined,
  active: boolean, separationSignal: string,
) {
  const status = controller.state.desktopStatus;
  const root = status?.root, library = status?.library_id, observed = status?.generation;
  const sourceId = source?.revision_id, hash = source?.blob_hash;
  const projectId = project.id, branch = project.activeBranchId, version = project.version;
  const query = useMemo(() => {
    if (!controller.desktop || !active || !Number.isSafeInteger(observed) || (observed ?? -1) < 0) return null;
    const parsed = reusableStemRequestSchema.safeParse({
      library_root: root, library_id: library, project_id: projectId, branch_id: branch,
      expected_generation: version, source_revision_id: sourceId, source_hash: hash,
    });
    return parsed.success ? parsed.data : null;
  }, [controller, active, root, library, observed, projectId, branch, version, sourceId, hash]);
  const [refreshNumber, setRefreshNumber] = useState(0);
  const key = query ? JSON.stringify([query, observed, separationSignal, refreshNumber]) : "";
  const sequence = useRef(0);
  const [read, setRead] = useState<ReadState>({ key: "", status: "idle", reply: null, error: "" });
  const [selection, setSelection] = useState<{ key: string; id: string } | null>(null);
  useEffect(() => {
    const own = ++sequence.current; let live = true;
    // A -> B -> A and mode exit/re-entry must require a new explicit selection.
    setSelection(null);
    if (!query) setRead({ key, status: "idle", reply: null, error: "" });
    else {
      setRead({ key, status: "loading", reply: null, error: "" });
      void controller.libraryRequest("reusable_four_stems", query).then(raw => {
        const reply = reusableStemReplySchema.parse(raw);
        // The server's actual library generation may be newer than the observed
        // status. Project version and library generation are different counters.
        if (!sameStemRequest(reply.request, query) || reply.library_generation < (observed ?? 0))
          throw new Error("歌曲声部回复与当前库或来源不一致");
        if (live && own === sequence.current) setRead({ key, status: "ready", reply, error: "" });
      }).catch(error => {
        if (live && own === sequence.current) setRead({ key, status: "error", reply: null,
          error: error instanceof Error ? error.message : String(error) });
      });
    }
    return () => { live = false; if (own === sequence.current) sequence.current++; };
  }, [controller, query, key, observed]);
  // Render-time scope gating prevents an old choice being enabled before effect cleanup.
  const current = !!query && read.key === key;
  const reply = current && read.status === "ready" ? read.reply : null;
  const choices = reusableStemChoices(reply?.groups ?? []);
  const selected = selection?.key === key ? choices.find(g => g.job_id === selection.id) : undefined;
  return {
    choices, selected, status: current ? read.status : query ? "loading" as const : "idle" as const,
    error: current ? read.error : "",
    refresh: () => setRefreshNumber(n => n + 1),
    select: (id: string) => setSelection(choices.some(g => g.job_id === id) ? { key, id } : null),
    capture: (): StemSelectionProof => {
      const group = reply?.groups.find(g => g.job_id === selected?.job_id);
      if (!query || !reply || !group) throw new Error("请为当前歌曲明确选择一组可复用声部");
      return { query: structuredClone(query), group: structuredClone(group),
        checkedGeneration: reply.library_generation };
    },
  };
}
