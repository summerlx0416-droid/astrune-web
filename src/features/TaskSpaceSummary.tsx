import {t, formatDate} from '../i18n/core';
import {useLocale} from '../i18n/react';
import type {SpaceBudgetReport} from "../../desktop/workspace-space";

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}

const bytes=(value:unknown):value is string=>typeof value==="string"&&/^[0-9]+$/.test(value);
const gib=(value:string)=>(Number(value)/1024**3).toFixed(3)+" GiB";
/** Historical imported jobs may have no report; never manufacture one. */
export function TaskSpaceSummary({job}:{job:unknown}){
  useLocale();
  if(!job||typeof job!=="object"||!("space" in job)||!job.space||typeof job.space!=="object")return null;
  const report=job.space as SpaceBudgetReport;
  if(report.policy!=="OBSERVATION_NOT_WRITE_GUARANTEE"||!bytes(report.total_required_bytes)||
    !bytes(report.task_limit_bytes)||!Array.isArray(report.volumes))return <p>{t("任务空间预估记录不完整，请重新读取。")}</p>;
  const valid=report.volumes.every(v=>v&&bytes(v.required_bytes)&&bytes(v.held_bytes)&&bytes(v.safety_bytes)&&
    bytes(v.minimum_available_bytes)&&Array.isArray(v.canonical_paths)&&v.canonical_paths.every(p=>typeof p==="string"));
  if(!valid)return <p>{t("磁盘预估详情无法确认，请重新读取。")}</p>;
  return <details className="processing-note"><summary>{t("预计空间 {value1} · 本任务上限 {value2}", {value1: uiValue(gib(report.total_required_bytes)), value2: uiValue(gib(report.task_limit_bytes))})}</summary>
    <p>{t("读取时间：{value1}。这是需求预估和进程内预留，未来写入仍可能失败。", {value1: uiValue(formatDate(report.observed_at))})}</p>
    {report.volumes.map((volume,index)=><p key={index}>{t("{value1}：本任务需 {value2}， 已有任务预留 {value3}，安全余量 {value4}，当时可用 {value5}。", {value1: uiValue(volume.canonical_paths.join(t("；"))), value2: uiValue(gib(volume.required_bytes)), value3: uiValue(gib(volume.held_bytes)), value4: uiValue(gib(volume.safety_bytes)), value5: uiValue(gib(volume.minimum_available_bytes))})}</p>)}
    {report.outcome!=="ok"&&<p role="alert">{t("本次空间检查未通过：{value1}。", {value1: uiValue(t(report.outcome))})}</p>}
  </details>;
}
