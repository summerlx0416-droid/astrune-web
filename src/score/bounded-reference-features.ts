const boundedManifestFormat = "shengxu-fixed-note-reference-wav/2";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Detect presence before validation so malformed new markers cannot look old. */
export function hasBoundedReferenceRetention(value: unknown): boolean {
  const retention = record(value);
  return !!retention && (Object.hasOwn(retention, "format") || Object.hasOwn(retention, "renderPolicy"));
}

export function hasProjectBoundedReferences(value: unknown): boolean {
  const project = record(value);
  return Array.isArray(project?.noteReferenceRetentions) &&
    project.noteReferenceRetentions.some(hasBoundedReferenceRetention);
}

/** Detection only; the typed manifest probe must still validate the bytes. */
export function hasBoundedReferenceManifest(value: unknown): boolean {
  const manifest = record(value);
  return !!manifest && (manifest.format === boundedManifestFormat ||
    Object.hasOwn(manifest, "renderPolicy") || Object.hasOwn(manifest, "windows"));
}
