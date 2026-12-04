import { useEffect, useRef, useState, type FormEvent } from "react";
import { TEMPLATES, type Category, type Project, type Template } from "../domain/model";
import {
  TASK_TARGETS,
  taskAssetIssue,
  taskRevisionIssue,
  type TaskIntakeIntent,
  type TaskIntakeReady,
  type TaskIntakeSource,
} from "../domain/task-intake";
import type { LibraryAsset } from "../storage/desktop";

export interface NewTaskDialogProps {
  desktop: boolean;
  libraryId: string;
  loadLibrarySources: (query: string) => Promise<LibraryAsset[]>;
  loadProjects: () => Promise<Array<{ id: string; name: string }>>;
  loadProject: (projectId: string) => Promise<Project>;
  chooseLocal: (kind: "audio" | "midi") => Promise<LibraryAsset | null>;
  onSubmit: (intent: TaskIntakeIntent) => Promise<TaskIntakeReady>;
  onReady: (result: TaskIntakeReady) => void;
  onClose: () => void;
}

type SourceMode = "local" | "library" | "projectRevision";
type BoundAsset = { libraryId: string; epoch: number; asset: LibraryAsset };
type BoundProject = { libraryId: string; epoch: number; project: Project };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Source selection never activates a project. Only a confirmed ready reply may navigate. */
export function NewTaskDialog(props: NewTaskDialogProps) {
  const { desktop, libraryId } = props;
  const callbacks = useRef(props);
  callbacks.current = props;
  const live = useRef(false);
  const currentLibrary = useRef(libraryId);
  const scopeEpoch = useRef(0);
  if (currentLibrary.current !== libraryId) {
    currentLibrary.current = libraryId;
    ++scopeEpoch.current;
  }
  const pickerRequest = useRef(0);
  const assetsRequest = useRef(0);
  const pickerLock = useRef(false);
  const submitLock = useRef(false);
  const intentRef = useRef<TaskIntakeIntent | null>(null);
  const [name, setName] = useState("未命名工程");
  const [target, setTarget] = useState<Category>("remix");
  const [template, setTemplate] = useState<Template>("meme");
  const [sourceMode, setSourceMode] = useState<SourceMode>("local");
  const [assetSelection, setAssetSelection] = useState<BoundAsset | null>(null);
  const [query, setQuery] = useState("");
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [assetsEpoch, setAssetsEpoch] = useState(-1);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetsError, setAssetsError] = useState("");
  const [assetsRetry, setAssetsRetry] = useState(0);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [projectsEpoch, setProjectsEpoch] = useState(-1);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState("");
  const [projectsRetry, setProjectsRetry] = useState(0);
  const [projectId, setProjectId] = useState("");
  const [projectSelection, setProjectSelection] = useState<BoundProject | null>(null);
  const [projectLoading, setProjectLoading] = useState(false);
  const [projectError, setProjectError] = useState("");
  const [projectRetry, setProjectRetry] = useState(0);
  const [revisionId, setRevisionId] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickerMessage, setPickerMessage] = useState("");
  const [pickerError, setPickerError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const available = desktop && !!libraryId;
  const locked = submitting || picking;
  const libraryAssets = assetsEpoch === scopeEpoch.current ? assets : [];
  const libraryProjects = projectsEpoch === scopeEpoch.current ? projects : [];
  const selectedAsset = assetSelection?.libraryId === libraryId && assetSelection.epoch === scopeEpoch.current ? assetSelection.asset : null;
  const selectedProject = projectSelection?.libraryId === libraryId && projectSelection.epoch === scopeEpoch.current && projectSelection.project.id === projectId
    ? projectSelection.project : null;
  const selectedRevision = selectedProject?.revisions.find(revision => revision.id === revisionId);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; ++pickerRequest.current; };
  }, []);

  useEffect(() => {
    // A source from a previous library must never become an input to the new one.
    ++pickerRequest.current;
    ++assetsRequest.current;
    pickerLock.current = false;
    intentRef.current = null;
    setAssetSelection(null);
    setAssets([]);
    setProjects([]);
    setProjectId("");
    setProjectSelection(null);
    setRevisionId("");
    setPicking(false);
    setPickerMessage("");
    setPickerError("");
    setSubmitError("");
  }, [libraryId]);

  useEffect(() => {
    if (!available || sourceMode !== "library") return;
    let current = true;
    const epoch = scopeEpoch.current;
    const request = ++assetsRequest.current;
    setAssetsLoading(true);
    setAssetsError("");
    const timer = setTimeout(() => {
      void callbacks.current.loadLibrarySources(query).then(items => {
        if (current && scopeEpoch.current === epoch && assetsRequest.current === request) { setAssets(items); setAssetsEpoch(epoch); }
      }).catch(error => {
        if (current && scopeEpoch.current === epoch && assetsRequest.current === request) setAssetsError(errorText(error));
      }).finally(() => {
        if (current && scopeEpoch.current === epoch && assetsRequest.current === request) setAssetsLoading(false);
      });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [available, libraryId, sourceMode, query, assetsRetry]);

  useEffect(() => {
    if (!available || sourceMode !== "projectRevision") return;
    let current = true;
    const epoch = scopeEpoch.current;
    setProjectsLoading(true);
    setProjectsError("");
    void callbacks.current.loadProjects().then(items => {
      if (current && scopeEpoch.current === epoch) { setProjects(items); setProjectsEpoch(epoch); }
    }).catch(error => {
      if (current && scopeEpoch.current === epoch) setProjectsError(errorText(error));
    }).finally(() => {
      if (current && scopeEpoch.current === epoch) setProjectsLoading(false);
    });
    return () => { current = false; };
  }, [available, libraryId, sourceMode, projectsRetry]);

  useEffect(() => {
    if (!available || sourceMode !== "projectRevision" || !projectId) return;
    let current = true;
    const epoch = scopeEpoch.current;
    setProjectLoading(true);
    setProjectError("");
    void callbacks.current.loadProject(projectId).then(project => {
      if (project.id !== projectId) throw new Error("读取的工程与选择不一致，请重新读取");
      if (current && scopeEpoch.current === epoch) setProjectSelection({ libraryId, epoch, project });
    }).catch(error => {
      if (current && scopeEpoch.current === epoch) setProjectError(errorText(error));
    }).finally(() => {
      if (current && scopeEpoch.current === epoch) setProjectLoading(false);
    });
    return () => { current = false; };
  }, [available, libraryId, sourceMode, projectId, projectRetry]);

  function changed() {
    intentRef.current = null;
    setSubmitError("");
  }

  function changeSource(mode: SourceMode) {
    changed();
    ++pickerRequest.current;
    ++assetsRequest.current;
    setSourceMode(mode);
    setAssetSelection(null);
    setProjectSelection(null);
    setProjectId("");
    setRevisionId("");
    setPickerMessage("");
    setPickerError("");
  }

  function changeTarget(next: Category) {
    changed();
    if (selectedAsset && taskAssetIssue(next, selectedAsset)) setAssetSelection(null);
    if (selectedProject && selectedRevision && taskRevisionIssue(next, selectedProject, selectedRevision)) setRevisionId("");
    setTarget(next);
  }

  function changeQuery(next: string) {
    changed();
    ++assetsRequest.current;
    setAssetSelection(null);
    setAssets([]);
    setAssetsEpoch(-1);
    setAssetsError("");
    setAssetsLoading(true);
    setQuery(next);
  }

  async function chooseLocal(kind: "audio" | "midi") {
    if (submitLock.current || pickerLock.current || !available) return;
    const request = ++pickerRequest.current, owner = libraryId, epoch = scopeEpoch.current;
    pickerLock.current = true;
    setPicking(true);
    setPickerMessage("");
    setPickerError("");
    try {
      const asset = await callbacks.current.chooseLocal(kind);
      if (!live.current || scopeEpoch.current !== epoch || request !== pickerRequest.current) return;
      if (!asset) { setPickerMessage("已取消文件选择，尚未创建工程。"); return; }
      if (asset.kind !== kind) throw new Error("所选文件类型与要求不一致，请重新选择");
      changed();
      setAssetSelection({ libraryId: owner, epoch, asset });
    } catch (error) {
      if (live.current && scopeEpoch.current === epoch && request === pickerRequest.current)
        setPickerError(errorText(error));
    } finally {
      if (live.current && scopeEpoch.current === epoch && request === pickerRequest.current) {
        pickerLock.current = false;
        setPicking(false);
      }
    }
  }

  let source: TaskIntakeSource | null = null, sourceIssue = "";
  if (sourceMode === "projectRevision") {
    if (selectedProject && selectedRevision) {
      sourceIssue = taskRevisionIssue(target, selectedProject, selectedRevision);
      source = { kind: "projectRevision", projectId: selectedProject.id, revisionId: selectedRevision.id,
        expectedGeneration: selectedProject.version };
    }
  } else if (selectedAsset) {
    sourceIssue = taskAssetIssue(target, selectedAsset);
    source = { kind: "library", revisionId: selectedAsset.revision_id, origin: sourceMode };
  }
  const needsTranscription = target !== "remix" && (selectedAsset?.kind === "audio" ||
    !!selectedRevision && !selectedRevision.composition.noteDocument && selectedRevision.kind !== "transcription");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitLock.current || !available || locked || !source || sourceIssue || !name.trim()) return;
    const epoch = scopeEpoch.current;
    const intent = intentRef.current ?? {
      name: name.trim(), target, template: target === "remix" ? template : "meme", source,
      libraryId, operationId: crypto.randomUUID(),
    };
    intentRef.current = intent;
    submitLock.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const result = await callbacks.current.onSubmit(intent);
      if (!live.current || scopeEpoch.current !== epoch) return;
      if (result?.status !== "ready" || result.target !== intent.target || !result.projectId || !result.branchId ||
        result.workspace !== (intent.target === "remix" ? "arrange" : "notes") ||
        !(intent.target === "remix" ? result.phase === "audio-ready" : ["notes-ready", "transcription-required"].includes(result.phase)))
        throw new Error("尚未获得所选目标的可操作工程，请重试原请求");
      callbacks.current.onReady(result);
    } catch (error) {
      if (live.current && scopeEpoch.current === epoch) setSubmitError(errorText(error));
    } finally {
      submitLock.current = false;
      if (live.current) setSubmitting(false);
    }
  }

  return <div className="modal-backdrop">
    <form className="modal" style={{ maxHeight: "90vh", overflowY: "auto" }} role="dialog" aria-modal="true" aria-labelledby="new-task-title"
      aria-busy={locked} onSubmit={event => void submit(event)} onKeyDown={event => {
        if (event.key === "Escape" && !locked) { event.stopPropagation(); props.onClose(); }
      }}>
      <div className="section-label"><span id="new-task-title">新建作品</span>
        <button type="button" aria-label="关闭新建工程" disabled={locked} onClick={props.onClose}>×</button>
      </div>
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="field"><span>工程或候选版本名称</span>
          <input autoFocus required maxLength={200} aria-label="新工程名称" value={name}
            onChange={event => { changed(); setName(event.target.value); }} />
        </label>
        <label className="field"><span>创作目标</span>
          <select aria-label="创作目标" value={target} onChange={event => changeTarget(event.target.value as Category)}>
            {TASK_TARGETS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {target === "remix" && <label className="field"><span>热歌模板</span>
          <select aria-label="热歌模板" value={template} onChange={event => { changed(); setTemplate(event.target.value as Template); }}>
            {Object.entries(TEMPLATES).map(([id, value]) => <option key={id} value={id}>{value.name}</option>)}
          </select>
        </label>}
        <label className="field"><span>作品来源</span>
          <select aria-label="作品来源" value={sourceMode} onChange={event => changeSource(event.target.value as SourceMode)}>
            <option value="local">本地文件</option><option value="library">素材库</option><option value="projectRevision">已有工程固定版本</option>
          </select>
        </label>
      </fieldset>
      {!available && <p role="status" className="hint">{desktop ? "正在连接本地素材库，连接后可选择来源。" : "从固定来源创建作品需要桌面版。"}</p>}
      <fieldset disabled={locked || !available} style={{ border: 0, padding: 0, margin: 0 }}>
        {sourceMode === "local" && <div className="button-row">
          <button type="button" onClick={() => void chooseLocal("audio")}>选择本地音频</button>
          {target !== "remix" && <button type="button" onClick={() => void chooseLocal("midi")}>选择本地 MIDI</button>}
        </div>}
        {sourceMode === "library" && <>
          <label className="field"><span>搜索素材</span><input type="search" aria-label="新作品素材搜索" value={query} onChange={event => changeQuery(event.target.value)} /></label>
          {assetsLoading && <p role="status">正在读取素材…</p>}
          {assetsError && <><p role="alert">{assetsError}</p><button type="button" onClick={() => setAssetsRetry(value => value + 1)}>重试素材查询</button></>}
          <label className="field"><span>固定来源素材</span>
            <select aria-label="固定来源素材" value={selectedAsset?.revision_id ?? ""} onChange={event => {
              changed(); const asset = libraryAssets.find(item => item.revision_id === event.target.value);
              setAssetSelection(asset ? { libraryId, epoch: scopeEpoch.current, asset } : null);
            }}>
              <option value="">请选择音频{target === "remix" ? "" : "或 MIDI"}素材</option>
              {selectedAsset && !libraryAssets.some(item => item.revision_id === selectedAsset.revision_id) &&
                <option value={selectedAsset.revision_id}>{selectedAsset.name}（已选择）</option>}
              {libraryAssets.map(asset => { const issue = taskAssetIssue(target, asset); return <option key={asset.revision_id} value={asset.revision_id} disabled={!!issue}>
                {asset.name} · {asset.kind === "audio" ? "音频" : asset.kind === "midi" ? "MIDI" : asset.kind}{issue ? ` · ${issue}` : ""}
              </option>; })}
            </select>
          </label>
          {!assetsLoading && !assetsError && !libraryAssets.length && <p className="hint">没有匹配的素材，可调整搜索或选择本地文件。</p>}
        </>}
        {sourceMode === "projectRevision" && <>
          {projectsLoading && <p role="status">正在读取工程列表…</p>}
          {projectsError && <><p role="alert">{projectsError}</p><button type="button" onClick={() => setProjectsRetry(value => value + 1)}>重试工程列表</button></>}
          <label className="field"><span>来源工程</span>
            <select aria-label="来源工程" value={projectId} onChange={event => {
              changed(); setProjectId(event.target.value); setProjectSelection(null); setRevisionId(""); setProjectError("");
            }}><option value="">请选择工程</option>{libraryProjects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
          </label>
          {projectLoading && <p role="status">正在读取固定版本…</p>}
          {projectError && <><p role="alert">{projectError}</p><button type="button" onClick={() => setProjectRetry(value => value + 1)}>重试固定版本读取</button></>}
          {selectedProject && <label className="field"><span>保存的固定版本</span>
            <select aria-label="保存的固定版本" value={revisionId} onChange={event => { changed(); setRevisionId(event.target.value); }}>
              <option value="">请选择保存版本</option>
              {selectedProject.revisions.slice().reverse().map(revision => {
                const issue = taskRevisionIssue(target, selectedProject, revision);
                return <option key={revision.id} value={revision.id} disabled={!!issue}>{revision.name}{issue ? ` · ${issue}` : ""}</option>;
              })}
            </select>
          </label>}
          {selectedProject && !selectedProject.revisions.length && <p className="hint">这个工程尚无保存的固定版本，请先在工程中保存版本。</p>}
          <p className="hint">选择固定版本后，在该工程中创建候选版本；当前选择不会打开或切换工程。</p>
        </>}
      </fieldset>
      {selectedAsset && <p role="status">已选择：{selectedAsset.name} · {selectedAsset.kind === "audio" ? "音频" : "MIDI"}</p>}
      {selectedRevision && <p role="status">已选择固定版本：{selectedRevision.name}</p>}
      {sourceIssue && <p role="alert">{sourceIssue}</p>}
      {source && !sourceIssue && <p className="hint">{target === "remix"
        ? "创建后可在编排页查看真实音频片段、波形并试听。模板参数可继续编辑。"
        : needsTranscription ? "创建后先进入音频与音符工作区；该来源仍需转录和校订，再继续所选目标的编配。"
          : selectedAsset?.kind === "midi" || selectedRevision?.composition.noteDocument?.stage === "raw"
            ? "将保留原始音符并创建可编辑的校订副本，无需重新转录。后续编配需继续确认参数。"
            : "将复用固定音符版本，无需重新转录。后续编配需继续确认参数。"}</p>}
      {picking && <p role="status">正在选择并导入本地文件…</p>}
      {pickerMessage && <p role="status">{pickerMessage}</p>}
      {pickerError && <p role="alert">{pickerError}</p>}
      {submitting && <p role="status">正在准备固定来源并创建可操作作品…</p>}
      {submitError && <p role="alert">{submitError}</p>}
      <button className="primary wide" type="submit" disabled={!available || locked || !source || !!sourceIssue || !name.trim()}>
        {submitting ? "正在创建工程…" : submitError ? "重试创建工程" : "创建工程"}
      </button>
    </form>
  </div>;
}

/** IndexedDB keeps its existing empty-project path; the parent verifies the result. */
export function LegacyProjectDialog({ onSubmit, onClose }: {
  onSubmit: (name: string, template: Template) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("未命名工程");
  const [template, setTemplate] = useState<Template>("meme");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !name.trim()) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await onSubmit(name.trim(), template);
      onClose();
    } catch (failure) { setError(errorText(failure)); }
    finally { lock.current = false; setPending(false); }
  }
  return <div className="modal-backdrop">
    <form className="modal" role="dialog" aria-modal="true" aria-labelledby="legacy-project-title" aria-busy={pending}
      onSubmit={event => void submit(event)} onKeyDown={event => {
        if (event.key === "Escape" && !pending) { event.stopPropagation(); onClose(); }
      }}>
      <div className="section-label"><span id="legacy-project-title">新建工程</span>
        <button type="button" aria-label="关闭新建工程" disabled={pending} onClick={onClose}>×</button>
      </div>
      <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="field"><span>工程名称</span>
          <input autoFocus required maxLength={200} aria-label="新工程名称" value={name}
            onChange={event => { setName(event.target.value); setError(""); }} />
        </label>
        <label className="field"><span>工程模板</span>
          <select aria-label="工程模板" value={template} onChange={event => { setTemplate(event.target.value as Template); setError(""); }}>
            {Object.entries(TEMPLATES).map(([id, value]) => <option key={id} value={id}>{value.name}</option>)}
          </select>
        </label>
      </fieldset>
      <p className="hint">模板建立空轨道、段落与制作需求。所有内容可编辑。</p>
      {pending && <p role="status">正在创建并保存本地工程…</p>}
      {error && <p role="alert">{error}</p>}
      <button className="primary wide" type="submit" disabled={pending || !name.trim()}>
        {pending ? "正在创建工程…" : error ? "重试创建工程" : "创建工程"}
      </button>
    </form>
  </div>;
}
