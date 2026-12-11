"use client";

// The turnover's own record, on the report: the shift's safety incidents,
// and its notes & actions (lib/shiftRecord). Inputs on screen, plain text
// on paper. The meetings' attendance is in the notes, hour by hour
// (components/projects/ShiftHourly).
//
// What a shift wrote can be changed: an incident or a note is edited in
// place, a removal is asked first and can be undone, and a cleared
// follow-up can be opened again. The report hands these parts add, clear
// and remove; edit, put back and undo clear write the shift's record from
// here (useRecordWriter) until the report passes its own (onEdit,
// onUnclear), and fall back to remove-then-add where neither can.

import React, { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { FileSpreadsheet, RotateCcw, CircleAlert, Check, Plus } from "lucide-react";
import {
  INCIDENT_KINDS, saveShiftRecord, editIncident, restoreIncident, editNote, restoreNote, unclearNote,
  type Incident, type IncidentKind, type ShiftNote, type ShiftRecord,
} from "@/lib/shiftRecord";
import { parseClock, timeInShift, timeOnDay, shiftAt, DEFAULT_SHIFT_TIMES, type ShiftTimes, type ShiftWindow } from "@/lib/shiftReport";
import { handoverKey } from "@/lib/shiftHandover";
import { dayKey, toDateTimeInput } from "@/lib/scheduleTz";
import { TimeChip } from "@/components/projects/DateTimePicker";
import { useRole } from "@/components/providers/RoleContext";
import { appConfirm } from "@/components/providers/DialogProvider";
import { useDraft } from "@/hooks/useDraft";
import { sayError } from "@/components/projects/sayError";

type RecordWriter = (shiftKey: string, change: (r: ShiftRecord) => ShiftRecord) => Promise<void>;

/** Write a shift's record from here: the project from the page it's on
 *  (/projects/[id]), the person from their sign-in. Null when either isn't
 *  known. */
function useRecordWriter(): { write: RecordWriter | null; by: string | null } {
  const params = useParams<{ id?: string | string[] }>();
  const { uid, activeOrgId, userEmail } = useRole();
  const projectId = typeof params?.id === "string" ? params.id : null;
  const by = userEmail?.split("@")[0] ?? null;
  const write = useMemo<RecordWriter | null>(() => (projectId && uid && activeOrgId
    ? async (shiftKey, change) => { await saveShiftRecord({ orgId: activeOrgId, projectId, shiftKey, userId: uid, change }); }
    : null), [projectId, uid, activeOrgId]);
  return { write, by };
}

/** The clock a stored instant reads on the shift ("14:30", for the time
 *  chip, which shows it as 2:30 PM). */
const clockOf = (at: number, tz: string) => toDateTimeInput(at, tz).slice(11, 16);

const smallBtn = "px-1.5 py-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-caption font-medium rounded hover:bg-[var(--color-surface-2)]";

/** "Removed. Undo" - right after a removal, until dismissed. */
function UndoLine({ text, onUndo, onDismiss }: { text: string; onUndo: () => void; onDismiss: () => void }) {
  return (
    <div role="status" className="mt-1 flex items-center gap-2 border-l-2 border-[var(--color-border-strong)] pl-2 py-0.5 text-caption text-[var(--color-text)]">
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <button type="button" onClick={onUndo} className="inline-flex items-center gap-1 px-2 py-1 pointer-coarse:min-h-11 rounded border border-[var(--color-border-strong)] font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"><RotateCcw className="w-3 h-3" /> Undo</button>
      <button type="button" onClick={onDismiss} className="inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">Dismiss</button>
    </div>
  );
}

/** A time typed 24-hour on the shift ("14:30", "1430"): the instant, or
 *  why it isn't one. */
export function clockOnShift(w: ShiftWindow, clock: string, tz: string, now = Date.now()): { at: number } | { error: string } {
  if (!parseClock(clock)) return { error: "Type the time as 24-hour, like 14:30." };
  const at = timeInShift(w, clock, tz);
  if (at == null) return { error: `${clock.trim()} isn't on this shift.` };
  if (at > now + 60_000) return { error: "That time hasn't come yet." };
  return { at };
}

/** When work happened: on the shift picked — or, a time that isn't on it,
 *  on the shift that time is on that day ("Sat day" + 22:00 → Sat night).
 *  Never later than now. A shift's own record (incidents, notes) keeps to
 *  its shift (clockOnShift). */
export function clockForWork(w: ShiftWindow, clock: string, tz: string, times: ShiftTimes = DEFAULT_SHIFT_TIMES, now = Date.now()): { at: number; shift: ShiftWindow; moved: boolean } | { error: string } {
  if (!parseClock(clock)) return { error: "Type the time as 24-hour, like 14:30." };
  const at = timeInShift(w, clock, tz) ?? timeOnDay(w.dayKey, clock, tz);
  if (at == null) return { error: "Type the time as 24-hour, like 14:30." };
  if (at > now + 60_000) return { error: "That time hasn't come yet." };
  const shift = shiftAt(at, tz, times);
  return { at, shift, moved: shift.start !== w.start };
}

/** "Sat night, Oct 24" — the shift a time landed on. */
export function shiftWord(w: ShiftWindow, tz: string): string {
  const d = new Date(w.start);
  const wd = d.toLocaleDateString("en-US", { weekday: "short", timeZone: tz }), md = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz });
  return `${wd} ${w.kind}, ${md}`;
}

/** Another day than the chips offer — for filling in older work. */
export function DayPick({ value, onChange, tz, disabled, className = "" }: { value: string | null; onChange: (d: string | null) => void; tz: string; disabled?: boolean; className?: string }) {
  // Not after today.
  const [max] = useState(() => dayKey(Date.now(), tz));
  return (
    <input type="date" value={value ?? ""} max={max} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} aria-label="The day it happened"
      className={`h-8 pointer-coarse:h-11 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-1.5 text-caption text-[var(--color-text)] ${className}`} />
  );
}

/** "1430" → "14:30" as it's typed. */
export const typeClock = (v: string) => {
  const d = v.replace(/[^0-9]/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, d.length - 2)}:${d.slice(-2)}` : d;
};

const nowClock = (tz: string) => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });

/** Now, when the shift is the one running (a past shift's time is typed). */
const clockIfNow = (shift: ShiftWindow, tz: string) => { const t = Date.now(); return t >= shift.start && t < shift.end ? nowClock(tz) : ""; };

/** A quiet Add/Save beside a line being typed: the report's one orange
 *  button is its Email / Print. */
const addBtn = "inline-flex items-center justify-center gap-1 h-8 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)] text-body font-medium disabled:opacity-50";

const inputCls = "h-8 pointer-coarse:h-11 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2.5 text-body text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] ";

/** "Incidents not entered" with None / Report one, as one tinted line, the email's callout (in place of the old
 *  tick-box), each one reported listed under it. */
export function IncidentsLine({ incidents, edit, print, shift, tz, T, onNone, onAdd, onRemove, onEdit, onRestore }: {
  incidents?: { none?: { at: number; by?: string | null } | null; items?: Incident[] };
  edit: boolean; print: boolean; shift: ShiftWindow; tz: string; T: (ms: number) => string;
  onNone: (none: boolean) => void; onAdd: (x: { at: number; kind: IncidentKind; text: string }) => void | Promise<boolean>; onRemove: (id: string) => void;
  /** Change one in place. Unset: written from here (or remove-then-add). */
  onEdit?: (id: string, x: { at: number; kind: IncidentKind; text: string }) => void | Promise<boolean>;
  /** Put a removed one back exactly (Undo). Unset: written from here (or re-added). */
  onRestore?: (x: Incident) => void;
}) {
  const items = incidents?.items ?? [];
  const none = !!incidents?.none && items.length === 0;
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState(() => clockIfNow(shift, tz));
  const [kind, setKind] = useState<IncidentKind>("Near miss");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  // The incident being edited (the form above fills with it), and the one
  // just removed (Undo).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Incident | null>(null);
  const { write, by } = useRecordWriter();
  const key = handoverKey(shift);
  // A new incident being written survives a reload (not one being edited).
  useDraft<string>(edit && !editingId ? `incident:${key}` : null, text, (v) => { setText(v); setOpen(true); }, (v) => !v.trim());
  const reset = () => { setClock(clockIfNow(shift, tz)); setText(""); setMsg(null); setOpen(false); setEditingId(null); setKind("Near miss"); };
  const add = () => {
    const r = clockOnShift(shift, clock, tz);
    if ("error" in r) { setMsg(r.error); return; }
    if (!text.trim()) { setMsg("Say what happened."); return; }
    const x = { at: r.at, kind, text: text.trim() };
    // Cleared only once it's saved; a failed save keeps it here to try again.
    const after = (ok: boolean | void) => { if (ok === false) setMsg("Didn't save. It's still here: press the button again to try again."); else reset(); };
    let saving: void | Promise<boolean> = undefined;
    if (editingId) {
      const id = editingId;
      if (onEdit) saving = onEdit(id, x);
      else if (write) saving = write(key, (rec) => editIncident(rec, id, x, by)).then(() => true, (e) => { setMsg(sayError(e)); return false; });
      else { onRemove(id); saving = onAdd(x); }
    } else saving = onAdd(x);
    if (saving) void saving.then(after); else reset();
  };
  const startEdit = (x: Incident) => {
    setEditingId(x.id); setClock(clockOf(x.at, tz)); setKind(x.kind); setText(x.text); setMsg(null); setOpen(true); setRemoved(null);
  };
  const remove = async (x: Incident) => {
    if (!(await appConfirm({ title: "Remove this incident?", message: `${x.kind}: "${x.text}" comes off the shift's record. You can undo right after.`, confirmLabel: "Remove incident", tone: "danger" }))) return;
    onRemove(x.id);
    setRemoved(x);
    if (editingId === x.id) reset();
  };
  const undoRemove = () => {
    const x = removed;
    setRemoved(null);
    if (!x) return;
    // Back exactly as it was when this page can write the record; else re-added.
    if (onRestore) onRestore(x);
    else if (write) void write(key, (rec) => restoreIncident(rec, x)).catch((e) => setMsg(sayError(e)));
    else onAdd({ at: x.at, kind: x.kind, text: x.text });
  };
  const btn = (on: boolean) => `inline-flex items-center gap-1 h-8 pointer-coarse:h-11 px-3 text-body font-medium bg-[var(--color-surface)] ${on ? "text-[var(--color-text)] shadow-[inset_0_-2px_0_var(--color-current)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"}`;
  return (
    <div className="text-caption min-w-0">
      {/* One tinted line with its mark, as the email says it: reported,
          none, or not entered yet (with the two answers beside it). */}
      <div className={`inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md px-3 py-1.5 ${items.length ? "bg-[color-mix(in_srgb,var(--state-overdue)_10%,transparent)]" : none ? "bg-[color-mix(in_srgb,var(--state-released)_10%,transparent)]" : "bg-[color-mix(in_srgb,var(--state-held)_12%,transparent)]"}`}>
        <span className={`inline-flex items-center gap-1.5 text-body font-semibold ${items.length ? "text-[var(--state-overdue-text)]" : none ? "text-[var(--state-released-text)]" : "text-[var(--state-held-text)]"}`}>
          {none ? <Check aria-hidden className="w-4 h-4 shrink-0" /> : <CircleAlert aria-hidden className="w-4 h-4 shrink-0" />}
          {items.length ? `${items.length} incident${items.length === 1 ? "" : "s"} this shift` : none ? "No incidents this shift" : "Incidents not entered"}
        </span>
        {print || !edit ? null : (
          <span className="inline-flex overflow-hidden rounded-md border border-[var(--color-border-strong)] divide-x divide-[var(--color-border-strong)]">
            <button type="button" aria-pressed={none} disabled={items.length > 0} onClick={() => onNone(!none)} className={`${btn(none)} disabled:opacity-50`}>None</button>
            <button type="button" aria-pressed={open && !editingId} onClick={() => { if (editingId) reset(); else setOpen((v) => !v); }} className={btn(false)}>Report one</button>
          </span>
        )}
      </div>
      {items.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {[...items].sort((a, b) => a.at - b.at).map((x) => (
            <li key={x.id} className={`flex items-baseline gap-1.5 ${editingId === x.id ? "rounded bg-[var(--color-surface-2)]" : ""}`}>
              <span className="shrink-0 font-display tabular-nums text-caption text-[var(--color-text-muted)]">{T(x.at)}</span>
              <b className="shrink-0 whitespace-nowrap text-[var(--state-overdue-text)]">{x.kind}</b>
              <span className="min-w-0 break-words">{x.text}</span>
              {edit && !print && (
                <span className="ml-auto flex gap-1 shrink-0">
                  <button type="button" onClick={() => startEdit(x)} className={`${smallBtn} text-[var(--color-text-muted)] hover:text-[var(--color-text)]`}>Edit</button>
                  <button type="button" onClick={() => void remove(x)} className={`${smallBtn} text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)]`}>Remove</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {removed && edit && !print && (
        <UndoLine text={`Removed: ${removed.kind}, ${removed.text}`} onUndo={undoRemove} onDismiss={() => setRemoved(null)} />
      )}
      {open && edit && !print && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <TimeChip value={clock} onChange={(v) => { setClock(v); setMsg(null); }} tz={tz} label="Time it happened" />
          <button type="button" onClick={() => setClock(nowClock(tz))} className="h-8 pointer-coarse:h-11 px-2.5 rounded-lg border border-[var(--color-border-strong)] text-body font-medium">Now</button>
          <select value={kind} onChange={(e) => setKind(e.target.value as IncidentKind)} aria-label="Kind" className={`${inputCls} pr-6`}>
            {INCIDENT_KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
          <input value={text} onChange={(e) => { setText(e.target.value); setMsg(null); }} onKeyDown={(e) => { if (e.key === "Enter") add(); }} placeholder="What happened, who, what was done" aria-label="What happened" className={`${inputCls} flex-1 min-w-[180px]`} />
          <button type="button" onClick={add} className={addBtn}>{editingId ? "Save" : "Add"}</button>
          {editingId && <button type="button" onClick={reset} className="inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">Cancel</button>}
          {msg && <span role="alert" className="basis-full text-[var(--state-overdue-text)] font-medium flex items-start gap-1.5"><CircleAlert aria-hidden className="w-4 h-4 shrink-0 mt-0.5" /><span>{msg}</span></span>}
        </div>
      )}
      {!open && msg && <div className="mt-1 text-[var(--state-overdue-text)] font-medium">{msg}</div>}
    </div>
  );
}

/** Notes & actions in Close: anything that happened, with its time, and
 *  follow-ups — those stay on every report until cleared. */
export function ShiftNotesBox({ notes, edit, print, shift, tz, T, D, onAdd, onClear, onRemove, onEdit, onUnclear, onRestore }: {
  notes: Array<ShiftNote & { from?: string; shiftKey: string }>;
  edit: boolean; print: boolean; shift: ShiftWindow; tz: string; T: (ms: number) => string; D: (ms: number) => string;
  onAdd: (x: { at: number; text: string; followUp: boolean }) => void | Promise<boolean>;
  onClear: (n: ShiftNote & { shiftKey: string }) => void;
  onRemove: (n: ShiftNote & { shiftKey: string }) => void;
  /** Change one of this shift's notes in place. Unset: written from here
   *  (or remove-then-add). */
  onEdit?: (n: ShiftNote & { shiftKey: string }, x: { at: number; text: string; followUp: boolean }) => void | Promise<boolean>;
  /** Open a cleared follow-up again. Unset: written from here. */
  onUnclear?: (n: ShiftNote & { shiftKey: string }) => void;
  /** Put a removed note back exactly (Undo). Unset: written from here (or re-added). */
  onRestore?: (n: ShiftNote & { shiftKey: string }) => void;
}) {
  const [clock, setClock] = useState(() => clockIfNow(shift, tz));
  const [text, setText] = useState("");
  // The add form, opened from its button (see below).
  const [composing, setComposing] = useState(false);
  const [follow, setFollow] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // The note being edited (the line below fills with it), the one just
  // removed, and the follow-up just cleared (each can be undone).
  const [editing, setEditing] = useState<(ShiftNote & { shiftKey: string }) | null>(null);
  // A new note being written survives a reload (not one being edited).
  useDraft<string>(edit && !editing ? `shift-note:${handoverKey(shift)}` : null, text, setText, (v) => !v.trim());
  const [removed, setRemoved] = useState<(ShiftNote & { shiftKey: string }) | null>(null);
  const [cleared, setCleared] = useState<(ShiftNote & { shiftKey: string; from?: string }) | null>(null);
  const { write, by } = useRecordWriter();
  const reset = () => { setClock(clockIfNow(shift, tz)); setText(""); setFollow(false); setMsg(null); setEditing(null); };
  const fail = (e: unknown) => setMsg(sayError(e));
  const add = () => {
    const r = clockOnShift(shift, clock, tz);
    if ("error" in r) { setMsg(r.error); return; }
    if (!text.trim()) { setMsg("Type the note."); return; }
    const x = { at: r.at, text: text.trim(), followUp: follow };
    // Cleared only once it's saved; a failed save keeps it here to try again.
    const after = (ok: boolean | void) => { if (ok === false) setMsg("Didn't save. Your note is still here: press the button again to try again."); else reset(); };
    let saving: void | Promise<boolean> = undefined;
    if (editing) {
      const n = editing;
      if (onEdit) saving = onEdit(n, x);
      else if (write) saving = write(n.shiftKey, (rec) => editNote(rec, n.id, x, by)).then(() => true, (e) => { fail(e); return false; });
      else { onRemove(n); saving = onAdd(x); }
    } else saving = onAdd(x);
    if (saving) void saving.then(after); else reset();
  };
  const startEdit = (n: ShiftNote & { shiftKey: string }) => {
    setEditing(n); setClock(clockOf(n.at, tz)); setText(n.text); setFollow(!!n.followUp); setMsg(null); setRemoved(null);
  };
  const remove = async (n: ShiftNote & { shiftKey: string }) => {
    if (!(await appConfirm({ title: "Remove this note?", message: `"${n.text}" comes off the shift's record. You can undo right after.`, confirmLabel: "Remove note", tone: "danger" }))) return;
    onRemove(n);
    setRemoved(n);
    if (editing?.id === n.id) reset();
  };
  const undoRemove = () => {
    const n = removed;
    setRemoved(null);
    if (!n) return;
    const { shiftKey, ...note } = n;
    if (onRestore) onRestore(n);
    else if (write) void write(shiftKey, (rec) => restoreNote(rec, note)).catch(fail);
    else onAdd({ at: n.at, text: n.text, followUp: !!n.followUp });
  };
  const clear = (n: ShiftNote & { shiftKey: string; from?: string }) => { onClear(n); setCleared(n); };
  // A follow-up cleared by mistake: back on every report.
  const canUnclear = (n: ShiftNote & { from?: string }) => !!onUnclear || !!write || !n.from;
  const unclear = (n: ShiftNote & { shiftKey: string; from?: string }) => {
    setCleared(null);
    if (onUnclear) onUnclear(n);
    else if (write) void write(n.shiftKey, (rec) => unclearNote(rec, n.id)).catch(fail);
    // This shift's own note, and nothing else to write with: put it back open.
    else if (!n.from) { onRemove(n); onAdd({ at: n.at, text: n.text, followUp: true }); }
  };
  const sorted = [...notes].sort((a, b) => a.at - b.at);
  return (
    <div className="space-y-1">
      {sorted.length === 0 && (print || !edit) && Array.from({ length: print ? 4 : 3 }).map((_, i) => <div key={i} className="h-5 border-b border-dotted border-[var(--color-border-strong)]" />)}
      {sorted.length > 0 && (
        <ul className={`space-y-0.5 ${print ? "text-[8pt]" : "text-caption"}`}>
          {sorted.map((n) => (
            <li key={`${n.shiftKey}:${n.id}`} className={`flex items-baseline gap-1.5 ${editing?.id === n.id ? "rounded bg-[var(--color-surface-2)]" : ""}`}>
              <span className="font-display tabular-nums text-caption text-[var(--color-text-muted)] whitespace-nowrap">{n.from ? `${D(n.at)} ${T(n.at)}` : T(n.at)}</span>
              <span className="min-w-0 break-words">
                {n.text}
                {n.followUp && !n.cleared && <span className="ml-1.5 text-caption font-medium text-[var(--state-held-text)]">{n.from ? `follow-up, open since ${n.from}` : "follow-up"}</span>}
                {n.followUp && n.cleared && <span className="ml-1.5 text-caption font-medium text-[var(--state-released-text)]">follow-up, cleared{n.cleared.by ? ` by ${n.cleared.by}` : ""}</span>}
              </span>
              {edit && !print && (
                <span className="ml-auto flex gap-1 shrink-0">
                  {n.followUp && !n.cleared && <button type="button" onClick={() => clear(n)} className={`${smallBtn} text-[var(--color-text)]`}>Clear</button>}
                  {n.followUp && n.cleared && canUnclear(n) && <button type="button" onClick={() => unclear(n)} className={`${smallBtn} text-[var(--color-text-muted)] hover:text-[var(--color-text)]`}>Undo clear</button>}
                  {!n.from && <button type="button" onClick={() => startEdit(n)} className={`${smallBtn} text-[var(--color-text-muted)] hover:text-[var(--color-text)]`}>Edit</button>}
                  {!n.from && <button type="button" onClick={() => void remove(n)} className={`${smallBtn} text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)]`}>Remove</button>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {removed && edit && !print && (
        <UndoLine text={`Removed: ${removed.text}`} onUndo={undoRemove} onDismiss={() => setRemoved(null)} />
      )}
      {/* An earlier shift's follow-up leaves this list when it's cleared: say so, with Undo. */}
      {cleared && cleared.from && canUnclear(cleared) && edit && !print && (
        <UndoLine text={`Cleared: ${cleared.text}`} onUndo={() => unclear(cleared)} onDismiss={() => setCleared(null)} />
      )}
      {/* One button until a note is wanted (the form stood open on every
          report); open while one is written or edited. */}
      {edit && !print && !(composing || editing || text) && (
        <button type="button" onClick={() => setComposing(true)}
          className="inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 px-1 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
          <Plus aria-hidden className="w-4 h-4" />Add a note
        </button>
      )}
      {edit && !print && (composing || editing || text) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <TimeChip value={clock} onChange={(v) => { setClock(v); setMsg(null); }} tz={tz} />
          <button type="button" onClick={() => setClock(nowClock(tz))} className="h-8 pointer-coarse:h-11 px-2.5 rounded-lg border border-[var(--color-border-strong)] text-body font-medium">Now</button>
          <input value={text} onChange={(e) => { setText(e.target.value); setMsg(null); }} onKeyDown={(e) => { if (e.key === "Enter") add(); }} placeholder="What happened, or what needs doing" aria-label="Note" className={`${inputCls} flex-1 min-w-[160px]`} />
          <label className="inline-flex items-center gap-1 text-caption"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow-up</label>
          <button type="button" onClick={add} className={addBtn}>{editing ? "Save" : "Add"}</button>
          {(editing || composing) && <button type="button" onClick={() => { reset(); setComposing(false); }} className="inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">{editing ? "Cancel" : "Done"}</button>}
          {msg && <span role="alert" className="basis-full text-caption text-[var(--state-overdue-text)] font-medium flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{msg}</span></span>}
        </div>
      )}
    </div>
  );
}

/** A company at the meeting that has no steps on the schedule (Operations,
 *  Safety, a vendor) — added to the crews list for this shift. */
export function AddCompany({ onAdd }: { onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const add = () => { if (name.trim()) { onAdd(name.trim()); setName(""); setOpen(false); } };
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="mt-1 text-body text-[var(--color-accent-text)] hover:underline">+ Add a company</button>;
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); if (e.key === "Escape") setOpen(false); }}
        placeholder="Company or group" aria-label="Company or group" className={`${inputCls} flex-1 min-w-0`} />
      <button type="button" onClick={add} className={addBtn}>Add</button>
      <button type="button" onClick={() => setOpen(false)} className="text-caption text-[var(--color-text-muted)]">Cancel</button>
    </div>
  );
}

/** The time log, its own export (Excel) — this shift, or the whole job. */
export function TimeLogButton({ busy, msg, onExport, shiftLabel }: { busy: boolean; msg: string | null; onExport: (scope: "shift" | "job") => void; shiftLabel: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} disabled={busy}
        title="Every work order and step with the time each thing was done: its own file for the project, not part of the update"
        className="inline-flex items-center gap-1.5 h-10 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-60">
        <FileSpreadsheet className="w-3.5 h-3.5" /> {busy ? "Exporting…" : "Time log"}
      </button>
      {open && (
        <>
          <span className="fixed inset-0 z-[40]" onClick={() => setOpen(false)} aria-hidden />
          <span className="absolute right-0 top-full mt-1 z-[41] w-64 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-lg p-1.5 flex flex-col text-caption">
            <span className="px-2 pt-1 pb-1.5 text-caption text-[var(--color-text-muted)]">Excel file: every step and the time each thing was done.</span>
            <button type="button" onClick={() => { setOpen(false); onExport("shift"); }} className="text-left px-2 py-1.5 rounded hover:bg-[var(--color-surface-2)] font-medium">{shiftLabel}</button>
            <button type="button" onClick={() => { setOpen(false); onExport("job"); }} className="text-left px-2 py-1.5 rounded hover:bg-[var(--color-surface-2)] font-medium">Whole job to date</button>
          </span>
        </>
      )}
      {msg && !open && <span role="status" className="absolute right-0 top-full mt-1 z-[39] whitespace-nowrap rounded bg-[var(--color-surface)] border border-[var(--color-border)] px-2 py-0.5 text-caption font-medium text-[var(--color-text-muted)] shadow-sm">{msg}</span>}
    </span>
  );
}
