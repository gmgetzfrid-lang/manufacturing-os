import { describe, expect, it } from "vitest";
import { NO_SNAPS, SNAPS_JOIN, SNAPS_MAX, back, forward, snap, type Snaps } from "@/lib/editHistory";

const none: Snaps<string> = NO_SNAPS as unknown as Snaps<string>;

describe("editHistory", () => {
  it("undoes changes newest first, and redoes them in order", () => {
    // "" -> "a" -> "ab" -> "abc", each its own change.
    let h = snap(snap(snap(none, "", undefined, 0), "a", undefined, 10), "ab", undefined, 20);
    let now = "abc";
    const u1 = back(h, now)!; h = u1.h; now = u1.to;
    expect(now).toBe("ab");
    const u2 = back(h, now)!; h = u2.h; now = u2.to;
    expect(now).toBe("a");
    const r1 = forward(h, now, 30)!; h = r1.h; now = r1.to;
    expect(now).toBe("ab");
    const r2 = forward(h, now, 40)!; h = r2.h; now = r2.to;
    expect(now).toBe("abc");
    expect(forward(h, now, 50)).toBeNull();
  });
  it("typing in one box is one change: undo goes back to before the typing", () => {
    let h = snap(none, "Pull", "task:1", 0);
    h = snap(h, "Pull b", "task:1", 300);
    h = snap(h, "Pull bu", "task:1", 600);
    expect(h.past).toHaveLength(1);
    expect(back(h, "Pull bundle")!.to).toBe("Pull");
  });
  it("a pause, or another box, starts a new change", () => {
    let h = snap(none, "a", "task:1", 0);
    h = snap(h, "ab", "task:1", SNAPS_JOIN + 1);
    expect(h.past).toHaveLength(2);
    h = snap(h, "abc", "hours:1", SNAPS_JOIN + 2);
    expect(h.past).toHaveLength(3);
  });
  it("a change with no key never joins the one before", () => {
    const h = snap(snap(none, "a", undefined, 0), "b", undefined, 1);
    expect(h.past).toHaveLength(2);
  });
  it("a new change drops what could be redone", () => {
    const h0 = snap(snap(none, "", undefined, 0), "a", undefined, 10);
    const u = back(h0, "ab")!;
    expect(u.h.future).toEqual(["ab"]);
    expect(snap(u.h, u.to, undefined, 20).future).toEqual([]);
  });
  it("nothing to undo or redo says so", () => {
    expect(back(none, "x")).toBeNull();
    expect(forward(none, "x", 0)).toBeNull();
  });
  it("keeps the newest changes when there are too many", () => {
    let h = none;
    for (let i = 0; i < SNAPS_MAX + 20; i++) h = snap(h, String(i), undefined, i);
    expect(h.past).toHaveLength(SNAPS_MAX);
    expect(h.past[0].v).toBe("20");
  });
});
