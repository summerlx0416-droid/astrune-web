/// <reference lib="webworker" />
import {deriveCategory,type CategorySettings,type MelodyAnalysis,type ScoreCategory} from './category-core';
const port=self as unknown as DedicatedWorkerGlobalScope;
port.onmessage=(event:MessageEvent<unknown>)=>{
  try{
    const data=event.data as {document:unknown;category:ScoreCategory;title:string;settings:CategorySettings;rawRevisionId:string;analysis?:MelodyAnalysis};
    const a=data?.analysis;
    if(!data || (a?.evidence!==undefined && !(a.evidence instanceof Map)) ||
      (a?.continuations!==undefined && !(a.continuations instanceof Map)) ||
      (a?.edited!==undefined && !(a.edited instanceof Set)))throw Error('乐谱生成输入无效。');
    port.postMessage({result:deriveCategory(data.document,data.category,data.title,data.settings,data.rawRevisionId,a)});
  }catch(e){port.postMessage({error:e instanceof Error?e.message.slice(0,1000):'生成失败，请检查音符。'});}finally{port.close();}
};
