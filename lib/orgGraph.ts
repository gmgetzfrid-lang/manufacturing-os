// lib/orgGraph.ts — the whole org as one graph.
//
// Assembles every entity the system knows into nodes and every persisted
// relationship into edges, for the Obsidian-style org graph page. Nothing
// here is inferred at render time — each edge is a row somewhere:
//
//   document ↔ asset      document_assets (drawing tag extraction + manual)
//   asset    → unit       assets.unit_code (Site Codebook) / assets.unit_id
//   document → unit       documents.unit_id (operational scope)
//   unit     → plant      units.plant_id
//   document → library    documents.library_id (toggled off by default)
//   project  ↔ document   project_documents (checkout + manual)
//   document ↔ document   document_related_resources (curated pins)
//   document ↔ document   document_supersessions (lineage)
//   document ↔ asset      entity_mentions (the text names it — with the quote)
//
// Reads are org-scoped and RLS-enforced (client supabase). Every list is
// capped and the truncation is reported, never silent.

import { supabase } from "@/lib/supabase";
import { folderUnitsFrom } from "@/lib/estate/settle";
import { loadCodebook, type Codebook } from "@/lib/codebook";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { forgetLoad } from "@/lib/warmLoads";
import { assetHref } from "@/lib/equipmentIdentity";
import { docReach, folderReach, reachSource, quietReach, rulesOver, indexRules, liveRules, livePairs, COVERS, COMPARES, type Reach, type AppliesRule } from "@/lib/estate/reach";
import { settingsFromRows } from "@/lib/estate/reachClient";
import { byPerson } from "@/lib/estate/ids";
import { shownRevision } from "@/lib/revisionShown";

export type GraphNodeType = "document" | "asset" | "unit" | "library" | "project" | "plant" | "plot" | "finding";

export type GraphEdgeType =
  | "tag"          // document ↔ asset
  | "unit"         // asset/document → unit, unit → plant
  | "library"      // document → library
  | "project"      // project ↔ document
  | "related"      // curated pin
  | "supersession"
  | "proposed"     // discovered, awaiting review — drawn as a ghost
  | "mention"      // the document's text names the equipment, quote attached
  | "flow"         // process flow: from FEEDS to (directional in meaning)
  | "plot"         // the asset is MARKED on this plot plan — spatial truth
  | "finding";     // a finding kept at a close-out → its equipment, unit, project

export interface GraphNode {
  id: string;            // namespaced: "doc:<id>", "asset:<id>", "cbunit:<code>", …
  type: GraphNodeType;
  label: string;
  sub?: string;          // secondary line for the info card
  /** Equipment: its type as a person or the codebook set it ("Heaters"). */
  category?: string;
  /** Equipment: its number in the registry ("1030.01"). */
  code?: string;
  href: string;          // where clicking through lands
  degree: number;        // filled during assembly
  /** A document's record facts, for hover cards and the Home map. */
  meta?: DocMeta;
  /** On the site map, a point that is a copy of a record drawn in a second
   *  place (equipment on two projects): the record's id. */
  ref?: string;
}

export interface DocMeta {
  status?: string;
  rev?: string;
  /** ISO time of the last change. */
  updatedAt?: string;
  /** Who has it checked out, when someone does. */
  checkedOutBy?: string;
  /** The folder it is filed in, in its library (none: the library's top). */
  folderId?: string;
  /** What it covers (lib/estate/reach): the whole site, another facility's
   *  for comparison, a unit, or equipment. */
  reach?: Reach;
  /** Where that was said, in words ("set on the Site Standards library"). */
  reachWhy?: string;
  /** The equipment types it governs, by its own, its folders' or its
   *  library's rules ("Exchangers"). */
  governs?: string[];
}

/** A folder in a library, as the library itself shows it. */
export interface GraphFolder {
  id: string;
  name: string;
  parentId: string | null;
  libraryId: string;
  /** A hand-set place among its neighbours (null: by name). */
  order: number | null;
}

export interface GraphEdge {
  a: string;             // node id
  b: string;             // node id
  type: GraphEdgeType;
  /** Why the two are linked, in one sentence — shown when a line is
   *  hovered or clicked and in the node's connections list. */
  why?: string;
}

export interface OrgGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Human-readable notes about anything that was capped. */
  truncations: string[];
  /** A read behind this graph failed (said in `truncations`): it is shown,
   *  but not kept as the site's map (loadSiteGraph). */
  partial?: boolean;
  /** Every library's folders, so the map draws a library the way the
   *  library itself is filed (owner, Dec 8: "its not showing all and
   *  showing some children as roots"). */
  folders?: GraphFolder[];
  /** Which equipment types a section, document or library governs. */
  rules?: AppliesRule[];
  /** Another facility's document paired with ours on the same topic. */
  compares?: Array<{ theirs: string; ours: string }>;
  /** The site's codebook as this graph read it (null when that read
   *  failed), so a screen that has the graph doesn't read it again. */
  codebook?: Codebook | null;
}

const DOC_CAP = 6000;
const ASSET_CAP = 2000;
const EDGE_PAGE = 1000;
const EDGE_CAP = 8000;

interface DocRow {
  id: string; document_number: string | null; title: string | null;
  /** The file name, and the original one when kept: a revision the old
   *  file-name reader cut out of a word is not shown (lib/revisionShown.ts). */
  name?: string | null; original_name?: string | null;
  library_id: string; unit_id: string | null;
  sheet_number: number | null; sheet_total: number | null;
  status?: string | null; rev?: string | null; revision?: string | null;
  updated_at?: string | null; checked_out_by_name?: string | null; checked_out_by?: string | null;
  collection_id?: string | null;
}
interface AssetRowLite {
  id: string; tag: string; code?: string | null; description: string | null;
  unit_code: string | null; unit_id: string | null; type_id?: string | null;
  /** "person" when someone chose the type (a folder mark); the codebook's
   *  automatic guess by tag letters does not group the map. */
  type_set?: string | null;
}

/** Page through a join table until exhausted or capped. */
/** fetchAllRows' result in the { data, error } shape the loaders read. */
async function asResult<T>(p: Promise<{ rows: T[]; error: string | null }>): Promise<{ data: T[]; error: { message: string } | null }> {
  const { rows, error } = await p;
  return { data: rows, error: error ? { message: error } : null };
}

async function pageRows<T>(
  table: string, select: string, orgId: string, cap: number,
): Promise<{ rows: T[]; capped: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < cap; from += EDGE_PAGE) {
    const { data, error } = await supabase
      .from(table).select(select)
      .eq("org_id", orgId)
      .range(from, Math.min(from + EDGE_PAGE, cap) - 1);
    if (error) {
      // Pre-migration tables (curated related) just contribute nothing.
      if (error.code === "42P01" || /does not exist/i.test(error.message)) return { rows, capped: false };
      throw new Error(error.message);
    }
    const batch = (data as T[]) ?? [];
    rows.push(...batch);
    if (batch.length < EDGE_PAGE) return { rows, capped: false };
  }
  return { rows, capped: true };
}

/** A link kept in estate_edges, as the graph reads it. */
type EstRow = { a: string; b: string; type: string; summary?: string | null; origin?: string | null };
const ESTATE_CAP = 50_000;
/** The database saying a table or a column isn't there yet (an org that
 *  never ran that update): nothing to read, and nothing to say. */
const notThereYet = (msg: string) => /does not exist|schema cache|could not find/i.test(msg);

/** Declared and resolved links (estate_edges), every row, not the first
 *  1,000. Optional: a database without the table gives none. A read that
 *  fails for another reason is tried once more, then reported (`failed`),
 *  so the map never shows fewer links without a word. */
async function readEstateEdges(orgId: string): Promise<{ rows: EstRow[]; failed: boolean; capped: boolean }> {
  const read = async (): Promise<{ rows: EstRow[]; error: string | null }> => {
    try {
      return await fetchAllRows<EstRow>((from, to) => supabase.from("estate_edges").select("a, b, type, summary, origin").eq("org_id", orgId).eq("status", "applied")
        .in("type", ["project_scope", "in_project", "belongs_to_unit", "about_asset", "tagged_to", "applies_to", COVERS, COMPARES]).order("id").range(from, to), ESTATE_CAP);
    } catch (e) {
      return { rows: [], error: e instanceof Error ? e.message : String(e) };
    }
  };
  let r = await read();
  if (r.error && !notThereYet(r.error)) r = await read();
  if (r.error) return { rows: [], failed: !notThereYet(r.error), capped: false };
  return { rows: r.rows, failed: false, capped: r.rows.length >= ESTATE_CAP };
}

/** A finding kept at a close-out review, as the graph draws it. */
type FindingRow = { id: string; project_id: string; kind: string; body: string; next_time: string | null; asset_id: string | null; asset_tag: string | null; unit_code: string | null; applies_to: string };

/** Findings kept at close-out reviews (project_findings, 20261115).
 *  Optional: none before that update, and none when the read fails. */
async function readFindings(orgId: string): Promise<FindingRow[]> {
  try {
    const { rows, error } = await fetchAllRows<FindingRow>((from, to) => supabase.from("project_findings")
      .select("id, project_id, kind, body, next_time, asset_id, asset_tag, unit_code, applies_to")
      .eq("org_id", orgId).eq("status", "kept").order("found_at", { ascending: false }).order("id").range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>);
    return error ? [] : rows;
  } catch { return []; }
}

export async function buildOrgGraph(orgId: string): Promise<OrgGraph> {
  const truncations: string[] = [];

  const [
    codebook,
    unitsRes, plantsRes, libsRes, projectsRes, docsRes, assetsRes,
    docAssets, projectDocs, related, supersessions, mentions, flows, plotPlansRes, kdocMirrors, foldersRes,
    estateRead, findings,
  ] = await Promise.all([
    loadCodebook(orgId).catch(() => null),
    supabase.from("units").select("id, name, code, plant_id").eq("org_id", orgId).eq("archived", false),
    supabase.from("plants").select("id, name, code").eq("org_id", orgId).eq("archived", false),
    supabase.from("libraries").select("id, name").eq("org_id", orgId).limit(300),
    supabase.from("projects").select("id, name, status").eq("org_id", orgId).limit(300),
    // Paged up to DOC_CAP (one read stops at 1,000 rows, silently). Archived
    // documents are out of the library's view, so out of the graph's too.
    asResult(fetchAllRows<DocRow>((from, to) => supabase.from("documents")
      .select("id, document_number, title, name, original_name:metadata->>original_name, library_id, unit_id, sheet_number, sheet_total, status, rev, revision, updated_at, checked_out_by, checked_out_by_name, collection_id")
      .eq("org_id", orgId).neq("status", "Archived")
      .order("updated_at", { ascending: false, nullsFirst: false }).order("id")
      .range(from, Math.min(to, DOC_CAP - 1)), DOC_CAP)),
    supabase.from("assets")
      .select("id, tag, code, description, unit_code, unit_id, type_id, type_set:metadata->>typeSetBy")
      .eq("org_id", orgId).eq("archived", false)
      .limit(ASSET_CAP),
    pageRows<{ document_id: string; asset_id: string }>(
      "document_assets", "document_id, asset_id", orgId, EDGE_CAP),
    pageRows<{ project_id: string; document_id: string }>(
      "project_documents", "project_id, document_id", orgId, EDGE_CAP),
    pageRows<{ document_id: string; target_document_id: string | null; kind: string }>(
      "document_related_resources", "document_id, target_document_id, kind", orgId, EDGE_CAP),
    pageRows<{ superseded_doc_id: string; replacement_doc_id: string }>(
      "document_supersessions", "superseded_doc_id, replacement_doc_id", orgId, EDGE_CAP),
    // The mention engine. A pre-migration org contributes nothing (pageRows
    // tolerates a missing table), which is exactly the right degradation:
    // fewer edges, never a broken page.
    pageRows<{ asset_id: string; document_id: string | null; knowledge_document_id: string | null }>(
      "entity_mentions", "asset_id, document_id, knowledge_document_id", orgId, EDGE_CAP),
    // Confirmed process flows — the plant's topology. A pre-migration org
    // contributes nothing (pageRows tolerates the missing table).
    pageRows<{ from_kind: string; from_ref: string; to_kind: string; to_ref: string; status: string }>(
      "process_flows", "from_kind, from_ref, to_kind, to_ref, status", orgId, EDGE_CAP),
    // Plot plans: spatial maps whose markers pin assets to a place. Each
    // plan is a node; each marker is an edge to the asset it pins.
    supabase.from("plot_plans").select("id, name, markers").eq("org_id", orgId).limit(300),
    // Knowledge documents aren't graph nodes; the CONTROLLED document they
    // mirror is. Without this map every mention found in an indexed PDF would
    // be dropped on the floor.
    // Set-aside (retired) entries belong to documents that left the library.
    asResult(fetchAllRows<{ id: string; source_document_id: string | null }>((from, to) => supabase.from("knowledge_documents")
      .select("id, source_document_id").eq("org_id", orgId)
      .not("source_document_id", "is", null).neq("status", "retired").order("id").range(from, to), 50_000)),
    // Every library's folders (the trash left out), so a library on the
    // map is filed the way the library is.
    (async () => {
      type F = { id: string; name: string; parent_id: string | null; library_id: string; sort_order?: number | null; deleted_at?: string | null };
      const read = (cols: string) => asResult(fetchAllRows<F>((from, to) => supabase.from("collections")
        .select(cols).eq("org_id", orgId).order("id").range(from, to) as unknown as PromiseLike<{ data: F[] | null; error: { message: string } | null }>, 20_000));
      const r = await read("id, name, parent_id, library_id, sort_order, deleted_at");
      // A database without the hand-order or trash columns yet: by name.
      return r.error ? read("id, name, parent_id, library_id") : r;
    })(),
    // The links and the findings need only the workspace: read with the
    // rest, not one after the other once these are back.
    readEstateEdges(orgId),
    readFindings(orgId),
  ]);

  // Documents and libraries are the core — a real error there is fatal. The
  // rest are optional feature areas: an org that never ran that feature's
  // migration gets a smaller graph, not a broken page.
  for (const r of [docsRes, libsRes]) {
    if (r.error) throw new Error(r.error.message);
  }
  const optional = <T,>(res: { data: unknown; error: { message: string } | null }): T[] => {
    if (res.error) return [];
    return (res.data as T[]) ?? [];
  };

  const folders: GraphFolder[] = optional<{ id: string; name: string; parent_id: string | null; library_id: string; sort_order?: number | null; deleted_at?: string | null }>(foldersRes)
    .filter((f) => !f.deleted_at)
    .map((f) => ({ id: f.id, name: f.name, parentId: f.parent_id, libraryId: f.library_id, order: typeof f.sort_order === "number" ? f.sort_order : null }));

  const docs = (docsRes.data as DocRow[]) ?? [];
  const libs = (libsRes.data as Array<{ id: string; name: string }>) ?? [];
  const assets = optional<AssetRowLite>(assetsRes);
  const typeNames = new Map<string, string>();
  if (assets.some((a) => a.type_id && a.type_set === "person")) {
    const { data: types } = await supabase.from("asset_types").select("id, name").eq("org_id", orgId);
    for (const t of (types as Array<{ id: string; name: string }> | null) ?? []) typeNames.set(t.id, t.name);
  }
  const units = optional<{ id: string; name: string; code: string | null; plant_id: string }>(unitsRes);
  const plants = optional<{ id: string; name: string; code: string | null }>(plantsRes);
  const projects = optional<{ id: string; name: string; status: string | null }>(projectsRes);

  if (docs.length === DOC_CAP) truncations.push(`Showing the ${DOC_CAP} most recently updated documents.`);
  if (assets.length === ASSET_CAP) truncations.push(`Showing the first ${ASSET_CAP} equipment items.`);
  if (docAssets.capped) truncations.push("Equipment-tag links capped - densest web shown.");
  if (projectDocs.capped) truncations.push("Project links capped.");

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();

  const L = (id: string) => nodes.get(id)?.label ?? id;
  const addEdge = (a: string, b: string, type: GraphEdgeType, why?: string) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return;
    const key = a < b ? `${a}|${b}|${type}` : `${b}|${a}|${type}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push(why ? { a, b, type, why } : { a, b, type });
    nodes.get(a)!.degree += 1;
    nodes.get(b)!.degree += 1;
  };

  // ── Nodes ──────────────────────────────────────────────────────────────
  for (const p of plants) {
    nodes.set(`plant:${p.id}`, {
      id: `plant:${p.id}`, type: "plant", label: p.name, sub: p.code ?? undefined,
      href: "/admin/scope", degree: 0,
    });
  }
  for (const u of units) {
    nodes.set(`unit:${u.id}`, {
      id: `unit:${u.id}`, type: "unit", label: u.name, sub: u.code ?? undefined,
      href: "/admin/assets", degree: 0,
    });
  }
  // Site Codebook units are the unit identity the registry actually browses
  // by ("20" = Crude Unit) — first-class nodes with a real hub page.
  for (const u of codebook?.units ?? []) {
    nodes.set(`cbunit:${u.code}`, {
      id: `cbunit:${u.code}`, type: "unit", label: u.label || `Unit ${u.code}`, sub: `Unit ${u.code}`,
      href: `/admin/assets?unit=${encodeURIComponent(u.code)}`, degree: 0,
    });
  }
  for (const l of libs) {
    nodes.set(`lib:${l.id}`, {
      id: `lib:${l.id}`, type: "library", label: l.name,
      href: `/documents/${l.id}`, degree: 0,
    });
  }
  for (const p of projects) {
    nodes.set(`proj:${p.id}`, {
      id: `proj:${p.id}`, type: "project", label: p.name, sub: p.status ?? undefined,
      href: `/projects/${p.id}`, degree: 0,
    });
  }
  for (const pp of optional<{ id: string; name: string; markers: unknown }>(plotPlansRes)) {
    nodes.set(`plot:${pp.id}`, {
      id: `plot:${pp.id}`, type: "plot", label: pp.name,
      href: `/plot-plans/${pp.id}`, degree: 0,
    });
  }
  for (const a of assets) {
    nodes.set(`asset:${a.id}`, {
      id: `asset:${a.id}`, type: "asset", label: a.tag, sub: a.description ?? undefined,
      category: a.type_id && a.type_set === "person" ? typeNames.get(a.type_id) : undefined,
      ...(a.code ? { code: a.code } : {}),
      href: assetHref(a), degree: 0,
    });
  }
  // Multi-sheet drawing sets are one document number across several rows —
  // labelled by number alone the graph shows "PID-1234" five times with no
  // way to tell sheet 2 from sheet 5. When a number repeats, carry the sheet
  // (or, failing that, the title) into the label itself.
  const numberCount = new Map<string, number>();
  for (const d of docs) {
    if (d.document_number) numberCount.set(d.document_number, (numberCount.get(d.document_number) ?? 0) + 1);
  }
  for (const d of docs) {
    const dupes = d.document_number ? (numberCount.get(d.document_number) ?? 0) > 1 : false;
    const sheet = d.sheet_number != null
      ? `Sh ${d.sheet_number}${d.sheet_total ? ` of ${d.sheet_total}` : ""}`
      : null;
    const label = d.document_number
      ? (dupes ? `${d.document_number} · ${sheet ?? (d.title || `…${d.id.slice(0, 4)}`)}` : d.document_number)
      : (d.title || "Document");
    nodes.set(`doc:${d.id}`, {
      id: `doc:${d.id}`, type: "document",
      label,
      sub: d.document_number ? (d.title ?? undefined) : undefined,
      href: `/documents/${d.library_id}?doc=${d.id}`, degree: 0,
      meta: {
        status: d.status ?? undefined,
        // "Rev esponse" was the old reader's guess from "Response" in the
        // file name: the map shows no revision there, like the library does.
        rev: shownRevision(d.rev ?? d.revision, d.original_name || d.name) ?? undefined,
        updatedAt: d.updated_at ?? undefined,
        checkedOutBy: d.checked_out_by ? (d.checked_out_by_name || "someone") : undefined,
        folderId: d.collection_id ?? undefined,
      },
    });
  }

  // ── Edges ──────────────────────────────────────────────────────────────
  for (const u of units) addEdge(`unit:${u.id}`, `plant:${u.plant_id}`, "unit", `${u.name} is part of ${L(`plant:${u.plant_id}`)}`);
  for (const a of assets) {
    if (a.unit_code) addEdge(`asset:${a.id}`, `cbunit:${a.unit_code}`, "unit", `The equipment registry files ${a.tag} under ${L(`cbunit:${a.unit_code}`)} (unit ${a.unit_code})`);
    if (a.unit_id) addEdge(`asset:${a.id}`, `unit:${a.unit_id}`, "unit", `The equipment registry files ${a.tag} under ${L(`unit:${a.unit_id}`)}`);
  }
  for (const d of docs) {
    if (d.unit_id) addEdge(`doc:${d.id}`, `unit:${d.unit_id}`, "unit", `The document's unit field says ${L(`unit:${d.unit_id}`)}`);
    addEdge(`doc:${d.id}`, `lib:${d.library_id}`, "library", `Filed in the ${L(`lib:${d.library_id}`)} library`);
  }
  for (const r of docAssets.rows) addEdge(`doc:${r.document_id}`, `asset:${r.asset_id}`, "tag", `${L(`asset:${r.asset_id}`)} is tagged on ${L(`doc:${r.document_id}`)}`);
  for (const r of projectDocs.rows) addEdge(`proj:${r.project_id}`, `doc:${r.document_id}`, "project", `${L(`doc:${r.document_id}`)} is listed in project ${L(`proj:${r.project_id}`)}`);

  // ── One Estate edges ──────────────────────────────────────────────────
  // Declared and resolved relationships with provenance (estate_edges):
  // project scope (project → unit / asset / document), documents in
  // projects, documents and folders linked to units. A folder's unit flows
  // to every document filed under it, so the graph draws a drawing in the
  // crude unit because its folder is, not only when a person set unit_id.
  // A pre-20261020 org contributes nothing.
  // Every row, not the first 1,000 (there are more than that).
  // Read with the others above (readEstateEdges), not after them.
  const estate = estateRead.rows;
  // The map never shows fewer links without saying so. First in the list:
  // it is the one to act on.
  if (estateRead.failed) truncations.unshift("Some links could not be read. Reload the page to try again.");
  if (estateRead.capped) truncations.push(`Showing the first ${ESTATE_CAP.toLocaleString("en-US")} links.`);

  // ── What each document covers (lib/estate/reach) ───────────────────────
  // A code, a standard or a safety document covers the whole site; another
  // facility's standard is for comparison. Neither belongs to a unit or a
  // piece of equipment, so a tie a machine drew for one (a word in its name
  // that is also a unit's name, a folder's unit, a tag in its text) is left
  // off; a tie a person made stands (owner, Dec 8: "the eps are applicable
  // everywhere and should probably just be tied to the site").
  const reachSet = settingsFromRows(estate);
  const libName = new Map(libs.map((l) => [l.id, l.name]));
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  const reachWorld = { libraries: libName, folderParent: new Map(folders.map((f) => [f.id, f.parentId])), settings: reachSet.settings };
  // A rule or a pair counts only while what it hangs on still covers what
  // it did when it was made (lib/estate/reach liveRules, livePairs): a
  // section moved to For comparison, or under a library that was, keeps
  // its rows in the database but must not go on governing.
  const folderLib = new Map(folders.map((f) => [f.id, f.libraryId]));
  const docAt = new Map(docs.map((d) => [d.id, d]));
  const reachOf = (subject: string): Reach | null => {
    if (subject.startsWith("lib:")) return folderReach(reachWorld, null, subject.slice(4)).reach;
    if (subject.startsWith("folder:")) { const lib = folderLib.get(subject.slice(7)); return lib ? folderReach(reachWorld, subject.slice(7), lib).reach : null; }
    if (subject.startsWith("doc:")) { const d = docAt.get(subject.slice(4)); return d ? docReach(reachWorld, { id: d.id, libraryId: d.library_id, folderId: d.collection_id }).reach : null; }
    return null;
  };
  const rules = liveRules(reachSet.rules, reachOf);
  const compares = livePairs(reachSet.compares, reachOf);
  // Indexed once, not again for each document.
  const rulesBy = indexRules(rules);
  const quiet = new Set<string>();
  for (const d of docs) {
    const n = nodes.get(`doc:${d.id}`);
    if (!n) continue;
    const r = docReach(reachWorld, { id: d.id, libraryId: d.library_id, folderId: d.collection_id });
    // Only a document that itself covers the whole site governs anything.
    const governs = r.reach !== "site" ? [] : rulesOver(reachWorld, rulesBy, { docId: d.id, folderId: d.collection_id, libraryId: d.library_id });
    n.meta = { ...n.meta, reach: r.reach, reachWhy: reachSource(r, { folder: (id) => folderName.get(id), library: (id) => libName.get(id) }), ...(governs.length ? { governs } : {}) };
    if (quietReach(r.reach)) quiet.add(n.id);
  }
  const machineTie = (a: string, b: string, origin?: string | null) => (quiet.has(a) || quiet.has(b)) && !byPerson(origin);
  for (const c of compares) addEdge(c.theirs, c.ours, "related", `${L(c.theirs)} (another facility's) is compared with our ${L(c.ours)}`);

  try {
    const parentOf = new Map<string, string | null>();
    for (const c of folders) parentOf.set(c.id, c.parentId);
    // A folder's unit: a person's link first, never whichever row came last.
    const folderUnit = new Map<string, string>([...folderUnitsFrom(estate).units].map(([fid, code]) => [fid, `cbunit:${code}`]));
    const folderProject = new Map<string, string>();
    const folderAsset = new Map<string, string>();
    // Standards and references a person said apply to a unit or equipment:
    // they are filed elsewhere, so the link reads "applies to", not "is in".
    const folderApplies = new Map<string, string[]>();
    for (const e of estate) {
      if (e.a.startsWith("folder:")) {
        const fid = e.a.slice(7);
        if (e.type === "applies_to") folderApplies.set(fid, [...(folderApplies.get(fid) ?? []), e.b]);
        if (e.type === "in_project" && e.b.startsWith("proj:")) folderProject.set(fid, e.b);
        if (e.type === "about_asset" && e.b.startsWith("asset:")) folderAsset.set(fid, e.b);
        continue;
      }
      if (!nodes.has(e.a) || !nodes.has(e.b)) continue;
      if (e.type === COVERS || e.type === COMPARES) continue;
      if (machineTie(e.a, e.b, e.origin) && e.type !== "project_scope" && e.type !== "in_project") continue;
      const why = e.summary ?? undefined;
      if (e.type === "project_scope" || e.type === "in_project") addEdge(e.a.startsWith("proj:") ? e.a : e.b, e.a.startsWith("proj:") ? e.b : e.a, "project", why);
      else if (e.type === "belongs_to_unit") addEdge(e.a, e.b, "unit", why);
      else if (e.type === "tagged_to") addEdge(e.a, e.b, "tag", why);
      else if (e.type === "applies_to") addEdge(e.a, e.b, "related", why ?? `${L(e.a)} applies to ${L(e.b)}`);
    }
    if (folderUnit.size || folderProject.size || folderAsset.size || folderApplies.size) {
      const nearest = (fid: string | null, map: Map<string, string>): string | null => {
        const seen = new Set<string>();
        let cur = fid;
        while (cur && !seen.has(cur)) { seen.add(cur); const hit = map.get(cur); if (hit) return hit; cur = parentOf.get(cur) ?? null; }
        return null;
      };
      for (const d of docs) {
        if (!d.collection_id) continue;
        const id = `doc:${d.id}`;
        if (!nodes.has(id)) continue;
        const p = nearest(d.collection_id, folderProject); if (p && nodes.has(p)) addEdge(p, id, "project", `${L(id)} is filed under a folder linked to project ${L(p)}`);
        // A site-wide or comparison document doesn't take its folder's unit
        // or equipment: the folder says where it's filed, not what it covers.
        if (quiet.has(id)) continue;
        const u = nearest(d.collection_id, folderUnit); if (u && nodes.has(u)) addEdge(id, u, "unit", `${L(id)} is filed under a folder linked to ${L(u)}`);
        const a = nearest(d.collection_id, folderAsset); if (a && nodes.has(a)) addEdge(id, a, "tag", `${L(id)} is filed in ${L(a)}'s folder`);
        // Every folder above it that applies to something passes that down.
        const seen = new Set<string>();
        for (let cur: string | null = d.collection_id; cur && !seen.has(cur); cur = parentOf.get(cur) ?? null) {
          seen.add(cur);
          for (const t of folderApplies.get(cur) ?? []) if (nodes.has(t)) addEdge(id, t, "related", `${L(id)} applies to ${L(t)}: its folder was marked as applying to it`);
        }
      }
    }
  } catch { /* estate edges are optional */ }
  for (const r of related.rows) {
    if (r.kind === "document" && r.target_document_id) {
      addEdge(`doc:${r.document_id}`, `doc:${r.target_document_id}`, "related", `Someone pinned ${L(`doc:${r.target_document_id}`)} as related to ${L(`doc:${r.document_id}`)}`);
    }
  }
  for (const r of supersessions.rows) {
    addEdge(`doc:${r.superseded_doc_id}`, `doc:${r.replacement_doc_id}`, "supersession", `${L(`doc:${r.superseded_doc_id}`)} is superseded by ${L(`doc:${r.replacement_doc_id}`)}`);
  }

  // Plot-plan markers: the spatial layer joins the web — an asset pinned on
  // a plan is an edge you can walk from the map to the place and back.
  for (const pp of optional<{ id: string; name: string; markers: unknown }>(plotPlansRes)) {
    const markers = Array.isArray(pp.markers) ? pp.markers : [];
    for (const mk of markers as Array<{ assetId?: string }>) {
      if (mk?.assetId) addEdge(`plot:${pp.id}`, `asset:${mk.assetId}`, "plot", `${L(`asset:${mk.assetId}`)} is pinned on plot plan ${pp.name}`);
    }
  }

  // Process flows: asset endpoints are registry uuids; unit endpoints are
  // Site Codebook unit CODES (the cbunit nodes above).
  const flowNodeId = (kind: string, ref: string) =>
    kind === "asset" ? `asset:${ref}` : `cbunit:${ref}`;
  for (const f of flows.rows) {
    if (f.status !== "confirmed") continue;
    addEdge(flowNodeId(f.from_kind, f.from_ref), flowNodeId(f.to_kind, f.to_ref), "flow", `${L(flowNodeId(f.from_kind, f.from_ref))} feeds ${L(flowNodeId(f.to_kind, f.to_ref))} (a confirmed process flow)`);
  }

  // Mentions. Drawn as their own edge type rather than folded into "tag",
  // because the two mean different things: a tag is a filing decision, a
  // mention is what the document actually says. Seeing them separately is
  // how you notice a standard that governs a vessel nobody ever tagged it to.
  const mirrorOf = new Map<string, string>();
  for (const k of optional<{ id: string; source_document_id: string | null }>(kdocMirrors)) {
    if (k.source_document_id) mirrorOf.set(k.id, k.source_document_id);
  }
  let unmappedMentions = 0;
  for (const m of mentions.rows) {
    const docId = m.document_id
      ?? (m.knowledge_document_id ? mirrorOf.get(m.knowledge_document_id) : undefined);
    if (!docId) { unmappedMentions += 1; continue; }
    // A code naming a tag in an example is not about that equipment.
    if (quiet.has(`doc:${docId}`)) continue;
    addEdge(`doc:${docId}`, `asset:${m.asset_id}`, "mention", `${L(`doc:${docId}`)} mentions ${L(`asset:${m.asset_id}`)} in its text`);
  }
  if (mentions.capped) truncations.push("Mention links capped - densest web shown.");
  if (unmappedMentions > 0) {
    // Honest about the gap: passages in knowledge-only PDFs have no
    // controlled document to attach to, so they can't be drawn here. The
    // equipment hub still shows them.
    truncations.push(
      `${unmappedMentions} mention${unmappedMentions === 1 ? "" : "s"} come from library-only ` +
      "documents with no controlled counterpart - see the equipment page for those.",
    );
  }

  // Findings kept at a close-out review (project_findings, 20261115): what a
  // job taught, tied to its equipment (by id, else by tag within its unit),
  // its unit, and the project it came from. None before that update.
  try {
    // Read with the others above (readFindings), not after them.
    if (findings.length) {
      const KIND: Record<string, string> = { problem: "Problem", lesson: "Lesson", material: "Material", missed_scope: "Missed scope" };
      const tagKeyOf = (t: string | null | undefined) => (t ?? "").replace(/\s*\(.*$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const byTag = new Map<string, AssetRowLite[]>();
      for (const a of assets) { const k = tagKeyOf(a.tag); if (k) byTag.set(k, [...(byTag.get(k) ?? []), a]); }
      for (const f of findings) {
        const id = `finding:${f.id}`;
        const body = f.body.length > 70 ? `${f.body.slice(0, 67)}…` : f.body;
        nodes.set(id, {
          id, type: "finding", label: `${KIND[f.kind] ?? "Finding"}: ${body}`,
          sub: [f.asset_tag, f.next_time ? `Next time: ${f.next_time}` : null].filter(Boolean).join(" · ") || undefined,
          href: `/projects/${f.project_id}`, degree: 0,
        });
        const proj = `proj:${f.project_id}`;
        const hits = byTag.get(tagKeyOf(f.asset_tag)) ?? [];
        // On its equipment only when it's about the equipment.
        const asset = f.applies_to !== "equipment" ? null : f.asset_id && nodes.has(`asset:${f.asset_id}`) ? `asset:${f.asset_id}`
          : (() => { const a = hits.find((x) => !f.unit_code || !x.unit_code || x.unit_code === f.unit_code); return a ? `asset:${a.id}` : null; })();
        if (asset) addEdge(id, asset, "finding", `Kept at the close-out of ${L(proj)}: about ${L(asset)}`);
        if (f.unit_code && (f.applies_to === "unit" || (f.applies_to === "equipment" && !asset))) addEdge(id, `cbunit:${f.unit_code}`, "finding", `Kept at the close-out of ${L(proj)} for ${L(`cbunit:${f.unit_code}`)}`);
        addEdge(proj, id, "finding", `Found on project ${L(proj)}`);
      }
    }
  } catch { /* pre-migration: no findings to draw */ }

  // Drop grouping nodes that connect nothing (a plant with no units, a
  // codebook unit with no equipment yet) — they'd float as noise. Documents,
  // assets and libraries stay even at degree 0: unlinked dots at the edge of
  // the universe are honest ("nothing links here yet"), same as Obsidian.
  for (const [id, n] of nodes) {
    if (n.degree === 0 && (n.type === "plant" || n.type === "unit" || n.type === "project")) {
      nodes.delete(id);
    }
  }

  return { nodes: [...nodes.values()], edges, truncations, codebook, folders, rules, compares, ...(estateRead.failed ? { partial: true } : {}) };
}

/** The key Home's map and the full map share the graph read under. */
export const siteGraphKey = (orgId: string) => `site-map:${orgId}`;

/** buildOrgGraph for the two maps' shared, kept read. A graph whose links
 *  could not be read is not kept: the next visit reads again, not the same
 *  short map for 10 minutes. */
export async function loadSiteGraph(orgId: string): Promise<OrgGraph> {
  const g = await buildOrgGraph(orgId);
  if (g.partial) forgetLoad(siteGraphKey(orgId));
  return g;
}
