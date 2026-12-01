import { describe, it, expect, beforeAll } from "vitest";
import { PDFArray, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { acceptPending, rejectPending, sendState, workingPaths, type PendingReturn, type WoPackage } from "@/lib/woPackagesCore";

const sig = (path: string) => ({ path, pages: 1, at: "2026-12-01T10:00:00Z", by: "x", via: "app" as const });
const pending = (id: string, itemId: string, extra: Partial<PendingReturn> = {}): PendingReturn => ({
  id, itemId, title: itemId === "add" ? "Hydro chart" : "Flange log", path: `p/${id}.pdf`, pages: 1, bytes: 100, at: "2026-12-01T12:00:00Z",
  from: { name: "Mike Ross", company: "Ancon", via: "qr" }, ...extra,
});
const pkg = (o: Partial<WoPackage> = {}): WoPackage => ({
  key: "400101", wos: ["400101"], equipment: "E-101", description: "", status: "issued", updatedAt: "",
  items: [{ id: "f1", kind: "form", title: "Flange log", formId: "k1" }], ...o,
});

describe("scans from outside wait for review", () => {
  it("accepted: it takes the blank's place, and a copy it replaces is kept", () => {
    const p1 = acceptPending(pkg({ pending: [pending("a", "f1")] }), "a", "eng@kern");
    expect(p1.pending).toEqual([]);
    expect(p1.items[0].signed).toMatchObject({ path: "p/a.pdf", via: "link", from: { name: "Mike Ross", company: "Ancon" }, acceptedBy: "eng@kern" });
    expect(p1.items[0].history).toBeUndefined();
    const p2 = acceptPending({ ...p1, pending: [pending("b", "f1")] }, "b", "eng@kern");
    expect(p2.items[0].signed?.path).toBe("p/b.pdf");
    expect(p2.items[0].history?.map((h) => h.path)).toEqual(["p/a.pdf"]);
  });
  it("new pages join the package; a scan for a form taken out since joins as pages", () => {
    const p1 = acceptPending(pkg({ pending: [pending("a", "add")] }), "a", "eng");
    expect(p1.items.at(-1)).toMatchObject({ kind: "file", title: "Hydro chart", path: "p/a.pdf" });
    const p2 = acceptPending(pkg({ items: [], pending: [pending("b", "f1")] }), "b", "eng");
    expect(p2.items).toHaveLength(1);
    expect(p2.items[0]).toMatchObject({ kind: "file", path: "p/b.pdf" });
  });
  it("rejected: out of the package, its file named for deleting; nothing else changes", () => {
    const before = pkg({ items: [{ id: "f1", kind: "form", title: "Flange log", signed: sig("p/old.pdf") }], pending: [pending("a", "f1")] });
    const r = rejectPending(before, "a");
    expect(r.path).toBe("p/a.pdf");
    expect(r.pkg.pending).toEqual([]);
    expect(r.pkg.items[0].signed?.path).toBe("p/old.pdf");
  });
  it("filing cleans up waiting scans and kept copies too", () => {
    const p = pkg({ items: [{ id: "f1", kind: "form", title: "F", signed: sig("s/2.pdf"), history: [sig("s/1.pdf")] }], pending: [pending("a", "f1")] });
    expect(workingPaths(p).sort()).toEqual(["p/a.pdf", "s/1.pdf", "s/2.pdf"]);
  });
});

describe("when a package takes scans", () => {
  it("only while printed for the field, on the newest QR, before the closing day", () => {
    expect(sendState(pkg({ status: "approved" }), undefined, 1).open).toBe(false);
    expect(sendState(pkg({ status: "filed" }), undefined, 1).open).toBe(false);
    expect(sendState(pkg(), undefined, 1).open).toBe(true);
    // The QR was stopped: copies printed before are view-only.
    expect(sendState(pkg({ qrVersion: 2 }), undefined, 1)).toMatchObject({ open: false });
    expect(sendState(pkg({ qrVersion: 2 }), undefined, 2).open).toBe(true);
    // A contractor's link (no QR version) isn't held to it.
    expect(sendState(pkg({ qrVersion: 2 }), undefined, null).open).toBe(true);
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(sendState(pkg(), { sendUntil: "2026-12-09" }, 1, now).open).toBe(false);
    expect(sendState(pkg(), { sendUntil: "2026-12-10" }, 1, now).open).toBe(true);
  });
});

describe("the guard", () => {
  beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key"; process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "dummy"; });

  it("reads a file's type from its bytes, not its name", async () => {
    const { sniff } = await import("@/lib/returnsGuard");
    expect(sniff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("png");
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(sniff(new TextEncoder().encode("%PDF-1.7\n..."))).toBe("pdf");
    expect(sniff(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniff(new TextEncoder().encode("MZ\x90\x00"))).toBeNull();
  });

  it("rebuilds a PDF as pages only: no scripts, links or page actions", async () => {
    const { cleanToPdf } = await import("@/lib/returnsGuard");
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.drawText("Signed");
    // A script that runs on open, and a link annotation on the page.
    const js = doc.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") });
    doc.catalog.set(PDFName.of("OpenAction"), js);
    const annot = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 100, 100], A: { S: "URI", URI: PDFString.of("http://evil.example") } });
    page.node.set(PDFName.of("Annots"), doc.context.obj([doc.context.register(annot)]) as PDFArray);
    page.node.set(PDFName.of("AA"), doc.context.obj({ O: js }));
    const out = await cleanToPdf(await doc.save());
    expect("pdf" in out).toBe(true);
    if (!("pdf" in out)) return;
    expect(out.pages).toBe(1);
    const back = await PDFDocument.load(out.pdf);
    expect(back.catalog.get(PDFName.of("OpenAction"))).toBeUndefined();
    expect(back.getPage(0).node.get(PDFName.of("Annots"))).toBeUndefined();
    expect(back.getPage(0).node.get(PDFName.of("AA"))).toBeUndefined();
    expect(Buffer.from(out.pdf).toString("latin1")).not.toMatch(/JavaScript|evil\.example/);
  });

  it("turns a photo into a one-page PDF, and refuses what isn't a PDF or a photo", async () => {
    const { cleanToPdf } = await import("@/lib/returnsGuard");
    // 1x1 PNG.
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const out = await cleanToPdf(png);
    expect("pdf" in out && out.pages).toBe(1);
    expect(await cleanToPdf(new TextEncoder().encode("<script>alert(1)</script>"))).toEqual({ error: expect.stringMatching(/PDF or a photo/) });
    expect(await cleanToPdf(new TextEncoder().encode("%PDF-1.7 not really a pdf"))).toEqual({ error: expect.stringMatching(/couldn't be read/) });
  });

  it("cleans what people type: no control or direction characters, no tags, a length cap", async () => {
    const { cleanText } = await import("@/lib/returnsGuard");
    expect(cleanText("  Mike‮ Ross <script>\u0000 ", 60)).toBe("Mike Ross script");
    expect(cleanText("x".repeat(500), 60)).toHaveLength(60);
  });

  it("checks a crew code against its fingerprint only", async () => {
    const { crewCodeMatches, hashCrewCode, newCrewCode } = await import("@/lib/returnsGuard");
    const code = newCrewCode();
    expect(code).toMatch(/^\d{6}$/);
    const h = hashCrewCode(code);
    expect(h.hash).not.toContain(code);
    expect(crewCodeMatches(code, h)).toBe(true);
    expect(crewCodeMatches(` ${code} `, h)).toBe(true);
    expect(crewCodeMatches(code === "000000" ? "000001" : "000000", h)).toBe(false);
    expect(crewCodeMatches("12345", h)).toBe(false);
    expect(crewCodeMatches("abcdef", h)).toBe(false);
  });

  it("limits by network, sheet, project and package; a failing network is blocked", async () => {
    const { LIMITS, sendVerdict, crewVerdict } = await import("@/lib/returnsGuard");
    const ok = { ipBad1h: 0, ipSends10m: 0, ipSendsDay: 0, ipBytesDay: 0, linkSends1h: 0, linkSendsDay: 0, projectBytesDay: 0, pending: 0 };
    expect(sendVerdict(ok, 1000)).toBeNull();
    expect(sendVerdict({ ...ok, ipBad1h: LIMITS.badPerIpHour }, 1)).toMatchObject({ kind: "blocked", status: 429 });
    expect(sendVerdict({ ...ok, ipSends10m: LIMITS.ipSends10m }, 1)).toMatchObject({ kind: "limited" });
    expect(sendVerdict({ ...ok, linkSends1h: LIMITS.linkSendsHour }, 1)).toMatchObject({ flood: true });
    expect(sendVerdict({ ...ok, ipBytesDay: LIMITS.ipBytesDay - 10 }, 100)).toMatchObject({ kind: "limited" });
    expect(sendVerdict({ ...ok, pending: LIMITS.pendingPerPackage }, 1)?.why).toMatch(/waiting for the project team/);
    expect(crewVerdict(0, 0)).toBeNull();
    expect(crewVerdict(LIMITS.crewTriesPerIp15m, 0)?.why).toMatch(/15 minutes/);
    expect(crewVerdict(0, LIMITS.crewTriesPerProjectHour)).toMatchObject({ flood: true });
  });

  it("a stopped QR's new code carries its version; an edited version is refused", async () => {
    const { packageCode, readPackageCode } = await import("@/lib/packageReturnsServer");
    const link = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const v1 = packageCode(link, "400101");
    const v2 = packageCode(link, "400101", 2);
    expect(v2).not.toBe(v1);
    expect(readPackageCode(v1)).toEqual({ linkId: link, key: "400101", version: 1 });
    expect(readPackageCode(v2)).toEqual({ linkId: link, key: "400101", version: 2 });
    // Someone adds ".3" to an old sheet's code: refused (the signature is for version 1).
    expect(readPackageCode(`${v1}.3`)).toBeNull();
    expect(readPackageCode(v2.replace(/\.2$/, ".9"))).toBeNull();
  });
});
