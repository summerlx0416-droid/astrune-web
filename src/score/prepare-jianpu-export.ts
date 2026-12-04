import type {Project} from '../domain/model';
import {validateProject} from '../domain/validation';
import {arrangementAssert as ok,stableId} from './arrangement-common';
import {arrangementExportTrace} from './arrangement-export';
import {parseJianpuOptions,renderJianpu} from './jianpu';
import type {JianpuOptions} from './guzheng-types';

/** A fixed snapshot is mandatory. Score quantization never changes performance seconds. */
export function prepareJianpuExport(value:unknown,revisionId:string,options:JianpuOptions){
  const project:Project=validateProject(value);stableId(revisionId,'revisionId');
  const revision=project.revisions.find(r=>r.id===revisionId);
  ok(revision,'固定简谱来源不属于当前工程','REVISION_NOT_FOUND');
  const doc=revision.composition.noteDocument;
  ok(doc,'固定版本缺少音符文档','NOTE_DOCUMENT_MISSING');
  const score=renderJianpu(doc,parseJianpuOptions(options));
  const {pages,...notation}=score;
  return {pages,manifest:{format:'shengxu-fixed-jianpu-export/1' as const,projectId:project.id,
    revision:{id:revision.id,branchId:revision.branchId,parentRevisionId:revision.parentRevisionId,name:revision.name,kind:revision.kind,createdAt:revision.createdAt},
    sourceDocument:structuredClone(doc),notation,
    ...(revision.composition.noteArrangement?{arrangement:arrangementExportTrace(project,revision)}:{}),
    warnings:['派生简谱，保留原始演奏秒与单独量化谱面；不表示原谱、人工读谱或真人可演奏性已通过。',
      '参考WAV仅表示目标音高，不表示真实古筝音色或技法。']}};
}
