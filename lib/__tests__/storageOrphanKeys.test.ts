import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// (The bucket client isn't needed to read what the database points at.)
vi.mock("@/lib/r2", () => ({ r2: {}, R2_BUCKET: "test" }));

import { stringsIn } from "@/lib/stringsIn";
import { collectReferencedKeys, judged, orgPrefix } from "@/lib/storageOrphans";

describe("stringsIn", () => {
  it("finds every string however deep, and nothing else", () => {
    expect(stringsIn({ a: "x", b: [1, null, { c: "y", d: [true, "z"] }], e: "" }).sort()).toEqual(["x", "y", "z"]);
    expect(stringsIn(null)).toEqual([]);
    expect(stringsIn(7)).toEqual([]);
    expect(stringsIn("only")).toEqual(["only"]);
  });
  it("stops at a depth no stored value reaches (a loop can't hang it)", () => {
    const loop: Record<string, unknown> = { path: "p" };
    loop.self = loop;
    expect(stringsIn(loop).length).toBeGreaterThan(0);
  });
});

// A database that answers the collector's reads: in id order, after the
// last id given, a page at a time. Rows without an id are numbered.
const fakeDb = (tables: Record<string, Array<Record<string, unknown>>>, reads: string[] = []) => ({
  from: (table: string) => {
    const rows = (tables[table] ?? []).map((r, i) => ({ id: String(i).padStart(6, "0"), ...r }));
    let after: string | null = null;
    const q = {
      select: () => q,
      gt: (_c: string, v: string) => { after = v; return q; },
      order: () => q,
      limit: async (n: number) => {
        reads.push(`${table}>${after ?? ""}`);
        const out = rows.filter((r) => after === null || String(r.id) > after).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)).slice(0, n);
        return { data: out, error: null };
      },
    };
    return q;
  },
}) as unknown as SupabaseClient;

describe("the files the database still points at", () => {
  // The clean-up on the Storage page deletes what this set doesn't name, so
  // a work package's own files must be in it (only the logo was read before).
  it("counts a work package's photos, added files, signed scans and waiting scans, and the kit's sheets", async () => {
    const packages = { packages: { "wo-1001": {
      key: "wo-1001", status: "issued",
      items: [
        { id: "a", kind: "photo", title: "E-22 nameplate", path: "orgs/org-1/packages/p1/a.jpg" },
        { id: "b", kind: "file", title: "Sketch", path: "orgs/org-1/packages/p1/b.pdf", signed: { path: "orgs/org-1/packages/p1/b-2.pdf" }, history: [{ path: "orgs/org-1/packages/p1/b-1.pdf" }] },
        { id: "c", kind: "form", title: "Checklist", formId: "f1", signed: { path: "orgs/org-1/packages/p1/c-signed.pdf" } },
      ],
      pending: [{ id: "s1", path: "orgs/org-1/packages/p1/waiting.pdf" }],
    } } };
    const kit = { forms: [{ id: "f1", title: "Checklist", path: "orgs/org-1/kit/f1.pdf" }], cover: { path: "orgs/org-1/kit/cover.pdf" } };
    const keys = await collectReferencedKeys(fakeDb({
      org_configurations: [
        { key: "branding", data: { logoPath: "orgs/org-1/branding/logo.png", site: "https://example.com/logo.png" } },
        { key: "packages-p1", data: packages },
        { key: "kit", data: kit },
      ],
    }));
    for (const k of [
      "orgs/org-1/branding/logo.png",
      "orgs/org-1/packages/p1/a.jpg", "orgs/org-1/packages/p1/b.pdf", "orgs/org-1/packages/p1/b-2.pdf", "orgs/org-1/packages/p1/b-1.pdf",
      "orgs/org-1/packages/p1/c-signed.pdf", "orgs/org-1/packages/p1/waiting.pdf",
      "orgs/org-1/kit/f1.pdf", "orgs/org-1/kit/cover.pdf",
    ]) expect(keys.has(k), k).toBe(true);
    // A web address is not a stored file.
    expect(keys.has("https://example.com/logo.png")).toBe(false);
  });
  it("stops, with nothing to delete from, when a table can't be read", async () => {
    const q = { select: () => q, gt: () => q, order: () => q, limit: async () => ({ data: null, error: { message: "no such table" } }) };
    const db = { from: () => q } as unknown as SupabaseClient;
    await expect(collectReferencedKeys(db)).rejects.toThrow(/fail-closed/);
  });
  it("counts cost files, review pictures, chat attachments, marked-up copies behind a link, and page backgrounds", async () => {
    const keys = await collectReferencedKeys(fakeDb({
      cost_documents: [{ file_url: "orgs/org-1/project-costs/p1/quote.pdf" }],
      projects: [{ shift_times: { review: { s1: { slides: [{ pics: [{ path: "orgs/org-1/projects/p1/review-pictures/r1.jpg" }] }] } } }, setup_state: { budget: { fileKey: "orgs/org-1/project-setup/b.xlsx" } } }],
      chat_messages: [{ attachments: [{ path: "orgs/org-1/chat/t1/a.pdf", name: "a.pdf" }] }, { attachments: null }],
      document_shares: [{ items: [{ documentId: "d1", markupPath: "orgs/org-1/shares/m1.pdf" }] }],
      libraries: [{ cover_image_url: null, page_config: { background: { imagePath: "orgs/org-1/branding/backgrounds/bg1.jpg" } } }],
      collections: [{ cover_image_url: "orgs/org-1/branding/c1.png", page_config: { background: { imagePath: "orgs/org-1/branding/backgrounds/bg2.jpg" } } }],
    }));
    for (const k of [
      "orgs/org-1/project-costs/p1/quote.pdf", "orgs/org-1/projects/p1/review-pictures/r1.jpg", "orgs/org-1/project-setup/b.xlsx",
      "orgs/org-1/chat/t1/a.pdf", "orgs/org-1/shares/m1.pdf",
      "orgs/org-1/branding/backgrounds/bg1.jpg", "orgs/org-1/branding/backgrounds/bg2.jpg", "orgs/org-1/branding/c1.png",
    ]) expect(keys.has(k), k).toBe(true);
  });
  it("reads a big table in id order, each page after the last id, so nothing is skipped", async () => {
    const reads: string[] = [];
    const many = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(6, "0"), file_url: `orgs/org-1/libraries/l1/${i}.pdf` }));
    const keys = await collectReferencedKeys(fakeDb({ document_versions: many }, reads));
    expect([...keys].filter((k) => k.startsWith("orgs/org-1/libraries/")).length).toBe(2500);
    expect(reads.filter((r) => r.startsWith("document_versions>"))).toEqual(["document_versions>", "document_versions>000999", "document_versions>001999"]);
  });
});

describe("what the clean-up may judge", () => {
  const prefix = orgPrefix("org-1")!;
  it("only this workspace's files, in folders whose references are read", () => {
    expect(judged("orgs/org-1/packages/p1/a.jpg", prefix)).toBe(true);
    expect(judged("orgs/org-1/project-costs/p1/quote.pdf", prefix)).toBe(true);
    // Another workspace's file is never this workspace's to delete.
    expect(judged("orgs/org-2/packages/p1/a.jpg", prefix)).toBe(false);
    // A person's private files and generated output data: nothing reads them here, so they are kept.
    expect(judged("orgs/org-1/user_private/u1/notes.pdf", prefix)).toBe(false);
    expect(judged("orgs/org-1/output-data/run.json", prefix)).toBe(false);
    // Outside any workspace's folder (avatars, offline archives).
    expect(judged("avatars/u1/me.png", prefix)).toBe(false);
    expect(judged("data/archive.zip", prefix)).toBe(false);
  });
  it("refuses an id that could reach outside the workspace's folder", () => {
    expect(orgPrefix("../other")).toBeNull();
    expect(orgPrefix("a/b")).toBeNull();
    expect(orgPrefix("")).toBeNull();
  });
});
