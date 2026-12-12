"use client";

// The project page's tabs and panels, each loaded when it is first shown.
//
// The page used to bring every tab's code with it (the schedule, the
// reports, close-out's review, costs, materials: about 4.7 MB) before it
// drew anything, though one tab shows at a time. Now the page draws with
// what the open tab needs. warmProjectTabs() fetches the tab the link asks
// for at once (with none asked: the two a project usually opens on).
// warmOtherTabs() fetches the rest once the page has drawn what it opened
// on, so changing tabs doesn't wait on a download. Until a tab's code is
// in, its place shows the same loading rows its data does.

import dynamic from "next/dynamic";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { orNotLoaded, OverlayNotLoaded } from "@/components/ui/NotLoaded";
import { warm, whenIdle } from "@/lib/warm";

const rows = (what: string) => function Waiting() { return <SkeletonRows rows={5} what={what} />; };

const load = {
  schedule: () => import("@/components/projects/ScheduleTab"),
  scope: () => import("@/components/projects/setup/ScopeList"),
  closeout: () => import("@/components/projects/CloseoutTab"),
  costs: () => import("@/components/projects/CostsTab"),
  quality: () => import("@/components/projects/QualityTab"),
  materials: () => import("@/components/projects/MaterialsRegister"),
  intake: () => import("@/components/projects/IntakePanel"),
  organization: () => import("@/components/projects/EventOrganization"),
  scopePanel: () => import("@/components/projects/ProjectScopePanel"),
  documents: () => import("@/components/projects/ProjectDocumentsCard"),
  note: () => import("@/components/notes/QuickNoteComposer"),
  timeline: () => import("@/components/documents/TimelineFeed"),
  edit: () => import("@/components/projects/EditProjectModal"),
  transfer: () => import("@/components/projects/TransferOwnership"),
};

export const ScheduleTab = dynamic(orNotLoaded(load.schedule), { ssr: false, loading: rows("the schedule") });
export const ScopeList = dynamic(orNotLoaded(load.scope), { ssr: false, loading: rows("the work order list") });
export const CloseoutTab = dynamic(orNotLoaded(load.closeout), { ssr: false, loading: rows("close-out") });
export const CostsTab = dynamic(orNotLoaded(load.costs), { ssr: false, loading: rows("costs") });
export const QualityTab = dynamic(orNotLoaded(load.quality), { ssr: false, loading: rows("quality") });
export const MaterialsRegister = dynamic(orNotLoaded(load.materials), { ssr: false, loading: rows("materials") });
export const IntakePanel = dynamic(orNotLoaded(load.intake), { ssr: false, loading: rows("intake") });
export const EventOrganization = dynamic(orNotLoaded(load.organization), { ssr: false, loading: rows("the roles") });
export const ProjectScopePanel = dynamic(orNotLoaded(load.scopePanel), { ssr: false });
export const ProjectDocumentsCard = dynamic(orNotLoaded(load.documents), { ssr: false, loading: rows("documents") });
export const QuickNoteComposer = dynamic(orNotLoaded(load.note), { ssr: false });
export const TimelineFeed = dynamic(orNotLoaded(load.timeline), { ssr: false, loading: rows("activity") });
// Dialogs: nothing shows until they are asked for.
export const EditProjectModal = dynamic(orNotLoaded(load.edit, OverlayNotLoaded), { ssr: false });
export const TransferOwnershipModal = dynamic(orNotLoaded(() => load.transfer().then((m) => ({ default: m.TransferOwnershipModal })), OverlayNotLoaded), { ssr: false });

type Loader = () => Promise<unknown>;
/** What each tab draws with (the page's Tab ids). */
const OF_TAB: Record<string, Loader[]> = {
  plan: [load.scope, load.schedule],
  today: [load.schedule], work: [load.schedule], reports: [load.schedule],
  closeout: [load.closeout], costs: [load.costs], quality: [load.quality], materials: [load.materials],
  intake: [load.intake], members: [load.organization], activity: [load.timeline],
  documents: [load.scopePanel, load.documents, load.note],
};

/** Fetch the code of the tab the link asks for, now (none asked: Plan and
 *  the schedule, where a project opens). */
export function warmProjectTabs(asked: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const first = (asked && OF_TAB[asked]) || OF_TAB.plan;
  for (const l of first) void l().catch(() => undefined);
}

/** Every other tab's code, for the page to ask for once it has drawn what
 *  it opened on: one piece per quiet moment, one after another. Fetched
 *  and run while the page was still reading and drawing, it took the
 *  processor from that on a slow phone (about 2.5 MB of code in the page's
 *  first three seconds). */
export function warmOtherTabs(): void {
  warm("project-tabs", async () => {
    for (const l of Object.values(load)) { await l().catch(() => undefined); await whenIdle(); }
  });
}
