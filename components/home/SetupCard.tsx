"use client";

// Finish setting up: a new workspace's first steps as one small card on
// Today, only while they are really unfinished. It took over from the old
// Home setup list and keeps its steps, question, counts and device memory:
// each step is ticked from live counts, never by hand; the
// answer to "What will your team use first?" pulls its step to the top; it
// can be hidden; it hides itself once a library, the team and the
// equipment are in. Admins only. Today puts it after Ask on a phone; on a
// wide screen under the ring, or with a row of cards showing in a row of
// its own above the map (components/home/besideAsk). In a wide box its
// steps run in two columns.

import React from "react";
import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { sharedLoad, lastLoaded } from "@/lib/warmLoads";
import { setupCountsKey, loadSetupCounts, type SetupCounts } from "@/lib/dashboard/homeLoads";

type First = "documents" | "requests" | "equipment";
interface Step { key: string; label: string; href: string; done: boolean }

// The old setup list's keys, so a list someone hid stays hidden and an
// answered question stays answered.
const DISMISS_KEY = "mfg-os.setup-checklist.dismissed";
const FIRST_KEY = "mfg-os.setup-checklist.first";

const FIRST: Array<{ key: First; label: string; step: string }> = [
  { key: "documents", label: "Drawings and documents", step: "library" },
  { key: "requests", label: "Drafting requests", step: "request" },
  { key: "equipment", label: "Equipment and plot plans", step: "scope" },
];

function readLocal(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key: string, v: string) {
  try { localStorage.setItem(key, v); } catch { /* private mode: it asks again next time */ }
}

/** Whether the card has anything to show (Today lays out around it). */
export function useSetupSteps() {
  const { activeOrgId, activeRole, uid } = useRole();
  const isAdmin = activeRole === "Admin" || activeRole === "DocCtrl";
  const [dismissed, setDismissed] = React.useState(() => typeof window === "undefined" || readLocal(DISMISS_KEY) === "1");
  const [first, setFirstState] = React.useState<First | null>(null);
  React.useEffect(() => {
    if (!activeOrgId) return;
    const v = readLocal(`${FIRST_KEY}.${activeOrgId}`);
    setFirstState(FIRST.some((f) => f.key === v) ? (v as First) : null);
  }, [activeOrgId]);

  const countsKey = activeOrgId && isAdmin ? setupCountsKey(activeOrgId, uid ?? null) : null;
  const [got, setGot] = React.useState<{ key: string; v: SetupCounts } | null>(null);
  // The key whose read failed: the wait for it is over (no card, no held room).
  const [countsFailed, setCountsFailed] = React.useState<string | null>(null);
  const counts = got && got.key === countsKey ? got.v : lastLoaded<SetupCounts>(countsKey);
  React.useEffect(() => {
    if (!activeOrgId || !countsKey) return;
    let alive = true;
    void sharedLoad(countsKey, () => loadSetupCounts(activeOrgId), { maxAgeMs: 1500 })
      .then((v) => { if (alive) setGot({ key: countsKey, v }); }, () => { if (alive) setCountsFailed(countsKey); });
    return () => { alive = false; };
  }, [activeOrgId, countsKey]);

  const steps: Step[] | null = React.useMemo(() => counts ? [
    { key: "library", label: "Create your first library", href: "/admin/libraries", done: counts.libs > 0 },
    { key: "team", label: "Add your team", href: "/admin/users", done: counts.members > 1 },
    { key: "scope", label: "Register the equipment", href: "/admin/assets", done: counts.assets > 0 },
    { key: "plot", label: "Add a plot plan", href: "/plot-plans", done: counts.plots > 0 },
    { key: "request", label: "Raise the first drafting request", href: "/requests", done: counts.tickets > 0 },
  ] : null, [counts]);

  const essentialsDone = !!steps && steps.filter((s) => ["library", "team", "scope"].includes(s.key)).every((s) => s.done);
  const show = isAdmin && !dismissed && !!steps && !essentialsDone;

  return {
    show,
    // Still reading the counts that decide whether it shows (Today holds
    // the room the card took last time meanwhile).
    pending: isAdmin && !dismissed && !steps && !!countsKey && countsFailed !== countsKey,
    steps,
    first,
    setFirst: (f: First | null) => { if (f && activeOrgId) writeLocal(`${FIRST_KEY}.${activeOrgId}`, f); setFirstState(f); },
    dismiss: () => { writeLocal(DISMISS_KEY, "1"); setDismissed(true); },
  };
}

export type SetupState = ReturnType<typeof useSetupSteps>;

export default function SetupCard({ setup }: { setup: SetupState }) {
  const { show, steps, first, setFirst, dismiss } = setup;
  if (!show || !steps) return null;

  const pulled = FIRST.find((f) => f.key === first)?.step;
  const ordered = [...steps].sort((a, b) => Number(b.key === pulled) - Number(a.key === pulled));
  // Step 1 is the workspace itself: already done.
  const all: Step[] = [{ key: "workspace", label: "Create the workspace", href: "", done: true }, ...ordered];
  const doneCount = all.filter((s) => s.done).length;
  const next = all.find((s) => !s.done);

  return (
    <section aria-labelledby="today-setup-h" className="@container/setup rounded-panel border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <h2 id="today-setup-h" className="font-display text-section font-semibold">Finish setting up</h2>
        <span className="ml-auto text-body text-[var(--color-text-muted)] tabular-nums whitespace-nowrap">{doneCount} of {all.length} done</span>
        <button type="button" onClick={dismiss} aria-label="Hide setup steps"
          className="ui-press -mr-2 h-11 md:h-9 px-2 rounded-lg text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
          Hide
        </button>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-[var(--color-surface-2)] overflow-hidden" role="progressbar" aria-label="Setup" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={doneCount}>
        <div className="ui-grow h-full rounded-full bg-[var(--state-released)]" style={{ width: `${(doneCount / all.length) * 100}%` }} />
      </div>

      {!first ? (
        <fieldset className="mt-4">
          <legend className="text-reading font-medium">What will your team use first?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {FIRST.map((f) => (
              <button key={f.key} type="button" onClick={() => setFirst(f.key)}
                className="ui-press h-11 md:h-10 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium hover:bg-[var(--color-surface-2)] transition-colors">
                {f.label}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}

      {/* In a wide card on Today's wide layout (under the ring, or in a
          row of its own) the steps read down two columns, so the card
          isn't a long thin list. One column of page keeps the one list. */}
      <ol className="mt-3 -mx-2 @min-[60rem]/today:@min-[36rem]/setup:grid @min-[60rem]/today:@min-[36rem]/setup:grid-flow-col @min-[60rem]/today:@min-[36rem]/setup:auto-cols-fr @min-[60rem]/today:@min-[36rem]/setup:gap-x-6" style={{ gridTemplateRows: `repeat(${Math.ceil(all.length / 2)}, auto)` }}>
        {all.map((s) => {
          const isNext = s === next;
          const body = (
            <>
              {s.done
                ? <span className="w-5 h-5 shrink-0 grid place-items-center rounded-full bg-[var(--state-released)] text-white"><Check aria-hidden className="w-3.5 h-3.5" /></span>
                : <span aria-hidden className={`w-5 h-5 shrink-0 rounded-full border-2 ${isNext ? "border-[var(--color-text)]" : "border-[var(--color-border-strong)]"}`} />}
              <span className="sr-only">{s.done ? "Done:" : "To do:"}</span>
              <span className={`min-w-0 flex-1 text-reading ${s.done ? "text-[var(--color-text-muted)]" : isNext ? "font-medium" : ""}`}>{s.label}</span>
              {isNext && <span className="shrink-0 text-body font-medium text-[var(--color-text-muted)]">Next</span>}
              {!s.done && <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />}
            </>
          );
          return (
            <li key={s.key}>
              {s.done || !s.href
                ? <div className="flex items-center gap-3 px-2 py-2">{body}</div>
                : <Link href={s.href} aria-current={isNext ? "step" : undefined} className="flex items-center gap-3 px-2 min-h-11 md:min-h-10 rounded-lg hover:bg-[var(--color-surface-2)] transition-colors">{body}</Link>}
            </li>
          );
        })}
      </ol>
      {first && (
        <p className="mt-2 text-body text-[var(--color-text-muted)]">
          Starting with {FIRST.find((f) => f.key === first)?.label.toLowerCase()}.{" "}
          <button type="button" onClick={() => setFirst(null)} className="inline-flex items-center min-h-11 md:min-h-0 font-medium text-[var(--color-accent-text)] hover:underline">Change</button>
        </p>
      )}
    </section>
  );
}
