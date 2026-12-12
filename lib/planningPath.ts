// lib/planningPath.ts - where a project in planning stands, step by step:
// Scope, Packages, Schedule, RFQ, Award. Each step is done or not, says
// where it stands in a few words, and the first one not done is next. The
// page's header says the next step; the Plan tab's path shows all five
// (components/projects/setup/ScopeList). Pure.

import { againstSchedule, isTypedItem, type ScopeWO } from "@/lib/woIntake";
import { packageCountsLive } from "@/lib/packageSync";
import type { ScopeState } from "@/lib/scopeStore";
import type { WoPackage } from "@/lib/woPackagesCore";

export type PathKey = "scope" | "pkg" | "sched" | "rfq" | "award";
export interface PathStep { key: PathKey; name: string; done: boolean; state: string; skipped?: boolean;
  /** The task in words when it isn't NEXT_WORDS (jobs typed in make their schedule). */
  ask?: string }
export interface PathFacts { wos: string[]; named?: string[]; steps: number; awarded: number }

/** What the next step asks, said as a task ("build the packages"). */
export const NEXT_WORDS: Record<PathKey, string> = {
  scope: "add the work", pkg: "build the packages", sched: "import the schedule", rfq: "write the RFQ", award: "award the work",
};

/** Each step as a noun in a sentence ("Then the schedule, the RFQ, the award"). */
export const STEP_NOUN: Record<PathKey, string> = { scope: "the scope", pkg: "the packages", sched: "the schedule", rfq: "the RFQ", award: "the award" };

/** The list against the schedule, once the schedule has work order numbers
 *  on it (in a WO column or field, or written in step names that match). */
export function scheduleMatch(items: ScopeWO[], facts: PathFacts | null) {
  if (!facts) return null;
  const mine = new Set(items.map((x) => x.wo));
  if (!facts.wos.length && !(facts.named ?? []).some((n) => mine.has(n))) return null;
  return againstSchedule(items, facts.wos, facts.named);
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function planningPath(scopeIn: ScopeState | null, facts: PathFacts | null, packages?: Record<string, WoPackage> | null): { steps: PathStep[]; next: number } {
  // No work added yet: the path still shows, with adding the work first.
  const scope: ScopeState = scopeIn ?? { items: [], coming: [], source: { file: "", sheet: "", headers: [], map: {} }, imports: [] };
  const skip = new Set(scope.skipped ?? []);
  const n = scope.items.length;
  // Counted as packages (one per equipment group), not work orders, from
  // the packages themselves when they're read.
  const pk = packageCountsLive(scope.items, packages);
  const vs = scheduleMatch(scope.items, facts);
  const rfqs = scope.rfqs ?? [];
  // Jobs typed in, with no work order numbers: no schedule file to import, so
  // the schedule is made from the jobs (lib/jobsSchedule).
  const typed = n > 0 && scope.items.every((x) => isTypedItem(x.wo));
  // Started from its schedule: the schedule is the plan, and its work
  // orders (when it has numbers) are the scope.
  const fromSchedule = scope.start === "schedule" && !!facts?.steps;
  const noNumbers = fromSchedule && n === 0;
  const raw: PathStep[] = [
    { key: "scope", name: "Scope", done: n > 0 || noNumbers,
      state: noNumbers ? "The schedule's steps (no work order numbers on it)" : n ? `${n} ${typed ? `job${n === 1 ? "" : "s"}` : `work order${n === 1 ? "" : "s"}${fromSchedule ? ", from the schedule" : ""}`}${scope.coming.length ? `, ${scope.coming.length} still adding scope` : ""}` : "No work added yet" },
    { key: "pkg", name: "Packages", done: noNumbers || (n > 0 && pk.approved === pk.total),
      // Every one built: what's left is checking and approving them.
      ...(n > 0 && pk.total > 0 && pk.built === pk.total && pk.approved < pk.total ? { ask: "check and approve the packages" } : {}),
      state: noNumbers ? "No work orders on the schedule to package" : n ? `${pk.built} of ${pk.total} built, ${pk.approved} approved` : "After the work is added" },
    { key: "sched", name: "Schedule", done: noNumbers || (typed ? !!facts?.steps : !!vs && vs.missing.length === 0), ...(typed && !facts?.steps ? { ask: "make the schedule" } : !typed && !noNumbers && facts?.steps && vs?.missing.length ? { ask: "match the schedule to the list" } : {}),
      state: !facts?.steps ? (typed ? "Not made yet" : "Not imported yet") : noNumbers ? `${facts.steps} steps` : typed ? "On the Schedule tab" : vs ? `${vs.on.length} of ${n} work orders on it${vs.missing.length ? `, ${vs.missing.length} missing` : ""}${vs.extra.length ? `, ${vs.extra.length} not in the list` : ""}` : "Imported, with no work order numbers on it" },
    { key: "rfq", name: "RFQ", done: rfqs.length > 0, state: rfqs.length ? `Written for ${[...new Set(rfqs.flatMap((r) => r.to))].join(", ")} (last ${day(rfqs[rfqs.length - 1].at)})` : "Not written yet" },
    { key: "award", name: "Award", done: !!facts?.awarded, state: facts?.awarded ? `${facts.awarded} contract${facts.awarded === 1 ? "" : "s"} awarded` : "Quotes in, then award" },
  ];
  // A step this job doesn't need counts as done, and says so.
  const steps = raw.map((x) => (skip.has(x.key) && !x.done ? { ...x, done: true, skipped: true, state: "Not needed for this job" } : x));
  return { steps, next: steps.findIndex((s) => !s.done) };
}

/** Where the packages' next-step button is drawn: the Overview's path
 *  ("path"), the Packages list ("list"), both on one screen ("all"), or a
 *  part that shows neither ("none"). */
export type ScopePart = "path" | "list" | "all" | "none";

/** What that button does. The "open-" ones only open the Packages list. */
export type PackageStepDo = "kit" | "open-build" | "build" | "open-approve" | "check" | "open-attach" | "attach" | "approve";

/** The ones that do the job itself: build the drafts, open a package to
 *  check and approve, attach a file. */
export const PACKAGE_STEP_JOBS: readonly PackageStepDo[] = ["build", "check", "attach"];

export interface PackageStepFacts {
  /** Groups with no package and no file attached. */
  missing: number;
  /** The kit has no cover and no forms yet. */
  kitEmpty: boolean;
  /** Packages still drafts. */
  drafts: number;
  /** A work order has no package and no file. */
  without: boolean;
  /** Work orders marked approved, of the `n` in the list. */
  approved: number;
  n: number;
}

/** The packages' next-step button, by where it is drawn. The rule: only
 *  the Packages list ("list", "all") does a job. Anywhere else the button
 *  opens the list, so nothing is built or attached out of sight. Null when
 *  there is nothing left to do. */
export function packageStepDo(part: ScopePart, f: PackageStepFacts): PackageStepDo | null {
  const away = part === "path" || part === "none";
  if (f.missing && f.kitEmpty) return "kit";
  if (f.missing) return away ? "open-build" : "build";
  if (f.drafts) return away ? "open-approve" : "check";
  if (f.without) return away ? "open-attach" : "attach";
  return f.approved < f.n ? "approve" : null;
}
