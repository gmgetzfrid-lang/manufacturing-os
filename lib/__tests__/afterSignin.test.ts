import { afterEach, describe, expect, it, vi } from "vitest";
import { returnAfterSignin, safeAppPath, takeAfterSignin } from "@/lib/afterSignin";

describe("back to the page that asked, after signing in", () => {
  afterEach(() => vi.unstubAllGlobals());
  const store = () => {
    const m = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } });
    return m;
  };

  it("only ever a page of this app", () => {
    expect(safeAppPath("/r/abc.def")).toBe("/r/abc.def");
    expect(safeAppPath("//evil.example/x")).toBeNull();
    expect(safeAppPath("/\\evil.example")).toBeNull();
    expect(safeAppPath("https://evil.example")).toBeNull();
    expect(safeAppPath("javascript:alert(1)")).toBeNull();
    expect(safeAppPath("/r/x\nSet-Cookie")).toBeNull();
    expect(safeAppPath(42)).toBeNull();
  });

  it("used once, and forgotten after half an hour", () => {
    store();
    returnAfterSignin("/r/abc");
    expect(takeAfterSignin()).toBe("/r/abc");
    expect(takeAfterSignin()).toBeNull();
    returnAfterSignin("/r/abc");
    expect(takeAfterSignin(Date.now() + 31 * 60 * 1000)).toBeNull();
  });

  it("a stored outside address is never followed", () => {
    const m = store();
    m.set("mfgos:after-signin", JSON.stringify({ p: "//evil.example", at: Date.now() }));
    expect(takeAfterSignin()).toBeNull();
  });
});
