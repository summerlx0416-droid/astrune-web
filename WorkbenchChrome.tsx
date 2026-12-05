import {t} from '../../src/i18n/core';
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import dunesSmall from './assets/delivery-v2/mars-dunes-384.webp';
import dunes from './assets/delivery-v2/mars-dunes-768.webp';
import galaxyDetail from './assets/galaxy-v1/galaxy-detail-480.webp';
import polarSmall from './assets/delivery-v2/mars-polar-480.webp';
import polar from './assets/delivery-v2/mars-polar-960.webp';
import {useLocale} from '../../src/i18n/react';
import './welcome.css';
import {DeferredImage} from './DeferredImage';
import {StarScore, demoMelody} from './StarScore';

export function Glyph({name}: {name: 'arrow' | 'plus' | 'search' | 'download' | 'close' | 'book' | 'pause' | 'globe'}) {
  const paths = {
    arrow: 'M4 12h16M14 6l6 6-6 6', plus: 'M12 4v16M4 12h16', search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    download: 'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5', close: 'M5 5l14 14M19 5L5 19',
    book: 'M12 5v16M12 5C8 2 4 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-2-1-6-2-10 1', pause: 'M8 5v14M16 5v14',
    globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  };
  return <svg className="web-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}

/** Native modality keeps background controls inert and returns keyboard focus. */
export function Modal({title, titleId, busy = false, onClose, decoration, children}: {
  title: string; titleId: string; busy?: boolean; onClose: () => void; decoration?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!, opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus();
    return () => {dialog.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus();};
  }, []);
  return <dialog ref={ref} className="web-dialog" aria-labelledby={titleId} aria-busy={busy}
    onKeyDown={event=>{
      if(event.key!=='Tab')return;
      const controls=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex="0"]')].filter(element=>element.getClientRects().length>0);
      const first=controls[0],last=controls.at(-1);if(!first){event.preventDefault();return;}
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    }}
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}
    onClick={event => {if (busy || event.target !== event.currentTarget) return; const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();}}>
    <div className="web-section-heading"><div><h2 id={titleId}>{title}</h2></div>
      <button className="web-icon-button" disabled={busy} onClick={onClose} aria-label={titleId === 'new-project-title' ? t("关闭新建工程") : t("关闭使用指引")}><Glyph name="close"/></button></div>
    {children}
    {decoration && <img className="web-dialog-decoration" src={decoration} width={301} height={299} alt="" aria-hidden="true" decoding="async"/>}
  </dialog>;
}

export function Welcome({section, ready, unavailable = false, locked, onCreate, onRestore, onGuide, onNavigate}: {
  section: string; ready: boolean; unavailable?: boolean; locked: boolean; onCreate: () => void; onRestore: () => void; onGuide: () => void;
  onNavigate: (page: 'game' | 'piano' | 'guzheng') => void;
}) {
  const mode = section === '游戏谱' ? 'game' : section === '钢琴谱' ? 'piano' : section === '古筝谱' ? 'guzheng' : 'notes';
  const locale = useLocale();
  const text = (zh:string,en:string,es:string) => ({zh,en,es})[locale];
  const scoreExample = <figure className="welcome-score"><figcaption><small>ASTRUNE　/　01</small><strong>{text('旋律手稿','Melody study','Estudio melódico')}</strong></figcaption><svg viewBox="0 0 360 90" aria-hidden="true">{[30,38,46,54,62].map(y=><path key={y} d={`M8 ${y}h344`} stroke="currentColor" opacity=".32"/>)}{[62,58,54,46,50,54,58,62].map((y,i)=><g key={i} fill="currentColor"><ellipse cx={32+i*42} cy={y} rx="5" ry="3.6"/><path d={`M${36+i*42} ${y}v-24`} stroke="currentColor"/></g>)}</svg><p>1　2　3　5　 |　4　3　2　1</p><small>{text('同一段旋律 · 五线谱与简谱示意','One melody · staff and numbered notation','Una melodía · pentagrama y notación numérica')}</small></figure>;
  const [preview, setPreview] = useState<string | null>(null);
  const plates = useMemo(() => (['game', 'piano', 'guzheng'] as const).map(id =>
    ({id, mode: id, notes: demoMelody, anchor: `[data-star-plate="${id}"]`, idle: false, dim: true})), []);
  return <section className="web-welcome" aria-labelledby="welcome-title">
    <div className="welcome-lead" onPointerMove={event => {
      if (event.pointerType !== 'mouse' || !matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return;
      const hero = event.currentTarget, box = hero.getBoundingClientRect();
      const x = event.clientX - box.left, y = event.clientY - box.top;
      hero.style.setProperty('--sky-x', `${x}px`); hero.style.setProperty('--sky-y', `${y}px`);
      hero.style.setProperty('--drift-x', `${(x / box.width - .5) * 20}px`); hero.style.setProperty('--drift-y', `${(y / box.height - .5) * 10}px`);
      hero.dataset.tracking = 'true';
    }} onPointerLeave={event => { const hero = event.currentTarget; delete hero.dataset.tracking; hero.style.removeProperty('--drift-x'); hero.style.removeProperty('--drift-y'); }}><svg className="welcome-constellation" viewBox="0 0 380 100" fill="none" aria-hidden="true" focusable="false"><path d="M12 76 L65 64 112 52 165 28 214 40 262 52 313 64 363 76" stroke="#9bc6eb" strokeWidth="1"/>{[[12,76],[65,64],[112,52],[165,28],[214,40],[262,52],[313,64],[363,76]].map(([x,y],i)=><g key={i} transform={`translate(${x} ${y})`}><circle r={i===3?9:5} fill="#ffdfa6" opacity=".13"/><path d="M0 -5 1.4 -1.4 5 0 1.4 1.4 0 5 -1.4 1.4 -5 0 -1.4 -1.4Z" fill="#ffe5b5"/></g>)}</svg><div><small className="welcome-label"><i aria-hidden="true"/> ASTRUNE　/　STUDIO</small>
        <h1 id="welcome-title">{text('把原曲转成乐谱','Turn audio into sheet music','Convierte audio en partituras')}</h1>
        <p>{text('导入音频或 MIDI，在本机校订音符，制作钢琴谱、古筝谱或游戏谱。','Import audio or MIDI, edit notes on your device and create piano, guzheng or game scores.','Importa audio o MIDI, edita las notas en tu dispositivo y crea partituras de piano, guzheng o juegos.')}</p>
        <div className="web-actions"><button className="primary" disabled={!ready || locked} onClick={onCreate}>{unavailable ? t("本机工作区不可用") : ready ? t("选择原曲") : t("正在打开本机工作区…")}<Glyph name="arrow"/></button>
          <button className="web-text-button" disabled={!ready || locked} onClick={onRestore}>{t("恢复工程")}</button></div>
      </div><div className="welcome-desktop-score">{scoreExample}</div></div>
    <section className="web-destinations" aria-label={t("乐谱方向")}>
      <div className="web-destination-art web-galaxy-reading"><DeferredImage src={galaxyDetail}
        width={480} height={480} alt=""/><div><h2>{t("生成乐谱")}</h2><p>{text('选一种谱面，直接开始。','Choose a score type to begin.','Elige una partitura para empezar.')}</p><a href="/guides/audio-to-sheet-music.html">{t("从音频到乐谱的步骤")}<span aria-hidden="true">↗</span></a></div></div>
      <div className="web-destination-list" onPointerLeave={() => setPreview(null)}><StarScore className="web-destination-stars" plates={plates} focus={preview}/>{([
        ['game', '01', '游戏谱', '原神预设与自定义键位', '键位适配 · 冲突检查'],
        ['piano', '02', '钢琴谱', '独立旋律与双手编配', '左右手 · 局部简化'],
        ['guzheng', '03', '古筝谱', '按弦位与技法制作简谱', '弦位 · 技法 · 简谱'],
      ] as const).map(([id, number, title, detail, tools]) => <button key={id} data-page-link={id} disabled={locked} aria-pressed={mode === id} onClick={() => onNavigate(id)}
        onPointerEnter={() => setPreview(id)} onFocus={() => setPreview(id)} onBlur={() => setPreview(null)}>
        <span className="web-destination-number">{number}</span><span><strong>{t(title)}</strong><span>{t(detail)}</span><small>{t(tools)}</small></span>
        <span className="web-destination-plate" data-star-plate={id} aria-hidden="true"/><Glyph name="arrow"/></button>)}</div>
    </section>
    <details className="welcome-mobile-score"><summary>{text('查看谱面示例','View score example','Ver ejemplo de partitura')}</summary>{scoreExample}</details>
    <div className="welcome-guide"><button className="web-text-button" onClick={onGuide}>{t('使用指引')}</button><a href="/mp3-to-midi.html">{t('查看步骤与示例')}</a></div>
    <div className="web-version-note"><DeferredImage src={polar} srcSet={`${polarSmall} 480w, ${polar} 960w`}
      sizes="(max-width: 760px) 40vw, 32vw" width={1915} height={821} alt=""/><div><strong>{t("工程备份")}</strong><p>{t("导出完整工程包，可在其他浏览器恢复。")}</p></div></div>
  </section>;
}


export function DuneDecoration() {
  return <DeferredImage className="web-dunes" src={dunes} srcSet={`${dunesSmall} 384w, ${dunes} 768w`}
    sizes="(max-width: 760px) 45vw, 330px" width="1774" height="887" alt="" aria-hidden="true" draggable="false"/>;
}

export function Guide({onClose}: {onClose: () => void}) {
  return <Modal title={t("使用指引")} titleId="guide-title" onClose={onClose}>
    <ol className="web-guide-steps">
      <li><strong>{t("读取与转录")}</strong><p>{t("音频在本浏览器读取后，选择片段并在本机转录；MIDI 可直接进入音符校订。音频最长 300 秒，单次转录最多 180 秒。")}</p></li>
      <li><strong>{t("对照原曲校订")}</strong><p>{t("从只读原始快照创建校订分支，切换原录音和音符参考音色，调整具体音符。速度和拍号由你确认。")}</p></li>
      <li><strong>{t("保存校订来源")}</strong><p>{t("给校订版本命名并保存，再分别进入游戏谱、钢琴谱或古筝谱。各版本独立，原始结果保留。")}</p></li>
      <li><strong>{t("修改、下载与恢复")}</strong><p>{t("先查看改动和冲突，再提交候选。文件在“下载”中领取；完整工程包可在其他浏览器恢复。")}</p></li>
    </ol>
    <p className="hint">{t("页面切换会保留当前工程、当前分支的表单设置；切换分支或刷新前，请提交音符修改并保存所需版本。转录和编配仍需要听审或试弹。")}</p>
    <div className="web-dialog-footer"><button className="primary" data-modal-autofocus onClick={onClose}>{t("关闭指引")}</button></div>
  </Modal>;
}
