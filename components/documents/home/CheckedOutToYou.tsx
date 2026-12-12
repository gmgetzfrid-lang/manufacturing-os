"use client";

// CheckedOutToYou - what you have checked out, each with a ring for the
// time left until it is due back (full and red once it's late), and the
// app's own Check in right there (CheckoutFlowModal: the same check-in as
// in the library, with its outcomes and the new revision). Nothing at all
// when you have nothing out: a zero isn't news on this page.

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { lastLoaded, keepLoaded } from "@/lib/warmLoads";
import { roomLastTime, keepRoom } from "@/lib/roomLastTime";
import { docRecordFromRow, DOC_LIST_COLUMNS } from "@/lib/docRecord";
import { canPublishOnLibrary } from "@/lib/permissions";
import { getMyTeamIds } from "@/lib/teams";
import { friendlyError } from "@/lib/friendlyError";
import { ProgressRing } from "@/components/ui/Rings";
import { heroQuiet } from "@/components/ui/PageHero";
import CheckoutFlowModal from "@/components/documents/CheckoutFlowModal";
import type { AccessControl, DocumentRecord, Role } from "@/types/schema";
import { loadMyCheckouts, type MyCheckout } from "./docsHomeData";
import { checkoutClock } from "./docsHomeWords";

const RING: Record<string, string> = {
  ok: "var(--state-released)",
  soon: "var(--state-held)",
  late: "var(--state-overdue)",
  none: "var(--color-text-faint)",
};

/** How many show before "and N more". */
const SHOWN = 6;

export default function CheckedOutToYou({ orgId, uid, userEmail, role, libraryAcl, refreshKey = 0 }: {
  orgId: string;
  uid: string;
  userEmail: string | null;
  role: Role;
  /** A library's access rules (who may publish a new revision at check-in). */
  libraryAcl: (libraryId: string) => AccessControl | undefined;
  /** Bumped by the page's Refresh. */
  refreshKey?: number;
}) {
  const key = `docs-home:checkouts:${orgId}|${uid}`;
  const [rows, setRows] = useState<MyCheckout[] | null>(() => lastLoaded<MyCheckout[]>(key) ?? null);
  // Rows just checked in fold away before they go.
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flow, setFlow] = useState<{ doc: DocumentRecord; canPublish: boolean; folderPath: string[] } | null>(null);
  const teams = useRef<Promise<string[]> | null>(null);

  // The room this section took last time on this device (lib/roomLastTime),
  // held while the first read is out: it sits above the libraries, and on
  // a fresh page load it used to land late and push them down the screen.
  const roomKey = `docs-out:${orgId}:${uid}`;
  const [held] = useState(() => roomLastTime(roomKey)?.out ?? 0);
  const [read, setRead] = useState(false);
  const box = useRef<HTMLElement | null>(null);

  const shownRows = useRef(rows);
  useEffect(() => { shownRows.current = rows; }, [rows]);
  const load = useCallback(async () => {
    try {
      const next = await loadMyCheckouts(orgId, uid);
      keepLoaded(key, next);
      const cur = shownRows.current ?? [];
      const gone = cur.filter((r) => !next.some((n) => n.sessionId === r.sessionId));
      if (gone.length === 0 || cur.length === 0) { setRows(next); return; }
      // The ones just checked in fold away first, then the list settles.
      setLeaving(new Set(gone.map((g) => g.sessionId)));
      window.setTimeout(() => { setLeaving(new Set()); setRows(next); }, 220);
    } catch { /* quiet: the section just doesn't show */ }
    finally { setRead(true); }
  }, [orgId, uid, key]);

  // Once read, the room it takes now is kept for next time (none when
  // nothing is checked out). Not while rows fold away, and not after a
  // read that failed with nothing to show (rows still null).
  useEffect(() => {
    if (!read || !rows || leaving.size > 0) return;
    keepRoom(roomKey, { out: rows.length ? box.current?.offsetHeight ?? 0 : 0 });
  }, [read, rows, leaving, roomKey]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const checkIn = async (c: MyCheckout) => {
    setOpening(c.sessionId);
    setError(null);
    try {
      const { data, error: e } = await supabase.from("documents").select(DOC_LIST_COLUMNS).eq("id", c.documentId).maybeSingle();
      if (e) throw e;
      if (!data) throw new Error("The document couldn't be found. It may have been moved or archived.");
      const doc = docRecordFromRow(data as unknown as Record<string, unknown>);
      // Its folder's names, so a revision published at check-in is filed
      // with the document's other revisions.
      let folderPath: string[] = [];
      if (doc.collectionId) {
        const { data: f } = await supabase.from("collections").select("name, path_names").eq("id", doc.collectionId).maybeSingle();
        const row = f as { name?: string | null; path_names?: string[] | null } | null;
        if (row) folderPath = [...(row.path_names ?? []), row.name ?? ""].filter(Boolean) as string[];
      }
      teams.current ??= getMyTeamIds(uid).catch(() => []);
      const teamIds = await teams.current;
      const libId = doc.libraryId || c.libraryId || "";
      const canPublish = canPublishOnLibrary({ principal: { uid, role, orgId, teamIds }, libraryAcl: libraryAcl(libId) });
      setFlow({ doc, canPublish, folderPath });
    } catch (e) {
      setError(`${c.number} didn't open for check-in. ${friendlyError(e)}`);
    } finally {
      setOpening(null);
    }
  };

  if (!rows || rows.length === 0) {
    // Still reading, and it took room last time: the same room, as an outline.
    if (!read && held > 0) return <div aria-hidden className="ui-skeleton rounded-xl" style={{ height: held }} />;
    return null;
  }

  const shown = rows.slice(0, SHOWN);
  return (
    <section ref={box} aria-labelledby="docs-out-h">
      <h2 id="docs-out-h" className="flex items-baseline gap-2 mb-3 font-display text-section leading-tight font-semibold text-[var(--color-heading)]">
        Checked out to you
        {rows.length > 1 && <span className="font-sans text-body font-normal tabular-nums text-[var(--color-text-muted)]">{rows.length}</span>}
      </h2>
      {error && <p role="alert" className="mb-2 text-body font-medium text-[var(--state-overdue-text)]">{error}</p>}
      <ul className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] py-1 ui-stagger">
        {shown.map((c) => {
          const k = checkoutClock(c);
          const going = leaving.has(c.sessionId);
          const href = c.libraryId ? `/documents/${c.libraryId}?doc=${c.documentId}` : "/checkouts";
          return (
            <li key={c.sessionId}
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${going ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`}>
              <div className="min-h-0 overflow-hidden">
                <div className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3">
                  <ProgressRing value={k.tone === "none" ? 0 : k.left} max={k.tone === "none" ? 1 : k.total} size={44} stroke={4}
                    color={RING[k.tone]} label={k.label}>
                    <span className={k.tone === "late" ? "text-[var(--state-overdue-text)]" : k.tone === "none" ? "text-[var(--color-text-muted)] font-semibold" : "text-[var(--color-text)]"}>{k.center}</span>
                  </ProgressRing>
                  <Link href={href} className="group min-w-0" title={c.purpose ? `Why: ${c.purpose}` : undefined}>
                    <span className="flex items-baseline gap-1.5 min-w-0">
                      <span className="ui-id truncate text-reading group-hover:text-[var(--color-accent-text)] group-hover:underline underline-offset-2">{c.number}</span>
                      {c.rev && <span className="shrink-0 text-body text-[var(--color-text-muted)]">Rev {c.rev}</span>}
                    </span>
                    {c.title && <span className="block truncate text-body text-[var(--color-text)]">{c.title}</span>}
                    <span className={`block line-clamp-2 text-body ${k.tone === "late" ? "font-medium text-[var(--state-overdue-text)]" : "text-[var(--color-text-muted)]"}`}>{k.words}</span>
                  </Link>
                  <button type="button" onClick={() => void checkIn(c)} disabled={opening === c.sessionId}
                    className={`${heroQuiet} col-start-2 sm:col-start-3 justify-self-start sm:justify-self-end min-w-[104px]`}>
                    {opening === c.sessionId ? <><Loader2 aria-hidden className="w-4 h-4 motion-safe:animate-spin" />Opening</> : "Check in"}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN && (
        <p className="mt-2 text-body text-[var(--color-text-muted)]">
          And {rows.length - SHOWN} more.{" "}
          <Link href="/checkouts" className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">See all checkouts</Link>
        </p>
      )}
      {/* Drawn on the page itself, so it covers the whole screen however
          far down the page this list is. */}
      {flow && typeof document !== "undefined" && createPortal(
        <CheckoutFlowModal
          isOpen
          onClose={() => { setFlow(null); void load(); }}
          document={flow.doc}
          currentUser={{ uid, email: userEmail, role }}
          canPublish={flow.canPublish}
          folderPath={flow.folderPath}
        />,
        document.body,
      )}
    </section>
  );
}
