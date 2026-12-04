import { useEffect, useRef, useState } from "react";
import { clone, timelineEnd, uid, working, type Project, type Video } from "../domain/model";
import { FrameRenderer } from "../video/frame-renderer";
import { DEFAULT_VIDEO_LAYOUT, VIDEO_TEMPLATE_NAMES } from "../video/config";
import { videoAssetIds } from "../video/plan";
import { parseSrt, formatSrt } from "../video/srt";
import { download, type WorkbenchController } from "./controller";
import { NumberField } from "./Inspector";
import { FrozenVideoExport } from "./RemixPanel";
import "./video-workspace.css";

export function VideoWorkspace({ project, controller, position }: {
  project: Project; controller: WorkbenchController; position: number;
}) {
  const comp = working(project), video = comp.video;
  const canvas = useRef<HTMLCanvasElement>(null), renderer = useRef<FrameRenderer | null>(null);
  const at = useRef(position); at.current = position;
  const [error, setError] = useState("");
  const [srt, setSrt] = useState("");
  const [offset, setOffset] = useState(0);
  const [tab, setTab] = useState<"captions" | "visuals" | "comparison">("captions");
  const [expanded, setExpanded] = useState(false);
  const expandedCanvas = useRef<HTMLCanvasElement>(null);
  const expandedDialog = useRef<HTMLDialogElement>(null);
  const expandedNow = useRef(expanded); expandedNow.current = expanded;
  const [previewError, setPreviewError] = useState("");
  const [expandedError, setExpandedError] = useState("");
  const layout = video.layout ?? DEFAULT_VIDEO_LAYOUT;
  const range = video.render ?? { width: 1080 as const, height: 1920 as const, fps: 30 as const,
    start_sec: 0, end_sec: Math.min(60, Math.max(1, timelineEnd(comp) || comp.brief.targetSec)), bus_gain: comp.masterGain ?? .7 };
  const update = (next: Video) => controller.run("video.update", { video: next });
  async function action(fn: () => unknown | Promise<unknown>) {
    try { setError(""); await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function failPreview(e: unknown) {
    renderer.current = null;
    setPreviewError(e instanceof Error ? e.message : String(e));
  }
  function copyExpandedFrame() {
    try {
      if (!canvas.current || !expandedCanvas.current) throw new Error("放大预览画布暂不可用");
      const context = expandedCanvas.current.getContext("2d");
      if (!context) throw new Error("放大预览画布暂不可用");
      context.drawImage(canvas.current, 0, 0);
      setExpandedError("");
    } catch (e) { setExpandedError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => {
    controller.setVideoPreviewMode(true);
    return () => controller.setVideoPreviewMode(false);
  }, [controller]);
  useEffect(() => {
    let disposed = false;
    const images: ImageBitmap[] = [];
    renderer.current = null;
    void (async () => {
      try {
        await document.fonts.ready;
        const media: Record<string, ImageBitmap> = {};
        for (const id of videoAssetIds(video)) {
          if (project.assets[id]?.kind !== "image") continue;
          const blob = controller.blobs.get(id);
          if (!blob) throw new Error(`图片尚未载入：${project.assets[id].name}`);
          const image = await createImageBitmap(blob); images.push(image); media[id] = image;
        }
        if (disposed) return;
        const context = canvas.current?.getContext("2d");
        if (!context) throw new Error("视频预览画布暂不可用");
        const preview = clone(project), revision = "video-workspace-preview";
        preview.revisions = [{ id: revision, name: "视频工作草稿", branchId: project.activeBranchId,
          parentRevisionId: null, kind: "snapshot", createdAt: new Date(0).toISOString(), composition: clone(comp) }];
        const next = new FrameRenderer({ project: preview, revision_id: revision, start_sec: range.start_sec,
          end_sec: range.end_sec, width: 720, height: 1280, fps: 30, mix_peaks: [] },
          video.backgroundAssetId ? media[video.backgroundAssetId] : undefined, media);
        next.draw(context, Math.max(range.start_sec, Math.min(range.end_sec - 1 / 30, at.current)));
        // Publish only a usable preview. A failed first frame must not be
        // retried by each playback clock outside this guarded preparation.
        renderer.current = next;
        setPreviewError("");
        if (expandedNow.current) copyExpandedFrame();
      } catch (e) { if (!disposed) failPreview(e); }
      finally { images.forEach(image => image.close()); }
    })();
    return () => { disposed = true; renderer.current = null; };
  }, [project, controller, comp, video, range.start_sec, range.end_sec]);
  useEffect(() => {
    if (!renderer.current) return;
    try {
      const context = canvas.current?.getContext("2d");
      if (!context) throw new Error("视频预览画布暂不可用");
      renderer.current.draw(context, Math.max(range.start_sec, Math.min(range.end_sec - 1 / 30, position)));
    } catch (e) { failPreview(e); return; }
    if (expanded) copyExpandedFrame();
  }, [position, range.start_sec, range.end_sec, expanded]);
  useEffect(() => {
    try {
      if (expanded) {
        if (!expandedDialog.current) throw new Error("放大预览暂不可用");
        expandedDialog.current.showModal();
        if (renderer.current) copyExpandedFrame();
      } else expandedDialog.current?.close();
    } catch (e) {
      setExpandedError(e instanceof Error ? e.message : String(e));
      if (expanded) setExpanded(false);
    }
  }, [expanded]);

  function selectTemplate(template: Video["template"]) {
    if (template === video.template) return;
    if (template !== "comparison") { update({ ...video, template }); return; }
    if (video.comparison) { update({ ...video, template }); setTab("comparison"); return; }
    const input = comp.remixPlan?.inputs.find(item => item.role === "source");
    const source = (input ? project.assets[input.asset_id] : undefined) ?? Object.values(project.assets).find(a => a.kind === "audio");
    if (!source || source.durationSec < .1) { setError("请先导入原版音频"); return; }
    const sourceOffset = input ? input.source_offset_sec + input.start_sec : 0;
    const end = Math.min(range.end_sec, range.start_sec + source.durationSec - sourceOffset);
    const middle = range.start_sec + (end - range.start_sec) / 2;
    update({ ...video, template, render: { ...range, end_sec: end }, comparison: {
      sourceAssetId: source.id, sourceOffsetSec: sourceOffset, segments: [
        { id: uid(), startSec: range.start_sec, endSec: middle, mode: "original" },
        { id: uid(), startSec: middle, endSec: end, mode: "adapted" },
      ],
    } });
    setTab("comparison");
  }
  return <div className="video-workspace">
    <div className="video-canvas-pane">
      <canvas ref={canvas} width={720} height={1280} aria-label="视频工程实时画面" data-testid="video-stage" data-time={position} />
      <output className="video-preview-caption" data-testid="video-current-subtitles">{video.subtitles.filter(s => position >= s.startSec && position < s.endSec).map(s => s.text).join("\n")}</output>
      <button className="video-expand" onClick={() => setExpanded(true)}>放大画面</button>
      <p className="hint">工作草稿 · 与导出共用逐帧渲染器。下方播放控制使用同一工程时间{video.template === "comparison" ? "和原版 / 改编切换计划" : ""}。</p>
    </div>
    <div className="video-controls">
      <div className="video-template-choices" aria-label="视频样式">
        {Object.entries(VIDEO_TEMPLATE_NAMES).map(([id, label]) => <button key={id} className={video.template === id ? "active" : ""}
          onClick={() => selectTemplate(id as Video["template"])}>{label}</button>)}
      </div>
      <label className="field"><span>视频标题</span><input aria-label="视频标题" key={video.title} defaultValue={video.title}
        maxLength={200} onBlur={e => update({ ...video, title: e.target.value })} /></label>
      <div className="video-option-row">
        <label>强调色<select aria-label="视频强调色" value={layout.accent} onChange={e => update({ ...video, layout: { ...layout, accent: e.target.value as typeof layout.accent } })}>
          <option value="sage">灰绿</option><option value="sand">浅砂</option><option value="slate">灰蓝</option><option value="rose">灰红</option></select></label>
        <label>字幕位置<select aria-label="字幕位置" value={layout.subtitlePlacement} onChange={e => update({ ...video, layout: { ...layout, subtitlePlacement: e.target.value as "bottom" | "center" } })}>
          <option value="bottom">底部</option><option value="center">中部</option></select></label>
        <label>背景适配<select aria-label="背景适配" value={layout.backgroundFit} onChange={e => update({ ...video, layout: { ...layout, backgroundFit: e.target.value as "cover" | "contain" } })}>
          <option value="cover">铺满裁切</option><option value="contain">完整显示</option></select></label>
      </div>
      <label className="upload-label">选择本地背景图<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="背景图片文件"
        onChange={e => { const file = e.target.files?.[0]; if (file) void action(async () => { const id = await controller.importImage(file); if (id) update({ ...working(controller.service.project!).video, backgroundAssetId: id }); }); e.target.value = ""; }} /></label>
      {video.backgroundAssetId && <button onClick={() => update({ ...video, backgroundAssetId: undefined })}>移除背景</button>}
      <nav className="video-editor-tabs">
        <button onClick={() => setTab("captions")} className={tab === "captions" ? "active" : ""}>字幕 / SRT</button>
        <button onClick={() => setTab("visuals")} className={tab === "visuals" ? "active" : ""}>视觉事件</button>
        {video.template === "comparison" && <button onClick={() => setTab("comparison")} className={tab === "comparison" ? "active" : ""}>对比计划</button>}
      </nav>
      {tab === "captions" && <section className="video-editor-section">
        <button onClick={() => update({ ...video, subtitles: [...video.subtitles, { id: uid(), text: "新字幕", startSec: Math.min(position, 597), endSec: Math.min(position + 3, 600) }] })}>添加手动字幕</button>
        {video.subtitles.map((s, i) => <div className="video-cue-editor" key={s.id}>
          <textarea aria-label={`字幕 ${i + 1} 文本`} key={s.text} defaultValue={s.text} maxLength={200}
            onBlur={e => update({ ...video, subtitles: video.subtitles.map(v => v.id === s.id ? { ...v, text: e.target.value } : v) })} />
          <NumberField label={`字幕 ${i + 1} 开始`} value={s.startSec} onCommit={value => update({ ...video, subtitles: video.subtitles.map(v => v.id === s.id ? { ...v, startSec: value } : v) })} />
          <NumberField label={`字幕 ${i + 1} 结束`} value={s.endSec} onCommit={value => update({ ...video, subtitles: video.subtitles.map(v => v.id === s.id ? { ...v, endSec: value } : v) })} />
          <button aria-label={`删除字幕 ${i + 1}`} onClick={() => update({ ...video, subtitles: video.subtitles.filter(v => v.id !== s.id) })}>删除</button>
        </div>)}
        <label className="upload-label">读取 SRT 文件<input type="file" accept=".srt,text/plain" aria-label="SRT 文件" onChange={e => {
          const file = e.target.files?.[0]; if (file) void action(async () => { if (file.size > 256 * 1024) throw new Error("SRT 超过 256 KiB"); setSrt(await file.text()); }); e.target.value = "";
        }} /></label>
        <textarea aria-label="SRT 内容" value={srt} onChange={e => setSrt(e.target.value)} placeholder="粘贴 SRT；导入会替换当前字幕，可撤销" />
        <NumberField label="SRT 相对起点 / 工程秒" value={offset} onCommit={setOffset} />
        <div className="video-option-row"><button onClick={() => void action(() => update({ ...video, subtitles: parseSrt(srt, { offsetSec: offset }) }))}>导入并替换字幕</button>
          <button onClick={() => void action(() => download(new Blob([formatSrt(video.subtitles, { offsetSec: offset })], { type: "text/plain;charset=utf-8" }), `${project.name}.srt`))}>导出 SRT</button></div>
        <p className="hint">默认 0 表示工程绝对秒。选区字幕可填该选区工程起点；同一起点用于导出。字幕修改复用未变音频缓存。</p>
      </section>}
      {tab === "visuals" && <section className="video-editor-section">
        <p className="hint">梗图字幕样式按事件时间显示本地图片；重叠事件后添加的在上层。</p>
        <button onClick={() => { const image = Object.values(project.assets).find(a => a.kind === "image"); if (!image) { setError("请先导入本地背景图或参考截图"); return; }
          update({ ...video, visuals: [...video.visuals ?? [], { id: uid(), assetId: image.id, startSec: Math.min(position, 597), endSec: Math.min(position + 3, 600), motion: "none", caption: "" }] }); }}>添加视觉事件</button>
        {(video.visuals ?? []).map((v, i) => <div className="video-cue-editor" key={v.id}>
          <select aria-label={`视觉 ${i + 1} 图片`} value={v.assetId} onChange={e => update({ ...video, visuals: video.visuals!.map(x => x.id === v.id ? { ...x, assetId: e.target.value } : x) })}>
            {Object.values(project.assets).filter(a => a.kind === "image").map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <NumberField label={`视觉 ${i + 1} 开始`} value={v.startSec} onCommit={value => update({ ...video, visuals: video.visuals!.map(x => x.id === v.id ? { ...x, startSec: value } : x) })} />
          <NumberField label={`视觉 ${i + 1} 结束`} value={v.endSec} onCommit={value => update({ ...video, visuals: video.visuals!.map(x => x.id === v.id ? { ...x, endSec: value } : x) })} />
          <input aria-label={`视觉 ${i + 1} 说明`} key={v.caption} defaultValue={v.caption} onBlur={e => update({ ...video, visuals: video.visuals!.map(x => x.id === v.id ? { ...x, caption: e.target.value } : x) })} />
          <select aria-label={`视觉 ${i + 1} 动画`} value={v.motion} onChange={e => update({ ...video, visuals: video.visuals!.map(x => x.id === v.id ? { ...x, motion: e.target.value as typeof v.motion } : x) })}>
            <option value="none">静态</option><option value="pulse">轻强调</option><option value="slide">短滑入</option></select>
          <button onClick={() => update({ ...video, visuals: video.visuals!.filter(x => x.id !== v.id) })}>删除</button>
        </div>)}
      </section>}
      {tab === "comparison" && video.comparison && <section className="video-editor-section">
        <label>原版素材<select aria-label="原版素材" value={video.comparison.sourceAssetId} onChange={e => update({ ...video, comparison: { ...video.comparison!, sourceAssetId: e.target.value } })}>
          {Object.values(project.assets).filter(a => a.kind === "audio").map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <NumberField label="原版源起点 / 秒" value={video.comparison.sourceOffsetSec} onCommit={value => update({ ...video, comparison: { ...video.comparison!, sourceOffsetSec: value } })} />
        <p className="hint">原版源时间 = 原版源起点 + 工程时间 − 导出起点。切换标签和音频共用此计划。</p>
        {video.comparison.segments.map((s, i) => <div className="video-cue-editor" key={s.id}>
          <select aria-label={`对比 ${i + 1} 声音`} value={s.mode} onChange={e => update({ ...video, comparison: { ...video.comparison!, segments: video.comparison!.segments.map(v => v.id === s.id ? { ...v, mode: e.target.value as typeof s.mode } : v) } })}>
            <option value="original">原版</option><option value="adapted">改编</option></select>
          <span className="mono">{s.startSec.toFixed(3)} – {s.endSec.toFixed(3)} s</span>
          {i < video.comparison!.segments.length - 1 && <NumberField label={`切换 ${i + 1} / 工程秒`} value={s.endSec} onCommit={value => update({ ...video, comparison: { ...video.comparison!, segments: video.comparison!.segments.map((v, index) => index === i ? { ...v, endSec: value } : index === i + 1 ? { ...v, startSec: value } : v) } })} />}
        </div>)}
        <button onClick={() => { const segments = video.comparison!.segments, last = segments.at(-1)!; const mid = (last.startSec + last.endSec) / 2;
          update({ ...video, comparison: { ...video.comparison!, segments: [...segments.slice(0, -1), { ...last, endSec: mid }, { ...last, id: uid(), startSec: mid, mode: last.mode === "original" ? "adapted" : "original" }] } }); }}>拆分末段并切换声音</button>
      </section>}
      {error && <p role="alert" className="video-error">{error}</p>}
      {previewError && <p role="alert" className="video-error">{previewError}</p>}
      {expandedError && !expanded && <p role="alert" className="video-error">{expandedError}</p>}
      <FrozenVideoExport key={project.id} project={project} controller={controller} />
    </div>
    <dialog className="video-expanded-dialog" ref={expandedDialog} onCancel={() => setExpanded(false)} onClick={e => { if (e.target === e.currentTarget) setExpanded(false); }}>
      <button onClick={() => setExpanded(false)}>返回编辑</button>
      {(previewError || expandedError) && <p role="alert" className="video-error">{previewError || expandedError}</p>}
      <canvas ref={expandedCanvas} width={720} height={1280} aria-label="放大的视频画面" />
    </dialog>
  </div>;
}
