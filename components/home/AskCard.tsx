"use client";

// The way into Ask from Today: what it answers from, a box to start a
// question, and three questions the assistant itself offers. Each opens
// Ask with the question in the box, not sent, so it can be changed first.

import React from "react";
import Link from "next/link";
import { Search, Sparkles, ArrowRight } from "lucide-react";
import { EXAMPLES } from "@/components/chat/shared";

export default function AskCard() {
  const examples = EXAMPLES.library.slice(0, 3);
  return (
    <section aria-labelledby="today-ask-h" className="ui-spot h-full rounded-panel border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-5 shadow-[var(--shadow-card)]">
      <h2 id="today-ask-h" className="flex items-center gap-2 font-display text-section font-semibold">
        <Sparkles aria-hidden className="w-5 h-5 text-[var(--color-text-muted)]" />Ask about any drawing
      </h2>
      <p className="mt-1 text-reading text-[var(--color-text-muted)]">Answers come from your own drawings and standards, and show the page they came from.</p>
      {/* Looks like the box it opens; it's a link, so no field to fill here. */}
      <Link href="/assistant"
        className="ui-press relative z-[1] mt-3 flex items-center gap-2.5 h-11 px-3 rounded-lg border border-[var(--color-border-control,var(--color-border-strong))] bg-[var(--color-surface)] text-reading text-[var(--color-text-muted)] hover:border-[var(--color-text-faint)] transition-colors">
        <Search aria-hidden className="w-5 h-5 shrink-0" />
        <span className="min-w-0 truncate">Ask a question</span>
        <ArrowRight aria-hidden className="ml-auto w-5 h-5 shrink-0" />
      </Link>
      <p className="mt-4 text-body text-[var(--color-text-muted)]">Try one</p>
      <ul className="mt-1 grid">
        {examples.map((q) => (
          <li key={q}>
            <Link href={`/assistant?q=${encodeURIComponent(q)}`}
              className="relative z-[1] flex items-start gap-2 min-h-11 py-2.5 -mx-2 px-2 rounded-lg text-body text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] transition-colors">
              <span className="min-w-0">{q}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
