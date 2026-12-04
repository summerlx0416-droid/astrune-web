import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {LANGUAGES,setLocale,type Locale,m} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {working,uid,type Project} from '../../src/domain/model';
import type {WorkbenchController} from '../../src/features/controller';
import type {LibraryAsset} from '../../src/storage/desktop';
import {useAudioClock} from '../../src/features/hooks';
import {TranscriptionLoading} from '../../src/features/TranscriptionLoading';
import type {LocalDownloads} from './local/downloads';
import {deferFeature} from './deferred-feature';
import {MarsScene} from './MarsScene';
import {Glyph} from './WorkbenchChrome';
import {FlowFrame,ProductIcon,ResultChoices,type FlowTarget,type FlowScreen} from './product-flow-ui';
import {makeProductPreview,type ProductScorePreview,type ProductPreviewSettings} from './local/exports/product-preview';

const Editor=deferFeature(async()=>({default:(await import('./AdvancedWorkbench')).AdvancedWorkbench}));
const Converter=deferFeature<{onPhaseChange?:(phase:'upload'|'processing'|'result')=>void}>(async()=>({default:(await import('./Mp4ToMp3')).Mp4ToMp3}));
const targets=['notes','game','piano','guzheng'] as const;
const screens=['upload','processing','result','listen','save','edit','library'] as const;
type Route={target:FlowTarget;screen:FlowScreen;projectId?:string;converter?:boolean};
type Settings=ProductPreviewSettings&{bpm:number;meter:string};
const defaults:Settings={bpm:120,meter:'4/4',tonicMidi:60,gamePresetId:'genshin-windsong-lyre',octaveFit:true};
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
function readRoute():Route {
  if(location.hash==='#mp4-to-mp3'||location.hash==='#/converter')return{target:'notes',screen:'upload',converter:true};
  const parts=location.hash.replace(/^#\/?/,'').split('/');
  const target=targets.find(x=>x===parts[0])??'notes',screen=screens.find(x=>x===parts[1])??'upload';
  const projectId=parts[2]&&/^[A-Za-z0-9-]{1,100}$/.test(parts[2])?parts[2]:undefined;
  return{target,screen,projectId};
}
function hashFor(route:Route){return route.converter?'#/converter':`#/${route.target}/${route.screen}${route.projectId?'/'+route.projectId:''}`;}
function readSettings(id?:string):Settings {
  if(!id)return{...defaults};
  try{const x=JSON.parse(localStorage.getItem('astrune.flow.'+id)??'null');
    if(x&&Number.isFinite(x.bpm)&&x.bpm>=20&&x.bpm<=300&&['4/4','3/4','6/8'].includes(x.meter)&&Number.isInteger(x.tonicMidi)&&x.tonicMidi>=0&&x.tonicMidi<=127&&typeof x.octaveFit==='boolean'&&['genshin-windsong-lyre','genshin-floral-zither','sky-15-key'].includes(x.gamePresetId))return {bpm:x.bpm,meter:x.meter,tonicMidi:x.tonicMidi,gamePresetId:x.gamePresetId,octaveFit:x.octaveFit};
  }catch{/* An old or unavailable preference never replaces project data. */}
  return{...defaults};
}
function owner(project:Project){return JSON.stringify([project.id,project.name,project.activeBranchId,working(project).noteDocument]);}
function stopPlayback(controller:WorkbenchController){
  controller.cancelNoteAudition();
  document.querySelectorAll<HTMLMediaElement>('.flowshell audio,.flowshell video').forEach(media=>media.pause());
}
function ScorePages({score,label}:{score:ProductScorePreview;label:string}){
  const [page,setPage]=useState(0);
  const svg=score.pages[Math.min(page,score.pages.length-1)];
  const url=useMemo(()=>URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'})),[svg]);
  useEffect(()=>()=>URL.revokeObjectURL(url),[url]);
  return <div className="flow-score"><img src={url} alt={label} decoding="async"/><nav aria-label={label}>
    <button disabled={page===0} onClick={()=>setPage(n=>n-1)}>←</button><span>{page+1} / {score.pages.length}</span><button disabled={page>=score.pages.length-1} onClick={()=>setPage(n=>n+1)}>→</button>
  </nav></div>;
}
function Listen({controller,project,say}:{controller:WorkbenchController;project:Project;say:(zh:string,en:string,es:string)=>string}){
  const clock=useAudioClock(controller),state=useSyncExternalStore(controller.subscribe,controller.getSnapshot),doc=working(project).noteDocument!;
  useEffect(()=>{controller.enterNotesWorkspace();controller.setNoteAuditionMode('reference');return()=>{controller.cancelNoteAudition();controller.leaveNotesWorkspace();};},[controller,project.id,project.activeBranchId]);
  return <section className="flow-audio"><ProductIcon kind="listen"/><h2>{say('听听这份乐谱','Listen to the score','Escucha la partitura')}</h2>
    <p>{say('参考音色演奏生成音符，可切换原曲对照。','A reference tone plays the generated notes. Switch to the original recording to compare.','Un timbre de referencia reproduce las notas. Cambia a la grabación original para comparar.')}</p>
    <div className="flow-actions"><button aria-pressed={state.noteAudition?.mode==='reference'} onClick={()=>controller.setNoteAuditionMode('reference')}>{say('乐谱试听','Score audio','Escuchar partitura')}</button><button disabled={!state.noteAudition?.sourceAvailable} aria-pressed={state.noteAudition?.mode==='source'} onClick={()=>controller.setNoteAuditionMode('source')}>{say('原曲对照','Original audio','Audio original')}</button></div>
    <input aria-label={say('播放位置','Playback position','Posición de reproducción')} type="range" min={0} max={doc.durationSec} step={.05} value={Math.min(clock.position,doc.durationSec)} onChange={e=>controller.seek(Number(e.target.value))}/>
    <p className="flow-hint">{clock.position.toFixed(1)} / {doc.durationSec.toFixed(1)} s</p>
    <button className="flow-primary" disabled={state.noteAudition?.preparing} onClick={()=>{if(clock.playing)controller.cancelNoteAudition();else void controller.playNotes('whole');}}>{state.noteAudition?.preparing?say('准备试听…','Preparing audio…','Preparando audio…'):clock.playing?say('暂停','Pause','Pausar'):say('播放','Play','Reproducir')}</button>
    {state.noteAudition?.error&&<p className="flow-error" role="alert">{m(state.noteAudition.error)}</p>}
    <p className="flow-hint">{say('试听使用参考音色，不模拟真实古筝或钢琴音源。','Playback uses a reference tone, not a sampled guzheng or piano.','La reproducción usa un timbre de referencia, no muestras de guzheng o piano.')}</p>
  </section>;
}

export function ProductApp({controller,downloads}:{controller:WorkbenchController;downloads:LocalDownloads}){
  const locale=useLocale(),state=useSyncExternalStore(controller.subscribe,controller.getSnapshot);
  const say=(zh:string,en:string,es:string)=>locale==='zh'?zh:locale==='en'?en:es;
  const [route,setRoute]=useState(readRoute),[ready,setReady]=useState(false),[changingLanguage,setChangingLanguage]=useState(false),[restoreTick,setRestoreTick]=useState(0),[converterPhase,setConverterPhase]=useState<'upload'|'processing'|'result'>('upload');
  const [selected,setSelected]=useState<LibraryAsset|null>(null),[name,setName]=useState(''),[fileKind,setFileKind]=useState<'audio'|'midi'>('audio');
  const [rangeStart,setRangeStart]=useState('0'),[rangeEnd,setRangeEnd]=useState(''),[settings,setSettings]=useState<Settings>(()=>readSettings(readRoute().projectId));
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[stage,setStage]=useState('preparing'),[startedAt,setStartedAt]=useState(0);
  const [preview,setPreview]=useState<{binding:string;score:ProductScorePreview}|null>(null),[previewError,setPreviewError]=useState(''),[previewLoading,setPreviewLoading]=useState(false),[editorMode,setEditorMode]=useState<FlowTarget>('notes');
  const runRef=useRef<AbortController|null>(null),runTarget=useRef<FlowTarget|null>(null),choiceRef=useRef(0),restoreInput=useRef<HTMLInputElement>(null),mounted=useRef(true),restoring=useRef(false),failedOpen=useRef<string|null>(null);
  const project=state.project,doc=project?working(project).noteDocument:undefined;
  const title=route.target==='guzheng'?say('古筝简谱草稿','Guzheng numbered-score draft','Borrador de partitura de guzheng'):route.target==='piano'?say('钢琴五线谱草稿','Piano staff-score draft','Borrador de partitura de piano'):route.target==='game'?say('游戏键位草稿','Game key-sheet draft','Borrador de teclas de juego'):say('乐谱草稿','Score draft','Borrador de partitura');
  const binding=useMemo(()=>project&&doc?owner(project)+JSON.stringify([route.target,settings.tonicMidi,settings.gamePresetId,settings.octaveFit]):'',[project?.id,project?.name,project?.activeBranchId,doc,route.target,settings.tonicMidi,settings.gamePresetId,settings.octaveFit]);
  const current=preview?.binding===binding?preview.score:null;
  const activeProject=!!project&&(!route.projectId||route.projectId===project.id);
  const hasResult=activeProject&&!!doc&&doc.stage!=='raw';
  const needsPreview=['result','save','listen'].includes(route.screen);
  const nav=(screen:FlowScreen,target=route.target,id=screen==='upload'||screen==='processing'||screen==='library'?undefined:project?.id,replace=false)=>{
    const next={target,screen,projectId:id};stopPlayback(controller);
    if(replace){history.replaceState(null,'',hashFor(next));setRoute(next);}else if(location.hash!==hashFor(next))location.hash=hashFor(next);else setRoute(next);
    setError('');setNotice('');window.scrollTo({top:0,behavior:'instant'});
  };
  useEffect(()=>{const onHash=()=>{setRoute(readRoute());setError('');setNotice('');stopPlayback(controller);window.scrollTo({top:0,behavior:'instant'});};window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);},[controller]);
  useEffect(()=>{mounted.current=true;void controller.initialize().then(()=>{if(mounted.current)setReady(true);}).catch(e=>{if(mounted.current)setError(errorText(e));});return()=>{mounted.current=false;runRef.current?.abort();void controller.cancelNoteTranscription().catch(()=>{});};},[controller]);
  useEffect(()=>{if(runRef.current&&(route.screen!=='processing'||route.target!==runTarget.current)){runRef.current.abort();void controller.cancelNoteTranscription().catch(()=>{});}},[route.screen,route.target,controller]);
  useEffect(()=>{if(!ready||!route.projectId||controller.state.project?.id===route.projectId||restoring.current||failedOpen.current===route.projectId)return;
    const requested=route.projectId;restoring.current=true;setBusy(true);
    void controller.open(requested).then(()=>{if(controller.state.project?.id!==requested)throw new Error(controller.state.error||'无法打开这份本机作品');})
      .catch(e=>{failedOpen.current=requested;if(mounted.current)setError(errorText(e));})
      .finally(()=>{restoring.current=false;if(mounted.current){setBusy(false);setRestoreTick(n=>n+1);}});
  },[ready,route.projectId,controller,restoreTick]);
  useEffect(()=>{setSettings(readSettings(route.projectId));},[route.projectId]);
  useEffect(()=>{
    if(ready&&route.screen==='processing'&&!runRef.current&&!busy)nav(hasResult?'result':'upload',route.target,hasResult?project?.id:undefined,true);
  },[ready,route.screen,busy,hasResult]);
  useEffect(()=>{
    if(!hasResult||!doc?.score||!needsPreview||!project||preview?.binding===binding)return;
    const abort=new AbortController();setPreviewLoading(true);setPreviewError('');
    const previewSettings={tonicMidi:settings.tonicMidi,gamePresetId:settings.gamePresetId,octaveFit:settings.octaveFit};
    // An abort releases the previous disposable renderer in its Promise finally.
    // Start in a new task so rapid document changes cannot race that cleanup.
    void new Promise<void>(resolve=>setTimeout(resolve,0)).then(()=>{if(abort.signal.aborted)throw new DOMException('Cancelled','AbortError');return makeProductPreview(doc,route.target,project.name,previewSettings,abort.signal);}).then(score=>{if(!abort.signal.aborted)setPreview({binding,score});}).catch(e=>{if(!abort.signal.aborted)setPreviewError(errorText(e));}).finally(()=>{if(!abort.signal.aborted)setPreviewLoading(false);});
    return()=>abort.abort();
  },[binding,hasResult,needsPreview,doc,project?.name]);
  async function choose(kind:'audio'|'midi'){
    if(busy)return;const choice=++choiceRef.current;setBusy(true);setError('');
    try{const source=await controller.chooseIntakeLocal(kind);if(source&&choice===choiceRef.current){setSelected(source);setFileKind(kind);setName(source.name.replace(/\.[^.]+$/,''));setRangeStart('0');setRangeEnd(String(Math.min(180,source.duration_sec)));}}
    catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  async function start(){
    if(busy||runRef.current||!selected)return;
    const start=Number(rangeStart),end=Number(rangeEnd),duration=selected.duration_sec;
    if(fileKind==='audio'&&(!rangeStart.trim()||!rangeEnd.trim()||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>duration+1e-6||end-start>180)){setError(say('请选择原音频内最多180秒的片段。','Choose a range of up to 180 seconds within the audio.','Elige un fragmento de hasta 180 segundos dentro del audio.'));return;}
    if(!Number.isFinite(settings.bpm)||settings.bpm<20||settings.bpm>300){setError(say('速度须为20—300 BPM。','Tempo must be 20–300 BPM.','El tempo debe ser de 20 a 300 BPM.'));return;}
    const abort=new AbortController();runRef.current=abort;runTarget.current=route.target;setBusy(true);setError('');setStartedAt(Date.now());setStage('preparing');setPreview(null);
    const target=route.target,capturedSettings={...settings};let projectId:string|undefined;
    const check=()=>{if(abort.signal.aborted)throw new DOMException('Cancelled','AbortError');if(projectId&&controller.state.project?.id!==projectId)throw new Error('工程已变化，已停止转谱');};
    const command:WorkbenchController['run']=async(type,params)=>{check();const result=await controller.run(type,params);if(result===undefined)throw new Error(controller.state.error||'操作尚未完成');check();return result;};
    nav('processing',target,undefined); // Keep the selected instrument, not the underlying source category.
    try{
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));check();
      const readyResult=await controller.startIntake({name:name.trim()||selected.name,target:'transcribe',template:'light',source:{kind:'library',revisionId:selected.revision_id,origin:'local'},libraryId:controller.state.desktopStatus!.library_id,operationId:uid()});
      projectId=readyResult.projectId;check();
      localStorage.setItem('astrune.flow.'+projectId,JSON.stringify({...capturedSettings,target}));
      let rawId:string|undefined;
      if(fileKind==='audio'){
        const audio=Object.values(controller.state.project!.assets).find(a=>a.kind==='audio');if(!audio)throw new Error('音频尚未读取完成');
        setStage('transcribing');const result=await controller.startNoteTranscription(audio.id,start,Math.min(end,audio.durationSec));check();
        if(result?.job.status!=='completed'||!result.acceptedRawRevisionId)throw new Error(result?.error||'本机转录未完成，请重试');rawId=result.acceptedRawRevisionId;
      }else rawId=controller.state.project!.revisions.find(r=>r.midiImport)?.id;
      if(!rawId)throw new Error('没有获得原始音符，请重试');
      const raw=controller.state.project!.revisions.find(r=>r.id===rawId)?.composition.noteDocument;
      if(!raw?.notes.length)throw new Error(say('没有识别到音符，请选择更清楚的片段。','No notes were detected. Choose a clearer segment.','No se detectaron notas. Elige un fragmento más claro.'));
      setStage('postprocessing');
      await command('notes.fromRaw',{revisionId:rawId,documentId:uid(),category:'transcribe',name:say('自动初稿 · 待校订','Automatic draft · review needed','Borrador automático · revisar')});
      const [numerator,denominator]=capturedSettings.meter.split('/').map(Number);
      await command('notes.edit',{edits:[{kind:'tempo',points:[{timeSec:0,beat:0,bpm:capturedSettings.bpm}]},{kind:'meter',points:[{beat:0,numerator,denominator}]}]});
      await command('notes.quantize',{gridTicks:240});check();
      await command('revision.snapshot',{name:say('乐谱初稿 · 待校订','Score draft · review needed','Borrador de partitura · revisar')});
      setStage('saving-local');await controller.saveNow();check();if(controller.state.saveStatus!=='saved')throw new Error(controller.state.saveError||'本机保存失败，请重试');
      setSettings(capturedSettings);runRef.current=null;nav('result',target,projectId,true);
    }catch(e){if(mounted.current){if(!(e instanceof DOMException&&e.name==='AbortError'))setError(errorText(e));if(readRoute().screen==='processing'&&readRoute().target===target){
      const next={target,screen:'upload' as const};history.replaceState(null,'',hashFor(next));setRoute(next);
    }}}
    finally{if(runRef.current===abort)runRef.current=null;if(mounted.current)setBusy(false);}
  }
  async function cancel(){
    try{if(stage==='saving-local'||controller.state.saveStatus==='saving')throw new Error('正在本机保存，请等待完成');await controller.cancelNoteTranscription();runRef.current?.abort();nav('upload');}
    catch(e){setError(errorText(e));}
  }
  async function action(fn:()=>Promise<unknown>){if(busy)return;setBusy(true);setError('');setNotice('');try{await fn();if(controller.state.error)throw new Error(controller.state.error);setNotice(say('已完成。','Done.','Listo.'));}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  async function downloadScore(){
    if(!current||!project||!doc)throw new Error('请等待谱面生成完成');
    const captured=owner(project),id=project.id;
    await controller.saveNow();if(controller.state.saveStatus!=='saved')throw new Error(controller.state.saveError||'本机保存失败');
    const same=()=>{if(!controller.state.project||owner(controller.state.project)!==captured)throw new Error('作品已变化，请重新生成后保存');};same();
    const {zipSync,strToU8}=await import('fflate');
    const files:Record<string,Uint8Array>=Object.fromEntries(current.pages.map((page,i)=>[`page-${i+1}.svg`,strToU8(page)]));
    files['manifest.json']=strToU8(JSON.stringify({format:'astrune-score-draft/1',projectId:id,documentId:doc.id,target:route.target,settings,warning:'Draft notation; instrument playability not verified',document:doc,keyEvents:current.keyEvents},null,2));
    const bytes=zipSync(files),item=await downloads.add(id,project.name+'.score.zip',new Blob([new Uint8Array(bytes).buffer],{type:'application/zip'}),'乐谱草稿');same();downloads.download(item);
  }
  async function saveEdits(){
    const p=controller.state.project,d=p&&working(p).noteDocument;
    if(!p||!d||d.stage==='raw')throw new Error(say('请先从原始结果创建可编辑副本。','Create an editable copy of the raw result first.','Crea primero una copia editable del resultado original.'));
    if(!d.tempoMap.length||!d.timeSignatures.length)throw new Error(say('请在编辑区确认速度与拍号，再保存谱面。','Confirm tempo and meter in the editor before saving notation.','Confirma el tempo y el compás en el editor antes de guardar.'));
    const projectId=p.id,branchId=p.activeBranchId;const expected:{value?:string}={};
    const same=()=>{if(controller.state.project?.id!==projectId||controller.state.project.activeBranchId!==branchId||expected.value&&owner(controller.state.project)!==expected.value)throw new Error('工程、分支或音符已变化，请重新保存');};
    if(!d.score){const result=await controller.run('notes.quantize',{gridTicks:240});if(result===undefined)throw new Error(controller.state.error||'谱面尚未更新');}same();
    const fresh=working(controller.state.project!).noteDocument!,next={...settings,bpm:fresh.tempoMap[0].bpm,meter:`${fresh.timeSignatures[0].numerator}/${fresh.timeSignatures[0].denominator}`};expected.value=owner(controller.state.project!);
    if(await controller.run('revision.snapshot',{name:say('编辑后的乐谱草稿','Edited score draft','Borrador editado')})===undefined)throw new Error(controller.state.error||'快照保存失败');same();
    await controller.saveNow();same();if(controller.state.saveStatus!=='saved')throw new Error(controller.state.saveError||'保存失败');
    localStorage.setItem('astrune.flow.'+projectId,JSON.stringify({...next,target:route.target}));setSettings(next);nav('result',route.target,projectId);
  }
  async function openWork(id:string){if(busy)return;setBusy(true);setError('');try{await controller.open(id);if(controller.state.project?.id!==id)throw new Error(controller.state.error||'无法打开作品');const prefs=readSettings(id);setSettings(prefs);let target:FlowTarget='notes';try{target=targets.find(t=>t===JSON.parse(localStorage.getItem('astrune.flow.'+id)??'{}').target)??'notes';}catch{/* Legacy projects open as general notes. */}nav(!working(controller.state.project).noteDocument||working(controller.state.project).noteDocument?.stage==='raw'?'edit':'result',target,id);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  const session=state.noteTranscription?.binding.projectId===project?.id?state.noteTranscription:undefined;
  const phase=route.screen==='processing'?(stage==='preparing'?0:stage==='transcribing'?(session?.job.progress??0)*.88:.94):undefined;
  const lang=<label className="flow-language"><Glyph name="globe"/><span className="sr-only">{say('界面语言','Language','Idioma')}</span><select aria-label={say('界面语言','Language','Idioma')} disabled={changingLanguage} value={locale} onChange={e=>{setChangingLanguage(true);void setLocale(e.target.value as Locale).catch(e=>setError(errorText(e))).finally(()=>setChangingLanguage(false));}}>{LANGUAGES.map(l=><option key={l.value} value={l.value}>{l.label}</option>)}</select></label>;
  return <FlowFrame target={route.target} screen={route.converter?converterPhase:route.screen} busy={busy} headerActions={lang} converter={route.converter} onHome={()=>nav('upload','notes')} onTarget={target=>{if(busy)return;setSelected(null);nav('upload',target);}} onNavigate={screen=>nav(screen)}>
    <input hidden ref={restoreInput} type="file" accept=".zip,application/zip" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void action(async()=>{await controller.importBackup(file);const p=controller.state.project;if(!p)throw new Error('恢复未完成');nav('edit',route.target,p.id);});}}/>
    {error&&<div className="flow-error" role="alert">{m(error)}</div>}
    {notice&&<p role="status" className="flow-notice">{notice}</p>}
    {route.converter?<Converter onPhaseChange={setConverterPhase}/>:route.screen==='upload'?<section className="flow-upload">
      {!selected&&<div className="flow-orbit"><MarsScene compact mode={route.target} enabled={ready}/></div>}
      <p className="flow-intro">{say('选择音频，生成乐谱；完成后再试听、保存或编辑。','Choose audio and create a score. Listen, save or edit when it is ready.','Elige audio y crea una partitura. Después podrás escucharla, guardarla o editarla.')}</p>
      <button className="flow-file" disabled={!ready||busy} onClick={()=>void choose('audio')}><ProductIcon kind="upload"/><strong>{selected?selected.name:say('选择音频','Choose audio','Elegir audio')}</strong><span>{selected?`${fileKind==='midi'?'MIDI':selected.duration_sec.toFixed(1)+' s'} · ${say('点击更换','Choose another file','Cambiar archivo')}`:'MP3 / WAV / M4A · ≤64 MiB'}</span></button>
      <div className="flow-actions"><button disabled={!ready||busy} onClick={()=>void choose('midi')}>{say('或导入 MIDI','Or import MIDI','O importar MIDI')}</button><button disabled={!ready||busy} onClick={()=>restoreInput.current?.click()}>{say('恢复工程包','Restore project','Restaurar proyecto')}</button></div>
      {selected&&<><p className="flow-setting-summary">{fileKind==='audio'?`${rangeStart}–${rangeEnd} s · `:''}{Number.isFinite(settings.bpm)?settings.bpm:'—'} BPM · {settings.meter}{route.target==='guzheng'?` · ${['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][settings.tonicMidi%12]}${Math.floor(settings.tonicMidi/12)-1}`:''}</p><details className="flow-config"><summary>{say('修改片段与谱面设置','Change segment and score settings','Cambiar fragmento y ajustes')}</summary><label className="flow-name">{say('作品名称','Title','Título')}<input value={name} maxLength={200} onChange={e=>setName(e.target.value)}/></label>
      {fileKind==='audio'&&<div className="flow-settings"><label>{say('片段开始 / 秒','Start / sec','Inicio / s')}<input aria-label={say('片段开始秒','Start seconds','Segundo inicial')} type="number" min={0} max={selected.duration_sec} step=".001" value={rangeStart} onChange={e=>setRangeStart(e.target.value)}/></label><label>{say('片段结束 / 秒','End / sec','Final / s')}<input aria-label={say('片段结束秒','End seconds','Segundo final')} type="number" min={0} max={selected.duration_sec} step=".001" value={rangeEnd} onChange={e=>setRangeEnd(e.target.value)}/></label></div>}
      <div className="flow-settings"><label>{say('谱面速度 / BPM','Score tempo / BPM','Tempo / BPM')}<input aria-label="BPM" type="number" min={20} max={300} value={Number.isFinite(settings.bpm)?settings.bpm:''} onChange={e=>setSettings(s=>({...s,bpm:e.target.value===''?NaN:Number(e.target.value)}))}/></label><label>{say('拍号','Meter','Compás')}<select value={settings.meter} onChange={e=>setSettings(s=>({...s,meter:e.target.value}))}><option>4/4</option><option>3/4</option><option>6/8</option></select></label>
      {route.target==='guzheng'&&<label>{say('简谱主音','Tonic for numbered score','Tónica de la partitura')}<select value={settings.tonicMidi} onChange={e=>setSettings(s=>({...s,tonicMidi:Number(e.target.value)}))}>{[['C4',60],['D4',62],['E4',64],['F4',65],['G4',67],['A4',69],['B4',71]].map(([label,value])=><option key={label} value={value}>{label}</option>)}</select></label>}</div>
      {route.target==='game'&&<div className="flow-settings"><label>{say('游戏乐器','Game instrument','Instrumento del juego')}<select value={settings.gamePresetId} onChange={e=>setSettings(s=>({...s,gamePresetId:e.target.value}))}><option value="genshin-windsong-lyre">{say('原神 · 风物之诗琴','Genshin · Windsong Lyre','Genshin · Lira de los Vientos')}</option><option value="genshin-floral-zither">{say('原神 · 镜花之琴','Genshin · Floral Zither','Genshin · Cítara floral')}</option><option value="sky-15-key">{say('光遇 · 15键','Sky · 15 keys','Sky · 15 teclas')}</option></select></label><label><input type="checkbox" checked={settings.octaveFit} onChange={e=>setSettings(s=>({...s,octaveFit:e.target.checked}))}/>{say('允许八度适配','Allow octave fitting','Permitir ajuste de octava')}</label></div>}
      <p className="flow-hint">{say('按上面的速度、拍号和主音生成草稿，可稍后编辑；这些不是自动测量值。','The displayed tempo, meter and tonic are draft settings you can edit, not detected values.','El tempo, el compás y la tónica son ajustes del borrador que puedes editar, no valores detectados.')}{fileKind==='audio'&&selected.duration_sec>180?say(' 本次仅处理上面所选片段，最多180秒。',' Only the selected segment, up to 180 seconds, will be processed.',' Solo se procesará el fragmento elegido, de hasta 180 segundos.'):''}</p></details></>}
      <div className="flow-submit"><button className="flow-primary" disabled={!ready||busy} onClick={()=>void(selected?start():choose('audio'))}>{busy?say('正在读取…','Reading…','Leyendo…'):selected?say('按当前设置转谱','Create score with these settings','Crear partitura con estos ajustes'):say('选择音频','Choose audio','Elegir audio')}<Glyph name="arrow"/></button></div>
      <p className="flow-hint">{say('文件留在本机，首次使用按需下载转录组件。','Your file stays on your device. Components download on first use.','El archivo permanece en tu dispositivo. Los componentes se descargan al primer uso.')}</p>
    </section>:route.screen==='processing'?<section className="flow-processing"><TranscriptionLoading startedAt={startedAt||Date.now()} stage={stage==='transcribing'?session?.job.stage:stage} progress={phase} canCancel={stage!=='saving-local'&&state.saveStatus!=='saving'&&session?.job.stage!=='saving-local'} onCancel={()=>void cancel()}/><p className="flow-hint">{say('正在本机转谱，请保持此页面打开。','Creating the score on your device. Keep this page open.','Creando la partitura en tu dispositivo. Mantén esta página abierta.')}</p></section>:route.screen==='library'?<section className="flow-library"><button onClick={()=>restoreInput.current?.click()}>{say('恢复工程包','Restore project','Restaurar proyecto')}</button>{state.projects.length?state.projects.map(p=><button className="flow-work" key={p.id} disabled={busy} onClick={()=>void openWork(p.id)}><ProductIcon kind="notes"/><strong>{p.name}</strong><span>→</span></button>):<p>{say('还没有作品，先选择一段音频。','No scores yet. Choose an audio file to begin.','Todavía no hay partituras. Elige un audio para empezar.')}</p>}</section>:!activeProject||!hasResult&&route.screen!=='edit'?<section className="flow-empty"><p>{busy?say('正在打开作品…','Opening score…','Abriendo partitura…'):say('这份作品尚无可用结果。选择音频开始，或从“我的作品”恢复。','There is no score here yet. Choose audio or open a saved project.','Todavía no hay una partitura. Elige audio o abre un proyecto guardado.')}</p><button className="flow-primary" disabled={busy} onClick={()=>nav('upload')}>{say('选择音频','Choose audio','Elegir audio')}</button><button onClick={()=>nav('library')}>{say('我的作品','My scores','Mis partituras')}</button></section>:route.screen==='edit'?<section className="flow-editor"><p className="flow-hint">{say('在此校订音符或打开乐器高级设置。修改保留原始快照，完成后返回结果。','Edit notes or open advanced instrument settings. The original snapshot is preserved. Return to the result when finished.','Edita las notas o abre los ajustes avanzados. Se conserva el original. Vuelve al resultado al terminar.')}</p><button className="flow-primary" disabled={busy} onClick={()=>void action(saveEdits)}>{say('保存修改，返回结果','Save edits and return','Guardar cambios y volver')}</button><div className="flow-actions"><button aria-pressed={editorMode==='notes'} onClick={()=>setEditorMode('notes')}>{say('音符校订','Edit notes','Editar notas')}</button>{route.target!=='notes'&&<button aria-pressed={editorMode===route.target} onClick={()=>setEditorMode(route.target)}>{say('乐器高级设置','Advanced instrument settings','Ajustes avanzados del instrumento')}</button>}</div><div inert={busy}><Editor key={editorMode} initialPage={editorMode} embedded externalBusy={busy} controller={controller} downloads={downloads}/></div></section>:route.screen==='listen'?<Listen controller={controller} project={project!} say={say}/>:route.screen==='save'?<section className="flow-save"><ProductIcon kind="save"/><h2>{say('保存到你的设备','Save to your device','Guardar en tu dispositivo')}</h2><p>{project!.name}</p><button className="flow-primary" disabled={busy||!current||previewLoading} onClick={()=>void action(downloadScore)}>{say('下载乐谱包','Download score files','Descargar partitura')}<Glyph name="download"/></button><p className="flow-hint">SVG · {current?.pages.length??0} {say('页，附音符与设置','pages, with notes and settings','páginas, con notas y ajustes')}</p><div className="flow-actions"><button disabled={busy} onClick={()=>void action(()=>controller.exportNoteMidi())}>{say('下载 MIDI','Download MIDI','Descargar MIDI')}</button><button disabled={busy} onClick={()=>void action(()=>controller.exportBackup())}>{say('下载可编辑工程','Download editable project','Descargar proyecto editable')}</button></div><p className="flow-hint">{say('工程也保存在此浏览器；下载工程包可在其他设备恢复。','The project is also saved in this browser. A project download can be restored on another device.','El proyecto también se guarda en este navegador. Descárgalo para restaurarlo en otro dispositivo.')}</p>{previewError&&<p role="alert" className="flow-error">{previewError}</p>}</section>:<section className="flow-result"><div className="flow-result-title"><ProductIcon kind="check"/><div><h2>{title}</h2><p>{project!.name} · {doc!.notes.length} {say('个音符','notes','notas')}</p></div></div><p className="flow-hint">{say('谱面已按所选设置生成，仍需校订音高与节奏。古筝弦位、钢琴双手与游戏可演奏性在编辑页进一步检查。','Notation uses your settings. Review pitch and rhythm; string positions, piano hands and game playability require further editing.','La notación usa tus ajustes. Revisa notas y ritmo; las cuerdas, las manos y la ejecución en juegos requieren edición.')}</p>
      <ResultChoices onChoose={screen=>nav(screen)}/>{!doc!.score&&<div className="flow-error" role="status"><p>{say('音符有修改，更新谱面后再预览。','Notes changed. Update the notation to preview it.','Las notas cambiaron. Actualiza la partitura para verla.')}</p><button disabled={busy} onClick={()=>void action(saveEdits)}>{say('更新谱面','Update score','Actualizar partitura')}</button></div>}
      {previewLoading?<p role="status">{say('正在生成谱面预览…','Creating score preview…','Creando vista previa…')}</p>:current?<><ScorePages key={binding} score={current} label={title}/>{current.unmapped>0&&<p className="flow-hint">{say(`有 ${current.unmapped} 个音暂未映射键位，以 ? 保留，请到编辑页处理。`,`${current.unmapped} notes have no mapped key and remain marked ?. Review them in the editor.`,`${current.unmapped} notas no tienen tecla y se conservan con ?. Revísalas en el editor.`)}</p>}</>:previewError?<div role="alert" className="flow-error"><p>{say('音符已生成，但当前谱面需要调整。原始音符与工程已保留，可试听、保存 MIDI 或进入编辑处理。','Notes are ready, but the notation needs adjustment. Listen, save MIDI or open the editor. Your original notes are preserved.','Las notas están listas, pero la notación necesita ajustes. Escucha, guarda el MIDI o abre el editor. Se conserva el original.')}</p><details><summary>{say('查看原因','Show reason','Mostrar motivo')}</summary>{previewError}</details></div>:null}
    </section>}
    {hasResult&&['listen','save','edit'].includes(route.screen)&&<nav className="flow-actions" aria-label={say('结果操作','Result actions','Acciones del resultado')}><button disabled={busy} onClick={()=>route.screen==='edit'?void action(saveEdits):nav('result')}><ProductIcon kind="back"/>{say('返回结果','Back to result','Volver al resultado')}</button>{route.screen!=='listen'&&<button disabled={busy} onClick={()=>nav('listen')}>{say('试听','Listen','Escuchar')}</button>}{route.screen!=='save'&&<button disabled={busy} onClick={()=>nav('save')}>{say('保存','Save','Guardar')}</button>}{route.screen!=='edit'&&<button disabled={busy} onClick={()=>nav('edit')}>{say('编辑','Edit','Editar')}</button>}</nav>}
    <footer className="flow-reading"><a href="/guides.html">{say('使用指南','Guides','Guías')}</a><a href={locale==='zh'?'/examples/guitar-transcription.html':'/en/examples/guitar-transcription.html'}>{say('真人录音实测','Real recording test','Prueba con grabación real')}</a><a href="#/converter">MP4 → MP3</a></footer>
  </FlowFrame>;
}
