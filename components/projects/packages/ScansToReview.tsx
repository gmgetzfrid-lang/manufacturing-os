"use client";

// ScansToReview - scans sent back from the field (a package's QR or a
// contractor's returns link) waiting on the project team, said at the top
// of the project on every tab, with the button that opens the first one
// in the viewer (Accept or Reject there). Read from the packages
// themselves, so it says what's really waiting, whoever was told.

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { heroPrimary, heroQuiet } from "@/components/ui/PageHero";
import { loadPackages, packagesKept, PACKAGES_CHANGED, type PendingReturn, type ProjectPackages } from "@/lib/woPackages";
import { lastLoaded } from "@/lib/warmLoads";

export interface ScanWaiting { key: string; wos: string[]; equipment: string; x: PendingReturn }

/** Every scan waiting on this project's packages, oldest first (the one
 *  that's waited longest is the one to open). Empty for someone who
 *  can't accept them. */
function waitingIn(all: ProjectPackages | null | undefined): ScanWaiting[] {
  const out: ScanWaiting[] = [];
  for (const p of Object.values(all?.packages ?? {})) {
    if (!p || p.status === "filed") continue;
    for (const x of p.pending ?? []) out.push({ key: p.key, wos: p.wos ?? [], equipment: p.equipment ?? "", x });
  }
  return out.sort((a, b) => a.x.at.localeCompare(b.x.at));
}

export function useScansToReview(orgId: string | null | undefined, projectId: string | null | undefined, enabled: boolean): ScanWaiting[] {
  const [got, setGot] = useState<{ key: string; scans: ScanWaiting[] } | null>(null);
  const key = enabled && orgId && projectId ? packagesKept(orgId, projectId) : null;
  // The packages read earlier in this sign-in say what was waiting, at once
  // (the card doesn't land late above the tabs); read afresh below.
  const before = useMemo(() => (key ? waitingIn(lastLoaded<ProjectPackages>(key)) : []), [key]);
  useEffect(() => {
    if (!enabled || !orgId || !projectId) return;
    let live = true;
    const k = packagesKept(orgId, projectId);
    const load = () => {
      void loadPackages(orgId, projectId).then((all) => {
        if (live) setGot({ key: k, scans: waitingIn(all) });
      }, () => undefined);
    };
    load();
    const on = (e: Event) => { if ((e as CustomEvent<{ projectId?: string }>).detail?.projectId === projectId) load(); };
    // Back to this tab: a scan may have come in meanwhile.
    const seen = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener(PACKAGES_CHANGED, on);
    document.addEventListener("visibilitychange", seen);
    return () => { live = false; window.removeEventListener(PACKAGES_CHANGED, on); document.removeEventListener("visibilitychange", seen); };
  }, [orgId, projectId, enabled]);
  return !key ? [] : got && got.key === key ? got.scans : before;
}

/** The address that opens one waiting scan in its package. */
export const scanHref = (projectId: string, s: ScanWaiting) =>
  `/projects/${projectId}?${new URLSearchParams({ tab: "plan", package: s.key, review: s.x.id }).toString()}`;

const timeOf = (iso: string, tz?: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const woOf = (s: ScanWaiting) => (s.wos.length ? `WO ${s.wos.join(", ")}` : s.equipment);
const what = (s: ScanWaiting) => (s.x.itemId === "add" ? `New document: ${s.x.title}` : `Signed ${s.x.title}`);

export default function ScansToReviewCard({ scans, projectId, tz, accent, className = "" }: {
  scans: ScanWaiting[]; projectId: string; tz?: string;
  /** The screen's one main button (the Plan tab, where it stands in for the next step). */
  accent: boolean;
  className?: string;
}) {
  const router = useRouter();
  if (!scans.length) return null;
  const [first, ...rest] = scans;
  const open = (s: ScanWaiting) => router.push(scanHref(projectId, s), { scroll: false });
  return (
    <section aria-label="Scans to review" className={`grid gap-3 rounded-2xl p-4 border border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_10%,var(--color-surface))] ${className}`}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="flex items-start gap-3 min-w-0">
          <span aria-hidden className="shrink-0 grid place-items-center w-[52px] h-[52px] rounded-full bg-[var(--color-surface)] text-[var(--state-held-text)]">
            <PackageCheck className="w-6 h-6" />
          </span>
          <div className="min-w-0 self-center">
            <h2 className="font-display text-section font-semibold leading-tight text-[var(--color-text)]">
              {scans.length === 1 ? "A scan to review" : `${scans.length} scans to review`}
            </h2>
            <p className="mt-1 text-body leading-snug text-[var(--color-text-muted)] max-w-[72ch] [overflow-wrap:anywhere]">
              {what(first)} for {woOf(first)}, sent by {first.x.from.name} ({first.x.from.company}) {timeOf(first.x.at, tz)}. Open it, check it, then Accept or Reject. Nothing changes in the package until you accept it.
            </p>
          </div>
        </div>
        <button type="button" onClick={() => open(first)} className={`${accent ? heroPrimary : heroQuiet} max-sm:w-full`}>
          {scans.length === 1 ? "Review it" : "Review the first"}
        </button>
      </div>
      {rest.length > 0 && (
        <ul className="grid gap-1 sm:pl-[64px]">
          {rest.slice(0, 4).map((s) => (
            <li key={s.x.id}>
              <button type="button" onClick={() => open(s)}
                className="ui-press w-full text-left flex flex-wrap items-baseline gap-x-2 min-h-10 pointer-coarse:min-h-11 px-3 py-2 rounded-lg bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)]">
                <span className="font-medium text-body text-[var(--color-accent-text)]">{what(s)}</span>
                <span className="text-caption text-[var(--color-text-muted)]">{woOf(s)} · {s.x.from.name} · {timeOf(s.x.at, tz)}</span>
              </button>
            </li>
          ))}
          {rest.length > 4 && <li className="px-3 text-caption text-[var(--color-text-muted)]">And {rest.length - 4} more: each package lists its own under Waiting for your review.</li>}
        </ul>
      )}
    </section>
  );
}
