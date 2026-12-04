import { z } from "zod";
import { videoConfigSchema, referenceCardSchema } from "../video/config";
import { validateVideoPlan } from "../video/plan";
import { clipFades, LIMITS, type Project } from "./model";
import { assert } from "./errors";
import { anyRemixPlanSchema as remixPlanSchema } from "../remix/any-schema";
import { limitedEffectSchema } from "../remix/production-schema";
import { parseNoteDocument } from "../score/notes";
import { parseNoteArrangementRecord, verifyNoteArrangementBindings } from "../score/arrangement-workflow";
import {parsePianoSimplificationRecords,verifyPianoSimplificationBindings} from '../score/piano-simplification-workflow';
import { verifyLocalNoteAdoptionBindings } from "../score/local-adoption";
import { MIDI_LIMITS } from "../score/midi";
import { parseMidiImportRecord } from "../score/midi-source";
import { parseTranscriptionRecord, verifyTranscriptionProjectBindings, TRANSCRIPTION_MIME } from "../score/transcription";
import { NOTE_REFERENCE_MANIFEST_MIME, parseNoteReferenceRetention, verifyNoteReferenceRetentionProjectBindings } from "../score/reference-retention";
import { NOTE_REFERENCE_MAX_MANIFEST_BYTES } from "../score/reference-identity";
const noteReferenceRetentionSchema = z.unknown().transform((value, ctx) => {
  try { return parseNoteReferenceRetention(value); }
  catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "无效参考音色回库记录" }); return z.NEVER; }
});
const transcriptionImportSchema = z.unknown().transform((value, ctx) => {
  try { return parseTranscriptionRecord(value); }
  catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "无效转录来源记录" }); return z.NEVER; }
});
const noteDocumentSchema = z.unknown().transform((value, ctx) => {
  try { return parseNoteDocument(value); }
  catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "无效音符文档" }); return z.NEVER; }
});
const noteArrangementSchema = z.unknown().transform((value, ctx) => {
  try { return parseNoteArrangementRecord(value); }
  catch (error) { ctx.addIssue({code:'custom',message:error instanceof Error?error.message:'无效音符编配记录'}); return z.NEVER; }
});
const pianoSimplificationSchema=z.unknown().transform((value,ctx)=>{
  try{return parsePianoSimplificationRecords(value);}
  catch(error){ctx.addIssue({code:'custom',message:error instanceof Error?error.message:'无效钢琴局部简化记录'});return z.NEVER;}
});
const midiImportSchema = z.unknown().transform((value, ctx) => {
  try { return parseMidiImportRecord(value); }
  catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "无效MIDI来源记录" }); return z.NEVER; }
});
const canonicalJson = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const id = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/);
const text = z.string().max(5000);
const name = z.string().min(1).max(200);
const sec = z.number().finite().min(0).max(LIMITS.projectSec);
const category = z.enum(["remix", "transcribe", "game", "guzheng", "piano"]);
const clip = z
  .object({
    id,
    assetId: id,
    name,
    startSec: sec,
    sourceOffsetSec: sec,
    durationSec: sec.min(0.001),
    gain: z.number().min(0).max(2).optional(),
    fadeInSec: sec.optional(),
    fadeOutSec: sec.optional(),
    audioEffects: z.array(limitedEffectSchema).max(8).optional(),
    fadeEnvelope: z
      .object({
        offsetSec: sec,
        durationSec: sec.min(0.001),
        fadeInSec: sec,
        fadeOutSec: sec,
      })
      .strict()
      .optional(),
  })
  .strict();
const track = z
  .object({
    id,
    name,
    gain: z.number().min(0).max(2),
    mute: z.boolean(),
    solo: z.boolean(),
    color: z.enum(["sage", "sand", "slate", "rose"]),
    clips: z.array(clip).max(1000),
  })
  .strict();
const composition = z
  .object({
    noteDocument: noteDocumentSchema.optional(),
    noteArrangement: noteArrangementSchema.optional(),
    pianoSimplifications:pianoSimplificationSchema.optional(),
    category,
    masterGain: z.number().min(0.05).max(1).optional(),
    remixPlan: remixPlanSchema.optional(),
    template: z.enum(["meme", "emotion", "light", "brazilian_funk"]),
    tracks: z.array(track).min(1).max(16),
    markers: z
      .array(z.object({ id, timeSec: sec, label: name }).strict())
      .max(100),
    brief: z
      .object({
        targetSec: sec.min(1),
        keep: text,
        allowed: text,
        forbidden: text,
        structure: text,
      })
      .strict(),
    config: z
      .object({
        game: name,
        tuning: name,
        difficulty: name,
        pianoMode: name,
        bpm: z.number().min(20).max(300).nullable(),
      })
      .strict(),
    video: videoConfigSchema,
    references: z.array(referenceCardSchema).max(100),
  })
  .strict();
const schema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    name,
    version: z.number().int().min(0),
    activeBranchId: id,
    noteReferenceRetentions: z.array(noteReferenceRetentionSchema).min(1).max(63).optional(),
    assets: z.record(
      id,
      z
        .object({
          id,
          name,
          kind: z.enum(["audio", "image", "midi", "score"]),
          mime: z.string().max(200),
          size: z.number().int().min(1).max(LIMITS.fileBytes),
          durationSec: z.number().finite().min(0).max(LIMITS.audioSec),
          sampleRate: z.number().min(0).max(192000),
          channels: z.number().int().min(0).max(8),
          hash: z.string().regex(/^[a-f0-9]{64}$/),
          peaks: z.array(z.number().min(0).max(1)).max(4096),
          provenance: text,
        })
        .strict(),
    ),
    branches: z
      .array(
        z
          .object({
            id,
            name,
            parentRevisionId: id.nullable(),
            sourceTranscriptionId: id.nullable(),
            status: z.enum(["working", "configuration"]),
            working: composition,
          })
          .strict(),
      )
      .min(1)
      .max(100),
    revisions: z
      .array(
        z
          .object({
            id,
            name,
            createdAt: z.iso.datetime(),
            branchId: id,
            parentRevisionId: id.nullable(),
            kind: z.enum(["snapshot", "restored", "transcription"]),
            composition,
            midiImport: midiImportSchema.optional(),
            transcriptionImport: transcriptionImportSchema.optional(),
            transcription: z
              .object({
                sourceAudioAssetId: id,
                origin: name,
                notes: z
                  .array(
                    z
                      .object({
                        pitch: z.number().int().min(0).max(127),
                        startSec: sec,
                        durationSec: sec.min(0.001),
                        velocity: z.number().min(0).max(1),
                      })
                      .strict(),
                  )
                  .min(0)
                  .max(50000),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(500),
    changes: z
      .array(
        z
          .object({
            commandId: id,
            command: z.string().max(100),
            source: z.enum(["user", "template", "agent"]),
            branchId: id,
            version: z.number().int().min(0),
            at: z.iso.datetime(),
            detail: text,
          })
          .strict(),
      )
      .max(20000),
    receipts: z
      .array(
        z
          .object({
            commandId: id,
            fingerprint: z.string().max(100000),
            value: z.unknown(),
            version: z.number().int().min(0),
          })
          .strict(),
      )
      .max(20000),
  })
  .strict();
export function validateProject(input: unknown): Project {
  const result = schema.safeParse(input);
  assert(
    result.success,
    `工程结构无效：${result.error?.issues[0]?.message ?? ""}`,
    "corrupt_package",
  );
  const p = result.data as Project;
  const unique = (items: string[], label: string) =>
    assert(
      new Set(items).size === items.length,
      `${label} ID 重复`,
      "corrupt_package",
    );
  unique(
    p.branches.map((b) => b.id),
    "分支",
  );
  unique(
    p.revisions.map((r) => r.id),
    "版本",
  );
  unique(
    p.receipts.map((r) => r.commandId),
    "命令",
  );
  assert(
    p.branches.some((b) => b.id === p.activeBranchId),
    "当前分支不存在",
    "corrupt_package",
  );
  assert(
    Object.keys(p.assets).length <= LIMITS.files - 1,
    "素材数量超限",
    "limit_exceeded",
  );
  for (const [key, asset] of Object.entries(p.assets)) {
    assert(key === asset.id, "素材 ID 与索引不一致", "corrupt_package");
    if (asset.kind === "audio")
      assert(
        asset.durationSec > 0 &&
          asset.sampleRate >= 8000 &&
          asset.channels >= 1,
        "音频元数据无效",
        "corrupt_package",
      );
    if (asset.kind === "midi")
      assert(asset.mime === "audio/midi" && asset.size <= MIDI_LIMITS.bytes && asset.durationSec === 0 &&
        asset.sampleRate === 0 && asset.channels === 0 && asset.peaks.length === 0,
        "MIDI源资产必须保持原文件限额及非音频规格", "corrupt_package");
    if (asset.kind === "score")
      assert((asset.mime === TRANSCRIPTION_MIME || asset.mime === NOTE_REFERENCE_MANIFEST_MIME && asset.size <= NOTE_REFERENCE_MAX_MANIFEST_BYTES) &&
        asset.durationSec === 0 && asset.sampleRate === 0 && asset.channels === 0 && asset.peaks.length === 0,
        "成果必须使用指定转录ZIP或参考音色清单类型及非音频规格", "corrupt_package");
  }
  const revisionExists = (rid: string | null) =>
    !rid || p.revisions.some((r) => r.id === rid);
  for (const b of p.branches) {
    assert(
      revisionExists(b.parentRevisionId),
      "分支源快照不存在",
      "corrupt_package",
    );
    if (b.sourceTranscriptionId)
      assert(
        p.revisions.some(
          (r) => r.id === b.sourceTranscriptionId && r.kind === "transcription",
        ),
        "转录来源无效",
        "corrupt_package",
      );
    if (
      ["game", "guzheng", "piano"].includes(b.working.category) &&
      b.status !== "configuration"
    )
      assert(
        b.sourceTranscriptionId || b.working.noteDocument?.stage === "corrected" || b.working.noteDocument?.stage === "arranged",
        "乐谱分支缺少原曲转录来源",
        "corrupt_package",
      );
  }
  for (const r of p.revisions) {
    assert(
      revisionExists(r.parentRevisionId) &&
        r.id !== r.parentRevisionId &&
        p.branches.some((b) => b.id === r.branchId),
      "版本来源无效",
      "corrupt_package",
    );
    if (r.midiImport) {
      const doc = r.composition.noteDocument, record = r.midiImport;
      assert(r.kind === "snapshot" && !r.transcription && doc?.stage === "raw" && doc.source.kind === "midi" &&
        doc.sourceRawRevisionId === null && doc.parentRevisionId === null && doc.notes.every(n => n.sourceNoteIds.length === 0),
        "MIDI来源记录只能属于不可变原始MIDI快照", "corrupt_package");
      const asset = p.assets[record.assetId];
      assert(asset?.kind === "midi" && record.assetId === doc.source.assetId && record.sha256 === doc.source.sha256 && asset.hash === record.sha256,
        "MIDI原始快照、来源记录与固定源资产不一致", "corrupt_package");
    }
    if (r.kind === "transcription") {
      const result = r.transcription;
      assert(
        result &&
          p.assets[result.sourceAudioAssetId]?.kind === "audio" &&
          r.composition.category === "transcribe",
        "转录版本必须包含原音频引用与真实音符数据，不能只声明版本名",
        "corrupt_package",
      );
      for (const note of result.notes)
        assert(
          note.startSec + note.durationSec <=
            p.assets[result.sourceAudioAssetId].durationSec + 0.01,
          "转录音符超出源音频范围",
          "corrupt_package",
        );
    }
  }
  for (const comp of [
    ...p.branches.map((b) => b.working),
    ...p.revisions.map((r) => r.composition),
  ]) {
    const notes = comp.noteDocument;
    if (notes) {
      assert(revisionExists(notes.parentRevisionId), "音符父版本不存在", "corrupt_package");
      if (notes.sourceRawRevisionId) {
        const raw = p.revisions.find(r => r.id === notes.sourceRawRevisionId);
        assert(raw && (raw.kind === "transcription" || raw.composition.noteDocument?.stage === "raw"), "音符原始来源必须是不可变转录快照", "corrupt_package");
        let rawIds: Set<string>;
        if (raw.kind === "transcription") {
          assert(notes.source.kind === "transcription" && notes.source.assetId === raw.transcription?.sourceAudioAssetId && notes.source.rangeStartSec === 0 && notes.source.rangeEndSec === notes.durationSec, "校订音符的素材与源转录快照不一致", "corrupt_package");
          rawIds = new Set(raw.transcription!.notes.map((_, i) => `legacy-note-${i}`));
        } else {
          const original = raw.composition.noteDocument!;
          const canonicalSource = (source: typeof notes.source) => JSON.stringify(Object.entries(source).sort(([a], [b]) => a.localeCompare(b)));
          assert(canonicalSource(original.source) === canonicalSource(notes.source) && original.durationSec === notes.durationSec, "校订音符的来源不能替换原始输出来源", "corrupt_package");
          rawIds = new Set(original.notes.map(note => note.id));
        }
        assert(notes.notes.every(note => note.sourceNoteIds.every(id => rawIds.has(id))), "音符引用了不存在的原始音符ID", "corrupt_package");
      } else if (notes.stage !== "raw") {
        assert(notes.notes.every(note => note.sourceNoteIds.length === 0), "校订文档缺少被引用的原始音符版本", "corrupt_package");
      }
      if (notes.source.kind !== "manual") {
        const asset = p.assets[notes.source.assetId];
        assert(asset && asset.hash === notes.source.sha256, "音符源素材引用或哈希无效", "corrupt_package");
        if (notes.source.kind === "transcription") assert(asset.kind === "audio" && notes.source.rangeEndSec <= asset.durationSec + 1e-9, "音符源区间超出音频", "corrupt_package");
        if (notes.source.kind === "midi") {
          assert(asset.kind === "midi", "MIDI音符来源必须是MIDI资产", "corrupt_package");
          if (notes.stage === "raw") {
            assert(p.revisions.some(r => r.midiImport && r.composition.noteDocument?.id === notes.id &&
              canonicalJson(r.composition.noteDocument) === canonicalJson(notes)),
              "原始MIDI文档缺少一致的不可变来源快照和记录", "corrupt_package");
          } else {
            const raw = p.revisions.find(r => r.id === notes.sourceRawRevisionId);
            assert(raw?.midiImport && raw.composition.noteDocument?.stage === "raw" && raw.composition.noteDocument.source.kind === "midi",
              "校订MIDI必须引用真实原始MIDI快照", "corrupt_package");
            let parent = notes.parentRevisionId;
            const visited = new Set<string>();
            while (parent !== raw.id) {
              assert(parent && !visited.has(parent), "MIDI音符父链缺失或循环", "corrupt_package");
              visited.add(parent);
              const ancestor = p.revisions.find(r => r.id === parent)?.composition.noteDocument;
              assert(ancestor && ancestor.stage !== "raw" && ancestor.source.kind === "midi" &&
                ancestor.source.assetId === notes.source.assetId && ancestor.source.sha256 === notes.source.sha256 &&
                ancestor.sourceRawRevisionId === raw.id, "MIDI音符父链更换了来源", "corrupt_package");
              parent = ancestor.parentRevisionId;
            }
          }
        }
      }
    }
    if (comp.remixPlan?.schema_version === 1 && !comp.remixPlan.request.production)
      assert(!comp.tracks.some(track => track.clips.some(c => c.audioEffects?.length)),
        "旧制作方案没有声明音频效果；请先创建明确授权的新制作候选", "corrupt_package");
    unique(
      comp.tracks.map((t) => t.id),
      "音轨",
    );
    unique(
      comp.tracks.flatMap((t) => t.clips.map((c) => c.id)),
      "片段",
    );
    for (const c of comp.tracks.flatMap((t) => t.clips)) {
      const a = p.assets[c.assetId];
      assert(
        a?.kind === "audio" &&
          c.sourceOffsetSec + c.durationSec <= a.durationSec + 0.00001 &&
          c.startSec + c.durationSec <= LIMITS.projectSec,
        "片段引用或裁剪范围无效",
        "corrupt_package",
      );
      const fades = clipFades(c);
      if (c.audioEffects?.length) assert(c.durationSec <= 60 && c.audioEffects.every(effect =>
        effect.end_sec > effect.start_sec && effect.end_sec <= c.durationSec), "有限效果范围超出片段", "corrupt_package");
      assert(
        fades.fadeInSec + fades.fadeOutSec <= c.durationSec + 1e-9,
        "淡入淡出总时长超过片段时长",
        "corrupt_package",
      );
      if (c.fadeEnvelope)
        assert(
          c.fadeEnvelope.offsetSec + c.durationSec <=
            c.fadeEnvelope.durationSec + 1e-9 &&
            c.fadeEnvelope.fadeInSec + c.fadeEnvelope.fadeOutSec <=
              c.fadeEnvelope.durationSec + 1e-9,
          "片段继承的淡入淡出包络无效",
          "corrupt_package",
        );
    }
    validateVideoPlan(comp.video, p.assets, comp.tracks.length);
    for (const sid of [
      comp.video.backgroundAssetId,
      ...(comp.video.visuals ?? []).map(v => v.assetId),
      ...comp.references.map((r) => r.imageAssetId),
      ...comp.references.map((r) => r.reusableVideo?.backgroundAssetId),
    ])
      if (sid)
        assert(
          p.assets[sid]?.kind === "image",
          "图片引用无效",
          "corrupt_package",
        );
    for (const s of comp.video.subtitles)
      assert(s.endSec > s.startSec, "字幕时间范围无效", "corrupt_package");
    for (const r of comp.references) {
      if (r.excerpt) assert(r.excerpt.endSec > r.excerpt.startSec, "参考片段范围无效", "corrupt_package");
      if (r.url) {
        let valid = false;
        try {
          valid = ["http:", "https:"].includes(new URL(r.url).protocol);
        } catch {
          /* Invalid URL */
        }
        assert(valid, "参考链接无效", "corrupt_package");
      }
    }
  }
  verifyTranscriptionProjectBindings(p);
  verifyLocalNoteAdoptionBindings(p);
  verifyNoteReferenceRetentionProjectBindings(p);
  verifyNoteArrangementBindings(p);
  verifyPianoSimplificationBindings(p);
  return p;
}
