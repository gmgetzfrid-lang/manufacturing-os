// What's typed in a step-out and not saved yet, kept on this device so a
// link out of the step-out, a refresh or a closed tab doesn't lose it. A
// draft, never a record: it is on this device only, for this person and
// this package, and it's gone once the step-out is saved or closed without
// saving. The next time the step-out opens here it comes back, said, with
// Undo back to what's saved.

import type { StepOut, StepPhase } from "@/lib/stepOut";

/** What stands in the add bar, typed and not added yet. */
export interface SoDraftBar {
  task: string;
  crew: string[];
  hours: string;
  mode: "step" | "decision";
  why: string;
  ways: string[];
  phase: StepPhase | null;
  /** The way of a decision the step was being added to (null: no way). */
  path?: { decision: string; option: string } | null;
}

export interface SoDraft {
  /** When it was last typed (ISO). */
  at: string;
  /** The save it was typed over (null: never saved). Saving a draft typed
   *  over an older save asks before the newer one is replaced. */
  base: string | null;
  /** The step-out as typed (null: only the add bar holds something). */
  typed: StepOut | null;
  /** The boxes typed in by hand (the app doesn't fill those again). */
  touched: string[];
  bar: SoDraftBar | null;
}

/** Where a step-out's draft is kept: one for each person, project and package. */
export const soDraftKey = (email: string, projectId: string, pkgKey: string) => `stepout:${email.trim().toLowerCase()}:${projectId}:${pkgKey}`;

const PHASES: StepPhase[] = ["pre", "during", "post"];
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const pathOf = (v: unknown): { decision: string; option: string } | null => {
  const p = v as { decision?: unknown; option?: unknown } | null | undefined;
  return p && typeof p === "object" && typeof p.decision === "string" && p.decision && typeof p.option === "string" && p.option
    ? { decision: p.decision, option: p.option } : null;
};

/** A draft as it was kept, checked: anything that isn't one (old, broken,
 *  empty) is null and nothing comes back. */
export function readSoDraft(raw: unknown): SoDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const t = r.typed as { steps?: unknown } | null | undefined;
  const steps = t && typeof t === "object" && Array.isArray(t.steps) ? t.steps : null;
  const typed = steps && steps.every((s) => !!s && typeof s === "object" && typeof (s as { id?: unknown }).id === "string" && typeof (s as { task?: unknown }).task === "string")
    ? (t as StepOut) : null;
  const b = r.bar as Record<string, unknown> | null | undefined;
  const bar: SoDraftBar | null = b && typeof b === "object" && typeof b.task === "string" && b.task.trim()
    ? {
        task: b.task, crew: strings(b.crew), hours: typeof b.hours === "string" ? b.hours : "",
        mode: b.mode === "decision" ? "decision" : "step", why: typeof b.why === "string" ? b.why : "",
        ways: strings(b.ways).length >= 2 ? strings(b.ways) : ["", ""],
        phase: PHASES.includes(b.phase as StepPhase) ? (b.phase as StepPhase) : null,
        path: pathOf(b.path),
      }
    : null;
  if (!typed && !bar) return null;
  return { at: typeof r.at === "string" ? r.at : "", base: typeof r.base === "string" && r.base ? r.base : null, typed, touched: strings(r.touched), bar };
}

/** A draft without its time, as text: two that read the same hold the same typing. */
export const draftBody = (d: Omit<SoDraft, "at">): string => JSON.stringify([d.base, d.typed, d.touched, d.bar]);

/** The note said when a draft came back (it goes once the step-out is saved). */
export const isDraftBackNote = (note: string | null | undefined): boolean => !!note && /^Your typing( from .+)? is back\. It isn't saved yet\.$/.test(note);

/** Said when a draft is back: "Your typing from 2:14 PM is back. It isn't
 *  saved yet." (the day too, when it wasn't today). */
export function draftBackNote(at: string, now: Date): string {
  const d = new Date(at);
  if (!at || Number.isNaN(d.getTime())) return "Your typing is back. It isn't saved yet.";
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const when = d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
  return `Your typing from ${when} is back. It isn't saved yet.`;
}
