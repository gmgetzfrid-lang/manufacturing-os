"use client";

// The page behind every printed QR (a drawing's verify stamp, a package's
// cover, a hold card, a ticket, a work pack): one look, so paper from the
// app always opens the same kind of page. The verdict's color fills the
// screen (green: work from it; red: stop; amber: not yet; ink: no verdict),
// one big answer readable at arm's length in a plant, the facts on a white
// card, when it was checked, and the product's signature at the bottom.
// Mobile first, no account.

import React from "react";
import { CheckCircle2, Loader2, RefreshCw, ShieldQuestion, XCircle } from "lucide-react";
import { PublicSignature } from "@/components/marketing/PublicChrome";

export type VerdictTone = "current" | "stop" | "held" | "neutral";

const BG: Record<VerdictTone, string> = {
  neutral: "bg-[var(--color-ink)]",
  current: "bg-[color-mix(in_srgb,var(--state-released)_78%,black)]",
  stop: "bg-[color-mix(in_srgb,var(--state-overdue)_78%,black)]",
  held: "bg-[color-mix(in_srgb,var(--state-held)_78%,black)]",
};

/** The screen: the verdict's color behind one centered column. */
export function VerdictPage({ tone, children }: { tone: VerdictTone; children: React.ReactNode }) {
  return (
    <div className={`min-h-dvh flex flex-col items-center justify-center p-6 transition-colors duration-500 ${BG[tone]}`}>
      <div className="w-full max-w-sm text-center">{children}</div>
      <PublicSignature />
    </div>
  );
}

/** While it's being checked: the page's own shape drawn faint (the mark,
 *  the answer's line, the facts card), so nothing jumps when the answer
 *  lands. `tall` for a page whose card runs past a phone's screen. */
export function VerdictLoading({ words, tall }: { words: string; tall?: boolean }) {
  return (
    <div role="status" className="text-[var(--color-ink-fg)]/90">
      <Loader2 aria-hidden className="w-24 h-24 max-[359px]:w-16 max-[359px]:h-16 mx-auto animate-spin mb-4 opacity-80" strokeWidth={1.5} />
      <div className="min-h-[41px] mb-3 flex items-center justify-center text-reading font-medium">{words}</div>
      <div aria-hidden className="mx-auto mb-6 h-6 w-2/3 rounded-full bg-[var(--color-ink-fg)]/10" />
      <div aria-hidden className={`rounded-xl bg-[var(--color-ink-fg)]/10 ${tall ? "h-[26rem]" : "h-52"}`} />
    </div>
  );
}

/** It couldn't be checked: what happened, what to do, try again. */
export function VerdictError({ title, error, hint, onRetry }: { title: string; error: React.ReactNode; hint?: React.ReactNode; onRetry: () => void }) {
  return (
    <div className="text-[var(--color-ink-fg)]/90">
      <ShieldQuestion className="w-16 h-16 mx-auto mb-4 opacity-80" />
      <h1 className="text-[34px] leading-[1.05] tracking-[-0.02em] font-bold mb-3">{title}</h1>
      <p className="text-reading opacity-90">{error}</p>
      {hint && <p className="text-body opacity-70 mt-4">{hint}</p>}
      <button type="button" onClick={onRetry} className="mt-6 inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-[var(--color-ink-fg)]/15 hover:bg-[var(--color-ink-fg)]/25 text-reading font-medium">
        <RefreshCw className="w-4 h-4" /> Try again
      </button>
    </div>
  );
}

/** The answer: its mark, the word, one sentence. */
export function VerdictHead({ mark, title, children }: { mark?: "check" | "x" | "question"; title: React.ReactNode; children?: React.ReactNode }) {
  const Icon = mark === "check" ? CheckCircle2 : mark === "x" ? XCircle : mark === "question" ? ShieldQuestion : null;
  return (
    <>
      {Icon && <Icon className="w-24 h-24 max-[359px]:w-16 max-[359px]:h-16 mx-auto text-[var(--color-ink-fg)] mb-4 animate-in zoom-in duration-300" strokeWidth={2.5} />}
      <h1 className="text-[40px] font-bold text-[var(--color-ink-fg)] leading-[1.03] tracking-[-0.03em] mb-3">{title}</h1>
      {children && <p className="text-[var(--color-ink-fg)]/90 text-reading font-medium mb-6">{children}</p>}
    </>
  );
}

/** A white card on the verdict's color: the facts, or something to do. */
export function VerdictCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-[var(--color-surface)] rounded-xl ui-float p-5 text-left space-y-3 ${className}`}>{children}</div>;
}

/** A label over its value, the way the cards set out facts. */
export function VerdictFact({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div>
      <div className="text-body font-medium text-[var(--color-text-muted)]">{label}</div>
      <div className="text-reading font-medium text-[var(--color-text)]">{children}</div>
      {sub && <div className="text-body text-[var(--color-text-muted)] mt-0.5">{sub}</div>}
    </div>
  );
}

/** When it was checked, and Check again. */
export function VerdictChecked({ at, onCheck }: { at: string; onCheck: () => void }) {
  return (
    <>
      <div className="mt-5 text-caption text-[var(--color-ink-fg)]/90">
        Checked {new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} by document control.
      </div>
      <button type="button" onClick={onCheck} className="mt-3 inline-flex items-center gap-1.5 h-11 px-4 rounded-lg bg-[var(--color-ink-fg)]/15 hover:bg-[var(--color-ink-fg)]/25 text-[var(--color-ink-fg)] text-reading font-medium">
        <RefreshCw className="w-4 h-4" /> Check again
      </button>
    </>
  );
}
