// lib/scheduleLoad.ts
//
// A project's whole schedule as one shared load (lib/warmLoads): the
// project page starts it with its own reads, the schedule tab picks it up,
// and the project opened again shows the schedule as last read at once.
// On its own so the page can start the read without loading the tab.

import type { Milestone } from "@/types/schema";
import { listMilestones } from "@/lib/milestones";
import { sharedLoad } from "@/lib/warmLoads";

export const scheduleKey = (orgId: string, projectId: string, uid: string | null | undefined) => `schedule:${orgId}|${projectId}|${uid ?? ""}`;

export function loadSchedule(orgId: string, projectId: string, uid: string | null | undefined, opts: { fresh?: boolean } = {}): Promise<Milestone[]> {
  return sharedLoad(scheduleKey(orgId, projectId, uid), () => listMilestones({ orgId, projectId, includeGhost: true }), opts.fresh ? { fresh: true } : { maxAgeMs: 1500 });
}
