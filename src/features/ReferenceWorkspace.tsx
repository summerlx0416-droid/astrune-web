import { useRef, useState } from "react";
import { uid, working, type Project, type Reference } from "../domain/model";
import {
  DEFAULT_VIDEO_LAYOUT,
  VIDEO_TEMPLATE_NAMES,
  referenceCardSchema,
} from "../video/config";
import { download, type WorkbenchController } from "./controller";
import { useBlobUrl } from "./hooks";
import "./reference-workspace.css";

type License = NonNullable<Reference["license"]>;
type ReusableVideo = NonNullable<Reference["reusableVideo"]>;
interface Draft {
  id?: string;
  title: string;
  url: string;
  source: string;
  observedAt: string;
  license: License;
  observation: string;
  audioNote: string;
  videoNote: string;
  inference: string;
  excerptStart: string;
  excerptEnd: string;
  imageAssetId?: string;
  reusableVideo?: ReusableVideo;
  layoutMode: "none" | "keep" | "current";
  layoutNotes: string;
}

const licenseNames: Record<License, string> = {
  UNKNOWN: "UNKNOWN · 未确认",
  USER_AUTHORIZED: "用户已获授权",
  "CC0-1.0": "CC0 1.0",
  "CC-BY-4.0": "CC BY 4.0",
};

function localDateTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString().slice(0, 19);
}

function newDraft(card?: Reference): Draft {
  return {
    id: card?.id,
    title: card?.title ?? "",
    url: card?.url ?? "",
    source: card?.source ?? "",
    observedAt: localDateTime(card ? card.observedAt : new Date().toISOString()),
    license: card?.license ?? "UNKNOWN",
    observation: card?.observation ?? "",
    audioNote: card?.audioNote ?? "",
    videoNote: card?.videoNote ?? "",
    inference: card?.inference ?? "",
    excerptStart: card?.excerpt ? String(card.excerpt.startSec) : "",
    excerptEnd: card?.excerpt ? String(card.excerpt.endSec) : "",
    imageAssetId: card?.imageAssetId,
    reusableVideo: card?.reusableVideo,
    layoutMode: card?.reusableVideo ? "keep" : "none",
    layoutNotes: card?.reusableVideo?.notes ?? "",
  };
}

function httpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function validateCard(value: unknown): Reference {
  const result = referenceCardSchema.safeParse(value);
  if (!result.success) {
    throw new Error("参考卡格式无效，请检查标题、日期、许可及字段长度。");
  }
  const card = result.data;
  if (!card.title.trim()) throw new Error("请填写参考标题。");
  if (card.url && !httpUrl(card.url)) throw new Error("参考链接须为 HTTP 或 HTTPS 地址。");
  if (card.excerpt && card.excerpt.endSec <= card.excerpt.startSec) {
    throw new Error("可用片段的结束时间必须晚于开始时间。");
  }
  return card;
}

function ReferenceImage({ blob, title }: { blob?: Blob; title: string }) {
  const url = useBlobUrl(blob);
  return url
    ? <img className="reference-screenshot" src={url} alt={`${title}的用户上传截图`} />
    : <p className="reference-muted">截图尚未载入</p>;
}

export function ReferenceWorkspace(props: { project: Project; controller: WorkbenchController }) {
  // Editing state belongs to one project branch, including while a native command awaits its reply.
  return <ReferenceWorkspacePanel key={`${props.project.id}:${props.project.activeBranchId}`} {...props} />;
}

function ReferenceWorkspacePanel({ project, controller }: {
  project: Project;
  controller: WorkbenchController;
}) {
  const comp = working(project);
  const [draft, setDraft] = useState<Draft>(() => newDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const editor = useRef<HTMLFormElement>(null);
  const comparisonReady = Boolean(comp.video.comparison);
  const currentLayoutAvailable = comp.video.template !== "comparison" || comparisonReady;
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  async function perform(action: () => void | Promise<void>, success: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作未完成，请重试。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function requireResult(result: unknown) {
    if (result === undefined) throw new Error(controller.state.error || "操作未完成，请重试。");
  }

  function ensureImage(card: Reference) {
    if (card.imageAssetId && project.assets[card.imageAssetId]?.kind !== "image") {
      throw new Error("该卡的截图不在当前工程，请编辑卡片并上传本地截图，或移除截图后保存。");
    }
    if (card.reusableVideo?.backgroundAssetId && project.assets[card.reusableVideo.backgroundAssetId]?.kind !== "image") {
      throw new Error("复用背景不在当前工程，请选择不保存布局，或先配置并保存当前布局。");
    }
  }

  async function saveReference() {
    await perform(async () => {
      let observedAt: string | undefined;
      if (draft.observedAt) {
        const date = new Date(draft.observedAt);
        if (!Number.isFinite(date.getTime())) throw new Error("观察日期无效。");
        observedAt = date.toISOString();
      }
      const hasExcerpt = draft.excerptStart !== "" || draft.excerptEnd !== "";
      if (hasExcerpt && (draft.excerptStart === "" || draft.excerptEnd === "")) {
        throw new Error("请同时填写可用片段的开始和结束时间，或同时留空。");
      }
      let reusableVideo: ReusableVideo | undefined;
      if (draft.layoutMode === "current") {
        if (!currentLayoutAvailable) throw new Error("请先在视频工作区设置原版 / 改编对比计划。");
        reusableVideo = {
          template: comp.video.template,
          layout: { ...(comp.video.layout ?? DEFAULT_VIDEO_LAYOUT) },
          notes: draft.layoutNotes,
          ...(comp.video.backgroundAssetId ? { backgroundAssetId: comp.video.backgroundAssetId } : {}),
        };
      } else if (draft.layoutMode === "keep" && draft.reusableVideo) {
        reusableVideo = { ...draft.reusableVideo, notes: draft.layoutNotes };
      }
      const card = validateCard({
        id: draft.id ?? uid(),
        title: draft.title.trim(),
        url: draft.url.trim(),
        observation: draft.observation,
        audioNote: draft.audioNote,
        videoNote: draft.videoNote,
        license: draft.license,
        ...(draft.source.trim() ? { source: draft.source.trim() } : {}),
        ...(observedAt ? { observedAt } : {}),
        ...(draft.inference ? { inference: draft.inference } : {}),
        ...(draft.imageAssetId ? { imageAssetId: draft.imageAssetId } : {}),
        ...(hasExcerpt ? { excerpt: { startSec: Number(draft.excerptStart), endSec: Number(draft.excerptEnd) } } : {}),
        ...(reusableVideo ? { reusableVideo } : {}),
      });
      ensureImage(card);
      requireResult(await controller.run(draft.id ? "reference.update" : "reference.add", { reference: card }));
      setDraft(newDraft());
    }, draft.id ? "参考卡已更新。" : "参考卡已保存。");
  }

  async function importJson(file: File) {
    await perform(async () => {
      if (file.size > 256 * 1024) throw new Error("参考卡 JSON 不能超过 256 KiB。");
      let value: unknown;
      try {
        value = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      } catch {
        throw new Error("无法读取参考卡 JSON。");
      }
      const card = validateCard(value);
      // A portable card can name an image that exists only in its source project.
      // Load it as an explicit draft so the user can replace/remove that attachment.
      setDraft({ ...newDraft(card), id: undefined });
      editor.current?.scrollIntoView({ block: "nearest" });
    }, "已校验并读入参考卡，请检查后保存到当前工程。");
  }

  function editCard(card: Reference) {
    setDraft(newDraft(card));
    setError("");
    setNotice("");
    editor.current?.scrollIntoView({ block: "nearest" });
    editor.current?.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
  }

  return (
    <section className="reference-workspace" aria-label="参考卡工作区">
      <header className="reference-workspace-header">
        <div><h2>参考卡</h2><p>保留来源与人工观察，单独记录推断。</p></div>
        <div className="reference-header-actions">
          <span>{comp.references.length} / 100</span>
          <label className="reference-file-button">
            读取 JSON 卡
            <input type="file" accept="application/json,.json" disabled={busy}
              aria-label="读取参考卡 JSON 为草稿"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void importJson(file);
              }} />
          </label>
        </div>
      </header>
      {error && <p className="reference-feedback reference-error" role="alert">{error}</p>}
      {notice && <p className="reference-feedback" role="status">{notice}</p>}
      <div className="reference-workspace-columns">
        <form ref={editor} className="reference-editor" onSubmit={(event) => {
          event.preventDefault();
          void saveReference();
        }}>
          <fieldset disabled={busy}>
            <legend>{draft.id ? "编辑参考" : "添加参考"}</legend>
            <label>标题<input name="title" aria-label="参考标题" required maxLength={200} value={draft.title}
              onChange={(event) => update("title", event.target.value)} /></label>
            <label>来源<input maxLength={500} placeholder="作者、平台或本地文件来源；未知可留空"
              value={draft.source} onChange={(event) => update("source", event.target.value)} /></label>
            <label>参考链接<input aria-label="参考链接" type="url" maxLength={2000} placeholder="https://…（可留空）"
              value={draft.url} onChange={(event) => update("url", event.target.value)} /></label>
            <div className="reference-paired-fields">
              <label>观察日期 · 本地时间<input type="datetime-local" step="1" value={draft.observedAt}
                onChange={(event) => update("observedAt", event.target.value)} /></label>
              <label>许可<select value={draft.license}
                onChange={(event) => update("license", event.target.value as License)}>
                {Object.entries(licenseNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
            </div>
            <details className="reference-form-section" open>
              <summary>人工观察</summary>
              <label>结构观察<textarea maxLength={5000} rows={3} value={draft.observation}
                placeholder="记录你观察到的段落、顺序和节奏"
                onChange={(event) => update("observation", event.target.value)} /></label>
              <label>音频观察<textarea maxLength={5000} rows={3} value={draft.audioNote}
                placeholder="填写你实际听到的声音特征；未观察可留空"
                onChange={(event) => update("audioNote", event.target.value)} /></label>
              <label>视觉观察<textarea maxLength={5000} rows={3} value={draft.videoNote}
                placeholder="填写你实际看到的构图、字幕和运动"
                onChange={(event) => update("videoNote", event.target.value)} /></label>
            </details>
            <label className="reference-form-section">推断 / 待验证<textarea maxLength={5000} rows={3}
              value={draft.inference} placeholder="单独写下可能的做法与依据"
              onChange={(event) => update("inference", event.target.value)} /></label>
            <div className="reference-form-section">
              <span className="reference-field-heading">可用片段 · 秒（可留空）</span>
              <div className="reference-paired-fields">
                <label>开始<input type="number" min="0" max="600" step="0.001" value={draft.excerptStart}
                  onChange={(event) => update("excerptStart", event.target.value)} /></label>
                <label>结束<input type="number" min="0" max="600" step="0.001" value={draft.excerptEnd}
                  onChange={(event) => update("excerptEnd", event.target.value)} /></label>
              </div>
            </div>
            <div className="reference-form-section">
              <label className="reference-file-button">
                {draft.imageAssetId ? "替换本地截图" : "上传本地截图"}
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="上传参考截图"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) void perform(async () => {
                      const imageAssetId = await controller.importImage(file);
                      requireResult(imageAssetId);
                      update("imageAssetId", imageAssetId);
                    }, "截图已导入工程，保存参考卡后关联。");
                  }} />
              </label>
              {draft.imageAssetId && <>
                <ReferenceImage blob={controller.blobs.get(draft.imageAssetId)} title="参考草稿" />
                <button type="button" className="reference-text-button" onClick={() => update("imageAssetId", undefined)}>从草稿移除截图</button>
              </>}
            </div>
            <label className="reference-form-section">可复用视频布局<select value={draft.layoutMode}
              onChange={(event) => update("layoutMode", event.target.value as Draft["layoutMode"])}>
              <option value="none">不保存布局</option>
              {draft.reusableVideo && <option value="keep">保留卡中布局 · {VIDEO_TEMPLATE_NAMES[draft.reusableVideo.template]}</option>}
              <option value="current" disabled={!currentLayoutAvailable}>保存当前布局 · {VIDEO_TEMPLATE_NAMES[comp.video.template]}</option>
            </select></label>
            {draft.layoutMode !== "none" && <label>布局备注<textarea maxLength={5000} rows={2}
              value={draft.layoutNotes} onChange={(event) => update("layoutNotes", event.target.value)} /></label>}
            {!currentLayoutAvailable && <p className="reference-muted">保存对比布局前，请先设置工程的对比计划。</p>}
            <div className="reference-editor-actions">
              <button type="submit" className="primary" disabled={!draft.id && comp.references.length >= 100}>
                {busy ? "处理中…" : draft.id ? "保存修改" : "保存参考卡"}
              </button>
              {draft.id && <button type="button" onClick={() => setDraft(newDraft())}>取消编辑</button>}
            </div>
          </fieldset>
        </form>
        <div className="reference-register" aria-label="已保存的参考卡">
          {!comp.references.length && <div className="reference-empty"><h3>还没有参考记录</h3><p>从左侧添加来源、人工观察和可复用布局。</p></div>}
          {comp.references.map((card) => {
            const link = httpUrl(card.url);
            const missingBackground = !!card.reusableVideo?.backgroundAssetId && project.assets[card.reusableVideo.backgroundAssetId]?.kind !== "image";
            const blocked = card.reusableVideo?.template === "comparison" && !comparisonReady || missingBackground;
            return <article className="reference-entry" key={card.id}>
              <header><h3>{card.title}</h3><div className="reference-entry-actions">
                <button type="button" disabled={busy} onClick={() => editCard(card)}>编辑</button>
                <button type="button" disabled={busy} onClick={() => void perform(async () => {
                  requireResult(await controller.run("reference.delete", { referenceId: card.id }));
                  if (draft.id === card.id) setDraft(newDraft());
                }, "参考卡已删除。")} aria-label={`删除参考 ${card.title}`}>删除</button>
              </div></header>
              <dl className="reference-metadata">
                <div><dt>来源</dt><dd>{card.source || "未记录"}</dd></div>
                <div><dt>观察日期</dt><dd>{card.observedAt
                  ? <time dateTime={card.observedAt} title={card.observedAt}>{new Date(card.observedAt).toLocaleString("zh-CN")}</time>
                  : "未记录"}</dd></div>
                <div><dt>许可</dt><dd>{licenseNames[card.license ?? "UNKNOWN"]}</dd></div>
                <div><dt>链接</dt><dd>{link ? <a href={link} target="_blank" rel="noopener noreferrer">打开参考来源 ↗</a> : card.url || "未记录"}</dd></div>
                <div><dt>可用片段</dt><dd>{card.excerpt ? `${card.excerpt.startSec} – ${card.excerpt.endSec} 秒` : "未记录"}</dd></div>
              </dl>
              {card.imageAssetId && <ReferenceImage blob={controller.blobs.get(card.imageAssetId)} title={card.title} />}
              <div className="reference-observations">
                <div><h4>结构观察</h4><p>{card.observation || "未记录"}</p></div>
                <div><h4>音频观察</h4><p>{card.audioNote || "未记录"}</p></div>
                <div><h4>视觉观察</h4><p>{card.videoNote || "未记录"}</p></div>
                <div className="reference-inference"><h4>推断 / 待验证</h4><p>{card.inference || "未记录"}</p></div>
              </div>
              {card.reusableVideo && <div className="reference-reusable">
                <div><span>视频布局 · {VIDEO_TEMPLATE_NAMES[card.reusableVideo.template]}</span>
                  <p>{card.reusableVideo.notes || "布局备注未记录"}</p></div>
                <button type="button" disabled={busy || blocked} onClick={() => void perform(async () => {
                  const saved = validateCard(card).reusableVideo;
                  if (!saved) throw new Error("参考卡没有可复用布局。");
                  if (saved.template === "comparison" && !comp.video.comparison) {
                    throw new Error("请先在视频工作区设置工程的对比计划。");
                  }
                  requireResult(await controller.run("video.update", {
                    video: { ...comp.video, template: saved.template, layout: { ...saved.layout },
                      ...(saved.backgroundAssetId ? { backgroundAssetId: saved.backgroundAssetId } : {}) },
                  }));
                }, "视频模板与排版已复用。")}>复用视频布局</button>
                {blocked && <p className="reference-muted">{missingBackground ? "该布局的背景尚未加入当前工程。" : "当前工程尚未设置对比计划。"}</p>}
              </div>}
              <footer><button type="button" disabled={busy} onClick={() => void perform(() => {
                const validated = validateCard(card);
                const filename = Array.from(card.title, (character) =>
                  character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character) ? "-" : character,
                ).join("").slice(0, 80) || "参考卡";
                download(new Blob([JSON.stringify(validated, null, 2)], { type: "application/json;charset=utf-8" }), `${filename}.reference.json`);
              }, "参考卡 JSON 已导出。")}>导出 JSON 卡</button></footer>
            </article>;
          })}
        </div>
      </div>
    </section>
  );
}
