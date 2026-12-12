// lib/returnsGuard.ts - the guard on scans sent to work packages from
// outside (the QR on a printed package, a contractor's returns link). No
// account, so the server itself tells a crew from a flood. Server only.
//
// Every try is logged (package_return_events, the network as a keyed hash,
// never the raw address) and counted:
//   * per network: a few sends a minute, a day's worth, a day's megabytes;
//     a network that keeps failing (wrong codes, bad files, limits) is
//     blocked for an hour;
//   * per sheet (its QR or link): an hour's and a day's sends; past them the
//     QR pauses and the team is told once;
//   * per project: a day's megabytes; per package: how many wait for review;
//   * the crew code: 5 wrong tries from one network waits 15 minutes; 30
//     wrong tries on a project in an hour locks the code for an hour and
//     tells the team;
//   * a hidden field only a robot fills: dropped quietly.
// Every file is rebuilt as a clean PDF: the type is read from its bytes,
// not its name; a PDF loses its scripts, links, form actions and
// attachments and keeps only its pages, with what was typed or drawn on it
// (filled-in fields, text boxes, signatures) printed onto the page first;
// a photo becomes a one-page PDF.
// With the log table missing (its SQL not run), the counts fall back to
// this server's memory, so the limits still hold, per server.

import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from "crypto";
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, type PDFPage } from "pdf-lib";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { emailEventFor } from "@/lib/emailPrefs";
import { sendNotices } from "@/lib/notify/sendNotices";
import type { ReturnsSettings } from "@/lib/woPackagesCore";

export const LIMITS = {
  fileBytes: 25 * 1024 * 1024,
  requestBytes: 27 * 1024 * 1024,
  pdfPages: 60,
  /** Largest page side, in points (200 inches). */
  pagePoints: 14_400,
  imagePixels: 12_000,
  ipSends10m: 10,
  ipSendsDay: 40,
  ipBytesDay: 300 * 1024 * 1024,
  linkSendsHour: 30,
  linkSendsDay: 150,
  projectBytesDay: 1024 * 1024 * 1024,
  pendingPerPackage: 25,
  badPerIpHour: 20,
  crewTriesPerIp15m: 5,
  crewTriesPerProjectHour: 30,
  viewsPerIpMinute: 60,
  /** The latest package built for a phone (heavy): per network, per sheet, per project. */
  buildsPerIpHour: 12,
  buildsPerLinkHour: 40,
  buildsPerProjectDay: 400,
  /** Limits hit on one sheet in an hour before the team is told (once). */
  floodNoticeAt: 3,
} as const;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ── Who's asking ─────────────────────────────────────────────────────

const pepper = () => process.env.PACKAGE_CODE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "dev-only";
/** The network a request came from (Vercel's own header first). */
export function clientIp(headers: Headers): string {
  const v = headers.get("x-vercel-forwarded-for") || headers.get("x-real-ip") || headers.get("x-forwarded-for") || "";
  return v.split(",")[0].trim().slice(0, 64) || "unknown";
}
/** A network, kept as a keyed hash: never the raw address. */
export const ipHash = (ip: string) => createHmac("sha256", pepper()).update(`returns-ip|${ip}`).digest("hex").slice(0, 32);

// ── Words people type ────────────────────────────────────────────────

/** Typed text made safe to keep and show: no control or direction-changing
 *  characters, no angle brackets, one space between words, a length cap. */
export function cleanText(v: unknown, max: number): string {
  return String(v ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// ── The crew code ────────────────────────────────────────────────────

/** A new 6-digit crew code (shown once; only its hash is kept). */
export const newCrewCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
export function hashCrewCode(code: string, salt = randomBytes(16).toString("hex")): { salt: string; hash: string } {
  return { salt, hash: scryptSync(code, salt, 32).toString("hex") };
}
export function crewCodeMatches(code: unknown, stored: { salt: string; hash: string }): boolean {
  const c = String(code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) return false;
  const got = scryptSync(c, stored.salt, 32);
  const want = Buffer.from(stored.hash, "hex");
  return want.length === got.length && timingSafeEqual(got, want);
}

// ── Files ────────────────────────────────────────────────────────────

/** What a file is, read from its first bytes (its name and type are ignored). */
export function sniff(b: Uint8Array): "pdf" | "jpeg" | "png" | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 5) {
    const head = Buffer.from(b.subarray(0, 1024)).toString("latin1");
    if (head.includes("%PDF-")) return "pdf";
  }
  return null;
}

// Annotations that are only links, pop-ups, files or media: never printed on.
const NOT_DRAWN = new Set(["Link", "Popup", "FileAttachment", "Sound", "Movie", "Screen", "RichMedia", "3D", "Redact", "TrapNet", "PrinterMark"]);
const nums = (a: PDFArray | undefined, n: number): number[] | null => {
  if (!a || a.size() < n) return null;
  const out: number[] = [];
  for (let i = 0; i < n; i++) { const v = a.lookup(i); if (!(v instanceof PDFNumber)) return null; out.push(v.asNumber()); }
  return out.every(Number.isFinite) ? out : null;
};

/** What someone typed or drew on a page (filled-in fields, text boxes,
 *  stamps, a signature drawn in Acrobat or Preview) printed onto the page
 *  as it shows, so it stays when the annotations go. Returns how many. */
export function printAnnotations(doc: PDFDocument, page: PDFPage): number {
  const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
  if (!annots) return 0;
  const ctx = doc.context;
  const ops: string[] = [];
  for (let i = 0; i < annots.size(); i++) {
    try {
      const a = annots.lookupMaybe(i, PDFDict);
      if (!a) continue;
      const sub = a.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText() ?? "";
      if (NOT_DRAWN.has(sub)) continue;
      const flags = a.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0;
      if (flags & 2 || flags & 32) continue; // hidden, or not shown
      const ap = a.lookupMaybe(PDFName.of("AP"), PDFDict);
      if (!ap) continue;
      // The normal look; a checkbox or radio has one per state.
      let ref = ap.get(PDFName.of("N"));
      let n = ref ? ctx.lookup(ref) : undefined;
      if (n instanceof PDFDict && !(n instanceof PDFStream)) {
        const as = a.lookupMaybe(PDFName.of("AS"), PDFName);
        ref = as ? n.get(as) : undefined;
        n = ref ? ctx.lookup(ref) : undefined;
      }
      if (!(n instanceof PDFStream)) continue;
      const rect = nums(a.lookupMaybe(PDFName.of("Rect"), PDFArray), 4);
      const bbox = nums(n.dict.lookupMaybe(PDFName.of("BBox"), PDFArray), 4);
      if (!rect || !bbox) continue;
      const m = nums(n.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray), 6) ?? [1, 0, 0, 1, 0, 0];
      // The look's box after its own matrix, fitted to the annotation's place.
      const xs: number[] = [], ys: number[] = [];
      for (const [x, y] of [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]]) {
        xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]);
      }
      const [tx0, tx1, ty0, ty1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const [rx0, rx1, ry0, ry1] = [Math.min(rect[0], rect[2]), Math.max(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[1], rect[3])];
      if (tx1 - tx0 <= 0 || ty1 - ty0 <= 0 || rx1 - rx0 <= 0 || ry1 - ry0 <= 0) continue;
      const sx = (rx1 - rx0) / (tx1 - tx0), sy = (ry1 - ry0) / (ty1 - ty0);
      n.dict.set(PDFName.of("Type"), PDFName.of("XObject"));
      n.dict.set(PDFName.of("Subtype"), PDFName.of("Form"));
      const name = page.node.newXObject("Typed", ref instanceof PDFRef ? ref : ctx.register(n));
      const f = (v: number) => (Math.round(v * 10000) / 10000).toString();
      ops.push(`q ${f(sx)} 0 0 ${f(sy)} ${f(rx0 - tx0 * sx)} ${f(ry0 - ty0 * sy)} cm ${name.asString()} Do Q`);
    } catch { /* that one stays off; the rest still print */ }
  }
  if (!ops.length) return 0;
  // newXObject set the page's own drawing apart (q … Q); these go after it.
  page.node.addContentStream(ctx.register(ctx.stream(ops.join("\n"))));
  return ops.length;
}

/** A sent file rebuilt as a clean PDF: only its pages (a photo: one page),
 *  nothing that runs or links. Or why it can't be taken. */
export async function cleanToPdf(bytes: Uint8Array): Promise<{ pdf: Uint8Array; pages: number } | { error: string }> {
  if (!bytes.length) return { error: "That file is empty. Scan it again." };
  if (bytes.length > LIMITS.fileBytes) return { error: "That file is over 25 MB. Scan it again, or send fewer pages at once." };
  const kind = sniff(bytes);
  if (!kind) return { error: "Send a PDF or a photo (JPEG or PNG). That file is neither." };
  const out = await PDFDocument.create();
  if (kind === "pdf") {
    let src: PDFDocument;
    try { src = await PDFDocument.load(bytes, { updateMetadata: false }); }
    catch (e) {
      return { error: /encrypt/i.test(String((e as Error)?.message ?? e)) ? "That PDF has a password. Send it without one." : "That PDF couldn't be read. Scan it again." };
    }
    // Fields filled in a program that leaves drawing them to the reader: drawn now.
    try {
      const af = src.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
      if (af?.lookupMaybe(PDFName.of("NeedAppearances"), PDFBool)?.asBoolean()) src.getForm().updateFieldAppearances();
    } catch { /* the looks it has */ }
    // A file that only claims to be a PDF can't even be counted.
    let n = 0;
    try { n = src.getPageCount(); } catch { return { error: "That PDF couldn't be read. Scan it again." }; }
    if (!n) return { error: "That PDF has no pages." };
    if (n > LIMITS.pdfPages) return { error: `That PDF has ${n} pages; send ${LIMITS.pdfPages} or fewer at once.` };
    let pages;
    try { pages = await out.copyPages(src, src.getPageIndices()); }
    catch { return { error: "That PDF couldn't be read. Scan it again." }; }
    for (const pg of pages) {
      const { width, height } = pg.getSize();
      if (!(width > 0 && height > 0) || width > LIMITS.pagePoints || height > LIMITS.pagePoints) return { error: "A page in that PDF has an impossible size. Scan it again." };
      // Nothing that runs or links: annotations (links, form fields,
      // attachments) and page actions go, what they showed printed on first.
      printAnnotations(out, pg);
      pg.node.delete(PDFName.of("Annots"));
      pg.node.delete(PDFName.of("AA"));
      out.addPage(pg);
    }
  } else {
    let img;
    try { img = kind === "jpeg" ? await out.embedJpg(bytes) : await out.embedPng(bytes); }
    catch { return { error: "That photo couldn't be read. Take it again." }; }
    if (img.width > LIMITS.imagePixels || img.height > LIMITS.imagePixels) return { error: "That photo is too large. Take it again at a normal size." };
    // On a page its own shape, the long side 11 inches.
    const k = 792 / Math.max(img.width, img.height);
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    out.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  out.setProducer("Manufacturing OS");
  const pdf = await out.save();
  return { pdf, pages: out.getPageCount() };
}

// ── The log, and the counts ──────────────────────────────────────────

/** "unlock": a crew code given right (the page's first step); "view": the
 *  latest package built for someone in the field. Both need the log's
 *  newer kinds (20261210_package_return_events_view.sql); until that runs
 *  they're counted in this server's memory. */
export type EventKind = "send" | "bad_code" | "bad_crew_code" | "bad_file" | "limited" | "blocked" | "bot" | "unlock" | "view";
export interface ReturnEvent {
  ip_hash: string; kind: EventKind;
  org_id?: string | null; project_id?: string | null; link_id?: string | null; package_key?: string | null;
  bytes?: number; sender?: string | null; detail?: string | null;
}
const mem: Array<ReturnEvent & { at: number }> = [];
let noTable = false;
/** Kinds the log's table turns down (its older check, before the SQL that
 *  adds them): counted from this server's memory instead. */
const memOnly = new Set<EventKind>();
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /package_return_events/.test(e.message ?? "") && /does not exist|schema cache|not find/i.test(e.message ?? ""));

export async function recordEvent(e: ReturnEvent): Promise<void> {
  mem.push({ ...e, at: Date.now() });
  if (mem.length > 20_000) mem.splice(0, mem.length - 20_000);
  if (noTable) return;
  const { error } = await supabaseAdmin.from("package_return_events").insert({
    ip_hash: e.ip_hash, kind: e.kind, org_id: e.org_id ?? null, project_id: e.project_id ?? null, link_id: e.link_id ?? null,
    package_key: e.package_key ?? null, bytes: Math.max(0, Math.round(e.bytes ?? 0)), sender: e.sender ?? null, detail: e.detail?.slice(0, 300) ?? null,
  });
  if (missing(error)) { noTable = true; return; }
  if (error && (error.code === "23514" || /check constraint/i.test(error.message ?? ""))) { memOnly.add(e.kind); return; }
  // Now and then, the old rows go (90 days).
  if (Math.random() < 0.005) {
    void supabaseAdmin.from("package_return_events").delete().lt("created_at", new Date(Date.now() - 90 * DAY).toISOString()).then(() => undefined, () => undefined);
  }
}

type Where = Partial<Pick<ReturnEvent, "ip_hash" | "link_id" | "project_id" | "package_key">>;
/** How many events of these kinds in the last `ms` (a count: no rows
 *  read), and their bytes when asked (at most 1,000 rows; past that it's
 *  over any limit anyway, so it counts as the most). */
export async function tally(where: Where, kinds: EventKind[], ms: number, withBytes = false): Promise<{ n: number; bytes: number }> {
  const since = Date.now() - ms;
  // Kinds the table won't keep yet: from memory, with the rest from the table.
  const inMem = kinds.filter((k) => memOnly.has(k));
  if (inMem.length && !noTable) {
    const rest = kinds.filter((k) => !memOnly.has(k));
    const fromMem = memTally(where, inMem, since);
    if (!rest.length) return fromMem;
    const fromTable = await tally(where, rest, ms, withBytes);
    return { n: fromTable.n + fromMem.n, bytes: fromTable.bytes + fromMem.bytes };
  }
  if (!noTable) {
    const sinceIso = new Date(since).toISOString();
    let q = supabaseAdmin.from("package_return_events").select("id", { count: "exact", head: true }).in("kind", kinds).gte("created_at", sinceIso);
    for (const [k, v] of Object.entries(where)) if (v) q = q.eq(k, v);
    const { count, error } = await q;
    if (!error) {
      let bytes = 0;
      if (withBytes && (count ?? 0) > 0) {
        let b = supabaseAdmin.from("package_return_events").select("bytes").in("kind", kinds).gte("created_at", sinceIso).limit(1000);
        for (const [k, v] of Object.entries(where)) if (v) b = b.eq(k, v);
        const { data } = await b;
        const list = (data ?? []) as Array<{ bytes: number | null }>;
        bytes = list.length >= 1000 ? Number.MAX_SAFE_INTEGER / 4 : list.reduce((a, r) => a + Number(r.bytes ?? 0), 0);
      }
      return { n: count ?? 0, bytes };
    }
    if (missing(error)) noTable = true;
  }
  return memTally(where, kinds, since);
}
function memTally(where: Where, kinds: EventKind[], since: number): { n: number; bytes: number } {
  const rows = mem.filter((r) => r.at >= since && kinds.includes(r.kind) && Object.entries(where).every(([k, v]) => !v || (r as unknown as Record<string, unknown>)[k] === v));
  return { n: rows.length, bytes: rows.reduce((a, r) => a + (r.bytes ?? 0), 0) };
}

// ── The verdicts (pure: what the counts mean) ────────────────────────

export interface Tallies {
  ipBad1h: number;
  ipSends10m: number; ipSendsDay: number; ipBytesDay: number;
  linkSends1h: number; linkSendsDay: number;
  projectBytesDay: number;
  pending: number;
}
export interface Refusal { why: string; status: number; kind: "blocked" | "limited"; flood?: boolean }
/** Whether one more send of `bytes` may go in, given the counts. */
export function sendVerdict(t: Tallies, bytes: number): Refusal | null {
  if (t.ipBad1h >= LIMITS.badPerIpHour) return { why: "Too many failed tries from this network. Try again in an hour.", status: 429, kind: "blocked" };
  if (t.ipSends10m >= LIMITS.ipSends10m) return { why: "Too many sends from this network in a few minutes. Wait 10 minutes and try again.", status: 429, kind: "limited" };
  if (t.ipSendsDay >= LIMITS.ipSendsDay) return { why: "This network has sent the most it can today. Ask your project contact if more need to come in.", status: 429, kind: "limited" };
  if (t.ipBytesDay + bytes > LIMITS.ipBytesDay) return { why: "This network has sent the most it can today (by size). Ask your project contact.", status: 429, kind: "limited" };
  if (t.linkSends1h >= LIMITS.linkSendsHour || t.linkSendsDay >= LIMITS.linkSendsDay) return { why: "This sheet's QR has had too many sends. It's paused for now; the project team has been told.", status: 429, kind: "limited", flood: true };
  if (t.projectBytesDay + bytes > LIMITS.projectBytesDay) return { why: "This project has taken the most it can today. The project team has been told.", status: 429, kind: "limited", flood: true };
  if (t.pending >= LIMITS.pendingPerPackage) return { why: `This package has ${t.pending} scans waiting for the project team to review. Ask them to review before sending more.`, status: 429, kind: "limited" };
  return null;
}
/** Whether a crew code may be tried now, given the wrong tries so far. */
export function crewVerdict(ipWrong15m: number, projectWrong1h: number): Refusal | null {
  if (projectWrong1h >= LIMITS.crewTriesPerProjectHour) return { why: "The crew code is locked for an hour after too many wrong tries. Ask your project contact.", status: 429, kind: "blocked", flood: true };
  if (ipWrong15m >= LIMITS.crewTriesPerIp15m) return { why: "Too many wrong crew codes from this phone. Wait 15 minutes.", status: 429, kind: "blocked" };
  return null;
}

/** The counts one send is judged by. */
export async function sendTallies(ip: string, linkId: string, projectId: string, pending: number): Promise<Tallies> {
  const [bad, s10, sDay, lHour, lDay, pDay] = await Promise.all([
    tally({ ip_hash: ip }, ["bad_code", "bad_crew_code", "bad_file", "limited", "blocked", "bot"], HOUR),
    tally({ ip_hash: ip }, ["send"], 10 * MIN),
    tally({ ip_hash: ip }, ["send"], DAY, true),
    tally({ link_id: linkId }, ["send"], HOUR),
    tally({ link_id: linkId }, ["send"], DAY),
    tally({ project_id: projectId }, ["send"], DAY, true),
  ]);
  return { ipBad1h: bad.n, ipSends10m: s10.n, ipSendsDay: sDay.n, ipBytesDay: sDay.bytes, linkSends1h: lHour.n, linkSendsDay: lDay.n, projectBytesDay: pDay.bytes, pending };
}
/** A network blocked for failing too often (checked before anything else). */
export async function networkBlocked(ip: string): Promise<boolean> {
  return (await tally({ ip_hash: ip }, ["bad_code", "bad_crew_code", "bad_file", "limited", "blocked", "bot"], HOUR)).n >= LIMITS.badPerIpHour;
}
export async function crewTallies(ip: string, projectId: string): Promise<{ ip15m: number; project1h: number }> {
  const [a, b] = await Promise.all([tally({ ip_hash: ip }, ["bad_crew_code"], 15 * MIN), tally({ project_id: projectId }, ["bad_crew_code"], HOUR)]);
  return { ip15m: a.n, project1h: b.n };
}

// ── The crew code's lock ─────────────────────────────────────────────
// Tries fired together used to all read the same count, so all of them
// were checked and the lock never closed. With the database function
// package_crew_try (20261212_package_crew_try.sql) each try is counted and
// written down in one step, one at a time for a project, before its code is
// looked at. Until that SQL is run, the older path below still works.

let noCrewFn = false;
/** When each project's team was last told its code is locked (this server). */
const crewTold = new Map<string, number>();
const CREW_TOLD = "crew code locked: team told";
type CrewAsk = { ip: string; orgId: string; projectId: string; linkId: string; packageKey?: string | null; sender?: string | null; origin?: string };
interface CrewTry { ok: boolean; id: number | null; why: "ip" | "project" | null; busy: boolean; tell: boolean }

/** One try, counted by the database. Null: the function isn't there (or the
 *  log's table isn't), so the older path judges it. With `wrongId`: that
 *  try's code was wrong, and its row is kept as a wrong try. */
async function crewTry(a: CrewAsk, wrongId?: number): Promise<CrewTry | null> {
  if (noCrewFn || noTable) return null;
  try {
    const { data, error } = await supabaseAdmin.rpc("package_crew_try", {
      p_ip: a.ip, p_org: a.orgId, p_project: a.projectId, p_link: a.linkId, p_package: a.packageKey ?? null, p_sender: a.sender ?? null,
      p_ip_limit: LIMITS.crewTriesPerIp15m, p_project_limit: LIMITS.crewTriesPerProjectHour, ...(wrongId != null ? { p_wrong_id: wrongId } : {}),
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883" || /package_crew_try/.test(error.message ?? "")) noCrewFn = true;
      return null;
    }
    const d = data as Partial<CrewTry> | null;
    if (!d || typeof d.ok !== "boolean") return null;
    return { ok: d.ok, id: typeof d.id === "number" ? d.id : null, why: d.why === "ip" || d.why === "project" ? d.why : null, busy: d.busy === true, tell: d.tell === true };
  } catch { return null; }
}

/** The older path's notice: once an hour for a project, however many tries are refused. */
async function tellCrewLockOnce(a: CrewAsk): Promise<void> {
  if (Date.now() - (crewTold.get(a.projectId) ?? 0) < HOUR) return;
  if (crewTold.size > 5000) crewTold.clear();
  crewTold.set(a.projectId, Date.now());
  // Another server may have told them already: the log says so.
  if (!noTable) {
    const { count, error } = await supabaseAdmin.from("package_return_events").select("id", { count: "exact", head: true })
      .eq("project_id", a.projectId).eq("kind", "blocked").eq("detail", CREW_TOLD).gte("created_at", new Date(Date.now() - HOUR).toISOString());
    if (!error && (count ?? 0) > 0) return;
  }
  await recordEvent({ ip_hash: a.ip, org_id: a.orgId, project_id: a.projectId, link_id: a.linkId, package_key: a.packageKey ?? null, kind: "blocked", sender: a.sender ?? null, detail: CREW_TOLD });
  await tellCrewLock(a);
}

/** The crew code, when the project asks for one. Every step past the first
 *  look goes through it (the page's Continue, a send, the latest package, a
 *  blank to fill in), and every wrong try counts: 5 from one network waits
 *  15 minutes, 30 on a project in an hour locks the code for an hour and
 *  tells the team, once. Null: let them through (or no code is asked). */
export async function crewGate(a: {
  ip: string; orgId: string; projectId: string; linkId: string; packageKey?: string | null;
  crew: ReturnsSettings["crew"] | undefined; code: unknown; sender?: string | null;
  /** The request's origin: the team's email goes at once. */
  origin?: string;
}): Promise<{ why: string; status: number } | null> {
  if (!a.crew) return null;
  const wrong = { why: "That crew code isn't right. Ask your project contact for it.", status: 403 };
  // Counted and written down by the database first, one try at a time for
  // the project, then the code is looked at. A crew all opening at the start
  // of a shift can meet each other's tries still being checked: those wait
  // a moment and go again, and are never told to wait 15 minutes.
  let tried = await crewTry(a);
  for (let again = 0; tried && !tried.ok && tried.busy && again < 2; again += 1) {
    await new Promise((r) => setTimeout(r, 350));
    tried = await crewTry(a);
  }
  if (tried) {
    if (!tried.ok) {
      if (tried.tell) await tellCrewLock(a);
      if (tried.busy) return { why: "A lot of people are opening this at once. Wait a few seconds and try again.", status: 429 };
      const said = tried.why === "project" ? crewVerdict(0, LIMITS.crewTriesPerProjectHour) : crewVerdict(LIMITS.crewTriesPerIp15m, 0);
      return said ? { why: said.why, status: said.status } : wrong;
    }
    if (crewCodeMatches(a.code, a.crew)) {
      // Right: its row goes, so a crew's own tries never count against it.
      if (tried.id !== null) await supabaseAdmin.from("package_return_events").delete().eq("id", tried.id).then(() => undefined, () => undefined);
      return null;
    }
    const marked = tried.id !== null ? await crewTry(a, tried.id) : null;
    // The mark didn't land: the wrong try is still written down.
    if (!marked) await recordEvent({ ip_hash: a.ip, org_id: a.orgId, project_id: a.projectId, link_id: a.linkId, package_key: a.packageKey ?? null, kind: "bad_crew_code", sender: a.sender ?? null });
    if (marked?.tell) await tellCrewLock(a);
    return wrong;
  }
  // The older path (the SQL not run yet): count, look, then write it down.
  const t = await crewTallies(a.ip, a.projectId);
  const locked = crewVerdict(t.ip15m, t.project1h);
  if (locked) {
    // Refused at the project's lock: the team is told (once an hour), even
    // when a burst jumped past the count that used to tell them.
    if (locked.flood) await tellCrewLockOnce(a);
    return { why: locked.why, status: locked.status };
  }
  if (crewCodeMatches(a.code, a.crew)) return null;
  await recordEvent({ ip_hash: a.ip, org_id: a.orgId, project_id: a.projectId, link_id: a.linkId, package_key: a.packageKey ?? null, kind: "bad_crew_code", sender: a.sender ?? null });
  if (t.project1h + 1 >= LIMITS.crewTriesPerProjectHour) await tellCrewLockOnce(a);
  return wrong;
}

/** The team is told the crew code is locked. The lock holds whether or not this goes out. */
async function tellCrewLock(a: CrewAsk): Promise<void> {
  try {
    await tellTeam(a.orgId, a.projectId, {
      kind: "package_return_abuse", title: "Someone is guessing your crew code",
      body: `${LIMITS.crewTriesPerProjectHour} wrong crew codes in the last hour. The code is locked for an hour. If it isn't your crews, make a new code (the Plan tab, Packages, then ⋯ and QR security).`,
      link: `/projects/${a.projectId}?tab=plan`, actor: a.sender ?? undefined, origin: a.origin,
    });
  } catch { /* the lock holds either way; the next hour's refused try tells them */ }
}

/** Whether the latest package may be built for one more phone now. */
export async function buildVerdict(ip: string, linkId: string, projectId: string): Promise<{ why: string; status: number } | null> {
  const [a, b, c] = await Promise.all([
    tally({ ip_hash: ip }, ["view"], HOUR), tally({ link_id: linkId }, ["view"], HOUR), tally({ project_id: projectId }, ["view"], DAY),
  ]);
  if (a.n >= LIMITS.buildsPerIpHour) return { why: "This phone has opened the package many times this hour. Wait a while, or use the copy you have open.", status: 429 };
  if (b.n >= LIMITS.buildsPerLinkHour || c.n >= LIMITS.buildsPerProjectDay) return { why: "The package has been opened too many times from this QR for now. Try again in an hour, or ask your project contact.", status: 429 };
  return null;
}

// ── Looking (no log: a page view writes nothing) ─────────────────────

const views = new Map<string, number[]>();
/** Page views per network per minute, on this server. */
export function viewAllowed(ip: string): boolean {
  const now = Date.now();
  const list = (views.get(ip) ?? []).filter((t) => now - t < MIN);
  if (list.length >= LIMITS.viewsPerIpMinute) { views.set(ip, list); return false; }
  list.push(now);
  views.set(ip, list);
  if (views.size > 50_000) views.clear();
  return true;
}

// ── Telling the team ─────────────────────────────────────────────────

/** The project's controllers and owner, told about returns and abuse. */
export async function teamOf(orgId: string, projectId: string): Promise<{ uids: string[]; projectName: string }> {
  const [{ data: project }, { data: controllers }] = await Promise.all([
    supabaseAdmin.from("projects").select("name, owner_user_id").eq("id", projectId).maybeSingle(),
    supabaseAdmin.from("org_members").select("uid").eq("org_id", orgId).eq("status", "active").in("role", ["Admin", "DocCtrl"]),
  ]);
  const uids = [...new Set([...((controllers ?? []) as Array<{ uid: string }>).map((c) => c.uid), ...(project?.owner_user_id ? [String(project.owner_user_id)] : [])])];
  return { uids, projectName: String(project?.name ?? "the project") };
}
export async function tellTeam(orgId: string, projectId: string, n: { kind: string; title: string; body: string; link: string; actor?: string; metadata?: Record<string, unknown>; origin?: string }): Promise<void> {
  const { uids } = await teamOf(orgId, projectId);
  if (!uids.length) return;
  // The bell, and email for what needs the team (lib/emailPrefs), through
  // the one sender (lib/notify/sendNotices): one email per person per
  // package in PACKAGE_EMAIL_QUIET_MS, sent at once. The email sender
  // checks each person's own settings.
  const packageKey = typeof n.metadata?.packageKey === "string" ? n.metadata.packageKey : "";
  const sent = await sendNotices({
    db: supabaseAdmin,
    rows: uids.map((uid) => ({
      org_id: orgId, user_id: uid, kind: n.kind, title: n.title, body: n.body, link: n.link,
      resource_type: "project", resource_id: projectId, actor_name: n.actor ?? null, metadata: n.metadata ?? {},
    })),
    emailOf: emailEventFor(n.kind) ? teamEmails(orgId, uids) : () => null,
    mailFor: (_row, plain) => plain && { ...plain, metadata: { packageKey, kind: n.kind } },
    mailAnyway: true, quietMs: PACKAGE_EMAIL_QUIET_MS, quietBy: "packageKey", origin: n.origin,
    // Sent now, not at the next maintenance run. Waited for (a few seconds
    // at most): a call left running is cut off when the function ends.
    kick: async () => {
      const secret = process.env.CRON_SECRET;
      if (secret && n.origin) await fetch(`${n.origin}/api/notifications/send-queued`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(8_000) }).catch(() => undefined);
    },
  });
  await sent.mail;
}

/** How long one package's emails wait after the last: a crew sending a
 *  stack of forms is one email, not one a page. */
export const PACKAGE_EMAIL_QUIET_MS = 15 * 60_000;

/** The team's email addresses, by person (nobody's when they can't be read). */
async function teamEmails(orgId: string, uids: string[]): Promise<(uid: string) => string | null> {
  try {
    const { data } = await supabaseAdmin.from("org_members").select("uid, email").eq("org_id", orgId).eq("status", "active").in("uid", uids);
    const by = new Map(((data ?? []) as Array<{ uid: string; email: string | null }>).map((p) => [p.uid, (p.email ?? "").trim()] as const));
    return (uid) => by.get(uid) || null;
  } catch { return () => null; }
}

