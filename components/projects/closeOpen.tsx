"use client";

// What's left to close a job, and the path of steps it is drawn as: the
// pieces of the close-out that other parts of the project page use (its
// band, What this project needs), kept apart from the Close-out tab itself
// so those parts don't load the whole tab (its review, slides and charts)
// with them.

import React, { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { gatherProjectSnapshot } from "@/lib/projectSnapshot";
import type { ProjectStateSnapshot } from "@/lib/projectHealth";
import { listChecklists, listChecklistItems, computeChecklistProgress, type Checklist } from "@/lib/checklists";
import { loadPackages, packageStage, type ProjectPackages } from "@/lib/woPackages";
import { listTurnoverItems, type TurnoverItem } from "@/lib/turnover";
import { loadCloseoutSettings, type CloseoutSettings } from "@/lib/closeoutSettings";
import type { ProjectPhase } from "@/lib/projectPhases";

export type PssrList = { list: Checklist; satisfied: number; applicable: number };

/** Every PSSR on the project, with how far each is (a project in phases
 *  has one a phase). null: couldn't be read. */
export async function readPssrs(orgId: string, projectId: string): Promise<PssrList[] | null> {
  const lists = await listChecklists(orgId, projectId).catch(() => null);
  if (!lists) return null;
  const mine = lists.filter((c) => c.kind === "pssr" && c.status !== "void");
  return Promise.all(mine.map(async (c) => { const pr = computeChecklistProgress(await listChecklistItems(c.id)); return { list: c, satisfied: pr.satisfied, applicable: pr.applicable }; })).catch(() => null);
}

// Open Close-out on its post-event review (What this project needs' "Open
// the review"): asked for before the tab is on the page, taken once.
let pendingView: "steps" | "review" | null = null;
export function openCloseoutView(v: "steps" | "review"): void { pendingView = v; }
/** The view asked for (not taken: the tab clears it once it is on the page). */
export const askedCloseoutView = (): "steps" | "review" | null => pendingView;
export function clearCloseoutView(): void { pendingView = null; }

// ── What's left to close a job once its work is done ──
// One reading for the close-out's steps and the project page's band, so
// both say the same number.

export type CloseItemId = "pssr" | "turnover" | "punch" | "co" | "packages";
export interface CloseItem { id: CloseItemId; name: string; detail: string }
/** The close-out steps after the work: open ones in order, then the clear ones. */
export interface CloseOpen { open: CloseItem[]; clear: CloseItem[] }

export const listOk = (x: PssrList | undefined) => !!x && (x.list.status === "complete" || (x.applicable > 0 && x.satisfied === x.applicable));
export const joinNames = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Each phase's PSSR (or the job's): clear, and in words. */
function pssrState(phases: ProjectPhase[], pssrs: PssrList[], settings: CloseoutSettings): { ok: boolean; detail: string } {
  const byPhase = settings.pssrByPhase ?? {};
  if (phases.length) {
    const rows = phases.map((p) => {
      const v = byPhase[p.id];
      const list = v?.checklistId ? pssrs.find((x) => x.list.id === v.checklistId) : undefined;
      return { p, notNeeded: !!v?.notNeeded, list, ok: !!v?.notNeeded || listOk(list) };
    });
    const notIn = rows.filter((r) => !r.ok && !r.list).map((r) => r.p.name);
    const going = rows.filter((r) => !r.ok && r.list).map((r) => `${r.p.name}: ${r.list!.satisfied} of ${r.list!.applicable} items done`);
    const ok = rows.every((r) => r.ok);
    return { ok, detail: ok ? "Clear for every phase." : [notIn.length ? `${joinNames(notIn)}: not uploaded` : "", ...going].filter(Boolean).join(". ") };
  }
  if (settings.pssr === "not_needed") return { ok: true, detail: "Not needed for this job." };
  const one = pssrs[0];
  if (!one) return { ok: false, detail: "Not uploaded" };
  return { ok: listOk(one), detail: `${one.satisfied} of ${one.applicable} items done` };
}

/** The open and clear close-out steps from what was read. A part that
 *  couldn't be read (null) is left out rather than called clear. */
export function closeOpenOf(x: { phases: ProjectPhase[]; pssrs: PssrList[] | null; settings: CloseoutSettings; items: TurnoverItem[] | null; snap: ProjectStateSnapshot | null; packages?: ProjectPackages | null }): CloseOpen {
  const all: Array<CloseItem & { ok: boolean }> = [];
  // Work order packages: each filed to the network drive (with its signed forms).
  const pk = Object.values(x.packages?.packages ?? {});
  if (pk.length) {
    const filed = pk.filter((p) => p.status === "filed").length;
    const st = pk.map((p) => packageStage(p));
    const back = st.reduce((n, s) => n + s.signed, 0), forms = st.reduce((n, s) => n + s.forms, 0);
    all.push({ id: "packages", name: "Work order packages filed", detail: filed === pk.length ? `All ${pk.length} on the network drive` : `${filed} of ${pk.length} filed${forms ? `; ${back} of ${forms} signed forms back` : ""}`, ok: filed === pk.length });
  }
  if (x.pssrs) { const s = pssrState(x.phases, x.pssrs, x.settings); all.push({ id: "pssr", name: x.phases.length ? "PSSR for each phase" : "PSSR", detail: s.detail, ok: s.ok }); }
  if (x.items) {
    const required = x.items.filter((i) => i.required);
    const inCount = required.filter((i) => i.status === "accepted" || i.status === "waived").length;
    all.push({ id: "turnover", name: "Turnover documents", detail: required.length ? `${inCount} of ${required.length} required in` : "None set for this job", ok: required.length <= inCount });
  }
  if (x.snap) {
    all.push({ id: "punch", name: "Punch list", detail: x.snap.punchOpen ? `${x.snap.punchOpen} open` : "Nothing open", ok: x.snap.punchOpen === 0 });
    all.push({ id: "co", name: "Change orders", detail: x.snap.openChangeOrders ? `${x.snap.openChangeOrders} waiting on a decision` : "None waiting", ok: x.snap.openChangeOrders === 0 });
  }
  const strip = ({ id, name, detail }: CloseItem) => ({ id, name, detail });
  return { open: all.filter((i) => !i.ok).map(strip), clear: all.filter((i) => i.ok).map(strip) };
}

/** What's left to close, read on its own (the project page's band). Off:
 *  null and nothing read. */
export function useCloseOpen(orgId: string | undefined, projectId: string | undefined, phases: ProjectPhase[], on: boolean, key = 0): CloseOpen | null {
  const [v, setV] = useState<CloseOpen | null>(null);
  useEffect(() => {
    if (!on || !orgId || !projectId) return;
    let live = true;
    void (async () => {
      const [pssrs, settings, items, snap, packages] = await Promise.all([
        readPssrs(orgId, projectId),
        loadCloseoutSettings(projectId).catch(() => ({} as CloseoutSettings)),
        listTurnoverItems(orgId, projectId).catch(() => null),
        gatherProjectSnapshot(orgId, projectId).catch(() => null),
        loadPackages(orgId, projectId).catch(() => null),
      ]);
      if (live) setV(closeOpenOf({ phases, pssrs, settings, items, snap, packages }));
    })();
    return () => { live = false; };
  }, [orgId, projectId, phases, on, key]);
  return on ? v : null;
}

/** One step on a path: done (filled, a check), next (ringed, "· next"),
 *  or still to do (faint). */
export interface PathRow { state: "done" | "next" | "todo"; title: React.ReactNode; detail?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }

/** Steps joined by one line down their left, so they read as one path. */
export function PathSteps({ rows }: { rows: PathRow[] }) {
  return (
    <ol className="list-none">
      {rows.map((r, i) => {
        const last = i === rows.length - 1;
        return (
          <li key={i} className="flex gap-3.5" aria-current={r.state === "next" ? "step" : undefined}>
            <div className="flex flex-col items-center">
              <span className={`w-[22px] h-[22px] shrink-0 rounded-full box-border flex items-center justify-center text-caption ${
                r.state === "done" ? "bg-[var(--state-released)] text-white"
                  : r.state === "next" ? "border-2 border-[var(--color-text)] font-medium text-[var(--color-text)]"
                    : "border border-[var(--color-border-strong)] font-medium text-[var(--color-text-faint)]"}`}>
                {r.state === "done" ? <Check className="w-3 h-3" strokeWidth={3} /> : i + 1}
              </span>
              {!last && <span aria-hidden className={`flex-1 w-0.5 min-h-[18px] ${r.state === "done" ? "bg-[var(--color-text)]" : "bg-[var(--color-border)]"}`} />}
            </div>
            <div className={`min-w-0 flex-1 ${last ? "" : "pb-4"}`}>
              <div className="flex items-start gap-2 flex-wrap">
                <div className="min-w-0 flex-1 basis-48">
                  <div className={`text-reading leading-snug font-medium ${r.state === "todo" ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"}`}>
                    {r.title}{r.state === "next" && <span className="ml-2 text-body font-medium text-[var(--color-text-muted)]">Next</span>}
                  </div>
                  {r.detail && <div className="mt-0.5 text-body text-[var(--color-text-muted)] leading-snug">{r.detail}</div>}
                </div>
                {r.action && <div className="shrink-0">{r.action}</div>}
              </div>
              {r.children}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
