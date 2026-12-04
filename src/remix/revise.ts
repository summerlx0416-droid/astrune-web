import { clone, clipFadeEnvelope, type Composition } from "../domain/model";
import { remixCheck as check } from "./compiler";
import { WorkbenchError } from "../domain/errors";
export interface LocalRemixChange {
  kind: "delay_drums" | "gain_range" | "remove_repeat";
  section_id?: string;
  beats?: number;
  role?: "accompaniment" | "drum";
  start_sec?: number;
  end_sec?: number;
  delta_db?: number;
}
export function reviseComposition(
  comp: Composition,
  change: LocalRemixChange,
): { composition: Composition; diff: unknown[] } {
  const next = clone(comp),
    plan = next.remixPlan;
  if (plan?.schema_version === 2) throw new WorkbenchError("needs_review", "Funk候选须使用对应的局部调整并生成新声音");
  check(plan, "当前候选没有可编辑制作方案", "not_found");
  check(!plan!.request.production, "新版制作模板通过新候选执行局部修改，不直接覆盖当前分支", "needs_review");
  const diff: unknown[] = [];
  if (change.kind === "delay_drums") {
    const section = plan!.sections.find((s) => s.id === change.section_id);
    check(section, "段落ID不存在", "not_found");
    check(
      section!.id === "second",
      "第一段没有节奏增强声部；首版只调整第二段鼓进入点",
      "needs_review",
    );
    check(
      Number.isFinite(change.beats) && change.beats! > 0 && change.beats! <= 8,
      "延迟拍数需为0–8",
      "invalid_params",
    );
    const delta = (change.beats! * 60) / plan!.request.rhythm.bpm;
    for (const t of next.tracks.filter((t) =>
      plan!.tracks.some((x) => x.id === t.id && x.role === "drum"),
    ))
      for (const c of t.clips) {
        if (c.startSec + c.durationSec <= section!.start_sec) continue;
        const old = c.startSec;
        c.startSec += delta;
        c.durationSec = Math.min(
          c.durationSec,
          plan!.duration_sec - c.startSec,
        );
        if (c.durationSec > 0) {
          c.fadeOutSec = Math.min(c.fadeOutSec ?? 0, c.durationSec);
          delete c.fadeEnvelope;
        }
        diff.push({
          clip_id: c.id,
          before_start_sec: old,
          after_start_sec: c.startSec,
        });
      }
    for (const t of next.tracks)
      t.clips = t.clips.filter((c) => c.durationSec >= 0.001);
  } else if (change.kind === "gain_range") {
    const start = change.start_sec!,
      end = change.end_sec!,
      gain = 10 ** (change.delta_db! / 20);
    check(
      Number.isFinite(start) &&
        Number.isFinite(end) &&
        Number.isFinite(gain) &&
        start >= 0 &&
        end > start &&
        end <= plan!.duration_sec &&
        change.delta_db! >= -24 &&
        change.delta_db! <= 6,
      "局部增益范围或dB无效",
      "invalid_params",
    );
    check(
      change.role === "accompaniment" &&
        plan!.request.permissions.accompaniment_gain,
      "首版仅允许获准伴奏局部增益，不改变保护人声",
      "permission_denied",
    );
    for (const t of next.tracks.filter((t) =>
      plan!.tracks.some((x) => x.id === t.id && x.role === change.role),
    )) {
      const parts: typeof t.clips = [];
      for (const c of t.clips) {
        const boundaries = [
          c.startSec,
          ...[start, end].filter(
            (x) =>
              x > c.startSec + 0.001 && x < c.startSec + c.durationSec - 0.001,
          ),
          c.startSec + c.durationSec,
        ];
        for (let i = 0; i < boundaries.length - 1; i++) {
          const a = boundaries[i],
            b = boundaries[i + 1],
            offset = a - c.startSec,
            env = clipFadeEnvelope(c),
            affected = a >= start && b <= end;
          const part = {
            ...c,
            id: i === 0 ? c.id : crypto.randomUUID(),
            startSec: a,
            sourceOffsetSec: c.sourceOffsetSec + offset,
            durationSec: b - a,
            fadeInSec: 0,
            fadeOutSec: 0,
            fadeEnvelope: { ...env, offsetSec: env.offsetSec + offset },
            gain: (c.gain ?? 1) * (affected ? gain : 1),
          };
          check(part.gain <= 2, "增益超出浮点余量范围", "needs_review");
          parts.push(part);
          if (affected)
            diff.push({
              clip_id: part.id,
              start_sec: a,
              end_sec: b,
              gain_before: c.gain ?? 1,
              gain_after: part.gain,
            });
        }
      }
      t.clips = parts;
    }
  } else check(false, "此模板没有源句重复，不能猜测删除声部", "needs_review");
  check(diff.length > 0, "指定范围没有可修改的片段", "not_found");
  plan!.plan_revision++;
  plan!.tracks = plan!.tracks.map((t) => ({
    ...t,
    clips: next.tracks
      .find((x) => x.id === t.id)!
      .clips.map((c) => ({
        id: c.id,
        input_key:
          t.role === "drum"
            ? "drum-derived"
            : t.role === "accompaniment"
              ? "accompaniment"
              : "voice",
        start_sec: c.startSec,
        offset_sec:
          c.sourceOffsetSec -
          (t.role === "drum"
            ? 0
            : plan!.inputs.find(
                (i) =>
                  i.key ===
                  (t.role === "accompaniment" ? "accompaniment" : "voice"),
              )!.source_offset_sec),
        duration_sec: c.durationSec,
        gain: c.gain ?? 1,
        fade_in_sec: c.fadeInSec ?? 0,
        fade_out_sec: c.fadeOutSec ?? 0,
        ...(c.fadeEnvelope
          ? {
              fade_envelope: {
                offset_sec: c.fadeEnvelope.offsetSec,
                duration_sec: c.fadeEnvelope.durationSec,
                fade_in_sec: c.fadeEnvelope.fadeInSec,
                fade_out_sec: c.fadeEnvelope.fadeOutSec,
              },
            }
          : {}),
      })),
  }));
  return { composition: next, diff };
}
