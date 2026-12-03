"use client";

// ExecutionReportView — the "where do we actually stand" dashboard for
// the Execution board. Reads the pure computeExecutionReport() output
// and lays it out as scannable cards: headline progress + pace,
// schedule health, per-group rollups, the live blocker list (with
// reasons), and planned-vs-actual performer. Print-friendly so it
// doubles as an end-of-job report.

import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useScheduleTz } from "@/components/projects/ScheduleTzContext";
import { fmtInTz } from "@/lib/scheduleTz";
import {
  TrendingUp, TrendingDown, AlertTriangle, PauseCircle, Clock, CheckCircle2,
  CalendarDays, Users, Printer, Zap,
} from "lucide-react";
import type { Milestone } from "@/types/schema";
import { computeExecutionReport } from "@/lib/executionReport";
import type { ShiftTimes } from "@/lib/shiftReport";
import { computeCriticalPathLite, type CriticalPathResult } from "@/lib/criticalPath";
import PhaseLines, { usePhaseStandings } from "@/components/projects/PhaseLines";
import { lateWords, standingOf, verdictParts } from "@/lib/phaseStanding";
import { useCriticalMode } from "@/lib/criticalModeStore";

export default function ExecutionReportView({ milestones, shiftTimes, critical: given, criticalSource, projectId }: {
  milestones: Milestone[]; shiftTimes?: ShiftTimes;
  /** The project (its reports are in Reports). */
  projectId?: string; projectName?: string;
  /** The project's critical path (its source plus hand marks). */
  critical?: CriticalPathResult;
  /** Where it comes from, for the note on the card. */
  criticalSource?: string;
}) {
  const tz = useScheduleTz();
  // "Expected by now" moves with the clock, not only when the data changes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  const r = useMemo(() => computeExecutionReport(milestones, { tz, shiftTimes, now: new Date(now) }), [milestones, tz, shiftTimes, now]);
  const critical = useMemo(() => given ?? computeCriticalPathLite(milestones), [given, milestones]);
  // All phases: each on its own plan (PhaseLines), never one pace for all.
  const byPhase = usePhaseStandings(projectId, now);
  // Finished: when, and how late (the same figure as the Plan tab's card).
  const criticalMode = useCriticalMode(projectId);
  const st = useMemo(() => standingOf(milestones, { now, tz, shiftTimes, criticalMode }), [milestones, now, tz, shiftTimes, criticalMode]);
  const finLate = st.state === "finished" ? lateWords(st.lateHours) : null;
  const parts = st.state === "running" ? verdictParts(st) : null;
  const criticalNames = useMemo(
    () => milestones.filter((m) => m.id && critical.ids.has(m.id)).map((m) => m.name),
    [milestones, critical],
  );

  if (r.totalLeaves === 0) {
    return (
      <div className="bg-[var(--color-surface)] rounded-lg border border-[var(--color-border)] p-12 text-center">
        <CalendarDays className="w-10 h-10 text-[var(--color-text-faint)] mx-auto mb-3" />
        <div className="text-body font-medium text-[var(--color-text)]">Nothing to report yet.</div>
        <div className="text-caption text-[var(--color-text-muted)] mt-1">Import or add tasks to see progress, pace, and diagnostics.</div>
      </div>
    );
  }

  // The same verdict as the shift report and the banner.
  const standing = r.standing;
  const ahead = r.paceDelta >= 0;
  return (
    <>
      <style>{PRINT_CSS}</style>
      {body(false)}
      <PrintCopy>{body(true)}</PrintCopy>
    </>
  );

  function body(print: boolean) {
  return (
    <div className="space-y-3">
      {print && (
        <div className="pb-1 mb-1 border-b-2 border-slate-900 flex items-baseline justify-between gap-3">
          <span className="text-[13pt] font-medium">Schedule report</span>
          <span className="text-[9pt] text-slate-600">Printed {fmtInTz(new Date().toISOString(), tz, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        </div>
      )}
      {/* Headline */}
      <div className={`grid gap-3 ${print ? "grid-cols-4" : "grid-cols-2 lg:grid-cols-4"}`}>
        {byPhase && <div className={print ? "col-span-3" : "col-span-2 lg:col-span-3"}><Card print={print}><PhaseLines rows={byPhase} print={print} /></Card></div>}
        {!byPhase && <Card print={print}>
          <Label>Complete</Label>
          <div className="flex items-baseline gap-1">
            <span className={`${print ? "text-3xl font-medium tracking-tighter" : "text-reading font-medium"} ${r.pctComplete === 100 ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]"}`}>{r.pctComplete}</span>
            <span className={`${print ? "text-base" : "text-body"} text-[var(--color-text-faint)] font-medium`}>%</span>
          </div>
          <Bar pct={r.pctComplete} done={r.pctComplete === 100} />
          <div className="text-caption text-[var(--color-text-muted)] font-display tabular-nums mt-1">{r.done} / {r.totalLeaves} tasks</div>
        </Card>}

        {byPhase ? null : st.state === "finished" ? (
        <Card print={print}>
          <Label>Finished</Label>
          <div className={`${print ? "text-2xl font-medium tracking-tight" : "text-reading font-medium"} ${(st.lateHours ?? 0) >= 0.5 ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"}`}>{finLate ?? "done"}</div>
          <div className="text-caption text-[var(--color-text-muted)] mt-1">{st.finishedAt ? `last step done ${fmtDateTime(st.finishedAt, tz)}` : "every step done"}</div>
        </Card>
        ) : (
        <Card print={print}>
          <Label>Pace</Label>
          <div className={`flex items-center gap-1.5 ${print ? "text-2xl font-medium tracking-tight" : "text-reading font-medium"} ${standing === "behind" ? "text-[var(--state-overdue-text)]" : standing === "ahead" ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]"}`}>
            {ahead ? <TrendingUp className="w-5 h-5" /> : <TrendingDown className="w-5 h-5" />}
            {ahead ? "+" : ""}{r.paceDelta}<span className={`${print ? "text-base" : "text-body"} text-[var(--color-text-faint)] font-medium`}>pts</span>
          </div>
          <div className="text-caption text-[var(--color-text-muted)] mt-1">{standing === "on track" ? "on track" : standing === "ahead" ? "ahead of schedule" : "behind schedule"} · expected {r.expectedPct}% by now</div>
          {parts && <div className="text-caption text-[var(--color-text-muted)]">{parts}</div>}
        </Card>
        )}

        <Card print={print}>
          <Label>Work hours</Label>
          <div className="flex items-baseline gap-1">
            <span className={`${print ? "text-2xl font-medium tracking-tight" : "text-reading font-medium"} text-[var(--color-text)]`}>{r.pctHours}</span>
            <span className={`${print ? "text-base" : "text-body"} text-[var(--color-text-faint)] font-medium`}>%</span>
          </div>
          <Bar pct={r.pctHours} />
          <div className="text-caption text-[var(--color-text-muted)] font-display tabular-nums mt-1">{Math.round(r.earnedHours)} / {Math.round(r.plannedHours)} h</div>
        </Card>

        {!byPhase && st.state !== "finished" && <Card print={print}>
          <Label>Forecast finish</Label>
          <div className={`${print ? "text-lg font-medium tracking-tight" : "text-reading font-medium"} ${r.forecastFinish && r.finish && Date.parse(r.forecastFinish) > Date.parse(r.finish) + 30 * 60_000 ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"}`}>{r.forecastFinish ? fmtDate(r.forecastFinish, tz) : "No work yet to forecast from"}</div>
          <div className="text-caption text-[var(--color-text-muted)] mt-1">
            planned {fmtDate(r.finish, tz)} · day {r.elapsedDays} of {r.totalDays}
          </div>
        </Card>}
        {!byPhase && st.state === "finished" && <Card print={print}>
          <Label>Planned finish</Label>
          <div className={`${print ? "text-lg font-medium tracking-tight" : "text-reading font-medium"} text-[var(--color-text)]`}>{fmtDateTime(st.plannedFinish, tz)}</div>
          <div className="text-caption text-[var(--color-text-muted)] mt-1">{st.done} of {st.steps} steps done</div>
        </Card>}
      </div>

      {/* Critical path — what's driving the finish */}
      {critical.ids.size > 0 && (
        <div className={`rounded-2xl bg-[var(--color-surface)] px-4 py-3 ${print ? "border border-[var(--color-border)] border-l-2 border-l-[var(--state-overdue)] shadow-sm" : "shadow-[var(--shadow-card)]"}`}>
          <div className="flex items-center gap-2 flex-wrap">
            <Zap className="w-4 h-4 text-[var(--state-overdue-text)]" />
            <span className={print ? "text-caption font-medium text-[var(--color-text-faint)]" : "text-body font-medium text-[var(--color-text-muted)]"}>Driving the finish</span>
            <span className="text-body font-medium text-[var(--color-text)]">{critical.ids.size} task{critical.ids.size === 1 ? "" : "s"} on the critical path</span>
            {critical.remainingHours > 0 && <span className="text-caption text-[var(--color-text-muted)]">· {Math.round(critical.remainingHours)}h remaining on the chain</span>}
            <span className="ml-auto text-caption print:text-caption text-[var(--color-text-faint)]">{criticalSource ? `${criticalSource} · change it on the Timeline` : "estimate, based on schedule shape, not dependency links"}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {criticalNames.slice(0, 10).map((n, i) => (
              <span key={i} className="inline-flex items-center text-caption bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--state-overdue-text)] rounded-full px-2 py-0.5">{n}</span>
            ))}
            {criticalNames.length > 10 && <span className="text-caption text-[var(--color-text-faint)] italic">+{criticalNames.length - 10} more</span>}
          </div>
        </div>
      )}

      {/* Baseline drift — planned vs now */}
      {r.baseline && (
        <div className={`rounded-2xl bg-[var(--color-surface)] px-4 py-3 ${print ? `border border-[var(--color-border)] shadow-sm ${r.baseline.finishDriftDays > 0 ? "border-l-2 border-l-[var(--state-overdue)]" : r.baseline.finishDriftDays < 0 ? "border-l-2 border-l-emerald-500" : ""}` : "shadow-[var(--shadow-card)]"}`}>
          <div className="flex items-center gap-3 flex-wrap">
            <span className={print ? "text-caption font-medium text-[var(--color-text-faint)]" : "text-body font-medium text-[var(--color-text-muted)]"}>Vs. approved plan</span>
            <span className={`${print ? "text-lg font-semibold" : "text-body font-bold"} ${r.baseline.finishDriftDays > 0 ? "text-[var(--state-overdue-text)]" : r.baseline.finishDriftDays < 0 ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]"}`}>
              {r.baseline.finishDriftDays === 0 ? "On plan" : r.baseline.finishDriftDays > 0 ? `${r.baseline.finishDriftDays}d behind plan` : `${Math.abs(r.baseline.finishDriftDays)}d ahead of plan`}
            </span>
            <span className="text-caption text-[var(--color-text-muted)]">planned finish {fmtDate(r.baseline.baselineFinish, tz)} → now {fmtDate(r.baseline.currentFinish, tz)}</span>
            <span className="ml-auto text-caption text-[var(--color-text-muted)]">
              <b className="text-[var(--state-overdue-text)]">{r.baseline.slipped}</b> slipped · <b className="text-[var(--state-released-text)]">{r.baseline.pulledIn}</b> pulled in
            </span>
          </div>
          {r.baseline.worstSlips.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {r.baseline.worstSlips.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1 text-caption bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--state-overdue-text)] rounded-full px-2 py-0.5">
                  {s.name} <b>+{s.days}d</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Health chips */}
      <div className={`bg-[var(--color-surface)] rounded-2xl px-4 py-3 flex items-center gap-4 flex-wrap ${print ? "border border-[var(--color-border)] shadow-sm" : "shadow-[var(--shadow-card)]"}`}>
        <Health print={print} icon={<CheckCircle2 className="w-4 h-4" />} tone="emerald" label="Done" value={r.done} />
        <Health print={print} icon={<Clock className="w-4 h-4" />} tone="slate" label="In progress" value={r.inProgress} />
        <Health print={print} icon={<PauseCircle className="w-4 h-4" />} tone="amber" label="On hold" value={r.onHold} />
        <Health print={print} icon={<AlertTriangle className="w-4 h-4" />} tone="rose" label="Blocked" value={r.blocked} />
        <Health print={print} icon={<AlertTriangle className="w-4 h-4" />} tone="rose" label="Overdue" value={r.overdue} />
        <span className="ml-auto inline-flex items-center gap-2 print:hidden">
          <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 h-10 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
            <Printer className="w-3.5 h-3.5" /> Print / export
          </button>
        </span>
      </div>

      {/* Blockers — what's stopping work, with reasons */}
      {r.blockers.length > 0 && (
        <div className={`bg-[var(--color-surface)] rounded-2xl overflow-hidden ${print ? "border border-[var(--color-border)] border-l-2 border-l-[var(--state-overdue)] shadow-sm" : "shadow-[var(--shadow-card)]"}`}>
          <div className={`px-4 py-2.5 border-b border-[var(--color-border)] flex items-center gap-2 ${print ? "bg-[var(--color-surface-2)]" : ""}`}>
            <AlertTriangle className="w-4 h-4 text-[var(--state-overdue-text)]" />
            <span className={print ? "font-medium text-[var(--color-text)] text-sm" : "text-body font-medium text-[var(--color-text-muted)]"}>Needs attention</span>
            <span className="text-caption text-[var(--color-text-muted)]">{r.blockers.length} on-hold / blocked</span>
          </div>
          <ul className="divide-y divide-[var(--color-border)]">
            {r.blockers.map((b) => (
              <li key={b.id} className="px-4 py-2.5 flex items-start gap-3">
                <span className={`mt-0.5 shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-caption print:text-caption font-medium border ${b.status === "blocked" ? "bg-transparent text-[var(--state-overdue-text)] border-[var(--color-border)]" : "bg-transparent text-[var(--state-held-text)] border-[var(--color-border)]"}`}>
                  {b.status === "blocked" ? "Blocked" : "On hold"}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-body font-medium text-[var(--color-text)]">{b.name}{b.group && <span className="text-[var(--color-text-faint)] font-normal"> · {b.group}</span>}</div>
                  <div className="text-caption text-[var(--color-text-muted)]">{b.reason ? b.reason : <span className="italic text-[var(--color-text-faint)]">no reason given</span>}</div>
                </div>
                <div className="text-caption text-[var(--color-text-faint)] font-display tabular-nums shrink-0">{fmtDate(b.plannedAt, tz)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Per-group rollups */}
      {r.groups.length > 1 && (
        <div className={`bg-[var(--color-surface)] rounded-2xl overflow-hidden ${print ? "border border-[var(--color-border)] shadow-sm" : "shadow-[var(--shadow-card)]"}`}>
          <div className={`px-4 py-2.5 border-b border-[var(--color-border)] ${print ? "bg-slate-50/60 dark:bg-[var(--color-surface-2)] font-medium text-[var(--color-text)] text-sm" : "text-body font-medium text-[var(--color-text-muted)]"}`}>By group</div>
          <div className="divide-y divide-[var(--color-border)]">
            {r.groups.map((g) => (
              <div key={g.id} className="px-4 py-2.5 flex items-center gap-3">
                <div className="w-40 shrink-0 min-w-0">
                  <div className="text-body font-medium text-[var(--color-text)] truncate">{g.name}</div>
                  <div className="text-caption print:text-caption text-[var(--color-text-faint)] font-display tabular-nums">{fmtDate(g.start, tz)} – {fmtDate(g.finish, tz)}</div>
                </div>
                <div className="flex-1">
                  <Bar pct={g.pctComplete} done={g.pctComplete === 100} />
                </div>
                <div className="w-12 text-right text-body font-medium tabular-nums text-[var(--color-text)]">{g.pctComplete}%</div>
                <div className="w-28 shrink-0 flex items-center justify-end gap-2 text-caption">
                  {g.blocked > 0 && <span className="text-[var(--state-overdue-text)] font-medium">{g.blocked} blkd</span>}
                  {g.onHold > 0 && <span className="text-[var(--state-held-text)] font-medium">{g.onHold} hold</span>}
                  {g.overdue > 0 && <span className="text-[var(--state-overdue-text)] font-medium">{g.overdue} late</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Planned vs actual performer */}
      <div className={`bg-[var(--color-surface)] rounded-2xl overflow-hidden ${print ? "border border-[var(--color-border)] shadow-sm" : "shadow-[var(--shadow-card)]"}`}>
        <div className={`px-4 py-2.5 border-b border-[var(--color-border)] flex items-center gap-2 ${print ? "bg-slate-50/60 dark:bg-[var(--color-surface-2)]" : ""}`}>
          <Users className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span className={print ? "font-medium text-[var(--color-text)] text-sm" : "text-body font-medium text-[var(--color-text-muted)]"}>Who did the work</span>
        </div>
        <div className="px-4 py-3">
          {Object.keys(r.performers.byActualKind).length === 0 ? (
            <div className="text-caption text-[var(--color-text-muted)] italic">No completed work yet, or performer not recorded.</div>
          ) : (
            <div className="flex items-center gap-4 flex-wrap text-body">
              {Object.entries(r.performers.byActualKind).map(([kind, n]) => (
                <span key={kind} className="inline-flex items-center gap-1.5">
                  <span className="font-medium text-[var(--color-text)] tabular-nums">{n}</span>
                  <span className="text-[var(--color-text-muted)] capitalize">{kind === "unspecified" ? "unspecified" : kind} completed</span>
                </span>
              ))}
            </div>
          )}
          {r.performers.deviations.length > 0 && (
            <div className="mt-3 border-l-2 border-[var(--state-held)] pl-3 py-0.5">
              <div className="text-caption font-medium text-[var(--state-held-text)] mb-1">{r.performers.deviations.length} task{r.performers.deviations.length === 1 ? "" : "s"} done by someone other than planned</div>
              <ul className="space-y-0.5">
                {r.performers.deviations.slice(0, 8).map((d) => (
                  <li key={d.id} className="text-caption text-[var(--color-text)]">
                    <b>{d.name}</b>: planned <i>{d.planned}</i> → actually <i>{d.actual}</i>
                  </li>
                ))}
                {r.performers.deviations.length > 8 && <li className="text-caption text-[var(--color-text-muted)] italic">+{r.performers.deviations.length - 8} more</li>}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
  }
}

/** Printing prints only the report — not the app around it — in a compact
 *  layout: the same content rendered into a portal at the document root,
 *  with screen padding, shadows and big type tightened for paper. */
const PRINT_CSS = `
  [data-exec-print-root] { display: none; }
  @media print {
    @page { size: auto; margin: 10mm; }
    body > *:not([data-exec-print-root]) { display: none !important; }
    [data-exec-print-root] { display: block !important; font-size: 9pt; line-height: 1.3; color: #0f172a; background: #fff; }
    [data-exec-print-root] * { box-shadow: none !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    [data-exec-print-root] .space-y-3 > * + * { margin-top: 6px !important; }
    [data-exec-print-root] .rounded-2xl { border-radius: 6px !important; }
    [data-exec-print-root] .px-4 { padding-left: 8px !important; padding-right: 8px !important; }
    [data-exec-print-root] .py-3, [data-exec-print-root] .py-2\.5 { padding-top: 4px !important; padding-bottom: 4px !important; }
    [data-exec-print-root] .text-3xl { font-size: 18pt !important; }
    [data-exec-print-root] .text-2xl { font-size: 15pt !important; }
    [data-exec-print-root] li, [data-exec-print-root] .divide-y > div { break-inside: avoid; }
  }
`;

const noSubscribe = () => () => undefined;

function PrintCopy({ children }: { children: React.ReactNode }) {
  // True only in the browser (the portal needs document.body).
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  return mounted ? createPortal(<div data-exec-print-root>{children}</div>, document.body) : null;
}

/** On screen a white card on the paper (soft depth, no outline); on paper, a framed box. */
function Card({ children, print, className = "" }: { children: React.ReactNode; print?: boolean; className?: string }) {
  return <div className={`bg-[var(--color-surface)] rounded-2xl px-4 py-3 ${print ? "border border-[var(--color-border)] shadow-sm ring-1 ring-slate-900/[0.03]" : "shadow-[var(--shadow-card)]"} ${className}`}>{children}</div>;
}
function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-body print:text-caption font-medium print:font-medium text-[var(--color-text-muted)] print:text-[var(--color-text-faint)] mb-1">{children}</div>;
}
function Bar({ pct, done }: { pct: number; done?: boolean }) {
  return (
    <div className="h-2 rounded-full bg-[var(--color-accent-soft)] overflow-hidden">
      <div className={`h-full transition-all ${done ? "bg-[var(--color-main)]" : "bg-[var(--color-main)]"}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}
function Health({ icon, tone, label, value, print }: { icon: React.ReactNode; tone: "emerald" | "slate" | "amber" | "rose"; label: string; value: number; print?: boolean }) {
  const c = tone === "emerald" ? "text-[var(--state-released-text)]" : tone === "slate" ? "text-[var(--color-text-muted)]" : tone === "amber" ? "text-[var(--state-held-text)]" : "text-[var(--state-overdue-text)]";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={c}>{icon}</span>
      <span className={`${print ? "text-lg font-semibold" : "text-body font-bold"} tabular-nums text-[var(--color-text)]`}>{value}</span>
      <span className="text-caption text-[var(--color-text-muted)]">{label}</span>
    </span>
  );
}

function fmtDateTime(iso: string | null | undefined, tz: string): string {
  if (!iso) return "-";
  return fmtInTz(iso, tz, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }) || "-";
}
function fmtDate(iso: string | null | undefined, tz: string): string {
  if (!iso) return "-";
  return fmtInTz(iso, tz, { month: "short", day: "numeric", year: "numeric" }) || "-";
}
