// lib/notify/sendNotices.ts
//
// The one place a batch of notices is sent. The bell rows go in one insert
// that says when it fails; then the emails, for the notices that need
// someone to act, are built here and nowhere else (which bell kinds go by
// email: lib/emailPrefs; the "Open it" address: lib/emailUrl).
//
// Each caller keeps what is its own: its words, who is told, and its
// database client (lib/supabase in the browser and in the nightly run,
// lib/supabaseAdmin in server routes). Emails go one of two ways:
//   * `queue` given (the browser): each one through queueEmail, which
//     checks the person's settings, drops a repeat inside 60 seconds and
//     asks the sender to send;
//   * no `queue` (server code): one insert into the email queue, where the
//     sender checks each person's settings, then `kick` once.

import type { SupabaseClient } from "@supabase/supabase-js";
import { emailEventFor } from "@/lib/emailPrefs";
import { emailUrl } from "@/lib/emailUrl";
import type { QueueEmailInput } from "@/lib/notifications";

/** A bell notice, as the notifications table takes it. */
export interface NoticeRow {
  org_id: string;
  user_id: string;
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** The email for one notice. */
export interface NoticeMail {
  /** What the person's email settings know it as (lib/emailPrefs). */
  eventType: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  metadata?: Record<string, unknown> | null;
}

type EmailOf = (uid: string) => string | null | undefined;
type Mailed = { queued: number; error: string | null };

export interface SendNoticesInput {
  /** The caller's own client. */
  db: SupabaseClient;
  rows: NoticeRow[];
  /** Each person's email address. A promise is waited for after the bell
   *  rows are in. */
  emailOf: EmailOf | Promise<EmailOf>;
  /** Change or drop one email. `plain` is what would go: the notice's
   *  title and body with the "Open it" address, or null when its kind
   *  stays on the bell. */
  mailFor?: (row: NoticeRow, plain: NoticeMail | null) => NoticeMail | null;
  /** The browser's way: each email is handed to this (queueEmail). */
  queue?: (mail: QueueEmailInput) => Promise<void>;
  /** With `quietBy`: no second email to a person for the same event and
   *  thing, with the same metadata[quietBy], inside this long. */
  quietMs?: number;
  quietBy?: string;
  /** Called once after emails went into the queue: send them now. Waited
   *  for, so a server function isn't ended while the call is on its way. */
  kick?: () => void | Promise<void>;
  /** Goes in front of an "Open it" address when the site's own address
   *  isn't set (a request's origin). */
  origin?: string;
  /** false: the bell rows are the caller's; only the emails go from here. */
  bell?: boolean;
  /** Emails are still tried when the bell rows couldn't be saved. */
  mailAnyway?: boolean;
}

export interface SentNotices {
  /** Why the bell rows weren't saved, or null. */
  error: string | null;
  /** Lands when the emails are in the queue. Never rejects. */
  mail: Promise<Mailed>;
}

// The email queue knows these kinds of thing; anything else goes untyped.
const EMAIL_THINGS = ["ticket", "project", "document"] as const;
const emailThing = (t: string | null | undefined) => EMAIL_THINGS.find((x) => x === t);

/** The email says where to go: the exact item, as a full address (the
 *  site's own, else `origin`). Not said twice. */
export function withOpenLink(text: string, link?: string | null, origin?: string): string {
  if (!link) return text;
  const at = emailUrl(link);
  const url = /^https?:\/\//i.test(at) || !origin ? at : `${origin.replace(/\/+$/, "")}${at}`;
  return text.includes(url) ? text : `${text}\n\nOpen it: ${url}`;
}

export async function sendNotices(input: SendNoticesInput): Promise<SentNotices> {
  const nobody: EmailOf = () => null;
  const emails = typeof input.emailOf === "function" ? input.emailOf : input.emailOf.catch(() => nobody);
  const none: Promise<Mailed> = Promise.resolve({ queued: 0, error: null });
  if (!input.rows.length) return { error: null, mail: none };
  let error: string | null = null;
  if (input.bell !== false) {
    try {
      const res = await input.db.from("notifications").insert(input.rows);
      if (res.error) error = res.error.message || "The notices weren't saved.";
    } catch (e) {
      error = (e as Error).message || "The notices weren't saved.";
    }
  }
  if (error && !input.mailAnyway) return { error, mail: none };
  return { error, mail: mailOut(input, emails).catch((e: unknown): Mailed => ({ queued: 0, error: (e as Error)?.message || "The emails weren't queued." })) };
}

async function mailOut(input: SendNoticesInput, emails: EmailOf | Promise<EmailOf>): Promise<Mailed> {
  // Not waited for when it is already here: a caller that hands each email
  // to `queue` has them on their way before sendNotices answers.
  const emailOf = typeof emails === "function" ? emails : await emails;
  const list = input.rows.flatMap((row) => {
    const to = (emailOf(row.user_id) ?? "").trim();
    if (!to) return [];
    const event = emailEventFor(row.kind, row.metadata);
    const plain: NoticeMail | null = event
      ? { eventType: event, subject: row.title, bodyText: withOpenLink(row.body || row.title, row.link, input.origin), resourceType: row.resource_type ?? null, resourceId: row.resource_id ?? null }
      : null;
    const mail = input.mailFor ? input.mailFor(row, plain) : plain;
    return mail ? [{ row, to, mail }] : [];
  });
  if (!list.length) return { queued: 0, error: null };

  const queue = input.queue;
  if (queue) {
    await Promise.all(list.map(({ row, to, mail }) => queue({
      orgId: row.org_id, toUserId: row.user_id, toEmail: to, subject: mail.subject, bodyText: mail.bodyText,
      bodyHtml: mail.bodyHtml || undefined, resourceType: emailThing(mail.resourceType), resourceId: mail.resourceId || undefined,
      eventType: mail.eventType, metadata: mail.metadata || undefined,
    })));
    return { queued: list.length, error: null };
  }

  // One email per person and thing inside the quiet time (a crew sending a
  // stack of forms is one email, not one a page).
  let send = list;
  const quietBy = input.quietBy;
  if (input.quietMs && quietBy) {
    const { data } = await input.db.from("email_notifications").select("to_user_id, event_type, resource_id, metadata")
      .in("to_user_id", [...new Set(list.map((x) => x.row.user_id))])
      .in("event_type", [...new Set(list.map((x) => x.mail.eventType))])
      .gte("created_at", new Date(Date.now() - input.quietMs).toISOString());
    const mark = (uid: string, event: string | null, thing: string | null | undefined, meta: Record<string, unknown> | null | undefined) =>
      `${uid}|${event ?? ""}|${thing ?? ""}|${String(meta?.[quietBy] ?? "")}`;
    const told = new Set(((data ?? []) as Array<{ to_user_id: string; event_type: string | null; resource_id: string | null; metadata: Record<string, unknown> | null }>)
      .map((r) => mark(r.to_user_id, r.event_type, r.resource_id, r.metadata)));
    send = list.filter((x) => !told.has(mark(x.row.user_id, x.mail.eventType, x.mail.resourceId, x.mail.metadata)));
  }
  if (!send.length) return { queued: 0, error: null };
  const { error } = await input.db.from("email_notifications").insert(send.map(({ row, to, mail }) => ({
    org_id: row.org_id, to_user_id: row.user_id, to_email: to, subject: mail.subject, body_text: mail.bodyText,
    ...(mail.bodyHtml ? { body_html: mail.bodyHtml } : {}),
    resource_type: emailThing(mail.resourceType) ?? null, resource_id: mail.resourceId ?? null,
    event_type: mail.eventType, status: "queued", metadata: mail.metadata ?? null,
  })));
  if (error) return { queued: 0, error: error.message || "The emails weren't queued." };
  try { await input.kick?.(); } catch { /* the next maintenance run sends them */ }
  return { queued: send.length, error: null };
}
