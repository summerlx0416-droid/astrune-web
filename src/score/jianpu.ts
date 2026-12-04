import {NoteDocumentError, parseNoteDocument} from './notes';
import type {NoteDocument, PerformanceNote, TimeSignaturePoint} from './types';
import type {JianpuOptions, JianpuPage, JianpuPitch, JianpuScore, JianpuToken} from './guzheng-types';

/** A derived, deliberately bounded engraving. No quantization or persistence occurs here. */
export class JianpuError extends Error {
  constructor(public readonly code:string, public readonly path:string, public readonly noteIds:string[], detail:string) {
    super(`${path}: ${detail}${noteIds.length ? ' [' + noteIds.join(', ') + ']' : ''}`); this.name='JianpuError';
  }
}
const fail=(code:string,path:string,ids:string[],detail:string):never=>{throw new JianpuError(code,path,ids,detail);};
const PPQ=960, GRID=240, WIDTH=2480, HEIGHT=3508, MARGIN=120, CONTENT=WIDTH-2*MARGIN;
const MAX_BARS=512, MAX_PAGES=64, MAX_TOKENS=20000, MAX_GLYPHS=24000, MAX_LANES=8, MAX_SVG_BYTES=8*1024*1024;
const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
function record(value:unknown,path:string):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value))fail('INVALID_OPTIONS',path,[],'需要明确对象');
  return value as Record<string,unknown>;
}
function validText(value:string,path:string):void {
  for(const char of value){const cp=char.codePointAt(0)!;
    if(!(cp===9||cp===10||cp===13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff))
      fail('INVALID_XML_TEXT',path,[],'XML不能表示控制字符或孤立代理项');
  }
}
const esc=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;').replaceAll('\r','&#13;');
export function parseJianpuOptions(value:unknown):JianpuOptions {
  const x=record(value,'options'), keys=['title','tonicMidi','voiceIds','barsPerLine'];
  if(Object.keys(x).length!==keys.length||keys.some(key=>!Object.hasOwn(x,key)))fail('INVALID_OPTIONS','options',[],'需要title、tonicMidi、voiceIds、barsPerLine且不接受未知字段');
  if(typeof x.title!=='string'||!x.title.trim()||x.title.length>200)fail('INVALID_OPTIONS','options.title',[],'标题需要1—200字符');
  validText(x.title as string,'options.title');
  if(typeof x.tonicMidi!=='number'||!Number.isInteger(x.tonicMidi)||x.tonicMidi<0||x.tonicMidi>127)fail('INVALID_OPTIONS','options.tonicMidi',[],'需要明确0—127整数主音，包含八度');
  if(!Array.isArray(x.voiceIds)||x.voiceIds.length<1||x.voiceIds.length>4||x.voiceIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9-]{1,100}$/.test(id))||new Set(x.voiceIds).size!==x.voiceIds.length)
    fail('INVALID_OPTIONS','options.voiceIds',[],'明确选择1—4个不同声部');
  if(x.barsPerLine!==2&&x.barsPerLine!==4)fail('INVALID_OPTIONS','options.barsPerLine',[],'每行仅支持2或4小节');
  return structuredClone(x) as unknown as JianpuOptions;
}

interface Bar {index:number;start:number;end:number;beatTicks:number;signature:TimeSignaturePoint}
interface Timed {note:PerformanceNote;start:number;end:number;pitch:JianpuPitch;lane:number}
interface Lane {above:number;below:number;height:number}
interface VoicePlan {id:string;name:string;notes:Timed[];lanes:Lane[];tokens:JianpuToken[]}
interface BarLayout {bar:Bar;ticks:number[];cells:number[];width:number;x:number}
interface System {index:number;bars:BarLayout[];voices:{voice:VoicePlan;tokens:JianpuToken[]}[];tempoLines:string[];height:number}
interface Anchor {page:number;system:number;x:number;y:number;tieY:number;token:JianpuToken;pitch:JianpuPitch}
interface PageDraft {index:number;parts:string[];noteIds:Set<string>;start:number;end:number;y:number}
function meterTick(beat:number,path:string):number {
  const tick=beat*PPQ;
  if(!Number.isSafeInteger(tick)||tick%GRID!==0)fail('UNSUPPORTED_METER_GRID',path,[],'拍号位置必须精确落在240tick网格，未舍入');
  return tick;
}
function makeBars(doc:NoteDocument,extent:number):Bar[] {
  const points=doc.timeSignatures.map((signature,index)=>({signature,tick:meterTick(signature.beat,`timeSignatures[${index}].beat`)}));
  for(const {signature} of points)if(3840/signature.denominator<GRID)fail('UNSUPPORTED_METER','timeSignatures',[],'本简谱支持1、2、4、8、16分母，不支持32分母');
  // Validate the entire confirmed map, even if its last event follows the notes.
  for(let i=1;i<points.length;i++){
    const previous=points[i-1],length=previous.signature.numerator*3840/previous.signature.denominator;
    if((points[i].tick-previous.tick)%length!==0)fail('MID_BAR_METER_CHANGE',`timeSignatures[${i}]`,[],'拍号变更必须位于前一拍号的小节边界');
  }
  const bars:Bar[]=[];let at=0,index=0;
  do {
    if(index+1<points.length&&points[index+1].tick===at)index++;
    const signature=points[index].signature,beatTicks=3840/signature.denominator,end=at+signature.numerator*beatTicks;
    bars.push({index:bars.length+1,start:at,end,beatTicks,signature});at=end;
    if(bars.length>MAX_BARS)fail('RESOURCE_LIMIT','score',[],`超过${MAX_BARS}小节上限，未截断`);
  }while(at<extent);
  return bars;
}
function numberedPitch(note:PerformanceNote,tonic:number):JianpuPitch {
  const sounding=note.pitch+note.pitchCents/100;
  if(!Number.isInteger(sounding))fail('UNSUPPORTED_MICROTONES','notes.pitchCents',[note.id],'实际音高不是整半音，未舍入微分音');
  if(sounding<0||sounding>127)fail('UNSUPPORTED_PITCH','notes.pitchCents',[note.id],'实际音高超出MIDI0—127');
  const difference=sounding-tonic,pc=((difference%12)+12)%12;
  const degrees:readonly [JianpuPitch['degree'],JianpuPitch['accidental']][]=[[1,0],[1,1],[2,0],[2,1],[3,0],[4,0],[4,1],[5,0],[5,1],[6,0],[6,1],[7,0]];
  return {noteId:note.id,degree:degrees[pc][0],accidental:degrees[pc][1],octave:Math.floor(difference/12),tieFromPrevious:false,tieToNext:false};
}
function assignLanes(notes:Timed[],voiceId:string):Lane[] {
  const lanes:Lane[]=[],ends:number[]=[];
  // Stable lanes preserve each note's identity through unequal chord durations.
  notes.sort((a,b)=>a.start-b.start||b.note.pitch-a.note.pitch||order(a.note.id,b.note.id));
  for(const item of notes){let lane=ends.findIndex(end=>end<=item.start);
    if(lane<0){lane=ends.length;ends.push(0);lanes.push({above:0,below:0,height:0});}
    if(lane>=MAX_LANES)fail('DENSE_LAYOUT','voices.'+voiceId,notes.filter(n=>n.start<=item.start&&n.end>item.start).map(n=>n.note.id),'同声部超过8层叠置音，未合并或丢弃');
    item.lane=lane;ends[lane]=item.end;lanes[lane].above=Math.max(lanes[lane].above,item.pitch.octave);lanes[lane].below=Math.max(lanes[lane].below,-item.pitch.octave);
  }
  if(!lanes.length)lanes.push({above:0,below:0,height:0});
  for(const lane of lanes)lane.height=112+12*(lane.above+lane.below);
  return lanes;
}
function makeTokens(voice:VoicePlan,bars:Bar[],budget:{tokens:number;glyphs:number}):JianpuToken[] {
  const starts=new Map<number,Timed[]>(),ends=new Map<number,Timed[]>();
  for(const note of voice.notes){starts.set(note.start,[...(starts.get(note.start)??[]),note]);ends.set(note.end,[...(ends.get(note.end)??[]),note]);}
  const boundaries=new Set<number>([0,bars.at(-1)!.end]);
  for(const note of voice.notes){boundaries.add(note.start);boundaries.add(note.end);}
  for(const bar of bars)for(let at=bar.start;at<=bar.end;at+=bar.beatTicks)boundaries.add(at);
  const times=[...boundaries].sort((a,b)=>a-b),active=new Map<string,Timed>(),tokens:JianpuToken[]=[];
  for(let i=0;i<times.length-1;i++){
    const start=times[i],end=times[i+1];for(const note of ends.get(start)??[])active.delete(note.note.id);for(const note of starts.get(start)??[])active.set(note.note.id,note);
    // Quarter or smaller fragments also represent large-denominator beat units
    // without relying on ambiguous dash spacing. 720 ticks is a dotted eighth.
    let at=start;
    while(at<end){const remaining=end-at,duration=remaining>=960?960:remaining>=720?720:remaining>=480?480:240;
      if(duration>remaining)fail('UNSUPPORTED_TICK_GRID','score',[],'无法无损分割谱面时值');
      const pitches=[...active.values()].sort((a,b)=>a.lane-b.lane).map(note=>({...note.pitch,tieFromPrevious:at>note.start,tieToNext:at+duration<note.end}));
      const token:JianpuToken={kind:pitches.length?'note':'rest',voiceId:voice.id,startTick:at,durationTick:duration,pitches,
        tieFromPrevious:pitches.some(p=>p.tieFromPrevious),tieToNext:pitches.some(p=>p.tieToNext)};
      if(++budget.tokens>MAX_TOKENS||(budget.glyphs+=Math.max(1,pitches.length))>MAX_GLYPHS)fail('RESOURCE_LIMIT','score',[],`超过${MAX_TOKENS}标记或${MAX_GLYPHS}音符图形上限，未截断`);
      tokens.push(token);at+=duration;
    }
  }
  return tokens;
}

// Bounded width is explicit in SVG, so fallback font metrics cannot overflow a
// long title/name. Lines wrap before fitting; font sizes never shrink to fit.
function charUnits(char:string):number {if(/[ilI.,'!:;| ]/.test(char))return .32;if(/[MW@%]/.test(char))return .9;if(/^[\x21-\x7e]$/.test(char))return .62;return char.codePointAt(0)!>0xffff?1.2:1;}
function wrap(value:string,width:number,size:number):string[] {
  const result:string[]=[];
  for(const paragraph of value.replaceAll('\r\n','\n').replaceAll('\r','\n').replaceAll('\t','    ').split('\n')){
    let line='',units=0;for(const char of paragraph){const next=charUnits(char);if(line&&(units+next)*size>width){result.push(line);line='';units=0;}line+=char;units+=next;}result.push(line);
  }
  return result;
}
function textLine(text:string,x:number,y:number,size:number,extra=''):string {
  const length=[...text].reduce((sum,char)=>sum+charUnits(char),0)*size;
  return `<text x="${x}" y="${y}" font-size="${size}"${length?` textLength="${length.toFixed(3)}" lengthAdjust="spacingAndGlyphs"`:''}${extra}>${esc(text)}</text>`;
}
function textBlock(lines:string[],x:number,y:number,size:number,lineHeight:number,extra=''):string {return lines.map((line,i)=>textLine(line,x,y+i*lineHeight,size,extra)).join('');}
function tempoLines(doc:NoteDocument,start:number,end:number):string[] {
  const current=[...doc.tempoMap].reverse().find(point=>point.beat*PPQ<=start)!;
  const events=doc.tempoMap.filter(point=>point.beat*PPQ>start&&point.beat*PPQ<end);
  return [`本行起始速度：四分音符 = ${current.bpm} BPM`,...events.map(point=>`速度变化：绝对第 ${point.beat} 拍，四分音符 = ${point.bpm} BPM`)].flatMap(line=>wrap(line,CONTENT,32));
}
function makeSystems(doc:NoteDocument,voices:VoicePlan[],bars:Bar[],perLine:number):System[] {
  const systems:System[]=[];
  for(let offset=0;offset<bars.length;offset+=perLine){const group=bars.slice(offset,offset+perLine),start=group[0].start,end=group.at(-1)!.end;
    const voiceRows=voices.map(voice=>({voice,tokens:voice.tokens.filter(token=>token.startTick>=start&&token.startTick<end)}));
    const layouts=group.map(bar=>{const tokens=voiceRows.flatMap(row=>row.tokens.filter(t=>t.startTick>=bar.start&&t.startTick<bar.end));
      const ticks=[...new Set(tokens.map(t=>t.startTick))].sort((a,b)=>a-b);
      const cells:number[]=ticks.map(tick=>tokens.some(token=>token.startTick===tick&&token.pitches.some(pitch=>pitch.accidental))?72:56);
      return{bar,ticks,cells,width:cells.reduce((total,cell)=>total+cell,0)+32,x:0};});
    const minWidth=layouts.reduce((total,layout)=>total+layout.width,0);
    if(minWidth>CONTENT)fail('DENSE_LAYOUT','score',voiceRows.flatMap(row=>row.tokens.flatMap(t=>t.pitches.map(p=>p.noteId))).filter((id,i,a)=>a.indexOf(id)===i),`第${group[0].index}—${group.at(-1)!.index}小节超出每行${perLine}小节宽度；请明确改为更少小节或声部`);
    const extra=(CONTENT-minWidth)/layouts.length;let x=MARGIN;
    for(const layout of layouts){layout.width+=extra;layout.cells=layout.cells.map(cell=>cell+extra/layout.cells.length);layout.x=x;x+=layout.width;}
    const tempos=tempoLines(doc,start,end),height=tempos.length*42+36+voiceRows.reduce((total,{voice})=>total+wrap(voice.name,CONTENT,34).length*46+48+voice.lanes.reduce((n,lane)=>n+lane.height,0)+32,0)+36;
    systems.push({index:systems.length,bars:layouts,voices:voiceRows,tempoLines:tempos,height});
  }
  return systems;
}
function noteSymbol(token:JianpuToken,pitch:JianpuPitch|null,x:number,y:number,note:PerformanceNote|null):string {
  const id=pitch?` data-note-id="${esc(pitch.noteId)}"`:'';
  const attrs=`${id} data-voice-id="${esc(token.voiceId)}" data-start-tick="${token.startTick}" data-duration-tick="${token.durationTick}"`;
  const original=note?` data-performance-start-sec="${note.startSec}" data-performance-duration-sec="${note.durationSec}" data-muted="${note.velocity===0}"`:'';
  let out=`<g${attrs}${original}>`;
  if(pitch)out+=`<title>${esc(`音符 ${pitch.noteId}；谱面 ${token.startTick}+${token.durationTick} ticks；原演奏 ${note!.startSec}+${note!.durationSec} 秒${note!.velocity===0?'；静音音符':''}`)}</title>`;
  out+=`<text x="${x}" y="${y}" text-anchor="middle" font-size="44">${pitch?pitch.degree:'0'}</text>`;
  if(pitch?.accidental)out+=`<text x="${x-24}" y="${y-12}" text-anchor="middle" font-size="24">♯</text>`;
  const underlines=token.durationTick===240?2:token.durationTick===480||token.durationTick===720?1:0;
  for(let line=0;line<underlines;line++)out+=`<line x1="${x-14}" x2="${x+14}" y1="${y+10+line*10}" y2="${y+10+line*10}" stroke="black" stroke-width="2"/>`;
  if(token.durationTick===720)out+=`<circle cx="${x+21}" cy="${y-16}" r="3.5"/>`;
  if(pitch){for(let dot=0;dot<Math.abs(pitch.octave);dot++)out+=`<circle data-octave-dot="${pitch.octave>0?'above':'below'}" cx="${x}" cy="${pitch.octave>0?y-52-dot*12:y+34+dot*12}" r="3.5"/>`;
    if(note!.velocity===0)out+=`<path data-muted-mark="true" d="M${x-18},${y-37} L${x+18},${y+3}" fill="none" stroke="black" stroke-width="2"/>`;
  }
  return out+'</g>';
}
function drawSystem(system:System,page:PageDraft,anchors:Map<string,Anchor[]>):void {
  let y=page.y;
  page.parts.push(textBlock(system.tempoLines,MARGIN,y+32,32,42));y+=system.tempoLines.length*42+36;
  for(const {voice,tokens} of system.voices){const labels=wrap(voice.name,CONTENT,34);page.parts.push(textBlock(labels,MARGIN,y+34,34,46,' font-weight="bold"'));y+=labels.length*46;
    for(const layout of system.bars)page.parts.push(textLine(`${layout.bar.index} · ${layout.bar.signature.numerator}/${layout.bar.signature.denominator}`,layout.x+8,y+32,28));y+=48;
    const laneY:number[]=[];let bottom=y;for(const lane of voice.lanes){laneY.push(bottom);bottom+=lane.height;}
    const byId=new Map(voice.notes.map(note=>[note.note.id,note]));
    for(const token of tokens){const layout=system.bars.find(b=>token.startTick>=b.bar.start&&token.startTick<b.bar.end)!;
      const column=layout.ticks.indexOf(token.startTick),x=layout.x+16+layout.cells.slice(0,column).reduce((sum,cell)=>sum+cell,0)+layout.cells[column]/2;
      if(token.kind==='rest')page.parts.push(noteSymbol(token,null,x,laneY[0]+62,null));
      for(const pitch of token.pitches){const item=byId.get(pitch.noteId)!,lane=voice.lanes[item.lane],baseline=laneY[item.lane]+62+lane.above*12;
        page.parts.push(noteSymbol(token,pitch,x,baseline,item.note));page.noteIds.add(pitch.noteId);
        const list=anchors.get(pitch.noteId)??[];list.push({page:page.index,system:system.index,x,y:baseline,tieY:laneY[item.lane]+12,token,pitch});anchors.set(pitch.noteId,list);
      }
    }
    for(const layout of system.bars)page.parts.push(`<line x1="${layout.x}" x2="${layout.x}" y1="${y}" y2="${bottom}" stroke="black" stroke-width="1.5"/>`);
    const right=system.bars.at(-1)!.x+system.bars.at(-1)!.width;page.parts.push(`<line x1="${right}" x2="${right}" y1="${y}" y2="${bottom}" stroke="black" stroke-width="1.5"/>`);
    y=bottom+32;
  }
  page.y+=system.height;page.end=system.bars.at(-1)!.bar.end;
}
function tiePath(noteId:string,x1:number,y1:number,x2:number,y2:number,fragment:string):string {
  if(x2<=x1)fail('DENSE_LAYOUT','ties',[noteId],'连线宽度不足，未覆盖数字');
  return `<path data-note-id="${esc(noteId)}" data-tie="${fragment}" d="M${x1},${y1} C${x1+(x2-x1)/3},${y1-10} ${x1+2*(x2-x1)/3},${y2-10} ${x2},${y2}" fill="none" stroke="black" stroke-width="2"/>`;
}
function connectTies(pages:PageDraft[],anchors:Map<string,Anchor[]>):void {
  for(const [noteId,items]of anchors){items.sort((a,b)=>a.token.startTick-b.token.startTick);
    for(let i=0;i<items.length-1;i++){const a=items[i],b=items[i+1];
      if(!a.pitch.tieToNext||!b.pitch.tieFromPrevious||a.token.startTick+a.token.durationTick!==b.token.startTick)fail('INTERNAL_MAPPING','ties',[noteId],'音符片段存在缺口或连线身份不一致');
      if(a.page===b.page&&a.system===b.system)pages[a.page].parts.push(tiePath(noteId,a.x+15,a.tieY,b.x-15,b.tieY,'complete'));
      else {pages[a.page].parts.push(tiePath(noteId,a.x+15,a.tieY,WIDTH-MARGIN-2,a.tieY,'outgoing'));pages[b.page].parts.push(tiePath(noteId,MARGIN+2,b.tieY,b.x-15,b.tieY,'incoming'));}
    }
  }
}
function pitchName(midi:number):string {return ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][midi%12]+(Math.floor(midi/12)-1);}

export function renderJianpu(input:unknown,rawOptions:unknown):JianpuScore {
  const options=parseJianpuOptions(rawOptions);let doc:NoteDocument;
  try {doc=parseNoteDocument(input);}catch(error){
    if(error instanceof NoteDocumentError){const candidate=input as Partial<NoteDocument>;
      if(error.path==='document.score'&&Array.isArray(candidate?.tempoMap)&&candidate.tempoMap.length===0)fail('TEMPO_UNCONFIRMED','tempoMap',[],'需要先确认速度图');
      fail(error.code,error.path,[],error.message);
    }throw error;
  }
  if(!doc.tempoMap.length)fail('TEMPO_UNCONFIRMED','tempoMap',[],'需要先确认速度图，不暗用默认BPM');
  if(!doc.timeSignatures.length)fail('METER_UNCONFIRMED','timeSignatures',[],'需要先确认拍号，不暗用4/4');
  const score=doc.score??fail('SCORE_REQUIRED','score',[],'需要已有的明确量化谱面；本操作不修改演奏秒或自动量化');
  if(score.ppq!==PPQ||score.gridTicks%GRID!==0)fail('UNSUPPORTED_TICK_GRID','score',[],'仅支持PPQ960、240tick网格及其整倍网格');
  const qmap=new Map(score.notes.map(note=>[note.noteId,note]));
  for(const q of score.notes)if(q.startTick%GRID||q.durationTick%GRID)fail('UNSUPPORTED_TICK_GRID','score.notes',[q.noteId],'起点和时值必须精确为240tick整数倍，未舍入');
  for(const id of options.voiceIds)if(!doc.voices.some(voice=>voice.id===id))fail('UNKNOWN_VOICE','options.voiceIds',[],'未知声部：'+id);
  // The notation contract has no pedal glyph. Refuse rather than erase selected
  // controller events; explicitly excluded voices remain excluded as requested.
  if(doc.pedal.some(event=>options.voiceIds.includes(event.voiceId)))fail('UNSUPPORTED_PEDAL','pedal',[],'简谱暂不表示踏板事件，请在独立编配中明确处理后再导出');
  const excludedVoiceIds=doc.voices.filter(voice=>!options.voiceIds.includes(voice.id)).map(voice=>voice.id);
  const voices:VoicePlan[]=options.voiceIds.map(id=>{const voice=doc.voices.find(v=>v.id===id)!;validText(voice.name,'voices.'+id+'.name');
    const notes=doc.notes.filter(note=>note.voiceId===id).map(note=>{const q=qmap.get(note.id)!;return{note,start:q.startTick,end:q.startTick+q.durationTick,pitch:numberedPitch(note,options.tonicMidi),lane:0};});
    return{id,name:voice.name,notes,lanes:assignLanes(notes,id),tokens:[]};
  });
  let extent=1;for(const q of score.notes)extent=Math.max(extent,q.startTick+q.durationTick);
  for(const point of doc.timeSignatures)extent=Math.max(extent,meterTick(point.beat,'timeSignatures')+1);
  for(const point of doc.tempoMap)extent=Math.max(extent,point.beat*PPQ+1);
  const bars=makeBars(doc,extent),budget={tokens:0,glyphs:0};for(const voice of voices)voice.tokens=makeTokens(voice,bars,budget);
  const systems=makeSystems(doc,voices,bars,options.barsPerLine),titleLines=wrap(options.title,CONTENT,64);
  const infoLines=[`1 = ${pitchName(options.tonicMidi)}（MIDI ${options.tonicMidi}）；自然大调级数，半音用升号；PPQ960 / 网格${score.gridTicks}`,
    '单下划线为八分、双下划线为十六分；右侧点为附点；上下点为八度；连线延续同一音符；斜线为静音。',
    '时间范围覆盖原谱面音符及速度／拍号事件；尾小节补休止。原演奏秒保留；未作演奏能力验证。',
    excludedVoiceIds.length?'未选声部（未绘制）：'+excludedVoiceIds.join('、'):'已绘制全部声部。'].flatMap(line=>wrap(line,CONTENT,28));
  const top=MARGIN+titleLines.length*78+28+infoLines.length*40+48,bottom=HEIGHT-MARGIN-64;
  if(top>=bottom)fail('DENSE_LAYOUT','options.title',[],'标题与说明超过页高，未裁剪');
  const pages:PageDraft[]=[],anchors=new Map<string,Anchor[]>();
  for(const system of systems){if(system.height>bottom-top)fail('DENSE_LAYOUT','score',[],`第${system.bars[0].bar.index}小节所在行超过单页高度，未截断声部或叠置音`);
    let page=pages.at(-1);if(!page||page.y+system.height>bottom){
      if(pages.length>=MAX_PAGES)fail('RESOURCE_LIMIT','pages',[],`超过${MAX_PAGES}页上限，未截断`);
      page={index:pages.length,parts:[textBlock(titleLines,MARGIN,MARGIN+64,64,78,' font-weight="bold"'),textBlock(infoLines,MARGIN,MARGIN+titleLines.length*78+56,28,40)],noteIds:new Set(),start:system.bars[0].bar.start,end:0,y:top};pages.push(page);
    }
    drawSystem(system,page,anchors);
  }
  connectTies(pages,anchors);
  let totalBytes=0;
  const output:JianpuPage[]=pages.map(page=>{const noteIds=[...page.noteIds].sort(order);
    const retained={format:'shengxu-jianpu-page-source/1',documentId:doc.id,options,ppq:PPQ,gridTicks:score.gridTicks,startTick:page.start,endTick:page.end,
      excludedVoiceIds,tempoMap:doc.tempoMap,timeSignatures:doc.timeSignatures,notes:doc.notes.filter(note=>page.noteIds.has(note.id)).map(note=>({...note,score:qmap.get(note.id)!}))};
    const footer=wrap(`ShengXu · 文档 ${doc.id} · 第 ${page.index+1} / ${pages.length} 页`,CONTENT,28);
    page.parts.push(textBlock(footer,MARGIN,HEIGHT-MARGIN-(footer.length-1)*36,28,36));
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 ${WIDTH} ${HEIGHT}" data-notation-bottom="${page.y}" role="img" aria-label="${esc(options.title)}"><title>${esc(options.title)}</title><metadata>${esc(JSON.stringify(retained))}</metadata><rect width="${WIDTH}" height="${HEIGHT}" fill="white"/><g fill="black" font-family="Arial, Microsoft YaHei, sans-serif">${page.parts.join('')}</g></svg>`;
    totalBytes+=new TextEncoder().encode(svg).length;if(totalBytes>MAX_SVG_BYTES)fail('RESOURCE_LIMIT','pages',[],`SVG超过${MAX_SVG_BYTES}字节上限，未返回部分谱面`);
    return{index:page.index,width:WIDTH,height:HEIGHT,svg,noteIds};
  });
  return{format:'shengxu-jianpu/1',documentId:doc.id,options,ppq:PPQ,pages:output,tokens:voices.flatMap(voice=>voice.tokens),excludedVoiceIds,warning:'numbered-score-only-not-performance-validation'};
}
