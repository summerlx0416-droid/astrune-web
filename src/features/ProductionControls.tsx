import { useState } from "react";
import type { RemixRequest } from "../remix/schema";
import type { ProductionEdit } from "../remix/production-schema";

type Production = NonNullable<RemixRequest["production"]>;
export type LimitedEffect = Production["effects"][number];
export interface ProductionDraft {
  effectsAllowed: boolean;
  effects: LimitedEffect[];
  phraseStart: number;
  phraseEnd: number;
  destinationStart: number;
  destinationEnd: number;
  phraseConfirmed: boolean;
  repeat: boolean;
  move: boolean;
  slices: number;
  repeats: number;
}

export function defaultEffect(kind: LimitedEffect["kind"], start: number, end: number): LimitedEffect {
  const range = { start_sec: start, end_sec: end };
  if (kind === "eq") return { kind, ...range, low_db: -2, mid_db: 0, high_db: 1 };
  if (kind === "reverb") return { kind, ...range, room_sec: 0.28, wet: 0.1 };
  if (kind === "delay") return { kind, ...range, delay_sec: 0.25, feedback: 0.15, wet: 0.12 };
  return { kind, ...range, from_gain: 0.7, to_gain: 1 };
}

export function defaultProductionDraft(): ProductionDraft {
  return { effectsAllowed: false, effects: [], phraseStart: 4, phraseEnd: 6,
    destinationStart: 8, destinationEnd: 12, phraseConfirmed: false,
    repeat: false, move: false, slices: 4, repeats: 2 };
}

const effectNames: Record<LimitedEffect["kind"], string> = {
  eq: "三段 EQ", reverb: "有限混响", delay: "有限延迟", envelope: "音量包络",
};
const numberText = (value: number) => Number.isFinite(value) ? value.toFixed(2) : "未填写";

function NumberField({ label, value, onChange, min, max, step = "any" }: {
  label: string; value: number; onChange: (value: number) => void;
  min: number; max: number; step?: number | "any";
}) {
  return <label className="remix-field"><span>{label}</span>
    <input aria-label={label} type="number" required min={min} max={max} step={step}
      value={Number.isFinite(value) ? value : ""}
      onChange={event => onChange(event.currentTarget.value === "" ? NaN : Number(event.currentTarget.value))} />
  </label>;
}

function Check({ label, value, onChange, disabled = false }: {
  label: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean;
}) {
  return <label className="remix-check"><input type="checkbox" checked={value} disabled={disabled}
    onChange={event => onChange(event.currentTarget.checked)} /><span>{label}</span></label>;
}

export function EffectEditor({ effect, duration, onChange, label = "效果" }: {
  effect: LimitedEffect; duration: number; onChange: (effect: LimitedEffect) => void; label?: string;
}) {
  const changeNumber = (key: string, value: number) => onChange({ ...effect, [key]: value } as LimitedEffect);
  return <>
    <div className="remix-grid">
      <label className="remix-field"><span>{label}类型</span><select aria-label={`${label}类型`} value={effect.kind}
        onChange={event => {
          const kind = event.currentTarget.value;
          if (kind === "eq" || kind === "reverb" || kind === "delay" || kind === "envelope")
            onChange(defaultEffect(kind, effect.start_sec, effect.end_sec));
        }}>
        {Object.entries(effectNames).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
      </select></label>
      <NumberField label={`${label}开始 / 工程秒`} value={effect.start_sec} min={0} max={duration}
        onChange={value => changeNumber("start_sec", value)} />
      <NumberField label={`${label}结束 / 工程秒`} value={effect.end_sec} min={0} max={duration}
        onChange={value => changeNumber("end_sec", value)} />
    </div>
    <div className="remix-grid">
      {effect.kind === "eq" && <>
        <NumberField label={`${label}低频 / dB`} value={effect.low_db} min={-9} max={9} onChange={value => changeNumber("low_db", value)} />
        <NumberField label={`${label}中频 / dB`} value={effect.mid_db} min={-9} max={9} onChange={value => changeNumber("mid_db", value)} />
        <NumberField label={`${label}高频 / dB`} value={effect.high_db} min={-9} max={9} onChange={value => changeNumber("high_db", value)} />
      </>}
      {effect.kind === "reverb" && <>
        <NumberField label={`${label}混响时长 / 秒`} value={effect.room_sec} min={0.08} max={0.8} onChange={value => changeNumber("room_sec", value)} />
        <NumberField label={`${label}混响湿声比例`} value={effect.wet} min={0} max={0.25} onChange={value => changeNumber("wet", value)} />
      </>}
      {effect.kind === "delay" && <>
        <NumberField label={`${label}延迟 / 秒`} value={effect.delay_sec} min={0.03} max={0.75} onChange={value => changeNumber("delay_sec", value)} />
        <NumberField label={`${label}反馈比例`} value={effect.feedback} min={0} max={0.45} onChange={value => changeNumber("feedback", value)} />
        <NumberField label={`${label}延迟湿声比例`} value={effect.wet} min={0} max={0.35} onChange={value => changeNumber("wet", value)} />
      </>}
      {effect.kind === "envelope" && <>
        <NumberField label={`${label}开始音量倍数`} value={effect.from_gain} min={0} max={1.5} onChange={value => changeNumber("from_gain", value)} />
        <NumberField label={`${label}结束音量倍数`} value={effect.to_gain} min={0} max={1.5} onChange={value => changeNumber("to_gain", value)} />
      </>}
    </div>
  </>;
}

export function ProductionControls({ mode, draft, sourceStart, sourceEnd, duration, section, protectedRanges,
  hasStems, disabled, onChange, onListenPhrase }: {
  mode: "light" | "emotion" | "meme"; draft: ProductionDraft;
  sourceStart: number; sourceEnd: number; duration: number; section: number;
  protectedRanges: { start_sec: number; end_sec: number }[];
  hasStems: boolean; disabled: boolean; onChange: (patch: Partial<ProductionDraft>) => void;
  onListenPhrase: () => void;
}) {
  const validDuration = Number.isFinite(duration) && duration > 0 ? Math.min(60, duration) : 60;
  const conflict = mode === "meme" && protectedRanges.some(range =>
    draft.destinationStart < range.end_sec - sourceStart && draft.destinationEnd > range.start_sec - sourceStart);
  const changePhrase = (patch: Partial<ProductionDraft>) => onChange({ ...patch, phraseConfirmed: false });
  return <details className="remix-step" open={mode !== "light"}>
    <summary>{mode === "meme" ? "梗音句段与伴奏效果" : mode === "emotion" ? "情绪变化与伴奏效果" : "轻量重编的可选伴奏效果"}</summary>
    <fieldset disabled={disabled}>
      {mode === "meme" && <>
        <p className="hint">先完整保留原句，再在后面的指定范围切分、重复与停顿。句段边界由你试听确认；起音分析不能代替语义确认。</p>
        <div className="remix-grid">
          <NumberField label="原句开始 / 源秒" value={draft.phraseStart} min={sourceStart} max={sourceEnd}
            onChange={phraseStart => changePhrase({ phraseStart })} />
          <NumberField label="原句结束 / 源秒" value={draft.phraseEnd} min={sourceStart} max={sourceEnd}
            onChange={phraseEnd => changePhrase({ phraseEnd })} />
          <NumberField label="重编开始 / 工程秒" value={draft.destinationStart} min={0} max={validDuration}
            onChange={destinationStart => changePhrase({ destinationStart })} />
          <NumberField label="重编结束 / 工程秒" value={draft.destinationEnd} min={0} max={validDuration}
            onChange={destinationEnd => changePhrase({ destinationEnd })} />
          <NumberField label="句段切片数" value={draft.slices} min={2} max={8} step={1}
            onChange={slices => changePhrase({ slices })} />
          <NumberField label="组内每片连续重复 / 次" value={draft.repeats} min={1} max={4} step={1}
            onChange={repeats => changePhrase({ repeats })} />
        </div>
        <button type="button" onClick={onListenPhrase}>试听选定的原句</button>
        <Check label="我已试听并确认句段边界与表达，以及后续重编范围" value={draft.phraseConfirmed}
          onChange={phraseConfirmed => onChange({ phraseConfirmed })} />
        <Check label="允许重复这段人工确认的短句" value={draft.repeat} onChange={repeat => onChange({ repeat })} />
        <Check label="允许将这段短句节奏化移动到所选重编范围" value={draft.move} onChange={move => onChange({ move })} />
        <p className="hint">切片按所选组内重复次数排列，再随拍点循环至目标范围结束。B 使用更密切片与拍点；次数不代表整个目标只播放这么多次。</p>
        {conflict && <p className="remix-warning" role="alert">重编目标与现有保护范围重叠。请修改目标范围，或明确调整上方保护标记；切换模板不会自动缩小保护区。</p>}
      </>}
      <Check label="允许仅对独立伴奏应用以下有限效果（人声保持原速度、音高与表达）"
        value={draft.effectsAllowed} disabled={!hasStems && !draft.effectsAllowed} onChange={effectsAllowed => onChange({ effectsAllowed })} />
      {!hasStems && <p className="hint">使用伴奏效果前，请选择同次分离的人声与伴奏。情绪混音需要至少一项明确效果。</p>}
      <p className="hint">效果按工程秒应用，尾音止于所选范围。最多 4 项；小样、实时播放与导出采用同一处理配置。</p>
      <fieldset disabled={!draft.effectsAllowed || !hasStems}>
        {draft.effects.map((effect, index) => <div key={index}>
          <EffectEditor effect={effect} duration={validDuration} label={`效果 ${index + 1}`}
            onChange={next => onChange({ effects: draft.effects.map((item, i) => i === index ? next : item) })} />
          <button type="button" onClick={() => onChange({ effects: draft.effects.filter((_, i) => i !== index) })}>删除效果 {index + 1}</button>
        </div>)}
        <button type="button" disabled={draft.effects.length >= 4} onClick={() => onChange({ effects: [
          ...draft.effects, defaultEffect("eq", Math.min(Math.max(0, section), validDuration / 2), validDuration),
        ] })}>＋ 伴奏效果</button>
      </fieldset>
    </fieldset>
  </details>;
}

function effectDescription(effect: LimitedEffect) {
  const range = `${numberText(effect.start_sec)}–${numberText(effect.end_sec)} 秒`;
  if (effect.kind === "eq") return `${range} · EQ 低 ${effect.low_db} / 中 ${effect.mid_db} / 高 ${effect.high_db} dB`;
  if (effect.kind === "reverb") return `${range} · 混响 ${effect.room_sec} 秒，湿声 ${effect.wet}`;
  if (effect.kind === "delay") return `${range} · 延迟 ${effect.delay_sec} 秒，反馈 ${effect.feedback}，湿声 ${effect.wet}`;
  return `${range} · 音量包络 ${effect.from_gain} → ${effect.to_gain}`;
}

export function ProductionSummary({ production, history = [], variant }: {
  production: Production; history?: ProductionEdit[]; variant?: "A" | "B";
}) {
  const phrase = production.phrase;
  let slices = phrase?.slices ?? 2, repeats = phrase?.repeats ?? 1, removed = false;
  for (const edit of history) {
    if (edit.kind === "meme_pattern") { slices = edit.slices; repeats = edit.repeats; removed = false; }
    if (edit.kind === "remove_repeat") removed = true;
  }
  const actualSlices = variant === "B" ? Math.min(8, slices * 2) : slices;
  return <div>
    <p className="hint">制作配方 v{production.version} · 已用 {history.length}/3 轮局改 · 还可修改 {Math.max(0, 3 - history.length)} 轮</p>
    {production.effects.length > 0 && <ul aria-label="初始伴奏效果">
      {production.effects.map((effect, index) => <li key={index}>{effectDescription(effect)}</li>)}
    </ul>}
    {phrase && <p className="hint">人工确认原句：源 {numberText(phrase.source_start_sec)}–{numberText(phrase.source_end_sec)} 秒；
      首遍完整保留，工程 {numberText(phrase.destination_start_sec)}–{numberText(phrase.destination_end_sec)} 秒重编，
      {removed ? "当前已移除重复并恢复原句映射。" : `当前 ${actualSlices} 片，组内每片连续 ${repeats} 次，按拍循环至目标结束。`}</p>}
    {history.length > 0 && <ol aria-label="局部修改记录">{history.map((edit, index) => <li key={index}>
      {edit.kind === "effect_range" ? `伴奏 ${effectDescription(edit.effect)}`
        : edit.kind === "meme_pattern" ? `基础切片改为 ${edit.slices} 片，组内每片连续 ${edit.repeats} 次，按拍循环至目标结束`
        : edit.kind === "remove_repeat" ? "移除重编重复，恢复原句映射"
        : edit.kind === "delay_drums" ? `第二段鼓延后 ${edit.beats} 拍`
        : `伴奏 ${numberText(edit.start_sec)}–${numberText(edit.end_sec)} 秒调整 ${edit.delta_db} dB`}
    </li>)}</ol>}
    {history.length >= 3 && <p className="remix-warning">三轮局改预算已用完。当前候选和试听保留；请在下方听感记录列出尚未解决的切口、情绪或表达疑点。</p>}
  </div>;
}

export function ProductionLocalControls({ template, history, duration, section, hasAccompaniment,
  effectsAllowed, gainAllowed, disabled, onRevise }: {
  template: Production["template"]; history: ProductionEdit[]; duration: number; section: number;
  hasAccompaniment: boolean; effectsAllowed: boolean; gainAllowed: boolean; disabled: boolean;
  onRevise: (edit: ProductionEdit) => void;
}) {
  const [effect, setEffect] = useState<LimitedEffect>(() => defaultEffect("eq", section, Math.min(duration, section + 4)));
  const [beats, setBeats] = useState(2);
  const [gain, setGain] = useState(-3);
  const [slices, setSlices] = useState(4);
  const [repeats, setRepeats] = useState(2);
  const remaining = Math.max(0, 3 - history.length);
  return <fieldset disabled={disabled || remaining === 0}>
    <p className="hint">每次确认一项局改占一轮，完成后生成新候选并与修改前同窗试听。剩余 {remaining}/3 轮。</p>
    <div className="remix-grid">
      <NumberField label="第二段鼓延后 / 拍" value={beats} min={0.01} max={8} onChange={setBeats} />
      <button type="button" onClick={() => onRevise({ kind: "delay_drums", section_id: "second", beats })}>仅延后第二段鼓</button>
    </div>
    <fieldset disabled={!hasAccompaniment || (!effectsAllowed && !gainAllowed)}>
      <EffectEditor effect={effect} duration={duration} onChange={setEffect} label="局改效果" />
      <button type="button" disabled={!effectsAllowed} onClick={() => onRevise({ kind: "effect_range", role: "accompaniment", effect })}>仅在此范围增加伴奏效果</button>
      <div className="remix-grid">
        <NumberField label="此范围伴奏变化 / dB" value={gain} min={-24} max={3} onChange={setGain} />
        <button type="button" disabled={!gainAllowed || !effectsAllowed} onClick={() => onRevise({ kind: "gain_range", role: "accompaniment",
          start_sec: effect.start_sec, end_sec: effect.end_sec, delta_db: gain })}>仅调整此范围伴奏音量</button>
      </div>
    </fieldset>
    {!hasAccompaniment && <p className="hint">此候选没有独立伴奏，不能对原混音声称“只改伴奏”。</p>}
    {hasAccompaniment && !effectsAllowed && <p className="hint">此方案未授权伴奏效果；若需添加，请回到制作输入明确允许并生成新方案。</p>}
    {template === "meme" && <div className="remix-grid">
      <NumberField label="局改句段切片数" value={slices} min={2} max={8} step={1} onChange={setSlices} />
      <NumberField label="局改组内每片连续重复 / 次" value={repeats} min={1} max={4} step={1} onChange={setRepeats} />
      <button type="button" onClick={() => onRevise({ kind: "meme_pattern", slices, repeats })}>仅修改已确认句段节奏</button>
      <button type="button" onClick={() => onRevise({ kind: "remove_repeat" })}>移除句段重复并恢复原句</button>
    </div>}
  </fieldset>;
}
