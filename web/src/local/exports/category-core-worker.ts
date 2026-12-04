/// <reference lib="webworker" />
import {deriveCategory,type CategorySettings,type ScoreCategory} from './category-core';
const port=self as unknown as DedicatedWorkerGlobalScope;
port.onmessage=(event:MessageEvent<unknown>)=>{
  try{
    const data=event.data as {document:unknown;category:ScoreCategory;title:string;settings:CategorySettings;rawRevisionId:string};
    if(!data||Object.keys(data).sort().join(',')!=='category,document,rawRevisionId,settings,title'||JSON.stringify(data).length>2*1024*1024)throw Error('乐谱生成输入无效或过大。');
    port.postMessage({result:deriveCategory(data.document,data.category,data.title,data.settings,data.rawRevisionId)});
  }catch(e){port.postMessage({error:e instanceof Error?e.message.slice(0,1000):'生成失败，请检查音符。'});}finally{port.close();}
};
