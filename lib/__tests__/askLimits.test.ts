import { describe, it, expect } from "vitest";
import { steerText, QUESTION_MAX, STEER_NOTE_MAX } from "@/lib/askLimits";

describe("steerText", () => {
  it("a short question keeps every word", () => {
    expect(steerText("Which gasket for Class 600?", "  spiral wound only ")).toBe("Which gasket for Class 600?\n\nSteer: spiral wound only");
  });
  it("a long question is shortened, never the note", () => {
    const out = steerText("q".repeat(QUESTION_MAX + 300), "use the 2024 table");
    expect(out.length).toBe(QUESTION_MAX);
    expect(out.endsWith("\n\nSteer: use the 2024 table")).toBe(true);
    expect(out).toContain("…");
  });
  it("a question exactly at the limit still makes room for the note", () => {
    const out = steerText("q".repeat(QUESTION_MAX), "n");
    expect(out.length).toBeLessThanOrEqual(QUESTION_MAX);
    expect(out.endsWith("Steer: n")).toBe(true);
  });
  it("the note itself is capped", () => {
    const out = steerText("Why?", "n".repeat(STEER_NOTE_MAX + 50));
    expect(out).toBe(`Why?\n\nSteer: ${"n".repeat(STEER_NOTE_MAX)}`);
  });
});
