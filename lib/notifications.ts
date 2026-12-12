// lib/notifications.ts
// Central notification dispatcher.
//
// Every workflow event that should notify users goes through queueEmail(),
// which:
//   1. Honors the recipient's per-user preferences (skip if they opted out)
//   2. Writes a row to `email_notifications` (status='queued')
//   3. Hits /api/notifications/send-queued to flush new rows immediately
//      so the recipient sees the email within seconds, not minutes
//
// Mentions are extracted from comment text via the @[name](uid) syntax
// produced by MentionableTextarea.

import { supabase } from "@/lib/supabase";
import { orIlike } from "@/lib/orFilter";
import { emailWanted } from "@/lib/emailPrefs";

export type QueueEmailInput = {
  orgId: string;
  toUserId: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  resourceType?: "ticket" | "project" | "document";
  resourceId?: string;
  eventType: string;
  metadata?: Record<string, unknown>;
};

/**
 * Drop an email into the queue. Honors notification preferences if the user
 * has set them (defaults to all-on). Fires-and-forgets a fetch to the
 * send-queued endpoint so delivery feels instant.
 */
/** Kick the email drain from the browser, authenticated with the current
 *  user's session so the (auth-gated) send-queued route accepts it. Best-
 *  effort and browser-only: a failure just defers delivery to the cron. */
export function kickEmailDrain(): Promise<Response | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  // One send request for a burst: a save that emails four people asked the
  // sender four times, each a sign-in check and a read of the queue. Asks
  // within a second of the first share the one request made at its end.
  return new Promise((done) => {
    kickWaiters.push(done);
    if (kickTimer) return;
    kickTimer = setTimeout(() => {
      kickTimer = null;
      const waiters = kickWaiters;
      kickWaiters = [];
      void drainEmailsNow().then((r) => {
        // A response's body reads once: each asker after the first gets a copy.
        waiters.forEach((tell, i) => tell(r && i > 0 ? r.clone() : r));
      });
    }, KICK_WAIT_MS);
  });
}
const KICK_WAIT_MS = 1_000;
let kickTimer: ReturnType<typeof setTimeout> | null = null;
let kickWaiters: Array<(r: Response | null) => void> = [];

/** The send request, made at once: for a caller that waits on the answer
 *  (the settings page's check, "send them again"), where there is no burst
 *  to gather and the second's wait would only hold the screen. */
export async function drainEmailsNow(): Promise<Response | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const headers: Record<string, string> = {};
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    return await fetch("/api/notifications/send-queued", { method: "POST", headers });
  } catch (e) {
    console.warn("send-queued kick failed; queued for cron retry:", (e as Error).message);
    return null;
  }
}

export async function queueEmail(input: QueueEmailInput): Promise<void> {
  try {
    // Look up the user's preferences. Missing row = defaults (all on).
    const { data: prefs } = await supabase
      .from("notification_preferences")
      .select("*")
      .eq("user_id", input.toUserId)
      .maybeSingle();

    // (Read with the sender's own session, this finds only their own
    // settings; the sender checks everyone's again before sending.)
    if (!emailWanted(prefs, input.eventType)) return;

    // Dedupe: if the same recipient got the same event for the same resource
    // within the last 60 seconds, suppress this one (prevents burst-spam when
    // a workflow action triggers multiple watchers + assignments simultaneously).
    const sixtySecAgo = new Date(Date.now() - 60_000).toISOString();
    const { data: dupes } = await supabase
      .from("email_notifications")
      .select("id")
      .eq("to_user_id", input.toUserId)
      .eq("event_type", input.eventType)
      .eq("resource_id", input.resourceId || "")
      .gte("created_at", sixtySecAgo)
      .limit(1);
    if (dupes && dupes.length > 0) return;

    await supabase.from("email_notifications").insert({
      org_id: input.orgId,
      to_user_id: input.toUserId,
      to_email: input.toEmail,
      subject: input.subject,
      body_text: input.bodyText,
      body_html: input.bodyHtml || null,
      resource_type: input.resourceType || null,
      resource_id: input.resourceId || null,
      event_type: input.eventType,
      metadata: input.metadata || null,
      status: "queued",
    });

    // Best-effort kick the sender. If this fails the row is still safely
    // queued — the maintenance cron drains the queue as the authoritative
    // path, so a failed kick only delays delivery, never drops it.
    void kickEmailDrain().then((r) => {
      if (r && !r.ok) console.warn(`send-queued kick returned HTTP ${r.status}; queued for cron retry`);
    });
  } catch (e) {
    console.error("queueEmail failed:", e);
  }
}

export type QueueExternalEmailInput = {
  orgId: string;
  /** The org member on whose behalf the mail goes out (sender of record).
   *  email_notifications.to_user_id is NOT NULL, so this fills it — delivery
   *  itself always uses toEmail. */
  senderUserId: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  resourceType?: "ticket" | "project" | "document";
  resourceId?: string;
  eventType: string;
  metadata?: Record<string, unknown>;
};

/**
 * Queue an email to someone OUTSIDE the org (transmittal recipients,
 * intake submitters). No preference check — external parties have no
 * notification_preferences row, and the sender explicitly asked for the
 * send — and no burst-dedupe, because each external send is deliberate.
 */
export async function queueExternalEmail(input: QueueExternalEmailInput): Promise<void> {
  const toEmail = input.toEmail.trim();
  // Cheap shape check so a typo'd address fails at queue time, not in Resend.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    throw new Error(`"${toEmail}" doesn't look like an email address.`);
  }
  const { error } = await supabase.from("email_notifications").insert({
    org_id: input.orgId,
    to_user_id: input.senderUserId,
    to_email: toEmail,
    subject: input.subject,
    body_text: input.bodyText,
    body_html: input.bodyHtml || null,
    resource_type: input.resourceType || null,
    resource_id: input.resourceId || null,
    event_type: input.eventType,
    metadata: { ...(input.metadata || {}), external: true },
    status: "queued",
  });
  if (error) throw new Error(error.message);
  void kickEmailDrain().then((r) => {
    if (r && !r.ok) console.warn(`send-queued kick returned HTTP ${r.status}; queued for cron retry`);
  });
}

// ─── MENTION PARSING ─────────────────────────────────────────────────────
// Mentions are stored in comment text as @[Display Name](uuid). This lets
// the renderer click through to the user even if their display name changes.

const MENTION_RE = /@\[([^\]]+)\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function extractMentionUids(text: string): string[] {
  if (!text) return [];
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text)) !== null) {
    out.add(m[2]);
  }
  return Array.from(out);
}

export type MentionToken =
  | { kind: "text"; value: string }
  | { kind: "mention"; name: string; uid: string };

/** Split a comment body into a sequence of plain-text and mention tokens. */
export function tokenizeMentions(text: string): MentionToken[] {
  if (!text) return [];
  const tokens: MentionToken[] = [];
  let lastIndex = 0;
  MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MENTION_RE.exec(text)) !== null) {
    if (m.index > lastIndex) {
      tokens.push({ kind: "text", value: text.slice(lastIndex, m.index) });
    }
    tokens.push({ kind: "mention", name: m[1], uid: m[2] });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < text.length) {
    tokens.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

// ─── ORG USER SEARCH ─────────────────────────────────────────────────────
// Powers the @-mention autocomplete in comment composers.

export type OrgUser = {
  uid: string;
  email: string;
  name: string;
  role: string;
};

export async function searchOrgUsers(orgId: string, query: string, limit = 8): Promise<OrgUser[]> {
  if (!orgId) return [];
  // Strip characters that would break the PostgREST or() filter syntax.
  const q = (query || "").trim().replace(/[,()*%]/g, "");
  let req = supabase
    .from("org_members")
    .select("uid, email, role, display_name")
    .eq("org_id", orgId)
    .eq("status", "active")
    .limit(limit);
  // Match the typed text against the display name OR the email, so "Mike",
  // "Leonard", or "mleonard@…" all find the same person. Quoted by orIlike,
  // so a comma or parenthesis in the search can't break the filter.
  if (q) req = req.or(orIlike(["display_name", "email"], q));
  const { data } = await req;
  return (data ?? []).map((r: { uid: string; email: string | null; role: string | null; display_name?: string | null }) => {
    const email = (r.email as string) || "";
    const dn = (r.display_name as string | null)?.trim();
    return {
      uid: r.uid as string,
      email,
      name: dn || email.split("@")[0] || "user",
      role: (r.role as string) || "",
    };
  });
}

// ─── HELPER: build action URLs ───────────────────────────────────────────

export function ticketUrl(ticketId: string): string {
  if (typeof window !== "undefined") {
    return `${window.location.origin}/requests/${ticketId}`;
  }
  return `/requests/${ticketId}`;
}

// ─── SLA: detect tickets past their target ───────────────────────────────

export function isPastDue(ticket: { targetCompletionAt?: string | number | Date | null; status?: string }): boolean {
  if (!ticket.targetCompletionAt) return false;
  if (ticket.status === "CLOSED" || ticket.status === "CANCELED") return false;
  try {
    return new Date(ticket.targetCompletionAt).getTime() < Date.now();
  } catch { return false; }
}

export function isNearingDue(ticket: { targetCompletionAt?: string | number | Date | null; status?: string }, warnDays = 1): boolean {
  if (!ticket.targetCompletionAt) return false;
  if (ticket.status === "CLOSED" || ticket.status === "CANCELED") return false;
  try {
    const due = new Date(ticket.targetCompletionAt).getTime();
    const now = Date.now();
    return due > now && due - now < warnDays * 24 * 60 * 60 * 1000;
  } catch { return false; }
}

// ─── DEFAULT SLA per request type ────────────────────────────────────────
// First fallback when an org hasn't configured sla_defaults rows.

export const DEFAULT_SLA_DAYS: Record<string, number> = {
  INSPECTION: 1,
  RFI: 3,
  MOC: 7,
  ISO: 14,
  ASBUILT: 21,
};

export function defaultSlaTargetDate(requestType: string): string | null {
  const days = DEFAULT_SLA_DAYS[requestType] ?? 14;
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(17, 0, 0, 0);
  return d.toISOString();
}
