import { describe, expect, it } from "vitest";
import { copySteps, stepAsUsed, stepOutsLike, type JobStep, type StepOut } from "@/lib/stepOut";

const step = (id: string, task: string, more: Partial<JobStep> = {}): JobStep => ({ id, phase: "during", task, crew: [], hours: null, ...more });
const ids = () => { let n = 0; return () => `new-${++n}`; };

describe("copySteps: one package's steps as a fresh copy for another", () => {
  it("gives every step a new id and keeps its words, crew, hours and phase", () => {
    const from = [step("a", "Install blinds", { phase: "pre", crew: ["MECH", "MECH"], hours: 2 }), step("b", "Open manways", { maybe: true, why: "if the gasket leaks" })];
    const got = copySteps(from, ids());
    expect(got.map((s) => s.id)).toEqual(["new-1", "new-2"]);
    expect(got[0]).toMatchObject({ phase: "pre", task: "Install blinds", crew: ["MECH", "MECH"], hours: 2 });
    expect(got[1]).toMatchObject({ task: "Open manways", maybe: true, why: "if the gasket leaks" });
  });

  it("does not share the crew list with the step it was copied from", () => {
    const from = [step("a", "Install blinds", { crew: ["MECH"] })];
    const got = copySteps(from, ids());
    got[0].crew.push("RIG");
    expect(from[0].crew).toEqual(["MECH"]);
  });

  it("keeps a decision's ways and the steps on each way together", () => {
    const from: JobStep[] = [
      step("d", "Reuse the bundle or swap it?", { kind: "decision", options: [{ id: "o1", word: "Reuse" }, { id: "o2", word: "Swap" }] }),
      step("s1", "Clean the bundle", { path: { decision: "d", option: "o1" } }),
      step("s2", "Set the spare", { path: { decision: "d", option: "o2" } }),
    ];
    const got = copySteps(from, ids());
    const d = got[0];
    expect(d.id).not.toBe("d");
    expect(d.options!.map((o) => o.word)).toEqual(["Reuse", "Swap"]);
    expect(d.options!.map((o) => o.id)).not.toContain("o1");
    expect(got[1].path).toEqual({ decision: d.id, option: d.options![0].id });
    expect(got[2].path).toEqual({ decision: d.id, option: d.options![1].id });
  });

  it("a step whose decision is not in the list comes over as always done", () => {
    const got = copySteps([step("s1", "Clean the bundle", { path: { decision: "gone", option: "o1" } })], ids());
    expect(got[0].path).toBeUndefined();
    expect(got[0].task).toBe("Clean the bundle");
  });

  it("leaves blank steps behind, and nothing gives nothing", () => {
    expect(copySteps([step("a", "  "), step("b", "Break flanges")], ids()).map((s) => s.task)).toEqual(["Break flanges"]);
    expect(copySteps(undefined)).toEqual([]);
  });

  it("makes ids that differ from each other by default", () => {
    const got = copySteps([step("a", "One"), step("b", "Two"), step("c", "Three")]);
    expect(new Set(got.map((s) => s.id)).size).toBe(3);
  });
});

describe("stepAsUsed: the crew and hours a step had on another package", () => {
  const others: Array<StepOut | undefined> = [
    undefined,
    { steps: [step("a", "Torque all flanges"), step("b", "Install blinds", { crew: ["MECH", "RIG"], hours: 3 })] },
    { steps: [step("c", "Torque all flanges", { crew: ["MECH"], hours: 1.5 })] },
  ];

  it("finds the step whatever the capitals or spaces", () => {
    expect(stepAsUsed(others, "  install BLINDS ")).toEqual({ crew: ["MECH", "RIG"], hours: 3 });
  });

  it("skips a use that had no crew and no hours", () => {
    expect(stepAsUsed(others, "Torque all flanges")).toEqual({ crew: ["MECH"], hours: 1.5 });
  });

  it("is null for a step never written, a blank, or a decision's question", () => {
    expect(stepAsUsed(others, "Pull the bundle")).toBeNull();
    expect(stepAsUsed(others, " ")).toBeNull();
    expect(stepAsUsed([{ steps: [step("d", "Reuse or swap?", { kind: "decision", crew: ["MECH"], hours: 1 })] }], "Reuse or swap?")).toBeNull();
  });
});

describe("stepOutsLike: written step-outs to start from, like equipment first", () => {
  const so = (n: number): StepOut => ({ steps: Array.from({ length: n }, (_, i) => step(`s${i}`, `Step ${i + 1}`)) });
  const others = [
    { key: "k1", name: "WO 1001", equipment: "P-101", stepOut: so(9) },
    { key: "k2", name: "WO 1002", equipment: "E-25", stepOut: so(4) },
    { key: "k3", name: "WO 1003", equipment: "E-22", stepOut: so(6) },
    { key: "k4", name: "WO 1004", equipment: "E-30", stepOut: { steps: [step("x", "  ")] } },
  ];

  it("puts the same kind of equipment first, the most steps first in each group", () => {
    expect(stepOutsLike(others, "E-101").map((x) => x.key)).toEqual(["k3", "k2", "k1"]);
  });

  it("leaves out a step-out with no written step", () => {
    expect(stepOutsLike(others, "E-101").map((x) => x.key)).not.toContain("k4");
  });

  it("with no tag to go by, the most steps first", () => {
    expect(stepOutsLike(others, "").map((x) => x.key)).toEqual(["k1", "k3", "k2"]);
  });

  it("matches a tag's letters whole: T is not TK", () => {
    // T-2 is the same kind as T-07, so it leads with fewer steps. Were TK
    // taken for a match too, TK-7 (more steps) would come first.
    const list = [{ key: "a", name: "WO 1", equipment: "T-2", stepOut: so(1) }, { key: "b", name: "WO 2", equipment: "TK-7", stepOut: so(5) }];
    expect(stepOutsLike(list, "T-07").map((x) => x.key)).toEqual(["a", "b"]);
  });
});
