import type {NoteDocument} from '../../../../src/score/types';
import {renderNotationLocal} from './notation';
import {sanitizeNotationSvg} from './svg-safety';

export interface ProductPreviewSettings {tonicMidi:number;gamePresetId:string;octaveFit:boolean}
export interface ProductScorePreview {
  pages:string[];
  warnings:string[];
  unmapped:number;
  kind:'numbered'|'staff'|'keys';
  keyEvents?:{pitch:number;startSec:number;durationSec:number;key:string|null}[];
}
type Target='notes'|'piano'|'guzheng'|'game';
const MAX_BYTES=8*1024*1024;
let generating=false;
const aborted=()=>new DOMException('Cancelled','AbortError');
function settingsValid(value:ProductPreviewSettings):boolean {
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).sort().join(',')==='gamePresetId,octaveFit,tonicMidi'&&
    Number.isInteger(value.tonicMidi)&&value.tonicMidi>=0&&value.tonicMidi<=127&&
    typeof value.gamePresetId==='string'&&value.gamePresetId.length<=100&&/^[A-Za-z0-9-]*$/.test(value.gamePresetId)&&
    typeof value.octaveFit==='boolean';
}
function checkResult(value:unknown,durationSec:number,sanitized=false):ProductScorePreview {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('本机预览返回无效结果。');
  const r=value as ProductScorePreview,fields=Object.keys(r).sort().join(',');
  if(!['kind,pages,unmapped,warnings','keyEvents,kind,pages,unmapped,warnings'].includes(fields)||
    !['numbered','staff','keys'].includes(r.kind)||!Array.isArray(r.pages)||r.pages.length<1||r.pages.length>32||
    !Array.isArray(r.warnings)||r.warnings.length>32||r.warnings.some(x=>typeof x!=='string'||x.length>1000)||
    !Number.isSafeInteger(r.unmapped)||r.unmapped<0||r.unmapped>5000)throw Error('本机预览返回无效结果。');
  let bytes=0;
  for(const page of r.pages){if(typeof page!=='string'||(bytes+=new TextEncoder().encode(page).length)>MAX_BYTES)throw Error('预览页面过大，请缩短片段后重试。');}
  if(r.kind==='keys'){
    if(!Array.isArray(r.keyEvents)||r.keyEvents.length>5000)throw Error('按键预览事件无效。');
    for(const e of r.keyEvents)if(!e||Object.keys(e).sort().join(',')!=='durationSec,key,pitch,startSec'||
      !Number.isInteger(e.pitch)||e.pitch<0||e.pitch>127||!Number.isFinite(e.startSec)||e.startSec<0||
      !Number.isFinite(e.durationSec)||e.durationSec<.001||e.startSec+e.durationSec>durationSec+1e-9||
      !(e.key===null||typeof e.key==='string'&&e.key.length>0&&e.key.length<=200))throw Error('按键预览事件无效。');
    if(r.keyEvents.filter(e=>e.key===null).length!==r.unmapped)throw Error('按键预览未映射数量不一致。');
  }else if(Object.hasOwn(r,'keyEvents')||r.unmapped!==0)throw Error('谱面预览返回无效映射。');
  // The existing notation allowlist deliberately has no metadata element.
  // Our two fixed generators emit escaped JSON text there; remove only that
  // inert text-only form, leaving every other tag to the unchanged sanitizer.
  return {...r,pages:sanitized?r.pages:r.pages.map((svg,index)=>sanitizeNotationSvg(svg.replace(/<metadata>[^<]*<\/metadata>/g,''),`productp${index+1}_`))};
}

/** Bounded local draft only. This never mutates a project or creates an arrangement claim. */
export async function makeProductPreview(
  document:NoteDocument,target:Target,title:string,settings:ProductPreviewSettings,signal?:AbortSignal,
):Promise<ProductScorePreview>{
  if(signal?.aborted)throw aborted();
  if(generating)throw Error('已有谱面预览正在生成，请先完成或取消。');
  if(!['notes','piano','guzheng','game'].includes(target)||typeof title!=='string'||!title.trim()||title.length>200||!settingsValid(settings))throw Error('预览设置无效，请检查标题、主音和游戏选项。');
  if(!document||!Array.isArray(document.notes)||document.notes.length>5000||!Array.isArray(document.voices)||document.voices.length<1||document.voices.length>8||
    typeof document.durationSec!=='number'||!Number.isFinite(document.durationSec)||document.durationSec<0||document.durationSec>300)throw Error('本机预览支持5分钟内、最多5000个音符和8个声部。');
  let bytes:number;try{bytes=new TextEncoder().encode(JSON.stringify({document,target,title,settings})).length;}catch{throw Error('预览输入无效。');}
  if(bytes>2*1024*1024)throw Error('预览输入过大，请缩短片段后重试。');
  generating=true;
  try{
    if(target==='notes'||target==='piano'){
      // A clef is a layout choice, not a claim about hands or detected melody.
      const clefs=Object.fromEntries(document.voices.map(v=>[v.id,{sign:'G' as const,line:2}]));
      const result=await renderNotationLocal(document,{title,clefs},signal);
      if(signal?.aborted)throw aborted();
      return checkResult({pages:result.pages,kind:'staff',unmapped:0,warnings:[
        '基础谱面草稿，请核对音高、节奏与声部。',
        '逐声部采用高音谱号，未推断左右手或证明真人可演奏；可在编辑页调整。',
      ]},document.durationSec,true);
    }
    return await new Promise<ProductScorePreview>((resolve,reject)=>{
      let worker:Worker,settled=false;
      const cleanup=()=>{worker?.terminate();clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
      const fail=(error:Error)=>{if(settled)return;settled=true;cleanup();reject(error);};
      const cancel=()=>fail(aborted());
      const timer=setTimeout(()=>fail(Error('本机预览生成超时，请缩短片段后重试。')),30000);
      try{worker=new Worker(new URL('./product-preview-worker.ts',import.meta.url),{type:'module',name:'astrune-product-preview'});}catch{clearTimeout(timer);reject(Error('当前浏览器无法启动本机谱面预览。'));return;}
      signal?.addEventListener('abort',cancel,{once:true});
      worker.onerror=()=>fail(Error('本机预览生成失败，请回到编辑页核对后重试。'));
      worker.onmessageerror=()=>fail(Error('本机预览返回无效消息。'));
      worker.onmessage=event=>{
        const message:unknown=event.data;
        if(!message||typeof message!=='object'||Array.isArray(message)){fail(Error('本机预览返回无效消息。'));return;}
        const m=message as {type?:unknown;message?:unknown;result?:unknown};
        if(m.type==='error'&&Object.keys(m).sort().join(',')==='message,type'&&typeof m.message==='string'){fail(Error(m.message.slice(0,1000)));return;}
        if(m.type!=='done'||Object.keys(m).sort().join(',')!=='result,type'){fail(Error('本机预览返回无效消息。'));return;}
        try{const result=checkResult(m.result,document.durationSec);if(result.kind!==(target==='guzheng'?'numbered':'keys'))throw Error('本机预览返回了不同的谱面类型。');if(signal?.aborted)throw aborted();settled=true;cleanup();resolve(result);}catch(error){fail(error instanceof Error?error:Error('本机预览返回无效页面。'));}
      };
      if(signal?.aborted){cancel();return;}
      try{worker.postMessage({type:'preview',document,target,title,settings});}catch{fail(Error('预览输入无法传递到本机处理器。'));}
    });
  }finally{generating=false;}
}
