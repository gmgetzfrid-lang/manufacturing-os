import { describe, it, expect } from "vitest";
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { assemblePackage, contentsAfterCover, stepOutPages, type PackPart } from "@/lib/packagePdf";
import { PROJECT_TYPES, DEFAULT_PROJECT_TYPE } from "@/lib/projectType";
import {
  byCraftLabel, craftHours, crewWords, hoursBoth, hoursLabel, hoursRange, hoursWord, liftingWords, orderedSteps, phasesFor, stepPlan, phraseCovered, scopePhrases, stepClock, stepHours, stepOutTotals, stepOutWithDefaults, stepsUsedElsewhere,
  type JobStep, type StepOut,
} from "@/lib/stepOut";
import type { ScopeWO } from "@/lib/woIntake";

const step = (id: string, phase: JobStep["phase"], task: string, crew: string[], hours: number | null): JobStep => ({ id, phase, task, crew, hours });

// A made-up job, shaped like a real step-out.
const steps: JobStep[] = [
  step("a", "during", "Permit / verify LOTO", ["OPS"], null),
  step("b", "pre", "Scaffold access", ["SCAFF"], 0),
  step("c", "during", "Install (1) 4\"300 slip blind", ["MECH", "MECH"], 4),
  step("d", "during", "Break (4) 3\"300 flanges", ["MECH", "MECH", "MECH"], 9),
  step("e", "post", "Clean work area", ["MECH", "MECH"], 1),
  step("f", "during", "Internal inspection", ["INSP"], 2.5),
  step("g", "pre", "Gather & stage material", ["MECH", "MECH"], 2),
];

describe("step-out", () => {
  it("totals people x hours, by phase and by craft", () => {
    expect(stepHours(steps[3])).toBe(27);
    expect(stepHours(steps[0])).toBe(0);
    const t = stepOutTotals({ steps });
    expect(t.steps).toBe(7);
    expect(t.hours).toBe(8 + 27 + 2 + 2.5 + 4);
    expect(t.byPhase).toEqual({ pre: 4, during: 37.5, post: 2 });
    // Man-hours (each person's hours), and the hours the craft is on the job.
    expect(t.byCraft[0]).toEqual({ craft: "MECH", hours: 8 + 27 + 2 + 4, clock: 4 + 9 + 1 + 2 });
    expect(t.byCraft.map((c) => c.craft)).toEqual(expect.arrayContaining(["OPS", "SCAFF", "INSP"]));
  });

  it("says each craft's hours and its man-hours, each named", () => {
    const t = stepOutTotals({ steps });
    const by = Object.fromEntries(t.byCraft.map((c) => [c.craft, craftHours(c)]));
    expect(by.MECH).toBe("16 hrs · 41 man-hrs");
    expect(by.INSP).toBe("2.5 hrs · 2.5 man-hrs");
    expect(by.OPS).toBe("–");                                  // on a step with no hours yet
    expect(byCraftLabel(t)).toBe("By craft");
    // Two crafts on one step each count its hours once: three MECH and an
    // INSP for 4 hours is 4 hours each on the clock, 12 and 4 man-hours.
    const both = stepOutTotals({ steps: [step("a", "during", "Open and look", ["MECH", "INSP", "MECH", "mech "], 4)] });
    expect(both.byCraft).toEqual([{ craft: "MECH", hours: 12, clock: 4 }, { craft: "INSP", hours: 4, clock: 4 }]);
    expect([both.clock, both.hours]).toEqual([4, 16]);
    // One person for one hour reads in the singular.
    expect(craftHours({ hours: 1, clock: 1 })).toBe("1 hr · 1 man-hr");
  });

  it("counts hours on the clock apart from man-hours, and names each", () => {
    // Three people for 9 hours: 9 hours, 27 man-hours.
    expect(stepClock(steps[3])).toBe(9);
    expect(stepHours(steps[3])).toBe(27);
    const t = stepOutTotals({ steps });
    expect(t.clock).toBe(4 + 9 + 1 + 2.5 + 2);
    expect(t.clockByPhase).toEqual({ pre: 2, during: 15.5, post: 1 });
    expect(t.clockUpTo).toBe(t.clock);
    expect(hoursBoth(t.clock, t.hours)).toBe("18.5 hrs · 43.5 man-hrs");
    expect(hoursBoth(t.clockByPhase.post, t.byPhase.post)).toBe("1 hr · 2 man-hrs");
    expect(hoursLabel(1, 1, "man-hr")).toBe("1 man-hr");
    expect(hoursLabel(4, 6)).toBe("4, up to 6 hrs");
    expect(hoursLabel(0)).toBe("– hrs");
    // A step with hours and no crew still takes its time.
    const wait: JobStep[] = [step("w", "during", "Let it cool", [], 8), step("x", "during", "Open it", ["MECH", "MECH"], 2)];
    const w = stepOutTotals({ steps: wait });
    expect([w.clock, w.hours]).toEqual([10, 4]);
  });

  it("says the crew and hours the way they read", () => {
    expect(crewWords(["MECH", "MECH", "INSP"])).toBe("2 MECH · 1 INSP");
    expect(crewWords([])).toBe("");
    expect(hoursWord(0)).toBe("–");
    expect(hoursWord(null)).toBe("–");
    expect(hoursWord(2.5)).toBe("2.5");
    expect(hoursWord(36)).toBe("36");
  });

  it("names its phases for the kind of project, not always a turnaround", () => {
    const words = (t: Parameters<typeof phasesFor>[0]) => phasesFor(t).map((p) => `${p.code}: ${p.word}`);
    expect(words(PROJECT_TYPES[0])).toEqual(["PRE: Before the turnaround", "TAR: During the turnaround", "POST: After the turnaround"]);
    expect(words(PROJECT_TYPES[1])).toEqual(["PRE: Before the outage", "OUTAGE: During the outage", "POST: After the outage"]);
    expect(words(PROJECT_TYPES[2])[1]).toBe("S/D: During the shutdown");
    for (const t of [PROJECT_TYPES[3], PROJECT_TYPES[4], PROJECT_TYPES[5], DEFAULT_PROJECT_TYPE, null]) {
      expect(words(t)).toEqual(["PRE: Before the job", "JOB: During the job", "POST: After the job"]);
    }
    // Steps kept under the old name for the middle phase read as it.
    const old = [{ id: "o", phase: "tar", task: "Pull bundle", crew: ["MECH"], hours: 2 }] as unknown as JobStep[];
    expect(orderedSteps(old)[0].phase).toBe("during");
    expect(stepOutTotals({ steps: old }).byPhase.during).toBe(2);
    expect(stepOutWithDefaults({ steps: old }, {}).steps[0].phase).toBe("during");
  });

  it("says the lifting: a crane, a carry deck, a forklift, any together, or none", () => {
    expect(liftingWords({ crane: true, craneSize: " 40 ton " })).toEqual(["Crane 40 ton"]);
    expect(liftingWords({ carryDeck: true, forklift: true, crane: false })).toEqual(["Carry deck", "Forklift"]);
    expect(liftingWords({ crane: true, carryDeck: true, carryDeckSize: "15 ton", forklift: true })).toEqual(["Crane", "Carry deck 15 ton", "Forklift"]);
    expect(liftingWords({ crane: false, carryDeck: false, forklift: false })).toEqual([]);   // none needed
    expect(liftingWords({})).toBeNull();                                                     // not said yet
    expect(liftingWords({ crane: false })).toEqual([]);                                      // an older "Crane: No"
  });

  it("forks the job at a decision: the planned hours take its shortest way, 'up to' its longest and every if-needed step", () => {
    const fork: JobStep[] = [
      step("p", "during", "Pull bundle", ["MECH", "MECH", "MECH"], 6),
      step("i", "during", "Inspect bundle", ["INSP"], 2),
      { ...step("d", "during", "Reuse the old bundle or swap in a spare?", [], null), kind: "decision", why: "No one knows yet if there's a spare", options: [{ id: "r", word: "Reuse" }, { id: "s", word: "Swap" }] },
      { ...step("r1", "during", "Set old bundle", ["MECH", "MECH", "MECH"], 6), path: { decision: "d", option: "r" } },
      { ...step("s1", "during", "Get spare bundle", ["MECH", "MECH"], 2), path: { decision: "d", option: "s" } },
      { ...step("s2", "during", "Set new bundle", ["MECH", "MECH", "MECH"], 8), path: { decision: "d", option: "s" } },
      step("t", "during", "Torque all flanges", ["MECH", "MECH"], 4),
      { ...step("m", "during", "Retube channel head", ["WELD", "WELD"], 6), maybe: true, why: "the channel head fails" },
      // A step left on a way whose decision is gone reads as always done.
      { ...step("o", "post", "Clean up", ["MECH"], 1), path: { decision: "gone", option: "x" } },
    ];
    const t = stepOutTotals({ steps: fork });
    expect(t.steps).toBe(8);
    expect(t.decisions).toBe(1);
    expect(t.hours).toBe(18 + 2 + 18 + 8 + 1);                 // reuse is the shorter way
    expect(t.upTo).toBe(18 + 2 + 28 + 8 + 12 + 1);             // swap, and the retube if needed
    expect(hoursRange(t.hours, t.upTo)).toBe("47, up to 69");
    expect(hoursRange(4, 4)).toBe("4");
    // On the clock the same way is the planned one: reuse (6), not swap (2 + 8).
    expect(t.clock).toBe(6 + 2 + 6 + 4 + 1);
    expect(t.clockUpTo).toBe(6 + 2 + 10 + 4 + 6 + 1);
    expect(hoursBoth(t.clock, t.hours, t.clockUpTo, t.upTo)).toBe("19 hrs · 47 man-hrs, up to 29 hrs · 69 man-hrs");
    const ways = stepPlan(fork).flatMap((p) => p.lines).flatMap((l) => (l.kind === "path" ? [[l.option.word, l.clock, l.hours]] : []));
    expect(ways).toEqual([["Reuse", 6, 18], ["Swap", 10, 28]]);
    // By craft is the planned way: reuse, without the if-needed retube.
    expect(byCraftLabel(t)).toBe("By craft, as planned");
    expect(t.byCraft).toEqual([{ craft: "MECH", hours: 18 + 18 + 8 + 1, clock: 6 + 6 + 4 + 1 }, { craft: "INSP", hours: 2, clock: 2 }]);
    // Read in order: the decision, then each way with its steps (7a, 7b ...), numbering going on after.
    const lines = stepPlan(fork).flatMap((p) => p.lines).map((l) => (l.kind === "step" ? `${l.no} ${l.step.task}` : l.kind === "decision" ? `? ${l.step.task}` : `IF ${l.option.word}`));
    expect(lines).toEqual(["1 Pull bundle", "2 Inspect bundle", "? Reuse the old bundle or swap in a spare?", "IF Reuse", "3a Set old bundle", "IF Swap", "3b Get spare bundle", "3c Set new bundle", "4 Torque all flanges", "5 Retube channel head", "6 Clean up"]);
    // Decisions aren't offered as steps on other packages.
    expect(stepsUsedElsewhere([{ steps: fork }], "during")).not.toContain("Reuse the old bundle or swap in a spare?");
  });

  it("orders steps phase by phase, keeping the order within a phase", () => {
    expect(orderedSteps(steps).map((x) => x.id)).toEqual(["b", "g", "a", "c", "d", "f", "e"]);
  });

  it("starts from the work orders where it's blank; what was typed wins", () => {
    const group = [{ wo: "900101", what: "Open, clean, internal visual inspection", equipment: "4400.01", tag: "V-9", equipmentName: "Feed drum", category: "Vessel", notes: "", conditional: false, drafted: true, approved: true, extra: { Unit: "12-ABC" } }] as ScopeWO[];
    const so = stepOutWithDefaults(undefined, { equipment: "V-9 Feed drum", description: "", group, drawings: ["4400-D 100 SHT 1"] });
    expect(so).toMatchObject({ rev: "0", unit: "12-ABC", equipmentNo: "V-9 (4400.01)", description: "Open, clean, internal visual inspection", drawingNo: "4400-D 100 SHT 1", opsSystem: "Feed drum", steps: [] });
    const typed = stepOutWithDefaults({ unit: "12-XYZ", steps }, { group });
    expect(typed.unit).toBe("12-XYZ");
    expect(typed.steps).toHaveLength(7);
  });

  it("fills in the unit, the drawing and who is writing it; each stays editable", () => {
    const group = [{ wo: "900101", what: "Open and clean", equipment: "2010.04", tag: "V-4", equipmentName: "Stripper", category: "Vessel", notes: "", conditional: false, drafted: true, approved: true, extra: {} }] as ScopeWO[];
    const known = { group, unit: "Crude Unit (20)", drawings: ["D-1004"], estimator: "A. Planner" };
    expect(stepOutWithDefaults(undefined, known)).toMatchObject({ unit: "Crude Unit (20)", drawingNo: "D-1004", estimator: "A. Planner", equipmentNo: "V-4 (2010.04)" });
    // The list's own Unit column is said before what the app worked out.
    const listed = [{ ...group[0], extra: { "Unit No.": "20-CDU" } }] as ScopeWO[];
    expect(stepOutWithDefaults(undefined, { ...known, group: listed }).unit).toBe("20-CDU");
    // What a person typed is never written over, and blanks alone don't count as typed.
    const typed = stepOutWithDefaults({ unit: "Unit 100", drawingNo: "D-9", estimator: "B. Other", steps: [] }, known);
    expect(typed).toMatchObject({ unit: "Unit 100", drawingNo: "D-9", estimator: "B. Other" });
    expect(stepOutWithDefaults({ unit: "  ", estimator: "", steps: [] }, known)).toMatchObject({ unit: "Crude Unit (20)", estimator: "A. Planner" });
    // Nothing known: the boxes stay blank, never a guess.
    expect(stepOutWithDefaults(undefined, { group })).toMatchObject({ unit: "", drawingNo: "", estimator: "" });
  });

  it("a box a person emptied on purpose stays empty, on screen and in print", () => {
    const group = [{ wo: "900101", what: "Open and clean", equipment: "2010.04", tag: "V-4", equipmentName: "Stripper", category: "Vessel", notes: "", conditional: false, drafted: true, approved: true, extra: {} }] as ScopeWO[];
    const known = { group, unit: "Crude Unit (20)", drawings: ["D-1004"], estimator: "A. Planner" };
    const cleared = stepOutWithDefaults({ unit: "", drawingNo: " ", estimator: "", blank: ["unit", "drawingNo", "estimator"], steps: [] }, known);
    expect(cleared).toMatchObject({ unit: "", drawingNo: "", estimator: "" });
    // The others still fill themselves in.
    expect(cleared.equipmentNo).toBe("V-4 (2010.04)");
    expect(cleared.description).toBe("Open and clean");
    // Typed again later: what was typed wins over the old "left empty" mark.
    expect(stepOutWithDefaults({ unit: "Unit 100", blank: ["unit"], steps: [] }, known).unit).toBe("Unit 100");
    // One emptied box doesn't empty the rest.
    expect(stepOutWithDefaults({ unit: "", blank: ["unit"], steps: [] }, known)).toMatchObject({ unit: "", drawingNo: "D-1004", estimator: "A. Planner" });
  });

  it("cuts a work order's words into what it asks for, and ticks what a step covers", () => {
    const items = scopePhrases("Open, clean, API 510 internal visual inspection; replace gaskets and torque flanges");
    expect(items).toEqual(["Open", "clean", "API 510 internal visual inspection", "replace gaskets", "torque flanges"]);
    // The equipment number taken out of the words leaves no empty brackets behind.
    expect(scopePhrases("Open and clean tower ( )")).toEqual(["Open", "clean tower"]);
    expect(scopePhrases("Clean tower (see note 2) []")).toEqual(["Clean tower (see note 2)"]);
    const mine = [{ task: "Inspect all components / API 510 internal visual inspect" }, { task: "Torque all flanges" }];
    expect(phraseCovered("API 510 internal visual inspection", mine)).toBe(true);
    expect(phraseCovered("torque flanges", mine)).toBe(true);
    expect(phraseCovered("replace gaskets", mine)).toBe(false);
  });

  it("offers steps from the project's other step-outs, the most used first", () => {
    const others: StepOut[] = [{ steps: [step("1", "during", "Torque all flanges", [], 1)] }, { steps: [step("2", "during", "torque all flanges", [], 1), step("3", "during", "Remove blinds", [], 1)] }];
    expect(stepsUsedElsewhere(others, "during")).toEqual(["Torque all flanges", "Remove blinds"]);
    expect(stepsUsedElsewhere(others, "pre")).toEqual([]);
  });
});

// ─── On paper ────────────────────────────────────────────────────────────

const meta = { workspace: "Test Refining", project: "Unit 12 TA", wos: ["900101"], equipment: "V-9 Feed drum", description: "Open and inspect", printedAt: new Date("2026-11-25T22:30:00Z"), timeZone: "America/Los_Angeles", landingUrl: "https://example.test/r/abc" };

async function onePage(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([612, 792]);
  return d.save();
}
function text(doc: PDFDocument, i: number): string {
  const c = doc.getPage(i).node.Contents();
  const parts = c instanceof PDFArray ? c.asArray() : c ? [c] : [];
  return parts.map((p) => Buffer.from(decodePDFRawStream((doc.context.lookup(p) ?? p) as PDFRawStream).decode()).toString("latin1")).join("\n").toUpperCase();
}
const hex = (s: string) => Buffer.from(s, "latin1").toString("hex").toUpperCase();
const stepOutPart = (so: StepOut): PackPart => ({ id: "stepout", title: "Step-out", kind: "stepout", bytes: new Uint8Array(0), mime: "application/pdf", stepOut: so });

describe("step-out on paper", () => {
  it("is page 2, its steps by phase, the hours added up; the contents list it", async () => {
    const one = await onePage();
    const so: StepOut = {
      rev: "0", unit: "12-ABC", equipmentNo: "V-9 (4400.01)", crane: true, craneSize: "40 ton", carryDeck: true, forklift: false, suppliedAir: false, firewatch: false, estimator: "Pat Example", steps,
      // Other conditions, by their own names (a blank one isn't printed).
      otherConditions: [{ id: "o1", name: "Vac truck", needed: true }, { id: "o2", name: "", needed: true }, { id: "o3", name: "Nitrogen purge", needed: false }],
    };
    const res = await assemblePackage(meta, [stepOutPart(so), { id: "f1", title: "Flange log", kind: "form", bytes: one, mime: "application/pdf" }]);
    expect(res.toc.map((t) => [t.title, t.page])).toEqual([["Step-out", 2], ["Flange log", 3]]);
    expect(res.anchors).toEqual(["cover", "item:stepout:0", "item:f1:0"]);
    const doc = await PDFDocument.load(res.pdf);
    const p2 = text(doc, 1);
    for (const s of ["STEP-OUT", "WO 900101", "V-9 (4400.01)", "12-ABC", "LIFTING", "Crane 40 ton", "Carry deck", "PRE", "JOB", "During the job", "POST", "Break (4) 3\"300 flanges", "3 MECH", "27", "Page 2 of 3",
      // Two counts, each named: hours on the clock, and man-hours.
      "Hours", "Man-hours", "18.5 hrs", "43.5 man-hrs", "1 hr · 2 man-hrs"]) {
      expect(p2, s).toContain(hex(s));
    }
    expect(p2).not.toContain(hex("turnaround"));
    expect(p2).toContain(hex("VAC TRUCK"));
    expect(p2).toContain(hex("NITROGEN PURGE"));
    expect(p2).not.toContain(hex("Forklift"));
    // A decision on paper: the question, a box for each way, each way's steps.
    const forked: StepOut = { steps: [
      step("p", "during", "Pull bundle", ["MECH", "MECH", "MECH"], 6),
      { ...step("d", "during", "Reuse or swap the bundle?", [], null), kind: "decision", why: "No one knows yet if there's a spare", options: [{ id: "r", word: "Reuse" }, { id: "s", word: "Swap" }] },
      { ...step("r1", "during", "Set old bundle", ["MECH", "MECH", "MECH"], 6), path: { decision: "d", option: "r" } },
      { ...step("s1", "during", "Set new bundle", ["MECH", "MECH", "MECH"], 8), path: { decision: "d", option: "s" } },
      { ...step("m", "during", "Retube channel head", ["WELD", "WELD"], 6), maybe: true, why: "it fails inspection" },
    ] };
    const fd = await PDFDocument.load((await assemblePackage(meta, [stepOutPart(forked)])).pdf);
    const f2 = text(fd, 1);
    for (const s2 of ["Decide: Reuse or swap the bundle?", "No one knows yet if there's a spare", "Reuse", "Swap", "IF REUSE", "IF SWAP", "2a", "2b", "If needed: it fails inspection", "(6)", "(12)",
      "12 hrs", "36 man-hrs", "up to 20 hrs · 54 man-hrs", "6 hrs · 18 man-hrs", "8 hrs · 24 man-hrs", "12 hrs · 36 man-hrs, up to 20 hrs · 54 man-hrs",
      // By craft counts the planned way, and says so; its own pair of figures.
      "By craft, as planned:", "12 hrs · 36 man-hrs"]) {
      expect(f2, s2).toContain(hex(s2));
    }
    // On a turnaround: TAR, "During the turnaround".
    const ta = await PDFDocument.load((await assemblePackage({ ...meta, projectType: PROJECT_TYPES[0] }, [stepOutPart(so)])).pdf);
    expect(text(ta, 1)).toContain(hex("During the turnaround"));
    expect(text(ta, 1)).toContain(hex("TAR"));
    expect(text(doc, 0)).toContain(hex("Step-out"));                   // in the contents, on the cover
  });

  it("stays page 2 when the contents run on: the rest of the list comes after it", async () => {
    const one = await onePage();
    const many: PackPart[] = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, title: `Item ${i + 1}`, kind: "file" as const, bytes: one, mime: "application/pdf" as const }));
    const res = await assemblePackage(meta, [stepOutPart({ steps }), ...many]);
    expect(res.anchors.slice(0, 3)).toEqual(["cover", "item:stepout:0", "contents:0"]);
    const T = res.anchors.filter((a) => a.startsWith("contents:")).length;
    expect(res.toc[0].page).toBe(2);
    expect(res.toc[1].page).toBe(3 + T);
    const doc = await PDFDocument.load(res.pdf);
    expect(text(doc, 0)).toContain(hex("Continued on page 3"));
    expect(text(doc, 2)).toContain(hex("CONTENTS, CONTINUED"));
    // The builder numbers it the same way.
    expect(await contentsAfterCover(meta, [{ title: "Step-out", kind: "stepout" }, ...many], 0)).toBe(T);
    expect(await stepOutPages(meta, { steps })).toBe(1);
  });

  it("with no steps written, prints ruled rows to fill in by hand", async () => {
    const res = await assemblePackage(meta, [stepOutPart({ steps: [] })]);
    const doc = await PDFDocument.load(res.pdf);
    const p2 = text(doc, 1);
    expect(p2).toContain(hex("STEP-OUT"));
    expect(p2).toContain(hex("Total"));
    expect(res.pages).toBe(2);
  });

  it("an Equipment or description box emptied on purpose prints empty: the package's own words don't fill it in again", async () => {
    const page = async (so: StepOut) => text(await PDFDocument.load((await assemblePackage(meta, [stepOutPart(so)])).pdf), 1);
    const times = (hay: string, s: string) => hay.split(hex(s)).length - 1;
    // Left blank and never touched: the package's equipment and words stand in.
    // (The page's foot names the package's equipment too, whatever the step-out says.)
    const plain = await page({ steps: [] });
    const foot = times(plain, "V-9 Feed drum") - 1;
    expect(foot).toBeGreaterThanOrEqual(0);
    expect(plain).toContain(hex("Open and inspect"));
    const cleared = await page({ equipmentNo: "", description: "", blank: ["equipmentNo", "description"], steps: [] });
    expect(times(cleared, "V-9 Feed drum")).toBe(foot);
    expect(cleared).not.toContain(hex("Open and inspect"));
    // One emptied box doesn't empty the other.
    const half = await page({ equipmentNo: "", blank: ["equipmentNo"], steps: [] });
    expect(times(half, "V-9 Feed drum")).toBe(foot);
    expect(half).toContain(hex("Open and inspect"));
  });

  it("says each craft's hours and its man-hours under the totals, and never cuts the crew", async () => {
    const crewed: StepOut = { steps: [
      step("a", "pre", "Scaffold access", ["SCAFF", "SCAFF", "SCAFF"], 6),
      step("b", "during", "Pull bundle with crane", ["MECH", "MECH", "MECH", "RIG", "RIG"], 8),
      step("c", "during", "Wash the bundle", ["CLEAN", "CLEAN"], 6),
      step("d", "during", "Inspect bundle and shell", ["INSP"], 2),
      step("e", "during", "NDE the welds", ["NDE"], 1.5),
      step("f", "during", "Reinstall bundle", ["MECH", "MECH", "MECH", "RIG", "RIG"], 10),
      step("g", "post", "Paint touch up", ["PAINT"], 2),
      step("h", "post", "Replace insulation", ["INSUL", "INSUL"], 3),
    ] };
    const doc = await PDFDocument.load((await assemblePackage(meta, [stepOutPart(crewed)])).pdf);
    const p2 = text(doc, 1);
    for (const s of ["By craft:",
      "18 hrs · 54 man-hrs",        // MECH: on the job 8 + 10 hours, three of them
      "18 hrs · 36 man-hrs",        // RIG: the same two steps, two of them
      "6 hrs · 18 man-hrs", "6 hrs · 12 man-hrs", "3 hrs · 6 man-hrs", "2 hrs · 2 man-hrs", "1.5 hrs · 1.5 man-hrs",
      "MECH", "RIG", "SCAFF", "CLEAN", "INSUL", "INSP", "PAINT", "NDE",
      // A crew of two crafts: a line for each, neither cut off.
      "3 MECH", "2 RIG"]) {
      expect(p2, s).toContain(hex(s));
    }
    expect(await stepOutPages(meta, crewed)).toBe(1);
    // A typed craft of two words breaks at its space, never inside a word ("1 CRANE O" / "P").
    const two = text(await PDFDocument.load((await assemblePackage(meta, [stepOutPart({ steps: [step("y", "during", "Lift the bundle", ["CRANE OP"], 4)] })])).pdf), 1);
    expect(two).toContain(hex("1 CRANE"));
    expect(two).not.toContain(hex("1 CRANE O"));
    // Two ways that take the same time, added up differently (1.1 + 2.2 and 3.3): no "up to" of the same figures.
    const same: StepOut = { steps: [
      { id: "q", phase: "during", task: "Reuse or swap?", crew: [], hours: null, kind: "decision", options: [{ id: "r", word: "Reuse" }, { id: "s", word: "Swap" }] },
      { ...step("r1", "during", "Clean the old one", ["MECH"], 1.1), path: { decision: "q", option: "r" } },
      { ...step("r2", "during", "Refit it", ["MECH"], 2.2), path: { decision: "q", option: "r" } },
      { ...step("s1", "during", "Fit the new one", ["MECH"], 3.3), path: { decision: "q", option: "s" } },
    ] };
    // (The sums do differ, by rounding alone.)
    expect(stepOutTotals(same).upTo).toBeGreaterThan(stepOutTotals(same).hours);
    expect(stepOutTotals(same).upTo - stepOutTotals(same).hours).toBeLessThan(1e-9);
    expect(text(await PDFDocument.load((await assemblePackage(meta, [stepOutPart(same)])).pdf), 1)).not.toContain(hex("up to"));
    // A craft typed in letters the print's font lacks still prints the page.
    const odd = await assemblePackage(meta, [stepOutPart({ steps: [step("z", "during", "Open it", ["溶接", "MECH", "LONGCRAFTNAM"], 4)] })]);
    expect(text(await PDFDocument.load(odd.pdf), 1)).toContain(hex("4 hrs · 4 man-hrs"));
  });

  it("a long step-out runs onto more pages, the totals on the last", async () => {
    const long = Array.from({ length: 70 }, (_, i) => step(`x${i}`, i < 10 ? "pre" : "during", `Step number ${i + 1}`, ["MECH"], 1));
    const n = await stepOutPages(meta, { steps: long });
    expect(n).toBeGreaterThan(1);
    const res = await assemblePackage(meta, [stepOutPart({ steps: long })]);
    expect(res.pages).toBe(1 + n);
    const doc = await PDFDocument.load(res.pdf);
    expect(text(doc, 2)).toContain(hex("STEP-OUT, CONTINUED"));
    expect(text(doc, n)).toContain(hex("70 hrs"));
    expect(text(doc, n)).toContain(hex("70 man-hrs"));
    // Many crafts take more lines under the totals: still all on the last page.
    const crafts = ["MECH", "RIG", "SCAFF", "CLEAN", "INSUL", "INSP", "PAINT", "NDE", "WELD", "ELEC", "OPS", "SAFETY"];
    const mixed = Array.from({ length: 70 }, (_, i) => step(`y${i}`, "during", `Step number ${i + 1}`, [crafts[i % crafts.length]], 1.5));
    const m = await stepOutPages(meta, { steps: mixed });
    const last = text(await PDFDocument.load((await assemblePackage(meta, [stepOutPart({ steps: mixed })])).pdf), m);
    expect(last).toContain(hex("By craft:"));
    for (const c of crafts) expect(last, c).toContain(hex(c));
  });
});
