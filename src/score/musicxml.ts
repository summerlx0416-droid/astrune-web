import { parseNoteDocument, secondsToBeat, NoteDocumentError } from './notes';
import type { NoteDocument, PerformanceNote, NoteVoice, TimeSignaturePoint } from './types';

export interface MusicXmlOptions { title: string; clefs: Record<string,{sign:'G'|'F'|'C';line:number}>; pianoGrandStaff?:{rightVoiceId:string;leftVoiceId:string|null} }
export interface NoteLink { xmlId:string; noteId:string; sourceNoteIds:string[]; localSources?:PerformanceNote['localSources']; sourceVoiceId:string; musicXmlVoice:string; partId:string; staff?:1|2; startTick:number; durationTick:number; silent:boolean; tieStop:boolean; tieStart:boolean }
export interface PedalLink {
  eventId:string; sourceVoiceId:string; controller:64|67; value:number; originalTimeSec:number;
  originalBeatTick:number; startTick:number; tickRounding:number; encodedPercent:string;
  partId:string; staff?:1|2; measureNumber:number; offsetTick:number; graphic:'start'|'stop'|null;
}
interface PartLink {partId:string;voiceId:string;laneCount:number;staffVoices?:{staff:1|2;voiceId:string|null;laneCount:number}[]}
export interface MusicXmlResult { xml:string; manifest:{format:'shengxu-musicxml-subset/1';ppq:960;scoreEndTick:number;measureCount:number;generatedRestFragments:number;forwardGapTicks:number;noteLinks:NoteLink[];pedalLinks?:PedalLink[];parts:PartLink[];pianoGrandStaff?:{format:'shengxu-piano-grand-staff/1';partId:string;rightVoiceId:string;leftVoiceId:string|null};warnings:string[]} }
export class MusicXmlError extends Error {
  constructor(public readonly code:string,public readonly path:string,public readonly noteIds:string[],detail:string){super(`${path}: ${detail}${noteIds.length?' ['+noteIds.join(', ')+']':''}`);this.name='MusicXmlError';}
}
const fail=(code:string,path:string,ids:string[],detail:string):never=>{throw new MusicXmlError(code,path,ids,detail);};
const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
function xmlText(s:string,path:string):string {
  for(const c of s){const cp=c.codePointAt(0)!;if(!(cp===9||cp===10||cp===13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff))fail('INVALID_XML_TEXT',path,[],'XML1.0不能表示控制字符或孤立代理项');}
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;').replaceAll('\r','&#13;');
}
function integralTick(beat:number,path:string):number {const n=beat*960,r=Math.round(n);if(!Number.isSafeInteger(r)||Math.abs(n-r)>1e-7)fail('FRACTIONAL_EVENT_TICK',path,[],'本子集要求拍号/变速位置落在整数PPQ960 tick；未舍入该事件');return r;}
const durations:readonly [number,string][]=[[3840,'whole'],[1920,'half'],[960,'quarter'],[480,'eighth'],[240,'16th'],[120,'32nd'],[60,'64th'],[30,'128th'],[15,'256th']];
function splitDuration(length:number):{ticks:number;type:string}[]{const out:{ticks:number;type:string}[]=[];let left=length;for(const[ticks,type]of durations)while(left>=ticks){out.push({ticks,type});left-=ticks;}if(left)fail('UNSUPPORTED_NOTATED_DURATION','score',[],`不能无损表示${length}ticks；本子集使用15tick的二进制时值，不暗加连音组`);return out;}
interface Timed {note:PerformanceNote;start:number;end:number}
interface Group {start:number;end:number;notes:Timed[]}
interface Bar {number:number;start:number;end:number;fullTicks:number;signature:TimeSignaturePoint;signatureChanged:boolean}
function makeBars(signatures:TimeSignaturePoint[],extent:number,boundaryEvent:boolean):Bar[]{
  const points=signatures.map((s,i)=>({...s,tick:integralTick(s.beat,`timeSignatures[${i}]`)})),bars:Bar[]=[];let at=0,index=0;
  do {let changed=bars.length===0;if(index+1<points.length&&points[index+1].tick===at){index++;changed=true;}
    const sig=points[index],full=sig.numerator*4*960/sig.denominator,next=points[index+1];
    if(next&&next.tick>at&&next.tick<at+full)fail('MID_MEASURE_TIME_SIGNATURE',`timeSignatures[${index+1}]`,[],'本子集仅支持小节边界变拍号；未裁剪原拍号');
    bars.push({number:bars.length+1,start:at,end:Math.min(at+full,extent),fullTicks:full,signature:{beat:sig.beat,numerator:sig.numerator,denominator:sig.denominator},signatureChanged:changed});
    if(bars.length>30000)fail('RESOURCE_LIMIT','timeSignatures',[],'超过30000小节资源上限');at+=full;
  } while(at<extent||boundaryEvent&&at===extent);
  return bars;
}
function assignLanes(notes:Timed[]):Group[][] {
  const groups=new Map<string,Group>();
  for(const n of notes){const key=n.note.velocity===0?'silent:'+n.note.id:`${n.start}:${n.end}`;const group=groups.get(key);if(group)group.notes.push(n);else groups.set(key,{start:n.start,end:n.end,notes:[n]});}
  const sorted=[...groups.values()].sort((a,b)=>a.start-b.start||b.end-a.end||order(a.notes[0].note.id,b.notes[0].note.id));
  const lanes:Group[][]=[];for(const g of sorted){g.notes.sort((a,b)=>a.note.pitch-b.note.pitch||order(a.note.id,b.note.id));let lane=lanes.find(l=>l.at(-1)!.end<=g.start);if(!lane){lane=[];lanes.push(lane);}lane.push(g);}return lanes.length?lanes:[[]];
}
function pitchXml(pitch:number):string {const steps=['C','C','D','D','E','F','F','G','G','A','A','B'],sharp=[1,3,6,8,10].includes(pitch%12);return `<pitch><step>${steps[pitch%12]}</step>${sharp?'<alter>1</alter>':''}<octave>${Math.floor(pitch/12)-1}</octave></pitch>`;}

/** Derived notation only. Always leaves the original seconds, raw lineage and score untouched. */
export function serializeMusicXml(input:unknown,options:MusicXmlOptions):MusicXmlResult {
  let doc:NoteDocument;
  try{doc=parseNoteDocument(input);}catch(e){if(e instanceof NoteDocumentError){const m=/document\.(score\.)?notes\[(\d+)\]/.exec(e.path),v=input as NoteDocument,entry=m?(m[1]?v?.score?.notes[Number(m[2])]?.noteId:v?.notes?.[Number(m[2])]?.id):null;if(e.path==='document.score'&&Array.isArray(v?.tempoMap)&&!v.tempoMap.length)fail('TEMPO_UNCONFIRMED','tempoMap',Array.isArray(v?.notes)?v.notes.map(n=>n.id).filter(id=>typeof id==='string'):[],'请先确认实际速度图，不使用默认BPM');fail(e.code,e.path,typeof entry==='string'?[entry]:[],e.message);}throw e;}
  const allIds=doc.notes.map(n=>n.id);
  if(!doc.tempoMap.length)fail('TEMPO_UNCONFIRMED','tempoMap',allIds,'请先确认实际速度图，不使用默认BPM');
  const score=doc.score??fail('QUANTIZED_SCORE_REQUIRED','score',allIds,'必须先生成独立PPQ960量化谱面；不以演奏秒代替');
  if(!doc.timeSignatures.length)fail('TIME_SIGNATURE_UNCONFIRMED','timeSignatures',allIds,'需要明确拍号，不暗用4/4');
  if(!options||typeof options.title!=='string'||!options.title.trim()||options.title.length>1000)fail('INVALID_OPTIONS','options.title',[],'需要1—1000字符的明确标题');
  if(Object.keys(options).some(k=>!['title','clefs','pianoGrandStaff'].includes(k)))fail('INVALID_OPTIONS','options',[],'未知导出选项，未静默忽略');
  if(!options.clefs||typeof options.clefs!=='object'||Array.isArray(options.clefs))fail('CLEF_REQUIRED','options.clefs',allIds,'每个声部需要明确谱号，不自动猜测左右手或声部');
  for(const id of Object.keys(options.clefs))if(!doc.voices.some(v=>v.id===id))fail('UNKNOWN_CLEF_VOICE','options.clefs.'+id,[],'谱号引用未知声部');
  for(const v of doc.voices){const c=options.clefs[v.id];if(!c||typeof c!=='object'||Object.keys(c).some(k=>!['sign','line'].includes(k))||!['G','F','C'].includes(c.sign)||!Number.isInteger(c.line)||c.line<1||c.line>5)fail('CLEF_REQUIRED','options.clefs.'+v.id,doc.notes.filter(n=>n.voiceId===v.id).map(n=>n.id),'需要G/F/C谱号及1—5线位置');xmlText(v.name,'voices.'+v.id+'.name');}
  const grand=options.pianoGrandStaff;
  if(Object.hasOwn(options,'pianoGrandStaff')){
    if(!grand||typeof grand!=='object'||Array.isArray(grand)||Object.keys(grand).some(k=>!['rightVoiceId','leftVoiceId'].includes(k))||
      !Object.hasOwn(grand,'rightVoiceId')||!Object.hasOwn(grand,'leftVoiceId')||typeof grand.rightVoiceId!=='string'||
      !(grand.leftVoiceId===null||typeof grand.leftVoiceId==='string')||grand.rightVoiceId===grand.leftVoiceId)
      fail('INVALID_PIANO_STAFF','options.pianoGrandStaff',[],'需要不同的明确右手／左手声部，空左手必须显式为null');
    const checked=grand??fail('INVALID_PIANO_STAFF','options.pianoGrandStaff',[],'必须显式指定双谱表声部');
    const ids=[checked.rightVoiceId,...(checked.leftVoiceId===null?[]:[checked.leftVoiceId])];
    if(ids.length!==doc.voices.length||ids.some(id=>!doc.voices.some(v=>v.id===id)))
      fail('INVALID_PIANO_STAFF','options.pianoGrandStaff',allIds,'双谱表必须覆盖全部现有声部，不能暗中丢弃或猜测声部');
  }
  const micro=doc.notes.filter(n=>n.pitchCents!==0);if(micro.length)fail('UNSUPPORTED_MICROTONES','notes.pitchCents',micro.map(n=>n.id),'本子集不把微分音悄悄改成半音');
  const inaudibleRounding=doc.notes.filter(n=>n.velocity>0&&Number((n.velocity*127/90*100).toFixed(9))===0);if(inaudibleRounding.length)fail('UNSUPPORTED_DYNAMICS_PRECISION','notes.velocity',inaudibleRounding.map(n=>n.id),'非零力度低于本子集dynamics小数精度，拒绝静默变成0');
  const low=doc.notes.filter(n=>n.pitch<12);if(low.length)fail('UNSUPPORTED_PITCH_OCTAVE','notes.pitch',low.map(n=>n.id),'MusicXML4 octave范围0—9；MIDI0—11不能输出成非法octave-1');
  const pedalState=new Map<string,{timeSec:number;tick:number;value:number}>();
  const pedals=doc.pedal.map((event,index)=>({event,index})).sort((a,b)=>a.event.timeSec-b.event.timeSec||a.index-b.index).map(({event})=>{
    const controller=event.controller??64,raw=secondsToBeat(doc.tempoMap,event.timeSec)*960,tick=Math.round(raw),key=`${event.voiceId}:${controller}`,previous=pedalState.get(key);
    if(previous&&previous.timeSec===event.timeSec&&previous.value!==event.value)fail('AMBIGUOUS_PEDAL','pedal',[],`同声部同一CC控制器同秒有冲突原值：${event.id}`);
    if(previous&&previous.timeSec!==event.timeSec&&previous.tick===tick&&previous.value!==event.value)fail('PEDAL_TICK_COLLISION','pedal',[],`不同踏板原值折叠到同一谱面tick，未静默覆盖：${event.id}`);
    const down=event.value>=64,wasDown=(previous?.value??0)>=64,graphic=down===wasDown?null:down?'start' as const:'stop' as const;
    pedalState.set(key,{timeSec:event.timeSec,tick,value:event.value});
    return{event,controller,raw,tick,graphic,percent:String(Number((event.value/127*100).toFixed(9)))};
  });
  // A piano has one physical pedal stream per controller. Independent source
  // streams cannot silently become alternating global pedal commands in one part.
  if(grand&&grand.leftVoiceId!==null)for(const controller of [64,67]){
    const streams=[grand.rightVoiceId,grand.leftVoiceId].map(id=>pedals.filter(p=>p.event.voiceId===id&&p.controller===controller));
    const canonical=(stream:typeof pedals)=>JSON.stringify(stream.map(p=>[p.event.timeSec,p.event.value]).filter((p,i,a)=>!i||p[0]!==a[i-1][0]||p[1]!==a[i-1][1]));
    if(streams.every(s=>s.length)&&canonical(streams[0])!==canonical(streams[1]))
      fail('PIANO_PEDAL_CONFLICT','pedal',[],`双手CC${controller}踏板流不同，请明确统一踏板，未覆盖原值`);
  }
  const qmap=new Map(score.notes.map(q=>[q.noteId,q])),timed:Timed[]=doc.notes.map(note=>{const q=qmap.get(note.id)!;return{note,start:q.startTick,end:q.startTick+q.durationTick};});
  const offGrid=timed.filter(n=>n.start%15||n.end%15);if(offGrid.length)fail('UNSUPPORTED_TICK_GRID','score.notes',offGrid.map(n=>n.note.id),'实际起止必须是15tick整数倍；任意连音组时值另行实现，不自动再量化');
  const byPitch=new Map<string,Timed[]>();for(const n of timed.filter(n=>n.note.velocity>0)){const key=n.note.voiceId+':'+n.note.pitch;const list=byPitch.get(key)??[];list.push(n);byPitch.set(key,list);}
  for(const list of byPitch.values()){list.sort((a,b)=>a.start-b.start||a.end-b.end);for(let i=1;i<list.length;i++)if(list[i].start<list[i-1].end)fail('UNSUPPORTED_UNISON_OVERLAP','score.notes',[list[i-1].note.id,list[i].note.id],'同声部同音高重叠需要明确合声语义，未合并音符ID');}
  const tempos=doc.tempoMap.map((p,i)=>({...p,tick:integralTick(p.beat,`tempoMap[${i}]`)})),meterTicks=doc.timeSignatures.map((p,i)=>integralTick(p.beat,`timeSignatures[${i}]`));
  let extent=0;for(const n of timed)extent=Math.max(extent,n.end);for(const p of tempos)extent=Math.max(extent,p.tick);for(const t of meterTicks)extent=Math.max(extent,t);for(const p of pedals)extent=Math.max(extent,p.tick);
  const boundaryEvent=extent>0&&(tempos.some(t=>t.tick===extent)||meterTicks.includes(extent)||pedals.some(p=>p.tick===extent));const bars=makeBars(doc.timeSignatures,extent,boundaryEvent),links:NoteLink[]=[],pedalLinks:PedalLink[]=[],parts:PartLink[]=[],counts=new Map<string,number>();let generatedRests=0,totalFragments=0,forwardGapTicks=0;
  function fragment(note:PerformanceNote|null,start:number,length:number,type:string,voice:NoteVoice|null,lane:number,partId:string,chord:boolean,staff?:1|2):string {
    if(++totalFragments>250000)fail('RESOURCE_LIMIT','score.notes',allIds,'超过250000谱面片段资源上限');
    let id:string,silent=true,stop=false,begin=false;
    if(note){const q=qmap.get(note.id)!,ordinal=counts.get(note.id)??0;counts.set(note.id,ordinal+1);id=`N-${note.id}-S-${ordinal}`;silent=note.velocity===0;stop=!silent&&start>q.startTick;begin=!silent&&start+length<q.startTick+q.durationTick;links.push({xmlId:id,noteId:note.id,sourceNoteIds:[...note.sourceNoteIds],...(Object.hasOwn(note,'localSources')?{localSources:structuredClone(note.localSources)}:{}),sourceVoiceId:voice!.id,musicXmlVoice:String(lane+1),partId,...(staff?{staff}:{}),startTick:start,durationTick:length,silent,tieStop:stop,tieStart:begin});}
    else{id=`R-${voice?.id??'empty-piano-left'}-${generatedRests++}`;}
    const dynamics=note&&!silent?` dynamics="${(note.velocity*127/90*100).toFixed(9)}"`:'';
    const ties=(stop?'<tie type="stop"/>':'')+(begin?'<tie type="start"/>':'');const tied=(stop?'<tied type="stop"/>':'')+(begin?'<tied type="start"/>':'');
    // MusicXML permits text voices, but the selected Verovio importer reads an integer.
    // Numeric part-local lanes preserve source voice IDs separately in metadata.
    return `<note id="${id}"${dynamics}>${chord?'<chord/>':''}${silent?'<rest/>':pitchXml(note!.pitch)}<duration>${length}</duration>${ties}${staff&&note&&!silent?`<instrument id="I-${voice!.id}"/>`:''}<voice>${lane+1}</voice><type>${type}</type>${staff?`<staff>${staff}</staff>`:''}${tied?'<notations>'+tied+'</notations>':''}</note>`;
  }
  type StaffPlan={voice:NoteVoice|null;staff?:1|2;lanes:Group[][];base:number;clef:{sign:'G'|'F'|'C';line:number}};
  const plans:{partId:string;staves:StaffPlan[]}[]=grand?[{partId:'P-piano-'+grand.rightVoiceId,staves:[grand.rightVoiceId,grand.leftVoiceId].map((id,index)=>({voice:id===null?null:doc.voices.find(v=>v.id===id)!,staff:(index+1) as 1|2,lanes:assignLanes(timed.filter(t=>t.note.voiceId===id)),base:0,clef:id===null?{sign:'F' as const,line:4}:options.clefs[id]}))}]:doc.voices.map(voice=>({partId:'P-'+voice.id,staves:[{voice,lanes:assignLanes(timed.filter(t=>t.note.voiceId===voice.id)),base:0,clef:options.clefs[voice.id]}]}));
  for(const plan of plans){let count=0;for(const staff of plan.staves){staff.base=count;count+=staff.lanes.length;}parts.push({partId:plan.partId,voiceId:plan.staves[0].voice!.id,laneCount:count,...(grand?{staffVoices:plan.staves.map(s=>({staff:s.staff!,voiceId:s.voice?.id??null,laneCount:s.lanes.length}))}:{})});}
  const partXml=plans.map(({partId,staves},partIndex)=>{
    const measures=bars.map(bar=>{
      const len=bar.end-bar.start,attributes=bar.number===1||bar.signatureChanged?`<attributes>${bar.number===1?'<divisions>960</divisions>':''}<time><beats>${bar.signature.numerator}</beats><beat-type>${bar.signature.denominator}</beat-type></time>${bar.number===1?(grand?'<staves>2</staves><part-symbol top-staff="1" bottom-staff="2">brace</part-symbol>':'')+staves.map(s=>`<clef${s.staff?` number="${s.staff}"`:''}><sign>${s.clef.sign}</sign><line>${s.clef.line}</line></clef>`).join(''):''}</attributes>`:'';
      const direction=partIndex===0?tempos.filter(p=>p.tick>=bar.start&&(p.tick<bar.end||p.tick===bar.end&&(len<bar.fullTicks||len===0))).map(p=>`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${p.bpm}</per-minute></metronome></direction-type><offset sound="yes">${p.tick-bar.start}</offset><sound tempo="${p.bpm}"/></direction>`).join(''):'';
      // Standalone sounds are relative to the measure's initial cursor. Emit
      // before note lanes, so backups/chords cannot shift pedal event timing.
      const inBar=pedals.filter(p=>staves.some(s=>s.voice?.id===p.event.voiceId)&&p.tick>=bar.start&&(p.tick<bar.end||p.tick===bar.end&&(len<bar.fullTicks||len===0))),emittedPedals=new Set<string>();
      const pedalXml=inBar.map(p=>{
        const offset=p.tick-bar.start;
        pedalLinks.push({eventId:p.event.id,sourceVoiceId:p.event.voiceId,controller:p.controller,value:p.event.value,originalTimeSec:p.event.timeSec,originalBeatTick:p.raw,startTick:p.tick,tickRounding:p.tick-p.raw,encodedPercent:p.percent,partId,...(grand?{staff:2 as const}:{}),measureNumber:bar.number,offsetTick:offset,graphic:p.graphic});
        if(grand){const key=`${p.controller}:${p.event.timeSec}:${p.event.value}`;if(emittedPedals.has(key))return '';emittedPedals.add(key);}
        const visual=p.graphic?`<direction placement="below"><direction-type>${p.controller===64?`<pedal type="${p.graphic}" line="yes"/>`:`<words>${p.graphic==='start'?'una corda':'tre corde'}</words>`}</direction-type><offset sound="no">${offset}</offset>${grand?'<staff>2</staff>':''}</direction>`:'';
        return visual+`<sound ${p.controller===64?'damper-pedal':'soft-pedal'}="${p.percent}"><offset>${offset}</offset></sound>`;
      }).join('');
      const voices=staves.map(({voice,lanes,base,staff})=>lanes.map((groups,localLane)=>{const lane=base+localLane;let cursor=bar.start;const output:string[]=[];const rest=(until:number)=>{const gap=until-cursor,notated=gap-gap%15;for(const item of splitDuration(notated)){output.push(fragment(null,cursor,item.ticks,item.type,voice,lane,partId,false,staff));cursor+=item.ticks;}const remainder=until-cursor;if(remainder){output.push(`<forward><duration>${remainder}</duration><voice>${lane+1}</voice>${staff?`<staff>${staff}</staff>`:''}</forward>`);forwardGapTicks+=remainder;cursor=until;}};
        for(const g of groups){if(g.end<=bar.start||g.start>=bar.end)continue;const start=Math.max(g.start,bar.start),end=Math.min(g.end,bar.end);rest(start);let at=start;for(const item of splitDuration(end-start)){for(const[noteIndex,n]of g.notes.entries())output.push(fragment(n.note,at,item.ticks,item.type,voice,lane,partId,noteIndex>0,staff));at+=item.ticks;}cursor=end;}
        rest(bar.end);return(lane&&len>0?`<backup><duration>${len}</duration></backup>`:'')+output.join('');}).join('')).join('');
      return `<measure number="${bar.number}"${len<bar.fullTicks?' implicit="yes"':''}>${attributes}${direction}${pedalXml}${voices}</measure>`;
    }).join('');return `<part id="${partId}">${measures}</part>`;
  }).join('');
  // Standard metadata retains exact source/performance values; XML timing stays derived score ticks.
  const retained=xmlText(JSON.stringify(doc),'retainedNoteDocument'),mapping=xmlText(JSON.stringify(links),'noteLinks');
  const instrument=(v:NoteVoice)=>`<score-instrument id="I-${v.id}"><instrument-name>${xmlText(v.name,'voice.name')}</instrument-name></score-instrument>`;
  const midi=(v:NoteVoice)=>`<midi-instrument id="I-${v.id}"><midi-channel>${v.channel+1}</midi-channel><midi-program>${v.program+1}</midi-program></midi-instrument>`;
  const partList=plans.map(p=>{const voices=p.staves.flatMap(s=>s.voice?[s.voice]:[]);return `<score-part id="${p.partId}"><part-name>${grand?'Piano':xmlText(voices[0].name,'voice.name')}</part-name>${voices.map(instrument).join('')}${voices.map(midi).join('')}</score-part>`;}).join('');
  const pianoLayout=grand?{format:'shengxu-piano-grand-staff/1' as const,partId:plans[0].partId,rightVoiceId:grand.rightVoiceId,leftVoiceId:grand.leftVoiceId}:undefined;
  const xml=`<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>${xmlText(options.title,'options.title')}</work-title></work><identification><encoding><software>ShengXu MusicXML subset1</software></encoding><miscellaneous><miscellaneous-field name="shengxu-note-document">${retained}</miscellaneous-field><miscellaneous-field name="shengxu-note-links">${mapping}</miscellaneous-field>${pianoLayout?`<miscellaneous-field name="shengxu-piano-grand-staff">${xmlText(JSON.stringify(pianoLayout),'pianoGrandStaff')}</miscellaneous-field>`:''}</miscellaneous></identification><part-list>${partList}</part-list>${partXml}</score-partwise>\n`;
  return{xml,manifest:{format:'shengxu-musicxml-subset/1',ppq:960,scoreEndTick:extent,measureCount:bars.length,generatedRestFragments:generatedRests,forwardGapTicks,noteLinks:links,...(doc.pedal.length?{pedalLinks}:{}),parts,...(pianoLayout?{pianoGrandStaff:pianoLayout}:{}),warnings:['Derived quantized notation; original performance seconds and source document retained separately and in standard miscellaneous metadata.',grand?'Chromatic spelling uses sharps; explicit source voices form one piano part with two staves. No inferred key, articulations, human playability or engraving quality claim.':'Chromatic spelling uses sharps; no inferred key, piano hand assignment, articulations or engraving quality claim.',...(doc.pedal.length?['CC64/CC67 event times use nearest PPQ960 tick; controller values scale to 0..100 percent with 9 decimal places. Exact source values and times remain in the document and pedalLinks. Visible markings show >=64 state transitions; score rendering/playback requires engine verification.']:[])]}};
}
