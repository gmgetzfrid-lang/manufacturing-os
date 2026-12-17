"use client";

// stepOutKnown - what the app already knows for a package's step-out, read
// as the person signed in: the unit its work is on (lib/woClass knownUnit:
// the equipment number, else the project's one unit, else the registry).
// The editor, the page count and every print ask here, so they agree. The
// QR page's copy asks the same question with the server's reads
// (lib/packageBuildServer).

import { sharedCodebook } from "@/lib/codebook";
import { projectUnitCodes } from "@/lib/projectEquipment";
import { findPackageAsset } from "@/lib/equipmentFiles";
import { knownUnit } from "@/lib/woClass";
import type { ScopeWO } from "@/lib/woIntake";

/** The package's unit in words ("Crude Unit (20)"), or "" when nothing says. */
export function stepOutUnit(orgId: string, projectId: string, group: ScopeWO[]): Promise<string> {
  return knownUnit(group, {
    book: () => sharedCodebook(orgId),
    projectUnits: () => projectUnitCodes(orgId, projectId),
    asset: () => findPackageAsset(orgId, group),
  });
}
