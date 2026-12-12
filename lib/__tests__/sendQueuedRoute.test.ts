// The email sender, run after run, against a stand-in queue: an email
// someone turned off and a repeat stay unsent, and a settings read that
// fails holds people's emails instead of sending them.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  // A read of this table fails with this.
  fail: {} as Record<string, { code?: string; message: string }>,
}));

// A small stand-in for the database client: the calls the route makes.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    from: (name: string) => {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      let patch: Record<string, unknown> | null = null;
      const run = () => {
        if (!patch && db.fail[name]) return { data: null, error: db.fail[name] };
        const hit = (db.tables[name] ?? []).filter((r) => filters.every((f) => f(r)));
        if (patch) for (const r of hit) Object.assign(r, patch);
        // Copies, as a database answers: a later update doesn't change what was read.
        return { data: hit.map((r) => ({ ...r })), error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, limit: () => q,
        update: (p: Record<string, unknown>) => { patch = p; return q; },
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q; },
        lt: (k: string, v: number | string) => { filters.push((r) => (typeof v === "number" ? Number(r[k] ?? 0) < v : String(r[k] ?? "") < v)); return q; },
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
      };
      return q;
    },
  }),
}));

const posted: string[] = [];
const mail = (id: string, x: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, org_id: "o1", to_user_id: "u-alex", to_email: "alex@example.test", subject: "Received: Seal rings, E-101 bundle",
  body_text: "It came in today.", body_html: null, event_type: "material_delivered", resource_id: "m1",
  status: "queued", attempt_count: 0, created_at: "2026-12-10T15:00:00Z", last_attempted_at: null, ...x,
});
const statuses = () => Object.fromEntries(db.tables.email_notifications.map((r) => [String(r.id), r.status] as const));

/** One run of the sender, as the nightly job calls it. */
async function run(): Promise<Record<string, unknown>> {
  vi.resetModules(); // the route reads its secrets when it loads
  const { POST } = await import("@/app/api/notifications/send-queued/route");
  const res = await POST(new Request("http://test/api/notifications/send-queued", { method: "POST", headers: { authorization: "Bearer shh" } }));
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  process.env.CRON_SECRET = "shh";
  process.env.RESEND_API_KEY = "test-key";
  db.fail = {};
  db.tables = {
    email_notifications: [],
    org_members: [
      { org_id: "o1", uid: "u-alex", email: "alex@example.test", status: "active" },
      { org_id: "o1", uid: "u-sam", email: "sam@example.test", status: "active" },
    ],
    // Sam turned email off.
    notification_preferences: [{ user_id: "u-sam", email_enabled: false }],
    transmittals: [{ id: "tr1", org_id: "o1", recipient_email: "vendor@example.test", status: "issued" }],
  };
  posted.length = 0;
  // The mail service: says yes, and remembers who each email was for.
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: unknown }) => {
    posted.push(String((JSON.parse(String(init?.body ?? "{}")) as { to?: string }).to));
    return new Response("{}", { status: 200 });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.RESEND_API_KEY; });

describe("the email sender, run after run", () => {
  it("an email someone turned off, and the same email again within a minute, stay unsent on the next run", async () => {
    db.tables.email_notifications = [
      mail("e1"),
      mail("e2", { created_at: "2026-12-10T15:00:20Z" }), // the same email again, 20 seconds later
      mail("e3", { to_user_id: "u-sam", to_email: "sam@example.test" }),
    ];
    expect(await run()).toMatchObject({ processed: 3, sent: 1, failed: 0, suppressed: 2 });
    // The next run finds nothing to do: what was skipped doesn't come back.
    expect(await run()).toMatchObject({ processed: 0 });
    expect(statuses()).toEqual({ e1: "sent", e2: "suppressed", e3: "suppressed" });
    expect(posted).toEqual(["alex@example.test"]);
  });

  it("when people's email settings can't be read, their emails wait and the answer says so; a transmittal still goes", async () => {
    db.tables.email_notifications = [
      mail("e1"),
      mail("t1", { to_email: "vendor@example.test", subject: "Transmittal T-001", event_type: "transmittal_issued", resource_id: "tr1" }),
    ];
    db.fail.notification_preferences = { message: "connection reset" };
    const first = await run();
    expect(first).toMatchObject({ processed: 2, sent: 1, waiting: 1 });
    expect(String(first.error)).toMatch(/email settings/);
    expect(posted).toEqual(["vendor@example.test"]);
    expect(db.tables.email_notifications[0]).toMatchObject({ id: "e1", status: "queued", attempt_count: 0 });
    // The settings read works again: the held email goes on the next run.
    db.fail = {};
    expect(await run()).toMatchObject({ processed: 1, sent: 1 });
    expect(posted).toEqual(["vendor@example.test", "alex@example.test"]);
  });

  it("a database with no settings table sends as before: nobody has turned anything off", async () => {
    db.tables.email_notifications = [mail("e1")];
    db.fail.notification_preferences = { code: "PGRST205", message: "Could not find the table 'public.notification_preferences' in the schema cache" };
    const out = await run();
    expect(out).toMatchObject({ processed: 1, sent: 1 });
    expect(out.error).toBeUndefined();
    expect(posted).toEqual(["alex@example.test"]);
  });
});
