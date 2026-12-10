import type {NoteDocument} from '../../../../src/score/types';
import {validateNoteDocument} from '../../../../src/score/notes';
import type {CategoryDraft, CategorySettings, MelodyAnalysis, ScoreCategory} from './category-core';
import {GAME_PRESETS} from '../../../../src/score/game-presets';
import {measureMelodyEvidence} from './melody-focus';

export type CategoryNotation = {pages:string[]; musicXml?:string};
export type CategoryScore = CategoryDraft & CategoryNotation & {sourceSha256:string; timbreVersion:'astrune-synthesis/1'};

/** A correction branch initially keeps the raw note IDs and performance times.
 * Preserve direct edits, newly entered notes and explicit local adoptions. */
function compareWithRaw(document:NoteDocument, raw?:NoteDocument) {
  const edited=new Set<string>();
  const original=document.source;
  if(original.kind!=='transcription' || raw?.stage!=='raw' || raw.source.kind!=='transcription' ||
    raw.source.assetId!==original.assetId || raw.source.sha256!==original.sha256 ||
    raw.source.rangeStartSec!==original.rangeStartSec || raw.source.rangeEndSec!==original.rangeEndSec) {
    if(document.stage!=='raw')for(const note of document.notes)edited.add(note.id);
    return {edited,canJoin:false};
  }
  const byId=new Map(raw.notes.map(note=>[note.id,note]));
  for(const n of document.notes){
    const o=byId.get(n.id);
    if(!o || n.localSources?.length || o.voiceId!==n.voiceId || o.pitch!==n.pitch || o.pitchCents!==n.pitchCents ||
      o.startSec!==n.startSec || o.durationSec!==n.durationSec || o.velocity!==n.velocity)edited.add(n.id);
  }
  const canJoin=edited.size===0 && document.notes.length===raw.notes.length && !document.localAdoptions?.length &&
    raw.voices.length===1 && document.voices.length===1 && raw.voices[0].id===document.voices[0].id;
  return {edited,canJoin};
}

/** Derive playable notes independently of the renderer, fonts, and printable page limits. */
export async function generateCategoryScore(
  document:NoteDocument, category:ScoreCategory, title:string, settings:CategorySettings,
  rawRevisionId:string, signal:AbortSignal, recording?:AudioBuffer, raw?:NoteDocument,
):Promise<CategoryScore>{
  signal.throwIfAborted();
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(document)));
  const sourceSha256 = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
  let analysis:MelodyAnalysis|undefined;
  if(settings.melodyFocus && category!=='notes' && document.source.kind==='transcription'){
    const {edited,canJoin}=compareWithRaw(document,raw);
    const continuations=canJoin ? new Map<string,string>() : undefined;
    const evidence=recording && await measureMelodyEvidence(recording,document.notes,document.source.rangeStartSec,signal,continuations);
    analysis={edited,continuations,evidence};
  }
  signal.throwIfAborted();
  const draft = await new Promise<CategoryDraft>((resolve,reject)=>{
    const worker=new Worker(new URL('./category-core-worker.ts',import.meta.url),{type:'module',name:'astrune-category-generator'});
    const clean=()=>{worker.terminate();clearTimeout(timer);signal.removeEventListener('abort',cancel);};
    const fail=(error:Error)=>{clean();reject(error);};
    const cancel=()=>fail(new DOMException('Cancelled','AbortError'));
    const timer=setTimeout(()=>fail(Error('生成超时，请缩短片段。')),60000);
    signal.addEventListener('abort',cancel,{once:true});
    worker.onerror=()=>fail(Error('本机乐谱生成失败。'));
    worker.onmessageerror=()=>fail(Error('乐谱结果无法读取。'));
    worker.onmessage=(event:MessageEvent<{error?:string;result?:CategoryDraft}>)=>{
      try{
        if(event.data.error)throw Error(event.data.error);
        const value=event.data.result;
        if(!value || value.format!=='astrune-category-score/1' || value.category!==category ||
          value.sourceDocumentId!==document.id || value.mappings.length!==document.notes.length)throw Error('派生乐谱结果无效。');
        validateNoteDocument(value.document);clean();resolve(value);
      }catch(error){fail(error instanceof Error?error:Error('乐谱结果无效。'));}
    };
    try{worker.postMessage({document,category,title,settings,rawRevisionId,analysis});}
    catch{fail(Error('乐谱输入无法传递。'));}
  });
  signal.throwIfAborted();
  return {...draft,sourceSha256,pages:[],timbreVersion:'astrune-synthesis/1'};
}

export async function engraveCategoryScore(score:CategoryScore, signal:AbortSignal):Promise<CategoryNotation>{
  signal.throwIfAborted();
  if(score.category==='notes')return {pages:[]};
  const {finishScorePages}=await import('./score-folio');
  let pages:string[], musicXml:string|undefined;
  // Engraving workers create their own quantized copy after checking their page budget.
  const document=score.document;
  signal.throwIfAborted();
  if(score.category==='piano'){
    const {renderNotationLocal}=await import('./notation');
    const result=await renderNotationLocal(document,score.notationOptions,signal);
    pages=result.pages;musicXml=result.xml;
  }else{
    const {renderCategoryPages}=await import('./category-pages');
    const preset=score.category==='game'?GAME_PRESETS.find(p=>p.id===score.settings.gamePresetId):undefined;
    pages=await renderCategoryPages({kind:score.category,document,title:score.title,tonicMidi:score.settings.tonicMidi,
      ...(preset?{keyRows:score.mappings.filter(m=>m.status!=='filtered' && !m.sharedWith).map(m=>({noteId:m.noteId,key:m.key,pitch:m.pitch,startSec:m.startSec,durationSec:m.durationSec})),
        presetTitle:preset.title,keyLegend:preset.profile.keys.map(k=>({label:k.label,pitch:k.pitch}))}:{})},signal);
  }
  signal.throwIfAborted();
  return {pages:await finishScorePages(pages,score.category,signal),musicXml};
}
