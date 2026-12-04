import {useEffect,useId,useRef,useState} from 'react';
import {useLocale} from '../i18n/react';
import './TranscriptionLoading.css';

const copy={
  zh:{loading:'加载中',completed:'已完成',elapsed:'已用时',cancel:'取消转录',cancelling:'正在取消…',working:'正在处理所选片段',saving:'保存完成后即可校订',stages:{preparing:'准备转录片段',resampling:'准备本地音频','loading-runtime':'下载本地转录组件','loading-model':'校验本地模型',transcribing:'正在本机转录',postprocessing:'校验音符结果','saving-local':'正在本机保存原始结果'}},
  en:{loading:'Loading',completed:'Completed',elapsed:'Elapsed',cancel:'Cancel transcription',cancelling:'Cancelling…',working:'Processing the selected segment',saving:'You can correct the notes after saving',stages:{preparing:'Preparing the selected segment',resampling:'Preparing local audio','loading-runtime':'Downloading transcription components','loading-model':'Checking the local model',transcribing:'Transcribing on this device',postprocessing:'Validating the note results','saving-local':'Saving the raw result on this device'}},
  es:{loading:'Cargando',completed:'Completado',elapsed:'Tiempo transcurrido',cancel:'Cancelar transcripción',cancelling:'Cancelando…',working:'Procesando el fragmento seleccionado',saving:'Podrás corregir las notas al terminar de guardar',stages:{preparing:'Preparando el fragmento seleccionado',resampling:'Preparando el audio local','loading-runtime':'Descargando los componentes de transcripción','loading-model':'Verificando el modelo local',transcribing:'Transcribiendo en este dispositivo',postprocessing:'Validando los resultados de notas','saving-local':'Guardando el resultado original en este dispositivo'}}
} as const;

export interface TranscriptionLoadingProps {
  stage?:string;
  progress?:number;
  startedAt:number;
  cancelling?:boolean;
  completed?:boolean;
  canCancel:boolean;
  onCancel:()=>void;
}

/** A waxing phase reflects reported progress only. Water movement indicates
 * activity while downloads or inference cannot report additional progress. */
export function TranscriptionLoading({stage='preparing',progress,startedAt,cancelling=false,completed=false,canCancel,onCancel}:TranscriptionLoadingProps){
  const locale=useLocale(),text=copy[locale];
  const label=text.stages[stage as keyof typeof text.stages]??text.working;
  const currentLabel=completed?text.completed:cancelling?text.cancelling:label;
  const [now,setNow]=useState(()=>Date.now());
  const [announcement,setAnnouncement]=useState(()=>`${text.loading} · ${currentLabel}`);
  const host=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(true);
  const svgId=useId().replaceAll(':',''),moonId=`transcription-moon-${svgId}`,lightId=`transcription-light-${svgId}`,reflectionId=`transcription-water-${svgId}`;
  const phase=completed?1:typeof progress==='number'&&Number.isFinite(progress)?Math.max(0,Math.min(1,progress)):0;
  const terminator=Math.cos(Math.PI*phase),radius=25,cx=100,cy=40;
  const lit=`M ${cx} ${cy-radius} A ${radius} ${radius} 0 0 1 ${cx} ${cy+radius} A ${Math.max(.001,Math.abs(terminator)*radius)} ${radius} 0 0 ${terminator>=0?0:1} ${cx} ${cy-radius} Z`;
  const seconds=Math.max(0,Math.floor((now-startedAt)/1000)),time=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;

  useEffect(()=>{
    if(completed){setNow(Date.now());return;}
    const update=()=>{if(!document.hidden)setNow(Date.now());};
    const timer=setInterval(update,1000);
    document.addEventListener('visibilitychange',update);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update);};
  },[completed]);
  useEffect(()=>{
    // The visible stage changes immediately; assistive announcements wait for
    // a stable stage and never repeat for every progress tick or elapsed second.
    const timer=setTimeout(()=>setAnnouncement(completed?text.completed:`${text.loading} · ${currentLabel}`),1200);
    return()=>clearTimeout(timer);
  },[text.loading,text.completed,currentLabel,completed]);
  useEffect(()=>{
    const node=host.current;if(!node)return;
    let intersecting=true;
    const update=()=>setVisible(intersecting&&!document.hidden);
    const observer=typeof IntersectionObserver==='undefined'?undefined:new IntersectionObserver(entries=>{intersecting=entries[0]?.isIntersecting??false;update();});
    observer?.observe(node);document.addEventListener('visibilitychange',update);update();
    return()=>{observer?.disconnect();document.removeEventListener('visibilitychange',update);};
  },[]);

  return <div ref={host} className="transcription-loading" data-motion={visible&&!cancelling&&!completed?'active':'paused'} data-stage={completed?'completed':stage} data-testid="transcription-loading">
    <div className="transcription-loading__art" role="progressbar" aria-busy={!completed} aria-label={text.loading} aria-valuemin={0} aria-valuemax={1} aria-valuenow={progress===undefined?undefined:phase} aria-valuetext={currentLabel}>
      <svg viewBox="45 0 110 136" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={lightId} x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#fff"/><stop offset=".58" stopColor="#e4e8eb"/><stop offset="1" stopColor="#adb7bf"/></linearGradient>
          <mask id={reflectionId}><g fill="white">{[0,1,2,3,4,5,6,7,8].map(i=><rect key={i} x="56" y={76+i*5} width="88" height={i<3?3:2} opacity={1-i*.095}/>)}</g></mask>
          <g id={moonId}>
            <circle cx={cx} cy={cy} r={radius} fill="#ccd3d8" opacity=".24"/>
            <path className="transcription-loading__phase" d={lit} fill={`url(#${lightId})`}/>
            <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#9da8b0" strokeWidth=".6" opacity=".8"/>
            <g fill="none" stroke="#8e9ba5" strokeWidth=".45" opacity=".36"><circle cx="105" cy="28" r="5.2"/><circle cx="113" cy="43" r="7.1"/><circle cx="94" cy="52" r="3.5"/><path d="m110 19 4 2m-29 21 3 2m8-22 2 1m15 32 3-1"/></g>
          </g>
        </defs>
        <use href={`#${moonId}`}/>
        <g mask={`url(#${reflectionId})`} opacity=".73"><g className="transcription-loading__reflection"><use href={`#${moonId}`} transform="translate(0 76) scale(1 -.68) translate(0 -76)"/></g></g>
        <g className="transcription-loading__ripples" fill="none" stroke="#a0abb4" strokeWidth=".65" strokeLinecap="round">
          <path d="M 55 76 Q 76 75 94 76 T 144 76" opacity=".63"/>
          <path className="transcription-loading__ripple transcription-loading__ripple--one" d="M 62 87 Q 83 85.6 103 87 T 141 87" opacity=".55"/>
          <path className="transcription-loading__ripple transcription-loading__ripple--two" d="M 72 98 Q 90 99.2 111 98 T 132 98" opacity=".5"/>
          <path className="transcription-loading__ripple transcription-loading__ripple--three" d="M 82 110 Q 98 108.8 121 110" opacity=".42"/>
          <path d="M 94 120 H 109" opacity=".25"/>
        </g>
      </svg>
    </div>
    <div className="transcription-loading__body">
      <span className="transcription-loading__eyebrow">{completed?(locale==='zh'?'本机转录':locale==='en'?'Local transcription':'Transcripción local'):text.loading}</span>
      <strong className="transcription-loading__stage">{currentLabel}</strong>
      <span className="transcription-loading__elapsed">{text.elapsed}<time aria-live="off">{time}</time></span>
      {!completed&&stage==='saving-local'&&<span className="transcription-loading__saving">{text.saving}</span>}
    </div>
    {!completed&&<button type="button" className="transcription-loading__cancel" aria-label={locale==='zh'?'取消转录任务':locale==='en'?'Cancel transcription':'Cancelar transcripción'} disabled={!canCancel||cancelling} onClick={onCancel}>{cancelling?text.cancelling:locale==='zh'?'取消':locale==='en'?'Cancel':'Cancelar'}</button>}
    <span className="transcription-loading__announcement" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
  </div>;
}
