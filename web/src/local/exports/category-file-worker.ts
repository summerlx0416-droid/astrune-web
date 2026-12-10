/// <reference lib="webworker" />
import {zipSync,strToU8} from 'fflate';
import {writeMidi} from '../../../../src/score/midi';
import {parseNoteDocument} from '../../../../src/score/notes';
import type {CategoryScore} from './category-score';
const port=self as unknown as DedicatedWorkerGlobalScope;
port.onmessage=(event:MessageEvent<{score:CategoryScore;kind:'midi'|'package'}>)=>{
  try{
    const {score,kind}=event.data;
    if(!score||score.format!=='astrune-category-score/1'||!['midi','package'].includes(kind)||JSON.stringify(score).length>24*1024*1024||score.pages.length>64)throw Error('下载输入无效或过大。');
    const doc=parseNoteDocument(score.document);if(doc.notes.length>12000||doc.durationSec>600)throw Error('下载超出本机上限。');
    let midi:ReturnType<typeof writeMidi>|null=null,midiError='';
    try{midi=doc.notes.length?writeMidi(doc):null;}catch(error){if(kind==='midi')throw error;midiError=error instanceof Error?error.message:'MIDI generation failed';}
    if(kind==='midi'){if(!midi)throw Error('当前谱面没有可导出的已匹配音符。');port.postMessage({bytes:midi.bytes},[midi.bytes.buffer]);}
    else{
      const files:Record<string,Uint8Array>={};
      if(midi)files['score.mid']=midi.bytes;
      if(score.musicXml)files['score.musicxml']=strToU8(score.musicXml);
      score.pages.forEach((svg,i)=>{files[`pages/score-${String(i+1).padStart(2,'0')}.svg`]=strToU8(svg);});
      const manifest=Object.fromEntries(Object.entries(score).filter(([key])=>key!=='pages'));
      files['manifest.json']=strToU8(JSON.stringify({...manifest,midiWarnings:midi?.warnings??[],midiError},null,2));
      files['note-mapping.tsv']=strToU8('noteId\tsourcePitch\toutputPitch\tstartSec\tdurationSec\tkey\tstring\tpress\tstatus\n'+score.mappings.map(m=>[m.noteId,m.sourcePitch,m.pitch,m.startSec,m.durationSec,m.key??'?',m.stringPosition??'',m.pressSemitones??'',m.status].join('\t')).join('\n'));
      files['README.txt']=strToU8(`${score.title}\n${score.category}\n\n${score.assumptions.join('\n')}\n\n${score.warnings.join('\n')}\n${midiError?'MIDI未导出 / MIDI not included: '+midiError:''}\n\nSource SHA256: ${score.sourceSha256}\nSVG pages can be opened in a browser. Piano MusicXML can be imported in a notation editor. MIDI and synthesized playback follow the output document. This is a draft requiring review.\n`);
      const bytes=zipSync(files,{level:0});if(bytes.byteLength>24*1024*1024)throw Error('谱包过大，请缩短片段。');port.postMessage({bytes},[bytes.buffer]);
    }
  }catch(error){port.postMessage({error:error instanceof Error?error.message.slice(0,1000):'下载生成失败。'});}finally{port.close();}
};
