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

// ─── On the map ─────────────────────────────────────────────────────────────

/** A tag the one way: "e-01" is "E-1" (leading zeros off its number). */
export function tagKey(tag: string): string {
  return normalizeTag(tag).replace(/^([A-Z]+-)0+(?=\d)/, "$1");
}
const tagLetters = (tag: string) => /^[A-Z]+/.exec(tagKey(tag))?.[0] ?? "";
const numKey = (n: string) => n.trim().toUpperCase().replace(/\s+/g, "");

/** Equipment the drawing names, matched to the registry by tag. */
export function matchThings(things: ReadonlyArray<Pick<PfdBookThing, "key" | "tag">>, assets: ReadonlyArray<{ id: string; tag: string }>): Map<string, string> {
  const byTag = new Map<string, string>();
  for (const a of assets) if (a.tag) byTag.set(tagKey(a.tag), a.id);
  const out = new Map<string, string>();
  for (const t of things) if (t.tag) { const id = byTag.get(tagKey(t.tag)); if (id) out.set(t.key, id); }
  return out;
}

/** A piece of the registry, as a drawing is matched to it: its equipment
 *  number ("1030.01") and its unit's code. */
export interface RegistryPiece { id: string; tag: string; code?: string | null; unit?: string | null }

/** The unit an equipment number names, on a site whose numbers start with
 *  their unit's code ("1030.01" is unit 10's), as most of each unit's
 *  numbers in the registry do. Null where the site doesn't number that way. */
export function numberUnits(site: ReadonlyArray<RegistryPiece>): (num: string | null | undefined) => string | null {
  const n = new Map<string, [number, number]>();
  for (const a of site) {
    if (!a.code || !a.unit) continue;
    const s = n.get(a.unit) ?? [0, 0];
    s[0]++;
    if (numKey(a.code).startsWith(a.unit)) s[1]++;
    n.set(a.unit, s);
  }
  const units = [...n].filter(([, [all, ok]]) => all >= 3 && ok >= 0.6 * all).map(([u]) => u).sort((a, b) => b.length - a.length);
  return (num) => {
    if (!num) return null;
    const k = numKey(num);
    return units.find((u) => k.startsWith(u) && /^\d/.test(k.slice(u.length))) ?? null;
  };
}

/** The words after TO, FROM or FM. in a note on the drawing: where its
 *  line goes or comes from ("PRODUCT TO STORAGE": STORAGE). */
function notePlace(note: string): string | null {
  const m = /\b(?:TO|FROM|FM)\.?\s+(.+)$/.exec(note.toUpperCase().replace(/\s+/g, " ").trim());
  return m ? m[1].trim() : null;
}
const NOTE_TAG = /^([A-Z]{1,3})-+(\d{1,4}[A-Z]{0,2})$/;
/** Instrument and control valve letters ("FV-101", "TV-102"): not equipment. */
const INSTRUMENT = /^(F|L|P|T|H|A)(V|CV|E|T|I|IC|RC|C|Y|S)$/;
/** The one piece of equipment a note names ("REFLUX FM. E-101"), if one. */
function noteTag(note: string): string | null {
  const place = notePlace(note);
  if (!place) return null;
  const tags = place.split(/[\s,]+/)
    .map((w) => NOTE_TAG.exec(w.replace(/[.;:]+$/, "")))
    .filter((m): m is RegExpExecArray => !!m && !INSTRUMENT.test(m[1]))
    .map((m) => `${m[1]}-${m[2]}`);
  return tags.length === 1 ? tags[0] : null;
}

/** What each piece on a unit's drawing is in the registry (thing key to
 *  registry id). By its tag among the unit's own equipment (the drawing's
 *  "E-1" is the registry's "E-01"); else by the equipment number the
 *  drawing's list gives it, where the registry has that number on a piece
 *  with the same letters; else another unit's: the piece with its tag in
 *  the unit its number names, or with no number, the one piece on the site
 *  with its tag. A piece whose number says it is this unit's, and that the
 *  unit doesn't have, is not in the registry: the drawing's V-105 (1010.05,
 *  a tower) is not the next unit's V-105 (a dryer). A note that names one
 *  piece ("REFLUX FM. E-101") is that piece. */
export function placeThings(things: ReadonlyArray<Pick<PfdBookThing, "key" | "tag" | "kind" | "name" | "number">>, unit: string, site: ReadonlyArray<RegistryPiece>, unitOf: (num: string | null | undefined) => string | null = numberUnits(site)): Map<string, string> {
  const own = new Map<string, string | null>(), inUnit = new Map<string, string | null>(), onSite = new Map<string, string | null>(), byNum = new Map<string, RegistryPiece | null>();
  const once = <V>(m: Map<string, V | null>, k: string, v: V) => { m.set(k, m.has(k) ? null : v); };
  for (const a of site) {
    if (!a.tag) continue;
    const k = tagKey(a.tag);
    if (a.unit === unit) once(own, k, a.id);
    if (a.unit) once(inUnit, `${a.unit}|${k}`, a.id);
    once(onSite, k, a.id);
    if (a.code) once(byNum, numKey(a.code), a);
  }
  // Two of the unit's pieces under one tag (a slip in the registry): the
  // one numbered the way the unit numbers that kind of piece, when the
  // unit mostly numbers it one way (exchangers under one number stem).
  const stem = (code?: string | null) => { const m = /^(.*\S)[.\-\s]+[^.\-\s]+$/.exec((code ?? "").trim()); return m ? numKey(m[1]) : null; };
  const shared = new Map<string, RegistryPiece[]>(), stems = new Map<string, Map<string, number>>();
  for (const a of site) {
    if (a.unit !== unit || !a.tag) continue;
    const k = tagKey(a.tag);
    shared.set(k, [...(shared.get(k) ?? []), a]);
    const st = stem(a.code);
    if (!st) continue;
    const L = tagLetters(a.tag), m = stems.get(L) ?? new Map<string, number>();
    m.set(st, (m.get(st) ?? 0) + 1);
    stems.set(L, m);
  }
  const tie = (k: string): string | null => {
    const m = stems.get(tagLetters(k));
    if (!m) return null;
    const total = [...m.values()].reduce((t, v) => t + v, 0);
    const [top, n] = [...m].sort((p, q) => q[1] - p[1])[0];
    if (n / total < 0.6) return null;
    const hit = (shared.get(k) ?? []).filter((a) => stem(a.code) === top);
    return hit.length === 1 ? hit[0].id : null;
  };
  const find = (tag: string, number: string | null | undefined): string | null => {
    const k = tagKey(tag);
    const mine = own.get(k);
    if (mine) return mine;
    const n = number ? byNum.get(numKey(number)) : null;
    if (n && tagLetters(n.tag) === tagLetters(tag)) return n.id;
    if (mine === null) { const t = tie(k); if (t) return t; }
    const u = unitOf(number);
    if (u === unit) return null;
    return (u ? inUnit.get(`${u}|${k}`) : onSite.get(k)) ?? null;
  };
  const out = new Map<string, string>();
  for (const t of things) {
    const tag = t.kind === "equipment" ? t.tag : t.name ? noteTag(t.name) : null;
    if (!tag) continue;
    const id = find(tag, t.kind === "equipment" ? t.number : null);
    if (id) out.set(t.key, id);
  }
  return out;
}

type Spot = readonly [number, number, number];
/** One line of a unit's flow on the map: between two of its pieces, or a
 *  piece and something outside the unit (a FlowEnd, by its id). `shut`:
 *  through a closed valve ("nc") or out of service ("oos"), drawn dotted
 *  and never run by the trace (drawn only where it's the one line a piece
 *  of the unit has). */
export interface FlowLine { key: string; a: string; b: string; color: string; checked: boolean; undirected: boolean; stream: string | null; at: { a?: Spot; b?: Spot }; shut?: "nc" | "oos" }
/** One of a unit's pieces with no line of its drawing, and what it stands
 *  by in the picture (owner, Dec 10: "you can not pull things out and
 *  stick them on the bottom"):
 *  - on the drawing, no line to it read: where the drawing has it (no `by`);
 *  - "spare": the spare of a pump that is drawn (the drawing shows the
 *    pump, not its spare): by that pump;
 *  - "same": the registry has it twice, the drawing once: by the one drawn;
 *  - "kind": not on the drawing: by the nearest tag of its kind on the flow
 *    (P-158 by P-157), a guess the words say is one;
 *  - "none": not on the drawing, and nothing of its kind is: in the
 *    picture, tied to nothing.
 *  `by`: the piece (or end) it stands by. `at`: where it, or that, is on
 *  the drawing. */
export interface FlowAlone { id: string; at: Spot | null; by?: string; why?: "spare" | "same" | "kind" | "none" }
/** Where each piece is first drawn: sheet, then the middle of its tag. */
function spotsOf(pfd: UnitPfd): Map<string, Spot> {
  const spot = new Map<string, Spot>();
  for (const t of pfd.map.book.things) { const s = t.seen?.[0]; if (s) spot.set(t.key, [s.page, (s.box[0] + s.box[2]) / 2, (s.box[1] + s.box[3]) / 2]); }
  return spot;
}
/** The flows between two pieces of registry equipment, not ones a person
 *  said are wrong. Record ids "asset:<id>". */
export function flowArcs(pfd: UnitPfd, assetOf: Map<string, string>): FlowLine[] {
  const out: FlowLine[] = [];
  const spot = spotsOf(pfd);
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

/** Something a unit's flow comes from or goes to outside its own
 *  equipment: a place a note on the drawing names ("PRODUCT TO STORAGE"),
 *  another unit's equipment, or equipment the registry doesn't have. It
 *  stands at the end of its line on the unit's flow, so the flow is whole
 *  from where it comes in to where it goes; a tap goes to it where the app
 *  knows it (owner, Dec 9: "if its comin from storage and going to storage
 *  or going to another unit the line should show it and there should be a
 *  link"). */
export interface FlowEnd {
  /** "end:<map id>:<thing key>", or "end:<map id>:asset:<id>". */
  id: string;
  /** A place a note names; another unit's equipment; equipment the
   *  registry doesn't have. */
  kind: "place" | "away" | "unknown";
  /** What the map names it: the drawing's note as written, or the tag and
   *  where it is ("V-201 · Water", "C-7 · not in the registry"). */
  label: string;
  /** What it is, in words, for its card. */
  line: string;
  /** Where a tap goes on the map: a unit ("cbunit:<code>") or a piece
   *  ("asset:<id>"). */
  goto: string | null;
  /** The page it opens when it has no point on the map to go to (a unit
   *  with nothing filed under it yet). */
  href: string | null;
  /** Storage (the note says so, or the unit it goes to is storage). */
  storage: boolean;
  /** Its tag, for equipment. */
  tag: string | null;
  /** What the drawing calls it. */
  name: string | null;
}

/** What it takes to draw a unit's flow whole. */
export interface FlowCtx {
  /** Thing key to registry id (placeThings). */
  assetOf: Map<string, string>;
  /** The unit's own equipment (registry ids). */
  own: ReadonlySet<string>;
  /** A piece of the registry by id: its tag and unit. */
  piece?: (id: string) => { tag: string; unit: string | null } | null;
  /** The site's units (code and name), to place a note ("TO STORAGE").
   *  `onMap` false: nothing is filed under it yet, so it has no point on
   *  the map (a tap opens its page instead). */
  units?: ReadonlyArray<{ code: string; label: string; onMap?: boolean }>;
  /** The unit an equipment number names (numberUnits). */
  numberUnit?: (num: string | null | undefined) => string | null;
}

/** A unit's short name: its letters in brackets ("Product Treater Unit
 *  (PTU)": PTU), else its name without brackets ("Air (Utility)": Air). */
export function unitShort(label: string): string {
  const ab = /\(([A-Z]{2,5})\)/.exec(label)?.[1];
  if (ab) return ab;
  return label.replace(/\s*\([^)]*\)/g, "").trim() || label;
}
const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
/** The unit on the site a note's place names: by its letters ("TO PTU"),
 *  its whole name ("TO STORAGE"), or its number ("TO UNIT 50"). Only when
 *  just one unit fits. */
function unitByPlace(place: string, units: ReadonlyArray<{ code: string; label: string }>, own: string): { code: string; label: string } | null {
  const P = plain(place), words = new Set(P.split(" "));
  const num = /\bUNIT\s+(\d+)\b/.exec(P)?.[1];
  const hits = units.filter((u) => {
    if (u.code === own) return false;
    if (num) return u.code === num;
    const ab = /\(([A-Z]{2,5})\)/.exec(u.label)?.[1];
    if (ab && words.has(ab)) return true;
    const name = plain(u.label.replace(/\([^)]*\)/g, " "));
    return !!name && (P === name || P === name.replace(/ UNIT$/, "") || `${P} UNIT` === name);
  });
  return hits.length === 1 ? hits[0] : null;
}
/** A note as the map shows it: single spaces, one dash in a tag. */
const tidyNote = (s: string) => s.replace(/\s+/g, " ").replace(/([A-Z])-{2,}(\d)/g, "$1-$2").trim();

/** Where each line of a unit's drawing ends up in its flow on the map. */
export interface FlowTally {
  links: number;
  /** Drawn: between the unit's pieces, or to something outside it. */
  drawn: number;
  /** Of those drawn, to or from something outside the unit's equipment. */
  out: number;
  /** Not drawn: through a closed valve or out of service. */
  shut: number;
  /** Drawn dotted: through a closed valve or out of service, and the one
   *  line a piece of the unit has (it joins the picture by it). */
  dotted: number;
  /** Not drawn: a person said it is wrong. */
  wrong: number;
  /** Not drawn: not joined to the unit's flow at all. */
  apart: number;
}

/** A unit's flow, whole: every open line of its drawing that is joined to
 *  its equipment (and a closed or out-of-service one where it's the only
 *  line a piece has), the outside ends those lines run to, where every
 *  line ended up, and the unit's pieces with no line, each with what it
 *  stands by in the picture (`alone`). */
export function unitFlow(pfd: UnitPfd, ctx: FlowCtx): { lines: FlowLine[]; ends: FlowEnd[]; tally: FlowTally; alone: FlowAlone[] } {
  const things = new Map(pfd.map.book.things.map((t) => [t.key, t]));
  const spot = spotsOf(pfd);
  const unit = pfd.map.unit_code;
  const unitName = (code: string) => ctx.units?.find((u) => u.code === code)?.label ?? `Unit ${code}`;
  const onMap = (code: string) => ctx.units?.find((u) => u.code === code)?.onMap !== false;
  const page = (code: string) => `/admin/assets?unit=${encodeURIComponent(code)}`;
  /** Where a unit is, in words: tap to go there, or open its page. */
  const there = (code: string) => onMap(code)
    ? "Tap to go there."
    : `Nothing is filed under ${unitShort(unitName(code))} yet, so it has no point on the map. Open shows the unit.`;
  const ends = new Map<string, FlowEnd>();
  const add = (e: FlowEnd) => { if (!ends.has(e.id)) ends.set(e.id, e); return e.id; };
  /** A line's end on the map: one of the unit's pieces, an outside end,
   *  or nothing (a note that names nothing). */
  const side = (key: string): string | null => {
    const id = ctx.assetOf.get(key);
    if (id && ctx.own.has(id)) return `asset:${id}`;
    const t = things.get(key);
    if (id) {
      const p = ctx.piece?.(id) ?? null;
      const tag = p?.tag ?? t?.tag ?? "?";
      const u = p?.unit ?? null;
      return add({
        id: `end:${pfd.map.id}:asset:${id}`, kind: "away", tag, name: t?.name ?? null, storage: false,
        label: u ? `${tag} · ${unitShort(unitName(u))}` : tag,
        line: `${u ? `${unitName(u)}'s equipment` : "Another unit's equipment"}. Tap to go to it.`,
        goto: `asset:${id}`, href: null,
      });
    }
    if (!t) return null;
    if (t.kind === "equipment") {
      if (!t.tag) return null;
      const u = ctx.numberUnit?.(t.number) ?? null;
      const other = u && u !== unit ? u : null;
      const what = [t.name, t.number].filter(Boolean).join(", ");
      return add({
        id: `end:${pfd.map.id}:${key}`, kind: "unknown", tag: t.tag, name: t.name, storage: false,
        label: other ? `${t.tag} · ${unitShort(unitName(other))}` : `${t.tag} · not in the registry`,
        line: other
          ? `On the drawing${what ? ` as ${what}` : ""}: ${unitName(other)}'s by its number, not in the equipment registry. ${there(other)}`
          : `On the drawing${what ? ` as ${what}` : ""}, not in the equipment registry.`,
        goto: other && onMap(other) ? `cbunit:${other}` : null,
        href: other ? page(other) : null,
      });
    }
    const note = tidyNote(t.name ?? "");
    if (!note) return null;
    const place = notePlace(note);
    const u = place ? unitByPlace(place, ctx.units ?? [], unit) : null;
    const storage = /\b(STORAGE|TANKS?|TANKAGE)\b/.test(place ?? note.toUpperCase()) || (!!u && /\b(storage|tank)/i.test(u.label));
    return add({
      id: `end:${pfd.map.id}:${key}`, kind: "place", tag: null, name: note, storage, label: note,
      line: u ? `The note names ${u.label}, unit ${u.code}. ${there(u.code)}` : "Named on the drawing. No unit on the site goes by that name.",
      goto: u && onMap(u.code) ? `cbunit:${u.code}` : null,
      href: u ? page(u.code) : null,
    });
  };

  const tally: FlowTally = { links: 0, drawn: 0, out: 0, shut: 0, dotted: 0, wrong: 0, apart: 0 };
  const cand: Array<{ it: PfdItemRow; l: PfdBookLink; a: string; b: string }> = [];
  const closed: Array<{ it: PfdItemRow; l: PfdBookLink; a: string; b: string; shut: "nc" | "oos" }> = [];
  for (const it of pfd.items) {
    if (it.kind !== "link") continue;
    tally.links++;
    if (it.verdict === "wrong") { tally.wrong++; continue; }
    const l = it.data as PfdBookLink;
    const a = side(l.from), b = side(l.to);
    if (l.nc || l.oos) {
      if (!a || !b || a === b) tally.shut++;
      else closed.push({ it, l, a, b, shut: l.nc ? "nc" : "oos" });
      continue;
    }
    if (!a || !b || a === b) { tally.apart++; continue; }
    cand.push({ it, l, a, b });
  }
  // Joined to the unit: in one run, either way, with its own equipment.
  const root = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (root.has(r) && root.get(r) !== r) r = root.get(r)!; root.set(x, r); return r; };
  for (const c of cand) { const ra = find(c.a), rb = find(c.b); if (ra !== rb) root.set(ra, rb); }
  const joined = new Set<string>();
  for (const c of cand) for (const x of [c.a, c.b]) if (x.startsWith("asset:")) joined.add(find(x));
  const lines: FlowLine[] = [], used = new Set<string>(), pair = new Set<string>(), spotOf = new Map<string, Spot>();
  const draw = ({ it, l, a, b }: { it: PfdItemRow; l: PfdBookLink; a: string; b: string }, shut?: "nc" | "oos") => {
    tally.drawn++;
    if (!a.startsWith("asset:") || !b.startsWith("asset:")) tally.out++;
    // One line per pair and way, as the map draws it.
    if (pair.has(`${a}>${b}`)) return;
    pair.add(`${a}>${b}`);
    used.add(a); used.add(b);
    const sa = spot.get(l.from), sb = spot.get(l.to);
    if (sa && !spotOf.has(a)) spotOf.set(a, sa);
    if (sb && !spotOf.has(b)) spotOf.set(b, sb);
    lines.push({ key: `${pfd.map.id}:${it.key}`, a, b, color: l.color, checked: it.verdict === "right", undirected: l.undirected, stream: l.stream ?? null, at: { a: sa, b: sb }, ...(shut ? { shut } : {}) });
  };
  for (const c of cand) {
    if (!joined.has(find(c.a))) { tally.apart++; continue; }
    draw(c);
  }
  // A closed or out-of-service line, where it's the one line a piece of
  // the unit has: drawn (dotted), so that piece stands in the picture by
  // it, not off on its own (owner, Dec 9: "it all needs to be a whole").
  const lone = new Set(closed.flatMap((c) => [c.a, c.b]).filter((x) => x.startsWith("asset:") && !used.has(x)));
  for (const c of closed) {
    if (!lone.has(c.a) && !lone.has(c.b)) { tally.shut++; continue; }
    tally.dotted++;
    draw(c, c.shut);
  }
  // The unit's pieces with no line, each inside the picture by something
  // (FlowAlone; owner, Dec 10: "you can not pull things out and stick them
  // on the bottom"): where the drawing has it; by its pump (a spare the
  // sheet doesn't show); by the one drawn (the registry has it twice); by
  // the nearest tag of its kind on the flow (not on the drawing: a guess).
  const onSheet = new Map<string, Spot | null>();
  for (const [key, id] of ctx.assetOf) {
    if (!ctx.own.has(id)) continue;
    const k = `asset:${id}`;
    if (!onSheet.get(k)) onSheet.set(k, spot.get(key) ?? null);
  }
  const tagOf = (k: string) => ctx.piece?.(k.slice(6))?.tag ?? null;
  // What a piece can stand by: the unit's pieces on the flow, and the
  // equipment on its drawing that isn't in the registry (not another
  // unit's), each by its tag.
  const kin: Array<{ id: string; tag: string }> = [];
  for (const k of used) {
    const t = k.startsWith("asset:") ? tagOf(k) : ends.get(k)?.kind === "unknown" && !ends.get(k)!.href ? ends.get(k)!.tag : null;
    if (t) kin.push({ id: k, tag: t });
  }
  kin.sort((a, b) => natural.compare(a.tag, b.tag));
  const drawnBy = new Map<string, string>();
  for (const x of kin) if (!drawnBy.has(tagStem(x.tag))) drawnBy.set(tagStem(x.tag), x.id);
  const alone: FlowAlone[] = [];
  for (const id of ctx.own) {
    const k = `asset:${id}`;
    if (used.has(k)) continue;
    if (onSheet.has(k)) { alone.push({ id: k, at: onSheet.get(k) ?? null }); continue; }
    const t = tagOf(k), twin = t ? drawnBy.get(tagStem(t)) : undefined;
    if (twin) { alone.push({ id: k, at: spotOf.get(twin) ?? null, by: twin, why: /\d[A-Z]$/i.test(t!.trim()) ? "spare" : "same" }); continue; }
    const by = t ? nearestOfKind(t, kin) : null;
    alone.push(by ? { id: k, at: spotOf.get(by) ?? null, by, why: "kind" } : { id: k, at: null, why: "none" });
  }
  return { lines, ends: [...ends.values()].filter((e) => used.has(e.id)), tally, alone };
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** A tag without its spare's letter, in one form: "P-0101A", "P 101" and
 *  "P-101" are all "P101". */
const tagStem = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(\d)[A-Z]$/, "$1").replace(/(^|[A-Z])0+(\d)/g, "$1$2");
/** A tag's letters and number: "P-0158A" is ["P", 158]. */
const tagParts = (t: string): [string, number] | null => {
  const m = /^([A-Z]+)(\d+)/.exec(t.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  return m ? [m[1], Number(m[2])] : null;
};
/** Of the pieces in `kin` (sorted by tag), the one with the same letters
 *  and the nearest number (on a tie, the lower): P-158 stands by P-157.
 *  Null when none has its letters. */
function nearestOfKind(tag: string, kin: ReadonlyArray<{ id: string; tag: string }>): string | null {
  const me = tagParts(tag);
  if (!me) return null;
  let best: { id: string; d: number; n: number } | null = null;
  for (const x of kin) {
    const p = tagParts(x.tag);
    if (!p || p[0] !== me[0]) continue;
    const d = Math.abs(p[1] - me[1]);
    if (!best || d < best.d || (d === best.d && p[1] < best.n)) best = { id: x.id, d, n: p[1] };
  }
  return best?.id ?? null;
}

/** Where the lines of a unit's drawings ended up, all its reads together. */
export function flowTally(pfds: ReadonlyArray<UnitPfd>, ctxOf: (pfd: UnitPfd) => FlowCtx): FlowTally {
  const t: FlowTally = { links: 0, drawn: 0, out: 0, shut: 0, dotted: 0, wrong: 0, apart: 0 };
  for (const p of pfds) {
    const x = unitFlow(p, ctxOf(p)).tally;
    t.links += x.links; t.drawn += x.drawn; t.out += x.out; t.shut += x.shut; t.dotted += x.dotted; t.wrong += x.wrong; t.apart += x.apart;
  }
  return t;
}

/** The switch's hint: what's drawn, and why the rest isn't. */
export function flowTallyWords(t: FlowTally): string {
  const n = (x: number) => x.toLocaleString("en-US");
  const head = t.drawn === t.links ? `All ${n(t.links)} lines drawn` : `${n(t.drawn)} of ${n(t.links)} lines drawn`;
  const out = t.out ? `${n(t.out)} of them to or from storage, other units or equipment not in the registry` : "";
  const dot = t.dotted ? `${n(t.dotted)}${out ? "" : " of them"} closed or out of service, drawn dotted` : "";
  const of = [out, dot].filter(Boolean);
  const why = [
    t.shut ? `${n(t.shut)} ${t.dotted ? "more " : ""}closed or out of service` : "",
    t.wrong ? `${n(t.wrong)} marked wrong` : "",
    t.apart ? `${n(t.apart)} not joined to the unit` : "",
  ].filter(Boolean);
  return `${head}${of.length ? `, ${of.join("; ")}` : ""}.${why.length ? ` Not drawn: ${why.join(", ")}.` : ""}`;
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
