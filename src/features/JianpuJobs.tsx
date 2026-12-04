import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect,useState} from 'react';
import {TaskSpaceSummary} from "./TaskSpaceSummary";
import type {WorkbenchController} from './controller';

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}


export function JianpuJobs({controller,projectId,libraryIdentity}:{controller:WorkbenchController;projectId:string;libraryIdentity:string}){
  useLocale();
  const [error,setError]=useState(''),[pending,setPending]=useState(false);
  const state=controller.state.jianpuExport?.projectId===projectId?controller.state.jianpuExport:null,job=state?.job;
  useEffect(()=>{void controller.refreshJianpuJobs();},[controller,projectId,libraryIdentity]);
  async function act(action:()=>Promise<void>){setPending(true);setError('');try{await action();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setPending(false);}}
  const labels={queued:'等待中',running:'处理中',cancel_requested:'正在取消',completed:'已完成',failed:'失败，未保存',cancelled:'已取消',interrupted:'中断，待核对'};
  return <section className="gz-jobs" aria-label={t("简谱导出任务")}><h3>{t("简谱导出任务")}</h3>
    <p className="hint">{t("重启后可刷新历史，查看原固定版本并明确重试。失败任务保留原记录。")}</p>
    <button disabled={pending||state?.loading} onClick={()=>void act(()=>controller.refreshJianpuJobs())}>{t("刷新历史")}</button>
    {(error||state?.error)&&<p role="alert">{m(error||state?.error)}</p>}
    <ul>{state?.history.map(item=><li key={item.job_id}><button disabled={pending} onClick={()=>void act(()=>controller.selectJianpuJob(item.job_id))}>
      {item.request?.output_name} · {m(labels[item.status])}</button></li>)}</ul>
    {job&&<div><p>{m(labels[job.status])} · {m(job.stage)}</p><p>{t("固定版本：")}<code>{job.revision_id}</code></p>
      <TaskSpaceSummary job={job}/>
      <p>{t("目录：{value1}", {value1: uiValue(job.request?.output_directory)})}</p><p>{t("名称：{value1}", {value1: uiValue(job.request?.output_name)})}</p>
      {job.error&&<p role="alert">{m(job.error.message)}</p>}
      {['queued','running','cancel_requested'].includes(job.status)&&<button disabled={pending} onClick={()=>void act(()=>controller.cancelJianpuJob(job.job_id))}>{t("取消本次导出")}</button>}
      {['failed','cancelled','interrupted'].includes(job.status)&&<button disabled={pending} onClick={()=>void act(()=>controller.retryJianpuJob(job.job_id))}>{t("按原版本和目标重试")}</button>}
    </div>}
  </section>;
}
