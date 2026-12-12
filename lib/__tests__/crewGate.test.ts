// The crew code's lock (lib/returnsGuard crewGate), against a stand-in
// database: on the older path (its SQL not run) and with the database's own
// counter (package_crew_try), where tries fired together can't slip past.
import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const calls: Array<{ fn: string; args: Row }> = [];
// The database function, once a test has "run its SQL". Null: it isn't there.
let crewFn: ((args: Row) => Row) | null = null;
let nextId = 1;

// A small stand-in for the database client: the calls the guard makes.
function table(name: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let op: "select" | "insert" | "delete" = "select";
  let payload: unknown = null;
  const rows = () => (db[name] ??= []);
  const run = (single = false) => {
    if (op === "insert") {
      const list = (Array.isArray(payload) ? payload : [payload]) as Row[];
      for (const r of list) rows().push(name === "package_return_events" ? { id: nextId++, created_at: new Date().toISOString(), ...r } : r);
      return { data: list, error: null, count: null };
    }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "delete") { db[name] = rows().filter((r) => !hit.includes(r)); return { data: hit, error: null, count: null }; }
    return { data: single ? (hit[0] ?? null) : hit, error: null, count: hit.length };
  };
  const api: Record<string, unknown> = {
    select: () => api, limit: () => api, order: () => api,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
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
const rpc = (fn: string, args: Row) => {
  calls.push({ fn, args });
  if (fn !== "package_crew_try" || !crewFn) return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.package_crew_try in the schema cache" } });
  return Promise.resolve({ data: crewFn(args), error: null });
};
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: (t: string) => table(t), rpc: (fn: string, args: Row) => rpc(fn, args) } }));

/** What the SQL does, one call at a time (the database's lock makes it so). */
function crewTryInDb(a: Row): Row {
  const events = (db.package_return_events ??= []);
  const now = Date.now();
  const age = (r: Row) => now - Date.parse(String(r.created_at));
  if (a.p_wrong_id != null) for (const r of events) if (r.id === a.p_wrong_id && r.kind === "bad_crew_code" && r.detail === "checking") r.detail = null;
  const tries = events.filter((r) => r.kind === "bad_crew_code" && (r.detail !== "checking" || age(r) < 10_000));
  const ofIp = tries.filter((r) => r.ip_hash === a.p_ip && age(r) < 15 * 60_000);
  const ofProject = tries.filter((r) => r.project_id === a.p_project && age(r) < 60 * 60_000);
  const sure = (list: Row[]) => list.filter((r) => r.detail !== "checking").length;
  const ipLimit = Number(a.p_ip_limit), projectLimit = Number(a.p_project_limit);
  let tell = false;
  if (sure(ofProject) >= projectLimit && !events.some((r) => r.project_id === a.p_project && r.kind === "blocked" && r.detail === "crew code locked: team told" && age(r) < 60 * 60_000)) {
    events.push({ id: nextId++, created_at: new Date().toISOString(), project_id: a.p_project, ip_hash: a.p_ip, kind: "blocked", detail: "crew code locked: team told" });
    tell = true;
  }
  if (a.p_wrong_id != null) return { ok: false, id: null, why: null, busy: false, tell };
  if (ofProject.length >= projectLimit) return { ok: false, id: null, why: "project", busy: sure(ofProject) < projectLimit, tell };
  if (ofIp.length >= ipLimit) return { ok: false, id: null, why: "ip", busy: sure(ofIp) < ipLimit, tell };
  const id = nextId++;
  events.push({ id, created_at: new Date().toISOString(), org_id: a.p_org, project_id: a.p_project, link_id: a.p_link, package_key: a.p_package, ip_hash: a.p_ip, kind: "bad_crew_code", sender: a.p_sender, detail: "checking" });
  return { ok: true, id, why: null, busy: false, tell };
}

const ORG = "11111111-1111-1111-1111-111111111111";
const PROJECT = "22222222-2222-2222-2222-222222222222";
const LINK = "0f8fad5b-d9cb-469f-a165-70867728950e";
let guard: typeof import("@/lib/returnsGuard");
let crew: { salt: string; hash: string; setAt: string };

// A wrong code of the wrong length is refused without the slow compare.
const WRONG = "12345";
const ask = (ip: string, code: unknown) => guard.crewGate({ ip, orgId: ORG, projectId: PROJECT, linkId: LINK, packageKey: "1001", crew, code, sender: "Alex, Unit 100 crew" });
const wrongTries = () => (db.package_return_events ?? []).filter((r) => r.kind === "bad_crew_code");
const crewCalls = () => calls.filter((c) => c.fn === "package_crew_try");

beforeEach(async () => {
  for (const k of Object.keys(db)) delete db[k];
  calls.length = 0; crewFn = null; nextId = 1;
  db.projects = [{ id: PROJECT, org_id: ORG, name: "Unit 100", owner_user_id: "owner-1" }];
  db.org_members = [{ org_id: ORG, uid: "ctrl-1", status: "active", role: "DocCtrl" }];
  // The guard keeps counts and latches in memory: each test starts it afresh.
  vi.resetModules();
  guard = await import("@/lib/returnsGuard");
  crew = { ...guard.hashCrewCode("604218"), setAt: "2026-12-01" };
});

describe("the crew code's lock, before its SQL is run", () => {
  it("a project with no crew code lets everyone through, and asks the database nothing", async () => {
    expect(await guard.crewGate({ ip: "net-1", orgId: ORG, projectId: PROJECT, linkId: LINK, crew: undefined, code: "" })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("five wrong tries from one network, then it waits; another network still gets in", async () => {
    for (let i = 0; i < 5; i++) expect((await ask("net-1", WRONG))?.status).toBe(403);
    const locked = await ask("net-1", "604218");
    expect(locked?.status).toBe(429);
    expect(locked?.why).toMatch(/15 minutes/);
    expect(await ask("net-2", "604218")).toBeNull();
    // The missing function was asked for once, then not again.
    expect(crewCalls()).toHaveLength(1);
  });

  it("thirty wrong tries on a project lock the code for an hour, and the team is told once", async () => {
    for (let i = 0; i < 30; i++) expect((await ask(`net-${i}`, WRONG))?.status).toBe(403);
    expect(db.notifications).toHaveLength(2);
    const locked = await ask("net-99", "604218");
    expect(locked?.status).toBe(429);
    expect(locked?.why).toMatch(/locked for an hour/);
    expect((await ask("net-98", WRONG))?.status).toBe(429);
    expect(db.notifications).toHaveLength(2);
  });
});

describe("the crew code's lock, with the database's counter", () => {
  beforeEach(() => { crewFn = crewTryInDb; });

  it("a right code is let through and leaves nothing behind", async () => {
    expect(await ask("net-1", "604218")).toBeNull();
    expect(db.package_return_events ?? []).toHaveLength(0);
    expect(crewCalls()).toHaveLength(1);
  });

  it("a wrong code is kept as a wrong try", async () => {
    const r = await ask("net-1", "000000");
    expect(r?.status).toBe(403);
    expect(wrongTries()).toHaveLength(1);
    expect(wrongTries()[0].detail).toBeNull();
    expect(crewCalls()).toHaveLength(2);
    expect(crewCalls()[1].args.p_wrong_id).toBe(wrongTries()[0].id);
  });

  it("twelve wrong tries fired together from one network: five are looked at, the rest wait", async () => {
    const out = await Promise.all(Array.from({ length: 12 }, () => ask("net-1", WRONG)));
    expect(out.filter((r) => r?.status === 403)).toHaveLength(5);
    const waiting = out.filter((r) => r?.status === 429);
    expect(waiting).toHaveLength(7);
    for (const r of waiting) expect(r?.why).toMatch(/15 minutes/);
    expect(wrongTries()).toHaveLength(5);
  });

  it("a crew of eight with the right code, all at once from one network, all get in", async () => {
    const out = await Promise.all(Array.from({ length: 8 }, () => ask("net-1", "604218")));
    expect(out.every((r) => r === null)).toBe(true);
    expect(db.package_return_events ?? []).toHaveLength(0);
  });

  it("the project's lock tells the team once", async () => {
    for (let i = 0; i < 30; i++) expect((await ask(`net-${i}`, WRONG))?.status).toBe(403);
    expect(db.notifications).toHaveLength(2);
    const locked = await ask("net-99", "604218");
    expect(locked?.status).toBe(429);
    expect(locked?.why).toMatch(/locked for an hour/);
    expect(db.notifications).toHaveLength(2);
  });
});
