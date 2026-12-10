import {nextScorePage, prepareScorePages} from './score-page-budget';
import {sanitizeNotationSvg} from './svg-safety';

// Consumers may edit the returned array. Its immutable strings are the evidence for
// reuse, so an edited, copied or replaced page always goes through validation.
const validated = new WeakMap<readonly string[], {snapshot: string[]; bytes: number}>();

export async function validateWorkerPages(
  pages: string[], prefix: string, normalize: (svg: string) => string, signal?: AbortSignal,
): Promise<void> {
  const bytes = await prepareScorePages(pages, async (svg, index) => {
    const normalized = normalize(svg);
    if (normalized !== svg) await nextScorePage(signal);
    return sanitizeNotationSvg(normalized, `${prefix}${index + 1}_`);
  }, signal);
  validated.set(pages, {snapshot: [...pages], bytes});
}

export function validatedPageBytes(original: readonly string[], captured: readonly string[]): number | undefined {
  const proof = validated.get(original);
  if (proof && proof.snapshot.length === captured.length && proof.snapshot.every((svg, index) => svg === captured[index])) return proof.bytes;
  validated.delete(original);
  return undefined;
}
