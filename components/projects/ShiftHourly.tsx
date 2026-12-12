"use client";

// Shift notes, hour by hour, on the turnover report. The meeting that
// starts the shift (who attended from each crew, each crew's head count on
// site, the safety topic), the first hour (start of shift, permitting),
// each hour, then the meeting that starts the next shift. Each hour says
// the shift's own entries in it, one line each, its work order in bold
// (lib/shiftHourly). Any hour can be typed over; that one is then kept as
// typed. A meeting that wasn't held comes off the log (and can be put
// back). Work logged during the end meeting gets its own row after it.

import { withCounts, withTotal, countOf, companyOf } from "@/lib/manpower";
import { useCrewSettings } from "@/lib/useCrewSettings";
import { holdCost, paidHoursOf } from "@/lib/rateSheet";
import { openContractor } from "@/lib/costsNav";
import type { CrewSettings } from "@/lib/crewSettings";
import { newFinding } from "@/components/projects/Findings";
import React, { useId, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronRight, Pencil, Plus, Trash2, X as XIcon, CircleAlert } from "lucide-react";
import { AddCompany } from "@/components/projects/ShiftRecordParts";
import MoreMenu from "@/components/ui/MoreMenu";
import { Button } from "@/components/ui/Button";
import type { CrewCount, ShiftRecord } from "@/lib/shiftRecord";
import { newId } from "@/lib/shiftRecord";
import type { TimeLogRow } from "@/lib/timeLog";
import {
  slotClocks, hourlyRows, emptyHours, hourBeingWritten, typedLines, typedHour, type HourlyRow, slotOf, SLOT_LABEL, breakLabel, boldRuns, type HourSlot, type HourlyNotes,
} from "@/lib/shiftHourly";
import { timeAfter, type HoldOver } from "@/lib/holdOver";
import { timeOnDay } from "@/lib/shiftReport";
import { dayKey } from "@/lib/scheduleTz";
import { TimeChip } from "@/components/projects/DateTimePicker";
import { cleanName, crewNames, renamed, setNames, totalOnSite, withName, withoutName, earlierMeetingLines, hasOwnRoster, meetingEmpty, onSiteCell, type MeetingParts } from "@/lib/shiftMeeting";
import { sayError } from "@/components/projects/sayError";

const inputCls = "rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2 py-1 text-caption text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] ";
const btn = "inline-flex items-center gap-1.5 h-7 pointer-coarse:h-11 px-3 rounded-lg text-caption font-medium disabled:opacity-60";
/** An inline editor's Save: quiet, the report's one orange button is Email / Print. */
const saveBtn = `${btn} border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]`;
const iconBtn = "shrink-0 inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]";

export interface HourlyCtx {
  notes?: HourlyNotes;
  /** Change the notes as saved now (read fresh, so nothing typed meanwhile is lost). */
  update: (change: (cur: HourlyNotes | undefined) => HourlyNotes | null) => Promise<void>;
  /** The shift's entries (the time log for its window); null while they're read. */
  entries: TimeLogRow[] | null;
  /** The shift by the hour (lib/shiftHourly hourSlots). */
  slots: HourSlot[];
  /** Up to when the hours show: now, or the shift's end. */
  upTo: number;
  /** Put discovery or added scope into the schedule at this hour (the hour's start). */
  onAddWork?: (at: number) => void;
  /** Keeping a crew on past the end of the shift (overtime, lib/holdOver). */
  overtime?: { list: HoldOver[]; crews: string[]; shiftEnd: number; cap: number; tz: string; save: (change: (l: HoldOver[]) => HoldOver[]) => Promise<void>;
    /** To price a hold-over at the contractor's rate sheet: the project, this shift, its length. */
    projectId?: string; shiftKey?: string; shiftHours?: number };
  /** The entries that finish a whole work order (lib/shiftHourly workOrderClosers): their lines in green. */
  closes?: (r: TimeLogRow) => boolean;
  /** The two meetings as the log says them (lib/shiftMeeting), which are
   *  off the log, and which show before their time. */
  meet?: { start: MeetingSaid; end: MeetingSaid; off: string[]; show: string[] };
}

/** A meeting as the log says it: its title, its lines, its table (resource,
 *  meeting attendees, on site), and the shift its crews came from when
 *  they weren't updated for this one. */
export interface MeetingSaid { title: string; lines: string[]; parts?: MeetingParts; carried?: string }

/** A meeting to fill in: the crews to list, what's entered, how to save it. */
export interface MeetingCtx {
  /** The crews on the plan for the shift it starts (they stay listed). */
  crews: string[];
  /** The record of the shift it starts (its `crews` and `meeting`). */
  record?: ShiftRecord;
  /** When that shift starts: what was typed before it is the meeting's. */
  shiftStart: number;
  /** Its crews aren't its own yet: carried from the last same shift
   *  (`record.crews` shows them); `label` says which. */
  carried?: { crews: Record<string, CrewCount>; label: string };
  /** Names entered at earlier meetings, by crew (to pick from as you type). */
  known?: Record<string, string[]>;
  /** The safety topics the report gives this meeting, to pick from. */
  topics?: string[];
  /** Change that record (read fresh). */
  save: (change: (r: ShiftRecord) => ShiftRecord) => Promise<void>;
  /** The project and that shift ("2026-10-26:day"): each contractor's staffing plan for it shows beside its count. */
  projectId?: string; shiftKey?: string;
}

/** A contractor's plan for one shift, for the crews at a meeting: the
 *  first crew of each company carries it, with how many crews share it. */
function plansAt(s: CrewSettings | null, key: string | undefined, crews: string[], plant: (c: string) => boolean) {
  const out = new Map<string, { company: string; heads: number; direct: number; indirect: number; across: number; first: boolean }>();
  if (!s || !key) return out;
  const seen = new Set<string>();
  for (const crew of crews) {
    if (plant(crew)) continue;
    const co = companyOf(crew, s.manpower);
    const ps = s.staffing[co]?.shifts[key];
    if (!ps || ps.direct + ps.indirect <= 0) continue;
    const across = crews.filter((c) => !plant(c) && companyOf(c, s.manpower) === co).length;
    out.set(crew, { company: co, heads: ps.direct + ps.indirect, direct: ps.direct, indirect: ps.indirect, across, first: !seen.has(co) });
    seen.add(co);
  }
  return out;
}

export function ShiftHourlyBox({ h, edit, print, tz, meetings }: {
  h: HourlyCtx; edit: boolean; print: boolean; tz: string;
  /** The meeting that starts this shift, and the one that starts the next. */
  meetings?: { start?: MeetingCtx; end?: MeetingCtx };
}) {
  const [editing, setEditingKey] = useState<string | null>(null);
  // The clock does not move the rows while an hour is being typed into: a
  // break beginning or ending would move that hour to another row under
  // the form, and what was typed would be gone.
  // The hold belongs to the shift it was taken on (its meeting row starts at
  // a time no other shift has). On another shift the form is gone, with no
  // Save or Cancel to let go of it, so that shift's hours follow the clock.
  const [held, setHeld] = useState<{ upTo: number; shift: number | undefined } | null>(null);
  const shiftId = h.slots[0]?.start;
  const setEditing = (k: string | null) => { setEditingKey(k); setHeld(k == null ? null : { upTo: h.upTo, shift: shiftId }); };
  const upTo = held && held.shift === shiftId ? held.upTo : h.upTo;
  const [allHours, setAllHours] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [otForm, setOtForm] = useState<"new" | "edit" | "send" | null>(null);
  const rows = hourlyRows(h.notes, h.slots, upTo, h.entries, tz, { ...h.meet, closes: h.closes });
  const clocks = slotClocks(rows.map((r) => r.slot), tz);
  const meetingOf = (x: HourSlot) => (x.kind === "meeting" ? meetings?.start : x.kind === "handover" ? meetings?.end : undefined);
  const said = (x: HourSlot) => (x.kind === "meeting" ? h.meet?.start : x.kind === "handover" ? h.meet?.end : undefined);
  const titleOf = (x: HourSlot) => said(x)?.title || SLOT_LABEL[x.kind];
  // Meetings taken off the log: listed under it, to put back.
  const skipped = new Set([...(h.notes?.skip ?? []), ...(h.meet?.off ?? [])]);
  const removed = h.slots.filter((x) => skipped.has(x.key));
  const run = async (f: () => Promise<void>) => {
    try { await f(); setMsg(null); } catch (e) { setMsg(sayError(e)); }
  };
  // Off: on the meeting's own record (one meeting, both shifts' logs).
  // Back: there, and any earlier mark on this shift's notes.
  const setOff = (slot: HourSlot, off: boolean) => run(async () => {
    const m = meetingOf(slot);
    if (m) await m.save((r) => ({ ...r, meeting: { ...(r.meeting ?? {}), off: off || undefined } }));
    if ((!m && off) || (!off && h.notes?.skip?.includes(slot.key))) {
      await h.update((cur) => {
        const base: HourlyNotes = cur?.v === 2 ? cur : { v: 2, lines: typedLines(cur) };
        const next = new Set(base.skip ?? []);
        if (off) next.add(slot.key); else next.delete(slot.key);
        return { ...base, v: 2, skip: [...next] };
      });
    }
  });

  // An hour as typed: what the person added is kept; the work order's
  // own lines stay live (one taken out or reworded stays out until it
  // changes on the work order). Null, or nothing of theirs: the entries.
  const setHour = (slot: HourSlot, text: string | null, auto: string[] = [], said = "") => {
    setEditing(null);
    const mine = text == null ? null : typedHour(text, auto);
    return run(() => h.update((cur) => {
      const rest = typedLines(cur).filter((l) => slotOf(l.at, h.slots).key !== slot.key);
      return { ...(cur?.v === 2 ? cur : {}), v: 2, lines: mine ? [...rest, { id: newId(), at: slot.start, text: mine.extras.join("\n"), hand: true, own: true, hide: mine.hide, src: said }] : rest };
    }));
  };
  // A typed work order line that isn't on the work order now: taken out,
  // or the hour kept as it reads.
  const dropLine = (r: HourlyRow, x: string) => setHour(r.slot, [...r.lines.filter((l) => l !== x), ...r.progress].join("\n"), r.auto, r.said);
  const keepHour = (r: HourlyRow) => setHour(r.slot, [...r.lines, ...r.progress].join("\n"), r.auto, r.said);
  // The meeting's notes, on its record (what was typed before, folded in).
  const setMeetingNote = (m: MeetingCtx, text: string) => {
    setEditing(null);
    const t = text.split("\n").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
    return run(() => m.save((r) => ({
      ...r,
      meeting: { ...(r.meeting ?? {}), note: t || undefined },
      // Typed on the shift's notes before it had its own place: moved here.
      ...(r.hourly && earlierMeetingLines(r, m.shiftStart).length ? { hourly: { ...r.hourly, v: 2 as const, lines: typedLines(r.hourly).filter((l) => l.at >= m.shiftStart) } } : {}),
    })));
  };
  const noteOf = (m: MeetingCtx) => [...earlierMeetingLines(m.record, m.shiftStart), ...(m.record?.meeting?.note ?? "").split("\n").map((x) => x.trim()).filter(Boolean)];

  if (print) {
    return (
      <table className="w-full text-[8.5pt] border-collapse">
        <tbody>
          {rows.map((r, i) => {
            const m = said(r.slot);
            return (
              <tr key={r.slot.key} className="align-top">
                <td className="w-16 pr-2 py-0.5 font-medium whitespace-nowrap">{clocks[i]}</td>
                <td className="py-0.5">
                  {r.slot.kind === "overtime" ? <b>{r.slot.label}</b> : r.slot.kind === "break" ? <span className="text-slate-500">{breakLabel(r.slot)}</span> : m ? <>
                    <b>{m.title}</b>
                    {m.parts && !meetingEmpty(m.parts) ? <MeetingTable p={m.parts} /> : m.lines.length ? m.lines.map((x, j) => <div key={j}>{x}</div>) : <div className="text-slate-500">No attendance entered</div>}
                  </> : <>
                    {SLOT_LABEL[r.slot.kind] && <b>{SLOT_LABEL[r.slot.kind]}</b>}
                    <Items text={r.text} going={r.progress} closed={r.closed} />
                  </>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  // An hour with nothing in it. On a phone those fold away behind one
  // line ("Show the 9 empty hours"): the hours that say something are what
  // the page is for. The hour being written now never folds and is not
  // counted with them: writing it is what the crew opened the log for
  // (the rule is in lib/shiftHourly: emptyHours, hourBeingWritten).
  const writeKey = hourBeingWritten(rows, { edit, upTo, slots: h.slots, cap: h.overtime?.cap });
  const blank = emptyHours(rows, { editing, keep: writeKey });
  const blankCount = blank.filter(Boolean).length;
  const foldHour = (i: number) => (blank[i] && !allHours ? "max-sm:hidden" : "");

  return (
    <div className="space-y-1.5">
      {/* On the report's card: the hours as rows split by hairlines, no frame. */}
      <ul className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {rows.map((r, i) => {
          const typed = r.typed;
          const m = meetingOf(r.slot);
          const isMeeting = r.slot.kind === "meeting" || r.slot.kind === "handover";
          const label = isMeeting ? titleOf(r.slot) : SLOT_LABEL[r.slot.kind];
          // A break: its own quiet row, blocked off.
          // A crew held over: the overtime starts, and when it was sent home.
          if (r.slot.kind === "overtime") {
            const head = r.slot.key === "ot";
            const ot = h.overtime;
            return (
              <li key={r.slot.key} className="group/hr flex items-start gap-2 px-3 py-1.5 text-caption leading-snug bg-[var(--color-surface-2)]">
                <span className="w-[66px] shrink-0 font-medium text-[var(--color-text)] whitespace-nowrap tabular-nums">{clocks[i]}</span>
                <span className="min-w-0 flex-1 font-medium text-[var(--color-text)]">{r.slot.label}</span>
                {head && edit && ot && otForm == null && (
                  <span className="flex items-center gap-1">
                    {ot.list.some((x) => x.until == null) && (
                      <button type="button" onClick={() => setOtForm("send")} className="shrink-0 inline-flex items-center h-6 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] text-caption font-medium hover:bg-[var(--color-surface-2)]">Sent home</button>
                    )}
                    <button type="button" onClick={() => setOtForm("edit")} aria-label="Change the overtime" className={iconBtn}><Pencil className="w-3.5 h-3.5" /></button>
                  </span>
                )}
              </li>
            );
          }
          if (r.slot.kind === "break") {
            // Its hour had nothing in it: the break stands for it, and the
            // hour can still be typed into or have work added.
            const hr = r.hour;
            return (
              <li key={r.slot.key} className="group/hr flex flex-wrap items-start gap-2 px-3 py-1 text-caption leading-snug bg-[var(--color-surface-2)]/60">
                <span className="w-[66px] shrink-0 font-medium text-[var(--color-text-muted)] whitespace-nowrap tabular-nums">{clocks[i]}</span>
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-[var(--color-text-muted)]">{breakLabel(r.slot)}</span>
                </div>
                {hr && editing !== hr.key && (
                  // The hour's own buttons show when its row is pointed at
                  // (always on touch): 13 rows of the same buttons were clutter.
                  <div className="flex items-center justify-end gap-1 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/hr:opacity-100 focus-within:opacity-100 transition-opacity">
                    {(h.onAddWork || (edit && hr.key !== writeKey)) && (
                      <MoreMenu iconOnly label={`${clocks[i]}: more`} boxClass="[@media(hover:hover)]:hidden"
                        triggerClass="inline-flex items-center justify-center size-11 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"
                        items={[
                          ...(edit && hr.key !== writeKey ? [{ icon: <Pencil className="w-4 h-4" />, label: `Write in ${clocks[i]}`, onClick: () => setEditing(hr.key) }] : []),
                          ...(h.onAddWork ? [
                            { icon: <Plus className="w-4 h-4" />, label: "Add discovery or added scope here", onClick: () => h.onAddWork?.(hr.start) },
                            { icon: <Plus className="w-4 h-4" />, label: "Add a finding here", onClick: () => newFinding({ at: hr.start }) },
                          ] : []),
                        ]} />
                    )}
                    {h.onAddWork && (
                      <span className="contents [@media(hover:none)]:hidden">
                      <button type="button" onClick={() => h.onAddWork?.(hr.start)} aria-label={`Add discovery or added scope at ${clocks[i]}`}
                        title="Add discovery or added scope at this hour: it goes into the schedule"
                        className="shrink-0 inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                        <Plus className="w-3 h-3" /> Add work
                      </button>
                    <button type="button" onClick={() => newFinding({ at: hr.start })} aria-label={`Add a finding at ${clocks[i]}`}
                      title="A problem, a lesson, a material shortfall or missed scope, kept for the next job"
                      className="shrink-0 inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                      <Plus className="w-3 h-3" /> Finding
                    </button>
                      </span>
                    )}
                    {edit && (
                      <button type="button" onClick={() => setEditing(hr.key)} aria-label={`Edit ${clocks[i]}`} className={`${iconBtn} [@media(hover:none)]:hidden`}>
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
                {/* Typing into the break's hour: on a line of its own, so a phone
                    gives it the row's full width (as a work hour's row does). */}
                {hr && editing === hr.key && (
                  <div className="basis-full min-w-0 sm:pl-[74px]">
                    <HourForm init="" placeholder="What happened this hour" onDone={(t) => void setHour(hr, t)} onCancel={() => setEditing(null)} />
                  </div>
                )}
                {/* The hour being written now is this break's: its Write button in
                    plain sight on a touch screen, on a line of its own (beside the
                    break's name it ran under the row's menu on a 320 px phone). */}
                {hr && hr.key === writeKey && editing !== hr.key && (
                  <div className="basis-full sm:pl-[74px] [@media(hover:hover)]:hidden">
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(hr.key)}>
                      <Pencil aria-hidden className="w-3.5 h-3.5" /> Write in {clocks[i]}
                    </Button>
                  </div>
                )}
              </li>
            );
          }
          const note = m ? noteOf(m) : [];
          return (
            <li key={r.slot.key} className={`group/hr grid grid-cols-[66px_minmax(0,1fr)_auto] max-sm:grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-0.5 px-3 py-1.5 text-caption leading-snug ${isMeeting ? "bg-[var(--color-surface-2)]/30" : ""} ${foldHour(i)}`}>
              <span className="font-medium text-[var(--color-text)] whitespace-nowrap tabular-nums">{clocks[i]}{isMeeting && <span className="sm:hidden font-medium"> {label}</span>}</span>
              {/* On a phone the time and its buttons share a line; what happened gets the full width under them. */}
              <div className="min-w-0 max-sm:order-last max-sm:col-span-2">
                {label && <div className={`font-medium text-[var(--color-text)] ${isMeeting ? "max-sm:hidden" : ""}`}>{label}</div>}
                {isMeeting && m && <MeetingBox m={m} edit={edit} />}
                {isMeeting && !m && (said(r.slot)?.lines ?? []).map((x, j) => <div key={j} className="break-words text-[var(--color-text)]">{x}</div>)}
                {editing === r.slot.key ? (
                  <HourForm init={isMeeting ? note.join("\n") : [...r.lines, ...r.progress].join("\n")} placeholder={isMeeting ? "Anything else from the meeting" : "What happened this hour"}
                    onDone={(t) => void (m ? setMeetingNote(m, t) : setHour(r.slot, t, r.auto, r.said))} onCancel={() => setEditing(null)} />
                ) : isMeeting ? (
                  note.length ? <div className="mt-1 space-y-0.5">{note.map((x, j) => <div key={j} className="break-words text-[var(--color-text)]">{x}</div>)}</div> : null
                ) : (
                  <Items text={r.text} going={r.progress} closed={r.closed} />
                )}
                {/* The hour being written now: its Write button in plain sight on a
                    touch screen, where the pencil is otherwise inside the row's
                    menu (which leaves it out on this row, so it isn't there twice). */}
                {r.slot.key === writeKey && editing !== r.slot.key && (
                  <div className="mt-1 [@media(hover:hover)]:hidden">
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(r.slot.key)}>
                      <Pencil aria-hidden className="w-3.5 h-3.5" /> Write in {clocks[i]}
                    </Button>
                  </div>
                )}
                {/* A work order line typed here no longer matches the work order
                    (a time fixed, an entry moved or changed): say so, one tap to
                    bring it up to date (what they added stays). */}
                {edit && r.typed && r.stale && editing !== r.slot.key && (
                  <div role="status" className="mt-1 space-y-1 border-l-2 border-[var(--state-held)] pl-2 py-0.5 text-caption text-[var(--color-text)]">
                    <div className="font-medium text-[var(--state-held-text)]">Typed here, not on the work order now:</div>
                    {(r.mismatch ?? []).map((x) => (
                      <div key={x} className="flex items-start gap-2">
                        <span className="min-w-0 flex-1 break-words italic"><Line text={x} /></span>
                        <button type="button" onClick={() => void dropLine(r, x)} className="shrink-0 inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--state-overdue-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">Remove</button>
                      </div>
                    ))}
                    <button type="button" onClick={() => void keepHour(r)} className="inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">Keep as typed</button>
                  </div>
                )}
                {/* A typed note: a mistake, or now put in as work (its own entry
                    says it) - deleted, the hour shows its entries again. */}
                {edit && typed && editing !== r.slot.key && !isMeeting && (
                  <button type="button" onClick={() => void setHour(r.slot, null)} title="Delete what was typed here: the hour shows its entries"
                    className="mt-0.5 inline-flex items-center justify-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--state-overdue-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors">
                    <Trash2 className="w-3 h-3" /> Delete typed note
                  </button>
                )}
              </div>
              <div className={`flex items-center justify-end gap-1 ${isMeeting ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/hr:opacity-100 focus-within:opacity-100 transition-opacity"}`}>
              {/* A touch screen (no hover to bring the buttons up): the hour's
                  three actions in one ⋯ menu, not three buttons on every row. */}
              {!isMeeting && editing !== r.slot.key && (h.onAddWork || (edit && r.slot.key !== writeKey)) && (
                <MoreMenu iconOnly label={`${clocks[i]}: more`} boxClass="[@media(hover:hover)]:hidden"
                  triggerClass="inline-flex items-center justify-center size-11 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"
                  items={[
                    ...(edit && r.slot.key !== writeKey ? [{ icon: <Pencil className="w-4 h-4" />, label: `Write in ${clocks[i]}`, onClick: () => setEditing(r.slot.key) }] : []),
                    ...(h.onAddWork ? [
                      { icon: <Plus className="w-4 h-4" />, label: "Add discovery or added scope here", onClick: () => h.onAddWork?.(r.slot.start) },
                      { icon: <Plus className="w-4 h-4" />, label: "Add a finding here", onClick: () => newFinding({ at: r.slot.start }) },
                    ] : []),
                  ]} />
              )}
              {h.onAddWork && editing !== r.slot.key && !isMeeting && (
                <span className="contents [@media(hover:none)]:hidden">
                <button type="button" onClick={() => h.onAddWork?.(r.slot.start)} aria-label={`Add discovery or added scope at ${clocks[i]}`}
                  title="Add discovery or added scope at this hour: it goes into the schedule"
                  className="shrink-0 inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                  <Plus className="w-3 h-3" /> Add work
                </button>
                    <button type="button" onClick={() => newFinding({ at: r.slot.start })} aria-label={`Add a finding at ${clocks[i]}`}
                      title="A problem, a lesson, a material shortfall or missed scope, kept for the next job"
                      className="shrink-0 inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                      <Plus className="w-3 h-3" /> Finding
                    </button>
                </span>
              )}
              {edit && editing !== r.slot.key && isMeeting && (
                <button type="button" onClick={() => void setOff(r.slot, true)} aria-label={`Remove the ${label.toLowerCase()} from the log`}
                  title="Wasn't held: take it off the log (it can be put back)"
                  className="shrink-0 inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:bg-transparent">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {edit && editing !== r.slot.key && (!isMeeting || m) && (
                <button type="button" onClick={() => setEditing(r.slot.key)} aria-label={isMeeting ? `Notes from the ${label.toLowerCase()}` : `Edit ${clocks[i]}`}
                  title={isMeeting ? "Anything else from the meeting" : undefined} className={`${iconBtn} ${isMeeting ? "" : "[@media(hover:none)]:hidden"}`}>
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
              </div>
            </li>
          );
        })}
      </ul>
      {blankCount > 0 && (
        <button type="button" onClick={() => setAllHours((v) => !v)} aria-expanded={allHours}
          className="sm:hidden inline-flex items-center gap-1.5 min-h-11 text-body font-medium text-[var(--color-accent-text)]">
          {allHours ? `Hide the ${blankCount} empty hour${blankCount === 1 ? "" : "s"}` : `Show the ${blankCount} empty hour${blankCount === 1 ? "" : "s"}`}
        </button>
      )}
      {/* Keeping a crew on past the end of the shift (overtime). */}
      {edit && h.overtime && (otForm === "send"
        ? <SentHomeForm ot={h.overtime} onDone={() => setOtForm(null)} onError={setMsg} />
        : otForm === "edit" || otForm === "new"
          ? <HoldOverForm ot={h.overtime} adding={otForm === "new"} onDone={() => setOtForm(null)} onError={setMsg} />
          : !h.overtime.list.length && (
            <button type="button" onClick={() => setOtForm("new")}
              className="inline-flex items-center gap-1 h-10 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              <Plus className="w-3.5 h-3.5" /> Hold a crew over (overtime)
            </button>
          ))}
      {removed.length > 0 && (
        <div className="text-caption text-[var(--color-text-muted)]">
          Taken off the log: {removed.map((x, i) => (
            <span key={x.key}>{i > 0 ? ", " : ""}{titleOf(x) || "Hour"}{edit && <button type="button" onClick={() => void setOff(x, false)} className="ml-1 text-[var(--color-accent-text)] hover:underline">Put back</button>}</span>
          ))}
        </div>
      )}
      {msg && <div role="alert" className="text-caption font-medium text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{msg}</span></div>}
    </div>
  );
}

type OtCtx = NonNullable<HourlyCtx["overtime"]>;
/** "21:30" in plant time. */
const hmOf = (ms: number, tz: string) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
const selCls = "h-7 pointer-coarse:h-11 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-1.5 text-caption text-[var(--color-text)]";

/** A crew held over: which crew, how many, who or why, sent home when
 *  (or still on), and who takes over after. */
/** What a crew held over costs at its contractor's rate sheet: the hours
 *  past the shift at its overtime rates (or one hour of it, when still on). */
function HoldCost({ ot, crew, hands, until }: { ot: OtCtx; crew: string; hands: number; until: number | null }) {
  const s = useCrewSettings(ot.projectId);
  if (!s || !crew || !(hands > 0)) return null;
  const co = companyOf(crew, s.manpower);
  if (co === "Kern Energy") return null;
  const sheet = s.rateSheets[co] ?? null, plan = s.staffing[co] ?? null;
  if (!sheet || !Object.keys(sheet.crafts).length) return <span className="basis-full text-caption text-[var(--color-text-muted)]">No rate sheet for {co}: <button type="button" onClick={() => openContractor(co)} className="text-[var(--color-accent-text)] hover:underline">add it</button> to see what this costs.</span>;
  const paid = paidHoursOf(sheet, ot.shiftHours ?? 12);
  const mix = (ot.shiftKey && plan?.byCraft?.[ot.shiftKey]) || {};
  const hours = until != null ? Math.max(0, (until - ot.shiftEnd) / 3_600_000) : null;
  const perHour = holdCost(sheet, mix, plan?.crafts, paid, hands, 1);
  if (perHour == null) return null;
  const m = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  return (
    <span className="basis-full text-caption text-[var(--color-text)]" data-hold-cost>
      {hours != null && hours > 0 ? <><b>{m(holdCost(sheet, mix, plan?.crafts, paid, hands, hours) ?? perHour * hours)}</b> for {hands} hands, {Math.round(hours * 10) / 10} h past the shift</> : <><b>{m(perHour)}</b> for each hour {hands} hands stay past the shift</>}
      {" "}at {co}&apos;s rates. <button type="button" onClick={() => openContractor(co)} className="text-[var(--color-accent-text)] hover:underline">{co}&apos;s cost to date</button>
    </span>
  );
}

function HoldOverForm({ ot, adding, onDone, onError }: { ot: OtCtx; adding: boolean; onDone: () => void; onError: (m: string | null) => void }) {
  type Row = { id: string; crew: string; hands: string; note: string; until: string; takeover: string };
  const toRow = (x: HoldOver): Row => ({ id: x.id, crew: x.crew, hands: x.hands != null ? String(x.hands) : "", note: x.note ?? "", until: x.until != null ? hmOf(x.until, ot.tz) : "", takeover: x.takeover ?? "" });
  const blank = (): Row => ({ id: newId(), crew: ot.crews[0] ?? "", hands: "", note: "", until: "", takeover: "" });
  const [rows, setRows] = useState<Row[]>(() => [...ot.list.map(toRow), ...(adding || !ot.list.length ? [blank()] : [])]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (i: number, v: Partial<Row>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const save = async () => {
    const out: HoldOver[] = [];
    for (const x of rows) {
      if (!x.crew.trim()) { setErr("Pick the crew held over."); return; }
      const until = x.until ? timeAfter(ot.shiftEnd, x.until, ot.tz, timeOnDay, dayKey) : null;
      if (x.until && (until == null || until > ot.cap)) { setErr("Sent home: a time before the next shift ends."); return; }
      const was = ot.list.find((y) => y.id === x.id);
      out.push({ id: x.id, crew: x.crew.trim(), hands: x.hands ? Math.max(0, Math.round(Number(x.hands))) : null, note: x.note.trim() || undefined, until, takeover: x.takeover || null, at: was?.at ?? Date.now(), by: was?.by ?? null });
    }
    setBusy(true);
    try { await ot.save(() => out); onError(null); onDone(); } catch (e) { setErr(sayError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-lg border border-[var(--color-border)] p-2 space-y-2 text-caption">
      <div className="font-medium text-[var(--color-text)]">Crew held over past the end of the shift</div>
      {rows.map((x, i) => (
        <div key={x.id} className="flex flex-wrap items-center gap-1.5">
          <select value={x.crew} onChange={(e) => set(i, { crew: e.target.value })} aria-label="Crew held over" className={`${selCls} max-w-[12rem]`}>
            {!ot.crews.includes(x.crew) && x.crew && <option value={x.crew}>{x.crew}</option>}
            {ot.crews.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input value={x.hands} onChange={(e) => set(i, { hands: e.target.value.replace(/[^0-9]/g, "").slice(0, 3) })} inputMode="numeric" placeholder="Hands" aria-label="How many held over" className={`${inputCls} h-7 pointer-coarse:h-11 w-16`} />
          <input value={x.note} onChange={(e) => set(i, { note: e.target.value })} placeholder="Who or why (Exchanger hands only)" aria-label="Who or why" className={`${inputCls} h-7 pointer-coarse:h-11 flex-1 min-w-[10rem]`} />
          <span className="inline-flex items-center gap-1">
            <span className="text-caption text-[var(--color-text-muted)]">Sent home</span>
            <TimeChip value={x.until} onChange={(v) => set(i, { until: v })} tz={ot.tz} label="Sent home at" />
            {x.until && <button type="button" onClick={() => set(i, { until: "" })} className="text-caption text-[var(--color-text-muted)] hover:underline">Still on</button>}
          </span>
          <select value={x.takeover} onChange={(e) => set(i, { takeover: e.target.value })} aria-label="Takes over after" className={`${selCls} max-w-[15rem]`}>
            <option value="">No one takes over</option>
            {ot.crews.map((c) => <option key={c} value={c}>{c} takes over</option>)}
          </select>
          <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Take ${x.crew || "this crew"} off overtime`} className="ui-hit p-1 rounded text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)]"><Trash2 className="w-3.5 h-3.5" /></button>
          <HoldCost ot={ot} crew={x.crew} hands={Number(x.hands) || 0} until={x.until ? timeAfter(ot.shiftEnd, x.until, ot.tz, timeOnDay, dayKey) : null} />
        </div>
      ))}
      <button type="button" onClick={() => setRows([...rows, blank()])} className="text-body text-[var(--color-accent-text)] hover:underline">+ Another crew</button>
      {err && <div role="alert" className="text-caption font-medium text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{err}</span></div>}
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className={saveBtn}>Save</button>
        <button type="button" onClick={onDone} className="text-caption text-[var(--color-text-muted)] hover:underline">Cancel</button>
      </div>
    </div>
  );
}

/** The crew held over goes home: when, and who takes over after. */
function SentHomeForm({ ot, onDone, onError }: { ot: OtCtx; onDone: () => void; onError: (m: string | null) => void }) {
  const [at, setAt] = useState(() => hmOf(Math.min(Date.now(), ot.cap), ot.tz));
  const [takeover, setTakeover] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const t = timeAfter(ot.shiftEnd, at, ot.tz, timeOnDay, dayKey);
    if (t == null || t > ot.cap) { setErr("A time before the next shift ends."); return; }
    try {
      await ot.save((l) => l.map((x) => (x.until == null ? { ...x, until: t, takeover: takeover || x.takeover || null } : x)));
      onError(null); onDone();
    } catch (e) { setErr(sayError(e)); }
  };
  return (
    <div className="rounded-lg border border-[var(--color-border)] p-2 flex flex-wrap items-center gap-1.5 text-caption">
      <b className="text-[var(--color-text)]">Sent home at</b>
      <TimeChip value={at} onChange={setAt} tz={ot.tz} label="Sent home at" />
      <select value={takeover} onChange={(e) => setTakeover(e.target.value)} aria-label="Takes over after" className={`${selCls} max-w-[14rem]`}>
        <option value="">No one takes over</option>
        {ot.crews.map((c) => <option key={c} value={c}>{c} takes over</option>)}
      </select>
      <button type="button" onClick={() => void save()} className={saveBtn}>Save</button>
      <button type="button" onClick={onDone} className="text-caption text-[var(--color-text-muted)] hover:underline">Cancel</button>
      {err && <div role="alert" className="w-full text-caption font-medium text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{err}</span></div>}
    </div>
  );
}

/** A meeting on paper: resource, meeting attendees, on site; the
 *  total; then the safety topic and notes. */
function MeetingTable({ p }: { p: MeetingParts }) {
  return (
    <>
      {p.rows.length > 0 && (
        <table className="w-full border-collapse my-[2pt]">
          <thead><tr className="text-[7pt] text-slate-500 text-left"><th className="font-medium pr-2">Resource</th><th className="font-medium pr-2">Meeting attendees</th><th className="font-medium text-right">On site</th></tr></thead>
          <tbody>
            {p.rows.map((x) => <tr key={x.crew} className="border-t border-slate-200"><td className="font-medium pr-2">{x.crew}</td><td className="pr-2">{x.attendees || "-"}</td><td className={`text-right ${x.plant ? "" : "font-medium"}`}>{onSiteCell(x)}</td></tr>)}
            {p.total != null && <tr className="border-t border-slate-300"><td className="font-medium pr-2">Total on the job</td><td /><td className="text-right font-medium">{p.total}</td></tr>}
          </tbody>
        </table>
      )}
      {p.safety && <div><b>Safety topic:</b> {p.safety}</div>}
      {p.notes.map((x, j) => <div key={j}>{x}</div>)}
    </>
  );
}

/** A line with its work order in bold. */
function Line({ text }: { text: string }) {
  return <>{boldRuns(text).map((r, i) => (r.b ? <b key={i} className="font-medium">{r.t}</b> : <React.Fragment key={i}>{r.t}</React.Fragment>))}</>;
}

/** An hour's lines, one item each: what started, finished or was held
 *  (the one that finished a whole work order in green), then (in the
 *  progress color) what moved its % that hour. */
function Items({ text, going, closed }: { text: string; going: string[]; closed: string[] }) {
  const items = text.split("\n").map((x) => x.trim()).filter(Boolean);
  // An hour with nothing in it: left blank.
  if (!items.length && !going.length) return null;
  return (
    <ul className="space-y-0.5">
      {/* A line that finished a whole work order: quiet green. */}
      {items.map((x, i) => (closed.includes(x)
        ? <li key={i} className="break-words text-[var(--state-released-text)] print:text-[var(--state-released-text)]" title="Work order complete"><Line text={x} /></li>
        : <li key={i} className="break-words text-[var(--color-text)]"><Line text={x} /></li>))}
      {going.map((x, i) => <li key={`g${i}`} className="break-words text-[var(--color-text-muted)]"><Line text={x} /></li>)}
    </ul>
  );
}

/** The meeting: each crew, who attended and its head count on site; the
 *  total; then the safety topic. The names read plainly; the controls to
 *  change them (a pencil and a remove on each, + for the next, the counts)
 *  come out only after "Edit attendees". */
export function MeetingBox({ m, edit }: { m: MeetingCtx; edit: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const crews = m.record?.crews ?? {};
  // The crews on the plan, then any added at the meeting.
  const list = [...m.crews, ...Object.keys(crews).filter((k) => !m.crews.includes(k))];
  // Plant staff (not on the job) aren't counted.
  const total = totalOnSite(list.map((c) => ({ headcount: crews[c]?.headcount ?? null, plant: !!crews[c]?.plant })));
  const save = (change: (r: ShiftRecord) => ShiftRecord) => m.save(change).then(() => setMsg(null), (e: Error) => { setMsg(sayError(e)); throw e; });
  // A change makes the crews this shift's own: the carried ones first, then the change.
  const own = (r: ShiftRecord): ShiftRecord => ({ ...r, crews: hasOwnRoster(r) ? r.crews ?? {} : { ...(m.carried?.crews ?? {}) }, meeting: { ...(r.meeting ?? {}), ownCrews: true } });
  const setCrew = (crew: string, f: (c: CrewCount | undefined) => CrewCount | null) => save((r) => {
    const base = own(r);
    const cs = { ...(base.crews ?? {}) };
    const v = f(cs[crew]);
    if (v) cs[crew] = v; else delete cs[crew];
    return { ...base, crews: cs };
  });
  const entered = list.some((c) => crewNames(crews[c]).length || crews[c]?.headcount != null || crews[c]?.plant);
  // The roster's own controls: only while editing it.
  const rowEdit = edit && editOpen;
  // Each contractor's staffing plan for this shift, beside its count.
  const crewSettings = useCrewSettings(m.projectId);
  const plans = plansAt(crewSettings, m.shiftKey, list, (c) => !!crews[c]?.plant);
  const grid = "grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(5.5rem,9.5rem)_minmax(0,1fr)_auto] gap-x-2";
  // On a phone the names fold into one line until asked for (dozens of
  // name pills took two screens); editing shows them all. Each company and
  // its count on site stay on the row: the count is what the report is for.
  const [showWho, setShowWho] = useState(false);
  const people = list.reduce((n, c) => n + crewNames(crews[c]).length, 0);
  const whoFolded = !rowEdit && !showWho && list.length > 0;
  return (
    <div className="mt-1 space-y-1">
      {/* Carried from the last same shift until someone changes or checks it. */}
      {m.carried ? (
        <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 border-l-2 border-[var(--state-held)] pl-2 py-0.5 text-caption text-[var(--state-held-text)]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1"><b>Not updated for this shift.</b> Same people and head counts as {m.carried.label}{edit ? ": edit anyone who's different." : "."}</span>
          {edit && (
            <button type="button" onClick={() => void save(own).catch(() => undefined)}
              className="shrink-0 inline-flex items-center gap-1 h-8 pointer-coarse:h-11 px-2.5 rounded-lg bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-border)] text-caption font-medium shadow-[0_1px_2px_rgb(11_18_32/0.08)]">
              <Check className="w-3.5 h-3.5" /> Looks right
            </button>
          )}
        </div>
      ) : edit && entered ? (
        <div className="inline-flex items-center gap-1 text-caption font-medium text-[var(--state-released-text)]"><Check className="w-3.5 h-3.5" aria-hidden /> Updated for this shift</div>
      ) : null}
      <div className="rounded-lg bg-[var(--color-surface-2)]/60">
        {/* Column heads one step under the rows they head. */}
        <div className={`${grid} items-center px-2 py-1 text-caption font-medium text-[var(--color-text-muted)]`}>
          <span className="max-sm:hidden">Resource</span>
          <span className="flex flex-wrap items-center gap-x-3">
            Meeting attendees
            {edit && (
              <button type="button" onClick={() => setEditOpen((v) => !v)} aria-pressed={editOpen}
                className="inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 px-1.5 -mx-1.5 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface)]">
                {editOpen ? <><Check className="w-3.5 h-3.5" aria-hidden /> Done editing</> : <><Pencil className="w-3.5 h-3.5" aria-hidden /> {entered || m.carried ? "Edit attendees" : "Enter attendees"}</>}
              </button>
            )}
          </span>
          <span className="w-[6.5rem] text-right" title="Everyone on site from the resource. Split gives direct (on the tools) and indirect (supervision, safety, hole and fire watch, QC, tool room).">On site</span>
        </div>
        {list.length === 0 && <div className="px-2 py-1 text-caption italic text-[var(--color-text-muted)]">No crews on the plan{rowEdit ? ". Add a company below." : edit ? ". Edit attendees to add a company." : ""}</div>}
        {list.length > 0 && !rowEdit && (
          <button type="button" onClick={() => setShowWho((v) => !v)} aria-expanded={showWho}
            className="sm:hidden w-full flex items-center gap-1.5 min-h-11 px-2 text-left text-body font-medium text-[var(--color-accent-text)]">
            <ChevronRight aria-hidden className={`w-4 h-4 shrink-0 transition-transform ${showWho ? "rotate-90" : ""}`} />
            <span className="min-w-0">{showWho ? "Hide the names" : `${people ? `${people} name${people === 1 ? "" : "s"}` : "Who was there"} from ${list.length} compan${list.length === 1 ? "y" : "ies"}`}</span>
          </button>
        )}
        {list.map((crew) => (
          <div key={crew}>
          <CrewRow grid={grid} crew={crew} value={crews[crew]} known={m.known?.[crew]} edit={rowEdit} foldNames={whoFolded} plan={plans.get(crew) ?? null}
            onNames={(f) => setCrew(crew, (c) => setNames(c, f))}
            onCount={(d, i) => void setCrew(crew, (c) => withCounts(c, d, i)).catch(() => undefined)}
            onTotal={(t) => void setCrew(crew, (c) => withTotal(c, t)).catch(() => undefined)}
            onPlant={(on) => void setCrew(crew, (c) => ({ ...(c ?? {}), plant: on || undefined, ...(on ? { headcount: null } : {}) })).catch(() => undefined)}
            onRemove={m.crews.includes(crew) ? undefined : () => void setCrew(crew, () => null).catch(() => undefined)} />
          </div>
        ))}
        {(rowEdit || (total != null && list.length > 1)) && (
          <div className={`${grid} items-center px-2 py-1 border-t border-[var(--color-border)]`}>
            <span className="min-w-0 sm:col-span-2">{rowEdit && <AddCompany onAdd={(name) => void setCrew(cleanName(name), (c) => c ?? {}).catch(() => undefined)} />}</span>
            <span className="text-right text-caption tabular-nums whitespace-nowrap">{total != null && <><span className="text-caption font-medium text-[var(--color-text-muted)]">Total on the job </span><b>{total}</b></>}</span>
          </div>
        )}
      </div>
      <SafetyTopic value={m.record?.meeting?.safety} topics={m.topics} edit={edit}
        onSave={(t) => void save((r) => ({ ...r, meeting: { ...(r.meeting ?? {}), safety: t || undefined } })).catch(() => undefined)} />
      {msg && <div role="alert" className="text-caption font-medium text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{msg}</span></div>}
    </div>
  );
}

let opSeq = 0;

/** One crew at the meeting: its name, a pill for each person there (edit,
 *  remove; + adds the next one beside them), and its head count on site. */
function CrewRow({ grid, crew, value, known, edit, foldNames, plan, onNames, onCount, onTotal, onPlant, onRemove }: {
  grid: string; crew: string; value?: CrewCount; known?: string[]; edit: boolean;
  /** On a phone the names fold away until asked for; the company and its
   *  count on site stay on the row. */
  foldNames?: boolean;
  /** Its contractor's staffing plan for the shift (on the company's first crew). */
  plan?: { company: string; heads: number; direct: number; indirect: number; across: number; first: boolean } | null;
  onNames: (change: (names: string[]) => string[]) => Promise<void>;
  onCount: (direct: number | null, indirect: number | null) => void;
  /** Everyone on site in one number (no split). */
  onTotal: (total: number | null) => void;
  /** Plant staff (not on the job, not counted), or counted again. */
  onPlant: (on: boolean) => void;
  /** A company added at the meeting (not on the plan): off the list. */
  onRemove?: () => void;
}) {
  // What you did shows at once; the saved record catches up a moment later.
  const [ops, setOps] = useState<Array<{ id: number; f: (n: string[]) => string[] }>>([]);
  const [adding, setAdding] = useState(false);
  const listId = useId();
  const names = ops.reduce((a, o) => o.f(a), crewNames(value));
  const change = (f: (n: string[]) => string[]) => {
    const id = ++opSeq;
    setOps((x) => [...x, { id, f }]);
    const drop = () => setOps((x) => x.filter((o) => o.id !== id));
    onNames(f).then(() => { setTimeout(drop, 4000); }, drop);
  };
  const pick = (known ?? []).filter((x) => !names.includes(x));
  return (
    // A short roster: space between the crews, no rule under each (the total keeps its line).
    <div className={`${grid} items-start px-2 py-1.5`}>
      <div className="min-w-0 flex flex-wrap items-center gap-1 pt-0.5 max-sm:col-start-1 max-sm:row-start-1">
        <b className="text-caption text-[var(--color-text)] break-words">{crew}</b>
        {edit && onRemove && (
          <button type="button" onClick={onRemove} aria-label={`Take ${crew} off the meeting`} title="Take this company off the meeting"
            className="ui-hit shrink-0 p-0.5 rounded text-[var(--color-text-faint)] hover:text-[var(--state-overdue-text)]"><XIcon className="w-3 h-3" /></button>
        )}
        {plan?.first && <PlanBeside plan={plan} count={countOf(value).total} edit={edit} onSame={() => onCount(plan.direct, plan.indirect)} />}
      </div>
      <div className={`min-w-0 flex flex-wrap items-center gap-1 max-sm:col-start-1 max-sm:row-start-2 max-sm:pb-0.5 ${foldNames ? "max-sm:hidden" : ""}`}>
        {names.map((n) => (
          <NamePill key={n} name={n} edit={edit} listId={listId}
            onRename={(to) => change((x) => renamed(x, n, to))} onRemove={() => change((x) => withoutName(x, n))} />
        ))}
        {edit && adding && (
          <NameInput init="" listId={listId} label={`Attendee from ${crew}`} keepOpen
            onDone={(v) => { if (v) change((x) => withName(x, v)); }} onClose={() => setAdding(false)} />
        )}
        {edit && !adding && (
          <button type="button" onClick={() => setAdding(true)} aria-label={`Add an attendee from ${crew}`} title="Add an attendee"
            className="shrink-0 inline-flex items-center justify-center w-6 h-6 pointer-coarse:size-11 rounded-full border border-[var(--color-border-strong)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
        {!edit && !names.length && <span className="text-[var(--color-text-faint)]">-</span>}
        {edit && <datalist id={listId}>{pick.map((x) => <option key={x} value={x} />)}</datalist>}
      </div>
      <div className="max-sm:col-start-2 max-sm:row-start-1 max-sm:row-span-2">
        <HeadCount crew={crew} value={value} plant={!!value?.plant} edit={edit} onSave={onCount} onTotal={onTotal} onPlant={onPlant} />
      </div>
    </div>
  );
}

/** A person at the meeting: their name, a small edit and remove. */
function NamePill({ name, edit, listId, onRename, onRemove }: { name: string; edit: boolean; listId: string; onRename: (to: string) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return <NameInput init={name} listId={listId} label={`Change ${name}`} onDone={(v) => { if (v && v !== name) onRename(v); }} onClose={() => setEditing(false)} />;
  }
  return (
    <span className={`inline-flex items-center max-w-full h-6 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface-2)] text-caption text-[var(--color-text)] ${edit ? "pl-2 pr-0.5" : "px-2"}`}>
      <span className="min-w-0 truncate">{name}</span>
      {edit && (
        <>
          <button type="button" onClick={() => setEditing(true)} aria-label={`Edit ${name}`} className="ml-0.5 shrink-0 inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]">
            <Pencil className="w-3 h-3" />
          </button>
          <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="shrink-0 inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded-full text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:bg-transparent">
            <Trash2 className="w-3 h-3" />
          </button>
        </>
      )}
    </span>
  );
}

/** A name being typed, in the pill's place: Enter keeps it (adding: and
 *  opens the next), Escape leaves it as it was. */
function NameInput({ init, listId, label, keepOpen, onDone, onClose }: {
  init: string; listId: string; label: string; keepOpen?: boolean; onDone: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(init);
  const done = useRef(false);
  const finish = (close: boolean) => {
    const n = cleanName(v);
    if (n) onDone(n);
    if (keepOpen && !close && n) { setV(""); return; }
    done.current = true;
    onClose();
  };
  return (
    <input autoFocus value={v} list={listId} aria-label={label} placeholder="Name"
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(false); }
        if (e.key === "Escape") { done.current = true; onClose(); }
      }}
      onBlur={() => { if (!done.current) finish(true); }}
      className="h-6 pointer-coarse:h-11 w-36 max-w-full rounded-full border border-[var(--color-accent-ring)] bg-[var(--color-surface)] px-2 text-caption text-[var(--color-text)] placeholder:text-[var(--color-text-faint)]" />
  );
}

/** A contractor's plan for the shift, under its crew: "Plan 20 (14 + 6)",
 *  how the count stands against it, and one tap to count it as planned. */
function PlanBeside({ plan, count, edit, onSame }: { plan: { company: string; heads: number; direct: number; indirect: number; across: number }; count: number | null; edit: boolean; onSame: () => void }) {
  const diff = count == null || plan.across > 1 ? null : count - plan.heads;
  return (
    <span className="basis-full flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-caption text-[var(--color-text-muted)]" data-plan-beside={plan.company}>
      <button type="button" onClick={() => openContractor(plan.company)} className="hover:underline" title={`${plan.company}'s staffing plan in Costs, Contractors`}>
        Plan {plan.heads} ({plan.direct} + {plan.indirect}){plan.across > 1 ? ` across ${plan.across} ${plan.company} crews` : ""}
      </button>
      {diff != null && diff !== 0 && <b className={diff < 0 ? "text-[var(--state-held-text)]" : "text-[var(--state-overdue-text)]"}>{diff < 0 ? `${-diff} short` : `${diff} over`}</b>}
      {edit && plan.across === 1 && count !== plan.heads && (
        <button type="button" onClick={onSame} className="h-5 px-1.5 rounded border border-[var(--color-border-strong)] text-caption font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">Same as plan</button>
      )}
    </span>
  );
}

/** A crew's hands on site: one box for the total. "Split" shows direct (on
 *  the tools) and indirect (supervision, safety, hole and fire watch, QC,
 *  tool room) when they're known; "Plant staff" marks people at the meeting
 *  who aren't on the job (not counted). Each box saves when you leave it. */
function HeadCount({ crew, value, plant, edit, onSave, onTotal, onPlant }: {
  crew: string; value?: CrewCount; plant: boolean; edit: boolean;
  onSave: (direct: number | null, indirect: number | null) => void;
  /** One total, no split. */
  onTotal: (total: number | null) => void;
  onPlant: (on: boolean) => void;
}) {
  const n = countOf(value);
  const [typed, setTyped] = useState<{ d: string | null; i: string | null; t: string | null }>({ d: null, i: null, t: null });
  const [splitOpen, setSplitOpen] = useState(false);
  if (!edit) {
    return (
      <span className={`block text-right text-caption tabular-nums whitespace-nowrap ${plant ? "text-[var(--color-text-muted)]" : "w-[6.5rem] text-[var(--color-text)]"}`}>
        {plant ? "Plant staff" : n.total == null ? "-" : n.split ? <><b>{n.total}</b> <span className="text-caption text-[var(--color-text-muted)]">({n.direct} + {n.indirect})</span></> : <b>{n.total}</b>}
      </span>
    );
  }
  // Plant staff: at the meeting, not on the job, not counted. Tap to count them.
  if (plant) {
    return (
      <button type="button" onClick={() => onPlant(false)} aria-pressed title="Plant staff: not on the job, not counted. Tap to count them."
        className="block h-7 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface-2)] text-caption font-medium text-[var(--color-text-muted)] whitespace-nowrap">
        Plant staff
      </button>
    );
  }
  // What was entered in each box (blank: not entered, never shown as 0).
  const own = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const was = { d: own(value?.direct), i: own(value?.indirect), t: n.total };
  const parse = (x: string | null, w: number | null) => (x == null ? w : x.trim() === "" ? null : Math.max(0, Math.round(Number(x))));
  const split = splitOpen || n.split;
  const commit = () => {
    if (typed.d == null && typed.i == null) return;
    const d = parse(typed.d, was.d), i = parse(typed.i, was.i);
    setTyped({ d: null, i: null, t: null });
    if (d === was.d && i === was.i) return;
    onSave(d, i);
  };
  const commitTotal = () => {
    if (typed.t == null) return;
    const t = parse(typed.t, was.t);
    setTyped({ d: null, i: null, t: null });
    if (t === was.t) return;
    onTotal(t);
  };
  const box = (k: "d" | "i" | "t", v: number | null, label: string, wide = false) => (
    <input value={typed[k] ?? (v != null ? String(v) : "")} inputMode="numeric" aria-label={`${crew} ${label}`} placeholder={k === "d" ? "Dir" : k === "i" ? "Ind" : "0"} title={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => { const x = e.target.value.replace(/[^0-9]/g, "").slice(0, 4); setTyped((t) => ({ ...t, [k]: x })); }} onBlur={k === "t" ? commitTotal : commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={`${inputCls} block ${wide ? "w-16" : "w-12"} h-8 pointer-coarse:h-11 text-right font-display tabular-nums text-body`} />
  );
  const link = "text-[var(--color-text-faint)] hover:text-[var(--color-text-muted)] hover:underline";
  return (
    <span className="flex flex-col items-end gap-0.5" data-head-count={crew}>
      {split ? (
        <span className="flex items-center gap-1">{box("d", was.d, "direct hands")}{box("i", was.i, "indirect hands")}</span>
      ) : box("t", was.t, "on site", true)}
      <span className="text-caption text-[var(--color-text-muted)] whitespace-nowrap">
        {split
          ? <>{n.total != null && <>= <b className="text-[var(--color-text)]">{n.total}</b> on site · </>}<button type="button" onClick={() => { setSplitOpen(false); if (n.split) onTotal(n.total); }} title="One number for everyone on site" className={link}>One total</button></>
          : <button type="button" onClick={() => setSplitOpen(true)} title="Direct (on the tools) and indirect (supervision, safety, watch, QC, tool room)" className={link}>Split</button>}
        {" · "}<button type="button" onClick={() => onPlant(true)} title="At the meeting, not on the job (plant staff): not counted" className={link}>Plant staff?</button>
      </span>
    </span>
  );
}

/** The meeting's safety topic: a small row of its own under the attendance.
 *  The report's topics for the meeting are a tap away. */
function SafetyTopic({ value, topics, edit, onSave }: { value?: string; topics?: string[]; edit: boolean; onSave: (t: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState("");
  const t = value?.trim() ?? "";
  const open = () => { setV(t); setEditing(true); };
  const commit = (x: string) => { setEditing(false); if (cleanName(x) !== t) onSave(cleanName(x)); };
  const picks = (topics ?? []).filter((x) => x !== t);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1 rounded-md border border-dashed border-[var(--color-border)] text-caption">
      <span className="shrink-0 text-caption font-medium text-[var(--color-text)]">Safety topic</span>
      {editing ? (
        <span className="flex-1 min-w-[12rem] flex items-center gap-1.5">
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label="Safety topic" placeholder="What the meeting talked through"
            onKeyDown={(e) => { if (e.key === "Enter") commit(v); if (e.key === "Escape") setEditing(false); }}
            className={`${inputCls} flex-1 min-w-0 h-7 pointer-coarse:h-11`} />
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => commit(v)} className={`${saveBtn} h-7 pointer-coarse:h-11`}>Save</button>
          <button type="button" onClick={() => setEditing(false)} className="text-caption text-[var(--color-text-muted)] hover:underline">Cancel</button>
        </span>
      ) : t ? (
        <>
          <span className="min-w-0 break-words font-medium text-[var(--color-text)]">{t}</span>
          {edit && (
            <span className="inline-flex items-center">
              <button type="button" onClick={open} aria-label="Edit the safety topic" className="inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"><Pencil className="w-3 h-3" /></button>
              <button type="button" onClick={() => onSave("")} aria-label="Remove the safety topic" className="inline-flex items-center justify-center p-1 pointer-coarse:size-11 rounded text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:bg-transparent"><Trash2 className="w-3 h-3" /></button>
            </span>
          )}
        </>
      ) : edit ? (
        <button type="button" onClick={open} aria-label="Add the safety topic" className="inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
          <Plus className="w-3 h-3" /> Add
        </button>
      ) : <span className="text-[var(--color-text-faint)]">-</span>}
      {edit && !t && picks.length > 0 && (
        <span className="basis-full flex flex-wrap items-center gap-1">
          <span className="text-caption text-[var(--color-text-muted)]">From the report:</span>
          {picks.map((x) => (
            <button key={x} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => commit(x)}
              className="max-w-full truncate h-6 px-2 rounded-full border border-[var(--color-border)] dark:border-[var(--color-border)] bg-[var(--color-surface-2)] dark:bg-[var(--color-surface-2)] text-caption font-medium text-[var(--color-text)] dark:text-[var(--color-text)] hover:border-[var(--color-main)]">
              {x}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

function HourForm({ init, placeholder, onDone, onCancel }: { init: string; placeholder: string; onDone: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(init);
  return (
    <div className="mt-0.5 space-y-1.5">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split("\n").length + 1))} aria-label={placeholder} placeholder={`${placeholder}, one line each`} autoFocus
        className={`${inputCls} w-full resize-y pointer-coarse:min-h-11 pointer-coarse:leading-snug`} />
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onDone(text)} className={saveBtn}>Save</button>
        <button type="button" onClick={onCancel} className="text-caption text-[var(--color-text-muted)] hover:underline">Cancel</button>
      </div>
    </div>
  );
}
