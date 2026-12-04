import { useRef, useState } from "react";
import {
  LIMITS,
  timelineEnd,
  type Project,
  type Revision,
} from "../domain/model";
import {
  ProcessingDialog,
  ProcessingTasks,
  seconds,
  useProcessingJobs,
  type ProcessingController,
} from "./AudioProcessingPanel";
import "./processing.css";

interface FrozenSource {
  projectId: string;
  projectName: string;
  revision: Revision;
}

export function RenderToLibrary({
  controller,
  project,
}: {
  controller: ProcessingController;
  project: Project;
}) {
  const [open, setOpen] = useState(false);
  const [frozen, setFrozen] = useState<FrozenSource | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [trackIds, setTrackIds] = useState<string[]>([]);
  const [routing, setRouting] = useState<"respect" | "selected">("respect");
  const [busGain, setBusGain] = useState(1);
  const [name, setName] = useState(`${project.name.slice(0, 150)} · 处理混音`);
  const inFlight = useRef(false);
  const jobs = useProcessingJobs(controller, async () => {
    await controller.refreshLibrary();
  });
  const tracks = frozen?.revision.composition.tracks ?? [];
  const hasSolo = tracks.some((track) => track.solo);
  const selectedTracks = tracks.filter((track) => trackIds.includes(track.id));
  const includedTracks = selectedTracks.filter(
    (track) =>
      routing === "selected" || (!track.mute && (!hasSolo || track.solo)),
  );
  const validRange =
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start &&
    end <= LIMITS.projectSec;
  const validGain = Number.isFinite(busGain) && busGain >= 0 && busGain <= 2;

  async function action(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      controller.report(failure);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  async function freeze() {
    const source = controller.state.project;
    if (!source || source.id !== project.id)
      throw new Error("当前工程已切换，请从当前时间轴重新打开保存入口。");
    const revisionId = await controller.run("revision.snapshot", {
      name: "保存已处理声音 · 固定来源",
    });
    if (typeof revisionId !== "string")
      throw new Error("未能保存固定快照；请检查工程冲突或保存错误后重试。");
    const latest = controller.state.project;
    if (!latest || latest.id !== source.id)
      throw new Error(
        "冻结时工程已切换，未提交渲染。已保存的快照仍保留在来源工程。",
      );
    const revision = latest.revisions.find((item) => item.id === revisionId);
    if (!revision)
      throw new Error("服务返回的固定快照不在当前工程中，未提交渲染。");
    const fixed = structuredClone(revision);
    setFrozen({
      projectId: source.id,
      projectName: source.name,
      revision: fixed,
    });
    setStart(0);
    setEnd(timelineEnd(fixed.composition));
    setTrackIds(fixed.composition.tracks.map((track) => track.id));
    setBusGain(fixed.composition.masterGain ?? 1);
    setName(`${source.name.slice(0, 150)} · 处理混音`);
  }
  async function render() {
    if (
      !frozen ||
      !validRange ||
      !validGain ||
      !includedTracks.length ||
      !name.trim()
    )
      throw new Error("请检查固定版本、选区、可听轨道、总线增益和名称。");
    await jobs.submit(
      "asset_from_render",
      {
        project_id: frozen.projectId,
        revision_id: frozen.revision.id,
        start_sec: start,
        end_sec: end,
        track_ids: trackIds,
        routing,
        bus_gain: busGain,
        name: name.trim(),
      },
      `固定快照混音回库 · ${name.trim()}`,
    );
  }
  function close() {
    controller.stopPreview();
    setOpen(false);
  }
  const results = jobs.entries.filter(
    (entry) => entry.job.status === "succeeded",
  );

  return (
    <>
      <button
        data-testid="render-to-library"
        disabled={!window.shengxu}
        onClick={() => {
          setOpen(true);
          if (!frozen) void action(freeze);
        }}
      >
        保存已处理声音{jobs.active ? " · 处理中" : ""}
      </button>
      {open && (
        <ProcessingDialog title="保存已处理声音到素材库" close={close}>
          <p>将固定版本的实际混音生成新声音，保存到同一个素材库。</p>
          <div className="processing-actions">
            <button
              disabled={pending || jobs.active}
              onClick={() => void action(freeze)}
            >
              冻结当前工程的新快照
            </button>
          </div>
          {!frozen && (
            <p className="processing-note">
              {pending ? "正在保存来源快照…" : "尚未冻结来源，无法提交渲染。"}
            </p>
          )}
          {frozen && (
            <>
              <dl className="processing-facts">
                <dt>来源工程</dt>
                <dd>{frozen.projectName}</dd>
                <dt>固定快照</dt>
                <dd>
                  {frozen.revision.name}
                  <br />
                  <code>{frozen.revision.id}</code>
                </dd>
                <dt>冻结时间</dt>
                <dd>
                  {new Date(frozen.revision.createdAt).toLocaleString("zh-CN")}
                </dd>
                <dt>来源分支</dt>
                <dd>
                  <code>{frozen.revision.branchId}</code>
                </dd>
                <dt>声音末端</dt>
                <dd>
                  {seconds(timelineEnd(frozen.revision.composition))} 工程秒
                </dd>
              </dl>
              {controller.state.project?.id !== frozen.projectId && (
                <p className="processing-note">
                  当前已切换工程；此处继续使用以上来源工程与固定快照。
                </p>
              )}
              <fieldset
                className="processing-plan"
                disabled={pending || jobs.active}
              >
                <legend>渲染计划</legend>
                <label className="processing-field">
                  新素材名称
                  <input
                    aria-label="已处理声音名称"
                    maxLength={180}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <div className="processing-fields">
                  <label>
                    工程起点 / 秒
                    <input
                      aria-label="混音回库起点"
                      type="number"
                      min="0"
                      max={LIMITS.projectSec}
                      step="0.01"
                      value={start}
                      onChange={(event) => setStart(Number(event.target.value))}
                    />
                  </label>
                  <label>
                    工程终点 / 秒
                    <input
                      aria-label="混音回库终点"
                      type="number"
                      min="0"
                      max={LIMITS.projectSec}
                      step="0.01"
                      value={end}
                      onChange={(event) => setEnd(Number(event.target.value))}
                    />
                  </label>
                </div>
                {!validRange && (
                  <p role="alert" className="processing-error">
                    选区须在 0–{LIMITS.projectSec} 工程秒内，终点大于起点。
                  </p>
                )}
                <label className="processing-field">
                  静音 / 独奏规则
                  <select
                    aria-label="混音回库轨道规则"
                    value={routing}
                    onChange={(event) =>
                      setRouting(event.target.value as "respect" | "selected")
                    }
                  >
                    <option value="respect">遵循固定快照的静音与独奏</option>
                    <option value="selected">
                      只用选中轨道，忽略静音与独奏
                    </option>
                  </select>
                </label>
                <p className="processing-note">
                  {routing === "respect"
                    ? "独奏依据整个固定快照；先按静音/独奏过滤，再取所选轨道。"
                    : "所选轨道都参与渲染；仍使用各轨道保存的实际增益。"}
                </p>
                <div
                  className="processing-track-list"
                  aria-label="明确选择渲染轨道"
                >
                  {tracks.map((track) => (
                    <label className="processing-track" key={track.id}>
                      <input
                        type="checkbox"
                        aria-label={`渲染轨道 ${track.name}`}
                        checked={trackIds.includes(track.id)}
                        onChange={(event) =>
                          setTrackIds((current) =>
                            event.target.checked
                              ? [...current, track.id]
                              : current.filter((id) => id !== track.id),
                          )
                        }
                      />
                      <span>
                        <strong>{track.name}</strong>
                        <small>
                          增益 {track.gain.toFixed(2)} · {track.clips.length}{" "}
                          个片段{track.mute ? " · 静音" : ""}
                          {track.solo ? " · 独奏" : ""}
                        </small>
                      </span>
                      <em>
                        {includedTracks.some((item) => item.id === track.id)
                          ? "纳入"
                          : "排除"}
                      </em>
                    </label>
                  ))}
                </div>
                <label className="processing-field">
                  总线增益 / 线性 0–2
                  <input
                    aria-label="混音回库总线增益"
                    type="number"
                    min="0"
                    max="2"
                    step="0.01"
                    value={busGain}
                    onChange={(event) => setBusGain(Number(event.target.value))}
                  />
                </label>
              </fieldset>
              <div
                className="processing-summary"
                data-testid="render-to-library-summary"
              >
                <strong>本次最终摘要</strong>
                <p>
                  {seconds(start)}–{seconds(end)} 工程秒 ·{" "}
                  {seconds(end - start)} 秒 · 总线增益 {busGain}
                </p>
                <p>
                  实际纳入：
                  {includedTracks.length
                    ? includedTracks
                        .map(
                          (track) =>
                            `${track.name}（增益 ${track.gain.toFixed(2)}）`,
                        )
                        .join("、")
                    : "无可听轨道"}
                </p>
                <p>
                  轨道规则：
                  {routing === "respect"
                    ? "遵循固定静音 / 独奏"
                    : "只用所选，忽略静音 / 独奏"}
                </p>
                <p>
                  使用固定版本中的裁剪、源偏移、片段位置、增益、短淡入/淡出及有限 EQ、混响、延迟和包络。先处理完整片段再取选区，保留滤波与延迟历史；尾音止于效果允许范围。
                </p>
                <p>
                  需继续切分或裁剪效果片段时，选择该轨并保存完整片段，再将新声音拖入普通工程。同轨重叠片段会一起保存。新声音已包含效果，原候选和参数保留；新轨与总线设为 1、新片段淡入淡出设为 0，可保持原声音。
                </p>
                <p>
                  快照 <code>{frozen.revision.id}</code>
                  ；后续编辑另存，不改变本次输入。
                </p>
              </div>
              <button
                className="primary"
                data-testid="submit-render-to-library"
                disabled={
                  pending ||
                  jobs.active ||
                  !validRange ||
                  !validGain ||
                  !includedTracks.length ||
                  !name.trim()
                }
                onClick={() => void action(render)}
              >
                按摘要生成并回库
              </button>
            </>
          )}
          {error && (
            <p className="processing-error" role="alert">
              {error}
            </p>
          )}
          <ProcessingTasks
            entries={jobs.entries}
            error={jobs.error}
            pending={pending}
            cancel={(id) => void action(() => jobs.cancel(id))}
            retry={(entry) => void action(() => jobs.retry(entry))}
          />
          {results.map((entry) => (
            <div className="processing-result" key={entry.job.job_id}>
              <strong>
                {entry.job.result?.assets?.length
                  ? "已处理声音已登记入库"
                  : "任务完成，但未返回可用素材"}
              </strong>
              {entry.job.result?.assets?.map((asset) => (
                <div key={asset.revision_id}>
                  <p>
                    {asset.name} · {seconds(asset.duration_sec)} 秒 ·{" "}
                    {asset.sample_rate} Hz / {asset.channels} 声道
                  </p>
                  <code>{asset.revision_id}</code>
                  <div className="processing-actions">
                    <button
                      disabled={pending || asset.availability !== "available"}
                      onClick={() =>
                        void action(async () => {
                          controller.stopPreview();
                          await controller.previewAsset(
                            asset,
                            0,
                            Math.min(30, asset.duration_sec),
                          );
                        })
                      }
                    >
                      ▷ 试听新声音{asset.duration_sec > 30 ? "前 30 秒" : ""}
                    </button>
                    <button onClick={() => controller.stopPreview()}>
                      ■ 停止
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
          <p className="processing-note">
            原始选区切片仍从素材详情保存；此入口生成实际处理后的新音频。任务排队或运行中不会报告回库成功。
          </p>
        </ProcessingDialog>
      )}
    </>
  );
}
