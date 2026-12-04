import type {NoteDocument,PedalEvent} from './types';
import {referenceContractCheck as check} from './reference-retention';

/** Independent integer-only preflight for imported /2 metadata. No PCM or
 * renderer calls; unlike v1, impossible resource claims must be rejected. */
export function boundedReferenceWorkload(document:NoteDocument) {
  const grouped=new Map<string,PedalEvent[]>();let damperEvents=0;
  for(const e of document.pedal)if((e.controller??64)===64){const list=grouped.get(e.voiceId)??[];list.push(e);grouped.set(e.voiceId,list);damperEvents++;}
  const timelines=new Map<string,{points:{frame:number;value:number}[];releases:number[]}>();
  let merged=0,rounded=0;
  for(const [voice,events] of grouped){const points:{frame:number;value:number}[]=[];let previous:PedalEvent|undefined;
    for(const e of events.slice().sort((a,b)=>a.timeSec-b.timeSec)){
      if(previous&&previous.timeSec===e.timeSec){check(previous.value===e.value,'manifest.sourceDocument.pedal','Ambiguous CC64 source cannot produce this reference');merged++;}
      else{const frame=Math.round(e.timeSec*48000),last=points.at(-1);if(last?.frame===frame)last.value=e.value;else points.push({frame,value:e.value});previous=e;}
    }
    rounded+=points.length;timelines.set(voice,{points,releases:points.filter(p=>p.value<64).map(p=>p.frame)});
  }
  const after=(values:readonly number[],target:number)=>{let lo=0,hi=values.length;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(values[mid]<=target)lo=mid+1;else hi=mid;}return lo;};
  const documentEnd=Math.round(document.durationSec*48000),intervals=document.notes.map(n=>{
    const start=Math.round(n.startSec*48000),keyEnd=Math.min(documentEnd,Math.round((n.startSec+n.durationSec)*48000)),line=timelines.get(n.voiceId);let release=keyEnd;
    if(line){let lo=0,hi=line.points.length;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(line.points[mid].frame<=keyEnd)lo=mid+1;else hi=mid;}
      if(lo>0&&line.points[lo-1].value>=64)release=line.releases[after(line.releases,keyEnd)]??documentEnd;}
    return {start,to:Math.min(documentEnd,release+1440),sustained:release>keyEnd,clipped:release+1440>documentEnd};
  });
  const preflight=Math.floor(document.pedal.length/512)+Math.floor(damperEvents/512)+Math.floor(document.notes.length/512);
  return (startFrame:number,endFrame:number)=>{
    let noteFrames=0,scheduled=0,sustained=0,clipped=0;
    for(const n of intervals){const count=Math.min(endFrame,n.to)-Math.max(startFrame,n.start);if(count>0){noteFrames+=count;scheduled++;if(n.sustained)sustained++;if(n.clipped)clipped++;}}
    return {workload:{noteFrames,renderedNoteFrames:noteFrames,maxNoteFrames:24000000,documentNotes:document.notes.length,scheduledNotes:scheduled,
      outputFrames:endFrame-startFrame,yieldEveryNoteFrames:16384,yields:{preflight,render:Math.floor(noteFrames/16384),output:Math.ceil((endFrame-startFrame)/16384)}},
      pedal:{policy:'voice-CC64-inclusive-rounded-key-end/1',halfPedal:false,repedalAfterKeyRelease:false,sameTimeDifferentValues:'rejected',withinFrameOrder:'chronological-last',
        mergedSameValueEvents:merged,roundedEventPoints:rounded,sustainedScheduledNotes:sustained,documentClippedScheduledTails:clipped}};
  };
}
