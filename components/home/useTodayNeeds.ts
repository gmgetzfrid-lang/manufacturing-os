"use client";

// Today's view of what needs you: the Inbox's own feed (useInboxFeed, on
// the bell's useTicketNotifications), so the ring, the Inbox and its tab
// never disagree, and Later and Mark read mean the same thing in both
// places:
//  - Later: off the list until the next morning (8:00 AM) on this
//    browser, the same shelf as the Inbox's Later; Undo brings it back.
//  - Mark read (news only): it leaves at once; Undo puts it back unread.
// Split into the ring's three parts (late, your turn, news), with the one
// to do first and the ones after it.

import { useCallback } from "react";
import { useRole } from "@/components/providers/RoleContext";
import { useTicketNotifications, attentionKey, type AttentionLoad } from "@/hooks/useTicketNotifications";
import { useInboxFeed } from "@/components/cockpit/InboxFeed";
import type { NeedsRow } from "@/components/cockpit/needsYou";
import { lastLoaded } from "@/lib/warmLoads";
import { whoOf, type NeedGroup, type Who } from "./needs";

export interface TodayNeeds {
  rows: NeedsRow[];
  counts: Record<NeedGroup, number>;
  total: number;
  /** The one to do first: late or waiting on you. Null when only news. */
  first: NeedsRow | null;
  /** The ones after it, in order. */
  next: NeedsRow[];
  /** Rows folding away this moment (put off, or marked read). */
  leaving: ReadonlySet<string>;
  loading: boolean;
  loadError: string | null;
  who: (r: NeedsRow) => Who | null;
  /** Put it off until the morning (its toast offers Undo). */
  later: (r: NeedsRow) => void;
  /** Mark a news item read (its toast offers Undo). */
  markRead: (r: NeedsRow) => void;
  /** Opening an item counts as reading it (as in the Inbox and the bell). */
  opened: (r: NeedsRow) => void;
}

export function useTodayNeeds(): TodayNeeds {
  const { uid, roles, activeOrgId } = useRole();
  const src = useTicketNotifications();
  const feed = useInboxFeed(src.items, { orgId: activeOrgId, uid, markRead: src.markRead, markAllRead: src.markAllRead });
  // The feed's own load, for who sent each item.
  const load = lastLoaded<AttentionLoad>(uid && activeOrgId ? attentionKey(activeOrgId, uid, roles) : null);

  const rows = feed.rows;
  const first = rows.find((r) => r.overdue || r.yourTurn) ?? null;
  const next = rows.filter((r) => r !== first);
  const who = useCallback((r: NeedsRow) => whoOf(r, load, uid), [load, uid]);

  return {
    rows, counts: feed.counts, total: feed.total, first, next, leaving: feed.leaving,
    loading: src.loading,
    loadError: src.loadError,
    who,
    later: feed.putOff,
    markRead: feed.markRowRead,
    opened: feed.opened,
  };
}
