import {useId,type ReactNode} from 'react';
import {useLocale} from '../../src/i18n/react';
import {FlowNavigation} from './FlowNavigation';
import './product-flow.css';

export type FlowTarget='notes'|'game'|'piano'|'guzheng';
export type FlowScreen='upload'|'processing'|'result'|'listen'|'save'|'edit'|'library';

const copy={
  zh:{home:'首页',products:'制作乐谱',library:'我的作品',back:'返回',steps:['选择音频','转谱','完成'],stepLabel:'制作进度',onDevice:'在你的设备上处理',
    targets:{notes:'原曲转谱',game:'游戏谱',piano:'钢琴谱',guzheng:'古筝谱'},
    titles:{notes:'原曲转谱',game:'转游戏谱',piano:'转钢琴谱',guzheng:'转古筝谱'},
    screens:{processing:'正在转谱',result:'转谱结果',listen:'试听乐谱',save:'保存乐谱',edit:'编辑乐谱',library:'我的作品'},
    choicesTitle:'接下来想做什么？',choices:{listen:{title:'试听',detail:'先听一遍，核对旋律与节奏'},save:{title:'保存',detail:'选择格式，下载到你的设备'},edit:{title:'编辑',detail:'修改音符，再试听或导出'}}},
  en:{home:'Home',products:'Make sheet music',library:'My work',back:'Back',steps:['Choose audio','Transcribe','Done'],stepLabel:'Progress',onDevice:'Processed on your device',
    targets:{notes:'Audio to notes',game:'Game music',piano:'Piano',guzheng:'Guzheng'},
    titles:{notes:'Transcribe audio',game:'Game sheet music',piano:'Piano sheet music',guzheng:'Guzheng sheet music'},
    screens:{processing:'Transcribing',result:'Transcription result',listen:'Listen',save:'Save your music',edit:'Edit your music',library:'My work'},
    choicesTitle:'What would you like to do?',choices:{listen:{title:'Listen',detail:'Check the melody and timing'},save:{title:'Save',detail:'Choose a format and download'},edit:{title:'Edit',detail:'Adjust notes, then listen or export'}}},
  es:{home:'Inicio',products:'Crear partituras',library:'Mis obras',back:'Volver',steps:['Elegir audio','Transcribir','Listo'],stepLabel:'Progreso',onDevice:'Procesado en tu dispositivo',
    targets:{notes:'Audio a notas',game:'Juegos',piano:'Piano',guzheng:'Guzheng'},
    titles:{notes:'Transcribir audio',game:'Partitura para juegos',piano:'Partitura para piano',guzheng:'Partitura para guzheng'},
    screens:{processing:'Transcribiendo',result:'Resultado de la transcripción',listen:'Escuchar',save:'Guardar tu música',edit:'Editar tu música',library:'Mis obras'},
    choicesTitle:'¿Qué quieres hacer ahora?',choices:{listen:{title:'Escuchar',detail:'Revisa la melodía y el ritmo'},save:{title:'Guardar',detail:'Elige un formato y descárgalo'},edit:{title:'Editar',detail:'Ajusta las notas y vuelve a escuchar'}}}
} as const;

type IconKind=FlowTarget|'upload'|'listen'|'save'|'edit'|'check'|'back';
/** Small native vectors inherit the caller's size and color; no asset requests. */
export function ProductIcon({kind,className}:{kind:IconKind;className?:string}){
  const paths:Record<IconKind,ReactNode>={
    notes:<><path d="M26 43V17l25-5v26M26 25l25-5"/><ellipse cx="19" cy="45" rx="7" ry="5" transform="rotate(-18 19 45)"/><ellipse cx="44" cy="40" rx="7" ry="5" transform="rotate(-18 44 40)"/><path d="M9 16h9M9 23h6M9 30h9" opacity=".55"/></>,
    game:<><path d="M19 12c-4 1-7 5-5 9l7 12v17c0 5 22 5 22 0V33l7-12c2-4-1-8-5-9M19 12c2 6 24 6 26 0M21 47h22M21 34h22M25 20v27M32 21v26M39 20v27"/><path d="M18 11h4M42 11h4" strokeWidth="2.3"/></>,
    piano:<><path d="M12 36V25c0-8 8-14 16-14 9 0 13 10 22 10h3v15M11 36h43v17H11zM13 57v-4M51 57v-4"/><path d="M17 37v15M24 37v15M31 37v15M38 37v15M45 37v15"/><path d="M21 37v8M28 37v8M41 37v8M48 37v8" strokeWidth="3.2"/><path d="m18 29 24-7" opacity=".45"/></>,
    guzheng:<><path d="m9 43 11-27 35 7-4 28L9 43Z"/><path d="m13 41 10-21M19 43l10-22M25 44l9-22M31 45l8-22M37 47l7-23M43 48l6-23" strokeWidth="1.1"/><path d="m24 28 4 7 4-6 4 7 4-5 4 7"/><path d="m9 43 1 4 41 8v-4" opacity=".5"/></>,
    upload:<><path d="M12 39v12h40V39M32 40V13m-11 11 11-11 11 11"/><path d="M20 55h24" opacity=".35"/></>,
    listen:<><path d="M13 36v-7a19 19 0 0 1 38 0v7M13 32h6v19h-6a4 4 0 0 1-4-4V36a4 4 0 0 1 4-4ZM51 32h-6v19h6a4 4 0 0 0 4-4V36a4 4 0 0 0-4-4Z"/><path d="m28 29 11 7-11 7Z" strokeWidth="1.4"/></>,
    save:<><path d="M32 11v27m-10-9 10 10 10-10M12 39v13h40V39"/><path d="M21 47h22" opacity=".5"/></>,
    edit:<><path d="m15 39 25-25c2-2 4-2 6 0l4 4c2 2 2 4 0 6L25 49l-13 3 3-13ZM35 19l10 10M15 39l10 10"/><path d="M34 52h18" opacity=".5"/></>,
    check:<path d="m15 32 11 11 23-24" strokeWidth="2.4"/>,
    back:<path d="m29 16-16 16 16 16M14 32h38"/>
  };
  return <svg className={className} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{paths[kind]}</svg>;
}

const targets:FlowTarget[]=['notes','game','piano','guzheng'];
export interface FlowFrameProps {
  target:FlowTarget;
  screen:FlowScreen;
  children:ReactNode;
  onTarget:(target:FlowTarget)=>void;
  onNavigate:(screen:FlowScreen)=>void;
  onHome:()=>void;
  busy?:boolean;
  headerActions?:ReactNode;
  converter?:boolean;
}

export function FlowFrame({target,screen,children,onTarget,onNavigate,onHome,busy=false,headerActions,converter=false}:FlowFrameProps){
  const locale=useLocale(),text=copy[locale],titleId=useId();
  const step=screen==='upload'?0:screen==='processing'?1:screen==='library'?-1:2;
  const title=converter?'MP4 → MP3':screen==='upload'?text.titles[target]:text.screens[screen];
  const stepLabels=converter?(locale==='zh'?['选择视频','提取音频','完成']:locale==='en'?['Choose video','Extract audio','Done']:['Elegir vídeo','Extraer audio','Listo']):text.steps;
  const icon:IconKind=screen==='listen'?'listen':screen==='save'||screen==='library'?'save':screen==='edit'?'edit':target;
  return <div className="flowshell" data-locale={locale} data-target={target} data-screen={screen}>
    <header className="flow-header">
      <button className="flow-brand" type="button" onClick={onHome} disabled={busy} aria-label={text.home}>
        <svg className="flow-brand-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3v26M3 16h26M7 7l18 18M7 25 25 7" stroke="currentColor" strokeWidth=".7"/><circle cx="16" cy="16" r="7" stroke="currentColor" strokeWidth=".7"/><circle cx="16" cy="16" r="2" fill="currentColor"/></svg>
        <span>星弦</span><span className="flow-brand-latin" lang="en">Astrune</span>
      </button>
      {headerActions&&<div className="flow-header-actions">{headerActions}</div>}
    </header>
    <div className="flow-layout">
      <aside className="flow-sidebar">
        <span className="flow-nav-heading">{text.products}</span>
        <nav className="flow-products" aria-label={text.products}>
          {targets.map(item=><button className="flow-target" key={item} type="button" disabled={busy} aria-current={!converter&&item===target&&screen!=='library'?'page':undefined} onClick={()=>onTarget(item)}><ProductIcon kind={item}/><span>{text.targets[item]}</span><span className="flow-target-arrow" aria-hidden="true">↗</span></button>)}
        </nav>
        <button className="flow-library" type="button" disabled={busy} aria-current={screen==='library'?'page':undefined} onClick={()=>onNavigate('library')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M3 6h7l2 2h9v12H3ZM3 6V4h7l2 2h7v2"/><path d="M7 12h10M7 15h7" opacity=".5"/></svg><span>{text.library}</span></button>
        <div className="flow-device-note"><span aria-hidden="true">◦</span>{text.onDevice}</div>
      </aside>
      <main className="flow-main" aria-labelledby={titleId}>
        <div className="flow-context">
          <nav className="flow-breadcrumb" aria-label={locale==='zh'?'当前位置':locale==='en'?'You are here':'Ubicación actual'}><button type="button" onClick={onHome} disabled={busy}>{text.home}</button><span aria-hidden="true">/</span><span>{converter?'MP4 → MP3':screen==='library'?text.library:text.targets[target]}</span></nav>
          {step>=0&&<ol className="flow-steps" aria-label={text.stepLabel}>{stepLabels.map((label,index)=><li key={index} data-state={index<step?'complete':index===step?'current':'next'} aria-current={index===step?'step':undefined}><span className="flow-step-number">{index<step?<ProductIcon kind="check"/>:String(index+1).padStart(2,'0')}</span><span>{label}</span></li>)}</ol>}
        </div>
        <div className="flow-content">
          <header className="flow-title-row"><div className="flow-instrument" aria-hidden="true"><ProductIcon kind={icon}/><span className="flow-instrument-orbit"/></div><div><span className="flow-section-label">{converter?'MP4 → MP3':screen==='library'?text.library:text.targets[target]}</span><h1 id={titleId} className="flow-title">{title}</h1></div></header>
          <div className="flow-stage">{children}</div>
        </div>
      </main>
    </div>
    <FlowNavigation screen={screen}/>
  </div>;
}

export function ResultChoices({onChoose}:{onChoose:(screen:'listen'|'save'|'edit')=>void}){
  const locale=useLocale(),text=copy[locale],titleId=useId();
  return <section className="flow-result-choices" aria-labelledby={titleId}>
    <h2 id={titleId}>{text.choicesTitle}</h2>
    {(['listen','save','edit'] as const).map((screen,index)=><button className="flow-choice" type="button" key={screen} onClick={()=>onChoose(screen)}>
      <span className="flow-choice-icon"><ProductIcon kind={screen}/></span><span className="flow-choice-copy"><strong>{text.choices[screen].title}</strong><span>{text.choices[screen].detail}</span></span><span className="flow-choice-end" aria-hidden="true"><span>{String(index+1).padStart(2,'0')}</span>↗</span>
    </button>)}
  </section>;
}
