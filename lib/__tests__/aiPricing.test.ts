// Tests for the AI spend estimation behind the monthly caps — the price
// table math has to be right because it locks people out of a paid feature.

import { describe, it, expect } from "vitest";
import {
  modelPricePerMTok, estimateCostUsd, addUsage, ZERO_USAGE,
  ALLOWED_PROVIDERS, buildAgreementText, contextWindowOf,
} from "../ai/pricing";

describe("modelPricePerMTok", () => {
  it("prices known model families", () => {
    expect(modelPricePerMTok("claude-opus-5")).toEqual([5, 25]);
    expect(modelPricePerMTok("claude-sonnet-5")).toEqual([2, 10]);
    expect(modelPricePerMTok("claude-sonnet-4-6")).toEqual([3, 15]);
    expect(modelPricePerMTok("claude-haiku-4-5")).toEqual([1, 5]);
    expect(modelPricePerMTok("gemini-2.5-flash")).toEqual([0.3, 2.5]);
  });

  it("longest prefix wins: gpt-4o-mini is not priced as gpt-4o", () => {
    expect(modelPricePerMTok("gpt-4o-mini")).toEqual([0.15, 0.6]);
    expect(modelPricePerMTok("gpt-4o")).toEqual([2.5, 10]);
  });

  it("dated snapshots price like their family", () => {
    expect(modelPricePerMTok("gpt-4o-2024-11-20")).toEqual([2.5, 10]);
    expect(modelPricePerMTok("claude-sonnet-5-20260203")).toEqual([2, 10]);
  });

  it("prices the 5.5 generation and Fable on their own rates", () => {
    expect(modelPricePerMTok("claude-opus-5-5")).toEqual([4, 20]);
    expect(modelPricePerMTok("claude-sonnet-5-5")).toEqual([2, 10]);
    expect(modelPricePerMTok("claude-haiku-5-5")).toEqual([0.1, 0.5]);
    expect(modelPricePerMTok("claude-fable-5-1")).toEqual([10, 50]);
  });

  it("unknown models fall back to frontier pricing (never undercharges the cap)", () => {
    expect(modelPricePerMTok("some-new-model")).toEqual([5, 25]);
    expect(modelPricePerMTok("")).toEqual([5, 25]);
  });
});

describe("estimateCostUsd", () => {
  it("computes input + output cost at the model's rates", () => {
    // 100k in @ $3/M + 10k out @ $15/M = 0.30 + 0.15 = $0.45
    expect(estimateCostUsd("claude-sonnet-4-6", { inputTokens: 100_000, outputTokens: 10_000 }))
      .toBeCloseTo(0.45, 6);
  });

  it("Haiku 5.5 prompts over 100K tokens bill at the long-prompt rate", () => {
    // 100k in @ $0.10/M + 10k out @ $0.50/M = 0.01 + 0.005
    expect(estimateCostUsd("claude-haiku-5-5", { inputTokens: 100_000, outputTokens: 10_000 }))
      .toBeCloseTo(0.015, 6);
    // 200k in @ $0.50/M + 10k out @ $2.50/M = 0.10 + 0.025
    expect(estimateCostUsd("claude-haiku-5-5", { inputTokens: 200_000, outputTokens: 10_000 }))
      .toBeCloseTo(0.125, 6);
  });

  it("keeps micro-dollar precision so tiny calls accumulate", () => {
    const c = estimateCostUsd("gpt-4o-mini", { inputTokens: 1000, outputTokens: 200 });
    expect(c).toBeGreaterThan(0);
    expect(c).toBeCloseTo(0.00027, 6);
  });

  it("clamps negative token counts to zero", () => {
    expect(estimateCostUsd("claude-opus-5", { inputTokens: -50, outputTokens: -50 })).toBe(0);
  });

  it("zero usage costs zero", () => {
    expect(estimateCostUsd("claude-opus-5", ZERO_USAGE)).toBe(0);
  });
});

describe("addUsage", () => {
  it("sums both directions without mutating inputs", () => {
    const a = { inputTokens: 100, outputTokens: 20 };
    const b = { inputTokens: 5, outputTokens: 7 };
    expect(addUsage(a, b)).toEqual({ inputTokens: 105, outputTokens: 27 });
    expect(a).toEqual({ inputTokens: 100, outputTokens: 20 });
  });
});

describe("ALLOWED_PROVIDERS", () => {
  it("is exactly the no-training pair - nothing else, any scope", () => {
    expect([...ALLOWED_PROVIDERS].sort()).toEqual(["anthropic", "openai"]);
  });
});

describe("buildAgreementText", () => {
  it("always carries the general don't-be-careless rules", () => {
    for (const p of [undefined, "anthropic", "openai", "gemini"]) {
      const text = buildAgreementText(p);
      expect(text).toMatch(/passwords/i);
      expect(text).toMatch(/credit card|financial/i);
      expect(text).toMatch(/NEVER enter/);
    }
  });

  it("adds the provider paragraph for Claude and OpenAI", () => {
    expect(buildAgreementText("anthropic")).toContain("Claude");
    expect(buildAgreementText("anthropic")).toMatch(/not a reason to get careless/);
    expect(buildAgreementText("openai")).toContain("OpenAI");
  });

  it("stays general for unknown/no provider", () => {
    expect(buildAgreementText(undefined)).not.toContain("Anthropic");
    expect(buildAgreementText("gemini")).not.toContain("Anthropic");
  });
});

// The context gauge's limit: how much one request to each model can hold.
describe("contextWindowOf", () => {
  it("the 1M Claude models", () => {
    for (const m of ["claude-opus-5-5", "claude-opus-4-6", "claude-sonnet-5-5", "claude-sonnet-4-6", "claude-haiku-5-5", "claude-fable-5-2"]) {
      expect(contextWindowOf(m)).toBe(1_000_000);
    }
  });
  it("older Claude models hold 200K", () => {
    expect(contextWindowOf("claude-haiku-4-5")).toBe(200_000);
    expect(contextWindowOf(" Claude-Sonnet-4-5 ")).toBe(200_000);
  });
  it("other providers, and a safe guess for an unknown id", () => {
    expect(contextWindowOf("gpt-4.1-mini")).toBe(1_000_000);
    expect(contextWindowOf("gpt-5")).toBe(400_000);
    expect(contextWindowOf("o3")).toBe(200_000);
    expect(contextWindowOf("gpt-4o")).toBe(128_000);
    expect(contextWindowOf("gemini-2.5-pro")).toBe(1_000_000);
    expect(contextWindowOf("some-new-model")).toBe(128_000);
  });
});
