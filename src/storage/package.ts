import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { LIMITS, type Project } from "../domain/model";
import { assert, WorkbenchError } from "../domain/errors";
import { validateProject } from "../domain/validation";
import { verifyMidiProjectSources } from "../score/midi-verification";
import { verifyTranscriptionProjectArtifacts } from "../score/transcription-artifact";
import { NOTE_REFERENCE_MANIFEST_MIME } from "../score/reference-retention";
import { hasProjectPedalControllers } from "../score/pedal-features";
import { hasProjectBoundedReferences } from "../score/bounded-reference-features";
import {hasGuzhengArrangementContent} from '../score/guzheng-features';

const projectFeaturesPath = "project-features.json";
const referenceFeature = "note_reference_retention_v1";
const pedalFeature = "note_pedal_controllers_v1";
const boundedReferenceFeature = "note_reference_bounded_windows_v1";
const pianoSimplificationFeature='piano_local_simplification_v1';
function hasPianoSimplificationContent(value:unknown):boolean {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const project=value as Record<string,unknown>,compositions:unknown[]=[];
  for(const [key,field]of [['revisions','composition'],['branches','working']]){
    const entries=project[key];if(!Array.isArray(entries))continue;
    for(const entry of entries)if(entry&&typeof entry==='object'&&!Array.isArray(entry))compositions.push((entry as Record<string,unknown>)[field]);
  }
  // Presence is a format marker even when its value is invalid. Gate before parsing.
  return compositions.some(c=>!!c&&typeof c==='object'&&!Array.isArray(c)&&Object.hasOwn(c,'pianoSimplifications'));
}
function hasNoteReferenceContent(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (Object.hasOwn(value, "noteReferenceRetentions")) return true;
  const assets = (value as Record<string, unknown>).assets;
  return !!assets && typeof assets === "object" && !Array.isArray(assets) &&
    Object.values(assets).some(asset => !!asset && typeof asset === "object" &&
      (asset as Record<string, unknown>).mime === NOTE_REFERENCE_MANIFEST_MIME);
}
function projectPackageFeatures(project: unknown): string[] {
  const browserTranscription=!!project&&typeof project==='object'&&Array.isArray((project as Project).revisions)&&
    (project as Project).revisions.some(revision=>revision.transcriptionImport?.format==='shengxu-browser-transcription/1');
  return [hasNoteReferenceContent(project) ? referenceFeature : null,
    hasProjectPedalControllers(project) ? pedalFeature : null,
    hasProjectBoundedReferences(project) ? boundedReferenceFeature : null,
    hasPianoSimplificationContent(project)?pianoSimplificationFeature:null,
    hasGuzhengArrangementContent(project)?'guzheng_arrangement_v1':null,
    browserTranscription?'browser_transcription_v1':null].filter((feature): feature is string => feature !== null);
}
function verifyProjectPackageFeatures(project: unknown, files: Record<string, Uint8Array>): void {
  const features = projectPackageFeatures(project), required = features.length > 0, bytes = files[projectFeaturesPath];
  if (!bytes) {
    assert(!required, "工程内容缺少所需特性声明", "corrupt_package");
    return;
  }
  assert(required && bytes.length > 0 && bytes.length <= 1024, "工程特性声明与内容不一致或超限", "corrupt_package");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  assert(!!value && typeof value === "object" && !Array.isArray(value), "工程特性声明无效", "corrupt_package");
  const declaration = value as Record<string, unknown>;
  assert(Object.keys(declaration).length === 2 && Object.hasOwn(declaration, "format") &&
    Object.hasOwn(declaration, "required_features") && declaration.format === "shengxu-project-features/1" &&
    Array.isArray(declaration.required_features) && declaration.required_features.length === features.length &&
    declaration.required_features.every((feature, i) => feature === features[i]),
    "工程特性声明不兼容", "corrupt_package");
  const canonical = strToU8(JSON.stringify({ format: "shengxu-project-features/1", required_features: features }));
  assert(bytes.length === canonical.length && bytes.every((byte, i) => byte === canonical[i]),
    "工程特性声明必须保持规范 JSON，不能隐藏重复字段", "corrupt_package");
}
export async function sha256(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function exportPackage(
  project: Project,
  blobs: Map<string, Blob>,
): Promise<Blob> {
  validateProject(project);
  const files: Record<string, Uint8Array> = {
    "project.json": strToU8(JSON.stringify(project)),
  };
  const features = projectPackageFeatures(project);
  if (features.length) files[projectFeaturesPath] = strToU8(JSON.stringify({
    format: "shengxu-project-features/1", required_features: features,
  }));
  let total = files["project.json"].length;
  assert(
    total <= 8 * 1024 * 1024,
    "工程描述超过 8 MiB，请另建工程或减少历史记录",
    "limit_exceeded",
  );
  total += files[projectFeaturesPath]?.length ?? 0;
  for (const asset of Object.values(project.assets)) {
    const blob = blobs.get(asset.id);
    assert(
      blob && blob.size === asset.size,
      `素材缺失或损坏：${asset.name}`,
      "corrupt_package",
    );
    assert(
      (await sha256(blob)) === asset.hash,
      `素材校验失败：${asset.name}`,
      "corrupt_package",
    );
    total += blob.size;
    assert(
      total <= LIMITS.packageBytes,
      "工程包展开大小超过 256 MiB",
      "limit_exceeded",
    );
    files[`assets/${asset.id}`] = new Uint8Array(await blob.arrayBuffer());
  }
  verifyMidiProjectSources(project,id=>({bytes:files[`assets/${id}`],sha256:project.assets[id].hash}));
  verifyTranscriptionProjectArtifacts(project,id=>({bytes:files[`assets/${id}`],sha256:project.assets[id].hash}));
  const archive = zipSync(files, { level: 0 });
  assert(
    archive.length <= LIMITS.packageBytes,
    "最终工程包超过 256 MiB",
    "limit_exceeded",
  );
  return new Blob([archive as Uint8Array<ArrayBuffer>], {
    type: "application/zip",
  });
}
// Inspect central directory sizes before decompression, so a compressed bomb
// cannot allocate its declared output before we apply our budget.
export function inspectZip(
  bytes: Uint8Array,
  format: "project" | "project2" | "library" | "backup" = "project",
): Set<string> {
  assert(
    bytes.length >= 22 && bytes.length <= LIMITS.packageBytes,
    "工程包为空、损坏或超限",
    "corrupt_package",
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (
      view.getUint32(i, true) === 0x06054b50 &&
      i + 22 + view.getUint16(i + 20, true) === bytes.length
    ) {
      end = i;
      break;
    }
  assert(end >= 0, "ZIP 目录缺失", "corrupt_package");
  assert(
    view.getUint16(end + 20, true) === 0,
    "工程包不接受 ZIP 注释",
    "corrupt_package",
  );
  assert(
    view.getUint16(end + 4, true) === 0 && view.getUint16(end + 6, true) === 0,
    "不支持分卷 ZIP",
    "corrupt_package",
  );
  const count = view.getUint16(end + 10, true);
  assert(
    count > 0 &&
      count <= LIMITS.files &&
      count === view.getUint16(end + 8, true),
    "文件数量超限",
    "limit_exceeded",
  );
  let pos = view.getUint32(end + 16, true);
  const dirEnd = pos + view.getUint32(end + 12, true);
  assert(dirEnd === end, "ZIP 目录范围错误", "corrupt_package");
  const paths = new Set<string>();
  const ranges: [number, number][] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    assert(
      pos + 46 <= dirEnd && view.getUint32(pos, true) === 0x02014b50,
      "ZIP 目录损坏",
      "corrupt_package",
    );
    const size = view.getUint32(pos + 24, true);
    const compressed = view.getUint32(pos + 20, true);
    const filenameLen = view.getUint16(pos + 28, true);
    const local = view.getUint32(pos + 42, true);
    const next =
      pos +
      46 +
      filenameLen +
      view.getUint16(pos + 30, true) +
      view.getUint16(pos + 32, true);
    assert(next <= dirEnd, "ZIP 条目越界", "corrupt_package");
    const path = strFromU8(bytes.subarray(pos + 46, pos + 46 + filenameLen));
    assert(
      format === "project"
        ? path === "project.json" || path === projectFeaturesPath || /^assets\/[a-zA-Z0-9-]{1,100}$/.test(path)
        : path === "library.json" ||
            (format === "project2" && path === "project.json") ||
            (format === "backup" && path === "library.sqlite") ||
            /^blobs\/[a-f0-9]{64}$/.test(path),
      "工程包包含异常路径",
      "corrupt_package",
    );
    assert(!paths.has(path), "ZIP 包含重复路径", "corrupt_package");
    paths.add(path);
    assert(
      (view.getUint16(pos + 8, true) & 1) === 0 &&
        view.getUint16(pos + 10, true) === 0,
      "第一阶段只接受本工作台生成的未压缩工程包",
      "corrupt_package",
    );
    if (view.getUint16(pos + 10, true) === 0)
      assert(
        size === compressed,
        "未压缩 ZIP 大小声明不一致",
        "corrupt_package",
      );
    assert(
      size <=
        (path === projectFeaturesPath ? 1024 : ["project.json", "library.json"].includes(path)
          ? 8 * 1024 * 1024
          : LIMITS.fileBytes),
      "ZIP 单个条目过大",
      "limit_exceeded",
    );
    total += size;
    assert(
      total <= LIMITS.packageBytes,
      "ZIP 展开大小超过 256 MiB",
      "limit_exceeded",
    );
    assert(
      local + 30 <= dirEnd && view.getUint32(local, true) === 0x04034b50,
      "ZIP 本地条目损坏",
      "corrupt_package",
    );
    const localNameLen = view.getUint16(local + 26, true);
    const dataStart =
      local + 30 + localNameLen + view.getUint16(local + 28, true);
    assert(
      dataStart + compressed <= view.getUint32(end + 16, true) &&
        strFromU8(bytes.subarray(local + 30, local + 30 + localNameLen)) ===
          path,
      "ZIP 本地路径或范围不一致",
      "corrupt_package",
    );
    assert(
      view.getUint16(local + 8, true) === view.getUint16(pos + 10, true) &&
        view.getUint16(local + 6, true) === view.getUint16(pos + 8, true),
      "ZIP 本地编码声明不一致",
      "corrupt_package",
    );
    assert(
      ranges.every(
        ([start, finish]) => dataStart + compressed <= start || local >= finish,
      ),
      "ZIP 数据范围重叠",
      "corrupt_package",
    );
    ranges.push([local, dataStart + compressed]);
    // fflate uses local sizes for non-descriptor entries; reject mismatches too.
    if (!(view.getUint16(local + 6, true) & 8))
      assert(
        view.getUint32(local + 22, true) === size &&
          view.getUint32(local + 18, true) === compressed,
        "ZIP 大小声明不一致",
        "corrupt_package",
      );
    pos = next;
  }
  assert(
    pos === dirEnd &&
      paths.has(format === "project" ? "project.json" : "library.json") &&
      (format !== "project2" || paths.has("project.json")),
    "工程描述缺失",
    "corrupt_package",
  );
  return paths;
}
export async function importPackage(
  file: Blob,
): Promise<{ project: Project; blobs: Map<string, Blob> }> {
  assert(
    file.size <= LIMITS.packageBytes,
    "工程包超过 256 MiB",
    "limit_exceeded",
  );
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const paths = inspectZip(bytes);
    const files = unzipSync(bytes);
    verifyChecksums(bytes, files);
    const rawProject: unknown = JSON.parse(strFromU8(files["project.json"]));
    verifyProjectPackageFeatures(rawProject, files);
    const project = validateProject(rawProject);
    const blobs = new Map<string, Blob>();
    assert(
      paths.size === Object.keys(project.assets).length + 1 + (files[projectFeaturesPath] ? 1 : 0),
      "工程包包含未声明素材或缺失素材",
      "corrupt_package",
    );
    for (const asset of Object.values(project.assets)) {
      const data = files[`assets/${asset.id}`];
      assert(
        data && data.length === asset.size,
        `素材缺失或大小不符：${asset.name}`,
        "corrupt_package",
      );
      const blob = new Blob([data as Uint8Array<ArrayBuffer>], {
        type: asset.mime,
      });
      assert(
        (await sha256(blob)) === asset.hash,
        `素材完整性校验失败：${asset.name}`,
        "corrupt_package",
      );
      blobs.set(asset.id, blob);
    }
    verifyMidiProjectSources(project,id=>({bytes:files[`assets/${id}`],sha256:project.assets[id].hash}));
    verifyTranscriptionProjectArtifacts(project,id=>({bytes:files[`assets/${id}`],sha256:project.assets[id].hash}));
    return { project, blobs };
  } catch (e) {
    if (e instanceof WorkbenchError) throw e;
    throw new WorkbenchError(
      "corrupt_package",
      "无法导入工程包：ZIP 或工程描述损坏",
    );
  }
}
const crcTable = Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function verifyChecksums(
  bytes: Uint8Array,
  files: Record<string, Uint8Array>,
) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  let pos = view.getUint32(end + 16, true);
  for (let n = 0; n < view.getUint16(end + 10, true); n++) {
    const nameLen = view.getUint16(pos + 28, true);
    const path = strFromU8(bytes.subarray(pos + 46, pos + 46 + nameLen));
    const data = files[path];
    assert(
      data &&
        data.length === view.getUint32(pos + 24, true) &&
        crc32(data) === view.getUint32(pos + 16, true),
      "ZIP 数据校验失败",
      "corrupt_package",
    );
    pos +=
      46 +
      nameLen +
      view.getUint16(pos + 30, true) +
      view.getUint16(pos + 32, true);
  }
}
