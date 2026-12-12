import { afterEach, describe, expect, it, vi } from "vitest";
import { keepRoom, keepRoomPart, roomLastTime } from "@/lib/roomLastTime";

describe("the room a section took last time", () => {
  afterEach(() => vi.unstubAllGlobals());
  const screen = (innerWidth: number, m = new Map<string, string>()) => {
    vi.stubGlobal("window", { innerWidth, localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } });
    return m;
  };

  it("comes back on the same screen width", () => {
    screen(375);
    keepRoom("today:o1:u1", { hero: 412.4, deck: 0 });
    expect(roomLastTime("today:o1:u1")).toEqual({ hero: 412, deck: 0 });
    expect(roomLastTime("today:o1:u2")).toBeNull();
  });

  it("is not used on another width (a turned phone, a resized window)", () => {
    const m = screen(375);
    keepRoom("k", { hero: 400 });
    screen(667, m);
    expect(roomLastTime("k")).toBeNull();
  });

  it("keeps one part without losing the others", () => {
    const m = screen(375);
    keepRoom("k", { hero: 400, deck: 120 });
    keepRoomPart("k", { site: 900 });
    expect(roomLastTime("k")).toEqual({ hero: 400, deck: 120, site: 900 });
    keepRoomPart("k", { hero: 380 });
    expect(roomLastTime("k")).toEqual({ hero: 380, deck: 120, site: 900 });
    // Another width starts over: the old sizes belong to the other layout.
    screen(1280, m);
    keepRoomPart("k", { site: 1100 });
    expect(roomLastTime("k")).toEqual({ site: 1100 });
  });

  it("drops anything that isn't a sane size, and never throws", () => {
    const m = screen(320);
    m.set("mfgos.room.k", JSON.stringify({ w: 320, h: { hero: "big", deck: -5, ok: 120, huge: 90000 } }));
    expect(roomLastTime("k")).toEqual({ ok: 120 });
    m.set("mfgos.room.k", "{not json");
    expect(roomLastTime("k")).toBeNull();
    expect(roomLastTime(null)).toBeNull();
    vi.stubGlobal("window", { innerWidth: 320, localStorage: { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } } });
    expect(roomLastTime("k")).toBeNull();
    expect(() => keepRoom("k", { hero: 1 })).not.toThrow();
  });
});
