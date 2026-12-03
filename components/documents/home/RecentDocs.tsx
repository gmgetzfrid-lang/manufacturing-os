"use client";

// RecentDocs - the drawings and documents you opened last, as cards with
// their real first page (or the file type when there is none to draw), the
// number, rev and when you opened it. Before you've opened any, the ones
// changed last. A card opens the document right here in the app's own
// full-size viewer (DocInPlace, the same as from a search); a new tab or a
// long press still follows its link into the library.

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Lock } from "lucide-react";
import { lastLoaded, keepLoaded } from "@/lib/warmLoads";
import { prefetchDocById } from "@/lib/docOpen";
import { logFileView } from "@/lib/audit";
import { warmViewer } from "@/components/viewers/warmViewer";
import { Skeleton } from "@/components/ui/Skeleton";
import DocInPlace from "@/components/documents/DocInPlace";
import DocCover from "./DocCover";
import { loadRecentDocs, type HomeDoc, type RecentDocs as Recent } from "./docsHomeData";
import { openedWords } from "./docsHomeWords";

/** Two across on a phone, more on a wider screen (six cards, eight from a
 *  laptop up: whole rows, nothing scrolls sideways). */
const deck = "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 [&>li:nth-child(n+7)]:max-lg:hidden";

function RecentSkeleton() {
  return (
    <ul className={deck} aria-label="Loading your recent documents">
      {Array.from({ length: 4 }, (_, i) => (
        <li key={i} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5">
          <Skeleton className="aspect-[4/3] w-full !rounded-md" />
          <div className="px-1.5 pt-2.5 pb-1.5 space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3.5 w-3/4" /></div>
        </li>
      ))}
    </ul>
  );
}

export default function RecentDocs({ orgId, uid, userEmail, role, refreshKey = 0 }: {
  orgId: string;
  uid: string;
  userEmail: string | null;
  role: string;
  refreshKey?: number;
}) {
  const key = `docs-home:recent:${orgId}|${uid}|${role}`;
  const [recent, setRecent] = useState<Recent | null>(() => lastLoaded<Recent>(key) ?? null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<HomeDoc | null>(null);

  useEffect(() => {
    let alive = true;
    loadRecentDocs(orgId, uid)
      .then((r) => { if (!alive) return; keepLoaded(key, r); setRecent(r); setFailed(false); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [orgId, uid, key, refreshKey]);

  const openDoc = useCallback((d: HomeDoc, e: React.MouseEvent<HTMLAnchorElement>) => {
    // A new tab, a new window, a download: the link does its own thing.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setOpen(d);
    // The full-size viewer doesn't record the view itself (the side
    // panel's preview does): recorded here, so it is in your history.
    void logFileView({ orgId, fileId: d.id, fileName: d.title || d.number, userId: uid, userEmail: userEmail || "unknown", userRole: role })
      .catch(() => undefined);
  }, [orgId, uid, userEmail, role]);

  // Closed: the card you just opened moves to the front.
  const closeDoc = useCallback(() => {
    const d = open;
    setOpen(null);
    // (A "changed lately" list stays in its order: the next visit lists
    // what you opened.)
    if (!d || recent?.kind !== "opened") return;
    const next: Recent = { kind: "opened", items: [{ ...d, at: new Date().toISOString() }, ...recent.items.filter((x) => x.id !== d.id)] };
    setRecent(next);
    keepLoaded(key, next);
  }, [open, recent, key]);

  const warm = (id: string) => { prefetchDocById(id); warmViewer(); };

  if (!recent) {
    if (failed) return null;
    return (
      <section aria-labelledby="docs-recent-h">
        <h2 id="docs-recent-h" className="mb-3 font-display text-section leading-tight font-semibold text-[var(--color-heading)]">Recent</h2>
        <RecentSkeleton />
      </section>
    );
  }
  if (recent.items.length === 0) return null;
  const opened = recent.kind === "opened";

  return (
    <section aria-labelledby="docs-recent-h">
      <h2 id="docs-recent-h" className="flex items-baseline gap-2 mb-3 font-display text-section leading-tight font-semibold text-[var(--color-heading)]">
        Recent
        <span className="font-sans text-body font-normal text-[var(--color-text-muted)]">{opened ? "Opened by you" : "Changed lately"}</span>
      </h2>
      <ul className={`${deck} ui-stagger`}>
        {recent.items.map((d) => {
          const mine = d.checkedOutBy === uid;
          const out = !d.checkedOutBy ? "" : mine ? "Out to you" : d.checkedOutByName ? `Out to ${d.checkedOutByName}` : "Checked out";
          const when = opened ? openedWords(d.at, "Opened") : openedWords(d.at, "Changed");
          const facts = [d.rev ? `Rev ${d.rev}` : "", d.sheet ? `Sheet ${d.sheet}` : ""].filter(Boolean).join(" · ");
          const href = d.libraryId ? `/documents/${d.libraryId}?doc=${d.id}` : `/documents?q=${encodeURIComponent(d.number)}`;
          return (
            <li key={d.id} className="group relative min-w-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] ui-spot ui-lift">
              <Link href={href} prefetch={false} onClick={(e) => openDoc(d, e)}
                onPointerEnter={() => warm(d.id)} onFocus={() => warm(d.id)}
                title={d.title ? `${d.number}: ${d.title}` : d.number}
                className="ui-press block h-full rounded-xl p-1.5">
                <span className="relative block aspect-[4/3] rounded-md overflow-hidden border border-[var(--color-border)]">
                  <span className="absolute inset-0 transition-transform duration-300 ease-out motion-safe:group-hover:scale-[1.03]">
                    <DocCover filePath={d.filePath} fileType={d.fileType} />
                  </span>
                  {out && (
                    <span title={mine ? "Checked out to you" : `Checked out${d.checkedOutByName ? ` by ${d.checkedOutByName}` : ""}`}
                      className="absolute left-1.5 top-1.5 max-w-[calc(100%-12px)] inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-0.5 text-caption font-medium text-[var(--color-text)] shadow-[var(--shadow-control)]">
                      <Lock aria-hidden className={`w-3 h-3 shrink-0 ${mine ? "text-[var(--color-accent-text)]" : "text-[var(--state-held)]"}`} />
                      <span className="truncate">{out}</span>
                    </span>
                  )}
                </span>
                <span className="block px-1.5 pt-2 pb-1">
                  <span className="ui-id block truncate text-reading group-hover:text-[var(--color-accent-text)]">{d.number}</span>
                  {d.title && <span className="block truncate text-body text-[var(--color-text)]">{d.title}</span>}
                  {facts && <span className="block truncate text-body text-[var(--color-text-muted)] tabular-nums">{facts}</span>}
                  {when && <span className="block truncate text-body text-[var(--color-text-faint)] tabular-nums">{when}</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {open && <DocInPlace docId={open.id} onClose={closeDoc} />}
    </section>
  );
}
