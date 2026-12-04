import { useEffect, useRef, useState } from "react";
import type { WorkbenchController } from "./controller";
import { readProductionJobs } from "./production-job-query";
import {
  acceptsProductionDetail, followLatestJob, resumeLatestJobs, sameJobSelection, selectHistoricalJob, validateProductionJobList,
  type JobSelection, type ProductionJobList, type ProductionScope,
} from "./production-job-selection";

const names: Record<string, string> = { running: "正在处理", queued: "等待处理", completed: "已完成",
  succeeded: "已完成", failed: "失败", cancelled: "已取消", interrupted: "已中断" };
export interface ProductionListState { ready: boolean; active: number; latestSequence: number }
export function ProductionJobs({ controller, projectId, scope, selection, refreshToken, onSelect, onList, onRefresh, detailError }: {
  controller: WorkbenchController; projectId: string; scope: ProductionScope; selection: JobSelection;
  refreshToken: number; onSelect: (next: JobSelection, expected?: JobSelection) => void;
  onList: (state: ProductionListState) => void; onRefresh: () => void; detailError?: string;
}) {
  const [list, setList] = useState<ProductionJobList>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(20);
  const current = useRef({ controller, projectId, scope, selection, onSelect, onList });
  current.current = { controller, projectId, scope, selection, onSelect, onList };
  const label = scope === "video" ? "视频" : "改编";
  useEffect(() => {
    if (!controller.desktop) return;
    let stopped = false;
    let firstRead = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const live = () => !stopped && current.current.controller === controller &&
      current.current.projectId === projectId && current.current.scope === scope;
    const read = async () => {
      setLoading(true);
      const fresh = firstRead;
      firstRead = false;
      try {
        const result = validateProductionJobList(await readProductionJobs(controller, projectId, scope, limit, fresh), projectId, scope);
        if (!live()) return;
        setList(result); setError("");
        current.current.onList({ ready: true, active: result.active_count,
          latestSequence: result.items.find(item => item.sequence !== null)?.sequence ?? 0 });
        const before = current.current.selection, next = followLatestJob(before, result.items);
        if (!sameJobSelection(before, next)) current.current.onSelect(next, before);
      } catch (failure) {
        if (live()) setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        if (live()) {
          setLoading(false);
          timer = setTimeout(() => void read(), document.visibilityState === "hidden" ? 6000 : 2000);
        }
      }
    };
    void read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [controller, projectId, scope, limit, refreshToken]);
  const visibleList = list?.project_id === projectId && list.scope === scope ? list : undefined;
  const items = visibleList?.items ?? [], selected = items.find(item => item.job_id === selection.job_id);
  const latest = items.find(item => item.sequence !== null);
  return <section className="remix-step" data-testid={`${scope}-task-picker`} aria-label={`${label}任务记录`}>
    <label className="remix-field">
      <span>{label}任务 · 当前工程</span>
      <select aria-label={`${label}任务`} value={selection.job_id ?? ""} onChange={event => {
        const item = items.find(row => row.job_id === event.target.value);
        if (item) onSelect(selectHistoricalJob(selection, item.job_id, item.sequence));
      }}>
        <option value="" disabled>选择任务查看固定版本与结果</option>
        {selection.job_id && !selected && <option value={selection.job_id}>当前选择 {selection.job_id}（不在最近列表中）</option>}
        {items.map(item => <option key={item.job_id} value={item.job_id}>
          {names[item.status] ?? item.status} · {item.job_id} · 固定版本 {item.revision_id ?? "未知"}{item.sequence === null ? " · 历史顺序未知" : ""}
        </option>)}
      </select>
    </label>
    <div className="remix-actions">
      <button disabled={loading} onClick={onRefresh}>刷新{label}任务</button>
      <button onClick={() => onSelect(resumeLatestJobs(selection, items))}>跟随最新{label}任务</button>
      {visibleList?.has_more && limit < 50 && <button disabled={loading} onClick={() => setLimit(50)}>显示最近50项</button>}
    </div>
    <p className="hint">{selection.mode === "history" ? "已固定所选历史任务，后台刷新会保留选择。" : "自动跟随新任务；手动选择后保留该任务。"}
      {selection.mode === "history" && latest && latest.job_id !== selection.job_id ? " 列表中还有更新任务。" : ""}
      {visibleList?.has_more && limit === 50 ? " 当前仅列最近50项，已选历史任务仍保留。" : ""}
      {items.length > 0 && !latest ? " 这些历史记录缺少创建顺序，请手动选择。" : ""}</p>
    {!visibleList && !error && <p role="status">正在读取任务列表…</p>}
    {visibleList && !items.length && <p>本工程尚无{label}任务。</p>}
    {error && <p role="alert">任务列表未更新：{error}</p>}
    {detailError && <p role="alert">所选任务读取失败：{detailError}</p>}
  </section>;
}

export function useProductionJobDetail<T extends { job_id: string; project_id?: string; kind?: string; status: string }>(
  controller: WorkbenchController, projectId: string, scope: ProductionScope, selection: JobSelection,
  job: T | undefined, onResolved: (job: T, epoch: number) => void, refreshToken: number,
) {
  const [error, setError] = useState("");
  const resolved = useRef(onResolved);
  resolved.current = onResolved;
  const context = useRef({ controller, projectId, scope, epoch: selection.epoch });
  context.current = { controller, projectId, scope, epoch: selection.epoch };
  useEffect(() => {
    setError("");
    if (!controller.desktop || !selection.job_id || job?.job_id === selection.job_id) return;
    let stopped = false;
    const expected = selection;
    const live = () => !stopped && context.current.controller === controller && context.current.projectId === projectId &&
      context.current.scope === scope && context.current.epoch === expected.epoch;
    void controller.libraryRequest<T>("job_status", { job_id: expected.job_id }).then(value => {
      if (!live()) return;
      if (!acceptsProductionDetail(expected, expected.epoch, value, projectId, scope))
        throw new Error("服务返回其他任务或工程，未采用详情");
      resolved.current(value, expected.epoch);
    }).catch(failure => {
      if (live()) setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { stopped = true; };
  }, [controller, projectId, scope, selection.job_id, selection.epoch, job?.job_id, refreshToken]);
  return error;
}
