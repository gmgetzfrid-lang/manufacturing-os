"use client";

// ScopeList - a project in planning, driven from its work order list (Plan
// tab). On top, the planning path: Scope, Packages, Schedule, RFQ, Award,
// each with where it stands, and one button for the next thing to do (then
// the work, and close-out). Under it, the scope itself: counts, who is still
// adding scope, the work grouped as the list groups it, and on each work
// order its package (attached into document control, numbered, shared by
// every work order on the same piece of equipment) and whether it's
// approved. Once a schedule is in, each work order is matched to it by
// number: missing from the schedule, and on the schedule but not in the
// list, are named. "Import the list again" shows what changed before
// anything changes; packages stay with their work orders.

import type { ProjectPhase } from "@/lib/projectPhases";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Check, ChevronDown, ChevronRight, ClipboardList, ClipboardCheck, Clock, FileSpreadsheet, FileText, Upload, Package, CalendarRange, Handshake, HardHat, RotateCcw, Plus, Loader2 } from "lucide-react";
import { packageStepDo, planningPath, scheduleMatch, type PathKey } from "@/lib/planningPath";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import DropZone from "@/components/ui/DropZone";
import { appConfirm, appPrompt } from "@/components/providers/DialogProvider";
import { cancelMilestone, restoreCancelledMilestone } from "@/lib/milestones";
import { sayError } from "@/components/projects/sayError";
import ProjectFilePlace, { useProjectFileHome } from "@/components/projects/ProjectFilePlace";
import JobsScheduleDialog from "@/components/projects/setup/JobsScheduleDialog";
import RfqDialog from "@/components/projects/setup/RfqDialog";
import { uploadProjectFile } from "@/lib/projectUpload";
import { applyScope, diffScope, isTypedItem, packageGroup, pickSheet, readScope, shared, typedItem, woKey, type ScopeDiff, type ScopeRead, type ScopeWO } from "@/lib/woIntake";
import { InlineAddRow, type AddField } from "@/components/ui/InlineAddRow";
import Timeline, { type TimelineItem, type TimelineTone } from "@/components/ui/Timeline";
import UserAvatar from "@/components/ui/UserAvatar";
import { loadScope, readSheets, saveScope, scheduleFacts, scheduleFactsKey, scopeKey, LIST_ACCEPT, askScheduleImport, TYPED_SOURCE, type RemovedWO, type ScheduleFacts, type ScopeChange, type ScopeState } from "@/lib/scopeStore";
import { draftMissing, kitItem, loadKit, loadPackages, navIn, packagesKept, sayPackagesChanged, updatePackages, PACKAGES_CHANGED, EMPTY_KIT, type PackageKit, type PackageWalk, type ProjectPackages } from "@/lib/woPackages";
import type { PackageState } from "@/lib/woPackagesCore";
import { codebookKey, sharedCodebook, EMPTY_CODEBOOK, type Codebook } from "@/lib/codebook";
import { lastLoaded } from "@/lib/warmLoads";
import { linkUnitsFromList, unitName, EQUIPMENT_CHANGED } from "@/lib/projectEquipment";
import PackagesBar from "@/components/projects/packages/PackagesBar";
import dynamic from "next/dynamic";
import { orNotLoaded, OverlayNotLoaded } from "@/components/ui/NotLoaded";
// The builder and the kit load when one is opened (with them came the PDF
// code, on every tab of the project page).
const PackageBuilder = dynamic(orNotLoaded(() => import("@/components/projects/packages/PackageBuilder"), OverlayNotLoaded), { ssr: false });
const PackageKitDialog = dynamic(orNotLoaded(() => import("@/components/projects/packages/PackageKitDialog"), OverlayNotLoaded), { ssr: false });
import ListChanges, { ListChangesPreview } from "@/components/projects/packages/ListChanges";
import { groupsWithPackages, packageChanges, syncPackages } from "@/lib/packageSync";
import WoRegister from "@/components/projects/setup/WoRegister";
import { goToPlanPart, scrollToEl, showPlanPart } from "@/lib/planView";
import { backStepDepth, stepBackOneLayer, useBackStep } from "@/hooks/useBackStep";
import { clearPackageReturn, packageHref, packageLabel, rememberPackage } from "@/lib/packageReturn";
import { showScopeState, writeScopePick } from "@/lib/scopeTally";
import MoreMenu from "@/components/ui/MoreMenu";
import FormSheet from "@/components/ui/FormSheet";
import { useOrgBranding } from "@/components/providers/OrgBrandingProvider";
import { supabase } from "@/lib/supabase";

const when = (iso: string, tz?: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** A change to the scope on the timeline: the word and its dot. */
const KIND: Record<ScopeChange["kind"], { word: string; tone: TimelineTone }> = {
  added: { word: "Added", tone: "good" },
  removed: { word: "Removed", tone: "bad" },
  edited: { word: "Edited", tone: "info" },
  "put back": { word: "Put back", tone: "info" },
};

/** The planning path's current step's main action, handed to the page
 *  (its next-step card carries it as the screen's one accent button). */
export interface ScopeNext { key: PathKey; label: string; run?: () => void; href?: string; busy: boolean;
  /** What the button says while it works ("Building the packages"). */
  busyLabel?: string }

/** The steps after planning, from the page: the work, then close-out. Each
 *  says where it stands and goes to its tab. `active`: it's under way now
 *  (the work running, close-out open), so it's the current step whatever
 *  planning has left. */
export interface LifeStep { key: "work" | "close"; name: string; state: string; done: boolean; active: boolean; place: string; go: () => void }

const NO_PHASES: ProjectPhase[] = [];

export default function ScopeList({ orgId, projectId, projectName, phases = NO_PHASES, uid, canManage, noSchedule, actorEmail, finish, tz, onNext, pathButton = "accent", part = "all", life }: {
  orgId: string; projectId: string; projectName: string; uid: string | null; canManage: boolean; noSchedule: boolean; actorEmail?: string;
  /** The project's phases: an item added to a package's bill of materials takes its work order's. */
  phases?: ProjectPhase[];
  /** The plant's time zone, for a schedule made from the jobs. */
  tz: string;
  /** The target completion ("YYYY-MM-DD"), for the RFQ. */
  finish?: string;
  /** Told the current step's main action (null: none), for the page to
   *  show it at the top. */
  onNext?: (a: ScopeNext | null) => void;
  /** The current step's button in the path: the accent (the default), or
   *  quiet when the page shows the same action as its accent. */
  /** The current step's button in the path: the accent, quiet (the page's
   *  accent is elsewhere), or none (the page's next-step card is this very
   *  button, so it isn't said twice). */
  pathButton?: "accent" | "quiet" | "none";
  /** Which part shows (the Plan tab shows one at a time): the planning path,
   *  the list, both, or neither. The package and other dialogs open from
   *  any part, so the header's next-step button always works. */
  part?: "path" | "list" | "all" | "none";
  /** The work and close-out, after the planning steps (the whole project on one path). */
  life?: LifeStep[];
}) {
  // Drawn at once from what this project showed last time (lib/warmLoads)
  // while it is read again. `fresh` turns true once this visit's own reads
  // are in: the two effects that write on their own (packages synced to the
  // list, the schedule's work orders added) wait for it, so nothing is
  // written from a kept copy.
  const [scope, setScope] = useState<ScopeState | null | undefined>(() => lastLoaded<ScopeState | null>(scopeKey(projectId)));
  const [facts, setFacts] = useState<ScheduleFacts | null>(() => lastLoaded<ScheduleFacts>(scheduleFactsKey(projectId)) ?? null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<{ file: File; read: ScopeRead; diff: ScopeDiff } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState<string | null>(null);
  const [rfqOpen, setRfqOpen] = useState(false);
  const [makeOpen, setMakeOpen] = useState(false);
  const [needPlace, setNeedPlace] = useState(false);
  // The work order whose package file is waiting on the filing place.
  const [placeWo, setPlaceWo] = useState<string | null>(null);
  // "Add a job" under the list opens its boxes (the list is the main job here).
  const [adding, setAdding] = useState(false);
  // Which note above the list is open (each opens on a tap, in a sheet).
  const [sheet, setSheet] = useState<null | "sched" | "changes" | "coming">(null);
  const input = useRef<HTMLInputElement>(null);
  const pkgInput = useRef<HTMLInputElement>(null);
  const pkgFor = useRef<string | null>(null);
  const { home, setHome } = useProjectFileHome(orgId, projectId);
  // Work order packages: the workspace's kit and this project's packages.
  const [kit, setKit] = useState<PackageKit | null>(null);
  const [pkgs, setPkgs] = useState<ProjectPackages | null>(() => lastLoaded<ProjectPackages>(packagesKept(orgId, projectId)) ?? null);
  const [building, setBuilding] = useState<string | null>(null);
  // Going through packages one by one: the list's order as it's filtered
  // (kept from when a package opened, so one that moves to another tab as
  // it's built stays in the run), and whether to land on the step-out.
  const [liveWalk, setLiveWalk] = useState<PackageWalk>({ items: [], said: "" });
  const [walk, setWalk] = useState<PackageWalk | null>(null);
  const [soFirst, setSoFirst] = useState(false);
  // The open package's step-out is open (the builder says): the address
  // carries it, so a reload or the way back lands in the step-out again.
  const [soOpen, setSoOpen] = useState(false);
  // Opened from its row in the list (closing goes back to that row), or from
  // somewhere else: the packages bar, a notice, the change list (the page
  // stays where it was).
  const fromRow = useRef(false);
  const openPackage = (key: string, opts?: { stepOut?: boolean; walk?: PackageWalk; row?: boolean }) => {
    // (Previous and Next keep how the run began.)
    if (!building) fromRow.current = !!opts?.row;
    setWalk((w) => opts?.walk ?? w ?? liveWalk);
    setSoFirst(!!opts?.stepOut);
    setBuilding(key);
  };
  // A scan to review, from its notice or the project's "to review" card:
  // the package opens with the scan in the viewer.
  const [reviewing, setReviewing] = useState<string | null>(null);
  // Opened from the Materials tab ("In its package"): its bill of materials open.
  const [bomAsk, setBomAsk] = useState(false);
  /** Nothing open any more: the walk and what was asked of the package go with it. */
  const dropPackage = () => {
    setBuilding(null); setWalk(null); setSoFirst(false); setSoOpen(false); setReviewing(null); setBomAsk(false);
  };
  const closePackage = () => {
    const was = building;
    dropPackage();
    // Back on the list at the row it was opened from, lit for a moment
    // (closing used to land wherever the list happened to be). Opened from
    // anywhere else, the page doesn't jump away from what was just used.
    if (was) requestAnimationFrame(() => {
      const el = document.getElementById(`wo-${was}`);
      if (!el) return;
      if (fromRow.current) scrollToEl(el, "nearest");
      el.animate?.([{ backgroundColor: "var(--color-accent-soft)" }, { backgroundColor: "transparent" }], { duration: 2200, easing: "ease-out" });
    });
  };
  // The site codebook: each work order's unit and equipment type.
  const [book, setBook] = useState<Codebook | null>(() => lastLoaded<Codebook>(codebookKey(orgId)) ?? null);
  const [kitOpen, setKitOpen] = useState(false);
  // Opened for one part of the kit (the bill of materials), from a package.
  const [kitFocus, setKitFocus] = useState<"bom" | undefined>(undefined);
  const openKit = (focus?: "bom") => { setKitFocus(focus); setKitOpen(true); };
  const [drafting, setDrafting] = useState(false);
  const [pkgNote, setPkgNote] = useState<string | null>(null);
  const [scopeFailed, setScopeFailed] = useState(false);
  const [workspace, setWorkspace] = useState("");
  const { logoUrl } = useOrgBranding();

  const loadPkgs = useCallback(() => {
    // A re-read that fails keeps the last good copy: an empty one would close
    // an open package, and a step-out being written with it.
    loadPackages(orgId, projectId).then(setPkgs, () => setPkgs((p) => p ?? { packages: {} }));
  }, [orgId, projectId]);
  const load = useCallback(() => {
    // A read that fails is not "no list": the last good copy stays, and it is
    // said with a way to try again (a package asked for by a link is kept).
    const s = loadScope(projectId).then((v) => { setScope(v); setScopeFailed(false); }, () => { setScope((was) => was ?? null); setScopeFailed(true); });
    const f = scheduleFacts(projectId).then(setFacts, () => setFacts(null));
    // Both of this visit's reads are in (or failed): see `fresh` above.
    void Promise.all([s, f]).then(() => setFresh(true));
    loadKit(orgId).then(setKit, () => setKit(EMPTY_KIT));
    sharedCodebook(orgId).then(setBook, () => setBook(EMPTY_CODEBOOK));
    loadPkgs();
  }, [projectId, orgId, loadPkgs]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    void Promise.resolve(supabase.from("orgs").select("name").eq("id", orgId).maybeSingle()).then(({ data }) => setWorkspace(String((data as { name?: string } | null)?.name ?? "")), () => undefined);
  }, [orgId]);
  // A package changed anywhere on this page (the builder, the bar): read again.
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<{ projectId: string }>).detail?.projectId === projectId) loadPkgs(); };
    window.addEventListener(PACKAGES_CHANGED, on);
    return () => window.removeEventListener(PACKAGES_CHANGED, on);
  }, [projectId, loadPkgs]);
  // The list changed (imported again, a work order edited, removed or put
  // back, here or by someone else): drafts take their new work orders, and
  // what changed stays marked on them (lib/packageSync).
  const syncing = useRef(false);
  useEffect(() => {
    if (!fresh || !scope || !pkgs || !canManage || syncing.current) return;
    if (!syncPackages(pkgs, scope.items).changed.length) return;
    syncing.current = true;
    const items = scope.items;
    void updatePackages(orgId, projectId, (all) => syncPackages(all, items).next)
      .then((next) => { setPkgs(next); sayPackagesChanged(projectId); }, () => undefined)
      .finally(() => { syncing.current = false; });
  }, [fresh, scope, pkgs, canManage, orgId, projectId]);
  // A project whose work order list says which unit it's on, with nothing
  // linking it to a unit yet (made before the app linked it at the start):
  // linked once (lib/projectEquipment linkUnitsFromList), and said. Its
  // step-outs, equipment picks and Setup then start in the right unit.
  const unitsTried = useRef(false);
  useEffect(() => {
    if (!fresh || !scope?.items.length || !canManage || unitsTried.current) return;
    unitsTried.current = true;
    void linkUnitsFromList({ orgId, projectId, projectName, items: scope.items, actor: { id: uid, name: actorEmail ?? null } }).then((units) => {
      if (!units.length) return;
      setPkgNote(`This project is now linked to ${units.map((u) => unitName(u)).join(" and ")}, read from its work orders' equipment numbers. Change it in Setup, under Unit & equipment.`);
      window.dispatchEvent(new CustomEvent(EQUIPMENT_CHANGED));
    }, () => undefined);
  }, [fresh, scope, canManage, orgId, projectId, projectName, uid, actorEmail]);
  // Opened from a notification ("Signed form back") or the "to review"
  // card: straight to that package, and to the scan when it names one.
  // Read whenever the address changes, not only on the first load (a
  // notice opened while this project is already on screen).
  const search = useSearchParams();
  const askedPkg = search?.get("package") ?? null;
  const askedReview = search?.get("review") ?? null;
  /** The address rewritten in place. Quietly by default: the router's own
   *  state is kept and it isn't told, so nothing re-renders. `tell` lets the
   *  router see it: used to take an ask (package, review, bom) off, so the
   *  router forgets it and the same link opens it again the next time. The
   *  entry's Back-step mark is kept either way. */
  const writeAddress = (fn: (u: URL) => void, tell = false) => {
    try {
      const u = new URL(window.location.href);
      fn(u);
      if (u.href === window.location.href) return;
      const depth = backStepDepth();
      window.history.replaceState(tell ? (depth ? { backStep: depth } : null) : window.history.state, "", u.href);
    } catch { /* a convenience */ }
  };
  /** What a link asked for comes off the address, and the router is told. */
  const forgetAsk = () => writeAddress((u) => { for (const k of ["package", "stepout", "review", "bom"]) u.searchParams.delete(k); }, true);
  const buildingNow = useRef(building);
  useEffect(() => { buildingNow.current = building; });
  // A package named in the address opens: a link, a reload with one open, or
  // Back from a page a link in the package led to. The ask stays in the
  // address until the package is on screen (a reload while it loads still
  // opens it); it comes off below, as the Back step goes in over it.
  useEffect(() => {
    if (!askedPkg && !askedReview) return;
    if (askedReview) setReviewing(askedReview);
    if (!askedPkg || askedPkg === buildingNow.current) return;
    fromRow.current = false;
    const asked = new URLSearchParams(window.location.search);
    if (asked.has("bom")) setBomAsk(true);
    // Left with its step-out open (a reload, or the way back): open on it.
    if (asked.has("stepout")) setSoFirst(true);
    setBuilding(askedPkg);
  }, [askedPkg, askedReview]);
  // Bumped whenever the address should be read again (see the effect below).
  const [pops, setPops] = useState(0);
  /** The scan named in the address is open (or isn't waiting): off the address. */
  const reviewShown = useCallback(() => {
    setReviewing(null);
    try {
      if (!new URLSearchParams(window.location.search).has("review")) return;
      // The router is told (the same notice opens it again later). The open
      // package goes back on the address right after (the effect below).
      const u = new URL(window.location.href);
      for (const k of ["package", "stepout", "review", "bom"]) u.searchParams.delete(k);
      const depth = backStepDepth();
      window.history.replaceState(depth ? { backStep: depth } : null, "", u.href);
      setPops((n) => n + 1);
    } catch { /* a convenience */ }
  }, []);
  // The phone's Back with a package open steps out one layer (a viewer, a
  // sheet, then the package, each with its own ask) instead of leaving the
  // project. Held only while the package is really on screen: while it is
  // still loading, or isn't there at all, Back leaves as it should.
  const builderOn = !!building && !!kit && !!pkgs && !!scope;
  // The package is on screen. The entry a link came in on is cleaned before
  // the Back step goes in over it (closing steps back onto this entry: it
  // must not name the package still, or the package opens again by itself).
  // An entry that is already a step (a reload with the package open) is the
  // step itself: it keeps the package, and the hook takes it over.
  // (Before useBackStep: this runs first, then the step goes in.)
  useEffect(() => {
    if (builderOn && !backStepDepth()) forgetAsk();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only as the package comes on screen
  }, [builderOn]);
  useBackStep(builderOn, stepBackOneLayer);
  // The open package stays in the address: a phone that reloads comes back
  // to it. Written again after any Back (one that only closed a sheet over
  // the package put the step back in on the bare address under it), after
  // the router has caught up with an ask taken off, and as the page is put
  // away (a phone that drops the tab while he is in another app).
  useEffect(() => {
    const again = () => setPops((n) => n + 1);
    const away = () => { if (document.visibilityState === "hidden") again(); };
    window.addEventListener("popstate", again);
    document.addEventListener("visibilitychange", away);
    return () => { window.removeEventListener("popstate", again); document.removeEventListener("visibilitychange", away); };
  }, []);
  const lastBuilt = useRef<string | null>(null);
  useEffect(() => {
    const was = lastBuilt.current;
    lastBuilt.current = building;
    // Open: on the address once it is on screen (until then a link's ask stays as it came).
    // (Only on the package's own step in the history, the one the Back step
    // holds. Back has just taken that step off when the entry has no mark:
    // written there, the page's own entry would carry the package, and the
    // step back home would open it again.)
    // (Its step-out with it, while that is open: the same reload, or the way
    // back from a page a link led to, lands in the step-out again.)
    if (building) {
      if (builderOn && backStepDepth() > 0) writeAddress((u) => { u.searchParams.set("package", building); if (soOpen) u.searchParams.set("stepout", "1"); else u.searchParams.delete("stepout"); });
      return;
    }
    // Just closed: off the address. The router is told when it still holds the ask.
    if (was) writeAddress((u) => { u.searchParams.delete("package"); u.searchParams.delete("stepout"); }, !!askedPkg);
  }, [building, builderOn, soOpen, pops, askedPkg, askedReview]);
  // The way back ("Back to WO 1001", lib/packageReturn). With a package on
  // screen there is nothing to go back to: an older one is cleared. Leaving
  // this page with one still open (a jump from the command bar, say) keeps
  // the way back to it, on its step-out when that was open.
  useEffect(() => { if (builderOn) clearPackageReturn(); }, [builderOn, building]);
  const openNow = useRef<{ href: string; label: string } | null>(null);
  useEffect(() => {
    openNow.current = builderOn && building ? { href: packageHref(projectId, building, soOpen), label: packageLabel(pkgs?.packages[building]) } : null;
  });
  useEffect(() => () => { if (openNow.current) rememberPackage(openNow.current); }, []);

  // A link to a package that is gone (its work orders off the list, nothing
  // built for them, or no list at all): said, instead of an address that
  // opens nothing. The walk and the scan it asked for go with it.
  useEffect(() => {
    // (A list that didn't load says so by itself: the package is not called gone.)
    if (!building || !fresh || scope === undefined || scopeFailed) return;
    if (scope) {
      if (!pkgs) return;
      if (pkgs.packages[building] || scope.items.some((x) => x.wo === building) || groupsWithPackages(scope.items, pkgs.packages).has(building)) return;
    }
    setPkgNote("That package isn't in this project any more: its work orders are off the list.");
    dropPackage();
    forgetAsk();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dropPackage and forgetAsk only set state and the address
  }, [building, fresh, scope, pkgs, scopeFailed]);

  const vs = useMemo(() => (scope ? scheduleMatch(scope.items, facts) : null), [scope, facts]);

  const save = async (next: ScopeState) => { await saveScope(projectId, next); setScope(next); };
  // What a change made by hand is built on: this visit's read of the list,
  // never the kept copy drawn while that read is on its way (`fresh` above).
  // The save replaces the whole list, so a copy from an earlier visit would
  // write over what someone else changed since. Tapped before the read is
  // in: the list is read again first.
  const listNow = async (): Promise<ScopeState | null> => (fresh ? scope ?? null : loadScope(projectId, { fresh: true }));

  const apply = async (file: File, read: ScopeRead, diff?: ScopeDiff) => {
    const at = new Date().toISOString();
    const base = await listNow();
    await save({
      // Everything else stays: steps marked not needed, removed work, changes.
      ...(base ?? {}),
      // Removed here stays removed; work added here stays; new work is dated.
      items: applyScope(base?.items ?? [], read.items, (base?.removed ?? []).map((r) => r.wo), at), coming: read.coming,
      source: { file: file.name, sheet: read.sheet, headers: read.headers, map: read.map },
      imports: [...(base?.imports ?? []), { at, by: actorEmail, file: file.name, sheet: read.sheet, added: diff?.added.length ?? read.items.length, changed: diff?.changed.length ?? 0, dropped: diff?.dropped.length ?? 0 }],
      rfqs: base?.rfqs ?? [],
    });
    setIncoming(null);
  };

  const take = async (f: File | undefined) => {
    if (!f) return;
    setError(null); setBusy(true);
    try {
      const sheets = (await readSheets(f)).filter((s) => s.rows.length > 0);
      const i = scope ? sheets.findIndex((s) => s.name === scope.source.sheet) : -1;
      const sheet = sheets[i >= 0 ? i : pickSheet(sheets)];
      if (!sheet) throw new Error("That file has no rows in it.");
      const sameLayout = scope && sheet.rows.some((r) => r.join("|") === scope.source.headers.join("|"));
      const read = readScope(sheet, sameLayout ? scope!.source.map : undefined);
      if (!read.items.length) throw new Error("No work order numbers found in it. Check it's the work order list.");
      // The first list too is shown before it goes in, with Cancel.
      setIncoming({ file: f, read, diff: diffScope(scope?.items ?? [], read.items, (scope?.removed ?? []).map((r) => r.wo)) });
    } catch (e) {
      setError(sayError(e));
    } finally { setBusy(false); }
  };

  const confirmApply = async () => {
    if (!incoming) return;
    const n = incoming.diff.dropped.length;
    if (n && !(await appConfirm({ title: `Drop ${n} work order${n === 1 ? "" : "s"} from the scope?`, message: `${incoming.diff.dropped.map((x) => x.wo).join(", ")} ${n === 1 ? "is" : "are"} not in the new list. Dropping takes ${n === 1 ? "it" : "them"} off the project's scope.`, confirmLabel: `Drop ${n} and apply`, tone: "danger" }))) return;
    setBusy(true); setError(null);
    try { await apply(incoming.file, incoming.read, incoming.diff); } catch (e) { setError(sayError(e)); } finally { setBusy(false); }
  };

  // ── Packages ──
  const pickPackage = (wo: string) => {
    // Where packages are filed is asked once, right here in a sheet: the
    // question comes to him, with the file picker one tap after it.
    pkgFor.current = wo;
    if (!home?.place) { setNeedPlace(true); setPlaceWo(wo); setError(null); return; }
    pkgInput.current?.click();
  };
  const attach = async (file: File | undefined) => {
    const wo = pkgFor.current;
    if (!file || !wo || !scope || !uid) return;
    const group = packageGroup(scope.items, wo);
    const first = group[0];
    setAttaching(wo); setError(null);
    try {
      const d = await uploadProjectFile({
        orgId, projectId, projectName, file, prefix: "PACKAGE", part: isTypedItem(wo) ? (first.tag || first.what.slice(0, 24)) : `WO ${wo}`,
        title: `Work package - ${[first.tag, first.equipmentName || first.equipment].filter(Boolean).join(" ") || first.what}${group.some((x) => !isTypedItem(x.wo)) ? ` - WO ${group.filter((x) => !isTypedItem(x.wo)).map((x) => x.wo).join(", ")}` : ""}`,
        actorUserId: uid, actorEmail,
      });
      const pkg = { documentId: d.documentId, label: d.label, href: `/documents/${home?.place?.libraryId ?? ""}?doc=${d.documentId}`, at: new Date().toISOString(), by: actorEmail };
      const ids = new Set(group.map((x) => x.wo));
      const base = (await listNow()) ?? scope;
      await save({ ...base, items: base.items.map((x) => (ids.has(x.wo) ? { ...x, pkg, drafted: true } : x)) });
    } catch (e) { setError(sayError(e)); } finally { setAttaching(null); pkgFor.current = null; }
  };
  const approve = async (wo: string) => {
    if (!scope) return;
    try {
      const base = await listNow();
      if (!base) return;
      const ids = new Set(packageGroup(base.items, wo).map((x) => x.wo));
      await save({ ...base, items: base.items.map((x) => (ids.has(x.wo) ? { ...x, approved: true, approvedBy: actorEmail, approvedAt: new Date().toISOString() } : x)) });
    } catch (e) { setError(sayError(e)); }
  };

  // A package built or approved: its work orders say so on the scope (the
  // planning path counts them).
  const markScope = async (wos: string[], what: "drafted" | "approved" | "unapproved") => {
    // Read again, not the shared copy: the change is built on it.
    const base = await loadScope(projectId, { fresh: true });
    if (!base || !wos.length) return;
    const ids = new Set(wos);
    const at = new Date().toISOString();
    await save({ ...base, items: base.items.map((x) => {
      if (!ids.has(x.wo)) return x;
      if (what === "drafted") return { ...x, drafted: true };
      if (what === "approved") return { ...x, drafted: true, approved: true, approvedBy: actorEmail, approvedAt: at };
      // Back to draft: the list stops calling it approved too.
      const { approvedBy: _b, approvedAt: _a, ...rest } = x;
      void _b; void _a;
      return { ...rest, approved: false };
    }) });
  };

  // ── Work typed in (no list, or a job that came in later) ──
  const blankScope = (): ScopeState => ({ items: [], coming: [], source: TYPED_SOURCE, imports: [] });
  const log = (base: ScopeState, ...c: Array<Omit<ScopeChange, "at" | "by">>): ScopeChange[] => {
    const at = new Date().toISOString();
    return [...(base.changes ?? []), ...c.map((x) => ({ ...x, at, by: actorEmail }))];
  };
  const addTyped = async (vals: Array<{ what: string; equipment?: string; wo?: string; group?: string }>, why?: string) => {
    let base: ScopeState;
    try { base = (await listNow()) ?? blankScope(); } catch (e) { return { ok: false, text: sayError(e) }; }
    const at = new Date().toISOString();
    let items = base.items;
    const skipped: string[] = [];
    for (const v of vals) {
      if (!v.what?.trim()) continue;
      // One work order is on the scope once.
      const k = woKey(v.wo);
      if (k && items.some((x) => x.wo === k)) { skipped.push(`WO ${k} is already in the scope`); continue; }
      if (k && (base.removed ?? []).some((r) => r.wo === k)) { skipped.push(`WO ${k} was removed (put it back under Removed)`); continue; }
      items = [...items, { ...typedItem(v, items), addedAt: at }];
    }
    const added = items.slice(base.items.length);
    if (!added.length) return skipped.length ? `${skipped.join(". ")}.` : "Say what the work is.";
    try {
      await save({ ...base, items, changes: log(base, ...added.map((x) => ({ kind: "added" as const, wo: x.wo, what: x.what, ...(why ? { why } : {}) }))) });
      return { ok: true, text: `Added ${added.length}.${skipped.length ? ` ${skipped.join(". ")}.` : ""}` };
    } catch (e) { return { ok: false, text: sayError(e) }; }
  };

  // ── Changing the scope: remove (with why), put back, edit ──
  const nameOf = (x: ScopeWO) => (isTypedItem(x.wo) ? `"${x.what.length > 36 ? `${x.what.slice(0, 35)}...` : x.what}"` : `WO ${x.wo}`);
  const remove = async (x: ScopeWO) => {
    if (!scope || !uid) return;
    const on = facts?.byWo[x.wo];
    const live = on && !on.cancelled && on.steps > 0;
    // Its steps come off the schedule with it, unless they sit under a job
    // with other work orders (that's cancelled on the Work tab).
    const cancel = live && !on.mixed ? on.owners : [];
    const name = nameOf(x);
    const why = await appPrompt({
      title: `Remove ${name} from the scope?`,
      message: [
        cancel.length ? `Its ${on!.steps} step${on!.steps === 1 ? "" : "s"} on the schedule ${on!.steps === 1 ? "is" : "are"} cancelled with it.` : live ? "It's on the schedule under a job with other work orders: cancel its steps on the Work tab." : "",
        x.pkg ? "Its package stays in document control." : "",
        "You can put it back.",
      ].filter(Boolean).join(" "),
      placeholder: "Why (kept with the scope's changes)",
      confirmLabel: `Remove ${name}`, tone: "danger",
    });
    if (why === null) return;
    if (!why.trim()) { setError("Say why it's removed: it's kept with the scope's changes."); return; }
    setError(null);
    try {
      const base = await listNow();
      // Off the list already (someone else removed it): show the list as it is now.
      if (!base || !base.items.some((y) => y.wo === x.wo)) { setScope(base); return; }
      for (const id of cancel) await cancelMilestone({ id, note: `Removed from the scope: ${why.trim()}`, movedTo: "", actorUserId: uid, actorUserEmail: actorEmail });
      const gone: RemovedWO = { ...x, removedAt: new Date().toISOString(), removedBy: actorEmail, why: why.trim(), ...(cancel.length ? { cancelledIds: cancel } : {}) };
      await save({ ...base, items: base.items.filter((y) => y.wo !== x.wo), removed: [...(base.removed ?? []), gone], changes: log(base, { kind: "removed", wo: x.wo, what: x.what, why: why.trim() }) });
      if (cancel.length) { window.dispatchEvent(new CustomEvent("schedule:changed")); load(); }
    } catch (e) { setError(sayError(e)); }
  };
  const putBack = async (r: RemovedWO) => {
    if (!scope || !uid) return;
    setError(null);
    try {
      const base = await listNow();
      // Back on the list already (someone else put it back): show the list as it is now.
      if (!base || !(base.removed ?? []).some((y) => y.wo === r.wo)) { setScope(base); return; }
      for (const id of r.cancelledIds ?? []) await restoreCancelledMilestone({ id, actorUserId: uid, actorUserEmail: actorEmail });
      const { removedAt, removedBy, why, cancelledIds, ...item } = r;
      await save({ ...base, items: [...base.items, item], removed: (base.removed ?? []).filter((y) => y.wo !== r.wo), changes: log(base, { kind: "put back", wo: r.wo, what: r.what }) });
      if (r.cancelledIds?.length) { window.dispatchEvent(new CustomEvent("schedule:changed")); load(); }
    } catch (e) { setError(sayError(e)); }
  };
  const saveEdit = async (x: ScopeWO, v: { what: string; equipment: string; wo: string }): Promise<string | null> => {
    if (!scope) return "The scope isn't loaded.";
    if (!v.what.trim()) return "Say what the work is.";
    let base: ScopeState | null;
    try { base = await listNow(); } catch (e) { return sayError(e); }
    if (!base || !base.items.some((y) => y.wo === x.wo)) return "That job is no longer on the list. Close this and look at the list again.";
    // A job typed in without a number can be given its work order number.
    const k = woKey(v.wo);
    const wo = isTypedItem(x.wo) && k ? k : x.wo;
    if (wo !== x.wo && (base.items.some((y) => y.wo === wo) || (base.removed ?? []).some((y) => y.wo === wo))) return `WO ${wo} is already on the scope's record.`;
    const eqChanged = v.equipment.trim() !== x.equipment;
    const t = typedItem({ what: v.what, equipment: v.equipment }, []);
    const next: ScopeWO = { ...x, wo, what: t.what, ...(eqChanged ? { equipment: t.equipment, tag: t.tag, equipmentName: t.equipmentName } : {}) };
    const fields = [next.what !== x.what ? "description" : "", eqChanged ? "equipment" : "", wo !== x.wo ? "WO number" : ""].filter(Boolean);
    if (!fields.length) return null;
    try {
      await save({ ...base, items: base.items.map((y) => (y.wo === x.wo ? next : y)), changes: log(base, { kind: "edited", wo, what: next.what, why: `${fields.join(", ")} changed` }) });
      return null;
    } catch (e) { return sayError(e); }
  };
  // On the schedule, not in the list: into the scope in one go.
  const addFromSchedule = async (wos: string[], why = "On the schedule, not in the list") => {
    const r = await addTyped(wos.map((w) => ({ what: facts?.byWo[w]?.name || `WO ${w}`, wo: w, group: "From the schedule" })), why);
    if (typeof r === "string") setError(r); else if (!r.ok) setError(r.text);
  };
  // Started from its schedule: the scope IS the schedule's work orders, so
  // the ones a re-imported schedule brings join the scope on their own
  // (each once; one taken off the scope stays off, under Removed).
  const fromSchedule = scope?.start === "schedule";
  const synced = useRef("");
  useEffect(() => {
    if (!fresh || !canManage || !fromSchedule || !vs?.extra.length) return;
    const key = vs.extra.join(",");
    if (synced.current === key) return;
    synced.current = key;
    void addFromSchedule(vs.extra, "New on the schedule");
  }, [vs, canManage, fromSchedule, fresh]); // eslint-disable-line react-hooks/exhaustive-deps -- adds what the schedule brought, once
  const ADD_FIELDS: AddField[] = [
    { key: "what", label: "What the work is", placeholder: "e.g. Replace the 6\" gate valve", required: true },
    { key: "equipment", label: "Equipment", placeholder: "e.g. P-60" },
    { key: "wo", label: "WO number", placeholder: "If it has one" },
  ];
  // A planning step this job doesn't need (or does after all).
  const setSkip = async (key: PathKey, on: boolean) => {
    try {
      const base = (await listNow()) ?? blankScope();
      const now = new Set(base.skipped ?? []);
      if (on) now.add(key); else now.delete(key);
      await save({ ...base, skipped: [...now] });
    } catch (e) { setError(sayError(e)); }
  };

  if (scope === undefined) return null;
  // No work yet: the path still shows (adding the work first), for whoever
  // can plan it, until the project has a schedule of its own.
  if (!scope && (!canManage || !noSchedule)) return null;
  const sc = scope ?? blankScope();

  const n = sc.items.length;
  // "work orders" when the list has numbers; "jobs" for work typed in.
  const jobWord = sc.items.every((x) => isTypedItem(x.wo)) ? (n === 1 ? "job" : "jobs") : (n === 1 ? "work order" : "work orders");
  const equipment = new Set(sc.items.map((x) => x.equipment || x.wo)).size;
  const approved = sc.items.filter((x) => x.approved).length;
  const conditional = sc.items.filter((x) => x.conditional).length;
  const many = shared(sc.items).length;
  const last = sc.imports[sc.imports.length - 1];
  const rfqs = sc.rfqs ?? [];
  const firstWithout = sc.items.find((x) => !x.pkg && !x.drafted);
  const onSched = new Set(vs?.on.map((x) => x.wo) ?? []);
  // Scope growth: what changed after the first RFQ went out.
  const since = rfqs[0]?.at;
  const addedSince = since ? sc.items.filter((x) => x.addedAt && x.addedAt > since).length : 0;
  const removedSince = since ? (sc.removed ?? []).filter((r) => r.removedAt > since).length : 0;
  const removed = sc.removed ?? [];
  const changes = sc.changes ?? [];
  // A list read, before it goes in: the first one (what it adds), or a new
  // one against the list on the project. Cancel takes it back.
  const preview = (cls: string) => incoming && (
    <div className={`${cls} rounded-lg border border-[var(--color-border-strong)] p-4 grid gap-3`}>
      {n === 0 ? (
        <div className="text-body font-semibold text-[var(--color-text)] break-words">{incoming.file.name}: {incoming.diff.added.length} work order{incoming.diff.added.length === 1 ? "" : "s"} to add</div>
      ) : (<>
        <div className="text-body font-semibold text-[var(--color-text)]">{incoming.file.name} against the list on the project</div>
        <div className="text-body text-[var(--color-text)]"><b>{incoming.diff.added.length}</b> new · <b>{incoming.diff.changed.length}</b> changed · <b>{incoming.diff.dropped.length}</b> dropped · {incoming.diff.same} the same</div>
      </>)}
      <DiffList title="New" rows={incoming.diff.added.map((x) => ({ wo: x.wo, text: x.what }))} />
      <DiffList title="Changed" rows={incoming.diff.changed.map((c) => ({ wo: c.after.wo, text: `${c.after.what} (${c.fields.map((f) => (f === "what" ? "description" : f)).join(", ")} changed)` }))} />
      <DiffList title="Dropped" rows={incoming.diff.dropped.map((x) => ({ wo: x.wo, text: `${x.what}${x.pkg ? " · has a package" : ""}` }))} tone="warn" />
      {n > 0 && pkgs && !sc.skipped?.includes("pkg") && Object.keys(pkgs.packages).length > 0 && (
        <ListChangesPreview all={pkgs} before={sc.items} after={applyScope(sc.items, incoming.read.items, removed.map((r) => r.wo))} kit={kit} />
      )}
      {!!incoming.diff.stillRemoved?.length && <p className="text-body text-[var(--color-text-muted)]">Still in the list, removed here (they stay removed): {incoming.diff.stillRemoved.map((x) => x.wo).join(", ")}</p>}
      {n > 0 && <p className="text-caption text-[var(--color-text-muted)]">Work added on this page isn&apos;t in the file, so it stays.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => setIncoming(null)} disabled={busy}>Cancel</Button>
        <Button onClick={() => void confirmApply()} loading={busy} disabled={n === 0 && !incoming.diff.added.length}>{n === 0 ? `Add ${incoming.diff.added.length} to the scope` : "Apply the changes"}</Button>
      </div>
    </div>
  );

  // The planning path (lib/planningPath): where each step stands; the
  // first one not done is next. Here, what each step's button does.
  const path = planningPath(scope, facts, pkgs?.packages);
  const nextIdx = path.next;
  // A schedule file to import, or (no file, as on a small job) one made from the jobs.
  const importSched = () => askScheduleImport(projectId);
  const canMake = !facts?.steps && n > 0 && !!uid;
  const typedOnly = n > 0 && sc.items.every((x) => isTypedItem(x.wo));
  // Packages: one per piece of equipment, built from the workspace's kit.
  const groupsByKey = groupsWithPackages(sc.items, pkgs?.packages);
  // What the list changed on packages since someone last looked.
  const listChanges = pkgs && !sc.skipped?.includes("pkg") ? packageChanges(pkgs, sc.items, kit) : [];
  const pkgMissing = pkgs ? [...groupsByKey.keys()].filter((k) => !pkgs.packages[k] && !groupsByKey.get(k)!.some((x) => x.pkg)) : [];
  const kitEmpty = !!kit && !kit.forms.length && !kit.cover;
  // The first draft as the list shows it, so Next goes on from there (1 of
  // N, not somewhere in the middle); else the first by key.
  const firstDraft = pkgs ? (liveWalk.items.map((w) => pkgs.packages[w.key]).find((p) => p?.status === "draft")
    ?? [...groupsByKey.keys()].map((k) => pkgs.packages[k]).find((p) => p?.status === "draft")) : undefined;
  const drafts = pkgs ? [...groupsByKey.keys()].filter((k) => pkgs.packages[k]?.status === "draft").length : 0;
  // The Overview (the path), or the Packages part (the list).
  // Anywhere but the Packages list (Overview, Tasks, Needs), the packages'
  // button takes him to the packages instead of doing the job out of sight.
  // The rule itself is packageStepDo (lib/planningPath), with its tests.
  const pkgDo = packageStepDo(part, { missing: pkgMissing.length, kitEmpty, drafts, without: !!firstWithout, approved, n });
  // The list, showing the packages in one state (or all of them). From the
  // next-step button, the page stays on that card: its button is now the
  // job's (build, approve), with the list under it.
  // The button's number counts the whole project, so the list it opens is
  // not left narrowed to a unit or type picked earlier.
  const openList = (state: PackageState | "all", at?: string) => { writeScopePick(projectId, { units: [], types: [] }); showScopeState(projectId, state); goToPlanPart("scope", at); };
  const buildAll = async () => {
    if (!kit) return;
    setDrafting(true); setError(null); setPkgNote(null);
    try {
      // Only the ones the button counted: a group that has a package, or a
      // file attached, is not built over.
      const missing = new Map<string, ScopeWO[]>(pkgMissing.map((k) => [k, groupsByKey.get(k)!]));
      const made = await draftMissing(orgId, projectId, missing, kit);
      await markScope(made, "drafted"); loadPkgs();
      // The number is what was really built (someone else may have built
      // some in the meantime), not what the button counted.
      const got = new Set(made);
      const built = [...missing.values()].filter((g) => g.some((x) => got.has(x.wo))).length;
      setPkgNote(built ? `${built} package${built === 1 ? "" : "s"} built from the kit. Open each to add drawings or photos and set the order, then approve it.` : "No new package was built. They were all there already.");
      // The list shows the drafts just made, so you see where they went.
      showScopeState(projectId, "draft");
    } catch (e) { setError(sayError(e)); } finally { setDrafting(false); }
  };
  // go: the button only opens a place (the step's place link says it too).
  const actions: Partial<Record<PathKey, { label: string; run?: () => void; href?: string; go?: boolean; alt?: { label: string; run: () => void } }>> = {
    scope: n ? undefined : { label: "Add the work", run: () => showPlanPart("scope", () => { scrollToEl(document.getElementById("add-work"), "center"); (document.querySelector("#add-work input") as HTMLInputElement | null)?.focus(); }) },
    // On the Overview, the packages' button takes you to the packages: the
    // ones it's about, every one in view, each with its own button. There,
    // it does the job with the list under it (Dec 11: "the overview only
    // has an option to review a specific package").
    pkg: pkgDo === "kit" ? { label: "Set up the package kit", run: () => setKitOpen(true) }
      // It names the place it opens, so you learn where packages live.
      : pkgDo === "open-build" ? { label: `Open Packages (${pkgMissing.length} to build)`, run: () => openList("none", "next-step"), go: true, alt: { label: "Check the kit first", run: () => setKitOpen(true) } }
      : pkgDo === "build" ? { label: pkgMissing.length === groupsByKey.size ? `Build all ${pkgMissing.length} from the kit` : `Build the ${pkgMissing.length} from the kit`, run: () => void buildAll(), alt: { label: "Check the kit first", run: () => setKitOpen(true) } }
      : pkgDo === "open-approve" ? { label: `Open Packages (${drafts} to approve)`, run: () => openList("draft", "next-step"), go: true }
      : pkgDo === "check" && firstDraft ? { label: `Check and approve ${firstDraft.wos[0] ? `WO ${firstDraft.wos[0]}` : firstDraft.equipment}`, run: () => openPackage(firstDraft.key) }
      : pkgDo === "open-attach" ? { label: `Open Packages (${sc.items.filter((x) => !x.pkg && !x.drafted).length} to attach)`, run: () => openList("none", "next-step"), go: true }
      : pkgDo === "attach" && firstWithout ? { label: `Attach the package for ${firstWithout.tag || (isTypedItem(firstWithout.wo) ? firstWithout.what.slice(0, 28) : `WO ${firstWithout.wo}`)}`, run: () => { if (home?.place) showPlanPart("scope", () => scrollToEl(document.getElementById(`wo-${firstWithout.wo}`), "center")); pickPackage(firstWithout.wo); } }
      : pkgDo === "approve" ? { label: "Approve the packages", run: () => showPlanPart("scope", () => scrollToEl(document.getElementById("scope-list"))) } : undefined,
    sched: !canMake ? { label: facts?.steps ? "Import the schedule again" : "Import the schedule", run: importSched }
      : typedOnly ? { label: "Make the schedule from the jobs", run: () => setMakeOpen(true), alt: { label: "Or import a schedule file", run: importSched } }
      : { label: "Import the schedule", run: importSched, alt: { label: "No schedule file? Make it from the jobs", run: () => setMakeOpen(true) } },
    rfq: { label: rfqs.length ? "Write another RFQ" : "Write the RFQ", run: () => setRfqOpen(true) },
    award: { label: "Open quotes", href: `/projects/${projectId}?tab=costs` },
  };
  const ICON: Record<PathKey, React.ComponentType<{ className?: string }>> = { scope: FileSpreadsheet, pkg: Package, sched: CalendarRange, rfq: FileText, award: Handshake };
  // Where each step's things are (for anyone): the list for the scope and
  // the packages, the Tasks part for the schedule. The list opens showing
  // all of them.
  const toList = () => openList("all");
  const pkgOff = !!sc.skipped?.includes("pkg");
  // The schedule against the list, said as one line above the list.
  const schedOff = !!vs && (vs.missing.length > 0 || vs.extra.length > 0);
  const schedOk = !!vs && !schedOff && sc.start !== "schedule";
  const PLACE: Partial<Record<PathKey, { label: string; run: () => void }>> = {
    scope: n ? { label: `See the ${n} ${jobWord}`, run: toList } : undefined,
    pkg: n && !pkgOff ? { label: `See all ${groupsByKey.size} package${groupsByKey.size === 1 ? "" : "s"}`, run: toList } : undefined,
    sched: facts?.steps ? { label: "See the schedule", run: () => showPlanPart("tasks") } : undefined,
  };
  type Row = { key: string; name: string; state: string; done: boolean; Icon: React.ComponentType<{ className?: string }>;
    main?: { label: string; run?: () => void; href?: string; go?: boolean }; alt?: { label: string; run: () => void }; place?: { label: string; run: () => void };
    skip?: { key: PathKey; skipped: boolean }; placeButton?: boolean };
  const rows: Row[] = [
    ...path.steps.map((st): Row => ({ key: st.key, name: st.name, state: st.state, done: st.done, Icon: ICON[st.key],
      main: canManage ? actions[st.key] : undefined, alt: canManage ? actions[st.key]?.alt : undefined, place: PLACE[st.key],
      skip: canManage && st.key !== "scope" && st.key !== "sched" ? { key: st.key, skipped: !!st.skipped } : undefined })),
    ...(life ?? []).map((l): Row => ({ key: l.key, name: l.name, state: l.state, done: l.done, Icon: l.key === "work" ? HardHat : ClipboardCheck,
      // Its place is its button when it's the step you're on (quiet: the page's accent is elsewhere).
      place: { label: l.place, run: l.go }, placeButton: true })),
  ];
  // The step you're on: the work or close-out once under way, else the
  // first planning step not done, else the first step after planning.
  const activeLife = (life ?? []).findIndex((l) => l.active && !l.done);
  const afterPlan = (life ?? []).findIndex((l) => !l.done);
  const nowRow = activeLife >= 0 ? path.steps.length + activeLife : nextIdx >= 0 ? nextIdx : afterPlan >= 0 ? path.steps.length + afterPlan : -1;
  // The current step's action, for the page's next-step card.
  const nowKey = nextIdx >= 0 ? path.steps[nextIdx].key : null;
  const nowAct = nowKey && canManage ? actions[nowKey] : undefined;
  const nowNext: ScopeNext | null = nowKey && nowAct ? { key: nowKey, label: nowAct.label, href: nowAct.href, run: nowAct.run, busy: nowKey === "pkg" && (!!attaching || drafting), busyLabel: drafting ? "Building the packages" : attaching ? "Attaching the file" : undefined } : null;

  return (
    <div className="grid gap-4">
      {onNext && <NextReporter onNext={onNext} next={nowNext} />}
      <input ref={pkgInput} type="file" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ""; }} />
      {/* Where packages are filed, asked once, where he tapped. */}
      <FormSheet open={needPlace} onClose={() => { setNeedPlace(false); setPlaceWo(null); pkgFor.current = null; }} icon={Package} title="Where packages are filed"
        subtitle="Pick the place in document control once. Every package file for this project goes there.">
        {home && uid
          ? <ProjectFilePlace orgId={orgId} projectId={projectId} uid={uid} canManage={canManage} home={home} onChange={setHome} what="the packages" />
          : <p role="status" className="text-body text-[var(--color-text-muted)]">Reading where this project&apos;s files go…</p>}
        {home?.place && placeWo && (
          <Button variant="primary" className="justify-self-start" onClick={() => { setNeedPlace(false); pkgFor.current = placeWo; setPlaceWo(null); pkgInput.current?.click(); }}>
            Attach the file for {isTypedItem(placeWo) ? "this job" : `WO ${placeWo}`}
          </Button>
        )}
      </FormSheet>

      {(part === "path" || part === "all") && <>
      {/* The whole project on one path: the planning steps, then the work
          and close-out. The current one stands out (shaded, its button in
          it); done ones are checked; later ones sit back. Every step says
          where its things are, for anyone (Dec 11: "where do I look at all
          packages? You have to know it's under Scope"). */}
      <section aria-labelledby="path-title" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 grid gap-3">
        <h2 id="path-title" className="px-1 font-display text-section font-semibold text-[var(--color-text)]">Start to finish</h2>
        {/* Four across (the current step takes two), eight on a wide screen. */}
        <ol className="grid gap-2 sm:grid-cols-4 2xl:grid-cols-8 sm:gap-3">
          {rows.map((r, i) => {
            const now = i === nowRow;
            const last = i === rows.length - 1;
            return (
              // A phone: one step per row, what's said and its buttons under
              // the name (one left edge); the links share one line.
              <li key={r.key} className={`rounded-lg p-3 grid gap-1 content-start ${now ? "bg-[var(--color-surface-2)] ring-1 ring-inset ring-[var(--color-border-strong)] sm:col-span-2" : `max-sm:py-2 ${nowRow < 0 && last ? "sm:col-span-2" : ""}`}`}>
                <div className="flex items-center gap-2">
                  <span aria-hidden className={`shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full ${r.done ? "bg-[var(--state-released)] text-white" : now ? "bg-[var(--color-accent-soft)] text-[var(--color-current)] ring-1 ring-inset ring-[var(--color-current)]" : "border border-[var(--color-border-strong)] text-[var(--color-text-faint)]"}`}>
                    {r.done ? <Check className="w-4 h-4" /> : <r.Icon className="w-3.5 h-3.5" />}
                  </span>
                  <span className={`text-body ${now ? "font-semibold text-[var(--color-text)]" : r.done ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
                    <span className="text-[var(--color-text-faint)] tabular-nums">{i + 1}.</span> {r.name}{r.done ? <span className="sr-only"> (done)</span> : now ? <span className="sr-only"> (now)</span> : null}
                  </span>
                </div>
                <div className="grid gap-1 content-start max-sm:pl-9">
                <p className={`text-caption min-w-0 ${now ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{r.state}</p>
                {r.main && now && pathButton !== "none" && (r.main.href
                    ? <Link href={r.main.href} className={`mt-1 inline-flex items-center justify-center gap-1.5 min-h-10 pointer-coarse:min-h-11 px-3 rounded-lg text-body font-semibold ${pathButton === "quiet" ? "justify-self-start border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]" : "bg-[var(--color-accent)] text-[var(--color-accent-fg)] hover:bg-[var(--color-accent-hover)]"}`}>{r.main.label}</Link>
                    : <Button variant={pathButton === "quiet" ? "secondary" : "primary"} className="mt-1 justify-self-start max-w-full max-sm:!whitespace-normal max-sm:!h-auto max-sm:min-h-11 max-sm:py-2 max-sm:text-left" onClick={r.main.run} loading={r.key === "pkg" && (!!attaching || drafting)}>{r.main.label}</Button>)}
                {/* The work and close-out: the step you're on goes to its tab
                    (quiet: the page's one accent is its next-step button). */}
                {r.placeButton && now && r.place && <Button variant="secondary" className="mt-1 justify-self-start" onClick={r.place.run}>{r.place.label}</Button>}
                <div className="flex flex-wrap items-center gap-x-4 empty:hidden">
                {/* Where this step's things are: for everyone, done or not. */}
                {r.place && !(r.placeButton && now) && <button type="button" onClick={r.place.run} className="inline-flex items-center gap-0.5 min-h-9 pointer-coarse:min-h-11 text-left text-caption font-semibold text-[var(--color-accent-text)] hover:underline underline-offset-2">{r.place.label}<ChevronRight aria-hidden className="w-3.5 h-3.5 shrink-0" /></button>}
                {r.main && !now && !r.done && !(r.main.go && r.place) && (r.main.href
                    ? <Link href={r.main.href} className="inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-caption font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">{r.main.label}</Link>
                    : <button type="button" onClick={r.main.run} className="inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-left text-caption font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">{r.main.label}</button>)}
                {r.alt && now && <button type="button" onClick={r.alt.run} className="inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-left text-caption font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">{r.alt.label}</button>}
                {/* A small job can do without packages, an RFQ or an award. */}
                {r.skip && (r.skip.skipped
                  ? <button type="button" onClick={() => void setSkip(r.skip!.key, false)} className="inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-left text-caption font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Needed after all</button>
                  : !r.done && <button type="button" onClick={() => void setSkip(r.skip!.key, true)} className="inline-flex items-center min-h-9 pointer-coarse:min-h-11 text-left text-caption text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:underline underline-offset-2">Not needed for this job</button>)}
                </div>
                </div>
              </li>
            );
          })}
        </ol>
        {!life && <p className="px-1 text-caption text-[var(--color-text-muted)]">{nextIdx < 0 ? "Planning is done. " : ""}Then the work (a shift report every shift, on the Shift tab), then close-out.</p>}
        {pkgNote && <p role="status" className="px-1 text-body text-[var(--color-text)]">{pkgNote}</p>}
        {scopeFailed && <ErrorNote title="The work order list didn't load." onRetry={load} />}
        {error && <ErrorNote title={error} />}
      </section>
      </>}
      {/* The path's note and errors, said in the list too (they come from its buttons). */}
      {(part === "list" || part === "none") && (pkgNote || error || scopeFailed) && <div className="grid gap-2">
        {pkgNote && <p role="status" className="px-1 text-body text-[var(--color-text)]">{pkgNote}</p>}
        {scopeFailed && <ErrorNote title="The work order list didn't load." onRetry={load} />}
        {error && <ErrorNote title={error} />}
      </div>}

      {(part === "list" || part === "all") && <>
      {n === 0 && (
        <section id="add-work" aria-labelledby="add-title" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 grid gap-3">
          <div>
            <h2 id="add-title" className="font-display text-section font-semibold text-[var(--color-text)]">Add the work</h2>
            <p className="text-body text-[var(--color-text-muted)] max-w-prose">Each job on its own line: what it is, and its equipment and work order number if it has them. Rows copied from Excel can be pasted into the first box. Or import a work order list.</p>
          </div>
          {/* A list read: shown in their place until it's added or cancelled. */}
          {incoming ? preview("") : <>
          {canManage && <InlineAddRow fields={ADD_FIELDS} what="job" addLabel="Add" wrap
            onAdd={(v) => addTyped([{ what: v.what, equipment: v.equipment, wo: v.wo }])}
            onPasteRows={(rows) => addTyped(rows.map((r) => ({ what: r[0] ?? "", equipment: r[1], wo: r[2] })))} />}
          {canManage && <DropZone variant="compact" accept={LIST_ACCEPT} kinds="Excel or CSV" what="a work order list" chooseLabel="Import a work order list"
            icon={FileSpreadsheet} busy={busy ? "Reading the list" : false} inputRef={input} letGo={() => "Let go to read the list"}
            onFiles={(fs) => void take(fs[0])} />}
          </>}
        </section>
      )}

      {/* Once packages exist: printing, forms back, filing. Before that the
          path's Packages step leads (set up the kit, build them). */}
      {n > 0 && scope && kit && pkgs && Object.keys(pkgs.packages).length > 0 && !sc.skipped?.includes("pkg") && (
        <PackagesBar orgId={orgId} projectId={projectId} projectName={projectName} workspace={workspace} logoUrl={logoUrl} tz={tz} uid={uid} actorEmail={actorEmail} canManage={canManage}
          items={sc.items} kit={kit} all={pkgs} onOpenKit={() => setKitOpen(true)} onOpen={(k) => openPackage(k)} />
      )}

      {n > 0 && scope && <section id="scope-list" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden" aria-labelledby="scope-title">
        {/* A new list dropped on the heading is read against this one. */}
        <DropZone variant="wrap" accept={LIST_ACCEPT} kinds="Excel or CSV" what="a work order list" disabled={!canManage || busy}
          inputRef={input} letGo={() => "Let go to check it against this list"} onFiles={(fs) => void take(fs[0])}
          className="px-5 pt-4 pb-3 flex flex-wrap items-start gap-x-4 gap-y-2">
          {/* On a phone the button goes under the title, so neither squeezes. */}
          <div className="min-w-0 flex-1 sm:basis-auto">
            {/* Named for what people come here for: the packages (one per
                piece of equipment), with the work orders under them. */}
            <h2 id="scope-title" className="font-display text-section font-semibold text-[var(--color-text)]">{pkgOff ? "Scope" : "Packages"} <span className="font-normal text-[var(--color-text-muted)] tabular-nums">· {pkgOff ? `${n} ${jobWord}` : `${groupsByKey.size} for ${n} ${jobWord}`}</span></h2>
            {/* What's in the list, said in one line (it was a block of numbers). */}
            <p className="text-body text-[var(--color-text-muted)] tabular-nums">{[
              `${equipment} piece${equipment === 1 ? "" : "s"} of equipment`,
              conditional ? `${conditional} depend on inspection` : "",
              many ? `${many} with 2+ ${jobWord.startsWith("work") ? "WOs" : "jobs"}` : "",
              addedSince ? `${addedSince} added since the RFQ` : "",
              removedSince ? `${removedSince} removed since the RFQ` : "",
            ].filter(Boolean).join(" · ")}</p>
            <p className="text-caption text-[var(--color-text-muted)] break-words">{scope.source.sheet ? `From ${scope.source.file}, tab ${scope.source.sheet}${last ? `, imported ${when(last.at, tz)}${last.by ? ` by ${last.by}` : ""}` : ""}` : scope.start === "schedule" ? `From the schedule, ${scope.source.file}` : "Typed in on this page"}</p>
            {/* A phone: the buttons that show the busy sign are in the ⋯
                menu, which shuts on the tap. Said here while the file is read. */}
            {busy && !incoming && <p role="status" className="sm:hidden mt-1 flex items-center gap-1.5 text-body text-[var(--color-text-muted)]"><Loader2 aria-hidden className="w-4 h-4 animate-spin" />Reading the list</p>}
          </div>
          {/* A phone: the two buttons stacked full width, one edge (they
              wrapped to two ragged widths). */}
          {/* A phone: the two in one ⋯ menu beside the title (they were two
              full-width buttons stacked over the list). */}
          {canManage && <MoreMenu iconOnly label={`${pkgOff ? "Scope" : "Packages"}: more`} boxClass="sm:hidden"
            items={[
              ...(kit ? [{ icon: <ClipboardList className="w-4 h-4" />, label: "Package kit", onClick: () => openKit() }] : []),
              { icon: <Upload className="w-4 h-4" />, label: scope.source.sheet ? "Import the list again" : "Import a work order list", onClick: () => input.current?.click() },
            ]} />}
          {canManage && <div className="flex flex-wrap gap-2 max-sm:hidden">
            {/* The sheets every package is printed with: always in reach here. */}
            {kit && <Button variant="secondary" onClick={() => openKit()}><ClipboardList className="w-4 h-4" /> Package kit</Button>}
            <Button variant="secondary" onClick={() => input.current?.click()} loading={busy && !incoming}><Upload className="w-4 h-4" /> {scope.source.sheet ? "Import the list again" : "Import a work order list"}</Button>
          </div>}
        </DropZone>

        {preview("mx-5 mb-4")}

        {/* What needs a look: one line each, opened on a tap (they stood
            open above the list, two screens on a phone). */}
        {!incoming && (schedOff || listChanges.length > 0 || scope.coming.length > 0 || schedOk) && (
          <div className="mx-5 mb-4 grid grid-cols-[minmax(0,1fr)] gap-2">
            {schedOff && (
              <NoticeRow tone="warn" onOpen={() => setSheet("sched")}
                title={fromSchedule ? "The schedule changed" : "The schedule and the list don't match"}
                said={[vs!.missing.length ? `${vs!.missing.length} ${fromSchedule ? "no longer on the schedule" : "not on the schedule"}` : "", vs!.extra.length ? `${vs!.extra.length} ${fromSchedule ? "new on it" : "not in the list"}` : ""].filter(Boolean).join(" · ")} />
            )}
            {listChanges.length > 0 && (
              <NoticeRow tone="warn" onOpen={() => setSheet("changes")}
                title={`The list changed ${listChanges.length} package${listChanges.length === 1 ? "" : "s"}`} said={canManage ? "check each" : undefined} />
            )}
            {scope.coming.length > 0 && (
              <NoticeRow tone="info" onOpen={() => setSheet("coming")}
                title="Scope still coming" said={scope.coming.map((c) => c.what).join(", ")} />
            )}
            {/* (A project that started from its schedule: the scope IS the
                schedule's work orders, so there's nothing to say.) */}
            {schedOk && (
              <div className="rounded-md bg-[color-mix(in_srgb,var(--state-released)_10%,transparent)] px-3 py-2 text-body font-medium text-[var(--state-released-text)]">✓ Every work order in the list is on the schedule, and nothing else is.</div>
            )}
          </div>
        )}
        <FormSheet open={sheet === "sched" && !!schedOff} onClose={() => setSheet(null)} icon={CalendarRange}
          title={fromSchedule ? "The schedule changed" : "The schedule and the list don't match"}>
          {vs && vs.missing.length > 0 && <p className="text-body text-[var(--color-text)]"><b>{vs.missing.length}</b> {fromSchedule ? "in the scope, no longer on the schedule" : "in the list, not on the schedule"}: {vs.missing.map((x) => x.wo).join(", ")}. {fromSchedule ? (vs.missing.length === 1 ? "Remove it from the list if it isn't being done." : "Remove them from the list if they aren't being done.") : vs.missing.length === 1 ? "Add it to the schedule, or remove it from the list if it isn't being done." : "Add them to the schedule, or remove them from the list if they aren't being done."}</p>}
          {vs && vs.extra.length > 0 && <p className="text-body text-[var(--color-text)]"><b>{vs.extra.length}</b> {fromSchedule ? "new on the schedule, not in the scope yet" : "on the schedule, not in the list"}: {vs.extra.join(", ")}</p>}
          {vs && vs.extra.length > 0 && canManage && <Button variant="secondary" className="justify-self-start" onClick={() => { setSheet(null); void addFromSchedule(vs.extra); }}><Plus className="w-4 h-4" /> Add {vs.extra.length === 1 ? "it" : `these ${vs.extra.length}`} to the list</Button>}
        </FormSheet>
        <FormSheet open={sheet === "changes" && listChanges.length > 0} onClose={() => setSheet(null)} icon={Package} size="lg"
          title={`The list changed ${listChanges.length} package${listChanges.length === 1 ? "" : "s"}`}
          subtitle="Since the work order list last came in. Open each to see what to add or take out.">
          <ListChanges bare orgId={orgId} projectId={projectId} changes={listChanges} canManage={canManage} tz={tz}
            onOpen={(key) => { setSheet(null); openPackage(key, { walk: { items: listChanges.filter((c) => c.group).map((c) => ({ key: c.key, label: c.pkg.wos.length ? `WO ${c.pkg.wos.join(", ")}` : c.pkg.equipment })), said: "changed by the list" } }); }}
            onChanged={(next) => setPkgs(next)} />
        </FormSheet>
        <FormSheet open={sheet === "coming" && scope.coming.length > 0} onClose={() => setSheet(null)} icon={ClipboardList} title="Scope still coming"
          subtitle="Work someone is still adding to the list, and who.">
          <ul className="grid gap-1.5 text-body text-[var(--color-text)]">
            {scope.coming.map((c, i) => <li key={i}>{c.what}{c.owner && <span className="text-[var(--color-text-muted)]"> · {c.owner}</span>}</li>)}
          </ul>
        </FormSheet>

        {/* Every work order on its own row, with all the list says about it. */}
        <WoRegister projectId={projectId} items={scope.items} canManage={canManage} attaching={attaching} noPkg={!!sc.skipped?.includes("pkg")}
          onSched={vs ? onSched : null} byWo={facts?.byWo} since={since} packages={pkgs?.packages} listChanges={listChanges} book={book}
          onBuild={(k, o) => openPackage(k, { ...o, row: true })} onWalk={setLiveWalk} onAttach={(wo) => pickPackage(wo)} onApprove={(wo) => void approve(wo)}
          onRemove={(x) => void remove(x)} onSave={(x, v) => saveEdit(x, v)} />
        {/* Taken off the scope, with why: each can be put back. Quiet: the
            number struck through, the why in quotes, who as an avatar. */}
        {removed.length > 0 && (
          <details className="border-t border-[var(--color-border)] group">
            <summary className="px-5 min-h-11 flex items-center gap-1.5 cursor-pointer text-body font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]">
              <ChevronDown aria-hidden className="ui-chevron w-4 h-4 -rotate-90 group-open:rotate-0" />Removed <span className="font-normal tabular-nums">· {removed.length}</span>
            </summary>
            <ul className="px-5 pb-4 grid gap-3">
              {removed.map((r) => (
                <li key={r.wo} className="flex flex-wrap sm:flex-nowrap items-start gap-x-4 gap-y-1.5">
                  <div className="min-w-0 flex-1 text-[var(--color-text-muted)]">
                    <div className="text-body break-words">{isTypedItem(r.wo) ? <span className="line-through">{r.what}</span> : <><span className="mr-1.5 font-medium tabular-nums line-through">WO {r.wo}</span>{r.what}</>}</div>
                    <div className="text-caption break-words flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>&ldquo;{r.why}&rdquo;{r.cancelledIds?.length ? ". Its schedule steps were cancelled." : ""}</span>
                      <span className="tabular-nums">{when(r.removedAt, tz)}</span>
                      {r.removedBy && <UserAvatar email={r.removedBy} size={20} title={`Removed by ${r.removedBy}`} />}
                    </div>
                  </div>
                  {canManage && <button type="button" onClick={() => void putBack(r)} className="shrink-0 inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 px-2 rounded-md border border-[var(--color-border-strong)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"><RotateCcw aria-hidden className="w-3.5 h-3.5" />Put back{r.cancelledIds?.length ? " (and its steps)" : ""}</button>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {/* Every change made here, with who, when and why: a timeline. */}
        {changes.length > 0 && (
          <details className="border-t border-[var(--color-border)] group">
            <summary className="px-5 min-h-11 flex items-center gap-1.5 cursor-pointer text-body font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              <ChevronDown aria-hidden className="ui-chevron w-4 h-4 -rotate-90 group-open:rotate-0" />Changes <span className="font-normal text-[var(--color-text-muted)] tabular-nums">· {changes.length}</span>
            </summary>
            <Timeline className="px-5 pt-1 pb-4" tz={tz} max={40}
              items={changes.map((c, i): TimelineItem => ({
                id: String(i), at: c.at,
                kind: KIND[c.kind]?.word ?? c.kind, tone: KIND[c.kind]?.tone ?? "muted",
                title: isTypedItem(c.wo) ? c.what : `WO ${c.wo}`,
                detail: c.why, who: c.by ? { email: c.by } : null,
              }))} />
          </details>
        )}
        {/* A job that came in later, typed in here: opens from one button. */}
        {canManage && (
          <div id="add-job" className="px-5 py-4 border-t border-[var(--color-border)]">
            {adding ? (
              <div className="grid gap-1">
                <InlineAddRow fields={ADD_FIELDS} what="job" addLabel="Add a job" wrap
                  onAdd={(v) => addTyped([{ what: v.what, equipment: v.equipment, wo: v.wo }])}
                  onPasteRows={(rows) => addTyped(rows.map((r) => ({ what: r[0] ?? "", equipment: r[1], wo: r[2] })))} />
                <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAdding(false)}>Done</Button>
              </div>
            ) : (
              <Button variant="secondary"
                onClick={() => { setAdding(true); requestAnimationFrame(() => (document.querySelector("#add-job input") as HTMLInputElement | null)?.focus()); }}>
                <Plus className="w-4 h-4" /> Add a job
              </Button>
            )}
          </div>
        )}
      </section>}
      </>}

      {building && kit && pkgs && scope && (() => {
        const own = pkgs.packages[building];
        // Its work orders left the list (a re-import, a removal) but the
        // package is still here: it opens from what the package itself says,
        // so a printed one can still take its scans and be filed.
        const g = groupsByKey.get(building) ?? (scope.items.some((x) => x.wo === building) ? packageGroup(scope.items, building)
          : own ? (own.wos.length ? own.wos : [building]).map((wo): ScopeWO => ({ wo, what: own.description ?? "", equipment: "", tag: own.equipment, equipmentName: "", category: "Other", notes: "", conditional: false, drafted: true, approved: own.status !== "draft" }))
          : null);
        return g ? (
          <PackageBuilder key={building} orgId={orgId} projectId={projectId} projectName={projectName} workspace={workspace} logoUrl={logoUrl} tz={tz} actorEmail={actorEmail} canManage={canManage}
            uid={uid} phases={phases} group={g} pkgKey={building} listChange={listChanges.find((c) => c.key === building) ?? null} kit={kit} all={pkgs} onClose={closePackage} onOpenKit={openKit} onKit={setKit}
            nav={navIn(walk ?? liveWalk, building, openPackage)} openStepOut={soFirst} onStepOut={setSoOpen}
            scopeItems={scope.items} byWo={facts?.byWo}
            reviewId={reviewing} onReviewShown={reviewShown} openBom={bomAsk} onBomShown={() => setBomAsk(false)}
            onMarkScope={(what) => markScope(g.map((x) => x.wo), what)} />
        ) : null;
      })()}
      {kitOpen && kit && (
        <PackageKitDialog orgId={orgId} kit={kit} actorEmail={actorEmail} workspace={workspace} projectName={projectName} focus={kitFocus} onClose={() => { setKitOpen(false); setKitFocus(undefined); }} onSaved={setKit}
          missingFrom={(id) => Object.values(pkgs?.packages ?? {}).filter((p) => p.status !== "filed" && !p.items.some((i) => i.formId === id)).length}
          onAddToAll={async (f) => {
            // Every package on this project not filed yet and without it: added at the end of its list.
            let n = 0;
            const next = await updatePackages(orgId, projectId, (all) => {
              n = 0;
              const packages = Object.fromEntries(Object.entries(all.packages).map(([key, p]) => {
                if (p.status === "filed" || p.items.some((i) => i.formId === f.id)) return [key, p];
                n++;
                return [key, { ...p, items: [...p.items, kitItem(f)] }];
              }));
              return { ...all, packages };
            });
            setPkgs(next);
            sayPackagesChanged(projectId);
            return n;
          }} />
      )}
      {makeOpen && uid && (
        <JobsScheduleDialog orgId={orgId} projectId={projectId} uid={uid} actorName={actorEmail} tz={tz} items={sc.items}
          onClose={() => setMakeOpen(false)} onMade={() => { setMakeOpen(false); load(); }} />
      )}
      {rfqOpen && scope && (
        <RfqDialog projectName={projectName} projectId={projectId} scope={scope} crews={facts?.crews ?? []} actorEmail={actorEmail} finish={finish}
          onClose={() => setRfqOpen(false)}
          onMade={(r) => { setRfqOpen(false); void listNow().then((b) => { const base = b ?? scope; return save({ ...base, rfqs: [...(base.rfqs ?? []), { at: new Date().toISOString(), by: actorEmail, service: r.service, to: [r.to] }] }); }).catch((e) => setError(sayError(e))); }} />
      )}
    </div>
  );
}

/** One work order: what and where, its number, and its package. */
/** Tells the page the current step's action, and nothing once it's gone
 *  (the path hidden, the page left). The page gets one stable `run` that
 *  calls the latest. */
function NextReporter({ onNext, next }: { onNext: (a: ScopeNext | null) => void; next: ScopeNext | null }) {
  const run = useRef(next?.run);
  useEffect(() => { run.current = next?.run; });
  const key = next?.key, label = next?.label, href = next?.href, busy = !!next?.busy, busyLabel = next?.busyLabel, has = !!next?.run;
  useEffect(() => {
    onNext(key && label ? { key, label, href, busy, busyLabel, run: has ? () => run.current?.() : undefined } : null);
  }, [onNext, key, label, href, busy, busyLabel, has]);
  useEffect(() => () => onNext(null), [onNext]);
  return null;
}

/** A note above the list in one line: what it is and how many; a tap opens it. */
function NoticeRow({ tone, title, said, onOpen }: { tone: "warn" | "info"; title: string; said?: string; onOpen: () => void }) {
  const warn = tone === "warn";
  return (
    <button type="button" onClick={onOpen}
      className={`w-full flex items-center gap-2.5 min-h-11 px-3 py-2 rounded-md text-left ${warn ? "bg-[color-mix(in_srgb,var(--state-held)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--state-held)_18%,transparent)]" : "bg-[var(--color-surface-2)] hover:bg-[color-mix(in_srgb,var(--color-text)_5%,var(--color-surface-2))]"}`}>
      {warn ? <AlertTriangle aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-held-text)]" /> : <Clock aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />}
      <span className="min-w-0 flex-1 text-body">
        <span className={`font-semibold ${warn ? "text-[var(--state-held-text)]" : "text-[var(--color-text)]"}`}>{title}</span>
        {said && <span className="block truncate text-caption text-[var(--color-text-muted)] tabular-nums">{said}</span>}
      </span>
      <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
    </button>
  );
}

function DiffList({ title, rows, tone }: { title: string; rows: Array<{ wo: string; text: string }>; tone?: "warn" }) {
  if (!rows.length) return null;
  return (
    <div>
      <div className={`text-body font-semibold ${tone === "warn" ? "text-[var(--state-held-text)]" : "text-[var(--color-text)]"}`}>{title} · {rows.length}</div>
      <ul className="mt-0.5 grid gap-0.5 text-body text-[var(--color-text)] max-h-48 overflow-y-auto">
        {rows.map((r) => <li key={r.wo} className="break-words"><span className="tabular-nums text-[var(--color-text-muted)]">WO {r.wo}</span> {r.text}</li>)}
      </ul>
    </div>
  );
}
