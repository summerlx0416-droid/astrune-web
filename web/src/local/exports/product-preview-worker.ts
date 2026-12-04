/// <reference lib="webworker" />
import {parseNoteDocument} from '../../../../src/score/notes';
import {renderJianpu} from '../../../../src/score/jianpu';
import {GAME_PRESETS} from '../../../../src/score/game-presets';
import type {NoteDocument,PerformanceNote} from '../../../../src/score/types';
import type {ProductPreviewSettings,ProductScorePreview} from './product-preview';
const port=self as unknown as DedicatedWorkerGlobalScope;
const MAX_BYTES=8*1024*1024;
let started=false;
const requireValue=(value:unknown,message:string):void=>{if(!value)throw Error(message);};
const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
function validTitle(value:unknown):asserts value is string{
  requireValue(typeof value==='string'&&value.trim().length>0&&value.length<=200,'标题需要1—200个字符。');
  for(const char of value as string){const cp=char.codePointAt(0)!;requireValue(cp===9||cp===10||cp===13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff,'标题含谱面无法表示的字符。');}
}
function parseSettings(value:unknown):ProductPreviewSettings{
  requireValue(!!value&&typeof value==='object'&&!Array.isArray(value),'预览设置无效。');
  const s=value as ProductPreviewSettings;
  requireValue(Object.keys(s).sort().join(',')==='gamePresetId,octaveFit,tonicMidi'&&Number.isInteger(s.tonicMidi)&&s.tonicMidi>=0&&s.tonicMidi<=127&&
    typeof s.gamePresetId==='string'&&s.gamePresetId.length<=100&&/^[A-Za-z0-9-]*$/.test(s.gamePresetId)&&typeof s.octaveFit==='boolean','预览设置无效。');
  return s;
}
const pitchName=(n:PerformanceNote)=>['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][n.pitch%12]+(Math.floor(n.pitch/12)-1)+(n.pitchCents?` ${n.pitchCents>0?'+':''}${n.pitchCents}c`:'');
function keyPreview(doc:NoteDocument,title:string,settings:ProductPreviewSettings):ProductScorePreview{
  const preset=GAME_PRESETS.find(x=>x.id===settings.gamePresetId);
  requireValue(preset,'请选择已有的游戏键位预设。');
  requireValue(doc.notes.length>0,'当前没有音符可生成按键谱，请先核对转录结果。');
  const sorted=[...doc.notes].sort((a,b)=>a.startSec-b.startSec||a.pitch-b.pitch||(a.id<b.id?-1:a.id>b.id?1:0));
  let shifted=0,microtones=0;
  const events=sorted.map(note=>{
    let match=note.pitchCents===0?preset!.profile.keys.find(k=>k.pitch===note.pitch):undefined;
    if(note.pitchCents!==0)microtones++;
    if(!match&&note.pitchCents===0&&settings.octaveFit){for(const delta of [-12,12,-24,24]){match=preset!.profile.keys.find(k=>k.pitch===note.pitch+delta);if(match){shifted++;break;}}}
    return {pitch:note.pitch,startSec:note.startSec,durationSec:note.durationSec,key:match?.label??null};
  });
  const unmapped=events.filter(e=>e.key===null).length;
  const titleLines:string[]=[];const chars=[...title];for(let i=0;i<chars.length;i+=28)titleLines.push(chars.slice(i,i+28).join(''));
  const WIDTH=1200,HEIGHT=1600,MARGIN=76,GAP=44,COLUMN=(WIDTH-MARGIN*2-GAP)/2,ROW=28;
  const headerBottom=72+titleLines.length*36+60,tableTop=headerBottom+30;
  const rows=Math.floor((HEIGHT-tableTop-100)/ROW),perPage=rows*2,pageCount=Math.ceil(events.length/perPage);
  requireValue(pageCount>=1&&pageCount<=32,'按键谱超过32页，请缩短片段后重试；没有截断音符。');
  const pages:string[]=[];let bytes=0;
  for(let page=0;page<pageCount;page++){
    const parts:string[]=[`<rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>`,
      `<title>${escape(title)}</title>`,
      ...titleLines.map((line,index)=>`<text x="${MARGIN}" y="${68+index*36}" font-family="Georgia, Songti SC, SimSun, serif" font-size="30" fill="#22272d">${escape(line)}</text>`),
      `<text x="${MARGIN}" y="${headerBottom-20}" font-size="18" fill="#626a73">${escape(preset!.title)} · ${settings.octaveFit?'±12 / ±24':'= pitch'}</text>`,
      `<line x1="${MARGIN}" y1="${headerBottom}" x2="${WIDTH-MARGIN}" y2="${headerBottom}" stroke="#22272d" stroke-width="1.5"/>`];
    const start=page*perPage,end=Math.min(events.length,start+perPage);
    for(let column=0;column<2;column++){
      const x=MARGIN+column*(COLUMN+GAP),a=start+column*rows,b=Math.min(end,a+rows);if(a>=end)continue;
      parts.push(`<g fill="#626a73" font-size="16"><text x="${x}" y="${tableTop}">START — END / s</text><text x="${x+222}" y="${tableTop}">PITCH</text><text x="${x+352}" y="${tableTop}">KEY</text></g>`);
      for(let i=a;i<b;i++){
        const event=events[i],note=sorted[i],y=tableTop+22+(i-a)*ROW;
        parts.push(`<line x1="${x}" y1="${y+8}" x2="${x+COLUMN}" y2="${y+8}" stroke="#dce1e6" stroke-width=".7"/>`,
          `<text x="${x}" y="${y}" font-family="Consolas, monospace" font-size="17" fill="#626a73">${event.startSec.toFixed(3)} — ${(event.startSec+event.durationSec).toFixed(3)}</text>`,
          `<text x="${x+222}" y="${y}" font-size="17" fill="#22272d">${escape(pitchName(note))}</text>`,
          `<text x="${x+352}" y="${y}" font-size="20" font-weight="600" fill="${event.key===null?'#a74731':'#22272d'}">${escape(event.key??'?')}</text>`);
      }
    }
    const metadata={format:'astrune-product-key-preview/1',documentId:doc.id,title,presetId:preset!.id,octaveFit:settings.octaveFit,page:page+1,events:events.slice(start,end)};
    parts.push(`<metadata>${escape(JSON.stringify(metadata))}</metadata>`,
      `<text x="${MARGIN}" y="${HEIGHT-46}" font-size="17" fill="#626a73">${String(page+1).padStart(2,'0')} / ${String(pageCount).padStart(2,'0')} · ? ${unmapped} · DRAFT</text>`);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="210mm" height="280mm" role="img" aria-label="${escape(title)}"><g font-family="Arial, Microsoft YaHei, sans-serif">${parts.join('')}</g></svg>`;
    bytes+=new TextEncoder().encode(svg).length;requireValue(bytes<=MAX_BYTES,'按键谱超过8 MiB，请缩短片段后重试。');pages.push(svg);
  }
  return {kind:'keys',pages,unmapped,keyEvents:events,warnings:[
    '基础键位与时间对照草稿；预设未在真实游戏中验证，不代表可演奏或自动演奏。',
    '保留全部音符事件，没有删除未映射音；问号表示该预设没有对应键位。',
    ...(shifted?[`按当前选项，有${shifted}个音仅作一或两个八度的键位匹配；原始音高和时间未改。`]:[]),
    ...(microtones?['含微分音的事件未冒充整数键位，仍用问号保留。']:[]),
  ]};
}
port.onmessage=(event:MessageEvent<unknown>)=>{
  if(started)return;started=true;
  try{
    const input=event.data as {type?:unknown;document?:unknown;target?:unknown;title?:unknown;settings?:unknown};
    requireValue(!!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).sort().join(',')==='document,settings,target,title,type'&&input.type==='preview','预览消息无效。');
    requireValue(input.target==='guzheng'||input.target==='game','预览目标无效。');validTitle(input.title);const settings=parseSettings(input.settings);
    requireValue(new TextEncoder().encode(JSON.stringify(input)).length<=2*1024*1024,'预览输入过大，请缩短片段。');
    const raw=input.document as NoteDocument;
    requireValue(!!raw&&Array.isArray(raw.notes)&&raw.notes.length<=5000&&Array.isArray(raw.voices)&&raw.voices.length>=1&&raw.voices.length<=8&&Number.isFinite(raw.durationSec)&&raw.durationSec>=0&&raw.durationSec<=300,'本机预览支持5分钟内、最多5000个音符和8个声部。');
    let document:NoteDocument;try{document=parseNoteDocument(raw);}catch{throw Error('音符文档无效，请回到编辑页核对后重试。');}
    let result:ProductScorePreview;
    if(input.target==='guzheng'){
      requireValue(document.voices.length<=4,'简谱最多支持4个声部，请先在编辑页整理；未省略声部。');
      const score=renderJianpu(document,{title:input.title,tonicMidi:settings.tonicMidi,voiceIds:document.voices.map(v=>v.id),barsPerLine:2});
      result={kind:'numbered',pages:score.pages.map(p=>p.svg),unmapped:0,warnings:['简谱主音按当前设置排版，未识别原曲调性，也未验证古筝定弦、指法或演奏可行性。','保留所选文档的全部声部与音符，请对照原音校订。']};
    }else result=keyPreview(document,input.title,settings);
    requireValue(result.pages.length>=1&&result.pages.length<=32&&result.pages.reduce((bytes,p)=>bytes+new TextEncoder().encode(p).length,0)<=MAX_BYTES,'谱面超过32页或8 MiB，请缩短片段后重试。');
    port.postMessage({type:'done',result});
  }catch(error){port.postMessage({type:'error',message:error instanceof Error?error.message.slice(0,1000):'本机预览生成失败，请回到编辑页核对。'});}
  finally{port.close();}
};
