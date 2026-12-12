// lib/packageRevNotices.ts - a drawing in a printed work order package got a
// new revision: whoever printed the package and the project's owner hear it
// (bell and email), so the crew isn't left working from the old sheet. The
// package's QR already says "out of date" to whoever scans it; this tells
// the people who can print it again.

import { supabase } from "@/lib/supabase";
import { forgetLoad, sharedLoad } from "@/lib/warmLoads";
import { emit } from "@/lib/notify/dispatch";
import type { ProjectPackages } from "@/lib/woPackagesCore";

export interface StalePackage {
  projectId: string;
  key: string;
  /** "WO 1001" or the equipment when it has no work order. */
  label: string;
  /** The revision the crew has on paper. */
  printedRev: string | null;
  issuedBy: string | null;
}

const KEY_PREFIX = "wo_packages:";

/** The printed (issued) packages of one project that carry the document at
 *  another revision than `newRev`. Approved but not printed ones print at
 *  the current revision anyway; filed ones are closed. */
export function printedWithOld(projectId: string, all: Pick<ProjectPackages, "packages"> | null | undefined, documentId: string, newRev: string | null): StalePackage[] {
  const out: StalePackage[] = [];
  for (const p of Object.values(all?.packages ?? {})) {
    if (!p || p.status !== "issued") continue;
    const hit = (p.items ?? []).find((i) => i.kind === "drawing" && i.documentId === documentId && (newRev == null || (i.rev ?? "") !== newRev));
    if (!hit) continue;
    out.push({ projectId, key: p.key, label: p.wos?.length ? `WO ${p.wos.join(", ")}` : (p.equipment || p.key), printedRev: hit.rev ?? null, issuedBy: p.issuedBy ?? null });
  }
  return out;
}

/** What one person hears about one project's printed packages. */
export function staleWords(docLabel: string, newRev: string | null, list: StalePackage[]): { title: string; body: string } {
  const rev = newRev ? ` rev ${newRev}` : "";
  const names = list.slice(0, 4).map((s) => s.label).join("; ") + (list.length > 4 ? ` and ${list.length - 4} more` : "");
  const had = [...new Set(list.map((s) => s.printedRev).filter(Boolean))];
  const old = had.length === 1 ? ` (they have rev ${had[0]})` : "";
  return list.length === 1
    ? {
      title: `Print again: ${list[0].label}`,
      body: `${docLabel} is at${rev || " a new revision"} now, and the printed package for ${list[0].label} has ${list[0].printedRev ? `rev ${list[0].printedRev}` : "the one before"}. Print it again so the crew works from the current sheet. Scanning the old copy's QR already says it's out of date.`,
    }
    : {
      title: `Print again: ${list.length} packages have the old ${docLabel}`,
      body: `${docLabel} is at${rev || " a new revision"} now. These printed packages have the one before${old}: ${names}. Print them again so the crews work from the current sheet.`,
    };
}

/** Tell them. Best-effort: never throws. */
export async function notifyPrintedPackages(input: {
  orgId: string; documentId: string; docLabel: string; newRev: string | null; actorUserId?: string; actorName?: string;
}): Promise<void> {
  try {
    // Every package in the workspace: read once a minute, not once a
    // drawing, when a batch of drawings is published. (A package printed in
    // the last minute can miss one notice; its QR still says out of date.)
    const loadKey = `printed:${input.orgId}`;
    const { data, error } = await sharedLoad(loadKey, async () =>
      await supabase.from("org_configurations").select("key, data").eq("org_id", input.orgId).like("key", `${KEY_PREFIX}%`), { maxAgeMs: 60_000 });
    // A read that failed isn't kept for the minute: the next publish asks again.
    if (error) forgetLoad(loadKey);
    if (error || !data?.length) return;
    const byProject = new Map<string, StalePackage[]>();
    for (const row of data as Array<{ key: string; data: ProjectPackages | null }>) {
      const projectId = row.key.slice(KEY_PREFIX.length);
      const stale = printedWithOld(projectId, row.data, input.documentId, input.newRev);
      if (stale.length) byProject.set(projectId, stale);
    }
    if (!byProject.size) return;

    // Who printed each, by their email, and each project's owner.
    const printers = [...new Set([...byProject.values()].flat().map((s) => (s.issuedBy ?? "").trim().toLowerCase()).filter(Boolean))];
    const [{ data: people }, { data: projects }] = await Promise.all([
      printers.length
        ? supabase.from("org_members").select("uid, email").eq("org_id", input.orgId).eq("status", "active")
        : Promise.resolve({ data: [] as Array<{ uid: string; email: string | null }> }),
      supabase.from("projects").select("id, owner_user_id").in("id", [...byProject.keys()]),
    ]);
    const uidOf = new Map(((people ?? []) as Array<{ uid: string; email: string | null }>).map((p) => [(p.email ?? "").trim().toLowerCase(), p.uid] as const));
    const ownerOf = new Map(((projects ?? []) as Array<{ id: string; owner_user_id: string | null }>).map((p) => [p.id, p.owner_user_id] as const));

    await Promise.all([...byProject].map(([projectId, list]) => {
      const involved = [...new Set([
        ...list.map((s) => uidOf.get((s.issuedBy ?? "").trim().toLowerCase())),
        ownerOf.get(projectId) ?? undefined,
      ].filter((u): u is string => !!u))];
      if (!involved.length) return undefined;
      const w = staleWords(input.docLabel, input.newRev, list);
      return emit({
        orgId: input.orgId, category: "status", kind: "package_stale",
        title: w.title, body: w.body,
        link: list.length === 1 ? `/projects/${projectId}?tab=plan&package=${encodeURIComponent(list[0].key)}` : `/projects/${projectId}?tab=plan`,
        resource: { type: "project", id: projectId },
        actorUserId: input.actorUserId, actorName: input.actorName,
        audience: { involved },
        metadata: { documentId: input.documentId, rev: input.newRev, packages: list.map((s) => s.key) },
      });
    }));
  } catch { /* best-effort: the QR on the old copy still says it's out of date */ }
}
