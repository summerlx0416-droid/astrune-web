import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { working, type Project } from "../domain/model";
import type {
  DesktopStatus,
  LibraryAsset,
  LibraryResult,
} from "../storage/desktop";
import { Waveform } from "./Waveform";
import {
  AudioProcessingPanel,
  type ProcessingController,
} from "./AudioProcessingPanel";
import "./library.css";
import { NOTE_REFERENCE_MANIFEST_MIME } from "../score/reference-retention";

/** The panel only calls the shared desktop service through the controller. */
export interface LibraryController extends ProcessingController {
  readonly desktop: boolean;
  state: {
    project: Project | null;
    library: LibraryResult;
    desktopStatus: DesktopStatus | null;
    selectedTrackId: string | null;
    selectedClipId: string | null;
    busy: boolean;
    tasks: {
      id: string;
      label: string;
      status: string;
      at: string;
      detail?: string;
    }[];
  };
  libraryRequest<T>(tool: string, params?: Record<string, unknown>): Promise<T>;
  refreshLibrary(filters?: Record<string, unknown>): Promise<void>;
  nativeAction(action: string): Promise<void>;
  addLibraryClip(
    revisionId: string,
    trackId: string,
    startSec: number,
    range?: AudioRange,
  ): Promise<void>;
  previewAsset(asset: LibraryAsset, start: number, end: number): Promise<void>;
  stopPreview(): void;
  saveClipSlice(): Promise<void>;
  report(error: unknown): void;
}
interface AudioRange {
  start_sec: number;
  end_sec: number;
}
type MetadataPatch = Partial<
  Pick<LibraryAsset, "name" | "tags" | "collections" | "favorite" | "archived">
>;
type Scope = "all" | "project" | "favorites" | "recent" | "archived";
const kindNames: Record<LibraryAsset["kind"], string> = {
  audio: "音频",
  image: "图片",
  midi: "MIDI",
  score: "乐谱",
  template: "工程模板",
};
const assetKindName = (asset: LibraryAsset) => asset.kind === "score" && asset.mime === NOTE_REFERENCE_MANIFEST_MIME
  ? "参考音色来源清单" : kindNames[asset.kind];
const scopeNames: Record<Scope, string> = {
  all: "全部",
  project: "工程引用",
  favorites: "收藏",
  recent: "最近使用",
  archived: "已归档",
};
function words(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}
function playable(asset: LibraryAsset) {
  return (
    asset.kind === "audio" &&
    asset.availability === "available" &&
    asset.duration_sec > 0
  );
}
function sizeText(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MiB`
    : `${(bytes / 1024).toFixed(1)} KiB`;
}
function dateText(value: string | null) {
  return value ? new Date(value).toLocaleString("zh-CN") : "未使用";
}
function availabilityText(asset: LibraryAsset) {
  if (asset.availability === "missing") return "托管文件缺失";
  if (asset.availability === "corrupt") return "校验失败";
  return asset.kind === "audio" ? "可试听" : "可管理 · 不可试听";
}

export function LibraryPanel({
  controller,
  project,
  position,
  arrangementEditing = true,
}: {
  controller: LibraryController;
  project: Project;
  position: number;
  arrangementEditing?: boolean;
}) {
  const library = controller.state.library;
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [kind, setKind] = useState("");
  const [tag, setTag] = useState("");
  const [collection, setCollection] = useState("");
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [sort, setSort] = useState("recent");
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(12);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [loading, setLoading] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<LibraryAsset | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [batchTags, setBatchTags] = useState("");
  const [batchCollections, setBatchCollections] = useState("");
  const busy = pending || controller.state.busy;

  const filters = useMemo(
    () => ({
      query,
      kind: kind || undefined,
      tags: tag.trim() ? [tag.trim()] : undefined,
      collection: collection.trim() || undefined,
      favorite: scope === "favorites" ? true : undefined,
      archived: scope === "archived",
      project_id: scope === "project" ? project.id : undefined,
      min_duration: minimum === "" ? undefined : Number(minimum),
      max_duration: maximum === "" ? undefined : Number(maximum),
      sort: scope === "recent" ? "recent" : sort,
      offset,
      limit,
    }),
    [
      query,
      kind,
      tag,
      collection,
      scope,
      project.id,
      minimum,
      maximum,
      sort,
      offset,
      limit,
    ],
  );

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      if (
        minimum !== "" &&
        (!Number.isFinite(Number(minimum)) || Number(minimum) < 0)
      )
        return;
      if (
        maximum !== "" &&
        (!Number.isFinite(Number(maximum)) || Number(maximum) < 0)
      )
        return;
      if (minimum !== "" && maximum !== "" && Number(minimum) > Number(maximum))
        return;
      setLoading(true);
      void controller
        .refreshLibrary(filters)
        .catch((error) => controller.report(error))
        .finally(() => {
          if (current) setLoading(false);
        });
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [controller, filters, minimum, maximum]);

  useEffect(() => {
    if (!detailId) return;
    let current = true;
    void controller
      .libraryRequest<LibraryAsset>("library_get", { asset_id: detailId })
      .then((asset) => {
        if (current) setDetail(asset);
      })
      .catch((error) => {
        if (current) controller.report(error);
      });
    return () => {
      current = false;
    };
  }, [controller, detailId, library.generation]);

  useEffect(() => {
    if (expanded && dialog.current && !dialog.current.open)
      dialog.current.showModal();
    if (!expanded && dialog.current?.open) dialog.current.close();
  }, [expanded]);

  useEffect(() => () => controller.stopPreview(), [controller]);

  async function action(fn: () => Promise<void>) {
    if (inFlight.current || controller.state.busy) return false;
    inFlight.current = true;
    setPending(true);
    try {
      await fn();
      return true;
    } catch (error) {
      controller.report(error);
      return false;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  async function metadata(
    ids: string[],
    patch: MetadataPatch,
    generation = library.generation,
  ) {
    await controller.libraryRequest("library_update_metadata", {
      asset_ids: ids,
      patch,
      expected_generation: generation,
      operation_id: crypto.randomUUID(),
    });
    await controller.refreshLibrary(filters);
  }
  function add(asset: LibraryAsset, range?: AudioRange) {
    if (!arrangementEditing) { controller.report("请切到编排页向音轨添加素材"); return; }
    const track =
      controller.state.selectedTrackId ?? working(project).tracks[0]?.id;
    if (!track) {
      controller.report("请先添加音轨");
      return;
    }
    void action(() =>
      controller.addLibraryClip(asset.revision_id, track, position, range),
    );
  }
  function selectAsset(asset: LibraryAsset) {
    setDetailId(asset.asset_id);
    setDetail(asset);
    setExpanded(true);
  }
  function dragAsset(
    event: React.DragEvent,
    asset: LibraryAsset,
    range?: AudioRange,
  ) {
    if (!arrangementEditing) { event.preventDefault(); return; }
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(
      "application/x-shengxu-library",
      JSON.stringify({
        revision_id: asset.revision_id,
        start_sec: range?.start_sec ?? 0,
        end_sec: range?.end_sec ?? asset.duration_sec,
      }),
    );
  }
  function filterChange(update: () => void) {
    update();
    setOffset(0);
  }
  function closeManager() {
    controller.stopPreview();
    setExpanded(false);
  }

  const filterControls = (full: boolean) => (
    <fieldset
      disabled={busy}
      className={`library-filters ${full ? "full" : ""}`}
    >
      <label className="library-search">
        <span className="library-visually-hidden">
          {full ? "管理素材搜索" : "搜索素材"}
        </span>
        <input
          value={query}
          placeholder="搜索名称、标签、集合"
          type="search"
          data-testid={full ? "library-manage-search" : "library-search"}
          onChange={(event) => filterChange(() => setQuery(event.target.value))}
        />
      </label>
      <div className="library-scope" aria-label="素材视图">
        {(Object.keys(scopeNames) as Scope[]).map((name) => (
          <button
            key={name}
            aria-pressed={scope === name}
            className={scope === name ? "active" : ""}
            onClick={() => filterChange(() => setScope(name))}
          >
            {scopeNames[name]}
          </button>
        ))}
      </div>
      <div className="library-filter-pair">
        <label>
          <span className="library-visually-hidden">素材类型</span>
          <select
            value={kind}
            onChange={(event) =>
              filterChange(() => setKind(event.target.value))
            }
          >
            <option value="">全部类型</option>
            {(
              Object.entries(kindNames) as [LibraryAsset["kind"], string][]
            ).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="library-visually-hidden">素材排序</span>
          <select
            value={sort}
            disabled={scope === "recent"}
            onChange={(event) =>
              filterChange(() => setSort(event.target.value))
            }
          >
            <option value="recent">最近导入 / 使用</option>
            <option value="name">名称</option>
            <option value="duration">时长</option>
          </select>
        </label>
      </div>
      <details className="library-extra-filters" open={full || undefined}>
        <summary>标签、集合与时长</summary>
        <div className="library-filter-pair">
          <label>
            标签
            <input
              value={tag}
              placeholder="如：鼓"
              onChange={(event) =>
                filterChange(() => setTag(event.target.value))
              }
            />
          </label>
          <label>
            集合
            <input
              value={collection}
              placeholder="虚拟分组"
              onChange={(event) =>
                filterChange(() => setCollection(event.target.value))
              }
            />
          </label>
        </div>
        <div className="library-filter-pair">
          <label>
            最短 / 秒
            <input
              type="number"
              min="0"
              step="0.1"
              value={minimum}
              onChange={(event) =>
                filterChange(() => setMinimum(event.target.value))
              }
            />
          </label>
          <label>
            最长 / 秒
            <input
              type="number"
              min="0"
              step="0.1"
              value={maximum}
              onChange={(event) =>
                filterChange(() => setMaximum(event.target.value))
              }
            />
          </label>
        </div>
        {minimum !== "" &&
          maximum !== "" &&
          Number(minimum) > Number(maximum) && (
            <p role="alert">最短时长不能大于最长时长</p>
          )}
      </details>
    </fieldset>
  );

  const assetList = (full: boolean) => (
    <>
      <div
        className={`library-assets ${full ? "full" : ""}`}
        aria-busy={loading}
      >
        {library.items.map((asset) => (
          <article
            key={asset.asset_id}
            className={`library-asset ${detailId === asset.asset_id ? "selected" : ""} ${asset.availability !== "available" ? "unavailable" : ""}`}
            data-testid={`${full ? "library-manage-asset" : "library-asset"}-${asset.asset_id}`}
            draggable={arrangementEditing && playable(asset)}
            onDragStart={(event) => dragAsset(event, asset)}
          >
            <div className="library-asset-heading">
              {full && (
                <input
                  type="checkbox"
                  disabled={busy}
                  aria-label={`选择 ${asset.name}`}
                  checked={selected.includes(asset.asset_id)}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, asset.asset_id]
                        : selected.filter((id) => id !== asset.asset_id),
                    )
                  }
                />
              )}
              <button
                className="library-asset-name"
                title={asset.name}
                onClick={() => selectAsset(asset)}
              >
                {asset.name}
              </button>
              <button
                className={`library-star ${asset.favorite ? "active" : ""}`}
                aria-label={`${asset.favorite ? "取消收藏" : "收藏"} ${asset.name}`}
                aria-pressed={asset.favorite}
                disabled={busy}
                onClick={() =>
                  void action(() =>
                    metadata([asset.asset_id], { favorite: !asset.favorite }),
                  )
                }
              >
                {asset.favorite ? "★" : "☆"}
              </button>
            </div>
            {asset.kind === "audio" && <Waveform peaks={asset.peaks} />}
            <div className="library-asset-meta">
              <span>
                {asset.kind === "audio"
                  ? `${asset.duration_sec.toFixed(2)}s · ${asset.channels}ch · ${(asset.sample_rate / 1000).toFixed(1)}k`
                  : assetKindName(asset)}
              </span>
              <span>{asset.archived ? "已归档" : availabilityText(asset)}</span>
            </div>
            <div className="library-asset-tags">
              {asset.tags.slice(0, 4).map((value) => (
                <span key={value}>{value}</span>
              ))}
            </div>
            <div className="library-asset-actions">
              <button
                disabled={!playable(asset) || busy}
                aria-label={`试听 ${asset.name}`}
                onClick={() =>
                  void action(() =>
                    controller.previewAsset(
                      asset,
                      0,
                      Math.min(30, asset.duration_sec),
                    ),
                  )
                }
              >
                ▷ 试听
              </button>
              <button
                disabled={!arrangementEditing || !playable(asset) || busy}
                aria-label={`添加 ${asset.name} 到音轨`}
                onClick={() => add(asset)}
              >
                ＋ 音轨
              </button>
              {full && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void action(() =>
                      metadata([asset.asset_id], { archived: !asset.archived }),
                    )
                  }
                >
                  {asset.archived ? "恢复" : "归档"}
                </button>
              )}
            </div>
          </article>
        ))}
        {!library.items.length && (
          <div className="empty-note">
            {loading ? "正在读取素材…" : "没有匹配的素材"}
            <br />
            选择文件导入，或安装基础合成素材包。
          </div>
        )}
      </div>
      <div className="library-pagination">
        <button
          aria-label="素材上一页"
          disabled={offset === 0 || loading || busy}
          onClick={() => setOffset(Math.max(0, offset - limit))}
        >
          ‹
        </button>
        <span>
          {library.total
            ? `${offset + 1}–${Math.min(offset + library.items.length, library.total)} / ${library.total}`
            : "0 条"}
        </span>
        <button
          aria-label="素材下一页"
          disabled={offset + limit >= library.total || loading || busy}
          onClick={() => setOffset(offset + limit)}
        >
          ›
        </button>
        {full && (
          <select
            aria-label="每页素材数"
            disabled={busy}
            value={limit}
            onChange={(event) =>
              filterChange(() => setLimit(Number(event.target.value)))
            }
          >
            <option value="12">12 / 页</option>
            <option value="24">24 / 页</option>
            <option value="48">48 / 页</option>
          </select>
        )}
      </div>
    </>
  );

  return (
    <section className="library-panel" data-testid="desktop-library">
      {!arrangementEditing && <p className="hint">请在编排页向音轨添加素材；这里仍可试听和管理素材。</p>}
      <div className="sidebar-heading">
        <span>
          全局素材库 <small>{library.total}</small>
        </span>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("choose-import-files"))
          }
        >
          导入
        </button>
      </div>
      {filterControls(false)}
      <div className="library-quick-actions">
        <button onClick={() => controller.stopPreview()}>■ 停止试听</button>
        <button onClick={() => setExpanded(true)}>完整管理 ↗</button>
      </div>
      {assetList(false)}
      <button
        className="library-save-clip"
        disabled={busy || !controller.state.selectedClipId}
        onClick={() => void action(() => controller.saveClipSlice())}
      >
        保存原始选区为切片
      </button>
      <small className="library-hint">
        托管副本跨工程共用 · 切片不包含轨道增益或叠轨
        <br />
        元数据和归档不会改变历史声音
      </small>
      {expanded &&
        createPortal(
          <dialog
            ref={dialog}
            className="library-manager"
            aria-label="全局素材管理"
            onKeyDown={(event) => event.stopPropagation()}
            onCancel={(event) => {
              event.preventDefault();
              closeManager();
            }}
          >
            <header>
              <div>
                <h2>全局素材管理</h2>
                <p>素材固定版本可跨工程复用；集合只做分组。</p>
              </div>
              <button aria-label="关闭素材管理" onClick={closeManager}>
                ×
              </button>
            </header>
            <div className="library-manager-toolbar">
              {(
                [
                  ["选择文件", "choose-import-files"],
                  ["导入目录", "choose-import-directory"],
                  ["安装基础合成包", "install-starter"],
                  ["导入素材包", "import-library"],
                  ["导出素材包", "export-library"],
                  ["完整库备份", "backup-library"],
                  ["恢复到新库", "restore-library"],
                ] as const
              ).map(([name, id]) => (
                <button
                  key={id}
                  disabled={busy}
                  onClick={() => void action(() => controller.nativeAction(id))}
                >
                  {name}
                </button>
              ))}
              <button
                disabled={busy || !selected.length}
                onClick={() =>
                  void action(() =>
                    controller.nativeAction(
                      `approve-assets:${selected.join(",")}`,
                    ),
                  )
                }
              >
                批准选中素材供 Agent 使用
              </button>
              <button
                disabled={busy || loading}
                onClick={() =>
                  void action(() => controller.refreshLibrary(filters))
                }
              >
                刷新
              </button>
              <button onClick={() => controller.stopPreview()}>
                ■ 停止试听
              </button>
            </div>
            <div className="library-manager-content">
              <section className="library-manager-browser">
                {filterControls(true)}
                <details className="library-batch">
                  <summary>批量管理 · 已选 {selected.length} 条</summary>
                  <p>
                    设置标签或集合会替换所选素材的对应字段；空输入表示清空。
                  </p>
                  <div className="library-filter-pair">
                    <label>
                      标签
                      <input
                        value={batchTags}
                        placeholder="逗号分隔"
                        onChange={(event) => setBatchTags(event.target.value)}
                      />
                    </label>
                    <label>
                      集合
                      <input
                        value={batchCollections}
                        placeholder="逗号分隔"
                        onChange={(event) =>
                          setBatchCollections(event.target.value)
                        }
                      />
                    </label>
                  </div>
                  <div className="library-button-row">
                    <button
                      disabled={busy}
                      onClick={() =>
                        setSelected((current) => [
                          ...new Set([
                            ...current,
                            ...library.items.map((asset) => asset.asset_id),
                          ]),
                        ])
                      }
                    >
                      选择本页
                    </button>
                    <button
                      disabled={busy || !selected.length}
                      onClick={() =>
                        void action(() =>
                          metadata(selected, { tags: words(batchTags) }),
                        )
                      }
                    >
                      设置标签
                    </button>
                    <button
                      disabled={busy || !selected.length}
                      onClick={() =>
                        void action(() =>
                          metadata(selected, {
                            collections: words(batchCollections),
                          }),
                        )
                      }
                    >
                      设置集合
                    </button>
                    <button
                      disabled={busy || !selected.length}
                      onClick={() =>
                        void action(() =>
                          metadata(selected, { favorite: true }),
                        )
                      }
                    >
                      收藏
                    </button>
                    <button
                      disabled={busy || !selected.length}
                      onClick={() =>
                        void action(() =>
                          metadata(selected, {
                            archived: scope !== "archived",
                          }),
                        )
                      }
                    >
                      {scope === "archived" ? "恢复" : "归档"}
                    </button>
                    <button onClick={() => setSelected([])}>清空选择</button>
                  </div>
                </details>
                {assetList(true)}
              </section>
              <section className="library-manager-detail">
                {detail?.asset_id === detailId ? (
                  <AssetDetails
                    arrangementEditing={arrangementEditing}
                    key={detail.asset_id}
                    controller={controller}
                    asset={detail}
                    generation={library.generation}
                    busy={busy}
                    declareSource={(declaration) => action(async () => {
                      await controller.libraryRequest("library_declare_source", { asset_revision_id: detail.revision_id,
                        expected_generation: library.generation, operation_id: crypto.randomUUID(), declaration });
                      await controller.refreshLibrary(filters);
                    })}
                    metadata={(patch, generation) =>
                      action(() =>
                        metadata([detail.asset_id], patch, generation),
                      )
                    }
                    relink={() =>
                      void action(() =>
                        controller.nativeAction(`relink:${detail.asset_id}`),
                      )
                    }
                    preview={(range) =>
                      void action(() =>
                        controller.previewAsset(
                          detail,
                          range.start_sec,
                          range.end_sec,
                        ),
                      )
                    }
                    stop={() => controller.stopPreview()}
                    add={(range) => add(detail, range)}
                    drag={(event, range) => dragAsset(event, detail, range)}
                    slice={(range, name) =>
                      action(async () => {
                        await controller.libraryRequest(
                          "library_create_slice",
                          {
                            asset_revision_id: detail.revision_id,
                            ...range,
                            name,
                            expected_generation: library.generation,
                            operation_id: crypto.randomUUID(),
                          },
                        );
                        await controller.refreshLibrary(filters);
                      })
                    }
                  />
                ) : (
                  <div className="library-detail-empty">
                    选择一条素材查看来源、工程引用和试听选区。
                  </div>
                )}
                <DesktopLibraryStatus
                  controller={controller}
                  busy={busy}
                  action={action}
                />
              </section>
            </div>
          </dialog>,
          document.body,
        )}
    </section>
  );
}

function AssetDetails({
  arrangementEditing,
  controller,
  asset,
  generation,
  busy,
  metadata,
  relink,
  preview,
  stop,
  add,
  drag,
  slice,
  declareSource,
}: {
  arrangementEditing: boolean;
  controller: ProcessingController;
  asset: LibraryAsset;
  generation: number;
  busy: boolean;
  metadata: (patch: MetadataPatch, generation: number) => Promise<boolean>;
  relink: () => void;
  preview: (range: AudioRange) => void;
  stop: () => void;
  add: (range: AudioRange) => void;
  drag: (event: React.DragEvent, range: AudioRange) => void;
  slice: (range: AudioRange, name: string) => Promise<boolean>;
  declareSource: (declaration: Record<string, unknown>) => Promise<boolean>;
}) {
  const [range, setRange] = useState<AudioRange>({
    start_sec: 0,
    end_sec: asset.duration_sec,
  });
  const [sliceName, setSliceName] = useState(`${asset.name} · 切片`);
  const [declaration, setDeclaration] = useState({ type: "licensed_sample", title: asset.name,
    creator: "", license_name: "", license_url: "", source_url: "", attribution: "", modifications: "" });
  const [rightsChecked, setRightsChecked] = useState(false);
  const [editor, setEditor] = useState({
    name: asset.name,
    tags: asset.tags.join(", "),
    collections: asset.collections.join(", "),
    generation,
    dirty: false,
  });
  const anchor = useRef<number | null>(null);
  const validRange =
    Number.isFinite(range.start_sec) &&
    Number.isFinite(range.end_sec) &&
    range.start_sec >= 0 &&
    range.end_sec > range.start_sec &&
    range.end_sec <= asset.duration_sec;
  const canPlay = playable(asset) && validRange;
  useEffect(() => {
    setEditor((current) =>
      current.dirty
        ? current
        : {
            name: asset.name,
            tags: asset.tags.join(", "),
            collections: asset.collections.join(", "),
            generation,
            dirty: false,
          },
    );
  }, [asset.name, asset.tags, asset.collections, generation]);
  function edit(patch: Partial<typeof editor>) {
    setEditor((current) => ({
      ...current,
      ...patch,
      generation: current.dirty ? current.generation : generation,
      dirty: true,
    }));
  }
  function secondsAt(event: React.PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(
        asset.duration_sec,
        ((event.clientX - bounds.left) / Math.max(1, bounds.width)) *
          asset.duration_sec,
      ),
    );
  }
  return (
    <div className="library-details" data-testid="library-detail">
      <h3>{asset.name}</h3>
      <p className="library-hint">
        {assetKindName(asset)} · {availabilityText(asset)} ·{" "}
        {sizeText(asset.size)}
      </p>
      {asset.availability !== "available" && (
        <div>
          <button disabled={busy} onClick={relink}>
            选择原始内容恢复托管文件
          </button>
          <p className="library-hint">
            只接受与原内容校验值相同的文件，不替换历史声音。
          </p>
        </div>
      )}
      {asset.kind === "audio" ? (
        <>
          <div
            className="library-detail-wave"
            aria-label="拖动波形设置试听选区"
            onPointerDown={(event) => {
              if (!playable(asset)) return;
              anchor.current = secondsAt(event);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (anchor.current === null) return;
              const at = secondsAt(event);
              setRange({
                start_sec: Math.min(anchor.current, at),
                end_sec: Math.max(anchor.current, at),
              });
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
              anchor.current = null;
            }}
            onPointerCancel={() => {
              anchor.current = null;
            }}
          >
            <Waveform peaks={asset.peaks} />
            {asset.duration_sec > 0 && (
              <div
                className="library-wave-selection"
                style={{
                  left: `${(range.start_sec / asset.duration_sec) * 100}%`,
                  width: `${((range.end_sec - range.start_sec) / asset.duration_sec) * 100}%`,
                }}
              />
            )}
          </div>
          <div className="library-filter-pair">
            <label>
              选区起点 / 秒
              <input
                aria-label="素材选区起点"
                type="number"
                min="0"
                max={asset.duration_sec}
                step="0.01"
                value={range.start_sec}
                onChange={(event) =>
                  setRange({ ...range, start_sec: Number(event.target.value) })
                }
              />
            </label>
            <label>
              选区终点 / 秒
              <input
                aria-label="素材选区终点"
                type="number"
                min="0"
                max={asset.duration_sec}
                step="0.01"
                value={range.end_sec}
                onChange={(event) =>
                  setRange({ ...range, end_sec: Number(event.target.value) })
                }
              />
            </label>
          </div>
          {!validRange && (
            <p role="alert">选区必须在素材范围内，且终点大于起点。</p>
          )}
          <div className="library-button-row">
            <button disabled={!canPlay || busy} onClick={() => preview(range)}>
              ▷ 试听选区
            </button>
            <button onClick={stop}>■ 停止</button>
            <button disabled={!arrangementEditing || !canPlay || busy} onClick={() => add(range)}>
              添加选区到音轨
            </button>
            <button
              disabled={!arrangementEditing || !canPlay}
              draggable={arrangementEditing && canPlay}
              onDragStart={(event) => drag(event, range)}
            >
              拖动选区 ↗
            </button>
          </div>
          <label className="library-field">
            切片名称
            <input
              value={sliceName}
              onChange={(event) => setSliceName(event.target.value)}
            />
          </label>
          <button
            disabled={!canPlay || busy || !sliceName.trim()}
            onClick={() => void slice(range, sliceName.trim())}
          >
            保存原始选区为新切片
          </button>
          <p className="library-hint">
            固定父素材版本与选区；保留原声音，不包含音轨增益或叠加效果。
          </p>
        </>
      ) : (
        <p className="library-hint">
          {asset.mime === NOTE_REFERENCE_MANIFEST_MIME
            ? "此项是参考音色 WAV 的来源清单，可查看和管理元数据；声音保存在配对 WAV 素材中，清单本身不能试听或添加到音频轨。"
            : "当前类型可保存元数据；尚未接入音源或渲染器，不能试听或添加到音频轨。"}
        </p>
      )}
      {asset.kind === "audio" && (
        <AudioProcessingPanel
          key={asset.revision_id}
          controller={controller}
          asset={asset}
        />
      )}
      <dl className="library-facts">
        <dt>实际时长</dt>
        <dd>
          {asset.kind === "audio"
            ? `${asset.duration_sec.toFixed(3)} 秒`
            : "不适用"}
        </dd>
        <dt>采样规格</dt>
        <dd>
          {asset.kind === "audio"
            ? `${asset.sample_rate} Hz / ${asset.channels} 声道`
            : "不适用"}
        </dd>
        <dt>BPM</dt>
        <dd>
          {asset.bpm === null
            ? "未知 · 未分析"
            : `${asset.bpm} · ${asset.bpm_source || "来源未记录"}`}
        </dd>
        <dt>调性</dt>
        <dd>{asset.key ?? "未知 · 未分析"}</dd>
        <dt>导入时间</dt>
        <dd>{dateText(asset.imported_at)}</dd>
        <dt>最近使用</dt>
        <dd>{dateText(asset.last_used)}</dd>
        <dt>固定素材版本</dt>
        <dd className="mono">{asset.revision_id}</dd>
        <dt>内容校验值</dt>
        <dd className="mono">{asset.blob_hash}</dd>
      </dl>
      {asset.slice && (
        <p className="library-hint">
          父版本 {asset.slice.parent_revision_id}
          <br />
          源选区 {asset.slice.start_sec.toFixed(3)}–
          {asset.slice.end_sec.toFixed(3)} 秒
        </p>
      )}
      <h4>名称、标签与集合</h4>
      <label className="library-field">
        显示名称
        <input
          disabled={busy}
          value={editor.name}
          onChange={(event) => edit({ name: event.target.value })}
        />
      </label>
      <label className="library-field">
        标签 · 逗号分隔
        <input
          disabled={busy}
          value={editor.tags}
          onChange={(event) => edit({ tags: event.target.value })}
        />
      </label>
      <label className="library-field">
        集合 · 逗号分隔
        <input
          disabled={busy}
          value={editor.collections}
          onChange={(event) => edit({ collections: event.target.value })}
        />
      </label>
      {editor.dirty && editor.generation !== generation && (
        <p role="alert">
          素材库已发生变化；保存时将检查冲突。请刷新详情后重新编辑。
        </p>
      )}
      <div className="library-button-row">
        <button
          disabled={busy || !editor.dirty || !editor.name.trim()}
          onClick={async () => {
            const saved = await metadata(
              {
                name: editor.name.trim(),
                tags: words(editor.tags),
                collections: words(editor.collections),
              },
              editor.generation,
            );
            if (saved) setEditor((current) => ({ ...current, dirty: false }));
          }}
        >
          保存元数据
        </button>
        <button
          disabled={busy}
          onClick={() =>
            setEditor({
              name: asset.name,
              tags: asset.tags.join(", "),
              collections: asset.collections.join(", "),
              generation,
              dirty: false,
            })
          }
        >
          还原表单
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void metadata({ favorite: !asset.favorite }, generation)
          }
        >
          {asset.favorite ? "取消收藏" : "收藏"}
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void metadata({ archived: !asset.archived }, generation)
          }
        >
          {asset.archived ? "恢复归档" : "软归档"}
        </button>
      </div>
      <h4>来源与许可记录</h4>
      {(asset.source_declarations ?? []).map((record) => <div className="library-source" key={record.id}>
        <strong>{record.declaration.title} · {record.declaration.creator}</strong>
        <p>{record.declaration.attribution}</p>
        <p>许可：{record.declaration.license_name}</p>
        {record.declaration.source_url && <a href={record.declaration.source_url} target="_blank" rel="noreferrer">原作者来源</a>}
        {record.declaration.license_url && <> · <a href={record.declaration.license_url} target="_blank" rel="noreferrer">许可条款</a></>}
        <p>使用：{record.declaration.usage}</p><p>修改：{record.declaration.modifications}</p>
        <small>{record.declared_by === "external_agent" ? "Agent 登记的来源声明" : "用户登记的来源声明"} · {dateText(record.created_at)}</small>
      </div>)}
      <details><summary>登记授权与署名</summary>
        <label className="library-field">素材依据<select aria-label="素材授权依据" value={declaration.type}
          onChange={(e) => { setDeclaration({ ...declaration, type: e.target.value }); setRightsChecked(false); }}>
          <option value="licensed_sample">具有适当许可的样本</option><option value="user_authorized">用户授权素材</option>
        </select></label>
        {([ ["title", "作品名"], ["creator", "作者"], ["license_name", "许可或授权说明"],
          ["source_url", "原作者来源链接"], ["license_url", "许可链接"], ["attribution", "完整署名"],
          ["modifications", "本次修改说明"] ] as const).map(([key, label]) => <label className="library-field" key={key}>{label}
          <input aria-label={`来源声明${label}`} value={declaration[key]} onChange={(e) => {
            setDeclaration({ ...declaration, [key]: e.target.value }); setRightsChecked(false);
          }} /></label>)}
        <label><input type="checkbox" checked={rightsChecked} onChange={(e) => setRightsChecked(e.target.checked)} />
          已核对本次本地分析、分离、重编和测试导出的许可或授权</label>
        <button disabled={busy || !rightsChecked || !declaration.creator.trim() || !declaration.license_name.trim() ||
          !declaration.attribution.trim() || !declaration.modifications.trim()}
          onClick={() => void declareSource({ ...declaration, license_url: declaration.license_url || undefined,
            source_url: declaration.source_url || undefined, usage: "本地分析、分离、轻量重编和测试导出",
            authorized_for: ["analysis", "separation", "remix", "export"] })}>追加来源声明</button>
        <p className="library-hint">声明随固定素材及派生成果保留。许可适用范围以所记录条款为准。</p>
      </details>
      {!asset.sources.length && (
        <p className="library-hint">没有来源记录 · 许可未核实</p>
      )}
      {asset.sources.map((source, index) => (
        <div
          className="library-source"
          key={`${source.path}-${source.at}-${index}`}
        >
          <strong>{source.type}</strong>
          <p>{source.path}</p>
          <p>许可记录：{source.license || "未核实"}</p>
          <small>{dateText(source.at)}</small>
        </div>
      ))}
      <h4>工程引用 · {asset.references.length}</h4>
      {!asset.references.length && (
        <p className="library-hint">
          当前没有工程引用；派生切片依赖仍由素材库保留。
        </p>
      )}
      {asset.references.map((reference, index) => (
        <div
          className="library-source"
          key={`${reference.project_id}-${reference.branch_id}-${reference.revision_id}-${index}`}
        >
          <strong>{reference.name}</strong>
          <p>
            分支 {reference.branch_id}
            <br />
            {reference.revision_id
              ? `快照 ${reference.revision_id}`
              : "工作草稿"}
          </p>
        </div>
      ))}
    </div>
  );
}

function DesktopLibraryStatus({
  controller,
  busy,
  action,
}: {
  controller: LibraryController;
  busy: boolean;
  action: (fn: () => Promise<void>) => Promise<boolean>;
}) {
  const status = controller.state.desktopStatus;
  return (
    <details className="library-service-status">
      <summary>素材库位置、接入权限与操作记录</summary>
      <dl className="library-facts">
        <dt>当前库</dt>
        <dd>{status?.root || "桌面服务尚未就绪"}</dd>
        <dt>库 ID</dt>
        <dd className="mono">{status?.library_id ?? "未知"}</dd>
        <dt>Agent 接入</dt>
        <dd>{status?.enabled ? "已启用" : "未启用"}</dd>
        <dt>素材库序号</dt>
        <dd>{status?.generation ?? "未知"}</dd>
      </dl>
      <div className="library-button-row">
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("agent-settings"))
          }
        >
          Agent 接入设置
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("approve-import"))
          }
        >
          批准导入路径
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("approve-export"))
          }
        >
          批准导出目录
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("verify-library"))
          }
        >
          检查托管文件
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("choose-library"))
          }
        >
          选择素材库
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(() => controller.nativeAction("mcp-config"))
          }
        >
          导出可运行 MCP 配置
        </button>
      </div>
      <p className="library-hint">
        选库由桌面服务检查；不会将更改路径当作在线迁移。
      </p>
      <h4>批准范围</h4>
      <div className="library-approved">
        <strong>素材路径</strong>
        {status?.imports.length ? (
          status.imports.map((path) => <p key={path}>{path}</p>)
        ) : (
          <p>未批准</p>
        )}
        <strong>导出目录</strong>
        {status?.exports.length ? (
          status.exports.map((path) => <p key={path}>{path}</p>)
        ) : (
          <p>未批准</p>
        )}
        <strong>可编辑分支</strong>
        <strong>批准工程 ID</strong>
        {status?.project_ids?.map((id) => (
          <p key={id} className="mono">
            {id}
          </p>
        ))}
        <p>
          已批准素材 {status?.asset_ids?.length ?? 0}{" "}
          条；导入批准路径会授予相应素材范围。
        </p>
        {status?.branch_ids.length ? (
          status.branch_ids.map((id) => (
            <p className="mono" key={id}>
              {id}
            </p>
          ))
        ) : (
          <p>未授权候选分支</p>
        )}
      </div>
      <h4>最近操作</h4>
      <p>本机请求：{status?.active_requests ?? 0} 个进行中</p>
      {status?.calls?.slice(0, 8).map((call, i) => (
        <div key={i} className="library-operation">
          <span>{call.tool}</span>
          <span>{call.status}</span>
          {call.error && (
            <small>
              {call.error.code}: {call.error.message}
            </small>
          )}
        </div>
      ))}
      {!status?.operations.length && (
        <p className="library-hint">暂无桌面服务操作记录</p>
      )}
      {status?.operations.slice(0, 12).map((operation) => (
        <div className="library-operation" key={operation.operation_id}>
          <span>{operation.tool}</span>
          <span>{operation.status}</span>
          <time>{dateText(operation.at)}</time>
          <small className="mono">{operation.operation_id}</small>
        </div>
      ))}
      <h4>任务与逐项结果</h4>
      {status?.processing_jobs?.map((job) => (
        <div
          className="library-operation"
          key={job.job_id}
          data-testid="desktop-processing-job"
        >
          <span>{job.stage}</span>
          <span>
            {
              (
                {
                  queued: "排队",
                  running: "处理中",
                  waiting_for_engine: "等待引擎",
                  succeeded: "完成",
                  failed: "失败",
                  cancel_requested: "取消中",
                  cancelled: "已取消",
                  interrupted: "已中断",
                } as Record<string, string>
              )[job.status]
            }
          </span>
          {job.progress !== null && <progress max={1} value={job.progress} />}
          <small>{job.error?.message}</small>
        </div>
      ))}
      {controller.state.tasks
        .slice(-8)
        .reverse()
        .map((task) => (
          <div className="library-operation" key={task.id}>
            <span>{task.label}</span>
            <span>
              {(
                {
                  running: "执行中",
                  done: "完成",
                  failed: "失败",
                  cancelled: "取消",
                } as Record<string, string>
              )[task.status] ?? task.status}
            </span>
            <time>{dateText(task.at)}</time>
            {task.detail && <p>{task.detail}</p>}
          </div>
        ))}
    </details>
  );
}
