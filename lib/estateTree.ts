// lib/estateTree.ts — the estate as the tree people carry in their head.
//
//   Operating area (a codebook unit; a site's plants above them when the
//   org has them)
//     → equipment type ("Vessels / Drums", "Pumps", …)
//         → equipment (V-14)
//             → the drawings and documents about it
//     → documents tied to the area but to no equipment
//   Projects → their documents
//   Equipment with no operating area
//   Site-wide → by library: codes, standards, safety (lib/estate/reach)
//   For comparison → by library: other facilities' standards
//   Not placed yet → by library, in the library's own folders
//
// A thing has ONE place. A document tied to several pieces of equipment
// sits under the first; its other ties are drawn only when it is picked.
// Small groups are not split further: an area with eight pieces of
// equipment shows them directly, not under eight type headings. Pure.

import { EQUIPMENT_CATEGORIES } from "@/lib/drawingText";
import { compareFolders, naturalCompare } from "@/lib/folderOrder";

export interface TreeInNode { id: string; type: string; label: string; sub?: string; category?: string; meta?: { folderId?: string; reach?: string } }
export interface TreeInEdge { a: string; b: string; type: string }
export interface TreeNode {
  id: string; label: string; parentId: string | null;
  kind: "group" | "area" | "category" | "asset" | "project" | "document" | "library" | "folder"; graphId: string | null;
  /** Where it opens, when it isn't a record with its own page (a folder). */
  href?: string;
  /** What it is, when the kind alone doesn't say ("Site-wide documents"). */
  kindLabel?: string;
}
/** A folder in a library (lib/orgGraph GraphFolder). */
export interface TreeFolder { id: string; name: string; parentId: string | null; libraryId: string; order?: number | null }

/** A library's documents the way the library files them (owner, Dec 8:
 *  "its not showing all and showing some children as roots"): each folder
 *  a point under the folder it sits in, named with how many documents it
 *  holds however deep, and its documents under it. In the library's own
 *  order: hand-set places first, then counting order (1, 2 ... 10).
 *  Folders with nothing in them are left out unless `all`. A folder whose
 *  parent is gone, or that sits in a loop, shows at the top, never lost. */
export function folderTree(
  scope: string, libId: string,
  docs: Array<{ id: string; label: string; folderId?: string | null }>,
  folders: TreeFolder[],
  opts: { all?: boolean; scopeLabel?: string } = {},
): Array<TreeNode & { kindLabel?: string; why?: string }> {
  const mine = folders.filter((f) => f.libraryId === libId);
  const byId = new Map(mine.map((f) => [f.id, f]));
  const kids = new Map<string | null, TreeFolder[]>();
  for (const f of mine) {
    const p = f.parentId && f.parentId !== f.id && byId.has(f.parentId) ? f.parentId : null;
    const l = kids.get(p); if (l) l.push(f); else kids.set(p, [f]);
  }
  for (const l of kids.values()) l.sort((a, b) => compareFolders({ name: a.name, sortOrder: a.order }, { name: b.name, sortOrder: b.order }));
  const docsIn = new Map<string | null, typeof docs>();
  for (const d of docs) {
    const f = d.folderId && byId.has(d.folderId) ? d.folderId : null;
    const l = docsIn.get(f); if (l) l.push(d); else docsIn.set(f, [d]);
  }
  const total = new Map<string, number>();
  const count = (id: string, seen: Set<string>): number => {
    const known = total.get(id);
    if (known != null) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    let n = docsIn.get(id)?.length ?? 0;
    for (const k of kids.get(id) ?? []) n += count(k.id, seen);
    total.set(id, n);
    return n;
  };
  const out: Array<TreeNode & { kindLabel?: string; why?: string }> = [];
  const done = new Set<string>();
  const enc = encodeURIComponent;
  const putFolder = (f: TreeFolder, at: string, atName: string) => {
    if (done.has(f.id)) return;
    done.add(f.id);
    const n = count(f.id, new Set());
    if (!n && !opts.all) return;
    const id = `${scope}/f:${f.id}`;
    out.push({
      id, label: `${f.name} (${n.toLocaleString("en-US")})`, parentId: at, kind: "folder", graphId: null,
      kindLabel: "Folder", why: `${f.name} is filed in ${atName}`, href: `/documents/${enc(libId)}?folderId=${enc(f.id)}`,
    });
    putIn(f.id, id, f.name);
  };
  const putIn = (fid: string | null, at: string, atName: string) => {
    for (const f of kids.get(fid) ?? []) putFolder(f, at, atName);
    if (fid === null) for (const f of mine) putFolder(f, at, atName);   // in a loop: at the top
    for (const d of (docsIn.get(fid) ?? []).slice().sort((a, b) => naturalCompare(a.label, b.label))) {
      out.push({ id: d.id, label: d.label, parentId: at, kind: "document", graphId: d.id, why: `${d.label} is filed in ${atName}` });
    }
  };
  putIn(null, scope, opts.scopeLabel ?? "the library");
  return out;
}

const SPLIT_AT = 9;

/** What the equipment IS, read from its service name ("CRUDE HEATER"),
 *  before falling back to the tag's letters. Order matters: "REBOILER" is
 *  an exchanger, "PREHEATER" too, a "BOILER FEED PUMP" a pump. */
const BY_NAME: Array<[RegExp, string]> = [
  [/\bPUMPS?\b/, "Pumps"],
  [/\b(COMPRESSORS?|BLOWERS?|FANS?)\b/, "Compressors / Blowers"],
  [/\b(EXCHANGERS?|COOLERS?|CONDENSERS?|REBOILERS?|CHILLERS?|PREHEATERS?|AIR FIN|FIN FAN)\b/, "Exchangers"],
  [/\b(HEATERS?|FURNACES?|FIRED)\b/, "Heaters / Furnaces"],
  [/\bBOILERS?\b/, "Boilers"],
  [/\b(TOWERS?|COLUMNS?|STRIPPERS?|FRACTIONATORS?|ABSORBERS?|SCRUBBERS?|SPLITTERS?)\b/, "Towers / Columns"],
  [/\bTANKS?\b/, "Tanks"],
  [/\b(DRUMS?|VESSELS?|ACCUMULATORS?|SEPARATORS?|KO POT|KNOCK.?OUT|DESALTERS?|SETTLERS?|RECEIVERS?)\b/, "Vessels / Drums"],
  [/\b(FILTERS?|STRAINERS?|COALESCERS?)\b/, "Filters / Strainers"],
  [/\bREACTORS?\b/, "Reactors"],
  [/\b(MIXERS?|AGITATORS?)\b/, "Mixers / Agitators"],
];
/** The tag's letters, where they say one thing. */
const BY_PREFIX: Record<string, string> = {
  H: "Heaters / Furnaces", V: "Vessels / Drums", D: "Vessels / Drums", E: "Exchangers", P: "Pumps",
  K: "Compressors / Blowers", TK: "Tanks", R: "Reactors",
};

export function categoryOf(tag: string, name?: string | null, setType?: string | null): string {
  if (setType?.trim()) return setType.trim();
  const n = (name ?? "").toUpperCase();
  for (const [re, c] of BY_NAME) if (re.test(n)) return c;
  const m = tag.toUpperCase().match(/^([A-Z]{1,4})-?\d/);
  if (!m) return "Other equipment";
  const p = m[1];
  for (let k = p.length; k >= 1; k--) { const c = BY_PREFIX[p.slice(0, k)] ?? EQUIPMENT_CATEGORIES[p.slice(0, k)]; if (c) return c; }
  return "Other equipment";
}

/** The last tree built for a list of nodes: Home's map and its process
 *  flows both ask for the same graph's tree, and it is built once. The
 *  result is shared, so callers copy before they change anything. */
const built = new WeakMap<TreeInNode[], { edges: TreeInEdge[]; folders: TreeFolder[] | undefined; out: TreeNode[] }>();

export function buildEstateTree(nodes: TreeInNode[], edges: TreeInEdge[], folders?: TreeFolder[]): TreeNode[] {
  const had = built.get(nodes);
  if (had && had.edges === edges && had.folders === folders) return had.out;
  const out = buildTree(nodes, edges, folders);
  built.set(nodes, { edges, folders, out });
  return out;
}

function buildTree(nodes: TreeInNode[], edges: TreeInEdge[], folders?: TreeFolder[]): TreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: TreeNode[] = [];
  const placed = new Set<string>();
  const put = (n: TreeNode) => { out.push(n); if (n.graphId) placed.add(n.graphId); };

  // ── Operating areas: codebook units; a legacy unit with the same code or
  //    name is the same area. Plants above them when present.
  const areaOf = new Map<string, string>();               // any unit node id → area node id
  const cb = nodes.filter((n) => n.id.startsWith("cbunit:"));
  const legacy = nodes.filter((n) => n.type === "unit" && n.id.startsWith("unit:"));
  const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  for (const c of cb) areaOf.set(c.id, c.id);
  for (const u of legacy) {
    const same = cb.find((c) => norm(c.id.slice(7)) === norm(u.sub) || norm(c.label) === norm(u.label));
    areaOf.set(u.id, same ? same.id : u.id);
  }
  const plantOf = new Map<string, string>();
  for (const e of edges) if (e.type === "unit" && e.a.startsWith("unit:") && e.b.startsWith("plant:")) plantOf.set(areaOf.get(e.a) ?? e.a, e.b);
  const plants = nodes.filter((n) => n.type === "plant" && [...plantOf.values()].includes(n.id));
  for (const p of plants) put({ id: p.id, label: p.label, parentId: null, kind: "group", graphId: p.id });
  const areas = [...new Set(areaOf.values())].map((id) => byId.get(id)).filter((n): n is TreeInNode => !!n);
  for (const a of areas) put({ id: a.id, label: a.label, parentId: plantOf.get(a.id) ?? null, kind: "area", graphId: a.id });

  // ── Equipment → its area.
  const assets = nodes.filter((n) => n.type === "asset");
  const assetArea = new Map<string, string>();
  for (const e of edges) if (e.type === "unit" && e.a.startsWith("asset:")) { const ar = areaOf.get(e.b); if (ar && !assetArea.has(e.a)) assetArea.set(e.a, ar); }

  // ── Documents → one place: equipment, then area, then project, then library.
  const docAsset = new Map<string, string>(), docArea = new Map<string, string>(), docProject = new Map<string, string>(), docLib = new Map<string, string>();
  for (const e of edges) {
    const [d, o] = byId.get(e.a)?.type === "document" ? [e.a, e.b] : byId.get(e.b)?.type === "document" ? [e.b, e.a] : [null, null];
    if (!d || !o) continue;
    const ot = byId.get(o)?.type;
    if ((e.type === "tag" || e.type === "mention") && ot === "asset" && !docAsset.has(d)) docAsset.set(d, o);
    else if (e.type === "unit" && areaOf.has(o) && !docArea.has(d)) docArea.set(d, areaOf.get(o)!);
    else if (e.type === "project" && ot === "project" && !docProject.has(d)) docProject.set(d, o);
    else if (e.type === "library" && ot === "library" && !docLib.has(d)) docLib.set(d, o);
  }
  const docsUnder = new Map<string, string[]>();
  const under = (parent: string, d: string) => docsUnder.set(parent, [...(docsUnder.get(parent) ?? []), d]);
  const docs = nodes.filter((n) => n.type === "document");
  const ORPHAN = "__unplaced__", LOOSE = "__loose_equipment__", PROJ = "__projects__", SITEWIDE = "__sitewide__", COMPARE = "__compare__";
  for (const d of docs) {
    const a = docAsset.get(d.id);
    if (a) { under(a, d.id); continue; }
    const ar = docArea.get(d.id);
    if (ar) { under(`areadocs:${ar}`, d.id); continue; }
    const p = docProject.get(d.id);
    if (p) { under(p, d.id); continue; }
    // A code or standard covers the whole site, another facility's is for
    // comparison: neither is waiting to be placed.
    const lib = docLib.get(d.id);
    const reach = d.meta?.reach;
    const shelf = reach === "site" ? "site" : reach === "compare" ? "cmp" : "orphan";
    under(lib ? `${shelf}:${lib}` : shelf === "orphan" ? ORPHAN : `${shelf}:`, d.id);
  }

  // ── Inside each area: equipment by type (split only when large), then
  //    the area's own documents.
  const assetsBy = new Map<string, TreeInNode[]>();
  for (const a of assets) { const ar = assetArea.get(a.id) ?? LOOSE; assetsBy.set(ar, [...(assetsBy.get(ar) ?? []), a]); }
  const placeAssets = (parent: string, list: TreeInNode[]) => {
    if (list.length < SPLIT_AT) { for (const a of list) put({ id: a.id, label: a.label, parentId: parent, kind: "asset", graphId: a.id }); return; }
    const cats = new Map<string, TreeInNode[]>();
    for (const a of list) { const c = categoryOf(a.label, a.sub, a.category); cats.set(c, [...(cats.get(c) ?? []), a]); }
    for (const [c, l] of [...cats.entries()].sort((x, y) => y[1].length - x[1].length)) {
      const cid = `cat:${parent}:${c}`;
      put({ id: cid, label: `${c} (${l.length})`, parentId: parent, kind: "category", graphId: null });
      for (const a of l.sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true }))) put({ id: a.id, label: a.label, parentId: cid, kind: "asset", graphId: a.id });
    }
  };
  const placeDocs = (parent: string, list: string[], groupLabel: string | null) => {
    if (!list.length) return;
    let at = parent;
    if (groupLabel && list.length >= SPLIT_AT) { at = `docs:${parent}`; put({ id: at, label: `${groupLabel} (${list.length})`, parentId: parent, kind: "group", graphId: null }); }
    for (const d of list) { const n = byId.get(d)!; put({ id: d, label: n.label, parentId: at, kind: "document", graphId: d }); }
  };
  for (const a of areas) {
    placeAssets(a.id, assetsBy.get(a.id) ?? []);
    placeDocs(a.id, docsUnder.get(`areadocs:${a.id}`) ?? [], "Documents");
  }
  if ((assetsBy.get(LOOSE) ?? []).length) {
    put({ id: LOOSE, label: `Equipment with no operating area (${assetsBy.get(LOOSE)!.length})`, parentId: null, kind: "group", graphId: null });
    placeAssets(LOOSE, assetsBy.get(LOOSE)!);
  }
  for (const a of assets) placeDocs(a.id, docsUnder.get(a.id) ?? [], null);

  // ── Projects.
  const projects = nodes.filter((n) => n.type === "project");
  if (projects.length) {
    put({ id: PROJ, label: `Projects (${projects.length})`, parentId: null, kind: "group", graphId: null });
    for (const p of projects) { put({ id: p.id, label: p.label, parentId: PROJ, kind: "project", graphId: p.id }); placeDocs(p.id, docsUnder.get(p.id) ?? [], null); }
  }

  // ── Site-wide, For comparison and Not placed yet: each by library, in
  //    the library's own folders when they are known.
  const shelf = (prefix: string, groupId: string, name: string, kindLabel: string, loose: string[] = []) => {
    const libsIn = [...docsUnder.keys()].filter((k) => k.startsWith(`${prefix}:`) && k.length > prefix.length + 1);
    const looseHere = [...loose, ...(docsUnder.get(`${prefix}:`) ?? [])];
    const total = libsIn.reduce((s, k) => s + (docsUnder.get(k)?.length ?? 0), 0) + looseHere.length;
    if (!total) return;
    put({ id: groupId, label: `${name} (${total.toLocaleString("en-US")})`, parentId: null, kind: "group", graphId: null, kindLabel });
    for (const k of libsIn) {
      const libNode = k.slice(prefix.length + 1);
      const lib = byId.get(libNode);
      const libId = libNode.replace(/^lib:/, "");
      const gid = prefix === "orphan" ? `orphanlib:${libId}` : `${prefix}lib:${libId}`;
      put({ id: gid, label: lib?.label ?? "Library", parentId: groupId, kind: "library", graphId: null });
      const ids = docsUnder.get(k) ?? [];
      if (folders?.length) {
        const list = ids.map((d) => ({ id: d, label: byId.get(d)!.label, folderId: byId.get(d)!.meta?.folderId }));
        for (const t of folderTree(gid, libId, list, folders, { scopeLabel: lib?.label })) put(t);
      } else placeDocs(gid, ids, null);
    }
    for (const d of looseHere) put({ id: d, label: byId.get(d)!.label, parentId: groupId, kind: "document", graphId: d });
  };
  shelf("site", SITEWIDE, "Site-wide", "Site-wide documents");
  shelf("cmp", COMPARE, "For comparison", "Other facilities' documents, for comparison");
  shelf("orphan", ORPHAN, "Not placed yet", "Not placed yet", docsUnder.get(ORPHAN) ?? []);
  return out;
}
