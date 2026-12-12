"use client";

// The site map's process flows (Beta): which units have a PFD on file,
// the maps read off them, the flows to draw for the units whose switch is
// on, and the hover line each unit gets.

import React from "react";
import type { OrgGraph } from "@/lib/orgGraph";
import { buildEstateTree } from "@/lib/estateTree";
import { parseDrawingNumber, type Codebook } from "@/lib/codebook";
import { sharedLoad, lastLoaded, keepLoaded, forgetLoad } from "@/lib/warmLoads";
import { flowTally, isPfdDoc, loadPfdMaps, numberUnits, placeThings, unitFlow, type FlowAlone, type FlowCtx, type FlowEnd, type FlowLine, type FlowTally, type RegistryPiece, type UnitPfd } from "@/lib/pfdMaps";
import { pfdHoverLine, type PfdDocRef } from "./PfdFlow";
import { pfdJobs, PFD_SHOWN_KEY } from "@/lib/pfd/readJob";

const SHOWN_KEY = PFD_SHOWN_KEY;

function readShown(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []); } catch { return new Set(); }
}

/** How sure a piece with no line is of where it stands: on a drawing,
 *  then by its pump, by the one drawn, by the nearest of its kind, then
 *  tied to nothing; one with a spot before one without. */
const SURE = { spare: 1, same: 2, kind: 3, none: 4 } as const;
/** A unit's pieces with no line on any of its drawings, each once, by the
 *  surest of its drawings. One with a line on another of them is none. */
function lineless(fs: ReadonlyArray<{ lines: FlowLine[]; alone: FlowAlone[] }>): { alone: FlowAlone[] } {
  const used = new Set(fs.flatMap((f) => f.lines.flatMap((l) => [l.a, l.b])));
  const rank = (a: FlowAlone) => (a.at ? 0 : 10) + (a.why ? SURE[a.why] : 0);
  const alone = new Map<string, FlowAlone>();
  for (const f of fs) for (const a of f.alone) { const had = alone.get(a.id); if (!used.has(a.id) && (!had || rank(a) < rank(had))) alone.set(a.id, a); }
  return { alone: [...alone.values()] };
}

/** Each unit's document lists, worked out once per graph and codebook
 *  (the card asks on every render). */
type DocLists = Map<string, { pfd: PfdDocRef[]; other: PfdDocRef[] }>;
const DOC_LISTS = new WeakMap<object, { codebook: Codebook | undefined; lists: DocLists }>();
function docListsOf(units: object, codebook: Codebook | undefined): DocLists {
  let e = DOC_LISTS.get(units);
  if (!e || e.codebook !== codebook) { e = { codebook, lists: new Map() }; DOC_LISTS.set(units, e); }
  return e.lists;
}

/** Where a read's things are in the registry, kept by its book. */
const PLACED = new WeakMap<object, { site: object; at: Map<string, string> }>();
function placedOf(m: UnitPfd, site: { pieces: RegistryPiece[]; numberUnit: ReturnType<typeof numberUnits> }): Map<string, string> {
  const had = PLACED.get(m.map.book);
  if (had && had.site === site) return had.at;
  const at = placeThings(m.map.book.things, m.map.unit_code, site.pieces, site.numberUnit);
  PLACED.set(m.map.book, { site, at });
  return at;
}

export function useUnitPfds(orgId: string | null, graph: OrgGraph | undefined, codebook: Codebook | undefined) {
  // The last read shows at once on a return to Home (lib/warmLoads keeps
  // it), then a fresh one lands behind it. Null: the tables aren't there
  // yet (the feature stays hidden). A read that fails is not that: it is
  // tried once more on its own, then said, with a way to try again.
  const key = orgId ? `pfd-maps:${orgId}` : null;
  const [got, setGot] = React.useState<{ key: string; v: UnitPfd[] | null } | null>(null);
  const maps = got && got.key === key ? got.v : lastLoaded<UnitPfd[] | null>(key);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [tries, setTries] = React.useState(0);
  const [shown, setShownSet] = React.useState<Set<string>>(() => (typeof window === "undefined" ? new Set() : readShown()));
  React.useEffect(() => {
    if (!orgId || !key) return;
    let alive = true;
    let timer = 0;
    const read = (again: boolean) => {
      sharedLoad(key, () => loadPfdMaps(orgId), { maxAgeMs: 15_000 }).then(
        (m) => { if (alive) { setGot({ key, v: m }); setFailed(null); } },
        () => { if (!alive) return; if (again) timer = window.setTimeout(() => read(false), 2000); else setFailed(key); },
      );
    };
    read(true);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [orgId, key, tries]);
  const retry = React.useCallback(() => { setFailed(null); setTries((n) => n + 1); }, []);
  /** Change the maps on screen and what's kept for the next visit. */
  const setMaps = React.useCallback((f: (ms: UnitPfd[]) => UnitPfd[]) => {
    if (!key) return;
    setGot((g) => {
      const v = f((g && g.key === key ? g.v : lastLoaded<UnitPfd[] | null>(key)) ?? []);
      keepLoaded(key, v); forgetLoad(key);
      return { key, v };
    });
  }, [key]);

  /** The unit whose drawing is being read now, if one of this workspace's. */
  const readingUnit = React.useSyncExternalStore(pfdJobs.subscribe,
    () => { const j = pfdJobs.get().job; return j && j.orgId === orgId ? j.unit : null; }, () => null);
  const setShown = React.useCallback((code: string, on: boolean) => {
    setShownSet((s) => {
      const x = new Set(s);
      if (on) x.add(code); else x.delete(code);
      try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...x])); } catch { /* kept for this visit */ }
      return x;
    });
  }, []);

  // One lookup of the graph's points, for everything below.
  const nodeById = React.useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);

  // Each unit's equipment, and its drawings: those filed under it (a unit
  // link, or its place in the library tree), else the unit that holds most
  // of the equipment tagged on it. A PFD that names one pump of the next
  // unit over is not that unit's PFD.
  const units = React.useMemo(() => {
    const out = new Map<string, { assets: Array<{ id: string; tag: string }>; docs: Set<string> }>();
    if (!graph) return out;
    const byId = nodeById;
    const unit = (code: string) => { let u = out.get(code); if (!u) { u = { assets: [], docs: new Set() }; out.set(code, u); } return u; };
    const assetUnit = new Map<string, string>();
    for (const e of graph.edges) {
      if (e.type === "unit" && e.a.startsWith("asset:") && e.b.startsWith("cbunit:")) {
        const code = e.b.slice(7);
        assetUnit.set(e.a, code);
        unit(code).assets.push({ id: e.a.slice(6), tag: byId.get(e.a)?.label ?? "" });
      }
    }
    const filed = new Map<string, Set<string>>();
    const tagged = new Map<string, Map<string, number>>();
    const file = (doc: string, code: string) => { let f = filed.get(doc); if (!f) { f = new Set(); filed.set(doc, f); } f.add(code); };
    for (const e of graph.edges) {
      const [d, o] = e.a.startsWith("doc:") ? [e.a, e.b] : e.b.startsWith("doc:") ? [e.b, e.a] : [null, null];
      if (!d || !o) continue;
      if (o.startsWith("cbunit:")) file(d, o.slice(7));
      else if ((e.type === "tag" || e.type === "mention") && assetUnit.has(o)) {
        const code = assetUnit.get(o)!;
        let t = tagged.get(d); if (!t) { t = new Map(); tagged.set(d, t); }
        t.set(code, (t.get(code) ?? 0) + 1);
      }
    }
    try {
      const tree = buildEstateTree(graph.nodes, graph.edges, graph.folders);
      const parent = new Map(tree.map((t) => [t.id, t.parentId]));
      for (const t of tree) {
        if (t.kind !== "document" || !t.graphId) continue;
        for (let p = t.parentId, k = 0; p && k < 40; p = parent.get(p) ?? null, k++) {
          if (p.startsWith("cbunit:")) { file(t.graphId, p.slice(7)); break; }
        }
      }
    } catch { /* the edges above still say */ }
    for (const [d, codes] of filed) for (const c of codes) unit(c).docs.add(d);
    for (const [d, t] of tagged) {
      if (filed.has(d)) continue;
      const most = Math.max(...t.values());
      for (const [c, n] of t) if (n === most) unit(c).docs.add(d);
    }
    return out;
  }, [graph, nodeById]);

  // The registry as a drawing is matched to it: each piece's tag, number
  // and unit; and the site's units, to place a note ("TO STORAGE").
  const site = React.useMemo(() => {
    const unitOf = new Map<string, string>();
    for (const e of graph?.edges ?? []) if (e.type === "unit" && e.a.startsWith("asset:") && e.b.startsWith("cbunit:")) unitOf.set(e.a, e.b.slice(7));
    const pieces: RegistryPiece[] = [];
    const byId = new Map<string, RegistryPiece>();
    for (const n of graph?.nodes ?? []) {
      if (n.type !== "asset") continue;
      const p: RegistryPiece = { id: n.id.slice(6), tag: n.label, code: n.code ?? null, unit: unitOf.get(n.id) ?? null };
      pieces.push(p); byId.set(p.id, p);
    }
    // Every unit in the codebook, so a note names one with nothing filed
    // under it yet ("TO STORAGE") too: those have no point on the map.
    const onMap = new Set((graph?.nodes ?? []).filter((n) => n.id.startsWith("cbunit:")).map((n) => n.id.slice(7)));
    const unitList = codebook?.units?.length
      ? codebook.units.map((u) => ({ code: u.code, label: u.label || `Unit ${u.code}`, onMap: onMap.has(u.code) }))
      : [...onMap].map((code) => ({ code, label: (graph?.nodes ?? []).find((n) => n.id === `cbunit:${code}`)?.label ?? `Unit ${code}`, onMap: true }));
    return { pieces, byId, units: unitList, numberUnit: numberUnits(pieces) };
  }, [graph, codebook]);

  // Each unit's document lists are worked out once (the card asks on every
  // render).
  const docsFor = React.useCallback((code: string): { pfd: PfdDocRef[]; other: PfdDocRef[] } => {
    const lists = docListsOf(units, codebook);
    const had = lists.get(code);
    if (had) return had;
    const u = units.get(code);
    if (!u || !graph) return { pfd: [], other: [] };
    const pfd: PfdDocRef[] = [], other: PfdDocRef[] = [];
    const byId = nodeById;
    for (const d of u.docs) {
      const n = byId.get(d);
      if (!n) continue;
      const ref: PfdDocRef = { id: d.slice(4), label: n.label.replace(/ \([\d,]+\)$/, ""), title: n.sub ?? null, rev: n.meta?.rev ?? null };
      const typeLabel = codebook ? parseDrawingNumber(n.label, codebook)?.drawingTypeLabel ?? null : null;
      (isPfdDoc([n.label, n.sub], typeLabel) ? pfd : other).push(ref);
    }
    const by = (a: PfdDocRef, b: PfdDocRef) => a.label.localeCompare(b.label, "en", { numeric: true });
    const out = { pfd: pfd.sort(by), other: other.sort(by) };
    lists.set(code, out);
    return out;
  }, [units, graph, codebook, nodeById]);

  // Each drawing's pieces in the registry: by tag in the unit, by the
  // equipment number on the drawing, then another unit's (lib/pfdMaps
  // placeThings). Worked out once per read.
  // A verdict gives a map a new object but the same book: its places are
  // not worked out again.
  const placed = React.useMemo(() => new Map((maps ?? []).map((m) => [m, placedOf(m, site)])), [maps, site]);
  const assetOf = React.useCallback((pfd: UnitPfd): Map<string, string> =>
    placed.get(pfd) ?? placeThings(pfd.map.book.things, pfd.map.unit_code, site.pieces, site.numberUnit), [placed, site]);

  const pfdsFor = React.useCallback((code: string) => (maps ?? []).filter((m) => m.map.unit_code === code), [maps]);
  /** The unit's own equipment (registry ids): its flow's pieces; a line
   *  to anything else ends at an outside end. */
  const owns = React.useMemo(() => new Map([...units].map(([code, u]) => [code, new Set(u.assets.map((a) => a.id))])), [units]);
  const ownOf = React.useCallback((code: string): ReadonlySet<string> => owns.get(code) ?? new Set<string>(), [owns]);

  /** What a read's flow is drawn with: its pieces in the registry, the
   *  unit's own equipment, and the site's units. */
  const flowCtx = React.useCallback((pfd: UnitPfd): FlowCtx => ({
    assetOf: assetOf(pfd), own: ownOf(pfd.map.unit_code),
    piece: (id) => { const p = site.byId.get(id); return p ? { tag: p.tag, unit: p.unit ?? null } : null; },
    units: site.units, numberUnit: site.numberUnit,
  }), [assetOf, ownOf, site]);

  /** A unit's flow, whole: its lines (between its pieces, and out to
   *  storage, other units and equipment not in the registry), those
   *  outside ends, where each line of its drawings ended up, and its
   *  pieces with no line, each with what it stands by. */
  const unitFlowFor = React.useCallback((code: string): { lines: FlowLine[]; ends: FlowEnd[]; tally: FlowTally; alone: FlowAlone[] } => {
    const lines: FlowLine[] = [], ends: FlowEnd[] = [];
    const mine = (maps ?? []).filter((m) => m.map.unit_code === code);
    const flowsOf = mine.map((m) => unitFlow(m, flowCtx(m)));
    for (const f of flowsOf) { lines.push(...f.lines); ends.push(...f.ends); }
    return { lines, ends, tally: flowTally(mine, flowCtx), ...lineless(flowsOf) };
  }, [maps, flowCtx]);

  /** The flows of the units whose switch is on, whole. */
  const flows = React.useMemo(() => {
    const lines: FlowLine[] = [], ends: FlowEnd[] = [], alone: FlowAlone[] = [];
    const byUnit = new Map<string, Array<ReturnType<typeof unitFlow>>>();
    for (const m of maps ?? []) if (shown.has(m.map.unit_code)) {
      const f = unitFlow(m, flowCtx(m));
      lines.push(...f.lines); ends.push(...f.ends);
      byUnit.set(m.map.unit_code, [...(byUnit.get(m.map.unit_code) ?? []), f]);
    }
    for (const fs of byUnit.values()) alone.push(...lineless(fs).alone);
    return { lines, ends, alone };
  }, [maps, shown, flowCtx]);

  /** The hover card's lines, by record id: a unit says whether it has a
   *  PFD and how far its map is checked; a piece on a shown flow says what
   *  flows in and out of it; an outside end says what it is. */
  const hoverLines = React.useMemo(() => {
    const m = new Map<string, string[]>();
    if (maps === null || maps === undefined) return m;
    for (const code of units.keys()) {
      const line = code === readingUnit ? "Process flow (Beta): reading its PFD now" : pfdHoverLine(pfdsFor(code), docsFor(code).pfd);
      if (line) m.set(`cbunit:${code}`, [line]);
    }
    if (flows.lines.length && graph) {
      const name = new Map(graph.nodes.filter((n) => n.type === "asset").map((n) => [n.id, n.label]));
      for (const e of flows.ends) name.set(e.id, e.label);
      const ends = new Map<string, { in: Set<string>; out: Set<string>; joined: Set<string>; shut: Set<string>; open: number }>();
      const at = (id: string) => { let e = ends.get(id); if (!e) { e = { in: new Set(), out: new Set(), joined: new Set(), shut: new Set(), open: 0 }; ends.set(id, e); } return e; };
      for (const f of flows.lines) {
        const a = name.get(f.a) ?? "?", b = name.get(f.b) ?? "?";
        if (!f.checked) { at(f.a).open++; at(f.b).open++; }
        if (f.shut) { at(f.a).shut.add(b); at(f.b).shut.add(a); }
        else if (f.undirected) { at(f.a).joined.add(b); at(f.b).joined.add(a); }
        else { at(f.a).out.add(b); at(f.b).in.add(a); }
      }
      const few = (s: Set<string>) => { const l = [...s].sort((x, y) => x.localeCompare(y, "en", { numeric: true })); return l.length > 4 ? `${l.slice(0, 4).join(", ")} and ${l.length - 4} more` : l.join(", "); };
      for (const [id, e] of ends) {
        const parts = [e.in.size ? `in from ${few(e.in)}` : "", e.out.size ? `out to ${few(e.out)}` : "", e.joined.size ? `joined to ${few(e.joined)}` : "", e.shut.size ? `closed or out of service to ${few(e.shut)} (dotted)` : ""].filter(Boolean);
        m.set(id, [`Process flow (Beta${e.open ? ", unverified" : ", checked"}): ${parts.join("; ")}`]);
      }
      for (const e of flows.ends) m.set(e.id, [e.line, ...(m.get(e.id) ?? [])]);
      // What has no line says why it stands where it does: in the picture,
      // by something (owner, Dec 10: "you can not pull things out and
      // stick them on the bottom"). An end by its tag ("C-101", not
      // "C-101 · not in the registry").
      const tagOf = new Map(flows.ends.map((e) => [e.id, e.tag ?? e.label]));
      for (const a of flows.alone) {
        const me = name.get(a.id) ?? "This", by = a.by ? tagOf.get(a.by) ?? name.get(a.by) ?? "?" : "";
        m.set(a.id, [`Process flow (Beta, unverified): ${
          a.why === "spare" ? `the spare of ${by}. The drawing shows ${by} only, so it stands by it.`
          : a.why === "same" ? (by === me ? `the registry has two ${me} and the drawing shows one, so this one stands by it.` : `the drawing shows ${by}, not ${me}, so it stands by it.`)
          : a.why === "kind" ? `not on the unit's drawing. It stands by ${by}, the nearest tag of its kind on the flow: a guess, not the drawing.`
          : a.why === "none" ? "not on the unit's drawing, and nothing of its kind is, so it stands in the picture with no line."
          : "on the drawing, but no line to it was read. It stands where the drawing has it."}`]);
      }
    }
    return m;
  }, [maps, units, pfdsFor, docsFor, flows, graph, readingUnit]);

  // A read that finished (it runs outside the card that asked for it):
  // its map joins the list and its flow is switched on.
  React.useEffect(() => pfdJobs.onSaved((p) => {
    if (p.map.org_id !== orgId) return;
    setMaps((ms) => (ms.some((m) => m.map.id === p.map.id) ? ms.map((m) => (m.map.id === p.map.id ? p : m)) : [p, ...ms]));
    setShown(p.map.unit_code, true);
  }), [orgId, setMaps, setShown]);
  // A map checked or read again keeps its place in the list.
  const onSaved = React.useCallback((p: UnitPfd) => setMaps((ms) => (ms.some((m) => m.map.id === p.map.id) ? ms.map((m) => (m.map.id === p.map.id ? p : m)) : [p, ...ms])), [setMaps]);
  const onRemoved = React.useCallback((id: string) => setMaps((ms) => ms.filter((m) => m.map.id !== id)), [setMaps]);

  return { ready: maps !== null && maps !== undefined, failed: failed === key && !!key && maps === undefined, retry, pfdsFor, docsFor, assetOf, ownOf, flowCtx, flows, unitFlowFor, hoverLines, shown, setShown, onSaved, onRemoved };
}
