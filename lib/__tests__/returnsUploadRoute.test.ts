// The send route, end to end against a stand-in database: what a crew sees,
// and what a robot, a guesser and a flood get.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { WoPackage } from "@/lib/woPackagesCore";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const r2Puts: Array<{ Key: string; Body: Uint8Array; ContentType: string }> = [];
// What the route leaves for after its answer (next/server's after()): kept
// here and run by send(), since a test has no request for it to wait on.
const afters: Array<() => unknown> = [];

// A small stand-in for the database client: the calls the route makes.
function table(name: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let op: "select" | "insert" | "update" | "delete" = "select";
  let payload: unknown = null;
  const rows = () => (db[name] ??= []);
  const run = (single = false) => {
    if (name === "package_return_events") return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.package_return_events' in the schema cache" } };
    if (op === "insert") { const list = Array.isArray(payload) ? payload : [payload]; rows().push(...(list as Row[])); return { data: list, error: null }; }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") { for (const r of hit) Object.assign(r, payload as Row); return { data: hit, error: null }; }
    if (op === "delete") { db[name] = rows().filter((r) => !hit.includes(r)); return { data: hit, error: null }; }
    return { data: single ? (hit[0] ?? null) : hit, error: null };
  };
  const api: Record<string, unknown> = {
    select: () => api, limit: () => api, order: () => api,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return api; },
    in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return api; },
    gte: (k: string, v: string) => { filters.push((r) => String(r[k]) >= v); return api; },
    lt: (k: string, v: string) => { filters.push((r) => String(r[k]) < v); return api; },
    insert: (p: unknown) => { op = "insert"; payload = p; return api; },
    update: (p: unknown) => { op = "update"; payload = p; return api; },
    delete: () => { op = "delete"; return api; },
    maybeSingle: () => Promise.resolve(run(true)),
    single: () => Promise.resolve(run(true)),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return api;
}
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: (t: string) => table(t), rpc: () => Promise.resolve({ data: null, error: null }) } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: (task: () => unknown) => { afters.push(task); } }));
vi.mock("@/lib/r2", () => ({ R2_BUCKET: "b", r2: { send: async (cmd: { input: { Key: string; Body: Uint8Array; ContentType: string } }) => { if (cmd.input.Body) r2Puts.push(cmd.input); return {}; } } }));

const ORG = "11111111-1111-1111-1111-111111111111";
const PROJECT = "22222222-2222-2222-2222-222222222222";
const LINK = "0f8fad5b-d9cb-469f-a165-70867728950e";
let code = "";

function seed(returns: Row | undefined = undefined, status = "issued") {
  for (const k of Object.keys(db)) delete db[k];
  r2Puts.length = 0;
  afters.length = 0;
  db.project_intake_links = [{ id: LINK, org_id: ORG, project_id: PROJECT, company_name: "Printed packages", expires_at: null, revoked_at: null, purpose: "package-returns" }];
  db.org_configurations = [{ org_id: ORG, key: `wo_packages:${PROJECT}`, updated_at: "2026-12-01T00:00:00Z", data: {
    ...(returns ? { returns } : {}),
    packages: { "400101": { key: "400101", wos: ["400101"], equipment: "E-101", description: "", status, updatedAt: "", items: [{ id: "f1", kind: "form", title: "Flange log", formId: "k1" }] } },
  } }];
  db.projects = [{ id: PROJECT, name: "Crude TA", owner_user_id: "owner-1" }];
  db.org_members = [{ org_id: ORG, uid: "ctrl-1", status: "active", role: "DocCtrl" }];
}
async function pdfFile(): Promise<File> {
  const d = await PDFDocument.create(); d.addPage([612, 792]).drawText("Signed");
  return new File([await d.save() as BlobPart], "scan.pdf", { type: "application/pdf" });
}
async function send(ip: string, fields: Record<string, string | File | undefined>, hold = false) {
  const { POST } = await import("@/app/api/package-returns/upload/route");
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.set(k, v);
  const req = new Request("http://test/api/package-returns/upload", { method: "POST", body: form, headers: { "x-real-ip": ip } });
  const res = await POST(req as never);
  const out = { status: res.status, body: (await res.json()) as { ok?: boolean; error?: string; message?: string } };
  // What the route left for after its answer (the team's notice, the log row) runs now, unless the test holds it.
  if (!hold) for (const task of afters.splice(0)) await task();
  return out;
}
const pkgNow = () => ((db.org_configurations[0].data as Row).packages as Record<string, Row>)["400101"];
const base = async () => ({ c: code, key: "400101", itemId: "f1", name: "Mike Ross", company: "Ancon", file: await pdfFile() });

describe("sending a scan from the QR", () => {
  beforeAll(async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    const { packageCode } = await import("@/lib/packageReturnsServer");
    code = packageCode(LINK, "400101");
  });
  beforeEach(() => seed());

  it("a crew's scan waits for review, as a clean PDF, with who sent it; the team is told", async () => {
    const r = await send("10.0.0.1", await base());
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/waiting for the project team/);
    const p = pkgNow();
    expect((p.items as Row[])[0].signed).toBeUndefined();
    expect(p.pending).toHaveLength(1);
    expect((p.pending as Row[])[0]).toMatchObject({ itemId: "f1", from: { name: "Mike Ross", company: "Ancon", via: "qr" } });
    expect(r2Puts).toHaveLength(1);
    expect(r2Puts[0].ContentType).toBe("application/pdf");
    expect(Buffer.from(r2Puts[0].Body).subarray(0, 5).toString()).toBe("%PDF-");
    expect(db.notifications?.[0]).toMatchObject({ user_id: "ctrl-1", kind: "package_return" });
  });

  it("the team gets one email for a crew's stack of forms, not one a page", async () => {
    db.org_members = [{ org_id: ORG, uid: "ctrl-1", status: "active", role: "DocCtrl", email: "ctrl@example.com" }];
    expect((await send("10.0.0.9", await base())).status).toBe(200);
    expect((await send("10.0.0.9", await base())).status).toBe(200);
    // The bell: each send, for the controller and the project's owner.
    expect(db.notifications).toHaveLength(4);
    // Email: once (the owner has no email on file here).
    expect(db.email_notifications).toHaveLength(1);
    expect(db.email_notifications[0]).toMatchObject({ to_user_id: "ctrl-1", to_email: "ctrl@example.com", event_type: "package_return", resource_id: PROJECT, status: "queued" });
    expect(String(db.email_notifications[0].body_text)).toMatch(/Open it: .*package=400101/);
  });

  it("a robot that fills the hidden field is told it worked, and nothing is kept", async () => {
    const r = await send("10.0.0.2", { ...(await base()), website: "http://spam" });
    expect(r.body.ok).toBe(true);
    expect(pkgNow().pending).toBeUndefined();
    expect(r2Puts).toHaveLength(0);
  });

  it("no name, a made-up code, a package not printed yet: refused", async () => {
    expect((await send("10.0.0.3", { ...(await base()), name: "" })).status).toBe(400);
    expect((await send("10.0.0.3", { ...(await base()), c: code.replace(/.$/, code.endsWith("A") ? "B" : "A") })).status).toBe(404);
    seed(undefined, "approved");
    expect((await send("10.0.0.3", await base())).body.error).toMatch(/printed for the field/);
  });

  it("a file that isn't a PDF or a photo is refused, whatever its name says", async () => {
    const r = await send("10.0.0.4", { ...(await base()), file: new File(["<script>alert(1)</script>"], "scan.pdf", { type: "application/pdf" }) });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/PDF or a photo/);
    expect(r2Puts).toHaveLength(0);
  });

  it("a crew code being guessed: wrong codes refused, then that phone waits", async () => {
    const { hashCrewCode } = await import("@/lib/returnsGuard");
    seed({ crew: { ...hashCrewCode("604218"), setAt: "2026-12-01" } });
    for (let i = 0; i < 5; i++) expect((await send("10.0.0.5", { ...(await base()), crew: String(100000 + i) })).status).toBe(403);
    const locked = await send("10.0.0.5", { ...(await base()), crew: "604218" });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toMatch(/15 minutes/);
    // Another phone with the right code still gets through.
    expect((await send("10.0.0.6", { ...(await base()), crew: "604218" })).status).toBe(200);
  });

  it("a flood from one phone is stopped after 10 sends in a few minutes", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await send("10.0.0.7", await base())).status;
    expect(last).toBe(429);
    expect((pkgNow().pending as Row[]).length).toBe(10);
  });

  // A send as the page makes it now: with the phone's own id for it (one per file, the same on a retry).
  const alex = async (sendId?: string) => ({ ...(await base()), name: "Alex", company: "Unit 100 crew", sendId });

  it("the same send coming twice (a retry on weak signal) is kept once, and the team is told once", async () => {
    const one = await alex("00000000-0000-4000-8000-000000000001");
    expect((await send("10.0.0.8", one)).status).toBe(200);
    const again = await send("10.0.0.8", one);
    expect(again.status).toBe(200);
    expect(again.body.ok).toBe(true);
    expect(pkgNow().pending).toHaveLength(1);
    expect((pkgNow().pending as Row[])[0]).toMatchObject({ sendId: one.sendId, from: { name: "Alex", company: "Unit 100 crew" } });
    expect(r2Puts).toHaveLength(1);
    // The bell rang for one send: the controller and the project's owner.
    expect(db.notifications).toHaveLength(2);
  });

  it("no send id (a page loaded before this), or one that isn't an id: every send is its own, as before", async () => {
    expect((await send("10.0.0.10", await alex())).status).toBe(200);
    expect((await send("10.0.0.10", await alex())).status).toBe(200);
    expect((await send("10.0.0.10", await alex("x"))).status).toBe(200);
    expect((await send("10.0.0.10", await alex("x"))).status).toBe(200);
    expect(pkgNow().pending).toHaveLength(4);
    expect(r2Puts).toHaveLength(4);
  });

  it("a retry that lands after the team accepted the first one is still kept once", async () => {
    const one = await alex("00000000-0000-4000-8000-000000000002");
    expect((await send("10.0.0.11", one)).status).toBe(200);
    const { acceptPending } = await import("@/lib/woPackagesCore");
    const packages = (db.org_configurations[0].data as Row).packages as Record<string, Row>;
    const waiting = (packages["400101"].pending as Row[])[0];
    packages["400101"] = acceptPending(packages["400101"] as unknown as WoPackage, String(waiting.id), "Alex") as unknown as Row;
    expect((packages["400101"].items as Row[])[0].signed).toMatchObject({ sendId: one.sendId });
    const again = await send("10.0.0.11", one);
    expect(again.status).toBe(200);
    expect(again.body.ok).toBe(true);
    expect(pkgNow().pending).toHaveLength(0);
    expect(r2Puts).toHaveLength(1);
  });

  it("the phone's answer doesn't wait on the team's notice: the notice is written after it", async () => {
    const r = await send("10.0.0.12", await alex("00000000-0000-4000-8000-000000000003"), true);
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/waiting for the project team/);
    expect(pkgNow().pending).toHaveLength(1);
    // Answered, and nothing has been written for the team yet.
    expect(db.notifications ?? []).toHaveLength(0);
    expect(afters).toHaveLength(1);
    for (const task of afters.splice(0)) await task();
    expect(db.notifications).toHaveLength(2);
  });
});
