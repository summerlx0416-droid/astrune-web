import type { WorkbenchController, WorkbenchState } from "./controller";
export function ProjectPicker({
  state,
  controller,
  onClose,
}: {
  state: WorkbenchState;
  controller: WorkbenchController;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <div className="section-label">
          本地工程
          <button aria-label="关闭工程列表" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="recent-projects">
          {state.projects.map((p) => (
            <button
              key={p.id}
              disabled={state.busy}
              onClick={async () => {
                onClose();
                await controller.open(p.id);
              }}
            >
              {p.name}
              <span className="mono">v{p.version} ↗</span>
            </button>
          ))}
        </div>
        <p className="hint">
          {controller.desktop
            ? "切换前保存当前工程；工程与音频保存在本地素材库。请用完整工程包或素材库备份保留历史和声音。"
            : "切换前保存当前工程；旧工程保留。清理浏览器数据会移除本地工程，请用完整工程包备份。"}
        </p>
      </div>
    </div>
  );
}
