"use client";
// useInboxBadge: the one rule for the badge on everything that opens the
// Inbox (the top bar's bell, the phone's Inbox tab), so they never show
// different numbers, and the same number as the middle of the Home and
// Inbox rings:
//   * a red number for what needs you: late, or waiting on your decision
//     (needsYouNow), leaving out what you put off until the morning
//   * none of those but news since you last looked: a dot, never both
//   * while the feed reloads the number holds; it never flashes to 0
import { useEffect, useMemo, useState } from "react";
import { useTicketNotifications } from "@/hooks/useTicketNotifications";
import { useNotificationsSeen } from "@/components/notifications/seen";
import { useRole } from "@/components/providers/RoleContext";
import { buildNeeds, needsFacts, needsYouNow } from "@/components/cockpit/needsYou";
import { isNewSince } from "@/components/cockpit/NeedsTable";
import { LATER_EVENT, readLater } from "@/components/cockpit/inboxKinds";

export function useInboxBadge() {
  const { items, loading } = useTicketNotifications();
  const { seenAt } = useNotificationsSeen();
  const { uid, activeOrgId } = useRole();
  const rows = useMemo(() => buildNeeds(items), [items]);
  const facts = needsFacts(rows);
  // Put off with Later (in the Inbox or on Home): off the count until its
  // morning, the same as the list.
  const [shelfTick, setShelfTick] = useState(0);
  useEffect(() => {
    const bump = () => setShelfTick((t) => t + 1);
    window.addEventListener(LATER_EVENT, bump);
    window.addEventListener("storage", bump);
    // A put-off item comes back on its own in the morning.
    const t = window.setInterval(bump, 5 * 60_000);
    return () => { window.removeEventListener(LATER_EVENT, bump); window.removeEventListener("storage", bump); window.clearInterval(t); };
  }, []);
  const live = useMemo(() => {
    void shelfTick;
    const later = readLater(activeOrgId, uid);
    return rows.filter((r) => !later[r.key]);
  }, [rows, activeOrgId, uid, shelfTick]);
  const now = live.filter(needsYouNow).length;
  const [held, setHeld] = useState(0);
  if (!loading && held !== now) setHeld(now);
  const decisions = loading ? Math.max(held, now) : now;
  const changed = decisions === 0 && live.some((r) => !needsYouNow(r) && isNewSince(r, seenAt ?? 0));
  return { rows, facts, decisions, changed };
}
