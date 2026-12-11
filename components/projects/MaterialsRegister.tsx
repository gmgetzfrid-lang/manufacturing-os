"use client";

// MaterialsRegister: every material and off-site repair an event needs
// (lib/materials), by work order: every material is tied to one, so each
// work order shows its items the way its bill of materials lists them (No.,
// item, size, qty, spec, status, need-by) and what on it is delinquent
// (lib/materialsByWo). Delinquent work orders come first. A line is added the way it is in a spreadsheet:
// item, quantity, work order and need-by in the row under the list (Enter
// adds it; rows copied from Excel are added all at once). Everything else
// about it (spec, supplier, dates, question, note, phase) is filled in on
// the line when it is opened, and the phase comes from the work order.
//
// Each line has two owners: the warehouse (gets it in and checks it) and the
// crew (makes sure it is used on the job). A line missing either needs
// someone, and it is done only when the crew marks it used. A specification
// with something missing can't be ordered, and a question nobody has
// answered in 24 hours shows in red until it is.

import { Card } from "@/components/ui/PageHero";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SubTabs } from "@/components/projects/SubTabs";
import { ChevronDown, ChevronRight, CircleAlert, Loader2, Package, Plus, Search, Trash2 } from "lucide-react";
import DropZone from "@/components/ui/DropZone";
import { phaseIndex, type ProjectPhase } from "@/lib/projectPhases";
import type { Milestone } from "@/types/schema";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import {
  OWNER_WORD, QUESTION_LIMIT_H, STATUSES, STATUS_WORD, ageWord, arrived, blankMaterial, closed, deleteMaterial, late, listMaterials, nextStatus, onMaterialsChanged,
  parseDay, pastedLines, questionAgeH, questionOpen, specIncomplete, statusAllowed, summarize, verifyDate, VERIFY_LEAD_DAYS,
  type Material, type MaterialFields, type MaterialKind, type MaterialStatus, type NewLine, type SavedMaterial, CORRECTION_KIND_WORD, CORRECTION_CAUSE_WORD, newCorrectionId, type Correction, type CorrectionKind, type CorrectionCause, type CorrectedFields,
} from "@/lib/materials";
import { appConfirm } from "@/components/providers/DialogProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { saveAndTell, toldWords, type Told } from "@/lib/materialNotices";
import { dayIn, daysBetween, reminderDays } from "@/lib/materialReminders";
import { sayError } from "@/components/projects/sayError";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { InlineAddRow, type AddField, type AddResult } from "@/components/ui/InlineAddRow";
import { MoreDetails } from "@/components/ui/MoreDetails";
import FormSheet from "@/components/ui/FormSheet";
import { Button } from "@/components/ui/Button";
import HelpTooltip from "@/components/ui/HelpTooltip";
import { controlClass } from "@/components/ui/Field";
import { listMembers } from "@/lib/projects";
import { bomLinesFor, planImport, woNumbers, type ReadRow } from "@/lib/bom";
import { kitItem, loadKit, loadPackages, sayPackagesChanged, updatePackages, type PackageKit, type ProjectPackages } from "@/lib/woPackages";
import PackageKitDialog from "@/components/projects/packages/PackageKitDialog";
import { byWorkOrder, delinquent, missingInfo, woKey, type WoMaterials } from "@/lib/materialsByWo";
import { loadScope } from "@/lib/scopeStore";
import { isTypedItem, type ScopeWO } from "@/lib/woIntake";
import { packageKeyOf } from "@/lib/packageSync";
import { field as fieldCls } from "@/components/admin/kit";

const btn = "ui-press inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] whitespace-nowrap disabled:opacity-50";
const pri = "ui-press inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-fg)] hover:bg-[var(--color-accent-hover)] text-body font-medium whitespace-nowrap disabled:opacity-50";
// A small action on a line or a summary: a link in looks, a full target on touch.
const link = "ui-press inline-flex items-center gap-1.5 min-h-8 pointer-coarse:min-h-11 px-2 -mx-2 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] whitespace-nowrap disabled:opacity-50";
const lab = "block text-caption font-medium text-[var(--color-text-muted)] mb-1";
const groupHead = "text-body font-semibold text-[var(--color-text)]";
const red = "text-[var(--state-overdue-text)]";
const muted = "text-[var(--color-text-muted)]";
// One status vocabulary: red needs someone now, amber on its way, green used on the job.
const statusTone = (s: MaterialStatus) => (s === "to_specify" || s === "short" ? "is-bad" : s === "used" ? "is-good" : s === "cancelled" ? "is-muted" : "is-warn");
const dateWord = (d: string | null) => { if (!d) return ""; const [, m, day] = d.split("-"); return `${Number(m)}/${Number(day)}`; };
const pad2 = (n: number) => String(n).padStart(2, "0");
const todayDay = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const needWordOf = (k: MaterialKind) => (k === "offsite" ? "Needed back by" : "Need-by");
const etaWordOf = (k: MaterialKind) => (k === "offsite" ? "Return date" : "ETA");
const UPDATE_LINE = "Crew owners and “Used on the job” aren’t saved until the database update is applied (20261125_materials_two_owners.sql).";
const BOM_LINE = "Sizes, line numbers on the bill of materials and corrections aren’t saved until the database update is applied (20261127_materials_bom.sql).";
const VERIFY_LINE = "Verify-by dates picked on a line aren’t saved until the database update is applied (20261126_materials_verify_by.sql); until then each line works to its need-by date less " + VERIFY_LEAD_DAYS + " days.";

type Filter = "all" | "late" | "missing" | "offsite";
type Step = { id: string; name: string; parent_id: string | null; is_summary: boolean | null; cancelled_at?: string | null; attributes?: Record<string, unknown> | null };

/** The work orders to pick from (the tasks the schedule's steps sit under),
 *  and the phase each is in, so a line's phase fills itself. */
export function useWorkOrders(projectId: string, phases: ProjectPhase[]) {
  const [steps, setSteps] = useState<Step[]>([]);
  useEffect(() => {
    let live = true;
    void fetchAllRows<Step>((from, to) => supabase.from("milestones").select("id, name, parent_id, is_summary, cancelled_at, attributes").eq("project_id", projectId).order("id").range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>)
      .then(({ rows }) => { if (live) setSteps(rows); }).catch(() => {});
    return () => { live = false; };
  }, [projectId]);
  const { workOrders, woPhase } = useMemo(() => {
    const parents = new Set(steps.filter((m) => !m.is_summary && m.parent_id && !m.cancelled_at).map((m) => m.parent_id!));
    const wos = steps.filter((m) => parents.has(m.id) && (m.name ?? "").trim());
    const idx = phaseIndex(steps.map((m) => ({ id: m.id, parentId: m.parent_id, attributes: m.attributes ?? null }) as unknown as Milestone), phases);
    // The same name in two phases: no guess.
    const byName = new Map<string, string | null>();
    for (const m of wos) {
      const k = m.name.trim().toLowerCase(), ph = idx.get(m.id) ?? null;
      byName.set(k, byName.has(k) && byName.get(k) !== ph ? null : ph);
    }
    return { workOrders: [...new Set(wos.map((m) => m.name.trim()))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), woPhase: byName };
  }, [steps, phases]);
  const phaseOf = useCallback((wo: string) => woPhase.get(wo.trim().toLowerCase()) ?? null, [woPhase]);
  return { workOrders, phaseOf };
}

/** The project's people, to pick an owner from (no typing), and every name
 *  or email someone here goes by (the project's people and the
 *  workspace's, lowercase): a line's owner among them is reminded; one who
 *  isn't, the line's panel says so. */
export function usePeople(projectId: string, orgId: string) {
  const [people, setPeople] = useState<string[]>([]);
  const [known, setKnown] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    listMembers(projectId).then((ms) => {
      if (!live) return;
      setPeople([...new Set(ms.map((m) => (m.userName || m.userEmail || "").trim()).filter(Boolean))]);
      setKnown((o) => new Set([...o, ...ms.flatMap((m) => [m.userName, m.userEmail]).map((x) => (x ?? "").trim().toLowerCase()).filter(Boolean)]));
    }).catch(() => { /* typed names still work */ });
    void Promise.resolve(supabase.from("org_members").select("email, display_name").eq("org_id", orgId).eq("status", "active")).then(({ data }) => {
      if (!live) return;
      const names = ((data ?? []) as Array<{ email: string | null; display_name: string | null }>).flatMap((m) => [m.email, m.display_name]).map((x) => (x ?? "").trim().toLowerCase()).filter(Boolean);
      setKnown((o) => new Set([...o, ...names]));
    }, () => undefined);
    return () => { live = false; };
  }, [projectId, orgId]);
  return { people, known };
}

/** Adding to one work order: what its bill of materials lists. The same
 *  boxes under a work order here and on its package's bill of materials. */
const WO_ADD_FIELDS: AddField[] = [
  { key: "item", label: "Item", required: true, width: "w-full sm:min-w-0 md:flex-1 md:min-w-[12rem]" },
  { key: "size", label: "Size", placeholder: "2\"", width: "w-full sm:min-w-0 md:w-28 md:shrink-0" },
  { key: "qty", label: "Qty", placeholder: "Qty", width: "w-full sm:min-w-0 md:w-24 md:shrink-0" },
  { key: "spec", label: "Spec", placeholder: "Rating, material", width: "w-full sm:min-w-0 md:w-56 md:shrink-0" },
  { key: "needBy", label: "Need-by", type: "date", width: "w-full sm:min-w-0 md:w-40 md:shrink-0" },
  { key: "kind", label: "Kind", type: "select", options: [{ value: "material", label: "Material" }, { value: "offsite", label: "Off-site repair" }], width: "w-full sm:min-w-0 md:w-44 md:shrink-0" },
];

export default function MaterialsRegister({ orgId, projectId, phases, canManage, canEditKit, projectName, actor }: {
  orgId: string; projectId: string; phases: ProjectPhase[];
  canManage: boolean;
  /** May set up the package kit (its bill of materials): the project's editors, not the warehouse. */
  canEditKit?: boolean;
  projectName?: string;
  actor: { uid: string; email: string | null };
}) {
  const { workOrders, phaseOf } = useWorkOrders(projectId, phases);

  const [rows, setRows] = useState<Material[] | null>(null);
  // The table has no crew owner column yet (false), or a save left the crew owner or "used" out.
  const [crewColumn, setCrewColumn] = useState<boolean | null>(null);
  const [heldBack, setHeldBack] = useState(false);
  const [bomHeld, setBomHeld] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lineErr, setLineErr] = useState<{ id: string; text: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [phaseId, setPhaseId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [kind, setKind] = useState<MaterialKind>("material");
  // The add form or the bill of materials, open in a sheet.
  const [sheet, setSheet] = useState<null | "add" | "bom">(null);
  const [q, setQ] = useState("");
  // Work orders closed by a tap on their heading; those with everything in
  // hand, and the scope's work orders with nothing listed, fold at the end.
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const [showInHand, setShowInHand] = useState(false);
  const [showNone, setShowNone] = useState(false);
  // The work order an item is being added to, right under it.
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [stepping, setStepping] = useState<string | null>(null);
  // One "now" per load, so ages and lateness agree across the page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [rows]);
  const me = useMemo(() => ({ id: actor.uid, name: actor.email }), [actor.uid, actor.email]);

  const loadedAt = useRef(0);
  const load = useCallback(() => {
    loadedAt.current = Date.now();
    listMaterials(projectId).then((r) => { setRows(r.rows); setCrewColumn(r.crewColumn); }).catch((e) => { setErr(sayError(e)); setRows((o) => o ?? []); });
  }, [projectId]);
  useEffect(() => { load(); }, [load]);
  // One list, both ways: a line saved on a package's bill of materials (or in
  // another browser tab) shows here without a reload; back on this tab after
  // a while away, it's read again.
  useEffect(() => {
    let soon = 0;
    const stop = onMaterialsChanged((id) => { if (id !== projectId) return; window.clearTimeout(soon); soon = window.setTimeout(load, 400); });
    const back = () => { if (document.visibilityState === "visible" && Date.now() - loadedAt.current > 30_000) load(); };
    document.addEventListener("visibilitychange", back);
    return () => { stop(); window.clearTimeout(soon); document.removeEventListener("visibilitychange", back); };
  }, [projectId, load]);
  // Who each save told (lib/materialNotices): said once for a burst of
  // saves (a paste, an import), not once a line.
  const { showToast } = useToast();
  const toldQueue = React.useRef<Told[]>([]);
  const toldTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toldTimer.current) clearTimeout(toldTimer.current); }, []);
  const saved = (s: SavedMaterial & { told?: Told | null }) => {
    if (s.heldBack.some((h) => h === "crewOwner" || h === "used")) setHeldBack(true);
    if (s.heldBack.some((h) => h === "size" || h === "lineNo" || h === "corrections")) setBomHeld(true);
    if (s.heldBack.includes("verifyBy")) setVerifyHeld(true);
    if (!s.told) return;
    toldQueue.current.push(s.told);
    if (toldTimer.current) clearTimeout(toldTimer.current);
    toldTimer.current = setTimeout(() => {
      const w = toldWords(toldQueue.current);
      toldQueue.current = [];
      if (w) showToast({ type: w.tone, title: w.title, message: w.message, duration: w.tone === "warning" ? 10_000 : 5_000 });
    }, 700);
  };

  const scoped = useMemo(() => (rows ?? []).filter((r) => !phaseId || r.phaseId === phaseId), [rows, phaseId]);
  const sum = useMemo(() => summarize(scoped, now), [scoped, now]);
  // The register by work order (lib/materialsByWo): delinquent ones first.
  const groups = useMemo(() => byWorkOrder(scoped, now), [scoped, now]);
  // The scope's work orders (what each is, its equipment) and which have a
  // package, for each work order's heading.
  const [scopeItems, setScopeItems] = useState<ScopeWO[]>([]);
  const [built, setBuilt] = useState<ProjectPackages["packages"]>({});
  useEffect(() => {
    let live = true;
    void loadScope(projectId).then((sc) => { if (live) setScopeItems(sc?.items ?? []); }).catch(() => { /* headings show the number alone */ });
    void loadPackages(orgId, projectId).then((pk) => { if (live) setBuilt(pk.packages); }).catch(() => { /* no package links */ });
    return () => { live = false; };
  }, [orgId, projectId]);
  // Each work order's package (it stays with its package when the list changes).
  const pkgOf = useMemo(() => packageKeyOf(scopeItems, built), [scopeItems, built]);
  const scopeByWo = useMemo(() => new Map(scopeItems.filter((x) => !isTypedItem(x.wo)).map((x) => [woKey(x.wo), x] as const)), [scopeItems]);
  const query = q.trim().toLowerCase();
  // What shows of each work order: its lines under the tab picked, and
  // those the search finds (all of them when the work order itself matches).
  const shown = useMemo(() => {
    const ws = query.split(/\s+/).filter(Boolean);
    return groups.map((g) => {
      const x = scopeByWo.get(g.key);
      const headHay = [g.wo, x?.what, x?.tag, x?.equipmentName, x?.equipment].filter(Boolean).join(" ").toLowerCase();
      const headHit = ws.length > 0 && ws.every((w) => headHay.includes(w));
      const lines = g.lines.filter((r) => {
        if (filter === "late" && !delinquent(r, now)) return false;
        if (filter === "missing" && !missingInfo(r, now).length) return false;
        if (filter === "offsite" && r.kind !== "offsite") return false;
        if (!ws.length || headHit) return true;
        const hay = `${headHay} ${r.item} ${r.spec} ${r.size} ${r.qty} ${r.vendor} ${r.note} ${r.owner} ${r.crewOwner}`.toLowerCase();
        return ws.every((w) => hay.includes(w));
      });
      return { g, lines };
    }).filter((x) => x.lines.length > 0);
  }, [groups, scopeByWo, query, filter, now]);
  const { people, known } = usePeople(projectId, orgId);
  // A notice about one line opens on it (?line=<id>): scrolled to, opened
  // for someone who can change it, and lit for a moment.
  const [lit, setLit] = useState<string | null>(null);
  const [wantLine, setWantLine] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("line");
    if (id) setWantLine(id);
  }, []);
  useEffect(() => {
    if (!wantLine || !rows) return;
    const hit = rows.find((r) => r.id === wantLine);
    setWantLine(null);
    if (!hit) return;
    setFilter("all"); setQ("");
    setShut((o) => { const n = new Set(o); n.delete(woKey(hit.workOrder)); return n; });
    if (canManage) setOpenId(hit.id);
    setLit(hit.id);
    const t1 = setTimeout(() => document.getElementById(`mat-line-${hit.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 150);
    const t2 = setTimeout(() => setLit(null), 2_500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [wantLine, rows, canManage]);
  // From a package ("On the Materials tab", ?wo=<number>): that work order
  // opened, scrolled to and lit; with nothing listed yet, its add row open.
  const [litWo, setLitWo] = useState<string | null>(null);
  const [wantWo, setWantWo] = useState<string | null>(null);
  useEffect(() => {
    const wo = new URLSearchParams(window.location.search).get("wo");
    if (wo) setWantWo(wo);
  }, []);
  useEffect(() => {
    if (!wantWo || !rows) return;
    const k = woKey(wantWo);
    const g = groups.find((x) => x.key === k);
    const onScope = scopeItems.some((x) => woKey(x.wo) === k);
    if (!g && !onScope && !scopeItems.length) return; // the scope may still be on its way
    setWantWo(null);
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("wo");
      window.history.replaceState(window.history.state, "", u.href);
    } catch { /* a convenience */ }
    if (!g && !onScope) return;
    setFilter("all"); setQ(""); setPhaseId(null);
    if (g) {
      setShut((o) => { const n = new Set(o); n.delete(k); return n; });
      if (g.allInHand) setShowInHand(true);
    } else {
      setShowNone(true);
      if (canManage) setAddingTo(k);
    }
    setLitWo(k);
    const t1 = setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>(`[data-wo="${CSS.escape(k)}"]`)].find((x) => x.offsetParent !== null);
      el?.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 200);
    const t2 = setTimeout(() => setLitWo(null), 2_500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [wantWo, rows, groups, scopeItems, canManage]);
  const owners = useMemo(() => [...new Set([...people, ...(rows ?? []).flatMap((r) => [r.owner.trim(), r.crewOwner.trim()]).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [rows, people]);
  // The work orders a line can go on: the scope's (by number, with what each
  // is), then any on the schedule the scope doesn't have.
  const woChoices = useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    const seen = new Set<string>();
    for (const x of scopeItems) {
      const k = woKey(x.wo);
      if (isTypedItem(x.wo) || !k || seen.has(k)) continue;
      seen.add(k); out.push({ value: x.wo, label: `${x.wo} · ${[x.tag, x.what].filter(Boolean).join(" ")}`.slice(0, 90) });
    }
    for (const w of workOrders) { const k = woKey(w); if (k && !seen.has(k)) { seen.add(k); out.push({ value: w, label: w }); } }
    return out.sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true }));
  }, [scopeItems, workOrders]);
  const woValues = useMemo(() => woChoices.map((c) => c.value), [woChoices]);
  const [verifyHeld, setVerifyHeld] = useState(false);

  // ── Adding, like a spreadsheet ──
  const addOne = async (l: NewLine) => {
    saved(await saveAndTell({ orgId, projectId, actor: me, fields: { ...blankMaterial(phaseOf(l.workOrder) ?? phaseId), kind, item: l.item, qty: l.qty, workOrder: l.workOrder, needBy: l.needBy } }));
  };
  const onAdd = async (v: Record<string, string>): Promise<string | undefined> => {
    const needBy = v.needBy ? parseDay(v.needBy, todayDay()) : null;
    if (v.needBy && !needBy) return `Pick the ${needWordOf(kind).toLowerCase()} on the calendar.`;
    const verifyBy = v.verifyBy ? parseDay(v.verifyBy, todayDay()) : null;
    if (v.verifyBy && !verifyBy) return "Pick the verify-by date on the calendar.";
    const wo = v.workOrder ?? "";
    try {
      saved(await saveAndTell({ orgId, projectId, actor: me, fields: {
        ...blankMaterial(v.phase || phaseOf(wo) || phaseId), kind: v.kind === "offsite" || v.kind === "material" ? v.kind : kind, item: v.item, spec: v.spec ?? "", size: v.size ?? "", qty: v.qty ?? "", workOrder: wo,
        needBy, verifyBy, owner: v.owner ?? "", crewOwner: v.crewOwner ?? "",
      } }));
    } catch (e) { return sayError(e); }
    load();
    return undefined;
  };
  const onPasteRows = async (cells: string[][]): Promise<AddResult> => {
    const { lines, header, noItem, badDates } = pastedLines(cells, todayDay());
    if (!lines.length) return "Nothing added: the item goes in the first column, and it was empty.";
    let added = 0;
    try { for (const l of lines) { await addOne(l); added++; } }
    catch (e) { load(); return `Added ${added} of ${lines.length} lines. The rest weren't added: ${sayError(e)}`; }
    load();
    if (!header && !noItem && !badDates.length) return undefined; // the row says "Added n lines."
    const say = [`Added ${added} line${added === 1 ? "" : "s"}${header ? " and skipped the header row" : ""}.`];
    if (noItem) say.push(`Left out ${noItem} row${noItem === 1 ? "" : "s"} with no item.`);
    if (badDates.length) say.push(badDates.length === 1 ? `“${badDates[0]}” isn't a date: set it on its line.` : `${badDates.length} need-by dates weren't dates: set them on their lines.`);
    return { ok: true, text: say.join(" ") };
  };

  // ── One tap on a line: received to checked, checked to used ──
  const step = async (r: Material, to: MaterialStatus) => {
    setStepping(r.id); setLineErr(null);
    try { saved(await saveAndTell({ id: r.id, orgId, projectId, fields: { ...r, status: to }, was: r, actor: me })); load(); }
    catch (e) { setLineErr({ id: r.id, text: sayError(e) }); }
    finally { setStepping(null); }
  };

  if (!rows) return <SkeletonRows rows={6} cols={3} what="the materials register" />;

  const toggle = (id: string) => { if (canManage) setOpenId((o) => (o === id ? null : id)); };
  // The answer: work orders with delinquent material, out of how many.
  const woCount = groups.filter((g) => g.key).length;
  const lateWos = groups.filter((g) => g.key && g.late.length).length;
  const lateLines = groups.reduce((n, g) => n + g.late.length, 0);
  const inHand = groups.reduce((n, g) => n + g.inHand, 0);
  const noWo = groups.find((g) => !g.key)?.live ?? 0;
  const missingLines = groups.reduce((n, g) => n + g.missing, 0);
  const tabCount = (f: Filter) => groups.filter((g) => g.key && (f === "all" ? true : f === "late" ? g.late.length > 0 : f === "missing" ? g.missing > 0 : g.lines.some((r) => r.kind === "offsite"))).length;
  const narrowed = filter !== "all" || !!query;
  const clear = () => { setFilter("all"); setQ(""); };
  // Work orders with everything in hand fold at the end, unless a tab or a search is on.
  const leading = narrowed ? shown : shown.filter((x) => !x.g.allInHand || !x.g.key);
  const inHandWos = narrowed ? [] : shown.filter((x) => x.g.allInHand && x.g.key);
  const listedWos = [...leading.filter((x) => x.g.key), ...(showInHand ? inHandWos : []), ...leading.filter((x) => !x.g.key)];
  // The scope's work orders with no material listed yet.
  const haveWo = new Set(groups.map((g) => g.key));
  const seenWo = new Set<string>();
  const noMaterial = scopeItems.filter((x) => { const k = woKey(x.wo); if (isTypedItem(x.wo) || !k || haveWo.has(k) || seenWo.has(k)) return false; seenWo.add(k); return true; });

  // ── The cells of a line ──
  const question = (r: Material) => {
    if (!r.question.trim()) return null;
    if (!questionOpen(r)) return <span className={muted}>&ldquo;{r.question}&rdquo; Answered: {r.answer}</span>;
    const age = questionAgeH(r, now);
    return <span className={`ui-pill ${age >= QUESTION_LIMIT_H ? "is-bad" : "is-warn"} !whitespace-normal`}>&ldquo;{r.question}&rdquo; · open {ageWord(age)}{r.questionBy ? ` · asked by ${r.questionBy}` : ""}</span>;
  };
  const specCell = (r: Material) => <>
    {r.spec || <span className={r.kind === "material" && !closed(r.status) ? `font-medium ${red}` : muted}>None written</span>}
    {r.specMissing.trim() ? <> <span className="ui-pill is-bad !whitespace-normal">Missing: {r.specMissing}</span></> : null}
  </>;
  const ownerCell = (r: Material, k: "warehouse" | "crew") => {
    const name = k === "warehouse" ? r.owner : r.crewOwner;
    return <><span className={muted}>{OWNER_WORD[k]}: </span>{name || <span className={closed(r.status) ? muted : held}>none</span>}</>;
  };
  // Late is one of two things, each shown where it is: the need-by date has
  // passed, or the date it comes is after the need-by date.
  const pastNeed = (r: Material) => late(r, now) && !!r.needBy && now > Date.parse(`${r.needBy}T23:59:59Z`);
  const etaAfter = (r: Material) => late(r, now) && !!r.eta && !!r.needBy && r.eta > r.needBy;
  const needCell = (r: Material) => r.needBy
    ? <span className={pastNeed(r) ? `font-medium ${red}` : ""}>{dateWord(r.needBy)}</span>
    : <span className={closed(r.status) || arrived(r.status) ? muted : held}>Not set</span>;
  const etaCell = (r: Material) => <>
    {r.eta ? <span className={etaAfter(r) ? `font-medium ${red}` : ""}>{dateWord(r.eta)}</span> : null}
    {r.etaNote ? <span className={muted}>{r.eta ? " · " : ""}{r.etaNote}</span> : null}
  </>;
  // Under the item: what kind, the supplier, corrections (No., size and qty have their own columns).
  const itemSub = (r: Material) => [r.kind === "offsite" ? "Off-site repair" : null, phaseName(r.phaseId), r.vendor || null, r.corrections.length ? `corrected ${r.corrections.length === 1 ? "once" : `${r.corrections.length} times`}` : null].filter(Boolean).join(" · ");
  // On a phone card they go on the line under the item.
  const cardSub = (r: Material) => [r.lineNo != null ? `No. ${r.lineNo}` : null, r.size ? `size ${r.size}` : null, r.qty ? `qty ${r.qty}` : null, itemSub(r) || null].filter(Boolean).join(" · ");
  // Delinquent, in red with why (a "Short or wrong" status already says it).
  // Missing information shows in its own cell: the spec, "Not set", "none".
  const lateNote = (r: Material) => { const why = r.status === "short" ? null : delinquent(r, now); return why ? <div className={`text-caption font-semibold ${red}`}>{why}</div> : null; };
  const held = "font-medium text-[var(--state-held-text)]";
  const phaseName = (id: string | null) => (phases.length > 1 && id ? phases.find((p) => p.id === id)?.name ?? null : null);
  const stepButton = (r: Material) => {
    const to = nextStatus(r);
    if (!canManage || !to) return null;
    const needCrew = to === "used" && !r.crewOwner.trim();
    return (
      <button type="button" disabled={stepping === r.id}
        onClick={(e) => { e.stopPropagation(); if (needCrew) setOpenId(r.id); else void step(r, to); }}
        className={link}>
        {stepping === r.id ? <><Loader2 aria-hidden className="w-4 h-4 animate-spin" /> Saving</> : needCrew ? "Name the crew owner" : to === "used" ? "Mark used" : "Mark checked"}
      </button>
    );
  };
  const panel = (r: Material) => (
    <LinePanel key={r.id} row={r} orgId={orgId} projectId={projectId} actor={me} phases={phases} workOrders={woValues} owners={owners} known={known} phaseOf={phaseOf}
      noCrewColumn={crewColumn === false}
      onClose={() => setOpenId(null)}
      onSaved={(s) => { saved(s); setOpenId(null); load(); }}
      onRemoved={() => { setOpenId(null); load(); }} />
  );
  const lineNote = (r: Material) => lineErr?.id === r.id
    ? <div role="alert" className={`mt-1 text-body font-medium ${red} flex items-start gap-1.5`}><CircleAlert aria-hidden className="w-4 h-4 shrink-0 mt-0.5" /><span>{lineErr.text}</span></div>
    : null;

  const COLS = ["No.", "Item", "Size", "Qty", "Spec", "Status", "Need-by", "ETA / return", "Owners"];
  const lineRow = (r: Material) => {
    const isOpen = openId === r.id;
    return (
      <React.Fragment key={r.id}>
        <tr id={`mat-line-${r.id}`} onClick={() => toggle(r.id)}
          className={`border-b border-[var(--color-border)] align-top transition-colors ${canManage ? "cursor-pointer hover:bg-[var(--color-surface-2)]" : ""} ${lit === r.id ? "bg-[var(--color-accent-soft)]" : isOpen ? "bg-[var(--color-surface-2)]" : ""} ${closed(r.status) ? muted : "text-[var(--color-text)]"}`}>
          <td className="pl-5 pr-2 py-2.5 tabular-nums whitespace-nowrap">{r.lineNo ?? ""}</td>
          <td className="px-3 py-2.5 min-w-44">
            {canManage
              ? <button type="button" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); toggle(r.id); }} className="text-left font-semibold hover:underline underline-offset-2">{r.item}</button>
              : <b className="font-semibold">{r.item}</b>}
            {itemSub(r) && <div className={`text-caption ${muted}`}>{itemSub(r)}</div>}
            {r.question.trim() && <div className="mt-0.5">{question(r)}</div>}
          </td>
          <td className="px-3 py-2.5 whitespace-nowrap">{r.size}</td>
          <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">{r.qty}</td>
          <td className="px-3 py-2.5">{specCell(r)}</td>
          <td className="px-3 py-2.5"><span className={`ui-pill ${statusTone(r.status)}`}>{STATUS_WORD[r.status]}</span>{lateNote(r)}<div>{stepButton(r)}</div>{lineNote(r)}</td>
          <td className="px-3 py-2.5 whitespace-nowrap">{needCell(r)}</td>
          <td className="px-3 py-2.5">{etaCell(r)}</td>
          <td className="px-3 py-2.5 whitespace-nowrap text-caption"><div>{ownerCell(r, "warehouse")}</div><div>{ownerCell(r, "crew")}</div></td>
        </tr>
        {isOpen && <tr><td colSpan={COLS.length} className="p-0 border-b border-[var(--color-border)]">{panel(r)}</td></tr>}
      </React.Fragment>
    );
  };
  const lineCard = (r: Material) => {
    const isOpen = openId === r.id;
    const next = stepButton(r);
    return (
      <li key={r.id} id={`mat-line-${r.id}`} className={`transition-colors ${lit === r.id ? "bg-[var(--color-accent-soft)]" : isOpen ? "bg-[var(--color-surface-2)]" : ""}`}>
        <div className="px-4 py-3">
          <button type="button" disabled={!canManage} onClick={() => toggle(r.id)} aria-expanded={canManage ? isOpen : undefined} className={`w-full text-left text-body disabled:cursor-default ${closed(r.status) ? muted : "text-[var(--color-text)]"}`}>
            <span className="flex items-start gap-2"><span className="min-w-0 flex-1 text-reading font-semibold">{r.item}</span><span className={`ui-pill ${statusTone(r.status)}`}>{STATUS_WORD[r.status]}</span></span>
            {cardSub(r) && <span className={`block ${muted}`}>{cardSub(r)}</span>}
            {lateNote(r)}
            <span className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <span className={muted}>Spec</span><span className="min-w-0">{specCell(r)}</span>
              <span className={muted}>{needWordOf(r.kind)}</span><span>{needCell(r)}</span>
              {(r.eta || r.etaNote) && <><span className={muted}>{etaWordOf(r.kind)}</span><span className="min-w-0">{etaCell(r)}</span></>}
              <span className={muted}>Owners</span><span className="min-w-0">{ownerCell(r, "warehouse")} · {ownerCell(r, "crew")}</span>
              {r.question.trim() && <><span className={muted}>Question</span><span className="min-w-0">{question(r)}</span></>}
            </span>
          </button>
          {next && <div className="mt-1">{next}</div>}
          {lineNote(r)}
        </div>
        {isOpen && <div className="border-t border-[var(--color-border)]">{panel(r)}</div>}
      </li>
    );
  };

  // A work order's heading: its number, what it is and its equipment (from
  // the scope), then where its material stands and its package.
  const woHead = (g: WoMaterials) => {
    const x = scopeByWo.get(g.key);
    const isShut = shut.has(g.key) && !narrowed;
    const pkgKey = x ? pkgOf.get(x.wo) : undefined;
    const what = x ? [x.tag && x.equipmentName ? `${x.tag} ${x.equipmentName}` : x.tag || x.equipmentName, x.what].filter(Boolean).join(" · ") : "";
    return (
      <div data-wo={g.key} className={`scroll-mt-24 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 sm:pl-2 sm:pr-5 py-2 transition-colors ${litWo && litWo === g.key ? "bg-[var(--color-accent-soft)]" : "bg-[var(--color-surface-2)]"}`}>
        <button type="button" aria-expanded={!isShut} onClick={() => setShut((o) => { const n = new Set(o); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}
          className="min-w-0 flex-1 basis-72 flex items-start gap-1.5 text-left min-h-10 pointer-coarse:min-h-11 py-1">
          <ChevronDown aria-hidden className={`ui-chevron w-4 h-4 mt-0.5 shrink-0 text-[var(--color-text-muted)] ${isShut ? "-rotate-90" : ""}`} />
          <span className="min-w-0">
            <span className={`block text-reading font-semibold ${g.key ? "text-[var(--color-text)]" : red}`}>{!g.key ? "No work order" : g.key.startsWith("t:") ? g.wo : `WO ${g.wo}`}</span>
            {what && <span className={`block text-body ${muted} break-words`}>{what}</span>}
            {!g.key && <span className={`block text-body ${muted}`}>Every material goes on a work order: open each line and pick its work order.</span>}
          </span>
        </button>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body tabular-nums">
          {g.late.length > 0 && <span className={`font-semibold ${red}`}>{g.late.length} delinquent</span>}
          <span className={g.allInHand ? "text-[var(--state-released-text)] font-medium" : "text-[var(--color-text)]"}>{g.inHand} of {g.live} in hand</span>
          {g.needBy && !g.allInHand && <span className={muted}>need-by {dateWord(g.needBy)}</span>}
          {pkgKey && built[pkgKey] && <a href={`/projects/${projectId}?tab=plan&package=${encodeURIComponent(pkgKey)}&bom=1`} className={link} title="Open its package at the bill of materials: the same lines"><Package aria-hidden className="w-4 h-4" />In its package</a>}
        </span>
      </div>
    );
  };
  const woName = (wo: string, key: string) => (key.startsWith("t:") ? wo : `WO ${wo}`);
  // Adding to one work order: under its lines (where the next line goes),
  // the button saying where it goes. In the heading, by the owners, "Add an
  // item" read as adding a person.
  const addTo = (wo: string, key: string) => (
    <div className="px-4 sm:px-5 py-3 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
      <p className={`${groupHead} mb-2`}>New item for {woName(wo, key)}</p>
      <InlineAddRow wrap ownRow fields={WO_ADD_FIELDS} what="item" addLabel={`Add to ${woName(wo, key)}`} draftKey={`materials-add:${projectId}:${key}`}
        onAdd={(v) => onAdd({ ...v, workOrder: wo, kind: v.kind || "material" })} />
      <button type="button" onClick={() => setAddingTo(null)} className={`${link} mt-1`}>Done adding</button>
    </div>
  );
  const addRow = (g: WoMaterials) => !canManage || !g.key ? null : addingTo === g.key ? addTo(g.wo, g.key) : (
    <button type="button" onClick={() => setAddingTo(g.key)}
      className="w-full flex items-center gap-2 min-h-11 px-4 sm:px-5 border-t border-[var(--color-border)] text-left text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">
      <Plus aria-hidden className="w-4 h-4 shrink-0" />Add an item to {woName(g.wo, g.key)}
    </button>
  );

  // The add row's boxes: stacked on a phone, side by side from a small
  // tablet up (even widths), item widest from md up.
  // What a line needs, picked rather than typed where it can be: the work
  // order and owners from lists, dates on the calendar, the phase from the
  // work order unless picked.
  const pick = (none: string, xs: Array<{ value: string; label: string }>) => [{ value: "", label: none }, ...xs];
  const addFields: AddField[] = [
    { key: "item", label: "Item", required: true, width: "w-full sm:min-w-0 md:flex-1 md:min-w-[14rem]" },
    { key: "spec", label: kind === "material" ? "Spec" : "What to do", placeholder: kind === "material" ? "Size, rating, material" : "Repair, test, calibrate", width: "w-full sm:min-w-0 md:w-56 md:shrink-0" },
    ...(kind === "material" ? [{ key: "size", label: "Size", placeholder: "2\"", width: "w-full sm:min-w-0 md:w-32 md:shrink-0" } as AddField] : []),
    { key: "qty", label: "Qty", placeholder: "Qty", width: "w-full sm:min-w-0 md:w-20 md:shrink-0" },
    woChoices.length
      ? { key: "workOrder", label: "Work order", type: "select", options: pick("None", woChoices), width: "w-full sm:min-w-0 md:w-56 md:shrink-0" }
      : { key: "workOrder", label: "Work order", width: "w-full sm:min-w-0 md:w-40 md:shrink-0" },
    ...(phases.length ? [{ key: "phase", label: "Phase", type: "select" as const, options: pick("From the work order", phases.map((p) => ({ value: p.id, label: p.name }))), width: "w-full sm:min-w-0 md:w-44 md:shrink-0" }] : []),
    { key: "needBy", label: needWordOf(kind), type: "date", width: "w-full sm:min-w-0 md:w-40 md:shrink-0" },
    { key: "verifyBy", label: "Verify by", type: "date", width: "w-full sm:min-w-0 md:w-40 md:shrink-0" },
    // From the project's people; with none listed yet, a name is typed.
    ...(["owner", "crewOwner"] as const).map((k): AddField => (owners.length
      ? { key: k, label: k === "owner" ? "Warehouse owner" : "Crew owner", type: "select", options: pick("Not set", owners.map((o) => ({ value: o, label: o }))), width: "w-full sm:min-w-0 md:w-48 md:shrink-0" }
      : { key: k, label: k === "owner" ? "Warehouse owner" : "Crew owner", placeholder: "Name", width: "w-full sm:min-w-0 md:w-48 md:shrink-0" })),
  ];

  return (
    <div data-materials-register>
    <Card pad={false} className="overflow-hidden" label={<span className="inline-flex items-center gap-1.5">Materials register <HelpTooltip><span className="font-normal">
      Every material and off-site repair, under its work order, listed the way its bill of materials is. A line is delinquent when it isn&rsquo;t in hand by its need-by date, it comes after its need-by date, it isn&rsquo;t in hand and checked by its verify-by date, or it came short or wrong. Missing information (no spec, no need-by date, no owner, a question open over {QUESTION_LIMIT_H} hours) is listed apart: it needs someone but isn&rsquo;t late yet. The warehouse owner gets it in and checks it; the crew owner marks it used on the job.
    </span></HelpTooltip></span>}>

      {/* The answer: work orders with delinquent material, out of how many. */}
      <div className="px-4 sm:px-5 pt-4 pb-3 space-y-1">
        {sum.lines === 0 ? (
          <p className="text-reading text-[var(--color-text)]">{!rows.length ? (canManage ? "Nothing on the register yet. Add a line below, or read in a filled bill of materials." : "Nothing on the register yet.") : !scoped.length ? "Nothing in this phase yet." : "Every line is cancelled."}</p>
        ) : (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="text-reading text-[var(--color-text)]">
              {lateWos ? <><b className={`font-display text-title leading-none font-bold tabular-nums ${red}`}>{lateWos}</b> of {woCount} work order{woCount === 1 ? "" : "s"} {lateWos === 1 ? "has" : "have"} delinquent material <span className={muted}>· {lateLines} line{lateLines === 1 ? "" : "s"}</span></>
                : noWo && lateLines ? <><b className={`font-display text-title leading-none font-bold tabular-nums ${red}`}>{lateLines}</b> delinquent line{lateLines === 1 ? "" : "s"} on no work order</>
                : <>No delinquent material on {woCount} work order{woCount === 1 ? "" : "s"}.</>}
            </p>
            {lateWos > 0 && filter !== "late" && <button type="button" onClick={() => setFilter("late")} className={link}>Show {lateWos === 1 ? "it" : "them"}</button>}
          </div>
        )}
        {sum.lines > 0 && (
          <p className="text-body text-[var(--color-text-muted)]">
            <b className="font-semibold tabular-nums text-[var(--color-text)]">{inHand}</b> of {sum.lines} lines in hand · <b className="font-semibold tabular-nums text-[var(--color-text)]">{sum.used}</b> used on the job
            {missingLines > 0 && <> · <b className="font-semibold tabular-nums text-[var(--color-text)]">{missingLines}</b> missing information</>}
            {noWo > 0 && <> · <b className={`font-semibold tabular-nums ${red}`}>{noWo}</b> on no work order</>}
            {sum.corrections > 0 && <> · <b className="font-semibold tabular-nums text-[var(--color-text)]">{sum.corrections}</b> correction{sum.corrections === 1 ? "" : "s"} to what was ordered</>}
          </p>
        )}
        {err && <div role="alert" className={`text-body font-medium ${red} flex items-start gap-1.5`}><CircleAlert aria-hidden className="w-4 h-4 shrink-0 mt-0.5" /><span>{err}</span></div>}
        {(heldBack || crewColumn === false) && <p role="status" className="text-body text-[var(--state-held-text)]">{UPDATE_LINE}</p>}
        {verifyHeld && <p role="status" className="text-body text-[var(--state-held-text)]">{VERIFY_LINE}</p>}
        {bomHeld && <p role="status" className="text-body text-[var(--state-held-text)]">{BOM_LINE}</p>}
      </div>

      {/* Find, and which work orders (L5: only when there's something to find). */}
      {rows.length > 0 && (
        <div className="px-4 sm:px-5 pb-1 grid gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="relative flex-1 min-w-52 max-w-md">
              <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)] pointer-events-none" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a work order or item" placeholder="Find a WO, equipment, item, size or spec" className={`${fieldCls} pl-9`} />
            </div>
            {phases.length > 0 && <select aria-label="Phase" value={phaseId ?? ""} onChange={(e) => setPhaseId(e.target.value || null)} className={`${controlClass} !w-auto`}><option value="">All phases</option>{phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
            {narrowed && (
              <span role="status" className="text-body tabular-nums text-[var(--color-text-muted)]">
                {shown.filter((x) => x.g.key).length} of {woCount} work orders shown{" "}
                <button type="button" onClick={clear} className="min-h-9 pointer-coarse:min-h-11 px-1 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Clear</button>
              </span>
            )}
          </div>
          <SubTabs label="Work orders" value={filter} onChange={setFilter} size="sm"
            items={[
              { id: "all" as Filter, label: "All work orders", count: tabCount("all") },
              { id: "late" as Filter, label: "Delinquent", count: tabCount("late"), dot: lateWos ? "bad" as const : undefined },
              { id: "missing" as Filter, label: "Missing information", count: tabCount("missing") },
              ...(sum.offsite || filter === "offsite" ? [{ id: "offsite" as Filter, label: "Off-site repairs", count: tabCount("offsite") }] : []),
            ]} />
        </div>
      )}

      {rows.length > 0 && !shown.length && (
        <p className="px-4 sm:px-5 py-3 border-t border-[var(--color-border)] text-reading text-[var(--color-text-muted)]">
          {query ? <>Nothing matches &ldquo;{q.trim()}&rdquo;{filter !== "all" ? " under this tab" : ""}.</> : filter === "late" ? "No delinquent material." : filter === "missing" ? "No line is missing information." : "Nothing here."}{" "}
          <button type="button" onClick={clear} className={link}>Show every work order</button>
        </p>
      )}

      {listedWos.length > 0 && <>
        {/* Wide screens: one table, a heading per work order, its items under it. */}
        <div className="hidden lg:block overflow-x-auto border-t border-[var(--color-border)]">
          <table className="w-full text-body border-collapse">
            <thead><tr>{COLS.map((h, i) => <th key={h} scope="col" className={`text-left ${i === 0 ? "pl-5 pr-2" : "px-3"} py-2 text-caption font-medium text-[var(--color-text-muted)] border-b border-[var(--color-border)] whitespace-nowrap`}>{h}</th>)}</tr></thead>
            {listedWos.map(({ g, lines }) => (
              <tbody key={g.key || "none"} aria-label={g.key ? `Work order ${g.wo}` : "No work order"}>
                <tr><th colSpan={COLS.length} scope="rowgroup" className="p-0 text-left font-normal border-b border-[var(--color-border)]">{woHead(g)}</th></tr>
                {!(shut.has(g.key) && !narrowed) && lines.map(lineRow)}
                {!(shut.has(g.key) && !narrowed) && canManage && g.key && <tr><td colSpan={COLS.length} className="p-0 border-b border-[var(--color-border)]">{addRow(g)}</td></tr>}
              </tbody>
            ))}
          </table>
        </div>

        {/* Phones and tablets: each work order, its items as cards. */}
        <div className="lg:hidden border-t border-[var(--color-border)]">
          {listedWos.map(({ g, lines }) => (
            <section key={g.key || "none"} aria-label={g.key ? `Work order ${g.wo}` : "No work order"} className="border-b border-[var(--color-border)]">
              {woHead(g)}
              {!(shut.has(g.key) && !narrowed) && <ul className="divide-y divide-[var(--color-border)]">{lines.map(lineCard)}</ul>}
              {!(shut.has(g.key) && !narrowed) && addRow(g)}
            </section>
          ))}
        </div>
      </>}

      {/* Work orders with everything in hand, folded. */}
      {inHandWos.length > 0 && (
        <div className="px-4 sm:px-5 py-1.5 border-t border-[var(--color-border)]">
          <button type="button" onClick={() => setShowInHand((v) => !v)} aria-expanded={showInHand} className={`${link} !text-[var(--color-text-muted)]`}>
            <ChevronRight aria-hidden className={`w-4 h-4 transition-transform ${showInHand ? "rotate-90" : ""}`} />
            {showInHand ? "Hide the" : "Show the"} {inHandWos.length} work order{inHandWos.length === 1 ? "" : "s"} with everything in hand
          </button>
        </div>
      )}

      {/* The scope's work orders with nothing listed yet: each can get its items here. */}
      {!narrowed && noMaterial.length > 0 && (
        <div className="px-4 sm:px-5 py-1.5 border-t border-[var(--color-border)]">
          <button type="button" onClick={() => setShowNone((v) => !v)} aria-expanded={showNone} className={`${link} !whitespace-normal text-left !text-[var(--color-text-muted)]`}>
            <ChevronRight aria-hidden className={`w-4 h-4 shrink-0 transition-transform ${showNone ? "rotate-90" : ""}`} />
            <span>{noMaterial.length} work order{noMaterial.length === 1 ? "" : "s"} on the scope with no material listed</span>
          </button>
          {showNone && (
            <ul className="pb-2 grid">
              {noMaterial.map((x) => {
                const k = woKey(x.wo);
                return (
                  <li key={k} data-wo={k} className={`scroll-mt-24 border-t border-[var(--color-border)] first:border-t-0 transition-colors ${litWo === k ? "bg-[var(--color-accent-soft)]" : ""}`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                      <span className="min-w-0 flex-1 basis-64 text-body"><b className="font-semibold tabular-nums">WO {x.wo}</b> <span className={muted}>{[x.tag, x.what].filter(Boolean).join(" · ")}</span></span>
                      {canManage && <button type="button" onClick={() => setAddingTo((o) => (o === k ? null : k))} aria-expanded={addingTo === k} className={link}><Plus aria-hidden className="w-4 h-4" />Add items to WO {x.wo}</button>}
                    </div>
                    {addingTo === k && addTo(x.wo, k)}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Adding is one button away (rule B9): the form opens in a sheet,
          not standing open under the list. Each work order also has its own
          Add under it. */}
      {canManage && (
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--color-border)] flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setSheet("add")}><Plus aria-hidden className="w-4 h-4 mr-1.5" />Add a line</Button>
          <Button variant="ghost" onClick={() => setSheet("bom")}>Bill of materials</Button>
        </div>
      )}
      <FormSheet open={sheet === "add"} onClose={() => setSheet(null)} size="xl" icon={Plus} title="Add a line to any work order"
        subtitle="Enter adds it. Rows copied from Excel are added all at once.">
        <KindSwitch value={kind} onChange={setKind} />
        <InlineAddRow wrap ownRow fields={addFields} onAdd={onAdd} onPasteRows={onPasteRows} what="line" draftKey={`materials-add:${projectId}`}
          addLabel={(v) => (v.workOrder ? `Add to WO ${v.workOrder}` : "Add to the register (no work order yet)")} />
        <p className="text-caption text-[var(--color-text-muted)]">
          Verify by: when it is to be in hand and checked. Left blank, it is the need-by date less {VERIFY_LEAD_DAYS} days, a default until your turnaround book&apos;s number is in. The warehouse owner is reminded 3 days before it, on the day, and weekly while it&apos;s late; the line&apos;s people hear when it&apos;s ordered, delivered or checked.
        </p>
      </FormSheet>
      <FormSheet open={sheet === "bom"} onClose={() => setSheet(null)} size="lg" icon={Package} title="Bill of materials"
        subtitle="Read a filled one into the register, or set up the sheet every package prints.">
        <BomImport rows={rows ?? []} workOrders={woValues} onApply={async (wo, plan) => {
          for (const a of plan.add) {
            const no = Number.parseInt(a.row.no, 10);
            saved(await saveAndTell({ orgId, projectId, actor: me, fields: { ...blankMaterial(phaseOf(wo) ?? phaseId), kind: "material", item: a.item, spec: a.spec, size: a.row.size, qty: a.row.qty, lineNo: Number.isFinite(no) ? no : null, workOrder: wo } }));
          }
          for (const c of plan.change) {
            saved(await saveAndTell({ id: c.line.id, orgId, projectId, actor: me, was: c.line, fields: { ...c.line, ...(c.qty !== undefined ? { qty: c.qty } : {}), ...(c.lineNo !== undefined ? { lineNo: c.lineNo } : {}) } }));
          }
          load();
        }} />
        {canEditKit && <BomOnPackages orgId={orgId} projectId={projectId} projectName={projectName} actorEmail={actor.email ?? undefined} />}
      </FormSheet>
    </Card>
    </div>
  );
}

/** Material or off-site repair: the two kinds of line. */
function KindSwitch({ value, onChange }: { value: MaterialKind; onChange: (k: MaterialKind) => void }) {
  return (
    <span role="group" aria-label="Kind of line" className="inline-flex rounded-lg border border-[var(--color-border-strong)] overflow-hidden">
      {(["material", "offsite"] as const).map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          className={`ui-press h-8 pointer-coarse:h-11 px-3 text-body font-medium ${k === "offsite" ? "border-l border-[var(--color-border-strong)]" : ""} ${value === k ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]" : "bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
          {k === "material" ? "Material" : "Off-site repair"}
        </button>
      ))}
    </span>
  );
}

/** The opened line: every field of the record, grouped, changed in place. */
function LinePanel({ row, orgId, projectId, actor, phases, workOrders, owners, known, phaseOf, noCrewColumn, onClose, onSaved, onRemoved, quiet = false }: {
  /** Inside a screen that has its own main button (the package): Save isn't the accent. */
  quiet?: boolean;
  row: Material; orgId: string; projectId: string; actor: { id: string; name: string | null };
  phases: ProjectPhase[]; workOrders: string[]; owners: string[];
  /** Every name or email someone here goes by (lowercase). */
  known: Set<string>;
  phaseOf: (wo: string) => string | null;
  noCrewColumn: boolean;
  onClose: () => void; onSaved: (s: SavedMaterial) => void; onRemoved: () => void;
}) {
  const [f, setF] = useState<MaterialFields>(() => ({ ...row }));
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (patch: Partial<MaterialFields>) => { setF((o) => ({ ...o, ...patch })); setErr(null); };
  const incomplete = specIncomplete(f);
  const id = React.useId();
  const listWo = `${id}-wo`, listOwners = `${id}-owners`;

  // What was ordered was wrong: a change to an ordered line's item, spec,
  // size, quantity or supplier is asked about and logged as a correction
  // (before and after, whose miss, days and cost), counted at the end of the job.
  const ordered = (["ordered", "at_vendor", "received", "checked", "used", "short"] as MaterialStatus[]).includes(row.status);
  const KEYS = ["item", "spec", "size", "qty", "vendor"] as const;
  const changed = KEYS.filter((k) => (f[k] ?? "").trim() !== (row[k] ?? "").trim());
  const guessKind = (): CorrectionKind => changed.includes("size") ? "wrong_size" : changed.includes("qty") ? "wrong_qty" : changed.includes("spec") ? "wrong_spec" : changed.includes("item") ? "wrong_item" : "other";
  const [corr, setCorr] = useState<{ log: boolean; kind: CorrectionKind | null; cause: CorrectionCause | ""; days: string; cost: string; note: string; reported: boolean } | null>(null);
  const asking = ordered && (changed.length > 0 || !!corr?.reported);
  const c = corr ?? { log: true, kind: null, cause: "" as const, days: "", cost: "", note: "", reported: false };
  const setC = (patch: Partial<typeof c>) => setCorr({ ...c, ...patch });
  const save = async () => {
    if (!f.item.trim()) { setErr("Name the item."); return; }
    let fields = f;
    if (asking && c.log) {
      if (!c.cause) { setErr("Say whose miss it was, so it counts right at the end of the job."); return; }
      const pick = (m: MaterialFields): CorrectedFields => Object.fromEntries(changed.map((k) => [k, m[k]])) as CorrectedFields;
      const num = (v: string) => { const n = Number.parseFloat(v.replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : null; };
      const entry: Correction = {
        id: newCorrectionId(), at: new Date().toISOString(), by: actor.name,
        kind: c.kind ?? guessKind(), cause: c.cause, before: pick(row), after: pick(f), daysLost: num(c.days), cost: num(c.cost), note: c.note.trim(),
      };
      fields = { ...f, corrections: [...(row.corrections ?? []), entry] };
    }
    setBusy("save"); setErr(null);
    try { onSaved(await saveAndTell({ id: row.id, orgId, projectId, fields, was: row, actor })); }
    catch (e) { setErr(sayError(e)); setBusy(null); }
  };
  const remove = async () => {
    if (!(await appConfirm({ title: `Remove “${row.item}” from the register?`, message: "You can't undo this.", tone: "danger", confirmLabel: "Remove line" }))) return;
    setBusy("remove"); setErr(null);
    try { await deleteMaterial(row.id, projectId); onRemoved(); }
    catch (e) { setErr(sayError(e)); setBusy(null); }
  };
  // A work order picked fills the phase, unless the phase was set by hand.
  const pickWorkOrder = (wo: string) => {
    const ph = phaseOf(wo);
    set({ workOrder: wo, ...(ph && (!f.phaseId || f.phaseId === phaseOf(f.workOrder)) ? { phaseId: ph } : {}) });
  };
  const text = (k: "item" | "spec" | "size" | "specMissing" | "qty" | "owner" | "crewOwner" | "vendor" | "etaNote" | "question" | "answer" | "note", name: React.ReactNode, list?: string) => (
    <label className="block min-w-0"><span className={lab}>{name}</span><input list={list} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} disabled={busy !== null} className={controlClass} /></label>
  );
  const date = (k: "needBy" | "eta" | "verifyBy", name: string, hint?: string) => (
    <label className="block min-w-0"><span className={lab}>{name}</span><input type="date" value={f[k] ?? ""} placeholder={hint}
      onClick={(e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* the browser's own way */ } }}
      onChange={(e) => set(k === "needBy" ? { needBy: e.target.value || null } : k === "verifyBy" ? { verifyBy: e.target.value || null } : { eta: e.target.value || null })} disabled={busy !== null} className={controlClass} />
      {k === "verifyBy" && !f.verifyBy && verifyDate(f) && <span className="block mt-0.5 text-caption text-[var(--color-text-muted)]">{verifyDate(f)} from the need-by date</span>}
    </label>
  );
  // When the reminders come and to whom, so a date set says what it does.
  const remindWords = (() => {
    const d = verifyDate(f);
    if (!d || f.status === "checked" || closed(f.status)) return null;
    let tz: string | undefined;
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { tz = undefined; }
    const today = dayIn(Date.now(), tz);
    const owner = f.owner.trim();
    const mine = (n: string) => !!actor.name && n.toLowerCase() === actor.name.trim().toLowerCase();
    const adder = row.createdBy && row.createdBy === actor.id ? "you" : (row.createdByName || "whoever added the line");
    const to = owner && (known.size === 0 || known.has(owner.toLowerCase()))
      ? (mine(owner) ? "you" : owner)
      : owner ? `${adder}, as nobody here goes by "${owner}"` : `${adder}, as no warehouse owner is named`;
    const dw = (x: string) => new Date(`${x}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const n = daysBetween(today, d);
    if (n < 0) return `It's late: reminders go to ${to} each week until it's checked.`;
    const days = reminderDays(d, today);
    const when = [days.before ? dw(days.before) : null, n === 0 ? "today" : dw(days.on)].filter(Boolean).join(" and ");
    return `Reminders go to ${to} on ${when}, then weekly from ${dw(days.after)} until it's checked. The line's people hear when it's ordered, delivered or checked.`;
  })();
  const folded = [f.question, f.answer, f.note].filter((x) => x.trim()).length;
  const changedAt = Number.isFinite(row.updatedAt) ? new Date(row.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="px-4 sm:px-5 py-4 space-y-5 bg-[var(--color-surface-2)] text-body text-[var(--color-text)]" aria-label={`Change ${row.item}`}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {text("item", "Item")}
        {text("qty", "Quantity")}
        {f.kind === "material" && text("size", "Size")}
        {f.kind === "material" && (
          <label className="block min-w-0"><span className={lab}>No. on the bill of materials</span>
            <input type="number" min={1} inputMode="numeric" value={f.lineNo ?? ""} placeholder="In the order added" onChange={(e) => set({ lineNo: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null })} disabled={busy !== null} className={controlClass} />
          </label>
        )}
        <label className="block min-w-0"><span className={lab}>Work order or equipment</span><input list={listWo} value={f.workOrder} onChange={(e) => pickWorkOrder(e.target.value)} disabled={busy !== null} className={controlClass} /></label>
        <div className="min-w-0"><span className={lab}>Kind</span><KindSwitch value={f.kind} onChange={(k) => set({ kind: k })} /></div>
        {phases.length > 0 && (
          <label className="block min-w-0"><span className={lab}>Phase</span>
            <select value={f.phaseId ?? ""} onChange={(e) => set({ phaseId: e.target.value || null })} disabled={busy !== null} className={controlClass}><option value="">Whole project</option>{phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
        )}
      </div>
      <datalist id={listWo}>{workOrders.map((w) => <option key={w} value={w} />)}</datalist>
      <datalist id={listOwners}>{owners.map((w) => <option key={w} value={w} />)}</datalist>

      <fieldset className="space-y-2">
        <legend className={`${groupHead} mb-2`}>Specification</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("spec", "Specification")}
          {text("specMissing", "Missing from the spec")}
        </div>
        {incomplete && <p className={`text-body font-medium ${red}`}>{f.specMissing.trim() ? `It stays at “Spec incomplete” until “${f.specMissing.trim()}” is written into the spec and that box is cleared.` : "Write the specification to move it to Ready to order."}</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={`${groupHead} mb-2`}>Owners</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("owner", <>Warehouse <span className="font-normal">· gets it in and checks it</span></>, listOwners)}
          {text("crewOwner", <>Crew <span className="font-normal">· makes sure it is used on the job</span></>, listOwners)}
        </div>
        {noCrewColumn && <p className="text-body text-[var(--state-held-text)]">{UPDATE_LINE}</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={`${groupHead} mb-2`}>Status and dates</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block min-w-0"><span className={lab}>Status</span>
            <select value={incomplete && f.status !== "cancelled" ? "to_specify" : f.status} onChange={(e) => set({ status: e.target.value as MaterialStatus })} disabled={busy !== null} className={controlClass}>
              {STATUSES.map((s) => <option key={s} value={s} disabled={!statusAllowed(f, s) || (!incomplete && s === "to_specify")}>{STATUS_WORD[s]}{s === "used" && !f.crewOwner.trim() ? " (name the crew owner first)" : ""}</option>)}
            </select>
          </label>
          {date("needBy", needWordOf(f.kind))}
          {date("eta", etaWordOf(f.kind))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {date("verifyBy", "Verify by")}
        </div>
        {remindWords && <p className="text-caption text-[var(--color-text-muted)]">{remindWords}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {text("vendor", f.kind === "material" ? "Supplier" : "Shop")}
          {text("etaNote", "About the date")}
        </div>
      </fieldset>

      <MoreDetails label="Question and note" filled={folded} total={3}>
        <div className="grid gap-3 sm:grid-cols-2">
          {text("question", "Open question")}
          {text("answer", "Answer")}
        </div>
        {text("note", "Note")}
      </MoreDetails>

      {ordered && !asking && (
        <button type="button" onClick={() => setCorr({ ...c, reported: true, log: true })} className={`${link} !px-0`}>Something was wrong with what was ordered or came</button>
      )}
      {asking && (
        <fieldset className="rounded-lg border border-[var(--state-held)] bg-[var(--color-surface)] p-3 space-y-3">
          <legend className={`${groupHead} px-1`}>{changed.length ? "It was already ordered: is this a correction?" : "What was wrong"}</legend>
          {changed.length > 0 && (
            <div role="radiogroup" aria-label="Log it as a correction" className="flex flex-wrap gap-x-4 gap-y-1">
              {[{ v: true, t: "Yes, log the correction" }, { v: false, t: "No, just tidying the line" }].map((o) => (
                <label key={String(o.v)} className="inline-flex items-center gap-2 min-h-11 cursor-pointer"><input type="radio" checked={c.log === o.v} onChange={() => setC({ log: o.v })} className="w-4 h-4" />{o.t}</label>
              ))}
            </div>
          )}
          {c.log && <>
            {changed.length > 0 && <p className={muted}>{changed.map((k) => `${k === "qty" ? "Quantity" : k === "vendor" ? "Supplier" : k[0].toUpperCase() + k.slice(1)}: ${(row[k] ?? "").trim() || "none"} → ${(f[k] ?? "").trim() || "none"}`).join(" · ")}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block min-w-0"><span className={lab}>What was wrong</span>
                <select value={c.kind ?? guessKind()} onChange={(e) => setC({ kind: e.target.value as CorrectionKind })} className={controlClass}>
                  {(Object.keys(CORRECTION_KIND_WORD) as CorrectionKind[]).map((k) => <option key={k} value={k}>{CORRECTION_KIND_WORD[k]}</option>)}
                </select>
              </label>
              <label className="block min-w-0"><span className={lab}>Whose miss</span>
                <select value={c.cause} onChange={(e) => setC({ cause: e.target.value as CorrectionCause })} className={controlClass}>
                  <option value="">Pick one</option>
                  {(Object.keys(CORRECTION_CAUSE_WORD) as CorrectionCause[]).map((k) => <option key={k} value={k}>{CORRECTION_CAUSE_WORD[k]}</option>)}
                </select>
              </label>
              <label className="block min-w-0"><span className={lab}>Days it cost the job</span><input inputMode="decimal" value={c.days} onChange={(e) => setC({ days: e.target.value })} placeholder="0" className={controlClass} /></label>
              <label className="block min-w-0"><span className={lab}>What it cost ($)</span><input inputMode="decimal" value={c.cost} onChange={(e) => setC({ cost: e.target.value })} placeholder="Reorder, freight, rework" className={controlClass} /></label>
            </div>
            <label className="block min-w-0"><span className={lab}>What happened</span><input value={c.note} onChange={(e) => setC({ note: e.target.value })} placeholder="e.g. 150# flanges came, the line is 300#" className={controlClass} /></label>
            {!changed.length && <p className={muted}>Fix the line above if what&apos;s needed changed, and set its status (back to Ready to order to reorder, or Short or wrong).</p>}
          </>}
        </fieldset>
      )}
      {row.corrections.length > 0 && (
        <MoreDetails label="Corrections logged" filled={row.corrections.length} total={row.corrections.length}>
          <ul className="space-y-1.5">
            {row.corrections.map((x) => (
              <li key={x.id} className="text-body"><b className="font-semibold">{CORRECTION_KIND_WORD[x.kind]}</b> · {CORRECTION_CAUSE_WORD[x.cause]}{x.daysLost ? ` · ${x.daysLost} day${x.daysLost === 1 ? "" : "s"}` : ""}{x.cost ? ` · $${x.cost.toLocaleString()}` : ""}
                <span className={`block ${muted}`}>{Object.keys(x.after).map((k) => `${k}: ${(x.before as Record<string, string>)[k] || "none"} → ${(x.after as Record<string, string>)[k] || "none"}`).join(" · ")}{x.note ? `${Object.keys(x.after).length ? " · " : ""}${x.note}` : ""} · {new Date(x.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}{x.by ? ` by ${x.by}` : ""}</span></li>
            ))}
          </ul>
        </MoreDetails>
      )}
      {err && <div role="alert" className={`text-body font-medium ${red} flex items-start gap-1.5`}><CircleAlert aria-hidden className="w-4 h-4 shrink-0 mt-0.5" /><span>{err}</span></div>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy !== null} onClick={() => void remove()} className={`${btn} mr-auto`}>
          {busy === "remove" ? <Loader2 aria-hidden className="w-4 h-4 animate-spin" /> : <Trash2 aria-hidden className="w-4 h-4" />} <span className={quiet ? "max-[399px]:sr-only" : ""}>{busy === "remove" ? "Removing" : "Remove"}</span>
        </button>
        {changedAt && <span className={`basis-full sm:basis-auto order-last sm:order-none text-caption ${muted}`}>Last changed{row.updatedByName ? ` by ${row.updatedByName}` : ""} {changedAt}</span>}
        <button type="button" disabled={busy !== null} onClick={onClose} className={btn}>Cancel</button>
        <button type="submit" disabled={busy !== null} className={quiet ? `${btn} font-semibold` : pri}>{busy === "save" ? <Loader2 aria-hidden className="w-4 h-4 animate-spin" /> : null} {busy === "save" ? "Saving" : "Save"}</button>
      </div>
    </form>
  );
}

/** A package's bill of materials, changed right on the package: its lines
 *  (one opens in the same form as on the Materials tab) and the same add
 *  row as under a work order there. Every save goes to the register, so the
 *  Materials tab, the reminders and the printed sheet all agree. */
export function BomEditor({ orgId, projectId, wos, phases, actor, lines, onChanged }: {
  orgId: string; projectId: string;
  /** The package's work orders: an item goes on the first unless another is picked. */
  wos: string[];
  phases: ProjectPhase[];
  actor: { uid: string; email: string | null };
  /** Its lines, in the order the sheet prints them. */
  lines: Material[];
  /** Something was saved: read the register again. */
  onChanged: () => void;
}) {
  const { workOrders, phaseOf } = useWorkOrders(projectId, phases);
  const { people, known } = usePeople(projectId, orgId);
  const me = useMemo(() => ({ id: actor.uid, name: actor.email }), [actor.uid, actor.email]);
  const owners = useMemo(() => [...new Set([...people, ...lines.flatMap((r) => [r.owner.trim(), r.crewOwner.trim()]).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [people, lines]);
  const woList = useMemo(() => [...new Set([...wos, ...workOrders])], [wos, workOrders]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [held, setHeld] = useState<string[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const { showToast } = useToast();
  // What a save held back (a database update not applied yet) and who it told.
  const done = (s: SavedMaterial & { told?: Told | null }) => {
    const h: string[] = [];
    if (s.heldBack.some((x) => x === "crewOwner" || x === "used")) h.push(UPDATE_LINE);
    if (s.heldBack.some((x) => x === "size" || x === "lineNo" || x === "corrections")) h.push(BOM_LINE);
    if (s.heldBack.includes("verifyBy")) h.push(VERIFY_LINE);
    if (h.length) setHeld((o) => [...new Set([...o, ...h])]);
    const w = s.told ? toldWords([s.told]) : null;
    if (w) showToast({ type: w.tone, title: w.title, message: w.message, duration: w.tone === "warning" ? 10_000 : 5_000 });
  };
  // With more than one work order on the package, which one it goes on (the first unless picked).
  const fields: AddField[] = wos.length > 1
    ? [...WO_ADD_FIELDS, { key: "workOrder", label: "Work order", type: "select", options: wos.map((w, i) => ({ value: i ? w : "", label: `WO ${w}` })), width: "w-full sm:min-w-0 md:w-40 md:shrink-0" }]
    : WO_ADD_FIELDS;
  const onAdd = async (v: Record<string, string>): Promise<AddResult> => {
    const needBy = v.needBy ? parseDay(v.needBy, todayDay()) : null;
    if (v.needBy && !needBy) return "Pick the need-by date on the calendar.";
    const wo = v.workOrder || wos[0] || "";
    const offsite = v.kind === "offsite";
    try {
      done(await saveAndTell({ orgId, projectId, actor: me, fields: {
        ...blankMaterial(phaseOf(wo)), kind: offsite ? "offsite" : "material", item: v.item, spec: v.spec ?? "", size: v.size ?? "", qty: v.qty ?? "", workOrder: wo, needBy,
      } }));
    } catch (e) { return sayError(e); }
    setSaid(null);
    onChanged();
    return { ok: true, text: offsite
      ? `Added ${v.item} as an off-site repair on the Materials tab. The bill of materials lists materials only.`
      : `Added ${v.item} to the bill of materials and the Materials tab.` };
  };

  return (
    <div className="grid gap-3" data-bom-editor>
      {lines.length > 0 && (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
          <p className={`px-3 pt-2.5 pb-1 text-caption ${muted}`}>{lines.length} line{lines.length === 1 ? "" : "s"}, as the sheet prints them. Press one to change it.</p>
          <ul className="divide-y divide-[var(--color-border)]">
            {lines.map((r, i) => {
              const isOpen = openId === r.id;
              const sub = [r.size.trim(), r.qty.trim() ? `Qty ${r.qty.trim()}` : "", r.spec.trim(), wos.length > 1 ? `WO ${r.workOrder}` : ""].filter(Boolean).join(" · ");
              return (
                <li key={r.id} className={isOpen ? "bg-[var(--color-surface-2)]" : ""}>
                  <button type="button" onClick={() => { setOpenId(isOpen ? null : r.id); setSaid(null); }} aria-expanded={isOpen}
                    className="ui-press w-full flex items-start gap-2.5 px-3 py-2 min-h-11 text-left hover:bg-[var(--color-surface-2)]">
                    <span className={`w-6 shrink-0 pt-0.5 text-caption tabular-nums ${muted}`}>{r.lineNo ?? i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-medium text-[var(--color-text)] break-words">{r.item}</span>
                      {sub && <span className={`block text-caption ${muted} break-words`}>{sub}</span>}
                      {/* On a phone the status goes under the item: the item gets the width. */}
                      <span className="block sm:hidden mt-1"><span className={`ui-pill ${statusTone(r.status)}`}>{STATUS_WORD[r.status]}</span></span>
                    </span>
                    <span className="max-sm:hidden shrink-0"><span className={`ui-pill ${statusTone(r.status)}`}>{STATUS_WORD[r.status]}</span></span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-[var(--color-border)]">
                      <LinePanel key={r.id} row={r} orgId={orgId} projectId={projectId} actor={me} phases={phases} workOrders={woList} owners={owners} known={known} phaseOf={phaseOf}
                        noCrewColumn={false} quiet
                        onClose={() => setOpenId(null)}
                        onSaved={(s) => { done(s); setOpenId(null); setSaid(`Saved ${s.item || r.item}.`); onChanged(); }}
                        onRemoved={() => { setOpenId(null); setSaid(`Removed ${r.item} from the register.`); onChanged(); }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {said && <p role="status" className="text-body text-[var(--state-released-text)]">{said}</p>}
      {held.map((h) => <p key={h} role="status" className="text-body text-[var(--state-held-text)]">{h}</p>)}
      <div>
        <p className={`${groupHead} mb-1`}>New item for this package&apos;s list</p>
        <InlineAddRow wrap ownRow fields={fields} what="item" draftKey={`bom-add:${projectId}:${wos[0] ?? ""}`} onAdd={onAdd}
          addLabel={(v) => `Add to WO ${v.workOrder || wos[0] || ""}`.trim()} />
        <p className={`mt-1 text-caption ${muted}`}>It goes on the Materials tab too: one list, kept in both places.</p>
      </div>
    </div>
  );
}

/** A filled bill of materials (the fillable PDF typed into) read into the
 *  register: its lines for the work order on it are added, or matched to the
 *  ones already there (a changed quantity or line number is updated). A scan
 *  of a hand-filled sheet has nothing typed in it to read. */
function BomImport({ rows, workOrders, onApply }: {
  rows: Material[]; workOrders: string[];
  onApply: (wo: string, plan: ReturnType<typeof planImport>) => Promise<void>;
}) {
  const [read, setRead] = useState<{ name: string; rows: ReadRow[] } | null>(null);
  const [wo, setWo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const open = async (file: File | undefined) => {
    if (!file) return;
    setMsg(null);
    const { readBom } = await import("@/lib/bomForm");
    const got = await readBom(new Uint8Array(await file.arrayBuffer())).catch(() => null);
    if (!got || !got.rows.length) { setMsg({ bad: true, text: `Nothing could be read off ${file.name}. It needs to be the fillable bill of materials typed into; a scan of a hand-filled one has nothing typed in it.` }); return; }
    // The work order on the sheet, as the project names it when it can be matched.
    const nums = woNumbers(got.header.wo);
    setWo(workOrders.find((w) => woNumbers(w).some((n) => nums.includes(n))) ?? got.header.wo ?? "");
    setRead({ name: file.name, rows: got.rows });
  };
  const plan = read ? planImport(read.rows, bomLinesFor(rows, [wo])) : null;
  const go = async () => {
    if (!plan || !wo.trim()) return;
    setBusy(true);
    try {
      await onApply(wo.trim(), plan);
      setMsg({ bad: false, text: `${read?.name}: ${plan.add.length} line${plan.add.length === 1 ? "" : "s"} added, ${plan.change.length} updated, ${plan.same} already there.` });
      setRead(null);
    } catch (e) { setMsg({ bad: true, text: sayError(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 grid gap-2">
      {!read && (
        <DropZone variant="compact" accept="application/pdf,.pdf" what="a filled bill of materials" chooseLabel="Read a filled BOM"
          onFiles={(fs) => void open(fs[0])} onReject={(m) => setMsg({ bad: true, text: m[0] })} />
      )}
      {read && plan && (
        <div className="rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-2">
          <p className="text-body text-[var(--color-text)]"><b className="font-semibold">{read.name}</b>: {read.rows.length} line{read.rows.length === 1 ? "" : "s"} on it.</p>
          <label className="block max-w-sm"><span className="block text-body font-medium mb-1">Work order they&apos;re for</span>
            <input list="bom-import-wo" value={wo} onChange={(e) => setWo(e.target.value)} className={controlClass} />
            <datalist id="bom-import-wo">{workOrders.map((w) => <option key={w} value={w} />)}</datalist>
          </label>
          <p className="text-body text-[var(--color-text-muted)]">{plan.add.length} to add{plan.change.length ? `, ${plan.change.length} to update (quantity or line No.)` : ""}{plan.same ? `, ${plan.same} already on the register as they are` : ""}. What&apos;s on the register and not on the sheet stays.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !wo.trim() || (!plan.add.length && !plan.change.length)} onClick={() => void go()} className={pri}>{busy ? "Adding…" : `Add ${plan.add.length}${plan.change.length ? `, update ${plan.change.length}` : ""}`}</button>
            <button type="button" disabled={busy} onClick={() => setRead(null)} className={btn}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <p role={msg.bad ? "alert" : "status"} className={`text-body ${msg.bad ? "font-medium text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"}`}>{msg.text}</p>}
    </div>
  );
}

/** The bill of materials on the work packages, from the register's side:
 *  whether the package kit has the BOM sheet, and the kit one click away
 *  (open at its Bill of materials section). */
function BomOnPackages({ orgId, projectId, projectName, actorEmail }: { orgId: string; projectId: string; projectName?: string; actorEmail?: string }) {
  const [kit, setKit] = useState<PackageKit | null>(null);
  const [pkgs, setPkgs] = useState<ProjectPackages | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.all([loadKit(orgId), loadPackages(orgId, projectId).catch(() => null)]).then(([k, p]) => { if (live) { setKit(k); setPkgs(p); } }, () => undefined);
    return () => { live = false; };
  }, [orgId, projectId]);
  if (!kit) return null;
  const bom = kit.forms.find((f) => f.bom);
  const all = Object.values(pkgs?.packages ?? {}).filter((p) => p.status !== "filed");
  const without = bom ? all.filter((p) => !p.items.some((i) => i.formId === bom.id)).length : 0;
  return (
    <div className="mt-2 rounded-lg border border-[var(--color-border)] px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1 basis-56 text-body text-[var(--color-text)]">
        <b className="font-semibold">Bill of materials on the work packages:</b>{" "}
        {!bom ? "not set up. Add your BOM sheet to the package kit and every package prints these lines for its work orders."
          : without ? `${bom.title} is in the kit; ${without} package${without === 1 ? "" : "s"} on this project ${without === 1 ? "doesn't" : "don't"} have it yet.`
          : `${bom.title}, filled from this register on every package when it's printed.`}
      </p>
      <button type="button" onClick={() => setOpen(true)} className={btn}>{!bom ? "Add your BOM sheet" : "Package kit"}</button>
      {open && (
        <PackageKitDialog orgId={orgId} kit={kit} actorEmail={actorEmail} projectName={projectName} focus="bom"
          onClose={() => setOpen(false)} onSaved={setKit}
          missingFrom={(id) => Object.values(pkgs?.packages ?? {}).filter((p) => p.status !== "filed" && !p.items.some((i) => i.formId === id)).length}
          onAddToAll={async (f) => {
            let n = 0;
            const next = await updatePackages(orgId, projectId, (cur) => {
              n = 0;
              return { ...cur, packages: Object.fromEntries(Object.entries(cur.packages).map(([key, p]) => {
                if (p.status === "filed" || p.items.some((i) => i.formId === f.id)) return [key, p];
                n++;
                return [key, { ...p, items: [...p.items, kitItem(f)] }];
              })) };
            });
            setPkgs(next);
            sayPackagesChanged(projectId);
            return n;
          }} />
      )}
    </div>
  );
}
