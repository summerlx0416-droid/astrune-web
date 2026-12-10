import {sanitizeNotationSvg} from './svg-safety';
/** Call only from an explicit print action. No popup, remote page or server PDF. */
export async function printNotationPages(pages: readonly string[], title: string,signal?:AbortSignal): Promise<void> {
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 64 || pages.reduce((bytes, page) => bytes + new TextEncoder().encode(page).length, 0) > 16 * 1024 * 1024) throw Error('本机谱面最多支持 64 页。');
  const {watermarkImages}=await import('./score-watermark');
  const safePages = pages.map((page, index) => sanitizeNotationSvg(page, `printp${index + 1}_`,watermarkImages));
  const document = window.document, frame = document.createElement('iframe');
  frame.title = typeof title === 'string' ? title.slice(0, 1000) : 'Score';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10000px;top:0;border:0';
  const safeTitle = frame.title.replace(/[&<>"']/g, value => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[value]!));
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'"><title>${safeTitle}</title><style>@page{size:A4 portrait;margin:10mm}html,body{margin:0;padding:0;background:white;color:black}section{break-after:page;width:190mm;height:277mm;overflow:hidden}section:last-child{break-after:auto}section>svg{display:block;width:100%;height:100%}text,tspan{font-family:Georgia,'Times New Roman','Microsoft YaHei',serif}</style></head><body>${safePages.map(page => `<section>${page}</section>`).join('')}</body></html>`;
  await new Promise<void>((resolve, reject) => {
    let cleaned = false;
    const clean = () => {if (cleaned) return; cleaned = true; clearTimeout(timer);signal?.removeEventListener('abort',cancel); frame.remove();};
    const cancel=()=>{clean();reject(new DOMException('Cancelled','AbortError'));};
    const timer = setTimeout(() => {clean(); reject(new Error('本机打印准备超时，请重新尝试。'));}, 120000);
    frame.onload = async () => {
      try {
        if(signal?.aborted){cancel();return;}
        const target = frame.contentWindow;
        if (!target) throw Error('无法打开本机打印页面。');
        await target.document.fonts.ready;
        await Promise.all([...watermarkImages].filter(url=>safePages.some(page=>page.includes(url))).map(async url=>{const image=target.document.createElement('img');image.src=url;await image.decode();}));
        if(signal?.aborted){cancel();return;}
        target.addEventListener('afterprint', clean, {once: true});
        target.focus(); target.print(); resolve();
      } catch (error) {clean(); reject(error);}
    };
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted){cancel();return;}
    document.body.append(frame);
  });
}
