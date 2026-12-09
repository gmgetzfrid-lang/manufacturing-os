// A reminder sent again (a periodic review still due) refreshes the
// person's unread one instead of adding another. Owner, Dec 9: one
// procedure listed 14 times on Home, one weekly notice each.

import { describe, it, expect, vi, beforeEach } from "vitest";

const log: Array<{ op: string; table: string; row?: Record<string, unknown> }> = [];
let unread: Array<{ id: string }> = [];

vi.mock("@/lib/supabase", () => {
  const builder = (table: string) => {
    const done = (v: unknown) => Promise.resolve(v);
    const q: Record<string, unknown> = {};
    const self = () => q;
    Object.assign(q, {
      select: self, eq: self, is: self, order: self, limit: self, in: self,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done({ data: unread, error: null }).then(res, rej),
      update: (row: Record<string, unknown>) => { log.push({ op: "update", table, row }); return { eq: () => done({ error: null }) }; },
      insert: (row: Record<string, unknown>) => { log.push({ op: "insert", table, row }); return done({ error: null }); },
    });
    return q;
  };
  return { supabase: { from: (t: string) => builder(t) } };
});

const input = {
  orgId: "o1", userId: "u1", kind: "review_due" as const,
  title: "Review overdue: ERP", body: "This document's review was due 2026-08-06.",
  link: "/documents/pro?doc=erp&ask=review", resourceType: "document", resourceId: "erp",
};

describe("remind", () => {
  beforeEach(() => { log.length = 0; unread = []; });

  it("adds a notice when the person has none unread for it", async () => {
    const { remind } = await import("@/lib/inAppNotifications");
    await remind(input);
    expect(log.map((l) => l.op)).toEqual(["insert"]);
  });

  it("refreshes the unread one instead of adding a second", async () => {
    unread = [{ id: "n-old" }];
    const { remind } = await import("@/lib/inAppNotifications");
    await remind(input);
    expect(log.map((l) => l.op)).toEqual(["update"]);
    expect(log[0].row).toMatchObject({ title: input.title, body: input.body, link: input.link });
    expect(typeof log[0].row?.created_at).toBe("string");
  });
});
