import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

const origin='https://asavingtoken.com',prefix='/samples/task-cases/';
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fileUrl=name=>prefix+name;
const labels={
 'genshin-unshifted':['风物之诗琴：不移调、不折八度','Windsong Lyre: no transposition or octave fitting'],
 'genshin-transposed':['风物之诗琴：整体移调','Windsong Lyre: transposition only'],
 'genshin-fitted':['风物之诗琴：移调并允许折八度','Windsong Lyre: transposition and octave fitting'],
 'zither-fitted':['镜花之琴：相同配键设置','Floral Zither: the same fitting settings'],
 'sky-fitted':['光遇15键：移调并允许折八度','Sky 15 keys: transposition and octave fitting'],
 'piano-grand-staff':['12个输入音符生成高低音双谱表','Twelve input notes on a piano grand staff'],
 'octave-before-score':['修改前：第三个音为 E5（76）','Before: the third note is E5 (76)'],
 'octave-after-score':['修改后：第三个音为 E4（64）','After: the third note is E4 (64)'],
};
const guideCases={
 'song-to-game-sheet':'game-midi','song-to-piano-sheet-music':'piano-midi',
 'fix-automatic-transcription':'octave-correction','mp3-to-midi':'octave-correction',
 'audio-to-sheet-music':'piano-midi','download-sheet-music':'piano-midi',
};
const definitions={
 'game-midi':{modified:'2026-11-08',figures:['genshin-unshifted','genshin-fitted','sky-fitted'],
  downloads:['game-input.mid','genshin-unshifted.zip','genshin-transposed.zip','genshin-fitted.zip','zither-fitted.zip','sky-fitted.zip','genshin-fitted-note-mapping.tsv','sky-fitted-note-mapping.tsv'],
  zhGuide:'/guides/song-to-game-sheet.html'},
 'piano-midi':{figures:['piano-grand-staff'],
  downloads:['piano-input.mid','piano-grand-staff.zip','piano-grand-staff-score.mid','piano-grand-staff-score.musicxml'],
  zhGuide:'/guides/song-to-piano-sheet-music.html'},
 'octave-correction':{figures:['octave-before-score','octave-after-score'],
  downloads:['octave-input.mid','octave-reference.mid','octave-reference.wav','octave-before.mid','octave-after.mid','readback.json'],
  zhGuide:'/guides/fix-automatic-transcription.html'},
};

/** Render verified outputs, never invented note counts or accuracy estimates. */
export async function generateTaskCases({contentRoot,siteRoot}){
 const folder=path.join(contentRoot,'task-cases'),manifestBytes=await readFile(path.join(folder,'case-manifest.json'));
 const evidence=JSON.parse(manifestBytes),copy=JSON.parse(await readFile(path.join(folder,'copy.json'),'utf8'));
 if(evidence.schema!=='astrune-task-cases/1'||evidence.readback.status!=='PASS'||copy.cases.length!==3)throw Error('Task cases lack complete evidence');
 const files=new Map(),runs=new Map(evidence.runs.map(r=>[r.name,r]));
 await mkdir(path.join(siteRoot,'samples/task-cases'),{recursive:true});
 for(const file of evidence.files){
  if(!/^[a-z0-9.-]+$/.test(file.name)&&file.name!=='LICENSE.txt')throw Error('Unsafe case asset name');
  if(files.has(file.name))throw Error('Duplicate case asset');
  const bytes=await readFile(path.join(folder,file.name));
  if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Case asset differs from actual capture: '+file.name);
  files.set(file.name,file);await writeFile(path.join(siteRoot,'samples/task-cases',file.name),bytes);
 }
 await writeFile(path.join(siteRoot,'samples/task-cases/case-manifest.json'),manifestBytes);
 const filename=name=>{if(!files.has(name))throw Error('Missing case download: '+name);return fileUrl(name);};
 const imageFor=(runName)=>{const run=runs.get(runName);if(!run?.svg)throw Error('Missing case figure: '+runName);return filename(run.svg);};
 function figure(runName,en,compact=false){
  const label=labels[runName][en?1:0],src=imageFor(runName);
  return `<figure class="case-figure${compact?' case-figure-compact':''}"><a class="case-sheet-preview" href="${src}" aria-label="${escape(label)}"><img src="${src}" alt="${escape(label)}" width="1200" height="1600" loading="lazy" decoding="async"></a><figcaption>${escape(label)} · <a href="${src}">${en?'Open the complete sheet':'打开完整谱页'}</a></figcaption></figure>`;
 }
 function table(columns,rows,caption){return `<div class="reading-table" role="region" tabindex="0" aria-label="${escape(caption)}"><table><caption>${escape(caption)}</caption><thead><tr>${columns.map(x=>`<th scope="col">${escape(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${escape(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
 function results(id,en){
  if(id==='game-midi')return table(en?['Preset / setting','Shift (semitones)','Input → output','Unmatched']:['预设与设置','整体移调（半音）','输入 → 输出','未匹配'],Object.keys(labels).filter(k=>runs.get(k)?.kind==='game').map(name=>{const r=runs.get(name);return[labels[name][en?1:0],r.transposeSemitones,`${r.sourceNoteCount} → ${r.outputNoteCount}`,r.unmatched];}),en?'Actual results for the same 13-note teaching MIDI':'同一份13音教学MIDI的实际生成结果');
  if(id==='piano-midi'){const r=runs.get('piano-grand-staff');return table(en?['Check','Observed result']:['检查项','实际结果'],en?[['Input / output notes',`${r.sourceNoteCount} / ${r.outputNoteCount}`],['Exported MIDI voices',evidence.readback.piano.voices],['Staff split','C4 = MIDI 60'],['Files','SVG, MusicXML, MIDI, ZIP']]:[['输入 / 输出音符',`${r.sourceNoteCount} / ${r.outputNoteCount}`],['导出MIDI声部',evidence.readback.piano.voices],['高低音分界','C4 = MIDI 60'],['文件','SVG、MusicXML、MIDI、ZIP']],en?'Checked from the actual downloaded files':'从实际下载文件读回的结果');}
  const r=evidence.readback.correction;
  return table(en?['Check','Before','After']:['检查项','修改前','修改后'],en?[['Third-note MIDI pitch',r.beforePitch,r.afterPitch],['Total notes',r.totalNotes,r.totalNotes],['Start / duration (seconds)','1.60 / 0.70','1.60 / 0.70']]:[['第三个音的MIDI音高',r.beforePitch,r.afterPitch],['总音符数',r.totalNotes,r.totalNotes],['开始 / 持续（秒）','1.60 / 0.70','1.60 / 0.70']],en?'One deliberately misplaced note; timing and other pitches were preserved':'只修正一个人为设置的错音，起止与其他音高保持');
 }
 const pages=[],imagesByUrl=new Map();
 for(const item of copy.cases){
  const def=definitions[item.id];if(!def)throw Error('Unexpected task case');
  for(const lang of ['zh','en']){
   const text=item[lang],en=lang==='en',url=text.path,images=def.figures.map(imageFor);
   // Page maintenance does not change the date of the captured example results.
   const modified=en?'2026-11-10':def.modified??evidence.date;
   const updated=modified===evidence.date?'':` · ${en?'Updated':'更新'} <time datetime="${modified}">${modified}</time>`;
   const ctaUrl=item.id==='game-midi'?'/#upload-game':item.id==='piano-midi'?'/#upload-piano':'/#upload';
   const ctaLabel=item.id==='game-midi'?(en?'Choose MIDI for a game score':'进入游戏谱，选择 MIDI'):item.id==='piano-midi'?(en?'Choose MIDI for a piano score':'进入钢琴谱，选择 MIDI'):(en?'Open the workspace':'打开工作台');
   const related=copy.cases.filter(c=>c.id!==item.id).map(c=>`<li><a href="${c[lang].path}">${escape(c[lang].title)}</a></li>`).join('');
   const downloads=def.downloads.map(name=>`<li><a href="${filename(name)}" download>${escape(name)}</a> <small>${(files.get(name).bytes/1024).toFixed(1)} KiB</small></li>`).join('');
   const downloadShortcut=item.id==='game-midi'?`<p><a class="reading-cta" href="#downloads">${en?'Download sample MIDI, score ZIPs and key maps':'下载示例 MIDI、谱包与键位表'} ↓</a></p>`:'';
   const body=`<nav class="breadcrumbs" aria-label="${en?'Breadcrumb':'面包屑'}"><a href="/">${en?'Home':'首页'}</a> / <a href="${en?'/en/guides.html':'/guides.html'}">${en?'Examples and guides':'阅读指南'}</a></nav><article class="reading-article case-article"><header><div class="reading-eyebrow">${en?'Worked example · original teaching material':'操作实例 · 自制教学素材'}</div><h1>${escape(text.title)}</h1><p class="article-meta">${en?'Astrune · Published':'星弦 · 发布'} <time datetime="${evidence.date}">${evidence.date}</time>${updated}</p><p class="article-answer">${escape(text.intro)}</p>${downloadShortcut}</header><h2>${en?'Inspect the actual output':'先看实际生成结果'}</h2>${results(item.id,en)}<p>${en?'These are downloaded results from the current browser workflow using authored MIDI. They are not real-song transcription accuracy scores or in-game performance validation.':'这些结果由自制MIDI在当前浏览器工作台实际生成、下载并核对；不代表真实歌曲转录准确率或游戏内演奏验证。'}</p>${def.figures.map(name=>figure(name,en)).join('')}${item.id==='octave-correction'?`<audio class="reading-audio" controls preload="none" src="${filename('octave-reference.wav')}">${en?'Synthetic reference melody':'合成参考旋律'}</audio><p class="article-meta">${en?'Reference: synthesized sine tones, not a recorded instrument.':'参考音采用合成正弦音，不是真实乐器录音。'}</p>`:''}<section id="downloads"><h2>${en?'Download the input and results':'下载输入与结果'}</h2><ul class="case-downloads">${downloads}</ul></section><section id="steps"><h2>${en?'Try the same workflow':'照着做一次'}</h2><ol class="case-steps">${text.steps.map(s=>`<li><h3>${escape(s.title)}</h3><p>${escape(s.text)}</p></li>`).join('')}</ol></section><section><h2>${en?'What still needs review':'仍需检查什么'}</h2>${text.limits.map(s=>`<p>${escape(s)}</p>`).join('')}</section><section class="reading-faq"><h2>${en?'Questions':'常见问题'}</h2>${text.faq.map(f=>`<details><summary>${escape(f.question)}</summary><p>${escape(f.answer)}</p></details>`).join('')}</section><section><h2>${en?'Continue with another example':'继续查看实例'}</h2><ul class="related-list">${related}<li><a href="${def.zhGuide}">${en?'Detailed guide (Chinese)':'详细操作指南'}</a></li></ul></section><p class="article-meta">${en?'Input MIDI and synthetic reference audio are original teaching files released under CC0. Software and artwork retain their existing licenses.':'输入MIDI与合成参考音是自制教学文件，按CC0提供；软件和设计素材仍适用各自原许可。'} <a href="${prefix}LICENSE.txt">${en?'License':'素材许可'}</a> · <a href="${prefix}case-manifest.json">${en?'Input/output manifest and checksums':'输入输出清单与校验值'}</a></p><p><a class="reading-cta" href="${ctaUrl}">${escape(ctaLabel)} →</a></p></article>`;
   const author={'@type':'Organization',name:'星弦 · Astrune',url:origin+'/'};
   pages.push({url,title:text.title,description:text.description,body,modified,language:en?'en':'zh-CN',alternateUrls:{'zh-CN':item.zh.path,en:item.en.path,'x-default':item.zh.path},structured:[{'@type':'Article',headline:text.title,description:text.description,inLanguage:en?'en':'zh-CN',datePublished:evidence.date,dateModified:modified,mainEntityOfPage:origin+url,author,publisher:author,image:images.map(src=>origin+src)}]});
   imagesByUrl.set(url,images);
  }
 }
 const listings=en=>`<ul class="related-list">${copy.cases.map(c=>`<li><a href="${c[en?'en':'zh'].path}">${escape(c[en?'en':'zh'].title)}</a></li>`).join('')}</ul>`;
 const preview=slug=>{
  const id=guideCases[slug];if(!id)return '';
  const item=copy.cases.find(c=>c.id===id),name=definitions[id].figures.at(-1);
  imagesByUrl.set('/guides/'+slug+'.html',[imageFor(name)]);
  return `<section class="case-inline"><h2>看一份实际生成的结果</h2>${figure(name,false,true)}<p><a href="${item.zh.path}">${escape(item.zh.title)} →</a></p><p class="article-meta">附自制输入、实际下载文件与对照结果，可按步骤复做。</p></section>`;
 };
 return{pages,imagesByUrl,listings,preview,date:evidence.date};
}
