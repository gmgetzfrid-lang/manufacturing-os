// The feedback route: a rating and its "Teach it" words steer everyone's
// answers in a workspace, so who may change them and what one save may wipe
// both matter. The database is stubbed; all ids are made up.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const db = {
  user: { id: "u-1" } as { id: string } | null,
  question: { id: "q-1", user_id: "u-1", org_id: "o-1" } as { id: string; user_id: string; org_id: string | null } | null,
  member: { uid: "u-1" } as { uid: string } | null,
  updates: [] as Array<Record<string, unknown>>,
};

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    auth: { getUser: async () => ({ data: { user: db.user }, error: db.user ? null : new Error("no") }) },
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: table === "knowledge_questions" ? db.question : db.member, error: null }),
        update: (row: Record<string, unknown>) => { db.updates.push(row); return { eq: async () => ({ error: null }) }; },
      };
      return q;
    },
  },
}));

import { POST } from "@/app/api/knowledge/feedback/route";

const post = (body: unknown, auth = "Bearer t") =>
  POST(new NextRequest("http://localhost/api/knowledge/feedback", {
    method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body),
  }));

beforeEach(() => {
  db.user = { id: "u-1" };
  db.question = { id: "q-1", user_id: "u-1", org_id: "o-1" };
  db.member = { uid: "u-1" };
  db.updates = [];
});

describe("POST /api/knowledge/feedback", () => {
  it("refuses someone who did not ask the question", async () => {
    db.question = { id: "q-1", user_id: "someone-else", org_id: "o-1" };
    const res = await post({ questionId: "q-1", rating: -1, note: "Use the 2024 table." });
    expect(res.status).toBe(403);
    expect(db.updates).toEqual([]);
  });

  it("refuses the asker once they are no longer an active member", async () => {
    db.member = null;
    const res = await post({ questionId: "q-1", rating: -1, note: "Use the 2024 table." });
    expect(res.status).toBe(403);
    expect(db.updates).toEqual([]);
  });

  it("a note saves without touching the reasons, and reasons without touching the note", async () => {
    expect((await post({ questionId: "q-1", rating: -1, note: "  Use the 2024 table.  " })).status).toBe(200);
    expect(db.updates[0]).toMatchObject({ rating: -1, feedback_note: "Use the 2024 table." });
    expect("feedback_reasons" in db.updates[0]).toBe(false);

    expect((await post({ questionId: "q-1", rating: -1, reasons: ["wrong_doc", "NOT a reason!"] })).status).toBe(200);
    expect(db.updates[1]).toMatchObject({ rating: -1, feedback_reasons: ["wrong_doc"] });
    expect("feedback_note" in db.updates[1]).toBe(false);
  });

  it("a rating alone leaves what was taught in place", async () => {
    expect((await post({ questionId: "q-1", rating: 1 })).status).toBe(200);
    expect("feedback_note" in db.updates[0]).toBe(false);
    expect("feedback_reasons" in db.updates[0]).toBe(false);
  });

  it("an empty note clears it", async () => {
    expect((await post({ questionId: "q-1", rating: -1, note: "" })).status).toBe(200);
    expect(db.updates[0]).toMatchObject({ feedback_note: null });
  });

  it("needs a sign-in and a real rating", async () => {
    expect((await post({ questionId: "q-1", rating: 1 }, "")).status).toBe(401);
    expect((await post({ questionId: "q-1", rating: 5 })).status).toBe(400);
  });
});
