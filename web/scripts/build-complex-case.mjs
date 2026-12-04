import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const contentRoot=fileURLToPath(new URL('../content/complex-case/',import.meta.url));
const baseUrl='/samples/complex-guitar/';
const origin='https://asavingtoken.com';
const pageUrls={'zh-CN':'/examples/guitar-transcription.html',en:'/en/examples/guitar-transcription.html'};
const modified='2026-11-12';
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const assert=(condition,message)=>{if(!condition)throw new Error('Complex case: '+message);};
const pct=value=>{assert(Number.isFinite(value)&&value>=0&&value<=1,'invalid percentage');return (value*100).toFixed(2)+'%';};
const seconds=value=>{assert(Number.isFinite(value)&&value>=0,'invalid duration');return value.toFixed(2);};
const json=value=>JSON.stringify(value,null,2)+'\n';

function table(caption,columns,rows){
  return '<div class="reading-table" tabindex="0" role="region" aria-label="'+escape(caption)+'"><table><caption>'+escape(caption)+'</caption><thead><tr>'+columns.map(c=>'<th scope="col">'+escape(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(c=>'<td>'+escape(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function validateFinite(value){
  if(typeof value==='number')assert(Number.isFinite(value),'non-finite data');
  else if(Array.isArray(value))value.forEach(validateFinite);
  else if(value&&typeof value==='object')Object.values(value).forEach(validateFinite);
}
function validateData(data){
  assert(data.format==='astrune-public-guitar-case/1'&&data.status==='MEASURED_SMALL_COHORT','unverified case data');
  assert(data.source.license==='CC BY 4.0'&&data.source.licenseUrl==='https://creativecommons.org/licenses/by/4.0/','unexpected dataset license');
  assert(data.source.selectionFrozenBeforeModelResults===true,'selection was not frozen');
  assert(data.tracks.length===4&&new Set(data.tracks.map(t=>t.track)).size===4,'expected four distinct tracks');
  assert(data.tracks.filter(t=>t.split==='development').length===2&&data.tracks.filter(t=>t.split==='holdout').length===2,'development/holdout split changed');
  assert(data.runs.length===12&&data.aggregates.length===9,'missing measurement rows');
  assert(data.tracks.every(t=>t.sampleRate===44100&&t.channels===1),'unexpected input format');
  assert(data.thresholds.pitchCents===50&&data.thresholds.onsetSeconds===.05&&data.thresholds.shortNoteSecondsExclusive===.128,'matching thresholds changed');
  for(const aggregate of data.aggregates){
    const runs=data.runs.filter(r=>r.config===aggregate.config&&(aggregate.split==='all'||r.split===aggregate.split));
    assert(runs.length===aggregate.tracks,'missing aggregate run');
    assert(runs.reduce((n,r)=>n+r.referenceCount,0)===aggregate.referenceCount,'reference total mismatch');
    assert(runs.reduce((n,r)=>n+r.predictionCount,0)===aggregate.predictionCount,'prediction total mismatch');
    for(const [field,metric] of [['pitchOnset','pitchOnsetMicro'],['pitchOnsetOffset','pitchOnsetOffsetMicro']]){
      const totals=Object.fromEntries(['truePositives','falsePositives','falseNegatives'].map(k=>[k,runs.reduce((n,r)=>n+r[field][k],0)]));
      for(const [k,v] of Object.entries(totals))assert(aggregate[metric][k]===v,'count total mismatch');
      const {truePositives:tp,falsePositives:fp,falseNegatives:fn}=totals;
      const p=tp/(tp+fp),r=tp/(tp+fn),f=2*tp/(2*tp+fp+fn);
      assert(Math.abs(aggregate[metric].precision-p)<1e-12&&Math.abs(aggregate[metric].recall-r)<1e-12&&Math.abs(aggregate[metric].f1-f)<1e-12,'aggregate metric mismatch');
    }
  }
  assert(data.aggregates.find(a=>a.config==='candidate-standard'&&a.split==='all').referenceCount===651,'reference cohort changed');
  assert(data.zeroApiRequests===true,'unexpected server API traffic');
  validateFinite(data);
}
function download(file,label,accessibleLabel){return '<a href="'+baseUrl+escape(file.name)+'" download'+(accessibleLabel?' aria-label="'+escape(accessibleLabel)+'"':'')+'>'+escape(label)+'</a>';}

function rockReadingExample(data,verified){
  const track=data.tracks.find(t=>t.id==='rock-comp'&&t.split==='holdout');
  assert(track?.audio,'Rock holdout audio missing');
  const config='candidate-standard', prediction=track.predictions.find(f=>f.config===config);
  const run=data.runs.find(r=>r.track===track.track&&r.config===config);
  // Bind this illustrated moment to an actual unmatched pair, not two independently chosen notes.
  const pair=run?.possibleOctaveConfusions.pairs.find(p=>p.referenceIndex===135&&p.predictionIndex===142);
  assert(pair&&run.unmatchedReferenceIndices.includes(pair.referenceIndex)&&run.unmatchedPredictionIndices.includes(pair.predictionIndex),'Rock example is no longer a screened pair');
  const events=file=>JSON.parse(verified.find(v=>v.file.name===file.name).bytes);
  const ref=events(track.reference).notes[pair.referenceIndex],pred=events(prediction).result.notes[pair.predictionIndex];
  assert(ref.pitchNearest===55&&pred.pitch===43&&Math.round(ref.startSec)===12&&Math.round(pred.startSec)===12,'Rock reading example pitch/time changed');
  assert(Math.abs(pair.differenceSemitones-(pred.pitch-ref.midiFloat))<1e-9&&Math.abs(ref.startSec-pred.startSec)<=data.thresholds.onsetSeconds,'Rock reading example alignment changed');
  return {ref,pred,referenceFile:track.reference,predictionFile:prediction,pair};
}

function page(data,manifest,example,practice,language){
  const en=language==='en';
  const url=pageUrls[language];
  const aggregate=(config,split='all')=>data.aggregates.find(a=>a.config===config&&a.split===split);
  const baseline=aggregate('old-standard'),standard=aggregate('candidate-standard'),rapid=aggregate('candidate-rapid');
  const holdoutStandard=aggregate('candidate-standard','holdout'),holdoutRapid=aggregate('candidate-rapid','holdout');
  const labels=en?{'old-standard':'Earlier standard','candidate-standard':'Standard candidate','candidate-rapid':'Rapid research'}:{'old-standard':'原标准','candidate-standard':'标准候选','candidate-rapid':'短音研究配置'};
  const groups=en?{development:'Development · 2 excerpts',holdout:'Holdout · 2 excerpts',all:'All · 4 excerpts'}:{development:'开发组 · 2段',holdout:'留出组 · 2段',all:'全部 · 4段'};
  const run=(track,config)=>data.runs.find(r=>r.track===track&&r.config===config);
  const rock=data.tracks.find(t=>t.id==='rock-comp');
  assert(rock?.audio,'public Rock input missing');
  const title=en?'Guitar Audio to MIDI Test: Solos, Chords and Missing Notes':'吉他录音转MIDI实测：独奏、和弦与漏音怎样检查';
  const description=en?'Compare four annotated GuitarSet recordings with raw browser transcription results. Inspect missed and extra notes before correcting or exporting MIDI.':'用四段带标注的GuitarSet真人吉他录音检查音符转录，公开开发与留出结果、原始预测和一份原始WAV。区分和弦漏音、多余音与时间偏差，不夸大准确率。';
  const answer=en
    ?'Across four real guitar excerpts, standard-candidate note F1 was '+pct(standard.pitchOnsetMicro.f1)+' versus '+pct(baseline.pitchOnsetMicro.f1)+' earlier. This does not establish a general accuracy improvement. A short-note research setting missed fewer notes but produced more extras, so it was not made the default.'
    :'四段真人吉他上，标准候选音符F1为'+pct(standard.pitchOnsetMicro.f1)+'，原标准为'+pct(baseline.pitchOnsetMicro.f1)+'，不支持宣传普遍变准。短音研究配置漏音较少，但多余音更多，本次未默认启用。';
  const tracksTable=table(en?'Four complete microphone recordings, selected before model results':'四段完整麦克风录音；查看模型结果前已固定',
    en?['Excerpt','Group','Seconds','Reference notes','Max simultaneous notes','Notes under 128 ms']:['片段','分组','时长/秒','参考音符','最高同时音数','不足128毫秒的音'],
    data.tracks.map(t=>[t.track,en?(t.split==='holdout'?'Holdout':'Development'):(t.split==='holdout'?'留出':'开发'),seconds(t.durationSec),t.notes,t.maxPolyphony,t.shortNotesUnder128ms]));
  const aggregateTable=table(en?'Micro-averaged note results; all counts retained':'音符微平均结果；保留全部计数',
    en?['Group','Configuration','Precision','Recall','F1','Extra notes','Missed notes','F1 with offsets']:['分组','配置','精确率P','召回率R','F1','多余音','漏音','含止音F1'],
    ['development','holdout','all'].flatMap(split=>['old-standard','candidate-standard','candidate-rapid'].map(config=>{
      const a=aggregate(config,split),m=a.pitchOnsetMicro;return[groups[split],labels[config],pct(m.precision),pct(m.recall),pct(m.f1),m.falsePositives,m.falseNegatives,pct(a.pitchOnsetOffsetMicro.f1)];
    })));
  const perCaseTable=table(en?'Each excerpt: pitch and onset F1':'逐段音高与起音F1',
    en?['Excerpt','Group','Earlier standard','Standard candidate','Rapid research']:['片段','分组','原标准','标准候选','短音研究配置'],
    data.tracks.map(t=>[t.track,en?(t.split==='holdout'?'Holdout':'Development'):(t.split==='holdout'?'留出':'开发'),...['old-standard','candidate-standard','candidate-rapid'].map(c=>pct(run(t.track,c).pitchOnset.f1))]));
  const configOrder=['old-standard','candidate-standard','candidate-rapid'];
  const fileCell=(track,file,label)=>'<td>'+download(file,label,label+' · '+track+' (JSON)')+'</td>';
  const downloads='<div class="reading-table" tabindex="0"><table><caption>'+escape(en?'Complete reference notes and unedited predictions (JSON)':'完整参考音符与未经人工校订的预测（JSON）')+'</caption><thead><tr>'+[en?'Excerpt':'片段',en?'Reference':'参考',...configOrder.map(k=>labels[k])].map(s=>'<th scope="col">'+escape(s)+'</th>').join('')+'</tr></thead><tbody>'+data.tracks.map(t=>'<tr><th scope="row">'+escape(t.track)+'</th>'+fileCell(t.track,t.reference,en?'Reference notes':'参考音符')+configOrder.map(k=>fileCell(t.track,t.predictions.find(f=>f.config===k),labels[k])).join('')+'</tr>').join('')+'</tbody></table></div>';
  const {ref,pred,pair}=example;
  const refLink=download(example.referenceFile,en?'Rock reference JSON':'Rock 参考 JSON'),predLink=download(example.predictionFile,en?'Rock standard-candidate JSON':'Rock 标准候选 JSON');
  const practiceLink='<a href="'+(en?'/en':'')+'/examples/octave-correction.html">'+(en?'Try the one-note octave correction':'练习只改一个音的八度')+'</a>';
  const closeListen='<h2>'+(en?'Compare two notes around 12 seconds':'对照 Rock 录音第 12 秒附近的两个音符事件')+'</h2><p>'+(en?
    'Use the <a href="#rock-player">Rock recording</a> to listen just before and after 12 seconds. In the '+refLink+', <code>notes['+pair.referenceIndex+']</code> starts at '+ref.startSec.toFixed(3)+' s, nearest MIDI note '+ref.pitchNearest+' (G3). In the '+predLink+', <code>result.notes['+pair.predictionIndex+']</code> starts at '+pred.startSec.toFixed(3)+' s on MIDI '+pred.pitch+' (G2).':
    '在<a href="#rock-player">Rock 原录音</a>里拖到第 12 秒前后回听。打开'+refLink+'，<code>notes['+pair.referenceIndex+']</code> 的起点是 '+ref.startSec.toFixed(3)+' 秒，最接近 MIDI '+ref.pitchNearest+'（G3）；打开'+predLink+'，<code>result.notes['+pair.predictionIndex+']</code> 的起点是 '+pred.startSec.toFixed(3)+' 秒，音高是 MIDI '+pred.pitch+'（G2）。')+'</p><p>'+(en?
    'The starts are about '+Math.round(Math.abs(pred.startSec-ref.startSec)*1000)+' ms apart, but the prediction is about an octave lower. The screen flagged this pair for review; it does not prove a wrong note or justify transposing the recording. '+practiceLink+' with a separate eight-note MIDI exercise: the known edit is '+practice.beforePitch+' → '+practice.afterPitch+', with timing unchanged.':
    '起点只差约 '+Math.round(Math.abs(pred.startSec-ref.startSec)*1000)+' 毫秒，预测音却低了约一个八度。这是算法标出的待核对事件，未经人工听审，不能据此认定错音或把整段移调。要试一次有已知答案的校订，可以'+practiceLink+'：另一份八音 MIDI 的目标音是 '+practice.beforePitch+' → '+practice.afterPitch+'，起止时间不变。')+'</p>';
  const attribution=en
    ?'GuitarSet v1.1.0 by Qingyang Xi, Rachel M. Bittner, Johan Pauwels, Xuzhou Ye and Juan P. Bello (2019), DOI 10.5281/zenodo.3371780. Dataset audio and annotations are provided under CC BY 4.0. The mirrored Rock WAV is the complete, unchanged source recording: no cropping, normalization or transcoding. Reference JSON retains all extracted string-note events; predictions are generated analysis, not manual corrections. No endorsement is implied.'
    :'GuitarSet v1.1.0，作者Qingyang Xi、Rachel M. Bittner、Johan Pauwels、Xuzhou Ye、Juan P. Bello（2019），DOI 10.5281/zenodo.3371780。数据集录音与标注采用CC BY 4.0。本页镜像Rock完整原WAV，没有裁剪、归一化或转码；参考JSON保留提取的全部逐弦音符，预测为模型生成的分析，不是人工校订结果。作者和演奏者不因此为本产品背书。';
  const paragraphs=(...items)=>items.map(s=>'<p>'+escape(s)+'</p>').join('');
  const section=(id,heading,content)=>'<section id="'+id+'"><h2>'+escape(heading)+'</h2>'+content+'</section>';
  const body='<nav class="breadcrumbs" aria-label="'+(en?'Breadcrumbs':'面包屑')+'"><ol><li><a href="/">'+(en?'Home':'首页')+'</a></li><li><a href="'+(en?'/en/mp3-to-midi.html':'/mp3-to-midi.html')+'">'+(en?'MP3 to MIDI':'MP3转MIDI')+'</a></li><li aria-current="page">'+(en?'Guitar test':'吉他实测')+'</li></ol></nav><article class="reading-article"><header><div class="reading-eyebrow">'+(en?'Real recordings / Reproducible test':'真人录音 / 可复现测量')+'</div><h1>'+escape(title)+'</h1><p class="article-answer">'+escape(answer)+'</p><p class="article-meta">'+(en?'Measured':'运行日期')+' <time datetime="'+escape(data.measuredAt)+'">'+escape(data.measuredAt.slice(0,10))+'</time> · '+(en?'Windows Chrome Headless · four complete guitar excerpts':'Windows Chrome Headless · 四段完整吉他录音')+'</p></header>'
  +section('recordings',en?'What did we test?':'测了哪些录音？',paragraphs(
    en?'These are real acoustic-guitar performances from GuitarSet v1.1.0: bossa nova and jazz solos, plus funk and rock comping. The input is the mono microphone recording, not a six-channel hex pickup, a synthesized example or a complete commercial song. A mono recording can still contain several simultaneous pitches.':'素材来自GuitarSet v1.1.0，包含波萨诺瓦和爵士独奏，以及Funk、Rock和弦伴奏。输入是单声道麦克风录音，不是六弦分离拾音、合成教学音或商业歌曲混音。单声道录音仍可以同时包含多个音高。',
    en?'Two development excerpts and two holdout excerpts were fixed before viewing model results. The holdout tracks are retained even when a research configuration performs worse. Each complete file was used; the table identifies the real duration and reference-note count.':'两段开发样本、两段留出样本在查看模型结果前固定。留出片段即使结果变差也保留，不为提高汇总分数换素材。每段使用完整文件，时长和参考音符数量列于下表。')+tracksTable)
  +section('method',en?'How is one correct note defined?':'怎样判断一个音匹配？',paragraphs(
    en?'The main metric requires pitch within 50 cents and onset within 50 ms. Maximum one-to-one bipartite matching pairs each event at most once. Remaining reference events count as misses; remaining predictions count as extras. F1 is 2 × hits / (2 × hits + extras + misses). Totals are micro-averages, computed from all event counts rather than an average of track percentages.':'主指标要求音高差在50音分以内、起音差在50毫秒以内，使用最大一对一匹配，每个事件最多配对一次。剩余参考事件计为漏音，剩余预测计为多余音。F1＝2×命中数÷（2×命中数＋多余音＋漏音）；汇总表按全部事件计数计算微平均，不把单曲百分比直接平均。',
    en?'Offset-aware F1 additionally requires the ending within max(50 ms, 20% of the reference duration). References keep continuous sounding pitches and per-string unisons; they are not rounded, deduplicated or octave-shifted to help the score. Predictions were not manually edited or shifted in time.':'含止音F1还要求结束时间误差不超过max（50毫秒，参考时长的20%）。参考保留连续实音音高和跨弦同度，不为提高成绩取整、去重或移动八度；预测没有人工校订，也没有搜索时间平移来对齐。',
    en?'GuitarSet onsets were checked by its authors, while offsets and pitch were estimated semi-automatically. Reference labels can still contain errors. Per-string multiplicity can also exceed what a pitch-only model can identify. Confidence was not supplied in the extracted reference events; its original missing values remain in the downloads.':'GuitarSet起音由数据集作者检查，止音和音高由半自动方式估计，标注仍可能有误差。不同弦同时弹同一音的数量也可能超出纯音高模型的辨认能力。提取的参考事件未提供置信度，下载文件保留原始缺失值。'))
  +section('results',en?'Results, including the holdout group':'结果：开发组与留出组一起公布',aggregateTable+perCaseTable+paragraphs(
    en?'Across all 651 reference notes, the earlier standard produced '+baseline.predictionCount+' events and the standard candidate '+standard.predictionCount+'. Their F1 values were '+pct(baseline.pitchOnsetMicro.f1)+' and '+pct(standard.pitchOnsetMicro.f1)+'. This small change is not evidence that transcription generally became more accurate. One development comping excerpt regressed; the per-excerpt table keeps that result.':'651个参考音符上，原标准输出'+baseline.predictionCount+'个事件，标准候选输出'+standard.predictionCount+'个；F1分别为'+pct(baseline.pitchOnsetMicro.f1)+'和'+pct(standard.pitchOnsetMicro.f1)+'。这一小幅差异不支持宣传普遍提高准确率。开发组的一段和弦伴奏反而下降，逐段表保留了该结果。',
    en?'The standard changes target end-window handling and sample-rate processing. These four 44.1 kHz recordings do not independently establish high-sample-rate accuracy. Measurements bind the exact research script hashes in the downloadable data, not every later build or device.':'标准修订针对尾部窗口和采样路径。这四段44.1kHz录音本身不能证明高采样率输入准确率。测量绑定下载数据记录的研究脚本字节和哈希，不代表之后每个构建或设备都得到完全相同结果。'))
  +section('short-notes',en?'Why the short-note setting is not the default':'为什么没有默认启用短音配置？',paragraphs(
    en?'The rapid research preset increased recall for notes shorter than 128 ms from '+pct(standard.shortNotes.recall)+' to '+pct(rapid.shortNotes.recall)+' across these excerpts. It also increased extra notes from '+standard.pitchOnsetMicro.falsePositives+' to '+rapid.pitchOnsetMicro.falsePositives+'. More output notes do not mean more correct notes.':'对这组不足128毫秒的短音，研究配置召回率从标准候选的'+pct(standard.shortNotes.recall)+'升到'+pct(rapid.shortNotes.recall)+'，但多余音也从'+standard.pitchOnsetMicro.falsePositives+'升到'+rapid.pitchOnsetMicro.falsePositives+'。输出数量更多，不等于都是真实音符。',
    en?'On the fixed holdout group, standard F1 was '+pct(holdoutStandard.pitchOnsetMicro.f1)+' and rapid F1 '+pct(holdoutRapid.pitchOnsetMicro.f1)+'. The research preset did not beat standard on this group and was not enabled as the website default. A fast tempo alone is not a sufficient reason to loosen note filtering.':'固定留出组中，标准候选F1为'+pct(holdoutStandard.pitchOnsetMicro.f1)+'，短音研究配置为'+pct(holdoutRapid.pitchOnsetMicro.f1)+'，没有超过标准候选，因此本次不默认启用。不能仅因BPM快就放宽筛选。'))
  +section('correction',en?'What should you correct by hand?':'结果应该怎样校订？',paragraphs(
    en?'Check extra notes, missed chord tones, onsets and endings separately. An octave doubling can be real music or a false harmonic detection; never delete all upper-octave notes automatically. Different string attacks inside a strum can also be intentional, so snapping them all to one instant can erase the performance.':'把多余音、和弦漏音、起音和止音分别检查。八度叠音可能是真实演奏，也可能是泛音误识别，不能自动删光高八度；扫弦内各弦起音也可能不同，全部吸到同一时刻可能抹掉演奏顺序。',
    en?'An automatic screen found '+standard.possibleOctaveConfusions+' possible octave mismatches for standard and '+rapid.possibleOctaveConfusions+' for rapid. It only pairs otherwise-unmatched events near an onset and 12 or 24 semitones apart; it is not a human-confirmed error count.':'自动筛查中，标准候选有'+standard.possibleOctaveConfusions+'对可能八度错配，短音研究配置有'+rapid.possibleOctaveConfusions+'对；这只是未匹配事件之间起点邻近、相差12或24半音的筛查，不是人工确认的错误数。',
    en?'Keep the raw result read-only, create a correction branch and compare the same passage with the original recording. Change confirmed pitches and times, then export the fixed MIDI version. Tempo, meter and a readable notation grid need a separate review.':'保留只读原始结果，创建校订分支，对照原录音的同一乐句修改已确认的音高和时间，再导出固定MIDI。速度、拍号和可读谱面需要另外检查。'))
  +'<section id="rock-octave-example">'+closeListen+'</section>'
  +section('downloads',en?'Listen and reproduce the test':'试听并下载复现',paragraphs(
    en?'The complete Rock input is mirrored below. Audio does not preload: downloading starts only when you play it or choose its download link. Other recordings remain available from the original dataset. All four full references and all three prediction configurations are provided without manual note edits.':'下方提供完整Rock原输入。音频不预加载，点击播放或下载后才请求文件；其余录音从原数据集取得。四段的完整参考和三种配置预测均可下载，没有人工改音。')
    +'<audio id="rock-player" class="reading-audio" controls preload="none" src="'+baseUrl+escape(rock.audio.name)+'">'+download(rock.audio,en?'Download WAV':'下载WAV')+'</audio><p>'+download(rock.audio,en?'Download unchanged Rock WAV':'下载未改动的Rock原WAV')+' · '+escape(rock.audio.bytes.toLocaleString('en-US'))+' '+(en?'bytes':'字节')+'</p>'
    +downloads+'<ul class="sample-downloads"><li>'+download(manifest.files.find(f=>f.name==='case-data.json'),en?'Full metrics, event matches and script identities (JSON)':'全部指标、逐事件匹配与脚本身份（JSON）')+'</li><li>'+download(manifest.files.find(f=>f.name==='ATTRIBUTION.txt'),en?'Attribution and changes':'署名与修改说明')+'</li><li><a href="'+baseUrl+'manifest.json" download>'+(en?'File checksums':'文件校验清单')+'</a></li></ul>'
    +paragraphs(en?'In the workspace, select the same local WAV and its full time range, retain the raw result and compare event data. The benchmark used Windows Chrome '+data.browser+' with one Worker at a time. These are test-host observations, not performance promises for Macs, phones or every browser.':'在工作台选择同一WAV和完整范围，保留原始结果后对照事件数据。本次测量使用Windows Chrome '+data.browser+'，每次一个Worker；这些是该测试设备的记录，不是Mac、手机或所有浏览器的性能保证。'))
  +section('limits',en?'Limits of this result':'这次实测的边界',paragraphs(
    en?'Four guitar excerpts are a small diagnostic cohort. They do not establish accuracy for vocals, drums, bass mixes, piano, distortion or a full commercial song. No human listening or playability acceptance is claimed. Successful file generation and a high note score do not establish a readable score or correct guitar fingering.':'四段吉他是诊断小样本，不能代表人声、鼓贝斯混音、钢琴、失真或完整商业歌曲。本页没有宣称真人听审或演奏验收通过。文件能生成、音符分数较高，也不能证明谱面可读或吉他指法正确。',
    en?'The local model does not output pitch-bend curves. Instrument separation, guitar string/fret assignment and automatic chord verification are not demonstrated here. Your own recording still needs review.':'本地模型不输出推弦曲线；本页也没有证明乐器分离、吉他弦品分配或自动和弦确认。自己的录音仍需校订。'))
  +section('source',en?'Dataset credit and reuse':'数据来源与再使用',paragraphs(attribution)+'<p><a href="'+escape(data.source.sourcePage)+'" rel="noreferrer">'+(en?'Original GuitarSet record':'GuitarSet原始数据集')+'</a> · <a href="'+escape(data.source.licenseUrl)+'" rel="noreferrer">CC BY 4.0</a> · <a href="https://guitarset.weebly.com/" rel="noreferrer">'+(en?'Dataset recording and annotation method':'录音与标注方法')+'</a></p>')
  +'<section class="article-next"><h2>'+(en?'Continue with your own recording':'继续处理自己的录音')+'</h2><ul class="related-list"><li><a href="'+(en?'/en/mp3-to-midi.html':'/mp3-to-midi.html')+'">'+(en?'MP3 to MIDI: workflow and input limits':'MP3转MIDI：输入范围与操作入口')+'</a></li><li><a href="/guides/fix-automatic-transcription.html">'+(en?'Correct pitch, octaves and timing (中文)':'错音、八度与时间偏差的校订顺序')+'</a></li></ul><a class="reading-cta" href="/#upload">'+(en?'Choose local audio':'选择本机原曲')+' →</a></section></article>';
  assert(!/\b(?:TODO|TBD|PLACEHOLDER|PENDING|null|undefined)\b/.test(body),'unfilled public HTML');
  return {url,title,description,body,language,modified,alternateUrls:{...pageUrls,'x-default':pageUrls['zh-CN']},
    structured:[{'@type':'Article',headline:title,description,inLanguage:language,datePublished:data.measuredAt,dateModified:modified,mainEntityOfPage:origin+url,author:{'@id':origin+'/#publisher'},publisher:{'@id':origin+'/#publisher'}}]};
}

/** Source/content only. The caller supplies the shared page shell and sitemap. */
export async function generateComplexCase({siteRoot}={}){
  assert(typeof siteRoot==='string'&&path.isAbsolute(siteRoot),'absolute siteRoot is required');
  const info=await lstat(contentRoot);assert(info.isDirectory()&&!info.isSymbolicLink(),'unsafe content directory');
  const manifest=JSON.parse(await readFile(path.join(contentRoot,'manifest.json'),'utf8'));
  assert(manifest.format==='astrune-complex-case-package/1'&&manifest.license==='CC BY 4.0','unexpected package manifest');
  assert(manifest.files.length===19&&new Set(manifest.files.map(f=>f.name)).size===19,'incomplete package');
  const verified=[];
  for(const file of manifest.files){
    assert(/^[A-Za-z0-9][A-Za-z0-9.-]+\.(?:json|wav|txt)$/.test(file.name)&&file.bytes>0&&/^[a-f0-9]{64}$/.test(file.sha256),'unsafe asset descriptor');
    const source=path.join(contentRoot,file.name),stat=await lstat(source);
    assert(stat.isFile()&&!stat.isSymbolicLink(),'unsafe asset '+file.name);
    const bytes=await readFile(source);
    assert(bytes.length===file.bytes&&hash(bytes)===file.sha256,'asset changed '+file.name);
    if(file.name.endsWith('.json')){
      const text=bytes.toString('utf8');
      assert(!/(?:[A-Z]:\\\\|\/Users\/|\/home\/|127\.0\.0\.1|localhost)/.test(text),'private path in public data');
      validateFinite(JSON.parse(text));
    }
    verified.push({file,bytes});
  }
  const data=JSON.parse(verified.find(v=>v.file.name===manifest.caseData).bytes.toString('utf8'));
  validateData(data);
  for(const track of data.tracks){
    const reference=JSON.parse(verified.find(v=>v.file.name===track.reference.name).bytes);
    assert(reference.notes.length===track.notes&&hash(verified.find(v=>v.file.name===track.reference.name).bytes)===track.reference.sha256,'reference mismatch');
    for(const descriptor of track.predictions){
      const prediction=JSON.parse(verified.find(v=>v.file.name===descriptor.name).bytes);
      assert(prediction.status==='PASS'&&prediction.track===track.track&&prediction.config===descriptor.config,'prediction identity mismatch');
      assert(prediction.result.notes.length===data.runs.find(r=>r.track===track.track&&r.config===descriptor.config).predictionCount,'prediction count mismatch');
    }
  }
  const example=rockReadingExample(data,verified);
  const {correction:practice}=JSON.parse(await readFile(new URL('../content/task-cases/readback.json',import.meta.url),'utf8'));
  assert(practice.beforePitch===76&&practice.afterPitch===64&&practice.totalNotes===8&&practice.changedNotes===1&&practice.unchangedTiming===true,'Teaching MIDI example changed');
  const destination=path.join(siteRoot,'samples','complex-guitar');
  await mkdir(destination,{recursive:true});
  const destinationInfo=await lstat(destination);assert(destinationInfo.isDirectory()&&!destinationInfo.isSymbolicLink(),'unsafe public destination');
  for(const {file,bytes} of verified)await writeFile(path.join(destination,file.name),bytes);
  await writeFile(path.join(destination,'manifest.json'),json(manifest));
  const manifestBytes=Buffer.from(json(manifest));
  const assetsManifest=[...manifest.files.map(file=>({...file,url:baseUrl+file.name})),{name:'manifest.json',role:'manifest',bytes:manifestBytes.length,sha256:hash(manifestBytes),url:baseUrl+'manifest.json'}];
  return {pages:[page(data,manifest,example,practice,'zh-CN'),page(data,manifest,example,practice,'en')],assetsManifest};
}

