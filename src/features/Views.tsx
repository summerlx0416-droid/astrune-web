import { useState } from "react";
import {
  activeBranch,
  TEMPLATES,
  uid,
  working,
  type Category,
  type Project,
  type Template,
} from "../domain/model";
import type { WorkbenchController } from "./controller";
import { categories } from "./Sidebar";
import { RemixPanel } from "./RemixPanel";
import {ArrangementPanel} from './ArrangementPanel';
import {GuzhengPanel} from './GuzhengPanel';
import {JianpuJobs} from './JianpuJobs';
import type {ArrangeCommand} from '../score/arrangement-types';
import type {PerformerReviewCall} from '../score/performer-review-types';
export function Arrangement({
  project,
  category,
  controller,
  position,
}: {
  project: Project;
  category: Category;
  controller: WorkbenchController;
  position: number;
}) {
  const comp = working(project);
  const [template, setTemplate] = useState<Template>(comp.template);
  const [source, setSource] = useState("");
  const [arranging,setArranging]=useState(false),[arrangeError,setArrangeError]=useState('');
  const library=controller.state.desktopStatus;
  const reviewNavigation = controller.navigationRevision;
  const performerReviewCall: PerformerReviewCall = async (tool, params) => {
    const sameView = () => controller.desktop && !!library && controller.state.desktopStatus?.root === library.root &&
      controller.state.desktopStatus.library_id === library.library_id && controller.navigationRevision === reviewNavigation &&
      controller.state.project?.id === project.id && controller.state.project.version === project.version &&
      controller.state.project.activeBranchId === project.activeBranchId;
    if (!sameView() || params.project_id !== project.id ||
      (tool !== 'ui_performer_review_read' && params.expected_generation !== project.version))
      throw new Error('素材库、工程或当前版本已变化，请刷新复核记录后重新填写。');
    const value = await controller.libraryRequest<unknown>(tool, params);
    if (!sameView()) throw new Error('请求期间素材库、工程或当前版本已变化，尚未在当前视图确认结果；请到原工程核对历史。');
    return value;
  };
  async function applyArrangement(command:ArrangeCommand){
    const current=controller.state.project,currentLibrary=controller.state.desktopStatus;
    if(!controller.desktop||!library||!currentLibrary)throw new Error('请在桌面版打开工程后生成候选。');
    if(currentLibrary.root!==library.root||currentLibrary.library_id!==library.library_id||!current||current.id!==project.id||current.activeBranchId!==project.activeBranchId||current.version!==project.version)
      throw new Error('工程或素材库已变化，请重新预览。');
    setArranging(true);setArrangeError('');
    try{const result=await controller.run('arrange',command);if(result===undefined)throw new Error(controller.state.error||'候选未保存');return result;}
    catch(error){setArrangeError(error instanceof Error?error.message:String(error));throw error;}
    finally{setArranging(false);}
  }
  if(category==='game'||category==='piano')return <div className="category-config">
    <h2>{category==='game'?'游戏乐谱适配':'钢琴编配'}</h2>
    <p className="hint">选择固定的原曲校订版本，先检查具体改动和冲突，再保存独立候选。</p>
    {(!controller.desktop||!library)&&<p className="hint">请在桌面版连接素材库后生成候选。</p>}
    <ArrangementPanel key={JSON.stringify([library?.root,library?.library_id,project.id,project.activeBranchId,category])} preferredTarget={category} project={project} disabled={arranging||!controller.desktop||!library} onArrange={applyArrangement}/>
    {arrangeError&&<p role="alert">{arrangeError}</p>}
  </div>;
  if(category==='guzheng')return <div className="category-config"><h2>古筝编配与简谱</h2>
    <p className="hint">使用明确旋律、用户定弦和和声生成独立候选。规则检查不代替演奏者确认。</p>
    <GuzhengPanel key={JSON.stringify([library?.root,library?.library_id,project.id])} project={project}
      libraryIdentity={library?JSON.stringify([library.root,library.library_id]):''} disabled={arranging||!controller.desktop||!library}
      onApply={async command=>{await applyArrangement(command);}}
      onQuantize={async gridTicks=>{const result=await controller.run('notes.quantize',{gridTicks});if(result===undefined)throw new Error(controller.state.error||'谱面量化未保存');}}
      onExportJianpu={options=>controller.exportJianpu(options)}
      onPerformerReviewCall={controller.desktop&&library?performerReviewCall:undefined}/>
    {controller.desktop&&library&&<JianpuJobs key={JSON.stringify([library.root,library.library_id,project.id])} controller={controller} projectId={project.id} libraryIdentity={JSON.stringify([library.root,library.library_id])}/>}
    {arrangeError&&<p role="alert">{arrangeError}</p>}
  </div>;
  if (category !== "remix") {
    const title = categories.find((c) => c.id === category)!.name;
    const transcripts = project.revisions.filter(
      (r) => r.kind === "transcription",
    );
    return (
      <div className="category-config">
        <div>
          <span className="eyebrow">创作配置</span>
          <h2>{title}</h2>
          <p className="hint">
            此处保存创作配置。转录与校订请使用音符工作区；完成后创建固定快照，再选择编配目标。
          </p>
        </div>
        <div className="config-fields">
          <label className="field">
            <span>原曲转录来源</span>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              disabled={!transcripts.length}
            >
              <option value="">
                {transcripts.length ? "请选择真实转录版本" : "无真实转录结果"}
              </option>
              {transcripts.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={() =>
              controller.run("category.configure", {
                category,
                name: `${title}配置 ${project.branches.length}`,
              })
            }
          >
            创建独立配置分支
          </button>
          <button
            disabled={!source || category === "transcribe"}
            onClick={() =>
              controller.run("revision.branch", {
                revisionId: source,
                name: `${title}派生`,
                category,
              })
            }
          >
            从转录源派生
          </button>
        </div>
        <p className="route-note">
          原曲转录 → 游戏 / 古筝 / 钢琴分别派生；配置分支不代表已完成改编。
        </p>
      </div>
    );
  }
  return (
    <div className="arrangement-view">
      <div className="arrangement-heading">
        <div>
          <span className="eyebrow">热歌改编 / 工作副本</span>
          <h2>
            {TEMPLATES[comp.template].name}
            <small>{activeBranch(project).name}</small>
          </h2>
        </div>
        <div className="template-picker">
          <select
            aria-label="工程模板"
            value={template}
            onChange={(e) => setTemplate(e.target.value as Template)}
          >
            {Object.entries(TEMPLATES).map(([id, def]) => (
              <option key={id} value={id}>
                {def.name}
              </option>
            ))}
          </select>
          <button
            onClick={() =>
              controller.run(
                "template.apply",
                {
                  template,
                  name: `${TEMPLATES[template].name} ${project.branches.length}`,
                },
                "template",
              )
            }
          >
            套用为新分支
          </button>
        </div>
      </div>
      <RemixPanel key={project.id} project={project} controller={controller} />
      <div className="arrangement-info">
        <span>
          <i className="status-dot live" />
          本地音频编辑可用
        </span>
        <span>模板创建轨道与段落 · 在制作方案中生成声音候选</span>
        <label className="bpm">
          BPM{" "}
          <input
            aria-label="手动 BPM"
            type="number"
            placeholder="未分析"
            key={comp.config.bpm}
            defaultValue={comp.config.bpm ?? ""}
            onBlur={(e) =>
              controller.run("config.update", {
                config: {
                  ...comp.config,
                  bpm: e.target.value ? Number(e.target.value) : null,
                },
              })
            }
          />
          <small>手动</small>
        </label>
      </div>
      <div className="structure-heading">
        <span>段落标记</span>
        <button
          onClick={() =>
            controller.run("markers.update", {
              markers: [
                ...comp.markers,
                { id: uid(), timeSec: position, label: "新段落" },
              ],
            })
          }
        >
          ＋ 在播放头添加
        </button>
      </div>
      <div className="markers-editor">
        {comp.markers.map((m, i) => (
          <div key={m.id} className="marker-card">
            <span className="mono">{String(i + 1).padStart(2, "0")}</span>
            <input
              aria-label={`段落 ${i + 1} 名称`}
              defaultValue={m.label}
              key={m.label}
              onBlur={(e) =>
                controller.run("markers.update", {
                  markers: comp.markers.map((x) =>
                    x.id === m.id ? { ...x, label: e.target.value } : x,
                  ),
                })
              }
            />
            <input
              className="mono"
              aria-label={`段落 ${i + 1} 时间`}
              type="number"
              min="0"
              max="600"
              step="0.1"
              defaultValue={m.timeSec}
              key={m.timeSec}
              onBlur={(e) =>
                controller.run("markers.update", {
                  markers: comp.markers.map((x) =>
                    x.id === m.id
                      ? { ...x, timeSec: Number(e.target.value) }
                      : x,
                  ),
                })
              }
            />
            <small>秒</small>
            <button
              aria-label={`删除段落 ${m.label}`}
              onClick={() =>
                controller.run("markers.update", {
                  markers: comp.markers.filter((x) => x.id !== m.id),
                })
              }
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="workspace-note">
        从素材库添加音频，在下方时间轴编排。自动分轨请使用素材库音频处理入口；转录与校订请进入音符工作区并查看后端状态。
        <span className="mono">LOCAL FIRST</span>
      </div>
    </div>
  );
}
export { VideoWorkspace as VideoPreview } from "./VideoWorkspace";
export { ReferenceWorkspace as References } from "./ReferenceWorkspace";
