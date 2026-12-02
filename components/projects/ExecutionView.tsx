"use client";

// ExecutionView — execution-focused schedule board for turnaround /
// outage / capital-project managers and field supervisors.
//
// This is a ground-up rewrite. The previous day/week list buried the
// schedule's shape: you couldn't see sequence, overlap, or duration,
// tasks rendered out of order, and the hierarchy filter double-counted
// rows. The model here is a proper interactive timeline:
//
//   LEFT  — the WBS exactly as imported, as a collapsible outline in
//           true execution order. Each row shows status, rolled-up
//           progress, and its date range. Frozen while you scroll the
//           timeline horizontally.
//
//   RIGHT — a horizontal time axis with one bar per row. Bars sit on
//           their real planned span, colored by status, filled by
//           progress. A live TODAY line. Drag a leaf bar to
//           reschedule; the change writes start + finish and rolls up.
//
// Marking work off is a single click on the status pill (Plan → Doing
// → Done). Parent progress derives from leaf descendants, so checking
// a sub-task updates every ancestor. Reality-on-the-ground edits —
// drag to move, "Set duration" to stretch, "Group" to build missing
// WBS — all write through to the same audited mutations.

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { isPhoneNow } from "@/hooks/useIsMobile";
import { SubTabs } from "@/components/projects/SubTabs";
import {
  ChevronDown, ChevronRight as ChevronRightIcon, ChevronLeft,
  CalendarDays, Loader2,
  FolderPlus, CalendarRange, X as XIcon, CheckSquare, Square,
  ZoomIn, ZoomOut, ListTree, Crosshair, Info, Zap, Check, Eye, ListOrdered, Link2, Replace,
  Trash2,
  HelpCircle, PanelLeftClose, PanelLeftOpen, CircleAlert
} from "lucide-react";
import type { Milestone, MilestoneStatus } from "@/types/schema";
import type { CancelledJob } from "@/lib/cancelledJobs";
import { computeScheduleMetrics, groupTasksUnderParent, setTaskDuration, addMilestoneNote, stateOf, deleteMilestones, restoreDeletedMilestones, applyBulkFieldChange, creditProgressTo, createMilestone, updateMilestone, deleteMilestone, deleteMilestoneNote, setActualTimes, type MilestoneState } from "@/lib/milestones";
import { planDiscovery, discoveryAttr, impactLine, addedNote, ADDED, type DiscoveryDraft, type DiscoveryRecord } from "@/lib/discovery";
import DiscoveryForm from "@/components/projects/DiscoveryForm";
import MarkSheet from "@/components/projects/MarkSheet";
import PlanNextShift from "@/components/projects/PlanNextShift";
import WorkOrdersView from "@/components/projects/WorkOrdersView";
import { useWoClasses, WoClassSelects } from "@/components/projects/WoClassFilter";
import { timesAfterStatus, timesAfterProgress, type ActualTimes } from "@/lib/optimisticTimes";
import DiscoveryTag from "@/components/projects/DiscoveryTag";
import { planNote, type ShiftPlanChange } from "@/lib/shiftPlan";
import { computeTreeMove, computeEdgeResize, computeSummaryResize, sequenceSiblings, withAncestors, type ReflowNode, type DateChange } from "@/lib/scheduleReflow";
import { resolveCriticalPath, pathMarks, CRITICAL_MODES, type CriticalMode, type CriticalOverride } from "@/lib/criticalPath";
import { useCriticalMode, saveCriticalMode } from "@/lib/criticalModeStore";
import { resolveVisibleDepIndex } from "@/lib/scheduleDeps";
import { buildProgressIndex, leafPercent } from "@/lib/scheduleProgress";
import { computeExecutionReport } from "@/lib/executionReport";
import { assignGroupColors, type GroupColor } from "@/lib/scheduleColors";
import ScheduleProgress from "@/components/projects/ScheduleProgress";
import { usePhaseStandings } from "@/components/projects/PhaseLines";
import { usePhases } from "@/components/projects/PhaseContext";
import { lateWords, standingOf, type Standing } from "@/lib/phaseStanding";
import TaskDetailPanel from "@/components/projects/TaskDetailPanel";
import { takePendingStep, STEP_OPEN_EVENT } from "@/lib/stepOpen";
import ScheduleCalendarTileView from "@/components/projects/ScheduleCalendarTileView";
import ShiftReportView from "@/components/projects/ShiftReportView";
import { useScheduleTz } from "@/components/projects/ScheduleTzContext";
import { addDays as addDaysTz, dayDiff as dayDiffTz, dayKey, dayOfWeek, fmtInTz, hasTimeOfDay, startOfDay as startOfDayTz, wallClock } from "@/lib/scheduleTz";
import { needsFutureConfirm } from "@/lib/scheduleRules";
import { startMsOf as plannedStartMsOf } from "@/lib/calendarPlacement";
import { effectiveSpans, byStart, spanLabel, barGeometry, xAt, hourStep, startOf as timedStart, finishOf as timedFinish } from "@/lib/scheduleTime";
import { expectedByParent, expectedFraction, isOverdue, shiftAt, workHours, workShiftOf, type ShiftCredit, type ShiftTimes, type ShiftWindow, type WorkShift } from "@/lib/shiftReport";
import type { StepUpdate } from "@/components/projects/CalendarQuickView";
import { CrewChoices } from "@/components/projects/StepCard";
import { useShiftTimes } from "@/lib/shiftTimesStore";
import { linkOf } from "@/lib/scheduleLinks";
import ShiftMark from "@/components/projects/ShiftMark";
import BulkEditModal from "@/components/projects/BulkEditModal";
import { appConfirm } from "@/components/providers/DialogProvider";
import StatusControl from "@/components/projects/StatusControl";
import ProgressControl, { ShiftClockContext } from "@/components/projects/ProgressControl";
import ExecutionGuide from "@/components/projects/ExecutionGuide";
import MoreMenu from "@/components/ui/MoreMenu";
import ReportsView from "@/components/projects/ReportsView";
import { RemoveStepDialog, REMOVE_STEP_EVENT } from "@/components/projects/RemoveStep";
import type { ReportLink } from "@/lib/reportLinks";
import { useProjectWord } from "@/components/projects/ProjectTypeContext";
import { JobStartContext, jobStartOf } from "@/components/projects/JobStartContext";
import MovePreviewSheet from "@/components/projects/MovePreviewSheet";
import UndoToastHost from "@/components/projects/UndoToastHost";
import { useUndoableActions } from "@/components/projects/useUndoableActions";
import ScheduleFilterBar from "@/components/projects/ScheduleFilterBar";
import { Card } from "@/components/ui/PageHero";
import { Select } from "@/components/ui/Field";
import { filterMilestones, isFilterActive, EMPTY_FILTER, type ScheduleFilter } from "@/lib/scheduleFilter";
import { sayError, rawMessage } from "@/components/projects/sayError";

/** Which part of the project this board is showing (the project's tabs):
 *  Today, the shift's screen; Work, the timeline, calendar and work
 *  orders; Reports, every report. */
export type BoardMode = "today" | "work" | "reports";

interface Props {
  /** Default: Work. */
  mode?: BoardMode;
  /** Go to another tab (a report opened from the Shift tab or Work orders). */
  onMode?: (m: BoardMode) => void;
  milestones: Milestone[];
  /** Jobs taken off this schedule — listed on the close-out report. */
  cancelled?: CancelledJob[];
  canEdit: boolean;
  orgId: string;
  projectId: string;
  /** Printed on the shift report header. */
  projectName?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  userRole?: string;
  onRefresh: () => void;
  /** Persist a batch of reflowed date changes (one drag can shift a
   *  subtree + bleed its ancestors). */
  onMoveMany?: (changes: DateChange[]) => Promise<boolean>;
  /** `percent` rides with "in progress" so starting a held task is one write. */
  /** `at` (ISO): a change filed under an earlier shift — its start or
   *  finish is stamped then. */
  onSetStatus?: (id: string, status: MilestoneStatus, reason?: string, percent?: number, at?: string, ahead?: boolean) => Promise<boolean>;
  /** Persist a leaf task's physical % complete (derives status server-side). */
  onSetProgress?: (id: string, percent: number, at?: string, ahead?: boolean) => Promise<boolean>;
  /** Undo: put tasks back exactly as they were — status, %, hold reason,
   *  actual times — in one write each. */
  onRestore?: (states: MilestoneState[]) => Promise<boolean>;
  /** Quiet tools for the board's first card (Update by note). */
  tools?: React.ReactNode;
  /** Rows on top of the first card: setup still to finish, undo. */
  notice?: React.ReactNode;
  /** Work: the jobs taken off this schedule, as a row on the card. */
  cancelledBar?: React.ReactNode;
  /** The page's one orange action is in the band above: the views' own
   *  main buttons are quiet. */
  quietMain?: boolean;
}

// A quiet button on a white card.
const QUIET = "inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors";

// Day-width bounds (px). Auto-fit fills the available width; we never
// shrink a day below MIN_PX_PER_DAY (so labels stay legible — scroll
// horizontally instead) nor grow past MAX_PX_PER_DAY.
const MIN_PX_PER_DAY = 30;
const MAX_PX_PER_DAY = 1440; // 60 px an hour — a turnaround is planned in hours
const ZOOM_STEP = 1.35;
// Height of each timeline row, px. On a touch screen a row is 44 px to tap
// plus its 1 px rule (design rule T1); read once, when the page loads.
const ROW_H = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 45 : 40;
const AXIS_H = 58;    // height of the date axis header (days / shifts / hours), px
// Wide enough for a turnaround step's full name (they run 40 to 50
// characters); drag the edge for more or less.
const LEFT_W = 440;   // width of the frozen outline column, px
const MIN_LEFT_W = 220, MAX_LEFT_W = 720;
const PAD_DAYS = 2;   // padding on each side of the schedule span
// The top level's key for "finished work shown" (it has no parent id).
const ROOT_KEY = "root";

interface TreeNode { ms: Milestone; children: TreeNode[]; depth: number }
interface FlatRow {
  ms: Milestone; depth: number; hasChildren: boolean;
  done: number; total: number;
  /** Effective % complete: a leaf's own, a summary's weighted roll-up. */
  pct: number;
  /** Effective status: a leaf's own, a summary's derived roll-up. */
  derivedStatus: MilestoneStatus;
  /** Steps at or under it that need action now: late, blocked, missed or on hold. */
  attention: number;
}
/** One line standing for the finished work folded under a group (or at
 *  the top level): "112 steps done · Show". */
interface FoldRow { fold: true; key: string; parentId: string | null; depth: number; items: number; steps: number; shown: boolean }
type ViewRow = FlatRow | FoldRow;
const isFold = (r: ViewRow): r is FoldRow => "fold" in r;

export default function ExecutionView({
  milestones, cancelled, canEdit, orgId, projectId, projectName, userId, userName, userEmail, userRole,
  onRefresh, onMoveMany, onSetStatus, onSetProgress, onRestore, mode = "work", onMode, tools, notice, cancelledBar, quietMain = false,
}: Props) {
  const tz = useScheduleTz();
  const projectWord = useProjectWord();
  // What the board covers, said on its first line: the phase picked, all of them, or the whole job.
  const ph = usePhases();
  const scopeName = ph.phase ? ph.phases.find((p) => p.id === ph.phase)?.name ?? "This phase" : ph.phases.length > 1 ? "All phases" : "Whole job";
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [optimistic, setOptimistic] = useState<Map<string, MilestoneStatus>>(new Map());
  // Optimistic % overlay so dragging a progress slider feels instant (paired
  // with an optimistic status above so the bar + dot move together).
  const [optimisticPct, setOptimisticPct] = useState<Map<string, number>>(new Map());
  // And the actual start / finish the save will set (lib/optimisticTimes):
  // a step started or finished at a time put in shows there at once — not
  // at its plan (or today) until the database answers. Kept until the
  // database has them, or has the status they came with.
  const [optimisticAt, setOptimisticAt] = useState<Map<string, { times: ActualTimes; status?: MilestoneStatus }>>(new Map());
  const expectTimes = (id: string, times: ActualTimes, status?: MilestoneStatus) => {
    if (Object.keys(times).length) setOptimisticAt((m) => new Map(m).set(id, { times: { ...m.get(id)?.times, ...times }, status }));
  };
  const forgetTimes = (ids: string[]) => setOptimisticAt((m) => { if (!ids.some((id) => m.has(id))) return m; const n = new Map(m); for (const id of ids) n.delete(id); return n; });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Bulk change: replace a name everywhere, or set a value on the selection.
  const [bulkMode, setBulkMode] = useState<"replace" | "set" | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [durationFor, setDurationFor] = useState<Milestone | null>(null);
  // zoomFactor: null = auto-fit to the available width. A number is a
  // manual multiplier on the fitted width (1 = fit, >1 = zoomed in).
  const [zoomFactor, setZoomFactor] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: string; deltaDays: number } | null>(null);
  // Work: the timeline, calendar or work orders (the last one picked).
  // Today is the shift's screen; Reports, every report.
  // Which view: the one last picked on this device; a phone starts on the
  // work order list (a timeline needs a wide screen; it's one tap away).
  const [workLayout, setLayoutState] = useState<"timeline" | "calendar" | "wo">(() => {
    if (typeof window === "undefined") return "timeline";
    try {
      const v = window.localStorage.getItem("mfgos:work-layout");
      if (v === "timeline" || v === "calendar" || v === "wo") return v;
    } catch { /* private mode */ }
    return isPhoneNow() ? "wo" : "timeline";
  });
  const setLayout = (v: "timeline" | "calendar" | "wo") => {
    setLayoutState(v);
    try { window.localStorage.setItem("mfgos:work-layout", v); } catch { /* a convenience */ }
  };
  const layout: "timeline" | "calendar" | "wo" | "reports" | "shift" = mode === "today" ? "shift" : mode === "reports" ? "reports" : workLayout;
  // A report opened from the Shift tab or Work orders, set to its shift or work order.
  const [reportLink, setReportLink] = useState<ReportLink | null>(null);
  const openReport = useCallback((l: ReportLink) => { setReportLink({ ...l, n: Date.now() }); onMode?.("reports"); }, [onMode]);
  const [detailId, setDetailId] = useState<string | null>(null);
  // "Edit plan" on a step card: its panel opens on the edit form. The count
  // opens it afresh each time, even on the step already showing.
  const [planEdit, setPlanEdit] = useState<{ id: string; n: number } | null>(null);
  // Keyboard navigation: the currently keyboard-focused timeline row.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Critical-path-lite highlight toggle.
  const [showCritical, setShowCritical] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The timeline mounts later than this view when another tab opens first
  // (calendar, report), so it's measured whenever its box appears.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const bindScroll = useCallback((el: HTMLDivElement | null) => { scrollRef.current = el; setScrollEl(el); }, []);
  const didCenter = useRef(false);

  // Undo/feedback — the safety net so a new user can act fearlessly.
  const { toasts, announce, notify, dismiss, runUndo } = useUndoableActions();

  // Measure the timeline viewport so the day width can fill it edge to
  // edge instead of a hardcoded guess. Re-measures on resize.
  const [viewportW, setViewportW] = useState(0);
  // The frozen task column gives way on a phone so the chart stays usable.
  const compact = viewportW > 0 && viewportW < 640;
  // The task column's width: dragged wider or narrower, remembered here.
  const [userLeftW, setUserLeftW] = useState(LEFT_W);
  useEffect(() => {
    try {
      const v = Number(localStorage.getItem("timeline:leftW"));
      if (v >= MIN_LEFT_W && v <= MAX_LEFT_W) setUserLeftW(v);
    } catch { /* private mode */ }
  }, []);
  // On a phone the task column is a lean list (status, name, dates) taking
  // a bit over half the width; folded, it keeps only the status dots so the
  // bars have the room. On a desk the names get their width, up to half
  // the board so the bars keep the rest.
  const [namesFolded, setNamesFolded] = useState(false);
  const leftW = compact ? (namesFolded ? 44 : Math.round(Math.min(260, Math.max(180, viewportW * 0.56))))
    : viewportW > 0 ? Math.max(MIN_LEFT_W, Math.min(userLeftW, Math.round(viewportW * 0.5))) : userLeftW;
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = userLeftW;
    let w = w0;
    const move = (ev: PointerEvent) => { w = Math.max(MIN_LEFT_W, Math.min(MAX_LEFT_W, w0 + ev.clientX - x0)); setUserLeftW(w); };
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      try { localStorage.setItem("timeline:leftW", String(Math.round(w))); } catch { /* private mode */ }
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const [showCards, setShowCards] = useState(false);
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    const measure = () => setViewportW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollEl]);

  // Overlay optimistic status + percent onto the raw list.
  const items = useMemo(() => {
    if (optimistic.size === 0 && optimisticPct.size === 0 && optimisticAt.size === 0) return milestones;
    return milestones.map((m) => {
      if (!m.id) return m;
      const st = optimistic.get(m.id);
      const pc = optimisticPct.get(m.id);
      const at = optimisticAt.get(m.id)?.times;
      if (st === undefined && pc === undefined && !at) return m;
      return {
        ...m,
        ...(st !== undefined ? { status: st } : {}),
        ...(pc !== undefined ? { percentComplete: pc } : {}),
        ...(at ?? {}),
      };
    });
  }, [milestones, optimistic, optimisticPct, optimisticAt]);

  // Drop optimistic entries once the server agrees.
  useEffect(() => {
    if (optimistic.size === 0 && optimisticPct.size === 0) return;
    setOptimistic((prev) => {
      if (prev.size === 0) return prev;
      const next = new Map(prev);
      for (const m of milestones) if (m.id && next.get(m.id) === m.status) next.delete(m.id);
      return next;
    });
    setOptimisticPct((prev) => {
      if (prev.size === 0) return prev;
      const next = new Map(prev);
      for (const m of milestones) {
        if (!m.id || !next.has(m.id)) continue;
        const serverPct = m.percentComplete != null ? Math.round(m.percentComplete) : (m.status === "completed" ? 100 : 0);
        if (serverPct === next.get(m.id)) next.delete(m.id);
      }
      return next;
    });
    setOptimisticAt((prev) => {
      if (prev.size === 0) return prev;
      const next = new Map(prev);
      const same = (a: unknown, b: unknown) => { const x = a == null ? NaN : Date.parse(String(a)), y = b == null ? NaN : Date.parse(String(b)); return Number.isNaN(x) ? Number.isNaN(y) : Math.abs(x - y) < 1000; };
      for (const m of milestones) {
        const e = m.id ? next.get(m.id) : undefined;
        if (!e) continue;
        const agree = Object.entries(e.times).every(([k, v]) => same((m as unknown as Record<string, unknown>)[k], v));
        if (agree || (e.status && m.status === e.status)) next.delete(m.id!);
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [milestones]);

  const byId = useMemo(() => {
    const m = new Map<string, Milestone>();
    for (const x of items) if (x.id) m.set(x.id, x);
    return m;
  }, [items]);
  // A change saved straight to the database elsewhere (a discovery's
  // record corrected on a step card): read the schedule again.
  useEffect(() => {
    const on = (e: Event) => {
      // A step taken back or started over: whatever was put on screen for
      // it at a save goes, so the database's version shows.
      const ids = (e as CustomEvent<{ ids?: string[] }>).detail?.ids ?? [];
      if (ids.length) {
        const drop = <T,>(m: Map<string, T>) => { if (!ids.some((id) => m.has(id))) return m; const n = new Map(m); for (const id of ids) n.delete(id); return n; };
        setOptimistic(drop); setOptimisticPct(drop); setOptimisticAt(drop);
      }
      onRefresh();
    };
    window.addEventListener("schedule:changed", on);
    return () => window.removeEventListener("schedule:changed", on);
  }, [onRefresh]);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setDetailId(id);
      setPlanEdit((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    };
    window.addEventListener("step:edit-plan", on);
    return () => window.removeEventListener("step:edit-plan", on);
  }, []);
  // Open a step's panel from elsewhere on the page (the "Needed from you"
  // box a late step's link opens with: components/projects/ProjectAsk).
  // The request waits (lib/stepOpen) until this schedule is up and has it.
  useEffect(() => {
    const take = () => {
      const p = takePendingStep((id) => byId.has(id));
      if (!p) return;
      setDetailId(p.id);
      if (p.edit) setPlanEdit((x) => ({ id: p.id, n: (x?.n ?? 0) + 1 }));
    };
    take();
    window.addEventListener(STEP_OPEN_EVENT, take);
    return () => window.removeEventListener(STEP_OPEN_EVENT, take);
  }, [byId]);
  // Remove a step from any view (the step card's Remove): delete it with
  // Undo, or cancel it on the record (components/projects/RemoveStep).
  const [removeId, setRemoveId] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<{ id?: string }>).detail?.id; if (id) setRemoveId(id); };
    window.addEventListener(REMOVE_STEP_EVENT, on);
    return () => window.removeEventListener(REMOVE_STEP_EVENT, on);
  }, []);
    // The latest of each step, for a save made in two parts (started, then
  // finished): the second part sees what the first did.
  const latest = useRef(byId);
  useEffect(() => { latest.current = byId; }, [byId]);

  const childrenOf = useMemo(() => {
    const m = new Map<string, Milestone[]>();
    for (const x of items) {
      const pid = x.parentId && byId.has(x.parentId) ? x.parentId : null;
      if (!pid) continue;
      const arr = m.get(pid) ?? [];
      arr.push(x);
      m.set(pid, arr);
    }
    return m;
  }, [items, byId]);

  // Siblings in the order the work happens: a parent by the earliest step
  // under it (its stored date can disagree), then WBS, then name.
  const effSpan = useMemo(() => effectiveSpans(items), [items]);
  const effStart = useMemo(() => new Map([...effSpan].map(([k, v]) => [k, v.start])), [effSpan]);
  const cmp = useMemo(() => byStart(effStart, wbsCompare), [effStart]);
  const spanOf = useCallback((m: Milestone) => (m.id ? effSpan.get(m.id) : undefined) ?? { start: startMs(m), finish: finishMs(m) }, [effSpan]);

  // The project's shift-change times (set on the shift report, the same on
  // every device) — the timeline marks day and night shifts with them.
  const shiftTimes = useShiftTimes(projectId);
  // The progress form asks which shift a change counts for (this one or a
  // fix to an earlier one) — on the project's clock.
  const shiftClock = useMemo(() => (canEdit ? { tz, times: shiftTimes } : null), [canEdit, tz, shiftTimes]);
  // When the job starts: no work is entered as happening before it.
  const jobStart = useMemo(() => jobStartOf(milestones), [milestones]);

  // The critical path as the project has it: its source (calculated from
  // the links, the file's flags, the app's estimate, or none) with every
  // hand mark on top — lib/criticalPath, the one answer every view reads.
  // Recalculated as work moves, and every few minutes as time passes.
  const criticalMode = useCriticalMode(projectId);
  const [cpClock, setCpClock] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setCpClock(Date.now()), 5 * 60_000); return () => clearInterval(t); }, []);
  const critical = useMemo(() => resolveCriticalPath(items, criticalMode, { now: cpClock, tz }), [items, criticalMode, cpClock, tz]);
  // A task with any critical step under it reads as critical too.
  const criticalAny = useMemo(() => {
    const out = new Set<string>();
    for (const id of critical.ids) {
      for (let t = byId.get(id); t?.id && !out.has(t.id); t = t.parentId ? byId.get(t.parentId) : undefined) out.add(t.id);
    }
    return out;
  }, [critical, byId]);
  const criticalSourceLabel = CRITICAL_MODES.find((x) => x.value === critical.mode)?.label ?? "";
  // The same answer, as the calendar, its quick view and the day list mark it.
  const marks = useMemo(() => pathMarks(critical), [critical]);

  // One pass over the whole tree: each task's effective % + status. Leaves
  // report their own (status-reconciled) percent; summaries roll their leaf
  // descendants up, duration-weighted (see lib/scheduleProgress.ts).
  const progressIndex = useMemo(() => buildProgressIndex(items, tz), [items, tz]);
  // The Completion card's counts (Work's summary at the top).
  const metrics = useMemo(() => computeScheduleMetrics(items), [items]);

  // ── Search / filter ──────────────────────────────────────────
  const [filter, setFilter] = useState<ScheduleFilter>(EMPTY_FILTER);
  // Each work order's unit and equipment type (Setup › Units & equipment).
  const woClasses = useWoClasses(projectId, items);
  // Typing stays instant on a 600-task board: the rows follow a moment later.
  const appliedFilter = useDeferredValue(filter);
  const filterOn = isFilterActive(appliedFilter);
  const visibleIds = useMemo(
    () => filterMilestones(items, appliedFilter, {
      // Night = the ☾ work, overdue = the same rule as every count.
      shiftOf: (m) => workShiftOf(m, tz, shiftTimes),
      isOverdue: (m, now) => isOverdue(m, now, tz),
      isCritical: (m) => !!m.id && critical.ids.has(m.id),
      // Behind: half an hour of work or more short of the plan by now (the
      // work orders' Behind, step by step).
      isBehind: (m) => {
        if (m.status === "completed" || !m.id) return false;
        const pct = progressIndex.get(m.id)?.percent ?? leafPercent(m);
        const w = Math.max(0.1, m.durationHours != null && m.durationHours > 0 ? m.durationHours : workHours(m, tz));
        return ((expectedFraction(m, cpClock, tz, shiftTimes) * 100 - pct) / 100) * w >= 0.5;
      },
      classOf: woClasses.classOf,
    }),
    [items, appliedFilter, tz, shiftTimes, critical, progressIndex, cpClock, woClasses],
  );
  // The milestones each sub-view should render (full list when the
  // filter is off, so nothing changes for the common case).
  const visibleItems = useMemo(
    () => (filterOn ? items.filter((m) => m.id && visibleIds.has(m.id)) : items),
    [items, filterOn, visibleIds],
  );
  // Top-level groups for the filter bar chips.
  const topGroups = useMemo(() => {
    const seen = new Map<string, Milestone>();
    for (const m of items) {
      if (m.parentId && byId.has(m.parentId)) continue; // not top-level
      if (m.id) seen.set(m.id, m);
    }
    return Array.from(seen.values()).sort(cmp);
  }, [items, byId, cmp]);
  // Match count = leaf tasks that survive the filter.
  const matchStats = useMemo(() => {
    const isLeaf = (m: Milestone) => !m.id || (childrenOf.get(m.id) ?? []).length === 0;
    const leaves = items.filter(isLeaf);
    const shown = leaves.filter((m) => m.id && visibleIds.has(m.id)).length;
    return { shown, total: leaves.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, visibleIds]);

  // Mark a task critical or not — an overall task takes every step under it
  // along (their own marks are cleared). Undo puts every mark back.
  const markCritical = useCallback(async (ms: Milestone, v: CriticalOverride | null) => {
    if (!canEdit || !ms.id) return;
    const below: Milestone[] = [];
    const walk = (id: string) => { for (const c of childrenOf.get(id) ?? []) { below.push(c); if (c.id) walk(c.id); } };
    walk(ms.id);
    const touched = [ms, ...below.filter((t) => t.criticalOverride)];
    const changes = touched.map((t) => ({ id: t.id!, after: t.id === ms.id ? v : null }));
    try {
      await applyBulkFieldChange({ orgId, projectId, field: "criticalOverride", changes, summary: { mode: "set", to: v }, actorUserId: userId, actorUserEmail: userEmail });
      onRefresh();
      announce(`“${truncate(ms.name)}” → ${v === "yes" ? "critical" : v === "no" ? "not critical" : "critical: auto"}${below.length ? " (and everything under it)" : ""}`, async () => {
        await applyBulkFieldChange({ orgId, projectId, field: "criticalOverride", changes: touched.map((t) => ({ id: t.id!, after: t.criticalOverride ?? null })), summary: { mode: "set", to: "undo" }, actorUserId: userId, actorUserEmail: userEmail });
        onRefresh();
      }, "default");
    } catch (e) {
      notify(/critical_override/.test(rawMessage(e)) ? "Run migration 20261101_critical_path_control.sql first." : `Not saved: ${sayError(e)}`, "warning");
    }
  }, [canEdit, childrenOf, orgId, projectId, userId, userEmail, onRefresh, announce, notify]);
  const handMarked = useMemo(() => items.filter((t) => t.criticalOverride), [items]);
  const clearMarks = useCallback(async () => {
    if (!handMarked.length) return;
    const before = handMarked.map((t) => ({ id: t.id!, after: t.criticalOverride ?? null }));
    try {
      await applyBulkFieldChange({ orgId, projectId, field: "criticalOverride", changes: before.map((c) => ({ id: c.id, after: null })), summary: { mode: "set", to: null }, actorUserId: userId, actorUserEmail: userEmail });
      onRefresh();
      announce(`Cleared ${before.length} critical-path mark${before.length === 1 ? "" : "s"}`, async () => {
        await applyBulkFieldChange({ orgId, projectId, field: "criticalOverride", changes: before, summary: { mode: "set", to: "undo" }, actorUserId: userId, actorUserEmail: userEmail });
        onRefresh();
      }, "default");
    } catch (e) { notify(`Not saved: ${sayError(e)}`, "warning"); }
  }, [handMarked, orgId, projectId, userId, userEmail, onRefresh, announce, notify]);
  const setCriticalSource = useCallback(async (mode: CriticalMode) => {
    try { await saveCriticalMode(projectId, mode); } catch (e) { notify(sayError(e), "warning"); }
  }, [projectId, notify]);

  // Group color assignment — a phase + all its children share one hue.
  const colors = useMemo(() => assignGroupColors(items), [items]);

  // Shown when a non-member taps a disabled status dot.
  const notifyViewOnly = useCallback(() => {
    notify("You're not a member of this project. Ask the project owner to add you to update status or reschedule.", "warning");
  }, [notify]);

  // Build the forest. Roots = rows whose parent is missing/absent.
  // Siblings sort by execution time (start), then WBS, then name.
  // Search and filters narrow the timeline too (a match keeps its parents,
  // so it stays in context).
  const roots = useMemo(() => {
    const shown = (m: Milestone) => !filterOn || (!!m.id && visibleIds.has(m.id));
    const build = (ms: Milestone, depth: number): TreeNode => {
      const kids = (childrenOf.get(ms.id!) ?? []).filter(shown).sort(cmp);
      return { ms, depth, children: kids.map((k) => build(k, depth + 1)) };
    };
    const top = items.filter((x) => (!x.parentId || !byId.has(x.parentId)) && shown(x)).sort(cmp);
    return top.map((m) => build(m, 0));
  }, [items, childrenOf, byId, cmp, filterOn, visibleIds]);


  // Only the rows near the screen are drawn on a big schedule (600 tasks
  // drawn in full was ~30,000 page elements and a 2-second stall per key).
  const [view, setView] = useState({ top: 0, height: 900 });
  const onScrollWindow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop, height = el.clientHeight || 900;
    setView((v) => (Math.abs(v.top - top) < ROW_H * 5 && v.height === height ? v : { top, height }));
  }, []);

  // The clock, ticking each minute: the now-line moves and "today" rolls
  // over at midnight for a night crew with the board open.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 60_000); return () => clearInterval(t); }, []);
  const todayKey = dayKey(nowMs, tz);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- "today" changes when the plant day does, not every minute
  const today = useMemo(() => startOfDayUTC(new Date(nowMs), tz), [tz, todayKey]);
  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);

  // Steps that need action now (late, blocked, missed, on hold), counted on
  // each step and every task above it: those rows come first.
  const attention = useMemo(() => {
    const out = new Map<string, number>();
    for (const m of items) {
      if (!m.id || (childrenOf.get(m.id) ?? []).length > 0) continue;
      const pct = progressIndex.get(m.id)?.percent ?? leafPercent(m);
      const needs = m.status === "blocked" || m.status === "missed" || m.status === "on_hold" || isOverdue(m, nowMs, tz, pct, shiftTimes);
      if (!needs) continue;
      const seen = new Set<string>();
      for (let t: Milestone | undefined = m; t?.id && !seen.has(t.id); t = t.parentId ? byId.get(t.parentId) : undefined) {
        seen.add(t.id);
        out.set(t.id, (out.get(t.id) ?? 0) + 1);
      }
    }
    return out;
  }, [items, childrenOf, progressIndex, nowMs, tz, shiftTimes, byId]);

  // Which rows show. "Open work first" (the default): under each task the
  // open work shows, what needs action at the top; its finished work folds
  // into one line ("112 steps done · Show"), and a finished task is one
  // line until it's opened. "Every row": the whole outline, as planned.
  const [rowView, setRowView] = useState<"open" | "all">("open");
  // Finished tasks opened, and the groups whose finished work is shown (open view).
  const [openDone, setOpenDone] = useState<Set<string>>(new Set());
  const [showDoneIn, setShowDoneIn] = useState<Set<string>>(new Set());
  const folding = rowView === "open" && !filterOn;
  const finishedRow = (r: FlatRow) => r.hasChildren && r.total > 0 && r.done >= r.total;
  const shutOf = (r: FlatRow) => !!r.ms.id && (folding && finishedRow(r) ? !openDone.has(r.ms.id) : collapsed.has(r.ms.id));
  const flip = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const toggleRow = (r: FlatRow) => {
    if (!r.ms.id) return;
    const id = r.ms.id;
    if (folding && finishedRow(r)) setOpenDone((s) => flip(s, id));
    else setCollapsed((s) => flip(s, id));
  };
  const toggleShowDone = (parentId: string | null) => setShowDoneIn((s) => flip(s, parentId ?? ROOT_KEY));

  // Flatten to the rows actually visible given collapse state.
  const rows = useMemo(() => {
    const out: ViewRow[] = [];
    const flat = (n: TreeNode): FlatRow => {
      const info = n.ms.id ? progressIndex.get(n.ms.id) : undefined;
      return {
        ms: n.ms,
        depth: n.depth,
        hasChildren: n.children.length > 0,
        done: info?.leafDone ?? (n.ms.status === "completed" ? 1 : 0),
        total: info?.leafTotal ?? 1,
        pct: info?.percent ?? 0,
        derivedStatus: info?.status ?? n.ms.status,
        attention: n.ms.id ? attention.get(n.ms.id) ?? 0 : 0,
      };
    };
    const walk = (nodes: TreeNode[], parentId: string | null, depth: number) => {
      const flats = nodes.map((n) => ({ n, r: flat(n) }));
      let list = flats;
      let fold: FoldRow | null = null;
      if (folding) {
        const isDone = (r: FlatRow) => r.total > 0 && r.done >= r.total;
        // Needs action first, then the rest of the open work, each in the order it runs.
        const open = flats.filter((x) => !isDone(x.r)).sort((a, b) => Number(b.r.attention > 0) - Number(a.r.attention > 0));
        const done = flats.filter((x) => isDone(x.r));
        if (open.length && done.length) {
          const key = parentId ?? ROOT_KEY;
          const shown = showDoneIn.has(key);
          list = shown ? [...open, ...done] : open;
          fold = { fold: true, key: `fold:${key}`, parentId, depth, items: done.length, steps: done.reduce((s, x) => s + Math.max(1, x.r.total), 0), shown };
        }
      }
      for (const { n, r } of list) {
        out.push(r);
        // While searching, matches show even under a collapsed phase.
        if (r.hasChildren && n.ms.id && (filterOn || !shutOf(r))) walk(n.children, n.ms.id, depth + 1);
      }
      if (fold) out.push(fold);
    };
    walk(roots, null, 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shutOf reads collapsed / openDone, listed
  }, [roots, collapsed, openDone, showDoneIn, progressIndex, filterOn, folding, attention]);
  // The task rows (not the fold lines), for the keyboard.
  const taskRows = useMemo(() => rows.filter((r): r is FlatRow => !isFold(r)), [rows]);
  // Small schedules draw every row (printing, find-in-page); big ones a
  // window around the screen, with room above and below for fast scrolling.
  const win = useMemo(() => {
    if (rows.length <= 150) return { first: 0, last: rows.length };
    const first = Math.max(0, Math.floor((view.top - AXIS_H) / ROW_H) - 30);
    const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW_H) + 30);
    return { first, last };
  }, [rows.length, view]);

  // Date domain across the whole schedule, and on to today while work is
  // still open (a late step's bar sits left of the now-line, so it reads late).
  const domain = useMemo(() => {
    let min = Infinity, max = -Infinity;
    for (const m of items) {
      const s = startMs(m), f = finishMs(m);
      if (Number.isFinite(s)) min = Math.min(min, s);
      if (Number.isFinite(f)) max = Math.max(max, f);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    const t = today.getTime();
    if (items.some((m) => m.status !== "completed") && t > max) max = Math.min(t + 86_400_000 - 1, max + 365 * 86_400_000);
    const start = addDaysUTC(startOfDayUTC(new Date(min), tz), -PAD_DAYS, tz);
    const end = addDaysUTC(startOfDayUTC(new Date(max), tz), PAD_DAYS, tz);
    const totalDays = Math.max(1, dayDiff(start, end, tz) + 1);
    return { start, end, totalDays };
  }, [items, tz, today]);

  // The px/day that exactly fills the available timeline width with the
  // whole schedule (clamped so days never get unreadably narrow). This
  // is the "fit to screen" baseline.
  const fitPxPerDay = useMemo(() => {
    if (!domain) return MIN_PX_PER_DAY;
    const avail = Math.max(320, viewportW - leftW);
    return Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, avail / domain.totalDays));
  }, [domain, viewportW, leftW]);

  // Final day width: auto-fit by default, or the user's manual zoom
  // factor applied on top of the fitted baseline.
  const pxPerDay = useMemo(() => {
    const base = zoomFactor == null ? fitPxPerDay : fitPxPerDay * zoomFactor;
    return Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, base));
  }, [zoomFactor, fitPxPerDay]);

  const timelineW = domain ? domain.totalDays * pxPerDay : 0;
  // Each task's planned % by now over the whole schedule (not a filtered view).
  const planNowAll = useMemo(() => expectedByParent(items, nowMs, tz, shiftTimes), [items, nowMs, tz, shiftTimes]);
  // The red line is NOW, at its clock time — not the middle of today.
  const todayX = domain ? xAt(nowMs, domain.start.getTime(), pxPerDay, tz) : -1;
  // Where the chart scrolls to show today: a third of the way in, so the
  // late work just before it is in view too.
  const todayScroll = useCallback((el: HTMLDivElement) => Math.max(0, todayX - (el.clientWidth - leftW) / 3), [todayX, leftW]);

  // Open on today (once the board is measured, so the day width is final);
  // a job not started yet opens at its first day.
  useEffect(() => {
    if (didCenter.current || !scrollEl || !domain || viewportW <= 0) return;
    const el = scrollEl;
    const t = today.getTime();
    el.scrollLeft = t < domain.start.getTime() ? 0 : t > domain.end.getTime() ? el.scrollWidth : todayScroll(el);
    didCenter.current = true;
  }, [domain, today, todayScroll, scrollEl, viewportW]);

  // ── Mutations ────────────────────────────────────────────────
  // One cheap guard against the wrong-day mis-click: recording progress on
  // a step planned more than a day out asks first. The system never moves
  // the step — if the crew really pulled it forward, it lands as "started
  // early" on today and keeps its planned slot.
  // Before the schedule's first step starts, every click is a rehearsal
  // (nothing can be "early" yet), so the guard stays quiet until go-live.
  const scheduleStartMs = useMemo(() => {
    let min = Infinity;
    for (const m of items) { const s = plannedStartMsOf(m); if (Number.isFinite(s)) min = Math.min(min, s); }
    return min;
  }, [items]);
  const confirmFuture = useCallback(async (prev: Milestone | undefined, nextStatus: MilestoneStatus | null, nextPct: number | null) => {
    if (!prev) return true;
    const ps = plannedStartMsOf(prev);
    if (Date.now() < scheduleStartMs) return true;
    if (!needsFutureConfirm(ps, Date.now(), nextStatus, nextPct)) return true;
    const days = Math.max(1, dayDiffTz(Date.now(), ps, tz));
    const what = nextStatus === "completed" || nextPct === 100 ? "done" : nextStatus === "in_progress" || (nextPct != null && nextPct > 0) ? "started" : "changed";
    return appConfirm({
      title: `Record it ${what} ${days} day${days === 1 ? "" : "s"} early?`,
      message: `“${prev.name}” is planned for ${fmtInTz(ps, tz, { weekday: "short", month: "short", day: "numeric" })}. The plan keeps that day; the calendar shows it on the day it was done, marked ahead. If you clicked the wrong row, cancel.`,
      confirmLabel: `Record it ${what}`,
    });
  }, [tz, scheduleStartMs]);

  // Undo puts a task back exactly as it was: status, %, hold reason and
  // actual times — "40% → done → undo" is 40% again, a hold stays a hold.
  const restore = useCallback(async (states: MilestoneState[]) => {
    if (!onRestore || states.length === 0) return;
    setOptimistic((m) => { const n = new Map(m); for (const st of states) n.set(st.id, st.status); return n; });
    setOptimisticPct((m) => { const n = new Map(m); for (const st of states) n.set(st.id, Math.round(st.percentComplete)); return n; });
    const ok = await onRestore(states);
    if (!ok) {
      setOptimistic((m) => { const n = new Map(m); for (const st of states) n.delete(st.id); return n; });
      setOptimisticPct((m) => { const n = new Map(m); for (const st of states) n.delete(st.id); return n; });
    }
  }, [onRestore]);

  // A change filed under an earlier shift: the save is done; now its line
  // in the progress log moves to that shift. Said plainly when it can't.
  // Saved at the time it happened (a time you put in): its line in the
  // progress log moves to that time. Within a couple of minutes of now
  // there's nothing to move.
  const fileUnder = useCallback(async (id: string, w: ShiftCredit) => {
    if (Math.abs(w.at - Date.now()) < 120_000) return;
    const res = await creditProgressTo(id, w.at);
    if (res === "ok" || res === "late") return;
    notify(w.ahead && res === "range" ? `Saved. Its history line shows the time you put it in until the database update (20261111_progress_ahead.sql) is run.`
      : res === "missing" ? `Saved, but logged at the time you typed it in: putting it at ${w.label} needs the database update (20261107_progress_times.sql) run first.`
      : res === "changed" ? `Saved, but logged at the time you typed it in: the step has a later entry than ${w.label}. Fix that entry's time in the step's History first.`
        : `Saved, but logged at the time you typed it in: it couldn't be put at ${w.label}.`, "warning");
  }, [notify]);
  const setStatus = useCallback(async (id: string, next: MilestoneStatus, reason?: string, percent?: number, forShift?: ShiftCredit): Promise<boolean> => {
    if (!canEdit || !onSetStatus) return false;
    const prev = latest.current.get(id) ?? byId.get(id);   // snapshot for undo
    const before = prev?.id ? stateOf(prev) : null;
    const name = prev?.name ?? "Task";
    if (!(await confirmFuture(prev, next, percent ?? null))) return false;
    setOptimistic((m) => new Map(m).set(id, next));
    if (prev) expectTimes(id, timesAfterStatus(prev, next, forShift ? new Date(forShift.at).toISOString() : undefined, new Date().toISOString()), next);
    const nextPct = next === "completed" ? 100 : next === "planned" ? 0 : percent;
    if (nextPct != null) setOptimisticPct((m) => new Map(m).set(id, Math.round(nextPct)));
    setBusy((s) => new Set(s).add(id));
    try {
      const ok = await onSetStatus(id, next, reason, percent, forShift ? new Date(forShift.at).toISOString() : undefined, forShift?.ahead);
      if (!ok) {
        setOptimistic((m) => { const n = new Map(m); n.delete(id); return n; });
        setOptimisticPct((m) => { const n = new Map(m); n.delete(id); return n; });
        forgetTimes([id]);
        return false;
      }
      if (before && (before.status !== next || (percent != null && Math.round(before.percentComplete) !== Math.round(percent)))) {
        if (forShift) await fileUnder(id, forShift);
        announce(
          `“${truncate(name)}” → ${statusWord(next)}${next === "in_progress" && percent != null ? ` ${Math.round(percent)}%` : ""}${forShift ? ` · ${forShift.label}` : ""}`,
          // Undone on the same shift it was filed under.
          async () => { await restore([before]); if (forShift) await creditProgressTo(id, forShift.at + 1000); },
          next === "completed" ? "success" : "default",
        );
      }
      return true;
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  }, [canEdit, onSetStatus, byId, announce, confirmFuture, restore, fileUnder]);

  // Set a leaf task's physical % complete. Optimistically updates BOTH the
  // percent and the derived status (so the fill bar and the status dot move
  // together), then persists. Summary rows never call this — their % rolls up.
  const setProgress = useCallback(async (id: string, pct: number, forShift?: ShiftCredit): Promise<boolean> => {
    if (!canEdit || !onSetProgress) return false;
    const prev = latest.current.get(id) ?? byId.get(id);
    const before = prev?.id ? stateOf(prev) : null;
    const prevStatus = prev?.status;
    const prevPct = prev?.percentComplete != null ? Math.round(prev.percentComplete) : (prevStatus === "completed" ? 100 : 0);
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const isException = prevStatus === "blocked" || prevStatus === "on_hold" || prevStatus === "missed";
    const nextStatus: MilestoneStatus = clamped >= 100
      ? "completed"
      : clamped <= 0
        ? (isException ? prevStatus! : "planned")
        : (isException ? prevStatus! : "in_progress");
    if (clamped > prevPct && !(await confirmFuture(prev, null, clamped))) return false;
    setOptimisticPct((m) => new Map(m).set(id, clamped));
    setOptimistic((m) => new Map(m).set(id, nextStatus));
    if (prev) expectTimes(id, timesAfterProgress(prev, clamped, forShift ? new Date(forShift.at).toISOString() : undefined, new Date().toISOString()), nextStatus);
    setBusy((s) => new Set(s).add(id));
    try {
      const ok = await onSetProgress(id, clamped, forShift ? new Date(forShift.at).toISOString() : undefined, forShift?.ahead);
      if (!ok) {
        setOptimisticPct((m) => { const n = new Map(m); n.delete(id); return n; });
        setOptimistic((m) => { const n = new Map(m); n.delete(id); return n; });
        forgetTimes([id]);
        return false;
      }
      if (forShift && (prevPct !== clamped || prevStatus !== nextStatus)) await fileUnder(id, forShift);
      if (prevPct !== clamped && before) {
        announce(`“${truncate(prev?.name ?? "Task")}” → ${clamped}%${forShift ? ` · ${forShift.label}` : ""}`,
          async () => { await restore([before]); if (forShift) await creditProgressTo(id, forShift.at + 1000); },
          clamped >= 100 ? "success" : "default");
      }
      return true;
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  }, [canEdit, onSetProgress, byId, announce, confirmFuture, restore, fileUnder]);

  // Progress always comes with what got done (the line the next crew and
  // the shift report read): the % (or "started") saves first, then the
  // comment — nothing is written if the % was cancelled.
  const addNote = useCallback(async (id: string, body: string, happenedAt?: number, statusAt?: MilestoneStatus) => {
    const m = byId.get(id);
    await addMilestoneNote({ orgId, milestoneId: id, kind: "note", statusAt: statusAt ?? m?.status ?? null, body, createdBy: userId, createdByName: userName,
      // The time put in for it, always — it decides which shift's report it's on.
      ...(happenedAt != null ? { happenedAt: new Date(happenedAt).toISOString() } : {}) });
  }, [byId, orgId, userId, userName]);
  const progressWithNote = useCallback(async (id: string, pct: number, note: string, forShift?: ShiftCredit): Promise<boolean> => {
    const ok = await setProgress(id, pct, forShift);
    if (ok && note) await addNote(id, note, forShift?.at, pct >= 100 ? "completed" : undefined);
    return ok;
  }, [setProgress, addNote]);
  // The calendar quick view's one Save: the status or % (stamped and filed
  // at the time it happened), the comment that goes on the report, and why
  // it's behind.
  const updateStep = useCallback(async (id: string, u: StepUpdate): Promise<boolean> => {
    const m = latest.current.get(id) ?? byId.get(id);
    if (!m) return false;
    // Just a comment, as of the time given: on the step's history and that
    // shift's report; its status stays as it is.
    if (u.comment) {
      if (!u.note.trim()) return false;
      // Said at the status of what it's about (a comment on "Finished" is
      // said done, one on "Started" in progress).
      await addNote(id, u.note.trim(), u.at, u.status);
      return true;
    }
    const label = fmtInTz(u.at, tz, { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true });
    const w: ShiftCredit = { at: u.at, label, ...(u.ahead ? { ahead: true } : {}) };
    const cur = m.status;
    const curPct = m.percentComplete != null ? Math.round(m.percentComplete) : (cur === "completed" ? 100 : 0);
    let ok = true;
    if (u.status === "in_progress") {
      if (cur === "in_progress") { if (u.pct != null && u.pct !== curPct) ok = await setProgress(id, u.pct, w); }
      else ok = await setStatus(id, "in_progress", undefined, u.pct ?? (curPct > 0 && curPct < 100 ? curPct : 0), w);
    } else if (u.status === "completed") {
      if (cur !== "completed") ok = await setStatus(id, "completed", undefined, undefined, w);
    } else if (u.status === "on_hold" || u.status === "blocked") {
      // The reason is the comment.
      if (cur !== u.status || u.note !== (m.statusReason ?? "")) ok = await setStatus(id, u.status, u.note, undefined, w);
    } else if (cur !== u.status) ok = await setStatus(id, u.status, undefined, undefined, w);
    if (!ok) return false;
    // Another crew did the work (or back to the planned one).
    if (u.doneBy !== undefined) {
      try {
        await updateMilestone({ id, updatedBy: userId, updatedByName: userName, updatedByEmail: userEmail, updatedByRole: userRole, patch: { actualParty: u.doneBy } });
        onRefresh();
      } catch (e) { notify(`Saved, but not who did it: ${sayError(e)}`, "warning"); }
    }
    // What got done goes on the report (a hold's reason already did).
    if (u.status !== "on_hold" && u.status !== "blocked" && u.note.trim()) await addNote(id, u.note, u.at, u.status);
    if (u.why) {
      try { await addMilestoneNote({ orgId, milestoneId: id, kind: "behind", statusAt: u.status, body: u.why, createdBy: userId, createdByName: userName, happenedAt: new Date(u.at).toISOString() }); }
      catch (e) { notify(sayError(e), "warning"); }
    }
    return true;
  }, [byId, tz, setProgress, setStatus, addNote, orgId, userId, userName, userEmail, userRole, notify, onRefresh]);
  // When a step really started / finished, corrected (the calendar shows it
  // where it happened; the reports measure it from there).
  const fixTimes = useCallback(async (id: string, t: { start?: number | null; finish?: number | null }): Promise<boolean> => {
    if (!canEdit) return false;
    expectTimes(id, { ...(t.start !== undefined ? { actualStartAt: t.start != null ? new Date(t.start).toISOString() : null } : {}),
      ...(t.finish !== undefined ? { actualAt: t.finish != null ? new Date(t.finish).toISOString() : null } : {}) });
    try {
      await setActualTimes({ id, ...(t.start !== undefined ? { actualStartAt: t.start != null ? new Date(t.start).toISOString() : null } : {}),
        ...(t.finish !== undefined ? { actualAt: t.finish != null ? new Date(t.finish).toISOString() : null } : {}), actorUserId: userId, actorUserName: userName });
      onRefresh();
      return true;
    } catch (e) { forgetTimes([id]); notify(sayError(e), "warning"); return false; }
  }, [canEdit, userId, userName, onRefresh, notify]);
  // Discovery work: found work into the schedule (lib/discovery). Its steps
  // go under the task, linked after the step they follow; what they hold up
  // waits on them; linked work downstream is pushed (the same cascade as a
  // move); each step keeps the record and the impact. Undo takes it all out.
  const [discoveryFor, setDiscoveryFor] = useState<Milestone | null>(null);
  // Added from a calendar day: the form starts on that day.
  const [discoveryDay, setDiscoveryDay] = useState<string | null>(null);
  // A work order of its own (not under one on the schedule).
  const [discoveryNew, setDiscoveryNew] = useState(false);
  const openDiscovery = useCallback((t: Milestone, day?: string) => { setDiscoveryDay(day ?? null); setDiscoveryNew(false); setDiscoveryFor(t); }, []);
  const openNewWorkOrder = useCallback((day?: string) => { setDiscoveryDay(typeof day === "string" ? day : null); setDiscoveryFor(null); setDiscoveryNew(true); }, []);
  const crewNames = useMemo(() => [...new Set(items.map((m) => m.responsibleParty?.trim()).filter((x): x is string => !!x))].sort(), [items]);
  const saveDiscovery = useCallback(async (draft: DiscoveryDraft, at: number): Promise<boolean> => {
    if (!canEdit) return false;
    // The moment its preview was worked out: the record says what it said.
    const now = at;
    const plan = planDiscovery(items, draft, { now, tz, mode: criticalMode });
    if (!plan.steps.length) return false;
    // A new work order: made first (spanning its steps), its steps under it.
    let taskId = draft.taskId, newTaskId: string | null = null;
    const task = byId.get(draft.taskId);
    const taskName = draft.newTask?.name ?? task?.name ?? "the task";
    const after = draft.afterId ? byId.get(draft.afterId) : undefined;
    // Its steps work like their neighbours: the same crew hours and shift.
    const sib = after ?? items.find((m) => m.parentId === draft.taskId && !childrenOf.get(m.id ?? "")?.length);
    const groupId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${now}-${Math.random().toString(36).slice(2)}`;
    const made: string[] = [];
    const who = { updatedBy: userId, updatedByName: userName, updatedByEmail: userEmail, updatedByRole: userRole };
    const real = (id: string) => (id.startsWith("new:") ? made[Number(id.slice(4))] : id);
    const linksBefore = plan.links.map((l) => ({ id: l.id, dependsOn: byId.get(l.id)?.dependsOn ?? [] }));
    try {
      if (draft.newTask) {
        const t = await createMilestone({ orgId, projectId, name: draft.newTask.name, plannedStartAt: plan.steps[0].plannedStartAt, plannedAt: plan.steps[plan.steps.length - 1].plannedAt,
          parentId: draft.newTask.parentId, createdBy: userId, createdByName: userName, createdByEmail: userEmail, createdByRole: userRole });
        taskId = newTaskId = t.id!;
        if (draft.wo?.trim()) await updateMilestone({ id: newTaskId, ...who, patch: { workOrderRef: draft.wo.trim() } });
      }
      for (const [i, st] of plan.steps.entries()) {
        const created = await createMilestone({ orgId, projectId, name: st.name, plannedStartAt: st.plannedStartAt, plannedAt: st.plannedAt, durationHours: st.hours, parentId: taskId,
          createdBy: userId, createdByName: userName, createdByEmail: userEmail, createdByRole: userRole });
        made.push(created.id!);
        const rec: DiscoveryRecord = { id: groupId, kind: draft.kind ?? "discovery", what: draft.what, foundAt: draft.foundAt, foundBy: userName, approvedBy: draft.approvedBy, addedAt: now, addedBy: userName,
          seq: i + 1, of: plan.steps.length, afterId: draft.afterId ?? null, holdsIds: draft.holdsIds, impact: plan.impact };
        const sibAttrs = (sib?.attributes ?? {}) as Record<string, string | number | boolean | null>;
        await updateMilestone({ id: created.id!, ...who, patch: {
          dependsOn: st.dependsOn.map(real),
          responsibleParty: st.crew ?? sib?.responsibleParty ?? null,
          workOrderRef: draft.wo?.trim() || task?.workOrderRef?.trim() || sib?.workOrderRef?.trim() || null,
          ...(sib?.shift ? { shift: sib.shift } : {}),
          attributes: { ...(sibAttrs.work_hours != null ? { work_hours: sibAttrs.work_hours } : {}), ...(sibAttrs.work_calendar != null ? { work_calendar: sibAttrs.work_calendar } : {}), discovery: discoveryAttr(rec) },
        } });
      }
      for (const l of plan.links) await updateMilestone({ id: l.id, ...who, patch: { dependsOn: l.dependsOn.map(real) } });
      // The plan's dates never move for found or added work: what it would
      // push is the forecast (the critical path reads the links), and the
      // planned dates stay the yardstick for behind / ahead.
      // Said where the work is: a comment on the step it follows.
      if (after?.id) await addMilestoneNote({ orgId, milestoneId: after.id, kind: "note", statusAt: after.status, body: addedNote(draft.kind ?? "discovery", draft.what), createdBy: userId, createdByName: userName, happenedAt: new Date(draft.foundAt).toISOString() }).catch(() => undefined);
      onRefresh();
      announce(`${draft.newTask ? `New work order (${ADDED[draft.kind ?? "discovery"].lower})` : ADDED[draft.kind ?? "discovery"].word} ${draft.newTask ? "" : "on "}${truncate(taskName, 24)}: ${impactLine(plan.impact, (h) => `${h} h`, projectWord)}`, async () => {
        // Every part is tried; any that didn't go back is said (the toast's "Couldn't undo").
        let left = 0;
        for (const id of made) await deleteMilestone(id, userId).catch(() => { left++; });
        if (newTaskId) await deleteMilestone(newTaskId, userId).catch(() => { left++; });
        for (const l of linksBefore) await updateMilestone({ id: l.id, ...who, patch: { dependsOn: l.dependsOn } }).catch(() => { left++; });
        onRefresh();
        if (left) throw new Error(`${left} part${left === 1 ? "" : "s"} of it didn't come off. Check the work order`);
      }, plan.impact.critical ? "default" : "success");
      return true;
    } catch (e) {
      notify(`Not fully saved: ${sayError(e)}${newTaskId ? " (the work order was added)" : ""}${made.length ? ` (${made.length} step${made.length === 1 ? "" : "s"} were added)` : ""}`, "warning");
      onRefresh();
      return false;
    }
  }, [canEdit, items, tz, criticalMode, byId, childrenOf, orgId, projectId, userId, userName, userEmail, userRole, onRefresh, announce, notify, projectWord]);

  // Plan the next shift (PlanNextShift, lib/shiftPlan): a swap, pull-in or
  // push-out moves the planned dates — linked work after it too — so the
  // calendar, the report and the email follow. The reason goes on each step
  // moved as a reschedule entry (never in place of the work comment the
  // report reads). Undo puts the dates back and takes the entries off.
  const [planNext, setPlanNext] = useState<ShiftWindow | null>(null);
  const savePlan = useCallback(async (c: ShiftPlanChange, reason: string): Promise<boolean> => {
    if (!canEdit || !onMoveMany || !c.moves.length) return false;
    const before: DateChange[] = c.moves.map((x) => { const m = byId.get(x.id); return { id: x.id, plannedStartAt: (m?.plannedStartAt as string | undefined) ?? (m?.plannedAt as string), plannedAt: m?.plannedAt as string }; });
    if (!(await onMoveMany(c.moves))) return false;
    // The step pulled in: on the shift's hours, by the crew named.
    const inBefore = c.in && c.inPatch ? byId.get(c.in.id) : undefined;
    const who = { updatedBy: userId, updatedByName: userName, updatedByEmail: userEmail, updatedByRole: userRole };
    if (c.in && c.inPatch) {
      try { await updateMilestone({ id: c.in.id, ...who, patch: c.inPatch }); }
      catch (e) { notify(`Moved, but ${c.in.name}'s crew or hours couldn't be changed: ${sayError(e)}`, "warning"); }
    }
    const label = (t: number) => { const w = shiftAt(t, tz, shiftTimes); return `${fmtInTz(w.start, tz, { weekday: "short" })} ${w.kind} ${fmtInTz(t, tz, { hour: "numeric", minute: "2-digit", hour12: true })}`; };
    const made: string[] = [];
    let notesFailed = 0;
    for (const n of planNote(c, reason, label)) {
      try {
        const saved = await addMilestoneNote({ orgId, milestoneId: n.id, kind: "reschedule", statusAt: byId.get(n.id)?.status ?? null, body: n.body, createdBy: userId, createdByName: userName });
        if (saved.id) made.push(saved.id);
      } catch { notesFailed++; }
    }
    // The move is saved; say so when its reason didn't go on with it.
    if (notesFailed) notify(`Moved, but the reason couldn't be saved on ${notesFailed} step${notesFailed === 1 ? "" : "s"}. Add it as a comment.`, "warning");
    announce([c.in ? `“${truncate(c.in.name)}” in` : null, c.out ? `“${truncate(c.out.name)}” out` : null].filter(Boolean).join(", ") + ` · ${label(c.in?.to[0] ?? c.out!.to[0]).replace(/ \d\d:\d\d$/, "")}`,
      async () => {
        await onMoveMany(before);
        let left = 0;
        if (inBefore?.id && c.inPatch) await updateMilestone({ id: inBefore.id, ...who, patch: { ...(c.inPatch.shift ? { shift: inBefore.shift ?? null } : {}), ...(c.inPatch.responsibleParty ? { responsibleParty: inBefore.responsibleParty ?? null } : {}) } }).catch(() => { left++; });
        for (const id of made) await deleteMilestoneNote(id).catch(() => { left++; });
        onRefresh();
        // The dates went back; say so when the crew or a reason note didn't.
        if (left) throw new Error(`the dates went back, but ${left} crew change${left === 1 ? "" : "s"} or reason note${left === 1 ? "" : "s"} didn't`);
      },
      c.impact.critical ? "default" : "success");
    if (c.inPatch) onRefresh();
    return true;
  }, [canEdit, onMoveMany, byId, tz, shiftTimes, orgId, userId, userName, userEmail, userRole, announce, notify, onRefresh]);
  const startWithNote = useCallback(async (id: string, pct: number, note: string, forShift?: ShiftCredit): Promise<boolean> => {
    const ok = pct >= 100 ? await setStatus(id, "completed", undefined, undefined, forShift) : await setStatus(id, "in_progress", undefined, pct, forShift);
    // The comment carries the time it happened.
    if (ok && note) await addNote(id, note, forShift?.at, pct >= 100 ? "completed" : "in_progress");
    return ok;
  }, [setStatus, addNote]);

  // Delete the selection — with everything under a selected phase when the
  // person says so — and offer Undo, which brings back the tasks, their
  // comments and their place in the outline.
  const bulkDelete = useCallback(async () => {
    if (!canEdit || selectedIds.size === 0) return;
    const ids = [...selectedIds];
    const withKids = ids.some((id) => (childrenOf.get(id) ?? []).length > 0);
    const n = ids.length;
    const ok = await appConfirm({
      title: `Delete ${n} task${n === 1 ? "" : "s"}?`,
      message: withKids
        ? "Some of these have steps under them: those are deleted too, with their comments. Undo right after brings everything back."
        : "Their comments go with them. Undo right after brings them back.",
      tone: "danger", confirmLabel: `Delete ${n} task${n === 1 ? "" : "s"}`,
    });
    if (!ok) return;
    try {
      const removed = await deleteMilestones({ orgId, projectId, ids, withChildren: true, actorUserId: userId, actorUserEmail: userEmail });
      setSelectedIds(new Set());
      onRefresh();
      if (removed.notDeleted) notify(`${removed.notDeleted} task${removed.notDeleted === 1 ? " wasn't" : "s weren't"} deleted. You may not have permission for ${removed.notDeleted === 1 ? "it" : "them"}.`, "warning");
      announce(`Deleted ${removed.rows.length} task${removed.rows.length === 1 ? "" : "s"}`, async () => {
        try { await restoreDeletedMilestones(removed); } catch (e) { notify(`Undo failed: ${sayError(e)}`, "warning"); }
        onRefresh();
      });
    } catch (e) { notify(sayError(e), "warning"); onRefresh(); }
  }, [canEdit, selectedIds, childrenOf, orgId, projectId, userId, userEmail, onRefresh, announce, notify]);

  // One step deleted from its card, with Undo.
  const removeStep = useCallback(async (id: string) => {
    if (!canEdit) return;
    const name = byId.get(id)?.name ?? "Step";
    try {
      const removed = await deleteMilestones({ orgId, projectId, ids: [id], withChildren: true, actorUserId: userId, actorUserEmail: userEmail });
      if (detailId === id) setDetailId(null);
      onRefresh();
      if (removed.notDeleted || removed.rows.length === 0) { notify("It wasn't deleted. You may not have permission for it.", "warning"); return; }
      announce(`Deleted “${truncate(name)}”`, async () => {
        try { await restoreDeletedMilestones(removed); } catch (e) { notify(`Undo failed: ${sayError(e)}`, "warning"); }
        onRefresh();
      });
    } catch (e) { notify(sayError(e), "warning"); onRefresh(); }
  }, [canEdit, byId, orgId, projectId, userId, userEmail, detailId, onRefresh, announce, notify]);

  // Bulk status across the selection (with one undo that restores each
  // task's prior status).
  // Bulk status for an explicit id set (used by both the timeline
  // selection and the calendar selection), with one undo.
  // Marking several at once asks what marking one does — when it happened
  // and a comment (MarkSheet) — then saves each at that time, files it
  // under that shift, and puts the comment on each.
  const [pendingMark, setPendingMark] = useState<{ ids: string[]; next: MilestoneStatus } | null>(null);
  const bulkStatusIds = useCallback(async (ids: string[], next: MilestoneStatus) => {
    if (!canEdit || !onSetStatus || ids.length === 0) return;
    setPendingMark({ ids, next });
  }, [canEdit, onSetStatus]);
  const runBulkStatus = useCallback(async (ids: string[], next: MilestoneStatus, when: ShiftCredit, note: string): Promise<boolean> => {
    if (!canEdit || !onSetStatus || ids.length === 0) return false;
    const reason = next === "on_hold" || next === "blocked" ? note : undefined;
    const atIso = new Date(when.at).toISOString();
    const prev = new Map<string, MilestoneStatus>();
    const before = new Map<string, MilestoneState>();
    for (const id of ids) { const m = byId.get(id); if (m) { prev.set(id, m.status); before.set(id, stateOf(m)); } }
    setOptimistic((m) => { const n = new Map(m); for (const id of ids) n.set(id, next); return n; });
    for (const id of ids) { const m = byId.get(id); if (m) expectTimes(id, timesAfterStatus(m, next, atIso, new Date().toISOString()), next); }
    setBusy((s) => { const n = new Set(s); for (const id of ids) n.add(id); return n; });
    try {
      // Await each result individually so a partial failure can't masquerade
      // as success (the old Promise.all announced "Undo N" even if some writes
      // failed, and never rolled back the optimistic state for the failures).
      const results = await Promise.all(ids.map(async (id) => {
        try { return { id, ok: await onSetStatus(id, next, reason, undefined, atIso) }; }
        catch { return { id, ok: false }; }
      }));
      const succeeded = results.filter((r) => r.ok).map((r) => r.id);
      const failed = results.filter((r) => !r.ok).map((r) => r.id);

      if (failed.length > 0) {
        // Roll back the optimistic state for tasks that did NOT persist.
        setOptimistic((m) => {
          const n = new Map(m);
          for (const id of failed) { const st = prev.get(id); if (st) n.set(id, st); else n.delete(id); }
          return n;
        });
        forgetTimes(failed);
        notify(`${failed.length} of ${ids.length} task${ids.length === 1 ? "" : "s"} couldn't be updated.`, "warning");
      }

      if (succeeded.length > 0) {
        // At the time it happened, with its comment — like marking one.
        for (const id of succeeded) {
          if (prev.get(id) !== next) await fileUnder(id, when);
          await addNote(id, note, when.at, next);
        }
        // Only offer to undo what actually changed.
        announce(`${succeeded.length} task${succeeded.length === 1 ? "" : "s"} → ${statusWord(next)} · ${when.label}`,
          async () => { await restore(succeeded.map((id) => before.get(id)).filter((x): x is MilestoneState => !!x)); for (const id of succeeded) await creditProgressTo(id, when.at + 1000); },
          next === "completed" ? "success" : "default");
      }
      setSelectedIds(new Set());
      return succeeded.length > 0;
    } finally {
      setBusy((s) => { const n = new Set(s); for (const id of ids) n.delete(id); return n; });
    }
  }, [canEdit, onSetStatus, byId, announce, notify, restore, fileUnder, addNote]);

  // Bulk move for an explicit id set → open the confirmation sheet.
  const bulkMoveIds = useCallback((ids: string[], deltaDays: number) => {
    if (ids.length === 0 || deltaDays === 0) return;
    setPendingMove({ ids, deltaDays });
  }, []);

  // Timeline-selection convenience wrappers.
  const bulkStatus = useCallback((next: MilestoneStatus) => bulkStatusIds(Array.from(selectedIds), next), [bulkStatusIds, selectedIds]);
  const bulkMove = useCallback((deltaDays: number) => bulkMoveIds(Array.from(selectedIds), deltaDays), [bulkMoveIds, selectedIds]);

  // Flat node list the reflow engine operates on.
  const reflowNodes = useMemo<ReflowNode[]>(() => items.map((m) => ({
    id: m.id!,
    parentId: m.parentId ?? null,
    plannedStartAt: (m.plannedStartAt as string | undefined) ?? null,
    plannedAt: m.plannedAt as string,
    status: m.status,
    dependsOn: m.dependsOn ?? null,
    links: m.linkTypes ?? null,
  })), [items]);

  // After any edit: what was moved, and the task rows above it refitted to
  // wrap it. The steps linked after it keep their planned dates: the plan is
  // the plan, and the forecast carries what the move pushes.
  const withCascade = useCallback((primary: DateChange[]): DateChange[] => withAncestors(reflowNodes, primary), [reflowNodes]);

  // A move requested by the UI, awaiting confirmation. Carries the
  // target ids (one, or the multi-selection) and the day delta.
  const [pendingMove, setPendingMove] = useState<{ ids: string[]; deltaDays: number } | null>(null);

  // Open the confirmation instead of applying immediately. If a
  // multi-selection is active and the moved task is part of it, the
  // move applies to the whole selection.
  const requestMove = useCallback((id: string, deltaDays: number) => {
    if (!canEdit || !onMoveMany || deltaDays === 0 || !id) return;
    const ids = selectedIds.has(id) && selectedIds.size > 1 ? Array.from(selectedIds) : [id];
    setPendingMove({ ids, deltaDays });
  }, [canEdit, onMoveMany, selectedIds]);

  // Apply a confirmed move (mode chosen in the sheet) to every target.
  const commitMove = useCallback(async (mode: "defer" | "extend") => {
    const pm = pendingMove;
    setPendingMove(null);
    if (!pm || !onMoveMany) return;
    const primary: DateChange[] = [];
    const seen = new Set<string>();
    for (const id of pm.ids) {
      for (const c of computeTreeMove(reflowNodes, id, pm.deltaDays, mode, tz)) {
        if (seen.has(c.id)) continue; // later writers win on overlap; first is fine
        seen.add(c.id);
        primary.push(c);
      }
    }
    const all = withCascade(primary);
    if (all.length === 0) return;
    // Snapshot each affected row's current dates so Undo can restore.
    const before: DateChange[] = [];
    for (const c of all) {
      const m = byId.get(c.id);
      if (!m) continue;
      before.push({
        id: c.id,
        plannedStartAt: (m.plannedStartAt as string | undefined) ?? (m.plannedAt as string),
        plannedAt: m.plannedAt as string,
      });
    }
    setBusy((s) => { const n = new Set(s); for (const c of all) n.add(c.id); return n; });
    try {
      const ok = await onMoveMany(all);
      if (ok) {
        const n = pm.ids.length;
        const word = mode === "extend" ? "Extended" : "Moved";
        const what = n > 1 ? `${n} tasks` : `“${truncate(byId.get(pm.ids[0])?.name ?? "task")}”`;
        announce(`${word} ${what}`, async () => { await onMoveMany(before); }, "default");
      }
    }
    finally { setBusy((s) => { const n = new Set(s); for (const c of all) n.delete(c.id); return n; }); }
  }, [pendingMove, onMoveMany, reflowNodes, byId, announce, withCascade, tz]);

  // Move a node by N days. The engine shifts the node + its descendants
  // and bleeds every ancestor's span to envelope its children; we
  // persist the whole batch in one shot.
  // All move requests funnel through the confirmation sheet.
  const moveByDays = useCallback((ms: Milestone, deltaDays: number) => {
    if (ms.id) requestMove(ms.id, deltaDays);
  }, [requestMove]);

  // Edge-resize commits directly (it's an unambiguous duration change),
  // with an undo that restores the affected rows' prior dates.
  const resizeEdge = useCallback(async (id: string, edge: "start" | "finish", deltaDays: number) => {
    if (!canEdit || !onMoveMany || deltaDays === 0) return;
    const changes = withCascade(computeEdgeResize(reflowNodes, id, edge, deltaDays, tz));
    if (changes.length === 0) return;
    const before: DateChange[] = [];
    for (const c of changes) {
      const m = byId.get(c.id); if (!m) continue;
      before.push({ id: c.id, plannedStartAt: (m.plannedStartAt as string | undefined) ?? (m.plannedAt as string), plannedAt: m.plannedAt as string });
    }
    setBusy((s) => { const n = new Set(s); for (const c of changes) n.add(c.id); return n; });
    try {
      const ok = await onMoveMany(changes);
      if (ok) announce(`Resized “${truncate(byId.get(id)?.name ?? "task")}”`, async () => { await onMoveMany(before); }, "default");
    } finally {
      setBusy((s) => { const n = new Set(s); for (const c of changes) n.delete(c.id); return n; });
    }
  }, [canEdit, onMoveMany, reflowNodes, byId, announce, withCascade, tz]);

  // Resize a SUMMARY/parent edge → proportionally stretch its subtree
  // ("extend the overall project"). Same commit+undo shape as resizeEdge.
  const resizeSummaryEdge = useCallback(async (id: string, edge: "start" | "finish", deltaDays: number) => {
    if (!canEdit || !onMoveMany || deltaDays === 0) return;
    const changes = withCascade(computeSummaryResize(reflowNodes, id, edge, deltaDays, tz));
    if (changes.length === 0) return;
    const before: DateChange[] = [];
    for (const c of changes) {
      const m = byId.get(c.id); if (!m) continue;
      before.push({ id: c.id, plannedStartAt: (m.plannedStartAt as string | undefined) ?? (m.plannedAt as string), plannedAt: m.plannedAt as string });
    }
    setBusy((s) => { const n = new Set(s); for (const c of changes) n.add(c.id); return n; });
    try {
      const ok = await onMoveMany(changes);
      if (ok) announce(`Stretched “${truncate(byId.get(id)?.name ?? "phase")}” · ${changes.length} task${changes.length === 1 ? "" : "s"} rescaled`, async () => { await onMoveMany(before); }, "default");
    } finally {
      setBusy((s) => { const n = new Set(s); for (const c of changes) n.delete(c.id); return n; });
    }
  }, [canEdit, onMoveMany, reflowNodes, byId, announce, withCascade, tz]);

  // Chain a phase's direct children finish-to-start (sequential steps), with
  // one undo. The pure layout is in sequenceSiblings.
  const sequencePhase = useCallback(async (parentId: string) => {
    if (!canEdit || !onMoveMany) return;
    const changes = withCascade(sequenceSiblings(reflowNodes, parentId, tz));
    if (changes.length === 0) { notify("These tasks are already in sequence.", "default"); return; }
    const before: DateChange[] = [];
    for (const c of changes) {
      const m = byId.get(c.id); if (!m) continue;
      before.push({ id: c.id, plannedStartAt: (m.plannedStartAt as string | undefined) ?? (m.plannedAt as string), plannedAt: m.plannedAt as string });
    }
    setBusy((s) => { const n = new Set(s); for (const c of changes) n.add(c.id); return n; });
    try {
      const ok = await onMoveMany(changes);
      if (ok) announce(`Sequenced “${truncate(byId.get(parentId)?.name ?? "phase")}” end-to-end`, async () => { await onMoveMany(before); }, "default");
    } finally {
      setBusy((s) => { const n = new Set(s); for (const c of changes) n.delete(c.id); return n; });
    }
  }, [canEdit, onMoveMany, reflowNodes, byId, announce, notify, withCascade, tz]);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);
  const collapseAll = useCallback(() => {
    setCollapsed(new Set(items.filter((m) => (childrenOf.get(m.id!) ?? []).length > 0).map((m) => m.id!)));
    setOpenDone(new Set());
  }, [items, childrenOf]);
  // Expand all: every row, finished work too.
  const expandAll = useCallback(() => { setCollapsed(new Set()); setRowView("all"); }, []);

  // ── Keyboard navigation (power-user speed) ───────────────────
  // ↑/↓ move focus · ←/→ nudge the focused task a day · Enter/Space
  // open detail · X select/deselect · [ ] collapse/expand a parent.
  const onTimelineKeyDown = useCallback((e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (taskRows.length === 0) return;
    const idx = Math.max(0, taskRows.findIndex((r) => r.ms.id === focusedId));
    const cur = taskRows[idx]?.ms;
    const move = (delta: number) => {
      const next = taskRows[Math.min(taskRows.length - 1, Math.max(0, idx + delta))];
      if (next?.ms.id) {
        setFocusedId(next.ms.id);
        const el = document.getElementById(`exec-row-${next.ms.id}`);
        if (el) el.scrollIntoView({ block: "nearest" });
        else if (scrollRef.current) scrollRef.current.scrollTop = AXIS_H + rows.indexOf(next) * ROW_H - scrollRef.current.clientHeight / 2;
      }
    };
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); move(focusedId == null ? 0 : 1); break;
      case "ArrowUp": e.preventDefault(); move(-1); break;
      case "ArrowRight": if (cur && !cur.isSummary) { e.preventDefault(); requestMove(cur.id!, 1); } break;
      case "ArrowLeft": if (cur && !cur.isSummary) { e.preventDefault(); requestMove(cur.id!, -1); } break;
      case "Enter": case " ": if (cur?.id) { e.preventDefault(); setDetailId(cur.id); } break;
      case "x": case "X": if (cur?.id && canEdit) { e.preventDefault(); toggleSelected(cur.id); } break;
      case "[": if (cur?.id) { e.preventDefault(); setCollapsed((s) => new Set(s).add(cur.id!)); } break;
      case "]": if (cur?.id) { e.preventDefault(); setCollapsed((s) => { const n = new Set(s); n.delete(cur.id!); return n; }); } break;
      case "Escape": setFocusedId(null); break;
    }
  }, [rows, taskRows, focusedId, requestMove, canEdit, toggleSelected]);

  // ── Drag a bar to reschedule ─────────────────────────────────
  const dragState = useRef<{ id: string; ms: Milestone; startX: number } | null>(null);
  const onBarPointerDown = useCallback((e: React.PointerEvent, ms: Milestone) => {
    // Completed work is an actual — it doesn't move. Reopen it to reschedule.
    if (!canEdit || !onMoveMany || !ms.id || ms.isSummary || ms.status === "completed") return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragState.current = { id: ms.id, ms, startX: e.clientX };
    setDrag({ id: ms.id, deltaDays: 0 });
  }, [canEdit, onMoveMany]);
  const onBarPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragState.current;
    if (!d) return;
    const deltaDays = Math.round((e.clientX - d.startX) / pxPerDay);
    setDrag((prev) => (prev && prev.deltaDays === deltaDays ? prev : { id: d.id, deltaDays }));
  }, [pxPerDay]);
  const onBarPointerUp = useCallback((e: React.PointerEvent) => {
    const d = dragState.current;
    dragState.current = null;
    if (!d) return;
    const deltaDays = Math.round((e.clientX - d.startX) / pxPerDay);
    setDrag(null);
    if (deltaDays !== 0) void moveByDays(d.ms, deltaDays);
    else if (d.ms.id) setDetailId(d.ms.id); // a click (no drag) opens detail
  }, [pxPerDay, moveByDays]);

  // Esc abandons an in-flight drag without committing anything.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dragState.current) {
        dragState.current = null;
        setDrag(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const summaries = useMemo(() => items.filter((m) => m.isSummary && (childrenOf.get(m.id!) ?? []).length > 0), [items, childrenOf]);

  // Ancestry chain for the detail panel breadcrumb (nearest parent first).
  const ancestorsOf = useCallback((m: Milestone): Milestone[] => {
    const chain: Milestone[] = [];
    const guard = new Set<string>();
    let cur = m.parentId ? byId.get(m.parentId) : undefined;
    while (cur && cur.id && !guard.has(cur.id)) {
      guard.add(cur.id);
      chain.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [byId]);

  if (!domain) {
    return (
      <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] shadow-sm p-12 text-center">
        <CalendarDays className="w-10 h-10 text-[var(--color-text-faint)] mx-auto mb-3" />
        <div className="text-body font-medium text-[var(--color-text)]">No dated tasks yet</div>
        <div className="text-caption text-[var(--color-text-muted)] mt-1">Import a schedule, or add a task with a date, on the Plan tab.</div>
      </div>
    );
  }

  return (
    <CrewChoices.Provider value={crewNames}>
    <ShiftClockContext.Provider value={shiftClock}>
    <JobStartContext.Provider value={jobStart}>
    <div className="space-y-4">
      {/* Work: one card. Its first row is the board's quiet toolbar (which
          view, the critical path, Update by note, Change on many), then the
          summary in a line, what's still to set up, the jobs taken off, the
          search, and the view itself under a hairline. */}
      {mode === "work" ? (
      <Card pad={false}>
      <div className="px-3 sm:px-4 pt-2 pb-2 flex items-center gap-x-3 gap-y-2 flex-wrap">
        <SubTabs label="View" value={workLayout} size="sm" onChange={(id) => setLayout(id)}
          items={[{ id: "timeline" as const, label: "Timeline" }, { id: "calendar" as const, label: "Calendar" }, { id: "wo" as const, label: "Work orders" }]} />
        {/* On a phone the less-used tools go under More, so the toolbar is
            two rows: which view and More, then the critical path and
            Update by note. */}
        <span className="ml-auto sm:hidden">
          <MoreMenu iconOnly label="More tools" items={[
            ...(canEdit ? [{ icon: <Replace className="w-4 h-4" />, label: "Change on many", onClick: () => setBulkMode("replace") }] : []),
            { icon: <HelpCircle className="w-4 h-4" />, label: "How this view works", onClick: () => setGuideOpen(true) },
          ]} />
        </span>
        <span className="basis-full h-0 sm:hidden" aria-hidden />
        {layout === "timeline" && (
          <button
            onClick={() => setShowCritical((v) => !v)}
            aria-pressed={showCritical}
            title="Show the critical path, and mark tasks on or off it"
            className={`inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3 rounded-lg border text-body font-medium text-[var(--color-text)] transition-colors ${showCritical ? "border-[var(--color-current)] bg-[var(--color-surface)]" : "border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)]"}`}
          >
            {showCritical ? <Check className="w-4 h-4 text-[var(--color-current)]" /> : <Zap className="w-4 h-4 text-[var(--color-text-muted)]" />} Critical path <span className="tabular-nums font-normal text-[var(--color-text-muted)]">{critical.ids.size}</span>
          </button>
        )}
        <span className="ml-auto" />
        {tools}
        <ExecutionGuide open={guideOpen} onOpenChange={setGuideOpen} buttonClass="max-sm:hidden" />
        {canEdit && (
          <button onClick={() => setBulkMode("replace")}
            title="Swap a contractor, crew, company or location on every task at once"
            className={`${QUIET} max-sm:hidden`}>
            <Replace className="w-3.5 h-3.5" /> Change on many
          </button>
        )}
      </div>

      {layout === "timeline" && showCritical && (
        <div className="px-3 sm:px-4 pb-2.5 inline-flex flex-wrap items-center gap-2 text-caption text-[var(--color-text-muted)]">
          <label className="inline-flex items-center gap-1.5">
            From
            <select value={critical.mode} disabled={!canEdit} onChange={(e) => void setCriticalSource(e.target.value as CriticalMode)}
              title={CRITICAL_MODES.find((x) => x.value === critical.mode)?.hint}
              className="h-8 pointer-coarse:h-11 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-body max-sm:text-reading text-[var(--color-text)]">
              {CRITICAL_MODES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
          </label>
          {canEdit && <span>Tap <Zap className="inline w-3 h-3 text-[var(--state-overdue-text)]" /> on a row to mark it on or off</span>}
          {canEdit && handMarked.length > 0 && (
            <button onClick={() => void clearMarks()} className="text-[var(--color-accent-text)] hover:underline">
              Clear {handMarked.length} hand mark{handMarked.length === 1 ? "" : "s"}
            </button>
          )}
        </div>
      )}

      {/* Rows on the card, split by hairlines: view only, the summary in a
          line, setup still to finish, the jobs taken off this schedule. */}
      <div className="px-3 sm:px-4 border-t border-[var(--color-border)] divide-y divide-[var(--color-border)]">
        {/* Non-member feedback: the status dots and bars still render (they
            signal state), but edits are disabled — say why so it doesn't feel
            broken. */}
        {!canEdit && (
          <div className="flex items-center gap-2 py-2.5 text-body text-[var(--color-text)]">
            <Eye className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
            <span>
              <b>View only.</b> You&apos;re a viewer on this project, or not on it. To update the work, ask its owner or a co-owner to make you an editor (Members).
            </span>
          </div>
        )}
        {/* The full summary is on the Plan tab; here it is one line, so the work is on screen. */}
        {!showCards ? (
          <CompactSummary items={items} now={nowDate} shiftTimes={shiftTimes} projectId={projectId} onOpen={() => setShowCards(true)} />
        ) : (
          <div className="py-3">
            {/* The job at a glance, once: done, verdict, forecast, and what needs you. */}
            <ScheduleProgress bare milestones={items} metrics={metrics} projectId={projectId}
              onShowOverdue={() => { setLayout("timeline"); setFilter((f) => ({ ...EMPTY_FILTER, overdueOnly: true, query: f.query })); }}
              onShowBlocked={() => { setLayout("timeline"); setFilter((f) => ({ ...EMPTY_FILTER, blockedOnly: true, query: f.query })); }} />
            <button onClick={() => setShowCards(false)} className="mt-2 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Fold the summary</button>
          </div>
        )}
        {notice}
        {cancelledBar && <div className="py-1.5">{cancelledBar}</div>}
      </div>

      {/* Find anything — applies to Timeline & Calendar. */}
      {(layout === "timeline" || layout === "calendar") && (
        <div className="px-3 sm:px-4 py-3 border-t border-[var(--color-border)]">
          <ScheduleFilterBar
            filter={filter}
            onChange={setFilter}
            groups={topGroups}
            matchCount={matchStats.shown}
            totalCount={matchStats.total}
            scope={scopeName}
            classSelects={<WoClassSelects c={woClasses} units={filter.units ?? []} types={filter.types ?? []}
              onUnits={(v) => setFilter((f) => ({ ...f, units: v }))} onTypes={(v) => setFilter((f) => ({ ...f, types: v }))} />}
          />
          {/* Group color key — decodes the phase hues. Uses the color anchors
              (which, under a single overarching project, are its first-level
              phases) so the key shows even for a one-root schedule. */}
          {colors.groups.length > 1 && (
            <div className="mt-2.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-caption">
              <span className="font-medium text-[var(--color-text-muted)]">Phases</span>
              {colors.groups.map((g) => {
                const c = colors.colorOf(g);
                return (
                  <span key={g.id} className="inline-flex items-center gap-1.5 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${c.rail}`} />
                    <span className="font-medium text-[var(--color-text-muted)] truncate max-w-[220px]">{g.name}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="border-t border-[var(--color-border)]">
      {layout === "wo" ? (
        <WorkOrdersView milestones={items} cancelled={cancelled} childrenByParent={childrenOf} tz={tz} times={shiftTimes} progress={progressIndex} canEdit={canEdit} marks={marks}
          projectId={projectId} projectName={projectName}
          user={userId ? { id: userId, name: userName ?? undefined, email: userEmail ?? undefined } : undefined} onCancelled={onRefresh}
          onUpdate={canEdit ? updateStep : undefined} onFixTimes={canEdit ? fixTimes : undefined}
          onOpenDetail={(m) => m.id && setDetailId(m.id)}
          onMoveDays={(id, days) => { const target = byId.get(id); if (target) void moveByDays(target, days); }}
          onDiscovery={canEdit ? openDiscovery : undefined} onNewWorkOrder={canEdit ? openNewWorkOrder : undefined} onOpenReport={onMode ? openReport : undefined} quietMain={quietMain} scope={scopeName} />
      ) : layout === "calendar" ? (
        <ScheduleCalendarTileView
          quietMain={quietMain}
          onDiscovery={canEdit ? openDiscovery : undefined}
          onNewWorkOrder={canEdit ? openNewWorkOrder : undefined}
          onPlanNext={canEdit && onMoveMany ? setPlanNext : undefined}
          onFixTimes={canEdit ? fixTimes : undefined}
          pathMarks={marks}
          now={cpClock}
          planNow={planNowAll}
          userId={userId}
          milestones={visibleItems}
          childrenByParent={childrenOf}
          canEdit={canEdit}
          onMoveDays={(id, days) => {
            const target = byId.get(id);
            if (target) void moveByDays(target, days);
          }}
          onSetStatus={(id, s, reason, p, w) => setStatus(id, s, reason, p, w)}
          onSetProgress={(id, p) => setProgress(id, p)}
          progress={progressIndex}
          onBulkStatus={(ids, s) => void bulkStatusIds(ids, s)}
          onBulkMove={(ids, d) => bulkMoveIds(ids, d)}
          onOpenDetail={(m) => m.id && setDetailId(m.id)}
          detailOpen={detailId != null}
          shiftTimes={shiftTimes}
          onAddNote={addNote}
          onSetProgressNote={progressWithNote}
          onStartNote={startWithNote}
          onUpdateStep={updateStep}
        />
      ) : (
      <div className="overflow-hidden rounded-b-2xl flex flex-col">
        <Toolbar
          canEdit={canEdit}
          isAutoFit={zoomFactor == null}
          canZoomIn={pxPerDay < MAX_PX_PER_DAY - 0.5}
          canZoomOut={pxPerDay > MIN_PX_PER_DAY + 0.5}
          onZoomIn={() => setZoomFactor((z) => Math.min(MAX_PX_PER_DAY / fitPxPerDay, (z ?? 1) * ZOOM_STEP))}
          onZoomOut={() => setZoomFactor((z) => (z ?? 1) / ZOOM_STEP)}
          onFit={() => setZoomFactor(null)}
          onToday={() => {
            const el = scrollRef.current; if (!el) return;
            el.scrollTo({ left: todayScroll(el), behavior: "smooth" });
          }}
          rowView={rowView} onRowView={setRowView} rowTotal={items.length}
          onCollapseAll={collapseAll} onExpandAll={expandAll}
          selectedCount={selectedIds.size}
          onClearSelection={() => setSelectedIds(new Set())}
          onGroup={() => setGroupOpen(true)}
          onBulkSet={() => setBulkMode("set")}
          onBulkStatus={(s) => void bulkStatus(s)}
          onBulkMove={(d) => bulkMove(d)}
          onBulkDelete={() => void bulkDelete()}
        />

        <div
          ref={bindScroll}
          tabIndex={0}
          onKeyDown={onTimelineKeyDown}
          onScroll={onScrollWindow}
          className="overflow-auto relative rounded-b-2xl"
          style={{ maxHeight: "70vh" }}
        >
          <div className="flex" style={{ width: leftW + timelineW }}>
            {/* ── Frozen outline column ── */}
            <div className="sticky left-0 z-20 bg-[var(--color-surface)] border-r border-[var(--color-border)] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" style={{ width: leftW }}>
              {/* Drag to widen or narrow the task column (double-click resets). */}
              {!compact && (
                <div role="separator" aria-orientation="vertical" aria-label="Resize the task column" title="Drag to resize · double-click to reset"
                  onPointerDown={startResize}
                  onDoubleClick={() => { setUserLeftW(LEFT_W); try { localStorage.removeItem("timeline:leftW"); } catch { /* private mode */ } }}
                  className="absolute top-0 -right-1 z-30 h-full w-2 cursor-col-resize hover:bg-[var(--color-main)]/30 active:bg-[var(--color-main)]/50" />
              )}
              <div className={`sticky top-0 z-10 bg-[var(--color-surface)]/95 backdrop-blur border-b border-[var(--color-border)] flex items-center text-body font-medium text-[var(--color-text-muted)] ${compact && namesFolded ? "justify-center px-1" : "px-3"}`} style={{ height: AXIS_H }}>
                {!(compact && namesFolded) && <><ListTree className="w-3.5 h-3.5 mr-1.5 text-[var(--color-text-muted)]" /> <span className="flex-1 truncate">Work breakdown</span></>}
                {compact && (
                  <button type="button" onClick={() => setNamesFolded((v) => !v)} aria-pressed={!namesFolded}
                    aria-label={namesFolded ? "Show task names" : "Hide task names for more chart"} title={namesFolded ? "Show task names" : "Hide task names for more chart"}
                    className="shrink-0 w-8 h-8 -mr-1 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                    {namesFolded ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
                  </button>
                )}
              </div>
              {win.first > 0 && <div style={{ height: win.first * ROW_H }} aria-hidden />}
              {rows.slice(win.first, win.last).map((r) => isFold(r) ? (
                <FoldLine key={r.key} row={r} lean={compact ? (namesFolded ? "dot" : "list") : undefined} onToggle={() => toggleShowDone(r.parentId)} />
              ) : (
                <OutlineRow
                  key={r.ms.id}
                  lean={compact ? (namesFolded ? "dot" : "list") : undefined}
                  row={r}
                  span={spanOf(r.ms)}
                  work={r.hasChildren ? null : workShiftOf(r.ms, tz, shiftTimes)}
                  late={!r.hasChildren && isOverdue(r.ms, nowMs, tz, r.pct, shiftTimes)}
                  color={colors.colorOf(r.ms)}
                  collapsed={shutOf(r)}
                  selected={!!r.ms.id && selectedIds.has(r.ms.id)}
                  focused={!!r.ms.id && focusedId === r.ms.id}
                  canEdit={canEdit}
                  busy={!!r.ms.id && busy.has(r.ms.id)}
                  onToggleCollapse={() => toggleRow(r)}
                  onToggleSelected={() => r.ms.id && toggleSelected(r.ms.id)}
                  onSetStatus={(s, reason, p, w) => { if (r.ms.id) void setStatus(r.ms.id, s, reason, p, w); }}
                  onSetProgress={(p) => { if (r.ms.id) void setProgress(r.ms.id, p); }}
                  onSetProgressNote={(p, n, w) => (r.ms.id ? progressWithNote(r.ms.id, p, n, w) : false)}
                  onStartNote={(p, n, w) => (r.ms.id ? startWithNote(r.ms.id, p, n, w) : false)}
                  onSetDuration={() => setDurationFor(r.ms)}
                  onOpenDetail={() => r.ms.id && setDetailId(r.ms.id)}
                  onViewOnly={notifyViewOnly}
                  onSequence={() => r.ms.id && void sequencePhase(r.ms.id)}
                  criticalMark={showCritical && canEdit ? {
                    on: !!r.ms.id && criticalAny.has(r.ms.id),
                    own: r.ms.criticalOverride ?? null,
                    onToggle: () => void markCritical(r.ms, r.ms.id && criticalAny.has(r.ms.id) ? "no" : "yes"),
                  } : null}
                />
              ))}
              {win.last < rows.length && <div style={{ height: (rows.length - win.last) * ROW_H }} aria-hidden />}
            </div>

            {/* ── Timeline column ── */}
            <div className="relative" style={{ width: timelineW, height: AXIS_H + rows.length * ROW_H }}>
              <Axis domain={domain} pxPerDay={pxPerDay} shiftTimes={shiftTimes} />
              <Gridlines domain={domain} pxPerDay={pxPerDay} rowCount={rows.length} shiftTimes={shiftTimes} />
              <DependencyArrows rows={rows} byId={byId} domain={domain} pxPerDay={pxPerDay} spanOf={spanOf} />
              {todayX >= 0 && todayX <= timelineW && (
                <div className="absolute z-10 pointer-events-none" style={{ left: todayX, top: AXIS_H, bottom: 0, width: 0 }}>
                  <div className="absolute top-0 bottom-0 w-px bg-[var(--state-overdue)]" />
                  <div className="absolute -top-0 -left-[3px] w-[7px] h-[7px] rounded-full bg-[var(--state-overdue)] shadow" />
                </div>
              )}
              {rows.slice(win.first, win.last).map((r, j) => isFold(r) ? null : (
                <Bar
                  key={r.ms.id}
                  row={r}
                  span={spanOf(r.ms)}
                  top={AXIS_H + (win.first + j) * ROW_H}
                  domain={domain}
                  pxPerDay={pxPerDay}
                  canEdit={canEdit}
                  dragDelta={drag && drag.id === r.ms.id ? drag.deltaDays : 0}
                  onPointerDown={(e) => onBarPointerDown(e, r.ms)}
                  onPointerMove={onBarPointerMove}
                  onPointerUp={onBarPointerUp}
                  onNudge={(d) => moveByDays(r.ms, d)}
                  onResize={(edge, d) => {
                    if (!r.ms.id) return;
                    if (r.ms.isSummary || r.hasChildren) void resizeSummaryEdge(r.ms.id, edge, d);
                    else void resizeEdge(r.ms.id, edge, d);
                  }}
                  onOpenDetail={() => r.ms.id && setDetailId(r.ms.id)}
                  critical={showCritical ? (r.ms.id ? criticalAny.has(r.ms.id) : false) : null}
                  color={colors.colorOf(r.ms)}
                />
              ))}
            </div>
          </div>
        </div>

        <Legend />
      </div>
      )}
      </div>
      </Card>
      ) : layout === "reports" ? (
        <ReportsView milestones={items} cancelled={cancelled} childrenByParent={childrenOf} progress={progressIndex} shiftTimes={shiftTimes} projectId={projectId} projectName={projectName}
          canEdit={canEdit} userId={userId} userName={userName ?? userEmail} critical={critical} criticalSource={criticalSourceLabel} marks={marks} pathNow={cpClock} link={reportLink} onLinkUsed={() => setReportLink(null)} />
      ) : (
        <>
        <ShiftReportView milestones={items} cancelled={cancelled} userId={userId} userName={userName ?? userEmail} canEdit={canEdit} progress={progressIndex} projectId={projectId} projectName={projectName} onUpdateStep={updateStep} onDiscovery={canEdit ? openDiscovery : undefined} onNewWorkOrder={canEdit ? openNewWorkOrder : undefined} pathNow={cpClock} onPlanNext={canEdit && onMoveMany ? setPlanNext : undefined} onFixTimes={canEdit ? fixTimes : undefined}
          meetingFixed="turnover" onOpenReport={onMode ? openReport : undefined} tools={tools} notice={notice} quietMain={quietMain} />
        {/* Non-member feedback, under the report. */}
        {!canEdit && (
          <div className="flex items-center gap-2 px-1 text-body text-[var(--color-text-muted)]">
            <Eye className="w-4 h-4 shrink-0" />
            <span>
              <b className="text-[var(--color-text)]">View only.</b> You&apos;re a viewer on this project, or not on it. To update the work, ask its owner or a co-owner to make you an editor (Members).
            </span>
          </div>
        )}
        </>
      )}

      {pendingMove && pendingMove.ids.length > 0 && (
        <MovePreviewSheet
          targets={pendingMove.ids.map((id) => byId.get(id)).filter((m): m is Milestone => !!m)}
          allTasks={items}
          deltaDays={pendingMove.deltaDays}
          onCancel={() => setPendingMove(null)}
          onConfirm={(mode) => void commitMove(mode)}
          pushedBy={(mode) => {
            const primary: DateChange[] = [];
            const seen = new Set<string>();
            for (const id of pendingMove.ids) {
              for (const c of computeTreeMove(reflowNodes, id, pendingMove.deltaDays, mode, tz)) {
                if (!seen.has(c.id)) { seen.add(c.id); primary.push(c); }
              }
            }
            // Linked steps pushed along — not the moved tasks, their steps or their phases.
            return withCascade(primary)
              .filter((c) => !seen.has(c.id) && !(childrenOf.get(c.id)?.length))
              .map((c) => byId.get(c.id)?.name ?? "").filter(Boolean);
          }}
        />
      )}

      {removeId && byId.get(removeId) && canEdit && (
        <RemoveStepDialog m={byId.get(removeId)!} under={(childrenOf.get(removeId) ?? []).length}
          userId={userId} userName={userName} userEmail={userEmail}
          onClose={() => setRemoveId(null)}
          onCancelled={() => { const name = byId.get(removeId)?.name ?? "Step"; setRemoveId(null); onRefresh(); notify(`Cancelled “${truncate(name)}”: it's listed on the close-out report.`); }}
          onDelete={() => { const id = removeId; setRemoveId(null); void removeStep(id); }} />
      )}
      {detailId && byId.get(detailId) && (
        <TaskDetailPanel
          key={planEdit?.id === detailId ? `${detailId}:edit${planEdit.n}` : detailId}
          startEditing={planEdit?.id === detailId}
          milestone={byId.get(detailId)!}
          subtasks={(childrenOf.get(detailId) ?? []).slice().sort(cmp)}
          allTasks={items}
          childCount={(id) => (childrenOf.get(id) ?? []).length}
          ancestors={ancestorsOf(byId.get(detailId)!)}
          canEdit={canEdit}
          userId={userId} userName={userName} userEmail={userEmail} userRole={userRole}
          onClose={() => setDetailId(null)}
          onChanged={onRefresh}
          onSelectSubtask={(m) => m.id && setDetailId(m.id)}
          onSelectMilestone={(m) => m.id && setDetailId(m.id)}
          onMoveDays={(id, days) => { const t = byId.get(id); if (t) void moveByDays(t, days); }}
          critical={{ ids: critical.ids, sourceLabel: criticalSourceLabel }}
          onSetProgressNote={progressWithNote}
          onStartNote={startWithNote}
          onSetStatus={setStatus}
        />
      )}

      {planNext && (
        <PlanNextShift milestones={items} next={planNext} now={cpClock} tz={tz} times={shiftTimes} mode={criticalMode} criticalIds={critical.ids}
          onSave={savePlan} onClose={() => setPlanNext(null)} />
      )}

      {pendingMark && (
        <MarkSheet names={pendingMark.ids.map((id) => byId.get(id)?.name ?? "Step")} status={pendingMark.next} tz={tz} times={shiftTimes}
          ahead={Date.now() < scheduleStartMs ? 0 : pendingMark.ids.filter((id) => { const m = byId.get(id); return !!m && needsFutureConfirm(plannedStartMsOf(m), Date.now(), pendingMark.next, null); }).length}
          onSave={(when, note) => runBulkStatus(pendingMark.ids, pendingMark.next, when, note)}
          onClose={() => setPendingMark(null)} />
      )}

      {(discoveryFor || discoveryNew) && (
        <DiscoveryForm key={`${discoveryFor?.id ?? "new"}:${discoveryDay ?? ""}`} milestones={items} task={discoveryFor ?? undefined} newWo={discoveryNew} tz={tz} times={shiftTimes} crews={crewNames} now={cpClock} mode={criticalMode}
          day={discoveryDay ?? undefined} onSave={saveDiscovery} onClose={() => { setDiscoveryFor(null); setDiscoveryNew(false); setDiscoveryDay(null); }} />
      )}

      {bulkMode && (
        <BulkEditModal
          milestones={items} selectedIds={selectedIds} startMode={bulkMode}
          orgId={orgId} projectId={projectId} userId={userId} userEmail={userEmail}
          onClose={() => setBulkMode(null)}
          onDone={(n, undo) => {
            setBulkMode(null); onRefresh();
            announce(`Changed on ${n} task${n === 1 ? "" : "s"}`, async () => { await undo(); onRefresh(); }, "success");
          }}
        />
      )}

      {groupOpen && selectedIds.size > 0 && (
        <GroupTasksModal
          orgId={orgId} projectId={projectId}
          actorUserId={userId} actorUserName={userName} actorUserEmail={userEmail} actorUserRole={userRole}
          childIds={Array.from(selectedIds)}
          childNames={Array.from(selectedIds).map((id) => byId.get(id)?.name).filter((s): s is string => !!s)}
          existingParents={summaries}
          onClose={() => setGroupOpen(false)}
          onDone={() => { setGroupOpen(false); setSelectedIds(new Set()); onRefresh(); }}
        />
      )}
      {durationFor && (
        <SetDurationModal
          task={durationFor}
          actorUserId={userId}
          onClose={() => setDurationFor(null)}
          onDone={() => { setDurationFor(null); onRefresh(); }}
        />
      )}

      <UndoToastHost toasts={toasts} onUndo={(t) => void runUndo(t)} onDismiss={dismiss} />
    </div>
    </JobStartContext.Provider>
    </ShiftClockContext.Provider>
    </CrewChoices.Provider>
  );
}

// Trim a task name for toast messages.
function truncate(s: string, n = 28): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
function statusWord(s: MilestoneStatus): string {
  return s === "in_progress" ? "In progress" : s === "on_hold" ? "On hold" : s.charAt(0).toUpperCase() + s.slice(1);
}

// ─── Summary strip ─────────────────────────────────────────────

/** "19 h", "1.5 h": work hours. */
function hoursWords(h: number): string { return `${Math.round(Math.abs(h) * 10) / 10} h`; }

/** Where one phase (or the job) stands, in a few words: the same story the
 *  project header tells (lib/phaseStanding, with the project's critical
 *  path): a forecast or a finish past its plan is late, whatever the
 *  hours-earned verdict says. */
function standingPhrase(s: Standing, tz: string, now: number): { text: string; bad: boolean } {
  const late = s.lateHours != null && s.lateHours >= 0.5;
  if (s.state === "no schedule") return { text: "no schedule", bad: false };
  if (s.state === "not started") return { text: "not started", bad: false };
  if (s.state === "finished") {
    return { text: `finished${s.lateHours == null ? "" : `, ${lateWords(s.lateHours)}`}`, bad: late };
  }
  const day = s.forecastFinish ? fmtInTz(Date.parse(s.forecastFinish), tz, { month: "short", day: "numeric" }) : null;
  // Late and early say the days too once over a day ("791.4 h late (33 days)").
  const pastPlan = !!s.plannedFinish && now > Date.parse(s.plannedFinish);
  const verdict = late ? `forecast ${day ? `${day}, ` : ""}${lateWords(s.lateHours)}`
    : pastPlan ? "past its planned finish"
    : s.standing === "behind" ? `${hoursWords(s.gapHours)} behind plan`
      : s.standing === "ahead" ? `${hoursWords(s.gapHours)} ahead of plan`
        : "on plan";
  return { text: `${s.pct}% done (plan by now ${s.planPct}%), ${verdict}`, bad: late || pastPlan || s.standing === "behind" };
}

/** The summary in one line: tap for the full cards. */
function CompactSummary({ items, now, shiftTimes, projectId, onOpen }: { items: Milestone[]; now: Date; shiftTimes: ShiftTimes; projectId?: string; onOpen: () => void }) {
  const tz = useScheduleTz();
  const criticalMode = useCriticalMode(projectId);
  const r = useMemo(() => computeExecutionReport(items, { tz, now, shiftTimes }), [items, tz, now, shiftTimes]);
  // All phases: each phase in a few words, never one blended percent.
  const byPhase = usePhaseStandings(projectId, now.getTime());
  // One phase (or none): the job's own standing, read the way the header reads it.
  const one = useMemo(() => (byPhase ? null : standingOf(items, { now: now.getTime(), tz, shiftTimes, criticalMode })), [byPhase, items, now, tz, shiftTimes, criticalMode]);
  const bad = "font-medium text-[var(--state-overdue-text)]";
  // A phase that's off: a red dot and its words in text color (the dot is
  // the signal; a whole sentence in red pulls the eye from the work).
  const phrase = (key: string | undefined, text: string, off: boolean) => (
    <span key={key} className="inline-flex items-baseline gap-1.5 font-medium text-[var(--color-text)]">
      {off && <span aria-hidden className="w-2 h-2 shrink-0 self-center rounded-full bg-[var(--state-overdue)]" />}{text}
    </span>
  );
  return (
    // A row on the board's card: where the job stands, problems marked by a dot.
    <button onClick={onOpen} aria-label="Show the summary" className="group w-full flex items-center gap-x-3 gap-y-1 flex-wrap py-2.5 text-body text-left">
      {byPhase ? byPhase.map((s) => {
        const p = standingPhrase(s, tz, now.getTime());
        return phrase(s.id, `${s.name}: ${p.text}`, !!p.bad);
      }) : one && (() => {
        const p = standingPhrase(one, tz, now.getTime());
        return phrase(undefined, upperFirst(p.text), !!p.bad);
      })()}
      {r.overdue > 0 && <span className={bad}>{r.overdue} overdue</span>}
      {r.blocked + r.onHold > 0 && <span className="font-medium text-[var(--state-held-text)]">{r.blocked + r.onHold} stuck</span>}
      <span className="ml-auto inline-flex items-center gap-0.5 text-caption font-medium text-[var(--color-text-muted)] group-hover:text-[var(--color-text)]">Summary <ChevronRightIcon className="w-3.5 h-3.5" /></span>
    </button>
  );
}
const upperFirst = (x: string) => (x ? x[0].toUpperCase() + x.slice(1) : x);

// ─── Toolbar ───────────────────────────────────────────────────

function Toolbar({
  canEdit, isAutoFit, canZoomIn, canZoomOut, onZoomIn, onZoomOut, onFit,
  onToday, rowView, onRowView, rowTotal, onCollapseAll, onExpandAll,
  selectedCount, onClearSelection, onGroup, onBulkSet, onBulkStatus, onBulkMove, onBulkDelete,
}: {
  canEdit: boolean;
  isAutoFit: boolean; canZoomIn: boolean; canZoomOut: boolean;
  onZoomIn: () => void; onZoomOut: () => void; onFit: () => void;
  onToday: () => void;
  /** Open work first (finished work folded), or every row as planned. */
  rowView: "open" | "all"; onRowView: (v: "open" | "all") => void; rowTotal: number;
  onCollapseAll: () => void; onExpandAll: () => void;
  selectedCount: number; onClearSelection: () => void; onGroup: () => void; onBulkSet: () => void;
  onBulkStatus: (s: MilestoneStatus) => void; onBulkMove: (deltaDays: number) => void;
  onBulkDelete: () => void;
}) {
  return (
    <div className="px-3 sm:px-4 py-2 border-b border-[var(--color-border)] flex items-center gap-2 flex-wrap bg-[var(--color-surface)]">
      {selectedCount > 0 ? (
        <div className="flex items-center gap-2 flex-1 flex-wrap">
          <span className="text-caption font-medium text-[var(--color-text)]">{selectedCount} selected</span>
          {canEdit && (
            <>
              {/* Bulk status */}
              <div className="inline-flex items-center gap-1">
                <span className="text-caption font-medium text-[var(--color-text-faint)]">Mark</span>
                {([["completed", "Done", "bg-[var(--state-released)]"], ["in_progress", "Doing", "bg-[var(--color-text-muted)]"], ["on_hold", "Hold", "bg-[var(--state-held)]"], ["blocked", "Block", "bg-[var(--state-overdue)]"]] as const).map(([s, label, dot]) => (
                  <button key={s} onClick={() => onBulkStatus(s)} className="inline-flex items-center gap-1 px-2 py-1 pointer-coarse:min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] text-caption font-medium hover:bg-[var(--color-surface-2)]">
                    <span aria-hidden className={`w-2 h-2 rounded-full ${dot}`} />{label}
                  </button>
                ))}
              </div>
              <span className="w-px h-4 bg-[var(--color-border)]" />
              {/* Bulk move */}
              <div className="inline-flex items-center gap-1">
                <span className="text-caption font-medium text-[var(--color-text-faint)]">Move</span>
                <button onClick={() => onBulkMove(-1)} aria-label="Move selected 1 day earlier" className="px-1.5 py-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-md border border-[var(--color-border)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] text-caption font-medium">−1d</button>
                <button onClick={() => onBulkMove(1)} aria-label="Move selected 1 day later" className="px-1.5 py-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-md border border-[var(--color-border)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] text-caption font-medium">+1d</button>
              </div>
              {/* The rest, folded: set a field, group, delete. */}
              <MoreMenu iconOnly label="More for the selected tasks"
                triggerClass="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"
                items={[
                  { icon: <Replace className="w-4 h-4" />, label: "Set a field on them…", onClick: onBulkSet },
                  { icon: <FolderPlus className="w-4 h-4" />, label: "Group them", onClick: onGroup },
                  { icon: <Trash2 className="w-4 h-4" />, label: "Delete them", onClick: onBulkDelete, tone: "bad", line: true },
                ]} />
            </>
          )}
          <button onClick={onClearSelection} className="inline-flex items-center gap-1 px-2 py-1 pointer-coarse:min-h-11 rounded-md hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] text-caption font-medium ml-auto">
            <XIcon className="w-3 h-3" /> Clear
          </button>
        </div>
      ) : (
        <>
          <button onClick={onToday} className="inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 px-2.5 rounded-md text-body font-medium text-[var(--color-text)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)]">
            <Crosshair className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> Today
          </button>
          {/* Which rows: the open work first (finished work folded), or all of them. */}
          <div role="group" aria-label="Rows shown" className="inline-flex rounded-md border border-[var(--color-border-strong)] overflow-hidden">
            {([["open", "Open work first"], ["all", `All ${rowTotal} rows`]] as const).map(([v, label]) => (
              <button key={v} type="button" onClick={() => onRowView(v)} aria-pressed={rowView === v}
                className={`h-8 pointer-coarse:h-11 px-2.5 text-body font-medium border-l first:border-l-0 border-[var(--color-border-strong)] transition-colors ${rowView === v ? "bg-[var(--color-surface-2)] text-[var(--color-text)]" : "bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="w-px h-5 bg-[var(--color-border)]" />
          <button onClick={onExpandAll} className="h-8 pointer-coarse:h-11 px-2 rounded-lg text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">Expand all</button>
          <button onClick={onCollapseAll} className="h-8 pointer-coarse:h-11 px-2 rounded-lg text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">Collapse all</button>
          <div className="ml-auto inline-flex items-center gap-1">
            <button
              onClick={onZoomOut}
              disabled={!canZoomOut}
              className="w-8 h-8 pointer-coarse:size-11 inline-flex items-center justify-center rounded-md hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] disabled:opacity-30"
              title="Zoom out" aria-label="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              onClick={onFit}
              aria-pressed={isAutoFit}
              className={`h-8 text-body font-medium px-2.5 rounded-md border transition-colors ${isAutoFit ? "border-[var(--color-current)] bg-[var(--color-surface)] text-[var(--color-text)]" : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"}`}
              title="Fit the whole schedule to the screen width"
            >
              Fit
            </button>
            <button
              onClick={onZoomIn}
              disabled={!canZoomIn}
              className="w-8 h-8 pointer-coarse:size-11 inline-flex items-center justify-center rounded-md hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] disabled:opacity-30"
              title="Zoom in" aria-label="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Outline row (left, frozen) ────────────────────────────────

function OutlineRow({
  lean, row, span, work, late, color, collapsed, selected, focused, canEdit, busy,
  onToggleCollapse, onToggleSelected, onSetStatus, onSetProgress, onSetProgressNote, onStartNote, onSetDuration, onOpenDetail, onViewOnly, onSequence, criticalMark,
}: {
  /** On a phone: "list" keeps the status, the name and the dates (the
   *  rest is in its panel, a tap on the name); "dot" just the status. */
  lean?: "list" | "dot";
  row: FlatRow; span: { start: number; finish: number }; work: WorkShift | null;
  /** Past its finish and not done: said on the row itself. */
  late?: boolean;
  color: GroupColor; collapsed: boolean; selected: boolean; focused?: boolean; canEdit: boolean; busy: boolean;
  onToggleCollapse: () => void; onToggleSelected: () => void;
  onSetStatus: (s: MilestoneStatus, reason?: string, percent?: number, forShift?: ShiftCredit) => void; onSetProgress: (percent: number) => void;
  onSetProgressNote: (percent: number, note: string, forShift?: ShiftCredit) => Promise<boolean> | boolean;
  onStartNote: (percent: number, note: string, forShift?: ShiftCredit) => Promise<boolean> | boolean;
  onSetDuration: () => void; onOpenDetail: () => void;
  onViewOnly?: () => void; onSequence?: () => void;
  /** Critical-path editing: on the path or not, its own mark, and the
   *  toggle (null = not editing the critical path). */
  criticalMark?: { on: boolean; own: CriticalOverride | null; onToggle: () => void } | null;
}) {
  const tz = useScheduleTz();
  const { ms, depth, hasChildren, done, total, pct, derivedStatus } = row;
  // A summary's status/percent are DERIVED from its children — shown, never set
  // here. A leaf carries its own.
  const effStatus = hasChildren ? derivedStatus : ms.status;
  const checked = effStatus === "completed";
  const indent = 8 + depth * 16;
  // Finished: one quiet signal (the gray check in the status dot, the name
  // in gray), so the late and open work is what stands out.
  const finished = hasChildren ? total > 0 && done >= total : checked;
  const status = hasChildren ? (
    <StatusControl status={derivedStatus} variant="dot" size="md" readOnly quietDone title="Phase status: rolls up from sub-tasks" onPick={() => {}} />
  ) : (
    <StatusControl status={ms.status} busy={busy} disabled={!canEdit} onDisabledClick={onViewOnly} variant="dot" size="md" quietDone onPick={onSetStatus} percent={pct} onSetProgress={onSetProgress} onStartWithNote={onStartNote} />
  );
  const problem = !hasChildren && (ms.status === "blocked" || ms.status === "missed" || ms.status === "on_hold" || late)
    ? (ms.status === "blocked" ? "Blocked" : ms.status === "missed" ? "Missed" : ms.status === "on_hold" ? "On hold" : "Late") : null;

  // On a phone: a lean list row (status, name, dates and %), or just the
  // status when the names are folded away. Selecting, the % control and
  // the duration are in the task's panel, a tap on its name.
  if (lean) {
    return (
      <div id={ms.id ? `exec-row-${ms.id}` : undefined}
        className={`relative flex items-center gap-1.5 border-b border-[var(--color-border)] overflow-hidden ${lean === "dot" ? "justify-center" : "pr-2"} ${focused ? "ring-2 ring-inset ring-[var(--color-accent-ring)] bg-[var(--color-surface-2)]" : selected ? "bg-[var(--color-surface-2)]" : ""}`}
        style={{ height: ROW_H, paddingLeft: lean === "dot" ? 0 : 6 + Math.min(depth, 5) * 10 }}>
        <span className={`absolute left-0 top-0 bottom-0 w-[3px] ${problem && problem !== "On hold" ? "bg-[var(--state-overdue)]" : problem ? "bg-[var(--state-held)]" : color.rail} ${problem || depth === 0 ? "" : "opacity-40"}`} aria-hidden />
        {lean === "list" && (hasChildren ? (
          <button onClick={onToggleCollapse} aria-label={collapsed ? `Expand ${ms.name}` : `Collapse ${ms.name}`} aria-expanded={!collapsed}
            className="ui-hit shrink-0 w-6 h-8 -mx-0.5 inline-flex items-center justify-center rounded text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsed ? "-rotate-90" : ""}`} strokeWidth={2.5} />
          </button>
        ) : <span className="shrink-0 w-5" aria-hidden />)}
        {status}
        {lean === "list" && (
          <button onClick={onOpenDetail} className="flex-1 min-w-0 pointer-coarse:self-stretch text-left" title={`${ms.name} - open details`}>
            <div className={`truncate text-body leading-tight ${finished ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"} ${(ms.isSummary || hasChildren) && !finished ? "font-medium" : ""}`}>{ms.name}</div>
            <div className="flex items-center gap-1.5 text-caption leading-tight text-[var(--color-text-muted)] min-w-0">
              {problem && <span className={`shrink-0 font-medium ${problem === "On hold" ? "text-[var(--state-held-text)]" : "text-[var(--state-overdue-text)]"}`}>{problem}</span>}
              {hasChildren && row.attention > 0 && <span className="shrink-0 font-medium text-[var(--state-overdue-text)]">{row.attention} need{row.attention === 1 ? "s" : ""} action</span>}
              <span className="truncate font-display tabular-nums">{spanLabel(span.start, span.finish, tz)}</span>
              {hasChildren
                ? <span className="ml-auto shrink-0 tabular-nums">{done} of {total} done</span>
                : !finished && <span className="ml-auto shrink-0 font-display tabular-nums font-semibold text-[var(--color-text)]">{pct}%</span>}
            </div>
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      id={ms.id ? `exec-row-${ms.id}` : undefined}
      // overflow-hidden keeps every row exactly ROW_H tall and stops a long
      // name / date range from bleeding over the row below — the rows must stay
      // pixel-aligned with the absolutely-positioned timeline bars on the right.
      // (The status picker is portaled, so it isn't clipped by this.)
      className={`group relative flex items-center gap-1.5 border-b border-[var(--color-border)] pr-2 overflow-hidden transition-colors ${focused ? "ring-2 ring-inset ring-[var(--color-accent-ring)] bg-[var(--color-surface-2)]" : selected ? "bg-[var(--color-surface-2)]" : "hover:bg-[var(--color-surface-2)]/70"}`}
      style={{ height: ROW_H, paddingLeft: indent }}
    >
      {/* Group color rail — same hue for a phase and all its children,
          so identity reads instantly down the column. */}
      <span className={`absolute left-0 top-0 bottom-0 w-[3px] ${color.rail} ${depth === 0 ? "" : "opacity-40"}`} aria-hidden />
      {/* Depth guide lines — faint verticals mark each nesting level. */}
      {Array.from({ length: depth }).map((_, i) => (
        <span key={i} className="absolute top-0 bottom-0 w-px bg-[var(--color-border)]" style={{ left: 12 + i * 16 }} aria-hidden />
      ))}
      {canEdit && (
        <button onClick={onToggleSelected} aria-label={`${selected ? "Deselect" : "Select"} ${ms.name}`} aria-pressed={selected} className="shrink-0 text-[var(--color-text-faint)] hover:text-[var(--color-accent-text)] transition-colors" title={selected ? "Deselect" : "Select"}>
          {selected ? <CheckSquare className="w-4 h-4 text-[var(--color-text-muted)]" /> : <Square className="w-4 h-4" />}
        </button>
      )}
      {criticalMark && (
        <button onClick={criticalMark.onToggle} aria-pressed={criticalMark.on} aria-label={`Critical path: ${ms.name}`}
          title={`${criticalMark.on ? "On the critical path: tap to take it off" : "Not critical: tap to mark it critical"}${hasChildren ? " (with everything under it)" : ""}${criticalMark.own ? " · marked by hand" : ""}`}
          className={`shrink-0 w-5 h-5 inline-flex items-center justify-center rounded ${criticalMark.on ? "bg-[var(--state-overdue)] text-white" : "text-[var(--color-text-faint)] hover:text-[var(--state-overdue-text)] hover:bg-transparent"} ${criticalMark.own ? "ring-1 ring-offset-1 ring-[var(--state-overdue)] ring-offset-[var(--color-surface)]" : ""}`}>
          <Zap className="w-3 h-3" />
        </button>
      )}
      {hasChildren ? (
        <button onClick={onToggleCollapse} aria-label={`${collapsed ? "Expand" : "Collapse"} ${ms.name}`} aria-expanded={!collapsed} className="shrink-0 w-5 h-5 inline-flex items-center justify-center rounded text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]" title={collapsed ? "Expand" : "Collapse"}>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsed ? "-rotate-90" : ""}`} strokeWidth={2.5} />
        </button>
      ) : (
        <span className="shrink-0 w-5 inline-flex justify-center"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-border-strong)]" /></span>
      )}

      {status}

      <button
        onClick={onOpenDetail}
        className="flex-1 min-w-0 pointer-coarse:self-stretch text-left"
        title={`${ms.name} - open details`}
      >
        <div className={`truncate text-body leading-tight ${finished ? "text-[var(--color-text-muted)]" : "font-medium text-[var(--color-text)]"}`}>
          {ms.name}
        </div>
        <div className="flex items-center gap-1.5 text-caption text-[var(--color-text-faint)] font-display tabular-nums leading-tight min-w-0">
          {/* A problem sits on its own row: held, blocked, missed or late. */}
          {!hasChildren && (ms.status === "blocked" || ms.status === "missed" || ms.status === "on_hold" || late) && (
            <span className={`shrink-0 font-sans font-medium ${ms.status === "on_hold" ? "text-[var(--state-held-text)]" : "text-[var(--state-overdue-text)]"}`}>
              {ms.status === "blocked" ? "Blocked" : ms.status === "missed" ? "Missed" : ms.status === "on_hold" ? "On hold" : "Late"}
            </span>
          )}
          {work && <ShiftMark work={work} />}
          <DiscoveryTag m={ms} tz={tz} className="shrink-0" />
          {ms.wbs && <span className="text-[var(--color-text-faint)] shrink-0">{ms.wbs}</span>}
          <span className="truncate" title={spanLabel(span.start, span.finish, tz)}>{spanLabel(span.start, span.finish, tz)}</span>
          {(ms.dependsOn?.length ?? 0) > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[var(--color-text)] font-medium shrink-0" title={`Depends on ${ms.dependsOn!.length} task${ms.dependsOn!.length === 1 ? "" : "s"} - can't start until they finish`}>
              <Link2 className="w-2.5 h-2.5" />{ms.dependsOn!.length}
            </span>
          )}
          {/* A task: how much is done in plain words, and what needs action under it. */}
          {hasChildren && <span className={`shrink-0 font-sans ${finished ? "" : "font-medium text-[var(--color-text-muted)]"}`}>{done} of {total} done</span>}
          {hasChildren && row.attention > 0 && <span className="shrink-0 font-sans font-medium text-[var(--state-overdue-text)]">{row.attention} need{row.attention === 1 ? "s" : ""} action</span>}
        </div>
      </button>

      {hasChildren ? (
        // Summary: read-only rolled-up progress bar (finished: its words say so).
        !finished && (
          <div className="shrink-0 flex items-center gap-1" title={`${pct}% complete (rolled up from ${done} of ${total} sub-tasks)`}>
            <div className="w-9 h-1.5 rounded-full bg-[var(--color-accent-soft)] overflow-hidden">
              <div className="h-full bg-[var(--color-main)]" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-caption font-medium tabular-nums text-[var(--color-text-muted)] w-7 text-right">{pct}%</span>
          </div>
        )
      ) : (
        // Leaf: editable % complete. Done: no 100% chip (the status dot sets it back).
        !finished && <ProgressControl percent={pct} onPick={onSetProgress} onSaveWithNote={onSetProgressNote} disabled={!canEdit} onDisabledClick={onViewOnly} busy={busy} size="sm" />
      )}
      {/* Row tools take no room until the row is pointed at (always on touch). */}
      {canEdit && !ms.isSummary && (
        <button onClick={onSetDuration} title="Set duration" aria-label={`Set duration of ${ms.name}`} className="shrink-0 p-1 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] max-sm:inline-flex sm:hidden sm:group-hover:inline-flex sm:group-focus-within:inline-flex pointer-coarse:inline-flex">
          <CalendarRange className="w-3.5 h-3.5" />
        </button>
      )}
      {canEdit && hasChildren && onSequence && (
        <button onClick={onSequence} title="Sequence sub-tasks end-to-end (each starts when the prior finishes)" aria-label={`Sequence the steps under ${ms.name} end to end`} className="shrink-0 p-1 rounded text-[var(--color-text-faint)] hover:text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] max-sm:inline-flex sm:hidden sm:group-hover:inline-flex sm:group-focus-within:inline-flex pointer-coarse:inline-flex">
          <ListOrdered className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/** The finished work folded under a group, as one quiet line: "112 steps
 *  done · Show". Show lists it after the open work; Hide folds it again. */
function FoldLine({ row, lean, onToggle }: { row: FoldRow; lean?: "list" | "dot"; onToggle: () => void }) {
  const what = `${row.steps} step${row.steps === 1 ? "" : "s"} done`;
  if (lean === "dot") {
    return (
      <div className="flex items-center justify-center border-b border-[var(--color-border)]" style={{ height: ROW_H }}>
        <button type="button" onClick={onToggle} aria-expanded={row.shown} aria-label={`${row.shown ? "Hide" : "Show"} ${what}`} title={`${row.shown ? "Hide" : "Show"} ${what}`}
          className="ui-hit w-6 h-6 inline-flex items-center justify-center rounded text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${row.shown ? "" : "-rotate-90"}`} strokeWidth={2.5} />
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center min-w-0 border-b border-[var(--color-border)] pr-2" style={{ height: ROW_H, paddingLeft: lean ? 6 + Math.min(row.depth, 5) * 10 : 8 + row.depth * 16 }}>
      <button type="button" onClick={onToggle} aria-expanded={row.shown} title={`${row.shown ? "Hide" : "Show"} ${what}${row.items !== row.steps ? ` in ${row.items} task${row.items === 1 ? "" : "s"}` : ""}`}
        className="min-w-0 max-w-full inline-flex items-center gap-1.5 min-h-8 pointer-coarse:min-h-11 px-1.5 -ml-1.5 rounded-md text-body whitespace-nowrap text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${row.shown ? "" : "-rotate-90"}`} strokeWidth={2.5} aria-hidden />
        <span className="min-w-0 truncate tabular-nums">{what}{row.items !== row.steps && !lean ? ` in ${row.items} task${row.items === 1 ? "" : "s"}` : ""}</span>
        <span aria-hidden className="shrink-0">·</span>
        <span className="shrink-0 font-medium text-[var(--color-accent-text)]">{row.shown ? "Hide" : "Show"}</span>
      </button>
    </div>
  );
}

// ─── Timeline bar (right) ──────────────────────────────────────

function Bar({
  span,
  row, top, domain, pxPerDay, canEdit, dragDelta,
  onPointerDown, onPointerMove, onPointerUp, onNudge, onResize, onOpenDetail, critical, color,
}: {
  row: FlatRow; top: number;
  /** When it really runs — a parent from its first step to its last. */
  span: { start: number; finish: number };
  domain: { start: Date; end: Date; totalDays: number };
  pxPerDay: number; canEdit: boolean; dragDelta: number;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onNudge: (deltaDays: number) => void;
  onResize: (edge: "start" | "finish", deltaDays: number) => void;
  onOpenDetail: () => void;
  /** null = critical-path mode off; true = on the driving chain; false = off it. */
  critical?: boolean | null;
  color: GroupColor;
}) {
  const tz = useScheduleTz();
  const { ms, hasChildren } = row;
  const dimmed = critical === false;
  const onPath = critical === true;
  // Live edge-resize preview (days the dragged edge has moved).
  const [resize, setResize] = React.useState<{ edge: "start" | "finish"; days: number } | null>(null);
  const resizeRef = React.useRef<{ edge: "start" | "finish"; startX: number } | null>(null);
  const onEdgeDown = (edge: "start" | "finish") => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    resizeRef.current = { edge, startX: e.clientX };
    setResize({ edge, days: 0 });
  };
  const onEdgeMove = (e: React.PointerEvent) => {
    const r = resizeRef.current; if (!r) return;
    const days = Math.round((e.clientX - r.startX) / pxPerDay);
    setResize((p) => (p && p.days === days ? p : { edge: r.edge, days }));
  };
  const onEdgeUp = (e: React.PointerEvent) => {
    const r = resizeRef.current; resizeRef.current = null;
    if (!r) return;
    const days = Math.round((e.clientX - r.startX) / pxPerDay);
    setResize(null);
    if (days !== 0) onResize(r.edge, days);
  };

  const start = new Date(span.start);
  const finish = new Date(span.finish);
  const spanDays = Math.max(1, dayDiff(start, finish, tz) + 1);
  // At its clock times (6:00–10:00 and 18:00–22:00 no longer look alike);
  // a date-only task fills its days. Live resize/drag previews shift by days.
  const geo = barGeometry(start.getTime(), finish.getTime(), domain.start.getTime(), pxPerDay, tz);
  const previewStartShift = resize?.edge === "start" ? resize.days : 0;
  const previewSpanShift = resize?.edge === "finish" ? resize.days : (resize?.edge === "start" ? -resize.days : 0);
  const left = geo.left + previewStartShift * pxPerDay + dragDelta * pxPerDay;
  const width = Math.max(4, geo.width + previewSpanShift * pxPerDay);
  // Leaf = its own % complete; summary = weighted roll-up of its children.
  const pct = row.pct;
  const tone = statusTone(ms.status);
  const done = ms.status === "completed";
  // Completed leaves are locked (actuals) — no drag, nudge, or resize handles.
  const draggable = canEdit && !ms.isSummary && ms.status !== "completed";
  // MS Project milestones (zero-duration markers) render as a diamond, not a bar.
  const isMilestonePoint = (ms.attributes as Record<string, unknown> | null | undefined)?.milestone === "1";
  // If the bar is too narrow to hold its name (~6.2px per char + icon
  // padding), render the label OUTSIDE the bar to the right so the text
  // is never clipped. There's always horizontal room — the row scrolls.
  const labelFits = width >= ms.name.length * 6.2 + 22;

  // Summary tasks render as a slim bracket; leaves as a solid bar with
  // a progress fill. Milestones (zero-width spans) get a diamond.
  if (ms.isSummary || hasChildren) {
    const summaryResizable = canEdit;
    return (
      <div
        className={`absolute group/bar flex items-center transition-opacity ${dimmed ? "opacity-25" : ""} ${resize ? "z-20" : ""}`}
        style={{ top, left, width, height: ROW_H }}
        title={summaryResizable ? `${ms.name} - drag an end to extend/shorten the whole phase` : `${ms.name} - open details`}
      >
        <div className="relative w-full h-2 self-center mt-0 cursor-pointer" onClick={onOpenDetail}>
          {/* Phase bracket in the GROUP hue (caps mark its span). */}
          <div className={`absolute inset-0 rounded-full ${color.rail} opacity-70`} />
          <div className={`absolute -left-px -top-1 w-[3px] h-4 rounded-sm ${color.rail}`} />
          <div className={`absolute -right-px -top-1 w-[3px] h-4 rounded-sm ${color.rail}`} />
          {/* How much is done, in gray: done is quiet; red and amber are for what needs action. */}
          <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--color-text-muted)]" style={{ width: `${pct}%` }} />
        </div>
        {/* Edge handles — drag to proportionally stretch the whole subtree. */}
        {summaryResizable && (
          <>
            <span
              onPointerDown={onEdgeDown("start")} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp}
              title="Drag to start the phase earlier / later"
              className="absolute -left-1.5 top-0 bottom-0 w-3.5 pointer-coarse:w-6 pointer-coarse:-left-3 cursor-ew-resize opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 flex items-center justify-center"
            >
              <span className={`w-1.5 h-4 rounded ${color.rail} brightness-75 hover:brightness-50`} />
            </span>
            <span
              onPointerDown={onEdgeDown("finish")} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp}
              title="Drag to extend / shorten the phase finish"
              className="absolute -right-1.5 top-0 bottom-0 w-3.5 pointer-coarse:w-6 pointer-coarse:-right-3 cursor-ew-resize opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 flex items-center justify-center"
            >
              <span className={`w-1.5 h-4 rounded ${color.rail} brightness-75 hover:brightness-50`} />
            </span>
          </>
        )}
        {resize && (
          <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-caption font-medium bg-[var(--color-ink)] text-[var(--color-ink-fg)] px-1.5 py-0.5 rounded whitespace-nowrap shadow">
            {resize.days > 0 ? "+" : ""}{resize.days}d
          </span>
        )}
      </div>
    );
  }

  // Milestone marker — a diamond at the point date, with the label beside it.
  if (isMilestonePoint) {
    return (
      <div className={`absolute group/bar flex items-center gap-1.5 transition-opacity ${dimmed ? "opacity-25" : ""} ${onPath ? "z-10" : ""}`} style={{ top, left: left - 6, height: ROW_H }} title={`${ms.name} - milestone · ${fmtDateUTC(finish, tz)}`}>
        <button onClick={onOpenDetail} className="ui-hit relative shrink-0" aria-label={`Milestone ${ms.name}`}>
          <span className={`block w-3 h-3 rotate-45 border-2 border-[var(--color-surface)] shadow ${ms.status === "completed" ? "bg-[var(--color-text-faint)]" : onPath ? "bg-[var(--state-overdue)]" : "bg-[var(--color-text)]"}`} />
        </button>
        <span className="whitespace-nowrap text-caption font-medium text-[var(--color-text)] max-w-[200px] truncate bg-[var(--color-surface)]/80 rounded px-1">{ms.name}</span>
      </div>
    );
  }

  return (
    <div className={`absolute group/bar flex items-center transition-opacity ${dimmed ? "opacity-25" : ""} ${onPath ? "z-10" : ""}`} style={{ top: top + 6, left, width, height: ROW_H - 12 }}>
      {draggable && (
        <button onClick={() => onNudge(-1)} className="ui-hit absolute -left-5 pointer-coarse:-left-7 pointer-coarse:p-1.5 opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 p-0.5 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-opacity" title="Move back 1 day">
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      )}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={draggable ? { touchAction: "none" } : undefined}
        className={`relative w-full h-full rounded-md border ${tone.border} ${tone.bar} shadow-sm overflow-hidden ${draggable ? "cursor-grab active:cursor-grabbing" : ""} ${dragDelta !== 0 || resize ? "ring-2 ring-[var(--color-accent-ring)] z-20" : onPath ? "ring-2 ring-[var(--state-overdue)] ring-offset-1" : ""}`}
        title={`${ms.name}\n${fmtDateUTC(start, tz)} → ${fmtDateUTC(finish, tz)}${dragDelta ? `\nmove ${dragDelta > 0 ? "+" : ""}${dragDelta}d` : ""}${resize ? `\nresize ${resize.days > 0 ? "+" : ""}${resize.days}d` : ""}`}
      >
        {/* Group-hue cap on the left edge — a quiet identity marker that
            ties the leaf to its phase without overriding the status fill. */}
        <span className={`absolute left-0 top-0 bottom-0 w-1.5 ${color.rail} brightness-90`} aria-hidden />
        {/* Done: a quiet gray bar, its name in gray (one signal, not four). */}
        {!done && <div className="absolute inset-y-0 left-0 bg-white/35" style={{ width: `${pct}%` }} />}
        <div className="relative h-full flex items-center pl-2.5 pr-1.5 gap-1">
          {labelFits && <span className={`truncate text-caption font-medium ${tone.fg}`}>{ms.name}{resize ? ` (${spanDays + previewSpanShift}d)` : ""}</span>}
        </div>
        {/* Edge resize handles — only on leaves the user can edit. */}
        {draggable && (
          <>
            <span
              onPointerDown={onEdgeDown("start")} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp}
              title="Drag to change the start (duration)"
              className="absolute left-0 top-0 bottom-0 w-2 pointer-coarse:w-4 cursor-ew-resize opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 bg-white/40 hover:bg-white/70 border-r border-white/50"
            />
            <span
              onPointerDown={onEdgeDown("finish")} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp}
              title="Drag to change the finish (duration)"
              className="absolute right-0 top-0 bottom-0 w-2 pointer-coarse:w-4 cursor-ew-resize opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 bg-white/40 hover:bg-white/70 border-l border-white/50"
            />
          </>
        )}
      </div>
      {/* Narrow bar: label spills to the right. Constrained + backed by a
          translucent pill so long names can't sprawl across the canvas or
          visually merge with neighbouring rows' labels. */}
      {!labelFits && (
        <span
          className="absolute left-full ml-1.5 whitespace-nowrap text-caption font-medium text-[var(--color-text)] pointer-events-none max-w-[220px] truncate bg-[var(--color-surface)]/80 rounded px-1 shadow-sm"
          style={{ top: "50%", transform: "translateY(-50%)" }}
        >
          {ms.name}
        </span>
      )}
      {draggable && (
        <button onClick={() => onNudge(1)} className="ui-hit absolute -right-5 pointer-coarse:-right-7 pointer-coarse:p-1.5 opacity-0 group-hover/bar:opacity-100 pointer-coarse:opacity-100 p-0.5 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-opacity" title="Move forward 1 day">
          <ChevronRightIcon className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

// ─── Axis + gridlines ──────────────────────────────────────────

const DAY_ROW = 22, SHIFT_ROW = 16;

/** Three rows: the days on top; under them the shifts (Day ☀ / Night ☾ at
 *  the project's shift-change times) and, zoomed in, the hours. */
function Axis({ domain, pxPerDay, shiftTimes }: { domain: { start: Date; totalDays: number }; pxPerDay: number; shiftTimes: ShiftTimes }) {
  const tz = useScheduleTz();
  // Day labels: every day when there's room, else every N days plus the
  // anchors the eye looks for (first, last, 1st of the month).
  const step = pxPerDay >= 60 ? 1 : pxPerDay >= 34 ? 2 : pxPerDay >= 16 ? 7 : pxPerDay >= 8 ? 14 : 30;
  const firstDay = PAD_DAYS, lastDay = Math.max(firstDay, domain.totalDays - 1 - PAD_DAYS);
  const anchors = new Set<number>([firstDay, lastDay]);
  for (let d = 0; d < domain.totalDays; d++) {
    if (wallClock(addDaysUTC(domain.start, d, tz).getTime(), tz).day === 1) anchors.add(d);
  }
  const minGapDays = Math.max(1, Math.ceil(30 / pxPerDay));
  const days = new Set<number>(anchors);
  for (let d = 0; d < domain.totalDays; d += step) {
    if ([...anchors].some((a) => Math.abs(a - d) < minGapDays)) continue;
    days.add(d);
  }
  const fmt: Intl.DateTimeFormatOptions = pxPerDay >= 110 ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric" };
  const ticks = [...days].sort((a, b) => a - b).map((d) => {
    const date = addDaysUTC(domain.start, d, tz);
    const monthStart = wallClock(date.getTime(), tz).day === 1;
    return { d, x: d * pxPerDay, anchor: anchors.has(d), label: step >= 28 && monthStart ? fmtInTz(date, tz, { month: "short", year: "2-digit" }) : fmtInTz(date, tz, fmt) };
  });
  // Shift bands and hours, once a day is wide enough to read them.
  const showShifts = pxPerDay >= 48;
  const hStep = hourStep(pxPerDay);
  const bands: Array<{ x: number; w: number; night: boolean; label: string }> = [];
  const hours: Array<{ x: number; label: string }> = [];
  if (showShifts) {
    const [dh, dm] = shiftTimes.dayStart.split(":").map(Number);
    const [nh, nm] = shiftTimes.nightStart.split(":").map(Number);
    const dayAt = ((dh || 0) * 60 + (dm || 0)) / 1440, nightAt = ((nh || 0) * 60 + (nm || 0)) / 1440;
    for (let d = -1; d < domain.totalDays; d++) {
      const dayX = (d + dayAt) * pxPerDay, nightX = (d + nightAt) * pxPerDay;
      bands.push({ x: dayX, w: nightX - dayX, night: false, label: shiftTimes.dayStart });
      bands.push({ x: nightX, w: (d + 1 + dayAt) * pxPerDay - nightX, night: true, label: shiftTimes.nightStart });
    }
    if (hStep) {
      for (let d = 0; d < domain.totalDays; d++) {
        for (let h = hStep; h < 24; h += hStep) {
          const x = (d + h / 24) * pxPerDay;
          hours.push({ x, label: `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}` });
        }
      }
    }
  }
  return (
    <div className="sticky top-0 z-10 bg-[var(--color-surface)]/95 backdrop-blur border-b border-[var(--color-border)] overflow-hidden" style={{ height: AXIS_H }}>
      {/* Days */}
      <div className="absolute inset-x-0 top-0" style={{ height: showShifts ? DAY_ROW : AXIS_H }}>
        {ticks.map((t) => (
          <div key={t.d} className="absolute top-0 bottom-0 flex items-center" style={{ left: t.x, width: step === 1 ? pxPerDay : undefined }}>
            <div className="absolute top-0 bottom-0 left-0 w-px bg-[var(--color-border-strong)]" />
            <span className={`pl-1.5 text-caption whitespace-nowrap ${t.anchor || step === 1 ? "font-medium text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{t.label}</span>
          </div>
        ))}
      </div>
      {/* Shifts + hours */}
      {showShifts && (
        <div className="absolute inset-x-0 bottom-0 border-t border-[var(--color-border)]" style={{ height: AXIS_H - DAY_ROW }}>
          {bands.map((b, i) => (
            <div key={i} className={`absolute top-0 flex items-center gap-1 overflow-hidden border-b border-[var(--color-border)] ${b.night ? "bg-[var(--color-surface-2)] text-[var(--color-text)]" : "bg-[var(--color-surface)] text-[var(--color-text-muted)]"}`}
              style={{ left: b.x, width: b.w, height: SHIFT_ROW }} title={`${b.night ? "Night" : "Day"} shift from ${clock12(b.label)}`}>
              <div className="absolute top-0 bottom-0 left-0 w-px bg-[var(--color-border-strong)]" />
              <span className="pl-1 text-caption font-medium whitespace-nowrap">{b.night ? "☾" : "☀"}{pxPerDay >= 110 ? ` ${b.night ? "Night" : "Day"} ${clock12(b.label)}` : ""}</span>
            </div>
          ))}
          {hours.map((h, i) => (
            <div key={`h${i}`} className="absolute bottom-0" style={{ left: h.x }}>
              <div className="absolute bottom-0 w-px h-1.5 bg-[var(--color-border-control)]" />
              <span className="absolute bottom-1.5 -translate-x-1/2 text-caption leading-none tabular-nums text-[var(--color-text-muted)] whitespace-nowrap">{h.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Day lines, night shifts shaded, and hour lines when zoomed in. */
function Gridlines({ domain, pxPerDay, rowCount, shiftTimes }: { domain: { start: Date; totalDays: number }; pxPerDay: number; rowCount: number; shiftTimes: ShiftTimes }) {
  const tz = useScheduleTz();
  const step = pxPerDay >= 60 ? 1 : pxPerDay >= 34 ? 2 : pxPerDay >= 16 ? 7 : pxPerDay >= 8 ? 14 : 30;
  const lines: React.ReactNode[] = [];
  const showShifts = pxPerDay >= 48;
  if (showShifts) {
    const [dh, dm] = shiftTimes.dayStart.split(":").map(Number);
    const [nh, nm] = shiftTimes.nightStart.split(":").map(Number);
    const dayAt = ((dh || 0) * 60 + (dm || 0)) / 1440, nightAt = ((nh || 0) * 60 + (nm || 0)) / 1440;
    for (let d = -1; d < domain.totalDays; d++) {
      const nx = (d + nightAt) * pxPerDay;
      lines.push(<div key={`n${d}`} className="absolute top-0 bottom-0 bg-[var(--color-surface-2)]" style={{ left: nx, width: (d + 1 + dayAt) * pxPerDay - nx }} />);
    }
    const hStep = hourStep(pxPerDay);
    if (hStep && hStep <= 3) {
      for (let d = 0; d < domain.totalDays; d++) for (let h = hStep; h < 24; h += hStep) {
        lines.push(<div key={`h${d}-${h}`} className="absolute top-0 bottom-0 w-px bg-[var(--color-surface-2)]" style={{ left: (d + h / 24) * pxPerDay }} />);
      }
    }
  }
  for (let d = 0; d < domain.totalDays; d += step) {
    const date = addDaysUTC(domain.start, d, tz);
    const weekend = !showShifts && pxPerDay >= 12 && [0, 6].includes(dayOfWeek(date.getTime(), tz));
    lines.push(
      <div key={d} className={`absolute top-0 bottom-0 ${weekend ? "bg-[var(--color-surface-2)]" : ""}`} style={{ left: d * pxPerDay, width: step * pxPerDay }}>
        <div className={`absolute top-0 bottom-0 left-0 w-px ${showShifts ? "bg-[var(--color-border-strong)]" : "bg-[var(--color-surface-2)]"}`} />
      </div>,
    );
  }
  return <div className="absolute pointer-events-none overflow-hidden" style={{ top: AXIS_H, left: 0, right: 0, height: rowCount * ROW_H }}>{lines}</div>;
}

// ─── Dependency arrows (finish-to-start connectors) ─────────────

function DependencyArrows({ rows, byId, domain, pxPerDay, spanOf }: {
  rows: ViewRow[];
  byId: Map<string, Milestone>;
  domain: { start: Date; end: Date; totalDays: number };
  pxPerDay: number;
  spanOf: (m: Milestone) => { start: number; finish: number };
}) {
  const tz = useScheduleTz();
  const indexById = new Map<string, number>();
  rows.forEach((r, i) => { if (!isFold(r) && r.ms.id) indexById.set(r.ms.id, i); });
  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;

  // Only task rows are indexed, so every index here is one.
  const geom = (i: number) => {
    const ms = (rows[i] as FlatRow).ms;
    const sp = spanOf(ms);
    const g = barGeometry(sp.start, sp.finish, domain.start.getTime(), pxPerDay, tz);
    return {
      leftX: g.left,
      rightX: g.left + g.width,
      midY: AXIS_H + i * ROW_H + ROW_H / 2,
    };
  };

  // Walk EVERY milestone's links (not just the visible rows) and snap each
  // endpoint to its nearest on-screen row. That keeps a dependency drawn even
  // when the predecessor or successor is hidden inside a collapsed phase — the
  // arrow just connects the phase bars instead of vanishing. Dedupe so several
  // leaves collapsing onto the same pair of phases don't stack identical arrows.
  const drawn = new Set<string>();
  const paths: React.ReactNode[] = [];
  for (const succMs of byId.values()) {
    if (!succMs.id) continue;
    const si = resolveVisibleDepIndex(succMs.id, indexById, parentOf);
    if (si === undefined) continue;
    for (const predId of succMs.dependsOn ?? []) {
      const pi = resolveVisibleDepIndex(predId, indexById, parentOf);
      if (pi === undefined || pi === si) continue; // off-screen, or both collapsed into one row
      const key = `${pi}->${si}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      const pred = geom(pi);
      const succ = geom(si);
      // Elbow connector from the end the link ties: finish-to-start leaves
      // the predecessor's finish into the successor's start; start-to-start
      // leaves its start; finish-to-finish ends at the successor's finish.
      const type = linkOf(succMs.linkTypes, predId).type;
      const fromStart = type === "SS" || type === "SF", toFinish = type === "FF" || type === "SF";
      const x1 = fromStart ? pred.leftX : pred.rightX, y1 = pred.midY;
      const x2 = toFinish ? succ.rightX : succ.leftX, y2 = succ.midY;
      const outX = fromStart ? x1 - 7 : x1 + 7;
      const d = `M ${x1} ${y1} L ${outX} ${y1} L ${outX} ${y2} L ${x2} ${y2}`;
      paths.push(
        <path
          key={key}
          d={d}
          fill="none"
          stroke="#6366f1"
          strokeWidth={1.5}
          strokeOpacity={0.55}
          markerEnd="url(#dep-arrowhead)"
        />,
      );
    }
  }

  if (paths.length === 0) return null;
  return (
    <svg
      className="absolute pointer-events-none z-0"
      style={{ top: 0, left: 0, width: "100%", height: AXIS_H + rows.length * ROW_H, overflow: "visible" }}
      aria-hidden
    >
      <defs>
        <marker id="dep-arrowhead" markerWidth="7" markerHeight="7" refX="5.5" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill="#6366f1" fillOpacity="0.7" />
        </marker>
      </defs>
      {paths}
    </svg>
  );
}

// ─── Status affordances ────────────────────────────────────────

function Legend() {
  const entries: Array<[MilestoneStatus, string]> = [
    ["planned", "Planned"], ["in_progress", "In progress"], ["completed", "Done"], ["on_hold", "On hold"], ["blocked", "Blocked"], ["missed", "Missed"],
  ];
  return (
    <div className="px-3 sm:px-4 py-2.5 border-t border-[var(--color-border)] bg-[var(--color-surface)] space-y-1.5">
      {/* Status colours */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-body font-medium text-[var(--color-text-muted)]">Status</span>
        {entries.map(([s, label]) => (
          <span key={s} className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]">
            <span className={`w-2.5 h-2.5 rounded-sm border ${statusTone(s).bar} ${statusTone(s).border}`} /> {label}
          </span>
        ))}
      </div>
      {/* Symbol key — what the shapes mean (MS-Project-style vocabulary). */}
      <div className="flex items-center gap-3.5 flex-wrap">
        <span className="text-body font-medium text-[var(--color-text-muted)]">Symbols</span>
        <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]" title="A task; the lighter fill shows % complete">
          <span className="relative w-7 h-2.5 rounded bg-[var(--color-text-muted)] overflow-hidden"><span className="absolute inset-y-0 left-0 bg-white/40" style={{ width: "55%" }} /></span> Task (fill = % done)
        </span>
        <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]" title="A summary / phase that rolls up its children">
          <span className="relative w-7 flex items-center"><span className="h-1 w-full rounded-full bg-[var(--color-border-control)]" /><span className="absolute -left-px w-[3px] h-3 rounded-sm bg-[var(--color-border-control)]" /><span className="absolute -right-px w-[3px] h-3 rounded-sm bg-[var(--color-border-control)]" /></span> Phase / summary
        </span>
        <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]" title="A milestone: a zero-duration marker">
          <span className="w-2.5 h-2.5 rotate-45 bg-[var(--color-text)] border border-[var(--color-surface)]" /> Milestone
        </span>
        <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]" title="On the critical path: drives the finish date">
          <span className="w-3 h-2.5 rounded-sm bg-[var(--color-border-strong)] ring-2 ring-[var(--state-overdue)] ring-offset-1" /> Critical path
        </span>
        <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]" title="Finish-to-start dependency between linked tasks">
          <svg width="22" height="10" className="overflow-visible"><path d="M1 2 L11 2 L11 8 L20 8" fill="none" stroke="#6366f1" strokeWidth="1.5" /><path d="M16 5 L20 8 L16 11" fill="none" stroke="#6366f1" strokeWidth="1.5" /></svg> Dependency
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-caption text-[var(--color-text-faint)]">
        <Info className="w-3 h-3" /> Drag a bar or ◀ ▶ to reschedule · click the dot for status ·
        <kbd className="px-1 rounded bg-[var(--color-surface)] border border-[var(--color-border-strong)] font-display tabular-nums">↑↓</kbd> navigate
        <kbd className="px-1 rounded bg-[var(--color-surface)] border border-[var(--color-border-strong)] font-display tabular-nums">←→</kbd> move
        <kbd className="px-1 rounded bg-[var(--color-surface)] border border-[var(--color-border-strong)] font-display tabular-nums">↵</kbd> open
      </div>
    </div>
  );
}

// ─── Group modal ───────────────────────────────────────────────

/** Escape closes a dialog, as its X does (not while it's saving). */
function useEscapeClose(onClose: () => void, busy: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);
}

function GroupTasksModal({
  orgId, projectId, actorUserId, actorUserName, actorUserEmail, actorUserRole,
  childIds, childNames, existingParents, onClose, onDone,
}: {
  orgId: string; projectId: string;
  actorUserId: string; actorUserName?: string; actorUserEmail?: string; actorUserRole?: string;
  childIds: string[]; childNames: string[]; existingParents: Milestone[];
  onClose: () => void; onDone: () => void;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [existingId, setExistingId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscapeClose(onClose, busy);
  const canSubmit = mode === "new" ? !!name.trim() : !!existingId;

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const res = await groupTasksUnderParent({
        orgId, projectId,
        parentName: mode === "new" ? name.trim() : undefined,
        parentId: mode === "existing" ? existingId : undefined,
        childIds, actorUserId, actorUserName, actorUserEmail, actorUserRole,
      });
      if (res.errors.length > 0) setError(res.errors.join(" · "));
      else onDone();
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-[var(--color-ink)]/55 backdrop-blur-sm animate-in fade-in flex items-start sm:items-center justify-center overflow-y-auto p-4">
      <div className="w-full max-w-md bg-[var(--color-surface)] rounded-2xl shadow-2xl ring-1 ring-[var(--color-border)] overflow-hidden animate-in fade-in zoom-in-95">
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--color-surface-2)] text-[var(--color-text)] flex items-center justify-center"><FolderPlus className="w-4 h-4" /></div>
          <div className="flex-1 min-w-0">
            <h2 className="text-reading font-medium text-[var(--color-text)]">Group under a parent</h2>
            <div className="text-caption text-[var(--color-text-muted)]">{childIds.length} task{childIds.length === 1 ? "" : "s"} selected</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="ui-hit p-1.5 rounded hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)]"><XIcon className="w-4 h-4" /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="inline-flex items-center bg-[var(--color-surface-2)] rounded-md p-0.5 gap-0.5">
            {(["new", "existing"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`px-3 py-1 pointer-coarse:min-h-11 rounded text-caption font-medium transition-colors ${mode === m ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
                {m === "new" ? "Create new" : "Use existing"}
              </button>
            ))}
          </div>
          {mode === "new" ? (
            <input value={name} onChange={(e) => setName(e.target.value)} aria-label="New parent name" placeholder='e.g. "Phase 2: Tear Down"' autoFocus className="w-full px-3 py-2 text-body border border-[var(--color-border-strong)] rounded-md" />
          ) : existingParents.length === 0 ? (
            <div className="text-caption text-[var(--color-text-muted)] italic">No existing parents. Create a new one.</div>
          ) : (
            <Select value={existingId} onChange={(e) => setExistingId(e.target.value)} aria-label="Existing parent">
              <option value="">- pick a parent -</option>
              {existingParents.map((p) => <option key={p.id} value={p.id ?? ""}>{p.name}</option>)}
            </Select>
          )}
          <div className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)] p-2.5 max-h-32 overflow-y-auto">
            <ul className="space-y-0.5">
              {childNames.slice(0, 12).map((n, i) => <li key={i} className="text-caption text-[var(--color-text)] truncate">{n}</li>)}
              {childNames.length > 12 && <li className="text-caption text-[var(--color-text-muted)] italic">+{childNames.length - 12} more</li>}
            </ul>
          </div>
          {error && <div role="alert" className="text-caption text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{error}</span></div>}
        </div>
        <div className="px-5 py-3 border-t border-[var(--color-border)] flex items-center justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="text-body text-[var(--color-text-muted)] hover:text-[var(--color-text)] px-3 py-1.5 transition-colors">Cancel</button>
          <button onClick={submit} disabled={!canSubmit || busy} className="inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-accent-fg)] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] px-4 py-2 rounded-md disabled:opacity-40 transition-colors">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderPlus className="w-4 h-4" />} {busy ? "Grouping" : "Group"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Duration modal ────────────────────────────────────────────

function SetDurationModal({ task, actorUserId, onClose, onDone }: { task: Milestone; actorUserId: string; onClose: () => void; onDone: () => void }) {
  const tz = useScheduleTz();
  const finishAt = finishMs(task);
  const finish = new Date(finishAt);
  const startAt = task.plannedStartAt ? Date.parse(task.plannedStartAt as string) : finishAt;
  // Work planned by the clock is sized in hours; date-only work in days.
  const timed = hasTimeOfDay(startAt, tz) || hasTimeOfDay(finishAt, tz);
  const [unit, setUnit] = useState<"hours" | "days">(timed ? "hours" : "days");
  const current = unit === "hours"
    ? Math.max(0.25, Math.round(((finishAt - startAt) / 3_600_000) * 4) / 4)
    : Math.max(1, dayDiff(new Date(startAt), finish, tz) + 1);
  const [value, setValue] = useState<number>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscapeClose(onClose, busy);
  const days = value;

  const submit = async () => {
    if (!task.id) return;
    setBusy(true); setError(null);
    try {
      const res = await setTaskDuration(unit === "hours"
        ? { id: task.id, hours: value, timeZone: tz, actorUserId }
        : { id: task.id, days: Math.round(value), timeZone: tz, actorUserId });
      if (!res.ok) setError(res.error ?? "Couldn't set duration");
      else onDone();
    } catch (e) { setError(`Couldn't set duration: ${sayError(e)}`); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-[var(--color-ink)]/55 backdrop-blur-sm animate-in fade-in flex items-start sm:items-center justify-center overflow-y-auto p-4">
      <div className="w-full max-w-sm bg-[var(--color-surface)] rounded-2xl shadow-2xl ring-1 ring-[var(--color-border)] overflow-hidden animate-in fade-in zoom-in-95">
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--color-surface-2)] text-[var(--color-text)] flex items-center justify-center"><CalendarRange className="w-4 h-4" /></div>
          <div className="flex-1 min-w-0">
            <h2 className="text-reading font-medium text-[var(--color-text)] truncate">Set duration</h2>
            <div className="text-caption text-[var(--color-text-muted)] truncate">{task.name}</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="ui-hit p-1.5 rounded hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)]"><XIcon className="w-4 h-4" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-caption font-medium text-[var(--color-text-muted)]">How long it runs</label>
            <div className="inline-flex rounded-md bg-[var(--color-surface-2)] p-0.5 text-caption font-medium">
              {(["hours", "days"] as const).map((u) => (
                <button key={u} onClick={() => { setUnit(u); setValue(u === "hours" ? Math.max(0.25, Math.round(((finishAt - startAt) / 3_600_000) * 4) / 4) : Math.max(1, dayDiff(new Date(startAt), finish, tz) + 1)); }}
                  className={`px-2 py-0.5 pointer-coarse:min-h-11 rounded ${unit === u ? "bg-[var(--color-surface)] shadow-sm text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{u}</button>
              ))}
            </div>
          </div>
          <input type="number" inputMode="decimal" aria-label={`Duration in ${unit}`} min={unit === "hours" ? 0.25 : 1} max={unit === "hours" ? 2000 : 365} step={unit === "hours" ? 0.25 : 1} value={value}
            onChange={(e) => { const v = Number(e.target.value); setValue(Number.isFinite(v) && v > 0 ? v : unit === "hours" ? 0.25 : 1); }}
            className="w-full px-3 py-2 text-body border border-[var(--color-border-strong)] rounded-md" />
          <div className="text-caption text-[var(--color-text-muted)]">
            Keeps its finish, <b>{fmtInTz(finishAt, tz, { weekday: "short", month: "short", day: "numeric", ...(timed ? { hour: "numeric", minute: "2-digit", hour12: true } : {}) })}</b>;
            {unit === "hours" ? ` starts ${value} h before it.` : days > 1 ? ` starts ${Math.round(days) - 1} day${Math.round(days) - 1 === 1 ? "" : "s"} earlier.` : " a single-day task."}
          </div>
          {error && <div role="alert" className="text-caption text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{error}</span></div>}
        </div>
        <div className="px-5 py-3 border-t border-[var(--color-border)] flex items-center justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="text-body text-[var(--color-text-muted)] hover:text-[var(--color-text)] px-3 py-1.5 transition-colors">Cancel</button>
          <button onClick={submit} disabled={busy} className="inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-accent-fg)] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] px-4 py-2 rounded-md disabled:opacity-40 transition-colors">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarRange className="w-4 h-4" />} {busy ? "Applying" : "Apply"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────

/** "7:00 PM" for "19:00". */
function clock12(hm: string): string { const [h, m] = hm.split(":").map(Number); return `${(h || 0) % 12 || 12}:${String(m || 0).padStart(2, "0")} ${(h || 0) < 12 ? "AM" : "PM"}`; }

function statusTone(status: MilestoneStatus): { bar: string; border: string; dotBg: string; dotBorder: string; fg: string } {
  // A bar's label must read on its fill (4.5:1, both themes): solid dark
  // fill with white words for work under way; a light tint of the status
  // color with a strong edge and dark words for the rest.
  const tint = (v: string) => `bg-[color-mix(in_srgb,var(${v})_20%,var(--color-surface))]`;
  switch (status) {
    // Done is quiet gray on the timeline, so late and open work stands out.
    case "completed":   return { bar: "bg-[var(--color-surface-2)]", border: "border-[var(--color-border-strong)]", dotBg: "bg-[var(--color-text-faint)]", dotBorder: "border-[var(--color-text-faint)]", fg: "text-[var(--color-text-muted)]" };
    case "in_progress": return { bar: "bg-[#475569] dark:bg-[#64748b]", border: "border-[#334155] dark:border-[#94a3b8]", dotBg: "bg-[#475569] dark:bg-[#64748b]", dotBorder: "border-[#334155] dark:border-[#94a3b8]", fg: "text-white" };
    case "blocked":
    case "missed":      return { bar: tint("--state-overdue"), border: "border-2 border-[var(--state-overdue)]", dotBg: "bg-[var(--state-overdue)]", dotBorder: "border-[var(--state-overdue)]", fg: "text-[var(--color-text)]" };
    case "on_hold":     return { bar: tint("--state-held"), border: "border-2 border-[var(--state-held)]", dotBg: "bg-[var(--state-held)]", dotBorder: "border-[var(--state-held)]", fg: "text-[var(--color-text)]" };
    default:            return { bar: tint("--color-text-faint"), border: "border-[var(--color-border-control)]", dotBg: "bg-[var(--color-surface)]", dotBorder: "border-[var(--color-border-strong)]", fg: "text-[var(--color-text)]" };
  }
}

// All schedule math runs in the PLANT's zone (the project timezone, via
// useScheduleTz) so every viewer sees the same day boundaries on the axis.
function startOfDayUTC(d: Date, tz: string): Date { return new Date(startOfDayTz(d.getTime(), tz)); }
function addDaysUTC(d: Date, n: number, tz: string): Date { return new Date(addDaysTz(d.getTime(), n, tz)); }
function dayDiff(a: Date, b: Date, tz: string): number { return dayDiffTz(a.getTime(), b.getTime(), tz); }
// Dates arrive as strings, Dates or epoch numbers — read them all.
function startMs(m: Milestone): number { return timedStart(m); }
function finishMs(m: Milestone): number { return timedFinish(m); }

function wbsCompare(a?: string | null, b?: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const pa = a.split("."), pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number(pa[i]), y = Number(pb[i]);
    const xn = Number.isFinite(x), yn = Number.isFinite(y);
    if (xn && yn) { if (x !== y) return x - y; }
    else { const c = (pa[i] ?? "").localeCompare(pb[i] ?? ""); if (c) return c; }
  }
  return 0;
}


// Human labels are formatted in the plant's zone, the same zone the
// timeline geometry runs in, so the date printed under a task matches the
// axis tick it sits on for every viewer.
function fmtDateUTC(d: Date, tz: string): string {
  return fmtInTz(d, tz, { year: "numeric", month: "numeric", day: "numeric" });
}
