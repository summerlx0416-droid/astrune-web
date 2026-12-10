import type {CategoryScore} from './category-score';
export function categoryFile(score:CategoryScore,kind:'midi'|'package',signal:AbortSignal):Promise<Uint8Array>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
    const worker=new Worker(new URL('./category-file-worker.ts',import.meta.url),{type:'module',name:'astrune-category-download'});let settled=false;
    const clean=()=>{worker.terminate();clearTimeout(timer);signal.removeEventListener('abort',cancel);};
    const fail=(error:Error)=>{if(settled)return;settled=true;clean();reject(error);};
    const cancel=()=>fail(new DOMException('Cancelled','AbortError'));
    const timer=setTimeout(()=>fail(Error('下载生成超时，请缩短片段。')),30000);
    signal.addEventListener('abort',cancel,{once:true});worker.onerror=()=>fail(Error('无法生成下载文件。'));worker.onmessageerror=()=>fail(Error('下载文件返回无效。'));
    worker.onmessage=(event:MessageEvent<{bytes?:Uint8Array;error?:string}>)=>{if(settled)return;if(event.data.error){fail(Error(event.data.error));return;}const b=event.data.bytes;if(!(b instanceof Uint8Array)||!b.byteLength||b.byteLength>24*1024*1024){fail(Error('下载文件返回无效。'));return;}settled=true;clean();resolve(b);};
    try{worker.postMessage(kind==='midi'?{kind,document:score.document}:{kind,score});}
    catch{fail(Error('下载输入无效。'));}
  });
}
