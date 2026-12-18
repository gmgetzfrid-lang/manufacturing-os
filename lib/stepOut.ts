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

/** A craft as the site names it. `key` is what a step keeps for each
 *  person and never changes, so a new name shows on every step already
 *  written; `code` is the short name on the crew line and the printed
 *  page; `word` the long one. */
export interface CraftName { key: string; code: string; word: string }
/** The crafts' names as a project keeps its own, or the whole site does. */
export interface CraftNames { list: CraftName[]; updatedAt?: string; updatedBy?: string }

/** The app's own names, used until a site or a project keeps its own. */
export const APP_CRAFTS: CraftName[] = CRAFTS.map((c) => ({ key: c.code, code: c.code, word: c.word }));

const craftKey = (c: unknown) => String(c ?? "").trim().toUpperCase();
/** A short name as it's kept: capitals, 12 characters at most. */
export const craftCode = (c: unknown) => craftKey(c).replace(/\s+/g, " ").slice(0, 12).trim();

/** A list of names made safe to use: short names in capitals, one row for
 *  each key, nothing blank (a row with no short name goes by its key). */
export function cleanCrafts(list: CraftName[] | null | undefined): CraftName[] {
  const out: CraftName[] = [];
  const seen = new Set<string>();
  for (const c of list ?? []) {
    const key = craftKey(c?.key);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, code: craftCode(c.code) || craftCode(key), word: String(c.word ?? "").replace(/\s+/g, " ").trim().slice(0, 40) });
  }
  return out;
}

/** The names in force and whose they are: the project's own when it keeps
 *  some, else the site's, else the app's. */
export function craftsInForce(project?: CraftNames | null, site?: CraftNames | null): { list: CraftName[]; from: "project" | "site" | "app" } {
  const own = cleanCrafts(project?.list);
  if (own.length) return { list: own, from: "project" };
  const sites = cleanCrafts(site?.list);
  return sites.length ? { list: sites, from: "site" } : { list: APP_CRAFTS, from: "app" };
}

/** One person's craft as it's shown: its short name in the list, else as
 *  kept (a craft since taken off the list goes by the name it was made under). */
export function craftShown(key: string, crafts?: CraftName[] | null): string {
  const k = craftKey(key);
  const hit = crafts?.find((c) => craftKey(c.key) === k);
  return hit ? craftCode(hit.code) || k : k.replace(/#\d+$/, "");
}

/** A crew as it's shown, person by person. */
export function crewShown(crew: string[] | undefined, crafts?: CraftName[] | null): string[] {
  return (crew ?? []).map((c) => craftShown(c, crafts)).filter(Boolean);
}

/** The step-out with every crew under the names in force: what the screen
 *  counts and the page prints. Never saved: the steps keep their keys. */
export function stepOutShown<T extends Pick<StepOut, "steps">>(so: T, crafts?: CraftName[] | null): T {
  return crafts?.length ? { ...so, steps: (so.steps ?? []).map((s) => ({ ...s, crew: crewShown(s.crew, crafts) })) } : so;
}

/** The key a new craft is kept under: its short name, or that with a
 *  number when another craft already has it as its key. */
export function newCraftKey(code: string, taken: Iterable<string>): string {
  const have = new Set([...taken].map(craftKey));
  const base = craftCode(code);
  let key = base;
  for (let i = 2; have.has(key); i += 1) key = `${base}#${i}`;
  return key;
}

/** The names as they are saved from the sheet: a craft keeps its key, a new
 *  one takes its short name as its key. One taken off the list and typed
 *  back in by the short name it had is the same craft: it gets its key
 *  back, so the steps written with it still follow it. */
export function namedCrafts(rows: Array<{ key: string | null; code: string; word: string }>, was: CraftName[]): CraftName[] {
  const kept = rows.filter((r) => r.key).map((r) => r.key as string);
  const out: CraftName[] = [];
  for (const r of rows) {
    const taken = [...kept, ...out.map((c) => c.key)];
    const same = r.key ? undefined : was.find((c) => c.code === craftCode(r.code) && !taken.includes(c.key));
    out.push({ key: r.key ?? same?.key ?? newCraftKey(r.code, taken), code: craftCode(r.code), word: r.word.trim() });
  }
  return out;
}

/** What stops a list of names from being saved ("" when nothing does): a
 *  craft with no short name, or two crafts sharing one. */
export function craftsProblem(list: Array<Pick<CraftName, "code" | "word">>): string {
  const seen = new Set<string>();
  for (const c of list) {
    const code = craftCode(c.code);
    if (!code) return c.word.trim() ? `Give ${c.word.trim()} a short name.` : "Give every craft a short name, or remove the blank row.";
    if (seen.has(code)) return `Two crafts have the short name ${code}. Each needs its own.`;
    seen.add(code);
  }
  return list.length ? "" : "Keep at least one craft.";
}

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

/** How many people a step's crew is, said only when the crafts don't
 *  already say it: "3 people" for 2 MECH and 1 INSP, "" for 3 MECH (one
 *  craft is its own count) and for no crew. */
export function stepPeople(crew: string[] | undefined): string {
  const parts = crewParts(crew);
  if (parts.length < 2) return "";
  return peopleWord(stepHeads(crew));
}

/** How many people are on a step's crew (the print's "People" column). */
export function stepHeads(crew: string[] | undefined): number {
  return (crew ?? []).filter((c) => String(c).trim()).length;
}

/** A step's crew with its head count: "3 people: 2 MECH · 1 INSP"; one
 *  craft reads as it is ("3 MECH"). */
export function crewLine(crew: string[] | undefined): string {
  const count = stepPeople(crew);
  return count ? `${count}: ${crewWords(crew)}` : crewWords(crew);
}

/** A count of people as it reads: "1 person", "6 people"; with the most
 *  it can be: "6, up to 8 people". */
export function peopleWord(n: number, upTo = n): string {
  const last = upTo > n ? upTo : n;
  return `${upTo > n ? `${n}, up to ${upTo}` : n} ${last === 1 ? "person" : "people"}`;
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
  /** The people the planned job takes: for each craft the most of it on
   *  any one step (the steps run one after another, so the same people
   *  move on from step to step), added up across the crafts. */
  crew: number;
  /** At most: with the if-needed steps, and the ways through the
   *  decisions that together take the most people. */
  crewUpTo: number;
  crewByPhase: Record<StepPhase, number>;
  crewByPhaseUpTo: Record<StepPhase, number>;
  /** Each craft on the planned path, the most man-hours first: `hours`
   *  are its man-hours (each person's hours), `clock` the hours it is on
   *  the job (a step's hours once, however many of that craft work it),
   *  `people` the most of it on any one step.
   *  Two crafts on the same step each count its hours, so the crafts'
   *  clocks can add to more than the job's. Crafts on steps with no hours
   *  show 0. */
  byCraft: Array<{ craft: string; hours: number; clock: number; people: number }>;
}

/** The most of each craft that any one of these steps takes. */
function crewNeed(steps: JobStep[]): Map<string, number> {
  const need = new Map<string, number>();
  for (const s of steps) {
    const on = new Map<string, number>();
    for (const c of s.crew ?? []) { const k = c.trim().toUpperCase(); if (k) on.set(k, (on.get(k) ?? 0) + 1); }
    for (const [k, n] of on) need.set(k, Math.max(need.get(k) ?? 0, n));
  }
  return need;
}
const mostOf = (a: Map<string, number>, b: Map<string, number>) => { const m = new Map(a); for (const [k, n] of b) m.set(k, Math.max(m.get(k) ?? 0, n)); return m; };
const headCount = (need: Map<string, number>) => [...need.values()].reduce((a, n) => a + n, 0);

/** The people one way of a decision's steps take (a path's head says it). */
export function crewCount(steps: JobStep[]): number {
  return headCount(crewNeed(steps));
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
  // For the head count: the steps on no decision's way, and each decision's ways.
  const tops: Array<{ ph: StepPhase; s: JobStep }> = [];
  const forks: Array<{ ph: StepPhase; planned: JobStep[]; ways: JobStep[][] }> = [];
  let steps = 0;
  for (const s of live) {
    if (isDecision(s)) continue;
    steps += 1;
    if (pathOf(s, decisions)) continue;
    const ph = phaseOf(s.phase);
    tops.push({ ph, s });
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
    forks.push({ ph, planned: least.mine.filter((s) => !s.maybe), ways: ways.map((w) => w.mine) });
  }
  // The people: the planned steps' crews, then the most the job can take
  // (every if-needed step, and the ways that together take the most; with
  // more ways than can be walked, every way at once, which is never less).
  const crewFor = (ph?: StepPhase) => {
    const mineT = tops.filter((t) => !ph || t.ph === ph);
    const mineF = forks.filter((f) => !ph || f.ph === ph);
    const planned = crewNeed([...mineT.filter((t) => !t.s.maybe).map((t) => t.s), ...mineF.flatMap((f) => f.planned)]);
    const base = crewNeed(mineT.map((t) => t.s));
    const needs = mineF.map((f) => f.ways.map(crewNeed));
    let most = 0;
    if (needs.reduce((a, w) => a * w.length, 1) <= 2048) {
      const walk = (i: number, need: Map<string, number>) => {
        if (i === needs.length) { most = Math.max(most, headCount(need)); return; }
        for (const w of needs[i]) walk(i + 1, mostOf(need, w));
      };
      walk(0, base);
    } else most = headCount(needs.flat().reduce(mostOf, base));
    return { planned, crew: headCount(planned), upTo: Math.max(headCount(planned), most) };
  };
  const job = crewFor();
  const inPhase = { pre: crewFor("pre"), during: crewFor("during"), post: crewFor("post") };
  const sum = (r: Record<StepPhase, number>) => r.pre + r.during + r.post;
  return {
    steps, hours: sum(byPhase), upTo: sum(byPhaseUpTo), byPhase, byPhaseUpTo,
    clock: sum(clockByPhase), clockUpTo: sum(clockByPhaseUpTo), clockByPhase, clockByPhaseUpTo, decisions: decisions.size,
    crew: job.crew, crewUpTo: job.upTo,
    crewByPhase: { pre: inPhase.pre.crew, during: inPhase.during.crew, post: inPhase.post.crew },
    crewByPhaseUpTo: { pre: inPhase.pre.upTo, during: inPhase.during.upTo, post: inPhase.post.upTo },
    byCraft: [...craft].map(([c, v]) => ({ craft: c, hours: v.man, clock: v.clock, people: job.planned.get(c) ?? 0 })).sort((a, b) => b.hours - a.hours || b.people - a.people),
  };
}

/** One craft's share as it reads, every count named: "3 people · 13 hrs ·
 *  37 man-hrs" (its people: the most of it on any one step); the people
 *  alone while its steps have no hours, "–" with neither. */
export function craftHours(c: { hours: number; clock: number; people?: number }): string {
  const people = c.people ? peopleWord(c.people) : "";
  return [people, c.hours > 0 ? hoursBoth(c.clock, c.hours) : ""].filter(Boolean).join(" · ") || "–";
}

/** How the people are counted, said once where they show. */
export const PEOPLE_COUNTED = "People: the most of each craft on any one step.";

/** What the by-craft figures count: the planned way when the job can take
 *  more (a decision's longer way, an if-needed step). */
export function byCraftLabel(t: Pick<StepOutTotals, "hours" | "upTo" | "clock" | "clockUpTo"> & Partial<Pick<StepOutTotals, "crew" | "crewUpTo">>): string {
  return t.upTo > t.hours + 1e-9 || t.clockUpTo > t.clock + 1e-9 || (t.crewUpTo ?? 0) > (t.crew ?? 0) ? "By craft, as planned" : "By craft";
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
  if (!more) return pair(clock, manHours);
  const most = `up to ${pair(Math.max(clock, clockUpTo), Math.max(manHours, manUpTo))}`;
  // Nothing planned for sure (only if-needed work): the most alone, never "– hrs, up to".
  return clock < 1e-9 && manHours < 1e-9 ? most : `${pair(clock, manHours)}, ${most}`;
}

/** The crew and both counts of hours, each named: "6 people · 40 hrs ·
 *  132 man-hrs"; with the most they can be as its own set: "6 people ·
 *  12 hrs · 36 man-hrs, up to 8 people · 20 hrs · 54 man-hrs". No people
 *  while no step has a crew: then it reads as hoursBoth. */
export function crewAndHours(t: { crew: number; clock: number; man: number; crewUpTo?: number; clockUpTo?: number; manUpTo?: number }): string {
  const crewUpTo = Math.max(t.crew, t.crewUpTo ?? t.crew), clockUpTo = Math.max(t.clock, t.clockUpTo ?? t.clock), manUpTo = Math.max(t.man, t.manUpTo ?? t.man);
  if (!crewUpTo) return hoursBoth(t.clock, t.man, clockUpTo, manUpTo);
  const set = (p: number, c: number, m: number) => `${peopleWord(p)} · ${hoursLabel(c)} · ${hoursLabel(m, m, "man-hr")}`;
  const more = crewUpTo > t.crew || clockUpTo > t.clock + 1e-9 || manUpTo > t.man + 1e-9;
  if (!more) return set(t.crew, t.clock, t.man);
  // Nothing planned for sure (only if-needed work): the most alone, never "0 people, up to".
  const none = !t.crew && t.clock < 1e-9 && t.man < 1e-9;
  return none ? `up to ${set(crewUpTo, clockUpTo, manUpTo)}` : `${set(t.crew, t.clock, t.man)}, up to ${set(crewUpTo, clockUpTo, manUpTo)}`;
}

/** The job's (or one phase's) crew and hours from its totals, as crewAndHours reads. */
export function totalsWords(t: StepOutTotals, phase?: StepPhase): string {
  return phase
    ? crewAndHours({ crew: t.crewByPhase[phase], crewUpTo: t.crewByPhaseUpTo[phase], clock: t.clockByPhase[phase], clockUpTo: t.clockByPhaseUpTo[phase], man: t.byPhase[phase], manUpTo: t.byPhaseUpTo[phase] })
    : crewAndHours({ crew: t.crew, crewUpTo: t.crewUpTo, clock: t.clock, clockUpTo: t.clockUpTo, man: t.hours, manUpTo: t.upTo });
}

/** A line of the step-out as it reads: a step (with its printed number:
 *  "7", or "7a" on a decision's path), a decision, or the head of one of
 *  its paths. */
export type StepLine =
  | { kind: "step"; step: JobStep; no: string; onPath: boolean }
  | { kind: "decision"; step: JobStep }
  | { kind: "path"; decision: JobStep; option: DecisionOption; hours: number; clock: number; crew: number };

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
        lines.push({ kind: "path", decision: s, option: o, hours: sure.reduce((a, x) => a + stepHours(x), 0), clock: sure.reduce((a, x) => a + stepClock(x), 0), crew: crewCount(sure) });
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

/** The crew and hours a step had where it was last written on another
 *  package (the first one found that has either): a step picked from the
 *  suggestions brings them along. Null when it was never given any. */
export function stepAsUsed(others: Array<StepOut | undefined>, task: string): { crew: string[]; hours: number | null } | null {
  const k = task.trim().toLowerCase();
  if (!k) return null;
  for (const so of others) {
    for (const s of so?.steps ?? []) {
      if (isDecision(s) || s.task.trim().toLowerCase() !== k) continue;
      if (s.crew?.length || s.hours != null) return { crew: [...(s.crew ?? [])], hours: s.hours ?? null };
    }
  }
  return null;
}

/** A step-out's steps as a fresh copy for another package: every step,
 *  decision and way gets a new id and the ways' steps follow their
 *  decision. A step whose decision isn't in the list comes over as an
 *  always-done step. Blank steps are left behind. */
export function copySteps(steps: JobStep[] | undefined, makeId: () => string = newStepId): JobStep[] {
  const live = (steps ?? []).filter((s) => s.task.trim());
  const ids = new Map<string, string>();
  const ways = new Map<string, string>();
  for (const s of live) {
    ids.set(s.id, makeId());
    if (isDecision(s)) for (const o of s.options ?? []) ways.set(`${s.id}:${o.id}`, makeId());
  }
  return live.map((s) => {
    const { path, options, ...rest } = s;
    const next: JobStep = { ...rest, id: ids.get(s.id)!, crew: [...(s.crew ?? [])] };
    if (isDecision(s)) next.options = (options ?? []).map((o) => ({ ...o, id: ways.get(`${s.id}:${o.id}`)! }));
    const way = path ? ways.get(`${path.decision}:${path.option}`) : undefined;
    if (path && way) next.path = { decision: ids.get(path.decision)!, option: way };
    return next;
  });
}

/** The letters a tag starts with ("E" of "E-22", "TK" of "TK-7"): like
 *  equipment shares them. */
const tagLetters = (tag: string) => (/[A-Za-z]+/.exec(tag)?.[0] ?? "").toUpperCase();

/** A written step-out on another package, to start this one from. */
export interface StepOutLike { key: string; name: string; equipment: string; stepOut: StepOut }

/** The project's other written step-outs, the ones on like equipment first
 *  (same tag letters as `equipment`), then the rest; each group with the
 *  most steps first. */
export function stepOutsLike(others: StepOutLike[], equipment: string): StepOutLike[] {
  const mine = tagLetters(equipment);
  const count = (x: StepOutLike) => x.stepOut.steps.filter((s) => s.task.trim()).length;
  const like = (x: StepOutLike) => (mine && tagLetters(x.equipment) === mine ? 0 : 1);
  return others.filter((x) => count(x) > 0).sort((a, b) => like(a) - like(b) || count(b) - count(a) || a.name.localeCompare(b.name));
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
