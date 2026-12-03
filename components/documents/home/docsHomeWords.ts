// docsHomeWords - the plain words the Documents home says about time:
// when you last opened a document, and how long a checkout has left before
// it is due back. Pure (no imports) so they are tested on their own.
//
// Times read like a phone: "9:40 AM" today, "yesterday", "Tue" this week,
// then the date ("Nov 12"; the year only when it isn't this one).

const DAY = 86_400_000;
const HOUR = 3_600_000;

const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
const dateOf = (d: Date, now: Date) => d.toLocaleDateString("en-US", d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });

/** When, in a few words: "just now", "9:40 AM", "yesterday", "Tue",
 *  "Nov 12". Empty for a date that can't be read. */
export function whenWords(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  const t = d.getTime();
  if (Number.isNaN(t)) return "";
  if (Math.abs(now.getTime() - t) < 60_000) return "just now";
  const days = Math.round((startOfDay(now) - startOfDay(d)) / DAY);
  if (days === 0) return clock(d);
  if (days === 1) return "yesterday";
  if (days > 1 && days < 7) return d.toLocaleDateString("en-US", { weekday: "short" });
  return dateOf(d, now);
}

/** "Opened 9:40 AM", "Opened yesterday", "Changed Nov 12". */
export function openedWords(iso: string | null | undefined, verb: "Opened" | "Changed", now: Date = new Date()): string {
  const w = whenWords(iso, now);
  return w ? `${verb} ${w}` : "";
}

/** A day in the near future: "today", "tomorrow", "Fri", else "Dec 14". */
function dayAhead(d: Date, now: Date): string {
  const days = Math.round((startOfDay(d) - startOfDay(now)) / DAY);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return d.toLocaleDateString("en-US", { weekday: "short" });
  return dateOf(d, now);
}

export interface CheckoutClock {
  /** Time left and the whole window, for the ring (0 of 0 when there is no due date). */
  left: number;
  total: number;
  /** "ok" plenty of time, "soon" under a day, "late" past it, "none" no due date. */
  tone: "ok" | "soon" | "late" | "none";
  /** The ring's middle: "5d", "3h", "20m", "Late", or days held when nothing is due. */
  center: string;
  /** The line under the name: "Due back Fri, 5:00 PM", "Was due back Nov 10". */
  words: string;
  /** For screen readers: what the ring says. */
  label: string;
}

/** How a checkout stands against its due-back time. The due time is the
 *  date the person said they'd bring it back; an ad hoc checkout with
 *  none releases on its own at its auto time. */
export function checkoutClock(
  c: { startedAt: string; expectedReleaseAt?: string | null; autoExpiresAt?: string | null },
  now: Date = new Date(),
): CheckoutClock {
  const n = now.getTime();
  const started = Date.parse(c.startedAt);
  const dueIso = c.expectedReleaseAt || c.autoExpiresAt || null;
  const due = dueIso ? Date.parse(dueIso) : NaN;
  const auto = !c.expectedReleaseAt && !!c.autoExpiresAt;
  if (!Number.isFinite(due)) {
    const held = Number.isFinite(started) ? Math.max(0, Math.floor((n - started) / DAY)) : 0;
    const since = Number.isFinite(started) ? whenWords(new Date(started).toISOString(), now) : "";
    return {
      left: 0, total: 0, tone: "none", center: `${held}d`,
      words: since ? `Checked out ${since}, no due date` : "No due date",
      label: held === 1 ? "Held 1 day, no due date" : `Held ${held} days, no due date`,
    };
  }
  const d = new Date(due);
  const at = `${dayAhead(d, now)}, ${clock(d)}`;
  if (due <= n) {
    const was = Math.round((startOfDay(now) - startOfDay(d)) / DAY) === 0 ? clock(d) : dateOf(d, now);
    return {
      left: 1, total: 1, tone: "late", center: "Late",
      words: auto ? `Released on its own ${was}` : `Was due back ${was}`,
      label: `Late: was due back ${was}`,
    };
  }
  const left = due - n;
  const total = Number.isFinite(started) && due > started ? due - started : left;
  const center = left >= DAY ? `${Math.floor(left / DAY)}d` : left >= HOUR ? `${Math.floor(left / HOUR)}h` : `${Math.max(1, Math.floor(left / 60_000))}m`;
  const unit = center.endsWith("d") ? "day" : center.endsWith("h") ? "hour" : "minute";
  const num = parseInt(center, 10);
  return {
    left, total, tone: left < DAY ? "soon" : "ok", center,
    words: auto ? `Releases on its own ${at}` : `Due back ${at}`,
    label: `${num} ${unit}${num === 1 ? "" : "s"} left`,
  };
}

/** A file's type from its stored name or MIME: what kind of picture it can
 *  give, and the short name to show when it can't ("DOCX", "DWG"). */
export function fileKind(path: string | null | undefined, mime?: string | null): { kind: "pdf" | "image" | "other"; ext: string } {
  const clean = String(path ?? "").split(/[?#]/)[0];
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(clean)?.[1] ?? "").toUpperCase();
  const m = String(mime ?? "").toLowerCase();
  if (ext === "PDF" || m === "application/pdf") return { kind: "pdf", ext: "PDF" };
  if (/^(PNG|JPE?G|GIF|WEBP|AVIF)$/.test(ext) || (m.startsWith("image/") && !m.includes("tif"))) return { kind: "image", ext: ext || "IMG" };
  return { kind: "other", ext };
}
