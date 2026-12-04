import type { Project } from '../domain/model';
import type { PerformanceNote } from './types';
import { prepareLocalNoteComparison } from './local-adoption';

export const LOCAL_NOTE_MATCHING_POLICY = 'shengxu-local-note-suggestions/1' as const;
/** Editing suggestions only; these are not transcription accuracy/quality gates. */
export const LOCAL_NOTE_MATCHING_LIMITS = Object.freeze({
  onsetWindowSec: 0.05,
  pitchWindowCents: 50,
  maxSuggestedPairs: 20_000,
  maxPairInspections: 100_000,
});

export interface LocalNoteSuggestion {
  baseNoteId: string;
  candidateNoteId: string;
  onsetDeltaSec: number;
  endDeltaSec: number;
  durationDeltaSec: number;
  pitchDeltaCents: number;
  velocityDelta: number;
  baseVoiceId: string;
  candidateVoiceId: string;
  requiresVoiceMapping: true;
  ambiguous: boolean;
}

type PreparedComparison = ReturnType<typeof prepareLocalNoteComparison>;
export type LocalNoteComparison = PreparedComparison & {
  matchingPolicy: typeof LOCAL_NOTE_MATCHING_POLICY;
  matchingStatus: 'complete' | 'too_dense';
  matchingLimits: typeof LOCAL_NOTE_MATCHING_LIMITS;
  inspectedCandidatePairs: number;
  suggestedPairs: LocalNoteSuggestion[];
  ambiguousBaseIds: string[];
  ambiguousCandidateIds: string[];
  warnings: string[];
};

const PITCH_BUCKET_CENTS = 50;
const byId = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const totalCents = (note: PerformanceNote): number => note.pitch * 100 + note.pitchCents;
const byOnset = (a: PerformanceNote, b: PerformanceNote): number =>
  a.startSec - b.startSec || byId(a.id, b.id);

function lowerBoundWindow(notes: readonly PerformanceNote[], onset: number, window: number): number {
  let low = 0, high = notes.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    // Use the same subtraction as the final threshold test; adding a window to
    // an onset first can round differently at an inclusive threshold boundary.
    if (notes[middle].startSec - onset < -window) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Read-only edit comparison. Source/version/range validation belongs to the shared preparer.
 * Every returned edge is only a nearby possibility; no chosen note or target voice is inferred.
 * Pitch buckets plus binary onset windows avoid a full base-by-candidate product. A hard
 * inspection bound also covers adversarial same-onset/same-pitch clusters.
 */
export function compareLocalNotes(
  project: Project,
  baseRevisionId: string,
  candidateRawRevisionId: string,
  startSec: number,
  endSec: number,
): LocalNoteComparison {
  const prepared = prepareLocalNoteComparison(project, baseRevisionId, candidateRawRevisionId, startSec, endSec);
  const warnings = ['邻近建议不代表正确音；时长、力度和声部仍须比较，采用前逐项明确选择。'];
  if (prepared.lockedBase.length) warnings.push(`${prepared.lockedBase.length}个旧音符由固定范围规则锁定，不参与匹配建议。`);
  if (prepared.baseDocument.pedal.some(event => (event.controller ?? 64) === 64 && event.value >= 64)) {
    warnings.push('踏板事件保持原样；局部改音可能改变选区外的延音或尾音，本比较不保证范围外PCM一致。');
  }
  if (!prepared.candidateNotes.length) warnings.push('此候选没有检测到音符；不据此删除原音，识别质量未评估。');
  if (prepared.candidateDocument.notes.some(note => note.startSec === 0 ||
    note.startSec + note.durationSec >= prepared.candidateDocument.durationSec)) {
    warnings.push('候选包含分析窗口边缘事件，起止可能受截取影响，须与原音比较。');
  }

  // Keep every prepared candidate in the returned facts. Only fully contained notes enter
  // the suggestion index: a boundary fragment must never look like a selectable replacement.
  const buckets = new Map<number, PerformanceNote[]>();
  let outsideCandidates = 0;
  for (const note of prepared.candidateNotes) {
    if (note.startSec < prepared.startSec || note.startSec + note.durationSec > prepared.endSec) {
      outsideCandidates++;
      continue;
    }
    const key = Math.floor(totalCents(note) / PITCH_BUCKET_CENTS), bucket = buckets.get(key) ?? [];
    bucket.push(note);
    buckets.set(key, bucket);
  }
  for (const bucket of buckets.values()) bucket.sort(byOnset); // New index arrays, not input arrays.
  if (outsideCandidates) warnings.push(`${outsideCandidates}个候选音符没有完整落入选区，未加入匹配建议；原始候选仍完整保留，不能裁剪采纳。`);

  const pairs: LocalNoteSuggestion[] = [];
  const baseDegree = new Map<string, number>(), candidateDegree = new Map<string, number>();
  let inspectedCandidatePairs = 0, tooDense = false;
  search: for (const base of [...prepared.eligibleBase].sort(byOnset)) {
    const pitch = totalCents(base), limits = LOCAL_NOTE_MATCHING_LIMITS;
    const firstBucket = Math.floor((pitch - limits.pitchWindowCents) / PITCH_BUCKET_CENTS);
    const lastBucket = Math.floor((pitch + limits.pitchWindowCents) / PITCH_BUCKET_CENTS);
    for (let key = firstBucket; key <= lastBucket; key++) {
      const bucket = buckets.get(key);
      if (!bucket) continue;
      for (let i = lowerBoundWindow(bucket, base.startSec, limits.onsetWindowSec);
        i < bucket.length && bucket[i].startSec - base.startSec <= limits.onsetWindowSec; i++) {
        if (inspectedCandidatePairs === limits.maxPairInspections) { tooDense = true; break search; }
        inspectedCandidatePairs++;
        const candidate = bucket[i], onsetDeltaSec = candidate.startSec - base.startSec;
        const pitchDeltaCents = totalCents(candidate) - pitch;
        // Window arithmetic finds possible neighbors; final differences enforce the exact
        // published suggestion thresholds without rounding or altering either note.
        if (Math.abs(onsetDeltaSec) > limits.onsetWindowSec || Math.abs(pitchDeltaCents) > limits.pitchWindowCents) continue;
        if (pairs.length === limits.maxSuggestedPairs) { tooDense = true; break search; }
        pairs.push({
          baseNoteId: base.id, candidateNoteId: candidate.id, onsetDeltaSec,
          endDeltaSec: candidate.startSec + candidate.durationSec - (base.startSec + base.durationSec),
          durationDeltaSec: candidate.durationSec - base.durationSec,
          pitchDeltaCents, velocityDelta: candidate.velocity - base.velocity,
          baseVoiceId: base.voiceId, candidateVoiceId: candidate.voiceId,
          requiresVoiceMapping: true, ambiguous: false,
        });
        baseDegree.set(base.id, (baseDegree.get(base.id) ?? 0) + 1);
        candidateDegree.set(candidate.id, (candidateDegree.get(candidate.id) ?? 0) + 1);
      }
    }
  }

  if (tooDense) {
    // A partial graph could hide alternatives and make an ambiguous note look unique.
    // Withdraw all edges explicitly; the complete prepared notes remain available.
    warnings.push('邻近窗口过密，匹配未完成；已撤回全部建议关系，完整新旧音符仍保留。请缩小范围或手动逐项比较。');
    return { ...prepared, matchingPolicy: LOCAL_NOTE_MATCHING_POLICY, matchingStatus: 'too_dense',
      matchingLimits: LOCAL_NOTE_MATCHING_LIMITS, inspectedCandidatePairs,
      suggestedPairs: [], ambiguousBaseIds: [], ambiguousCandidateIds: [], warnings };
  }

  const ambiguousBase = new Set<string>(), ambiguousCandidate = new Set<string>();
  for (const pair of pairs) {
    pair.ambiguous = baseDegree.get(pair.baseNoteId)! > 1 || candidateDegree.get(pair.candidateNoteId)! > 1;
    if (pair.ambiguous) { ambiguousBase.add(pair.baseNoteId); ambiguousCandidate.add(pair.candidateNoteId); }
  }
  if (ambiguousBase.size || ambiguousCandidate.size) warnings.push('存在一对多或多对多邻近关系；所有备选均保留，不能自动确定替换对象。');
  pairs.sort((a, b) => byId(a.baseNoteId, b.baseNoteId) || byId(a.candidateNoteId, b.candidateNoteId));
  return { ...prepared, matchingPolicy: LOCAL_NOTE_MATCHING_POLICY, matchingStatus: 'complete',
    matchingLimits: LOCAL_NOTE_MATCHING_LIMITS, inspectedCandidatePairs, suggestedPairs: pairs,
    ambiguousBaseIds: prepared.eligibleBase.filter(note => ambiguousBase.has(note.id)).map(note => note.id),
    ambiguousCandidateIds: prepared.candidateNotes.filter(note => ambiguousCandidate.has(note.id)).map(note => note.id), warnings };
}
