"use client";
// useInboxBadge: the one rule for the badge on everything that opens the
// Inbox (the top bar's bell, the phone's Inbox tab), so they never show
// different numbers:
//   * a red number only for what waits on your decision
//   * none waiting but news since you last looked: a dot, never both
//   * while the feed reloads the number holds; it never flashes to 0
import { useMemo, useState } from "react";
import { useTicketNotifications } from "@/hooks/useTicketNotifications";
import { useNotificationsSeen } from "@/components/notifications/seen";
import { buildNeeds, needsFacts } from "@/components/cockpit/needsYou";
import { isNewSince } from "@/components/cockpit/NeedsTable";

export function useInboxBadge() {
  const { items, loading } = useTicketNotifications();
  const { seenAt } = useNotificationsSeen();
  const rows = useMemo(() => buildNeeds(items), [items]);
  const facts = needsFacts(rows);
  const [held, setHeld] = useState(0);
  if (!loading && held !== facts.yourTurn) setHeld(facts.yourTurn);
  const decisions = loading ? Math.max(held, facts.yourTurn) : facts.yourTurn;
  const changed = decisions === 0 && rows.some((r) => !r.yourTurn && isNewSince(r, seenAt ?? 0));
  return { rows, facts, decisions, changed };
}
