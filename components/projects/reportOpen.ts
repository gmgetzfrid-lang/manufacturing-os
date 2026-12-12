// Which report is open on each project, and a report asked for from another
// tab. Kept apart from the Reports view so the project page can ask for a
// report without loading every report with it.

import type { ReportId } from "@/lib/reportLinks";

// The report last open on each project (this visit): back on Reports, it's
// still there.
export const lastOpen = new Map<string, ReportId>();
// A report asked for from another tab (Close-out's "Close-out report"):
// opened straight, on a phone too.
export const askedOpen = new Set<string>();

/** Open this report the next time the project's Reports show. */
export function openReportNext(projectId: string, id: ReportId): void { lastOpen.set(projectId, id); askedOpen.add(projectId); }
