import template from '../../assets/watermark-v3/astrune-score-watermark-v3.svg?raw';
import {sanitizeNotationSvg} from './svg-safety';
import {addScorePaper,paperImage} from './score-paper';

const trustedTemplate=new DOMParser().parseFromString(template,'image/svg+xml').documentElement;
// Exact fixed build assets only. A data URL supplied by a score is never trusted by its MIME alone.
export const watermarkImages:ReadonlySet<string>=new Set([paperImage,...[...trustedTemplate.querySelectorAll('image')].map(image=>image.getAttribute('href')!)]);

function viewBox(svg:SVGSVGElement){
  const values=svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if(!values||values.length!==4||values.some(v=>!Number.isFinite(v))||values[2]<=0||values[3]<=0)throw Error('谱面尺寸无效。');
  return values;
}

function musicBottom(svg:SVGSVGElement):number {
  const declared=Number(svg.getAttribute('data-notation-bottom'));
  if(svg.hasAttribute('data-notation-bottom')&&Number.isFinite(declared)&&declared>0)return declared;
  const content=svg.querySelectorAll<SVGGraphicsElement>('.system,[data-notation-content]');
  const inverse=svg.getScreenCTM()?.inverse();
  if(!content.length||!inverse)return viewBox(svg)[3];
  let bottom=0;
  for(const node of content){
    const box=node.getBBox(),matrix=node.getScreenCTM();if(!matrix)continue;
    for(const x of [box.x,box.x+box.width])for(const y of [box.y,box.y+box.height]){
      const point=new DOMPoint(x,y).matrixTransform(matrix).matrixTransform(inverse);bottom=Math.max(bottom,point.y);
    }
  }
  return bottom;
}

/** Measure actual engraved rows, then reserve a separate composition in the remaining paper. */
export async function addScoreWatermarks(pages:readonly string[],signal?:AbortSignal):Promise<string[]> {
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
  const host=document.createElement('div');
  host.setAttribute('aria-hidden','true');host.inert=true;
  host.style.cssText='position:fixed;left:-20000px;top:0;width:1200px;visibility:hidden;pointer-events:none;contain:layout style;';
  // Engraver styles must not affect the app, and app styles must not change measured staves.
  const surface=host.attachShadow({mode:'closed'});
  const documents=pages.map((source,index)=>{
    const safe=sanitizeNotationSvg(source,`waterbase${index}_`);
    const root=new DOMParser().parseFromString(safe,'image/svg+xml').documentElement;
    const element=document.importNode(root,true) as unknown as SVGSVGElement;
    element.style.width='1200px';element.style.height='auto';surface.appendChild(element);return element;
  });
  document.body.appendChild(host);
  try{
    await new Promise<void>((resolve,reject)=>{
      const cancel=()=>{signal?.removeEventListener('abort',cancel);reject(new DOMException('Cancelled','AbortError'));};
      if(signal?.aborted){cancel();return;}
      signal?.addEventListener('abort',cancel,{once:true});
      document.fonts.ready.then(()=>{signal?.removeEventListener('abort',cancel);resolve();},error=>{signal?.removeEventListener('abort',cancel);reject(error);});
    });
    if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
    let bytes=0;
    return documents.map((root,index)=>{
      const target=root.querySelector<SVGSVGElement>('svg[data-folio-content]')??root;
      const [left,top,width,height]=viewBox(target);
      const end=musicBottom(target),gap=width*.065;
      addScorePaper(root,target,end);
      const limit=top+height-width*.1,start=Math.max(end+gap,top+height*.25),available=limit-start;
      // Dense pages already carry the brand footer; never cover a final stave to force a large seal.
      if(available>=width*.24){
        const size=Math.min(width*.84,available/0.9),mark=target.ownerDocument.importNode(trustedTemplate,true);
        mark.setAttribute('x',String(left+(width-size)/2));mark.setAttribute('y',String(start+(available-size*.9)/2));
        mark.setAttribute('width',String(size));mark.setAttribute('height',String(size*.9));
        mark.setAttribute('data-score-watermark','astrune-library-v3');mark.setAttribute('data-music-bottom',end.toFixed(2));
        mark.setAttribute('data-clearance',gap.toFixed(2));
        target.appendChild(mark);
      }
      root.removeAttribute('style');
      const result=sanitizeNotationSvg(new XMLSerializer().serializeToString(root),`watermark${index}_`,watermarkImages);
      bytes+=new TextEncoder().encode(result).length;if(bytes>8*1024*1024)throw Error('谱面超过8 MiB，请缩短片段。');return result;
    });
  }finally{host.remove();}
}
