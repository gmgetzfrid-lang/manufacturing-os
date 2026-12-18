import { describe, expect, it } from "vitest";
import { draftBackNote, draftBody, isDraftBackNote, readSoDraft, soDraftKey } from "@/lib/stepOutDraft";

const step = (id: string, task: string) => ({ id, phase: "pre" as const, task, crew: ["MECH"], hours: 2 });

describe("a step-out's typing, kept on the device", () => {
  it("is kept for one person, one project and one package", () => {
    expect(soDraftKey(" A.Planner@Example.com ", "p-1", "wo:1001")).toBe("stepout:a.planner@example.com:p-1:wo:1001");
    expect(soDraftKey("a.planner@example.com", "p-1", "wo:1002")).not.toBe(soDraftKey("a.planner@example.com", "p-1", "wo:1001"));
  });

  it("comes back as it was typed", () => {
    const d = readSoDraft({ at: "2026-06-01T14:14:00", base: "2026-05-30T09:00:00Z", typed: { unit: "Unit 100", steps: [step("s1", "Install blinds")] }, touched: ["unit"], bar: null });
    expect(d?.typed?.steps[0].task).toBe("Install blinds");
    expect(d?.base).toBe("2026-05-30T09:00:00Z");
    expect(d?.touched).toEqual(["unit"]);
    expect(d?.bar).toBeNull();
  });

  it("keeps a step typed in the add bar and not added yet", () => {
    const d = readSoDraft({ at: "2026-06-01T14:14:00", base: null, typed: null, touched: [], bar: { task: "Pull the bundle", crew: ["MECH", "RIG"], hours: "4", mode: "step", why: "", ways: ["", ""], phase: "during" } });
    expect(d?.typed).toBeNull();
    expect(d?.bar).toEqual({ task: "Pull the bundle", crew: ["MECH", "RIG"], hours: "4", mode: "step", why: "", ways: ["", ""], phase: "during", path: null });
  });

  it("mends an add bar that was kept with parts missing", () => {
    const d = readSoDraft({ typed: null, bar: { task: "Reuse or swap?", mode: "decision", ways: ["Reuse"], phase: "sometime", crew: "MECH" } });
    expect(d?.bar).toEqual({ task: "Reuse or swap?", crew: [], hours: "", mode: "decision", why: "", ways: ["", ""], phase: null, path: null });
    expect(d?.at).toBe("");
  });

  it("brings nothing back from something that isn't a draft", () => {
    expect(readSoDraft(null)).toBeNull();
    expect(readSoDraft("draft")).toBeNull();
    expect(readSoDraft({})).toBeNull();
    expect(readSoDraft({ typed: { steps: "none" }, bar: { task: "   " } })).toBeNull();
    // A step with no id isn't one of this app's steps: none of it is used.
    expect(readSoDraft({ typed: { steps: [{ task: "Install blinds" }] }, bar: null })).toBeNull();
  });

  it("tells two drafts apart by what's typed, never by when", () => {
    const a = { base: null, typed: { steps: [step("s1", "Install blinds")] }, touched: [], bar: null };
    expect(draftBody(a)).toBe(draftBody({ ...a }));
    expect(draftBody(a)).not.toBe(draftBody({ ...a, typed: { steps: [step("s1", "Install blinds and tag")] } }));
    expect(draftBody(a)).not.toBe(draftBody({ ...a, base: "2026-05-30T09:00:00Z" }));
  });

  it("says when the typing is from: the time today, the day too before that", () => {
    const now = new Date(2026, 5, 1, 16, 0);
    expect(draftBackNote(new Date(2026, 5, 1, 14, 14).toISOString(), now)).toBe("Your typing from 2:14 PM is back. It isn't saved yet.");
    expect(draftBackNote(new Date(2026, 4, 28, 9, 5).toISOString(), now)).toBe("Your typing from May 28, 9:05 AM is back. It isn't saved yet.");
    expect(draftBackNote("", now)).toBe("Your typing is back. It isn't saved yet.");
    expect(draftBackNote("not a time", now)).toBe("Your typing is back. It isn't saved yet.");
  });

  it("knows its own note, so a save can take it away", () => {
    const now = new Date(2026, 5, 1, 16, 0);
    expect(isDraftBackNote(draftBackNote(new Date(2026, 5, 1, 14, 14).toISOString(), now))).toBe(true);
    expect(isDraftBackNote(draftBackNote("", now))).toBe(true);
    expect(isDraftBackNote("Took out Checklist.")).toBe(false);
    expect(isDraftBackNote(null)).toBe(false);
  });

  it("keeps the way of a decision a step was being added to, and drops one that isn't whole", () => {
    const bar = { task: "Open the manway", crew: ["MECH"], hours: "2", mode: "step", why: "", ways: ["", ""], phase: "pre" };
    expect(readSoDraft({ at: "x", base: null, typed: null, touched: [], bar: { ...bar, path: { decision: "d1", option: "o2" } } })?.bar?.path).toEqual({ decision: "d1", option: "o2" });
    expect(readSoDraft({ at: "x", base: null, typed: null, touched: [], bar: { ...bar, path: { decision: "d1" } } })?.bar?.path).toBeNull();
    expect(readSoDraft({ at: "x", base: null, typed: null, touched: [], bar })?.bar?.path).toBeNull();
  });
});
