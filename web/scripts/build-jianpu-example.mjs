import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

const prefix='/samples/jianpu-example/';
const expectedFiles=['LICENSE.txt','eight-notes.mid','readback.json','tonic-c4.svg','tonic-d4.svg'];
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const requireValue=(value,message)=>{if(!value)throw Error(message);};
const digit=note=>`${note.accidental?'♯':''}${note.degree}${note.octave<0?'（低一八度）':note.octave>0?'（高一八度）':''}`;
const pitchName=pitch=>['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][pitch%12]+(Math.floor(pitch/12)-1);

/** Publish fixed, source-bound teaching outputs; no inference or score generation runs here. */
export async function generateJianpuExample({contentRoot,siteRoot}){
  const folder=path.join(contentRoot,'jianpu-example');
  const manifestBytes=await readFile(path.join(folder,'manifest.json'));
  const manifest=JSON.parse(manifestBytes);
  requireValue(manifest.schema==='astrune-jianpu-example/1'&&manifest.status==='PASS_CORE_READBACK'&&manifest.date==='2026-11-06','Unreviewed jianpu example manifest');
  requireValue(Array.isArray(manifest.files)&&manifest.files.map(file=>file.name).sort().join(',')===expectedFiles.join(','),'Jianpu example asset inventory differs');
  const assets=new Map();
  for(const file of manifest.files){
    const bytes=await readFile(path.join(folder,file.name));
    requireValue(bytes.length===file.bytes&&createHash('sha256').update(bytes).digest('hex')===file.sha256,'Jianpu example bytes changed: '+file.name);
    assets.set(file.name,bytes);
  }
  const readback=JSON.parse(assets.get('readback.json'));
  requireValue(readback.schema==='astrune-jianpu-readback/1'&&readback.status==='PASS_CORE_READBACK'&&readback.inputNotes===8&&readback.performanceFieldsUnchanged===true,'Jianpu note readback is incomplete');
  requireValue(createHash('sha256').update(assets.get('eight-notes.mid')).digest('hex')===readback.inputSha256,'Jianpu input differs from readback');
  const cases=readback.cases;
  requireValue(Array.isArray(cases)&&cases.length===2&&cases[0].id==='c4'&&cases[0].tonicMidi===60&&cases[1].id==='d4'&&cases[1].tonicMidi===62,'Unexpected jianpu tonic comparison');
  for(const item of cases){
    requireValue(item.pageCount===1&&item.noteCount===8&&item.notes.length===8&&assets.has(item.svg),'Incomplete jianpu score');
    requireValue(item.unmatchedStrings===item.notes.filter(note=>note.status==='unmapped').length,'Jianpu string count differs');
    for(const note of item.notes)requireValue(Number.isInteger(note.degree)&&note.degree>=1&&note.degree<=7&&[0,1].includes(note.accidental)&&[-1,0,1].includes(note.octave),'Invalid jianpu note label');
  }
  cases[0].notes.forEach((note,index)=>{
    const other=cases[1].notes[index];
    requireValue(['index','pitch','startSec','durationSec'].every(key=>note[key]===other[key]),'Tonic example changed sounding notes');
  });
  const target=path.join(siteRoot,'samples/jianpu-example');
  await mkdir(target,{recursive:true});
  for(const [name,bytes] of assets)await writeFile(path.join(target,name),bytes);
  await writeFile(path.join(target,'manifest.json'),manifestBytes);
  const figures=cases.map(item=>{
    const name=item.id==='c4'?'C4':'D4',label=`同一段八音旋律，1=${name}（主音 MIDI ${item.tonicMidi}）`;
    return `<figure class="case-figure case-figure-compact"><div class="reading-table" role="region" tabindex="0" aria-label="${escape(label)}，横向滑动查看8音"><a href="${prefix}${item.svg}" aria-label="${escape(label)}，打开完整谱页" style="display:block"><img src="${prefix}${item.svg}#svgView(viewBox(100,440,2280,360))" alt="${escape(label)}；八个音符全部保留，数字与八度点按主音表示" width="2280" height="360" style="display:block;width:100%;min-width:1040px;aspect-ratio:2280/360;height:auto" loading="lazy" decoding="async"></a></div><figcaption>${escape(label)} · 横向滑动查看8音，完整谱页可下载 · <a href="${prefix}${item.svg}">打开完整谱页</a> · <a href="${prefix}${item.svg}" download>下载 SVG</a></figcaption></figure>`;
  }).join('');
  const rows=cases[0].notes.map((note,index)=>[String(note.index),`${pitchName(note.pitch)}（${note.pitch}）`,`${note.startSec.toFixed(2)} / ${note.durationSec.toFixed(2)}`,digit(note),digit(cases[1].notes[index])]);
  const columns=['音符','实际音高（MIDI）','起点 / 时长（秒）','1=C4 时','1=D4 时'];
  const table=`<div class="reading-table" role="region" tabindex="0" aria-label="同一输入的两种主音读回对照"><table><caption>同一输入的两种主音读回对照；文字注明八度，谱页用上下点表示</caption><thead><tr>${columns.map(label=>`<th scope="col">${escape(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(value=>`<td>${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const downloads=[['eight-notes.mid','下载自制八音 MIDI'],['readback.json','下载逐音读回与弦位记录'],['manifest.json','查看来源与文件校验值'],['LICENSE.txt','查看素材许可']];
  const markup=`${figures}${table}<p>两种主音设置都保留了全部8个音。按当前21弦及按升两半音的规则，本例未匹配弦位为C4组 ${cases[0].unmatchedStrings} 个、D4组 ${cases[1].unmatchedStrings} 个；这不代表任意旋律都能配弦，也不表示已验证真实定弦、指法或按弦时序。其他音超出规则时，简谱仍保留该音，配弦表应标明未匹配。</p><ul class="case-downloads">${downloads.map(([name,label])=>`<li><a href="${prefix}${name}"${name==='manifest.json'||name==='LICENSE.txt'?'':' download'}>${label}</a></li>`).join('')}</ul><p>需要看音频识别与校订，请另看<a href="/examples/eight-notes.html">6.4秒MP3的历史转录示例</a>；它与这里的MIDI读谱教学不是同一次运行。</p>`;
  return {markup,images:cases.map(item=>prefix+item.svg),manifest};
}
