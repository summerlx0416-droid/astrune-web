import type {NoteDocument} from '../../../../src/score/types';
import {parseNoteDocument} from '../../../../src/score/notes';
import {renderNotationLocal} from './notation';
import {renderCategoryPages} from './category-pages';
import type {CategoryDraft,CategorySettings,ScoreCategory} from './category-core';
import {GAME_PRESETS} from '../../../../src/score/game-presets';
import {finishScorePages} from './score-folio';
export type CategoryScore=CategoryDraft&{sourceSha256:string;pages:string[];musicXml?:string;timbreVersion:'astrune-synthesis/1'};
let busy=false;
export async function generateCategoryScore(document:NoteDocument,category:ScoreCategory,title:string,settings:CategorySettings,rawRevisionId:string,signal:AbortSignal):Promise<CategoryScore>{
  if(busy)throw Error('请先等待或取消当前生成。');
  if(signal.aborted)throw new DOMException('Cancelled','AbortError');
  const serialized=JSON.stringify(document);if(serialized.length>4*1024*1024)throw Error('音符文档过大。');
  busy=true;
  try{
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));
    const sourceSha256=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
    const draft=await new Promise<CategoryDraft>((resolve,reject)=>{
      const worker=new Worker(new URL('./category-core-worker.ts',import.meta.url),{type:'module',name:'astrune-category-generator'});let settled=false;
      const clean=()=>{worker.terminate();clearTimeout(timer);signal.removeEventListener('abort',cancel);};
      const fail=(e:Error)=>{if(settled)return;settled=true;clean();reject(e);};
      const cancel=()=>fail(new DOMException('Cancelled','AbortError'));
      const timer=setTimeout(()=>fail(Error('生成超时，请缩短片段。')),60000);
      signal.addEventListener('abort',cancel,{once:true});worker.onerror=()=>fail(Error('本机乐谱生成失败。'));worker.onmessageerror=()=>fail(Error('乐谱结果无法读取。'));
      worker.onmessage=(e:MessageEvent<{error?:string;result?:CategoryDraft}>)=>{if(settled)return;try{if(e.data.error)throw Error(e.data.error);const r=e.data.result;
        if(!r||r.format!=='astrune-category-score/1'||r.category!==category||r.sourceDocumentId!==document.id||r.mappings.length!==document.notes.length||JSON.stringify(r).length>12*1024*1024)throw Error('派生乐谱结果无效。');
        parseNoteDocument(r.document);settled=true;clean();resolve(r);
      }catch(error){fail(error instanceof Error?error:Error('乐谱结果无效。'));}};
      if(signal.aborted){cancel();return;}try{worker.postMessage({document,category,title,settings,rawRevisionId});}catch{fail(Error('乐谱输入无法传递。'));}
    });
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');
    const result:CategoryScore={...draft,sourceSha256,pages:[],timbreVersion:'astrune-synthesis/1'};
    if(category==='piano'){const rendered=await renderNotationLocal(draft.document,draft.notationOptions,signal);result.pages=rendered.pages;result.musicXml=rendered.xml;}
    else if(category!=='notes')result.pages=await renderCategoryPages({kind:category,document:draft.document,title,tonicMidi:settings.tonicMidi,
      ...(category==='game'?{keyRows:draft.mappings.map(m=>({noteId:m.noteId,key:m.key,pitch:m.pitch,startSec:m.startSec,durationSec:m.durationSec})),presetTitle:GAME_PRESETS.find(p=>p.id===settings.gamePresetId)!.title,
        keyLegend:GAME_PRESETS.find(p=>p.id===settings.gamePresetId)!.profile.keys.map(k=>({label:k.label,pitch:k.pitch}))}:{})},signal);
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');
    result.pages=await finishScorePages(result.pages,category,signal);
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');return result;
  }finally{busy=false;}
}
