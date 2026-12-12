// lib/inAppNotifications.ts
//
// Helpers for the in-app notification feed (bell icon). One row per
// (recipient, event) in the notifications table (see 20260621
// migration). Distinct from lib/notifications.ts which queues email
// delivery — many actions write to both.

import { supabase } from "@/lib/supabase";

export type NotificationKind =
  | "ticket_comment"          // someone commented on a ticket the user is involved in
  | "ticket_mention"          // user was @-mentioned in a ticket comment
  | "ticket_status"           // ticket workflow advanced / closed / reopened
  | "ticket_assigned"         // user was assigned as drafter / engineer reviewer
  | "checkout_conflict"       // another user opened a checkout on a doc this user has open
  | "checkout_handoff"        // someone left a handoff note on a checkout the user is in
  | "checkout_message"        // chat-style message
  | "revision_published_over_checkout" // a publisher rev'd-up/superseded while you held the checkout (it stayed open)
  | "library_doc_added"       // subscribed library got new document(s)
  | "library_doc_revised"     // subscribed library had a document rev-up
  | "project_member"          // added / removed from a project
  | "project_status"          // project status changed
  | "project_comment"         // a comment on a project you're on / watching
  | "hold_opened"             // a hold was opened on a doc the user owns / is on the project for
  | "hold_released"           // a hold was released
  | "markup_request"          // someone asked the user for markups
  | "doc_superseded"          // a doc the user has open was superseded
  | "checkout_released"       // the user's checkout was force-released / auto-expired
  | "overlap_advisory"        // two people hold live edit intents on the same doc
  | "branch_open"             // an unreconciled revision branch was opened
  | "branch_resolved"         // a revision branch was merged / withdrawn
  | "provenance_flag"         // your own publish landed without a work trail (private, gentle)
  | "task_overdue_digest"     // legacy digest — your scratchpad has overdue tasks
  | "morning_digest"          // composed daily digest: overdue + today + aging dateless
  | "task_nudge"              // someone sent you a scratchpad task as a heads-up
  | "task_reminder"           // a precise scratchpad alarm ("remind me at 3pm") just elapsed
  | "request_pending_approval" // a new drafting request needs approval / assignment
  | "equipment_request"       // (to admins) a crew asked for equipment to be added to a unit
  | "review_due"              // a controlled document is due (or overdue) for periodic review
  | "owner_assigned"          // you were made the owner of a document / folder / library
  | "owner_behind"            // (to Admin/DocCtrl) an owned document is overdue past the grace window
  | "deletion_requested"      // (to Admin/DocCtrl) an owner asked to delete a controlled document
  | "ack_requested"           // you must read & acknowledge an issued revision
  | "ack_complete"            // (to owner) every assignee has acknowledged a revision
  | "ack_overdue"             // (to owner/Admin/DocCtrl) an assignee is long overdue to acknowledge
  | "ack_unsatisfiable"       // (to owner/Admin/DocCtrl) an ack policy resolved to nobody / has gaps
  | "review_requested"        // you're asked to review & sign off an in-review draft before it publishes
  | "review_signed"           // (to owner/publisher) a reviewer signed off on the draft
  | "review_invalidated"      // the draft you approved changed — your sign-off was voided, please re-review
  | "review_complete"         // (to owner/publisher) all reviewers signed — the rev can publish
  | "review_overdue"          // (to owner/Admin/DocCtrl) a review sign-off is long overdue
  | "review_alternate_activated" // an alternate reviewer was activated (timeout / primary out)
  | "review_sent_back"           // (to the draft's publisher + owner) a reviewer sent the draft back with what to change
  | "effective_now"              // a revision with a future effective date is now in force
  | "retention_eligible"         // (to Admin/DocCtrl) a record has passed its retention and can be disposed
  | "legal_hold_placed"          // (to Admin/DocCtrl + owner) a legal hold was placed on a record
  | "legal_hold_released"        // (to Admin/DocCtrl + owner) a legal hold was released
  | "access_recert_due"          // (to owner/Admin/DocCtrl) a library's access needs recertification
  | "orchestrator_message"       // a colleague sent this via the document-controller assistant
  | "security_export"            // (to other Admins/DocCtrl) a full workspace export was run
  | "package_return"             // (to the project's controllers + owner) a scan came back from a package's QR: review it
  | "package_return_abuse"       // (same) someone is guessing the crew code or sending too much
  | "material_verify"            // (to a material's warehouse owner) it is to be in hand and checked by its date
  | "material_status"            // (to a material line's people) it was ordered, delivered, checked, short...
  | "material_assigned"          // (to the person named) you are a material line's warehouse or crew owner
  | "package_stale";            // (to who printed it + the project's owner) a drawing in a printed package was revised: print again

export interface NotificationInput {
  orgId: string;
  userId: string;             // recipient
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;              // app-relative href to open the resource
  resourceType?: string;
  resourceId?: string;
  actorUserId?: string;
  actorName?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Insert one notification row. Fire-and-forget by design — callers
 * shouldn't block their main flow on the bell-icon write. Errors are
 * logged but never re-raised.
 */
export async function notify(input: NotificationInput): Promise<void> {
  try {
    const { error } = await supabase.from("notifications").insert({
      org_id: input.orgId,
      user_id: input.userId,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      link: input.link ?? null,
      resource_type: input.resourceType ?? null,
      resource_id: input.resourceId ?? null,
      actor_user_id: input.actorUserId ?? null,
      actor_name: input.actorName ?? null,
      metadata: input.metadata ?? null,
    });
    if (error) console.warn("[notify] insert failed", error.message);
  } catch (e) {
    console.warn("[notify] insert threw", e);
  }
}

/** Reminders a daily scan sends again while the thing is still due or late
 *  (a periodic review, a sign-off, an acknowledgement, a recertification).
 *  Each is about one thing, so one unread reminder per person and thing is
 *  all there should be: the newest says where it stands. */
export const REMINDER_KINDS: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  "review_due", "owner_behind", "review_overdue", "ack_overdue",
  "access_recert_due", "retention_eligible", "material_verify",
]);

/** Send a reminder without piling up: when the person still has an unread
 *  one of this kind about this thing, refresh it (its words, its link and
 *  its time) instead of adding another. Dec 9: one procedure listed 14
 *  times on Home, one weekly review notice each. */
export async function remind(input: NotificationInput): Promise<void> {
  if (input.resourceId) {
    try {
      const { data, error } = await supabase.from("notifications").select("id")
        .eq("org_id", input.orgId).eq("user_id", input.userId).eq("kind", input.kind)
        .eq("resource_id", input.resourceId).is("read_at", null)
        .order("created_at", { ascending: false }).limit(1);
      const id = !error ? (data?.[0] as { id?: string } | undefined)?.id : undefined;
      if (id) {
        const { error: upErr } = await supabase.from("notifications").update({
          title: input.title, body: input.body ?? null, link: input.link ?? null,
          created_at: new Date().toISOString(),
        }).eq("id", id);
        if (!upErr) return;
        console.warn("[remind] refresh failed, adding a new one", upErr.message);
      }
    } catch (e) {
      console.warn("[remind] lookup threw, adding a new one", e);
    }
  }
  return notify(input);
}

/** Unread rows with the older copies of each reminder taken out: one per
 *  kind and thing, the newest. `older` are the ids left out, to be marked
 *  read so every count agrees. Other kinds pass through as they are. */
export function foldReminders<T extends { id: string; kind: string; resourceId: string | null; createdAt: string }>(rows: T[]): { keep: T[]; older: string[] } {
  const newest = new Map<string, T>();
  for (const r of rows) {
    if (!r.resourceId || !REMINDER_KINDS.has(r.kind as NotificationKind)) continue;
    const k = `${r.kind}|${r.resourceId}`;
    const was = newest.get(k);
    if (!was || r.createdAt > was.createdAt) newest.set(k, r);
  }
  const keep: T[] = [];
  const older: string[] = [];
  for (const r of rows) {
    if (!r.resourceId || !REMINDER_KINDS.has(r.kind as NotificationKind)) { keep.push(r); continue; }
    if (newest.get(`${r.kind}|${r.resourceId}`) === r) keep.push(r); else older.push(r.id);
  }
  return { keep, older };
}

/**
 * Fan-out helper. Skips the actor automatically (so I don't notify
 * myself), dedupes recipients, and parallelises the inserts.
 */
export async function notifyMany(input: {
  orgId: string;
  userIds: string[];
  actorUserId?: string;
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;
  resourceType?: string;
  resourceId?: string;
  actorName?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const recipients = Array.from(new Set(
    input.userIds.filter((u) => u && u !== input.actorUserId),
  ));
  if (recipients.length === 0) return;
  await Promise.all(
    recipients.map((uid) =>
      notify({
        orgId: input.orgId,
        userId: uid,
        kind: input.kind,
        title: input.title,
        body: input.body,
        link: input.link,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        actorUserId: input.actorUserId,
        actorName: input.actorName,
        metadata: input.metadata,
      }),
    ),
  );
}

export interface NotificationRow {
  id: string;
  orgId: string;
  userId: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string | null;
  resourceType: string | null;
  resourceId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  metadata: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export async function listMyNotifications(
  opts?: { limit?: number; onlyUnread?: boolean; orgId?: string | null; kinds?: readonly string[] },
): Promise<NotificationRow[]> {
  let q = supabase
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(opts?.limit ?? 50);
  // Scope to the active workspace. Without this the bell counts notifications
  // from EVERY org the user belongs to, so the badge can show items the
  // current workspace's portal will never list. RLS already restricts to the
  // user; this restricts to the workspace they're actually looking at.
  if (opts?.orgId) q = q.eq("org_id", opts.orgId);
  if (opts?.onlyUnread) q = q.is("read_at", null);
  if (opts?.kinds?.length) q = q.in("kind", [...opts.kinds]);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(rowToNotification);
}

export async function countUnread(orgId?: string | null): Promise<number> {
  let q = supabase
    .from("notifications")
    .select("*", { count: "exact", head: true })
    .is("read_at", null);
  if (orgId) q = q.eq("org_id", orgId);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

export async function markRead(id: string): Promise<void> {
  await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id);
}

/** Mark several notification rows read in one round-trip. No-op for an empty
 *  list. Used by the attention hook to auto-clear stale workflow alerts. */
export async function markManyRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids);
}

/** Kinds that wait on the person (approve, review, acknowledge, sort out a
 *  conflict): they stay until opened, never cleared by "Mark all read". */
export const DECISION_KINDS: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  "request_pending_approval", "markup_request", "equipment_request", "deletion_requested",
  "ack_requested", "review_requested", "review_invalidated", "review_due", "hold_opened",
  "checkout_conflict", "checkout_released", "overlap_advisory", "branch_open",
  // A scan back from the field: it waits until someone accepts or rejects it.
  "package_return",
]);

/** A scan back from the field stays in "needs you" until someone accepts or
 *  rejects it (opening the notice doesn't clear it). Once it's reviewed,
 *  this clears the reviewer's own notices of it at once; everyone else's
 *  clear the next time their list loads (useTicketNotifications). */
export async function clearScanNotices(pendingIds: string[]): Promise<void> {
  if (!pendingIds.length) return;
  await supabase.from("notifications").update({ read_at: new Date().toISOString() })
    .eq("kind", "package_return").is("read_at", null).in("metadata->>pendingId", pendingIds);
}

/** An accept taken back (Undo): the scan waits again, so the reviewer's
 *  own notice of it does too. */
export async function reopenScanNotices(pendingIds: string[]): Promise<void> {
  if (!pendingIds.length) return;
  await supabase.from("notifications").update({ read_at: null })
    .eq("kind", "package_return").in("metadata->>pendingId", pendingIds);
}

/** A material line that is checked, used or cancelled has nothing left to
 *  remind anyone about. */
export const MATERIAL_DONE: ReadonlySet<string> = new Set(["checked", "used", "cancelled"]);

/** The material lines a notice is about: the one line of a single notice,
 *  or every line of a night's grouped reminder (metadata.stages). */
export function materialLinesOf(r: Pick<NotificationRow, "resourceType" | "resourceId" | "metadata">): string[] {
  const stages = r.metadata?.stages;
  if (stages && typeof stages === "object") return Object.keys(stages);
  return r.resourceType === "project_material" && r.resourceId ? [r.resourceId] : [];
}

/** A line just marked checked, used or cancelled: the doer's own unread
 *  notices about that line are read at once, as clearScanNotices does for a
 *  scan. Everyone else's, and a night's grouped reminder (it may hold other
 *  lines), clear the next time the list loads (useTicketNotifications). */
export async function clearMaterialNotices(userId: string, lineIds: string[]): Promise<void> {
  if (!lineIds.length) return;
  await supabase.from("notifications").update({ read_at: new Date().toISOString() })
    .eq("user_id", userId).in("kind", ["material_verify", "material_assigned"])
    .eq("resource_type", "project_material").in("resource_id", lineIds).is("read_at", null);
}

/** Mark every unread notification read, except the ones waiting on a
 *  decision (those clear when opened). Pass the active workspace's orgId to
 *  clear only that workspace — without it, a user who belongs to several
 *  workspaces would clear the bell for all of them at once. */
export async function markAllRead(orgId?: string | null): Promise<void> {
  let q = supabase.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null)
    .not("kind", "in", `(${[...DECISION_KINDS].join(",")})`);
  if (orgId) q = q.eq("org_id", orgId);
  const { error } = await q;
  if (error) throw new Error(error.message);
}

function rowToNotification(r: Record<string, unknown>): NotificationRow {
  return {
    id: r.id as string,
    orgId: r.org_id as string,
    userId: r.user_id as string,
    kind: r.kind as NotificationKind,
    title: r.title as string,
    body: (r.body as string | null) ?? null,
    link: (r.link as string | null) ?? null,
    resourceType: (r.resource_type as string | null) ?? null,
    resourceId: (r.resource_id as string | null) ?? null,
    actorUserId: (r.actor_user_id as string | null) ?? null,
    actorName: (r.actor_name as string | null) ?? null,
    metadata: (r.metadata as Record<string, unknown> | null) ?? null,
    readAt: (r.read_at as string | null) ?? null,
    createdAt: r.created_at as string,
  };
}
