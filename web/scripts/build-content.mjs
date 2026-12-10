import {readFile,writeFile,mkdir,readdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {generateComplexCase} from './build-complex-case.mjs';
import {generateTaskCases} from './build-task-cases.mjs';
import {generateJianpuExample} from './build-jianpu-example.mjs';

const web=fileURLToPath(new URL('..',import.meta.url));
const content=path.join(web,'content'),site=path.join(web,'site');
const origin='https://asavingtoken.com';
// Reviewed fixed icon bytes; fail closed if an asset changes without review.
const iconFiles=new Map([
  ['favicon.ico','9712b0de3d7f2535fc3886af94cccb3f283401b5da06a7c6a55fd87f6564db7d'],
  ['astrune-favicon-v3.ico','9712b0de3d7f2535fc3886af94cccb3f283401b5da06a7c6a55fd87f6564db7d'],
  ['astrune-icon-32-v3.png','bf6ef2742c6b25a9a197842e5132b5c1916528953e68eb1458afc9da6175505e'],
  ['apple-touch-icon-v3.png','82c659678cf8008fb1e4fb7d698f8f07173617a3c9bf64dae54ff25a2eff8fe5'],
  ['astrune-icon-192-v3.png','65705109275f33f6f28b43ef16d16654c43e3ea9811b7346b2170055a70930b0'],
  ['astrune-icon-512-v3.png','2a8d1e30479fbfc7f5fb5a5b287832371d7ce7d86f44b9c80433bec6655cc224'],
  ['site.webmanifest','70551fe91207038cb4f25802fd1826e1ff969b6efad4edfa1d7b944ecf3b877a']
]);
const iconLinks='<link rel="icon" href="/astrune-favicon-v3.ico" type="image/x-icon" sizes="16x16 32x32 48x48 256x256"><link rel="icon" href="/astrune-icon-32-v3.png" type="image/png" sizes="32x32"><link rel="icon" href="/astrune-icon-192-v3.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/apple-touch-icon-v3.png" sizes="180x180"><link rel="manifest" href="/site.webmanifest">';

// Keep search titles concise while preserving the full evidence-page headings.
const searchTitles=new Map([
  ['/en/examples/guitar-transcription.html','Guitar Audio to MIDI: Solos, Chords and Missing Notes'],
  ['/en/examples/game-midi.html','MIDI to Genshin and Sky Sheet Music'],
]);
const published='2026-10-31';
const refreshed='2026-11-01';
const taskPageUpdated='2026-11-07';
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const jsonLd=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const articlePath=slug=>`/guides/${slug}.html`;
const organization={'@type':'Organization','@id':origin+'/#publisher',name:'星弦 · Astrune',url:origin+'/'};
let articles=[],stylesheet='',taskCases,jianpuExample;

function table(data){
  return `<div class="reading-table" tabindex="0" role="region" aria-label="${escape(data.caption)}"><table><caption>${escape(data.caption)}</caption><thead><tr>${data.columns.map(c=>`<th scope="col">${escape(c)}</th>`).join('')}</tr></thead><tbody>${data.rows.map(row=>`<tr>${row.map(c=>`<td>${escape(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function breadcrumbs(items){
  return `<nav class="breadcrumbs" aria-label="面包屑"><ol>${items.map((item,index)=>`<li>${index===items.length-1?escape(item.name):`<a href="${escape(item.url)}">${escape(item.name)}</a>`}</li>`).join('')}</ol></nav>`;
}
function documentPage(page){
  const html=documentPageMarkup(page);
  // Carry the chosen reading language only on workspace anchors, retaining their task hash.
  return page.language==='en'?html.replace(/(<a\b[^>]*?\bhref=")\/(#[^"]*)?"/g,(_match,prefix,hash='')=>`${prefix}/?lang=en${hash}"`):html;
}
function documentPageMarkup({title,description,url,body,language='zh-CN',structured=[],alternates=false,alternateUrls}){
  const english=language==='en';
  const titleForSearch=searchTitles.get(url)??title;
  const alternateLinks=alternateUrls??(alternates?{'zh-CN':'/mp3-to-midi.html',en:'/en/mp3-to-midi.html','x-default':'/mp3-to-midi.html'}:null);
  const alternateMarkup=alternateLinks?Object.entries(alternateLinks).map(([lang,href])=>`<link rel="alternate" hreflang="${escape(lang)}" href="${origin}${escape(href)}">`).join(''):'';
  const otherLanguageUrl=alternateUrls?.[english?'zh-CN':'en']??(alternates?(english?'/mp3-to-midi.html':'/en/mp3-to-midi.html'):(english?'/guides.html':'/en/guides.html'));
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#ffffff"><title>${escape(titleForSearch)}｜星弦 · Astrune</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${origin}${url}">${iconLinks}<meta name="robots" content="index,follow,max-image-preview:large"><meta property="og:type" content="${url.startsWith('/guides/')?'article':'website'}"><meta property="og:title" content="${escape(titleForSearch)}"><meta property="og:description" content="${escape(description)}"><meta property="og:url" content="${origin}${url}"><meta property="og:site_name" content="星弦 · Astrune"><meta property="og:locale" content="${english?'en_US':'zh_CN'}">${alternateMarkup}<link rel="stylesheet" href="${stylesheet}"><script type="application/ld+json">${jsonLd({'@context':'https://schema.org','@graph':[organization,...structured]})}</script></head><body><a class="skip-link" href="#reading-main">${english?'Skip to content':'跳到正文'}</a><header class="reading-header"><a class="reading-brand" href="/" aria-label="星弦 Astrune 首页">星弦 <span>·</span> <em lang="en">Astrune</em></a><nav aria-label="${english?'Main navigation':'主导航'}"><a href="/">${english?'Workspace':'工作台'}</a><a href="${english?'/en/guides.html':'/guides.html'}"${url===(english?'/en/guides.html':'/guides.html')?' aria-current="page"':''}>${english?'Examples and guides':'阅读指南'}</a><a href="${otherLanguageUrl}" lang="${english?'zh-CN':'en'}">${english?'中文':'English'}</a></nav></header><main id="reading-main" class="reading-wrap">${body}</main><footer class="reading-footer"><span>星弦 · Astrune</span><nav aria-label="${english?'Footer':'页尾导航'}"><a href="${english?'/en/mp3-to-midi.html':'/mp3-to-midi.html'}">${english?'MP3 to MIDI':'MP3转MIDI'}</a><a href="${english?'/en/guides.html':'/guides.html'}">${english?'Examples and guides':'阅读指南'}</a><a href="/examples/eight-notes.html"${english?' hreflang="zh-CN"':''}>${english?'Eight-note example (in Chinese)':'公开示例'}</a><a href="/">${english?'Open workspace':'打开工作台'}</a></nav></footer></body></html>\n`;
}
const breadcrumbSchema=items=>({'@type':'BreadcrumbList',itemListElement:items.map((item,index)=>({'@type':'ListItem',position:index+1,name:item.name,item:origin+item.url}))});
const reviewedSectionLinks=new Set(['/examples/game-midi.html','/examples/piano-midi.html','/guides/mp3-to-jianpu.html#tonic-example','/examples/guitar-transcription.html','/en/examples/guitar-transcription.html','/examples/eight-notes.html','/guides/mp4-to-mp3.html']);
function sectionLinks(links=[]){
  if(!links.length)return '';
  return `<ul class="related-list">${links.map(link=>{
    if(!reviewedSectionLinks.has(link.href)||!link.label)throw new Error('Unexpected section link');
    return `<li><a href="${escape(link.href)}">${escape(link.label)}</a>${link.description?`<p>${escape(link.description)}</p>`:''}</li>`;
  }).join('')}</ul>`;
}
const sectionHtml=(section,extraHtml='')=>`<section id="${escape(section.id)}"><h2>${escape(section.heading)}</h2>${section.paragraphs.map(p=>`<p>${escape(p)}</p>`).join('')}${section.steps?`<ol>${section.steps.map(s=>`<li>${escape(s)}</li>`).join('')}</ol>`:''}${section.table?table(section.table):''}${sectionLinks(section.links)}${extraHtml}</section>`;
const toc=(sections,css)=>`<${css==='toc-mobile'?'details':'aside'} class="${css}" aria-label="文章目录">${css==='toc-mobile'?'<summary>本文目录</summary>':'<strong>本文目录</strong>'}<ol>${sections.map(s=>`<li><a href="#${escape(s.id)}">${escape(s.heading)}</a></li>`).join('')}<li><a href="#questions">常见问题</a></li><li><a href="#related">继续阅读</a></li></ol></${css==='toc-mobile'?'details':'aside'}>`;

function articlePage(article){
  const created=article.published??published,updated=article.updated??created;
  const url=articlePath(article.slug),items=[{name:'首页',url:'/'},{name:'阅读指南',url:'/guides.html'},{name:article.primaryKeyword,url}];
  const count=JSON.stringify(article).match(/[\u3400-\u9fff]/g)?.length??0;
  const sample=['mp3-to-midi','fix-automatic-transcription'].includes(article.slug)?'<section class="reading-note"><h2>查看一份实际运行的短样例</h2><p>这里保留此前服务端版本实际运行的6.4秒八音MP3、原始事件和校订后MIDI。当前工作台已改为本浏览器处理，预测可能与这份历史记录不同。它展示校订流程，不代表真实歌曲的识别准确率。</p><a href="/examples/eight-notes.html">对照输入、原始音符与校订后MIDI →</a></section>':'';
  const related=article.relatedLinks.map(link=>{
    if(link.href){if(!['/examples/eight-notes.html','/examples/guitar-transcription.html'].includes(link.href))throw new Error('Unexpected public example link');return `<li><a href="${link.href}">${escape(link.label)}</a></li>`;}
    if(!articles.some(row=>row.slug===link.slug))throw new Error('Unknown related article: '+link.slug);
    return `<li><a href="${articlePath(link.slug)}">${escape(link.label)}</a></li>`;
  }).join('');
  const categoryCtas={'song-to-piano-sheet-music':'/#upload-piano','song-to-guzheng-score':'/#upload-guzheng','mp3-to-jianpu':'/#upload-guzheng','song-to-game-sheet':'/#upload-game'};
  if(categoryCtas[article.slug]&&article.nextStep.href!==categoryCtas[article.slug])throw new Error('Category CTA differs from reviewed route');
  const cta=categoryCtas[article.slug]??(article.slug==='mp4-to-mp3'?'/#mp4-to-mp3':article.slug==='download-sheet-music'?'/':'/#upload');
  const nextAction=article.slug==='audio-to-sheet-music'
    ? '<nav aria-label="选择生成结果"><ul class="related-list"><li><a class="reading-cta" href="/#upload-game">制作游戏按键谱 →</a></li><li><a class="reading-cta" href="/#upload-piano">制作钢琴谱 →</a></li><li><a class="reading-cta" href="/#upload-guzheng">制作古筝简谱 →</a></li><li><a class="reading-cta" href="/#upload">只需要 MIDI →</a></li></ul></nav>'
    : `<a class="reading-cta" href="${cta}">${escape(article.nextStep.label)} →</a>`;
  const body=`${breadcrumbs(items)}<div class="article-grid"><article class="reading-article"><header><div class="reading-eyebrow">原曲与校订 / 实用指南</div><h1>${escape(article.title)}</h1><div class="article-meta"><span>作者：星弦</span><span>发布：<time datetime="${created}">${created}</time></span><span>更新：<time datetime="${updated}">${updated}</time></span><span>约${Math.max(3,Math.ceil(count/400))}分钟</span></div><p class="article-answer">${escape(article.answer)}</p></header>${toc(article.sections,'toc-mobile')}${article.sections.map(section=>sectionHtml(section,article.slug==='mp3-to-jianpu'&&section.id==='tonic-example'?jianpuExample.markup:'')).join('')}${taskCases.preview(article.slug)}${sample}${['mp3-to-midi','fix-automatic-transcription','audio-to-sheet-music'].includes(article.slug)?'<section class="reading-note"><h2>真人吉他和弦转录实测</h2><p>四段带逐音参考的真人录音，公开漏音、多余音和固定留出测试。原始WAV与预测可下载，不以输出音符数量代表准确率。</p><a href="/examples/guitar-transcription.html">查看吉他录音转MIDI实测 →</a></section>':''}<section id="questions" class="reading-faq"><h2>常见问题</h2>${article.faq.map(f=>`<details><summary>${escape(f.question)}</summary><p>${escape(f.answer)}</p></details>`).join('')}</section><section id="related"><h2>继续阅读</h2><ul class="related-list">${related}<li><a href="/mp3-to-midi.html">MP3转MIDI：输入范围、步骤与下载示例</a></li></ul></section><section class="article-next"><p>${escape(article.nextStep.text)}</p>${nextAction}</section></article>${toc(article.sections,'article-toc')}</div>`;
  return documentPage({title:article.title,description:article.description,url,body,structured:[breadcrumbSchema(items),{'@type':'Article',headline:article.title,description:article.description,mainEntityOfPage:origin+url,inLanguage:'zh-CN',datePublished:created,dateModified:updated,author:organization,publisher:organization}]});
}

function taskPage(english=false){
  const title=english?'MP3 to MIDI in your browser: transcribe and download':'MP3转MIDI工具：本机转录、校对与下载';
  const description=english?'Convert MP3 to MIDI locally in your browser. Review and edit the detected notes, then download MIDI. Audio stays on your device. See real test results.':'在星弦选择MP3等本机音频，生成并校对音符，通过下载与保存获取MIDI。音频不上传服务器，附输入限制、实际操作和真人录音实测。';
  const url=english?'/en/mp3-to-midi.html':'/mp3-to-midi.html';
  const items=[{name:english?'Home':'首页',url:'/'},{name:english?'MP3 to MIDI':'MP3转MIDI',url}];
  const sections=english?[
    {id:'workflow',heading:'From an MP3 recording to an editable MIDI file',paragraphs:['MP3 is recorded sound. MIDI contains note events and needs an instrument to make sound. A conversion does not keep the original singing voice or automatically produce a complete arrangement.'],steps:['Open Audio and notes and choose a local audio file. You can change the interface language to English, Español or 中文.','Select a short range and click Convert to MIDI. Astrune transcribes on this device and keeps the raw result separately.','Use Edit notes to check pitches, octaves and timing against the recording. Set tempo and meter deliberately: the 120 BPM fallback is not detected tempo.','After changing notes or settings, generate again. Open Download and save, then Download MIDI. Use Back up project to keep an editable project copy.']},
    {id:'scope',heading:'Input limits and processing',paragraphs:['Audio is processed in this browser and is not uploaded. The input limit is 128 MiB and 600 seconds per audio file. You can transcribe up to 600 seconds at once. Components download on first use, and speed depends on your device. Projects are stored in this browser; clearing site data removes them. Download a project package for backup.','Start with a clear single instrument or solo voice that you have permission to use. Transcription may miss notes or confuse octaves, and this local model does not output pitch-bend curves. Dense mixes and complete multitrack recovery are not guaranteed. MIDI contains the generated notes; changing notes or settings requires generation again before downloading. Not every browser or device has been verified.']},
    {id:'example',heading:'Choose an example for the question you want to check',paragraphs:['These two public records serve different purposes. Both were measured on October 31, 2026; this page update does not rerun either test.'],links:[
      {href:'/en/examples/guitar-transcription.html',label:'Real guitar: inspect browser transcription errors and data',description:'Four annotated GuitarSet microphone recordings show missed notes, extra notes and downloadable predictions, with one original WAV mirrored. The Windows Chrome headless measurements bind the research scripts and device recorded on October 31, 2026. They do not verify every later website build or establish overall transcription accuracy.'},
      {href:'/examples/eight-notes.html',label:'Eight-note tutorial: follow correction and export (中文)',description:'An earlier server-version run from October 31, 2026 preserves a self-generated 6.4-second MP3 with eight known notes, raw events and corrected MIDI. The current workspace processes audio locally, so its raw predictions can differ. Use this historical record to understand correction and export, not real-song accuracy.'},
    ]},
  ]:[
    {id:'workflow',heading:'从MP3到可编辑MIDI，具体怎样做？',paragraphs:['MP3保存声音，MIDI保存音符演奏信息。把MP3转成MIDI，是先识别音高与时间，再校订和导出；它不会保留原唱的声音，也不等于自动完成钢琴双手编配。'],steps:['进入“1 原曲与校对”，选择本机音频并确认使用这个文件。','选择一段清楚的乐句，点击“一键转为 MIDI”。系统在本机转录，另行保留原始结果。','从“编辑音符”进入校对，对照原录音检查音高、八度、起点与时长。乐谱设置中的120 BPM只是缺少来源速度时的默认值，需要自行核对。','音符或设置改动后重新生成，点击“下载与保存”→“下载 MIDI”。需要以后继续编辑时，另存一份“备份原工程”。']},
    {id:'scope',heading:'先看输入范围与处理方式',paragraphs:['文件在本浏览器读取、转录与生成，不上传服务器。音频导入上限128 MiB、最长600秒，单次转录片段最多600秒。首次按需下载组件，速度取决于设备；工程保存在本浏览器，清除网站数据会移除，下载工程包可备份。','请从有权使用的清楚单乐器或单人声片段开始。原始预测可能有漏音、多余短音或八度错误，需要对照检查，本地模型不输出弯音曲线。生成结果要对照原录音核对速度与拍号，默认排版速度不是自动测速；没有对所有设备作兼容承诺。']},
    {id:'example',heading:'按用途查看两份公开记录',paragraphs:['想了解转录会错在哪里，先看真人吉他；想照着学习校订与导出，再看八音教学。两份记录的运行日期均为2026-10-31，本次页面更新没有重跑测试。'],links:[
      {href:'/examples/guitar-transcription.html',label:'真人吉他：检查浏览器测试中的漏音、多余音与数据',description:'四段带标注的GuitarSet麦克风录音，公开预测与参考数据，并提供其中一份原始WAV。2026-10-31的Windows Chrome无头浏览器测量绑定当时的研究脚本与设备，不代表之后每个网站版本均已复跑，也不是产品整体准确率。'},
      {href:'/examples/eight-notes.html',label:'八音教学：对照历史转录后的校订与导出',description:'2026-10-31的历史服务端版本处理了自制6.4秒八音MP3，输入、原始事件与校订后MIDI均可下载。当前工作台在本浏览器处理，原始预测可能不同；这份单声部合成例用于核对流程，不代表真实歌曲准确率。'},
    ]},
  ];
  const body=`${breadcrumbs(items)}<article class="reading-article"><header><div class="reading-eyebrow">${english?'Audio → notes → MIDI':'音频 → 音符 → MIDI'}</div><h1>${escape(title)}</h1><p class="article-answer">${english?'Choose a short MP3, transcribe locally, correct the notes and export MIDI. Keep the raw result and review the output before using it in a DAW.':'MP3可先转录成音符，校订后导出MIDI。先检查音高与时间，再确认速度；不是修改文件后缀。'}</p><p><a class="reading-cta" href="/#upload">${english?'Choose local audio in the workspace':'选择原曲，开始本机校订'} →</a></p><p class="article-meta">${english?'English, Spanish and Chinese interface. Audio and files are processed on your device.':'本浏览器处理 · 单次片段最多600秒 · 下载前核对音符与速度'}</p><p class="article-meta">${english?'Page updated':'页面更新'} <time datetime="${taskPageUpdated}">${taskPageUpdated}</time></p></header>${sections.map(section=>sectionHtml(section)).join('')}<ul class="sample-downloads"><li><a href="/examples/eight-notes.html">${english?'Open the historical eight-note tutorial (中文)':'打开历史八音教学与输入输出对照'} →</a></li><li><a href="/samples/eight-notes/eight-notes.mp3" download>${english?'Historical eight-note MP3':'下载历史八音MP3'}</a></li><li><a href="/samples/eight-notes/eight-notes-corrected.mid" download>${english?'Eight-note corrected MIDI':'下载八音校订后MIDI'}</a></li></ul><section><h2>${english?'What should you read next?':'下一步需要什么？'}</h2><ul class="related-list"><li><a href="${english?'/en/examples/guitar-transcription.html':'/examples/guitar-transcription.html'}">${english?'Guitar audio to MIDI: four annotated recordings and reproducible results':'真人吉他转MIDI：四段带标注录音与可复现数据'}</a></li><li><a href="/guides/mp3-to-midi.html">${english?'Detailed MP3-to-MIDI workflow (中文)':'MP3转MIDI完整操作与导出检查'}</a></li><li><a href="/guides/fix-automatic-transcription.html">${english?'Correct pitch, octaves and timing (中文)':'自动扒谱不准：按音高、八度和节奏逐项校订'}</a></li><li><a href="/guides/audio-to-sheet-music.html">${english?'Create readable sheet music (中文)':'还需要可读乐谱：转谱与MIDI的区别'}</a></li></ul></section></article>`;
  return documentPage({title,description,url,body,language:english?'en':'zh-CN',alternates:true,structured:[breadcrumbSchema(items),{'@type':'WebPage',url:origin+url,name:title,inLanguage:english?'en':'zh-CN',dateModified:taskPageUpdated},{'@type':'SoftwareApplication',name:'星弦 · Astrune',applicationCategory:'MultimediaApplication',operatingSystem:'Web browser',url:origin+'/',description}]});
}

async function examplePage(){
  const sampleRoot=path.join(content,'public-example');
  const receipt=JSON.parse(await readFile(path.join(sampleRoot,'verification.json'),'utf8'));
  if(receipt.status!=='PASS_PUBLIC_API_TRANSCRIPTION_CORRECTION_MIDI_EXPORT')throw new Error('Public example lacks a verified workflow');
  if(receipt.midiReadback?.status!=='PASS_STRUCTURAL_NOTE_READBACK')throw new Error('Public example MIDI readback is missing');
  for(const file of receipt.files){
    if(!/^[a-z0-9.-]+$/.test(file.name))throw new Error('Unexpected bound example path');
    const bytes=await readFile(path.join(sampleRoot,file.name));
    if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw new Error('Public example bytes changed: '+file.name);
  }
  const reference=JSON.parse(await readFile(path.join(sampleRoot,'reference-notes.json'),'utf8'));
  const raw=JSON.parse(await readFile(path.join(sampleRoot,'raw-notes.json'),'utf8'));
  const url='/examples/eight-notes.html',title='公开示例：6.4秒MP3怎样校订并导出MIDI';
  const items=[{name:'首页',url:'/'},{name:'MP3转MIDI',url:'/mp3-to-midi.html'},{name:'八音公开示例',url}];
  const rows=reference.expectedNotes.map((note,index)=>[String(index+1),String(note.pitch),note.startSec.toFixed(2),note.durationSec.toFixed(2)]);
  const rawRows=raw.notes.map((note,index)=>[String(index+1),String(note.pitch),note.startSec.toFixed(3),note.durationSec.toFixed(3)]);
  const files=receipt.files.map(file=>`<li><a href="/samples/eight-notes/${escape(file.name)}" download>${escape(file.name)}</a> · ${file.bytes.toLocaleString('en-US')}字节<details><summary>SHA-256</summary><p class="hash-detail">${file.sha256}</p></details></li>`).join('');
  const body=`${breadcrumbs(items)}<article class="reading-article"><h1>${title}</h1><p class="article-answer">这是一份可复现的流程示例：自制MP3经过实际转录，再按已知音符校订，由星弦导出MIDI。</p><p class="article-meta">运行日期：<time datetime="${receipt.capturedAtUTC}">${published}</time> · CC0-1.0 · 单声部合成音</p><audio class="reading-audio" controls preload="metadata" src="/samples/eight-notes/eight-notes.mp3">可<a href="/samples/eight-notes/eight-notes.mp3">下载MP3</a>试听。</audio><h2>先说明这份示例能证明什么</h2><p>音频由本次自行生成的八个正弦音构成，长6.4秒，节拍75 BPM、4/4。它没有人声、和弦、混响或多乐器。这份历史记录在当时的服务端版本实际处理MP3，得到${receipt.rawNotes}个原始音符事件，再按生成时的参考参数校订为${receipt.correctedNotes}个音符，确认速度与拍号并导出156字节的MIDI文件。</p><p>音高、起点与时长以已知生成参数为参考，并非由模型自动准确还原的承诺。没有进行真人听审；不能把这次结果当作真实乐器、混音或完整歌曲的准确率。私人歌曲没有用于本页，也没有发布到网站。下载数据保留当时的运行记录，不把它作为当前本地版本的原始预测；浏览器解码和运行时差异可能改变结果。</p><h2>参考音符与校订目标</h2>${table({caption:'音高使用MIDI编号；时间单位为秒',columns:['序号','音高','开始','持续'],rows})}<h2>历史版本实际返回的原始事件</h2><p>下面保留原始预测的音高与时间。校订没有覆盖原始快照，而是在新的分支中更新音符，再保存固定导出版本。</p>${table({caption:'原始转录事件；不等于已通过音乐质量验收',columns:['序号','音高','开始','持续'],rows:rawRows})}<h2>校订与导出做了什么</h2><ol><li>从只读原始快照创建校订分支，保留原始预测。</li><li>依照上表，逐项确认八个音的音高、开始时间与持续时间；采用已知生成参数，而不是假称模型完成了人工判断。</li><li>确认75 BPM与4/4，保存校订版本并导出固定MIDI。</li><li>当时下载结果后，检查了标准MIDI文件结构及音符数据；当前版本在本浏览器生成并下载。改工程后需要重新导出，下载的旧文件不会自动更新。</li></ol><h2>下载输入、数据与输出</h2><ul class="related-list">${files}</ul><p>本页自制音频和教学数据采用<a href="https://creativecommons.org/publicdomain/zero/1.0/" rel="noreferrer">CC0-1.0</a>提供。它们不包含第三方录音；模型与软件本身的许可不由此改变。</p><h2>照着做一次</h2><p>下载示例MP3，通过工作台原曲入口在本浏览器读取，选择0—6.4秒进行本机转录。按参考表校对并核对速度拍号后重新“一键转为 MIDI”，从“下载与保存”选择“下载 MIDI”。不同环境或模型版本可能产生不同原始预测，请保留自己的原始结果。</p><p><a class="reading-cta" href="/#upload">打开工作台，选择本机示例 →</a></p><ul class="related-list"><li><a href="/guides/mp3-to-midi.html">MP3转MIDI完整操作</a></li><li><a href="/guides/fix-automatic-transcription.html">错音、八度与节奏的校订顺序</a></li></ul></article>`;
  return documentPage({title,description:'下载自制八音MP3、参考音符、实际转录事件与校订后MIDI，核对星弦的输入、校订和固定版本导出流程。单声部教学示例，不代表真实歌曲准确率。',url,body,structured:[breadcrumbSchema(items)]});
}

export function homeFallback(){
  return `<div class="reading-fallback"><h1>星弦：MP3转MIDI与音符校订</h1><p>在浏览器选择本机MP3等音频，先保留原始转录，再对照录音校订音高与时间，确认速度后在本机生成并下载固定版本MIDI，也可继续制作钢琴、古筝或游戏谱。</p><p>音频不上传服务器：导入限128 MiB、600秒，单次转录片段最多600秒，速度取决于设备。工程保存在本浏览器，清除网站数据会移除；下载工程包可备份。请选有权使用的清楚单乐器或单人声片段，结果需要校订。</p><p>正在打开本机工作台。互动编辑需要JavaScript，下面的指南和示例无需JavaScript也能阅读。</p><nav aria-label="开始与阅读"><a href="/mp3-to-midi.html">MP3转MIDI说明</a><a href="/guides.html">阅读指南</a><a href="/examples/eight-notes.html">输入与输出示例</a><a href="/examples/guitar-transcription.html">真人吉他转录实测</a><a href="/en/guides.html" lang="en">English guides and examples</a></nav><h2>从选择文件到本机生成</h2><ol><li>在浏览器选择原曲并建立工程，选择短片段后点击“一键转为 MIDI”，在本机完成转录。</li><li>从“编辑音符”对照原录音校对；改动后重新生成。</li><li>从“下载与保存”下载MIDI，或进入游戏谱、钢琴谱、古筝谱生成对应谱面，试听后下载谱包或打印。</li></ol><h2>操作指南</h2><ul>${articles.map(article=>`<li><a href="${articlePath(article.slug)}">${escape(article.title)}</a></li>`).join('')}</ul><h2>可下载的操作实例</h2><p>下载教学MIDI和实际生成结果，对照配键、双谱表与单音校对，再尝试自己的文件。</p><ul><li><a href="/examples/game-midi.html">游戏配键实例：原神与光遇</a></li><li><a href="/examples/piano-midi.html">钢琴双谱表实例</a></li><li><a href="/examples/octave-correction.html">八度校对实例</a></li></ul></div>`;
}

export async function generateSeoContent(){
  const names=(await readdir(path.join(content,'articles'))).filter(name=>name.endsWith('.json')).sort();
  articles=await Promise.all(names.map(async name=>JSON.parse(await readFile(path.join(content,'articles',name),'utf8'))));
  const order=['mp3-to-midi','fix-automatic-transcription','audio-to-sheet-music','mp3-to-jianpu','song-to-piano-sheet-music','song-to-guzheng-score','song-to-game-sheet','download-sheet-music','mp4-to-mp3'];
  if(articles.length!==order.length||new Set(articles.map(a=>a.slug)).size!==order.length||articles.some(a=>!order.includes(a.slug)))throw new Error('Reviewed article inventory differs from expected URLs');
  articles.sort((a,b)=>order.indexOf(a.slug)-order.indexOf(b.slug));
  for(const article of articles){
    if(!/^[a-z0-9-]+$/.test(article.slug)||!article.title||!article.description||article.sections.length<3||article.faq.length<3||article.sections.some(s=>!Array.isArray(s.paragraphs)))throw new Error('Incomplete reviewed article');
    if(new Set(article.sections.map(s=>s.id)).size!==article.sections.length)throw new Error('Duplicate article anchor');
    for(const date of [article.published??published,article.updated??article.published??published])if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date).toISOString().slice(0,10)!==date)throw new Error('Invalid article date');
    if((article.updated??article.published??published)<(article.published??published))throw new Error('Article update predates publication');
  }
  await Promise.all(['assets','guides','en','examples','samples/eight-notes'].map(folder=>mkdir(path.join(site,folder),{recursive:true})));
  for(const [name,expectedHash] of iconFiles){
    const bytes=await readFile(path.join(content,'branding',name));
    if(createHash('sha256').update(bytes).digest('hex')!==expectedHash)throw new Error('Unreviewed icon bytes: '+name);
    await writeFile(path.join(site,name),bytes);
  }
  const css=await readFile(path.join(content,'reading.css'));
  stylesheet='/assets/reading-'+createHash('sha256').update(css).digest('hex').slice(0,16)+'.css';
  await writeFile(path.join(site,stylesheet.slice(1)),css);
  await copyFile(path.join(web,'src/assets/fonts/im-fell-english-italic-latin-v14.woff2'),path.join(site,'assets/im-fell-8fc678575e83868f.woff2'));
  await copyFile(path.join(web,'src/assets/fonts/IM-FELL-English-OFL.txt'),path.join(site,'assets/IM-FELL-English-OFL.txt'));
  for(const license of ['Inter-OFL.txt','Cormorant-Garamond-OFL.txt'])await copyFile(path.join(web,'src/assets/fonts',license),path.join(site,'assets',license));
  const sample=path.join(content,'public-example');
  for(const name of await readdir(sample)){
    if(!/^[a-z0-9.-]+$/.test(name))throw new Error('Unexpected sample filename');
    await copyFile(path.join(sample,name),path.join(site,'samples/eight-notes',name));
  }
  taskCases=await generateTaskCases({contentRoot:content,siteRoot:site});
  jianpuExample=await generateJianpuExample({contentRoot:content,siteRoot:site});
  taskCases.imagesByUrl.set('/guides/mp3-to-jianpu.html',jianpuExample.images);
  for(const article of articles)await writeFile(path.join(site,articlePath(article.slug).slice(1)),articlePage(article));
  const hub=`${breadcrumbs([{name:'首页',url:'/'},{name:'阅读指南',url:'/guides.html'}])}<section class="reading-hub"><div class="reading-eyebrow">使用与阅读</div><h1>从原曲到乐谱：按任务查找指南</h1><p>需要校对音符、制作游戏按键谱，还是把乐谱下载为可打印文件？按正在做的事选择指南。生成后先试听并核对，再保存成果。</p><p><a href="/guides/song-to-game-sheet.html">制作原神或光遇游戏按键谱</a>：选预设、检查移调和未匹配音。<br><a href="/guides/download-sheet-music.html">乐谱下载与打印</a>：分清谱包、MIDI、PDF与原工程备份。</p><p><a href="/mp3-to-midi.html">查看MP3转MIDI的输入范围与操作入口 →</a></p><ol class="guide-index">${articles.map((a,index)=>`<li><h2><a href="${articlePath(a.slug)}">${String(index+1).padStart(2,'0')} / ${escape(a.title)}</a></h2><p>${escape(a.description)}</p><small>星弦 · 更新 ${a.updated??a.published??published}</small></li>`).join('')}</ol><h2>可下载的操作实例</h2>${taskCases.listings(false)}<h2>真人录音实测</h2><p><a href="/examples/guitar-transcription.html">吉他录音转MIDI：四段独奏、和弦与漏音对照</a> · <a href="/en/examples/guitar-transcription.html" lang="en">Guitar audio to MIDI test</a></p><h2>先看公开示例</h2><p><a href="/examples/eight-notes.html">6.4秒八音MP3：输入、原始事件与校订后MIDI</a></p></section>`;
  await writeFile(path.join(site,'guides.html'),documentPage({title:'阅读指南：音频转MIDI、游戏谱与乐谱下载',description:'按任务查找星弦指南：MP3转MIDI、音符校对、钢琴双谱表、古筝简谱、原神与光遇按键谱、乐谱下载和打印PDF，附真实转录案例。',url:'/guides.html',body:hub}));
  await writeFile(path.join(site,'mp3-to-midi.html'),taskPage());
  await writeFile(path.join(site,'en/mp3-to-midi.html'),taskPage(true));
  await writeFile(path.join(site,'examples/eight-notes.html'),await examplePage());
  const complexCase=await generateComplexCase({siteRoot:site});
  for(const page of complexCase.pages){await mkdir(path.dirname(path.join(site,page.url.slice(1))),{recursive:true});await writeFile(path.join(site,page.url.slice(1)),documentPage(page));}
  for(const page of taskCases.pages){await mkdir(path.dirname(path.join(site,page.url.slice(1))),{recursive:true});await writeFile(path.join(site,page.url.slice(1)),documentPage(page));}
  await writeFile(path.join(site,'en/guides.html'),documentPage({title:'MIDI, piano and game sheet examples',description:'Explore MIDI-to-score examples for Genshin, Sky and piano, plus octave correction. Download teaching files and inspect the actual outputs.',url:'/en/guides.html',language:'en',body:`<section class="reading-hub"><h1>MIDI and sheet music: examples you can try</h1><p>Inspect the input, the generated score and the download before trying your own file. These teaching examples show the workflow and its limits.</p>${taskCases.listings(true)}<h2>Audio to MIDI</h2><ul class="related-list"><li><a href="/en/mp3-to-midi.html">MP3 to MIDI in your browser</a></li><li><a href="/en/examples/guitar-transcription.html">Four annotated guitar recordings: transcription results</a></li></ul></section>`}));
  const indexKey=process.env.ASTRUNE_INDEXNOW_KEY?.trim();
  if (indexKey) {
    if(!/^[a-zA-Z0-9-]{8,128}$/.test(indexKey))throw Error('Invalid public IndexNow key');
    await writeFile(path.join(site,indexKey+'.txt'),indexKey);
  }
  const urls=['/','/mp3-to-midi.html','/en/mp3-to-midi.html','/guides.html',...articles.map(a=>articlePath(a.slug)),'/examples/eight-notes.html',...complexCase.pages.map(page=>page.url),...taskCases.pages.map(page=>page.url),'/en/guides.html'];
  // Only substantial page changes advance lastmod; rebuilding does not refresh case results.
  const guidesUpdated=articles.map(article=>article.updated??article.published??published).sort().at(-1)??refreshed;
  const modified=new Map([['/','2026-11-03'],['/guides.html',guidesUpdated],['/mp3-to-midi.html',taskPageUpdated],['/en/mp3-to-midi.html',taskPageUpdated],['/examples/eight-notes.html',refreshed],...articles.map(a=>[articlePath(a.slug),a.updated??a.published??published])]);
  for(const page of taskCases.pages)modified.set(page.url,page.modified);
  for(const page of complexCase.pages)modified.set(page.url,page.modified);
  modified.set('/en/guides.html',taskCases.date);
  await writeFile(path.join(site,'sitemap.xml'),'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'+urls.map(url=>`  <url><loc>${origin}${url}</loc><lastmod>${modified.get(url)??published}</lastmod>${(taskCases.imagesByUrl.get(url)??[]).map(image=>`<image:image><image:loc>${origin}${image}</image:loc></image:image>`).join('')}</url>`).join('\n')+'\n</urlset>\n');
  await writeFile(path.join(site,'robots.txt'),'User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: '+origin+'/sitemap.xml\n');
  return {stylesheet,homeFallback:homeFallback(),urls,complexAssets:complexCase.assetsManifest,articles:articles.map(a=>({slug:a.slug,title:a.title}))};
}
