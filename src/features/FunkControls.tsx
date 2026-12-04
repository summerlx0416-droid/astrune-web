import { useEffect, useId, useRef, useState } from "react";
import "./funk-controls.css";

export interface FunkDraft {
  jobId: string;
  kick: string;
  snare: string;
  hat: string;
  tom: string;
  hookStart: number;
  hookEnd: number;
  hookPattern: "two_hits" | "stutter";
  repeat: boolean;
  move: boolean;
  percussionGain: number;
  entryBeat: number;
  bassGain: number;
  gateFloor: number;
  duckDepth: number;
  fillEveryBars: 1 | 2 | 4;
}

export interface FunkControlsProps {
  oneShotAssets: {
    revision_id: string;
    name: string;
    duration_sec: number;
  }[];
  fourJobs: {
    job_id: string;
    label: string;
    roles: { vocal: string; drum: string; bass: string; other: string };
  }[];
  draft: FunkDraft;
  onChange: (patch: Partial<FunkDraft>) => void;
  disabled: boolean;
  separating: boolean;
  onSeparate: () => void;
  sourceStart: number;
  sourceEnd: number;
}

function NumberField({
  id,
  label,
  value,
  min,
  max,
  hint,
  validate,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  hint?: string;
  validate?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() =>
    Number.isFinite(value) ? String(value) : "",
  );
  const input = useRef<HTMLInputElement>(null);
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (Object.is(value, lastEmitted.current)) return;
    lastEmitted.current = value;
    setText(Number.isFinite(value) ? String(value) : "");
  }, [value]);

  const parsed = text.trim() === "" ? NaN : Number(text);
  const error = !Number.isFinite(parsed)
    ? "请填写一个数字。"
    : parsed < min || parsed > max
      ? `请填写 ${min} 到 ${max} 之间的数值。`
      : (validate?.(parsed) ?? "");

  useEffect(() => {
    input.current?.setCustomValidity(error);
  }, [error]);

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : "", error ? errorId : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="remix-field">
      <label htmlFor={id}>{label}</label>
      <input
        ref={input}
        id={id}
        type="number"
        inputMode="decimal"
        required
        min={min}
        max={max}
        step="any"
        value={text}
        aria-invalid={!!error}
        aria-describedby={describedBy || undefined}
        onChange={(event) => {
          const nextText = event.currentTarget.value;
          setText(nextText);
          if (nextText.trim() === "") return;
          const nextValue = Number(nextText);
          if (!Number.isFinite(nextValue)) return;
          lastEmitted.current = nextValue;
          onChange(nextValue);
        }}
      />
      {hint && <small id={hintId}>{hint}</small>}
      {error && (
        <small className="remix-error" id={errorId}>
          {error}
        </small>
      )}
    </div>
  );
}

export function FunkControls({
  oneShotAssets,
  fourJobs,
  draft,
  onChange,
  disabled,
  separating,
  onSeparate,
  sourceStart,
  sourceEnd,
}: FunkControlsProps) {
  const prefix = useId();
  const selectedJob = fourJobs.find((job) => job.job_id === draft.jobId);
  const selectedJobMissing = !!draft.jobId && !selectedJob;
  const headingId = `${prefix}-heading`;
  const sourceRangeValid =
    Number.isFinite(sourceStart) &&
    Number.isFinite(sourceEnd) &&
    sourceStart >= 0 &&
    sourceEnd > sourceStart &&
    sourceEnd <= 600;
  const hookMin = sourceRangeValid ? sourceStart : 0;
  const hookMax = sourceRangeValid ? sourceEnd : 600;

  const sampleSelect = (
    key: "kick" | "snare" | "hat" | "tom",
    label: string,
    optional = false,
  ) => {
    const id = `${prefix}-${key}`;
    const selectedMissing =
      !!draft[key] &&
      !oneShotAssets.some((asset) => asset.revision_id === draft[key]);
    return (
      <div className="remix-field">
        <label htmlFor={id}>{label}</label>
        <select
          ref={(element) => {
            element?.setCustomValidity(
              selectedMissing ? "请重新选择该声音。" : "",
            );
          }}
          id={id}
          required={!optional}
          value={draft[key]}
          disabled={!oneShotAssets.length}
          aria-invalid={selectedMissing || undefined}
          aria-describedby={selectedMissing ? `${id}-error` : undefined}
          onChange={(event) => onChange({ [key]: event.currentTarget.value })}
        >
          <option value="">
            {optional
              ? "不使用通鼓"
              : oneShotAssets.length
                ? "选择短打击乐素材"
                : "还没有短打击乐素材"}
          </option>
          {selectedMissing && (
            <option value={draft[key]} disabled>
              原素材不可用，请重新选择
            </option>
          )}
          {oneShotAssets.map((asset) => (
            <option value={asset.revision_id} key={asset.revision_id}>
              {asset.name} · {asset.duration_sec.toFixed(2)} 秒
            </option>
          ))}
        </select>
        {selectedMissing && (
          <small className="remix-error" id={`${id}-error`}>
            请重新选择该声音。
          </small>
        )}
      </div>
    );
  };

  return (
    <section
      className="funk-controls"
      data-testid="funk-controls"
      aria-labelledby={headingId}
    >
      <h4 id={headingId}>Brazilian Funk 设置</h4>
      <p className="hint">编排鼓点与低音，再用原歌短句做呼应。</p>
      <fieldset disabled={disabled || separating}>
        <section className="funk-group" aria-labelledby={`${prefix}-stems`}>
          <h5 id={`${prefix}-stems`}>歌曲声部</h5>
          <div className="remix-actions">
            <button type="button" onClick={onSeparate}>
              {separating ? "正在分离歌曲声部…" : "分离歌曲声部"}
            </button>
            <span className="hint" role="status">
              {separating
                ? "分离完成后可选择这组声部。"
                : "已分离的结果可以直接复用。"}
            </span>
          </div>
          <div className="remix-field">
            <label htmlFor={`${prefix}-job`}>使用哪组歌曲声部</label>
            <select
              ref={(element) => {
                element?.setCustomValidity(
                  selectedJobMissing ? "请重新选择一组可用声部。" : "",
                );
              }}
              id={`${prefix}-job`}
              required
              disabled={!fourJobs.length}
              value={draft.jobId}
              aria-describedby={[
                `${prefix}-stems-hint`,
                selectedJobMissing ? `${prefix}-job-error` : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-invalid={selectedJobMissing || undefined}
              onChange={(event) =>
                onChange({ jobId: event.currentTarget.value })
              }
            >
              <option value="">
                {fourJobs.length ? "选择可复用的歌曲声部" : "未找到可用歌曲声部"}
              </option>
              {selectedJobMissing && (
                <option value={draft.jobId} disabled>
                  原分离结果不可用，请重新选择
                </option>
              )}
              {fourJobs.map((job) => (
                <option value={job.job_id} key={job.job_id}>
                  {job.label}
                </option>
              ))}
            </select>
            <small id={`${prefix}-stems-hint`}>
              人声、原鼓、低音和其他伴奏整组选择，来自同一次分离。
            </small>
            {selectedJobMissing && (
              <small className="remix-error" id={`${prefix}-job-error`}>
                请重新选择一组可用声部，或再次分离歌曲。
              </small>
            )}
          </div>
          <ul className="funk-role-list" aria-label="歌曲声部">
            {["人声", "原鼓", "低音", "其他伴奏"].map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </section>

        <section className="funk-group" aria-labelledby={`${prefix}-drums`}>
          <h5 id={`${prefix}-drums`}>鼓点</h5>
          <div className="remix-grid">
            {sampleSelect("kick", "底鼓（必选）")}
            {sampleSelect("snare", "军鼓 / 拍手（必选）")}
            {sampleSelect("hat", "踩镲（必选）")}
            {sampleSelect("tom", "通鼓（可选）", true)}
          </div>
          {!oneShotAssets.length && (
            <p className="hint">
              请先把不超过 1 秒的短打击乐声音加入素材库，再回来选择。
            </p>
          )}
          <div className="remix-grid">
            <NumberField
              id={`${prefix}-percussion-gain`}
              label="新增鼓点音量"
              value={draft.percussionGain}
              min={0.05}
              max={1}
              onChange={(percussionGain) => onChange({ percussionGain })}
            />
            <NumberField
              id={`${prefix}-entry-beat`}
              label="进鼓位置 / 拍"
              value={draft.entryBeat}
              min={0}
              max={150}
              hint="从作品开头计数，0 为首拍。"
              onChange={(entryBeat) => onChange({ entryBeat })}
            />
            <div className="remix-field">
              <label htmlFor={`${prefix}-fill`}>加花间隔</label>
              <select
                id={`${prefix}-fill`}
                value={draft.fillEveryBars}
                onChange={(event) => {
                  const value = Number(event.currentTarget.value);
                  if (value === 1 || value === 2 || value === 4)
                    onChange({ fillEveryBars: value });
                }}
              >
                <option value={1}>每小节</option>
                <option value={2}>每 2 小节</option>
                <option value={4}>每 4 小节</option>
              </select>
            </div>
          </div>
        </section>

        <section className="funk-group" aria-labelledby={`${prefix}-bass`}>
          <h5 id={`${prefix}-bass`}>低音</h5>
          <div className="remix-grid">
            <NumberField
              id={`${prefix}-bass-gain`}
              label="低音音量"
              value={draft.bassGain}
              min={0}
              max={2}
              hint="1 为原音量。"
              onChange={(bassGain) => onChange({ bassGain })}
            />
            <NumberField
              id={`${prefix}-gate-floor`}
              label="低音间隙保留量"
              value={draft.gateFloor}
              min={0}
              max={1}
              hint="0 留白，1 连续保留。"
              onChange={(gateFloor) => onChange({ gateFloor })}
            />
            <NumberField
              id={`${prefix}-duck-depth`}
              label="底鼓落下时的低音避让"
              value={draft.duckDepth}
              min={0}
              max={1}
              hint="越大，底鼓落点处的低音压低越多。"
              onChange={(duckDepth) => onChange({ duckDepth })}
            />
          </div>
        </section>

        <section className="funk-group" aria-labelledby={`${prefix}-hook`}>
          <h5 id={`${prefix}-hook`}>原歌短句</h5>
          <p className="hint">
            已标记的人声保护范围继续保留。短句保持原速度与原音高。
          </p>
          {!sourceRangeValid && (
            <p className="remix-error" role="alert">
              请先设置有效的原歌使用范围，再选择短句。
            </p>
          )}
          <div className="remix-grid">
            <NumberField
              id={`${prefix}-hook-start`}
              label="短句开始 / 原歌秒"
              value={draft.hookStart}
              min={hookMin}
              max={hookMax}
              validate={(start) =>
                !sourceRangeValid
                  ? "请先设置有效的原歌使用范围。"
                  : start >= draft.hookEnd
                    ? "开始时间须早于短句结束时间。"
                    : draft.hookEnd - start < 0.08 || draft.hookEnd - start > 2
                      ? "短句时长须为 0.08–2 秒。"
                    : ""
              }
              onChange={(hookStart) => onChange({ hookStart })}
            />
            <NumberField
              id={`${prefix}-hook-end`}
              label="短句结束 / 原歌秒"
              value={draft.hookEnd}
              min={hookMin}
              max={hookMax}
              validate={(end) =>
                !sourceRangeValid
                  ? "请先设置有效的原歌使用范围。"
                  : end <= draft.hookStart
                    ? "结束时间须晚于短句开始时间。"
                    : end - draft.hookStart < 0.08 || end - draft.hookStart > 2
                      ? "短句时长须为 0.08–2 秒。"
                    : ""
              }
              onChange={(hookEnd) => onChange({ hookEnd })}
            />
            <div className="remix-field">
              <label htmlFor={`${prefix}-hook-pattern`}>短句编排</label>
              <select
                id={`${prefix}-hook-pattern`}
                value={draft.hookPattern}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value === "two_hits" || value === "stutter")
                    onChange({ hookPattern: value });
                }}
              >
                <option value="two_hits">两次应答</option>
                <option value="stutter">快速切分</option>
              </select>
            </div>
          </div>
          <label className="remix-check" htmlFor={`${prefix}-repeat`}>
            <input
              id={`${prefix}-repeat`}
              type="checkbox"
              checked={draft.repeat}
              onChange={(event) => onChange({ repeat: event.currentTarget.checked })}
            />
            <span>允许重复这段短句</span>
          </label>
          <label className="remix-check" htmlFor={`${prefix}-move`}>
            <input
              id={`${prefix}-move`}
              type="checkbox"
              checked={draft.move}
              onChange={(event) => onChange({ move: event.currentTarget.checked })}
            />
            <span>允许把这段短句移到新的位置</span>
          </label>
        </section>
      </fieldset>
    </section>
  );
}
