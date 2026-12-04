import { useEffect, useRef, useState } from "react";
import { EngineSetupPanel, ProcessingDialog, type ProcessingController } from "./AudioProcessingPanel";
import type { EngineStatus } from "../storage/processing";
import type { WorkspaceStatus } from "../storage/workspace";
import { WorkbenchError } from "../domain/errors";

type ComponentStatus = { state: string; reason?: string; quality?: string };
type ReadResult<T> = { value?: T; error?: string; loading: boolean };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const capacity = (bytes: string | null) => bytes === null ? "容量未知" : `${(Number(bytes) / 1024 ** 3).toFixed(2)} GiB 可用`;

/** No project selection or business operation is needed to inspect first-use readiness. */
export function TaskSettings({ controller, desktop, close }: {
  controller: ProcessingController; desktop: boolean; close: () => void;
}) {
  const [tab, setTab] = useState<"engine" | "data">("engine");
  const [refresh, setRefresh] = useState(0);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [workspace, setWorkspace] = useState<ReadResult<WorkspaceStatus>>({ loading: true });
  const [note, setNote] = useState<ReadResult<ComponentStatus>>({ loading: true });
  const [score, setScore] = useState<ReadResult<ComponentStatus>>({ loading: true });
  const [scope, setScope] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [taskLimitGiB,setTaskLimitGiB]=useState("");
  const actionLock = useRef(false);
  const libraryId = controller.state.desktopStatus?.library_id ?? "";
  const libraryRoot = controller.state.desktopStatus?.root ?? "";
  const currentScope = `${libraryId}:${libraryRoot}`;
  useEffect(() => {
    let active = true;
    setScope(currentScope);
    setWorkspace({ loading: true }); setNote({ loading: true }); setScore({ loading: true });
    if (!desktop) return;
    async function read<T>(tool: string, publish: (result: ReadResult<T>) => void) {
      try {
        const value = await controller.libraryRequest<T>(tool, {});
        if (active) publish({ value, loading: false });
        if(active&&tool==="workspace_status"){
          const bytes=(value as WorkspaceStatus).cache_policy?.per_job_limit_bytes;
          if(bytes)setTaskLimitGiB(String(Number(bytes)/1024**3));
        }
      } catch (error) { if (active) publish({ error: message(error), loading: false }); }
    }
    // Each independent reader retains its own failure; one missing component
    // must not hide locations or the other components.
    void read<WorkspaceStatus>("workspace_status", setWorkspace);
    void read<ComponentStatus>("note_backend_status", setNote);
    void read<ComponentStatus>("score_engine_status", setScore);
    return () => { active = false; };
  }, [controller, desktop, currentScope, refresh]);
  async function native(action: string) {
    if (actionLock.current) return;
    actionLock.current = true; setActionPending(true); setActionError(""); setActionNotice("");
    try { await controller.nativeAction(action, { propagateErrors: true }); setRefresh(value => value + 1); }
    catch (error) { if (error instanceof WorkbenchError && error.code === "cancelled") setActionNotice("操作已取消"); else setActionError(message(error)); }
    finally { actionLock.current = false; setActionPending(false); }
  }
  async function saveLimit(){
    if(actionLock.current)return;
    actionLock.current=true;setActionPending(true);setActionError("");setActionNotice("");
    try{
      const gib=Number(taskLimitGiB),bytes=gib*1024**3;
      if(!/^[0-9]+(?:\.[0-9]+)?$/.test(taskLimitGiB)||!Number.isSafeInteger(bytes)||bytes<=0)
        throw new Error("请输入大于0的GiB数值，且须能换算为整数个字节");
      await controller.libraryRequest("workspace_cache_limit",{per_job_limit_bytes:String(bytes)});
      setActionNotice("每任务空间上限已保存，仅用于新任务");setRefresh(value=>value+1);
    }catch(error){setActionError(message(error));}
    finally{actionLock.current=false;setActionPending(false);}
  }
  const statusText = (result: ReadResult<ComponentStatus>) => scope !== currentScope || result.loading ? "正在读取"
    : result.error ? `读取失败：${result.error}` : result.value?.state === "ready"
      ? "组件完整性已确认 · 运行效果待实际任务验证" : `不可用：${result.value?.reason ?? result.value?.state ?? "状态未知"}`;
  const data = scope === currentScope && workspace.value?.library_id === libraryId ? workspace.value : undefined;
  return <ProcessingDialog title="任务与设置" close={close}>
    <div className="task-settings">
      <p>在开始重型处理前准备依赖。已有音频的播放、编排、WAV 和完整工程包不要求安装分离模型。</p>
      {!desktop ? <p role="status">这些设置需要桌面版；当前未连接桌面服务。</p> : <>
        <nav className="settings-tabs" aria-label="设置分类">
          <button aria-pressed={tab === "engine"} onClick={() => setTab("engine")}>依赖与任务</button>
          <button aria-pressed={tab === "data"} onClick={() => setTab("data")}>数据位置</button>
        </nav>
        <div hidden={tab !== "engine"}>
          <EngineSetupPanel controller={controller} onEngineStatus={setEngine} refreshToken={refresh} />
          <section className="settings-section" aria-label="独立组件状态">
            <h3>其他处理组件</h3>
            <dl className="processing-facts">
              <dt>MP4 编码器</dt><dd>{engine?.deployment?.encoder ? engine.deployment.encoder.state === "ready"
                ? "编码器实际探测通过" : `不可用：${engine.deployment.encoder.error?.message ?? engine.deployment.encoder.state}` : "尚未确认"}</dd>
              <dt>音频转录</dt><dd>{statusText(note)}</dd>
              <dt>谱面渲染</dt><dd>{statusText(score)}</dd>
            </dl>
            <button onClick={() => setRefresh(value => value + 1)} disabled={note.loading || score.loading}>刷新组件与位置</button>
            <p className="processing-note">组件存在、自检、实际任务和人工听感分别记录。关闭此窗口不会取消正在执行的后台任务。</p>
          </section>
        </div>
        <section className="settings-section" hidden={tab !== "data"} aria-label="实际数据位置">
          <h3>实际数据位置与当前容量</h3>
          <p>以下为当前程序使用的位置。容量按所在卷读取，共用同一卷的行不能相加；尚未进行实际写入探测，也不代表下一任务的空间保证。</p>
          <button onClick={() => setRefresh(value => value + 1)} disabled={workspace.loading}>刷新位置与容量</button>
          {workspace.error && <p role="alert">位置读取失败：{workspace.error}</p>}
          {!data && !workspace.error && <p role="status">正在读取实际位置…</p>}
          {data && <>
            <small>读取时间：{new Date(data.observed_at).toLocaleString()}</small>
            <dl className="settings-locations">{data.locations.map(location => <div key={location.id}>
              <dt>{location.label}<small>{location.retention === "authoritative" ? "需备份 / 保留" : location.retention === "component" ? "固定组件" : "处理缓存"}</small></dt>
              <dd><code>{location.path}</code><span>{location.exists === false ? "目录尚未创建 · " : location.exists === null ? "目录状态未知 · " : ""}{capacity(location.available_bytes)}</span>
                <small>{location.exists === false ? "现有上级目录" : "目录"}的写权限检查：{location.write_access === "allowed" ? "允许" : location.write_access === "denied" ? "拒绝" : "未知"}；实际写入未验证</small>
                {location.error && <span role="alert">{location.error}</span>}</dd>
            </div>)}</dl>
          </>}
          {data?.cache_error&&<p role="alert">{data.cache_error.message}；新任务保持阻断，请重新选择缓存位置。</p>}
          {data?.cache_policy&&<div className="settings-section">
            <p>新任务缓存：{data.cache_policy.root??"当前素材库的独立缓存目录"}。旧任务仍使用原位置，不自动迁移或删除。</p>
            <button disabled={actionPending} onClick={()=>void native("choose-cache")}>选择新任务缓存位置</button>
            <label>每任务空间上限（GiB）<input aria-label="每任务空间上限（GiB）" inputMode="decimal" value={taskLimitGiB} disabled={actionPending} onChange={event=>setTaskLimitGiB(event.target.value)}/></label>
            <button disabled={actionPending||workspace.loading} onClick={()=>void saveLimit()}>保存任务上限</button>
          </div>}
          <p className="processing-note">任务开始前会按实际磁盘合并预估需求，并保留空间余量；这不是磁盘配额或未来写入保证。转录恢复记录、素材、模型和工程不随缓存设置移动。导出位置在每次任务中选择。</p>
          <div className="processing-actions">
            <button disabled={actionPending} onClick={() => void native("verify-library")}>校验当前素材库</button>
            <button disabled={actionPending} onClick={() => void native("backup-library")}>备份素材库</button>
            <button disabled={actionPending} onClick={() => void native("choose-library")}>选择空素材库位置</button>
          </div>
          <p className="processing-note">切换位置沿用原生文件夹选择与检查流程；已有内容的库需通过备份恢复迁移。</p>
          {actionError && <p role="alert">{actionError}</p>}
          {actionNotice && <p role="status">{actionNotice}</p>}
        </section>
      </>}
    </div>
  </ProcessingDialog>;
}
