// lib/packageItemFiles.ts
//
// What a package item owns in storage, deleted once it's out of the package
// for good (Undo gone). A photo borrowed from the equipment registry stays
// there; a signed copy goes with its form, and so do the earlier copies
// kept under it (they were left behind before, pointed at by nothing).
import type { PkgItem } from "@/lib/woPackages";

export function ownedPaths(it: PkgItem): string[] {
  return [...new Set([
    (it.kind === "photo" || it.kind === "file") && !it.shared ? it.path : undefined,
    it.signed?.path,
    ...(it.history ?? []).map((h) => h.path),
  ].filter((x): x is string => !!x))];
}

export function purgeItemFiles(it: PkgItem): void {
  for (const g of ownedPaths(it)) void import("@/lib/storage").then((m) => m.deleteFile(g)).catch(() => undefined);
}
