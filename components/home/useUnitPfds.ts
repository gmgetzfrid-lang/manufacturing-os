"use client";

// The site map's process flows (Beta): which units have a PFD on file,
// the maps read off them, the flows to draw for the units whose switch is
// on, and the hover line each unit gets.

import React from "react";
import type { OrgGraph } from "@/lib/orgGraph";
import { buildEstateTree } from "@/lib/estateTree";
import { normalizeTag, parseDrawingNumber, type Codebook } from "@/lib/codebook";
import { flowArcs, isPfdDoc, loadPfdMaps, matchThings, type UnitPfd } from "@/lib/pfdMaps";
import type { MapFlow } from "@/components/graph/siteMapTypes";
import { pfdHoverLine, type PfdDocRef } from "./PfdFlow";

const SHOWN_KEY = "site-map:pfd-shown";

function readShown(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []); } catch { return new Set(); }
}

export function useUnitPfds(orgId: string | null, graph: OrgGraph | undefined, codebook: Codebook | undefined) {
  /** Null: the tables aren't there yet (the feature stays hidden). */
  const [maps, setMaps] = React.useState<UnitPfd[] | null | undefined>(undefined);
  const [shown, setShownSet] = React.useState<Set<string>>(() => (typeof window === "undefined" ? new Set() : readShown()));
  React.useEffect(() => {
    if (!orgId) return;
    let alive = true;
    loadPfdMaps(orgId).then((m) => { if (alive) setMaps(m); }, () => { if (alive) setMaps(null); });
    return () => { alive = false; };
  }, [orgId]);

  const setShown = React.useCallback((code: string, on: boolean) => {
    setShownSet((s) => {
      const x = new Set(s);
      if (on) x.add(code); else x.delete(code);
      try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...x])); } catch { /* kept for this visit */ }
      return x;
    });
  }, []);

  // Each unit's equipment, and its drawings: those filed under it (a unit
  // link, or its place in the library tree), else the unit that holds most
  // of the equipment tagged on it. A PFD that names one pump of the next
  // unit over is not that unit's PFD.
  const units = React.useMemo(() => {
    const out = new Map<string, { assets: Array<{ id: string; tag: string }>; docs: Set<string> }>();
    if (!graph) return out;
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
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
  }, [graph]);

  // Tag -> asset across the site, for things another unit holds (only when
  // one piece of equipment has that tag).
  const siteTags = React.useMemo(() => {
    const m = new Map<string, string | null>();
    for (const n of graph?.nodes ?? []) {
      if (n.type !== "asset") continue;
      const k = normalizeTag(n.label);
      m.set(k, m.has(k) ? null : n.id.slice(6));
    }
    return m;
  }, [graph]);

  const docsFor = React.useCallback((code: string): { pfd: PfdDocRef[]; other: PfdDocRef[] } => {
    const u = units.get(code);
    if (!u || !graph) return { pfd: [], other: [] };
    const pfd: PfdDocRef[] = [], other: PfdDocRef[] = [];
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    for (const d of u.docs) {
      const n = byId.get(d);
      if (!n) continue;
      const ref: PfdDocRef = { id: d.slice(4), label: n.label.replace(/ \([\d,]+\)$/, ""), title: n.sub ?? null };
      const typeLabel = codebook ? parseDrawingNumber(n.label, codebook)?.drawingTypeLabel ?? null : null;
      (isPfdDoc([n.label, n.sub], typeLabel) ? pfd : other).push(ref);
    }
    const by = (a: PfdDocRef, b: PfdDocRef) => a.label.localeCompare(b.label, "en", { numeric: true });
    return { pfd: pfd.sort(by), other: other.sort(by) };
  }, [units, graph, codebook]);

  const assetOf = React.useCallback((pfd: UnitPfd): Map<string, string> => {
    const mine = matchThings(pfd.map.book.things, units.get(pfd.map.unit_code)?.assets ?? []);
    for (const t of pfd.map.book.things) {
      if (mine.has(t.key) || !t.tag) continue;
      const id = siteTags.get(normalizeTag(t.tag));
      if (id) mine.set(t.key, id);
    }
    return mine;
  }, [units, siteTags]);

  const pfdsFor = React.useCallback((code: string) => (maps ?? []).filter((m) => m.map.unit_code === code), [maps]);
  /** The unit's own equipment (registry ids): a flow is drawn on its
   *  island only when both ends are among them. */
  const ownOf = React.useCallback((code: string) => new Set((units.get(code)?.assets ?? []).map((a) => a.id)), [units]);

  /** A unit's flows, for its 3D view. */
  const flowsFor = React.useCallback((code: string): MapFlow[] => (maps ?? []).filter((m) => m.map.unit_code === code).flatMap((m) => flowArcs(m, assetOf(m))), [maps, assetOf]);

  const flows: MapFlow[] = React.useMemo(() => {
    if (!maps?.length) return [];
    return maps.filter((m) => shown.has(m.map.unit_code)).flatMap((m) => flowArcs(m, assetOf(m)));
  }, [maps, shown, assetOf]);

  /** The hover card's line, by record id: a unit says whether it has a
   *  PFD and how far its map is checked; equipment on a shown flow says
   *  what flows in and out of it. */
  const hoverLines = React.useMemo(() => {
    const m = new Map<string, string>();
    if (maps === null || maps === undefined) return m;
    for (const code of units.keys()) {
      const line = pfdHoverLine(pfdsFor(code), docsFor(code).pfd);
      if (line) m.set(`cbunit:${code}`, line);
    }
    if (flows.length && graph) {
      const tag = new Map(graph.nodes.filter((n) => n.type === "asset").map((n) => [n.id, n.label]));
      const ends = new Map<string, { in: Set<string>; out: Set<string>; joined: Set<string>; open: number }>();
      const at = (id: string) => { let e = ends.get(id); if (!e) { e = { in: new Set(), out: new Set(), joined: new Set(), open: 0 }; ends.set(id, e); } return e; };
      for (const f of flows) {
        const a = tag.get(f.a) ?? "?", b = tag.get(f.b) ?? "?";
        if (!f.checked) { at(f.a).open++; at(f.b).open++; }
        if (f.undirected) { at(f.a).joined.add(b); at(f.b).joined.add(a); }
        else { at(f.a).out.add(b); at(f.b).in.add(a); }
      }
      const few = (s: Set<string>) => { const l = [...s].sort((x, y) => x.localeCompare(y, "en", { numeric: true })); return l.length > 4 ? `${l.slice(0, 4).join(", ")} and ${l.length - 4} more` : l.join(", "); };
      for (const [id, e] of ends) {
        const parts = [e.in.size ? `in from ${few(e.in)}` : "", e.out.size ? `out to ${few(e.out)}` : "", e.joined.size ? `joined to ${few(e.joined)}` : ""].filter(Boolean);
        m.set(id, `Process flow (Beta${e.open ? ", unverified" : ", checked"}): ${parts.join("; ")}`);
      }
    }
    return m;
  }, [maps, units, pfdsFor, docsFor, flows, graph]);

  const onSaved = React.useCallback((p: UnitPfd) => setMaps((ms) => [p, ...(ms ?? []).filter((m) => m.map.id !== p.map.id)]), []);
  const onRemoved = React.useCallback((id: string) => setMaps((ms) => (ms ?? []).filter((m) => m.map.id !== id)), []);

  return { ready: maps !== null && maps !== undefined, pfdsFor, docsFor, assetOf, ownOf, flows, flowsFor, hoverLines, shown, setShown, onSaved, onRemoved };
}
