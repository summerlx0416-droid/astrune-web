import {useEffect, useRef, useState} from 'react';
import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import galaxySmall from './assets/galaxy-v1/galaxy-480.webp';
import galaxyLarge from './assets/galaxy-v1/galaxy-960.webp';

const steps = [
  {title: '导入音频', detail: '选择片段并转录，原始结果会保留。'},
  {title: '校订音符', detail: '对照原音，检查音高、八度和节奏。'},
  {title: '制作乐谱', detail: '保存校订版本，再选择乐谱类型。'},
];
const pitches = [64, 58, 52, 58, 64, 64, 64, 58];

/** Presentation only: no audio, workspace writes, remote requests or WebGL. */
export function WorkflowPreview({enabled}: {enabled: boolean}) {
  useLocale();
  const host = useRef<HTMLElement>(null);
  const [step, setStep] = useState(0);
  const [manual, setManual] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [visible, setVisible] = useState(false);
  const [foreground, setForeground] = useState(() => !document.hidden);
  const [saveData] = useState(() => Boolean((navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData));
  const moving = enabled && visible && foreground && !reduced;

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setReduced(preference.matches);
    const visibility = () => setForeground(!document.hidden);
    preference.addEventListener('change', changed);
    document.addEventListener('visibilitychange', visibility);
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), {threshold: .15}) : undefined;
    if (observer && host.current) observer.observe(host.current); else setVisible(true);
    return () => {preference.removeEventListener('change', changed); document.removeEventListener('visibilitychange', visibility); observer?.disconnect();};
  }, []);
  useEffect(() => {
    if (!moving || manual) return;
    const timer = window.setInterval(() => setStep(value => (value + 1) % steps.length), 7000);
    return () => window.clearInterval(timer);
  }, [moving, manual]);

  return <figure ref={host} className="workflow-preview" data-moving={moving} data-step={step} aria-label={t('流程预览')}>
    <div className="workflow-sky" aria-hidden="true">
      <img src={galaxySmall} srcSet={saveData ? undefined : `${galaxySmall} 480w, ${galaxyLarge} 960w`} sizes="(max-width:760px) 220px, 300px" width="960" height="960" decoding="async" alt=""/>
    </div>
    <svg className="workflow-orbits" viewBox="0 0 560 420" fill="none" aria-hidden="true">
      <ellipse cx="287" cy="196" rx="237" ry="115" transform="rotate(-25 287 196)"/>
      <path d="M27 316L105 260 187 310 283 224 389 262 510 173"/>
      {[ [27,316],[105,260],[187,310],[283,224],[389,262],[510,173] ].map(([cx,cy]) => <circle key={cx} cx={cx} cy={cy} r="2.2"/>)}
      <path d="M66 87h10m-5-5v10M450 322h10m-5-5v10M410 59h7m-3.5-3.5v7"/>
    </svg>
    <div className="workflow-papers" aria-hidden="true">
      <div className="workflow-paper paper-audio" data-active={step === 0}>
        <span className="paper-number">01 / {t('原音频')}</span><strong>{t('听见旋律')}</strong>
        <svg key={step === 0 ? pulse : 'audio'} viewBox="0 0 180 102" fill="none"><path className="wave-baseline" d="M0 51h180"/>{Array.from({length: 33}, (_, i) => {
          const height = 7 + ((i * 17 + i * i * 13) % 65);
          return <path className="workflow-wave-bar" style={{animationDelay: `${i * -47}ms`}} key={i} d={`M${i * 5.5 + 2} ${51 - height / 2}v${height}`}/>;
        })}</svg><span className="paper-foot">{t('片段 → 原始转录')}</span>
      </div>
      <div className="workflow-paper paper-midi" data-active={step === 1}>
        <span className="paper-number">02 / {t('音符校订')}</span><strong>{t('整理音符')}</strong>
        <svg key={step === 1 ? pulse : 'midi'} viewBox="0 0 180 102" fill="none">{[18,36,54,72,90].map(y => <path className="note-grid" key={y} d={`M0 ${y}h180`}/>)}{pitches.map((y,i) => <rect className="workflow-midi-note" style={{animationDelay: `${i * -130}ms`}} key={i} x={i * 21 + 4} y={y - 20} width="16" height="7" rx="1"/>)}</svg>
        <span className="paper-foot">{t('音高 · 时值 · 声部')}</span>
      </div>
      <div className="workflow-paper paper-score" data-active={step === 2}>
        <span className="paper-number">03 / {t('乐谱预览')}</span><strong>{t('写成乐谱')}</strong>
        <svg key={step === 2 ? pulse : 'score'} viewBox="0 0 180 102" fill="none">{[36,46,56,66,76].map(y => <path className="staff-line" key={y} d={`M0 ${y}h180`}/>)}{[61,56,51,56,61].map((y,i) => <g className="workflow-score-note" style={{animationDelay: `${i * -160}ms`}} key={i}><ellipse cx={23 + i * 30} cy={y} rx="4.5" ry="3" transform={`rotate(-22 ${23 + i * 30} ${y})`}/><path d={`M${27 + i * 30} ${y}v-28`}/></g>)}</svg>
        <span className="paper-foot">{t('按校订版本制作')}</span>
      </div>
    </div>
    <div className="workflow-switches" role="group" aria-label={t('流程预览步骤')}>{steps.map((item, i) => <button type="button" key={item.title} aria-pressed={step === i} onClick={() => {setStep(i); setManual(true); setPulse(value => value + 1);}}><span>0{i + 1}</span>{t(item.title)}</button>)}</div>
    <p className="workflow-detail"><span key={`${step}-${pulse}`} className="workflow-detail-copy">{t(steps[step].detail)}</span> <a href="/examples/eight-notes.html">{t('查看真实示例')} <span aria-hidden="true">↗</span></a></p>
  </figure>;
}
