import { useEffect, useState } from "react";
import { clipFades, working, type Clip, type Project } from "../domain/model";
import type { WorkbenchController } from "./controller";
import { formatTime } from "./hooks";
import type { EngineStatus } from "../storage/processing";
export function NumberField({
  label,
  value,
  onCommit,
  min = 0,
  max = 600,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        aria-label={label}
        className="mono"
        key={value}
        type="number"
        min={min}
        max={max}
        step="0.01"
        defaultValue={Number(value.toFixed(4))}
        onBlur={(e) => {
          const n = e.target.value === "" ? Number.NaN : Number(e.target.value);
          if (n !== value) {
            onCommit(n);
            e.target.value = String(Number(value.toFixed(4)));
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function Inspector({
  project,
  selected,
  controller,
}: {
  project: Project;
  selected: string | null;
  controller: WorkbenchController;
}) {
  const [tab, setTab] = useState<"edit" | "agent" | "history">("edit");
  const comp = working(project);
  const clip = comp.tracks
    .flatMap((t) => t.clips)
    .find((c) => c.id === selected);
  const [snapshotName, setSnapshotName] = useState("");
  const [branchNames, setBranchNames] = useState<Record<string, string>>({});
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [engineError, setEngineError] = useState("");
  const fades = clip ? clipFades(clip) : null;
  useEffect(() => {
    if (tab !== "agent" || !controller.desktop) return;
    let current = true;
    void controller
      .libraryRequest<EngineStatus>("engine_status", {})
      .then((status) => {
        if (current) {
          setEngineStatus(status);
          setEngineError("");
        }
      })
      .catch((error) => {
        if (current) {
          setEngineStatus(null);
          setEngineError(
            error instanceof Error ? error.message : String(error),
          );
        }
      });
    return () => {
      current = false;
    };
  }, [tab, controller, controller.state.library.generation]);
  function setFades(patch: { fadeInSec?: number; fadeOutSec?: number }) {
    if (!clip || !fades) return;
    controller.run("timeline.setFades", {
      clipId: clip.id,
      ...fades,
      ...patch,
    });
  }
  const trim = (patch: Partial<Clip>) =>
    clip &&
    controller.run("timeline.trimClip", {
      clipId: clip.id,
      startSec: clip.startSec,
      sourceOffsetSec: clip.sourceOffsetSec,
      durationSec: clip.durationSec,
      ...patch,
    });
  return (
    <>
      <div className="inspector-tabs">
        <button
          className={tab === "edit" ? "active" : ""}
          onClick={() => setTab("edit")}
        >
          属性
        </button>
        <button
          className={tab === "agent" ? "active" : ""}
          onClick={() => setTab("agent")}
        >
          Agent
        </button>
        <button
          className={tab === "history" ? "active" : ""}
          onClick={() => setTab("history")}
        >
          版本
        </button>
      </div>
      <div className="inspector-content">
        {tab === "edit" && (
          <>
            <section>
              <div className="section-label">
                所选片段<span className="mono">CLIP</span>
              </div>
              {clip ? (
                <>
                  <h3 title={clip.name}>{clip.name}</h3>
                  <NumberField
                    label="工程开始位置 / 秒"
                    value={clip.startSec}
                    onCommit={(v) =>
                      controller.run("timeline.moveClip", {
                        clipId: clip.id,
                        startSec: v,
                      })
                    }
                  />
                  <NumberField
                    label="源文件偏移 / 秒"
                    value={clip.sourceOffsetSec}
                    onCommit={(v) => trim({ sourceOffsetSec: v })}
                  />
                  <NumberField
                    label="播放时长 / 秒"
                    value={clip.durationSec}
                    onCommit={(v) => trim({ durationSec: v })}
                    min={0.001}
                  />
                  <label className="field">
                    <span>所属音轨</span>
                    <select
                      value={
                        comp.tracks.find((t) =>
                          t.clips.some((c) => c.id === clip.id),
                        )!.id
                      }
                      onChange={(e) =>
                        controller.run("timeline.moveClip", {
                          clipId: clip.id,
                          startSec: clip.startSec,
                          trackId: e.target.value,
                        })
                      }
                    >
                      {comp.tracks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <NumberField
                    label="片段淡入 / 秒"
                    value={fades!.fadeInSec}
                    onCommit={(value) => setFades({ fadeInSec: value })}
                    max={Math.max(0, clip.durationSec - fades!.fadeOutSec)}
                  />
                  <NumberField
                    label="片段淡出 / 秒"
                    value={fades!.fadeOutSec}
                    onCommit={(value) => setFades({ fadeOutSec: value })}
                    max={Math.max(0, clip.durationSec - fades!.fadeInSec)}
                  />
                  <p className="hint">
                    片段引用原音频；淡入与淡出总时长不能超过片段时长。切分沿用原片段淡化，修改以上时长会从当前片段两端重新计时。
                  </p>
                </>
              ) : (
                <div className="empty-note">
                  选择时间轴上的片段
                  <br />
                  调整位置、偏移与播放长度
                </div>
              )}
            </section>
            <section>
              <div className="section-label">
                制作需求<span>可编辑</span>
              </div>
              <NumberField
                label="目标时长 / 秒"
                value={comp.brief.targetSec}
                onCommit={(v) =>
                  controller.run("brief.update", {
                    brief: { ...comp.brief, targetSec: v },
                  })
                }
                min={1}
              />
              {(
                [
                  ["keep", "必须保留"],
                  ["allowed", "允许修改"],
                  ["forbidden", "禁止修改"],
                  ["structure", "结构备注"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="field">
                  <span>{label}</span>
                  <textarea
                    aria-label={label}
                    key={comp.brief[key]}
                    defaultValue={comp.brief[key]}
                    onBlur={(e) => {
                      if (e.target.value !== comp.brief[key])
                        controller.run("brief.update", {
                          brief: { ...comp.brief, [key]: e.target.value },
                        });
                    }}
                  />
                </label>
              ))}
            </section>
          </>
        )}
        {tab === "agent" && (
          <>
            <section>
              <div className="section-label">能力状态</div>
              <div className="backend-state">
                <i className="status-dot" />
                {controller.desktop
                  ? controller.state.desktopStatus?.enabled
                    ? "本机 CLI / MCP 已启用"
                    : "本机 CLI / MCP 未启用"
                  : "桌面接入未连接"}
              </div>
              <p className="hint">
                从素材详情发起算法分析、确定性处理或 AI
                音源分离；引擎能力以本机服务返回的状态为准。
              </p>
              {engineError && (
                <p className="hint">引擎状态读取失败：{engineError}</p>
              )}
              {[
                ["音频剪辑 / 多轨播放", "可用"],
                ["WAV / 完整工程包", "可用"],
                ["9:16 同步预览", "可用"],
                [
                  "已处理声音回库",
                  controller.desktop ? "桌面入口" : "桌面未连接",
                ],
                [
                  "算法节奏分析",
                  controller.desktop
                    ? engineStatus?.capabilities.includes("analyze")
                      ? "可用"
                      : engineStatus
                        ? "引擎未就绪"
                        : "待查询引擎"
                    : "桌面未连接",
                ],
                [
                  "AI 人声 / 伴奏分离",
                  controller.desktop
                    ? engineStatus?.capabilities.includes("separate")
                      ? "可用"
                      : engineStatus
                        ? "模型或自检未就绪"
                        : "待查询引擎"
                    : "桌面未连接",
                ],
                ["原曲转录", controller.desktop?'音符工作区查看后端':'桌面未连接'],
                ["熟歌轻量重编方案", controller.desktop?'改编入口':'桌面未连接'],
                ["工程视频编码",controller.desktop?'固定版本导出':'桌面未连接'],
                ["任意风格重制 / 自动字幕", "未接入"],
              ].map(([name, status]) => (
                <div key={name} className="capability">
                  <span>{name}</span>
                  <small className={status === "可用" ? "available" : ""}>
                    {status}
                  </small>
                </div>
              ))}
            </section>
            <section>
              <div className="section-label">
                任务记录<span>真实本地事件</span>
              </div>
              {controller.state.tasks
                .slice()
                .reverse()
                .map((t) => (
                  <div key={t.id} className="task-record">
                    <div>
                      <b>{t.label}</b>
                      <small className={t.status}>
                        {
                          {
                            running: "执行中",
                            done: "完成",
                            failed: "失败",
                            cancelled: "已取消",
                          }[t.status]
                        }
                      </small>
                    </div>
                    <time>{new Date(t.at).toLocaleTimeString("zh-CN")}</time>
                    {t.detail && <p>{t.detail}</p>}
                  </div>
                ))}
            </section>
            <section>
              <div className="section-label">
                修改记录<span>来源可追溯</span>
              </div>
              {project.changes
                .slice(-15)
                .reverse()
                .map((c) => (
                  <div className="change-record" key={c.commandId}>
                    <code>{c.command}</code>
                    <span>
                      v{c.version} ·{" "}
                      {
                        { user: "人工", template: "模板", agent: "Agent" }[
                          c.source
                        ]
                      }
                    </span>
                  </div>
                ))}
            </section>
          </>
        )}
        {tab === "history" && (
          <>
            <section>
              <div className="section-label">
                命名快照<span>不可变版本</span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name =
                    snapshotName || `快照 ${project.revisions.length + 1}`;
                  controller.run("revision.snapshot", { name });
                  setSnapshotName("");
                }}
              >
                <label className="field">
                  <span>快照名称</span>
                  <input
                    aria-label="快照名称"
                    value={snapshotName}
                    placeholder="例如：第一版剪辑"
                    onChange={(e) => setSnapshotName(e.target.value)}
                  />
                </label>
                <button className="wide primary" type="submit">
                  保存命名快照
                </button>
              </form>
              <p className="hint">
                快照复用原素材。从快照创建分支或恢复为新版本，保留旧版本。
              </p>
            </section>
            {project.revisions
              .slice()
              .reverse()
              .map((r) => (
                <section key={r.id} className="revision">
                  <h3>{r.name}</h3>
                  <small>
                    {new Date(r.createdAt).toLocaleString("zh-CN")} ·{" "}
                    {r.kind === "restored" ? "恢复版本" : "快照"}
                  </small>
                  <p className="mono">
                    {formatTime(
                      Math.max(
                        0,
                        ...r.composition.tracks.flatMap((t) =>
                          t.clips.map((c) => c.startSec + c.durationSec),
                        ),
                      ),
                    )}{" "}
                    · {r.composition.tracks.length} tracks
                  </p>
                  <input
                    aria-label={`从 ${r.name} 创建的分支名称`}
                    placeholder="新分支名称"
                    value={branchNames[r.id] ?? ""}
                    onChange={(e) =>
                      setBranchNames({ ...branchNames, [r.id]: e.target.value })
                    }
                  />
                  <div className="button-row">
                    <button
                      onClick={() =>
                        controller.run("revision.branch", {
                          revisionId: r.id,
                          name: branchNames[r.id] || `${r.name} 分支`,
                        })
                      }
                    >
                      创建分支
                    </button>
                    <button
                      onClick={() =>
                        controller.run("revision.restore", {
                          revisionId: r.id,
                          name: `${r.name} 恢复 ${project.revisions.length + 1}`,
                        })
                      }
                    >
                      恢复为新版本
                    </button>
                  </div>
                </section>
              ))}
            {!project.revisions.length && (
              <div className="empty-note">
                尚无快照
                <br />
                先给当前工作副本留下一个版本
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
