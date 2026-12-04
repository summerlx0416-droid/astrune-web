import {t,m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { NoteDocument, PerformanceNote } from '../score/types';
import { clientXToTime, createRollLayout, draftFromNote, noteFingerprint, noteGeometry, pitchLabel, secondTicks, timeToX, validateDraft, type DraftField, type NoteDraft, type NoteUpdate } from './roll-tools';
import './note-roll.css';

export interface NoteRollProps {
  doc: NoteDocument;
  /** Same document-relative audio seconds as note.startSec; no internal playback clock. */
  currentTime: number;
  selection: string | null;
  onSelect: (noteId: string | null) => void;
  onEdit: (edit: NoteUpdate) => void | Promise<void>;
  onRemove?: (noteId: string) => void | Promise<void>;
  onSeek: (documentSeconds: number) => void;
}
function NoteEditor({ doc, note, onEdit, onRemove }: { doc: NoteDocument; note: PerformanceNote; onEdit: NoteRollProps['onEdit']; onRemove: NoteRollProps['onRemove'] }) {
  useLocale();
  const formId = useId();
  const [baseline, setBaseline] = useState(()=>structuredClone(note));
  const [draft, setDraft] = useState<NoteDraft>(() => draftFromNote(note));
  const [errors, setErrors] = useState<Partial<Record<DraftField,string>>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [awaiting, setAwaiting] = useState<PerformanceNote | null>(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (awaiting && noteFingerprint(note) === noteFingerprint(awaiting)) { setBaseline(structuredClone(note)); setDraft(draftFromNote(note)); setAwaiting(null); setMessage('修改已提交。'); } }, [note, awaiting]);
  const raw = doc.stage === 'raw';
  const stale = !awaiting && noteFingerprint(note) !== noteFingerprint(baseline);
  const reload = () => { setBaseline(structuredClone(note)); setDraft(draftFromNote(note)); setErrors({}); setAwaiting(null); setMessage('已载入当前音符。'); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (raw || busy || awaiting || inFlight.current) return;
    if (stale) { setMessage('当前音符已变化；输入已保留，请重载当前音符后再修改。'); return; }
    const result = validateDraft(doc, baseline, draft);
    if (!result.ok) { setErrors(result.errors); setMessage(result.message); return; }
    inFlight.current=true; setErrors({}); setBusy(true); setMessage('正在提交修改…');
    try { await onEdit(result.edit); if (mounted.current) { setAwaiting({ ...baseline, ...result.edit.patch }); setMessage('修改已提交，等待工程读回。'); } }
    catch (error) { if (mounted.current) setMessage(`提交失败，输入已保留：${error instanceof Error ? error.message : String(error)}`); }
    finally { inFlight.current=false; if (mounted.current) setBusy(false); }
  };
  const fields: { key: Exclude<DraftField,'voiceId'>; label:string; hint?:string }[] = [
    {key:'pitch',label:'音高（MIDI 0—127）'}, {key:'startSec',label:'开始 / 秒'}, {key:'endSec',label:'结束 / 秒'}, {key:'velocity',label:'力度（0—1）'}
  ];
  async function remove() {
    if (!onRemove || raw || busy || awaiting || inFlight.current) return;
    if (stale) { setMessage('当前音符已变化，请重载后再删除。'); return; }
    inFlight.current=true; setBusy(true); setMessage('正在删除所选音符…');
    try { await onRemove(note.id); }
    catch (error) { if (mounted.current) setMessage(`删除失败，输入已保留：${error instanceof Error ? error.message : String(error)}`); }
    finally { inFlight.current=false; if (mounted.current) setBusy(false); }
  }
  const renderedMessage = message.startsWith('提交失败，输入已保留：') ? t('提交失败，输入已保留：{reason}',{reason:m(message.slice('提交失败，输入已保留：'.length))}) : message.startsWith('删除失败，输入已保留：') ? t('删除失败，输入已保留：{reason}',{reason:m(message.slice('删除失败，输入已保留：'.length))}) : m(message);
  return <form className="nr-editor" onSubmit={event => void submit(event)} noValidate aria-label={t("所选音符属性")}>
    <div className="nr-editor-heading"><strong>{t("所选音符 · {value0}",{value0:pitchLabel(note.pitch,note.pitchCents)})}</strong><span className="nr-mono">{note.id}</span></div>
    {raw && <p className="nr-notice">{t("原始输出只读，请先创建校订副本。")}</p>}
    {stale && <p className="nr-error" role="alert">{t("当前音符已变化；草稿输入已保留，请重载后再提交。")}</p>}
    <fieldset disabled={raw || busy || !!awaiting}>
      <legend className="nr-sr-only">{t("修改音符演奏参数")}</legend>
      <div className="nr-fields">{fields.map(field => <label key={field.key} htmlFor={`${formId}-${field.key}`}>
        <span>{m(field.label)}</span>
        <input id={`${formId}-${field.key}`} type="text" inputMode={field.key==='pitch'?'numeric':'decimal'} value={draft[field.key]} aria-invalid={!!errors[field.key]} aria-describedby={errors[field.key]?`${formId}-${field.key}-error`:undefined} onChange={event => setDraft({...draft,[field.key]:event.target.value})} />
        {errors[field.key] && <span className="nr-error" id={`${formId}-${field.key}-error`}>{m(errors[field.key]??'')}</span>}
      </label>)}
      <label htmlFor={`${formId}-voiceId`}><span>{t("声部")}</span><select id={`${formId}-voiceId`} value={draft.voiceId} aria-invalid={!!errors.voiceId} aria-describedby={errors.voiceId?`${formId}-voiceId-error`:undefined} onChange={event=>setDraft({...draft,voiceId:event.target.value})}>{doc.voices.map(v=><option key={v.id} value={v.id}>{t("{value0}  · 通道 {value1}",{value0:v.name,value1:v.channel+1})}</option>)}</select>{errors.voiceId&&<span className="nr-error" id={`${formId}-voiceId-error`}>{m(errors.voiceId??'')}</span>}</label></div>
      <div className="nr-actions"><button className="primary" type="submit" disabled={stale}>{busy?t("正在提交…"):t("提交音符修改")}</button>{onRemove&&<button type="button" disabled={stale} onClick={()=>void remove()}>{t("删除所选音符")}</button>}<span>{t("只改所选音符；可用撤销恢复，原始快照保留。")}</span></div>
    </fieldset>
    <div className="nr-editor-footer"><button type="button" onClick={reload} disabled={busy}>{t("重载当前音符")}</button><span>{t("细分音 {value0}  音分 · 本次保持",{value0:note.pitchCents})}</span></div>
    {message && <p className={message.startsWith('提交失败')?'nr-error':'nr-status'} role="status" aria-live="polite">{renderedMessage}</p>}
  </form>;
}

export function NoteRoll({ doc, currentTime, selection, onSelect, onEdit, onRemove, onSeek }: NoteRollProps) {
  useLocale();
  const uid = useId();
  const [zoom,setZoom] = useState(48);
  const view = useRef<HTMLDivElement>(null);
  const layout = useMemo(()=>createRollLayout(doc,zoom),[doc,zoom]);
  const ordered = useMemo(()=>[...doc.notes].sort((a,b)=>a.startSec-b.startSec||a.pitch-b.pitch||a.id.localeCompare(b.id)),[doc.notes]);
  const selected = doc.notes.find(n=>n.id===selection) ?? null;
  const current = Number.isFinite(currentTime)?currentTime:null;
  const currentInRange=current!==null&&current>=0&&current<=doc.durationSec;
  const ticks = secondTicks(doc.durationSec,zoom);
  const noteDomId=(id:string)=>`${uid}-note-${id}`;
  useEffect(()=>{ if (!selected || !view.current) return; const g=noteGeometry(selected,layout),v=view.current; if(g.x<v.scrollLeft+layout.keyWidth||g.x+g.width>v.scrollLeft+v.clientWidth) v.scrollLeft=Math.max(0,g.x-layout.keyWidth-24); if(g.y<v.scrollTop+layout.rulerHeight||g.y+g.height>v.scrollTop+v.clientHeight) v.scrollTop=Math.max(0,g.y-layout.rulerHeight-24); },[selected,layout]);
  const seek=(event:MouseEvent<SVGSVGElement>)=>{ const rect=event.currentTarget.getBoundingClientRect(); const x=(event.clientX-rect.left)*layout.width/rect.width; if(x<layout.keyWidth) return; onSeek(clientXToTime(event.clientX,rect.left,rect.width,layout)); };
  const key=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(event.target!==event.currentTarget) return;
    if(event.key==='Escape'){event.preventDefault();onSelect(null);return;}
    if(event.key==='Enter'&&selected){event.preventDefault();onSeek(selected.startSec);return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||!ordered.length)return;
    event.preventDefault();const i=ordered.findIndex(n=>n.id===selection),last=ordered.length-1;
    const index=event.key==='Home'?0:event.key==='End'?last:i<0?(event.key==='ArrowLeft'?last:0):Math.max(0,Math.min(last,i+(event.key==='ArrowLeft'?-1:1)));
    onSelect(ordered[index].id);
  };
  return <section className="note-roll" aria-label={t("音符卷帘")}>
    <header className="nr-toolbar"><div><h3>{t("音符与演奏时间")}</h3><p>{t("{value0}  个实际音符 · {value1}  个声部 · {value2}",{value0:doc.notes.length,value1:doc.voices.length,value2:doc.stage==='raw'?t("原始输出"):doc.stage==='corrected'?t("校订版本"):t("改编版本")})}</p></div><output className="nr-mono" aria-label={t("音频播放位置")}>{current===null?t("播放位置不可用"):t("{value0} / {value1} 秒",{value0:current.toFixed(3),value1:doc.durationSec.toFixed(3)})}</output><label>{t("横向缩放")}<input aria-label={t("卷帘横向缩放")} type="range" min="16" max="160" step="8" value={zoom} onChange={event=>setZoom(Number(event.target.value))}/></label></header>
    <div className="nr-caption"><span>{doc.tempoMap.length?t("秒网格 · 不改演奏时值"):t("速度未确认 · 使用秒网格")}</span><span>{t("点击空白或标尺定位；点击音符选择并定位。")}</span></div>
    <div ref={view} className="nr-scroll" role="listbox" aria-label={t("实际音符；左右方向键切换，Enter定位，Home和End跳到首尾")} aria-describedby={`${uid}-help`} aria-activedescendant={selected?noteDomId(selected.id):undefined} tabIndex={0} onKeyDown={key}>
      <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} onClick={seek} aria-label={t("按演奏秒绘制的音符卷帘")}>
        {Array.from({length:layout.maxPitch-layout.minPitch+1},(_,i)=>{const pitch=layout.maxPitch-i,y=layout.rulerHeight+i*layout.rowHeight,black=[1,3,6,8,10].includes(pitch%12);return <g key={pitch} aria-hidden="true"><rect x={0} y={y} width={layout.width} height={layout.rowHeight} className={black?'nr-row nr-row-sharp':'nr-row'}/><text x={8} y={y+15} className="nr-key-label">{pitchLabel(pitch)} · {pitch}</text><line x1={layout.keyWidth} x2={layout.width} y1={y+layout.rowHeight} y2={y+layout.rowHeight} className="nr-row-line"/></g>;})}
        {ticks.map(t=><g key={t} aria-hidden="true"><line x1={timeToX(t,layout)} x2={timeToX(t,layout)} y1={layout.rulerHeight} y2={layout.height} className="nr-time-line"/><text x={timeToX(t,layout)+4} y={20} className="nr-tick">{t.toFixed(t%1?2:0)}s</text></g>)}
        {doc.notes.map(n=>{const g=noteGeometry(n,layout),voiceIndex=doc.voices.findIndex(v=>v.id===n.voiceId),voice=doc.voices[voiceIndex],label=t("{value0}，{value1}至{value2}秒，声部{value3}，力度{value4}",{value0:pitchLabel(n.pitch,n.pitchCents),value1:n.startSec.toFixed(3),value2:(n.startSec+n.durationSec).toFixed(3),value3:voice?.name??n.voiceId,value4:n.velocity});return <g key={n.id} id={noteDomId(n.id)} role="option" aria-selected={n.id===selection} aria-label={label} className={`nr-note nr-voice-${voiceIndex%4}${n.id===selection?' nr-selected':''}${n.velocity===0?' nr-silent':''}`} onClick={event=>{event.stopPropagation();onSelect(n.id);onSeek(n.startSec);}}>
          <title>{`${label} · ID ${n.id}`}</title><rect {...g}/>{g.width>=72&&<text x={g.x+5} y={g.y+12}>{pitchLabel(n.pitch)} · {voice?.name??t("声部")}</text>}
          <rect x={g.x-3} y={g.y-2} width={Math.max(6,g.width+6)} height={g.height+4} className="nr-hit"/>
        </g>;})}
        {currentInRange&&<g aria-hidden="true" className="nr-playhead"><line x1={timeToX(current!,layout)} x2={timeToX(current!,layout)} y1={0} y2={layout.height}/><path d={`M${timeToX(current!,layout)-5},0 h10 l-5,7 z`}/></g>}
      </svg>
    </div>
    {current!==null&&!currentInRange&&<p className="nr-notice">{t("音频播放位置在当前音符区间之外。")}</p>}
    {!doc.notes.length&&<p className="nr-empty">{t("当前版本没有音符。这里不生成示例音符；可等待真实转录结果或由工程加入音符。")}</p>}
    {selection&&!selected&&<p role="status" className="nr-notice">{t("所选音符已不在当前版本中，请重新选择。")}</p>}
    <p id={`${uid}-help`} className="nr-help">{t("聚焦卷帘后：← → 选择音符 · Home / End 首尾 · Enter 定位 · Esc 取消。输入框内按键只编辑文字。")}</p>
    {selected?<NoteEditor key={`${doc.id}:${selected.id}`} doc={doc} note={selected} onEdit={onEdit} onRemove={onRemove}/>:<p className="nr-empty">{t("选择音符后可查看音高、起止、力度与声部。{value0}",{value0:doc.stage==='raw'?t("原始输出只读，需先创建校订副本。"):''})}</p>}
  </section>;
}
