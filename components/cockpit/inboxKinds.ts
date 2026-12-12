// What each thing in the Inbox is, as a picture: one icon per kind of
// notification (a request, a sign-off, a hold, a checkout...), so a row
// says what it is before it is read. And the "Later" shelf: items put off
// until the next morning, kept on this browser only (no server copy).

import {
  MailPlus, MessageSquare, AtSign, FileCheck2, BookOpenCheck, FileText, FilePlus2, PenLine, Hand, Lock,
  GitBranch, ShieldCheck, Briefcase, ListTodo, Wrench, Trash2, Archive, Download, Bell, CalendarClock,
  Users, Eye, Send, Flag, PackageCheck, Package, Printer,
} from "lucide-react";

type Icon = typeof Bell;

const BY_KIND: Record<string, Icon> = {
  ticket: MailPlus,
  ticket_comment: MessageSquare,
  ticket_mention: AtSign,
  ticket_status: MailPlus,
  ticket_assigned: MailPlus,
  request_pending_approval: MailPlus,
  project_comment: MessageSquare,
  checkout_message: MessageSquare,
  orchestrator_message: MessageSquare,
  review_due: CalendarClock,
  review_requested: FileCheck2,
  review_signed: FileCheck2,
  review_invalidated: FileCheck2,
  review_complete: FileCheck2,
  review_overdue: FileCheck2,
  review_alternate_activated: FileCheck2,
  review_sent_back: FileCheck2,
  ack_requested: BookOpenCheck,
  ack_complete: BookOpenCheck,
  ack_overdue: BookOpenCheck,
  ack_unsatisfiable: BookOpenCheck,
  doc_superseded: FileText,
  library_doc_added: FilePlus2,
  library_doc_revised: FileText,
  revision_published_over_checkout: FileText,
  effective_now: FileText,
  markup_request: PenLine,
  hold_opened: Hand,
  hold_released: Hand,
  legal_hold_placed: Hand,
  legal_hold_released: Hand,
  checkout_conflict: Lock,
  checkout_handoff: Lock,
  checkout_released: Lock,
  overlap_advisory: Users,
  branch_open: GitBranch,
  branch_resolved: GitBranch,
  provenance_flag: FileText,
  access_recert_due: ShieldCheck,
  owner_assigned: ShieldCheck,
  owner_behind: ShieldCheck,
  project_member: Briefcase,
  project_status: Briefcase,
  task_nudge: ListTodo,
  task_reminder: ListTodo,
  task_overdue_digest: ListTodo,
  morning_digest: ListTodo,
  equipment_request: Wrench,
  deletion_requested: Trash2,
  retention_eligible: Archive,
  security_export: Download,
  package_return: PackageCheck,
  package_return_abuse: ShieldCheck,
  material_verify: Package,
  material_status: Package,
  material_assigned: Package,
  package_stale: Printer,
};

export function kindIcon(kind: string): Icon {
  return BY_KIND[kind] ?? Bell;
}

/** Icons for the queue's groups (markups, requests, reviews...). */
export const QUEUE_ICON: Record<string, Icon> = {
  markups: PenLine,
  assigned: MailPlus,
  unread: MessageSquare,
  watching: Eye,
  reviews: FileCheck2,
  cycles: CalendarClock,
  dist: PackageCheck,
  acks: BookOpenCheck,
  recerts: ShieldCheck,
  holds: Hand,
  transmittals: Send,
  "late-ms": Flag,
  ms: Flag,
};

// ── Later: put off until the next morning, on this browser ──────────────

const LATER_HOUR = 8;
const laterKey = (orgId: string, uid: string) => `mfgos.inbox.later:${orgId}:${uid}`;
/** Fired when the Later shelf changes on this page. */
export const LATER_EVENT = "mfgos:inbox-later";

/** The next 8:00 AM at least three hours away. */
export function laterUntil(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(LATER_HOUR, 0, 0, 0);
  while (d.getTime() - now < 3 * 3_600_000) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** "tomorrow at 8:00 AM", "at 8:00 AM", "Sat at 8:00 AM". */
export function laterWords(until: number, now = Date.now()): string {
  const d = new Date(until);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `at ${time}`;
  const t = new Date(now); t.setDate(t.getDate() + 1);
  if (d.toDateString() === t.toDateString()) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString("en-US", { weekday: "short" })} at ${time}`;
}

export function readLater(orgId: string | null, uid: string | null, now = Date.now()): Record<string, number> {
  if (!orgId || !uid) return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(laterKey(orgId, uid)) || "{}") as Record<string, number>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && v > now) out[k] = v;
    return out;
  } catch { return {}; }
}

export function writeLater(orgId: string | null, uid: string | null, map: Record<string, number>): void {
  if (!orgId || !uid) return;
  try { window.localStorage.setItem(laterKey(orgId, uid), JSON.stringify(map)); } catch { /* private mode: this visit only */ }
  // The badge on the bell and the Inbox tab leaves out what was put off.
  try { window.dispatchEvent(new Event(LATER_EVENT)); } catch { /* no window */ }
}
