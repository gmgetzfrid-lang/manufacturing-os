import { describe, it, expect } from "vitest";
import { acceptPending, backToBlank, putCopyBack, undoAccept, type PendingReturn, type WoPackage } from "@/lib/woPackagesCore";

const scan = (id: string, itemId: string, path: string): PendingReturn => ({
  id, itemId, title: "Flange log", path, pages: 2, bytes: 1000, at: "2026-12-04T21:02:00Z", from: { name: "Grant", company: "Ancon", via: "qr" },
});
const pkg = (over: Partial<WoPackage> = {}): WoPackage => ({
  key: "300939", wos: ["300939"], equipment: "E-101", description: "", status: "issued",
  items: [{ id: "it_f10", kind: "form", title: "Flange log", formId: "f1" }, { id: "it_d1", kind: "drawing", title: "P&ID" }],
  ...over,
} as WoPackage);

describe("a scan sent back: accept, undo, and earlier copies", () => {
  it("accepting records which scan it was, and Undo puts the blank back and the scan back in review", () => {
    const x = scan("pr_1", "it_f10", "a/one.pdf");
    const before = pkg({ pending: [x] });
    const after = acceptPending(before, "pr_1", "owner@x");
    const form = after.items.find((i) => i.id === "it_f10")!;
    expect(form.signed?.pendingId).toBe("pr_1");
    expect(after.pending).toEqual([]);
    const undone = undoAccept(after, x);
    expect(undone.items.find((i) => i.id === "it_f10")!.signed).toBeUndefined();
    expect(undone.pending?.map((r) => r.id)).toEqual(["pr_1"]);
  });

  it("Undo on a second copy puts the first signed copy back, not the blank", () => {
    const first = scan("pr_1", "it_f10", "a/one.pdf");
    const second = scan("pr_2", "it_f10", "a/two.pdf");
    let p = acceptPending(pkg({ pending: [first, second] }), "pr_1", "me");
    p = acceptPending(p, "pr_2", "me");
    const f = p.items.find((i) => i.id === "it_f10")!;
    expect(f.signed?.path).toBe("a/two.pdf");
    expect(f.history?.map((h) => h.path)).toEqual(["a/one.pdf"]);
    const undone = undoAccept(p, second).items.find((i) => i.id === "it_f10")!;
    expect(undone.signed?.path).toBe("a/one.pdf");
    expect(undone.history).toBeUndefined();
  });

  it("Undo on new pages takes them out again", () => {
    const x = scan("pr_3", "add", "a/extra.pdf");
    const p = acceptPending(pkg({ pending: [x] }), "pr_3", "me");
    expect(p.items).toHaveLength(3);
    const undone = undoAccept(p, x);
    expect(undone.items).toHaveLength(2);
    expect(undone.pending?.map((r) => r.id)).toEqual(["pr_3"]);
  });

  it("back to the blank keeps the signed copy, and it can be put back", () => {
    const p = acceptPending(pkg({ pending: [scan("pr_1", "it_f10", "a/one.pdf")] }), "pr_1", "me");
    const blank = backToBlank(p, "it_f10");
    const f = blank.items.find((i) => i.id === "it_f10")!;
    expect(f.signed).toBeUndefined();
    expect(f.history?.map((h) => h.path)).toEqual(["a/one.pdf"]);
    const back = putCopyBack(blank, "it_f10", "a/one.pdf").items.find((i) => i.id === "it_f10")!;
    expect(back.signed?.path).toBe("a/one.pdf");
    expect(back.history).toEqual([]);
  });

  it("an earlier copy swaps with the one in the package; nothing is lost", () => {
    let p = acceptPending(pkg({ pending: [scan("pr_1", "it_f10", "a/one.pdf"), scan("pr_2", "it_f10", "a/two.pdf")] }), "pr_1", "me");
    p = acceptPending(p, "pr_2", "me");
    const swapped = putCopyBack(p, "it_f10", "a/one.pdf").items.find((i) => i.id === "it_f10")!;
    expect(swapped.signed?.path).toBe("a/one.pdf");
    expect(swapped.history?.map((h) => h.path)).toEqual(["a/two.pdf"]);
  });
});

describe("a scan's notice is something waiting on you", () => {
  it("counts as needing you, says what to do, and files under Projects", async () => {
    const { needsRow, needsYouNow } = await import("@/components/cockpit/needsYou");
    const { DECISION_KINDS } = await import("@/lib/inAppNotifications");
    const { sectionForKind } = await import("@/hooks/useTicketNotifications");
    expect(DECISION_KINDS.has("package_return")).toBe(true);
    expect(sectionForKind("package_return")).toBe("projects");
    const row = needsRow({ key: "notif:n1", source: "notification", actionRequired: true, kind: "package_return", section: "projects",
      title: "To review: Flange log, WO 301479", subtitle: "Grant, Ancon sent a signed copy.", link: "/projects/p1?tab=plan&package=301479&review=pr_1", when: "2026-12-04T21:02:05Z", projectId: "p1" });
    expect(row.name).toBe("Flange log, WO 301479");
    expect(row.todo).toBe("Check the scan: accept or reject");
    expect(needsYouNow(row)).toBe(true);
    // No notice id: opening it or "Mark read" never hides it; it clears once the scan is reviewed.
    expect(row.notificationId).toBeUndefined();
  });

  it("files under Projects and packages in the Inbox's kinds, not documents", async () => {
    const { groupOf } = await import("@/components/cockpit/AttentionFeed");
    expect(groupOf("package_return")).toBe("projects");
    expect(groupOf("package_return_abuse")).toBe("projects");
    expect(groupOf("project_status")).toBe("projects");
    expect(groupOf("ack_requested")).toBe("documents");
    expect(groupOf("project_comment")).toBe("mentions");
  });
});
