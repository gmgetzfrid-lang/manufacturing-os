// projectLife - where a project is in its life, read the same way on its
// card (components/projects/ProjectCard), on the projects list and at the
// top of its own page:
//   - the countdown: the one big number (days to start, days left, done);
//   - the life strip: Plan, its phases (or Work), Close, and the one it's in;
//   - how far along it is: packages ready while planning, the work's % once
//     it runs;
//   - whether it's late, and where it sits on a calendar.
// Pure: every number comes from the project, its schedule and its scope.

import type { Milestone, Project, Timestamp } from "@/types/schema";
import { phaseOnDay, projectDue } from "@/lib/projectPhases";
import { phaseStandings, standingOf, type PhaseStanding, type StandingOpts } from "@/lib/phaseStanding";
import { computeExecutionReport } from "@/lib/executionReport";
import { listedTypeOf, unitsDown } from "@/lib/projectType";
import { dayKey } from "@/lib/scheduleTz";
import { planningPath, NEXT_WORDS, type PathKey } from "@/lib/planningPath";
import { isTypedItem, type SchedRow } from "@/lib/woIntake";
import { packageCountsLive } from "@/lib/packageSync";
import type { ScopeState } from "@/lib/scopeStore";
import type { WoPackage } from "@/lib/woPackagesCore";
import type { StackPerson } from "@/components/ui/AvatarStack";

export const DEFAULT_TZ = "America/Los_Angeles";

/** One phase of the work as its schedule says (one "all" when not split). */
export type WorkPhase = Pick<PhaseStanding, "id" | "name" | "state" | "pct" | "steps" | "done" | "overdue" | "plannedStart" | "plannedFinish" | "standing" | "lateHours" | "finishedAt" | "gapHours">;

/** The work as its schedule says. */
export interface CardWork {
  pct: number; done: number; steps: number; overdue: number;
  allDone: boolean; finishedAt: string | null;
  /** The schedule's first and last planned day (ISO). */
  start: string | null; finish: string | null;
  phases: WorkPhase[];
}

/** Planning as the scope says (lib/planningPath). */
export interface CardPlan {
  wos: number;
  typed: boolean;
  packages: { total: number; built: number; approved: number };
  pkgSkipped: boolean;
  /** The packages couldn't be read: their numbers are not known. */
  packagesUnread?: boolean;
  /** Planning steps done, of 5. */
  stepsDone: number;
  next: PathKey | null;
  /** The next step as a task ("build the packages"). */
  nextWords: string | null;
}

/** What a card shows beyond the project row. `undefined`: not read (yet);
 *  `null`: read, and there is none (no schedule, no scope). */
export interface ProjectCardFacts {
  work?: CardWork | null;
  plan?: CardPlan | null;
  crew?: StackPerson[];
  /** Everything to be read for it has been (beyond the cap of schedules
   *  read, its work stays unread). */
  read?: boolean;
}

/** The work's facts from its standings (lib/phaseStanding) and the whole
 *  schedule's report: the project page passes its own. */
export function workFromStandings(st: PhaseStanding[], r: { pctComplete: number; done: number; totalLeaves: number; overdue: number; allDone: boolean; finishedAt: string | null; start: string | null; finish: string | null }): CardWork | null {
  if (!r.totalLeaves) return null;
  return {
    pct: r.pctComplete, done: r.done, steps: r.totalLeaves, overdue: r.overdue, allDone: r.allDone, finishedAt: r.finishedAt,
    start: r.start, finish: r.finish,
    phases: st.map((s) => ({ id: s.id, name: s.name, state: s.state, pct: s.pct, steps: s.steps, done: s.done, overdue: s.overdue, plannedStart: s.plannedStart, plannedFinish: s.plannedFinish, standing: s.standing, lateHours: s.lateHours, finishedAt: s.finishedAt, gapHours: s.gapHours })),
  };
}

/** The work's facts read from a project's schedule (cancelled steps left out). */
export function workFacts(ms: Milestone[], p: Pick<Project, "phases" | "timezone">, o: Omit<StandingOpts, "tz"> & { tz?: string }): CardWork | null {
  const live = ms.filter((m) => !m.cancelledAt);
  const tz = o.tz ?? (p.timezone || DEFAULT_TZ);
  const opts: StandingOpts = { ...o, tz };
  const r = computeExecutionReport(live, { tz, now: new Date(o.now), shiftTimes: o.shiftTimes });
  if (!r.totalLeaves) return null;
  const phases = p.phases ?? [];
  const st = phases.length ? phaseStandings(live, phases, opts) : [{ id: "all", name: "Work", ...standingOf(live, opts) }];
  return workFromStandings(st, r);
}

/** Planning's facts from the scope and what the schedule says of it. */
export function planFacts(scope: ScopeState | null, facts: { wos: string[]; named?: string[]; steps: number; awarded: number } | null, packages?: Record<string, WoPackage> | null, packagesUnread = false): CardPlan {
  const p = planningPath(scope, facts, packages);
  const items = scope?.items ?? [];
  const next = p.next >= 0 ? p.steps[p.next] : null;
  return {
    wos: items.length,
    typed: items.length > 0 && items.every((x) => isTypedItem(x.wo)),
    packages: packageCountsLive(items, packages),
    pkgSkipped: !!p.steps[1]?.skipped,
    ...(packagesUnread ? { packagesUnread: true } : {}),
    stepsDone: p.steps.filter((s) => s.done).length,
    next: next?.key ?? null,
    nextWords: next ? next.ask ?? NEXT_WORDS[next.key] : null,
  };
}

/** Schedule steps as the scope reads them (lib/woIntake scheduleByWo). */
export function schedRowsOf(ms: Milestone[]): SchedRow[] {
  return ms.map((m) => ({ id: m.id ?? "", name: m.name ?? "", parent_id: m.parentId ?? null, work_order_ref: m.workOrderRef ?? null, attributes: (m.attributes as Record<string, unknown> | null | undefined) ?? null, status: m.status ?? null, percent_complete: m.percentComplete ?? null, cancelled_at: m.cancelledAt ?? null }));
}

// ── Days ──

/** "2026-11-15" from a stored date or timestamp. */
export function dayOf(ts: Timestamp | string | null | undefined): string | null {
  if (ts == null || ts === "") return null;
  if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2}/.test(ts)) return ts.slice(0, 10);
  const d = new Date(ts as string | number | Date);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

const gap = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** "Nov 15", with the year when it isn't this year's. */
export function humanDay(day: string, today?: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const thisYear = Number((today ?? new Date().toISOString()).slice(0, 4)) === y;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** "Tue, Nov 15". */
export function weekDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The plant's today for a project. */
export const todayFor = (p: Pick<Project, "timezone">, now = Date.now()) => dayKey(now, p.timezone || DEFAULT_TZ);

// ── The countdown ──

export interface Countdown {
  /** The big figure: a number of days, "Today" or "Done"; null when there
   *  is nothing to count to. */
  big: string | null;
  /** What it counts ("days to start", "days left"). */
  unit: string;
  /** The day it counts to (or from), small ("Jan 19, 2027"), and as a key. */
  day: string | null;
  dayIso?: string | null;
  tone?: "bad" | "good";
  /** The whole of it in words, for screen readers. */
  said: string;
}

const days = (n: number) => (n === 1 ? "day" : "days");

export function countdown(p: Project, work: CardWork | null | undefined, today: string): Countdown {
  const type = listedTypeOf(p);
  const multi = (p.phases?.length ?? 0) > 1;
  const said = (big: string | null, unit: string, day: string | null) => [big, unit, day ? `(${day})` : ""].filter(Boolean).join(" ");
  const mk = (big: string | null, unit: string, dayIso: string | null, tone?: "bad" | "good"): Countdown => {
    const day = dayIso ? humanDay(dayIso, today) : null;
    return { big, unit, day, dayIso, tone, said: said(big, unit, day) };
  };
  if (p.status === "completed") {
    const d = dayOf(p.completedAt);
    return { big: "Done", unit: d ? `finished ${humanDay(d, today)}` : "complete", day: null, tone: "good", said: d ? `Done, finished ${humanDay(d, today)}` : "Done" };
  }
  if (p.status === "cancelled") return mk(null, "Cancelled", null);
  if (p.status === "archived") return mk(null, "Archived", null);
  if (work?.allDone) {
    const d = work.finishedAt ? dayKey(Date.parse(work.finishedAt), p.timezone || DEFAULT_TZ) : null;
    return mk("Done", "work done, close-out next", d, "good");
  }
  const startWord = unitsDown(type) ? "shutdown" : "start";
  const late = !!work && !work.allDone;
  const phases = p.phases ?? [];
  if (phases.some((x) => x.start || x.end)) {
    const d = projectDue(phases, null, today);
    if (d?.kind === "starts") {
      return d.days === 0 ? mk("Today", multi ? `${d.phase} starts` : `${startWord}`, d.day)
        : mk(String(d.days), multi ? `${days(d.days)} to ${d.phase}` : `${days(d.days)} to ${startWord}`, d.day);
    }
    if (d?.kind === "ends") {
      return d.days === 0 ? mk("Today", multi ? `last day of ${d.phase}` : "last day", d.day)
        : mk(String(d.days), multi ? `${days(d.days)} left in ${d.phase}` : `${days(d.days)} left`, d.day);
    }
    if (d?.kind === "ended") {
      return late ? mk(String(d.days), `${days(d.days)} past the end`, d.day, "bad")
        : mk(String(d.days), `${days(d.days)} since it ended`, d.day);
    }
  }
  // Not in phases (or a phase with no end): the schedule's own days.
  const tz = p.timezone || DEFAULT_TZ;
  const s = work?.start ? dayKey(Date.parse(work.start), tz) : null;
  const f = work?.finish ? dayKey(Date.parse(work.finish), tz) : null;
  if (s && today < s) { const n = gap(today, s); return mk(String(n), `${days(n)} to ${startWord}`, s); }
  if (f && today <= f) { const n = gap(today, f); return n === 0 ? mk("Today", "last day", f) : mk(String(n), `${days(n)} left`, f); }
  if (f && late) { const n = gap(f, today); return mk(String(n), `${days(n)} past finish`, f, "bad"); }
  const t = dayOf(p.targetCompletionDate);
  if (t) {
    if (t >= today) { const n = gap(today, t); return n === 0 ? mk("Today", "due", t) : mk(String(n), `${days(n)} to finish`, t); }
    const n = gap(t, today);
    return mk(String(n), `${days(n)} past target`, t, "bad");
  }
  return mk(null, "No dates yet", null);
}

// ── The life strip ──

export interface Life {
  /** Plan, the phases (or Work), Close. */
  names: string[];
  /** The one it's in; names.length: all done. */
  current: number;
  /** How far through the current one (null: not known). */
  progress: number | null;
  /** In the work (or past it): started. */
  started: boolean;
  /** The work phase it's in, as its schedule says (null: none running). */
  phase: WorkPhase | null;
}

export function lifeOf(p: Project, work: CardWork | null | undefined, plan: CardPlan | null | undefined, today: string): Life {
  const phases = p.phases ?? [];
  const names = ["Plan", ...(phases.length ? phases.map((x) => x.name) : ["Work"]), "Close"];
  const close = names.length - 1;
  const out = (current: number, progress: number | null, phase: WorkPhase | null = null): Life => ({ names, current, progress, started: current > 0, phase });
  if (p.status === "completed") return out(names.length, null);
  if (work) {
    if (work.allDone) return out(close, null);
    const run = work.phases.findIndex((s) => s.state === "running");
    if (run >= 0) return out(run + 1, work.phases[run].pct / 100, work.phases[run]);
    // Between phases: the first one not finished, with nothing done yet.
    const fin = work.phases.findIndex((s) => s.state === "finished");
    if (fin >= 0) {
      const j = work.phases.findIndex((s) => s.state !== "finished");
      if (j >= 0) return out(j + 1, 0, work.phases[j]);
      return out(close, null);
    }
  }
  // Nothing under way on a schedule: the calendar says where it is, once
  // its dates have come; before that it's in planning. A plan under way
  // (work added, steps left) keeps it in planning whatever the dates say.
  const dated = phases.filter((x) => x.start || x.end);
  const planning = !!plan && plan.wos > 0 && !!plan.next;
  if (dated.length && !planning && !(work && work.phases.some((s) => s.state === "not started"))) {
    const on = phaseOnDay(today, phases);
    if (on) return out(phases.indexOf(on) + 1, null);
    if (dated.every((x) => (x.end ?? x.start!) < today)) return out(close, null);
    const begun = dated.filter((x) => x.start && x.start <= today);
    if (begun.length) return out(phases.indexOf(begun[begun.length - 1]) + 1, null);
  }
  return out(0, plan ? plan.stepsDone / 5 : null);
}

// ── How far along ──

export interface CardProgress {
  ring?: { value: number; max: number; color: string; center: string; label: string; done?: boolean };
  line: string;
  small?: string;
  smallTone?: "bad";
}

export function progressOf(p: Project, work: CardWork | null | undefined, plan: CardPlan | null | undefined, life: Life): CardProgress | null {
  if (p.status === "cancelled" || p.status === "archived") return null;
  if (p.status === "completed") {
    return { ring: { value: 1, max: 1, color: "var(--state-released)", center: "", label: "Complete", done: true }, line: "Complete", small: work ? `${work.steps} steps` : undefined };
  }
  if (work && (life.started || work.done > 0)) {
    const left = Math.max(0, work.steps - work.done);
    return {
      ring: { value: work.pct, max: 100, color: work.overdue ? "var(--state-overdue)" : "var(--state-released)", center: `${work.pct}%`, label: `${work.pct}% of the work done` },
      line: `${work.done} of ${work.steps} steps done`,
      small: work.allDone ? "Close-out next" : work.overdue ? `${work.overdue} overdue` : `${left} to go`,
      smallTone: !work.allDone && work.overdue ? "bad" : undefined,
    };
  }
  if (plan) {
    // The packages couldn't be read: said so, never counted as none built.
    if (plan.packagesUnread && plan.wos > 0 && !plan.pkgSkipped) return { line: "Couldn't read the packages", small: "Open the project to see them" };
    const pk = plan.packages;
    if (plan.wos > 0 && !plan.pkgSkipped && pk.total > 0 && pk.approved < pk.total) {
      return {
        ring: { value: pk.approved, max: pk.total, color: "var(--state-released)", center: `${Math.round((pk.approved / pk.total) * 100)}%`, label: `${pk.approved} of ${pk.total} packages ready` },
        line: `${pk.approved} of ${pk.total} packages ready`,
        small: `${pk.total - pk.approved} to go`,
      };
    }
    if (!plan.next) {
      return { ring: { value: 5, max: 5, color: "var(--state-released)", center: "5/5", label: "Planning done" }, line: "Planning done", small: work ? `${work.steps} steps planned` : "The work is next" };
    }
    return {
      ring: { value: plan.stepsDone, max: 5, color: "var(--state-released)", center: `${plan.stepsDone}/5`, label: `${plan.stepsDone} of 5 planning steps done` },
      line: `Next: ${plan.nextWords}`,
      small: `${plan.stepsDone} of 5 planning steps done`,
    };
  }
  if (work) return { line: `${work.steps} steps planned`, small: "Not started" };
  return null;
}

/** Late: running, and past its target, or its schedule has overdue steps
 *  (or its last phase has ended with work open). */
export function isLate(p: Project, work: CardWork | null | undefined, today: string): boolean {
  if (p.status !== "active") return false;
  const due = p.phases?.length ? projectDue(p.phases, null, today) : projectDue([], dayOf(p.targetCompletionDate), today);
  return due?.kind === "past target" || (!!work && work.pct < 100 && (work.overdue > 0 || due?.kind === "ended"));
}

// ── On a calendar ──

export interface Span { a: string; b: string; name: string }

/** Where a project's work sits on a calendar: its phases' days, else its
 *  schedule's, else its target day alone. */
export function spansOf(p: Project, work: CardWork | null | undefined): Span[] {
  const ph = (p.phases ?? []).filter((x) => x.start || x.end).map((x) => ({ a: (x.start ?? x.end)!, b: (x.end ?? x.start)!, name: x.name }));
  if (ph.length) return ph;
  const tz = p.timezone || DEFAULT_TZ;
  if (work?.start && work.finish) return [{ a: dayKey(Date.parse(work.start), tz), b: dayKey(Date.parse(work.finish), tz), name: "Work" }];
  const t = dayOf(p.targetCompletionDate);
  return t ? [{ a: t, b: t, name: "Target" }] : [];
}

/** A shared calendar window for a list of cards: from a little before the
 *  first to a little after the last, today always in it, never more than
 *  about 15 months or less than two. */
export function windowOf(spans: Span[], today: string): { a: string; b: string } | null {
  if (!spans.length) return null;
  const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  let a = spans.reduce((m, s) => (s.a < m ? s.a : m), today);
  let b = spans.reduce((m, s) => (s.b > m ? s.b : m), today);
  a = a < add(today, -120) ? add(today, -120) : a;
  b = b > add(today, 330) ? add(today, 330) : b;
  a = add(a, -7); b = add(b, 7);
  if (gap(a, b) < 60) b = add(a, 60);
  return { a, b };
}
