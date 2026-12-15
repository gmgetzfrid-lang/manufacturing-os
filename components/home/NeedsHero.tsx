"use client";

// Today's focal card: everything waiting as one ring (late, your turn,
// news), what needs you (late or your turn, the Inbox badge's number)
// counted up in the middle, a short legend whose rows open the Inbox on
// that part, then the one thing to do first with the screen's one accent
// button and a quiet Later. In light mode it's a light card with a soft
// wash of the workspace's color that fades into the page: never a dark
// slab dropped on a white page (he called that "sticker slappy"). In dark
// mode it takes the side menu's deep color, which sits close to the page.
// On a desktop the soft light under the mouse follows it. On Today's wide
// layout the card can stand taller than what's in it (level with Ask):
// what's in it then sits in the middle. A phone's card is as it always was.

import React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { SegmentRing } from "@/components/ui/Rings";
import { CountUp } from "@/components/ui/CountUp";
import UserAvatar from "@/components/ui/UserAvatar";
import { Skeleton } from "@/components/ui/Skeleton";
import { heroPrimary } from "@/components/ui/PageHero";
import { friendlyError } from "@/lib/friendlyError";
import { useTheme } from "@/components/providers/ThemeProvider";
import type { NeedsRow } from "@/components/cockpit/needsYou";
import type { TodayNeeds } from "./useTodayNeeds";
import { GROUP_LABEL, groupColor, groupOf, inboxHref, shortName, verbFor, whenWords, type NeedGroup } from "./needs";

const GROUPS: NeedGroup[] = ["overdue", "turn", "updates"];

/** Words in a group's color, readable on the card (4.5:1). */
function groupInk(g: NeedGroup, deep: boolean): string {
  if (g === "updates") return deep ? "var(--side-accent-text, #cedffd)" : "var(--color-accent-text)";
  if (deep) return g === "overdue" ? "var(--on-dark-bad)" : "var(--on-dark-warn)";
  return g === "overdue" ? "var(--state-overdue-text)" : "var(--state-held-text)";
}

const quietOnPanel = "ui-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-10 pointer-coarse:h-11 px-4 rounded-lg border border-[var(--color-border-strong)] text-reading font-medium text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_8%,transparent)] transition-colors";

export default function NeedsHero({ needs, holdFirst = false, roomy = false }: {
  needs: TodayNeeds;
  /** Today's wide layout stands the card as tall as Ask (nothing else to
   *  put under it): "All clear" then sits in the middle, the ring over its
   *  words, the way an empty screen is drawn, not in a corner of an empty
   *  card. A phone's card is the same either way. */
  roomy?: boolean;
  /** While it loads: First up was here last time, so its room is held (the
   *  card doesn't grow, and push the page down, when it lands). */
  holdFirst?: boolean;
}) {
  const { mode } = useTheme();
  // Deep only where the page is dark too, so the card never jumps from
  // white to dark.
  const deep = mode === "dark";
  const { counts, total, first, loading, loadError, who } = needs;
  const failed = !!loadError && total === 0;
  const waiting = loading && total === 0 && !failed;
  const allClear = !waiting && !failed && total === 0;
  const onlyNews = !first && !waiting && !failed && total > 0;
  const holding = waiting && holdFirst;
  const mid = roomy && allClear;
  const size = 112;

  const parts = GROUPS.map((g) => ({ value: counts[g], color: groupColor(g, deep), label: GROUP_LABEL[g] }));
  // The middle counts what needs you (late or your turn), the same number
  // as the Inbox badge; updates are news, so they're only in the ring.
  const need = counts.overdue + counts.turn;
  const news = `${counts.updates} ${counts.updates === 1 ? "update" : "updates"}`;
  const label = allClear ? "Nothing needs you"
    : need === 0 ? `Nothing needs you, ${news}`
    : `${need} need${need === 1 ? "s" : ""} you: ${counts.overdue} overdue, ${counts.turn} your turn, plus ${news}`;

  return (
    <section aria-labelledby="today-needs-h" aria-busy={waiting || undefined}
      className={`@container/hero @min-[60rem]/today:flex @min-[60rem]/today:flex-col ${deep ? "surface-side side-panel" : "hero-soft"} ui-spot relative rounded-panel border border-[var(--color-border)] p-4 sm:p-5 shadow-[var(--shadow-card)] after:[background:radial-gradient(360px_circle_at_var(--mx,50%)_var(--my,50%),color-mix(in_srgb,var(--color-text)_9%,transparent),transparent_60%)]`}>
      <h2 id="today-needs-h" className="sr-only">What needs you</h2>
      {/* Shows only when the card is wide enough to put First up beside
          the ring: Today reads it to know which way the card is laid out. */}
      <span aria-hidden data-ring-beside className="hidden @min-[40rem]/hero:block absolute w-0 h-0" />
      {/* Narrow: the ring over First up. Wide: side by side. On Today's
          two columns this fills the card: in the middle when the card is
          tall on purpose or the ring sits beside First up (the ring's
          middle is the card's middle before and after it loads), at the
          top when the ring is over First up, so the ring never moves. */}
      <div className={`grid gap-4 @min-[60rem]/today:grow ${roomy ? "content-center" : "content-start @min-[40rem]/hero:content-center"} ${first || onlyNews || holding ? "@min-[40rem]/hero:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @min-[40rem]/hero:items-center @min-[40rem]/hero:gap-6" : ""}`}>
      <div className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 sm:gap-6 ${mid ? "@min-[60rem]/today:grid-cols-1 @min-[60rem]/today:justify-items-center @min-[60rem]/today:text-center @min-[60rem]/today:gap-4" : ""}`}>
        {/* The ring and its total. Parts fill as it appears; a change
            (one marked read) rolls the number. */}
        <SegmentRing
          size={size}
          stroke={11}
          label={waiting ? "Checking what needs you" : failed ? "Couldn't check what needs you" : label}
          parts={allClear ? [{ value: 1, color: deep ? "var(--on-dark-good)" : "var(--state-released)", label: "All clear" }] : waiting || failed ? [] : parts}
          className="[&_circle]:transition-[stroke-dasharray,stroke-dashoffset] [&_circle]:duration-500"
        >
          {waiting ? (
            <Skeleton className="w-10 h-8" />
          ) : allClear ? (
            <span className="grid justify-items-center gap-1">
              <Check aria-hidden className="w-8 h-8" style={{ color: deep ? "var(--on-dark-good)" : "var(--state-released-text)" }} />
              <span className="text-body text-[var(--color-text-muted)]">All clear</span>
            </span>
          ) : (
            <span className="grid justify-items-center gap-1">
              <span className="font-display text-hero font-bold tabular-nums leading-none">{failed ? "–" : <CountUp value={need || counts.updates} />}</span>
              <span className="text-body text-[var(--color-text-muted)] leading-none">{need === 0 ? (counts.updates === 1 ? "update" : "updates") : need === 1 ? "needs you" : "need you"}</span>
            </span>
          )}
        </SegmentRing>

        {failed ? (
          <div className="min-w-0">
            <p className="text-reading font-medium">Couldn&apos;t check what needs you.</p>
            <p className="mt-1 text-body text-[var(--color-text-muted)]">{friendlyError(loadError)}</p>
          </div>
        ) : allClear ? (
          <div className="min-w-0 max-w-[28rem]">
            <p className="text-reading font-medium">Nothing needs you right now.</p>
            <p className="mt-1 text-body text-[var(--color-text-muted)]">New requests, reviews and alerts show up here first.</p>
          </div>
        ) : (
          // The legend: each part opens the Inbox on it.
          <ul className="grid gap-0.5 min-w-0 max-w-[18rem]">
            {GROUPS.map((g) => (
              <li key={g}>
                <Link href={inboxHref(g)}
                  className="ui-press flex items-center gap-2.5 min-h-10 pointer-coarse:min-h-11 -mx-2.5 px-2.5 rounded-lg hover:bg-[color-mix(in_srgb,var(--color-text)_8%,transparent)] transition-colors">
                  <span aria-hidden className="w-2.5 h-2.5 shrink-0 rounded-full" style={{ background: groupColor(g, deep) }} />
                  <span className="min-w-0 truncate text-reading">{GROUP_LABEL[g]}</span>
                  {waiting
                    ? <Skeleton className="ml-auto w-5 h-4" />
                    : <span className={`ml-auto font-display text-section font-semibold tabular-nums leading-none ${counts[g] === 0 ? "text-[var(--color-text-faint)]" : ""}`}><CountUp value={counts[g]} /></span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* First up: the one to do now, and its one button. */}
      {first ? (
        <FirstUp key={first.key} r={first} deep={deep} who={who(first)} leaving={needs.leaving.has(first.key)} onOpen={() => needs.opened(first)} onLater={() => needs.later(first)} />
      ) : onlyNews ? (
        <p className="text-reading text-[var(--color-text-muted)]">Nothing waits on your decision. The updates are below.</p>
      ) : holding ? (
        <div aria-hidden className="rounded-panel border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] p-4 grid content-start gap-2.5 min-h-[11rem]">
          <Skeleton className="w-20 h-4" />
          <Skeleton className="w-4/5 h-6" />
          <Skeleton className="w-3/5 h-4" />
          <Skeleton className="mt-3 w-full h-11 rounded-lg" />
        </div>
      ) : null}
      </div>
    </section>
  );
}

function FirstUp({ r, deep, who, leaving, onOpen, onLater }: {
  r: NeedsRow; deep: boolean; who: ReturnType<TodayNeeds["who"]>; leaving: boolean; onOpen: () => void; onLater: () => void;
}) {
  const g = groupOf(r);
  const when = whenWords(r);
  return (
    <div className={`ui-reveal rounded-panel border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] p-4 transition-[opacity,transform] duration-200 ${leaving ? "opacity-0 -translate-x-3" : ""}`}>
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-body">
        <span className="text-[var(--color-text-muted)]">First up</span>
        <span className="ml-auto inline-flex items-center gap-1.5 font-medium whitespace-nowrap" style={{ color: groupInk(g, deep) }}>
          <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: groupColor(g, deep) }} />
          {when || GROUP_LABEL[g]}
        </span>
      </div>
      <h3 className="mt-1.5 font-display text-section font-semibold leading-tight line-clamp-2 [overflow-wrap:anywhere]">
        {r.ref && <span className="ui-id mr-1.5">{r.ref}</span>}{r.name}
      </h3>
      <p className="mt-1 flex items-center gap-x-2 gap-y-1 flex-wrap text-body text-[var(--color-text-muted)]">
        <span className="min-w-0">{r.todo}</span>
        {who && (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span aria-hidden>·</span>
            <UserAvatar uid={who.uid} name={who.name} email={who.email} size={20} />
            <span className="truncate">From {shortName(who)}</span>
          </span>
        )}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href={r.link} onClick={onOpen} className={`${heroPrimary} flex-1 basis-32`}>{verbFor(r)}</Link>
        <button type="button" onClick={onLater} disabled={leaving} className={quietOnPanel}>Later</button>
      </div>
    </div>
  );
}
