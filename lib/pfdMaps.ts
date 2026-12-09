// lib/pfdMaps.ts — a unit's process flow, read off its process flow
// diagram by the app (lib/pfd), kept with what people said about it.
//
// Beta. A read is a set of claims ("E-102 feeds E-103", "E-101A has a normally
// closed bypass"), each with where on which sheet it was seen. The map
// shows them on a toggle labelled Unverified until people check them, one
// by one, against the drawing. Checking is for engineers, managers, admins
// and document control (pfd_can_verify in the SQL says the same). A flow
// checked right whose two ends are in the equipment registry also becomes
// a confirmed process flow (lib/processFlows), the one place the plant's
// confirmed flows live; checked wrong, a dismissed one, so no reader
// proposes it again.

import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { normalizeTag } from "@/lib/codebook";
import type { PfdBook, PfdBookBypass, PfdBookLink, PfdBookThing } from "@/lib/pfd/book";

export type PfdVerdict = "right" | "wrong";

/** What the map row keeps of the book: everything but the claims. */
export type PfdMapBook = Omit<PfdBook, "links" | "bypasses">;

export interface PfdMapRow {
  id: string;
  org_id: string;
  unit_code: string;
  document_id: string;
  version_id: string | null;
  revision: string | null;
  reader: string;
  book: PfdMapBook;
  status: "unverified" | "verified";
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
}

export interface PfdItemRow {
  id: string;
  map_id: string;
  org_id: string;
  key: string;
  kind: "link" | "bypass";
  data: PfdBookLink | PfdBookBypass;
  added: boolean;
  verdict: PfdVerdict | null;
  note: string | null;
  checked_by: string | null;
  checked_by_name: string | null;
  checked_at: string | null;
}

export interface UnitPfd { map: PfdMapRow; items: PfdItemRow[] }

const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

// ─── Who checks ─────────────────────────────────────────────────────────────

/** Engineers, managers, admins and document control check a read. */
export function canVerifyPfd(roles: ReadonlyArray<string | null | undefined>): boolean {
  return roles.some((r) => !!r && (r === "Admin" || r === "DocCtrl" || r === "Manager" || /^Engineer/.test(r)));
}

/** Who can check, in words, for everyone else. */
export const PFD_CHECKERS = "Engineers, managers, admins and document control";

// ─── Which documents are PFDs ───────────────────────────────────────────────

const PFD_WORDS = /\bPFDS?\b|PROCESS[\s_-]*FLOW|FLOW[\s_-]*DIAGRAM|FLOW[\s_-]*SHEET/i;

/** A document reads as a process flow diagram by its number, title or
 *  name, or by the drawing type the site's codebook gives its number. */
export function isPfdDoc(text: ReadonlyArray<string | null | undefined>, drawingTypeLabel?: string | null): boolean {
  return text.some((t) => !!t && PFD_WORDS.test(t)) || (!!drawingTypeLabel && PFD_WORDS.test(drawingTypeLabel));
}

// ─── Reading and saving ─────────────────────────────────────────────────────

/** Every map in the workspace with its claims. Null before the tables
 *  exist (the feature stays hidden until then). */
export async function loadPfdMaps(orgId: string): Promise<UnitPfd[] | null> {
  const { data: maps, error } = await supabase.from("pfd_maps").select("*").eq("org_id", orgId).order("updated_at", { ascending: false }).limit(200);
  if (error) { if (missing(error)) return null; throw new Error(error.message); }
  const rows = (maps as PfdMapRow[] | null) ?? [];
  if (!rows.length) return [];
  const { rows: items, error: e2 } = await fetchAllRows<PfdItemRow>((from, to) =>
    supabase.from("pfd_map_items").select("*").eq("org_id", orgId).order("id").range(from, to));
  if (e2) throw new Error(e2);
  const by = new Map<string, PfdItemRow[]>(rows.map((m) => [m.id, []]));
  for (const it of [...items].sort((a, b) => a.key.localeCompare(b.key))) by.get(it.map_id)?.push(it);
  return rows.map((map) => ({ map, items: by.get(map.id) ?? [] }));
}

/** Every claim on one map, paged (one request stops at 1,000 rows). */
async function mapItems(mapId: string): Promise<PfdItemRow[]> {
  const { rows, error } = await fetchAllRows<PfdItemRow>((from, to) =>
    supabase.from("pfd_map_items").select("*").eq("map_id", mapId).order("id").range(from, to));
  if (error) throw new Error(error);
  return rows;
}

/** The claims a book makes, keyed so a second read of the same drawing
 *  lands on the same rows. */
export function bookItems(book: PfdBook): Array<{ key: string; kind: "link" | "bypass"; data: PfdBookLink | PfdBookBypass }> {
  return [
    ...book.links.map((l) => ({ key: l.key, kind: "link" as const, data: l })),
    ...book.bypasses.map((b) => ({ key: b.key, kind: "bypass" as const, data: b })),
  ];
}

/** Save a read of a unit's PFD. A second read of the same document keeps
 *  what people already said about each claim it still makes; claims it no
 *  longer makes go unless someone checked them. */
export async function saveUnitPfd(input: {
  orgId: string; unitCode: string; documentId: string;
  versionId: string | null; revision: string | null;
  book: PfdBook; userId: string; userName: string | null;
}): Promise<UnitPfd> {
  const { links: _l, bypasses: _b, ...rest } = input.book;
  void _l; void _b;
  const now = new Date().toISOString();
  const { data: found, error: fe } = await supabase.from("pfd_maps").select("*")
    .eq("org_id", input.orgId).eq("unit_code", input.unitCode).eq("document_id", input.documentId).maybeSingle();
  if (fe) throw new Error(fe.message);
  let map: PfdMapRow;
  if (found) {
    const { data, error } = await supabase.from("pfd_maps").update({
      version_id: input.versionId, revision: input.revision, reader: input.book.reader, book: rest, updated_at: now,
    }).eq("id", (found as PfdMapRow).id).select("*").single();
    if (error) throw new Error(error.message);
    map = data as PfdMapRow;
  } else {
    const { data, error } = await supabase.from("pfd_maps").insert({
      org_id: input.orgId, unit_code: input.unitCode, document_id: input.documentId,
      version_id: input.versionId, revision: input.revision, reader: input.book.reader, book: rest,
      created_by: input.userId, created_by_name: input.userName,
    }).select("*").single();
    if (error) throw new Error(error.message);
    map = data as PfdMapRow;
  }

  const had = await mapItems(map.id);
  const old = new Map(had.map((r) => [r.key, r]));
  const fresh = bookItems(input.book);
  const keep = new Set(fresh.map((f) => f.key));
  const add = fresh.filter((f) => !old.has(f.key)).map((f) => ({ map_id: map.id, org_id: input.orgId, key: f.key, kind: f.kind, data: f.data }));
  for (let i = 0; i < add.length; i += 500) {
    const { error } = await supabase.from("pfd_map_items").insert(add.slice(i, i + 500));
    if (error) throw new Error(error.message);
  }
  // Claims still made: their evidence follows the new read.
  for (const f of fresh) {
    const o = old.get(f.key);
    if (!o || JSON.stringify(o.data) === JSON.stringify(f.data)) continue;
    const { error } = await supabase.from("pfd_map_items").update({ data: f.data }).eq("id", o.id);
    if (error) throw new Error(error.message);
  }
  const stale = [...old.values()].filter((o) => !keep.has(o.key) && !o.verdict && !o.added).map((o) => o.id);
  if (stale.length) {
    const { error } = await supabase.from("pfd_map_items").delete().in("id", stale);
    if (error) throw new Error(error.message);
  }
  const all = (await mapItems(map.id)).sort((a, b) => a.key.localeCompare(b.key));
  const status = all.length > 0 && all.every((i) => i.verdict) ? "verified" : "unverified";
  if (status !== map.status) {
    await supabase.from("pfd_maps").update({ status, verified_at: status === "verified" ? now : null }).eq("id", map.id);
    map = { ...map, status, verified_at: status === "verified" ? now : null };
  }
  return { map, items: all };
}

/** Say whether one claim is right, as checked against the drawing. When
 *  both ends of a flow are in the registry, the plant's process flows
 *  hear it too (assetOf: thing key to asset id). */
export async function checkPfdItem(pfd: UnitPfd, item: PfdItemRow, verdict: PfdVerdict | null, note: string | null, actor: {
  userId: string; userName: string | null; docName: string | null;
  assetOf: (thingKey: string) => string | null;
}): Promise<UnitPfd> {
  const now = new Date().toISOString();
  const { data, error } = await supabase.from("pfd_map_items").update({
    verdict, note: note?.trim() || null,
    checked_by: verdict ? actor.userId : null, checked_by_name: verdict ? actor.userName : null, checked_at: verdict ? now : null,
  }).eq("id", item.id).select("*").single();
  if (error) throw new Error(error.message);
  const items = pfd.items.map((i) => (i.id === item.id ? (data as PfdItemRow) : i));
  const status = items.length > 0 && items.every((i) => i.verdict) ? "verified" : "unverified";
  let map = pfd.map;
  if (status !== map.status) {
    const { error: me } = await supabase.from("pfd_maps").update({ status, verified_at: status === "verified" ? now : null, updated_at: now }).eq("id", map.id);
    if (!me) map = { ...map, status, verified_at: status === "verified" ? now : null };
  }
  // The plant's confirmed flows: a directed, normal flow between two
  // pieces of registry equipment.
  if (verdict && item.kind === "link") {
    const l = item.data as PfdBookLink;
    const from = actor.assetOf(l.from), to = actor.assetOf(l.to);
    if (from && to && from !== to && !l.undirected && !l.nc && !l.oos) {
      const { error: fe } = await supabase.from("process_flows").insert({
        org_id: map.org_id, from_kind: "asset", from_ref: from, to_kind: "asset", to_ref: to,
        label: l.stream ?? null, status: verdict === "right" ? "confirmed" : "dismissed", origin: "ai",
        evidence: { docName: actor.docName ?? undefined, note: `Checked on the PFD map${note?.trim() ? `: ${note.trim()}` : ""}` },
        created_by: actor.userId, created_by_name: actor.userName,
      });
      // Already decided there (a person drew it, or dismissed it): theirs stands.
      if (fe && fe.code !== "23505" && !missing(fe)) console.warn("process flow not recorded:", fe.message);
    }
  }
  return { map, items };
}

/** Take a read off the map (checkers). */
export async function removeUnitPfd(mapId: string): Promise<void> {
  const { error } = await supabase.from("pfd_maps").delete().eq("id", mapId);
  if (error) throw new Error(error.message);
}

// ─── Reading it back ────────────────────────────────────────────────────────

export interface PfdProgress { total: number; checked: number; right: number; wrong: number }

export function pfdProgress(items: ReadonlyArray<Pick<PfdItemRow, "verdict">>): PfdProgress {
  let right = 0, wrong = 0;
  for (const i of items) { if (i.verdict === "right") right++; else if (i.verdict === "wrong") wrong++; }
  return { total: items.length, checked: right + wrong, right, wrong };
}

/** "12 of 58 checked". */
export function progressWords(p: PfdProgress): string {
  return `${p.checked.toLocaleString("en-US")} of ${p.total.toLocaleString("en-US")} checked`;
}

/** The thing a key names: its tag ("E-101A"), else the drawing's note. */
export function thingName(book: Pick<PfdMapBook, "things">, key: string): string {
  const t = book.things.find((x) => x.key === key);
  if (t?.tag) return t.tag;
  if (t?.name) return t.name.length > 40 ? `${t.name.slice(0, 38)}…` : t.name;
  return key.replace(/^tag:/, "");
}

/** A claim in plain words: "E-102 feeds E-103 (FEED)". */
export function claimWords(book: Pick<PfdMapBook, "things">, item: Pick<PfdItemRow, "kind" | "data">): string {
  if (item.kind === "bypass") {
    const b = item.data as PfdBookBypass;
    return `${b.tag} has a normally closed bypass`;
  }
  const l = item.data as PfdBookLink;
  const a = thingName(book, l.from), b = thingName(book, l.to);
  const verb = l.undirected ? "is piped to" : l.nc ? "feeds, through a normally closed valve," : "feeds";
  return `${a} ${verb} ${b}${l.stream ? ` (${l.stream})` : ""}`;
}

/** Why the reader isn't sure of a claim, when it isn't. */
export function claimDoubt(item: Pick<PfdItemRow, "kind" | "data">): string | null {
  if (item.kind !== "link") return null;
  const l = item.data as PfdBookLink;
  if (l.undirected) return "No arrow on this line: which way it flows is not shown.";
  if (!l.sure) return "Part of this line has no arrow: the direction is the reader's best guess.";
  return null;
}

/** Equipment the drawing names, matched to the registry by tag. */
export function matchThings(things: ReadonlyArray<Pick<PfdBookThing, "key" | "tag">>, assets: ReadonlyArray<{ id: string; tag: string }>): Map<string, string> {
  const byTag = new Map<string, string>();
  for (const a of assets) if (a.tag) byTag.set(normalizeTag(a.tag), a.id);
  const out = new Map<string, string>();
  for (const t of things) if (t.tag) { const id = byTag.get(normalizeTag(t.tag)); if (id) out.set(t.key, id); }
  return out;
}

/** The flows to draw on the map: those between two pieces of registry
 *  equipment, not ones a person said are wrong. Record ids "asset:<id>". */
type Spot = readonly [number, number, number];
export function flowArcs(pfd: UnitPfd, assetOf: Map<string, string>): Array<{ key: string; a: string; b: string; color: string; checked: boolean; undirected: boolean; stream: string | null; at: { a?: Spot; b?: Spot } }> {
  const out: Array<{ key: string; a: string; b: string; color: string; checked: boolean; undirected: boolean; stream: string | null; at: { a?: Spot; b?: Spot } }> = [];
  // Where each piece is first drawn: sheet, then the middle of its tag.
  const spot = new Map<string, Spot>();
  for (const t of pfd.map.book.things) { const s = t.seen?.[0]; if (s) spot.set(t.key, [s.page, (s.box[0] + s.box[2]) / 2, (s.box[1] + s.box[3]) / 2]); }
  for (const it of pfd.items) {
    if (it.kind !== "link" || it.verdict === "wrong") continue;
    const l = it.data as PfdBookLink;
    if (l.nc || l.oos) continue;
    const a = assetOf.get(l.from), b = assetOf.get(l.to);
    if (!a || !b || a === b) continue;
    out.push({ key: `${pfd.map.id}:${it.key}`, a: `asset:${a}`, b: `asset:${b}`, color: l.color, checked: it.verdict === "right", undirected: l.undirected, stream: l.stream ?? null, at: { a: spot.get(l.from), b: spot.get(l.to) } });
  }
  return out;
}

/** Where each line of a unit's drawing ends up in its flow on the map:
 *  drawn (both ends its own equipment), or not, and why. The same rules
 *  as flowArcs, so the card says what the map shows. */
export interface FlowTally { links: number; drawn: number; wrong: number; shut: number; away: number; unknown: number }
export function flowTally(pfds: ReadonlyArray<UnitPfd>, assetOf: (pfd: UnitPfd) => Map<string, string>, own: ReadonlySet<string>): FlowTally {
  const t: FlowTally = { links: 0, drawn: 0, wrong: 0, shut: 0, away: 0, unknown: 0 };
  for (const p of pfds) {
    const A = assetOf(p);
    const seen = new Set<string>();
    for (const it of p.items) {
      if (it.kind !== "link") continue;
      t.links++;
      const l = it.data as PfdBookLink;
      if (it.verdict === "wrong") { t.wrong++; continue; }
      if (l.nc || l.oos) { t.shut++; continue; }
      const a = A.get(l.from), b = A.get(l.to);
      if (!a || !b || a === b) { t.unknown++; continue; }
      if (!own.has(a) || !own.has(b)) { t.away++; continue; }
      // One line per pair and way, as the map draws it.
      if (seen.has(`${a}>${b}`)) continue;
      seen.add(`${a}>${b}`);
      t.drawn++;
    }
  }
  return t;
}

/** The switch's hint: what's drawn, and why the rest isn't. */
export function flowTallyWords(t: FlowTally): string {
  const n = (x: number) => x.toLocaleString("en-US");
  const head = t.drawn === t.links ? `${n(t.links)} flows drawn.` : `${n(t.drawn)} of ${n(t.links)} lines drawn.`;
  const why = [
    t.shut ? `${n(t.shut)} closed or out of service` : "",
    t.away ? `${n(t.away)} to another unit` : "",
    t.unknown ? `${n(t.unknown)} to a tag not in the registry` : "",
    t.wrong ? `${n(t.wrong)} marked wrong` : "",
  ].filter(Boolean);
  return why.length ? `${head} Not drawn: ${why.join(", ")}.` : head;
}

/** What to check next: unchecked first, sure ones before guesses, in the
 *  order the drawing reads (sheet, then left to right). */
export function checkOrder(items: ReadonlyArray<PfdItemRow>): PfdItemRow[] {
  const seen = (i: PfdItemRow) => (i.data as PfdBookLink).seen?.[0];
  return [...items].sort((x, y) => {
    if (!!x.verdict !== !!y.verdict) return x.verdict ? 1 : -1;
    const sx = seen(x), sy = seen(y);
    if ((sx?.page ?? 0) !== (sy?.page ?? 0)) return (sx?.page ?? 0) - (sy?.page ?? 0);
    return (sx?.box[0] ?? 0) - (sy?.box[0] ?? 0) || x.key.localeCompare(y.key);
  });
}
