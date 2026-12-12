"use client";

// ProjectCoach — the wizard for the rest of the project's life.
//
// One strip under the project header: the health score (each part shows
// its work) and "what do I feed you" — the next most valuable inputs, each
// with its payoff stated and a deep link to the exact spot. Skipped wizard
// steps resurface here; new gaps (unread quotes, checklist items needing
// evidence, an outstanding turnover package) appear as the project runs.
// Pure engine (lib/projectHealth) + one bounded gather (lib/projectSnapshot).

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight, ChevronLeft, Sparkles, ArrowRight } from "lucide-react";
import { sharedSnapshot, snapshotKey } from "@/lib/projectSnapshot";
import { lastLoaded } from "@/lib/warmLoads";
import { computeProjectHealth, buildCoachItems, type ProjectHealth, type CoachItem, type ProjectStateSnapshot } from "@/lib/projectHealth";
import { ScoreDial, scoreBandColor } from "@/components/ui/ChartKit";

export default function ProjectCoach({ orgId, projectId, refreshKey }: {
  orgId: string;
  projectId: string;
  /** Bump to re-gather (e.g. after the page refreshes its own data). */
  refreshKey?: number;
}) {
  // Opened before in this sign-in: the score as it read then, at once, while
  // it checks afresh.
  const [seed] = useState(() => lastLoaded<ProjectStateSnapshot>(snapshotKey(orgId, projectId)));
  const [health, setHealth] = useState<ProjectHealth | null>(() => (seed ? computeProjectHealth(seed) : null));
  const [items, setItems] = useState<CoachItem[]>(() => (seed ? buildCoachItems(seed, projectId) : []));
  // The refresh count it opened with: a later one asks for a new read.
  const [openedKey] = useState(refreshKey);
  // Folded to one line: the job's own results lead the Plan tab.
  const [open, setOpen] = useState(false);
  // One thing to feed it at a time: which one is showing (Next / Back step through them all).
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Shared with the Needs list above it (one set of reads for both).
        const snap = await sharedSnapshot(orgId, projectId, refreshKey !== openedKey);
        if (cancelled) return;
        setHealth(computeProjectHealth(snap));
        setItems(buildCoachItems(snap, projectId));
        setFailed(false);
      } catch {
        // The coach never breaks the page: it says it couldn't check.
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [orgId, projectId, refreshKey, openedKey]);

  const band = useMemo(() => {
    const s = health?.score;
    if (s == null) return "Getting started";
    if (s >= 85) return "Excellent";
    if (s >= 70) return "Good";
    if (s >= 50) return "Watch";
    return "Concern";
  }, [health]);

  if (!health) return (
    <div role="status" className="rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] px-4 sm:px-5 py-3 flex items-center gap-2 text-body">
      <Sparkles className="w-4 h-4 text-[var(--color-text-muted)]" />
      <span className="font-medium text-[var(--color-text)]">Health</span>
      <span className="text-body text-[var(--color-text-muted)]">{failed ? "Couldn't be checked right now." : "Checking…"}</span>
    </div>
  );
  const cur = items.length ? items[Math.min(at, items.length - 1)] : null;
  const idx = cur ? items.indexOf(cur) : 0;

  return (
    <div className="rounded-lg bg-[var(--color-surface)] overflow-hidden border border-[var(--color-border)]">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full px-4 sm:px-5 py-3 flex items-center gap-2 text-left hover:bg-[var(--color-surface-2)]/40 transition-colors">
        <ChevronRight className={`w-4 h-4 text-[var(--color-text-faint)] ui-chevron${(open) ? " rotate-90" : ""}`} />
        <Sparkles className="w-4 h-4 text-[var(--color-text-muted)]" />
        <span className="text-body font-medium text-[var(--color-text)]">Health</span>
        {health.score != null && (
          <span className="text-caption font-medium tabular-nums whitespace-nowrap" style={{ color: scoreBandColor(health.score) }}>
            {health.score} · {band}
          </span>
        )}
        {items.length > 0 && (
          <span className="ml-auto text-body font-medium text-[var(--color-text-muted)] whitespace-nowrap">
            {items.length} <span className="max-sm:hidden">thing{items.length === 1 ? "" : "s"} not set up yet</span><span className="sm:hidden">to set up</span>
          </span>
        )}
      </button>

      {open && (
        <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-[var(--color-border)] grid grid-cols-1 md:grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3">
          {/* Health: the dial + each part showing its work. */}
          <div className="flex items-center gap-4 pt-2 min-w-0">
            <ScoreDial score={health.score} size={72} label={band} />
            <div className="space-y-1 min-w-0 flex-1">
              {health.parts.map((p) => (
                <div key={p.label} className="flex items-center gap-2 text-caption">
                  <span className="w-24 max-sm:w-20 shrink-0 font-medium text-[var(--color-text-muted)]">{p.label}</span>
                  {p.score != null ? (
                    <>
                      <span className="h-1.5 w-20 max-sm:w-12 rounded-full bg-[var(--viz-track)] overflow-hidden shrink-0">
                        <span className="block h-full rounded-full" style={{ width: `${p.score}%`, background: scoreBandColor(p.score) }} />
                      </span>
                      <span className="text-[var(--color-text-muted)] truncate" title={p.detail}>{p.detail}</span>
                    </>
                  ) : (
                    <span className="text-[var(--color-text-faint)] italic">{p.detail}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* The coach: the one thing to feed the system next, payoff stated;
              the rest one at a time, never stacked. */}
          <div className="pt-2 min-w-0">
            {!cur ? (
              <div className="text-body text-[var(--color-text-muted)]">
                Nothing missing. New gaps show up here as the job runs.
              </div>
            ) : (
              <>
                <Link href={cur.href}
                  className="group flex items-start gap-2 rounded-lg px-2.5 py-2 -mx-2.5 hover:bg-[var(--color-surface-2)] transition-colors">
                  <ArrowRight className="w-3.5 h-3.5 mt-1 text-[var(--color-text-muted)] shrink-0 group-hover:translate-x-0.5 transition-transform" />
                  <span className="min-w-0">
                    <span className="block text-body font-medium text-[var(--color-text)]">{cur.title}</span>
                    <span className="block text-body text-[var(--color-text-muted)]">{cur.payoff}</span>
                  </span>
                </Link>
                {items.length > 1 && (
                  <div className="mt-1 flex items-center gap-1 text-body text-[var(--color-text-muted)]">
                    <button type="button" onClick={() => setAt((i) => (i - 1 + items.length) % items.length)} aria-label="Previous" title="Previous"
                      className="ui-hit w-8 h-8 pointer-coarse:size-11 inline-flex items-center justify-center rounded-md hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]">
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="tabular-nums">{idx + 1} of {items.length}</span>
                    <button type="button" onClick={() => setAt((i) => (i + 1) % items.length)}
                      className="inline-flex items-center gap-0.5 h-8 pointer-coarse:h-11 px-2 rounded-md font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">
                      Next <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
