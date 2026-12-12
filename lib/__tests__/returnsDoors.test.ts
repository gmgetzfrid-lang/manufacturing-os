// The no-login doors onto a package (unlock, view, blank), end to end
// against a stand-in database and file store: each refuses without the crew
// code, in the right order, and a wrong code never gets a package read.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { PDFDocument } from "pdf-lib";

type Row = Record<string, unknown>;
type Answer = { ok?: boolean; error?: string; field?: string; view?: boolean; fill?: boolean; url?: string; builtAt?: string; pages?: number };
const db: Record<string, Row[]> = {};
const seen: string[] = [];
const store = new Map<string, { bytes: Uint8Array; meta: Record<string, string> }>();
const r2Calls: string[] = [];

// A small stand-in for the database client: the calls the routes make.
function table(name: string) {
  seen.push(name);
  const filters: Array<(r: Row) => boolean> = [];
  let op: "select" | "insert" | "delete" = "select";
  let payload: unknown = null;
  const rows = () => (db[name] ??= []);
  const run = (single = false) => {
    // The log's table isn't there: the guard counts in this server's memory.
    if (name === "package_return_events") return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.package_return_events' in the schema cache" } };
    if (op === "insert") { const list = (Array.isArray(payload) ? payload : [payload]) as Row[]; rows().push(...list); return { data: list, error: null }; }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "delete") { db[name] = rows().filter((r) => !hit.includes(r)); return { data: hit, error: null }; }
    return { data: single ? (hit[0] ?? null) : hit, error: null };
  };
  const api: Record<string, unknown> = {
    select: () => api, limit: () => api, order: () => api, range: () => api,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
    neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return api; },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return api; },
    in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return api; },
    gte: (k: string, v: string) => { filters.push((r) => String(r[k]) >= v); return api; },
    lt: (k: string, v: string) => { filters.push((r) => String(r[k]) < v); return api; },
    insert: (p: unknown) => { op = "insert"; payload = p; return api; },
    delete: () => { op = "delete"; return api; },
    maybeSingle: () => Promise.resolve(run(true)),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return api;
}
// The file store: a put keeps the bytes and what was written with them; a read gives them back.
const r2Send = async (cmd: { input: { Key: string; Body?: Uint8Array; Metadata?: Record<string, string> } }) => {
  const { Key, Body, Metadata } = cmd.input;
  if (Body) { r2Calls.push(`put ${Key}`); store.set(Key, { bytes: Body, meta: Metadata ?? {} }); return {}; }
  r2Calls.push(`read ${Key}`);
  const had = store.get(Key);
  if (!had) throw new Error("NoSuchKey");
  return { Metadata: had.meta, Body: Object.assign(new Uint8Array(had.bytes), { transformToByteArray: async () => had.bytes }) };
};
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: (t: string) => table(t), rpc: () => Promise.resolve({ data: null, error: null }) } }));
vi.mock("@/lib/r2", () => ({ R2_BUCKET: "b", r2: { send: (cmd: never) => r2Send(cmd) } }));
vi.mock("@/lib/brandServer", () => ({ brandOf: async () => null }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: async (_c: unknown, cmd: { input: { Key: string } }) => `https://files.test/${cmd.input.Key}` }));

const ORG = "11111111-1111-1111-1111-111111111111";
const PROJECT = "22222222-2222-2222-2222-222222222222";
const LINK = "0f8fad5b-d9cb-469f-a165-70867728950e";
const BLANK = `orgs/${ORG}/kit/k1.pdf`;
let code = "";
let crew: Row = {};
let blankPdf: Uint8Array = new Uint8Array(0);

function seed(withCrew = true, status = "issued") {
  for (const k of Object.keys(db)) delete db[k];
  seen.length = 0; r2Calls.length = 0; store.clear();
  store.set(BLANK, { bytes: blankPdf, meta: {} });
  db.project_intake_links = [{ id: LINK, org_id: ORG, project_id: PROJECT, company_name: "Printed packages", expires_at: null, revoked_at: null, purpose: "package-returns" }];
  db.org_configurations = [
    { org_id: ORG, key: `wo_packages:${PROJECT}`, updated_at: "2026-12-01T00:00:00Z", data: {
      ...(withCrew ? { returns: { crew } } : {}),
      packages: { "1001": { key: "1001", wos: ["1001"], equipment: "E-101", description: "Clean the exchanger", status, updatedAt: "2026-12-10T14:00:00Z", items: [
        { id: "it_form1", kind: "form", title: "Closure check", formId: "k1" },
        { id: "it_file1", kind: "file", title: "Lift plan", path: `orgs/${ORG}/packages/lift.pdf` },
      ] } },
    } },
    { org_id: ORG, key: "package_kit", data: { cover: null, toc: null, forms: [{ id: "k1", title: "Closure check", for: [], path: BLANK, name: "k1.pdf", pages: 1 }] } },
  ];
  db.projects = [{ id: PROJECT, org_id: ORG, name: "Unit 100", timezone: "UTC", owner_user_id: "owner-1", shift_times: {}, setup_state: {} }];
  db.orgs = [{ id: ORG, name: "Workspace" }];
  db.org_members = [{ org_id: ORG, uid: "ctrl-1", status: "active", role: "DocCtrl" }];
}

async function post(route: "unlock" | "view", ip: string, body: Row): Promise<{ status: number; body: Answer }> {
  const { POST } = route === "unlock" ? await import("@/app/api/package-returns/unlock/route") : await import("@/app/api/package-returns/view/route");
  const req = new Request(`http://test/api/package-returns/${route}`, { method: "POST", body: JSON.stringify(body), headers: { "x-real-ip": ip, "content-type": "application/json" } });
  const res = await POST(req as never);
  return { status: res.status, body: (await res.json()) as Answer };
}
async function blank(ip: string, query: string, crewCode?: string) {
  const { NextRequest } = await import("next/server");
  const { GET } = await import("@/app/api/package-returns/blank/route");
  return GET(new NextRequest(`http://test/api/package-returns/blank?${query}`, { headers: { "x-real-ip": ip, ...(crewCode ? { "x-crew-code": crewCode } : {}) } }));
}
const who = { name: "Alex", company: "Unit 100 crew" };
const madeUp = () => code.replace(/.$/, code.endsWith("A") ? "B" : "A");

beforeAll(async () => {
  const { packageCode } = await import("@/lib/packageReturnsServer");
  const { hashCrewCode } = await import("@/lib/returnsGuard");
  code = packageCode(LINK, "1001");
  crew = { ...hashCrewCode("604218"), setAt: "2026-12-01" };
  const d = await PDFDocument.create();
  d.addPage([612, 792]).drawText("Closure check", { x: 72, y: 700 });
  blankPdf = await d.save();
});
beforeEach(() => seed());

describe("the first step on a package's QR page (unlock)", () => {
  it("asks who's there before the crew code, and a wrong code opens nothing", async () => {
    const noName = await post("unlock", "10.1.0.1", { c: code, company: "Unit 100 crew", crew: "604218" });
    expect(noName.status).toBe(400);
    expect(noName.body.field).toBe("name");
    expect((await post("unlock", "10.1.0.1", { c: code, name: "Alex", crew: "604218" })).body.field).toBe("company");
    const wrong = await post("unlock", "10.1.0.1", { c: code, ...who, crew: "111111" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.field).toBe("crew");
  });

  it("the right code opens the page: the latest package, and forms to fill in", async () => {
    const r = await post("unlock", "10.1.0.2", { c: code, ...who, crew: "604218" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, view: true, fill: true });
  });

  it("a project with no crew code: forms to fill in, but never the package", async () => {
    seed(false);
    expect((await post("unlock", "10.1.0.3", { c: code, ...who })).body).toMatchObject({ ok: true, view: false, fill: true });
  });

  it("a robot, a made-up code and a filed package get nothing", async () => {
    expect((await post("unlock", "10.1.0.4", { c: code, ...who, crew: "604218", website: "http://spam" })).body).toMatchObject({ ok: true, view: false, fill: false });
    expect((await post("unlock", "10.1.0.4", { c: madeUp(), ...who, crew: "604218" })).status).toBe(404);
    seed(true, "filed");
    expect((await post("unlock", "10.1.0.4", { c: code, ...who, crew: "604218" })).status).toBe(404);
  });
});

describe("seeing the latest package from the QR (view)", () => {
  it("needs a project crew code, then a name and company, in that order", async () => {
    seed(false);
    expect((await post("view", "10.1.1.1", { c: code })).status).toBe(403);
    seed();
    expect((await post("view", "10.1.1.1", { c: code, crew: "604218" })).body.field).toBe("name");
    expect((await post("view", "10.1.1.1", { c: code, name: "Alex", crew: "604218" })).body.field).toBe("company");
  });

  it("a wrong crew code reads nothing of the package", async () => {
    const r = await post("view", "10.1.1.2", { c: code, ...who, crew: "111111" });
    expect(r.status).toBe(403);
    expect(r.body.field).toBe("crew");
    expect(seen).not.toContain("orgs");
    expect(seen).not.toContain("documents");
    expect(r2Calls).toEqual([]);
  });

  it("five wrong codes from one network, then it waits even with the right one", async () => {
    for (let i = 0; i < 5; i++) expect((await post("view", "10.1.1.3", { c: code, ...who, crew: String(200000 + i) })).status).toBe(403);
    const locked = await post("view", "10.1.1.3", { c: code, ...who, crew: "604218" });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toMatch(/15 minutes/);
  });

  it("the right code gets a link to the copy; an unchanged package reuses the kept one", async () => {
    const first = await post("view", "10.1.1.4", { c: code, ...who, crew: "604218" });
    expect(first.status).toBe(200);
    expect(first.body.url).toMatch(/^https:\/\/files\.test\//);
    expect(first.body.pages).toBeGreaterThan(2);
    expect(r2Calls.filter((c) => c.startsWith("put "))).toHaveLength(1);
    const again = await post("view", "10.1.1.4", { c: code, ...who, crew: "604218" });
    expect(again.status).toBe(200);
    expect(again.body.builtAt).toBe(first.body.builtAt);
    expect(r2Calls.filter((c) => c.startsWith("put "))).toHaveLength(1);
  });

  it("openings are limited per network, after the crew code", async () => {
    const { buildVerdict, ipHash, recordEvent } = await import("@/lib/returnsGuard");
    const ip = ipHash("10.1.1.5");
    expect(await buildVerdict(ip, LINK, PROJECT)).toBeNull();
    for (let i = 0; i < 12; i++) await recordEvent({ ip_hash: ip, kind: "view", link_id: LINK, project_id: PROJECT });
    expect((await buildVerdict(ip, LINK, PROJECT))?.status).toBe(429);
    // A wrong code is still told it's wrong, not that the limit was hit.
    expect((await post("view", "10.1.1.5", { c: code, ...who, crew: "111111" })).status).toBe(403);
    const r = await post("view", "10.1.1.5", { c: code, ...who, crew: "604218" });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/many times this hour/);
  });
});

describe("a blank form from the QR page (blank)", () => {
  it("refuses without the crew code, and with a wrong one", async () => {
    expect((await blank("10.1.2.1", `c=${code}&item=it_form1`)).status).toBe(403);
    expect((await blank("10.1.2.1", `c=${code}&item=it_form1`, "111111")).status).toBe(403);
  });

  it("gives only a form of the package the code opens", async () => {
    expect((await blank("10.1.2.2", `c=${code}&item=it_file1`, "604218")).status).toBe(404);
    expect((await blank("10.1.2.2", `c=${madeUp()}&item=it_form1`, "604218")).status).toBe(404);
  });

  it("the right code gets the blank as a PDF", async () => {
    const res = await blank("10.1.2.3", `c=${code}&item=it_form1`, "604218");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  });
});
