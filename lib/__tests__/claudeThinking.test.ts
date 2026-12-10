// The "answer only" request shape per Claude model: each model accepts a
// different way of keeping hidden reasoning out of the answer budget, and
// the wrong one is a 400 on every call.

import { describe, it, expect } from "vitest";
import { claudeThinking } from "@/lib/ai/providerCall";

describe("claudeThinking", () => {
  it("Opus 5.5 can't turn thinking off: low effort, room added for it", () => {
    expect(claudeThinking("claude-opus-5-5", 2000)).toEqual({ max_tokens: 10000, output_config: { effort: "low" } });
    expect(claudeThinking("claude-fable-5-1", 1000)).toEqual({ max_tokens: 9000, output_config: { effort: "low" } });
  });
  it("Sonnet 5.5 turns it off with between_tools", () => {
    expect(claudeThinking("claude-sonnet-5-5", 2000)).toEqual({ max_tokens: 2000, thinking: { type: "between_tools" } });
  });
  it("earlier models keep thinking disabled", () => {
    for (const m of ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5", "claude-haiku-5-5"]) {
      expect(claudeThinking(m, 500)).toEqual({ max_tokens: 500, thinking: { type: "disabled" } });
    }
  });
  it("a final answer asks for more thinking, with room for it on top", () => {
    expect(claudeThinking("claude-opus-5-5", 2000, "high")).toEqual({ max_tokens: 26000, output_config: { effort: "high" } });
    expect(claudeThinking("claude-opus-5-5", 2000, "medium")).toEqual({ max_tokens: 16000, output_config: { effort: "medium" } });
    expect(claudeThinking("claude-sonnet-5-5", 2000, "medium"))
      .toEqual({ max_tokens: 16000, thinking: { type: "adaptive" }, output_config: { effort: "medium" } });
    expect(claudeThinking("claude-sonnet-5-5", 2000, "low")).toEqual({ max_tokens: 2000, thinking: { type: "between_tools" } });
  });
  it("models that can't be asked for effort ignore it", () => {
    expect(claudeThinking("claude-haiku-4-5", 500, "high")).toEqual({ max_tokens: 500, thinking: { type: "disabled" } });
  });
});
