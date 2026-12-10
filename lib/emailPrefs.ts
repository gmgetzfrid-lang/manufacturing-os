// lib/emailPrefs.ts - whether someone wants an email for an event, by their
// own settings (notification_preferences; no row: everything on).
//
// Checked where the email is sent (app/api/notifications/send-queued, with
// the service role), not only where it's queued: the browser that queues a
// row can't read someone else's settings, so that check always said "send"
// (Dec 10: opt-outs were ignored).

export function emailWanted(prefs: Record<string, unknown> | null | undefined, eventType: string): boolean {
  if (!prefs) return true;
  if (prefs.email_enabled === false) return false;
  if (prefs.digest_frequency === "never") return false;
  switch (eventType) {
    case "comment_mention": return prefs.email_on_mention !== false;
    case "assignment":
    case "engineer_review_requested":
    case "material_assigned":
    case "package_return": return prefs.email_on_assignment !== false;
    case "material_delivered":
    case "ticket_status_changed":
    case "ticket_approved":
    case "ticket_revision_requested":
    case "ticket_closed": return prefs.email_on_status_change !== false;
    case "watcher_activity": return prefs.email_on_watched_activity !== false;
    case "sla_warning":
    case "material_reminder": return prefs.email_on_sla_warning !== false;
    default: return true;
  }
}

/** Which bell notices also go by email: only the ones that need someone to
 *  do something (named a material's owner, it was delivered or came short,
 *  its verify-by date is today or past, a form came back on a package to
 *  review). Everything else stays on the bell, so email doesn't pester.
 *  The email's event type (for the person's settings), or null. */
export function emailEventFor(kind: string, meta?: { status?: unknown; stage?: unknown; stages?: unknown } | null): string | null {
  switch (kind) {
    case "material_assigned": return "material_assigned";
    case "material_status": return meta?.status === "received" || meta?.status === "short" ? "material_delivered" : null;
    case "material_verify": {
      const stages = [meta?.stage, ...(meta?.stages && typeof meta.stages === "object" ? Object.values(meta.stages as Record<string, unknown>) : [])]
        .filter((x): x is string => typeof x === "string");
      return stages.some((x) => !x.endsWith(":soon")) ? "material_reminder" : null;
    }
    case "package_return":
    case "package_return_abuse": return "package_return";
    default: return null;
  }
}
