import { describe, it, expect } from "vitest";
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { assemblePackage, contentsAfterCover, stepOutPages, type PackPart } from "@/lib/packagePdf";
import { PROJECT_TYPES, DEFAULT_PROJECT_TYPE } from "@/lib/projectType";
import {
  crewWords, hoursWord, liftingWords, orderedSteps, phasesFor, phraseCovered, scopePhrases, stepHours, stepOutTotals, stepOutWithDefaults, stepsUsedElsewhere,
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
    expect(t.byCraft[0]).toEqual({ craft: "MECH", hours: 8 + 27 + 2 + 4 });   // person-hours
    expect(t.byCraft.map((c) => c.craft)).toEqual(expect.arrayContaining(["OPS", "SCAFF", "INSP"]));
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

  it("cuts a work order's words into what it asks for, and ticks what a step covers", () => {
    const items = scopePhrases("Open, clean, API 510 internal visual inspection; replace gaskets and torque flanges");
    expect(items).toEqual(["Open", "clean", "API 510 internal visual inspection", "replace gaskets", "torque flanges"]);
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
    for (const s of ["STEP-OUT", "WO 900101", "V-9 (4400.01)", "12-ABC", "LIFTING", "Crane 40 ton", "Carry deck", "PRE", "JOB", "During the job", "POST", "Break (4) 3\"300 flanges", "3 MECH", "27", "43.5 hrs", "Page 2 of 3"]) {
      expect(p2, s).toContain(hex(s));
    }
    expect(p2).not.toContain(hex("turnaround"));
    expect(p2).toContain(hex("VAC TRUCK"));
    expect(p2).toContain(hex("NITROGEN PURGE"));
    expect(p2).not.toContain(hex("Forklift"));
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

  it("a long step-out runs onto more pages, the totals on the last", async () => {
    const long = Array.from({ length: 70 }, (_, i) => step(`x${i}`, i < 10 ? "pre" : "during", `Step number ${i + 1}`, ["MECH"], 1));
    const n = await stepOutPages(meta, { steps: long });
    expect(n).toBeGreaterThan(1);
    const res = await assemblePackage(meta, [stepOutPart({ steps: long })]);
    expect(res.pages).toBe(1 + n);
    const doc = await PDFDocument.load(res.pdf);
    expect(text(doc, 2)).toContain(hex("STEP-OUT, CONTINUED"));
    expect(text(doc, n)).toContain(hex("70 hrs"));
  });
});
