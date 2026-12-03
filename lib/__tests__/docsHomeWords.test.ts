// lib/__tests__/docsHomeWords.test.ts
import { describe, it, expect } from "vitest";
import { whenWords, openedWords, checkoutClock, fileKind } from "@/components/documents/home/docsHomeWords";

// Local times, so the words don't depend on the machine's time zone.
const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m); // December 2026
const now = at(3, 14, 0); // Thursday, Dec 3, 2:00 PM

describe("whenWords", () => {
  it("says just now under a minute", () => {
    expect(whenWords(new Date(now.getTime() - 30_000).toISOString(), now)).toBe("just now");
  });
  it("says the time today, AM/PM", () => {
    expect(whenWords(at(3, 9, 40).toISOString(), now)).toBe("9:40 AM");
  });
  it("says yesterday, then the weekday, then the date", () => {
    expect(whenWords(at(2, 18).toISOString(), now)).toBe("yesterday");
    expect(whenWords(at(1, 8).toISOString(), now)).toBe("Tue");
    expect(whenWords(new Date(2026, 10, 12).toISOString(), now)).toBe("Nov 12");
  });
  it("adds the year only when it isn't this one", () => {
    expect(whenWords(new Date(2025, 10, 12).toISOString(), now)).toBe("Nov 12, 2025");
  });
  it("is empty for nothing or a bad date", () => {
    expect(whenWords(null, now)).toBe("");
    expect(whenWords("not a date", now)).toBe("");
    expect(openedWords(null, "Opened", now)).toBe("");
  });
  it("puts the verb first", () => {
    expect(openedWords(at(3, 9, 40).toISOString(), "Opened", now)).toBe("Opened 9:40 AM");
  });
});

describe("checkoutClock", () => {
  it("counts days left until it's due back", () => {
    const k = checkoutClock({ startedAt: at(1, 14).toISOString(), expectedReleaseAt: at(8, 17).toISOString() }, now);
    expect(k.tone).toBe("ok");
    expect(k.center).toBe("5d");
    expect(k.words).toBe("Due back Tue, 5:00 PM");
    expect(k.label).toBe("5 days left");
    expect(k.left).toBeGreaterThan(0);
    expect(k.left).toBeLessThan(k.total);
  });
  it("gives the date a week or more out", () => {
    const k = checkoutClock({ startedAt: at(1).toISOString(), expectedReleaseAt: at(14, 17).toISOString() }, now);
    expect(k.words).toBe("Due back Dec 14, 5:00 PM");
  });
  it("goes amber under a day, in hours", () => {
    const k = checkoutClock({ startedAt: at(1).toISOString(), expectedReleaseAt: at(3, 17).toISOString() }, now);
    expect(k.tone).toBe("soon");
    expect(k.center).toBe("3h");
    expect(k.words).toBe("Due back today, 5:00 PM");
  });
  it("is late once the time has passed, the ring full", () => {
    const k = checkoutClock({ startedAt: at(1).toISOString(), expectedReleaseAt: at(2, 17).toISOString() }, now);
    expect(k.tone).toBe("late");
    expect(k.center).toBe("Late");
    expect(k.left).toBe(k.total);
    expect(k.words).toBe("Was due back Dec 2");
  });
  it("uses the auto release time when no date was given", () => {
    const k = checkoutClock({ startedAt: at(3, 10).toISOString(), autoExpiresAt: at(4, 10).toISOString() }, now);
    expect(k.tone).toBe("soon");
    expect(k.words).toBe("Releases on its own tomorrow, 10:00 AM");
  });
  it("says how long it has been held when nothing is due", () => {
    const k = checkoutClock({ startedAt: at(1, 9).toISOString() }, now);
    expect(k.tone).toBe("none");
    expect(k.center).toBe("2d");
    expect(k.words).toBe("Checked out Tue, no due date");
  });
});

describe("fileKind", () => {
  it("reads the type from the name or the MIME type", () => {
    expect(fileKind("orgs/a/D-1188.pdf")).toEqual({ kind: "pdf", ext: "PDF" });
    expect(fileKind("orgs/a/file", "application/pdf")).toEqual({ kind: "pdf", ext: "PDF" });
    expect(fileKind("photo.JPG?token=1")).toEqual({ kind: "image", ext: "JPG" });
    expect(fileKind("scan.tif", "image/tiff")).toEqual({ kind: "other", ext: "TIF" });
    expect(fileKind("layout.dwg")).toEqual({ kind: "other", ext: "DWG" });
    expect(fileKind(null)).toEqual({ kind: "other", ext: "" });
  });
});
