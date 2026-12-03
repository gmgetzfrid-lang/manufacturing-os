"use client";

// "Needs you next": the ones after First up as a row of cards, swiped
// sideways on a phone, three across on a desktop. A card says what it is,
// when, what to do and who sent it; the whole card opens it (one quiet
// action, in words). News carries Mark read: the card folds away and a
// toast offers Undo (the Inbox's own Mark read). Decisions and late items
// have none: they leave when they're done, as in the Inbox.

import React from "react";
import Link from "next/link";
import { CheckCheck, ChevronRight } from "lucide-react";
import UserAvatar from "@/components/ui/UserAvatar";
import type { NeedsRow } from "@/components/cockpit/needsYou";
import type { TodayNeeds } from "./useTodayNeeds";
import { GROUP_WORD, groupColor, groupOf, inboxHref, shortName, verbFor, whenWords } from "./needs";

const SHOW = 8;

/** Only news can be put away from here; a decision leaves when it's made. */
const canMarkRead = (r: NeedsRow) => !!r.notificationId && !r.yourTurn && !r.overdue;

export default function NeedsDeck({ needs }: { needs: TodayNeeds }) {
  const rows = needs.next.slice(0, SHOW);
  if (!rows.length) return null;

  return (
    <section aria-labelledby="today-next-h" className="min-w-0">
      <div className="flex items-baseline gap-3 mb-3">
        <h2 id="today-next-h" className="font-display text-section font-semibold">Needs you next</h2>
        <Link href={inboxHref()} className="ml-auto inline-flex items-center gap-0.5 min-h-11 md:min-h-0 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
          See all {needs.total}<ChevronRight aria-hidden className="w-4 h-4" />
        </Link>
      </div>
      <ul className="ui-deck ui-stagger [--deck-cols:3] sm:[&>*:nth-child(n+4)]:hidden" aria-label="Needs you next">
        {rows.map((r) => (
          <NeedCard key={r.key} r={r} who={needs.who(r)} leaving={needs.leaving.has(r.key)}
            onOpen={() => needs.opened(r)} onMarkRead={canMarkRead(r) ? () => needs.markRead(r) : undefined} />
        ))}
      </ul>
    </section>
  );
}

function NeedCard({ r, who, leaving, onOpen, onMarkRead }: {
  r: NeedsRow; who: ReturnType<TodayNeeds["who"]>; leaving: boolean; onOpen: () => void; onMarkRead?: () => void;
}) {
  const g = groupOf(r);
  const when = whenWords(r);
  const ink = g === "overdue" ? "var(--state-overdue-text)" : g === "turn" ? "var(--state-held-text)" : "var(--color-text-muted)";
  return (
    <li className={`ui-lift relative flex flex-col rounded-panel border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)] transition-[opacity,transform] duration-200 ${leaving ? "opacity-0 scale-95" : ""}`}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 flex items-center gap-x-2 gap-y-0.5 flex-wrap text-body pt-0.5">
          <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap" style={{ color: ink }}>
            <span aria-hidden className="w-2 h-2 shrink-0 rounded-full" style={{ background: groupColor(g, false) }} />{GROUP_WORD[g]}
          </span>
          {when && <span className="text-[var(--color-text-muted)] whitespace-nowrap">{when}</span>}
        </p>
        {onMarkRead && (
          <button type="button" onClick={onMarkRead} disabled={leaving}
            aria-label={`Mark read: ${r.ref ? `${r.ref} ` : ""}${r.name}`}
            className="ui-press relative z-[1] -mt-2.5 -mr-2 inline-flex items-center gap-1.5 h-11 md:h-9 md:-mt-1.5 px-2 shrink-0 rounded-lg text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
            <CheckCheck aria-hidden className="w-4 h-4" />Mark read
          </button>
        )}
      </div>
      <h3 className="mt-1.5 text-reading font-semibold leading-snug line-clamp-2 [overflow-wrap:anywhere]">
        {r.ref && <span className="ui-id mr-1.5">{r.ref}</span>}{r.name}
      </h3>
      <p className="mt-1 text-body text-[var(--color-text-muted)] line-clamp-2">{r.todo}</p>
      <div className="mt-auto pt-3 flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
        {who && (
          <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full text-body text-[var(--color-text-muted)]">
            <UserAvatar uid={who.uid} name={who.name} email={who.email} size={24} />
            <span className="truncate">{shortName(who)}</span>
          </span>
        )}
        {/* The card's one action; the whole card is its target. */}
        <Link href={r.link} onClick={onOpen}
          className="ml-auto inline-flex items-center gap-0.5 shrink-0 text-body font-medium text-[var(--color-accent-text)] after:absolute after:inset-0 after:rounded-panel after:content-[''] focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-[var(--color-focus,var(--color-accent))]">
          {verbFor(r)}<ChevronRight aria-hidden className="w-4 h-4" />
        </Link>
      </div>
    </li>
  );
}
