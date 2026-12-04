import { useRef } from "react";
import {
  activeBranch,
  working,
  type Category,
  type Project,
} from "../domain/model";
import type { WorkbenchController } from "./controller";
import { Waveform } from "./Waveform";
import { LibraryPanel } from "./LibraryPanel";
export const categories: {
  id: Category;
  icon: string;
  name: string;
  status: string;
}[] = [
  { id: "remix", icon: "≋", name: "热歌改编", status: "本地编辑" },
  { id: "transcribe", icon: "♩", name: "原曲转录", status: "音符工作区" },
  { id: "game", icon: "⌘", name: "游戏乐谱", status: "独立候选" },
  { id: "guzheng", icon: "≡", name: "古筝改编", status: "弦位 / 简谱" },
  { id: "piano", icon: "▥", name: "钢琴改编", status: "独立候选" },
];
export function Sidebar({
  project,
  category,
  setCategory,
  controller,
  position,
  arrangementEditing = true,
  onNew,
}: {
  project: Project;
  category: Category;
  setCategory: (id: Category) => void;
  controller: WorkbenchController;
  position: number;
  arrangementEditing?: boolean;
  onNew: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pack = useRef<HTMLInputElement>(null);
  const branch = activeBranch(project);
  return (
    <>
      <div className="sidebar-heading">
        <span>创作空间</span>
        <button aria-label="新建工程" onClick={onNew}>
          ＋
        </button>
      </div>
      <nav className="category-nav">
        {categories.map((c) => (
          <button
            key={c.id}
            className={category === c.id ? "active" : ""}
            onClick={() => setCategory(c.id)}
          >
            <i>{c.icon}</i>
            <span>{c.name}</span>
            <small>{c.status}</small>
          </button>
        ))}
      </nav>
      {controller.desktop ? (
        <>
          <input
            hidden
            type="file"
            multiple
            accept="audio/*,.wav,.mp3"
            data-testid="audio-input"
            onChange={(e) => {
              if (e.target.files)
                void controller.importAudio(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
          <LibraryPanel
            controller={controller}
            project={project}
            position={position}
            arrangementEditing={arrangementEditing}
          />
        </>
      ) : (
        <>
          <div className="sidebar-heading">
            <span>
              素材库 <small>{Object.keys(project.assets).length}</small>
            </span>
            <button
              disabled={controller.state.busy}
              onClick={() => input.current?.click()}
            >
              导入
            </button>
          </div>
          <input
            hidden
            ref={input}
            type="file"
            accept="audio/*,.wav,.mp3"
            multiple
            data-testid="audio-input"
            onChange={(e) => {
              if (e.target.files)
                void controller.importAudio(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
          <details className="import-limits">
            <summary>
              导入限制 · {controller.state.importLimits.fileMiB} MiB /{" "}
              {controller.state.importLimits.audioSec}s
            </summary>
            <label>
              文件 MiB
              <input
                aria-label="导入文件上限 MiB"
                type="number"
                min="1"
                max="64"
                defaultValue={controller.state.importLimits.fileMiB}
                onBlur={(e) =>
                  controller.setImportLimits({
                    ...controller.state.importLimits,
                    fileMiB: Number(e.target.value),
                  })
                }
              />
            </label>
            <label>
              时长 秒
              <input
                aria-label="导入时长上限 秒"
                type="number"
                min="1"
                max="300"
                defaultValue={controller.state.importLimits.audioSec}
                onBlur={(e) =>
                  controller.setImportLimits({
                    ...controller.state.importLimits,
                    audioSec: Number(e.target.value),
                  })
                }
              />
            </label>
          </details>
          <div className="asset-list">
            {Object.values(project.assets)
              .filter((a) => a.kind === "audio")
              .map((a) => (
                <div
                  key={a.id}
                  className="asset-item"
                  draggable={arrangementEditing}
                  onDragStart={(e) =>
                    e.dataTransfer.setData("application/x-shengxu-asset", a.id)
                  }
                >
                  <div className="asset-title">
                    <span title={a.name}>{a.name}</span>
                    <button
                      disabled={!arrangementEditing}
                      aria-label={`添加 ${a.name} 到音轨`}
                      title="添加到所选音轨的播放头位置"
                      onClick={async () => {
                        const trackId =
                          controller.state.selectedTrackId ??
                          working(project).tracks[0].id;
                        const id = await controller.run("timeline.addClip", {
                          trackId,
                          assetId: a.id,
                          startSec: position,
                        });
                        if (typeof id === "string") controller.selectClip(id);
                      }}
                    >
                      ＋
                    </button>
                  </div>
                  <Waveform peaks={a.peaks} />
                  <small className="mono">
                    {a.durationSec.toFixed(2)}s · {a.channels}ch ·{" "}
                    {(a.sampleRate / 1000).toFixed(1)}k
                  </small>
                </div>
              ))}
            {!Object.keys(project.assets).length && (
              <div className="empty-note">
                拖入 WAV / MP3
                <br />
                先导入素材，再添加片段
              </div>
            )}
          </div>
        </>
      )}
      <div className="sidebar-heading">
        <span>工程分支</span>
        <small className="mono">{project.branches.length}</small>
      </div>
      <div className="branch-list">
        {project.branches.map((b) => (
          <button
            key={b.id}
            className={b.id === branch.id ? "active" : ""}
            onClick={() => controller.run("branch.switch", { branchId: b.id })}
          >
            <span>⑂</span>
            <span>
              {b.name}
              <small>
                {b.status === "configuration"
                  ? "配置分支 · 无算法结果"
                  : "可编辑工作副本"}
              </small>
            </span>
            {b.id === branch.id && <i />}
          </button>
        ))}
      </div>
      <div className="sidebar-bottom">
        <button onClick={() => void controller.exportBackup()}>
          导出完整工程包
        </button>
        <button
          disabled={controller.state.busy}
          onClick={() => pack.current?.click()}
        >
          导入工程包
        </button>
        <input
          hidden
          ref={pack}
          type="file"
          accept=".zip"
          data-testid="package-input"
          onChange={(e) => {
            if (e.target.files?.[0])
              void controller.importBackup(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <small>
          {controller.desktop ? "素材保存在本地托管库" : "素材仅保存在此浏览器"}
          <br />
          工程包包含原始音频，适合备份
        </small>
      </div>
    </>
  );
}
