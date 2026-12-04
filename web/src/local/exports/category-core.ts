import {parseNoteDocument, quantizeForScore} from '../../../../src/score/notes';
import {GAME_PRESETS} from '../../../../src/score/game-presets';
import type {NoteDocument} from '../../../../src/score/types';
import type {MusicXmlOptions} from '../../../../src/score/musicxml';

export type ScoreCategory='notes'|'piano'|'guzheng'|'game';
export interface CategorySettings {bpm:number;meter:'4/4'|'3/4'|'6/8';useSourceTiming:boolean;splitPitch:number;tonicMidi:number;gamePresetId:string;octaveFit:boolean;keyFit:boolean}
export interface CategoryMapping {noteId:string;sourcePitch:number;pitch:number;startSec:number;durationSec:number;key:string|null;stringPosition:number|null;pressSemitones:number|null;status:'kept'|'octave'|'unmapped'|'open'|'press'}
export interface CategoryDraft {
  format:'astrune-category-score/1';category:ScoreCategory;title:string;sourceDocumentId:string;sourceRevisionId:string;
  settings:CategorySettings;assumptions:string[];warnings:string[];document:NoteDocument;
  mappings:CategoryMapping[];excludedNoteIds:string[];notationOptions:MusicXmlOptions;sourceNoteCount:number;
  /** Whole-piece shift applied so game keys can play it; 0 for other categories. */
  transposeSemitones:number;
}
const assert=(v:unknown,message:string):void=>{if(!v)throw Error(message);};
export function deriveCategory(input:unknown,category:ScoreCategory,title:string,settings:CategorySettings,rawRevisionId:string):CategoryDraft {
  assert(['notes','piano','guzheng','game'].includes(category),'不支持的乐谱分类。');
  assert(typeof title==='string'&&title.trim().length>0&&title.length<=200,'作品标题需要1—200字。');
  assert(settings&&Object.keys(settings).sort().join(',')==='bpm,gamePresetId,keyFit,meter,octaveFit,splitPitch,tonicMidi,useSourceTiming','乐谱设置无效。');
  assert(Number.isFinite(settings.bpm)&&settings.bpm>=20&&settings.bpm<=300&&['4/4','3/4','6/8'].includes(settings.meter)&&typeof settings.useSourceTiming==='boolean'&&
    Number.isInteger(settings.splitPitch)&&settings.splitPitch>=21&&settings.splitPitch<=108&&Number.isInteger(settings.tonicMidi)&&settings.tonicMidi>=48&&settings.tonicMidi<=71&&
    GAME_PRESETS.some(p=>p.id===settings.gamePresetId)&&typeof settings.octaveFit==='boolean'&&typeof settings.keyFit==='boolean','请检查速度、主音、分谱音高和游戏预设。');
  const doc=parseNoteDocument(input);
  assert(doc.notes.length>0&&doc.notes.length<=5000&&doc.voices.length<=8&&doc.durationSec>0&&doc.durationSec<=300&&doc.pedal.length<=10000,'生成支持5分钟内、1—5000音符、最多8声部。');
  assert(typeof rawRevisionId==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(rawRevisionId),'缺少固定来源标识。');
  const sourceDocumentId=doc.id,assumptions:string[]=[],warnings:string[]=[],excludedNoteIds:string[]=[];
  let transposeSemitones=0;
  // The derivative is separate from the source and from the verified arrangement workflow.
  doc.id=crypto.randomUUID();doc.stage='corrected';delete doc.score;
  doc.sourceRawRevisionId??=rawRevisionId;
  if(!settings.useSourceTiming||!doc.tempoMap.length){doc.tempoMap=[{timeSec:0,beat:0,bpm:settings.bpm}];assumptions.push(`排版速度按设置 ${settings.bpm} BPM；不是自动测量。`);}
  if(!settings.useSourceTiming||!doc.timeSignatures.length){const [numerator,denominator]=settings.meter.split('/').map(Number);doc.timeSignatures=[{beat:0,numerator,denominator}];assumptions.push(`排版拍号按设置 ${settings.meter}；不是自动识别。`);}
  const mappings:CategoryMapping[]=doc.notes.map(n=>({noteId:n.id,sourcePitch:n.pitch,pitch:n.pitch,startSec:n.startSec,durationSec:n.durationSec,key:null,stringPosition:null,pressSemitones:null,status:'kept'}));
  let notationOptions:MusicXmlOptions={title,clefs:Object.fromEntries(doc.voices.map(v=>[v.id,{sign:'G',line:2}]))};
  if(category==='piano'){
    const pedalStreams=doc.voices.map(v=>doc.pedal.filter(p=>p.voiceId===v.id).map(p=>({timeSec:p.timeSec,value:p.value,controller:p.controller??64}))).filter(events=>events.length);
    if(new Set(pedalStreams.map(events=>JSON.stringify(events))).size>1)throw Error('来源有不同的声部踏板流，请先在编辑中核对，不能自动合并到钢琴双谱表。');
    const right='category-right',left='category-left';
    doc.voices=[{id:right,name:'高音声部',channel:0,program:0},{id:left,name:'低音声部',channel:1,program:0}];
    for(const n of doc.notes)n.voiceId=n.pitch>=settings.splitPitch?right:left;
    doc.pedal=(pedalStreams[0]??[]).flatMap(p=>[{...p,id:crypto.randomUUID(),voiceId:right},{...p,id:crypto.randomUUID(),voiceId:left}]);
    notationOptions={title,clefs:{[right]:{sign:'G',line:2},[left]:{sign:'F',line:4}},pianoGrandStaff:{rightVoiceId:right,leftVoiceId:left}};
    assumptions.push(`按 MIDI ${settings.splitPitch} 分为高低音双谱表；保留全部音符，不自动添加伴奏。`);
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
    for(let i=0;i<doc.notes.length;i++){
      const n=doc.notes[i],row=mappings[i];
      const key=n.pitchCents===0?fit(n.pitch+transposeSemitones):undefined;
      if(!key){row.status='unmapped';excludedNoteIds.push(n.id);continue;}
      row.key=key.label;row.pitch=key.pitch;row.status=key.pitch===n.pitch?'kept':'octave';
      row.durationSec=Math.min(preset.profile.manual.triggerDurationSec,doc.durationSec-n.startSec);
      n.pitch=key.pitch;n.durationSec=row.durationSec;n.voiceId='category-game';
    }
    doc.notes=doc.notes.filter(n=>!excludedNoteIds.includes(n.id));doc.pedal=[];
    doc.voices=[{id:'category-game',name:preset.profile.instrument,channel:0,program:10}];
    notationOptions={title,clefs:{'category-game':{sign:'G',line:2}}};
    assumptions.push(`采用 ${preset.title}；${settings.octaveFit?'允许同音级就近折八度':'保持原八度'}，按键触发 ${preset.profile.manual.triggerDurationSec} 秒。`);
    if(transposeSemitones)assumptions.push(`键位只有C大调白键，全曲整体${transposeSemitones<0?'降':'升'} ${Math.abs(transposeSemitones)} 个半音后再配键；原曲音高保留在原工程。`);
    warnings.push('预设未在实际游戏中验证。模拟音色不是游戏原音色。');
    if(excludedNoteIds.length)warnings.push(`${excludedNoteIds.length} 个音没有键位${settings.keyFit?'（已尝试整体移调）':''}，在按键谱标 ?，不进入模拟演奏和 MIDI；原曲保留。`);
    const played=mappings.filter(m=>m.key).sort((a,b)=>a.startSec-b.startSec);
    const lastKey=new Map<string,number>();let dense=0;
    for(let i=0;i<played.length;i++){const e=played[i],last=lastKey.get(e.key!);if(last!==undefined&&e.startSec-last<preset.profile.manual.minRepeatGapSec)dense++;lastKey.set(e.key!,e.startSec+e.durationSec);
      if(i&&e.startSec>played[i-1].startSec&&e.startSec-played[i-1].startSec<preset.profile.manual.minTriggerIntervalSec)dense++;}
    if(dense)warnings.push(`${dense} 处连按间隔需要检查；没有自动删音或挪动节奏。`);
    const bounds=played.flatMap(e=>[{t:e.startSec,d:1},{t:e.startSec+e.durationSec,d:-1}]).sort((a,b)=>a.t-b.t||a.d-b.d);let active=0,peak=0;
    for(const b of bounds){active+=b.d;peak=Math.max(peak,active);}if(peak>preset.profile.manual.maxSimultaneousKeys)warnings.push(`最多 ${peak} 键同时触发，超过预设练习限制 ${preset.profile.manual.maxSimultaneousKeys} 键。`);
  }else if(category==='guzheng'){
    // A fixed 21-string pentatonic tuning, explicitly exposed as an editable assumption.
    const low=settings.tonicMidi-24,steps=[0,2,4,7,9],strings=Array.from({length:21},(_,i)=>low+12*Math.floor(i/5)+steps[i%5]).reverse();
    doc.notes.forEach((n,i)=>{n.voiceId='category-guzheng';const row=mappings[i],index=n.pitchCents===0?strings.findIndex(p=>p===n.pitch):-1;
      const press=index>=0?index:n.pitchCents===0?strings.findIndex(p=>n.pitch>p&&n.pitch-p<=2):-1;
      if(press<0){row.status='unmapped';return;}row.stringPosition=press+1;row.pressSemitones=n.pitch-strings[press];row.status=row.pressSemitones?'press':'open';});
    doc.voices=[{id:'category-guzheng',name:'古筝简谱',channel:0,program:107}];doc.pedal=[];
    notationOptions={title,clefs:{'category-guzheng':{sign:'G',line:2}}};
    assumptions.push(`按设置主音 MIDI ${settings.tonicMidi} 的21弦五声音阶弦表生成；所有音符合为简谱声部，不增删旋律。`);
    warnings.push('此为简谱与逐音配弦草稿，未验证真实定弦、双手指法、按弦时序或演奏可行性。');
    const missing=mappings.filter(m=>m.status==='unmapped').length;if(missing)warnings.push(`${missing} 个音超出当前空弦/按升两半音规则；简谱保留这些音，配弦表标未匹配。`);
  }
  if(category==='game'||category==='guzheng')assumptions.push('此类乐器不使用来源中的钢琴踏板；原始事件保留在原工程。');
  assert(!doc.notes.some(n=>n.pitchCents!==0),'当前谱面与 MIDI 暂不支持微分音；请先在编辑中确认音高。');
  const document=doc.notes.length?quantizeForScore(doc,240).document:parseNoteDocument(doc);
  return {format:'astrune-category-score/1',category,title,sourceDocumentId,sourceRevisionId:rawRevisionId,settings:structuredClone(settings),assumptions,warnings,document,mappings,excludedNoteIds,notationOptions,sourceNoteCount:mappings.length,transposeSemitones};
}
