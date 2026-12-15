// Today on a wide screen: the room beside Ask is used when there is
// something to put in it, a piece is drawn once in its place, and a phone's
// one column is left as it was.

import { describe, it, expect } from "vitest";
import { besideAsk, type Have } from "@/components/home/besideAsk";

const at = (o: Partial<Parameters<typeof besideAsk>[0]> = {}) =>
  besideAsk({ side: true, wide: true, cards: false, setup: false, projects: "some", docs: "some", settled: true, ...o });

describe("besideAsk", () => {
  it("nothing needs you: your projects come up; with none, the documents", () => {
    expect(at()).toEqual({ setup: null, projects: "under", jump: "below", heroFills: false });
    expect(at({ projects: "none" })).toEqual({ setup: null, projects: "under", jump: "under", heroFills: false });
  });

  it("nothing to bring up at all: the ring's card stands as tall as Ask", () => {
    expect(at({ projects: "none", docs: "none" })).toEqual({ setup: null, projects: "under", jump: "under", heroFills: true });
  });

  it("the card never grows before every read is in, so it never shrinks again", () => {
    for (const [projects, docs] of [["loading", "none"], ["none", "loading"], ["loading", "loading"], ["some", "none"], ["none", "some"]] as Array<[Have, Have]>) {
      expect(at({ projects, docs }).heroFills).toBe(false);
    }
    expect(at({ projects: "none", docs: "none", settled: false }).heroFills).toBe(false);
  });

  it("First up under the ring (a narrow column): the card is already about as tall as Ask, so nothing comes up", () => {
    expect(at({ tallRing: true })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
    expect(at({ tallRing: true, projects: "none" })).toMatchObject({ projects: "below", jump: "below" });
    // The card is not stood tall on purpose either: it only takes what is left over.
    expect(at({ tallRing: true, projects: "none", docs: "none" }).heroFills).toBe(false);
    // The setup steps take a row of their own, as they do with the cards:
    // under a card that tall they made the column far taller than Ask.
    expect(at({ tallRing: true, setup: true })).toEqual({ setup: "row", projects: "below", jump: "below", heroFills: false });
    expect(at({ tallRing: true, setup: true, settled: false }).setup).toBe("row");
    expect(at({ tallRing: true, setup: true, wide: false }).setup).toBe("side");
    // Until what needs you is read, nothing is placed.
    expect(at({ tallRing: true, settled: false })).toMatchObject({ projects: "wait", jump: "wait" });
    // One column: the old order, whatever the card is.
    expect(at({ tallRing: true, wide: false })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
  });

  it("the documents wait for your projects to be read: they are drawn once, in their place", () => {
    expect(at({ projects: "loading" })).toMatchObject({ projects: "under", jump: "wait" });
    expect(at({ projects: "loading", docs: "loading" }).jump).toBe("wait");
    // Read, and none: the documents take the room. Still loading themselves,
    // their place is known all the same.
    expect(at({ projects: "none", docs: "loading" })).toMatchObject({ jump: "under", heroFills: false });
  });

  it("nothing is placed until what needs you and the setup counts are read", () => {
    for (const cards of [true, false]) {
      for (const setup of [true, false]) {
        expect(at({ settled: false, cards, setup })).toMatchObject({ projects: "wait", jump: "wait", heroFills: false });
      }
    }
    // The setup steps (or their outline) still have a place meanwhile.
    expect(at({ settled: false, setup: true }).setup).toBe("under");
    expect(at({ settled: false, setup: true, cards: true }).setup).toBe("row");
  });

  it("a row of cards fills the room by itself", () => {
    expect(at({ cards: true })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
    expect(at({ cards: true, projects: "none", docs: "none" })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
    // Below the map their place doesn't hang on each other: neither waits.
    expect(at({ cards: true, projects: "loading", docs: "loading" })).toMatchObject({ projects: "below", jump: "below" });
  });

  it("setup steps and no cards: the steps come up, alone", () => {
    expect(at({ setup: true })).toEqual({ setup: "under", projects: "below", jump: "below", heroFills: false });
    expect(at({ setup: true, projects: "none", docs: "none" })).toEqual({ setup: "under", projects: "below", jump: "below", heroFills: false });
  });

  it("cards and setup steps: the steps take a row of their own, and nothing else comes up", () => {
    expect(at({ cards: true, setup: true })).toEqual({ setup: "row", projects: "below", jump: "below", heroFills: false });
    expect(at({ cards: true, setup: true, projects: "none", docs: "none" })).toEqual({ setup: "row", projects: "below", jump: "below", heroFills: false });
  });

  it("one column right now (a phone, a narrow window): nothing moves, the steps stay after Ask", () => {
    for (const cards of [true, false]) {
      for (const settled of [true, false]) {
        expect(at({ wide: false, cards, settled })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
        expect(at({ wide: false, cards, settled, setup: true })).toEqual({ setup: "side", projects: "below", jump: "below", heroFills: false });
      }
    }
    expect(at({ wide: false, projects: "none", docs: "none" }).heroFills).toBe(false);
    expect(at({ wide: false, projects: "loading" }).jump).toBe("below");
  });

  it("one column at every width (a viewer or a contractor): nothing moves", () => {
    for (const cards of [true, false]) {
      for (const wide of [true, false]) {
        expect(at({ side: false, wide, cards })).toEqual({ setup: null, projects: "below", jump: "below", heroFills: false });
      }
    }
    expect(at({ side: false, projects: "none", docs: "none" }).heroFills).toBe(false);
    expect(at({ side: false, settled: false })).toMatchObject({ projects: "below", jump: "below" });
  });
});
