import {beatToSeconds,parseNoteDocument,secondsToBeat} from '../../../../src/score/notes';
import {MIDI_LIMITS} from '../../../../src/score/midi';
import {GAME_PRESETS} from '../../../../src/score/game-presets';
import type {NoteDocument,PerformanceNote} from '../../../../src/score/types';
import {joinMelodyContinuations,selectMelodyFocusIds} from './melody-focus';
import type {MusicXmlOptions} from '../../../../src/score/musicxml';

export type ScoreCategory='notes'|'piano'|'guzheng'|'game';
export interface CategorySettings {bpm:number;meter:'4/4'|'3/4'|'6/8';useSourceTiming:boolean;splitPitch:number;tonicMidi:number;gamePresetId:string;octaveFit:boolean;keyFit:boolean;melodyFocus?:boolean}
export interface CategoryMapping {noteId:string;sourcePitch:number;pitch:number;startSec:number;durationSec:number;key:string|null;stringPosition:number|null;pressSemitones:number|null;status:'kept'|'octave'|'unmapped'|'filtered'|'shared'|'continued'|'open'|'press';sharedWith?:string}
export interface MelodyAnalysis {
  evidence?:ReadonlyMap<string,number>;
  continuations?:ReadonlyMap<string,string>;
  edited?:ReadonlySet<string>;
}
export interface CategoryDraft {
  format:'astrune-category-score/1';category:ScoreCategory;title:string;sourceDocumentId:string;sourceRevisionId:string;
  settings:CategorySettings;assumptions:string[];warnings:string[];document:NoteDocument;
  mappings:CategoryMapping[];excludedNoteIds:string[];notationOptions:MusicXmlOptions;sourceNoteCount:number;
  /** Whole-piece shift applied so game keys can play it; 0 for other categories. */
  transposeSemitones:number;
}
const assert=(v:unknown,message:string):void=>{if(!v)throw Error(message);};

/** Several source pitches may fold onto one physical key. Equal onsets trigger it
 * once, while the next distinct press releases the previous press at its own onset. */
function reconcileGameTriggers(doc:NoteDocument, rows:Map<string,CategoryMapping>) {
  const last = new Map<number,PerformanceNote>(), shared = new Set<string>();
  const encodedTime = (sec:number) => beatToSeconds(doc.tempoMap,
    Math.round(secondsToBeat(doc.tempoMap,sec)*MIDI_LIMITS.ppq)/MIDI_LIMITS.ppq);
  let shortened = 0;
  for (const note of [...doc.notes].sort((a,b)=>a.startSec-b.startSec)) {
    const prior = last.get(note.pitch);
    if (prior && prior.startSec+prior.durationSec > note.startSec) {
      const gap = note.startSec-prior.startSec;
      if (gap < .001 || encodedTime(note.startSec)-encodedTime(prior.startSec) < .001) {
        const row = rows.get(note.id)!;
        row.status = 'shared';
        row.sharedWith = prior.id;
        prior.velocity = Math.max(prior.velocity,note.velocity);
        shared.add(note.id);
        continue;
      }
      prior.durationSec = gap;
      rows.get(prior.id)!.durationSec = gap;
      shortened++;
    }
    last.set(note.pitch,note);
  }
  doc.notes = doc.notes.filter(note=>!shared.has(note.id));
  return {shared:shared.size,shortened};
}

export function deriveCategory(input:unknown,category:ScoreCategory,title:string,settings:CategorySettings,rawRevisionId:string,analysis?:MelodyAnalysis):CategoryDraft {
  assert(['notes','piano','guzheng','game'].includes(category),'不支持的乐谱分类。');
  assert(typeof title==='string'&&title.trim().length>0&&title.length<=200,'作品标题需要1—200字。');
  const baseKeys=settings&&typeof settings==='object'?Object.keys(settings).filter(k=>k!=='melodyFocus').sort().join(','):'';
  assert(settings&&baseKeys==='bpm,gamePresetId,keyFit,meter,octaveFit,splitPitch,tonicMidi,useSourceTiming'&&
    (settings.melodyFocus===undefined||typeof settings.melodyFocus==='boolean'),'乐谱设置无效。');
  assert(Number.isFinite(settings.bpm)&&settings.bpm>=20&&settings.bpm<=300&&['4/4','3/4','6/8'].includes(settings.meter)&&typeof settings.useSourceTiming==='boolean'&&
    Number.isInteger(settings.splitPitch)&&settings.splitPitch>=21&&settings.splitPitch<=108&&Number.isInteger(settings.tonicMidi)&&settings.tonicMidi>=48&&settings.tonicMidi<=71&&
    GAME_PRESETS.some(p=>p.id===settings.gamePresetId)&&typeof settings.octaveFit==='boolean'&&typeof settings.keyFit==='boolean','请检查速度、主音、分谱音高和游戏预设。');
  const doc=parseNoteDocument(input);
  // parseNoteDocument already checks the limits of a source score. Engraving has
  // its own, smaller budgets which apply to the arranged result only.
  assert(doc.notes.length>0 && doc.durationSec>0,'当前工程没有可生成的音符。');
  assert(typeof rawRevisionId==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(rawRevisionId),'缺少固定来源标识。');
  const sourceDocumentId=doc.id,assumptions:string[]=[],warnings:string[]=[],excludedNoteIds:string[]=[];
  let transposeSemitones=0;
  // The derivative is separate from the source and from the verified arrangement workflow.
  doc.id=crypto.randomUUID();doc.stage='corrected';delete doc.score;
  doc.sourceRawRevisionId??=rawRevisionId;
  if(!settings.useSourceTiming||!doc.tempoMap.length){doc.tempoMap=[{timeSec:0,beat:0,bpm:settings.bpm}];assumptions.push(`排版速度按设置 ${settings.bpm} BPM；不是自动测量。`);}
  if(!settings.useSourceTiming||!doc.timeSignatures.length){const [numerator,denominator]=settings.meter.split('/').map(Number);doc.timeSignatures=[{beat:0,numerator,denominator}];assumptions.push(`排版拍号按设置 ${settings.meter}；不是自动识别。`);}
  const mappings:CategoryMapping[]=doc.notes.map(n=>({noteId:n.id,sourcePitch:n.pitch,pitch:n.pitch,startSec:n.startSec,durationSec:n.durationSec,key:null,stringPosition:null,pressSemitones:null,status:'kept'}));
  const rowById=new Map(mappings.map(m=>[m.noteId,m]));
  if(settings.melodyFocus && category!=='notes'){
    if(analysis?.continuations?.size){
      const joined=joinMelodyContinuations(doc.notes,analysis.continuations);
      let continued=0;
      for(const note of joined){
        rowById.get(note.id)!.durationSec=note.durationSec;
        for(const id of note.sourceNoteIds){
          if(id===note.id || !analysis.continuations.has(id))continue;
          const row=rowById.get(id);
          if(row){row.status='continued';row.sharedWith=note.id;continued++;}
        }
      }
      doc.notes=joined;
      if(continued)assumptions.push(`原录音中 ${continued} 处同音片段持续发声，已在谱内接回前一个音，保留完整时值。`);
    }
    const keptIds=selectMelodyFocusIds(doc.notes,category,settings.splitPitch,analysis?.evidence);
    for(const id of analysis?.edited??[])keptIds.add(id);
    const beforeCount=doc.notes.length;
    for(const n of doc.notes){
      if(!keptIds.has(n.id)){
        const row=rowById.get(n.id)!;
        row.status='filtered';
      }
    }
    doc.notes=doc.notes.filter(n=>keptIds.has(n.id));
    const filtered=beforeCount-doc.notes.length;
    if(filtered>0){
      assumptions.push(`主旋律聚焦选出 ${doc.notes.length} 个音符，另有 ${filtered} 个音符仅保留在来源工程与逐音对照表中。`);
    }
  }
  let notationOptions:MusicXmlOptions={title,clefs:Object.fromEntries(doc.voices.map(v=>[v.id,{sign:'G',line:2}]))};
  if(category==='piano'){
    const pedalStreams=doc.voices.map(v=>doc.pedal.filter(p=>p.voiceId===v.id).map(p=>({timeSec:p.timeSec,value:p.value,controller:p.controller??64}))).filter(events=>events.length);
    if(new Set(pedalStreams.map(events=>JSON.stringify(events))).size>1)throw Error('来源有不同的声部踏板流，请先在编辑中核对，不能自动合并到钢琴双谱表。');
    const right='category-right',left='category-left';
    doc.voices=[{id:right,name:'高音声部',channel:0,program:0},{id:left,name:'低音声部',channel:1,program:0}];
    for(const n of doc.notes)n.voiceId=n.pitch>=settings.splitPitch?right:left;
    doc.pedal=(pedalStreams[0]??[]).flatMap(p=>[{...p,id:crypto.randomUUID(),voiceId:right},{...p,id:crypto.randomUUID(),voiceId:left}]);
    notationOptions={title,clefs:{[right]:{sign:'G',line:2},[left]:{sign:'F',line:4}},pianoGrandStaff:{rightVoiceId:right,leftVoiceId:left}};
    assumptions.push(`按 MIDI ${settings.splitPitch} 把选定的音符分配到高低音双谱表。`);
    if(pedalStreams.length)assumptions.push('来源中相同的踏板流统一应用于双谱表；模拟音色暂不模拟踏板共振。');
    warnings.push('自动分谱仍需核对左右手、跨度与节奏。');
  }else if(category==='game'){
    const preset=GAME_PRESETS.find(p=>p.id===settings.gamePresetId)!;
    const fit=(pitch:number)=>preset.profile.keys.find(k=>k.pitch===pitch)??(settings.octaveFit?[...preset.profile.keys].filter(k=>(k.pitch-pitch)%12===0)
      .sort((a,b)=>Math.abs(a.pitch-pitch)-Math.abs(b.pitch-pitch)||a.pitch-b.pitch)[0]:undefined);
    // Game keys are C-major naturals only. A piece in a sharp or flat key is moved as a whole to the
    // shift that puts the most notes on keys; ties keep the smaller move, downward first.
    if(settings.keyFit){
      let best=-1;
      for(const delta of [0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6]){
        const hits=doc.notes.filter(n=>n.pitchCents===0&&fit(n.pitch+delta)).length;
        if(hits>best){best=hits;transposeSemitones=delta;}
      }
    }
    let unmappedByKey=0;
    for(let i=0;i<doc.notes.length;i++){
      const n=doc.notes[i],row=rowById.get(n.id)!;
      const key=n.pitchCents===0?fit(n.pitch+transposeSemitones):undefined;
      if(!key){row.status='unmapped';excludedNoteIds.push(n.id);unmappedByKey++;continue;}
      row.key=key.label;row.pitch=key.pitch;row.status=key.pitch===n.pitch?'kept':'octave';
      row.durationSec=Math.min(preset.profile.manual.triggerDurationSec,doc.durationSec-n.startSec);
      n.pitch=key.pitch;n.durationSec=row.durationSec;n.voiceId='category-game';
    }
    const excludedSet=new Set(excludedNoteIds);
    doc.notes=doc.notes.filter(n=>!excludedSet.has(n.id));doc.pedal=[];
    const triggers=reconcileGameTriggers(doc,rowById);
    if(triggers.shared)assumptions.push(`${triggers.shared} 个来源音与其他音在 MIDI 的时间精度内落在同一键上，合用一次触键，逐音对照保留来源。`);
    if(triggers.shortened)assumptions.push(`${triggers.shortened} 次快速同键连按在下次起音前松键，保留每次可区分的起音。`);
    doc.voices=[{id:'category-game',name:preset.profile.instrument,channel:0,program:10}];
    notationOptions={title,clefs:{'category-game':{sign:'G',line:2}}};
    assumptions.push(`采用 ${preset.title}；${settings.octaveFit?'允许同音级就近折八度':'保持原八度'}，按键触发 ${preset.profile.manual.triggerDurationSec} 秒。`);
    if(transposeSemitones)assumptions.push(`键位只有C大调白键，全曲整体${transposeSemitones<0?'降':'升'} ${Math.abs(transposeSemitones)} 个半音后再配键；原曲音高保留在原工程。`);
    warnings.push('预设未在实际游戏中验证。模拟音色不是游戏原音色。');
    if(unmappedByKey)warnings.push(`${unmappedByKey} 个音没有键位${settings.keyFit?'（已尝试整体移调）':''}，在按键谱标 ?，不进入模拟演奏和 MIDI；原曲保留。`);
    const played=mappings.filter(m=>m.key && m.status!=='shared').sort((a,b)=>a.startSec-b.startSec);
    const lastKey=new Map<string,number>();let dense=0;
    for(let i=0;i<played.length;i++){const e=played[i],last=lastKey.get(e.key!);if(last!==undefined&&e.startSec-last<preset.profile.manual.minRepeatGapSec)dense++;lastKey.set(e.key!,e.startSec+e.durationSec);
      if(i&&e.startSec>played[i-1].startSec&&e.startSec-played[i-1].startSec<preset.profile.manual.minTriggerIntervalSec)dense++;}
    if(dense)warnings.push(`${dense} 处连按间隔较短，可对照触键时间核对可演奏性。`);
    const bounds=played.flatMap(e=>[{t:e.startSec,d:1},{t:e.startSec+e.durationSec,d:-1}]).sort((a,b)=>a.t-b.t||a.d-b.d);let active=0,peak=0;
    for(const b of bounds){active+=b.d;peak=Math.max(peak,active);}if(peak>preset.profile.manual.maxSimultaneousKeys)warnings.push(`最多 ${peak} 键同时触发，超过预设练习限制 ${preset.profile.manual.maxSimultaneousKeys} 键。`);
  }else if(category==='guzheng'){
    // A fixed 21-string pentatonic tuning, explicitly exposed as an editable assumption.
    const low=settings.tonicMidi-24,steps=[0,2,4,7,9],strings=Array.from({length:21},(_,i)=>low+12*Math.floor(i/5)+steps[i%5]).reverse();
    let outOfStrings=0;
    doc.notes.forEach(n=>{n.voiceId='category-guzheng';const row=rowById.get(n.id)!,index=n.pitchCents===0?strings.findIndex(p=>p===n.pitch):-1;
      const press=index>=0?index:n.pitchCents===0?strings.findIndex(p=>n.pitch>p&&n.pitch-p<=2):-1;
      if(press<0){row.status='unmapped';outOfStrings++;return;}row.stringPosition=press+1;row.pressSemitones=n.pitch-strings[press];row.status=row.pressSemitones?'press':'open';});
    doc.voices=[{id:'category-guzheng',name:'古筝简谱',channel:0,program:107}];doc.pedal=[];
    notationOptions={title,clefs:{'category-guzheng':{sign:'G',line:2}}};
    assumptions.push(`按设置主音 MIDI ${settings.tonicMidi} 的21弦五声音阶弦表生成；${settings.melodyFocus?'已聚焦主旋律声部':'所有音符合为简谱声部'}。`);
    warnings.push('此为简谱与逐音配弦草稿，未验证真实定弦、双手指法、按弦时序或演奏可行性。');
    if(outOfStrings)warnings.push(`${outOfStrings} 个音超出当前空弦/按升两半音规则；简谱保留这些音，配弦表标未匹配。`);
  }
  if(category==='game'||category==='guzheng')assumptions.push('此类乐器不使用来源中的钢琴踏板；原始事件保留在原工程。');
  assert(!doc.notes.some(n=>n.pitchCents!==0),'当前谱面与 MIDI 暂不支持微分音；请先在编辑中确认音高。');
  return {format:'astrune-category-score/1',category,title,sourceDocumentId,sourceRevisionId:rawRevisionId,settings:structuredClone(settings),assumptions,warnings,document:doc,mappings,excludedNoteIds,notationOptions,sourceNoteCount:mappings.length,transposeSemitones};
}
