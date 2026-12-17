// lib/stepOut.ts
//
// The step-out: page 2 of every work package. The job's steps in order,
// so the crew knows what to expect: each step's phase (before, during or
// after the job: named for the kind of project, see phasesFor), what's
// done, who does it (one craft per person:
// MECH, MECH, INSP), the hours it takes and its man-hours (people x
// hours), each totalled and named apart; with the job's facts
// (unit, equipment, drawing, estimator) and its conditions (supplied air,
// a crane and its size, a firewatch or holewatch). Kept on the package
// (WoPackage.stepOut); printed by lib/packagePdf.

import type { ScopeWO } from "@/lib/woIntake";
import { typeWord, unitsDown, type ProjectType } from "@/lib/projectType";

export type StepPhase = "pre" | "during" | "post";
export interface PhaseName { id: StepPhase; code: string; word: string }

/** The phases, named for the kind of project (lib/projectType: set in
 *  Setup, else read from the project's name). A turnaround's are PRE, TAR,
 *  POST ("Before the turnaround"); an outage's or a shutdown's take its
 *  own word; any other project, a small job, a capital project, is PRE,
 *  JOB, POST ("Before the job"). */
export function phasesFor(type?: ProjectType | null): PhaseName[] {
  const down = !!type && unitsDown(type);
  const w = down ? typeWord(type) : "job";
  const turnaround = !!type && (/turn[\s-]*around/i.test(type.word) || /^(TA|TAR|T\/A)$/i.test(type.short.trim()));
  const short = type?.short.trim().toUpperCase() ?? "";
  const mid = !down ? "JOB" : turnaround ? "TAR" : short && short.length <= 6 ? short : "JOB";
  return [
    { id: "pre", code: "PRE", word: `Before the ${w}` },
    { id: "during", code: mid, word: `During the ${w}` },
    { id: "post", code: "POST", word: `After the ${w}` },
  ];
}

/** A step's phase as kept ("tar", from before the phases were named for
 *  the project, is the middle one). */
export function phaseOf(p: unknown): StepPhase {
  return p === "pre" || p === "post" ? p : "during";
}

/** The lifting the job needs, as it reads: "Crane 40 ton", "Carry deck",
 *  "Forklift"; [] when none is needed; null when it hasn't been said. */
export function liftingWords(so: Pick<StepOut, "crane" | "craneSize" | "carryDeck" | "carryDeckSize" | "forklift">): string[] | null {
  const size = (s?: string) => (s && s.trim() ? ` ${s.trim()}` : "");
  const out = [
    ...(so.crane ? [`Crane${size(so.craneSize)}`] : []),
    ...(so.carryDeck ? [`Carry deck${size(so.carryDeckSize)}`] : []),
    ...(so.forklift ? ["Forklift"] : []),
  ];
  if (out.length) return out;
  return so.crane === false || so.carryDeck === false || so.forklift === false ? [] : null;
}

/** A condition of the job beyond the usual three: what it is, and whether it's needed. */
export interface OtherCondition { id: string; name: string; needed: boolean | null }

/** One way a decision can go ("Reuse", "Swap"). */
export interface DecisionOption { id: string; word: string }

/** One step. `crew`: one craft per person (["MECH", "MECH"]); `hours`:
 *  each person's hours (null: not estimated, as for a step another crew does). */
export interface JobStep {
  id: string; phase: StepPhase; task: string; crew: string[]; hours: number | null;
  /** "decision": a fork in the job (its task is the question: "Reuse the
   *  old bundle or swap in a spare?"), with its paths; steps on a path
   *  are done only if the job goes that way. */
  kind?: "step" | "decision";
  options?: DecisionOption[];
  /** A decision: why it isn't settled yet ("No one knows yet if there's a
   *  spare bundle"). An if-needed step: what it depends on. */
  why?: string;
  /** Done only if needed: its hours count only toward the "up to" total. */
  maybe?: boolean;
  /** On one path of a decision. */
  path?: { decision: string; option: string };
}

export const isDecision = (s: Pick<JobStep, "kind">) => s.kind === "decision";

export interface StepOut {
  rev?: string;
  unit?: string;
  /** The equipment, its tag and number ("V-9 (4400.01)"). */
  equipmentNo?: string;
  /** The work, as the step-out says it (the work orders' words to start). */
  description?: string;
  suppliedAir?: boolean | null;
  /** Lifting: a crane, a carry deck, a forklift, any of them together;
   *  all false says none is needed; unset, not said yet. */
  crane?: boolean | null;
  craneSize?: string;
  carryDeck?: boolean | null;
  carryDeckSize?: string;
  forklift?: boolean | null;
  firewatch?: boolean | null;
  /** Anything else the job needs on site, named ("Vac truck", "Nitrogen purge"). */
  otherConditions?: OtherCondition[];
  drawingNo?: string;
  /** The operations system ("Feed drum"). */
  opsSystem?: string;
  estimator?: string;
  /** The facts a person emptied on purpose: blank on screen and in print,
   *  never filled in again by the app. */
  blank?: StepOutFact[];
  steps: JobStep[];
  updatedAt?: string;
  updatedBy?: string;
}

/** The facts the app fills in where they are blank. */
export const STEP_OUT_FACTS = ["unit", "equipmentNo", "description", "drawingNo", "opsSystem", "estimator"] as const;
export type StepOutFact = (typeof STEP_OUT_FACTS)[number];

/** The crafts a refinery job is crewed by (any other can be typed). */
export const CRAFTS: Array<{ code: string; word: string }> = [
  { code: "MECH", word: "Mechanical" }, { code: "SCAFF", word: "Scaffold" }, { code: "OPS", word: "Operations" },
  { code: "INSP", word: "Inspection" }, { code: "WELD", word: "Welder" }, { code: "RIG", word: "Rigging" },
  { code: "ELEC", word: "Electrical" }, { code: "I&E", word: "Instruments" }, { code: "INSUL", word: "Insulation" },
  { code: "PAINT", word: "Paint" }, { code: "NDE", word: "NDE" }, { code: "CLEAN", word: "Cleaning" },
  { code: "SAFETY", word: "Safety watch" },
];

/** Steps most jobs have, by phase, to add with a tap. */
export const COMMON_STEPS: Record<StepPhase, string[]> = {
  pre: ["Scaffold access", "Gather & stage material", "Pre-fab spools", "Set up laydown area"],
  during: [
    "Permit / verify LOTO", "Install blinds", "Break flanges", "Open manways", "Pull bundle", "Hydroblast clean",
    "API 510 internal inspection", "Repairs per inspection", "Close manways", "Remove blinds", "Torque all flanges",
    "Leak test", "Comp QC/QM documentation",
  ],
  post: ["Scaffold demo", "Clean work area", "Return materials"],
};

export const newStepId = () => `st_${Math.random().toString(36).slice(2, 9)}`;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** A step's man-hours: people x hours each (0 when not estimated). */
export function stepHours(s: Pick<JobStep, "crew" | "hours">): number {
  return (s.crew?.length ?? 0) * (num(s.hours) ?? 0);
}

/** How long a step takes on the clock: its hours, however many people
 *  work them (0 when not estimated). Three people for 4 hours is 4 hours
 *  and 12 man-hours. */
export function stepClock(s: Pick<JobStep, "hours">): number {
  return num(s.hours) ?? 0;
}

/** The crew craft by craft, as entered: ["3 MECH", "2 RIG"]. */
export function crewParts(crew: string[] | undefined): string[] {
  const counts = new Map<string, number>();
  for (const c of crew ?? []) { const k = String(c).trim().toUpperCase(); if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  return [...counts].map(([k, n]) => `${n} ${k}`);
}

/** The crew as it reads: "3 MECH", "2 MECH · 1 INSP". */
export function crewWords(crew: string[] | undefined): string {
  return crewParts(crew).join(" · ");
}

/** The steps in print order: phase by phase, each phase as entered. */
export function orderedSteps(steps: JobStep[] | undefined): JobStep[] {
  const rank: Record<StepPhase, number> = { pre: 0, during: 1, post: 2 };
  return (steps ?? []).map((s, i) => ({ s: { ...s, phase: phaseOf(s.phase) }, i })).sort((a, b) => rank[a.s.phase] - rank[b.s.phase] || a.i - b.i).map((x) => x.s);
}

export interface StepOutTotals {
  /** Steps (not decisions). */
  steps: number;
  /** The planned man-hours (people x hours): every step that's always
   *  done, and each decision's shortest path. */
  hours: number;
  /** At most: each decision's longest path, and every if-needed step. */
  upTo: number;
  byPhase: Record<StepPhase, number>;
  byPhaseUpTo: Record<StepPhase, number>;
  /** The planned hours on the clock: the same steps one after another,
   *  each counted once however many people work it. */
  clock: number;
  clockUpTo: number;
  clockByPhase: Record<StepPhase, number>;
  clockByPhaseUpTo: Record<StepPhase, number>;
  decisions: number;
  /** Each craft on the planned path, the most man-hours first: `hours`
   *  are its man-hours (each person's hours), `clock` the hours it is on
   *  the job (a step's hours once, however many of that craft work it).
   *  Two crafts on the same step each count its hours, so the crafts'
   *  clocks can add to more than the job's. Crafts on steps with no hours
   *  show 0. */
  byCraft: Array<{ craft: string; hours: number; clock: number }>;
}

/** The path a step is on, when its decision and that way still exist. */
function pathOf(s: JobStep, decisions: Map<string, JobStep>): { decision: JobStep; option: DecisionOption } | null {
  if (!s.path) return null;
  const d = decisions.get(s.path.decision);
  const o = d?.options?.find((x) => x.id === s.path!.option);
  return d && o ? { decision: d, option: o } : null;
}

export function stepOutTotals(so: Pick<StepOut, "steps"> | null | undefined): StepOutTotals {
  const live = (so?.steps ?? []).filter((s) => s.task.trim());
  const decisions = new Map(live.filter(isDecision).map((d) => [d.id, d]));
  const byPhase: Record<StepPhase, number> = { pre: 0, during: 0, post: 0 };
  const byPhaseUpTo: Record<StepPhase, number> = { pre: 0, during: 0, post: 0 };
  const clockByPhase: Record<StepPhase, number> = { pre: 0, during: 0, post: 0 };
  const clockByPhaseUpTo: Record<StepPhase, number> = { pre: 0, during: 0, post: 0 };
  const craft = new Map<string, { man: number; clock: number }>();
  const addCraft = (s: JobStep) => {
    const h = num(s.hours) ?? 0;
    const onStep = new Set<string>();
    for (const c of s.crew ?? []) {
      const k = c.trim().toUpperCase();
      if (!k) continue;
      const row = craft.get(k) ?? { man: 0, clock: 0 };
      row.man += h;
      if (!onStep.has(k)) { row.clock += h; onStep.add(k); }
      craft.set(k, row);
    }
  };
  let steps = 0;
  for (const s of live) {
    if (isDecision(s)) continue;
    steps += 1;
    if (pathOf(s, decisions)) continue;
    const ph = phaseOf(s.phase);
    const h = stepHours(s);
    byPhaseUpTo[ph] += h;
    clockByPhaseUpTo[ph] += stepClock(s);
    if (s.maybe) continue;
    byPhase[ph] += h;
    clockByPhase[ph] += stepClock(s);
    addCraft(s);
  }
  // Each decision: its shortest way is planned, its longest the most it can take.
  for (const d of decisions.values()) {
    const ph = phaseOf(d.phase);
    const ways = (d.options ?? []).map((o) => {
      const mine = live.filter((s) => !isDecision(s) && s.path?.decision === d.id && s.path.option === o.id);
      const sure = mine.filter((s) => !s.maybe);
      return {
        mine, planned: sure.reduce((a, s) => a + stepHours(s), 0), most: mine.reduce((a, s) => a + stepHours(s), 0),
        clock: sure.reduce((a, s) => a + stepClock(s), 0), clockMost: mine.reduce((a, s) => a + stepClock(s), 0),
      };
    });
    if (!ways.length) continue;
    // One way is the planned one for both counts: the one with the fewest
    // man-hours (the fewest hours on the clock between equals).
    const least = ways.reduce((a, w) => (w.planned < a.planned || (w.planned === a.planned && w.clock < a.clock) ? w : a), ways[0]);
    byPhase[ph] += least.planned;
    byPhaseUpTo[ph] += Math.max(...ways.map((w) => w.most));
    clockByPhase[ph] += least.clock;
    clockByPhaseUpTo[ph] += Math.max(...ways.map((w) => w.clockMost));
    for (const s of least.mine) if (!s.maybe) addCraft(s);
  }
  const sum = (r: Record<StepPhase, number>) => r.pre + r.during + r.post;
  return {
    steps, hours: sum(byPhase), upTo: sum(byPhaseUpTo), byPhase, byPhaseUpTo,
    clock: sum(clockByPhase), clockUpTo: sum(clockByPhaseUpTo), clockByPhase, clockByPhaseUpTo, decisions: decisions.size,
    byCraft: [...craft].map(([c, v]) => ({ craft: c, hours: v.man, clock: v.clock })).sort((a, b) => b.hours - a.hours),
  };
}

/** One craft's share as it reads, both counts named: "13 hrs · 37
 *  man-hrs"; "–" while its steps have no hours. */
export function craftHours(c: { hours: number; clock: number }): string {
  return c.hours > 0 ? hoursBoth(c.clock, c.hours) : "–";
}

/** What the by-craft figures count: the planned way when the job can take
 *  more (a decision's longer way, an if-needed step). */
export function byCraftLabel(t: Pick<StepOutTotals, "hours" | "upTo" | "clock" | "clockUpTo">): string {
  return t.upTo > t.hours + 1e-9 || t.clockUpTo > t.clock + 1e-9 ? "By craft, as planned" : "By craft";
}

/** Hours with their most when it's more: "52", "52, up to 76". */
export function hoursRange(hours: number, upTo: number): string {
  return upTo > hours + 1e-9 ? `${hoursWord(hours)}, up to ${hoursWord(upTo)}` : hoursWord(hours);
}

/** A count of hours with what it counts: "4 hrs", "1 hr", "52, up to 76
 *  hrs"; man-hours say so: "12 man-hrs". */
export function hoursLabel(hours: number, upTo = hours, unit: "hr" | "man-hr" = "hr"): string {
  const last = upTo > hours + 1e-9 ? upTo : hours;
  return `${hoursRange(hours, upTo)} ${unit}${Math.abs(last - 1) < 1e-9 ? "" : "s"}`;
}

/** Both counts side by side, each labelled: "40 hrs · 132 man-hrs". Hours
 *  are how long it takes on the clock; man-hours are people x hours. With
 *  the most they can be, as its own pair: "12 hrs · 36 man-hrs, up to 20
 *  hrs · 54 man-hrs". */
export function hoursBoth(clock: number, manHours: number, clockUpTo = clock, manUpTo = manHours): string {
  const pair = (c: number, m: number) => `${hoursLabel(c)} · ${hoursLabel(m, m, "man-hr")}`;
  const more = clockUpTo > clock + 1e-9 || manUpTo > manHours + 1e-9;
  return more ? `${pair(clock, manHours)}, up to ${pair(Math.max(clock, clockUpTo), Math.max(manHours, manUpTo))}` : pair(clock, manHours);
}

/** A line of the step-out as it reads: a step (with its printed number:
 *  "7", or "7a" on a decision's path), a decision, or the head of one of
 *  its paths. */
export type StepLine =
  | { kind: "step"; step: JobStep; no: string; onPath: boolean }
  | { kind: "decision"; step: JobStep }
  | { kind: "path"; decision: JobStep; option: DecisionOption; hours: number; clock: number };

/** The step-out in reading order, phase by phase: each decision followed
 *  by its paths, way by way, each with its steps. Steps are numbered on
 *  through the phases; a decision's path steps share the next number with
 *  a letter (7a, 7b, 7c) and numbering goes on after them. */
export function stepPlan(steps: JobStep[] | undefined): Array<{ phase: StepPhase; lines: StepLine[] }> {
  const live = orderedSteps(steps).filter((s) => s.task.trim());
  const decisions = new Map(live.filter(isDecision).map((d) => [d.id, d]));
  let n = 0;
  const out: Array<{ phase: StepPhase; lines: StepLine[] }> = [];
  for (const phase of ["pre", "during", "post"] as StepPhase[]) {
    const lines: StepLine[] = [];
    for (const s of live) {
      if (s.phase !== phase || pathOf(s, decisions)) continue;
      if (!isDecision(s)) { n += 1; lines.push({ kind: "step", step: s, no: String(n), onPath: false }); continue; }
      lines.push({ kind: "decision", step: s });
      const onIt = live.filter((x) => !isDecision(x) && x.path?.decision === s.id);
      const base = n + 1;
      let letter = 0;
      for (const o of s.options ?? []) {
        const mine = onIt.filter((x) => x.path!.option === o.id);
        const sure = mine.filter((x) => !x.maybe);
        lines.push({ kind: "path", decision: s, option: o, hours: sure.reduce((a, x) => a + stepHours(x), 0), clock: sure.reduce((a, x) => a + stepClock(x), 0) });
        for (const x of mine) lines.push({ kind: "step", step: x, no: `${base}${String.fromCharCode(97 + (letter++ % 26))}`, onPath: true });
      }
      if (letter) n = base;
    }
    if (lines.length) out.push({ phase, lines });
  }
  return out;
}

/** Hours as they read: 4, 2.5, "–" for none. */
export function hoursWord(h: number | null | undefined): string {
  const v = num(h);
  if (!v) return "–";
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

/** The step-out with what the app already knows filled in where it's
 *  blank: the work orders' words, the equipment (tag and number), its
 *  name as the operations system, the unit (the list's own column, else
 *  the one read from the equipment number, the project or the registry:
 *  lib/woClass knownUnit), the package's drawing, and in the editor the
 *  person writing it as the estimator. What was typed always wins, and
 *  what a person emptied on purpose (`blank`) stays empty. */
export function stepOutWithDefaults(
  so: StepOut | undefined,
  ctx: { equipment?: string; description?: string; group?: ScopeWO[]; drawings?: string[]; estimator?: string; unit?: string },
): StepOut {
  const g = ctx.group ?? [];
  const first = g[0];
  const extra = (k: RegExp) => {
    for (const w of g) for (const [h, v] of Object.entries(w.extra ?? {})) if (k.test(h) && String(v).trim()) return String(v).trim();
    return "";
  };
  const equipmentNo = first ? [first.tag, first.equipment ? `(${first.equipment})` : ""].filter(Boolean).join(" ") : "";
  const words = g.map((w) => w.what.trim()).filter(Boolean);
  const pick = (typed: string | undefined, fallback: string) => (typed && typed.trim() ? typed : fallback);
  const fact = (k: StepOutFact, fallback: string) => (so?.blank?.includes(k) && !so[k]?.trim() ? "" : pick(so?.[k], fallback));
  return {
    ...so,
    rev: pick(so?.rev, "0"),
    unit: fact("unit", extra(/^unit(\s*(no|number|#))?\.?$/i) || ctx.unit || ""),
    equipmentNo: fact("equipmentNo", equipmentNo || ctx.equipment || ""),
    description: fact("description", words.length ? [...new Set(words)].join("; ") : ctx.description ?? ""),
    drawingNo: fact("drawingNo", (ctx.drawings ?? [])[0] ?? ""),
    opsSystem: fact("opsSystem", first?.equipmentName ?? ""),
    estimator: fact("estimator", ctx.estimator ?? ""),
    steps: (so?.steps ?? []).map((s) => ({ ...s, phase: phaseOf(s.phase) })),
  };
}

/** Steps written on the project's other packages, the most used first:
 *  offered as you type. */
export function stepsUsedElsewhere(others: Array<StepOut | undefined>, phase?: StepPhase): string[] {
  const seen = new Map<string, { task: string; n: number }>();
  for (const so of others) {
    for (const s of so?.steps ?? []) {
      if (isDecision(s) || (phase && phaseOf(s.phase) !== phase)) continue;
      const k = s.task.trim().toLowerCase();
      if (!k) continue;
      const hit = seen.get(k);
      if (hit) hit.n += 1; else seen.set(k, { task: s.task.trim(), n: 1 });
    }
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).map((x) => x.task);
}

/** Whether the step-out has been written (one step with words). */
export function stepOutStarted(so: StepOut | undefined): boolean {
  return !!so?.steps?.some((s) => s.task.trim());
}

// ─── Nothing missed ──────────────────────────────────────────────────────

const STOP = new Set(["and", "the", "for", "with", "from", "into", "per", "all", "of", "to", "a", "an", "in", "on", "as", "at", "or", "by"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9"'./-]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));

/** A work order's words as the things it asks for ("Open", "Clean", "API
 *  510 internal visual inspection"): its description and notes cut at
 *  commas, semicolons and "and". */
export function scopePhrases(text: string): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? "").split(/[;,\n]+|\s+(?:and|&)\s+/i)) {
    // Brackets left empty (the equipment number they held is shown beside
    // the words already) are dropped, not printed as "( )".
    const p = raw.replace(/[([]\s*[)\]]/g, " ").replace(/\s+/g, " ").replace(/^[-–•\d.)\s]+/, "").trim();
    if (p.length >= 3 && /[a-z]/i.test(p) && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out;
}

/** Whether a step already covers a scope item: its main words are all in
 *  one step ("API 510 internal visual inspection" is covered by "Inspect
 *  all components / API 510 internal inspect"). */
export function phraseCovered(phrase: string, steps: Pick<JobStep, "task">[]): boolean {
  const want = words(phrase);
  if (!want.length) return false;
  const stem = (w: string) => w.replace(/(ing|ion|ed|es|s)$/, "");
  return steps.some((s) => {
    const have = new Set(words(s.task).map(stem));
    const need = want.map(stem);
    const hit = need.filter((w) => have.has(w)).length;
    return hit === need.length || (need.length >= 3 && hit >= need.length - 1);
  });
}
