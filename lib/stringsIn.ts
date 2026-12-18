// lib/stringsIn.ts - every string inside a stored value, however deep.
//
// The storage clean-up (lib/storageOrphans.ts) must know every file the
// database still points at. Settings rows hold whole trees (a project's
// work packages with their photos, added files and signed scans; the kit
// and its sheets), so they are read all the way down instead of field by
// field: a string that isn't a file matches nothing in the bucket, so
// reading too much is harmless, and reading too little deletes live files.

/** How deep a value is followed (far past anything the app stores). */
const MAX_DEPTH = 40;

export function stringsIn(value: unknown, out: string[] = [], depth = 0): string[] {
  if (typeof value === "string") { if (value) out.push(value); return out; }
  if (!value || typeof value !== "object" || depth >= MAX_DEPTH) return out;
  for (const v of Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)) stringsIn(v, out, depth + 1);
  return out;
}
