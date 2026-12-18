"use client";

// The step-out editor: page 2 of the package, written beside what the job
// is. On the left (a band on top on a phone): the equipment's photo from
// the cover, each work order's words cut into what it asks for (ticked as
// a step covers it, so nothing is missed) and the package's drawings. On
// the right: the job's facts and conditions, then the steps by phase, and
// one bar that adds a step fast (phase, what's done, the crew by craft,
// hours; Enter adds, the crew and hours stay for the next one). Every total
// shows two counts, each named: hours on the clock, and man-hours.
// Save keeps it on the package; the page prints from it (lib/packagePdf).

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, CornerDownRight, Eye, GitFork, GripVertical, ImageOff, Minus, Plus, Trash2, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { ErrorNote } from "@/components/ui/ErrorNote";
import SignedImg from "@/components/assets/SignedImg";
import { field as fieldCls, label as labelCls } from "@/components/admin/kit";
import { sayError } from "@/components/projects/sayError";
import PackagePdfView, { type ShownPdf } from "@/components/projects/packages/PackagePdfView";
import { sayPackagesChanged, updatePackage, type PackageNav, type WoPackage } from "@/lib/woPackages";
import PackageNavBar from "@/components/projects/packages/PackageNavBar";
import TypedPicks from "@/components/ui/TypedPicks";
import { stepOutPdf, type PackMeta } from "@/lib/packagePdf";
import CrewNames, { type CrewNaming } from "@/components/projects/packages/CrewNames";
import {
  APP_CRAFTS, COMMON_STEPS, PEOPLE_COUNTED, crewLine, crewWords, hoursWord, newStepId, orderedSteps, phasesFor, phraseCovered, scopePhrases, stepHours,
  STEP_OUT_FACTS, byCraftLabel, craftCode, craftHours, crewAndHours, crewCount, crewShown, isDecision, liftingWords, peopleWord, stepClock, stepOutShown, stepOutTotals, stepOutWithDefaults, stepPlan, stepsUsedElsewhere, totalsWords,
  type CraftName, type DecisionOption, type JobStep, type OtherCondition, type StepOut, type StepPhase,
} from "@/lib/stepOut";
import type { ScopeWO } from "@/lib/woIntake";
import type { ProjectType } from "@/lib/projectType";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** The crafts shown before "More crafts": the list's first six. */
const MAIN = 6;
/** A count stays with its word when a crew wraps ("2 RIG", never "2" then "RIG"). */
const held = (s: string) => s.replace(/(\d) (?=\S)/g, "$1\u00a0");
/** A step or question is one line of text, however it's typed or pasted. */
const oneLine = (v: string) => v.replace(/\s*\n+\s*/g, " ");

/** What the app already knows for the job's facts. Each can arrive after
 *  the page opens (a read still on its way): it fills its box only while
 *  that box is blank and nobody has typed in it. */
export interface StepOutKnown {
  /** The unit the work is on ("Crude Unit (20)"): lib/stepOutKnown. */
  unit?: string;
  /** The person signed in: the estimator of a step-out they are writing. */
  estimator?: string;
  /** The drawing the job starts with, by its number as the print names it:
   *  the package's first, else the equipment's one drawing on file. */
  drawing?: string;
  /** True when that drawing is one of the package's own: the print names it without a save. */
  drawingInPackage?: boolean;
  /** Drawings to pick from in the Drawing box, by number: the package's, then the equipment's on file. */
  drawingChoices?: string[];
}

/** The facts the app fills in, as they're said back ("Filled in for you: unit, drawing"). */
const FILLED: Array<[keyof StepOut & ("unit" | "equipmentNo" | "drawingNo" | "opsSystem" | "estimator"), string]> = [
  ["unit", "unit"], ["equipmentNo", "equipment"], ["drawingNo", "drawing"], ["opsSystem", "operations system"], ["estimator", "estimator"],
];

export default function StepOutEditor({ orgId, projectId, pkg, group, drawings, known, drawingsHelp, coverPhoto, others, meta, projectType, actorEmail, canEdit, onClose, nav, naming }: {
  orgId: string; projectId: string; pkg: WoPackage;
  /** The names the crafts go by (the project's own, else the site's), and
   *  how they're changed. Left out: the app's names, not changed here. */
  naming?: CrewNaming;
  /** The package's work orders as the list has them. */
  group: ScopeWO[];
  /** The package's drawings, by their names. */
  drawings: string[];
  known?: StepOutKnown;
  /** Under the facts: the equipment's drawings, offered to the package and
   *  the library right here (the builder's own pieces; null for a viewer). */
  drawingsHelp?: React.ReactNode;
  /** The equipment's photo on the cover (storage path), when there is one. */
  coverPhoto: { path: string; title: string } | null;
  /** The project's other step-outs: their steps are offered as you type. */
  others: Array<StepOut | undefined>;
  meta: PackMeta;
  /** The kind of project: the phases are named for it (PRE, TAR, POST for a turnaround; PRE, JOB, POST otherwise). */
  projectType: ProjectType;
  actorEmail?: string;
  canEdit: boolean;
  onClose: () => void;
  /** The step-outs before and after this one in the list as filtered. */
  nav?: PackageNav | null;
}) {
  const editable = canEdit && pkg.status !== "filed";
  // The estimator is whoever writes it: the person signed in, for a
  // step-out not saved yet or last saved by them. Never someone only
  // looking, and never over another person's saved step-out.
  // (Read once, as it opened: saving someone else's step-out doesn't turn
  // it into yours half way through and drop your name in the box.)
  const [wasMine] = useState(() => !pkg.stepOut?.updatedAt || (!!actorEmail && pkg.stepOut.updatedBy === actorEmail));
  const mine = editable && wasMine ? known?.estimator : undefined;
  const drawing = known?.drawing ?? drawings[0];
  // What was saved or typed, with the work orders' own words where blank.
  const start = useMemo(() => stepOutWithDefaults(pkg.stepOut, { equipment: pkg.equipment, description: pkg.description, group }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [typed, setSo] = useState<StepOut>(start);
  // The boxes a person has typed in: the app never fills those again.
  const [touched, setTouched] = useState<ReadonlySet<keyof StepOut>>(() => new Set());
  // What the app knows shows in a box nobody has typed in while it's
  // blank: the unit, the drawing, the name. It can come after the page
  // opened (a drawing just added, the unit just read) and still land.
  // Like the other defaults, it isn't a change to save on its own.
  const so = useMemo<StepOut>(() => {
    // (A box someone emptied on purpose and saved stays empty.)
    const fill = (k: "unit" | "drawingNo" | "estimator", v: string | undefined) => (v && !touched.has(k) && !typed[k]?.trim() && !typed.blank?.includes(k) ? v : typed[k]);
    return { ...typed, unit: fill("unit", known?.unit), drawingNo: fill("drawingNo", drawing), estimator: fill("estimator", mine) };
  }, [typed, touched, known?.unit, drawing, mine]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(pkg.stepOut?.updatedAt ?? null);
  const [err, setErr] = useState<string | null>(null);
  // Leaving with changes not saved: where to (closing, or another package's step-out).
  const [leaving, setLeaving] = useState<null | { then: () => void; to?: string }>(null);
  const [preview, setPreview] = useState<ShownPdf | null>(null);
  const [removed, setRemoved] = useState<{ words: string; steps: JobStep[] } | null>(null);
  const [factsOpen, setFactsOpen] = useState(!pkg.stepOut);
  const [ctxOpen, setCtxOpen] = useState(true);
  const [crewOpen, setCrewOpen] = useState<string | null>(null);
  // The crafts by the names in force: a step keeps each person's craft by
  // its key, the screen and the page show its name.
  const crafts = naming?.list ?? APP_CRAFTS;
  const [namesOpen, setNamesOpen] = useState(false);
  const named = (crew: string[] | undefined) => crewShown(crew, crafts);

  // On a phone the job's details fold into a band over the steps.
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    setCtxOpen(m.matches);
  }, []);

  const change = (fn: (s: StepOut) => StepOut) => { setSo(fn); setDirty(true); setErr(null); };
  const set = <K extends keyof StepOut>(k: K, v: StepOut[K]) => { setTouched((t) => (t.has(k) ? t : new Set(t).add(k))); change((s) => ({ ...s, [k]: v })); };
  // The facts on screen that the app filled in and nobody has typed over
  // or saved yet: said under them, so a guess never passes as checked.
  const choices = [...new Set(known?.drawingChoices ?? drawings)];
  const appFilled = editable ? FILLED.filter(([k]) => so[k]?.trim() && !pkg.stepOut?.[k]?.trim() && !touched.has(k)).map(([, word]) => word) : [];
  // Of those, the ones the printed package doesn't have until Save: the
  // print works out the unit and names the package's own drawing itself,
  // never the estimator, nor a drawing that is only on file.
  const waits = editable ? [
    so.drawingNo?.trim() && !pkg.stepOut?.drawingNo?.trim() && !touched.has("drawingNo") && !known?.drawingInPackage ? "the drawing" : "",
    so.estimator?.trim() && !pkg.stepOut?.estimator?.trim() && !touched.has("estimator") ? "the estimator" : "",
  ].filter(Boolean) : [];
  const setStep = (id: string, patch: Partial<JobStep>) => change((s) => ({ ...s, steps: s.steps.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  // An "Other" condition: changed, added (the blank one, once it's named) or removed (null).
  // The blank one keeps its id once it's named, so typing in it never loses its place.
  const [blankId] = useState(newStepId);
  const setOther = (id: string, patch: Partial<OtherCondition> | null) => change((s) => {
    const list = s.otherConditions ?? [];
    if (patch === null) return { ...s, otherConditions: list.filter((c) => c.id !== id) };
    if (!list.some((c) => c.id === id)) return { ...s, otherConditions: [...list, { id, name: "", needed: null, ...patch }] };
    return { ...s, otherConditions: list.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
  });

  // The facts emptied on purpose: they stay empty, here and on the print
  // (the look at the page before Save carries them too).
  const emptied = STEP_OUT_FACTS.filter((k) => !so[k]?.trim() && (touched.has(k) || !!typed.blank?.includes(k)));

  const save = async (): Promise<boolean> => {
    setSaving(true); setErr(null);
    try {
      const at = new Date().toISOString();
      const kept = so.steps.filter((x) => x.task.trim());
      const ways = new Map(kept.filter(isDecision).map((d) => [d.id, new Set((d.options ?? []).map((o) => o.id))]));
      const clean: StepOut = {
        ...so,
        steps: kept.map((x) => {
          const t: JobStep = { ...x, task: x.task.trim() };
          if (isDecision(t)) t.options = (t.options ?? []).map((o, i) => ({ ...o, word: o.word.trim() || `Way ${i + 1}` }));
          if (t.path && !ways.get(t.path.decision)?.has(t.path.option)) delete t.path;
          if (!t.maybe) delete t.why;
          return t;
        }),
        otherConditions: (so.otherConditions ?? []).filter((c) => c.name.trim()).map((c) => ({ ...c, name: c.name.trim() })),
        blank: emptied,
        updatedAt: at, updatedBy: actorEmail ?? "",
      };
      await updatePackage(orgId, projectId, pkg.key, (p) => ({ ...p, stepOut: clean }));
      sayPackagesChanged(projectId);
      setSo(clean); setDirty(false); setSavedAt(at);
      return true;
    } catch (e) { setErr(sayError(e)); return false; }
    finally { setSaving(false); }
  };
  const close = () => { if (dirty) setLeaving({ then: onClose }); else onClose(); };
  const goTo = (to: { key: string; label: string }) => {
    if (!nav) return;
    const then = () => nav.go(to.key);
    if (dirty) setLeaving({ then, to: to.label }); else then();
  };
  const look = async () => {
    try {
      const pdf = await stepOutPdf({ ...meta, projectType }, stepOutShown({ ...so, blank: emptied }, crafts));
      setPreview({ pdf, fileName: `Step-out ${meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment}.pdf`, title: meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment, kicker: dirty || waits.length ? "Step-out · page 2 · as it prints once saved" : "Step-out · page 2 · as it prints" });
    } catch (e) { setErr(sayError(e)); }
  };

  // ── The add bar ──
  const PHASES = phasesFor(projectType);
  const lastPhase = so.steps.length ? so.steps[so.steps.length - 1].phase : "pre";
  const [qPhase, setQPhase] = useState<StepPhase>(lastPhase);
  const [qTask, setQTask] = useState("");
  const [qCrew, setQCrew] = useState<string[]>([]);
  const [qHours, setQHours] = useState("");
  // A step, or a decision (its question, why it isn't settled, its ways).
  const [qMode, setQMode] = useState<"step" | "decision">("step");
  const [qWhy, setQWhy] = useState("");
  const [qWays, setQWays] = useState<string[]>(["", ""]);
  // Adding steps onto one way of a decision.
  const [qPath, setQPath] = useState<{ decision: string; option: string } | null>(null);
  const taskIn = useRef<HTMLInputElement>(null);
  const toBar = () => requestAnimationFrame(() => { document.getElementById("so-add")?.scrollIntoView({ behavior: "smooth", block: "end" }); taskIn.current?.focus({ preventScroll: true }); });
  const pathDecision = qPath ? so.steps.find((x) => x.id === qPath.decision && isDecision(x)) : undefined;
  const pathWay = pathDecision?.options?.find((o) => o.id === qPath?.option);
  const add = (task = qTask) => {
    const t = task.trim();
    if (!t) { taskIn.current?.focus(); return; }
    if (qMode === "decision") {
      const id = newStepId();
      const options: DecisionOption[] = qWays.map((w, i) => ({ id: newStepId(), word: w.trim() || `Way ${i + 1}` }));
      change((s) => ({ ...s, steps: [...s.steps, { id, phase: qPhase, task: t, crew: [], hours: null, kind: "decision", options, ...(qWhy.trim() ? { why: qWhy.trim() } : {}) }] }));
      // Straight on to the first way's steps.
      setQMode("step"); setQWhy(""); setQWays(["", ""]); setQTask("");
      setQPath({ decision: id, option: options[0].id });
      taskIn.current?.focus();
      return;
    }
    const h = qHours.trim() === "" ? null : Math.max(0, Number(qHours));
    const path = pathDecision && pathWay ? { decision: pathDecision.id, option: pathWay.id } : undefined;
    change((s) => ({ ...s, steps: [...s.steps, { id: newStepId(), phase: pathDecision ? pathDecision.phase : qPhase, task: t, crew: qCrew, hours: Number.isFinite(h as number) ? h : null, ...(path ? { path } : {}) }] }));
    setQTask("");
    taskIn.current?.focus();
  };
  const addTo = (ph: StepPhase) => { setQPhase(ph); setQPath(null); setQMode("step"); toBar(); };
  const addToWay = (decision: string, option: string) => { setQPath({ decision, option }); setQMode("step"); toBar(); };

  const ordered = orderedSteps(so.steps);
  // Counted under the names in force (two crafts given one name count as one).
  const totals = stepOutTotals(stepOutShown(so, crafts));
  // Crafts typed on this step-out that the list doesn't have: the names sheet offers them.
  const typedCrafts = [...new Set(so.steps.flatMap((x) => x.crew ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))].filter((k) => !crafts.some((c) => c.key.trim().toUpperCase() === k));
  const editNames = naming && editable ? () => setNamesOpen(true) : undefined;
  const have = new Set(so.steps.map((x) => x.task.trim().toLowerCase()));
  const suggestions = useMemo(() => {
    const t = qTask.trim().toLowerCase();
    const pool = [...stepsUsedElsewhere(others, qPhase), ...COMMON_STEPS[qPhase]];
    const seen = new Set<string>();
    return pool.filter((x) => {
      const k = x.toLowerCase();
      if (seen.has(k) || have.has(k)) return false;
      seen.add(k);
      return !t || k.includes(t);
    }).slice(0, 8);
  }, [qTask, qPhase, others, so.steps]); // eslint-disable-line react-hooks/exhaustive-deps

  // The work orders' words, as what they ask for, ticked when a step covers it.
  // (The description only: notes are often status remarks. Its equipment number is left out.)
  const scope = group.map((w) => ({ wo: w, items: scopePhrases(w.equipment ? w.what.split(w.equipment).join(" ") : w.what).map((p) => ({ p, done: phraseCovered(p, so.steps) })) }));
  const scopeLeft = scope.reduce((n, x) => n + x.items.filter((i) => !i.done).length, 0);

  // The steps a step moves among: its phase, and its way when it's on one.
  const liveWays = new Set(so.steps.filter(isDecision).flatMap((d) => (d.options ?? []).map((o) => `${d.id}:${o.id}`)));
  const wayOf = (x: JobStep) => (x.path && liveWays.has(`${x.path.decision}:${x.path.option}`) ? `${x.path.decision}:${x.path.option}` : "");
  const siblings = (list: JobStep[], me: JobStep) => list.filter((x) => x.phase === me.phase && wayOf(x) === wayOf(me));
  const move = (id: string, dir: -1 | 1) => change((s) => {
    const list = orderedSteps(s.steps);
    const me = list.find((x) => x.id === id);
    if (!me) return s;
    const sib = siblings(list, me);
    const other = sib[sib.indexOf(me) + dir];
    if (!other) return s;
    const i = list.indexOf(me), j = list.indexOf(other);
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return { ...s, steps: next };
  });
  const removeWith = (words: string, ids: Set<string>) => { setRemoved({ words, steps: so.steps }); change((s) => ({ ...s, steps: s.steps.filter((x) => !ids.has(x.id)) })); };
  const setWay = (decisionId: string, optionId: string, word: string | null) => change((s) => ({
    ...s,
    steps: s.steps.flatMap((x) => {
      if (x.id === decisionId) return [{ ...x, options: word === null ? (x.options ?? []).filter((o) => o.id !== optionId) : (x.options ?? []).map((o) => (o.id === optionId ? { ...o, word } : o)) }];
      // A way taken off takes its steps with it (Undo brings them back).
      if (word === null && x.path?.decision === decisionId && x.path.option === optionId) return [];
      return [x];
    }),
  }));
  const numbers = new Map(stepPlan(so.steps).flatMap((p) => p.lines).flatMap((l) => (l.kind === "step" ? [[l.step.id, l.no] as const] : [])));
  const [drag, setDrag] = useState<string | null>(null);
  const dropOn = (targetId: string) => change((s) => {
    if (!drag || drag === targetId) return s;
    const list = orderedSteps(s.steps);
    const from = list.findIndex((x) => x.id === drag);
    const to = list.findIndex((x) => x.id === targetId);
    if (from < 0 || to < 0) return s;
    if (isDecision(list[from])) return s;
    // Dropped on a step: it joins that step's phase and way; on a decision: before it, on no way.
    const target = list[to];
    const moving: JobStep = { ...list[from], phase: target.phase };
    if (!isDecision(target) && wayOf(target)) moving.path = target.path; else delete moving.path;
    const next = list.filter((x) => x.id !== drag);
    next.splice(next.findIndex((x) => x.id === targetId) + (from < to ? 1 : 0), 0, moving);
    return { ...s, steps: next };
  });

  const title = meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment;
  // Saved or not, look at the page, save: in the header (its own row on a phone).
  // The words take their own line there: beside the two buttons a 320 px
  // phone left them 32 px ("Saved Dec 17, 11:38 AM" on five lines).
  const actions = (
    <>
      <span role="status" className="mr-auto sm:mr-0 max-sm:basis-full text-caption text-[var(--color-text-muted)] tabular-nums">
        {saving ? "Saving…" : dirty ? "Not saved yet" : waits.length ? `Save to print ${waits.join(" and ")}` : savedAt ? `Saved ${when(savedAt)}` : "Not written yet"}
      </span>
      <Button variant="secondary" onClick={() => void look()}><Eye aria-hidden className="w-4 h-4" /> See the page</Button>
      {/* What the app filled in can be kept as it stands: Save is open for it too. */}
      {editable && <Button loading={saving} disabled={!(dirty || appFilled.length > 0) || saving} onClick={() => void save()}>Save</Button>}
    </>
  );
  return (
    <Modal onClose={close} size="full" dismissable={!saving} labelledBy="so-title">
      {/* Header: what this is, saved or not, look at the page, save. */}
      <div className="px-4 sm:px-6 pt-4 pb-3 border-b border-[var(--color-border)] grid gap-2 shrink-0">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Step-out · page 2</div>
            <h2 id="so-title" className="font-display text-section font-semibold text-[var(--color-text)] truncate">{title}</h2>
            <p className="text-body text-[var(--color-text-muted)] truncate">{so.equipmentNo || pkg.equipment}</p>
          </div>
          <div className="hidden sm:flex items-center gap-2">{actions}</div>
          <button type="button" onClick={close} aria-label="Close" className="-mr-2 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 shrink-0 inline-flex items-center justify-center rounded-lg hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"><X className="w-4 h-4" /></button>
        </div>
        <div className="sm:hidden flex flex-wrap items-center justify-end gap-x-2 gap-y-1">{actions}</div>
        {nav && <PackageNavBar nav={nav} disabled={saving} onGo={goTo} />}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar lg:grid lg:grid-cols-[minmax(280px,360px)_1fr] lg:overflow-hidden">
        {/* ── What the job is ── */}
        <aside aria-label="What the job is" className="border-b lg:border-b-0 lg:border-r border-[var(--color-border)] bg-[var(--color-surface-2)] lg:overflow-y-auto custom-scrollbar">
          <button type="button" onClick={() => setCtxOpen((v) => !v)} aria-expanded={ctxOpen}
            className="lg:hidden w-full min-h-12 px-4 flex items-center gap-3 text-left">
            {coverPhoto && <SignedImg path={coverPhoto.path} alt="" className="w-10 h-10 rounded-md object-cover" />}
            <span className="flex-1 min-w-0">
              <span className="block text-body font-medium text-[var(--color-text)]">What the job is</span>
              <span className="block text-caption text-[var(--color-text-muted)] truncate">{scopeLeft ? `${scopeLeft} thing${scopeLeft === 1 ? "" : "s"} from the work orders not in a step yet` : "Every part of the work orders has a step"}</span>
            </span>
            <ChevronDown aria-hidden className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform ${ctxOpen ? "rotate-180" : ""}`} />
          </button>
          {ctxOpen && (
            <div className="px-4 pb-5 lg:pt-5 grid gap-5 content-start">
              <figure className="grid gap-1.5">
                {coverPhoto
                  ? <SignedImg path={coverPhoto.path} alt={coverPhoto.title || "The equipment"} className="w-full aspect-[4/3] object-cover rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]" />
                  : <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-[var(--color-border-strong)] grid place-items-center text-center px-6">
                      <span className="grid gap-1 justify-items-center text-body text-[var(--color-text-muted)]"><ImageOff aria-hidden className="w-5 h-5" />No photo on the cover yet. Add one on the cover sheet so the crew sees the equipment.</span>
                    </div>}
                {coverPhoto?.title && <figcaption className="text-caption text-[var(--color-text-muted)]">{coverPhoto.title}</figcaption>}
              </figure>

              <section aria-labelledby="so-wos" className="grid gap-3">
                <div className="flex items-baseline gap-2">
                  <h3 id="so-wos" className="flex-1 text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">The work orders</h3>
                  {scope.some((x) => x.items.length) && <span className="text-caption text-[var(--color-text-muted)] tabular-nums">{scopeLeft ? `${scopeLeft} not in a step` : "All in a step"}</span>}
                </div>
                {scope.map(({ wo, items }) => (
                  <div key={wo.wo} className="grid gap-1.5">
                    <div className="font-display text-reading font-semibold text-[var(--color-text)]">WO {wo.wo}</div>
                    <p className="text-body text-[var(--color-text)]">{wo.what}</p>
                    {wo.notes && <p className="text-body text-[var(--color-text-muted)]">{wo.notes}</p>}
                    {wo.conditional && (
                      <p className="flex flex-wrap items-center gap-x-1.5 text-caption text-[var(--color-text)]">
                        <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-held)]" />Depends on what&apos;s found
                        {editable && <button type="button" onClick={() => { setQMode("decision"); setQPath(null); setQPhase(PHASES[1].id); setQTask("What's found on inspection?"); setQWhy(`WO ${wo.wo} depends on what's found`); setQWays(["As found", "More work"]); toBar(); }}
                          className="min-h-8 pointer-coarse:min-h-11 px-1 font-medium text-[var(--color-accent-text)] hover:underline">Add a decision for it</button>}
                      </p>
                    )}
                    {items.length > 0 && (
                      <ul className="mt-1 grid gap-1">
                        {items.map(({ p, done }) => (
                          <li key={p} className="flex items-start gap-2">
                            <span aria-hidden className={`mt-0.5 w-4 h-4 shrink-0 rounded-full grid place-items-center ${done ? "bg-[var(--state-released)] text-white" : "border border-[var(--color-border-strong)]"}`}>{done && <Check className="w-3 h-3" strokeWidth={3} />}</span>
                            <span className={`flex-1 text-body ${done ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"}`}>{p}<span className="sr-only">{done ? " (has a step)" : " (no step yet)"}</span></span>
                            {!done && editable && <button type="button" onClick={() => { setQTask(p); taskIn.current?.focus(); }} className="shrink-0 min-h-8 pointer-coarse:min-h-11 px-1 text-caption font-medium text-[var(--color-accent-text)] hover:underline">Make it a step</button>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
                {!group.length && <p className="text-body text-[var(--color-text-muted)]">{pkg.description || "No work order words for this package."}</p>}
              </section>

              {drawings.length > 0 && (
                <section aria-labelledby="so-dwgs" className="grid gap-1.5">
                  <h3 id="so-dwgs" className="text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Drawings in the package</h3>
                  <ul className="grid gap-1">{drawings.map((d) => <li key={d} className="text-body text-[var(--color-text)]">{d}</li>)}</ul>
                </section>
              )}
            </div>
          )}
        </aside>

        {/* ── The step-out ── */}
        <div className="lg:overflow-y-auto custom-scrollbar px-4 sm:px-6 py-5 grid gap-6 content-start">
          {err && <ErrorNote title={err} />}

          {/* The job's facts and conditions (filled from the work orders where blank). */}
          <section aria-labelledby="so-facts" className="rounded-xl border border-[var(--color-border)]">
            <button type="button" onClick={() => setFactsOpen((v) => !v)} aria-expanded={factsOpen} className="w-full min-h-12 px-4 py-2 flex items-center gap-3 text-left">
              <span className="flex-1 min-w-0">
                <span id="so-facts" className="block text-reading font-semibold text-[var(--color-text)]">The job</span>
                {!factsOpen && <span className="block text-body text-[var(--color-text-muted)] truncate">
                  {[so.unit && (/unit/i.test(so.unit) ? so.unit : `Unit ${so.unit}`), so.drawingNo && `Drawing ${so.drawingNo}`, so.estimator && `Estimated by ${so.estimator}`, ...(liftingWords(so) ?? []), so.suppliedAir ? "Supplied air" : "", so.firewatch ? "Firewatch" : "", ...(so.otherConditions ?? []).filter((c) => c.needed && c.name.trim()).map((c) => c.name.trim())].filter(Boolean).join(" · ") || "Unit, drawing, estimator, conditions"}
                </span>}
              </span>
              <ChevronDown aria-hidden className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform ${factsOpen ? "rotate-180" : ""}`} />
            </button>
            {/* Folded, the line above reads as fact: say what the app put there. */}
            {!factsOpen && appFilled.length > 0 && (
              <p className="px-4 pb-3 -mt-1 text-caption text-[var(--color-text-muted)]">Filled in for you: {appFilled.join(", ")}. Open to change anything that&apos;s wrong, then Save.</p>
            )}
            {factsOpen && (
              <div className="px-4 pb-4 grid gap-4">
                <div>
                  <label htmlFor="so-desc" className={labelCls}>The work, as the crew reads it</label>
                  <textarea id="so-desc" rows={2} disabled={!editable} value={so.description ?? ""} onChange={(e) => set("description", e.target.value)} className={`${fieldCls} !h-auto py-2`} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {([["unit", "Unit", "Unit number"], ["equipmentNo", "Equipment", "Tag and number"], ["drawingNo", "Drawing", "Drawing number"], ["opsSystem", "Operations system", "System name"], ["estimator", "Estimator", "Who estimated it"], ["rev", "Rev", "0"]] as const).map(([k, lab, ph]) => (
                    <div key={k}>
                      <label htmlFor={`so-${k}`} className={labelCls}>{lab}</label>
                      <input id={`so-${k}`} disabled={!editable} value={(so[k] as string | undefined) ?? ""} placeholder={ph} onChange={(e) => set(k, e.target.value)} className={fieldCls}
                        {...(k === "drawingNo" && choices.length ? { list: "so-drawing-list", autoComplete: "off" } : {})} />
                      {/* "v4" typed: the drawings that say V-4, one tap (the browser's list only offers text as typed). */}
                      {k === "drawingNo" && editable && <TypedPicks typed={so.drawingNo ?? ""} items={choices} valueOf={(d) => d} onPick={(d) => set("drawingNo", d)} lead="On file:" />}
                    </div>
                  ))}
                </div>
                {/* The Drawing box's drop list: the package's drawings, then the equipment's on file. */}
                {choices.length > 0 && <datalist id="so-drawing-list">{choices.map((d) => <option key={d} value={d} />)}</datalist>}
                {appFilled.length > 0 && (
                  <p className="-mt-1 text-caption text-[var(--color-text-muted)]">Filled in for you: {appFilled.join(", ")}. Change anything that&apos;s wrong, then Save.</p>
                )}
                {drawingsHelp}
                <div className="grid gap-x-3 gap-y-4 sm:grid-cols-3">
                  <YesNo id="so-air" label="Supplied air" value={so.suppliedAir} disabled={!editable} onChange={(v) => set("suppliedAir", v)} />
                  <Lifting so={so} disabled={!editable} change={change} />
                  <YesNo id="so-fire" label="Firewatch / holewatch" value={so.firewatch} disabled={!editable} onChange={(v) => set("firewatch", v)} />
                  {/* Anything else the job needs: named, then No or Yes. One blank to start; more on Add another. */}
                  {(so.otherConditions?.length ? so.otherConditions : [{ id: blankId, name: "", needed: null }]).map((c, i) => (
                    <div key={c.id} className="grid gap-2 content-start">
                      <div className="flex items-center gap-2 min-h-6">
                        <label htmlFor={`so-other-${c.id}`} className={`${labelCls} !mb-0 flex-1`}>Other{i ? ` ${i + 1}` : ""}</label>
                        {editable && (so.otherConditions ?? []).some((x) => x.id === c.id) && <button type="button" onClick={() => setOther(c.id, null)} aria-label={`Remove ${c.name || "this condition"}`}
                          className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 -my-1 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]"><X aria-hidden className="w-4 h-4" /></button>}
                      </div>
                      <input id={`so-other-${c.id}`} disabled={!editable} value={c.name} placeholder="What is it, e.g. Vac truck" onChange={(e) => setOther(c.id, { name: e.target.value })} className={fieldCls} />
                      <YesNo id={`so-other-yn-${c.id}`} label={c.name.trim() ? `${c.name.trim()} needed` : "Needed"} quiet value={c.needed} disabled={!editable || !c.name.trim()} onChange={(v) => setOther(c.id, { needed: v })} />
                    </div>
                  ))}
                </div>
                {editable && (so.otherConditions ?? []).every((c) => c.name.trim()) && (so.otherConditions?.length ?? 0) > 0 && (
                  <button type="button" onClick={() => set("otherConditions", [...(so.otherConditions ?? []), { id: newStepId(), name: "", needed: null }])}
                    className="justify-self-start min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline"><Plus aria-hidden className="inline w-4 h-4 -mt-0.5 mr-1" />Add another condition</button>
                )}
              </div>
            )}
          </section>

          {/* The steps, by phase. */}
          <section aria-labelledby="so-steps" className="grid gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 id="so-steps" className="font-display text-section font-semibold text-[var(--color-text)]">Steps</h3>
              <span className="text-body text-[var(--color-text-muted)] tabular-nums">{totals.steps} step{totals.steps === 1 ? "" : "s"}{totals.decisions ? ` · ${totals.decisions} decision${totals.decisions === 1 ? "" : "s"}` : ""} · <b className="font-semibold text-[var(--color-text)]">{totalsWords(totals)}</b></span>
              {/* Each craft's people, its time on the job and its man-hours, each named. */}
              {totals.byCraft.length > 0 && (
                <p className="basis-full flex flex-wrap gap-x-4 gap-y-1 text-caption text-[var(--color-text-muted)] tabular-nums">
                  <span>{byCraftLabel(totals)}</span>
                  {totals.byCraft.map((c) => <span key={c.craft} className="sm:whitespace-nowrap"><b className="font-medium text-[var(--color-text)]">{c.craft}</b> {craftHours(c)}</span>)}
                  {/* How the people are counted, said once. */}
                  {totals.crew > 0 && <span className="basis-full">{PEOPLE_COUNTED}</span>}
                </p>
              )}
            </div>

            {removed && (
              <p role="status" className="flex items-center gap-3 text-body text-[var(--color-text)]">
                Removed: {removed.words}
                <button type="button" className="min-h-11 font-medium text-[var(--color-accent-text)] hover:underline" onClick={() => { const r = removed; setRemoved(null); change((s) => ({ ...s, steps: r.steps })); }}>Undo</button>
              </p>
            )}

            {ordered.length > 0 && (
              <div aria-hidden className="hidden sm:grid grid-cols-[2rem_1fr_9rem_5.5rem_3.5rem_2.75rem] gap-x-2 px-3 -mb-1 text-caption font-medium text-[var(--color-text-muted)]">
                <span>#</span><span>Step</span><span className="px-2">Crew</span><span>Hours</span><span className="text-right">Man-hrs</span><span />
              </div>
            )}
            {PHASES.map((ph) => {
              const top = ordered.filter((x) => x.phase === ph.id && !wayOf(x));
              if (!top.length) return null;
              const stepRow = (st: JobStep) => {
                const n = numbers.get(st.id) ?? "";
                const sib = siblings(ordered, st);
                const at = sib.indexOf(st);
                const decision = wayOf(st) ? ordered.find((x) => x.id === st.path!.decision) : undefined;
                const menu: MoreItem[] = [
                  ...(at > 0 ? [{ icon: <ArrowUp aria-hidden className="w-4 h-4" />, label: "Move up", onClick: () => move(st.id, -1) }] : []),
                  ...(at < sib.length - 1 ? [{ icon: <ArrowDown aria-hidden className="w-4 h-4" />, label: "Move down", onClick: () => move(st.id, 1) }] : []),
                  st.maybe
                    ? { icon: <Check aria-hidden className="w-4 h-4" />, label: "Always done (not only if needed)", onClick: () => setStep(st.id, { maybe: false }) }
                    : { icon: <GitFork aria-hidden className="w-4 h-4" />, label: "Only if needed", onClick: () => setStep(st.id, { maybe: true }) },
                  ...(decision
                    ? [
                      ...(decision.options ?? []).filter((o) => o.id !== st.path!.option).map((o) => ({ icon: <CornerDownRight aria-hidden className="w-4 h-4" />, label: `Move to IF ${o.word || "this way"}`, onClick: () => setStep(st.id, { path: { decision: decision.id, option: o.id } }) })),
                      { icon: <ArrowUp aria-hidden className="w-4 h-4" />, label: "Take it off the decision (always done)", onClick: () => change((s) => ({ ...s, steps: s.steps.map((x) => { if (x.id !== st.id) return x; const { path: _p, ...rest } = x; void _p; return rest; }) })) },
                    ]
                    : PHASES.filter((p) => p.id !== st.phase).map((p) => ({ icon: <ArrowDown aria-hidden className="w-4 h-4" />, label: `Move to ${p.code} (${p.word.toLowerCase()})`, onClick: () => setStep(st.id, { phase: p.id }) }))),
                  { icon: <Copy aria-hidden className="w-4 h-4" />, label: "Copy the step", onClick: () => change((s) => { const i = s.steps.findIndex((x) => x.id === st.id); const next = [...s.steps]; next.splice(i + 1, 0, { ...st, id: newStepId() }); return { ...s, steps: next }; }) },
                  { icon: <Trash2 aria-hidden className="w-4 h-4" />, label: "Remove the step", tone: "bad", line: true, onClick: () => removeWith(st.task || "a step", new Set([st.id])) },
                ];
                return (
                  <li key={st.id} draggable={editable} onDragStart={() => setDrag(st.id)} onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => { if (drag) e.preventDefault(); }} onDrop={() => { dropOn(st.id); setDrag(null); }}
                    className={`px-2 sm:px-3 py-2 grid gap-2 ${drag === st.id ? "opacity-50" : ""}`}>
                    <div className="grid grid-cols-[2rem_1fr_auto] sm:grid-cols-[2rem_1fr_9rem_5.5rem_3.5rem_auto] items-center gap-x-2 gap-y-2">
                      <span className="flex items-center text-body text-[var(--color-text-muted)] tabular-nums">
                        <GripVertical aria-hidden className="w-3.5 h-3.5 -ml-1 hidden sm:block pointer-coarse:hidden cursor-grab" />{n}
                      </span>
                      <div className="min-w-0">
                        <textarea rows={1} aria-label={`Step ${n}`} disabled={!editable} value={st.task} onChange={(e) => setStep(st.id, { task: oneLine(e.target.value) })}
                          className="block w-full min-w-0 min-h-10 pointer-coarse:min-h-11 py-2 pointer-coarse:py-2.5 resize-none [field-sizing:content] px-2 -mx-2 rounded-md bg-transparent text-reading text-[var(--color-text)] border border-transparent hover:border-[var(--color-border)] focus:border-[var(--color-border-control)] focus:bg-[var(--color-surface)] outline-none" />
                      </div>
                      <button type="button" disabled={!editable} onClick={() => setCrewOpen((v) => (v === st.id ? null : st.id))} aria-expanded={crewOpen === st.id}
                        className="col-start-2 sm:col-start-auto justify-self-start sm:justify-self-stretch min-h-10 pointer-coarse:min-h-11 px-2 rounded-md text-left text-body text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] tabular-nums">
                        {held(crewLine(named(st.crew))) || <span className="text-[var(--color-accent-text)]">Add the crew</span>}
                      </button>
                      <label className="col-start-2 sm:col-start-auto flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]">
                        <input type="number" inputMode="decimal" min={0} step={0.5} disabled={!editable} aria-label={`Hours, step ${n}`} value={st.hours ?? ""} placeholder="–"
                          onChange={(e) => setStep(st.id, { hours: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
                          className={`${fieldCls} !w-16 text-right tabular-nums`} /><span className="sm:hidden">hrs</span>
                        <span className="sm:hidden ml-2 text-body text-[var(--color-text-muted)] tabular-nums">= <b className="font-semibold text-[var(--color-text)]">{st.maybe ? `(${hoursWord(stepHours(st))})` : hoursWord(stepHours(st))}</b> <span className="whitespace-nowrap">man-hrs</span></span>
                      </label>
                      <span className={`hidden sm:block text-right text-reading font-semibold tabular-nums ${st.maybe ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"}`} title={st.maybe ? "Only if needed: in the \"up to\" hours and man-hours" : "Man-hours: people x hours"}>{st.maybe && stepHours(st) ? `(${hoursWord(stepHours(st))})` : hoursWord(stepHours(st))}</span>
                      {editable ? <MoreMenu items={menu} iconOnly label={`More for step ${n}`} /> : <span />}
                    </div>
                    {/* Only if needed: what it depends on. */}
                    {st.maybe && (
                      <div className="sm:ml-10 flex items-center gap-2">
                        <span className="shrink-0 inline-flex items-center h-6 px-2 rounded-md text-caption font-semibold uppercase tracking-[0.06em] bg-[color-mix(in_srgb,var(--state-held)_14%,var(--color-surface))] text-[var(--state-held-text)]">If needed</span>
                        <input aria-label={`What step ${n} depends on`} disabled={!editable} value={st.why ?? ""} placeholder="If what, e.g. the channel head fails inspection"
                          onChange={(e) => setStep(st.id, { why: e.target.value })} className={`${fieldCls} !h-9 pointer-coarse:!h-11`} />
                      </div>
                    )}
                    {crewOpen === st.id && editable && (
                      <div className="sm:ml-10">
                        <CrewPicker crew={st.crew} crafts={crafts} onNames={editNames} onChange={(crew) => setStep(st.id, { crew })} />
                      </div>
                    )}
                  </li>
                );
              };
              const decisionCard = (d: JobStep) => {
                const sib = siblings(ordered, d);
                const at = sib.indexOf(d);
                const onIt = ordered.filter((x) => !isDecision(x) && x.path?.decision === d.id);
                const menu: MoreItem[] = [
                  ...(at > 0 ? [{ icon: <ArrowUp aria-hidden className="w-4 h-4" />, label: "Move up", onClick: () => move(d.id, -1) }] : []),
                  ...(at < sib.length - 1 ? [{ icon: <ArrowDown aria-hidden className="w-4 h-4" />, label: "Move down", onClick: () => move(d.id, 1) }] : []),
                  { icon: <Plus aria-hidden className="w-4 h-4" />, label: "Add a way", onClick: () => setStep(d.id, { options: [...(d.options ?? []), { id: newStepId(), word: "" }] }) },
                  { icon: <Trash2 aria-hidden className="w-4 h-4" />, label: onIt.length ? `Remove the decision and its ${onIt.length} step${onIt.length === 1 ? "" : "s"}` : "Remove the decision", tone: "bad", line: true,
                    onClick: () => removeWith(d.task || "a decision", new Set([d.id, ...onIt.map((x) => x.id)])) },
                ];
                return (
                  <li key={d.id} className="px-2 sm:px-3 py-3 grid gap-2 bg-[color-mix(in_srgb,var(--state-held)_5%,var(--color-surface))]">
                    <div className="grid grid-cols-[2rem_1fr_auto] items-start gap-x-2">
                      <span aria-hidden className="mt-3 ml-1 w-3 h-3 rotate-45 bg-[var(--state-held)]" />
                      <div className="min-w-0 grid gap-1">
                        <span className="text-caption font-semibold uppercase tracking-[0.06em] text-[var(--state-held-text)]">Decide</span>
                        <textarea rows={1} aria-label="What has to be decided" disabled={!editable} value={d.task} onChange={(e) => setStep(d.id, { task: oneLine(e.target.value) })}
                          className="block w-full min-w-0 min-h-10 pointer-coarse:min-h-11 py-2 pointer-coarse:py-2.5 resize-none [field-sizing:content] px-2 -mx-2 rounded-md bg-transparent text-reading font-semibold text-[var(--color-text)] border border-transparent hover:border-[var(--color-border)] focus:border-[var(--color-border-control)] focus:bg-[var(--color-surface)] outline-none" />
                        <textarea rows={1} aria-label="Why it isn't settled yet" disabled={!editable} value={d.why ?? ""} placeholder="Why it isn't settled yet (optional), e.g. no one knows if there's a spare"
                          onChange={(e) => setStep(d.id, { why: oneLine(e.target.value) })}
                          className="block w-full min-w-0 min-h-9 pointer-coarse:min-h-11 py-2 pointer-coarse:py-2.5 resize-none [field-sizing:content] px-2 -mx-2 rounded-md bg-transparent text-body text-[var(--color-text-muted)] border border-transparent hover:border-[var(--color-border)] focus:border-[var(--color-border-control)] focus:bg-[var(--color-surface)] outline-none" />
                      </div>
                      {editable ? <MoreMenu items={menu} iconOnly label="More for this decision" /> : <span />}
                    </div>
                    {/* Its ways: each with its own steps. */}
                    {(d.options ?? []).map((o, oi) => {
                      const mine = onIt.filter((x) => x.path!.option === o.id);
                      const sure = mine.filter((x) => !x.maybe);
                      const hrs = sure.reduce((a, x) => a + stepHours(x), 0), clock = sure.reduce((a, x) => a + stepClock(x), 0);
                      const people = crewCount(sure.map((x) => ({ ...x, crew: named(x.crew) })));
                      return (
                        <div key={o.id} className="sm:ml-8 border-l-2 border-[var(--state-held)] pl-2 sm:pl-3 grid gap-1">
                          {/* On a phone the count and hours take their own line (hours and man-hours don't fit beside the box). */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-10">
                            <span className="text-caption font-semibold uppercase tracking-[0.06em] text-[var(--color-text)]">If</span>
                            <input aria-label={`Way ${oi + 1}`} disabled={!editable} value={o.word} placeholder={oi === 0 ? "e.g. Reuse" : "e.g. Swap"} onChange={(e) => setWay(d.id, o.id, e.target.value)}
                              className={`${fieldCls} !h-9 pointer-coarse:!h-11 !w-44 font-semibold`} />
                            <span className="max-sm:order-last max-sm:basis-full sm:flex-1 text-caption text-[var(--color-text-muted)] tabular-nums">{mine.length} step{mine.length === 1 ? "" : "s"}{hrs || clock || people ? ` · ${crewAndHours({ crew: people, clock, man: hrs })}` : ""}</span>
                            {editable && (d.options?.length ?? 0) > 2 && <button type="button" onClick={() => { setRemoved({ words: `the way "${o.word || `Way ${oi + 1}`}"`, steps: so.steps }); setWay(d.id, o.id, null); }} aria-label={`Remove the way ${o.word || oi + 1}`}
                              className="max-sm:ml-auto w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"><X aria-hidden className="w-4 h-4" /></button>}
                          </div>
                          {mine.length > 0 && <ol className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]">{mine.map(stepRow)}</ol>}
                          {editable && <button type="button" onClick={() => addToWay(d.id, o.id)} className="justify-self-start min-h-10 pointer-coarse:min-h-11 px-1 text-body font-medium text-[var(--color-accent-text)] hover:underline">
                            <Plus aria-hidden className="inline w-4 h-4 -mt-0.5 mr-1" />Add a step if {o.word || `way ${oi + 1}`}
                          </button>}
                        </div>
                      );
                    })}
                  </li>
                );
              };
              return (
                <div key={ph.id} className="rounded-xl border border-[var(--color-border)] overflow-hidden">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 bg-[var(--color-surface-2)]">
                    <span className="text-caption font-semibold uppercase tracking-[0.08em] text-[var(--color-text)]">{ph.code}</span>
                    <span className="flex-1 text-body text-[var(--color-text-muted)]">{ph.word}</span>
                    <span className="max-sm:basis-full text-caption font-medium text-[var(--color-text-muted)] tabular-nums">{totalsWords(totals, ph.id)}</span>
                  </div>
                  <ol className="divide-y divide-[var(--color-border)]">
                    {top.map((x) => (isDecision(x) ? decisionCard(x) : stepRow(x)))}
                  </ol>
                  {editable && <button type="button" onClick={() => addTo(ph.id)} className="w-full min-h-11 px-3 text-left text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] border-t border-[var(--color-border)]">
                    <Plus aria-hidden className="inline w-4 h-4 -mt-0.5 mr-1" />Add to {ph.code}
                  </button>}
                </div>
              );
            })}

            {/* The add bar: one step at a time, fast. */}
            {editable && (
              <form id="so-add" aria-label="Add a step" className="rounded-xl border-2 border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 sm:p-4 grid gap-3 scroll-mb-6 shadow-[var(--shadow-control)]"
                onSubmit={(e) => { e.preventDefault(); add(); }}>
                <div role="radiogroup" aria-label="What to add" className="inline-flex justify-self-start rounded-lg border border-[var(--color-border-strong)] p-0.5">
                  {([["step", "A step"], ["decision", "A decision"]] as const).map(([m, w]) => (
                    <button key={m} type="button" role="radio" aria-checked={qMode === m} onClick={() => { setQMode(m); if (m === "decision") setQPath(null); taskIn.current?.focus(); }}
                      className={`h-9 pointer-coarse:h-11 px-3 rounded-md text-body font-medium inline-flex items-center gap-1.5 ${qMode === m ? "bg-[var(--color-text)] text-[var(--color-surface)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
                      {m === "decision" && <GitFork aria-hidden className="w-4 h-4" />}{w}
                    </button>
                  ))}
                </div>
                {qMode === "step" && pathDecision && pathWay ? (
                  <div className="flex items-center gap-2 rounded-lg border-l-2 border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_6%,var(--color-surface))] px-3 py-2">
                    <CornerDownRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-held-text)]" />
                    <span className="flex-1 min-w-0 text-body text-[var(--color-text)]">Adding steps <b className="font-semibold">if {pathWay.word || "this way"}</b><span className="text-[var(--color-text-muted)]"> · {pathDecision.task}</span></span>
                    <button type="button" onClick={() => setQPath(null)} className="shrink-0 min-h-10 pointer-coarse:min-h-11 px-2 text-body font-medium text-[var(--color-accent-text)] hover:underline">Done with this way</button>
                  </div>
                ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium text-[var(--color-text)] mr-1">{qMode === "decision" ? "Decide in" : so.steps.length ? "Next step" : "First step"}</span>
                  <div role="radiogroup" aria-label="Phase" className="inline-flex rounded-lg border border-[var(--color-border-strong)] p-0.5">
                    {PHASES.map((p) => (
                      <button key={p.id} type="button" role="radio" aria-checked={qPhase === p.id} onClick={() => setQPhase(p.id)} title={p.word}
                        className={`h-9 pointer-coarse:h-11 px-3 rounded-md text-body font-semibold tracking-[0.04em] ${qPhase === p.id ? "bg-[var(--color-text)] text-[var(--color-surface)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>{p.code}</button>
                    ))}
                  </div>
                  <span className="text-caption text-[var(--color-text-muted)]">{PHASES.find((p) => p.id === qPhase)?.word}</span>
                </div>
                )}
                <div>
                  <label htmlFor="so-new" className="sr-only">{qMode === "decision" ? "What has to be decided" : "What's done"}</label>
                  <input id="so-new" ref={taskIn} value={qTask} onChange={(e) => setQTask(e.target.value)} autoComplete="off"
                    placeholder={qMode === "decision" ? "What has to be decided, e.g. Reuse the old bundle or swap in a spare?" : 'What\'s done, e.g. Install (1) 4"300 slip blind'} className={`${fieldCls} !h-12 text-reading`} />
                  {qMode === "step" && suggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Steps to start from">
                      {suggestions.map((sug) => (
                        <button key={sug} type="button" className="ui-chip" onClick={() => { setQTask(sug); taskIn.current?.focus(); }}>{sug}</button>
                      ))}
                    </div>
                  )}
                </div>
                {qMode === "decision" ? (
                  <div className="grid gap-3">
                    <div>
                      <label htmlFor="so-why" className={labelCls}>Why it isn&apos;t settled yet <span className="font-normal text-[var(--color-text-muted)]">(optional)</span></label>
                      <input id="so-why" value={qWhy} onChange={(e) => setQWhy(e.target.value)} placeholder="e.g. No one knows yet if there's a spare bundle" className={fieldCls} />
                    </div>
                    <div>
                      <div className={labelCls}>The ways it can go</div>
                      <div className="flex flex-wrap items-center gap-2">
                        {qWays.map((w, i) => (
                          <span key={i} className="inline-flex items-center gap-1.5">
                            <span className="text-caption font-semibold uppercase tracking-[0.06em] text-[var(--color-text-muted)]">If</span>
                            <input aria-label={`Way ${i + 1}`} value={w} onChange={(e) => setQWays((v) => v.map((x, j) => (j === i ? e.target.value : x)))} placeholder={i === 0 ? "e.g. Reuse" : i === 1 ? "e.g. Swap" : "Another way"} className={`${fieldCls} !w-36`} />
                            {qWays.length > 2 && <button type="button" aria-label={`Remove way ${i + 1}`} onClick={() => setQWays((v) => v.filter((_, j) => j !== i))} className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"><X aria-hidden className="w-4 h-4" /></button>}
                          </span>
                        ))}
                        <button type="button" onClick={() => setQWays((v) => [...v, ""])} className="min-h-10 pointer-coarse:min-h-11 px-1 text-body font-medium text-[var(--color-accent-text)] hover:underline">Add a way</button>
                      </div>
                    </div>
                    <Button type="submit" variant="secondary" className="justify-self-start !h-11"><GitFork aria-hidden className="w-4 h-4" /> Add the decision</Button>
                  </div>
                ) : (
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
                  <div>
                    <div className="text-body font-medium text-[var(--color-text)] mb-1.5">Crew <span className="font-normal text-[var(--color-text-muted)] tabular-nums">{qCrew.length ? `${peopleWord(qCrew.length)}: ${crewWords(named(qCrew))}` : "tap a craft for each person"}</span></div>
                    <CrewPicker crew={qCrew} crafts={crafts} onNames={editNames} onChange={setQCrew} />
                  </div>
                  {/* On a phone the button takes its own line: hours, man-hours and a button don't fit 320 px side by side. */}
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label htmlFor="so-hrs" className={labelCls}>Hours</label>
                      <input id="so-hrs" type="number" inputMode="decimal" min={0} step={0.5} value={qHours} onChange={(e) => setQHours(e.target.value)} placeholder="–" className={`${fieldCls} !w-24 text-right tabular-nums`} />
                    </div>
                    <div className="pb-2.5 text-body text-[var(--color-text-muted)] tabular-nums min-w-[6.5rem]">= <b className="text-[var(--color-text)]">{hoursWord(qCrew.length * (Number(qHours) || 0))}</b> man-hrs</div>
                    <Button type="submit" variant="secondary" className="!h-11 max-sm:w-full"><Plus aria-hidden className="w-4 h-4" /> Add step</Button>
                  </div>
                </div>
                )}
              </form>
            )}
            {!editable && !so.steps.length && <p className="text-body text-[var(--color-text-muted)]">No steps written.</p>}
          </section>
        </div>
      </div>

      {/* Leaving with changes not saved: ask. */}
      {leaving && (
        <Modal onClose={() => setLeaving(null)} size="sm" labelledBy="so-leave" zIndex={460}>
          <div className="p-5 grid gap-3">
            <h3 id="so-leave" className="text-section font-semibold text-[var(--color-text)]">Save the step-out?</h3>
            <p className="text-body text-[var(--color-text-muted)]">Your changes to the steps aren&apos;t saved yet.{leaving.to ? ` Next is ${leaving.to}.` : ""}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setLeaving(null)}>Keep editing</Button>
              <Button variant="secondary" onClick={() => { const l = leaving; setLeaving(null); l.then(); }}>{leaving.to ? "Go on without saving" : "Close without saving"}</Button>
              <Button loading={saving} onClick={() => { const l = leaving; void save().then((ok) => { if (ok) { setLeaving(null); l.then(); } }); }}>{leaving.to ? "Save and go on" : "Save and close"}</Button>
            </div>
          </div>
        </Modal>
      )}
      {preview && <PackagePdfView shown={preview} onClose={() => setPreview(null)} />}
      {/* The crafts' names, changed in a sheet (out here, never inside the add-step form). */}
      {namesOpen && naming && <CrewNames naming={naming} typed={typedCrafts} projectName={meta.project} onClose={() => setNamesOpen(false)} />}
    </Modal>
  );
}

/** The lifting the job needs: None, or any of a crane, a carry deck and a
 *  forklift together (each a toggle); a crane's and a carry deck's size
 *  when picked. */
function Lifting({ so, disabled, change }: { so: StepOut; disabled?: boolean; change: (fn: (s: StepOut) => StepOut) => void }) {
  const lifts = liftingWords(so);
  const none = lifts !== null && lifts.length === 0;
  const kinds = [["crane", "Crane"], ["carryDeck", "Carry deck"], ["forklift", "Forklift"]] as const;
  const btn = (on: boolean, amber: boolean) => `h-9 pointer-coarse:h-11 px-3 rounded-md text-body font-medium disabled:opacity-50 ${on ? (amber ? "bg-[var(--state-held)] text-white" : "bg-[var(--color-text)] text-[var(--color-surface)]") : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`;
  return (
    <div className="grid gap-2 content-start">
      <div id="so-lift" className={labelCls}>Lifting <span className="font-normal text-[var(--color-text-muted)]">· pick any</span></div>
      <div role="group" aria-labelledby="so-lift" className="inline-flex flex-wrap justify-self-start rounded-lg border border-[var(--color-border-strong)] p-0.5">
        <button type="button" aria-pressed={none} disabled={disabled} onClick={() => change((s) => ({ ...s, crane: false, carryDeck: false, forklift: false }))} className={btn(none, false)}>None</button>
        {kinds.map(([k, w]) => (
          <button key={k} type="button" aria-pressed={!!so[k]} disabled={disabled}
            onClick={() => change((s) => {
              const next = { ...s, [k]: !s[k] };
              // Picking one says the others aren't needed unless picked too.
              for (const [o] of kinds) if (o !== k && next[o] == null) next[o] = false;
              return next;
            })} className={btn(!!so[k], true)}>{w}</button>
        ))}
      </div>
      {/* Each picked one's size, named beside its box. */}
      {([["crane", "craneSize", "Crane", "40 ton"], ["carryDeck", "carryDeckSize", "Carry deck", "15 ton"]] as const).filter(([k]) => so[k]).map(([k, sizeKey, w, eg]) => (
        <label key={k} className="flex items-center gap-2">
          <span className="w-20 shrink-0 text-body text-[var(--color-text-muted)]">{w}</span>
          <input aria-label={`${w} size`} disabled={disabled} value={so[sizeKey] ?? ""} placeholder={`Size, e.g. ${eg}`} onChange={(e) => { const v = e.target.value; change((s) => ({ ...s, [sizeKey]: v })); }} className={fieldCls} />
        </label>
      ))}
    </div>
  );
}

/** No or Yes, side by side (unset until one is picked). */
function YesNo({ id, label, quiet, value, disabled, onChange }: { id: string; label: string; quiet?: boolean; value: boolean | null | undefined; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div>
      {/* `quiet`: the label is for screen readers (the field above names it). */}
      <div id={id} className={quiet ? "sr-only" : labelCls}>{label}</div>
      <div role="radiogroup" aria-labelledby={id} className="inline-flex rounded-lg border border-[var(--color-border-strong)] p-0.5">
        {([[false, "No"], [true, "Yes"]] as const).map(([v, w]) => (
          <button key={w} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onChange(v)}
            className={`h-9 pointer-coarse:h-11 min-w-[3.5rem] px-3 rounded-md text-body font-medium disabled:opacity-50 disabled:cursor-not-allowed ${value === v ? (v ? "bg-[var(--state-held)] text-white" : "bg-[var(--color-text)] text-[var(--color-surface)]") : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>{w}</button>
        ))}
      </div>
    </div>
  );
}

/** The crew, one craft per person: tap a craft to add a person, the minus
 *  to take one off; any other craft can be typed. The crafts go by the
 *  names in force (`crafts`); the crew keeps each person's craft by its key. */
function CrewPicker({ crew, crafts, onNames, onChange }: { crew: string[]; crafts: CraftName[]; onNames?: () => void; onChange: (crew: string[]) => void }) {
  const [more, setMore] = useState(false);
  const [other, setOther] = useState("");
  const norm = (c: string) => c.trim().toUpperCase();
  const keys = crew.map(norm);
  const count = (key: string) => keys.filter((x) => x === key).length;
  const listed = crafts.map((c) => ({ key: norm(c.key), code: c.code, word: c.word }));
  // Crafts on this crew that the list doesn't have (typed here), by the name they were typed under.
  const extra = [...new Set(keys)].filter((k) => k && !listed.some((c) => c.key === k)).map((k) => ({ key: k, code: craftCode(k.replace(/#\d+$/, "")), word: "" }));
  // Before "More crafts": the first six, and any other craft this crew already has (never hidden).
  const shown = [...listed.filter((c, i) => more || i < MAIN || count(c.key) > 0), ...extra];
  const take = (key: string) => { const i = keys.lastIndexOf(key); if (i >= 0) onChange(crew.filter((_, j) => j !== i)); };
  const addOther = () => {
    const typed = craftCode(other);
    if (!typed) return;
    // A craft the list has goes in as that craft: by its short name first, then its key.
    const hit = listed.find((c) => norm(c.code) === typed) ?? listed.find((c) => c.key === typed);
    onChange([...crew, hit ? hit.key : typed]);
    setOther("");
  };
  const link = "h-9 pointer-coarse:h-11 px-2 text-body font-medium text-[var(--color-accent-text)] hover:underline";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((c) => {
        const n = count(c.key);
        return (
          <span key={c.key} className={`inline-flex items-stretch rounded-lg border ${n ? "border-[var(--color-text)] bg-[var(--color-surface)]" : "border-[var(--color-border-strong)]"}`}>
            {n > 0 && <button type="button" aria-label={`One fewer ${c.code}`} onClick={() => take(c.key)} className="w-8 pointer-coarse:w-11 grid place-items-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] border-r border-[var(--color-border)]"><Minus aria-hidden className="w-3.5 h-3.5" /></button>}
            <button type="button" title={c.word || undefined} aria-label={`Add a ${c.word || c.code}${n ? ` (${n} now)` : ""}`} onClick={() => onChange([...crew, c.key])}
              className="h-9 pointer-coarse:h-11 px-2.5 inline-flex items-center gap-1.5 text-body font-semibold tracking-[0.02em] text-[var(--color-text)]">
              {n > 0 && <span className="tabular-nums">{n}</span>}{c.code}
            </button>
          </span>
        );
      })}
      {!more
        ? <button type="button" onClick={() => setMore(true)} className={link}>More crafts</button>
        // Not a form: this picker sits inside the add-step form, and a form
        // inside a form sends the whole page away (lesson 112).
        : <span className="inline-flex items-center gap-1.5">
            <input aria-label="Another craft" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Other craft" enterKeyHint="done" className={`${fieldCls} !w-32`}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addOther(); } }} />
            <Button type="button" variant="secondary" size="sm" onClick={addOther}>Add craft</Button>
          </span>}
      {/* The names themselves are changed in their own sheet. */}
      {onNames && <button type="button" onClick={onNames} className={link}>Edit names</button>}
    </div>
  );
}
