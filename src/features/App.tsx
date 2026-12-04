import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  activeBranch,
  timelineEnd,
  working,
  type Category,
} from "../domain/model";
import { WorkbenchController } from "./controller";
import { Sidebar } from "./Sidebar";
import { Inspector } from "./Inspector";
import { Timeline } from "./Timeline";
import { Arrangement, References, VideoPreview } from "./Views";
import { useAudioClock } from "./hooks";
import { ProjectPicker } from "./ProjectPicker";
import { LegacyProjectDialog, NewTaskDialog } from "./NewTaskDialog";
import manifest from "../../package.json";
import {NotesWorkspace} from "./NotesWorkspace";
import { TaskSettings } from "./TaskSettings";
const controller = new WorkbenchController();
export function App() {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const clock = useAudioClock(controller);
  const [view, setView] = useState<"arrange" | "notes" | "video" | "reference">(
    "arrange",
  );
  const [category, setCategory] = useState<Category>("remix");
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [range, setRange] = useState({ start: 0, end: 24 });
  const [dragging, setDragging] = useState(false);
  const pack = useRef<HTMLInputElement>(null);
  const project = state.project;
  useEffect(() => {
    void controller.initialize();
  }, []);
  useEffect(() => {
    const projectInput = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      !!target.closest(".topbar, .editor, .right-sidebar") &&
      !!target.closest("input,textarea,select") &&
      !target.matches('input[type="range"]');
    const input = (e: Event) => {
      if (projectInput(e.target)) controller.noteDraftInput(true);
    };
    const blur = (e: Event) => {
      if (projectInput(e.target))
        setTimeout(() => controller.noteDraftInput(false), 0);
    };
    document.addEventListener("input", input);
    document.addEventListener("focusout", blur);
    return () => {
      document.removeEventListener("input", input);
      document.removeEventListener("focusout", blur);
    };
  }, []);
  useEffect(() => {
    if (project) setCategory(working(project).category);
  }, [project?.id, project?.activeBranchId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]'))
        return;
      if(target.closest('.note-roll,.notes-workspace') && (e.key==='Delete'||e.key==='Backspace'||e.key.toLowerCase()==='s'))return;
      if (
        !controller.state.project ||
        controller.state.busy ||
        newOpen ||
        exportOpen ||
        projectsOpen ||
        settingsOpen
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        controller.run(e.shiftKey ? "history.redo" : "history.undo", {});
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        controller.run("history.redo", {});
      } else if (e.code === "Space") {
        e.preventDefault();
        void controller.playPause();
      } else if (
        e.key.toLowerCase() === "s" &&
        view !== "notes" &&
        !e.ctrlKey &&
        !e.metaKey &&
        controller.state.selectedClipId
      ) {
        e.preventDefault();
        controller.run("timeline.splitClip", {
          clipId: controller.state.selectedClipId,
          atSec: controller.engine.position,
        });
      } else if (
        (e.key === "Delete" || e.key === "Backspace") &&
        view !== "notes" &&
        controller.state.selectedClipId
      ) {
        e.preventDefault();
        controller.run("timeline.deleteClip", {
          clipId: controller.state.selectedClipId,
        });
        controller.selectClip(null);
      }
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (controller.state.saveStatus !== "saved" && controller.state.project) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", unload);
    };
  }, [newOpen, exportOpen, projectsOpen, settingsOpen, view]);
  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files") && project && !settingsOpen) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (project && !settingsOpen && e.dataTransfer.files.length)
          void controller.importAudio(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <i />
            <i />
            <i />
            <i />
          </div>
          <b>声序</b>
          <small>音乐工作台</small>
        </div>
        <button
          className="sidebar-toggle"
          aria-label="展开素材侧栏"
          onClick={() => setLeft(!left)}
        >
          ☰
        </button>
        {project && (
          <>
            <input
              className="project-name"
              aria-label="项目名称"
              key={project.id + project.name}
              defaultValue={project.name}
              onBlur={(e) => {
                if (e.target.value !== project.name)
                  controller.run("project.rename", { name: e.target.value });
              }}
            />
            <span className="branch-tag">⑂ {activeBranch(project).name}</span>
            <button
              className={`save-state ${state.saveStatus}`}
              title={state.saveError || "点击立即保存"}
              onClick={() =>
                void controller.saveNow().catch((e) => controller.report(e))
              }
            >
              <i className="status-dot" />
              {
                {
                  unsaved: "待保存",
                  saving: "保存中",
                  saved: "已保存",
                  failed: "保存失败",
                }[state.saveStatus]
              }
            </button>
            <div className="top-actions">
              <button
                title="撤销 Ctrl+Z"
                aria-label="撤销"
                disabled={
                  !(controller.desktop
                    ? state.canUndo
                    : controller.service.canUndo) || state.busy
                }
                onClick={() => controller.run("history.undo", {})}
              >
                ↶
              </button>
              <button
                title="重做 Ctrl+Shift+Z"
                aria-label="重做"
                disabled={
                  !(controller.desktop
                    ? state.canRedo
                    : controller.service.canRedo) || state.busy
                }
                onClick={() => controller.run("history.redo", {})}
              >
                ↷
              </button>
              <span />
              <button
                disabled={state.busy}
                onClick={() => {
                  setProjectsOpen(true);
                  void controller.refreshProjects();
                }}
              >
                工程
              </button>
              <button disabled={state.busy} onClick={() => setNewOpen(true)}>新建</button>
              <button
                className="primary export-button"
                disabled={state.exporting || state.busy}
                onClick={() => {
                  setRange({ start: 0, end: timelineEnd(working(project)) });
                  setExportOpen(true);
                }}
              >
                导出 WAV ↗
              </button>
            </div>
            <button
              className="sidebar-toggle"
              aria-label="展开属性侧栏"
              onClick={() => setRight(!right)}
            >
              ◫
            </button>
          </>
        )}
        <button className="settings-entry" disabled={state.busy} onClick={() => setSettingsOpen(true)}>任务与设置</button>
      </header>
      {(state.error || state.saveError) && (
        <div className="error-banner" role="alert">
          <span>{state.error || state.saveError}</span>
          <button
            aria-label="关闭错误提示"
            onClick={() => controller.clearError()}
          >
            ×
          </button>
        </div>
      )}
      {project ? (
        <div
          className={`workbench ${left ? "left-collapsed" : ""} ${right ? "right-collapsed" : ""}`}
        >
          {(left || right) && (
            <div
              className={`drawer-scrim ${!right ? "left-only" : ""}`}
              onClick={() => {
                setLeft(false);
                setRight(false);
              }}
            />
          )}
          <aside className={`left-sidebar ${left ? "drawer-open" : ""}`}>
            <Sidebar
              project={project}
              category={category}
              setCategory={(id) => {
                setCategory(id);
                setView(id === "transcribe" ? "notes" : "arrange");
              }}
              controller={controller}
              position={clock.position}
              arrangementEditing={view !== "notes"}
              onNew={() => setNewOpen(true)}
            />
          </aside>
          <main className={`editor${view === "notes" ? " notes-mode" : ""}`}>
            <div className="view-tabs">
              <div>
                <button
                  className={view === "arrange" ? "active" : ""}
                  onClick={() => setView("arrange")}
                >
                  ≋ 编排
                </button>
                <button className={view === "notes" ? "active" : ""} onClick={() => { controller.selectClip(null); setView("notes"); }}>♩ 音符与乐谱</button>
                <button
                  className={view === "video" ? "active" : ""}
                  onClick={() => setView("video")}
                >
                  ▣ 视频预览
                </button>
                <button
                  className={view === "reference" ? "active" : ""}
                  onClick={() => setView("reference")}
                >
                  ▧ 参考素材
                </button>
              </div>
              <small>
                工作副本 <span className="mono">v{project.version}</span>
              </small>
            </div>
            <div
              className={`upper-workspace ${view}`}
              key={`${state.desktopStatus?.library_id ?? "browser"}:${project.id}:${project.activeBranchId}`}
            >
              {view === "arrange" ? (
                <Arrangement
                  project={project}
                  category={category}
                  controller={controller}
                  position={clock.position}
                />
              ) : view === "notes" ? (
                <NotesWorkspace project={project} controller={controller} position={clock.position}/>
              ) : view === "video" ? (
                <VideoPreview
                  project={project}
                  controller={controller}
                  position={clock.position}
                />
              ) : (
                <References project={project} controller={controller} />
              )}
            </div>
            {view !== "notes" && <Timeline
              project={project}
              controller={controller}
              position={clock.position}
              playing={clock.playing}
              selected={state.selectedClipId}
            />}
          </main>
          <aside className={`right-sidebar ${right ? "drawer-open" : ""}`}>
            <Inspector
              project={project}
              selected={state.selectedClipId}
              controller={controller}
            />
          </aside>
        </div>
      ) : (
        <main className="start-screen">
          <div className="start-panel">
            <span className="eyebrow">本地创作空间</span>
            <h1>从一段声音开始</h1>
            <p>
              选择音频、MIDI 或已保存版本，开始改编、校订与演奏编配。
              <br />
              {controller.desktop
                ? "素材与工程保存在本地托管库。"
                : "素材与工程留在你的浏览器。"}
            </p>
            <div className="button-row">
              <button
                className="primary"
                disabled={state.busy}
                onClick={() => setNewOpen(true)}
              >
                新建项目
              </button>
              <button
                disabled={state.busy}
                onClick={() =>
                  void controller.create("合成练习 · 演示工程", "meme", true)
                }
              >
                打开演示工程
              </button>
            </div>
            <small>演示包含 24 秒本地合成素材，非商业歌曲。</small>
            {state.projects.length > 0 && (
              <div className="recent-projects">
                <div className="section-label">本地工程</div>
                {state.projects.map((p) => (
                  <button key={p.id} onClick={() => void controller.open(p.id)}>
                    {p.name}
                    <span className="mono">v{p.version} ↗</span>
                  </button>
                ))}
              </div>
            )}
            <button
              className="link-button"
              onClick={() => pack.current?.click()}
            >
              导入完整工程包
            </button>
            <input
              hidden
              ref={pack}
              type="file"
              accept=".zip"
              onChange={(e) => {
                if (e.target.files?.[0])
                  void controller.importBackup(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </div>
        </main>
      )}
      <footer className="app-footer">
          <span>声序 / {controller.desktop ? manifest.version : "WEB DEV"}</span>
        <span>
          {state.busy ? "正在处理本地素材…" : "本地优先 · 不上传素材"}
        </span>
        <span>
          {controller.desktop
            ? state.desktopStatus?.enabled
              ? "CLI / MCP 接入已启用"
              : "CLI / MCP 接入未启用"
            : "桌面接口未连接"}
        </span>
      </footer>
      {projectsOpen && (
        <ProjectPicker
          state={state}
          controller={controller}
          onClose={() => setProjectsOpen(false)}
        />
      )}
      {settingsOpen && <TaskSettings controller={controller} desktop={controller.desktop} close={() => setSettingsOpen(false)} />}
      {state.busy && (
        <>
          <div className="busy-curtain" />
          <div className="busy-indicator" role="status">
            <i />
            正在处理本地工程…
            {state.importing && (
              <button
                onClick={() =>
                  void controller
                    .libraryRequest("import_cancel")
                    .catch((e) => controller.report(e))
                }
              >
                取消导入
              </button>
            )}
          </div>
        </>
      )}
      {state.exporting && (
        <div className="export-task" role="status">
          <i />
          正在渲染实际音频{" "}
          <button onClick={() => controller.cancelExport()}>取消</button>
        </div>
      )}
      {dragging && (
        <div className="drop-overlay">
          松开以导入本地音频<small>WAV / MP3 · 导入到素材库</small>
        </div>
      )}
      {controller.desktop && state.importResults.length > 0 && (
        <details className="native-import-results">
          <summary>
            导入结果：
            {
              state.importResults.filter((r) => r.status === "imported").length
            }{" "}
            成功 /{" "}
            {state.importResults.filter((r) => r.status === "duplicate").length}{" "}
            重复 /{" "}
            {state.importResults.filter((r) => r.status === "failed").length}{" "}
            失败 /{" "}
            {state.importResults.filter((r) => r.status === "cancelled").length}{" "}
            取消{" "}
            <button onClick={() => controller.clearImportResults()}>
              关闭
            </button>
          </summary>
          {state.importResults.map((r, i) => (
            <div key={i}>
              {r.path} · {r.status}
              {r.error ? ` · ${r.error.message}` : ""}
            </div>
          ))}
        </details>
      )}
      {newOpen && (controller.desktop ? (
        <NewTaskDialog
          desktop={controller.desktop}
          libraryId={state.desktopStatus?.library_id || ""}
          loadLibrarySources={query => controller.intakeLibrarySources(query)}
          loadProjects={() => controller.intakeProjects()}
          loadProject={id => controller.intakeProject(id)}
          chooseLocal={kind => controller.chooseIntakeLocal(kind)}
          onSubmit={intent => controller.startIntake(intent)}
          onReady={result => {
            if (controller.state.project?.id !== result.projectId || controller.state.project.activeBranchId !== result.branchId)
              throw new Error("工程或候选版本已变化，请重新确认创建结果");
            controller.selectClip(null);
            setCategory(result.target);
            setView(result.workspace);
            setNewOpen(false);
          }}
          onClose={() => setNewOpen(false)}
        />
      ) : (
        <LegacyProjectDialog
          onSubmit={async (name, template) => {
            const previousId = controller.state.project?.id;
            await controller.create(name, template);
            const current = controller.state, created = current.project;
            if (!created || created.id === previousId || created.name !== name || working(created).template !== template ||
              current.error || current.saveError || current.saveStatus !== "saved")
              throw new Error(current.error || current.saveError || "创建或保存工程失败，请重试");
            controller.selectClip(null);
            setCategory(working(created).category);
            setView("arrange");
          }}
          onClose={() => setNewOpen(false)}
        />
      ))}
      {exportOpen && (
        <div className="modal-backdrop">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              setExportOpen(false);
              void controller.exportWav(range.start, range.end);
            }}
          >
            <div className="section-label">
              混音导出
              <button
                type="button"
                aria-label="关闭导出"
                onClick={() => setExportOpen(false)}
              >
                ×
              </button>
            </div>
            <p>双声道 PCM WAV · 48 kHz / 16-bit</p>
            <div className="button-row">
              <label className="field">
                <span>起点 / 秒</span>
                <input
                  aria-label="导出起点"
                  type="number"
                  step="0.001"
                  min={0}
                  max={600}
                  value={range.start}
                  onChange={(e) =>
                    setRange({ ...range, start: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field">
                <span>终点 / 秒</span>
                <input
                  aria-label="导出终点"
                  type="number"
                  step="0.001"
                  min={0.001}
                  max={600}
                  value={range.end}
                  onChange={(e) =>
                    setRange({ ...range, end: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <p className="hint">
              根据当前分支实际时间轴混合。静音、独奏、音量与裁剪都会写入音频；超出满幅的样本会被限幅，请留出音量余量。
            </p>
            <button className="wide primary" type="submit">
              渲染并下载 WAV
            </button>
            <small>{controller.desktop ? "MIDI 与谱面请在音符与乐谱页导出；MP4 请在视频页导出。MP3 尚未提供。" : "MP3 / MIDI / 乐谱 / 视频导出尚未接入"}</small>
          </form>
        </div>
      )}
    </div>
  );
}
