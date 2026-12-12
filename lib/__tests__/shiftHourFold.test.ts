// The shift log on a phone: empty hours fold away behind one line, but
// never the hour the crew is writing in now. A past or locked shift folds
// every empty hour.

import { describe, it, expect } from "vitest";
import { emptyHours, hourBeingWritten, hourSlots, hourlyRows, type HourlyNotes, type HourlyRow } from "@/lib/shiftHourly";
import type { TimeLogRow } from "@/lib/timeLog";

const tz = "America/Los_Angeles";
const at = (hhmm: string) => Date.parse(`2026-10-26T${hhmm}:00-07:00`);
const key = (hhmm: string) => String(at(hhmm));
const shift = { start: at("06:00"), end: at("18:00") };
const slots = hourSlots(shift, 30);
// The longest a crew can be held over: the shift's own length again.
const cap = shift.end + (shift.end - shift.start);
const entry = (hhmm: string): TimeLogRow => ({
  at: at(hhmm), id: "s1", shift: "Mon, Oct 26 · Day", task: "E-101 - Exchanger", wo: "1001", step: "Set blinds", crew: "Alex", what: "Started", pct: "0%", comment: "", enteredBy: "", enteredAt: null,
});
const log = (upTo: number, entries: TimeLogRow[] = [], notes?: HourlyNotes, s = slots) => hourlyRows(notes, s, upTo, entries, tz);
const keysOf = (rows: HourlyRow[], flags: boolean[]) => rows.filter((_, i) => flags[i]).map((r) => r.slot.key);
const held = (to: number, open: boolean) => hourSlots(shift, 30, [], { to, open, label: "Overtime: Alex held over.", endLabel: "Alex sent home." });

describe("the hour being written", () => {
  it("is the newest work hour while the shift can be changed and the clock is inside it", () => {
    expect(hourBeingWritten(log(at("10:10")), { edit: true, upTo: at("10:10"), slots, cap })).toBe(key("10:00"));
  });

  it("a past shift, a locked one, and one still in its meeting or first hour have none", () => {
    expect(hourBeingWritten(log(shift.end), { edit: true, upTo: shift.end, slots, cap })).toBeNull();
    expect(hourBeingWritten(log(at("10:10")), { edit: false, upTo: at("10:10"), slots, cap })).toBeNull();
    expect(hourBeingWritten(log(at("05:40")), { edit: true, upTo: at("05:40"), slots, cap })).toBeNull();
    expect(hourBeingWritten(log(at("06:30")), { edit: true, upTo: at("06:30"), slots, cap })).toBeNull();
  });

  it("a crew held over and still on: the newest overtime hour, until it is sent home or the cap", () => {
    const on = held(at("19:20"), true);
    expect(hourBeingWritten(log(at("19:20"), [], undefined, on), { edit: true, upTo: at("19:20"), slots: on, cap })).toBe(key("19:00"));
    const home = held(at("19:20"), false);
    expect(hourBeingWritten(log(at("19:20"), [], undefined, home), { edit: true, upTo: at("19:20"), slots: home, cap })).toBeNull();
    const stale = held(cap, true);
    expect(hourBeingWritten(log(cap, [], undefined, stale), { edit: true, upTo: cap, slots: stale, cap })).toBeNull();
  });

  it("an hour a break splits: the hour the clock is in, never the hour before it", () => {
    // Lunch at the top of the hour, nothing logged since: the break's row stands for the hour.
    const lunch = hourSlots(shift, 30, [{ at: at("11:00"), minutes: 30, label: "Lunch" }]);
    expect(hourBeingWritten(log(at("11:45"), [], undefined, lunch), { edit: true, upTo: at("11:45"), slots: lunch, cap })).toBe(key("11:30"));
    expect(hourBeingWritten(log(at("11:10"), [], undefined, lunch), { edit: true, upTo: at("11:10"), slots: lunch, cap })).toBe(key("11:00"));
    // A break later in the hour: until it begins, the hour has a row of its own to write in.
    const short = hourSlots(shift, 30, [{ at: at("09:15"), minutes: 15, label: "Break" }]);
    const early = log(at("09:05"), [], undefined, short);
    expect(early[early.length - 1].slot).toMatchObject({ key: key("09:00"), part: "before", kind: "work" });
    expect(hourBeingWritten(early, { edit: true, upTo: at("09:05"), slots: short, cap })).toBe(key("09:00"));
    // Once the break begins, its row stands for the empty hour (no row of its own).
    const during = log(at("09:20"), [], undefined, short);
    expect(during[during.length - 1].slot.kind).toBe("break");
    expect(during.some((r) => r.slot.key === key("09:00"))).toBe(false);
    expect(hourBeingWritten(during, { edit: true, upTo: at("09:20"), slots: short, cap })).toBe(key("09:00"));
    // After it, with nothing logged: still the break's row, now for the part after it.
    expect(hourBeingWritten(log(at("09:40"), [], undefined, short), { edit: true, upTo: at("09:40"), slots: short, cap })).toBe(key("09:30"));
    // Something logged before the break: the part before has its row; the hour being written is the part after.
    const worked = log(at("09:40"), [entry("09:05")], undefined, short);
    expect(worked.filter((r) => r.slot.part).map((r) => r.slot.key)).toEqual([key("09:00")]);
    expect(hourBeingWritten(worked, { edit: true, upTo: at("09:40"), slots: short, cap })).toBe(key("09:30"));
    // A finished shift reads as before: the empty parts are not rows.
    expect(log(shift.end, [], undefined, short).some((r) => r.slot.part)).toBe(false);
  });
});

describe("the empty hours a phone folds away", () => {
  it("a fresh shift: every empty work hour but the one being written", () => {
    const rows = log(at("10:10"));
    const keep = hourBeingWritten(rows, { edit: true, upTo: at("10:10"), slots, cap });
    expect(keysOf(rows, emptyHours(rows, { keep }))).toEqual([key("07:00"), key("08:00"), key("09:00")]);
    // The meeting and the first hour (permitting) never fold.
    expect(emptyHours(rows).slice(0, 2)).toEqual([false, false]);
  });

  it("a half-written shift: hours with an entry or a typed line stay", () => {
    const typed: HourlyNotes = { v: 2, lines: [{ id: "t", at: at("09:00"), text: "Staging spools for P-101.", hand: true, own: true, hide: [], src: "" }] };
    const rows = log(at("10:10"), [entry("08:20")], typed);
    expect(keysOf(rows, emptyHours(rows, { keep: key("10:00") }))).toEqual([key("07:00")]);
  });

  it("the hour being typed into stays open", () => {
    const rows = log(at("10:10"));
    expect(keysOf(rows, emptyHours(rows, { editing: key("08:00"), keep: key("10:00") }))).toEqual([key("07:00"), key("09:00")]);
  });

  it("a past shift folds every empty hour, the last one too", () => {
    const rows = log(shift.end);
    const keep = hourBeingWritten(rows, { edit: true, upTo: shift.end, slots, cap });
    expect(keep).toBeNull();
    expect(emptyHours(rows, { keep }).filter(Boolean)).toHaveLength(11);
  });
});
