"use client";

// SafetyMomentBox — the turnover's safety topics, three side by side in the
// height of one: the job as a whole (a turnaround next to live units), then
// the two riskiest kinds of work on the shift being planned. Each card is
// built to talk from: a title, a line on why now, three points with the
// thing to do in bold. Tap a card to present it full screen, big enough to
// read to a room. On a phone the cards swipe sideways. Printed, they get a
// page of their own, one under the other in big type. Built in: no AI.

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, ShieldAlert, X, Check } from "lucide-react";
import { rankHazards, type HazardJobInput, type HazardKind } from "@/lib/safetyMoment";
import { safetyBrief, splitLead, talkSources, projectFacts, RISKS_RANKED, type ProjectBase, type SafetyTopic } from "@/lib/safetyTalk";
import type { ShiftWindow } from "@/lib/shiftReport";

// Each topic's marks: the top risk in red, the others ink. `numDark` is
// the number on the charcoal of Present.
const TONE = [
  { bar: "border-t-[var(--color-border-strong)]", num: "bg-[var(--color-text)] text-[var(--color-surface)]", numDark: "bg-white text-[var(--color-ink)]", kick: "text-[var(--color-text-muted)]", dot: "bg-[var(--color-text-muted)]" },
  { bar: "border-t-[var(--state-overdue)]", num: "bg-[var(--state-overdue)] text-white", numDark: "bg-[var(--state-overdue)] text-white", kick: "text-[var(--state-overdue-text)]", dot: "bg-[var(--state-overdue)]" },
  { bar: "border-t-[var(--color-border-strong)]", num: "bg-[var(--color-text)] text-[var(--color-surface)]", numDark: "bg-white text-[var(--color-ink)]", kick: "text-[var(--color-text-muted)]", dot: "bg-[var(--color-text-muted)]" },
];

export function SafetyMomentBox({ jobs, shift, T, print, project, recent, label, onUse, chosen }: {
  jobs: HazardJobInput[];
  /** The shift being planned. */
  shift: ShiftWindow;
  T: (ms: number) => string;
  print: boolean;
  /** The project around the work: a turnaround, its unit, the day of the job. */
  project?: ProjectBase;
  /** The risk cards of the shifts before (riskHistory): a kind of work two
   *  shifts running steps aside unless it's still clearly on top. */
  recent?: HazardKind[][];
  /** "Night shift Tue, Oct 27" — whose topics these are. */
  label?: string;
  /** Make a topic the meeting's safety topic (the meeting agenda). */
  onUse?: (title: string) => void;
  /** The meeting's safety topic, as chosen. */
  chosen?: string;
}) {
  const topics = useMemo(() => safetyBrief(rankHazards(jobs, { shift, T, max: RISKS_RANKED }), shift,
    { project: projectFacts(project, shift, jobs.map((j) => j.name)), recentRisks: recent }),
  [jobs, shift, T, project, recent]);
  const [presenting, setPresenting] = useState<number | null>(null);
  // No work on the shift, no crew to talk to.
  if (jobs.length === 0 || topics.length === 0) return null;

  return (
    // Printed: a page of its own — the cards may break between, never inside.
    <div className={print ? "space-y-[6pt]" : "keep space-y-2"}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={print ? "inline-flex items-center gap-1 font-medium text-[var(--color-text)] text-[10pt]" : "inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-text-muted)]"}>
          <ShieldAlert className="w-3.5 h-3.5 self-center" aria-hidden="true" /> Safety topics{label ? `: ${label}` : ""}
        </span>
        {!print && <span className="text-caption text-[var(--color-text-muted)]">Tap one to present it full screen</span>}
      </div>
      {/* No risky work at all: two topics, side by side at full width. On
          screen they're columns split by a hairline, not boxes; on a phone
          they swipe, the next one cut off at the edge. */}
      <div className={print ? "grid grid-cols-1 gap-[7pt]" : `flex divide-x divide-[var(--color-border)] overflow-x-auto snap-x snap-mandatory sm:grid ${topics.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"} sm:overflow-visible scroll-quiet`}>
        {topics.map((t, i) => (
          <TopicCard key={t.key + i} t={t} n={i + 1} tone={TONE[i % TONE.length]} print={print} onPresent={() => setPresenting(i)}
            onUse={onUse ? () => onUse(t.title) : undefined} chosen={!!chosen && chosen.trim().toLowerCase() === t.title.trim().toLowerCase()} />
        ))}
      </div>
      {presenting != null && <Presenter topics={topics} at={presenting} label={label} onMove={setPresenting} onClose={() => setPresenting(null)} />}
    </div>
  );
}

function TopicCard({ t, n, tone, print, onPresent, onUse, chosen }: { t: SafetyTopic; n: number; tone: (typeof TONE)[number]; print: boolean; onPresent: () => void;
  /** Make it the meeting's topic. */
  onUse?: () => void;
  /** It is the meeting's topic. */
  chosen?: boolean }) {
  const sources = talkSources(t);
  return (
    <article
      onClick={print ? undefined : onPresent}
      className={print
        ? `min-w-0 flex flex-col rounded-lg border border-[var(--color-border)] border-t-4 ${tone.bar} bg-[var(--color-surface)] w-full p-[7pt] break-inside-avoid`
        : "group snap-start shrink-0 min-w-0 flex flex-col w-[86%] sm:w-auto px-3 sm:px-4 first:pl-0 py-1 cursor-pointer"}>
      <div className="flex items-center gap-1.5">
        <span className={`shrink-0 rounded-full ${tone.num} font-medium flex items-center justify-center ${print ? "w-[13pt] h-[13pt] text-[8pt]" : "w-5 h-5 text-caption"}`}>{n}</span>
        <span className={`min-w-0 truncate ${tone.kick} ${print ? "font-medium text-[9pt]" : "text-body font-medium "}`}>{t.kicker}</span>
        {!print && (
          <button type="button" onClick={(e) => { e.stopPropagation(); onPresent(); }} title="Present this topic full screen" aria-label={`Present ${t.title}`}
            className="ui-hit ml-auto shrink-0 p-0.5 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <h4 className={`mt-1 font-medium leading-tight text-[var(--color-text)] ${print ? "text-[13pt]" : "text-body group-hover:underline underline-offset-2"}`}>{t.title}</h4>
      <p className={`mt-0.5 leading-snug text-[var(--color-text-muted)] ${print ? "text-[9pt]" : "text-caption"}`}>{t.why}</p>
      <ul className={`mt-1.5 leading-snug text-[var(--color-text)] ${print ? "text-[10.5pt] space-y-[4pt]" : "text-caption space-y-1.5"}`}>
        {t.points.map((p, i) => {
          const [lead, rest] = splitLead(p.say);
          return (
            <li key={i} className="flex gap-1.5">
              <span className={`shrink-0 rounded-full ${tone.dot} ${print ? "mt-[5pt] w-[4.5pt] h-[4.5pt]" : "mt-[6px] w-1.5 h-1.5"}`} aria-hidden />
              <span><b>{lead}</b>{rest ? <span className="text-[var(--color-text-muted)]"> {rest}</span> : null}</span>
            </li>
          );
        })}
      </ul>
      {!print && (onUse || chosen) && (
        <div className="mt-2">
          {chosen ? (
            <span className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[var(--color-text)] text-[var(--color-surface)] text-caption font-medium"><Check className="w-3.5 h-3.5" /> The meeting&apos;s topic</span>
          ) : (
            <button type="button" onClick={(e) => { e.stopPropagation(); onUse?.(); }}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              Use for the meeting
            </button>
          )}
        </div>
      )}
      {sources.length > 0 && (
        <div className={`mt-auto pt-1.5 text-[var(--color-text-faint)] truncate ${print ? "text-[8pt]" : "text-caption"}`}>
          From {sources.map((s, i) => (
            <span key={s.url}>{i > 0 && " · "}<a href={s.url} target="_blank" rel="noreferrer" title={s.title} onClick={(e) => e.stopPropagation()} className="underline underline-offset-2 hover:text-[var(--color-text)]">{s.label}</a></span>
          ))}
        </div>
      )}
    </article>
  );
}

/** One topic at a time, big enough to read to a room. ← → between topics, Esc out. */
function Presenter({ topics, at, label, onMove, onClose }: { topics: SafetyTopic[]; at: number; label?: string; onMove: (i: number) => void; onClose: () => void }) {
  const t = topics[at];
  const tone = TONE[at % TONE.length];
  const sources = talkSources(t);
  useEffect(() => {
    // Caught first, so the report's own Present keys don't move under it.
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); }
      else if (e.key === "ArrowRight" || e.key === " ") { e.stopPropagation(); e.preventDefault(); onMove(Math.min(topics.length - 1, at + 1)); }
      else if (e.key === "ArrowLeft") { e.stopPropagation(); e.preventDefault(); onMove(Math.max(0, at - 1)); }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [at, topics.length, onMove, onClose]);
  return (
    <div className="fixed inset-0 z-[400] bg-[var(--color-ink)] text-white flex flex-col" role="dialog" aria-modal="true" aria-label={`Safety topic ${at + 1} of ${topics.length}`}>
      <div className="flex items-center gap-3 px-5 py-3 border-b border-white/10">
        <ShieldAlert className="w-5 h-5 text-white/60" aria-hidden />
        <span className="text-body font-medium text-white/70">Safety{label ? `: ${label}` : ""}</span>
        <span className="ml-auto text-body font-medium text-white/60 tabular-nums">{at + 1} / {topics.length}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="ui-hit p-1.5 rounded-md hover:bg-white/10"><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-6 sm:px-14 py-8 max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-3">
          <span className={`w-9 h-9 rounded-full ${tone.numDark} text-section font-semibold flex items-center justify-center`}>{at + 1}</span>
          <span className="text-reading font-medium text-white/70">{t.kicker}</span>
        </div>
        <h2 className="mt-3 text-[34px] sm:text-[48px] font-semibold leading-[1.05]">{t.title}</h2>
        <p className="mt-3 text-section sm:text-[22px] text-white/75 leading-snug">{t.why}</p>
        <ol className="mt-8 space-y-6">
          {t.points.map((p, i) => {
            const [lead, rest] = splitLead(p.say);
            return (
              <li key={i} className="flex gap-4">
                <span className={`mt-3 shrink-0 w-3 h-3 rounded-full ${tone.dot}`} aria-hidden />
                <span className="text-[22px] sm:text-[30px] leading-snug"><b>{lead}</b>{rest ? <span className="text-white/70"> {rest}</span> : null}</span>
              </li>
            );
          })}
        </ol>
        {sources.length > 0 && <div className="mt-10 text-body text-white/45">From {sources.map((s) => s.label).join(" · ")}</div>}
      </div>
      <div className="flex items-center justify-between px-5 py-3 border-t border-white/10">
        <button type="button" disabled={at === 0} onClick={() => onMove(at - 1)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-body font-medium hover:bg-white/10 disabled:opacity-30">
          <ChevronLeft className="w-5 h-5" /> {at > 0 ? topics[at - 1].title : "Back"}
        </button>
        <div className="flex gap-1.5" aria-hidden>
          {topics.map((_, i) => <span key={i} className={`w-2.5 h-2.5 rounded-full ${i === at ? "bg-white" : "bg-white/25"}`} />)}
        </div>
        {at < topics.length - 1 ? (
          <button type="button" onClick={() => onMove(at + 1)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-body font-medium hover:bg-white/10">
            {topics[at + 1].title} <ChevronRight className="w-5 h-5" />
          </button>
        ) : (
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-white text-[var(--color-ink)] text-body font-medium">Done</button>
        )}
      </div>
    </div>
  );
}
