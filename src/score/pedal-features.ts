/** Pre-parse marker detection. Malformed own markers still require the gate. */
export function hasExplicitPedalControllers(document: unknown): boolean {
  if (!document || typeof document !== 'object' || Array.isArray(document)) return false;
  const pedal = (document as Record<string, unknown>).pedal;
  return Array.isArray(pedal) && pedal.some(event => !!event && typeof event === 'object' &&
    !Array.isArray(event) && Object.hasOwn(event, 'controller'));
}

export function hasProjectPedalControllers(project: unknown): boolean {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return false;
  const value = project as Record<string, unknown>;
  const document = (composition: unknown): unknown => composition && typeof composition === 'object' && !Array.isArray(composition)
    ? (composition as Record<string, unknown>).noteDocument : undefined;
  return (Array.isArray(value.revisions) && value.revisions.some(revision => !!revision && typeof revision === 'object' &&
    hasExplicitPedalControllers(document((revision as Record<string, unknown>).composition)))) ||
    (Array.isArray(value.branches) && value.branches.some(branch => !!branch && typeof branch === 'object' &&
      hasExplicitPedalControllers(document((branch as Record<string, unknown>).working))));
}
