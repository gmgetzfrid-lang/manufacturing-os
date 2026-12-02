// lib/stepOut.ts
//
// The step-out: page 2 of every work package. The job's steps in order,
// so the crew knows what to expect: each step's phase (before, during or
// after the job: named for the kind of project, see phasesFor), what's
// done, who does it (one craft per person:
// MECH, MECH, INSP), the hours each, and the total; with the job's facts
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

/** One step. `crew`: one craft per person (["MECH", "MECH"]); `hours`:
 *  each person's hours (null: not estimated, as for a step another crew does). */
export interface JobStep { id: string; phase: StepPhase; task: string; crew: string[]; hours: number | null }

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
  steps: JobStep[];
  updatedAt?: string;
  updatedBy?: string;
}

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

/** A step's total hours: people x hours each (0 when not estimated). */
export function stepHours(s: Pick<JobStep, "crew" | "hours">): number {
  return (s.crew?.length ?? 0) * (num(s.hours) ?? 0);
}

/** The crew as it reads: "3 MECH", "2 MECH · 1 INSP". */
export function crewWords(crew: string[] | undefined): string {
  const counts = new Map<string, number>();
  for (const c of crew ?? []) { const k = String(c).trim().toUpperCase(); if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  return [...counts].map(([k, n]) => `${n} ${k}`).join(" · ");
}

/** The steps in print order: phase by phase, each phase as entered. */
export function orderedSteps(steps: JobStep[] | undefined): JobStep[] {
  const rank: Record<StepPhase, number> = { pre: 0, during: 1, post: 2 };
  return (steps ?? []).map((s, i) => ({ s: { ...s, phase: phaseOf(s.phase) }, i })).sort((a, b) => rank[a.s.phase] - rank[b.s.phase] || a.i - b.i).map((x) => x.s);
}

export interface StepOutTotals {
  steps: number;
  hours: number;
  byPhase: Record<StepPhase, number>;
  /** Hours per craft, the most first; crafts on steps with no hours show 0. */
  byCraft: Array<{ craft: string; hours: number }>;
}

export function stepOutTotals(so: Pick<StepOut, "steps"> | null | undefined): StepOutTotals {
  const byPhase: Record<StepPhase, number> = { pre: 0, during: 0, post: 0 };
  const craft = new Map<string, number>();
  let hours = 0, steps = 0;
  for (const s of so?.steps ?? []) {
    if (!s.task.trim()) continue;
    steps += 1;
    const h = stepHours(s);
    hours += h;
    byPhase[phaseOf(s.phase)] += h;
    for (const c of s.crew ?? []) { const k = c.trim().toUpperCase(); if (k) craft.set(k, (craft.get(k) ?? 0) + (num(s.hours) ?? 0)); }
  }
  return { steps, hours, byPhase, byCraft: [...craft].map(([c, h]) => ({ craft: c, hours: h })).sort((a, b) => b.hours - a.hours) };
}

/** Hours as they read: 4, 2.5, "–" for none. */
export function hoursWord(h: number | null | undefined): string {
  const v = num(h);
  if (!v) return "–";
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

/** The step-out with what the app already knows filled in where it's
 *  blank: the work orders' words, the equipment (tag and number), its
 *  name as the operations system, the unit from the list's own column,
 *  the package's drawing. What was typed always wins. */
export function stepOutWithDefaults(
  so: StepOut | undefined,
  ctx: { equipment?: string; description?: string; group?: ScopeWO[]; drawings?: string[]; estimator?: string },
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
  return {
    ...so,
    rev: pick(so?.rev, "0"),
    unit: pick(so?.unit, extra(/^unit(\s*(no|number|#))?\.?$/i)),
    equipmentNo: pick(so?.equipmentNo, equipmentNo || ctx.equipment || ""),
    description: pick(so?.description, words.length ? [...new Set(words)].join("; ") : ctx.description ?? ""),
    drawingNo: pick(so?.drawingNo, (ctx.drawings ?? [])[0] ?? ""),
    opsSystem: pick(so?.opsSystem, first?.equipmentName ?? ""),
    estimator: pick(so?.estimator, ctx.estimator ?? ""),
    steps: (so?.steps ?? []).map((s) => ({ ...s, phase: phaseOf(s.phase) })),
  };
}

/** Steps written on the project's other packages, the most used first:
 *  offered as you type. */
export function stepsUsedElsewhere(others: Array<StepOut | undefined>, phase?: StepPhase): string[] {
  const seen = new Map<string, { task: string; n: number }>();
  for (const so of others) {
    for (const s of so?.steps ?? []) {
      if (phase && phaseOf(s.phase) !== phase) continue;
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
    const p = raw.replace(/\s+/g, " ").replace(/^[-–•\d.)\s]+/, "").trim();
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
