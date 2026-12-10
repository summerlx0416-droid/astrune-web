import {describe, expect, it} from 'vitest';
import {readMidi,writeMidi} from '../../../../src/score/midi';
import type {NoteDocument,PerformanceNote} from '../../../../src/score/types';
import {deriveCategory,type CategorySettings} from './category-core';

const settings:CategorySettings = {bpm:120,meter:'4/4',useSourceTiming:true,splitPitch:60,tonicMidi:60,
  gamePresetId:'genshin-windsong-lyre',octaveFit:true,keyFit:false,melodyFocus:false};
function notes(events:[string,number,number,number][]):NoteDocument {
  return {format:'shengxu-note-document/1',id:'original',stage:'corrected',source:{kind:'manual'},
    durationSec:2,sourceRawRevisionId:null,parentRevisionId:null,voices:[{id:'lead',name:'Melody',channel:0,program:0}],
    notes:events.map(([id,pitch,startSec,velocity]):PerformanceNote=>({id,pitch,pitchCents:0,startSec,velocity,
      durationSec:.12,voiceId:'lead',sourceNoteIds:[]})),tempoMap:[{timeSec:0,beat:0,bpm:120}],
    timeSignatures:[{beat:0,numerator:4,denominator:4}],pedal:[]};
}
describe('game key projection', () => {
  it('shares coincident keys after octave folding, preserves repeat attacks and real unmapped notes', () => {
    const input = notes([['bass',36,1,.5],['regular',48,1,.86],['other',50,1,.6],
      ['again',48,1.025,.66],['chromatic',49,1.5,.7]]);
    const score = deriveCategory(input,'game','Lyre',settings,'raw');
    expect(score.document.notes.map(n=>n.id)).toEqual(['bass','other','again']);
    expect(score.document.notes[0].velocity).toBe(.86);
    expect(score.document.notes[0].durationSec).toBeCloseTo(.025);
    expect(score.mappings.find(m=>m.noteId==='regular')).toMatchObject({status:'shared',sharedWith:'bass',key:'Z'});
    expect(score.excludedNoteIds).toEqual(['chromatic']);
    expect(score.mappings).toHaveLength(5);
    const midi = readMidi(writeMidi(score.document).bytes,{documentId:'decoded',assetId:'asset',sha256:'0'.repeat(64)}).document;
    expect(midi.notes.filter(n=>n.pitch===48).map(n=>n.startSec)).toEqual([1,1.025]);
    expect(input.notes.map(n=>n.pitch)).toEqual([36,48,50,48,49]);
  });
  it('distinguishes all original notes on the MIDI path from a game arrangement', () => {
    const input=notes([['low',45,0,.8],['high',72,0,.8]]);
    const score=deriveCategory(input,'notes','All notes',{...settings,melodyFocus:true},'raw');
    expect(score.document.notes).toEqual(input.notes);
    expect(score.document.score).toBeUndefined();
  });
  it('preserves a corrected note that stereo filtering would otherwise exclude', () => {
    const input=notes([['melody',60,0,.8],['corrected',79,0,.55]]);
    const evidence=new Map([['melody',1],['corrected',-1]]);
    const focus={...settings,melodyFocus:true};
    const automatic=deriveCategory(input,'guzheng','Melody',focus,'raw',{evidence});
    expect(automatic.document.notes.map(n=>n.id)).toEqual(['melody']);
    const result=deriveCategory(input,'guzheng','Melody',focus,'raw',{evidence,edited:new Set(['corrected'])});
    expect(result.document.notes.map(n=>n.id)).toEqual(['melody','corrected']);
  });
  it('round-trips all 6144 events through MIDI before any printable page is requested', () => {
    const input=notes([]);
    input.durationSec=384;
    input.notes=Array.from({length:6144},(_,i)=>({id:'n-'+i,pitch:60+i%7,pitchCents:0,voiceId:'lead',
      startSec:i/16,durationSec:1/32,velocity:.8,sourceNoteIds:[]}));
    const score=deriveCategory(input,'guzheng','Dense score',settings,'raw');
    expect(score.document.score).toBeUndefined();
    const after=readMidi(writeMidi(score.document).bytes,{documentId:'large',assetId:'asset',sha256:'0'.repeat(64)}).document;
    expect(after.notes.map(n=>n.pitch)).toEqual(input.notes.map(n=>n.pitch));
  });
});
