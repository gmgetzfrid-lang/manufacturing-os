"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { NOTICES_ARRIVED, type ArrivedNotice } from "@/hooks/useTicketNotifications";
import { isPhoneNow } from "@/hooks/useIsMobile";
import { useInboxBadge } from "@/hooks/useInboxBadge";
import { markRead } from "@/lib/inAppNotifications";
import { useToast } from "./ToastProvider";

export function NotificationListener() {
  const { showToast } = useToast();
  const router = useRouter();
  // The app's icon (installed on a phone or a computer) carries the same
  // number as the bell: what is waiting on you.
  const { decisions } = useInboxBadge();
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!nav.setAppBadge) return;
    const done = decisions > 0 ? nav.setAppBadge(decisions) : nav.clearAppBadge?.();
    void done?.catch(() => { /* not installed, or not allowed: nothing to do */ });
  }, [decisions]);
  // Checkout chat and lock hand-overs reach the people in that checkout as
  // notices of their own (lib/activityThread, lib/checkoutEpisodes), so they
  // pop up below like any other. Dec 10: every line of every checkout used
  // to pop up for the whole workspace.

  // A notice that just arrived pops up once, from the same feed as the bell
  // (hooks/useTicketNotifications), so the toast and the bell never
  // disagree and a missed live push still shows (the feed catches up).
  // Daily round-ups stay on the bell only. More than three at once is one
  // line, not a wall of pop-ups; a phone shows one and counts the rest (three
  // covered the lower half of its screen).
  useEffect(() => {
    // What arrived while the tab was out of view. It used to pop up and
    // expire unseen; now it waits and shows when the tab is looked at again.
    let held: ArrivedNotice[] = [];
    // Hears a notice arrive, and the tab come back into view.
    const on = (e: Event) => {
      const got = e.type === NOTICES_ARRIVED
        ? ((e as CustomEvent<{ notices?: ArrivedNotice[] }>).detail?.notices ?? []).filter((n) => !QUIET_KINDS.has(n.row.kind))
        : [];
      if (document.hidden) { held.push(...got); return; }
      // On a phone, or for what waited: one pop-up and a count of the rest,
      // what waits on a decision first.
      const one = held.length > 0 || isPhoneNow();
      const all = [...held, ...got];
      held = [];
      if (all.length === 0) return;
      const list = one ? [...all].sort((a, b) => Number(b.decision) - Number(a.decision)) : all;
      const shown = one ? list.slice(0, 1) : list.length > 3 ? list.slice(0, 2) : list;
      for (const n of shown) {
        showToast({
          type: n.decision ? "warning" : "info",
          title: n.row.title,
          message: n.row.body ?? "",
          clamp: true,
          duration: n.decision ? 10_000 : 6_000,
          // Open reads the notice, as opening it from the bell does. A scan
          // to review stays until someone accepts or rejects it.
          action: {
            label: "Open",
            onClick: () => {
              if (n.row.kind !== "package_return") void markRead(n.row.id).catch(() => undefined);
              router.push(n.link);
            },
          },
        });
      }
      if (list.length > shown.length) {
        const more = list.length - shown.length;
        showToast({
          type: "info",
          title: `${more} more new notice${more === 1 ? "" : "s"}`,
          message: "They're on the bell.",
          duration: 6_000,
          action: { label: "Open", onClick: () => router.push("/inbox") },
        });
      }
    };
    window.addEventListener(NOTICES_ARRIVED, on);
    document.addEventListener("visibilitychange", on);
    return () => {
      window.removeEventListener(NOTICES_ARRIVED, on);
      document.removeEventListener("visibilitychange", on);
    };
  }, [showToast, router]);

  return null;
}

/** Round-ups sent on a timer: the bell has them, no pop-up. */
const QUIET_KINDS: ReadonlySet<string> = new Set(["morning_digest", "task_overdue_digest", "retention_eligible", "access_recert_due"]);
