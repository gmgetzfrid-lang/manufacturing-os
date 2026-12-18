import { describe, expect, it } from "vitest";
import { HISTORY_MAX, NO_HISTORY, applyItems, didEdit, didRedo, didStep, didUndo, droppedHeld, droppedTaken, heldItems, itemsPatch, keepTaken, listEdit, noRedo, patchEmpty, swapHeld, takenHere } from "@/lib/packageUndo";
import type { PkgItem } from "@/lib/woPackagesCore";

const form = (id: string, title: string): PkgItem => ({ id, kind: "form", title, formId: `f-${id}` });
const dwg = (id: string, title: string): PkgItem => ({ id, kind: "drawing", title, documentId: `d-${id}` });
const photo = (id: string, title: string, cover = false): PkgItem => ({ id, kind: "photo", title, path: `orgs/org-1/packages/p/${id}.jpg`, ...(cover ? { cover: true } : {}) });
const ids = (items: PkgItem[]) => items.map((i) => i.id).join(",");

const LIST = [form("a", "Checklist"), form("b", "Test sheet"), dwg("c", "100-PID-0012"), photo("d", "E-22 nameplate")];

describe("itemsPatch", () => {
  it("is empty when nothing in the list changed", () => {
    expect(patchEmpty(itemsPatch(LIST, LIST.map((i) => ({ ...i }))))).toBe(true);
    expect(listEdit("Nothing", LIST, LIST)).toBeNull();
  });
  it("ignores what isn't the list's business (a signed copy, a page count)", () => {
    const after = LIST.map((i) => (i.id === "a" ? { ...i, pages: 3, signed: { path: "x.pdf", pages: 1, at: "2026-01-01T00:00:00Z", by: "A. Planner", via: "app" as const } } : i));
    expect(patchEmpty(itemsPatch(LIST, after))).toBe(true);
  });
});

describe("undo and redo of each kind of change", () => {
  const round = (after: PkgItem[]) => {
    const e = listEdit("Change", LIST, after)!;
    expect(e).not.toBeNull();
    const back = applyItems(after, e.undo);
    expect(back).toEqual(LIST);
    expect(applyItems(back, e.redo)).toEqual(after);
  };
  it("taking one out: it goes back where it was", () => round(LIST.filter((i) => i.id !== "b")));
  it("taking the first and the last out", () => round(LIST.filter((i) => i.id !== "a" && i.id !== "d")));
  it("adding at the end", () => round([...LIST, form("e", "Punch list"), dwg("f", "D-1004")]));
  it("moving one up", () => round([LIST[1], LIST[0], LIST[2], LIST[3]]));
  it("moving the last to the top", () => round([LIST[3], LIST[0], LIST[1], LIST[2]]));
  it("renaming", () => round(LIST.map((i) => (i.id === "c" ? { ...i, title: "100-PID-0012 sheet 2" } : i))));
  it("a photo onto the cover and off again", () => round(LIST.map((i) => (i.id === "d" ? { ...i, cover: true } : i))));
  it("several at once: one out, one in, one renamed, two swapped", () => round([LIST[2], { ...LIST[0], title: "Checklist (rev B)" }, LIST[3], form("e", "Punch list")]));
});

describe("applyItems on a list that moved on since", () => {
  it("undoing a take-out leaves alone what someone else added meanwhile", () => {
    const after = LIST.filter((i) => i.id !== "b");
    const e = listEdit("Test sheet taken out", LIST, after)!;
    const theirs = [...after, form("z", "Added by B. Other")];
    expect(ids(applyItems(theirs, e.undo))).toBe("a,b,c,d,z");
  });
  it("undoing an add does nothing more when the item is already gone", () => {
    const after = [...LIST, form("e", "Punch list")];
    const e = listEdit("Punch list added", LIST, after)!;
    expect(ids(applyItems(LIST, e.undo))).toBe("a,b,c,d");
  });
  it("redoing an add never puts the same item in twice", () => {
    const after = [...LIST, form("e", "Punch list")];
    const e = listEdit("Punch list added", LIST, after)!;
    expect(ids(applyItems(after, e.redo))).toBe("a,b,c,d,e");
  });
  it("undoing a move keeps an item it doesn't know in its place", () => {
    const after = [LIST[1], LIST[0], LIST[2], LIST[3]];
    const e = listEdit("Test sheet moved up", LIST, after)!;
    const theirs = [form("z", "Added by B. Other"), ...after];
    expect(ids(applyItems(theirs, e.undo))).toBe("z,a,b,c,d");
  });
  it("undoing a rename keeps a signed copy that came in since", () => {
    const after = LIST.map((i) => (i.id === "a" ? { ...i, title: "Checklist 2" } : i));
    const e = listEdit("Renamed", LIST, after)!;
    const signed = { path: "s.pdf", pages: 1, at: "2026-01-02T00:00:00Z", by: "A. Planner", via: "scan" as const };
    const theirs = after.map((i) => (i.id === "a" ? { ...i, signed } : i));
    const back = applyItems(theirs, e.undo);
    expect(back[0].title).toBe("Checklist");
    expect(back[0].signed).toEqual(signed);
  });
  it("an item put back past the end goes last", () => {
    const e = listEdit("Photo taken out", LIST, LIST.slice(0, 3))!;
    expect(ids(applyItems([LIST[0]], e.undo))).toBe("a,d");
  });
});

describe("the history", () => {
  const e1 = listEdit("Test sheet taken out", LIST, LIST.filter((i) => i.id !== "b"))!;
  const e2 = listEdit("Photo taken out", LIST.filter((i) => i.id !== "b"), LIST.filter((i) => i.id !== "b" && i.id !== "d"))!;
  it("undoes newest first and redoes in the order undone", () => {
    let h = didEdit(didEdit(NO_HISTORY, e1), e2);
    expect(h.past.map((e) => e.label)).toEqual(["Test sheet taken out", "Photo taken out"]);
    h = didUndo(h);
    expect(h.past.map((e) => e.label)).toEqual(["Test sheet taken out"]);
    expect(h.future.map((e) => e.label)).toEqual(["Photo taken out"]);
    h = didRedo(h);
    expect(h.past).toHaveLength(2);
    expect(h.future).toHaveLength(0);
  });
  it("a new change drops what could be redone", () => {
    const h = didEdit(didUndo(didEdit(didEdit(NO_HISTORY, e1), e2)), e1);
    expect(h.future).toHaveLength(0);
  });
  it("undo and redo with nothing to do change nothing", () => {
    expect(didUndo(NO_HISTORY)).toBe(NO_HISTORY);
    expect(didRedo(NO_HISTORY)).toBe(NO_HISTORY);
  });
  it("names every item an edit could still put back (their files are kept until the window closes)", () => {
    const h = didEdit(didEdit(NO_HISTORY, e1), e2);
    expect(heldItems(h).map((i) => i.id).sort()).toEqual(["b", "d"]);
    // Undone: still held, for Redo's sake and Undo's alike.
    expect(heldItems(didUndo(h)).map((i) => i.id).sort()).toEqual(["b", "d"]);
  });
  it("moves only the edit that was really stepped (a second Ctrl+Z before the first saved moves nothing)", () => {
    const h = didEdit(didEdit(NO_HISTORY, e1), e2);
    const once = didStep(h, "undo", e2);
    expect(once.past).toEqual([e1]);
    expect(once.future).toEqual([e2]);
    // The same edit stepped again: it is no longer on top, so nothing moves.
    expect(didStep(once, "undo", e2)).toBe(once);
    expect(didStep(once, "redo", e1)).toBe(once);
    expect(didStep(once, "redo", e2).past).toEqual([e1, e2]);
  });
});

describe("a signed copy that came in between an undo and its redo", () => {
  const signed = { path: "orgs/org-1/packages/p/s1.pdf", pages: 1, at: "2026-01-02T00:00:00Z", by: "A. Planner", via: "scan" as const };
  it("goes back in with its page: the page taken out is kept as it stood", () => {
    // "Added the test sheet", then its signed copy comes in from the field.
    const before = LIST.filter((i) => i.id !== "b");
    const e = listEdit("Added Test sheet", before, LIST)!;
    const live = LIST.map((i) => (i.id === "b" ? { ...i, signed } : i));
    // Undo takes the live page out; Redo must put that one back, not the copy from when it was added.
    const after = applyItems(live, e.undo);
    const kept = keepTaken(e, "undo", live);
    const back = applyItems(after, kept.redo);
    expect(back.find((i) => i.id === "b")?.signed).toEqual(signed);
    expect(ids(back)).toBe("a,b,c,d");
    // (The edit as first made would have put back the page without it.)
    expect(applyItems(after, e.redo).find((i) => i.id === "b")?.signed).toBeUndefined();
  });
  it("works the other way too: redo of a take-out, then undo", () => {
    const e = listEdit("Took out Test sheet", LIST, LIST.filter((i) => i.id !== "b"))!;
    const live = LIST.map((i) => (i.id === "b" ? { ...i, signed } : i));
    const kept = keepTaken(e, "redo", live);
    expect(applyItems(applyItems(live, e.redo), kept.undo).find((i) => i.id === "b")?.signed).toEqual(signed);
  });
  it("leaves an edit alone when its step took nothing out", () => {
    const e = listEdit("Took out Test sheet", LIST, LIST.filter((i) => i.id !== "b"))!;
    expect(keepTaken(e, "undo", LIST)).toBe(e);
  });
});

describe("a file that became a controlled drawing", () => {
  it("is put back as the drawing from then on, never as the file that is gone", () => {
    const file: PkgItem = { id: "f", kind: "file", title: "Sketch", path: "orgs/org-1/packages/p/f.pdf", mime: "application/pdf", pages: 2 };
    const withFile = [...LIST, file];
    const h = didEdit(NO_HISTORY, listEdit("Took out Sketch", withFile, LIST)!);
    const drawing: PkgItem = { id: "f", kind: "drawing", title: "D-1004", documentId: "d-f", pages: 2 };
    const swapped = swapHeld(h, [drawing]);
    expect(heldItems(swapped)).toEqual([drawing]);
    expect(applyItems(LIST, swapped.past[0].undo).find((i) => i.id === "f")).toEqual(drawing);
    // Nothing of its own in the history: the same history comes back.
    expect(swapHeld(h, [dwg("zz", "D-3001")]).past[0]).toBe(h.past[0]);
  });
});

describe("names and cover marks: only what the change moved", () => {
  it("a cover mark taken back leaves a name given since alone", () => {
    const onCover = LIST.map((i) => (i.id === "d" ? { ...i, cover: true } : i));
    const e = listEdit("Put on the cover", LIST, onCover)!;
    expect(e.redo.set).toEqual([{ id: "d", cover: true }]);
    expect(e.undo.set).toEqual([{ id: "d", cover: false }]);
    // Someone renamed it meanwhile: Undo takes the cover mark back and keeps the new name.
    const live = onCover.map((i) => (i.id === "d" ? { ...i, title: "E-22 nameplate, north side" } : i));
    const back = applyItems(live, e.undo).find((i) => i.id === "d")!;
    expect(back.title).toBe("E-22 nameplate, north side");
    expect(back.cover).toBeUndefined();
  });
  it("a rename taken back leaves a cover mark set since alone", () => {
    const renamed = LIST.map((i) => (i.id === "d" ? { ...i, title: "Nameplate" } : i));
    const e = listEdit("Renamed", LIST, renamed)!;
    expect(e.undo.set).toEqual([{ id: "d", title: "E-22 nameplate" }]);
    const live = renamed.map((i) => (i.id === "d" ? { ...i, cover: true } : i));
    expect(applyItems(live, e.undo).find((i) => i.id === "d")).toMatchObject({ title: "E-22 nameplate", cover: true });
  });
});

describe("what falls out of the history", () => {
  const file: PkgItem = { id: "w", kind: "file", title: "Sketch", path: "orgs/org-1/packages/p/w.pdf", mime: "application/pdf", pages: 1 };
  const takeOutB = () => listEdit("Took out Test sheet", LIST, LIST.filter((i) => i.id !== "b"))!;
  it("a new change ends Redo: the page Redo held is dropped", () => {
    const undone = didUndo(didEdit(NO_HISTORY, listEdit("Added Sketch", LIST, [...LIST, file])!));
    expect(heldItems(undone).map((i) => i.id)).toEqual(["w"]);
    const next = didEdit(undone, takeOutB());
    expect(droppedHeld(undone, next).map((i) => i.id)).toEqual(["w"]);
    // The page the new change took out is held now, not dropped.
    expect(heldItems(next).map((i) => i.id)).toEqual(["b"]);
  });
  it("nothing is dropped while an edit still holds the page", () => {
    const h = didEdit(NO_HISTORY, listEdit("Took out Sketch", [...LIST, file], LIST)!);
    expect(droppedHeld(h, didEdit(h, takeOutB()))).toEqual([]);
  });
  it("an edit pushed past the limit drops what only it held", () => {
    const first = didEdit(NO_HISTORY, listEdit("Took out Sketch", [...LIST, file], LIST)!);
    let h = first;
    for (let k = 0; k < HISTORY_MAX; k++) h = didEdit(h, listEdit(`Renamed ${k}`, LIST, LIST.map((i) => (i.id === "a" ? { ...i, title: `Checklist ${k}` } : i)))!);
    expect(h.past).toHaveLength(HISTORY_MAX);
    expect(droppedHeld(first, h).map((i) => i.id)).toEqual(["w"]);
  });
  it("noRedo empties Redo and keeps Undo; with nothing to redo it is the same history", () => {
    const added = didEdit(NO_HISTORY, listEdit("Added Sketch", LIST, [...LIST, file])!);
    expect(noRedo(added)).toBe(added);
    const undone = didUndo(added);
    expect(noRedo(undone)).toEqual({ past: [], future: [] });
    expect(droppedHeld(undone, noRedo(undone)).map((i) => i.id)).toEqual(["w"]);
  });
});

describe("a move someone else made meanwhile", () => {
  it("undoing my move puts back only the page I moved", () => {
    // I moved the test sheet to the top.
    const mine = [LIST[1], LIST[0], LIST[2], LIST[3]];
    const e = listEdit("Test sheet moved up", LIST, mine)!;
    expect(e.undo.moves).toHaveLength(1);
    // Someone else then moved the photo to the top.
    const theirs = [LIST[3], LIST[1], LIST[0], LIST[2]];
    // Undo puts the test sheet back after the checklist; their move stays.
    expect(ids(applyItems(theirs, e.undo))).toBe("d,a,b,c");
  });
  it("a move whose neighbours are gone leaves the page where it is", () => {
    const mine = [LIST[1], LIST[0], LIST[2], LIST[3]];
    const e = listEdit("Test sheet moved up", LIST, mine)!;
    // The checklist (its neighbour) was taken out by someone else.
    const theirs = [LIST[1], LIST[2], LIST[3]];
    expect(ids(applyItems(theirs, e.undo))).toBe("b,c,d");
  });
  it("moving the last to the top and back", () => {
    const mine = [LIST[3], LIST[0], LIST[1], LIST[2]];
    const e = listEdit("Photo moved to the top", LIST, mine)!;
    expect(e.redo.moves).toEqual([{ id: "d", after: null, before: "a" }]);
    expect(ids(applyItems(mine, e.undo))).toBe("a,b,c,d");
  });
});

describe("whose pages a window may delete", () => {
  const file: PkgItem = { id: "w", kind: "file", title: "Sketch", path: "orgs/org-1/packages/p/w.pdf", mime: "application/pdf", pages: 1 };
  it("a page this window took out is its own", () => {
    const h = didEdit(NO_HISTORY, listEdit("Took out Sketch", [...LIST, file], LIST)!);
    expect(takenHere(h).map((i) => i.id)).toEqual(["w"]);
  });
  it("a page this window added is not, even when someone else took it out", () => {
    const h = didEdit(NO_HISTORY, listEdit("Added Sketch", LIST, [...LIST, file])!);
    expect(heldItems(h).map((i) => i.id)).toEqual(["w"]);
    expect(takenHere(h)).toEqual([]);
  });
  it("a page this window's Undo took out is its own", () => {
    const h = didUndo(didEdit(NO_HISTORY, listEdit("Added Sketch", LIST, [...LIST, file])!));
    expect(takenHere(h).map((i) => i.id)).toEqual(["w"]);
    expect(droppedTaken(h, noRedo(h)).map((i) => i.id)).toEqual(["w"]);
  });
});
