import { describe, it, expect, vi, afterEach } from "vitest";
import { viewFromSaved, readView, NO_VIEW, VIEW_V } from "@/lib/siteView";
import { SITE_VIEW_KEY } from "@/lib/siteShowcase";

// The view Home's map was left on, read back from the browser. Whatever is
// saved there, the map gets a whole view: a bad or missing part falls back
// to how the map starts, and an older version opens pulled apart once.

const saved = (v: unknown) => viewFromSaved(JSON.stringify(v));

afterEach(() => { vi.unstubAllGlobals(); });

describe("the saved map view", () => {
  it("is how the map starts when nothing usable is saved", () => {
    for (const raw of [null, "", "not json {", "7", '"area"', "null", "{}"]) expect(viewFromSaved(raw)).toEqual(NO_VIEW);
  });

  it("keeps a whole view of this version as it was left", () => {
    const left = { focus: "document", aspects: { area: { docs: false } }, names: false, play: false, shape: "ball", apart: false, night: true, key: false, nest: "expanded" };
    expect(saved({ v: VIEW_V, ...left })).toEqual(left);
  });

  it("opens pulled apart once for a view saved before that became the start", () => {
    expect(saved({ apart: false }).apart).toBe(true);
    expect(saved({ v: VIEW_V - 1, apart: false }).apart).toBe(true);
    expect(saved({ v: VIEW_V, apart: false }).apart).toBe(false);
    expect(saved({ v: VIEW_V, apart: true }).apart).toBe(true);
  });

  it("reads the old exploded shape as the tower pulled apart", () => {
    expect(saved({ v: VIEW_V, shape: "exploded", apart: false })).toMatchObject({ shape: "tower", apart: true });
  });

  it("replaces each bad part with how the map starts, and keeps the rest", () => {
    expect(saved({ v: VIEW_V, focus: "nowhere", aspects: "all", names: "yes", play: 0, shape: "cube", apart: "yes", night: 1, key: null, nest: "open" }))
      .toEqual({ focus: "area", aspects: {}, names: true, play: true, shape: "tower", apart: false, night: false, key: true, nest: "collapsed" });
    expect(saved({ v: VIEW_V, focus: "nowhere", night: true, nest: "expanded" })).toMatchObject({ focus: "area", night: true, nest: "expanded" });
  });

  it("plays unless Pause was pressed", () => {
    expect(saved({ v: VIEW_V, play: false }).play).toBe(false);
    expect(saved({ v: VIEW_V, play: "still" }).play).toBe(true);
    expect(saved({ v: VIEW_V }).play).toBe(true);
  });

  it("reads this browser's saved view, and starts over when the browser keeps nothing", () => {
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === SITE_VIEW_KEY ? JSON.stringify({ v: VIEW_V, focus: "equipment", nest: "expanded" }) : null) });
    expect(readView()).toMatchObject({ focus: "equipment", nest: "expanded", apart: false });
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(readView()).toEqual(NO_VIEW);
  });
});
