"use client";

// WoRegister - the project's work orders, one row each, with everything the
// list said about it: the WO number first, what the work is, its equipment
// (number, tag and name), when and by whom it was added, every note, any
// other column the file had, whether the list says its package is drafted
// or approved, and where its package and schedule stand. Grouped by
// category (as the list is), by equipment (one package each), or not at
// all; a search finds a WO, a tag, a name or words (and what's in its
// package), and tabs show the work orders whose package is at one stage
// (no package, draft, approved, printed, some or all forms back, filed).
// Unit and equipment type pick the work on one kind of equipment (all the
// exchangers), read from each equipment number with the site codebook
// (lib/woClass); the packages shown can then be gone through one by one,
// Previous and Next, and "Write the step-outs" opens the first without one.
// Every row shows: no "show all". A table where there's room, a card per
// WO on a phone.

import React, { useEffect, useMemo, useState } from "react";
import { isPhoneNow } from "@/hooks/useIsMobile";
import Link from "next/link";
import { Check, ChevronDown, FileText, ListChecks, Package, Paperclip, Pencil, Search, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { field as fieldCls } from "@/components/admin/kit";
import { bandSeg, bandSegItem } from "@/components/admin/band";
import { SubTabs } from "@/components/projects/SubTabs";
import { WoClassSelects } from "@/components/projects/WoClassFilter";
import FilterSheet from "@/components/ui/FilterSheet";
import { byCategory, isTypedItem, packageGroup, type ScopeWO, type WoOnSchedule } from "@/lib/woIntake";
import { changeWords, groupsWithPackages, type PackageChange } from "@/lib/packageSync";
import { PACKAGE_STATES, PACKAGE_STATE_WORDS, packageStage, packageState, packageWords, type PackageState, type PackageWalk, type WoPackage } from "@/lib/woPackages";
import { classChoices, classPasses, scopeClass, unitLabel, NONE } from "@/lib/woClass";
import { equipmentOf, readScopePick, SCOPE_PICK, SCOPE_STATE, tally, tallyWords, typeName, writeScopePick, type ScopePick } from "@/lib/scopeTally";
import { stepOutStarted } from "@/lib/stepOut";
import { listFilter } from "@/lib/fuzzySearch";
import type { Codebook } from "@/lib/codebook";

type GroupBy = "category" | "equipment" | "none";
const GROUP_WORDS: Record<GroupBy, string> = { category: "Category", equipment: "Equipment", none: "None" };

type Edit = { what: string; equipment: string; wo: string };

/** "No work order with a printed package matches ...". */
const STATE_PHRASE: Record<PackageState, string> = {
  none: "without a package", draft: "with a draft package", approved: "with an approved package", printed: "with a printed package",
  partial: "with some forms back", back: "with every form back", filed: "with a filed package",
};

export interface RegisterProps {
  projectId: string;
  items: ScopeWO[];
  canManage: boolean;
  /** The WO whose finished package file is uploading. */
  attaching: string | null;
  /** Packages marked not needed for this job. */
  noPkg: boolean;
  /** WOs found on the schedule; null when there's no schedule to match. */
  onSched: Set<string> | null;
  byWo?: Record<string, WoOnSchedule>;
  /** When the first RFQ went out: WOs added after it are scope growth. */
  since?: string;
  packages?: Record<string, WoPackage>;
  /** Packages the work order list changed since someone last looked (lib/packageSync). */
  listChanges?: PackageChange[];
  /** The site codebook: each work order's unit and equipment type, for picking them. */
  book?: Codebook | null;
  /** Open a package (`stepOut`: straight on its step-out). */
  /** `walk`: go through just these (the ones with no step-out yet), not the whole list shown. */
  onBuild: (key: string, opts?: { stepOut?: boolean; walk?: PackageWalk }) => void;
  /** The packages shown, in order: for Previous and Next in the package. */
  onWalk?: (walk: PackageWalk) => void;
  onAttach: (wo: string) => void;
  onApprove: (wo: string) => void;
  onRemove: (x: ScopeWO) => void;
  onSave: (x: ScopeWO, v: Edit) => Promise<string | null>;
}

/** "11/20/26" → "Nov 20, 2026"; anything else as written. */
function dateSaid(s?: string): string {
  if (!s) return "";
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  const d = m ? new Date(Number(m[3].length === 2 ? `20${m[3]}` : m[3]), Number(m[1]) - 1, Number(m[2])) : new Date(s);
  return Number.isNaN(d.getTime()) || (!m && !/\d{4}-\d{2}-\d{2}/.test(s)) ? s : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const eqKey = (x: ScopeWO) => x.equipment || x.tag || `wo:${x.wo}`;
const eqTitle = (x: ScopeWO) => [x.tag, x.equipmentName].filter(Boolean).join(" ") || x.equipment || "No equipment";

/** Rows: a table where the list is wide, a card per WO where it isn't. */
const ROW_GRID = "grid gap-x-4 gap-y-1 [grid-template-columns:minmax(0,1fr)_auto] [grid-template-areas:'wo_menu'_'work_menu'_'eq_eq'_'meta_meta'_'status_status'] @4xl:[grid-template-columns:6.5rem_minmax(0,2.3fr)_minmax(0,1.5fr)_7.5rem_minmax(0,1.5fr)_2.75rem] @4xl:[grid-template-areas:'wo_work_eq_meta_status_menu'] @4xl:items-start";

export default function WoRegister(p: RegisterProps) {
  const { projectId, items } = p;
  const storeKey = `mfgos:scope-group:${projectId}`;
  const [groupBy, setGroupByState] = useState<GroupBy>(() => {
    try { const v = window.localStorage.getItem(storeKey); return v === "equipment" || v === "none" ? v : "category"; } catch { return "category"; }
  });
  const setGroupBy = (g: GroupBy) => { setGroupByState(g); try { window.localStorage.setItem(storeKey, g); } catch { /* a convenience */ } };
  const [q, setQ] = useState("");
  const [shut, setShut] = useState<Record<string, boolean>>({});
  // A phone: a long list opens as its groups with their counts (a tap opens
  // one), not 40 screens of rows; a search or filter opens them all.
  const [fold] = useState(isPhoneNow);
  // Which packages are shown: kept while you're in the app (L3), said with
  // "N of M" and a Clear whenever it hides any (L1).
  const stateKey = `mfgos:scope-pkg:${projectId}`;
  const [stateShown, setStateShownState] = useState<PackageState | "all">(() => {
    try { const v = window.sessionStorage.getItem(stateKey) as PackageState | null; return v && PACKAGE_STATES.includes(v) ? v : "all"; } catch { return "all"; }
  });
  const setStateShown = (v: PackageState | "all") => { setStateShownState(v); try { window.sessionStorage.setItem(stateKey, v); } catch { /* a convenience */ } };
  // Set from elsewhere: the path's "See all 58 packages", Unit at a
  // glance's "See them in the list".
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ projectId: string; state: string }>).detail;
      if (d?.projectId !== projectId) return;
      const v = d.state as PackageState | "all";
      if (v === "all" || PACKAGE_STATES.includes(v)) { setStateShownState(v); if (v === "all") setQ(""); }
    };
    window.addEventListener(SCOPE_STATE, on);
    return () => window.removeEventListener(SCOPE_STATE, on);
  }, [projectId]);
  // Unit and equipment type, from each equipment number ("2030.39": unit
  // 20, type 30) with the codebook; kept while you're in the app too. One
  // pick with Unit at a glance: an equipment type picked there filters here.
  const [pick, setPickState] = useState<ScopePick>(() => readScopePick(projectId));
  const setPick = (v: ScopePick) => { setPickState(v); writeScopePick(projectId, v); };
  // A new search, state or pick opens every group with a match again; from
  // there a tap on a header shuts or opens it. Reset while drawing, on the
  // change itself (as components/ui/Button does), not in an effect.
  const narrowKey = `${q.trim().toLowerCase()}|${stateShown}|${pick.units.join(",")}|${pick.types.join(",")}`;
  const [shutFor, setShutFor] = useState(narrowKey);
  if (shutFor !== narrowKey) { setShutFor(narrowKey); setShut({}); }
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ projectId: string; pick: ScopePick }>).detail; if (d?.projectId === projectId) setPickState(d.pick); };
    window.addEventListener(SCOPE_PICK, on);
    return () => window.removeEventListener(SCOPE_PICK, on);
  }, [projectId]);
  const book = p.book ?? null;
  const classes = useMemo(() => new Map(book ? items.map((x) => [x.wo, scopeClass(x, book)]) : []), [items, book]);
  // Each choice counts its work orders and pieces of equipment, and a type
  // the codebook doesn't name says what the list calls it.
  const choices = useMemo(() => {
    if (!book) return { units: [], types: [] };
    const c = classChoices(classes.values(), book);
    const of = (k: "unit" | "type", code: string) => items.filter((x) => (classes.get(x.wo)?.[k] ?? NONE) === code);
    const eq = (list: ScopeWO[]) => new Set(list.map(equipmentOf)).size;
    const types = c.types.map((t) => { const list = of("type", t.code); return { ...t, label: typeName(t.code, book, list), eq: eq(list) }; });
    const units = c.units.map((u) => ({ ...u, eq: eq(of("unit", u.code)) }));
    // A unit to pick only when the work is on two or more.
    return { types, units: units.filter((u) => u.code !== NONE).length > 1 ? units : [] };
  }, [classes, book, items]);
  const classOn = !!book && (pick.units.length > 0 || pick.types.length > 0);
  const inScope = useMemo(() => (classOn ? items.filter((x) => classPasses(classes.get(x.wo), pick.units, pick.types)) : items), [items, classOn, classes, pick]);
  const pickWords = !classOn ? "" : [
    ...pick.types.map((t) => choices.types.find((c) => c.code === t)?.label ?? typeName(t, book!, [])),
    ...pick.units.map((u) => (u === NONE ? "No unit" : unitLabel(u, book!))),
  ].join(", ");

  // Each work order's package (shared by the WOs on its equipment) and where it stands.
  const byWo = useMemo(() => {
    const m = new Map<string, { key: string; size: number; pkg?: WoPackage; state: PackageState }>();
    for (const [key, group] of groupsWithPackages(items, p.packages)) {
      const pkg = p.packages?.[key];
      for (const x of group) m.set(x.wo, { key, size: group.length, pkg, state: packageState(x, pkg) });
    }
    return m;
  }, [items, p.packages]);
  const counts = useMemo(() => {
    const c = Object.fromEntries(PACKAGE_STATES.map((k) => [k, 0])) as Record<PackageState, number>;
    for (const x of inScope) c[byWo.get(x.wo)?.state ?? "none"]++;
    return c;
  }, [inScope, byWo]);
  const filterOn = !p.noPkg && stateShown !== "all";

  const query = q.trim().toLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const shown = useMemo(() => {
    if (!query && !filterOn) return inScope;
    // A tag however it's typed: "v4" is V-4 (lib/fuzzySearch listFilter).
    const found = listFilter(query);
    return inScope.filter((x) => {
      const at = byWo.get(x.wo);
      if (filterOn && (at?.state ?? "none") !== stateShown) return false;
      if (!query) return true;
      // The number as the row words it ("WO 310359", "No WO") and bare.
      return found([isTypedItem(x.wo) ? "No WO" : `WO ${x.wo}`, x.wo, x.what, x.equipment, x.tag, x.equipmentName, x.category, x.notes, x.addedBy, x.added, ...Object.values(x.extra ?? {}),
        at?.pkg ? packageWords(at.pkg) : "", x.pkg?.label ?? "", p.noPkg ? "" : PACKAGE_STATE_WORDS[at?.state ?? "none"]].join(" "));
    });
  }, [inScope, query, filterOn, stateShown, byWo, p.noPkg]);
  const narrowed = words.length > 0 || filterOn || classOn;
  const clear = () => { setQ(""); setStateShown("all"); setPick({ units: [], types: [] }); };

  const groups = useMemo(() => {
    if (groupBy === "none") return [{ key: "all", lead: "", title: "", sub: "", items: shown }];
    if (groupBy === "category") {
      // Led by "Category": the list's own column, not the equipment type
      // picked above (an exchanger's I/E work is in the I/E category).
      return byCategory(shown).map((g) => ({ key: `c:${g.category}`, lead: "Category", title: g.category, sub: tallyWords(tally(g.items), { short: true, packages: false }), items: g.items }));
    }
    const m = new Map<string, ScopeWO[]>();
    for (const x of shown) m.set(eqKey(x), [...(m.get(eqKey(x)) ?? []), x]);
    return [...m.entries()].map(([k, list]) => {
      const f = list[0];
      const num = f.equipment && f.equipment !== eqTitle(f) ? f.equipment : "";
      return { key: `e:${k}`, lead: "", title: eqTitle(f), sub: [num, `${list.length} WO${list.length === 1 ? "" : "s"}`, [...new Set(list.map((x) => x.category))].join(", ")].filter(Boolean).join(" · "), items: list };
    });
  }, [shown, groupBy]);

  const typedOnly = items.every((x) => isTypedItem(x.wo));
  const second = groupBy === "equipment" ? "Category" : "Equipment";

  // The packages shown, in the order they're on screen: gone through one by
  // one from inside a package. Packages not built yet only for who builds them.
  const said = [pickWords, filterOn ? PACKAGE_STATE_WORDS[stateShown as PackageState] : "", words.length ? `“${q.trim()}”` : ""].filter(Boolean).join(" · ");
  const walk = useMemo<PackageWalk>(() => {
    const out: PackageWalk["items"] = [];
    if (p.noPkg) return { items: out, said };
    const seen = new Set<string>();
    for (const g of groups) {
      for (const c of clusters(g.items, byWo)) {
        if (seen.has(c.key)) continue;
        seen.add(c.key);
        if (!p.packages?.[c.key] && (!p.canManage || c.items.some((x) => x.pkg))) continue;
        const f = c.items[0];
        out.push({ key: c.key, label: isTypedItem(f.wo) ? f.what : `WO ${f.wo}${f.tag ? ` · ${f.tag}` : ""}` });
      }
    }
    return { items: out, said };
  }, [groups, byWo, p.noPkg, p.packages, p.canManage, said]);
  const walkSig = `${walk.said}|${walk.items.map((w) => `${w.key}=${w.label}`).join(",")}`;
  const { onWalk } = p;
  useEffect(() => { onWalk?.(walk); }, [walkSig]); // eslint-disable-line react-hooks/exhaustive-deps
  // The step-outs still to write, in that order: the button opens the first.
  // (A package marked "No step-out for this job" is dealt with: it isn't counted or walked.)
  const soLeft = walk.items.filter((w) => { const pk = p.packages?.[w.key]; return !stepOutStarted(pk?.stepOut) && !pk?.noStepOut; });
  const soFirst = (p.canManage ? soLeft[0] : undefined) ?? walk.items[0];

  return (
    <div id="wo-list" className="@container scroll-mt-28">
      {/* Find and group. */}
      <div className="px-5 pb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="relative flex-1 min-w-52 max-w-md max-sm:min-w-0">
          <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)] pointer-events-none" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a work order or package" placeholder={fold ? (typedOnly ? "Find a job" : "Find a WO") : typedOnly ? "Find a job or equipment" : "Find a WO or equipment"} className={`${fieldCls} pl-9`} />
        </div>
        {/* A phone: the pickers fold behind one Filter button (a sheet). */}
        <FilterSheet on={pick.units.length + pick.types.length} title={typedOnly ? "Filter the jobs" : "Filter work orders"}
          said={narrowed ? tallyWords(tally(shown, (wo) => byWo.get(wo)?.key), { of: items.length, packages: !p.noPkg }) : undefined}
          onClear={() => setPick({ units: [], types: [] })}>
        <WoClassSelects c={{ ready: !!book, choices }} units={pick.units} types={pick.types} className="max-sm:w-full" stacked
          onUnits={(units) => setPick({ ...pick, units })} onTypes={(types) => setPick({ ...pick, types })} />
        {/* Each control says its own name (aria-label): the sheet draws a
            second copy of this row, and an id would be on the page twice. On a
            phone the name sits above the picker, like Unit and Type. */}
        <div className="flex items-center gap-2 max-sm:w-full max-sm:block">
          <span aria-hidden className="shrink-0 text-body text-[var(--color-text-muted)] max-sm:block max-sm:mb-1 max-sm:font-medium">Group by</span>
          <div role="radiogroup" aria-label="Group by" className={`${bandSeg} max-sm:hidden`}>
            {(Object.keys(GROUP_WORDS) as GroupBy[]).map((g) => (
              <button key={g} type="button" role="radio" aria-checked={groupBy === g} onClick={() => setGroupBy(g)} className={bandSegItem(groupBy === g)}>{GROUP_WORDS[g]}</button>
            ))}
          </div>
          {/* A phone: one picker (the three toggles ran off the edge). */}
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} aria-label="Group by"
            className="sm:hidden min-w-0 flex-1 h-11 rounded-lg border border-transparent bg-[var(--color-surface-2)] px-2 text-body font-medium text-[var(--color-text)]">
            {(Object.keys(GROUP_WORDS) as GroupBy[]).map((g) => <option key={g} value={g}>{GROUP_WORDS[g]}</option>)}
          </select>
        </div>
        </FilterSheet>
        {narrowed && (
          <span role="status" className="text-body tabular-nums text-[var(--color-text-muted)]">
            {/* What's shown, said with what each number counts. */}
            {tallyWords(tally(shown, (wo) => byWo.get(wo)?.key), { of: items.length, packages: !p.noPkg })}.{" "}
            <button type="button" onClick={clear} className="min-h-9 pointer-coarse:min-h-11 px-1 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Clear</button>
          </span>
        )}
        {soFirst && (
          <Button variant="secondary" className="ml-auto max-sm:ml-0 max-sm:w-full" onClick={() => p.onBuild(soFirst.key, { stepOut: true, ...(p.canManage && soLeft.length ? { walk: { items: soLeft, said: [walk.said, "no step-out yet"].filter(Boolean).join(" · ") } } : {}) })}>
            <ListChecks className="w-4 h-4" /> {p.canManage && soLeft.length ? `Write the step-outs (${soLeft.length} left)` : "Go through the step-outs"}
          </Button>
        )}
      </div>

      {/* Where each package stands: a tab per stage that has any (and the one you're on). */}
      {!p.noPkg && (
        <div className="px-5">
          <SubTabs label="Packages" size="sm" value={stateShown} onChange={setStateShown}
            items={[
              { id: "all" as const, label: typedOnly ? "All jobs" : "All work orders", count: inScope.length },
              ...PACKAGE_STATES.filter((k) => counts[k] > 0 || k === stateShown).map((k) => ({ id: k, label: PACKAGE_STATE_WORDS[k], count: counts[k] })),
            ]} />
        </div>
      )}

      {/* The column headings, where it's a table. */}
      <div aria-hidden className={`hidden @4xl:grid ${ROW_GRID} px-5 py-2 border-t border-[var(--color-border)] text-caption font-semibold uppercase tracking-[0.06em] text-[var(--color-text-muted)]`}>
        <span className="[grid-area:wo]">{typedOnly ? "Job" : "WO"}</span>
        <span className="[grid-area:work]">Work</span>
        <span className="[grid-area:eq]">{second}</span>
        <span className="[grid-area:meta]">Added</span>
        <span className="[grid-area:status]">Package and schedule</span>
      </div>

      <div className="border-t border-[var(--color-border)]">
        {!shown.length && (
          <p className="px-5 py-4 text-body text-[var(--color-text-muted)]">
            No work order{classOn ? ` on ${pickWords}` : ""}{filterOn ? ` ${STATE_PHRASE[stateShown as PackageState]}` : ""}{words.length ? <> matches &ldquo;{q.trim()}&rdquo;</> : ""}.{" "}
            <button type="button" onClick={clear} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Show all {items.length}</button>
          </p>
        )}
        {groups.map((g) => {
          // Narrowed: every group starts open, and a tap on its header still shuts it.
          const closed = shut[g.key] ?? (!narrowed && fold && groups.length > 1 && shown.length > 12);
          return (
            <section key={g.key} aria-label={g.title || "Work orders"} className="border-b border-[var(--color-border)] last:border-b-0">
              {g.title && (
                // The name and its line read as one text: a long name wraps
                // across the full width (never a narrow column beside a
                // cut-off line); on a phone the line goes under the name.
                <button type="button" onClick={() => setShut((s) => ({ ...s, [g.key]: !closed }))} aria-expanded={!closed}
                  className="w-full flex items-start gap-1.5 px-5 py-2.5 min-h-11 text-left bg-[var(--color-surface-2)] hover:bg-[color-mix(in_srgb,var(--color-text)_5%,var(--color-surface-2))]">
                  <ChevronDown aria-hidden className={`ui-chevron w-4 h-4 mt-[3px] shrink-0 text-[var(--color-text-muted)] ${closed ? "-rotate-90" : ""}`} />
                  <span className="min-w-0 flex-1 text-body [overflow-wrap:anywhere]">
                    {g.lead && <span className="text-[var(--color-text-muted)]">{g.lead} </span>}<span className="font-semibold text-[var(--color-text)]">{g.title}</span>
                    <span className="text-[var(--color-text-muted)] tabular-nums @max-xl:block"><span className="@max-xl:hidden"> · </span>{g.sub}</span>
                  </span>
                </button>
              )}
              {!closed && (
                <ul>
                  {/* Work orders that share a package sit together under it. */}
                  {clusters(g.items, byWo).map((c) => c.items.length > 1 && !p.noPkg
                    ? <PackageBlock key={`p:${c.key}`} pkgKey={c.key} items={c.items} p={p} groupBy={groupBy} />
                    : c.items.map((x) => <Row key={x.wo} x={x} p={p} groupBy={groupBy} pkgKey={c.key} />))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** The rows in list order, with the work orders of one package pulled
 *  together where the first of them is (only those shown). */
function clusters(list: ScopeWO[], byWo: Map<string, { key: string }>): Array<{ key: string; items: ScopeWO[] }> {
  const out: Array<{ key: string; items: ScopeWO[] }> = [];
  const at = new Map<string, number>();
  for (const x of list) {
    const k = byWo.get(x.wo)?.key ?? x.wo;
    const i = at.get(k);
    if (i === undefined) { at.set(k, out.length); out.push({ key: k, items: [x] }); }
    else out[i].items.push(x);
  }
  return out;
}

/** One package for several work orders: its heading (what it covers, where
 *  it stands, open or build it), then its work orders joined by a line. */
function PackageBlock({ pkgKey, items, p, groupBy }: { pkgKey: string; items: ScopeWO[]; p: RegisterProps; groupBy: GroupBy }) {
  const pkg = p.packages?.[pkgKey];
  const changed = p.listChanges?.find((c) => c.key === pkgKey);
  const first = items[0];
  const all = packageGroup(p.items, first.wo);
  const typedOnly = all.every((g) => isTypedItem(g.wo));
  const what = typedOnly ? "jobs" : "work orders";
  const eq = [first.tag, first.equipmentName].filter(Boolean).join(" ") || first.equipment;
  const canPkg = p.canManage && !p.noPkg;
  const s = pkg ? packageStage(pkg) : null;
  const word = !pkg ? "" : pkg.status === "filed" ? "Filed" : pkg.status === "issued" ? "Printed" : pkg.status === "approved" ? "Approved" : "Draft";
  const dot = !pkg ? "" : pkg.status === "filed" ? "bg-[var(--state-released)]" : pkg.status === "issued" ? "bg-[var(--state-held)]" : pkg.status === "approved" ? "bg-[var(--state-locked)]" : "bg-[var(--color-text-faint)]";
  return (
    <li className="border-t border-[var(--color-border)] first:border-t-0" aria-label={`One package for ${all.length} ${what}`}>
      <div className="flex items-start gap-3 px-5 pt-3">
        <span aria-hidden className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md bg-[var(--color-surface-2)] text-[var(--color-text)]"><Package className="w-4 h-4" /></span>
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 basis-[16rem] pt-1 text-body text-[var(--color-text)]">
          <b className="font-semibold">One package</b> for {all.length === items.length ? `these ${all.length}` : `${all.length} (${items.length} shown)`} {what}
          {/* Under an equipment heading its name would only repeat. */}
          {eq && groupBy !== "equipment" && <span className="text-[var(--color-text-muted)]"> · {eq}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pkg ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]"><span aria-hidden className={`w-2 h-2 rounded-full ${dot}`} />{word}{s && s.forms && s.issued ? `, ${s.signed} of ${s.forms} forms back` : ""}</span>
              {(pkg.pending?.length ?? 0) > 0 && <span className="text-caption font-medium text-[var(--state-held-text)]">{pkg.pending!.length} scan{pkg.pending!.length === 1 ? "" : "s"} to review</span>}
              {changed && <span className="text-caption font-medium text-[var(--state-held-text)]">List changed: {changeWords(changed)}</span>}
              {/* The way in is a real button, the same as Build (it was a small text link). */}
              <Button variant="secondary" onClick={() => p.onBuild(pkgKey)}><Package aria-hidden className="w-4 h-4" /> Open the package</Button>
            </>
          ) : canPkg ? (
            <Button variant="secondary" onClick={() => p.onBuild(pkgKey)} loading={!!p.attaching && all.some((g) => g.wo === p.attaching)}><Package className="w-4 h-4" /> Build the package ({all.length} {typedOnly ? "jobs" : "WOs"})</Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--color-text-faint)]" />No package yet</span>
          )}
        </span>
        </div>
      </div>
      {/* Its work orders, joined to the heading by a line down the left. */}
      <ul className="ml-[2.1rem] mr-0 mb-2 border-l-2 border-[var(--color-border-strong)]">
        {items.map((x) => <Row key={x.wo} x={x} p={p} groupBy={groupBy} pkgKey={pkgKey} inPackage />)}
      </ul>
    </li>
  );
}

function Row({ x, p, groupBy, pkgKey, inPackage = false }: { x: ScopeWO; p: RegisterProps; groupBy: GroupBy; pkgKey?: string; inPackage?: boolean }) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const group = packageGroup(p.items, x.wo);
  const key = pkgKey ?? group[0]?.wo ?? x.wo;
  const pkg = p.packages?.[key];
  // In a package block the block's heading says what the list changed.
  const changed = inPackage ? undefined : p.listChanges?.find((c) => c.key === key);
  const others = group.filter((g) => g.wo !== x.wo && !isTypedItem(g.wo)).map((g) => g.wo);
  const sched = p.byWo?.[x.wo];
  const typed = isTypedItem(x.wo);
  const offSchedule = !!p.onSched && !typed && !p.onSched.has(x.wo);
  const late = !!p.since && !!x.addedAt && x.addedAt > p.since;
  const schedSaid = !sched ? "" : sched.cancelled ? "Cancelled on the schedule" : !sched.steps ? "" : sched.done === sched.steps ? "Done on the schedule" : `Schedule: ${sched.done} of ${sched.steps} step${sched.steps === 1 ? "" : "s"} done`;
  const ask = /need|add .*drawing|missing/i.test(x.notes);
  const extra = Object.entries(x.extra ?? {});
  const canPkg = p.canManage && !p.noPkg;

  const menu: MoreItem[] = p.canManage ? [
    { icon: <Pencil aria-hidden className="w-4 h-4" />, label: "Edit", onClick: () => { setEditErr(null); setEdit({ what: x.what, equipment: x.equipment, wo: typed ? "" : x.wo }); } },
    ...(canPkg && !pkg && !x.pkg ? [{ icon: <Paperclip aria-hidden className="w-4 h-4" />, label: "Attach a finished package file", onClick: () => p.onAttach(x.wo) }] : []),
    { icon: <X aria-hidden className="w-4 h-4" />, label: typed ? "Remove the job" : `Remove WO ${x.wo}`, tone: "bad" as const, line: true, onClick: () => p.onRemove(x) },
  ] : [];

  return (
    <li id={`wo-${x.wo}`} className={`${ROW_GRID} ${inPackage ? "pl-4 pr-5 py-2.5 border-t border-[var(--color-border)] first:border-t-0" : "px-5 py-3 border-t border-[var(--color-border)] first:border-t-0"}`}>
      {/* WO */}
      <div className="[grid-area:wo] min-w-0 self-center @4xl:self-start">
        <span className="text-body font-semibold tabular-nums text-[var(--color-text)]">{typed ? "No WO" : <><span className="@4xl:hidden">WO </span>{x.wo}</>}</span>
      </div>

      {/* The work: what, the list's notes, flags, every other column. */}
      <div className="[grid-area:work] min-w-0">
        <div className="text-reading @4xl:text-body font-medium text-[var(--color-text)] break-words">{x.what || <span className="text-[var(--color-text-muted)]">No description</span>}</div>
        {(x.conditional || late || offSchedule) && (
          <div className="text-caption font-medium text-[var(--state-held-text)] flex flex-wrap gap-x-2">
            {x.conditional && <span>Depends on inspection</span>}
            {late && x.addedAt && <span>Added {new Date(x.addedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, after the RFQ</span>}
            {offSchedule && <span>Not on the schedule</span>}
          </div>
        )}
        {x.notes && <div className={`text-caption break-words ${ask ? "font-medium text-[var(--state-held-text)]" : "text-[var(--color-text-muted)]"}`}><span className="text-[var(--color-text-muted)] font-normal">Notes: </span>{x.notes}</div>}
        {extra.length > 0 && (
          <div className="text-caption break-words text-[var(--color-text-muted)] flex flex-wrap gap-x-3">
            {extra.map(([k, v]) => <span key={k}>{k}: <span className="text-[var(--color-text)]">{v}</span></span>)}
          </div>
        )}
      </div>

      {/* Equipment (or the category, when grouped by equipment). */}
      <div className="[grid-area:eq] min-w-0 text-body text-[var(--color-text)] break-words">
        {groupBy === "equipment" ? (
          <span><span className="@4xl:hidden text-[var(--color-text-muted)]">Category: </span>{x.category}</span>
        ) : (
          <>
            <div className="inline @4xl:block">{x.tag && <span className="ui-id mr-1.5">{x.tag}</span>}{x.equipmentName || (x.tag ? "" : x.equipment) || <span className="text-[var(--color-text-muted)]">No equipment</span>}</div>
            {x.equipment && x.equipment !== x.equipmentName && (x.tag || x.equipmentName) && <div className="inline @4xl:block text-caption tabular-nums text-[var(--color-text-muted)]"><span aria-hidden className="@4xl:hidden"> · </span>{x.equipment}</div>}
            {groupBy === "none" && <div className="text-caption text-[var(--color-text-muted)]">{x.category}</div>}
          </>
        )}
      </div>

      {/* When and by whom it was added. */}
      <div className="[grid-area:meta] min-w-0 text-caption text-[var(--color-text-muted)] hidden @xl:flex flex-wrap gap-x-1.5 @4xl:block">
        {x.added || x.addedBy ? (
          <>
            <span className="@4xl:hidden">Added</span>
            {x.added && <span className="tabular-nums @4xl:block @4xl:text-body @4xl:text-[var(--color-text)]">{dateSaid(x.added)}</span>}
            {x.addedBy && <span className="break-all @4xl:block"><span className="@4xl:hidden">by </span>{x.addedBy}</span>}
          </>
        ) : x.typed ? <span>Added here</span> : null}
      </div>

      {/* Its package (shared with the other WOs on the equipment) and the schedule. */}
      <div className="[grid-area:status] min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1 @4xl:grid @4xl:gap-1 @4xl:justify-items-start text-caption text-[var(--color-text-muted)] empty:hidden">
        {inPackage ? (
          // The package is said once, on its block; here only what's this WO's own.
          !pkg && !x.pkg && (x.approved || x.drafted)
            ? <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${x.approved ? "bg-[var(--state-released)]" : "bg-[var(--state-locked)]"}`} />{x.approved ? "Approved" : "Drafted"}, per the list</span>
            : null
        ) : p.noPkg && !x.pkg && !pkg ? null : pkg ? (() => {
          const s = packageStage(pkg);
          const word = pkg.status === "filed" ? "Filed" : pkg.status === "issued" ? "Printed" : pkg.status === "approved" ? "Approved" : "Draft";
          const dot = pkg.status === "filed" ? "bg-[var(--state-released)]" : pkg.status === "issued" ? "bg-[var(--state-held)]" : pkg.status === "approved" ? "bg-[var(--state-locked)]" : "bg-[var(--color-text-faint)]";
          return (
            <>
              <button type="button" onClick={() => p.onBuild(key)} className="inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2"><Package aria-hidden className="w-3.5 h-3.5" />Package</button>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${dot}`} />{word}{s.forms && s.issued ? `, ${s.signed} of ${s.forms} forms back` : ""}</span>
              {(pkg.pending?.length ?? 0) > 0 && <span className="font-medium text-[var(--state-held-text)]">{pkg.pending!.length} scan{pkg.pending!.length === 1 ? "" : "s"} to review</span>}
              {changed && <span className="font-medium text-[var(--state-held-text)]">List changed: {changeWords(changed)}</span>}
              {others.length > 0 && <span>Shared with WO {others.join(", ")}</span>}
            </>
          );
        })() : x.pkg ? (
          <>
            <Link href={x.pkg.href} className="inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2"><FileText aria-hidden className="w-3.5 h-3.5" />{x.pkg.label}</Link>
            {x.approved
              ? <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-released)]" />Approved{x.approvedBy ? ` by ${x.approvedBy}` : ""}</span>
              : p.canManage
                ? <Button variant="secondary" onClick={() => p.onApprove(x.wo)}><Check className="w-4 h-4" /> Mark approved</Button>
                : <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-held)]" />To approve</span>}
          </>
        ) : (
          <>
            {(x.approved || x.drafted) && <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${x.approved ? "bg-[var(--state-released)]" : "bg-[var(--state-locked)]"}`} />{x.approved ? "Approved" : "Drafted"}, per the list</span>}
            {canPkg
              ? <Button variant="secondary" onClick={() => p.onBuild(key)} loading={p.attaching === x.wo}><Package className="w-4 h-4" /> {group.length > 1 ? `Build package (${group.length} ${group.every((g) => isTypedItem(g.wo)) ? "jobs" : "WOs"})` : "Build package"}</Button>
              : !x.drafted && !x.approved && <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--color-text-faint)]" />No package yet</span>}
            {canPkg && others.length > 0 && <span>With WO {others.join(", ")} (same equipment)</span>}
          </>
        )}
        {schedSaid && <span className={sched?.cancelled ? "font-medium text-[var(--state-held-text)]" : sched && sched.done === sched.steps ? "font-medium text-[var(--state-released-text)]" : ""}>{schedSaid}</span>}
      </div>

      <div className="[grid-area:menu] justify-self-end self-start @max-4xl:-mt-2.5 @max-4xl:-mr-2">
        {menu.length > 0 && <MoreMenu items={menu} label={typed ? `${x.what}: more` : `WO ${x.wo}: more`} iconOnly triggerClass="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]" />}
      </div>

      {edit && (
        <form className="[grid-column:1/-1] mt-2 grid gap-2 @2xl:grid-cols-[1fr_10rem_9rem] items-end" onSubmit={(e) => { e.preventDefault(); setSaving(true); void p.onSave(x, edit).then((err) => { setSaving(false); if (err) setEditErr(err); else setEdit(null); }); }}>
          <label className="grid gap-1 text-caption text-[var(--color-text-muted)]">What the work is<input value={edit.what} onChange={(e) => setEdit({ ...edit, what: e.target.value })} className={fieldCls} autoFocus /></label>
          <label className="grid gap-1 text-caption text-[var(--color-text-muted)]">Equipment<input value={edit.equipment} onChange={(e) => setEdit({ ...edit, equipment: e.target.value })} className={fieldCls} /></label>
          <label className="grid gap-1 text-caption text-[var(--color-text-muted)]">WO number<input value={edit.wo} disabled={!typed} placeholder="If it has one" onChange={(e) => setEdit({ ...edit, wo: e.target.value })} className={`${fieldCls} disabled:opacity-60`} /></label>
          <div className="@2xl:col-span-3 flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" loading={saving}>Save</Button>
            <Button type="button" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            {!x.typed && <span className="text-caption text-[var(--color-text-muted)]">The next import of the list puts back what the list says.</span>}
          </div>
          {editErr && <p className="@2xl:col-span-3 text-body font-medium text-[var(--state-overdue-text)]">{editErr}</p>}
        </form>
      )}
    </li>
  );
}
