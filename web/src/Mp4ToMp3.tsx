import {t, m, localeTag} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {useEffect, useRef, useState} from 'react';
import {Glyph} from './WorkbenchChrome';
import {convertLocalMp4, localMediaLimits, type LocalMediaProgress, type LocalMediaResult} from './local/media/converter';
import './mp4-converter.css';
import {useBlobUrl} from '../../src/features/hooks';
import {StarScore, type StarPlate} from './StarScore';
import {publishStarCue} from './star-cue';

type LocalJob = LocalMediaResult & {id: number; sourceName: string; createdAt: number};
const phases = {validating: '正在本机校验视频', decoding: '正在本机解码音轨', encoding: '正在本机生成 MP3'};
const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
// A drawn waveform for the heading; amplitudes are illustrative, not read from any file.
const waveSeconds = 9.58;
const wavePlates: StarPlate[] = [{id: 'wave', mode: 'wave', idle: true, notes: Array.from({length: 48}, (_, i) => ({
  pitch: 60 + i % 12, startSec: i * .2, durationSec: .18,
  velocity: .14 + .78 * Math.abs(Math.sin(i * .37) * Math.sin(i * .113 + 1.1)),
}))}];
const convertCue = ['convert'] as const;

function ConvertedAudio({blob}:{blob:Blob}) {
  const locale=useLocale(),url=useBlobUrl(blob),audio=useRef<HTMLAudioElement>(null);
  useEffect(()=>{const node=audio.current;return()=>node?.pause();},[]);
  return <audio ref={audio} controls preload="none" src={url} aria-label={locale==='zh'?'试听 MP3':locale==='en'?'Listen to MP3':'Escuchar MP3'} onPlay={event=>{event.currentTarget.closest('.web-mp4-converter')?.querySelectorAll<HTMLMediaElement>('audio').forEach(node=>{if(node!==event.currentTarget)node.pause();});}}/>;
}
export function Mp4ToMp3({onPhaseChange}:{onPhaseChange?:(phase:'upload'|'processing'|'result')=>void}={}) {
  const locale=useLocale();
  const [jobs, setJobs] = useState<LocalJob[]>([]);
  const [active, setActive] = useState<{name: string; bytes: number; progress: LocalMediaProgress} | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [cancelling, setCancelling] = useState(false);
  const input = useRef<HTMLInputElement>(null), mounted = useRef(false), generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const downloadUrls = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(()=>{onPhaseChange?.(active?'processing':jobs.length?'result':'upload');},[active?.name,!!active,jobs.length,onPhaseChange]);
  useEffect(()=>publishStarCue('convert',!!active,(active?.progress.progress??0)*waveSeconds),[active]);
  useEffect(()=>()=>publishStarCue('convert',false,0),[]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; controller.current?.abort();
      for (const [url, timer] of downloadUrls.current) {clearTimeout(timer); URL.revokeObjectURL(url);}
      downloadUrls.current.clear();
    };
  }, []);

  async function convert(file: File) {
    if (controller.current) return;
    const current = new AbortController(), id = ++generation.current;
    controller.current = current; setError(''); setNotice(''); setCancelling(false);
    setActive({name: file.name, bytes: file.size, progress: {phase: 'validating', progress: 0}});
    try {
      const result = await convertLocalMp4(file, current.signal, progress => {
        if (mounted.current && controller.current === current && !current.signal.aborted) setActive({name: file.name, bytes: file.size, progress});
      });
      if (mounted.current && controller.current === current && !current.signal.aborted) {
        setJobs(previous => [{...result, id, sourceName: file.name, createdAt: Date.now()}, ...previous].slice(0, localMediaLimits.results));
        setNotice('MP3 已在本机生成，请下载保存。');
      }
    } catch (failure) {
      if (mounted.current && controller.current === current) {
        if (current.signal.aborted || failure instanceof DOMException && failure.name === 'AbortError') setNotice('本机转换已取消。');
        else setError(failure instanceof Error ? failure.message : '本机转换失败，请使用 AAC 音轨的 MP4 重试。');
      }
    } finally {
      if (controller.current === current) controller.current = null;
      if (mounted.current) {setActive(null); setCancelling(false);}
    }
  }
  function cancel() {if (controller.current) {setCancelling(true); controller.current.abort();}}
  function download(job: LocalJob) {
    const url = URL.createObjectURL(job.blob), link = document.createElement('a');
    link.href = url; link.download = job.outputName; document.body.append(link); link.click(); link.remove();
    setNotice(locale==='zh'?'已发起下载，可在浏览器下载列表查看。':locale==='en'?'Download requested. Check your browser downloads.':'Descarga iniciada. Revisa las descargas del navegador.');
    downloadUrls.current.set(url, setTimeout(() => {URL.revokeObjectURL(url); downloadUrls.current.delete(url);}, 1000));
  }

  return <section className="web-mp4-converter" aria-labelledby="mp4-converter-title">
    <header className="web-mp4-heading"><span className="web-eyebrow">{t('05 / 独立工具')}</span><h1 id="mp4-converter-title">{t('MP4 转 MP3')}</h1>
      <p>{t('从视频中提取声音，在本机生成并下载。')}</p>
      <StarScore className="web-mp4-stars" plates={wavePlates} cues={convertCue}><span className="star-score-caption">{t('音轨示意 · 转换时随进度点亮')}</span></StarScore></header>
    <div className="web-mp4-intake">
      <div><span className="web-mp4-caption">{t('选择视频')}</span><p>{t('MP4 · 最长 {minutes} 分钟 · 最大 {megabytes} MB', {minutes: localMediaLimits.seconds / 60, megabytes: localMediaLimits.bytes / (1024 * 1024)})}</p>
        <p className="web-mp4-detail">{t('支持单个 AAC 音轨，输出 192 kbps MP3。文件不上传。')}</p></div>
      <div className="web-mp4-choose"><button className="web-mp4-primary" disabled={!!active} onClick={() => input.current?.click()}><Glyph name="plus"/>{t('选择 MP4 并转换')}</button>
        <input ref={input} hidden type="file" accept=".mp4,video/mp4" onChange={event => {const file = event.target.files?.[0]; event.target.value = ''; if (file) void convert(file);}}/>
        <span>{t('一次处理一个视频')}</span></div>
    </div>
    {active && <div className="web-mp4-upload" aria-live="polite"><div className="web-mp4-file-heading"><strong>{active.name}</strong><span>{megabytes(active.bytes)}</span></div>
      <div className="web-mp4-progress"><progress max={1} value={active.progress.progress} aria-label={t('本机转换进度')}/><span>{Math.floor(active.progress.progress * 100)}%</span></div>
      <div className="web-mp4-upload-actions"><span role="status">{cancelling ? t('正在取消本机转换…') : t(phases[active.progress.phase])}</span>
        <button className="web-text-button" disabled={cancelling} onClick={cancel}>{t('取消转换')}</button></div>
    </div>}
    {error && <p className="nr-error" role="alert">{m(error)}</p>}
    {notice && <p className="web-mp4-message" role="status">{m(notice)}</p>}
    <section id="web-mp4-history" className="web-mp4-history" tabIndex={-1} aria-labelledby="mp4-history-title">
      <div className="web-mp4-history-heading"><h2 id="mp4-history-title">{t('本页结果')}<span>{jobs.length ? String(jobs.length).padStart(2, '0') : ''}</span></h2>
        <button className="web-text-button" disabled={!jobs.length} onClick={() => {setJobs([]); setNotice('本页转换结果已清除。');}}>{t('清除结果')}</button></div>
      <p className="web-mp4-empty">{t('最多保留本页最近 3 个结果；离开或刷新页面即清除，请及时下载。')}</p>
      <ol className="web-mp4-jobs">{jobs.map(job => <li key={job.id} data-status="completed">
        <div className="web-mp4-job-main"><div><h3>{job.sourceName}</h3><p>{new Date(job.createdAt).toLocaleString(localeTag(), {hour: '2-digit', minute: '2-digit'})}{t(' · {seconds} 秒', {seconds: job.durationSeconds.toFixed(1)})} · {megabytes(job.blob.size)}</p></div>
          <span className="web-mp4-job-status" role="status">{t('本机生成完成')}</span></div>
        <ConvertedAudio blob={job.blob}/>
        <div className="web-mp4-job-actions"><span className="web-mp4-output">{job.outputName}</span><button onClick={() => download(job)}><Glyph name="download"/>{t('下载 MP3')}</button>
          <button className="web-text-button" onClick={() => setJobs(previous => previous.filter(item => item.id !== job.id))}>{t('移除结果')}</button></div>
      </li>)}</ol>
    </section>
  </section>;
}
