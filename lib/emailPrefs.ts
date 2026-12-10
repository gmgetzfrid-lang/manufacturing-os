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
    case "engineer_review_requested": return prefs.email_on_assignment !== false;
    case "ticket_status_changed":
    case "ticket_approved":
    case "ticket_revision_requested":
    case "ticket_closed": return prefs.email_on_status_change !== false;
    case "watcher_activity": return prefs.email_on_watched_activity !== false;
    case "sla_warning": return prefs.email_on_sla_warning !== false;
    default: return true;
  }
}
