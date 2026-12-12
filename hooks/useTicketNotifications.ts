import { sharedLoad, lastLoaded, forgetLoad } from "@/lib/warmLoads";
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useRole } from '@/components/providers/RoleContext';
import type { Role, Ticket } from '@/types/schema';
import {
  listMyNotifications, markRead, markAllRead, markManyRead, foldReminders, DECISION_KINDS, materialLinesOf, MATERIAL_DONE, type NotificationRow,
} from '@/lib/inAppNotifications';
import {
  isActionRequired, attentionLabel, isManagementRole, isEngineerRole,
} from '@/lib/ticketAttention';
import { askForNotification, withAsk } from '@/lib/asks';
import { PACKAGES_CHANGED, sayPackagesChanged } from '@/lib/packagesChanged';

// ─────────────────────────────────────────────────────────────────────────────
// Single source of truth for "what needs my attention right now".
//
// Every notification surface — the sidebar badge, the header bell, and the
// /inbox cockpit — consumes THIS hook, so they always show the same count and
// the same items. The feed is the union of:
//   1. tickets that need my action (derived from my role + the ticket's state)
//   2. tickets with unread activity for me
//   3. unread in-app notification rows (mentions, comments, etc.)
// deduped so a notification about a ticket already in the feed doesn't double up.
//
// Both the ticket feed AND the notification rows are scoped to the active
// workspace, and stale workflow alerts (whose ticket has already moved on) are
// reconciled away — so the badge can never disagree with the portal.
// ─────────────────────────────────────────────────────────────────────────────

// Cap open-ticket fetches so the attention feed can't pull an unbounded set
// (and re-pull it on every realtime change). Newest-first, so the most
// recently active tickets — the ones likely to need attention — are kept.
const OPEN_TICKET_CAP = 500;

// Only what the feed and Home use. A whole request carries its comments,
// history and attachments, and up to 500 of them came down on every read.
// fromDbTicket fills what isn't asked for with empty values.
const FEED_TICKET_COLS = 'id, org_id, ticket_id, title, status, requester_id, requester_name, requester_email, assigned_drafter_id, assigned_engineer_id, unread_by, last_modified, created_at';

function fromDbTicket(row: Record<string, unknown>): Ticket {
  return {
    id: row.id as string,
    orgId: row.org_id as string,
    ticketId: row.ticket_id as string,
    title: row.title as string,
    description: row.description as string | undefined,
    unit: row.unit as string,
    requestType: row.request_type as string,
    status: row.status as Ticket['status'],
    priority: row.priority as number | undefined,
    requesterId: row.requester_id as string,
    requesterName: row.requester_name as string | undefined,
    requesterEmail: row.requester_email as string | undefined,
    requesterRole: row.requester_role as Ticket['requesterRole'],
    assignedDrafterId: row.assigned_drafter_id as string | null | undefined,
    assignedDrafterName: row.assigned_drafter_name as string | null | undefined,
    assignedEngineerId: row.assigned_engineer_id as string | null | undefined,
    assignedEngineerName: row.assigned_engineer_name as string | null | undefined,
    assignedEngineerEmail: row.assigned_engineer_email as string | null | undefined,
    attachments: (row.attachments as Ticket['attachments']) ?? [],
    comments: (row.comments as Ticket['comments']) ?? [],
    history: (row.history as Ticket['history']) ?? [],
    unreadBy: (row.unread_by as string[]) ?? [],
    revisionCount: row.revision_count as number | undefined,
    createdAt: row.created_at as string,
    lastModified: row.last_modified as string | undefined,
  };
}

export type AttentionSource = 'ticket' | 'notification';

/** Which sidebar destination an item belongs to. Drives the PER-SECTION
 *  badges so a scratchpad nudge never shows up on the Drafting Requests item,
 *  and vice-versa. 'other' is anything not pinned to a specific section. */
export type AttentionSection = 'requests' | 'scratchpad' | 'documents' | 'projects' | 'other';

/** Map a notification kind (or a ticket row) to the section it belongs to. */
export function sectionForKind(kind: NotificationRow['kind'] | 'ticket'): AttentionSection {
  switch (kind) {
    case 'ticket':
    case 'ticket_comment':
    case 'ticket_mention':
    case 'ticket_status':
    case 'ticket_assigned':
    case 'request_pending_approval':
      return 'requests';
    case 'task_nudge':
    case 'task_overdue_digest':
    case 'morning_digest':
      return 'scratchpad';
    case 'doc_superseded':
    case 'markup_request':
    case 'checkout_conflict':
    case 'checkout_handoff':
    case 'checkout_message':
    case 'checkout_released':
    case 'overlap_advisory':
    case 'branch_open':
    case 'branch_resolved':
    case 'provenance_flag':
    case 'hold_opened':
    case 'hold_released':
      return 'documents';
    case 'project_member':
    case 'project_status':
    case 'package_return':
    case 'package_return_abuse':
    case 'material_verify':
    case 'material_status':
    case 'material_assigned':
    case 'package_stale':
      return 'projects';
    default:
      return 'other';
  }
}

export interface AttentionItem {
  key: string;
  source: AttentionSource;
  /** Whether this is something I must DO (action-required) vs. FYI activity. */
  actionRequired: boolean;
  kind: NotificationRow['kind'] | 'ticket';
  /** The sidebar section this item badges. */
  section: AttentionSection;
  title: string;
  subtitle: string;
  link: string;
  when: string;
  /** Present for notification-sourced items so they can be marked read.
   *  Left off a scan to review: it stays until someone accepts or rejects
   *  the scan, so opening it or "Mark read" never hides it. */
  notificationId?: string;
  /** The project it's about, for the badge on that project's row. */
  projectId?: string;
  /** Its due date ("YYYY-MM-DD") when the notice carries one (a material's
   *  verify-by date): late counts as needing you. */
  due?: string | null;
}

export interface SectionCount { total: number; actionRequired: number; }
export type SectionCounts = Record<AttentionSection, SectionCount>;

function emptySectionCounts(): SectionCounts {
  return {
    requests: { total: 0, actionRequired: 0 },
    scratchpad: { total: 0, actionRequired: 0 },
    documents: { total: 0, actionRequired: 0 },
    projects: { total: 0, actionRequired: 0 },
    other: { total: 0, actionRequired: 0 },
  };
}

// The scans still waiting for a review in one project, kept for a minute.
// Knowing them means reading the project's whole packages file, and while a
// scan waits the feed is read many times a minute. A change to the project's
// packages on this page drops the kept answer.
interface WaitingScans { at: number; ids: Set<string> | null }
const SCANS_KEPT_MS = 60_000;
const scanKeys = new Map<string, string>();  // project id -> the key its answer is kept under
let scansHeard = false;
function waitingScans(orgId: string, projectId: string, fresh = false): Promise<WaitingScans> {
  const key = `scans:${orgId}|${projectId}`;
  scanKeys.set(projectId, key);
  if (!scansHeard && typeof window !== 'undefined') {
    scansHeard = true;
    window.addEventListener(PACKAGES_CHANGED, (e) => {
      const kept = scanKeys.get((e as CustomEvent<{ projectId?: string }>).detail?.projectId ?? '');
      if (kept) forgetLoad(kept);
    });
  }
  return sharedLoad<WaitingScans>(key, async () => {
    const at = Date.now();
    const { data, error } = await supabase.from('org_configurations').select('key, data')
      .eq('org_id', orgId).eq('key', `wo_packages:${projectId}`);
    if (error) throw error;
    const rows = (data || []) as Array<{ data: { packages?: Record<string, { pending?: Array<{ id?: string }> }> } | null }>;
    // No row came back: the packages couldn't be read (no access).
    if (rows.length === 0) return { at, ids: null };
    const ids = new Set<string>();
    for (const row of rows) for (const p of Object.values(row.data?.packages ?? {})) for (const x of p?.pending ?? []) if (x?.id) ids.add(x.id);
    return { at, ids };
  }, fresh ? { fresh: true } : { maxAgeMs: SCANS_KEPT_MS });
}

/** What the attention feed is built from: the tickets that may need me and
 *  my unread notifications, with stale workflow alerts taken out. */
export interface AttentionLoad { tickets: Ticket[]; notifs: NotificationRow[]; problems: string[] }

/** One load per account, workspace and roles: the side menu, the bell and
 *  the dashboard read the same one (lib/warmLoads), and sign-in starts it. */
export const attentionKey = (orgId: string, uid: string, roles: readonly string[]) => `attn:${orgId}|${uid}|${roles.join(",")}`;

/** Read the feed. Tickets and notifications are asked for together; the
 *  live status of a ticket an alert is about is read only when the ticket
 *  list can't tell it. */
export async function loadAttention(orgId: string, uid: string, roles: Role[]): Promise<AttentionLoad> {
  const problems: string[] = [];
  const note = (e: { message?: string } | null | undefined) => { if (e?.message) problems.push(e.message); };

  // 1) My tickets, scoped by role (same visibility rules as the portal).
  // Management, engineers and controllers read every open ticket: then a
  // ticket missing from the list is closed or gone.
  const seesAllOpen = isManagementRole(roles) || isEngineerRole(roles) || roles.includes('DocCtrl');
  const loadList = async (): Promise<{ list: Ticket[]; complete: boolean }> => {
    if (seesAllOpen) {
      const { data, error } = await supabase.from('tickets').select(FEED_TICKET_COLS).eq('org_id', orgId).neq('status', 'CLOSED').order('last_modified', { ascending: false }).limit(OPEN_TICKET_CAP);
      note(error);
      const list = (data || []).map((r) => fromDbTicket(r as Record<string, unknown>));
      return { list, complete: !error && list.length < OPEN_TICKET_CAP };
    }
    if (roles.includes('Drafter')) {
      const [assigned, pool] = await Promise.all([
        supabase.from('tickets').select(FEED_TICKET_COLS).eq('org_id', orgId).eq('assigned_drafter_id', uid).order('last_modified', { ascending: false }).limit(OPEN_TICKET_CAP),
        supabase.from('tickets').select(FEED_TICKET_COLS).eq('org_id', orgId).eq('status', 'PENDING_ASSIGNMENT').order('last_modified', { ascending: false }).limit(OPEN_TICKET_CAP),
      ]);
      note(assigned.error); note(pool.error);
      const map = new Map<string, Ticket>();
      for (const row of [...(assigned.data || []), ...(pool.data || [])]) {
        const t = fromDbTicket(row as Record<string, unknown>);
        map.set(t.id!, t);
      }
      return { list: Array.from(map.values()), complete: false };
    }
    const { data, error } = await supabase.from('tickets').select(FEED_TICKET_COLS).eq('org_id', orgId).eq('requester_id', uid).neq('status', 'CLOSED').order('last_modified', { ascending: false }).limit(OPEN_TICKET_CAP);
    note(error);
    return { list: (data || []).map((r) => fromDbTicket(r as Record<string, unknown>)), complete: false };
  };

  // 2) My unread in-app notifications (the bell's events), scoped to the
  //    active workspace. Read alongside the tickets, not after them.
  // What waits on a decision is read on its own too, so a busy day's news
  // never pushes it out of the newest 50.
  const [{ list, complete }, unread, decisions] = await Promise.all([
    loadList(),
    listMyNotifications({ onlyUnread: true, limit: 50, orgId })
      .catch((e: Error) => { note(e); return [] as NotificationRow[]; }),
    listMyNotifications({ onlyUnread: true, limit: 100, orgId, kinds: [...DECISION_KINDS] })
      .catch((e: Error) => { note(e); return [] as NotificationRow[]; }),
  ]);
  const seenIds = new Set(unread.map((r) => r.id));
  let n = [...unread, ...decisions.filter((r) => !seenIds.has(r.id))];

  // 2a) A reminder sent again while the thing is still due (a periodic
  //     review, weekly) is one thing, not one per week: the newest stays,
  //     the older copies are read here so the bell, the badge and Home all
  //     count things. Dec 9: one procedure listed 14 times.
  const folded = foldReminders(n);
  if (folded.older.length > 0) {
    void markManyRead(folded.older).catch(() => { /* best-effort cleanup */ });
    n = folded.keep;
  }

  // 2b) A scan back from the field is waiting until someone accepts or
  //     rejects it: one that isn't waiting any more (anyone reviewed it)
  //     is read here, the same as a request that moved on.
  const scans = n.filter((r) => r.kind === 'package_return' && r.resourceId && typeof r.metadata?.pendingId === 'string');
  if (scans.length > 0) {
    const began = Date.now();
    const projects = [...new Set(scans.map((r) => r.resourceId as string))];
    // Per project, the scans still waiting (kept for a minute: waitingScans).
    // A kept answer can say "still waiting", never "done": a scan that came
    // in after it was read isn't in it. So before a notice is called done on
    // a kept answer, the project is read again.
    const lists = await Promise.all(projects.map(async (projectId) => {
      const mine = scans.filter((r) => r.resourceId === projectId);
      const gone = (ids: Set<string>) => mine.filter((r) => !ids.has(r.metadata!.pendingId as string));
      try {
        let w = await waitingScans(orgId, projectId);
        if (w.ids && w.at < began && gone(w.ids).length > 0) w = await waitingScans(orgId, projectId, true);
        // A project whose packages couldn't be read (no access) is never
        // called done.
        return w.ids ? gone(w.ids).map((r) => r.id) : [];
      } catch (e) {
        note(e as { message?: string });
        return [];
      }
    }));
    const done = lists.flat();
    if (done.length > 0) {
      const doneSet = new Set(done);
      void markManyRead(done).catch(() => { /* best-effort cleanup */ });
      n = n.filter((r) => !doneSet.has(r.id));
    }
  }

  // 2c) A material reminder, or "you own this line", stays due until the
  //     line is dealt with. Once the line (every line, for a night's grouped
  //     reminder) is checked, used or cancelled, by anyone, the notice is
  //     read here: the bell kept calling a gasket late after it was checked.
  const mats = n.filter((r) => r.kind === 'material_verify' || r.kind === 'material_assigned')
    .map((r) => ({ id: r.id, lines: materialLinesOf(r) }))
    .filter((m) => m.lines.length > 0);
  // Only ids the table holds: a line kept in the project's settings has an
  // id starting "s-", and asking for it would fail the whole read.
  const tableId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const lineIds = [...new Set(mats.flatMap((m) => m.lines))].filter((id) => tableId.test(id));
  if (lineIds.length > 0) {
    // 100 at a time, so a long night's list still fits in one address.
    const asks: string[][] = [];
    for (let i = 0; i < lineIds.length; i += 100) asks.push(lineIds.slice(i, i + 100));
    const reads = await Promise.all(asks.map((ids) => supabase.from('project_materials').select('id, status').in('id', ids)));
    const failed = reads.find((x) => x.error)?.error;
    // Without the statuses nothing can be called done (the same as 2b). A
    // workspace with no materials table yet is not a problem to report.
    if (failed) { if (!/does not exist|schema cache|could not find the table/i.test(failed.message)) note(failed); }
    else {
      const statusOf = new Map<string, string>();
      for (const x of reads) for (const row of (x.data || []) as Array<{ id: string; status: string }>) statusOf.set(row.id, row.status);
      // A line that didn't come back may be one this person can't read: it
      // is never called done.
      const done = mats.filter((m) => m.lines.every((id) => MATERIAL_DONE.has(statusOf.get(id) ?? ''))).map((m) => m.id);
      if (done.length > 0) {
        const doneSet = new Set(done);
        void markManyRead(done).catch(() => { /* best-effort cleanup */ });
        n = n.filter((r) => !doneSet.has(r.id));
      }
    }
  }

  // 3) Reconcile stale workflow alerts. A workflow notification (one that
  //    carries metadata.action) means "this ticket entered state X —
  //    someone must act". Once the ticket LEAVES state X (advanced,
  //    reassigned, or closed) that alert is moot, but it lingers unread
  //    until the recipient happens to open the ticket. We detect those —
  //    the ticket's live status no longer matches the alert's recorded
  //    status, or the ticket is no longer live in this workspace — and
  //    mark them read so the bell, the sidebar badge, and the portal
  //    can never disagree.
  const workflowRows = n.filter(
    (r) => r.resourceId
      && r.metadata
      && typeof r.metadata.status === 'string'
      && r.metadata.action != null,
  );
  if (workflowRows.length > 0) {
    // The ticket list already has the live status of the tickets in it.
    // When it holds every open ticket, one missing from it is closed or
    // gone: stale, unless the alert itself is about closing it. Only the
    // rest are read.
    const statusById = new Map<string, string>(list.filter((t) => t.id).map((t) => [t.id!, String(t.status)]));
    const unknown = Array.from(new Set(workflowRows
      .filter((r) => !statusById.has(r.resourceId as string) && (!complete || r.metadata!.status === 'CLOSED'))
      .map((r) => r.resourceId as string)));
    let liveErr: { message?: string } | null = null;
    if (unknown.length > 0) {
      const { data: liveRows, error } = await supabase
        .from('tickets').select('id, status').eq('org_id', orgId).in('id', unknown);
      liveErr = error;
      // Without the live statuses nothing can be called stale: a failed
      // read must never clear real alerts.
      if (error) note(error);
      for (const row of (liveRows || []) as Array<{ id: string; status: string }>) statusById.set(row.id, row.status);
    }
    const staleIds = liveErr ? [] : workflowRows
      .filter((r) => statusById.get(r.resourceId as string) !== (r.metadata!.status as string))
      .map((r) => r.id);
    if (staleIds.length > 0) {
      const staleSet = new Set(staleIds);
      // Best-effort cleanup, in the background: the feed leaves them out now.
      void markManyRead(staleIds).catch(() => { /* best-effort cleanup */ });
      n = n.filter((r) => !staleSet.has(r.id));
    }
  }
  return { tickets: list, notifs: n, problems };
}

// A change pushed by the database refreshes every reader of the feed with
// one load: the readers that hear it within a moment share it. A request
// changing reaches every account in the workspace, so that load waits 1 to
// 3 s (random, so open tabs don't all reload at the same instant); a notice
// is for this account only, so it waits a third of a second. A burst of
// changes in that time is one reload, not one per change. A change after
// the wait has started its load gets a new one.
const refreshing = new Map<string, Promise<AttentionLoad>>();
function refreshSoon(key: string, load: () => Promise<AttentionLoad>, quick = false): Promise<AttentionLoad> {
  let p = refreshing.get(key);
  if (!p) {
    const wait = quick ? 300 + Math.random() * 400 : 1_000 + Math.random() * 2_000;
    const mine: Promise<AttentionLoad> = new Promise<void>((r) => setTimeout(r, wait)).then(() => {
      if (refreshing.get(key) === mine) refreshing.delete(key);
      return sharedLoad(key, load, { fresh: true });
    });
    p = mine;
    refreshing.set(key, p);
  }
  return p;
}

/** How a reader of the feed hears that it changed:
 *  - `notice`: a notice for me was pushed (reload in a moment);
 *  - `ticket`: a request in the workspace was pushed (reload in 1 to 3 s);
 *  - `catchup`: the tab was looked at again, came back online or rejoined
 *    the live channel, or the check every 30 s saw a change (reload now). */
export type FeedNews = 'notice' | 'ticket' | 'catchup';

// The live push is quick but not sure: a phone asleep, a laptop lid shut, a
// dropped connection or a sign-in that ran out loses every change in the
// gap, and the bell used to wait for the next push, which may never come.
// Dec 10: a scan sent from the field reached the bell late or not at all.
// So the feed also reads again when the tab is looked at again, comes back
// online or rejoins the live channel, and a light check (the unread count,
// the newest notice and the newest change to a request: one row each, not
// the feed) runs every 30 s while the tab is in view, every 15 s while the
// live channel is down. A channel that stays down is started again.
// A pushed change used to be read twice: the push reloaded the feed, then
// the next check saw the same change and read it all again. So a few
// seconds after the last push a check only writes down what is there. And a
// look back at the tab within a minute, with the live channel up, asks the
// light check first; away longer, the feed is read again as before.
export const FEED_CHECK_MS = 30_000;
const FEED_CHECK_DOWN_MS = 15_000;
const FEED_SETTLE_MS = 4_000;
const FEED_SHORT_AWAY_MS = 60_000;

// ONE realtime channel per tab for the feed, shared by every reader of it
// (the side menu, the bell, Home, the inbox...): each reader used to open
// its own, up to 7 per tab, and each heard every change.
type FeedChannel = { listeners: Set<(how: FeedNews) => void>; close: () => void };
const feedChannels = new Map<string, FeedChannel>();
let feedChannelSeq = 0;

function openFeed(orgId: string, uid: string): FeedChannel {
  const listeners = new Set<(how: FeedNews) => void>();
  const fire = (how: FeedNews) => { for (const l of [...listeners]) l(how); };
  let closed = false;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  let up = false;       // the live channel is joined
  let dropped = false;  // it dropped since: what came in the gap is read when it's back
  let tries = 0;
  let rejoin: ReturnType<typeof setTimeout> | null = null;
  let tick: ReturnType<typeof setTimeout> | null = null;
  let mark: string | null = null;  // what the last check saw
  let lastCatchup = 0;
  let settle: ReturnType<typeof setTimeout> | null = null;  // a push came: a write-down check is due
  let leftAt = 0;     // when the tab was last hidden or lost focus
  let lastLight = 0;  // when a look back last ran the light check

  const catchUp = (minGapMs = 0) => {
    const now = Date.now();
    if (now - lastCatchup < minGapMs) return;
    lastCatchup = now;
    fire('catchup');
  };

  const join = () => {
    if (closed) return;
    if (channel) { const old = channel; channel = null; void supabase.removeChannel(old); }
    // A fresh name each time: a channel being removed keeps its name for a moment.
    const ch = supabase
      .channel(`attention-${orgId}-${uid}-${++feedChannelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets', filter: `org_id=eq.${orgId}` }, () => pushed('ticket'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` }, () => pushed('notice'));
    channel = ch;
    ch.subscribe((status) => {
      if (closed || channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        up = true; tries = 0;
        if (rejoin) { clearTimeout(rejoin); rejoin = null; }
        if (dropped) { dropped = false; catchUp(); }
        return;
      }
      // CHANNEL_ERROR, TIMED_OUT or CLOSED. The library rejoins on its own
      // when it can; one still down after the wait is started again (a
      // sign-in that ran out never rejoins).
      up = false; dropped = true;
      if (!rejoin) {
        const wait = Math.min(60_000, 5_000 * 2 ** tries) + Math.random() * 1_000;
        tries++;
        rejoin = setTimeout(() => { rejoin = null; if (!up) join(); }, wait);
      }
      plan();
    });
  };

  // The light check. Three facts, one row each; a change reads the feed.
  // `record` only writes down what is there now: a push has just reloaded
  // the feed. While that is due a plain check stands back, or it would see
  // the push as a change and read the feed a second time.
  const check = async (record = false) => {
    if (closed || document.visibilityState !== 'visible') return;
    if (!record && settle) return;
    const began = Date.now();
    const [n, t] = await Promise.all([
      supabase.from('notifications').select('id', { count: 'exact' }).eq('user_id', uid).eq('org_id', orgId)
        .is('read_at', null).order('created_at', { ascending: false }).limit(1),
      supabase.from('tickets').select('id, last_modified').eq('org_id', orgId)
        .order('last_modified', { ascending: false, nullsFirst: false }).limit(1),
    ]);
    if (closed || n.error || t.error) return;
    const newest = (n.data?.[0] as { id?: string } | undefined)?.id ?? '';
    const req = t.data?.[0] as { id?: string; last_modified?: string } | undefined;
    const now = `${n.count ?? 0}|${newest}|${req?.id ?? ''}@${req?.last_modified ?? ''}`;
    if (record) {
      // A slow answer: the device slept on the way. What came in meanwhile
      // must still count as a change, so nothing is written down.
      if (Date.now() - began > 10_000) return;
    } else {
      // A push landed while this was reading: its own check writes it down.
      if (settle) return;
      if (mark !== null && now !== mark) catchUp();
    }
    mark = now;
  };
  // A change pushed by the database: the readers reload, and once the pushes
  // stop a check writes down what the feed looks like now.
  const pushed = (how: FeedNews) => {
    fire(how);
    if (closed || document.visibilityState !== 'visible') return;
    if (settle) clearTimeout(settle);
    const due = Date.now() + FEED_SETTLE_MS;
    const mine: ReturnType<typeof setTimeout> = setTimeout(() => {
      const done = () => { if (settle === mine) settle = null; };
      // Fired late: the device slept. Nothing is written down, so the next
      // check sees what came in while it did.
      if (Date.now() - due > 2_000) { done(); return; }
      void check(true).catch(() => { /* the next check tries again */ }).finally(done);
    }, FEED_SETTLE_MS);
    settle = mine;
  };
  const plan = () => {
    if (closed) return;
    if (tick) clearTimeout(tick);
    tick = setTimeout(() => {
      tick = null;
      void check().catch(() => { /* the next check tries again */ }).finally(plan);
    }, up ? FEED_CHECK_MS : FEED_CHECK_DOWN_MS);
  };

  // Looked at again. Away under a minute, with the live channel up and a
  // reading to compare with: the light check says whether anything changed.
  // Otherwise the feed is read again. That full read stays for the longer
  // absence: it is also what clears a scan someone else reviewed, which the
  // light check can't see.
  const back = (minGapMs: number) => {
    const now = Date.now();
    if (!(up && mark !== null && leftAt > 0 && now - leftAt < FEED_SHORT_AWAY_MS)) { catchUp(minGapMs); return; }
    // Coming back says both "visible" and "focus": one check serves both.
    if (now - lastLight < 2_000) return;
    lastLight = now;
    void check().catch(() => { /* the next check tries again */ });
  };
  const onVisible = () => {
    if (document.visibilityState !== 'visible') {
      leftAt = Date.now();
      // Out of view nothing is written down: the check on the way back
      // compares with what was last seen.
      if (settle) { clearTimeout(settle); settle = null; }
      return;
    }
    back(5_000);
    plan();
    if (!up && !rejoin) join();
  };
  const onFocus = () => back(10_000);
  const onBlur = () => { leftAt = Date.now(); };
  const onOnline = () => { catchUp(); if (!up) join(); };
  const onShow = (e: PageTransitionEvent) => { if (e.persisted) catchUp(); };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
  window.addEventListener('online', onOnline);
  window.addEventListener('pageshow', onShow);

  join();
  void check().catch(() => { /* the next check tries again */ });
  plan();

  return {
    listeners,
    close: () => {
      closed = true;
      if (tick) clearTimeout(tick);
      if (rejoin) clearTimeout(rejoin);
      if (settle) clearTimeout(settle);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onShow);
      if (channel) { const old = channel; channel = null; void supabase.removeChannel(old); }
    },
  };
}

function subscribeFeed(orgId: string, uid: string, listener: (how: FeedNews) => void): () => void {
  const k = `${orgId}|${uid}`;
  let entry = feedChannels.get(k);
  if (!entry) {
    entry = openFeed(orgId, uid);
    feedChannels.set(k, entry);
  }
  const mine = entry;
  mine.listeners.add(listener);
  return () => {
    mine.listeners.delete(listener);
    if (mine.listeners.size === 0 && feedChannels.get(k) === mine) {
      feedChannels.delete(k);
      mine.close();
    }
  };
}

/** Told on the page when notices arrive while it's open: the toast says
 *  each one, and the screens they're about read again (a scan from the
 *  field shows in its package at once). Detail: { notices: ArrivedNotice[] }. */
export const NOTICES_ARRIVED = 'mfgos:notices-arrived';
export interface ArrivedNotice { row: NotificationRow; link: string; decision: boolean }

// The notices each feed has shown in this tab. The first answer for a feed
// is what was there already (nothing to announce); a notice in a later one
// that wasn't, and was sent in the last 15 minutes, has just arrived. Each
// answer is looked at once, however many readers share it.
const knownNotices = new Map<string, Set<string>>();
const lookedAt = new WeakSet<AttentionLoad>();
const ARRIVAL_WINDOW_MS = 15 * 60_000;

/** Look at one answer of a feed and say what has just arrived. (Exported
 *  for its test.) */
export function noteArrivals(key: string, v: AttentionLoad) {
  if (lookedAt.has(v)) return;
  lookedAt.add(v);
  const known = knownNotices.get(key);
  if (!known) { knownNotices.set(key, new Set(v.notifs.map((n) => n.id))); return; }
  const since = Date.now() - ARRIVAL_WINDOW_MS;
  const fresh = v.notifs.filter((n) => !known.has(n.id) && Date.parse(n.createdAt) > since);
  for (const n of v.notifs) known.add(n.id);
  if (fresh.length === 0 || typeof window === 'undefined') return;
  // A scan from the field: the project's packages read again (the scans
  // card, the scope list, the open package's "Waiting for your review").
  const projects = new Set(fresh.filter((n) => n.kind === 'package_return' && n.resourceId).map((n) => n.resourceId as string));
  for (const id of projects) sayPackagesChanged(id);
  const notices: ArrivedNotice[] = fresh.map((row) => ({ row, link: noticeLink(row), decision: DECISION_KINDS.has(row.kind) }));
  window.dispatchEvent(new CustomEvent(NOTICES_ARRIVED, { detail: { notices } }));
}

/** A scan's notice opens the scan itself: its project, its package, and
 *  the scan in the viewer with Accept and Reject (notices sent before this
 *  carried only the package). */
function scanLink(n: NotificationRow): string {
  const pkg = typeof n.metadata?.packageKey === 'string' ? n.metadata.packageKey : null;
  const id = typeof n.metadata?.pendingId === 'string' ? n.metadata.pendingId : null;
  if (!n.resourceId || !pkg) return n.link || '/projects';
  const sp = new URLSearchParams({ tab: 'plan', package: pkg });
  if (id) sp.set('review', id);
  return `/projects/${n.resourceId}?${sp.toString()}`;
}

/** Where a notice opens: what it's about, with what is wanted said at the
 *  top (?ask=, lib/asks.ts). A scan opens itself, with Accept and Reject. */
export function noticeLink(n: NotificationRow): string {
  if (n.kind === 'package_return') return scanLink(n);
  return withAsk(n.link || (n.resourceId
    ? (n.resourceType === 'document' ? `/search?q=${encodeURIComponent(n.resourceId)}`
       : n.resourceType === 'library' ? `/documents/${n.resourceId}`
       : `/requests/${n.resourceId}`)
    : '/inbox'), askForNotification(n.kind, n.metadata), n.id);
}

export function useTicketNotifications() {
  const { roles, activeOrgId, uid } = useRole();
  const key = uid && activeOrgId ? attentionKey(activeOrgId, uid, roles) : null;
  // This reader's own latest answer, for the key it was loaded for.
  const [got, setGot] = useState<{ key: string; v?: AttentionLoad; err?: string } | null>(null);
  // The feed as last loaded (here or by another reader, or at sign-in):
  // shown at once on a screen opened again, while this one loads afresh.
  const kept = lastLoaded<AttentionLoad>(key);
  const mine = got && got.key === key ? got : null;
  const current: AttentionLoad | undefined = mine?.v ?? kept;
  const tickets = useMemo(() => current?.tickets ?? [], [current]);
  const notifs = useMemo(() => current?.notifs ?? [], [current]);
  const loading = !!key && !mine && !kept;
  // Why the feed couldn't be read (null when it was): surfaces say so
  // instead of showing "nothing needs you".
  const loadError = mine?.err ?? (current?.problems.length ? current.problems[0] : null);

  useEffect(() => {
    if (!key || !uid || !activeOrgId) return;
    let alive = true;
    const load = () => loadAttention(activeOrgId, uid, roles);
    const take = (p: Promise<AttentionLoad>) => p
      .then((v) => { noteArrivals(key, v); if (alive) setGot({ key, v }); })
      .catch((e: unknown) => {
        console.error('Attention feed fetch failed', e);
        if (alive) setGot({ key, err: (e as Error)?.message || "It didn't load." });
      });

    // The side menu, the bell and the dashboard each mount this hook at
    // once: one load serves them all (lib/warmLoads, 1.5 s), and sign-in
    // may have started it already.
    void take(sharedLoad(key, load, { maxAgeMs: 1500 }));

    // The tab's one feed channel (shared by every reader); a change reloads
    // the feed once for all of them, a moment later. A catch-up (the tab
    // looked at again, back online, or the 30 s check saw a change) reads
    // it now, once for all of them.
    const off = subscribeFeed(activeOrgId, uid, (how) => {
      if (!alive) return;
      void take(how === 'catchup' ? sharedLoad(key, load, { startedWithinMs: 3_000 }) : refreshSoon(key, load, how === 'notice'));
    });

    return () => { alive = false; off(); };
  // `key` carries the roles, the workspace and the account.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const { items, actionRequiredCount, unreadCount, sectionCounts } = useMemo(() => {
    const out: AttentionItem[] = [];
    const ticketIds = new Set<string>();
    let ar = 0;
    let ur = 0;

    // Index the most recent notification per ticket so a ticket row can carry
    // the latest activity's description + deep-link (e.g. straight to a comment)
    // instead of dropping you at the top of the ticket.
    const notifByTicket = new Map<string, NotificationRow>();
    for (const n of notifs) {
      if (n.resourceId && !notifByTicket.has(n.resourceId)) notifByTicket.set(n.resourceId, n);
    }

    const sectionCounts = emptySectionCounts();
    const tally = (section: AttentionSection, actionReq: boolean) => {
      sectionCounts[section].total++;
      if (actionReq) sectionCounts[section].actionRequired++;
    };

    for (const t of tickets) {
      const actionReq = isActionRequired(t, { uid, roles });
      const unread = !!uid && !!t.unreadBy?.includes(uid);
      if (!actionReq && !unread) continue;
      if (actionReq) ar++; else ur++;
      const matched = t.id ? notifByTicket.get(t.id) : undefined;
      out.push({
        key: `ticket:${t.id}`,
        source: 'ticket',
        actionRequired: actionReq,
        kind: 'ticket',
        section: 'requests',
        title: `${t.ticketId || ''} ${t.title || ''}`.trim() || 'Request',
        subtitle: actionReq ? attentionLabel(t.status) : (matched?.title || 'New activity'),
        // Prefer the latest notification's deep-link (e.g. ?c=<commentId>) even
        // for action-required tickets, so clicking lands on (and highlights) the
        // new comment instead of the top of the ticket.
        // A request waiting on you opens with what to do at the top.
        link: withAsk(matched?.link || `/requests/${t.id}`, actionReq ? 'turn' : null),
        when: String(t.lastModified || t.createdAt || ''),
      });
      tally('requests', actionReq);
      if (t.id) ticketIds.add(t.id);
    }

    // Conflict-class notifications carry the "action" treatment in the feed:
    // a stale-base branch, a lost checkout, or an edit overlap is something
    // to ACT on, not passive activity.
    // Approvals, reviews, acknowledgements and holds wait on the person too.
    const actionKinds: ReadonlySet<string> = DECISION_KINDS;

    for (const n of notifs) {
      // Dedupe: if a ticket is already in the feed, fold its notification in.
      if (n.resourceId && ticketIds.has(n.resourceId)) continue;
      const section = sectionForKind(n.kind);
      const scan = n.kind === 'package_return';
      out.push({
        key: `notif:${n.id}`,
        source: 'notification',
        actionRequired: actionKinds.has(n.kind),
        kind: n.kind,
        section,
        title: n.title,
        subtitle: n.body || '',
        // The link carries what is wanted (?ask=), so the screen it opens
        // says it at the top with the button (lib/asks.ts). A scan opens
        // itself, with Accept and Reject.
        link: noticeLink(n),
        when: n.createdAt,
        ...(scan ? {} : { notificationId: n.id }),
        ...(n.resourceType === 'project' && n.resourceId ? { projectId: n.resourceId } : {}),
        ...(typeof n.metadata?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.metadata.due) ? { due: n.metadata.due } : {}),
      });
      tally(section, actionKinds.has(n.kind));
      if (actionKinds.has(n.kind)) ar++; else ur++;
    }

    out.sort((a, b) => (b.when || '').localeCompare(a.when || ''));
    return { items: out, actionRequiredCount: ar, unreadCount: ur, sectionCounts };
  }, [tickets, notifs, uid, roles]);

  return {
    /** The unified feed every surface renders. */
    items,
    /** The single count every surface badges (the header bell + Home). */
    count: items.length,
    actionRequiredCount,
    unreadCount,
    totalNotifications: items.length,
    /** Per-sidebar-section counts so each nav item badges only ITS own items. */
    sectionCounts,
    loading,
    /** Why the feed couldn't be read, or null. */
    loadError,
    // Re-exported so the bell can mark notification rows read without another import.
    markRead,
    // Scoped to the active workspace so "mark all read" clears only this
    // workspace's bell, not every workspace the user belongs to.
    markAllRead: () => markAllRead(activeOrgId),
  };
}

/** What waits on you in each project (a scan to review), from the same feed
 *  as the bell and the side menu's Projects badge, so the project's badge
 *  adds up to the menu's. Keyed by project id: how many, what to call
 *  them, and where the first one opens. */
export interface ProjectNeeds { n: number; words: string; href: string }
export function useProjectNeeds(): Map<string, ProjectNeeds> {
  const { items } = useTicketNotifications();
  return useMemo(() => {
    const by = new Map<string, AttentionItem[]>();
    for (const it of items) {
      if (!it.actionRequired || it.section !== 'projects' || !it.projectId) continue;
      by.set(it.projectId, [...(by.get(it.projectId) ?? []), it]);
    }
    const out = new Map<string, ProjectNeeds>();
    for (const [id, list] of by) {
      // The one that has waited longest opens first.
      const first = [...list].sort((a, b) => (a.when || '').localeCompare(b.when || ''))[0];
      const scans = list.every((i) => i.kind === 'package_return');
      out.set(id, { n: list.length, href: first.link, words: scans ? (list.length === 1 ? 'A scan to review' : `${list.length} scans to review`) : `${list.length} waiting on you` });
    }
    return out;
  }, [items]);
}
