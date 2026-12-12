"use client";

// The trace on a unit's island (Beta): where it runs from now, which of
// the unit's traces this is, and Pause / Run again. Sits on the map's
// bottom edge while a unit's process flow is on the map. Beta and
// Unverified stay beside it, as everywhere the flow shows.

import React from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { StatusTag } from "@/components/cockpit/ui";
import { BetaTag } from "./PfdFlow";
import type { FlowNow } from "@/components/graph/siteMapTypes";

const tap = "ui-press grid place-items-center shrink-0 w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]";

/** "P-101", "P-101 and P-102", "P-101, P-102 and P-103". */
export function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length > 3) return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the trace is doing, in a few words. */
export function traceWords(now: FlowNow, label: (id: string) => string): { head: string; sub: string } {
  const from = nameList(now.from.map(label));
  // A pick no open line runs: say so, and why it can be.
  if (now.none) return { head: `Nothing runs from ${from}`, sub: "No open line: closed, out of service, or not read" };
  // A pick nothing flows out of (an end out to storage): what feeds it.
  if (now.to?.length) {
    const to = nameList(now.to.map(label));
    return now.done ? { head: "Every line traced", sub: `Upstream of ${to}` } : { head: `Tracing what feeds ${to}`, sub: "Where it comes from, upstream" };
  }
  // A drawing's note says the way itself ("FEED FROM STORAGE").
  const head = /\b(FROM|FM)\b/i.test(from) ? `Tracing ${from}` : `Tracing from ${from}`;
  if (now.done) return { head: "Every line traced", sub: now.picked ? `Downstream of ${from}` : "Runs again in a moment" };
  if (now.picked) return { head, sub: "What it feeds, downstream" };
  return { head, sub: now.n > 1 ? `${now.i + 1} of ${now.n}${now.i === 0 ? ": the main line" : ": a feed in"}` : "The main line" };
}

export function FlowTraceBar({ now, label, checked, playing, reduced, onPlay, onReplay, className = "" }: {
  now: FlowNow;
  label: (id: string) => string;
  /** Every line on it checked against the drawing. */
  checked: boolean;
  playing: boolean;
  reduced: boolean;
  onPlay: (on: boolean) => void;
  onReplay: () => void;
  className?: string;
}) {
  const w = traceWords(now, label);
  return (
    <div data-avoid role="group" aria-label="Process flow trace"
      className={`pointer-events-auto flex items-center gap-1 w-[min(22rem,calc(100%-24px))] pl-1 pr-2 py-1 rounded-xl border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-surface)_92%,transparent)] backdrop-blur-sm shadow-[var(--shadow-xs)] ${className}`}>
      {!reduced && (
        <button type="button" onClick={() => onPlay(!playing)} className={tap}
          aria-label={playing ? "Pause the trace" : "Play the trace"} title={playing ? "Pause the trace" : "Play the trace"}>
          {playing ? <Pause aria-hidden className="w-4 h-4" /> : <Play aria-hidden className="w-4 h-4" />}
        </button>
      )}
      {/* One width and two lines for the head, so Play and Run again stay
          put under the thumb as the words change. The trace loops, so the
          head is not read out each time round (the buttons say what they did). */}
      <div className="min-w-0 flex-1 px-1">
        <p className="text-body font-medium text-[var(--color-text)] line-clamp-2 min-h-[2lh]">{w.head}</p>
        {/* Wraps rather than cutting words off on a 320 phone. */}
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-caption text-[var(--color-text-muted)] min-w-0">
          <span className="tabular-nums">{reduced && !now.none ? "Motion is off: every line shown" : w.sub}</span>
          <BetaTag />
          {checked ? <StatusTag tone="released" className="shrink-0">Checked</StatusTag> : <StatusTag tone="held" className="shrink-0">Unverified</StatusTag>}
        </p>
      </div>
      {!reduced && (
        <button type="button" onClick={onReplay} className={tap} aria-label="Run the trace again from the start" title="Run the trace again from the start">
          <RotateCcw aria-hidden className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
