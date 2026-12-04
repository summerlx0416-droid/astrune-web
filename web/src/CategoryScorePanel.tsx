import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties} from 'react';
import {useLocale} from '../../src/i18n/react';
import {working,uid,type Project} from '../../src/domain/model';
import type {WorkbenchController} from '../../src/features/controller';
import type {NoteDocument} from '../../src/score/types';
import {TranscriptionLoading} from '../../src/features/TranscriptionLoading';
import {GAME_PRESETS} from '../../src/score/game-presets';
import {ScorePlayer,ringUntilRepeat} from './local/playback/score-player';
import {publishStarCue} from './star-cue';
import {generateCategoryScore,type CategoryScore} from './local/exports/category-score';
import type {CategorySettings,ScoreCategory} from './local/exports/category-core';
import {categoryFile} from './local/exports/category-file';
import {printNotationPages} from './local/exports/print';
import type {LocalDownloads} from './local/downloads';
import {CategoryIcon} from './CategoryIcons';
import {categoryCopy,NoteStrip,pitchName,StageGhost,StageSpecimen} from './CategoryStage';
import {ExportOrbit} from './ExportOrbit';
import {ScoreViewer} from './ScoreViewer';
import './category-score.css';
import './category-stage.css';

interface StoredScore {binding:string;score:CategoryScore}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
// Rounded down so the default end never exceeds the decoded audio length.
const segmentEnd=(seconds:number)=>String(Math.floor(Math.min(180,seconds)*100)/100);
function noteSource(project:Project):{document:NoteDocument;revisionId:string}|undefined{
  const current=working(project).noteDocument;
  if(current)return{document:current,revisionId:current.sourceRawRevisionId??project.revisions.at(-1)?.id??project.id};
  const raw=project.revisions.filter(r=>r.kind==='snapshot'&&r.composition.noteDocument?.stage==='raw'&&(r.midiImport||r.transcriptionImport)).at(-1);
  return raw?.composition.noteDocument?{document:raw.composition.noteDocument,revisionId:raw.id}:undefined;
}
export function CategoryScorePanel({controller,project,target,active,downloads,disabled,downloadRequest,onBusyChange,onEdit,onBackup}:{controller:WorkbenchController;project:Project;target:ScoreCategory;active:boolean;downloads:LocalDownloads;disabled:boolean;downloadRequest:number;onBusyChange:(busy:boolean)=>void;onEdit:()=>void;onBackup:()=>void}){
  const locale=useLocale(),say=(zh:string,en:string,es:string)=>locale==='zh'?zh:locale==='en'?en:es;
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot);
  const [settings,setSettings]=useState<CategorySettings>({bpm:120,meter:'4/4',useSourceTiming:true,splitPitch:60,tonicMidi:62,gamePresetId:'genshin-windsong-lyre',octaveFit:true,keyFit:true});
  const [results,setResults]=useState<Partial<Record<ScoreCategory,StoredScore>>>({});
  const [view,setView]=useState<'input'|'result'|'listen'|'download'>('input');
  const [downloaded,setDownloaded]=useState<'midi'|'package'|null>(null);
  const stageHost=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const host=stageHost.current;if(!host)return;
    const preference=matchMedia('(prefers-reduced-motion: reduce)');
    const connection=(navigator as Navigator & {connection?:EventTarget & {saveData?:boolean}}).connection;
    let visible=false;
    const sync=()=>{host.dataset.moving=String(active&&visible&&!document.hidden&&!preference.matches&&!connection?.saveData);};
    const observer=new IntersectionObserver(entries=>{visible=entries.some(entry=>entry.isIntersecting);sync();});
    observer.observe(host);sync();document.addEventListener('visibilitychange',sync);preference.addEventListener('change',sync);connection?.addEventListener('change',sync);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',sync);preference.removeEventListener('change',sync);connection?.removeEventListener('change',sync);};
  },[active]);
  const [busy,setBusy]=useState(false),[phase,setPhase]=useState<'transcribing'|'generating'|'download'>('generating'),[startedAt,setStartedAt]=useState(0),[error,setError]=useState('');
  const audio=Object.values(project.assets).filter(a=>a.kind==='audio');
  const [audioId,setAudioId]=useState(audio[0]?.id??''),[start,setStart]=useState('0'),[end,setEnd]=useState(segmentEnd(audio[0]?.durationSec??0));
  const audioIdentity=audio.map(a=>a.id+':'+a.durationSec).join(',');
  useEffect(()=>{
    // Intake creates the project before its decoded audio asset is committed.
    // Fill the first usable source once; later renders must preserve edited ranges.
    if(audio.some(a=>a.id===audioId&&a.durationSec>0))return;
    const first=audio.find(a=>a.durationSec>0);if(!first)return;
    setAudioId(first.id);setStart('0');setEnd(segmentEnd(first.durationSec));
  },[audioIdentity,audioId]);
  const [player]=useState(()=>new ScorePlayer()),playback=useSyncExternalStore(player.subscribe,player.getSnapshot);
  const operation=useRef<AbortController|null>(null),busyRef=useRef(false),current=useRef({projectId:project.id,target});current.current={projectId:project.id,target};
  // CommandEngine may update notes on the same document object. Its committed
  // project version, not object identity alone, invalidates the frozen export.
  const source=noteSource(project),sourceJson=useMemo(()=>JSON.stringify(source?.document??null),[source?.document,project.version]);
  const binding=useMemo(()=>sourceJson+'\n'+JSON.stringify(settings),[sourceJson,settings]),stored=results[target],score=stored?.binding===binding?stored.score:undefined;
  const title=target==='notes'?say('原曲转 MIDI','Audio to MIDI','Audio a MIDI'):target==='game'?say('游戏乐谱','Game score','Partitura para juegos'):target==='piano'?say('钢琴谱','Piano score','Partitura de piano'):say('古筝谱','Guzheng score','Partitura de guzheng');
  const mainLabel=target==='notes'?say('一键转为 MIDI','Convert to MIDI','Convertir a MIDI'):target==='game'?say('一键生成游戏乐谱','Generate game score','Generar partitura de juego'):target==='piano'?say('一键生成钢琴谱','Generate piano score','Generar partitura de piano'):say('一键生成古筝谱','Generate guzheng score','Generar partitura de guzheng');
  const playbackKey=useRef<CategoryScore|null>(null);
  useEffect(()=>{onBusyChange(busy);return()=>onBusyChange(false);},[busy,onBusyChange]);
  useEffect(()=>{setView('input');setDownloaded(null);setError('');playbackKey.current=null;void player.stop();},[target,binding,player]);
  useEffect(()=>{if(!active)void player.stop();},[active,player]);
  useEffect(()=>publishStarCue('score',playbackKey.current===score&&playback.playing,playback.positionSec),[playback.playing,playback.positionSec,score]);
  useEffect(()=>()=>publishStarCue('score',false,0),[]);
  const seenDownloadRequest=useRef(downloadRequest);
  useEffect(()=>{if(downloadRequest===seenDownloadRequest.current)return;seenDownloadRequest.current=downloadRequest;if(score){player.pause();setView('download');requestAnimationFrame(()=>document.querySelector('.category-downloads')?.scrollIntoView({block:'center'}));}else document.querySelector('.category-score')?.scrollIntoView({block:'start'});},[downloadRequest,score,player]);
  useEffect(()=>()=>{operation.current?.abort();void controller.cancelNoteTranscription().catch(()=>{});void player.dispose();},[controller,player]);
  useEffect(()=>{const hide=()=>{if(document.hidden)player.pause();};document.addEventListener('visibilitychange',hide);return()=>document.removeEventListener('visibilitychange',hide);},[player]);
  const lock=disabled||busy;
  const update=<K extends keyof CategorySettings>(key:K,value:CategorySettings[K])=>setSettings(s=>({...s,[key]:value}));
  async function generate(){
    if(busyRef.current||disabled)return;busyRef.current=true;setBusy(true);setPhase('generating');setError('');setStartedAt(Date.now());void player.stop();
    const abort=new AbortController();operation.current=abort;const owner=project.id,category=target,fixedSettings=structuredClone(settings);
    const check=()=>{if(abort.signal.aborted)throw new DOMException('Cancelled','AbortError');if(current.current.projectId!==owner||current.current.target!==category||controller.state.project?.id!==owner)throw Error('当前作品已切换，未采用旧结果。');};
    try{
      // Paint the busy state before decoding, inference, validation or engraving begins.
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));check();
      let active=controller.state.project!,selected=noteSource(active);
      if(!selected?.document.notes.length){
        setPhase('transcribing');const asset=active.assets[audioId];
        if(asset?.kind!=='audio'||!start.trim()||!end.trim())throw Error('请先选择音频并填写有效片段。');
        const result=await controller.startNoteTranscription(audioId,Number(start),Number(end));check();
        if(result?.job.status!=='completed'||!result.acceptedRawRevisionId)throw Error(result?.error||'转录尚未完成，未生成乐谱。');
        active=controller.state.project!;const accepted=active.revisions.find(r=>r.id===result.acceptedRawRevisionId);
        selected=accepted?.composition.noteDocument?{document:accepted.composition.noteDocument,revisionId:accepted.id}:undefined;
      }
      if(!selected)throw Error('没有可生成的音符。');
      // Creating a correction copy preserves the immutable imported/transcribed result.
      if(!working(active).noteDocument||selected.document.stage==='raw'){const id=await controller.run('notes.fromRaw',{revisionId:selected.revisionId,documentId:uid()});check();if(id===undefined)throw Error(controller.state.error||'无法创建可校对的音符副本。');active=controller.state.project!;selected=noteSource(active)!;}
      await controller.saveNow();check();if(controller.state.saveStatus!=='saved')throw Error(controller.state.saveError||'本机保存尚未完成，请重试。');
      setPhase('generating');const fixed=JSON.stringify(selected.document),generation=active.version;
      const result=await generateCategoryScore(selected.document,category,active.name,fixedSettings,selected.revisionId,abort.signal);check();
      if(controller.state.project?.version!==generation||JSON.stringify(noteSource(controller.state.project!)?.document)!==fixed)throw Error('音符已经修改，请重新生成。');
      const fixedBinding=fixed+'\n'+JSON.stringify(fixedSettings);
      setResults(previous=>({...previous,[category]:{binding:fixedBinding,score:result}}));setView('result');
    }catch(e){if(!abort.signal.aborted)setError(errorText(e));}
    finally{if(operation.current===abort)operation.current=null;busyRef.current=false;setBusy(false);}
  }
  function cancel(){operation.current?.abort();void controller.cancelNoteTranscription().catch(e=>setError(errorText(e)));}
  async function listen(){
    if(!score)return;setError('');controller.cancelNoteAudition();document.querySelectorAll('audio').forEach(a=>a.pause());
    try{if(playback.playing)player.pause();else if(playbackKey.current===score)await player.resume();else{playbackKey.current=score;await player.play({kind:target==='notes'?'piano':target,events:target==='game'?ringUntilRepeat(score.document.notes,score.document.durationSec):score.document.notes,durationSec:score.document.durationSec});}}
    catch(e){setError(errorText(e));}
  }
  async function download(kind:'midi'|'package'){
    if(!score||lock||busyRef.current)return;busyRef.current=true;setBusy(true);setPhase('download');setStartedAt(Date.now());setError('');setDownloaded(null);
    const abort=new AbortController();operation.current=abort;
    try{const bytes=await categoryFile(score,kind,abort.signal);if(abort.signal.aborted)return;const file=await downloads.add(project.id,project.name+'-'+target+(kind==='midi'?'.mid':'.zip'),new Blob([bytes as Uint8Array<ArrayBuffer>],{type:kind==='midi'?'audio/midi':'application/zip'}),title);if(!abort.signal.aborted){downloads.download(file);setDownloaded(kind);}}
    catch(e){if(!abort.signal.aborted)setError(errorText(e));}finally{operation.current=null;busyRef.current=false;setBusy(false);}
  }
  const session=state.noteTranscription;
  const progress=phase==='transcribing'&&session?.binding.projectId===project.id?session.job.progress??undefined:undefined;
  const copy=categoryCopy[target][locale];
  const needsAudio=!source?.document.notes.length&&audio.length>0;
  const stage=busy&&phase!=='download'?'busy':score?'result':needsAudio?'audio':'ready';
  const presetName=(id:string)=>id==='genshin-windsong-lyre'?say('原神 · 风物之诗琴','Genshin · Windsong Lyre','Genshin · Lira de la brisa'):id==='genshin-floral-zither'?say('原神 · 镜花之琴','Genshin · Floral Zither','Genshin · Cítara floral'):say('光遇 · 15键','Sky · 15 keys','Sky · 15 teclas');
  const timing=settings.useSourceTiming?say('沿用来源速度','Source tempo','Tempo de origen'):`${Number.isFinite(settings.bpm)?settings.bpm:'—'} BPM · ${settings.meter}`;
  const shift=score?.transposeSemitones??0,missing=score?.excludedNoteIds.length??0;
  const settingsSummary=[timing,target==='piano'?say(`分界 ${Number.isFinite(settings.splitPitch)?pitchName(settings.splitPitch):'—'}`,`Split ${Number.isFinite(settings.splitPitch)?pitchName(settings.splitPitch):'—'}`,`División ${Number.isFinite(settings.splitPitch)?pitchName(settings.splitPitch):'—'}`):target==='guzheng'?say(`${({62:'D',60:'C',65:'F',67:'G'} as Record<number,string>)[settings.tonicMidi]} 调`,`Key of ${({62:'D',60:'C',65:'F',67:'G'} as Record<number,string>)[settings.tonicMidi]}`,`Tono ${({62:'D',60:'C',65:'F',67:'G'} as Record<number,string>)[settings.tonicMidi]}`):target==='game'&&settings.keyFit?say('自动移调','Auto key fit','Ajuste de tono'):'',target==='game'&&settings.octaveFit?say('就近折八度','Octave fit','Ajuste de octava'):''].filter(Boolean).join(' · ');
  const files=target==='notes'?[
    {kind:'midi' as const,label:say('下载 MIDI','Download MIDI','Descargar MIDI'),tag:'.mid',detail:say('可导入 DAW、打谱软件或游戏工具。','Opens in DAWs, notation apps and game tools.','Se abre en DAW, editores de partitura y herramientas de juego.'),primary:true,run:()=>void download('midi')},
    {kind:'backup' as const,label:say('备份原工程','Back up project','Guardar proyecto'),tag:'.zip',detail:say('包含原文件、原始转录与校对，可在其他浏览器恢复。','Source, raw transcription and corrections, restorable in another browser.','Origen, transcripción y correcciones; se restaura en otro navegador.'),run:onBackup},
  ]:[
    {kind:'package' as const,label:say('下载完整谱包','Download score package','Descargar paquete de partitura'),tag:'.zip',detail:say('SVG 谱面、配弦/键位对照与生成说明；MIDI 通过校验后附带。','SVG pages, mappings and notes; MIDI included when it passes checks.','Páginas SVG, correspondencias y notas; incluye MIDI si pasa la validación.'),primary:true,run:()=>void download('package')},
    {kind:'midi' as const,label:say('下载 MIDI','Download MIDI','Descargar MIDI'),tag:'.mid',detail:say('这份谱子的音符，可导入其他软件。','The notes of this score for other software.','Las notas de esta partitura para otro software.'),run:()=>void download('midi')},
    {kind:'print' as const,label:say('打印 / 另存 PDF','Print / save as PDF','Imprimir / guardar PDF'),tag:'PDF',detail:say('用浏览器打印谱面，或另存为 PDF。','Print the pages or save them as PDF.','Imprime las páginas o guárdalas como PDF.'),run:()=>void printNotationPages(score!.pages,score!.title).catch(e=>setError(errorText(e)))},
    {kind:'backup' as const,label:say('备份原工程','Back up project','Guardar proyecto'),tag:'.zip',detail:say('可在其他浏览器恢复全部工程。','Restore the whole project in another browser.','Restaura todo el proyecto en otro navegador.'),run:onBackup},
  ];
  return <section className="category-score" data-category={target} data-view={view} data-stage={stage} aria-label={title}>
    {target==='game'&&<fieldset className="category-presets" disabled={lock}><legend>{say('游戏与乐器','Game and instrument','Juego e instrumento')}</legend>
      {GAME_PRESETS.map(p=><label key={p.id} className="category-chip"><input type="radio" name={'game-preset-'+project.id} value={p.id} checked={settings.gamePresetId===p.id} onChange={()=>update('gamePresetId',p.id)}/><CategoryIcon kind="game"/><span>{presetName(p.id)}</span></label>)}</fieldset>}
    <details className="category-settings"><summary><CategoryIcon kind="settings"/>{say('乐谱设置','Score settings','Ajustes de partitura')}<span className="category-settings-summary">{settingsSummary}</span></summary><div>
      <label>{say('沿用 MIDI / 校对后的速度与拍号','Use source tempo and meter','Usar tempo y compás del origen')}<input type="checkbox" checked={settings.useSourceTiming} disabled={lock} onChange={e=>update('useSourceTiming',e.target.checked)}/></label>
      <label>{say('无速度时按此排版 / BPM','Fallback layout tempo / BPM','Tempo de maquetación / BPM')}<input type="number" min={20} max={300} value={Number.isFinite(settings.bpm)?settings.bpm:''} disabled={lock} onChange={e=>update('bpm',e.target.value===''?NaN:Number(e.target.value))}/></label>
      <label>{say('无拍号时按此排版','Fallback meter','Compás de maquetación')}<select value={settings.meter} disabled={lock} onChange={e=>update('meter',e.target.value as CategorySettings['meter'])}><option>4/4</option><option>3/4</option><option>6/8</option></select></label>
      {target==='piano'&&<label>{say('高低音分界 / MIDI（C4 = 60）','Staff split / MIDI (C4 = 60)','División de pentagramas / MIDI (C4 = 60)')}<input type="number" min={21} max={108} value={Number.isFinite(settings.splitPitch)?settings.splitPitch:''} disabled={lock} onChange={e=>update('splitPitch',e.target.value===''?NaN:Number(e.target.value))}/></label>}
      {target==='guzheng'&&<label>{say('简谱主音与21弦调式','Numbered-score tonic and tuning','Tónica y afinación de 21 cuerdas')}<select value={settings.tonicMidi} disabled={lock} onChange={e=>update('tonicMidi',Number(e.target.value))}><option value={62}>D</option><option value={60}>C</option><option value={65}>F</option><option value={67}>G</option></select></label>}
      {target==='game'&&<label>{say('整体移调，让升降音落到键位','Transpose the whole piece onto the keys','Transponer la pieza a las teclas')}<input type="checkbox" checked={settings.keyFit} disabled={lock} onChange={e=>update('keyFit',e.target.checked)}/></label>}
      {target==='game'&&<label>{say('音域不合时就近折八度','Fit notes to the nearest octave','Adaptar a la octava más cercana')}<input type="checkbox" checked={settings.octaveFit} disabled={lock} onChange={e=>update('octaveFit',e.target.checked)}/></label>}
      <p>{say('没有速度信息时，暂按120 BPM与4/4排版；可修改。默认值不是自动识别，原曲音符不会被改写。','Without timing metadata, layout defaults to 120 BPM and 4/4. These are editable assumptions; source notes stay intact.','Sin metadatos se usan 120 BPM y 4/4 para la maquetación. Son supuestos editables; se conserva el origen.')}</p>
    </div></details>
    <div className="category-stage" ref={stageHost}>
      <StageSpecimen kind={target}/>
      <div className="category-sheet" data-stage={stage} key={stage==='result'?'result:'+score!.sourceSha256:stage}>
        <header className="category-sheet-bar">
          <span className="category-sheet-status" data-stage={stage}><i aria-hidden="true"/>{stage==='result'?say('已生成','Generated','Generada'):stage==='busy'?say('生成中','Working','En curso'):stored?say('需要重新生成','Generate again','Vuelve a generar'):say('待生成','Ready','Lista')}<span>· {title}</span></span>
          {stage==='result'&&<span className="category-result-meta" role="status"><span>{score!.sourceNoteCount} → {score!.document.notes.length} {say('音符','notes','notas')}</span><span>{score!.document.durationSec.toFixed(1)} s</span><span>{score!.document.tempoMap[0]?.bpm} BPM</span>{score!.pages.length>0&&<span>{score!.pages.length} {say('页','pages','páginas')}</span>}</span>}
          {stage!=='result'&&source&&source.document.notes.length>0&&<span className="category-result-meta">{source.document.notes.length} {say('个音符','notes','notas')} · {source.document.durationSec.toFixed(1)} s</span>}
        </header>
        {stage==='busy'&&<div className="category-progress"><TranscriptionLoading startedAt={startedAt} stage={phase==='transcribing'?session?.job.stage:'postprocessing'} progress={progress} canCancel={session?.job.stage!=='saving-local'||phase!=='transcribing'} onCancel={cancel}/><p>{phase==='transcribing'?say('正在本机转录，随后生成所选分类的乐谱。','Transcribing locally, then generating the selected score.','Transcribiendo localmente antes de generar la partitura.'):say('正在生成所选乐谱…','Generating your score…','Generando la partitura…')}</p></div>}
        {(stage==='ready'||stage==='audio')&&<div className="category-intro">
          {target==='notes'&&source?.document.notes.length?<NoteStrip notes={source.document.notes} durationSec={source.document.durationSec} dim label={say('当前音符预览','Current notes preview','Vista previa de notas')}/>:<StageGhost kind={stage==='audio'?'audio':target}/>}
          <h3>{stored?say('音符或设置已变化','Notes or settings changed','Han cambiado las notas o ajustes'):stage==='audio'?say('选择要转录的片段','Choose the segment to transcribe','Elige el fragmento que vas a transcribir'):say(`${source?.document.notes.length??0} 个音符已就绪`,`${source?.document.notes.length??0} notes ready`,`${source?.document.notes.length??0} notas listas`)}</h3>
          <p>{stored?say('请重新生成，试听和下载将使用新的版本。','Generate again to play or download the updated version.','Vuelve a generar para escuchar o descargar la versión actual.'):stage==='audio'?say('先在本机转录所选片段，再自动生成。单次最多 180 秒，原始转录会单独保留。','The segment is transcribed on this device, then generated. Up to 180 seconds; the raw transcription is kept.','El fragmento se transcribe en este dispositivo y luego se genera. Hasta 180 segundos; se conserva la transcripción original.'):copy.produce}</p>
          {stage==='audio'&&<div className="category-segment"><label>{say('原音频','Source audio','Audio de origen')}<select disabled={lock} value={audioId} onChange={e=>{setAudioId(e.target.value);setStart('0');setEnd(segmentEnd(project.assets[e.target.value].durationSec));}}>{audio.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>{say('开始 / 秒','Start / seconds','Inicio / segundos')}<input type="number" min={0} step="any" value={start} disabled={lock} onChange={e=>setStart(e.target.value)}/></label><label>{say('结束 / 秒（单次最多180秒）','End / seconds (max 180)','Final / segundos (máximo 180)')}<input type="number" min={0} step="any" value={end} disabled={lock} onChange={e=>setEnd(e.target.value)}/></label></div>}
          <div className="category-actions"><button className="category-primary" disabled={lock||!source&&!audio.length} onClick={()=>void generate()}><CategoryIcon kind="generate"/>{mainLabel}</button>
            {source&&<button disabled={lock} onClick={()=>{void player.stop();onEdit();}}><CategoryIcon kind="edit"/>{say('校对音符','Correct notes','Corregir notas')}</button>}</div>
        </div>}
        {error&&<p className="nr-error" role="alert">{error}</p>}
        {stage==='result'&&<>
          <div className="category-finished-heading">
            <div><span className="category-finished-label">{say('乐谱已就绪','Your score is ready','Tu partitura está lista')}</span><h3>{project.name}</h3><p>{say('试听、校对，再把这份乐谱带走。','Listen, refine, then take your score with you.','Escucha, revisa y guarda tu partitura.')}</p></div>
            <ExportOrbit active={active}/>
          </div>
          <div className="category-toolbar" role="group" aria-label={say('生成后操作','Score actions','Acciones de partitura')}>
            <button aria-pressed={view==='listen'} disabled={lock||!score!.document.notes.length} onClick={()=>{setView('listen');void listen();}}><CategoryIcon kind={view==='listen'&&playback.playing?'pause':'listen'}/>{say('试听模拟演奏','Hear simulated performance','Escuchar simulación')}</button>
            <button aria-pressed={view==='download'} disabled={lock} onClick={()=>{player.pause();setView(view==='download'?'result':'download');}}><ExportOrbit compact/>{say('下载与保存','Download and save','Descargar y guardar')}</button>
            <button disabled={lock} onClick={()=>{void player.stop();onEdit();}}><CategoryIcon kind="edit"/>{say('编辑音符','Edit notes','Editar notas')}</button>
          </div>
          {target==='game'&&(shift!==0||missing>0)&&<div className="category-fit-note" data-missing={missing>0} role="status">
            {shift!==0&&<p>{say(`键位只有 C 大调白键，已整体${shift<0?'降':'升'} ${Math.abs(shift)} 个半音配键；原曲音高未改。`,`Game keys are C-major naturals only, so the piece was moved ${shift<0?'down':'up'} ${Math.abs(shift)} semitone${Math.abs(shift)>1?'s':''}; the source keeps its pitches.`,`Las teclas solo tienen naturales de Do mayor; la pieza se movió ${Math.abs(shift)} semitono${Math.abs(shift)>1?'s':''} ${shift<0?'abajo':'arriba'}; el origen no cambia.`)}</p>}
            {missing>0&&<p>{say(`${missing} / ${score!.sourceNoteCount} 个音不在当前键位，谱中标 ?，不进入试听和 MIDI。${settings.keyFit?'':'可在“乐谱设置”中开启整体移调。'}`,`${missing} of ${score!.sourceNoteCount} notes have no key; they show as ? and are left out of playback and MIDI.${settings.keyFit?'':' Turn on transposition in Score settings.'}`,`${missing} de ${score!.sourceNoteCount} notas no tienen tecla; aparecen como ? y no suenan ni van al MIDI.${settings.keyFit?'':' Activa la transposición en Ajustes.'}`)}</p>}
          </div>}
          {view==='listen'&&<div className="category-player" data-playing={playback.playing}><button className="category-play" aria-label={playback.playing?say('暂停','Pause','Pausar'):say('播放','Play','Reproducir')} onClick={()=>void listen()}><CategoryIcon kind={playback.playing?'pause':'listen'}/></button><input aria-label={say('模拟演奏进度','Performance position','Posición de reproducción')} type="range" min={0} max={score!.document.durationSec} step={.01} value={playback.positionSec} style={{'--played':`${score!.document.durationSec?playback.positionSec/score!.document.durationSec*100:0}%`} as CSSProperties} onChange={e=>{if(playbackKey.current===score)void player.seek(Number(e.target.value)).catch(e=>setError(errorText(e)));}}/><output>{playback.positionSec.toFixed(1)} / {score!.document.durationSec.toFixed(1)} s</output><p>{say('按当前生成谱模拟发声；采用轻量合成音色，不是原录音、游戏原音色或真实乐器采样。','Plays the generated notes with lightweight synthesis, not the original recording or sampled instruments.','Reproduce las notas generadas con síntesis ligera; no es la grabación original ni una muestra instrumental.')}</p>{playback.error&&<p role="alert">{playback.error}</p>}</div>}
          {view==='download'&&<div className="category-downloads" aria-busy={busy&&phase==='download'}>{files.map(file=><button key={file.kind} className={file.primary?'category-file is-primary':'category-file'} data-requested={downloaded===file.kind} aria-label={file.label} aria-describedby={`file-${target}-${file.kind}`} disabled={lock||file.kind==='midi'&&!score!.document.notes.length} onClick={file.run}>
            <CategoryIcon kind={file.kind==='midi'?'midi':file.kind==='print'?'print':file.kind==='backup'?'archive':'download'}/><span><strong>{file.label}<em>{file.tag}</em></strong><small id={`file-${target}-${file.kind}`}>{file.detail}</small></span></button>)}
            <p>{say('文件在本机生成；生成结果只保留在本次页面，请下载保存。','Files are created on this device. Results stay on this page only, so download what you need.','Los archivos se crean en este dispositivo. Los resultados solo siguen en esta página; descarga lo que necesites.')}</p></div>}
          {downloaded&&<p className="category-download-confirmation" role="status"><span aria-hidden="true">✓</span>{say('已发起下载，可在浏览器下载列表查看。','Download requested. Check your browser downloads.','Descarga iniciada. Revisa las descargas del navegador.')}</p>}
          {target==='notes'&&<NoteStrip notes={score!.document.notes} durationSec={score!.document.durationSec} position={playbackKey.current===score&&(playback.playing||playback.positionSec>0)?playback.positionSec:undefined} label={say('生成的 MIDI 音符','Generated MIDI notes','Notas MIDI generadas')}/>}
          {score!.pages.length>0&&<ScoreViewer key={target+':'+score!.sourceSha256} pages={score!.pages} title={title}/>}
          <details className="category-settings category-details"><summary>{say('生成说明与待核对项目','Generation details and checks','Detalles y revisión')}</summary><div><p>{score!.assumptions.join(' ')}</p>{score!.warnings.map((w,i)=><p key={i}>{w}</p>)}<p>SHA256 {score!.sourceSha256.slice(0,16)}…</p></div></details>
        </>}
        {busy&&phase==='download'&&<p className="category-download-busy" role="status">{say('正在本机生成下载文件…','Preparing your download locally…','Preparando la descarga localmente…')}</p>}
      </div>
    </div>
  </section>;
}
