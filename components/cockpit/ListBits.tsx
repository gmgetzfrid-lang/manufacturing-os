"use client";

// The Inbox's list pieces, shared by every list on it (what needs you, your
// queue, what you have checked out) so they read as one: a group is its
// colored dot, its name and its count; its rows sit on one white card, each
// an icon tile (what kind of thing, in the group's color), a title, one
// line of detail and a time. Color only where it means something: the dot
// and the tile say which group (late, your turn, news).

import React from "react";

export type ListTone = "overdue" | "held" | "main" | "good" | "muted";

/** The tone's colors: a dot, a tile's fill and its icon. */
const TONE: Record<ListTone, { dot: string; tile: string; ink: string }> = {
  overdue: { dot: "var(--state-overdue)", tile: "color-mix(in srgb, var(--state-overdue) 13%, var(--color-surface))", ink: "var(--state-overdue-text)" },
  held: { dot: "var(--state-held)", tile: "color-mix(in srgb, var(--state-held) 15%, var(--color-surface))", ink: "var(--state-held-text)" },
  // Blue for news, as Today's ring draws it (components/home/needs.ts).
  main: { dot: "var(--state-locked)", tile: "color-mix(in srgb, var(--state-locked) 12%, var(--color-surface))", ink: "var(--color-accent-text)" },
  good: { dot: "var(--state-released)", tile: "color-mix(in srgb, var(--state-released) 13%, var(--color-surface))", ink: "var(--state-released-text)" },
  muted: { dot: "var(--color-text-faint)", tile: "var(--color-surface-2)", ink: "var(--color-text-muted)" },
};

export function toneDot(tone: ListTone): string { return TONE[tone].dot; }

/** A group's heading: dot, name, count; tools on the right. */
export function GroupHead({ tone, title, count, id, children }: {
  tone: ListTone; title: React.ReactNode; count?: number; id?: string; children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-x-2 gap-y-1 flex-wrap mb-2.5 min-h-8">
      <h2 id={id} className="flex items-center gap-2 min-w-0 font-display text-section leading-tight font-semibold text-[var(--color-text)]">
        <span aria-hidden className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: TONE[tone].dot }} />
        <span className="min-w-0 truncate">{title}</span>
        {count !== undefined && count > 0 && (
          <span className="shrink-0 inline-grid place-items-center h-6 min-w-6 px-2 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] font-sans text-body font-semibold tabular-nums text-[var(--color-text-muted)]">
            {count > 99 ? "99+" : count.toLocaleString()}
          </span>
        )}
      </h2>
      {children && <div className="ml-auto flex items-center gap-1">{children}</div>}
    </div>
  );
}

/** What kind of thing a row is, in its group's color. A dot on its corner
 *  marks something new since you last looked. */
export function Tile({ tone, icon: Icon, fresh = false, size = "md" }: {
  tone: ListTone; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; fresh?: boolean; size?: "md" | "sm";
}) {
  const t = TONE[tone];
  return (
    <span aria-hidden className={`relative shrink-0 grid place-items-center ${size === "sm" ? "w-8 h-8 rounded-lg" : "w-10 h-10 rounded-xl"}`}
      style={{ background: t.tile, color: t.ink }}>
      <Icon aria-hidden className={size === "sm" ? "w-4 h-4" : "w-[18px] h-[18px]"} />
      {fresh && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--state-locked)] shadow-[0_0_0_2px_var(--color-surface)]" />}
    </span>
  );
}

/** The white card a group's rows sit on. */
export const listCard = "rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] overflow-hidden";

/** One row's body: tile, title (up to two lines), one line of detail with
 *  the time at its end, and the row's button. The title gets the row's
 *  whole width: on a phone the button goes under the text (never a title
 *  one word a line beside it); from a tablet up it sits on the right. */
export function RowBody({ tile, title, detail, when, whenTone, action, className = "" }: {
  tile: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  when?: React.ReactNode;
  whenTone?: "bad" | "warn" | null;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-start gap-3 px-4 py-3 ${className}`}>
      {tile}
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-reading leading-snug text-[var(--color-text)] line-clamp-2 [overflow-wrap:anywhere]">{title}</div>
          {(detail || when) && (
            <div className="mt-0.5 flex items-baseline gap-3 min-w-0 text-body">
              <span className="min-w-0 flex-1 truncate text-[var(--color-text-muted)]">{detail}</span>
              {when && (
                <span className={`shrink-0 whitespace-nowrap tabular-nums ${whenTone === "bad" ? "font-semibold text-[var(--state-overdue-text)]" : whenTone === "warn" ? "font-medium text-[var(--state-held-text)]" : "text-[var(--color-text-muted)]"}`}>{when}</span>
              )}
            </div>
          )}
        </div>
        {action && <div className="max-sm:mt-2 shrink-0 relative z-[1]">{action}</div>}
      </div>
    </div>
  );
}

/** "9:40 AM" today, "Yesterday", "Tue" this week, else "Nov 20". */
export function shortWhen(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  if (now - d.getTime() < 6 * 86_400_000 && d.getTime() < now) return d.toLocaleDateString("en-US", { weekday: "short" });
  const sameYear = d.getFullYear() === today.getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
