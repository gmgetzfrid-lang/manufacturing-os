// What Today says about each thing that needs you, read off the same feed
// as the bell, the Inbox tab's badge and the Inbox (useTicketNotifications
// shaped by components/cockpit/needsYou). Nothing here is invented: the
// group, the button's words, the date and the person all come from the item.

import type { NeedsRow } from "@/components/cockpit/needsYou";
import type { AttentionLoad } from "@/hooks/useTicketNotifications";
import { readAsk, daysFromToday, plainDate, type Ask } from "@/lib/asks";
import { agoWords } from "@/components/cockpit/ui";

/** The three parts of the ring: late, waiting on your decision, news. */
export type NeedGroup = "overdue" | "turn" | "updates";

export const groupOf = (r: NeedsRow): NeedGroup => (r.overdue ? "overdue" : r.yourTurn ? "turn" : "updates");

export const GROUP_WORD: Record<NeedGroup, string> = { overdue: "Overdue", turn: "Your turn", updates: "Update" };
export const GROUP_LABEL: Record<NeedGroup, string> = { overdue: "Overdue", turn: "Your turn", updates: "Updates" };

/** Each group's color: red late, amber waiting on you, blue news (S2;
 *  the accent is only for "you can act here", C1). `deep` is the hero's
 *  dark panel, where the light steps read. */
export function groupColor(g: NeedGroup, deep: boolean): string {
  if (g === "overdue") return deep ? "var(--on-dark-bad)" : "var(--state-overdue)";
  if (g === "turn") return deep ? "var(--on-dark-warn)" : "var(--state-held)";
  return deep ? "var(--side-accent-text, #cedffd)" : "var(--color-complement)";
}

/** The Inbox filtered to one group (the Inbox reads `filter`). */
export const inboxHref = (g?: NeedGroup) => (g ? `/inbox?filter=${g}` : "/inbox");

/** What the button does, from what the link asks for (lib/asks): the
 *  screen it opens says the same at the top. */
const VERB: Record<Ask, string> = {
  review: "Review it",
  ack: "Read and acknowledge",
  dist: "Confirm you have it",
  signoff: "Review and sign",
  publish: "Publish it",
  chase: "Follow up",
  markup: "Add your markups",
  checkout: "Check in or extend",
  hold: "See the hold",
  recert: "Recertify access",
  turn: "Open the request",
  late: "Open the step",
  due: "Open the step",
};

export function askOf(link: string): Ask | null {
  const q = link.split("#")[0].split("?")[1] ?? "";
  return readAsk(new URLSearchParams(q).get("ask"));
}

export function verbFor(r: NeedsRow): string {
  const ask = askOf(r.link);
  if (ask) return VERB[ask];
  return r.yourTurn ? "Open it" : "Open";
}

/** When, in a few words: "12 days late", "Due tomorrow", "9:40 AM",
 *  "Yesterday". */
export function whenWords(r: NeedsRow, now = new Date()): string {
  if (r.overdue) {
    const d = daysFromToday(r.due, now);
    if (d != null && d < 0) return `${-d} ${d === -1 ? "day" : "days"} late`;
    return r.due ? `Due ${plainDate(r.due, now)}` : "Late";
  }
  if (r.dueSoon && r.due) {
    const d = daysFromToday(r.due, now);
    return d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due ${plainDate(r.due, now)}`;
  }
  if (!r.since) return "";
  const t = new Date(r.since);
  if (Number.isNaN(t.getTime())) return "";
  if (t.toDateString() === now.toDateString()) return t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return agoWords(r.since, now.getTime());
}

export type Who = { uid?: string | null; name?: string | null; email?: string | null };

/** Who sent it: the person who raised the request, or who did the thing
 *  the alert is about. Never you; null when the item doesn't say. Read off
 *  the feed's own load (the same one the hook drew the item from). */
export function whoOf(r: NeedsRow, load: AttentionLoad | undefined, me: string | null): Who | null {
  if (!load) return null;
  const [src, id] = [r.key.slice(0, r.key.indexOf(":")), r.key.slice(r.key.indexOf(":") + 1)];
  if (src === "ticket") {
    const t = load.tickets.find((x) => x.id === id);
    if (!t || !t.requesterId || t.requesterId === me) return null;
    const name = t.requesterName || (t.requesterEmail ?? "").split("@")[0] || null;
    return name ? { uid: t.requesterId, name, email: t.requesterEmail ?? null } : null;
  }
  const n = load.notifs.find((x) => x.id === id);
  if (!n || (n.actorUserId && n.actorUserId === me)) return null;
  return n.actorName ? { uid: n.actorUserId, name: n.actorName } : null;
}

/** A short name for "From Dana M.": the first name and the last name's
 *  first letter, or an email's local part as it is. */
export function shortName(w: Who): string {
  const n = (w.name || (w.email ?? "").split("@")[0] || "").trim();
  if (!n) return "";
  if (n.includes("@")) return n.split("@")[0];
  const parts = n.split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1].charAt(0)}.` : parts[0];
}
