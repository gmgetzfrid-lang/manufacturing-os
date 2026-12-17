"use client";

// /projects - every project you can see, as cards.
//
// Public projects are visible to every user in the org; private projects
// surface only for members + owners. Admin / DocCtrl always see everything.
// Most recent activity first. Each project is one card (ProjectCard): its
// countdown, where it is in its life, how far along, its crew, and a small
// calendar with today marked. One switch picks the view (All, Active,
// Planning, Done); whose projects, search, unit and kind narrow it.
// Several kinds of project (Turnarounds, Capital projects...: Setup ›
// Project type, else read from the name) are grouped, each foldable.

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, ChevronDown, Download, FolderKanban } from "lucide-react";
import { listedTypeOf, typePlural, typeOrder } from "@/lib/projectType";
import { loadProjectUnits, type UnitChoice } from "@/lib/projectEquipment";
import { useRole } from "@/components/providers/RoleContext";
import { appAlert } from "@/components/providers/DialogProvider";
import { PageShell } from "@/components/ui/PageShell";
import { PageHero, PageBody, heroPrimary, heroQuiet } from "@/components/ui/PageHero";
import { bandInput, bandInputIcon, bandSelect } from "@/components/admin/band";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { EmptyState } from "@/components/ui/EmptyState";
import MoreMenu from "@/components/ui/MoreMenu";
import { badgeText } from "@/lib/badge";
import { listProjects, myProjectIds } from "@/lib/projects";
import NewTurnaround from "@/components/projects/setup/NewTurnaround";
import { exportAllProjectsToCsv } from "@/lib/projectExport";
import StaleCheckoutBanner from "@/components/projects/StaleCheckoutBanner";
import { ProjectCard, useProjectCardFacts } from "@/components/projects/ProjectCard";
import { useProjectNeeds } from "@/hooks/useTicketNotifications";
import { Segmented } from "@/components/ui/Segmented";
import { isLate, lifeOf, spansOf, todayFor, windowOf } from "@/components/projects/projectLife";
import type { Project } from "@/types/schema";
import { sayError } from "@/components/projects/sayError";
import { listFilter } from "@/lib/fuzzySearch";

type View = "all" | "active" | "planning" | "done" | "closed";
const VIEW_WORD: Record<View, string> = { all: "", active: "active ", planning: "planning ", done: "done ", closed: "cancelled or archived " };
// Running first, then done, then the rest; most recent activity within each.
const STATUS_ORDER: Record<string, number> = { active: 0, paused: 0, completed: 1, cancelled: 2, archived: 2 };

export default function ProjectsPage() {
  const { activeOrgId, uid, userEmail, activeRole, hasAnyRole } = useRole();
  const isAdmin = hasAnyRole(["Admin", "DocCtrl"]);

  // Every project you can see, of every status: the views, their counts
  // and the search all work on this one read.
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  // `loading` starts true so the pre-org-resolve frame shows the outline
  // instead of flashing the "create your first project" empty state.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim().toLowerCase());
  const [showCreate, setShowCreate] = useState(false);
  // "+" on Projects in the side menu: /projects?new=1 opens the form (the
  // address goes back to /projects); already here, it says so directly.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("new") === "1") {
      setShowCreate(true);
      window.history.replaceState(null, "", "/projects");
    }
    const open = () => setShowCreate(true);
    window.addEventListener("mfgos:new-project", open);
    return () => window.removeEventListener("mfgos:new-project", open);
  }, []);
  const hasLoadedOnce = useRef(false);
  // The projects you own or are a member of: the page shows these unless
  // you switch to All projects (remembered on this device).
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [scope, setScopeState] = useState<"mine" | "all">("mine");
  useEffect(() => {
    try { if (localStorage.getItem("projects:scope") === "all") setScopeState("all"); } catch { /* private mode */ }
  }, []);
  const setScope = (v: "mine" | "all") => {
    setScopeState(v);
    try { localStorage.setItem("projects:scope", v); } catch { /* private mode */ }
  };

  const refresh = useCallback(async () => {
    if (!activeOrgId || !uid) return;
    // Only the very first load shows the outline; later ones update in place.
    if (!hasLoadedOnce.current) setLoading(true);
    setError(null);
    try {
      const [all, my] = await Promise.all([
        listProjects({ orgId: activeOrgId, status: "all", visibleToUserId: isAdmin ? undefined : uid }),
        myProjectIds(activeOrgId, uid),
      ]);
      setAllProjects(all);
      setMine(my);
      hasLoadedOnce.current = true;
    } catch (e) {
      setError(sayError(e, "Failed to load projects"));
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, uid, isAdmin]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Everything below follows the scope: yours, or every project you can see.
  const inScope = useCallback((p: Project) => scope === "all" || (!!p.id && mine.has(p.id)), [scope, mine]);
  const scopedAll = useMemo(() => allProjects.filter(inScope), [allProjects, inScope]);

  // What each card shows beyond the row: its schedule, scope and crew.
  const { facts, settled } = useProjectCardFacts(activeOrgId, scopedAll);
  // What waits on you in each project (a scan to review): its card badges it.
  const needs = useProjectNeeds();
  // Today, read once (each project's own plant day from it).
  const [nowMs] = useState(() => Date.now());
  const viewOf = useCallback((p: Project): View => {
    if (p.status === "completed") return "done";
    if (p.status === "cancelled" || p.status === "archived") return "closed";
    const f = p.id ? facts.get(p.id) : undefined;
    return lifeOf(p, f?.work, f?.plan, todayFor(p, nowMs)).started ? "active" : "planning";
  }, [facts, nowMs]);

  // The search: name, description and MOC number.
  // A project named for equipment ("V-4 repair") is found by "v4".
  const matches = useMemo(() => { const found = listFilter(q); return (p: Project) => found(`${p.name ?? ""} ${p.description ?? ""} ${p.mocReference ?? ""}`); }, [q]);
  const counts = useMemo(() => {
    const c: Record<View, number> = { all: 0, active: 0, planning: 0, done: 0, closed: 0 };
    for (const p of scopedAll) {
      const v = viewOf(p);
      c[v]++;
      if (v !== "closed") c.all++;
    }
    return c;
  }, [scopedAll, viewOf]);
  const inView = useCallback((p: Project) => { const v = viewOf(p); return view === "all" ? v !== "closed" : v === view; }, [view, viewOf]);
  const viewProjects = useMemo(() => scopedAll.filter((p) => inView(p) && matches(p))
    .sort((a, b) => (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3)), [scopedAll, inView, matches]);

  // The units each project is on (Setup › Units & equipment): one picked
  // narrows the list to the projects on it.
  const [units, setUnits] = useState<{ byProject: Map<string, string[]>; units: UnitChoice[] } | null>(null);
  useEffect(() => {
    if (!activeOrgId) return;
    let alive = true;
    loadProjectUnits(activeOrgId).then((u) => { if (alive) setUnits(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [activeOrgId]);
  const [unitPick, setUnitPick] = useState<string>("");
  const unitChoices = useMemo(() => {
    if (!units) return [];
    const n = new Map<string, number>();
    for (const p of viewProjects) for (const c of units.byProject.get(p.id ?? "") ?? ["-"]) n.set(c, (n.get(c) ?? 0) + 1);
    return [...n.entries()].map(([code, k]) => ({ code, n: k, label: code === "-" ? "No unit set" : `${units.units.find((u) => u.code === code)?.label ?? `Unit ${code}`} (${code})` }))
      .sort((a, b) => (a.code === "-" ? 1 : b.code === "-" ? -1 : a.label.localeCompare(b.label)));
  }, [units, viewProjects]);
  // The kinds of project on screen, each with its projects. A kind picked
  // narrows the list to it.
  const groups = useMemo(() => {
    const onUnit = (p: Project) => !unitPick || (units?.byProject.get(p.id ?? "") ?? ["-"]).includes(unitPick);
    const m = new Map<string, { key: string; label: string; order: number; items: Project[] }>();
    for (const p of viewProjects.filter(onUnit)) {
      const t = listedTypeOf(p);
      const key = typePlural(t).toLowerCase();
      const g = m.get(key) ?? { key, label: typePlural(t), order: typeOrder(t), items: [] };
      g.items.push(p);
      m.set(key, g);
    }
    return [...m.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  }, [viewProjects, unitPick, units]);
  const [typePick, setTypeFilter] = useState<string | null>(null);
  // A kind with nothing left on screen (another view, a search) lets go.
  const typeFilter = typePick && groups.some((g) => g.key === typePick) ? typePick : null;
  const shownGroups = typeFilter ? groups.filter((g) => g.key === typeFilter) : groups;
  // Groups folded away on this device.
  const foldKey = `projects.folded:${activeOrgId ?? ""}`;
  const [folded, setFolded] = useState<Set<string>>(new Set());
  useEffect(() => {
    try { setFolded(new Set(JSON.parse(localStorage.getItem(foldKey) ?? "[]") as string[])); } catch { /* private mode */ }
  }, [foldKey]);
  const toggleFold = (key: string) => setFolded((f) => {
    const n = new Set(f);
    if (n.has(key)) n.delete(key); else n.add(key);
    try { localStorage.setItem(foldKey, JSON.stringify([...n])); } catch { /* private mode */ }
    return n;
  });

  // One calendar for every card on screen, so their days line up.
  const shownCount = shownGroups.reduce((n, g) => n + g.items.length, 0);
  const timeline = useMemo(() => {
    const live = shownGroups.flatMap((g) => g.items).filter((p) => p.status === "active" || p.status === "paused");
    const today = new Date(nowMs).toISOString().slice(0, 10);
    return windowOf(live.flatMap((p) => spansOf(p, p.id ? facts.get(p.id)?.work : undefined)), today);
  }, [shownGroups, facts, nowMs]);

  // The line at the top: how many are late.
  const nLate = useMemo(() => scopedAll.filter((p) => isLate(p, p.id ? facts.get(p.id)?.work : undefined, todayFor(p, nowMs))).length, [scopedAll, facts, nowMs]);
  const yours = scope === "mine";
  const narrowed = !!(q || unitPick || typeFilter);
  const clearAll = () => { setSearch(""); setUnitPick(""); setTypeFilter(null); };
  const link = "font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2";

  return (
    <PageShell width="work">
      <PageHero
        // How many sits on the switch below; the line says only what is late.
        kicker={<>
          {yours ? "Your projects" : "All projects"}
          {!loading && nLate > 0 && <span className="tabular-nums font-medium text-[var(--state-overdue-text)]"> · {nLate} late</span>}
        </>}
        title="Projects"
        tools={activeOrgId && allProjects.length > 0 ? (
          <MoreMenu triggerClass={heroQuiet} items={[{ icon: <Download className="w-4 h-4" />, label: "Export all to CSV", onClick: async () => {
            try { await exportAllProjectsToCsv(activeOrgId); }
            catch (e) { await appAlert({ message: sayError(e), tone: "danger" }); }
          } }]} />
        ) : undefined}
        primary={<button type="button" onClick={() => setShowCreate(true)} className={heroPrimary}><Plus className="w-4 h-4" /> New project</button>}
      >
        {/* What steers the list: the view as one switch, then whose,
            search, unit and kind as quiet controls. */}
        <div className="space-y-3">
          <Segmented label="Show" value={view} onChange={setView} className="max-sm:w-full"
            options={[
              { value: "all", label: "All", count: loading ? null : counts.all },
              // Active and Planning are known once each schedule is read: no count until then.
              { value: "active", label: "Active", count: loading || !settled ? null : counts.active },
              { value: "planning", label: "Planning", count: loading || !settled ? null : counts.planning },
              { value: "done", label: "Done", count: loading ? null : counts.done },
            ]} />
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-md max-sm:min-w-0 max-sm:basis-full">
              <Search className={bandInputIcon} />
              <input
                type="search" enterKeyHint="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name or MOC"
                aria-label="Search projects"
                className={bandInput}
              />
            </div>
            {/* Whose projects: yours (the default), or every one you can see. */}
            <label className="max-sm:flex-1 max-sm:min-w-0">
              <span className="sr-only">Whose projects</span>
              <select value={scope} onChange={(e) => setScope(e.target.value as "mine" | "all")} className={`${bandSelect} max-sm:w-full`}>
                <option value="mine">Your projects</option>
                <option value="all">All projects</option>
              </select>
            </label>
            {unitChoices.some((u) => u.code !== "-") && (
              <select value={unitPick} onChange={(e) => setUnitPick(e.target.value)} aria-label="Unit" className={`${bandSelect} max-sm:flex-1 max-sm:min-w-0`}>
                <option value="">All units</option>
                {unitChoices.map((u) => <option key={u.code} value={u.code}>{u.label} ({u.n})</option>)}
              </select>
            )}
            {groups.length > 1 && (
              <label className="max-sm:flex-1 max-sm:min-w-0">
                <span className="sr-only">Kind of project</span>
                <select value={typeFilter ?? ""} onChange={(e) => setTypeFilter(e.target.value || null)} className={`${bandSelect} max-sm:w-full`}>
                  <option value="">All kinds</option>
                  {groups.map((g) => <option key={g.key} value={g.key}>{g.label} ({badgeText(g.items.length)})</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
      </PageHero>

      <PageBody>
        {loading ? (
          <CardsOutline />
        ) : error ? (
          <ErrorNote title="Couldn't load projects." next={error} onRetry={() => void refresh()} />
        ) : allProjects.length === 0 ? (
          <EmptyState icon={FolderKanban} title="No projects yet."
            description="A project holds a job's schedule, shift reports, costs and close-out."
            action={<button type="button" onClick={() => setShowCreate(true)} className={heroQuiet}><Plus className="w-4 h-4" /> New project</button>} />
        ) : yours && scopedAll.length === 0 ? (
          <p className="text-reading text-[var(--color-text)]">
            You&apos;re not on any project yet.{" "}
            <button type="button" onClick={() => setScope("all")} className={link}>See all projects</button>
          </p>
        ) : viewProjects.length === 0 ? (
          <p className="text-reading text-[var(--color-text-muted)]">
            {q ? <>No {VIEW_WORD[view]}project named &ldquo;{search.trim()}&rdquo;.</> : view === "planning" ? "No projects in planning." : view === "closed" ? "No cancelled or archived projects." : `No ${VIEW_WORD[view]}projects.`}
            {" "}
            <button type="button" onClick={() => { setSearch(""); setView("all"); }} className={link}>{q ? "Clear filters" : "Show all"}</button>
          </p>
        ) : (
          <>
            {view === "closed" && (
              <p className="text-body text-[var(--color-text-muted)]">
                Cancelled and archived projects.{" "}
                <button type="button" onClick={() => setView("all")} className={link}>Back to all</button>
              </p>
            )}
            {narrowed && shownCount > 0 && (
              <p className="text-body text-[var(--color-text-muted)]">
                <span className="tabular-nums">{shownCount} of {view === "all" ? counts.all : counts[view]}</span> {VIEW_WORD[view]}projects{" "}
                <button type="button" onClick={clearAll} className={link}>Clear</button>
              </p>
            )}
            {shownGroups.map((g) => {
              const open = !folded.has(g.key) || !!typeFilter;
              const grid = (
                <div className="ui-stagger grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {g.items.map((p) => <ProjectCard key={p.id} project={p} facts={p.id ? facts.get(p.id) : undefined} timeline={timeline} needs={p.id ? needs.get(p.id) : undefined} />)}
                </div>
              );
              // One kind: just the cards. Several: each under its heading, foldable.
              if (shownGroups.length === 1 && groups.length === 1) return <React.Fragment key={g.key}>{grid}</React.Fragment>;
              return (
                <section key={g.key} aria-label={g.label} className="space-y-3">
                  <h2>
                    <button type="button" onClick={() => toggleFold(g.key)} aria-expanded={open}
                      className="inline-flex items-center gap-2 -ml-1 pl-1 pr-2 min-h-9 pointer-coarse:min-h-11 rounded-lg font-display text-section font-semibold text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                      <ChevronDown aria-hidden className={`ui-chevron w-4 h-4 text-[var(--color-text-muted)] ${open ? "" : "-rotate-90"}`} />
                      {g.label} <span className="text-reading font-normal tabular-nums text-[var(--color-text-muted)]">{g.items.length}</span>
                    </button>
                  </h2>
                  {open ? grid : (
                    <button type="button" onClick={() => toggleFold(g.key)} className="w-full px-4 min-h-11 rounded-xl border border-dashed border-[var(--color-border-strong)] text-left text-body text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
                      {g.items.length} project{g.items.length === 1 ? "" : "s"} folded away. Show them.
                    </button>
                  )}
                </section>
              );
            })}
            {shownCount === 0 && (
              <p className="text-reading text-[var(--color-text-muted)]">No projects on that unit.{" "}
                <button type="button" onClick={() => setUnitPick("")} className={link}>Show all units</button>
              </p>
            )}
            {groups.length > 1 && groups.some((g) => g.label === "Other projects") && (
              <p className="text-body text-[var(--color-text-muted)]">A project goes under its kind from its name, or from Setup › Project type.</p>
            )}
          </>
        )}
        {/* Cancelled and archived projects: out of the way, one tap in. */}
        {!loading && !error && view !== "closed" && counts.closed > 0 && (
          <p className="text-body text-[var(--color-text-muted)]">
            <span className="tabular-nums">{counts.closed}</span> cancelled or archived.{" "}
            <button type="button" onClick={() => { setView("closed"); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={link}>Show them</button>
          </p>
        )}
        <StaleCheckoutBanner userId={uid ?? undefined} />
      </PageBody>

      {showCreate && activeOrgId && uid && (
        <NewTurnaround
          orgId={activeOrgId}
          actorUserId={uid}
          actorEmail={userEmail ?? undefined}
          actorRole={activeRole}
          // It opens the new project itself.
          onClose={() => setShowCreate(false)}
        />
      )}
    </PageShell>
  );
}

/** The cards' outline while the list loads. */
function CardsOutline() {
  return (
    <div aria-label="Loading projects" className="grid gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 grid gap-3.5">
          <div className="flex justify-between gap-3"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-7 w-10" /></div>
          <Skeleton className="h-1.5 w-full" />
          <div className="flex items-center gap-3"><Skeleton className="h-11 w-11 rounded-full" /><Skeleton className="h-4 w-1/2" /></div>
        </div>
      ))}
    </div>
  );
}
