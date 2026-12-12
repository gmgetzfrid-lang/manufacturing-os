import { describe, it, expect } from "vitest";
import { shiftWindow, shiftAt, nextShift, previousShift, shiftWindowsBetween, timeInShift, type ShiftTimes } from "@/lib/shiftReport";
import { dayKey, dayKeyToMs, addDays, wallClockToMs } from "@/lib/scheduleTz";

// The windows are kept after the first ask (lib/shiftReport shiftWindow).
// These work each one out fresh, the long way, and compare: every zone,
// clock change and shift time must come out the same, asked once or twice.

const hm = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s)!; return { h: Number(m[1]), m: Number(m[2]) }; };
const at = (day: string, t: { h: number; m: number }, tz: string) => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)!;
  return wallClockToMs({ year: +d[1], month: +d[2], day: +d[3], hour: t.h, minute: t.m, second: 0 }, tz);
};
const step = (day: string, n: number, tz: string) => dayKey(addDays(dayKeyToMs(day, tz), n, tz), tz);
function fresh(day: string, kind: "day" | "night", tz: string, times: ShiftTimes) {
  const ds = hm(times.dayStart), ns = hm(times.nightStart);
  if (kind === "day") return { kind, dayKey: day, start: at(day, ds, tz), end: at(day, ns, tz) };
  return { kind, dayKey: day, start: at(day, ns, tz), end: at(step(day, 1, tz), ds, tz) };
}

const ZONES = ["America/Los_Angeles", "America/Chicago", "America/New_York", "Europe/London", "Asia/Kolkata", "Australia/Sydney", "UTC"];
const TIMES: ShiftTimes[] = [
  { dayStart: "05:30", nightStart: "17:30" },
  { dayStart: "06:00", nightStart: "18:00" },
  { dayStart: "07:00", nightStart: "19:00" },
];
// Days around both clock changes of 2026 and a year end.
const DAYS = ["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-28", "2026-03-29", "2026-03-30", "2026-04-04", "2026-04-05",
  "2026-06-15", "2026-10-03", "2026-10-04", "2026-10-24", "2026-10-25", "2026-10-31", "2026-11-01", "2026-11-02", "2026-12-31", "2027-01-01"];

describe("shift windows kept after the first ask", () => {
  it("are the same as worked out fresh, on every zone, clock change and shift time", () => {
    for (let pass = 0; pass < 2; pass++) {
      for (const tz of ZONES) for (const times of TIMES) for (const day of DAYS) for (const kind of ["day", "night"] as const) {
        expect(shiftWindow(day, kind, tz, times)).toEqual(fresh(day, kind, tz, times));
      }
    }
  });

  it("hand back a new object each time, so a caller that changes one changes only its own", () => {
    const tz = "America/Los_Angeles", times = TIMES[0];
    const a = shiftWindow("2026-10-24", "night", tz, times);
    const want = { ...a };
    a.start = 0; a.end = 1;
    expect(shiftWindow("2026-10-24", "night", tz, times)).toEqual(want);
  });

  it("keep one set of times apart from another on the same day", () => {
    const tz = "America/Chicago";
    const a = shiftWindow("2026-06-15", "day", tz, TIMES[0]);
    const b = shiftWindow("2026-06-15", "day", tz, TIMES[2]);
    expect(b.start - a.start).toBe(90 * 60_000);
    expect(shiftWindow("2026-06-15", "day", tz, TIMES[0])).toEqual(a);
  });

  it("step to the next and the last shift the same as the long way", () => {
    for (const tz of ZONES) for (const times of TIMES) for (const day of DAYS) {
      const d = fresh(day, "day", tz, times), n = fresh(day, "night", tz, times);
      expect(nextShift(d, tz, times)).toEqual(n);
      expect(nextShift(n, tz, times)).toEqual(fresh(step(day, 1, tz), "day", tz, times));
      expect(previousShift(n, tz, times)).toEqual(d);
      expect(previousShift(d, tz, times)).toEqual(fresh(step(day, -1, tz), "night", tz, times));
    }
  });

  it("find the shift an instant is on, and every shift across a span, the same as the long way", () => {
    for (const tz of ZONES) for (const times of TIMES) for (const day of DAYS) {
      const d = fresh(day, "day", tz, times), n = fresh(day, "night", tz, times);
      expect(shiftAt(d.start, tz, times)).toEqual(d);
      expect(shiftAt(d.end - 1, tz, times)).toEqual(d);
      expect(shiftAt(n.start, tz, times)).toEqual(n);
      expect(shiftAt(n.end - 1, tz, times)).toEqual(n);
      expect(shiftAt(d.start - 1, tz, times)).toEqual(fresh(step(day, -1, tz), "night", tz, times));
      const across = shiftWindowsBetween(d.start, n.end + 1, tz, times);
      expect(across).toEqual([d, n, fresh(step(day, 1, tz), "day", tz, times)]);
    }
  });

  it("put a night shift's small hours on the next day", () => {
    const tz = "America/Los_Angeles", times = TIMES[0];
    for (const day of DAYS) {
      const n = shiftWindow(day, "night", tz, times);
      expect(timeInShift(n, "02:00", tz)).toBe(at(step(day, 1, tz), { h: 2, m: 0 }, tz) >= n.start && at(step(day, 1, tz), { h: 2, m: 0 }, tz) <= n.end ? at(step(day, 1, tz), { h: 2, m: 0 }, tz) : null);
      expect(timeInShift(n, "22:00", tz)).toBe(at(day, { h: 22, m: 0 }, tz));
    }
  });
});
