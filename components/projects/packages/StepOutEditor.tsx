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
//
// Adding a step is always in view: on a wide screen the add bar stands
// under the steps and never scrolls away (one line until it's used); on a
// narrow one a bar at the bottom holds Undo, Redo, Add a step and Save, and
// the add form opens in a sheet. Every change can be undone and redone
// (lib/editHistory; Ctrl+Z, Ctrl+Shift+Z).

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Check, ChevronDown, Copy, CornerDownRight, Eye, GitFork, GripVertical, ImageOff, Minus, Plus, Redo2, Trash2, Undo2, X } from "lucide-react";
import LookUp, { LookUpRow, LookUpSheet, type LookUpData, type LookUpState } from "@/components/projects/packages/LookUp";
import { clearDraft, readDraft, writeDraft } from "@/hooks/useDraft";
import { draftBackNote, draftBody, isDraftBackNote, readSoDraft, soDraftKey } from "@/lib/stepOutDraft";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import FormSheet from "@/components/ui/FormSheet";
import { Segmented } from "@/components/ui/Segmented";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { layerMark, nothingAbove } from "@/hooks/useEscapeClose";
import { NO_SNAPS, back, forward, snap, type Snaps } from "@/lib/editHistory";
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
  STEP_OUT_FACTS, byCraftLabel, copySteps, craftCode, craftHours, crewAndHours, crewCount, crewShown, isDecision, liftingWords, peopleWord, stepAsUsed, stepClock, stepOutShown, stepOutTotals, stepOutWithDefaults, stepOutsLike, stepPlan, stepsUsedElsewhere, totalsWords,
  type CraftName, type DecisionOption, type JobStep, type OtherCondition, type StepOut, type StepOutLike, type StepPhase,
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

/** What's being written: the step-out as typed, and the boxes typed in. */
interface Draft { typed: StepOut; touched: ReadonlySet<keyof StepOut> }
/** The draft, every change to it kept for Undo and Redo, and the last
 *  removal said back ("Removed: Pull the bundle"). */
interface Doc extends Draft { hist: Snaps<Draft>; note: string | null }
/** How a change is kept: `key` names the box being typed in (more typing
 *  there within a moment is the same change); `touch` marks a fact as typed
 *  by a person; `say` is a change said back with its Undo ("Removed: Pull the bundle"). */
interface ChangeHow { key?: string; touch?: keyof StepOut; say?: string }
/** A step's boxes that are typed or tapped a few times in a row. */
const TYPED_IN = new Set(["task", "why", "hours", "crew"]);

/** The facts the app fills in, as they're said back ("Filled in for you: unit, drawing"). */
const FILLED: Array<[keyof StepOut & ("unit" | "equipmentNo" | "drawingNo" | "opsSystem" | "estimator"), string]> = [
  ["unit", "unit"], ["equipmentNo", "equipment"], ["drawingNo", "drawing"], ["opsSystem", "operations system"], ["estimator", "estimator"],
];

export default function StepOutEditor({ orgId, projectId, pkg, group, drawings, inPackage, lookUp, known, drawingsHelp, coverPhoto, others, like, meta, projectType, actorEmail, canEdit, onClose, nav, naming }: {
  orgId: string; projectId: string; pkg: WoPackage;
  /** What can be read beside the step-out: the builder's own Look up (the
   *  same column, in the same place, as in the package). A document opens
   *  over the step-out; a way out keeps what's typed. */
  lookUp: { data: LookUpData; state: LookUpState; onOpenDoc: (docId: string) => void; onDoor: (href: string, to: string) => void };
  /** The package's drawings, each one opening over the step-out. */
  inPackage?: Array<{ title: string; docId?: string }>;
  /** The project's other written step-outs, by package: a new one can
   *  start from one of them (like equipment is offered first). */
  like?: StepOutLike[];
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
  // What's typed, the boxes a person has typed in (the app never fills those
  // again), and every change, kept for Undo and Redo.
  // What was typed here and never saved is back as it was, said, with Undo
  // back to what's saved (lib/stepOutDraft: kept on this device only).
  const draftKey = editable && actorEmail ? soDraftKey(actorEmail, projectId, pkg.key) : null;
  const [draft0] = useState(() => (draftKey ? readSoDraft(readDraft<unknown>(draftKey)) : null));
  const [doc, setDoc] = useState<Doc>(() => (draft0?.typed
    ? { typed: draft0.typed, touched: new Set(draft0.touched as Array<keyof StepOut>), hist: snap<Draft>(NO_SNAPS, { typed: start, touched: new Set() }, undefined, 0), note: draftBackNote(draft0.at, new Date()) }
    : { typed: start, touched: new Set(), hist: NO_SNAPS, note: null }));
  const { typed, touched } = doc;
  // What the package has: the step-out as it opened, then as last saved.
  const [saved, setSaved] = useState<StepOut>(start);
  // What the app knows shows in a box nobody has typed in while it's
  // blank: the unit, the drawing, the name. It can come after the page
  // opened (a drawing just added, the unit just read) and still land.
  // Like the other defaults, it isn't a change to save on its own.
  const so = useMemo<StepOut>(() => {
    // (A box someone emptied on purpose and saved stays empty.)
    const fill = (k: "unit" | "drawingNo" | "estimator", v: string | undefined) => (v && !touched.has(k) && !typed[k]?.trim() && !typed.blank?.includes(k) ? v : typed[k]);
    return { ...typed, unit: fill("unit", known?.unit), drawingNo: fill("drawingNo", drawing), estimator: fill("estimator", mine) };
  }, [typed, touched, known?.unit, drawing, mine]);
  // Changed since it was saved. Undo all the way back to what's saved and
  // there is nothing to save again.
  const dirty = typed !== saved;
  const [saving, setSaving] = useState(false);
  // (Typing that came back was typed over the save of its own day: if
  // someone has saved since, saving asks before theirs is replaced.)
  const [savedAt, setSavedAt] = useState<string | null>(draft0?.typed ? draft0.base : pkg.stepOut?.updatedAt ?? null);
  // The package's own save, as last known here. Undo all the way back to
  // it and what's on screen is that save again: no ask on the next save.
  const [serverAt, setServerAt] = useState<string | null>(pkg.stepOut?.updatedAt ?? null);
  // The save the typing on screen was built on.
  const baseAt = dirty ? savedAt : serverAt;
  const [err, setErr] = useState<string | null>(null);
  // Leaving with changes not saved: where to (closing, or another package's step-out).
  const [leaving, setLeaving] = useState<null | { then: () => void; to?: string }>(null);
  // Someone else saved this step-out while it was open here: ask before theirs is replaced.
  const [clash, setClash] = useState<null | { by: string; at: string; theirs: StepOut }>(null);
  const [preview, setPreview] = useState<ShownPdf | null>(null);
  // The job's facts start folded: the line says what's in them (and what the
  // app filled in, and what isn't answered), so the steps are in view first.
  const [factsOpen, setFactsOpen] = useState(false);
  // A wide screen: Look up beside the steps, the add bar standing under
  // them. Narrower: one column, Look up and the add form each in a sheet.
  const wide = useMediaQuery("(min-width: 1024px)");
  const [lookOpen, setLookOpen] = useState(false);
  const [crewOpen, setCrewOpen] = useState<string | null>(null);
  // The crafts by the names in force: a step keeps each person's craft by
  // its key, the screen and the page show its name.
  const crafts = naming?.list ?? APP_CRAFTS;
  const [namesOpen, setNamesOpen] = useState(false);
  const named = (crew: string[] | undefined) => crewShown(crew, crafts);

  // Every change keeps what there was before it, for Undo.
  const change = (fn: (s: StepOut) => StepOut, how?: ChangeHow) => {
    const at = Date.now();
    setDoc((d) => {
      const next = fn(d.typed);
      if (next === d.typed) return d;
      const touched = how?.touch && !d.touched.has(how.touch) ? new Set(d.touched).add(how.touch) : d.touched;
      return { typed: next, touched, hist: snap(d.hist, { typed: d.typed, touched: d.touched }, how?.key, at), note: how?.say ?? null };
    });
    setErr(null);
  };
  const undo = () => { setDoc((d) => { const r = back(d.hist, { typed: d.typed, touched: d.touched }); return r ? { ...r.to, hist: r.h, note: null } : d; }); setErr(null); };
  const redo = () => { const at = Date.now(); setDoc((d) => { const r = forward(d.hist, { typed: d.typed, touched: d.touched }, at); return r ? { ...r.to, hist: r.h, note: null } : d; }); setErr(null); };
  const canUndo = doc.hist.past.length > 0, canRedo = doc.hist.future.length > 0;
  const set = <K extends keyof StepOut>(k: K, v: StepOut[K]) => change((s) => ({ ...s, [k]: v }), { key: `fact:${String(k)}`, touch: k });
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
  const setStep = (id: string, patch: Partial<JobStep>) => {
    const boxes = Object.keys(patch);
    change((s) => ({ ...s, steps: s.steps.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), boxes.every((b) => TYPED_IN.has(b)) ? { key: `step:${id}:${boxes.join()}` } : undefined);
  };
  // An "Other" condition: changed, added (the blank one, once it's named) or removed (null).
  // The blank one keeps its id once it's named, so typing in it never loses its place.
  const [blankId] = useState(newStepId);
  const setOther = (id: string, patch: Partial<OtherCondition> | null) => change((s) => {
    const list = s.otherConditions ?? [];
    if (patch === null) return { ...s, otherConditions: list.filter((c) => c.id !== id) };
    if (!list.some((c) => c.id === id)) return { ...s, otherConditions: [...list, { id, name: "", needed: null, ...patch }] };
    return { ...s, otherConditions: list.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
  }, patch && "name" in patch ? { key: `other:${id}` } : undefined);

  // The facts emptied on purpose: they stay empty, here and on the print
  // (the look at the page before Save carries them too).
  const emptied = STEP_OUT_FACTS.filter((k) => !so[k]?.trim() && (touched.has(k) || !!typed.blank?.includes(k)));

  // `over`: save over what someone else saved meanwhile (asked first).
  const save = async (over = false): Promise<boolean> => {
    setSaving(true); setErr(null);
    // What's being saved: anything typed while it saves is a new change.
    const was = typed;
    let other: { by: string; at: string; theirs: StepOut } | null = null;
    // A step typed in the add bar and not added yet goes in with the save.
    const extra = barStep();
    try {
      const at = new Date().toISOString();
      const kept = [...so.steps, ...(extra ? [extra] : [])].filter((x) => x.task.trim());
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
      await updatePackage(orgId, projectId, pkg.key, (p) => {
        // Saved by someone else since this one opened (or was last saved
        // here): theirs isn't replaced without asking.
        other = !over && p.stepOut?.updatedAt && p.stepOut.updatedAt !== baseAt ? { by: p.stepOut.updatedBy ?? "", at: p.stepOut.updatedAt, theirs: p.stepOut } : null;
        if (other) throw new Error("clash");
        return { ...p, stepOut: clean };
      });
      sayPackagesChanged(projectId);
      // Anything typed while it was saving stays, still to be saved.
      const now = Date.now();
      // ("Your typing is back. It isn't saved yet." isn't true now: it goes.)
      setDoc((d) => {
        const note = extra || isDraftBackNote(d.note) ? null : d.note;
        if (d.typed === was) return { ...d, typed: clean, hist: extra ? snap(d.hist, { typed: d.typed, touched: d.touched }, undefined, now) : d.hist, note };
        return extra ? { ...d, typed: { ...d.typed, steps: [...d.typed.steps, extra] }, note } : { ...d, note };
      });
      setSaved(clean); setSavedAt(at); setServerAt(at); setClash(null);
      dropDraft();
      if (extra) barAdded(extra);
      return true;
    } catch (e) {
      if (other) { setClash(other); setLeaving(null); } else setErr(sayError(e));
      return false;
    }
    finally { setSaving(false); }
  };
  const close = () => { if (unsaved) setLeaving({ then: onClose }); else { dropDraft(); onClose(); } };

  // Ctrl+Z takes back the last change, Ctrl+Shift+Z (or Ctrl+Y) puts it
  // back: anywhere in the editor while it is the dialog on top. The add
  // bar's own boxes keep the browser's undo (what's typed there isn't a
  // step yet).
  const keys = useRef({ undo, redo });
  useEffect(() => { keys.current = { undo, redo }; });
  const mark = useRef(0);
  useEffect(() => {
    if (!editable) return;
    mark.current = layerMark();
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      const k = e.key.toLowerCase();
      const again = (k === "z" && e.shiftKey) || k === "y";
      if (k !== "z" && !again) return;
      if (!nothingAbove(mark.current)) return;
      // (Boxes whose words aren't the step-out's own, the search in Look up
      // and a craft being named, keep the browser's undo too.)
      if ((e.target as HTMLElement | null)?.closest?.("#so-add, [data-lookup], [data-own-undo]")) return;
      e.preventDefault();
      if (again) keys.current.redo(); else keys.current.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable]);
  const goTo = (to: { key: string; label: string }) => {
    if (!nav) return;
    const then = () => nav.go(to.key);
    if (unsaved) setLeaving({ then, to: to.label }); else { dropDraft(); then(); }
  };
  const look = async () => {
    try {
      const pdf = await stepOutPdf({ ...meta, projectType }, stepOutShown({ ...so, blank: emptied }, crafts));
      setPreview({ pdf, fileName: `Step-out ${meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment}.pdf`, title: meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment, kicker: dirty || waits.length ? "Step-out · page 2 · as it prints once saved" : "Step-out · page 2 · as it prints" });
    } catch (e) { setErr(sayError(e)); }
  };
  // Theirs, as they saved it: read over the step-out, with what's typed
  // here kept as it is (saving asks again while theirs is the newer save).
  const lookTheirs = async (c: { by: string; at: string; theirs: StepOut }) => {
    try {
      const pdf = await stepOutPdf({ ...meta, projectType }, stepOutShown(c.theirs, crafts));
      setClash(null);
      setPreview({ pdf, fileName: `Step-out ${meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment} (theirs).pdf`, title: meta.wos.length ? `WO ${meta.wos.join(", ")}` : meta.equipment, kicker: `Step-out · as ${c.by || "someone else"} saved it ${when(c.at)}` });
    } catch (e) { setErr(sayError(e)); }
  };

  // ── The add bar ──
  const PHASES = phasesFor(projectType);
  const lastPhase = so.steps.length ? so.steps[so.steps.length - 1].phase : "pre";
  // (A step typed here and never added is back in the bar, as it was.)
  const [qPhase, setQPhase] = useState<StepPhase>(draft0?.bar?.phase ?? lastPhase);
  const [qTask, setQTask] = useState(draft0?.bar?.task ?? "");
  const [qCrew, setQCrew] = useState<string[]>(draft0?.bar?.crew ?? []);
  const [qHours, setQHours] = useState(draft0?.bar?.hours ?? "");
  // A step, or a decision (its question, why it isn't settled, its ways).
  const [qMode, setQMode] = useState<"step" | "decision">(draft0?.bar?.mode ?? "step");
  const [qWhy, setQWhy] = useState(draft0?.bar?.why ?? "");
  const [qWays, setQWays] = useState<string[]>(draft0?.bar?.ways ?? ["", ""]);
  // Adding steps onto one way of a decision.
  const [qPath, setQPath] = useState<{ decision: string; option: string } | null>(draft0?.bar?.path ?? null);
  const taskIn = useRef<HTMLInputElement>(null);
  // The add bar: on a wide screen it stands under the steps, one line until
  // it's used (`barOpen`); narrower, it opens in a sheet (`addOpen`).
  const [barOpen, setBarOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // What was just added, said back in the bar (in a sheet the list is behind it).
  const [added, setAdded] = useState<string | null>(null);
  const toBar = () => {
    if (wide) { setBarOpen(true); requestAnimationFrame(() => taskIn.current?.focus()); }
    else setAddOpen(true);
  };
  // A press anywhere else folds the wide bar again, when nothing is typed in it.
  useEffect(() => {
    if (!wide || !barOpen || qTask.trim() || qMode === "decision") return;
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      // Only a press in the editor itself (not in a sheet opened over it).
      const editor = document.getElementById("so-title")?.closest("[role='dialog']");
      // (Nor a press in Look up: reading beside the bar leaves it as it is.)
      if (t && editor?.contains(t) && !t.closest("#so-add") && !t.closest("[data-lookup]")) setBarOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [wide, barOpen, qTask, qMode]);
  const show = (id: string) => requestAnimationFrame(() => document.querySelector(`[data-step="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  const pathDecision = qPath ? so.steps.find((x) => x.id === qPath.decision && isDecision(x)) : undefined;
  const pathWay = pathDecision?.options?.find((o) => o.id === qPath?.option);
  // What the add bar holds, as the step or decision it adds (null: nothing typed).
  const barStep = (task = qTask): JobStep | null => {
    const t = task.trim();
    if (!t) return null;
    if (qMode === "decision") {
      const options: DecisionOption[] = qWays.map((w, i) => ({ id: newStepId(), word: w.trim() || `Way ${i + 1}` }));
      return { id: newStepId(), phase: qPhase, task: t, crew: [], hours: null, kind: "decision", options, ...(qWhy.trim() ? { why: qWhy.trim() } : {}) };
    }
    const h = qHours.trim() === "" ? null : Math.max(0, Number(qHours));
    const path = pathDecision && pathWay ? { decision: pathDecision.id, option: pathWay.id } : undefined;
    return { id: newStepId(), phase: pathDecision ? pathDecision.phase : qPhase, task: t, crew: qCrew, hours: Number.isFinite(h as number) ? h : null, ...(path ? { path } : {}) };
  };
  // The bar once its step is in: said back, and ready for the next (the crew and hours stay).
  const barAdded = (st: JobStep) => {
    const code = PHASES.find((p) => p.id === st.phase)?.code ?? "";
    if (isDecision(st)) {
      // Straight on to the first way's steps.
      setQMode("step"); setQWhy(""); setQWays(["", ""]);
      setQPath({ decision: st.id, option: st.options![0].id });
      setAdded(`the decision "${st.task}" in ${code}. Now the steps if ${st.options![0].word}.`);
    } else setAdded(`"${st.task}" ${st.path && pathWay ? `if ${pathWay.word || "this way"}` : `in ${code}`}. Type the next one.`);
    setQTask("");
  };
  const add = (task = qTask) => {
    const st = barStep(task);
    if (!st) { taskIn.current?.focus(); return; }
    change((s) => ({ ...s, steps: [...s.steps, st] }));
    barAdded(st);
    taskIn.current?.focus(); show(st.id);
  };
  // A computer: the box is ready to type in. Never on a phone: the keyboard
  // would come up over the sheet for a tap that only picked something.
  const focusTask = () => { if (window.matchMedia("(pointer: fine)").matches) taskIn.current?.focus(); };
  // A step typed in the bar and not added yet counts as not saved: Save
  // puts it in, and leaving asks.
  const unsaved = dirty || (editable && !!qTask.trim());
  // Leaving the page (a refresh, the tab closed) with changes not saved: the browser asks first.
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);
  const addTo = (ph: StepPhase) => { setQPhase(ph); setQPath(null); setQMode("step"); toBar(); };
  const addToWay = (decision: string, option: string) => { setQPath({ decision, option }); setQMode("step"); toBar(); };

  // ── Kept on this device until it's saved (lib/stepOutDraft) ──
  // A moment after typing stops, what isn't saved is kept here; once it's
  // saved (or undone back to what's saved) it's cleared. A way out of the
  // step-out keeps it at once, so there is nothing to answer before going
  // to read something.
  const kept = useRef<string | null>(draft0 ? draftBody(draft0) : null);
  const keepDraft = (): boolean => {
    if (!draftKey) return false;
    const d = { base: baseAt, typed: dirty ? typed : null, touched: [...touched] as string[], bar: qTask.trim() ? { task: qTask, crew: qCrew, hours: qHours, mode: qMode, why: qWhy, ways: qWays, phase: qPhase, path: qPath } : null };
    const body = draftBody(d);
    if (kept.current === body) return true;
    if (!writeDraft(draftKey, { ...d, at: new Date().toISOString() })) return false;
    kept.current = body;
    return true;
  };
  const dropDraft = () => { if (draftKey) clearDraft(draftKey); kept.current = null; };
  const drafts = useRef({ keepDraft, dropDraft });
  useEffect(() => { drafts.current = { keepDraft, dropDraft }; });
  useEffect(() => {
    if (!draftKey) return;
    const t = setTimeout(() => { if (unsaved) drafts.current.keepDraft(); else drafts.current.dropDraft(); }, 400);
    return () => clearTimeout(t);
  }, [draftKey, unsaved, typed, touched, qTask, qCrew, qHours, qMode, qWhy, qWays, qPhase, qPath, baseAt]);
  // A step that was typed in the add bar and never added: the bar is open on it.
  const openBarOn = useRef(() => { if (window.matchMedia("(min-width: 1024px)").matches) setBarOpen(true); else setAddOpen(true); });
  useEffect(() => {
    if (!draft0?.bar) return;
    const raf = requestAnimationFrame(() => openBarOn.current());
    return () => cancelAnimationFrame(raf);
  }, [draft0]);
  // Let in to edit only after it opened (who may edit is read after the
  // page draws): what was kept here comes back then, the same as at
  // opening. A draft is never thrown away before it has been read.
  const tookDraft = useRef(!!draftKey);
  useEffect(() => {
    if (!draftKey || tookDraft.current) return;
    tookDraft.current = true;
    const d = readSoDraft(readDraft<unknown>(draftKey));
    if (!d) return;
    kept.current = draftBody(d);
    const t = d.typed;
    if (t) {
      setDoc((x) => (x.typed !== start || x.hist.past.length ? x
        : { typed: t, touched: new Set(d.touched as Array<keyof StepOut>), hist: snap<Draft>(NO_SNAPS, { typed: start, touched: new Set() }, undefined, 0), note: draftBackNote(d.at, new Date()) }));
      setSavedAt(d.base);
    }
    const b = d.bar;
    if (b) {
      setQTask(b.task); setQCrew(b.crew); setQHours(b.hours); setQMode(b.mode); setQWhy(b.why); setQWays(b.ways);
      if (b.phase) setQPhase(b.phase);
      setQPath(b.path ?? null);
      requestAnimationFrame(() => openBarOn.current());
    }
  }, [draftKey, start]);

  // ── Look up ──
  // A way out (the equipment's page, the Materials tab, the library):
  // what's typed stays on this device and is back with the step-out. Only
  // when this device won't keep it does leaving ask.
  const door = (href: string, to: string) => {
    const go = () => lookUp.onDoor(href, to);
    if (!unsaved) { dropDraft(); go(); } else if (keepDraft()) go(); else setLeaving({ then: go, to });
  };
  // A part of the work order, or a step from a step-out already written,
  // lands in the add bar: nothing is added until Add.
  const toStep = (task: string, crew?: string[], hours?: number | null) => {
    setLookOpen(false); setQMode("step"); setQTask(task);
    if (crew) setQCrew(crew);
    if (hours !== undefined) setQHours(hours == null ? "" : String(hours));
    toBar();
  };
  const toDecision = (wo: ScopeWO) => {
    setLookOpen(false); setQMode("decision"); setQPath(null); setQPhase(PHASES[1].id);
    setQTask("What's found on inspection?"); setQWhy(`WO ${wo.wo} depends on what's found`); setQWays(["As found", "More work"]);
    toBar();
  };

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
  const removeWith = (words: string, ids: Set<string>) => change((s) => ({ ...s, steps: s.steps.filter((x) => !ids.has(x.id)) }), { say: `Removed: ${words}` });
  // A new step-out can start from one already written on like equipment:
  // its steps come over as a copy (crew, hours, decisions and all).
  const startFrom = (from: StepOutLike) => {
    const steps = copySteps(from.stepOut.steps);
    change((s) => ({ ...s, steps: [...s.steps, ...steps] }), { say: `Copied ${steps.length} step${steps.length === 1 ? "" : "s"} from ${from.name}` });
  };
  const likes = useMemo(() => stepOutsLike(like ?? [], pkg.equipment), [like, pkg.equipment]);
  const [likesAll, setLikesAll] = useState(false);
  // A way renamed, or taken off (`word` null; `gone` is how it's said back).
  const setWay = (decisionId: string, optionId: string, word: string | null, gone?: string) => change((s) => ({
    ...s,
    steps: s.steps.flatMap((x) => {
      if (x.id === decisionId) return [{ ...x, options: word === null ? (x.options ?? []).filter((o) => o.id !== optionId) : (x.options ?? []).map((o) => (o.id === optionId ? { ...o, word } : o)) }];
      // A way taken off takes its steps with it (Undo brings them back).
      if (word === null && x.path?.decision === decisionId && x.path.option === optionId) return [];
      return [x];
    }),
  }), word === null ? { say: `Removed: ${gone ?? "a way"}` } : { key: `way:${optionId}` });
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
  // Undo and Redo: beside Save on a wide screen, in the bottom bar on a narrow one.
  const tool = "w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 pointer-coarse:flex-col pointer-coarse:gap-1 shrink-0 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed";
  const tools = editable && (
    <span className="inline-flex items-center shrink-0">
      {/* (On a touch screen the word stands under the arrow: no tooltip there.) */}
      <button type="button" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo the last change (Ctrl+Z)" className={tool}><Undo2 aria-hidden className="w-4 h-4" /><span aria-hidden className="hidden pointer-coarse:block text-caption leading-none">Undo</span></button>
      <button type="button" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" className={tool}><Redo2 aria-hidden className="w-4 h-4" /><span aria-hidden className="hidden pointer-coarse:block text-caption leading-none">Redo</span></button>
    </span>
  );
  // What the app filled in can be kept as it stands: Save is open for it too.
  const saveBtn = editable && <Button loading={saving} disabled={!(unsaved || appFilled.length > 0) || saving} onClick={() => void save()}>Save</Button>;
  // The whole add form shows in a sheet, and under the steps once it's in use.
  const full = !wide || barOpen;
  // The job's conditions with no answer yet (the print leaves them blank).
  const unanswered = [so.suppliedAir == null ? "supplied air" : "", liftingWords(so) === null ? "lifting" : "", so.firewatch == null ? "firewatch" : ""].filter(Boolean);
  // A step picked from the suggestions brings the crew and hours it had on
  // another package, when the bar has none set yet.
  const pickSug = (sug: string) => {
    setQTask(sug);
    const was = !qCrew.length && !qHours.trim() ? stepAsUsed(others, sug) : null;
    if (was) { setQCrew(was.crew); setQHours(was.hours == null ? "" : String(was.hours)); }
    focusTask();
  };
  const status = saving ? "Saving…" : unsaved ? "Not saved yet" : waits.length ? `Save to print ${waits.join(" and ")}` : baseAt ? `Saved ${when(baseAt)}` : "Not written yet";
  const seePage = <Button variant="secondary" onClick={() => void look()}><Eye aria-hidden className="w-4 h-4" /> See the page</Button>;
  // The last change that is said back (a removal, steps copied in), with
  // its Undo: pinned over the add bar, in view wherever the list is scrolled.
  const noteBand = doc.note && (
    <p role="status" className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] px-4 sm:px-6 flex items-center gap-3 text-body text-[var(--color-text)]">
      <span className="flex-1 min-w-0 truncate">{doc.note}</span>
      <button type="button" className="shrink-0 min-h-10 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline" onClick={undo}>Undo</button>
    </p>
  );
  // ── Look up: what the job is and what the app has on it ──
  // The builder's own column, with what the step-out adds to it: the
  // equipment's photo, and each part of the work orders ticked once a step
  // covers it (one press makes a step of one that isn't).
  // No photo is one quiet line, never an empty box: the facts under it are
  // what was come for. In the sheet the photo keeps to a strip so the work
  // orders start on the first screen.
  const figure = (docked: boolean) => coverPhoto ? (
    <figure className="grid gap-1.5">
      <SignedImg path={coverPhoto.path} alt={coverPhoto.title || "The equipment"}
        className={`w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] ${docked ? "aspect-[4/3] object-cover" : "h-44 object-contain"}`} />
      {coverPhoto.title && <figcaption className="text-caption text-[var(--color-text-muted)]">{coverPhoto.title}</figcaption>}
    </figure>
  ) : (
    <p className="flex items-start gap-2 text-caption text-[var(--color-text-muted)]">
      <ImageOff aria-hidden className="w-4 h-4 shrink-0 mt-0.5" />
      <span>No photo on the cover yet.{editable ? " Add one on the cover sheet so the crew sees the equipment." : ""}</span>
    </p>
  );
  const woExtra = (wo: ScopeWO) => {
    const items = scope.find((x) => x.wo.wo === wo.wo)?.items ?? [];
    return (
      <>
        {wo.conditional && (
          <p className="flex flex-wrap items-center gap-x-1.5 text-caption text-[var(--color-text)]">
            <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-held)]" />Depends on what&apos;s found
            {editable && <button type="button" onClick={() => toDecision(wo)} className="min-h-8 pointer-coarse:min-h-11 px-1 font-medium text-[var(--color-accent-text)] hover:underline">Add a decision for it</button>}
          </p>
        )}
        {items.length > 0 && (
          <ul className="mt-1 grid gap-1">
            {items.map(({ p, done }) => (
              <li key={p} className="flex items-start gap-2">
                <span aria-hidden className={`mt-0.5 w-4 h-4 shrink-0 rounded-full grid place-items-center ${done ? "bg-[var(--state-released)] text-white" : "border border-[var(--color-border-strong)]"}`}>{done && <Check className="w-3 h-3" strokeWidth={3} />}</span>
                <span className={`flex-1 min-w-0 text-body [overflow-wrap:anywhere] ${done ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"}`}>{p}<span className="sr-only">{done ? " (has a step)" : " (no step yet)"}</span></span>
                {!done && editable && <button type="button" onClick={() => toStep(p)} className="shrink-0 min-h-8 pointer-coarse:min-h-11 px-1 text-caption font-medium text-[var(--color-accent-text)] hover:underline">Make it a step</button>}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  };
  const scopeSays = scope.some((x) => x.items.length);
  const lookUpEl = (docked: boolean) => (
    <LookUp data={lookUp.data} state={lookUp.state} onOpenDoc={lookUp.onOpenDoc} onDoor={door} docked={docked} className={docked ? "px-4 py-5" : ""}
      photo={figure(docked)} inPackage={inPackage ?? drawings.map((d) => ({ title: d }))}
      woNote={!scopeSays ? undefined : scopeLeft ? `${scopeLeft} not in a step` : "All in a step"} woExtra={woExtra}
      onUseStep={editable ? (s) => toStep(s.task, s.crew ?? [], s.hours ?? null) : undefined} />
  );
  return (
    <Modal onClose={close} size="full" dismissable={!saving} outsideCloses={false} labelledBy="so-title">
      {/* Header: what this is, saved or not, look at the page. On a wide
          screen Undo, Redo and Save are here too; narrower, they are in the
          bar at the bottom, in reach, with Add a step. */}
      <div className="px-4 sm:px-6 pt-4 max-sm:pt-1 pb-3 border-b border-[var(--color-border)] grid gap-2 shrink-0">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Step-out · page 2</div>
            <h2 id="so-title" className="font-display text-section font-semibold text-[var(--color-text)] truncate">{title}</h2>
            {/* (A phone keeps the room: the equipment is in the job's band just below.) */}
            <p className="max-sm:hidden text-body text-[var(--color-text-muted)] truncate">{so.equipmentNo || pkg.equipment}</p>
          </div>
          <div className="hidden sm:flex items-center gap-2">
            <span role="status" className="text-caption text-[var(--color-text-muted)] tabular-nums">{status}</span>
            {wide && tools}
            {seePage}
            {wide && saveBtn}
          </div>
          <button type="button" onClick={close} aria-label="Close" className="-mr-2 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 shrink-0 inline-flex items-center justify-center rounded-lg hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"><X className="w-4 h-4" /></button>
        </div>
        <div className="sm:hidden flex items-center gap-2">
          <span role="status" className="flex-1 min-w-0 text-caption text-[var(--color-text-muted)] tabular-nums">{status}</span>
          {seePage}
        </div>
        {/* Narrower than the column: one row, always here, opens it over the step-out. */}
        {!wide && <LookUpRow onClick={() => setLookOpen(true)}
          second={scopeLeft ? `${scopeLeft} thing${scopeLeft === 1 ? "" : "s"} from the work orders not in a step yet` : scopeSays ? "Every part of the work orders has a step" : "The work order, drawings, materials, past jobs"} />}
        {nav && <PackageNavBar nav={nav} disabled={saving} onGo={goTo} />}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar lg:grid lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        {/* ── Look up ── the same column, in the same place, as in the
            package: the work orders, drawings, materials, the equipment.
            (Narrower, the row under the title opens it in a sheet.) */}
        {wide && (
          <aside aria-label="Look up" className="border-r border-[var(--color-border)] bg-[var(--color-surface-2)] overflow-y-auto custom-scrollbar">
            {lookUpEl(true)}
          </aside>
        )}

        {/* ── The step-out ── (one column that can shrink: a long line wraps
            or cuts short inside it, it never pushes the page's side out) */}
        <div className="min-w-0 lg:min-h-0 lg:flex lg:flex-col">
        <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto custom-scrollbar px-4 sm:px-6 py-5 grid grid-cols-[minmax(0,1fr)] gap-6 content-start">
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
            {/* The conditions nobody has answered: said here, so folding them away never hides a question. */}
            {!factsOpen && editable && unanswered.length > 0 && (
              <p className="px-4 pb-3 -mt-1 text-caption text-[var(--color-text)]">
                <span aria-hidden className="inline-block w-2 h-2 mr-1.5 rounded-full bg-[var(--state-held)]" />Not answered yet: {unanswered.join(", ")}.{" "}
                <button type="button" onClick={() => setFactsOpen(true)} className="ui-hit font-medium text-[var(--color-accent-text)] hover:underline">Answer them</button>
              </p>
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
                      {/* Why No and Yes can't be pressed yet. */}
                      {editable && !c.name.trim() && <p className="-mt-1 text-caption text-[var(--color-text-muted)]">Name it first, then say if it&apos;s needed.</p>}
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

            {editable && !ordered.length && (
              <div className="grid gap-3">
                <p className="text-body text-[var(--color-text-muted)]">No steps yet. Start with the first thing the crew does{wide ? ": type it in the bar below." : ": Add a step, below."}</p>
                {/* Or start from a step-out already written, like equipment first. */}
                {likes.length > 0 && (
                  <div className="grid gap-1.5">
                    <h4 className="text-body font-medium text-[var(--color-text)]">Or start from a step-out already written</h4>
                    <ul className="rounded-xl border border-[var(--color-border)] divide-y divide-[var(--color-border)]">
                      {(likesAll ? likes : likes.slice(0, 3)).map((x) => {
                        const t = stepOutTotals(stepOutShown(x.stepOut, crafts));
                        return (
                          <li key={x.key} className="px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="flex-1 min-w-[9rem]">
                              <span className="block text-body font-medium text-[var(--color-text)] break-words">{x.name}{x.equipment && !x.name.includes(x.equipment) ? ` · ${x.equipment}` : ""}</span>
                              <span className="block text-caption text-[var(--color-text-muted)] tabular-nums">{t.steps} step{t.steps === 1 ? "" : "s"}{t.decisions ? ` · ${t.decisions} decision${t.decisions === 1 ? "" : "s"}` : ""} · {totalsWords(t)}</span>
                            </span>
                            <Button type="button" variant="secondary" size="sm" onClick={() => startFrom(x)} aria-label={`Copy the steps of ${x.name}`}><Copy aria-hidden className="w-4 h-4" /> Copy its steps</Button>
                          </li>
                        );
                      })}
                    </ul>
                    {!likesAll && likes.length > 3 && <button type="button" onClick={() => setLikesAll(true)} className="justify-self-start min-h-10 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline">Show all {likes.length}</button>}
                  </div>
                )}
              </div>
            )}

            {ordered.length > 0 && (
              <div aria-hidden className="hidden sm:grid grid-cols-[2rem_minmax(0,1fr)_9rem_5.5rem_3.5rem_4.5rem] pointer-coarse:grid-cols-[2rem_minmax(0,1fr)_9rem_5.5rem_3.5rem_5.5rem] gap-x-2 px-3 -mb-1 text-caption font-medium text-[var(--color-text-muted)]">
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
                ];
                return (
                  <li key={st.id} data-step={st.id} draggable={editable} onDragStart={() => setDrag(st.id)} onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => { if (drag) e.preventDefault(); }} onDrop={() => { dropOn(st.id); setDrag(null); }}
                    className={`px-2 sm:px-3 py-2 grid gap-2 ${drag === st.id ? "opacity-50" : ""}`}>
                    <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] sm:grid-cols-[2rem_minmax(0,1fr)_9rem_5.5rem_3.5rem_auto] items-center gap-x-2 gap-y-2">
                      <span className="flex items-center text-body text-[var(--color-text-muted)] tabular-nums">
                        {editable && <GripVertical aria-hidden className="w-3.5 h-3.5 -ml-1 hidden sm:block pointer-coarse:hidden cursor-grab" />}{n}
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
                      {/* Remove is on the row, one tap, with its Undo pinned in view; the rest is in the menu.
                          (On a phone the two stand one over the other, beside the step.) */}
                      {editable ? (
                        <span className="max-sm:col-start-3 max-sm:row-start-1 max-sm:row-span-2 max-sm:self-start flex max-sm:flex-col-reverse items-center">
                          <button type="button" onClick={() => removeWith(st.task || "a step", new Set([st.id]))} aria-label={`Remove step ${n}`} title="Remove the step"
                            className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]"><X aria-hidden className="w-4 h-4" /></button>
                          <MoreMenu items={menu} iconOnly label={`More for step ${n}`} />
                        </span>
                      ) : <span />}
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
                    onClick: () => removeWith(`${d.task || "a decision"}${onIt.length ? ` and its ${onIt.length} step${onIt.length === 1 ? "" : "s"}` : ""}`, new Set([d.id, ...onIt.map((x) => x.id)])) },
                ];
                return (
                  <li key={d.id} data-step={d.id} className="px-2 sm:px-3 py-3 grid gap-2 bg-[color-mix(in_srgb,var(--state-held)_5%,var(--color-surface))]">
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
                            {editable && (d.options?.length ?? 0) > 2 && <button type="button" onClick={() => setWay(d.id, o.id, null, `the way "${o.word || `Way ${oi + 1}`}"${mine.length ? ` and its ${mine.length} step${mine.length === 1 ? "" : "s"}` : ""}`)} aria-label={`Remove the way ${o.word || oi + 1}`}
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

            {!editable && !so.steps.length && <p className="text-body text-[var(--color-text-muted)]">No steps written.</p>}
          </section>
        </div>

            {wide && noteBand}
            {/* The add bar: one step at a time, fast. Always in view: it
                stands under the steps on a wide screen (one line until it's
                used), and opens in a sheet from the bottom bar on a narrow one. */}
            {editable && (
              <AddPlace wide={wide} open={addOpen} onClose={() => setAddOpen(false)} title={qMode === "decision" ? "Add a decision" : "Add a step"}>
              <form id="so-add" aria-label="Add a step" className="grid grid-cols-[minmax(0,1fr)] gap-3"
                onFocus={() => setBarOpen(true)} onSubmit={(e) => { e.preventDefault(); add(); }}>
                {full && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented label="What to add" value={qMode} options={[{ value: "step", label: "A step" }, { value: "decision", label: "A decision", title: "A fork in the job: a question, and the steps for each way it can go" }]}
                  onChange={(m) => { setQMode(m); if (m === "decision") setQPath(null); focusTask(); }} />
                {qMode === "step" && pathDecision && pathWay ? (
                  <div className="basis-full min-w-0 flex items-center gap-2 rounded-lg border-l-2 border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_6%,var(--color-surface))] px-3 py-2">
                    <CornerDownRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-held-text)]" />
                    <span className="flex-1 min-w-0 break-words text-body text-[var(--color-text)]">Adding steps <b className="font-semibold">if {pathWay.word || "this way"}</b><span className="text-[var(--color-text-muted)]"> · {pathDecision.task}</span></span>
                    <button type="button" onClick={() => setQPath(null)} className="shrink-0 min-h-10 pointer-coarse:min-h-11 px-2 text-body font-medium text-[var(--color-accent-text)] hover:underline">Done with this way</button>
                  </div>
                ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium text-[var(--color-text)] mr-1">{qMode === "decision" ? "Decide in" : so.steps.length ? "Next step" : "First step"}</span>
                  <Segmented label="Phase" value={qPhase} options={PHASES.map((p) => ({ value: p.id, label: p.code, title: p.word }))} onChange={setQPhase} />
                  <span className="text-caption text-[var(--color-text-muted)]">{PHASES.find((p) => p.id === qPhase)?.word}</span>
                </div>
                )}
                {/* The wide bar folds back to one line (nothing typed is lost). */}
                {wide && <button type="button" onClick={() => setBarOpen(false)} aria-label="Fold the add bar" title="Fold the add bar"
                  className="ml-auto w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]"><ChevronDown aria-hidden className="w-4 h-4" /></button>}
                </div>
                )}
                <div className={full ? "" : "flex items-center gap-3"}>
                  <label htmlFor="so-new" className={full ? labelCls : "shrink-0 inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]"}>
                    {full ? (qMode === "decision" ? "What has to be decided" : "What's done") : <><Plus aria-hidden className="w-4 h-4" />Add a step</>}
                  </label>
                  <input id="so-new" ref={taskIn} value={qTask} onChange={(e) => setQTask(e.target.value)} autoComplete="off" enterKeyHint="done"
                    placeholder={qMode === "decision" ? "e.g. Reuse the old bundle or swap in a spare?" : full ? 'e.g. Install (1) 4"300 slip blind' : "Type what's done, then the crew and hours"} className={`${fieldCls} !h-12 text-reading ${full ? "" : "flex-1 min-w-0"}`} />
                  {full && qMode === "step" && suggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Steps to start from">
                      {/* (Standing under the steps it keeps to one short row; typing narrows it.) */}
                      {suggestions.slice(0, wide ? 4 : 8).map((sug) => (
                        <button key={sug} type="button" className="ui-chip max-w-full !shrink" onClick={() => pickSug(sug)}><span className="truncate">{sug}</span></button>
                      ))}
                    </div>
                  )}
                  {/* In the sheet: what to type is one tap away, and the sheet is still here after. */}
                  {!wide && <button type="button" onClick={() => setLookOpen(true)} className="mt-1 min-h-11 inline-flex items-center gap-1.5 text-left text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2"><BookOpen aria-hidden className="w-4 h-4 shrink-0" />Look up the drawing or the work order</button>}
                </div>
                {!full ? null : qMode === "decision" ? (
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
                    {/* In the sheet the button stands in the sheet's footer, always in view (never a second one here). */}
                    {wide && <Button type="submit" variant="secondary" className="justify-self-start !h-11"><GitFork aria-hidden className="w-4 h-4" /> Add the decision</Button>}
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
                    {/* In the sheet the button stands in the sheet's footer, always in view. */}
                    {wide && <Button type="submit" variant="secondary" className="!h-11"><Plus aria-hidden className="w-4 h-4" /> Add step</Button>}
                  </div>
                </div>
                )}
                {/* What was just added, said back (in a sheet the list is behind it). */}
                {full && added && <p role="status" className="text-body text-[var(--color-text-muted)] break-words"><Check aria-hidden className="inline w-4 h-4 -mt-0.5 mr-1 text-[var(--state-released-text)]" />Added {added}</p>}
              </form>
              </AddPlace>
            )}
        </div>
      </div>

      {!wide && noteBand}
      {/* A narrow screen: what changes the step-out, in reach at the bottom
          and always in view. Undo, Redo, Add a step, Save. */}
      {editable && !wide && (
        <div className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-3 sm:px-6 py-2 flex items-center gap-1.5">
          {tools}
          <Button type="button" variant="secondary" className="flex-1 sm:flex-none min-w-0 !px-3" onClick={toBar}><Plus aria-hidden className="w-4 h-4 max-[359px]:hidden" /> Add a step</Button>
          <span className="sm:ml-auto">{saveBtn}</span>
        </div>
      )}

      {/* Leaving with changes not saved: ask. */}
      {leaving && (
        <Modal onClose={() => setLeaving(null)} size="sm" labelledBy="so-leave" zIndex={460}>
          <div className="p-5 grid gap-3">
            <h3 id="so-leave" className="text-section font-semibold text-[var(--color-text)]">Save the step-out?</h3>
            <p className="text-body text-[var(--color-text-muted)]">{dirty ? "Your changes to the step-out aren't saved yet." : "The step you typed isn't added yet. Saving adds it."}{leaving.to ? ` Next is ${leaving.to}.` : ""}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setLeaving(null)}>Keep editing</Button>
              <Button variant="secondary" onClick={() => { const l = leaving; setLeaving(null); dropDraft(); l.then(); }}>{leaving.to ? "Go on without saving" : "Close without saving"}</Button>
              <Button loading={saving} onClick={() => { const l = leaving; void save().then((ok) => { if (ok) { setLeaving(null); l.then(); } }); }}>{leaving.to ? "Save and go on" : "Save and close"}</Button>
            </div>
          </div>
        </Modal>
      )}
      {/* Saved by someone else while it was open here: theirs isn't replaced without asking. */}
      {clash && (
        <Modal onClose={() => setClash(null)} size="sm" labelledBy="so-clash" zIndex={470}>
          <div className="p-5 grid gap-3">
            <h3 id="so-clash" className="text-section font-semibold text-[var(--color-text)]">Someone else saved this step-out</h3>
            <p className="text-body text-[var(--color-text-muted)] break-words">{clash.by || "Someone"} saved it {when(clash.at)}, after you opened it. Saving yours replaces theirs. Read theirs first if you like: your typing stays here.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setClash(null)}>Keep editing</Button>
              <Button variant="secondary" onClick={() => void lookTheirs(clash)}><Eye aria-hidden className="w-4 h-4" /> Read theirs</Button>
              <Button variant="danger" loading={saving} onClick={() => void save(true)}>Save mine over theirs</Button>
            </div>
          </div>
        </Modal>
      )}
      {preview && <PackagePdfView shown={preview} onClose={() => setPreview(null)} />}
      {/* Look up on a narrow screen: over the step-out (and over the add
          sheet), which stay as they were underneath. */}
      {lookOpen && !wide && (
        <LookUpSheet subtitle="What the job is, and what the app has on it." onClose={() => setLookOpen(false)}>{lookUpEl(false)}</LookUpSheet>
      )}
      {/* The crafts' names, changed in a sheet (out here, never inside the add-step form). */}
      {namesOpen && naming && <CrewNames naming={naming} typed={typedCrafts} projectName={meta.project} onClose={() => setNamesOpen(false)} />}
    </Modal>
  );
}

/** Where the add bar is: standing under the steps on a wide screen, in a
 *  sheet (opened from the bottom bar) on a narrow one. What's typed in it
 *  lives in the editor, so closing the sheet loses nothing. */
function AddPlace({ wide, open, onClose, title, children }: { wide: boolean; open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  if (wide) return <div className="shrink-0 max-h-[70%] overflow-y-auto custom-scrollbar border-t border-[var(--color-border-strong)] bg-[var(--color-surface)] px-6 py-3">{children}</div>;
  return (
    <FormSheet open={open} onClose={onClose} title={title} subtitle="It goes at the end of its phase. Move it after, from its menu." icon={Plus}
      action={<Button type="submit" form="so-add" variant="primary"><Plus aria-hidden className="w-4 h-4" /> {title}</Button>}>
      {children}
    </FormSheet>
  );
}

/** The lifting the job needs: None, or any of a crane, a carry deck and a
 *  forklift together (each a toggle); a crane's and a carry deck's size
 *  when picked. */
function Lifting({ so, disabled, change }: { so: StepOut; disabled?: boolean; change: (fn: (s: StepOut) => StepOut, how?: ChangeHow) => void }) {
  const lifts = liftingWords(so);
  const none = lifts !== null && lifts.length === 0;
  const kinds = [["crane", "Crane"], ["carryDeck", "Carry deck"], ["forklift", "Forklift"]] as const;
  const btn = (on: boolean, amber: boolean) => `h-9 pointer-coarse:h-11 px-3 rounded-md text-body font-medium disabled:opacity-50 ${on ? (amber ? "bg-[var(--state-held)] text-white" : "bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-control)]") : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`;
  return (
    <div className="grid gap-2 content-start">
      <div id="so-lift" className={labelCls}>Lifting <span className="font-normal text-[var(--color-text-muted)]">· pick any</span></div>
      <div role="group" aria-labelledby="so-lift" className="inline-flex flex-wrap justify-self-start rounded-xl p-1 bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)]">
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
          <input aria-label={`${w} size`} disabled={disabled} value={so[sizeKey] ?? ""} placeholder={`Size, e.g. ${eg}`} onChange={(e) => { const v = e.target.value; change((s) => ({ ...s, [sizeKey]: v }), { key: `fact:${sizeKey}` }); }} className={fieldCls} />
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
      <div role="radiogroup" aria-labelledby={id} className="inline-flex rounded-xl p-1 bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)]">
        {([[false, "No"], [true, "Yes"]] as const).map(([v, w]) => (
          <button key={w} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onChange(v)}
            className={`h-9 pointer-coarse:h-11 min-w-[3.5rem] px-3 rounded-md text-body font-medium disabled:opacity-50 disabled:cursor-not-allowed ${value === v ? (v ? "bg-[var(--state-held)] text-white" : "bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-control)]") : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>{w}</button>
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
            <input data-own-undo aria-label="Another craft" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Other craft" enterKeyHint="done" className={`${fieldCls} !w-32`}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addOther(); } }} />
            <Button type="button" variant="secondary" size="sm" onClick={addOther}>Add craft</Button>
          </span>}
      {/* The names themselves are changed in their own sheet. */}
      {onNames && <button type="button" onClick={onNames} className={link}>Edit names</button>}
    </div>
  );
}
