"use client";

// What needs you, on the Inbox: the same feed as the bell and the Inbox
// tab's badge (useTicketNotifications), in three groups: Overdue, Your
// turn, Updates. Each group is its colored dot and name; each row an icon
// tile (what kind of thing), the item, what to do and when. A row's quick
// actions sit under it: swipe it left on a phone, point at it with a mouse.
//   - Mark read (notifications): it leaves the list at once; Undo puts it
//     back. If saving fails it comes back and says so.
//   - Later: off the list until the next morning (8:00 AM), on this
//     browser only; it waits in "Later" under the list, Bring back or Undo.
// Opening a row marks its notification read, as it always has.

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCheck, Clock, Undo2, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { AttentionItem } from "@/hooks/useTicketNotifications";
import { useToast } from "@/components/providers/ToastProvider";
import { SwipeRow, type SwipeAction } from "@/components/ui/SwipeRow";
import { CopyId } from "@/components/ui/CopyId";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { Skeleton } from "@/components/ui/Skeleton";
import { onTransitionClick, prefersReducedMotion } from "@/lib/viewTransition";
import { friendlyError } from "@/lib/friendlyError";
import { buildNeeds, type NeedsRow } from "./needsYou";
import { isNewSince } from "./NeedsTable";
import { KIND_GROUPS, groupOf } from "./AttentionFeed";
import { kindIcon, laterUntil, laterWords, readLater, writeLater } from "./inboxKinds";
import { GroupHead, Tile, RowBody, listCard, shortWhen, type ListTone } from "./ListBits";
import { Segmented } from "@/components/ui/Segmented";
import { humanDate, rowBtn } from "./ui";

export type FeedGroup = "overdue" | "turn" | "updates";
export type FeedFilter = "all" | FeedGroup;

/** The same three parts as Today's ring (components/home/needs.ts). */
export const feedGroupOf = (r: NeedsRow): FeedGroup => (r.overdue ? "overdue" : r.yourTurn ? "turn" : "updates");

export const FEED_GROUPS: Array<{ key: FeedGroup; label: string; tone: ListTone; color: string }> = [
  { key: "overdue", label: "Overdue", tone: "overdue", color: "var(--state-overdue)" },
  { key: "turn", label: "Your turn", tone: "held", color: "var(--state-held)" },
  { key: "updates", label: "Updates", tone: "main", color: "var(--state-locked)" },
];

/** Sets a notification read or unread; says when it couldn't. */
async function setRead(ids: string[], read: boolean): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from("notifications").update({ read_at: read ? new Date().toISOString() : null }).in("id", ids);
  if (error) throw new Error(error.message);
}

/** How long a row takes to fold away (globals: motion within 300 ms). */
const LEAVE_MS = 220;

export interface InboxFeed {
  /** What needs you now: not marked read here, not put off. */
  rows: NeedsRow[];
  /** Put off until the morning, soonest back first. */
  later: Array<{ row: NeedsRow; until: number }>;
  counts: Record<FeedGroup, number>;
  total: number;
  /** The one to open first. */
  first: NeedsRow | null;
  /** Rows folding away this moment. */
  leaving: ReadonlySet<string>;
  markRowRead: (r: NeedsRow) => void;
  putOff: (r: NeedsRow) => void;
  bringBack: (r: NeedsRow) => void;
  /** Mark every update read (what waits on you stays until opened). */
  markAllUpdates: () => Promise<void>;
  markingAll: boolean;
  /** Opening a row: its notification counts as read. */
  opened: (r: NeedsRow) => void;
}

export function useInboxFeed(items: AttentionItem[], { orgId, uid, markRead, markAllRead }: {
  orgId: string | null;
  uid: string | null;
  markRead: (id: string) => Promise<void> | void;
  markAllRead: () => Promise<void>;
}): InboxFeed {
  const { showToast } = useToast();
  // Marked read here: hidden at once, before the feed reloads without them.
  const [readHere, setReadHere] = React.useState<ReadonlySet<string>>(() => new Set());
  const [laterMap, setLaterMap] = React.useState<Record<string, number>>({});
  const [leaving, setLeaving] = React.useState<ReadonlySet<string>>(() => new Set());
  const [markingAll, setMarkingAll] = React.useState(false);
  // The shelf as this browser kept it, read once the screen is up.
  const laterRead = React.useRef(false);
  React.useEffect(() => {
    laterRead.current = false;
    let alive = true;
    queueMicrotask(() => { if (alive) { setLaterMap(readLater(orgId, uid)); laterRead.current = true; } });
    return () => { alive = false; };
  }, [orgId, uid]);
  React.useEffect(() => { if (laterRead.current) writeLater(orgId, uid, laterMap); }, [laterMap, orgId, uid]);
  // Back on the list when its morning comes.
  React.useEffect(() => {
    const times = Object.values(laterMap);
    if (!times.length) return;
    const wait = Math.max(1000, Math.min(...times) - Date.now() + 500);
    const t = window.setTimeout(() => {
      const now = Date.now();
      setLaterMap((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v > now)));
    }, Math.min(wait, 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [laterMap]);

  const all = React.useMemo(() => buildNeeds(items), [items]);
  const rows = React.useMemo(() => all.filter((r) => !readHere.has(r.key) && !laterMap[r.key]), [all, readHere, laterMap]);
  const later = React.useMemo(() => all.filter((r) => !readHere.has(r.key) && laterMap[r.key])
    .map((row) => ({ row, until: laterMap[row.key] }))
    .sort((a, b) => a.until - b.until), [all, readHere, laterMap]);
  const counts = React.useMemo(() => {
    const c: Record<FeedGroup, number> = { overdue: 0, turn: 0, updates: 0 };
    for (const r of rows) c[feedGroupOf(r)]++;
    return c;
  }, [rows]);

  /** Fold the row away, then change the list. */
  const leave = React.useCallback((key: string, then: () => void) => {
    setLeaving((s) => new Set(s).add(key));
    window.setTimeout(() => {
      then();
      setLeaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }, prefersReducedMotion() ? 0 : LEAVE_MS);
  }, []);
  const unhide = React.useCallback((key: string) => setReadHere((s) => { const n = new Set(s); n.delete(key); return n; }), []);
  const unshelve = React.useCallback((key: string) => setLaterMap((m) => { const n = { ...m }; delete n[key]; return n; }), []);

  const markRowRead = React.useCallback((r: NeedsRow) => {
    const id = r.notificationId;
    if (!id) return;
    leave(r.key, () => setReadHere((s) => new Set(s).add(r.key)));
    let undone = false;
    setRead([id], true).catch((e: unknown) => {
      if (undone) return;
      unhide(r.key);
      showToast({ type: "error", title: "Couldn't mark it read", message: friendlyError(e) });
    });
    showToast({
      type: "success", title: "Marked read", message: r.name,
      action: {
        label: "Undo", onClick: () => {
          undone = true;
          unhide(r.key);
          setRead([id], false).catch((e: unknown) => showToast({ type: "error", title: "Couldn't put it back", message: friendlyError(e) }));
        },
      },
    });
  }, [leave, showToast, unhide]);

  const putOff = React.useCallback((r: NeedsRow) => {
    const until = laterUntil();
    leave(r.key, () => setLaterMap((m) => ({ ...m, [r.key]: until })));
    showToast({
      type: "info", title: `Back ${laterWords(until)}`, message: r.name,
      action: { label: "Undo", onClick: () => unshelve(r.key) },
    });
  }, [leave, showToast, unshelve]);

  const bringBack = React.useCallback((r: NeedsRow) => {
    const until = laterMap[r.key];
    leave(r.key, () => unshelve(r.key));
    showToast({
      type: "success", title: "Back on your list", message: r.name,
      action: until ? { label: "Undo", onClick: () => setLaterMap((m) => ({ ...m, [r.key]: until })) } : undefined,
    });
  }, [laterMap, leave, showToast, unshelve]);

  const markAllUpdates = React.useCallback(async () => {
    // The ones "Mark all read" clears: every notification that isn't
    // waiting on your decision (those stay until opened).
    const gone = all.filter((r) => r.notificationId && !r.yourTurn);
    setMarkingAll(true);
    try {
      await markAllRead();
      setReadHere((s) => { const n = new Set(s); for (const r of gone) n.add(r.key); return n; });
      showToast({
        type: "success", title: gone.length === 1 ? "1 update marked read" : `${gone.length.toLocaleString()} updates marked read`,
        message: "What waits on you stays until you open it.",
        action: gone.length ? {
          label: "Undo", onClick: () => {
            setReadHere((s) => { const n = new Set(s); for (const r of gone) n.delete(r.key); return n; });
            setRead(gone.map((r) => r.notificationId!), false).catch((e: unknown) => showToast({ type: "error", title: "Couldn't put them back", message: friendlyError(e) }));
          },
        } : undefined,
      });
    } catch (e) {
      showToast({ type: "error", title: "Couldn't mark all read", message: friendlyError(e) });
    } finally {
      setMarkingAll(false);
    }
  }, [all, markAllRead, showToast]);

  const opened = React.useCallback((r: NeedsRow) => { if (r.notificationId) void markRead(r.notificationId); }, [markRead]);

  return {
    rows, later, counts, total: rows.length, first: rows[0] ?? null, leaving,
    markRowRead, putOff, bringBack, markAllUpdates, markingAll, opened,
  };
}

// ── The list ──────────────────────────────────────────────────────────

const HINT_KEY = "mfgos.inbox.rowHint";
const PER_GROUP = 8;

function whenOf(r: NeedsRow, now: number): { text: string; tone: "bad" | "warn" | null } {
  if (r.due) return { text: `Due ${humanDate(r.due)}`, tone: r.overdue ? "bad" : r.dueSoon ? "warn" : null };
  return { text: shortWhen(r.since, now), tone: null };
}

function FeedRow({ r, tone, fresh, leaving, actions, onOpen, when, after }: {
  r: NeedsRow; tone: ListTone; fresh: boolean; leaving: boolean; actions: SwipeAction[];
  onOpen: () => void; when: { text: string; tone: "bad" | "warn" | null }; after?: React.ReactNode;
}) {
  const router = useRouter();
  const Icon = kindIcon(r.kind);
  return (
    <li className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-fluid)] motion-reduce:transition-none ${leaving ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"}`}>
      <div className="min-h-0 overflow-hidden">
        <SwipeRow actions={actions}>
          <div className="ui-spot relative">
            <RowBody
              tile={<Tile tone={tone} icon={Icon} fresh={fresh} />}
              title={<>
                {r.ref && <CopyId value={r.ref} label="number" className="relative z-[1] mr-1 align-baseline" />}
                {/* The whole row opens it (the link's box covers the row). */}
                <Link href={r.link} onClick={(e) => { onOpen(); onTransitionClick(e, () => router.push(r.link)); }}
                  className={`after:absolute after:inset-0 after:content-[''] hover:text-[var(--color-accent-text)] focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--color-main)] ${fresh || r.yourTurn ? "font-semibold" : ""}`}>
                  {r.name}
                </Link>
              </>}
              detail={after ?? r.todo}
              when={when.text}
              whenTone={when.tone}
            />
          </div>
        </SwipeRow>
      </div>
    </li>
  );
}

export function InboxFeedList({ feed, filter, onFilter, seenAt, loading, loadError }: {
  feed: InboxFeed;
  filter: FeedFilter;
  onFilter: (f: FeedFilter) => void;
  /** When the person last looked: news after it reads as new. */
  seenAt: number | null;
  loading: boolean;
  loadError: string | null;
}) {
  const { rows, later, leaving } = feed;
  const [about, setAbout] = React.useState("all");
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  // The tip about a row's quick actions, until they've been used once.
  const [hint, setHint] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    queueMicrotask(() => { try { if (alive) setHint(!window.localStorage.getItem(HINT_KEY)); } catch { /* no storage: no tip */ } });
    return () => { alive = false; };
  }, []);
  const used = () => {
    if (!hint) return;
    setHint(false);
    try { window.localStorage.setItem(HINT_KEY, "1"); } catch { /* fine */ }
  };
  // "9:40 AM" and "Yesterday" are read against now, kept to the minute.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const kinds = React.useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) { const g = groupOf(r.kind); n.set(g, (n.get(g) ?? 0) + 1); }
    return KIND_GROUPS.filter((g) => n.has(g.key) || g.key === about);
  }, [rows, about]);
  const shown = about === "all" ? rows : rows.filter((r) => groupOf(r.kind) === about);
  const updatesToClear = rows.filter((r) => r.notificationId && !r.yourTurn).length;

  if (loading && rows.length === 0) {
    return (
      <div className={listCard} aria-busy>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-start gap-3 px-4 py-3 border-t first:border-t-0 border-[var(--color-border)]">
            <Skeleton className="w-10 h-10 rounded-xl shrink-0" />
            <div className="flex-1 space-y-2 pt-1"><Skeleton className="h-4 w-3/5" /><Skeleton className="h-3.5 w-2/5" /></div>
          </div>
        ))}
        <span className="sr-only">Checking what needs you</span>
      </div>
    );
  }
  if (loadError && rows.length === 0 && later.length === 0) {
    return <ErrorNote compact error={loadError} title="What needs you didn't load." next="Refresh the page in a moment." />;
  }
  if (rows.length === 0 && later.length === 0) return null;

  const actionsFor = (r: NeedsRow): SwipeAction[] => [
    ...(r.notificationId ? [{ label: "Mark read", tone: "good" as const, icon: <CheckCheck aria-hidden className="w-[18px] h-[18px]" />, onClick: () => { used(); feed.markRowRead(r); } }] : []),
    { label: "Later", tone: "quiet" as const, icon: <Clock aria-hidden className="w-[18px] h-[18px]" />, onClick: () => { used(); feed.putOff(r); } },
  ];
  const groups = FEED_GROUPS
    .filter((g) => filter === "all" || filter === g.key)
    .map((g) => ({ ...g, list: shown.filter((r) => feedGroupOf(r) === g.key) }))
    .filter((g) => g.list.length > 0);

  return (
    <div className="min-w-0">
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
          <Segmented<FeedFilter> label="Show" value={filter} onChange={(f) => { onFilter(f); setOpen({}); }}
            className="w-full sm:w-auto"
            options={[{ value: "all", label: "All" }, ...FEED_GROUPS.map((g) => ({ value: g.key, label: g.label }))]} />
          {/* What it's about, and clearing the news: one quiet row. */}
          {(kinds.length > 1 || updatesToClear > 0) && (
            <div className="flex items-center gap-2 min-w-0 max-sm:w-full sm:contents">
              {kinds.length > 1 && (
                <select value={about} onChange={(e) => setAbout(e.target.value)} aria-label="About"
                  className="min-w-0 flex-1 sm:flex-none sm:max-w-[16rem] h-10 pointer-coarse:h-11 pl-3 pr-8 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body pointer-coarse:text-reading text-[var(--color-text)]">
                  <option value="all">All kinds</option>
                  {kinds.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                </select>
              )}
              {updatesToClear > 0 && filter !== "overdue" && filter !== "turn" && (
                <button type="button" onClick={() => void feed.markAllUpdates()} disabled={feed.markingAll}
                  title="Mark all updates read. What waits on you stays until you open it."
                  className={`${rowBtn} shrink-0 ml-auto`}>
                  {feed.markingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCheck className="w-3.5 h-3.5" />}
                  Mark all read
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {hint && rows.length > 0 && (
        <p className="-mt-1 mb-3 text-body text-[var(--color-text-muted)]">
          <span className="pointer-fine:hidden">Swipe a row left for Mark read or Later.</span>
          <span className="pointer-coarse:hidden">Point at a row for Mark read or Later.</span>
        </p>
      )}

      {rows.length > 0 && groups.length === 0 && (
        <p className={`${listCard} px-4 py-4 text-reading text-[var(--color-text-muted)]`}>
          Nothing here.{" "}
          <button type="button" onClick={() => { onFilter("all"); setAbout("all"); }} className="ui-hit font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Show everything</button>
        </p>
      )}

      <div className="space-y-6">
        {groups.map((g) => {
          const full = open[g.key] || g.list.length <= PER_GROUP;
          const list = full ? g.list : g.list.slice(0, PER_GROUP);
          return (
            <section key={g.key} aria-labelledby={`feed-${g.key}`}>
              {/* A group's count is in the ring's key above, so it isn't
                  said twice here (design-rules 51). */}
              <GroupHead tone={g.tone} title={g.label} id={`feed-${g.key}`} />
              <ul className={`${listCard} divide-y divide-[var(--color-border)] ui-stagger`}>
                {list.map((r) => (
                  <FeedRow key={r.key} r={r} tone={g.tone} leaving={leaving.has(r.key)}
                    fresh={!r.yourTurn && isNewSince(r, seenAt)}
                    actions={actionsFor(r)} onOpen={() => feed.opened(r)} when={whenOf(r, now)} />
                ))}
              </ul>
              {!full && (
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [g.key]: true }))}
                  className="ui-hit mt-2 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                  Show all {g.list.length.toLocaleString()}
                </button>
              )}
            </section>
          );
        })}

        {filter === "all" && later.length > 0 && (
          <section aria-labelledby="feed-later">
            <GroupHead tone="muted" title="Later" id="feed-later" />
            <ul className={`${listCard} divide-y divide-[var(--color-border)]`}>
              {later.map(({ row: r, until }) => (
                <FeedRow key={r.key} r={r} tone="muted" fresh={false} leaving={leaving.has(r.key)}
                  actions={[{ label: "Bring back", tone: "quiet", icon: <Undo2 aria-hidden className="w-[18px] h-[18px]" />, onClick: () => feed.bringBack(r) }]}
                  onOpen={() => feed.opened(r)} when={{ text: "", tone: null }}
                  after={`Back ${laterWords(until, now)}`} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

export default InboxFeedList;
