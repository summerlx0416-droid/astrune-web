import paperImage from '../../assets/watermark-v3/paper-image';
export {paperImage};
const NS='http://www.w3.org/2000/svg',PAPER='#f6efe2';
const warmInk:Record<string,string>={white:PAPER,'#fff':PAPER,'#ffffff':PAPER,'#f8f9f8':PAPER,'#ccd3d8':'#cfc5b5','#edf0f2':'#e8dfd0','#626a73':'#71695d','#dce1e6':'#d2c7b5','#717b83':'#82786a','#77828c':'#8a8172','#d8dde0':'#d7cebe','#38414a':'#756e63','#22272d':'#302d28','#5b646d':'#686157','#7b858f':'#8a8175','#c9d0d6':'#ccc2b2','#e1e5e9':'#e5dccd','#8a939c':'#958b7d','#9aa3ab':'#a59b8c','#b3bac1':'#bcb2a2'};

/** Paper stays below ink. Only full-page backgrounds are cleared; noteheads and key caps stay intact. */
export function addScorePaper(root:SVGSVGElement,target:SVGSVGElement,musicEnd?:number){
  const box=root.viewBox.baseVal,width=box.width,height=box.height;
  for(const page of new Set([root,target])){
    const bounds=page.viewBox.baseVal;
    for(const child of page.children){
      if(child.localName!=='rect')continue;
      const fill=child.getAttribute('fill');
      if(['white','#fff','#ffffff'].includes(fill??'')&&Number(child.getAttribute('width'))>=bounds.width*.98&&Number(child.getAttribute('height'))>=bounds.height*.98)child.setAttribute('fill','none');
    }
  }
  const warm = (node: Element) => {
    for (const attr of ['fill','stroke','color']) {
      const old = node.getAttribute(attr), replacement = old && warmInk[old];
      if (typeof replacement === 'string' && replacement) node.setAttribute(attr, replacement);
    }
  };
  warm(root);
  for (const node of root.querySelectorAll('[fill],[stroke],[color]')) warm(node);
  const paper=root.ownerDocument.createElementNS(NS,'g');
  paper.setAttribute('data-score-paper',musicEnd === undefined ? 'warm-plain' : 'xuan-cloud-v1');
  const base=root.ownerDocument.createElementNS(NS,'rect');base.setAttribute('x',String(box.x));base.setAttribute('y',String(box.y));base.setAttribute('width',String(width));base.setAttribute('height',String(height));base.setAttribute('fill',PAPER);paper.appendChild(base);
  root.insertBefore(paper,root.firstChild);
  if (musicEnd === undefined) return paper;
  const texture=root.ownerDocument.createElementNS(NS,'image');texture.setAttribute('href',paperImage);texture.setAttribute('x',String(box.x));texture.setAttribute('y',String(box.y));texture.setAttribute('width',String(width));texture.setAttribute('height',String(height));texture.setAttribute('preserveAspectRatio','xMidYMid slice');texture.setAttribute('opacity','.84');paper.appendChild(texture);
  const matrix=target.getScreenCTM(),inverse=root.getScreenCTM()?.inverse();
  if(matrix&&inverse){
    const start=new DOMPoint(0,0).matrixTransform(matrix).matrixTransform(inverse).y;
    const end=new DOMPoint(0,musicEnd).matrixTransform(matrix).matrixTransform(inverse).y;
    const wash=root.ownerDocument.createElementNS(NS,'rect');wash.setAttribute('x',String(box.x+width*.035));wash.setAttribute('y',String(Math.max(box.y+height*.035,start)));
    wash.setAttribute('width',String(width*.93));wash.setAttribute('height',String(Math.max(0,Math.min(height*.91,end-start+width*.025))));wash.setAttribute('fill',PAPER);wash.setAttribute('opacity','.56');wash.setAttribute('data-reading-wash','true');paper.appendChild(wash);
  }
  return paper;
}
