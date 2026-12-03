"use client";

// The Inbox's one focal thing: everything waiting as one small ring (late,
// your turn, news), what needs you in the middle (the badge's number), the
// key beside it (each count said once, here), then the one to open first
// with the screen's one accent button. When nothing needs you it says so,
// and nothing else. The ring fills as it appears and moves when a row
// leaves the list.

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { SegmentRing } from "@/components/ui/Rings";
import { CountUp } from "@/components/ui/CountUp";
import { CopyId } from "@/components/ui/CopyId";
import { Skeleton } from "@/components/ui/Skeleton";
import { heroPrimary } from "@/components/ui/PageHero";
import { onTransitionClick } from "@/lib/viewTransition";
import { plainDate } from "@/lib/asks";
import type { NeedsRow } from "./needsYou";
import { FEED_GROUPS, type FeedFilter, type FeedGroup } from "./InboxFeed";
import { listCard } from "./ListBits";

/** "Review and sign off, due Dec 4" in plain words. */
function todoLine(r: NeedsRow): string {
  const todo = r.todo || "";
  const due = r.due ? (r.overdue ? `overdue since ${plainDate(r.due)}` : `due ${plainDate(r.due)}`) : "";
  return [todo, due].filter(Boolean).join(", ");
}

export default function InboxFocus({ counts, total, first, later, loading, onOpen, onPick }: {
  counts: Record<FeedGroup, number>;
  total: number;
  first: NeedsRow | null;
  /** How many are put off until the morning (said when nothing else is left). */
  later: number;
  loading: boolean;
  onOpen: (r: NeedsRow) => void;
  /** A key row picked: the list below shows that group. */
  onPick: (f: FeedFilter) => void;
}) {
  const router = useRouter();
  const waiting = loading && total === 0;
  const clear = !waiting && total === 0;
  const parts = FEED_GROUPS.map((g) => ({ value: counts[g.key], color: g.color, label: g.label }));
  // The middle counts what needs you (late or your turn), the same number
  // as the badge on the Inbox tab and the bell; updates are news.
  const need = counts.overdue + counts.turn;
  const news = `${counts.updates} ${counts.updates === 1 ? "update" : "updates"}`;
  const label = clear ? "Nothing needs you"
    : need === 0 ? `Nothing needs you, ${news}`
    : `${need} need${need === 1 ? "s" : ""} you: ${counts.overdue} overdue, ${counts.turn} your turn, plus ${news}`;

  return (
    <section aria-labelledby="inbox-focus-h" aria-busy={waiting || undefined}
      className={`${listCard} ui-spot p-4 sm:p-5`}>
      <h2 id="inbox-focus-h" className="sr-only">What needs you</h2>
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
        <div className="flex items-center gap-4 shrink-0">
          <SegmentRing size={88} stroke={10} parts={parts} label={waiting ? "Checking what needs you" : label}>
            {waiting ? <Skeleton className="w-8 h-6 rounded-md" />
              : clear ? <Check aria-hidden className="w-7 h-7 text-[var(--state-released)]" />
              : (
                <span className="grid justify-items-center gap-0.5">
                  <span className="font-display text-title font-bold tabular-nums text-[var(--color-text)]"><CountUp value={need || counts.updates} /></span>
                  <span className="text-caption text-[var(--color-text-muted)]">{need === 0 ? (counts.updates === 1 ? "update" : "updates") : need === 1 ? "needs you" : "need you"}</span>
                </span>
              )}
          </SegmentRing>
          {clear ? (
            <div className="min-w-0">
              <p className="font-display text-section font-semibold text-[var(--color-text)]">All clear</p>
              <p className="mt-0.5 text-body text-[var(--color-text-muted)]">
                {later > 0 ? `Nothing needs you now. ${later === 1 ? "One item comes" : `${later} items come`} back in the morning.` : "Nothing needs you right now."}
              </p>
            </div>
          ) : (
            // The ring's key: each count once. A row picks that group below.
            <ul className="grid gap-0.5 min-w-0" aria-label="What needs you, by kind">
              {FEED_GROUPS.map((g) => (
                <li key={g.key}>
                  <button type="button" onClick={() => onPick(g.key)} disabled={waiting || counts[g.key] === 0}
                    className="ui-press group/key flex items-center gap-2 h-8 pointer-coarse:h-11 -mx-2 px-2 rounded-lg text-body text-[var(--color-text-muted)] enabled:hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] disabled:opacity-60">
                    <span aria-hidden className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: g.color }} />
                    <span className="font-semibold tabular-nums text-[var(--color-text)] min-w-[1.25rem]">{waiting ? "–" : <CountUp value={counts[g.key]} />}</span>
                    <span className="whitespace-nowrap group-enabled/key:group-hover/key:text-[var(--color-text)]">{g.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {first && (
          <div className="min-w-0 flex-1 max-sm:pt-4 max-sm:border-t sm:pl-6 sm:border-l border-[var(--color-border)] flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
            <div className="min-w-0 flex-1">
              <p className="text-body text-[var(--color-text-muted)]">First up</p>
              <p className="mt-0.5 text-reading leading-snug font-semibold text-[var(--color-text)] line-clamp-2 [overflow-wrap:anywhere]">
                {first.ref && <CopyId value={first.ref} label="number" className="relative z-[1] mr-1.5 align-baseline" />}
                {first.name}
              </p>
              {todoLine(first) && (
                <p className={`mt-0.5 text-body line-clamp-2 ${first.overdue ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text-muted)]"}`}>{todoLine(first)}</p>
              )}
            </div>
            <Link href={first.link} onClick={(e) => { onOpen(first); onTransitionClick(e, () => router.push(first.link)); }}
              className={`${heroPrimary} relative z-[1] max-sm:w-full shrink-0`}>
              {total === 1 ? "Open it" : "Open the first one"}
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
