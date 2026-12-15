"use client";

// Jump back in: the documents you starred, then the ones you opened last,
// each as a card with its real first page (DocCover; a file that isn't a
// PDF or a photo shows its type, never a made-up drawing). Swiped sideways
// on a phone, two across on a tablet, three on a wide screen.

import React from "react";
import Link from "next/link";
import { ChevronRight, Star } from "lucide-react";
import DocCover from "@/components/documents/home/DocCover";
import { agoWords } from "@/components/cockpit/ui";
import type { JumpDoc } from "./homeData";

/** "Opened 2 h ago", "Opened yesterday", "Opened Nov 28". */
function openedWords(at: string | null): string {
  const w = agoWords(at);
  if (!w) return "Opened";
  return `Opened ${/^(Yesterday|Just now)$/.test(w) ? w.toLowerCase() : w}`;
}

export default function JumpBackIn({ docs }: { docs: JumpDoc[] }) {
  if (!docs.length) return null;
  return (
    <section aria-labelledby="today-jump-h" className="min-w-0">
      <div className="flex items-baseline gap-3 mb-3">
        <h2 id="today-jump-h" className="font-display text-section font-semibold">Jump back in</h2>
        <Link href="/documents" className="ml-auto inline-flex items-center gap-0.5 min-h-11 md:min-h-0 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
          Documents<ChevronRight aria-hidden className="w-4 h-4" />
        </Link>
      </div>
      <ul className="ui-deck [--deck-cols:2] @min-[60rem]/today:[--deck-cols:3] max-sm:[grid-auto-columns:min(62%,230px)] sm:[&>*:nth-child(n+3)]:hidden @min-[60rem]/today:[&>*:nth-child(3)]:!grid" aria-label="Jump back in">
        {docs.map((d) => (
          <li key={d.id} className="grid min-w-0">
            <Link href={d.href}
              className="ui-lift ui-press group grid content-start gap-2 min-w-0 rounded-panel border border-[var(--color-border)] bg-[var(--color-surface)] p-2 pb-3 shadow-[var(--shadow-card)]">
              <span className="relative block aspect-[4/3] overflow-hidden rounded-lg border border-[var(--color-border)] bg-white">
                <DocCover filePath={d.filePath} fileType={d.fileType} />
                {d.starred && (
                  <span className="absolute top-1.5 right-1.5 grid place-items-center w-7 h-7 rounded-full bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
                    <Star aria-hidden className="w-4 h-4 fill-[var(--state-held)] text-[var(--state-held)]" />
                  </span>
                )}
              </span>
              <span className="min-w-0 px-1">
                <span className="flex items-baseline gap-2 min-w-0">
                  <span className="ui-id min-w-0 truncate text-reading font-semibold">{d.number || d.title}</span>
                  {d.rev && <span className="shrink-0 text-body text-[var(--color-text-muted)]">Rev {d.rev}</span>}
                </span>
                {d.number && d.title && <span className="block text-body text-[var(--color-text-muted)] truncate">{d.title}</span>}
                <span className="block mt-0.5 text-caption text-[var(--color-text-muted)]">
                  {d.starred ? "Starred" : openedWords(d.at)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
