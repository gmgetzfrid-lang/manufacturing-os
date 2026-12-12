"use client";
// UnitGlance - "Unit at a glance": every work order on the project as one
// square, colored by where its package stands (or, once the work runs,
// where its work stands). Point at a square (or tap it, or move to it with
// the keys) for its work order, equipment, job and state. A state picked
// lights its squares, the rest dim and shrink with a short ripple. The
// equipment types are listed under them, in columns, each with its work
// orders and pieces of equipment and a small bar; pointing at one lights
// its squares, clicking picks it: the same pick as the work order list's
// Type (lib/scopeTally), so picked in either place, both follow. Every
// number says what it counts.
// Squares are a chart: on a phone, a tap anywhere in the grid takes the
// nearest square; the state chips and equipment rows are full-size taps.
// Every figure is read from the scope, its packages and the schedule.

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import { loadScope, scopeKey, SCOPE_CHANGED, type ScopeState } from "@/lib/scopeStore";
import { loadPackages, packagesKept, PACKAGE_STATES, PACKAGE_STATE_WORDS, PACKAGES_CHANGED, packageState, type PackageState, type ProjectPackages } from "@/lib/woPackages";
import { scheduleByWo, woKey, isTypedItem, type WoOnSchedule } from "@/lib/woIntake";
import { groupsWithPackages } from "@/lib/packageSync";
import { codebookKey, sharedCodebook, EMPTY_CODEBOOK, type Codebook } from "@/lib/codebook";
import { lastLoaded } from "@/lib/warmLoads";
import { scopeClass, NONE } from "@/lib/woClass";
import { goToPlanPart, scrollToEl, showPlanPart } from "@/lib/planView";
import { equipmentOf, readScopePick, SCOPE_PICK, showScopeState, tally, tallyWords, typeName, writeScopePick, type ScopePick } from "@/lib/scopeTally";
import { requestSetup } from "@/lib/scheduleSetup";
import { schedRowsOf } from "@/components/projects/projectLife";
import { Segmented } from "@/components/ui/Segmented";
import type { Milestone } from "@/types/schema";

type WorkState = "off" | "planned" | "running" | "done" | "cancelled";
const WORK_STATES: WorkState[] = ["off", "planned", "running", "done", "cancelled"];
const WORK_WORDS: Record<WorkState, string> = { off: "Not on the schedule", planned: "Not started", running: "Under way", done: "Done", cancelled: "Cancelled" };
type Lens = "pkg" | "work";

/** Each state's color; "hollow" draws an outline instead of a fill. */
const PKG_COLOR: Record<PackageState, string> = {
  none: "hollow", draft: "var(--state-draft)", approved: "var(--state-locked)", printed: "var(--state-held)",
  partial: "color-mix(in srgb, var(--state-held) 55%, var(--color-surface))",
  back: "color-mix(in srgb, var(--state-released) 55%, var(--color-surface))",
  filed: "var(--state-released)",
};
const WORK_COLOR: Record<WorkState, string> = {
  off: "hollow", planned: "var(--state-draft)", running: "var(--state-locked)", done: "var(--state-released)",
  cancelled: "color-mix(in srgb, var(--color-text) 14%, var(--color-surface))",
};
/** Counted as ready: approved or further along. */
const READY: PackageState[] = ["approved", "printed", "partial", "back", "filed"];

interface Square {
  wo: string; label: string; tag: string; name: string; job: string;
  /** Its equipment type and unit codes (NONE when not known), its piece of equipment, its package. */
  type: string; unit: string; equipment: string; pkgKey: string; category: string;
  pkg: PackageState; work: WorkState;
}

const fill = (c: string): React.CSSProperties => (c === "hollow"
  ? { background: "transparent", boxShadow: "inset 0 0 0 1.5px var(--color-border-strong)" }
  : { background: c });

export default function UnitGlance({ orgId, projectId, steps, canManage }: {
  orgId: string; projectId: string;
  /** The project's schedule steps (cancelled left out), for the work. */
  steps: Milestone[] | null;
  canManage: boolean;
}) {
  // Each starts from what this project showed last time (lib/warmLoads), so
  // coming back to the Overview draws the card at once; all three are still
  // read again below.
  const [scope, setScope] = useState<ScopeState | null | undefined>(() => lastLoaded<ScopeState | null>(scopeKey(projectId)));
  const [pkgs, setPkgs] = useState<ProjectPackages | null>(() => lastLoaded<ProjectPackages>(packagesKept(orgId, projectId)) ?? null);
  const [book, setBook] = useState<Codebook>(() => lastLoaded<Codebook>(codebookKey(orgId)) ?? EMPTY_CODEBOOK);
  // The scope is read again when the scope changes, the packages when a
  // package does (each change read both, every time).
  const [scopeRev, setScopeRev] = useState(0);
  const [pkgRev, setPkgRev] = useState(0);
  useEffect(() => {
    const onScope = (e: Event) => { if ((e as CustomEvent).detail === projectId) setScopeRev((r) => r + 1); };
    const onPkg = (e: Event) => { if ((e as CustomEvent<{ projectId: string }>).detail?.projectId === projectId) setPkgRev((r) => r + 1); };
    window.addEventListener(SCOPE_CHANGED, onScope);
    window.addEventListener(PACKAGES_CHANGED, onPkg);
    return () => { window.removeEventListener(SCOPE_CHANGED, onScope); window.removeEventListener(PACKAGES_CHANGED, onPkg); };
  }, [projectId]);
  useEffect(() => {
    let live = true;
    loadScope(projectId).then((s) => { if (live) setScope(s); }, () => { if (live) setScope(null); });
    return () => { live = false; };
  }, [projectId, scopeRev]);
  useEffect(() => {
    let live = true;
    loadPackages(orgId, projectId).then((p) => { if (live) setPkgs(p); }, () => undefined);
    return () => { live = false; };
  }, [orgId, projectId, pkgRev]);
  useEffect(() => {
    let live = true;
    sharedCodebook(orgId).then((b) => { if (live) setBook(b); }, () => undefined);
    return () => { live = false; };
  }, [orgId]);

  // The schedule's work orders, and how far each is.
  const byWo = useMemo<Record<string, WoOnSchedule>>(() => (steps?.length ? scheduleByWo(schedRowsOf(steps)).byWo : {}), [steps]);
  const workOf = useCallback((wo: string): WorkState => {
    const s = byWo[woKey(wo)] ?? byWo[wo];
    if (!s) return "off";
    if (s.cancelled) return "cancelled";
    if (s.steps > 0 && s.done >= s.steps) return "done";
    return s.started > 0 || s.done > 0 ? "running" : "planned";
  }, [byWo]);

  const squares = useMemo<Square[]>(() => {
    const items = scope?.items ?? [];
    if (items.length) {
      const state = new Map<string, PackageState>(), pkgKey = new Map<string, string>();
      for (const [key, group] of groupsWithPackages(items, pkgs?.packages)) {
        const pk = pkgs?.packages?.[key];
        for (const x of group) { state.set(x.wo, packageState(x, pk)); pkgKey.set(x.wo, key); }
      }
      return items.map((x) => {
        const c = scopeClass(x, book);
        const typed = isTypedItem(x.wo);
        return {
          wo: x.wo, label: typed ? (x.tag || x.what.slice(0, 32)) : `WO ${x.wo}`, tag: x.tag, name: x.equipmentName, job: x.what,
          type: c.type ?? NONE, unit: c.unit ?? NONE, equipment: equipmentOf(x), pkgKey: pkgKey.get(x.wo) ?? x.wo, category: x.category,
          pkg: state.get(x.wo) ?? "none", work: workOf(x.wo),
        };
      });
    }
    // No list: the schedule's own work orders.
    return Object.entries(byWo).map(([wo, s]) => ({
      wo, label: `WO ${wo}`, tag: "", name: "", job: s.name,
      type: NONE, unit: NONE, equipment: `wo:${wo}`, pkgKey: wo, category: "", pkg: "none" as PackageState, work: workOf(wo),
    }));
  }, [scope, pkgs, book, byWo, workOf]);

  const fromList = !!scope?.items.length;
  const pkgSkipped = !!scope?.skipped?.includes("pkg");
  const onSchedule = squares.some((s) => s.work !== "off");
  const started = squares.some((s) => s.work === "running" || s.work === "done");
  const lenses: Lens[] = [...(fromList && !pkgSkipped ? ["pkg" as const] : []), ...(onSchedule || !fromList || pkgSkipped ? ["work" as const] : [])];
  const [lensPick, setLens] = useState<Lens | null>(null);
  const lens: Lens = lensPick && lenses.includes(lensPick) ? lensPick : started && lenses.includes("work") ? "work" : lenses[0] ?? "work";
  const stateOf = useCallback((s: Square): string => (lens === "pkg" ? s.pkg : s.work), [lens]);
  const colorOf = (st: string) => (lens === "pkg" ? PKG_COLOR[st as PackageState] : WORK_COLOR[st as WorkState]);
  const wordOf = (st: string) => (lens === "pkg" ? PACKAGE_STATE_WORDS[st as PackageState] : WORK_WORDS[st as WorkState]);
  const order: string[] = lens === "pkg" ? PACKAGE_STATES : WORK_STATES;

  // The states there are (only those get a chip), and the equipment types
  // (named as the work order list's Type picker names them).
  const states = useMemo(() => order.map((k) => ({ k, n: squares.filter((s) => stateOf(s) === k).length })).filter((x) => x.n > 0), [order, squares, stateOf]);
  const groups = useMemo(() => {
    if (!fromList) return [];
    const m = new Map<string, Square[]>();
    for (const s of squares) m.set(s.type, [...(m.get(s.type) ?? []), s]);
    return [...m.entries()].map(([code, list]) => ({ code, name: typeName(code, book, list), list }))
      .sort((a, b) => (a.code === NONE ? 1 : b.code === NONE ? -1 : b.list.length - a.list.length || a.name.localeCompare(b.name)));
  }, [squares, book, fromList]);

  // The unit and type picked: one pick with the work order list below.
  const [pick, setPick] = useState<ScopePick>(() => readScopePick(projectId));
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ projectId: string; pick: ScopePick }>).detail; if (d?.projectId === projectId) setPick(d.pick); };
    window.addEventListener(SCOPE_PICK, on);
    return () => window.removeEventListener(SCOPE_PICK, on);
  }, [projectId]);
  const pickType = (code: string | null) => writeScopePick(projectId, { units: pick.units, types: code ? [code] : [] });

  // What lights: a state and a type picked (both must match), or a type pointed at.
  const [pickState, setPickState] = useState<string | null>(null);
  const [hoverGroup, setHoverGroup] = useState<string | null>(null);
  const stateOn = pickState && states.some((x) => x.k === pickState) ? pickState : null;
  const typesOn = fromList ? (hoverGroup ? [hoverGroup] : pick.types) : [];
  const unitsOn = fromList ? pick.units : [];
  const filtering = !!stateOn || typesOn.length > 0 || unitsOn.length > 0;
  const match = (s: Square) => (!stateOn || stateOf(s) === stateOn) && (!typesOn.length || typesOn.includes(s.type)) && (!unitsOn.length || unitsOn.includes(s.unit));
  const matched = filtering ? squares.filter(match) : squares;
  const nameOf = (code: string) => groups.find((g) => g.code === code)?.name ?? typeName(code, book, []);
  const pkgsCounted = fromList && !pkgSkipped;

  // The square shown in the tip, and the one the keys are on.
  const [tipAt, setTipAt] = useState<number | null>(null);
  const [focusAt, setFocusAt] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const tipId = useId();
  const colsOf = () => {
    const g = gridRef.current;
    return g ? Math.max(1, getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length) : 12;
  };
  const sqEl = (i: number) => gridRef.current?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`) ?? null;
  const moveTo = (i: number) => {
    const j = Math.max(0, Math.min(squares.length - 1, i));
    setFocusAt(j);
    setTipAt(j);
    sqEl(j)?.focus();
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const cols = colsOf();
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    if (e.key in step) { e.preventDefault(); moveTo(i + step[e.key]); }
    else if (e.key === "Home") { e.preventDefault(); moveTo(0); }
    else if (e.key === "End") { e.preventDefault(); moveTo(squares.length - 1); }
    else if (e.key === "Escape") setTipAt(null);
  };
  // A tap in the grid takes the nearest square (they are small on a phone).
  const nearest = (x: number, y: number): number | null => {
    let best: number | null = null, bd = Infinity;
    gridRef.current?.querySelectorAll<HTMLElement>("[data-i]").forEach((el) => {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
      if (d < bd) { bd = d; best = Number(el.dataset.i); }
    });
    return best;
  };
  const coarse = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const onGridClick = (e: React.MouseEvent) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    const i = hit ? Number(hit.dataset.i) : nearest(e.clientX, e.clientY);
    if (i == null) return;
    setFocusAt(i);
    if (coarse() || e.detail === 0) { setTipAt((t) => (t === i && hit ? null : i)); return; }
    // A mouse: the click finds the work order in the list (the Scope part).
    const wo = squares[i].wo;
    showPlanPart("scope", () => {
      const row = document.getElementById(`wo-${wo}`);
      if (row) { scrollToEl(row, "center"); row.classList.add("ui-reveal"); window.setTimeout(() => row.classList.remove("ui-reveal"), 400); }
    });
  };
  // A tap outside lets the tip go.
  useEffect(() => {
    if (tipAt == null) return;
    const off = (e: PointerEvent) => { if (!gridRef.current?.contains(e.target as Node)) setTipAt(null); };
    const gone = () => setTipAt(null);
    window.addEventListener("pointerdown", off);
    window.addEventListener("scroll", gone, true);
    return () => { window.removeEventListener("pointerdown", off); window.removeEventListener("scroll", gone, true); };
  }, [tipAt]);

  // On a phone: the five largest kinds, then the rest on asking.
  const [allGroups, setAllGroups] = useState(false);
  // Not read yet (the first visit to this project): the card's own box at a
  // set height, so the page under it doesn't jump when the squares land.
  if (scope === undefined) return (
    <section aria-labelledby="glance-title" aria-busy="true" className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] p-4 sm:p-5">
      <h2 id="glance-title" className="font-display text-section font-semibold text-[var(--color-text)]">Unit at a glance</h2>
      <div role="status" aria-label="Reading the work orders" className="ui-skeleton mt-4 h-40 rounded-lg" />
    </section>
  );
  const n = squares.length;
  const typedOnly = fromList && squares.every((s) => isTypedItem(s.wo));
  const noun = typedOnly ? (n === 1 ? "job" : "jobs") : (n === 1 ? "work order" : "work orders");
  // "69 work orders on 52 pieces of equipment, 58 packages".
  const said = (list: Square[], of?: number) => (fromList && !typedOnly
    ? tallyWords(tally(list.map((s) => ({ wo: s.wo, equipment: s.equipment })), (wo) => list.find((s) => s.wo === wo)?.pkgKey), { of, packages: pkgsCounted })
    : `${of != null ? `${list.length} of ${of}` : list.length} ${noun}`);

  if (!n) {
    // The add form is in the Scope part: that part first, then the form.
    const addWork = () => showPlanPart("scope", () => {
      const box = document.getElementById("add-work");
      if (box) { scrollToEl(box, "center"); box.querySelector<HTMLInputElement>("input, textarea")?.focus(); }
      else requestSetup();
    });
    return (
      <section aria-labelledby="glance-title" className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] p-4 sm:p-5">
        <h2 id="glance-title" className="font-display text-section font-semibold text-[var(--color-text)]">Unit at a glance</h2>
        <p className="mt-1 text-body text-[var(--color-text-muted)]">
          Each work order shows here as a square once the work is in.{" "}
          {canManage && <button type="button" onClick={addWork} className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Add the work</button>}
        </p>
      </section>
    );
  }

  const readyN = (list: Square[]) => (lens === "pkg" ? list.filter((s) => READY.includes(s.pkg)).length : list.filter((s) => s.work === "done").length);
  const tipSq = tipAt != null ? squares[tipAt] : null;
  return (
    <section aria-labelledby="glance-title" className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="glance-title" className="font-display text-section font-semibold text-[var(--color-text)]">Unit at a glance</h2>
        <span className="text-body tabular-nums text-[var(--color-text-muted)]">{said(squares)}</span>
        {lenses.length > 1 && (
          <Segmented label="Color the squares by" className="ml-auto max-sm:!w-full" value={lens} onChange={(v) => { setLens(v); setPickState(null); }}
            options={[{ value: "pkg", label: "Packages" }, { value: "work", label: "Work" }]} />
        )}
      </div>
      <p className="mt-1 text-body text-[var(--color-text-muted)]">Each square is one {fromList && noun.startsWith("job") ? "job" : "work order"}. Point at one or tap it; pick a state to find them.</p>

      {/* Stacked, full width: the squares, their states, then the kinds in
          columns. Never the kinds in a tall column beside two rows of squares
          (a big empty hole on a desk). */}
      <div className="mt-4 grid gap-5">
        <div className="min-w-0">
          {/* The squares: one control, arrow keys move along them. */}
          <div ref={gridRef} role="group" aria-label={`${n} ${noun}, colored by ${lens === "pkg" ? "package" : "work"} state`}
            onClick={onGridClick} onPointerLeave={(e) => { if (e.pointerType === "mouse") setTipAt(null); }}
            className="grid grid-cols-12 gap-[5px] sm:[grid-template-columns:repeat(auto-fill,minmax(22px,1fr))] sm:gap-1.5">
            {squares.map((s, i) => {
              const st = stateOf(s);
              const on = !filtering || match(s);
              const hot = tipAt === i;
              return (
                <button key={s.wo} type="button" data-i={i} tabIndex={i === focusAt ? 0 : -1}
                  aria-label={`${s.label}${s.tag ? `, ${s.tag}` : ""}${s.job ? `, ${s.job}` : ""}: ${wordOf(st)}`}
                  aria-describedby={hot ? tipId : undefined}
                  onKeyDown={(e) => onKey(e, i)} onFocus={(e) => { setFocusAt(i); if (e.currentTarget.matches(":focus-visible")) setTipAt(i); }}
                  onPointerEnter={(e) => { if (e.pointerType === "mouse") setTipAt(i); }}
                  className={`aspect-square rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface)] transition-[scale,opacity,box-shadow] duration-200 motion-reduce:transition-none ${hot ? "relative z-[1] scale-125 shadow-[var(--shadow-lg)]" : on ? "" : "opacity-[0.16] scale-[0.72]"}`}
                  style={{ ...fill(colorOf(st)), transitionDelay: filtering && !hot ? `${Math.min(i, 60) * 1.5}ms` : "0ms" }} />
              );
            })}
          </div>
          {/* The states there are: each finds its squares. */}
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Find by state">
            {states.map(({ k, n: c }) => (
              <button key={k} type="button" aria-pressed={stateOn === k} onClick={() => setPickState(stateOn === k ? null : k)} className="ui-chip">
                <span aria-hidden className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={fill(colorOf(k))} />
                {wordOf(k)} <span className="tabular-nums text-[var(--color-text-muted)]">{c}</span>
              </button>
            ))}
          </div>
          <p aria-live="polite" className={`mt-3 text-body text-[var(--color-text-muted)] ${filtering && !hoverGroup ? "" : "sr-only"}`}>
            {filtering && <>{[typesOn.map(nameOf).join(", "), stateOn ? wordOf(stateOn) : null].filter(Boolean).join(", ")}: <span className="tabular-nums">{said(matched, n)}</span>.{" "}
              {!hoverGroup && <button type="button" onClick={() => { setPickState(null); writeScopePick(projectId, { units: [], types: [] }); }} className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Clear</button>}</>}
          </p>
          {/* The picked ones in the list, filtered the same (Dec 11: a pick
              only dimmed squares; finding them meant hunting for the list). */}
          {filtering && !hoverGroup && fromList && (lens === "pkg" || !stateOn) && (
            <button type="button" onClick={() => { showScopeState(projectId, stateOn ?? "all"); goToPlanPart("scope", "wo-list"); }}
              className="mt-1 inline-flex items-center gap-0.5 min-h-9 pointer-coarse:min-h-11 text-body font-semibold text-[var(--color-accent-text)] hover:underline underline-offset-2">
              See {matched.length === 1 ? "it" : `these ${matched.length}`} in the list<ChevronRight aria-hidden className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* The equipment types: point to light their squares, click to pick
            one (the work order list below follows). */}
        {groups.length > 1 && (
          <div className="min-w-0">
            <h3 className="text-body font-semibold text-[var(--color-text)]">By equipment type</h3>
            <ul className="mt-1 grid gap-x-8 gap-y-0.5 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
              {groups.map((g, gi) => {
                const ready = readyN(g.list);
                const pressed = pick.types.length === 1 && pick.types[0] === g.code;
                const eq = new Set(g.list.map((s) => s.equipment)).size;
                return (
                  <li key={g.code} className={!allGroups && gi >= 5 && !pressed ? "max-sm:hidden" : undefined}>
                    <button type="button" aria-pressed={pressed} onClick={() => pickType(pressed ? null : g.code)}
                      aria-label={`${g.name}: ${g.list.length} work order${g.list.length === 1 ? "" : "s"} on ${eq} piece${eq === 1 ? "" : "s"} of equipment, ${ready} ${lens === "pkg" ? "ready" : "done"}`}
                      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHoverGroup(g.code); }} onPointerLeave={() => setHoverGroup(null)}
                      onFocus={() => setHoverGroup(g.code)} onBlur={() => setHoverGroup(null)}
                      className={`ui-press w-full grid min-h-11 px-2 -mx-2 py-1.5 rounded-xl text-left transition-colors ${pressed ? "bg-[color-mix(in_srgb,var(--color-current)_10%,transparent)]" : "hover:bg-[var(--color-surface-2)]"}`}>
                      <span className="min-w-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-baseline">
                        <b className="truncate text-body font-semibold text-[var(--color-text)]">{g.name}</b>
                        <span className="text-body tabular-nums text-[var(--color-text-muted)] whitespace-nowrap">{ready} of {g.list.length} {lens === "pkg" ? "ready" : "done"}</span>
                        <span aria-hidden className="col-span-2 mt-1 flex h-1.5 rounded-full overflow-hidden bg-[var(--color-surface-2)]">
                          {order.map((k) => {
                            const c = g.list.filter((s) => stateOf(s) === k).length;
                            const col = colorOf(k);
                            return c ? <span key={k} className="ui-grow h-full" style={{ width: `${(c / g.list.length) * 100}%`, background: col === "hollow" ? "var(--color-border-strong)" : col }} /> : null;
                          })}
                        </span>
                        <span aria-hidden className="col-span-2 mt-1 text-caption tabular-nums text-[var(--color-text-muted)]">
                          {g.list.length} WO{g.list.length === 1 ? "" : "s"} on {eq} piece{eq === 1 ? "" : "s"} of equipment
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {groups.length > 5 && (
              <button type="button" onClick={() => setAllGroups((v) => !v)} className="sm:hidden mt-1 inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                {allGroups ? "Show fewer" : `Show ${groups.length - 5} more`}
              </button>
            )}
          </div>
        )}
      </div>

      {tipSq && tipAt != null && <Tip id={tipId} grid={gridRef} at={tipAt} sq={tipSq} word={wordOf(stateOf(tipSq))} color={colorOf(stateOf(tipSq))} />}
    </section>
  );
}

/** The square's tip: above it, or under it near the top of the screen. */
function Tip({ id, grid, at, sq, word, color }: { id: string; grid: React.RefObject<HTMLDivElement | null>; at: number; sq: Square; word: string; color: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  React.useLayoutEffect(() => {
    const t = ref.current;
    const anchor = grid.current?.querySelector<HTMLElement>(`[data-i="${at}"]`);
    if (!anchor || !t) return;
    const r = anchor.getBoundingClientRect();
    const tw = t.offsetWidth, th = t.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    let y = r.top - th - 10;
    if (y < 64) y = r.bottom + 10;
    setPos({ x, y });
  }, [grid, at, sq]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={ref} id={id} role="tooltip"
      className="fixed z-[90] pointer-events-none max-w-[260px] rounded-xl px-3 py-2.5 bg-[#1f2733] text-white shadow-[var(--shadow-lg)] text-body leading-snug ui-float-in"
      style={{ left: pos?.x ?? -9999, top: pos?.y ?? -9999 }}>
      <b className="block font-semibold">{sq.label}{sq.tag ? ` · ${sq.tag}` : ""}</b>
      {sq.name && <span className="block text-white/80">{sq.name}</span>}
      {sq.job && <span className="block">{sq.job}</span>}
      <span className="mt-1 flex items-center gap-1.5">
        <span aria-hidden className="w-2.5 h-2.5 rounded-[3px]" style={color === "hollow" ? { boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.7)" } : { background: color }} />
        {word}
      </span>
    </div>,
    document.body,
  );
}
