import type { Project } from '../domain/model';
import { assert } from '../domain/errors';
import { readMidi, MIDI_LIMITS, type MidiReadResult } from './midi';
import type { MidiImportRecord } from './midi-source';

/** Versioned semantic projection. The original SMF remains the lossless source. */
export function midiImportRecord(result: MidiReadResult, assetId: string, sha256: string): MidiImportRecord {
  return {format:'shengxu-midi-source/1',reader:'shengxu-smf-reader/1',assetId,sha256,
    inputFormat:result.format,inputPpq:result.inputPpq,tracks:result.tracks,
    diagnostics:structuredClone(result.diagnostics),lossless:false};
}
function canonical(value: unknown): string {
  const sorted=(v:unknown):unknown=>Array.isArray(v)?v.map(sorted):v!==null&&typeof v==='object'
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,sorted(x)])):v;
  return JSON.stringify(sorted(value));
}

/** Callers supply the independently calculated hash of the actual managed/package bytes. */
export function verifyMidiProjectSources(project: Project, source: (assetId: string) => {bytes:Uint8Array;sha256:string}): void {
  const available=new Map<string,Uint8Array>();
  for(const asset of Object.values(project.assets)) {
    if(asset.kind!=='midi')continue;
    const actual=source(asset.id);
    assert(actual.bytes.length===asset.size&&actual.bytes.length<=MIDI_LIMITS.bytes&&actual.sha256===asset.hash,
      `MIDI源文件缺失或哈希不一致：${asset.name}`,'corrupt_package');
    assert(asset.mime==='audio/midi'&&asset.durationSec===0&&asset.sampleRate===0&&asset.channels===0&&asset.peaks.length===0,
      'MIDI源不能声明为采样音频','corrupt_package');
    // Even an attached asset not yet used by a raw revision must be supported SMF.
    readMidi(actual.bytes,{documentId:'verify-midi-source',assetId:asset.id,sha256:asset.hash});
    available.set(asset.id,actual.bytes);
  }
  const origins=new Map<string,string>();
  for(const revision of project.revisions) {
    const document=revision.composition.noteDocument;
    if(!revision.midiImport)continue;
    assert(revision.kind==='snapshot'&&document?.stage==='raw'&&document.source.kind==='midi',
      'MIDI解析记录只能属于不可变原始来源快照','corrupt_package');
    const bytes=available.get(document.source.assetId);
    assert(bytes&&revision.midiImport,'MIDI原始快照没有完整源文件或解析记录','corrupt_package');
    const parsed=readMidi(bytes,{documentId:document.id,assetId:document.source.assetId,sha256:document.source.sha256});
    assert(canonical(document)===canonical(parsed.document),'MIDI原始快照与保留的源文件不一致','corrupt_package');
    assert(canonical(revision.midiImport)===canonical(midiImportRecord(parsed,document.source.assetId,document.source.sha256)),
      'MIDI解析版本或诊断与源文件不一致','corrupt_package');
    const original=canonical(document);
    assert(!origins.has(document.id)||origins.get(document.id)===original,'原始MIDI文档ID不能对应不同来源或内容','corrupt_package');
    origins.set(document.id,original);
  }
  for(const composition of [...project.branches.map(b=>b.working),...project.revisions.map(r=>r.composition)]) {
    const document=composition.noteDocument;
    if(document?.stage!=='raw'||document.source.kind!=='midi')continue;
    assert(origins.get(document.id)===canonical(document),
      '工作区原始MIDI文档必须与不可变快照相同；修改请创建校订分支','corrupt_package');
  }
}
