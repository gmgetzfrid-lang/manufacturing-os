// What the server reads to build a phone's copy of a package
// (lib/packageBuildServer), against a stand-in database and file store:
// only this workspace's files, only drawings the field may have, and a kept
// copy that goes stale when a drawing's access changes.
import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const seen: string[] = [];
const selects: string[] = [];
// An older database: project_materials without the size and line No. columns.
let oldDb = false;
const store = new Map<string, { bytes: Uint8Array; meta: Record<string, string> }>();

// A small stand-in for the database client: the calls this module makes.
function table(name: string) {
  seen.push(name);
  const filters: Array<(r: Row) => boolean> = [];
  let columns = "*";
  const run = (single = false) => {
    if (name === "project_materials" && oldDb && /line_no/.test(columns)) return { data: null, error: { code: "42703", message: "column project_materials.line_no does not exist" }, count: null };
    const hit = (db[name] ?? []).filter((r) => filters.every((f) => f(r)));
    return { data: single ? (hit[0] ?? null) : hit, error: null, count: hit.length };
  };
  const api: Record<string, unknown> = {
    select: (c: string) => { columns = c; selects.push(c); return api; },
    limit: () => api, order: () => api, range: () => api,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
    neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return api; },
    in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return api; },
    or: (expr: string) => {
      const parts = expr.split(",").map((p) => /^(\w+)\.ilike\.%(.*)%$/.exec(p));
      filters.push((r) => parts.some((m) => !!m && String(r[m[1]] ?? "").toLowerCase().includes(m[2].toLowerCase())));
      return api;
    },
    maybeSingle: () => Promise.resolve(run(true)),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return api;
}
// The file store: a put keeps the bytes and what was written with them; a read gives them back.
const r2Send = async (cmd: { input: { Key: string; Body?: Uint8Array; Metadata?: Record<string, string> } }) => {
  const { Key, Body, Metadata } = cmd.input;
  if (Body) { store.set(Key, { bytes: Body, meta: Metadata ?? {} }); return {}; }
  const had = store.get(Key);
  if (!had) throw new Error("NoSuchKey");
  return { Metadata: had.meta, Body: { transformToByteArray: async () => had.bytes } };
};
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: (t: string) => table(t) } }));
vi.mock("@/lib/r2", () => ({ R2_BUCKET: "b", r2: { send: (cmd: never) => r2Send(cmd) } }));
vi.mock("@/lib/brandServer", () => ({ brandOf: async () => null }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: async () => "https://files.test/copy" }));

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER = "99999999-9999-9999-9999-999999999999";
const PROJECT = "22222222-2222-2222-2222-222222222222";
const doc = (id: string, more: Row = {}): Row => ({ id, org_id: ORG, document_number: "P-101", title: "Unit 100 flow", name: "p-101.pdf", current_version_id: `v-${id}`, visibility: "org", acl_index: null, ...more });
const ver = (id: string, more: Row = {}): Row => ({ id: `v-${id}`, file_url: `orgs/${ORG}/library/${id}.pdf`, revision_label: "B", archived_at: null, ...more });
const line = (id: string, more: Row = {}): Row => ({ id, org_id: ORG, project_id: PROJECT, kind: "material", item: "Gasket", spec: "Spiral wound, CL300", qty: "4", size: "6 in", line_no: 1, work_order: "WO-1001", status: "ordered", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T10:00:00Z", ...more });

function seed() {
  for (const k of Object.keys(db)) delete db[k];
  seen.length = 0; selects.length = 0; oldDb = false; store.clear();
  db.documents = [
    doc("ok"), doc("private", { visibility: "private" }), doc("hidden", { visibility: "hidden" }),
    doc("deny", { acl_index: { deny: { roles: { download: ["Viewer"] } } } }),
    doc("archived"), doc("nofile", { current_version_id: null }), doc("elsewhere", { org_id: OTHER }),
  ];
  db.document_versions = [ver("ok"), ver("private"), ver("hidden"), ver("deny"), ver("archived", { archived_at: "2026-12-01T00:00:00Z" }), ver("elsewhere")];
  db.project_materials = [line("m1"), line("m2", { work_order: "WO-2002" }), line("m3", { kind: "offsite" }), line("m4", { status: "cancelled" })];
}

describe("what the server reads for a phone's copy of a package", () => {
  beforeEach(seed);

  it("reads stored files only from this workspace's own folder", async () => {
    const { storedReader } = await import("@/lib/packageBuildServer");
    const read = storedReader(ORG);
    store.set(`orgs/${ORG}/kit/k1.pdf`, { bytes: new Uint8Array([1, 2, 3]), meta: {} });
    store.set(`orgs/${ORG}/kit/empty.pdf`, { bytes: new Uint8Array(0), meta: {} });
    store.set(`orgs/${OTHER}/kit/k1.pdf`, { bytes: new Uint8Array([9]), meta: {} });
    expect(Array.from(await read(`orgs/${ORG}/kit/k1.pdf`))).toEqual([1, 2, 3]);
    await expect(read("https://example.com/k1.pdf")).rejects.toThrow(/isn't a stored file/);
    await expect(read(`orgs/${OTHER}/kit/k1.pdf`)).rejects.toThrow(/isn't in this workspace's files/);
    await expect(read(`orgs/${ORG}/../${OTHER}/kit/k1.pdf`)).rejects.toThrow();
    await expect(read(`orgs/${ORG}/kit/empty.pdf`)).rejects.toThrow(/empty/);
  });

  it("gives a drawing only when the field may have it", async () => {
    const { serverDeps } = await import("@/lib/packageBuildServer");
    const deps = serverDeps(ORG, null);
    await expect(deps.drawing("ok")).resolves.toMatchObject({ id: "ok", label: "P-101", versionId: "v-ok", rev: "B", path: `orgs/${ORG}/library/ok.pdf` });
    await expect(deps.drawing("private")).rejects.toThrow(/restricted in the library/);
    await expect(deps.drawing("hidden")).rejects.toThrow(/restricted in the library/);
    await expect(deps.drawing("deny")).rejects.toThrow(/restricted in the library/);
    await expect(deps.drawing("archived")).rejects.toThrow(/in the archive/);
    await expect(deps.drawing("nofile")).rejects.toThrow(/no current file/);
    // Another workspace's drawing isn't found at all.
    await expect(deps.drawing("elsewhere")).rejects.toThrow(/no current file/);
  });

  it("judges a drawing from rows already read, without reading again", async () => {
    const { readDrawingRows, serverDeps } = await import("@/lib/packageBuildServer");
    const rows = await readDrawingRows(ORG, ["ok", "deny", "archived", "elsewhere"]);
    expect([...rows.docs.keys()].sort()).toEqual(["archived", "deny", "ok"]);
    seen.length = 0;
    const deps = serverDeps(ORG, null, { drawings: rows });
    await expect(deps.drawing("ok")).resolves.toMatchObject({ versionId: "v-ok" });
    await expect(deps.drawing("deny")).rejects.toThrow(/restricted/);
    await expect(deps.drawing("archived")).rejects.toThrow(/archive/);
    await expect(deps.drawing("elsewhere")).rejects.toThrow(/no current file/);
    expect(seen).toEqual([]);
  });

  it("the copy's fingerprint moves when a drawing is restricted, archived or revised", async () => {
    const { copyFingerprint } = await import("@/lib/packageBuildServer");
    const ask = () => copyFingerprint({ orgId: ORG, projectId: PROJECT, pkg: { key: "1001" }, kit: {}, drawingIds: ["ok"], withRegister: false, day: "2026-12-12" });
    const first = await ask();
    expect(await ask()).toBe(first);
    const d = db.documents[0];
    const v = db.document_versions[0];
    d.visibility = "private";
    expect(await ask()).not.toBe(first);
    d.visibility = "org";
    d.acl_index = { deny: { users: { download: ["u1"] } } };
    expect(await ask()).not.toBe(first);
    d.acl_index = null;
    v.archived_at = "2026-12-12T08:00:00Z";
    expect(await ask()).not.toBe(first);
    v.archived_at = null;
    expect(await ask()).toBe(first);
    db.document_versions.push(ver("ok2"));
    d.current_version_id = "v-ok2";
    expect(await ask()).not.toBe(first);
  });

  it("the register's stamp is part of it when the package has a bill of materials", async () => {
    const { copyFingerprint } = await import("@/lib/packageBuildServer");
    const ask = () => copyFingerprint({ orgId: ORG, projectId: PROJECT, pkg: {}, kit: {}, drawingIds: [], withRegister: true, day: "2026-12-12" });
    const first = await ask();
    expect(await ask()).toBe(first);
    db.project_materials.push(line("m5", { updated_at: "2026-12-03T10:00:00Z" }));
    expect(await ask()).not.toBe(first);
  });

  it("a kept copy is reused only when it was built from the same things", async () => {
    const { keepCopy, keptCopy, viewCopyPath } = await import("@/lib/packageBuildServer");
    const path = viewCopyPath(ORG, PROJECT, "1001");
    expect(path.startsWith(`orgs/${ORG}/`)).toBe(true);
    expect(await keptCopy(path, "fp-1")).toBeNull();
    const c = { pages: 3, problems: ["P-101: it's restricted in the library, so it isn't on this copy. Use the printed one."], builtAt: "2026-12-12T10:00:00.000Z", name: "WO-1001 (view copy).pdf" };
    await keepCopy(path, new Uint8Array([37, 80, 68, 70]), "fp-1", c);
    expect(await keptCopy(path, "fp-1")).toEqual(c);
    expect(await keptCopy(path, "fp-2")).toBeNull();
  });

  it("a bill of materials reads only its work orders' lines, and only what the sheet prints", async () => {
    const { registerOf } = await import("@/lib/packageBuildServer");
    const lines = await registerOf(PROJECT, null, ["WO-1001"]);
    expect(lines.map((m) => m.id)).toEqual(["m1"]);
    expect(lines[0]).toMatchObject({ item: "Gasket", size: "6 in", lineNo: 1, workOrder: "WO-1001", status: "ordered" });
    expect(selects[selects.length - 1]).toMatch(/line_no/);
    // No work order number to look for: nothing is read.
    seen.length = 0;
    expect(await registerOf(PROJECT, null, ["no number"])).toEqual([]);
    expect(seen).toEqual([]);
    // Without work orders (any other caller): the whole register, as before.
    expect(await registerOf(PROJECT, null)).toHaveLength(4);
  });

  it("on a database without the newer columns it reads the whole register, as before", async () => {
    const { registerOf } = await import("@/lib/packageBuildServer");
    oldDb = true;
    expect(await registerOf(PROJECT, null, ["WO-1001"])).toHaveLength(4);
  });
});
