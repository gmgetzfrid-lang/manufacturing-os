// The gauges under "Where it stands" on the Storage page: the database,
// the files and the workspace's own budget, drawn the same way. Each one
// reads top to bottom: what it is, the answer in large type (the room
// left, or "No size limit"), what is used, a bar, one sentence on what
// happens next or what it costs, then only what is missing, old or needs
// someone. The words come from lib/storageStanding; this only draws.
//
// Color only where something needs someone: the bar is gray until its
// limit is near, and the files' bar is always gray, because Cloudflare has
// no limit to be near (design rules S1, B2).

import React from "react";
import { StatusTag, btnLink } from "@/components/admin/kit";
import type { Gauge, GaugeBar, GaugeMeter, StandTarget } from "@/lib/storageStanding";

const fill = (band: GaugeBar["band"]) =>
  band === "crit" ? "bg-[var(--state-overdue)]" : band === "warn" ? "bg-[var(--state-held)]" : "bg-[var(--color-text-faint)]";

/** Used against a limit. An old reading's calm bar is faded, only as far
 *  as it still reads against its track; an amber or red one keeps its
 *  color (faded red is pink, and its date already says it is old). Past
 *  the storage Cloudflare doesn't bill for, the bar is full in two parts
 *  with a gap between: the free part, then the billed part. */
function Bar({ bar }: { bar: GaugeBar }) {
  return (
    <div role="img" aria-label={bar.label} className={`h-2 flex rounded-full bg-[var(--color-surface-2)] overflow-hidden ${bar.faded && bar.band === "ok" ? "opacity-75" : ""}`}>
      {bar.freePct != null ? (
        <>
          <div className="h-full mr-0.5 bg-[var(--color-text-faint)]" style={{ width: `${Math.min(99, Math.max(1, bar.freePct))}%` }} />
          {/* Never thinner than can be seen, just past where cost starts. */}
          <div className="h-full flex-1 min-w-1 bg-[var(--color-text-muted)]" />
        </>
      ) : (
        <div className={`h-full rounded-full ${fill(bar.band)}`} style={{ width: `${Math.min(100, Math.max(1, bar.pct))}%` }} />
      )}
    </div>
  );
}

/** A second limit under a gauge's own, in the same order of parts. */
function More({ m }: { m: GaugeMeter }) {
  return (
    <div className="mt-4">
      <p className="text-reading text-[var(--color-text)]"><span className="font-medium">{m.label}</span> · {m.caption}</p>
      <div className="mt-2"><Bar bar={m.bar} /></div>
      <p className="mt-2 text-reading text-[var(--color-text)]">{m.line}</p>
    </div>
  );
}

export default function StorageGauge({ gauge: g, onLink, children, className = "" }: {
  gauge: Gauge;
  /** Opens the steps a gauge's link points to. */
  onLink?: (to: StandTarget) => void;
  /** Controls that belong to this gauge (the budget's editor). */
  children?: React.ReactNode;
  className?: string;
}) {
  const link = g.link && onLink ? g.link : null;
  return (
    <div className={`min-w-0 [overflow-wrap:anywhere] ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 min-h-6">
        <h3 className="text-reading font-medium text-[var(--color-text)]">
          {g.name}{g.sub && <span className="text-body font-normal text-[var(--color-text-muted)]"> · {g.sub}</span>}
        </h3>
        {g.status && <StatusTag tone={g.status.tone}>{g.status.word}</StatusTag>}
      </div>
      <p className="mt-1 text-section leading-tight font-semibold tabular-nums text-[var(--color-text)]">{g.figure}</p>
      <p className="mt-1 text-reading tabular-nums text-[var(--color-text)]">{g.caption}</p>
      {g.dated && <p className="text-reading font-medium text-[var(--color-text)]">{g.dated}</p>}
      {g.bar && <div className="mt-3"><Bar bar={g.bar} /></div>}
      {g.line && <p className="mt-3 text-reading text-[var(--color-text)]">{g.line}</p>}
      {g.more.map((m) => <More key={m.key} m={m} />)}
      {(g.details.length > 0 || link || children) && (
        <div className="mt-2 text-body text-[var(--color-text-muted)]">
          {g.details.map((d) => <p key={d.text} className={d.strong ? "font-medium text-[var(--color-text)]" : undefined}>{d.text}</p>)}
          {link && <button type="button" onClick={() => onLink!(link.to)} className={btnLink}>{link.label}</button>}
          {children}
        </div>
      )}
    </div>
  );
}
