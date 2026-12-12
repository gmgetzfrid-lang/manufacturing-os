// lib/materialReminders.ts - the materials register's reminders.
//
// Once a day (app/api/cron/maintenance, 03:00 UTC) each open line not yet in
// hand and checked reminds its warehouse owner of its verify-by date (its
// own, else its need-by date less VERIFY_LEAD_DAYS), on the bell.
//
// Dec 10: a reminder every day from 3 days out pestered, and a line whose
// owner wasn't found told nobody at all. Now:
//   * each reminder goes once: 3 days before (or the first day it's that
//     close), on the day, the first day late, then once a week while it
//     isn't checked (reminderStage);
//   * each is dated for the morning it's read where the project is: the
//     03:00 UTC run is the evening before in America (readingDay);
//   * the owner is found among the project's people or the workspace's, by
//     name or email; a name nobody here goes by, or no owner at all, sends
//     the reminder to whoever put the line on the register, saying so;
//   * more than MAX_SINGLE due for one person on one project at once is one
//     notice that counts them, not a pile.
//
// Written against the shared client, which the cron swaps to the service
// role for the run (as the other daily scans).

import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { sendNotices, type NoticeRow } from "@/lib/notify/sendNotices";
import { verifyDate, type MaterialStatus } from "@/lib/materials";

/** Days before the verify-by date the reminders start. */
export const REMIND_DAYS = 3;
/** More than this due at once for one person on one project: one notice. */
export const MAX_SINGLE = 4;
const DAY = 86_400_000;

interface Line { id: string; project_id: string; item: string; owner: string | null; status: MaterialStatus; need_by: string | null; verify_by?: string | null; kind: string; created_by?: string | null; work_order?: string | null }

/** Whole days from today (UTC) to a "YYYY-MM-DD" date; negative once past. */
export function daysTo(day: string, now: number): number {
  return daysBetween(new Date(now).toISOString().slice(0, 10), day);
}
/** Whole days from one "YYYY-MM-DD" day to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}
/** "YYYY-MM-DD" in a time zone (UTC when none or not a real one). */
export function dayIn(at: number, tz?: string | null): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}
/** The day a notice sent now is read on where the project is: half a day
 *  on, so the evening run is dated for the next morning. */
export const readingDay = (now: number, tz?: string | null) => dayIn(now + 12 * 3_600_000, tz);
/** A "YYYY-MM-DD" day moved by whole days. */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** "2026-12-14" as "Mon, Dec 14": a day said in a sentence (the notices, a line's panel). */
export const dayWord = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The reminder's words for a line, or null when none is due. `today` is
 *  the day it's read ("YYYY-MM-DD"; UTC today when not given). */
export function reminderFor(l: Pick<Line, "item" | "status" | "need_by" | "verify_by">, now: number, today = new Date(now).toISOString().slice(0, 10)): { title: string; body: string } | null {
  if (l.status === "checked" || l.status === "used" || l.status === "cancelled") return null;
  const d = verifyDate({ verifyBy: l.verify_by ?? null, needBy: l.need_by });
  if (!d) return null;
  const n = daysBetween(today, d);
  if (n > REMIND_DAYS) return null;
  const when = dayWord(d);
  const title = n < 0 ? `${l.item}: not checked, due ${when}` : n === 0 ? `${l.item}: to be checked today` : `${l.item}: to be checked by ${when}`;
  const body = n < 0
    ? `It was to be in hand and checked by ${when}, ${-n} day${n === -1 ? "" : "s"} ago. Mark it "Received, checked" once it is, or set a new date on its line.`
    : `It is to be in hand and checked by ${when}${n ? `, in ${n} day${n === 1 ? "" : "s"}` : ""}. Mark it "Received, checked" on the register once it is.`;
  return { title, body };
}

/** Which reminder a line is at on `today`, or null before the first:
 *  "<date>:soon" (within REMIND_DAYS), "<date>:today", then "<date>:late0"
 *  for the first week late, "<date>:late1" the next... Each goes once, so a
 *  line reminds 3 days before, on the day, the day after and weekly. A new
 *  date starts again. */
export function reminderStage(day: string, today: string): string | null {
  const n = daysBetween(today, day);
  if (n > REMIND_DAYS) return null;
  if (n > 0) return `${day}:soon`;
  if (n === 0) return `${day}:today`;
  return `${day}:late${Math.floor((-n - 1) / 7)}`;
}

/** The days a line's reminders come, for its panel: 3 days before (when
 *  that's still ahead), the day itself, and the day after (then weekly). */
export function reminderDays(day: string, today: string): { before: string | null; on: string; after: string } {
  const before = addDays(day, -REMIND_DAYS);
  return { before: daysBetween(today, before) > 0 ? before : null, on: day, after: addDays(day, 1) };
}

const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Find a person by the name or email on a line: the project's people
 *  first, then the workspace's. Null when nobody here goes by it. */
export function personFinder(
  projectMembers: Array<{ project_id?: string; user_id: string; user_name: string | null; user_email: string | null }>,
  orgMembers: Array<{ uid: string; email: string | null; display_name: string | null }>,
): (projectId: string | null, name: string | null | undefined) => string | null {
  const inProject = new Map<string, string>();
  for (const m of projectMembers) for (const n of [m.user_name, m.user_email]) if (key(n)) inProject.set(`${m.project_id ?? ""}|${key(n)}`, m.user_id);
  // A name two people share in the workspace picks nobody.
  const inOrg = new Map<string, string | null>();
  for (const m of orgMembers) for (const n of [m.display_name, m.email]) {
    const k = key(n);
    if (!k) continue;
    inOrg.set(k, inOrg.has(k) && inOrg.get(k) !== m.uid ? null : m.uid);
  }
  return (projectId, name) => {
    const k = key(name);
    if (!k) return null;
    return inProject.get(`${projectId ?? ""}|${k}`) ?? inOrg.get(k) ?? null;
  };
}

/** Kinds that carry a line's reminder stage (sent at save time too). */
const STAGE_KINDS = ["material_verify", "material_assigned", "material_status"];

export async function scanMaterialReminders(orgId: string, now = Date.now()): Promise<number> {
  // Every open line, not the first 1,000 (one request stops there and says
  // nothing): a line past it would never get its reminder.
  const { rows: lines, error } = await fetchAllRows<Line>((from, to) =>
    supabase.from("project_materials").select("*").eq("org_id", orgId).not("status", "in", "(checked,used,cancelled)").order("id").range(from, to));
  if (error) {
    // No register table in this workspace's database yet: nothing to remind.
    if (/does not exist|schema cache|could not find the table/i.test(error)) return 0;
    throw new Error(error);
  }
  const projectIds = [...new Set(lines.map((l) => l.project_id))];
  if (!projectIds.length) return 0;

  // Each project's name and time zone (a database without the time zone
  // column still names them).
  let projects: Array<{ id: string; name: string | null; status?: string | null; timezone?: string | null }> = [];
  {
    const withTz = await supabase.from("projects").select("id, name, status, timezone").in("id", projectIds);
    if (!withTz.error) projects = (withTz.data ?? []) as typeof projects;
    else {
      const plain = await supabase.from("projects").select("id, name, status").in("id", projectIds);
      // Neither read answered: nothing tonight, and the run's report says why.
      if (plain.error) throw new Error(`The projects couldn't be read: ${plain.error.message}`);
      projects = (plain.data ?? []) as typeof projects;
    }
  }
  const projectOf = new Map(projects.map((p) => [p.id, p]));

  // A job that is over reminds nobody: lines on a completed, cancelled or
  // archived project are left out, and so are lines whose project is gone.
  // A paused project still reminds, on purpose: its material is still due.
  const OVER = ["completed", "cancelled", "archived"];
  const live = lines.filter((l) => { const p = projectOf.get(l.project_id); return !!p && !OVER.includes(p.status ?? ""); });

  const due = live.flatMap((l) => {
    const today = readingDay(now, projectOf.get(l.project_id)?.timezone);
    const d = verifyDate({ verifyBy: l.verify_by ?? null, needBy: l.need_by });
    if (!d) return [];
    const stage = reminderStage(d, today);
    const r = stage ? reminderFor(l, now, today) : null;
    return stage && r ? [{ l, stage, r }] : [];
  });
  if (!due.length) return 0;

  // Who each line's owner is: the project's people, then the workspace's.
  const [pm, om] = await Promise.all([
    supabase.from("project_members").select("project_id, user_id, user_name, user_email").in("project_id", projectIds),
    supabase.from("org_members").select("uid, email, display_name").eq("org_id", orgId).eq("status", "active"),
  ]);
  // A read that failed is not an empty team: with nobody found, every
  // reminder would go to whoever added the line, saying nobody goes by the
  // owner's name. Nothing is sent tonight; the run's report says why, and
  // tomorrow's run sends.
  if (pm.error || om.error) throw new Error(`The people couldn't be read: ${(pm.error ?? om.error)?.message ?? "no answer"}`);
  const members = pm.data, orgPeople = om.data;
  const find = personFinder(
    (members ?? []) as Array<{ project_id: string; user_id: string; user_name: string | null; user_email: string | null }>,
    (orgPeople ?? []) as Array<{ uid: string; email: string | null; display_name: string | null }>,
  );

  // What each person was already told about each line (this stage once).
  // Read whole, in a fixed order: past the first 1,000 the "already told"
  // list was cut short and the same reminder went out again every night.
  // A failed read sends nothing tonight (better late than twice).
  const since = new Date(now - 120 * DAY).toISOString();
  const { rows: sent, error: sentError } = await fetchAllRows<{ user_id: string; resource_id: string | null; metadata: Record<string, unknown> | null }>((from, to) =>
    supabase.from("notifications").select("user_id, resource_id, metadata")
      .eq("org_id", orgId).in("kind", STAGE_KINDS).gte("created_at", since).order("id").range(from, to));
  if (sentError) throw new Error(sentError);
  const done = new Set<string>();
  for (const s of sent) {
    const st = s.metadata?.stage;
    if (typeof st === "string" && s.resource_id) done.add(`${s.user_id}|${s.resource_id}|${st}`);
    const many = s.metadata?.stages;
    if (many && typeof many === "object") for (const [lineId, v] of Object.entries(many as Record<string, unknown>)) if (typeof v === "string") done.add(`${s.user_id}|${lineId}|${v}`);
  }

  type Due = { l: Line; stage: string; r: { title: string; body: string }; uid: string; note: string };
  const toSend: Due[] = [];
  // Everything due for each person on each project, already told or not: a
  // grouped notice counts all of it (the bell keeps only the newest group
  // for a project, so one that counted only tonight's would undercount).
  const waiting = new Map<string, Array<{ stage: string }>>();
  for (const x of due) {
    const owner = x.l.owner?.trim() ?? "";
    let uid = find(x.l.project_id, owner);
    let note = "";
    if (!uid && x.l.created_by) {
      uid = x.l.created_by;
      note = owner
        ? ` Nobody here goes by "${owner}", so this comes to you: you put it on the register.`
        : " No warehouse owner is named on it, so this comes to you: you put it on the register.";
    }
    if (!uid) continue;
    const mine = `${uid}|${x.l.project_id}`;
    waiting.set(mine, [...(waiting.get(mine) ?? []), { stage: x.stage }]);
    if (done.has(`${uid}|${x.l.id}|${x.stage}`)) continue;
    toSend.push({ ...x, uid, note });
  }
  if (!toSend.length) return 0;

  // One person, one project: a few are each their own notice; more are one.
  const groups = new Map<string, Due[]>();
  for (const x of toSend) {
    const k = `${x.uid}|${x.l.project_id}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const rows: NoticeRow[] = [];
  for (const list of groups.values()) {
    const { uid, l: first } = list[0];
    if (list.length <= MAX_SINGLE) {
      for (const x of list) rows.push({
        org_id: orgId, user_id: uid, kind: "material_verify", title: x.r.title, body: `${x.r.body}${x.note}`,
        link: `/projects/${x.l.project_id}?tab=materials&line=${x.l.id}`, resource_type: "project_material", resource_id: x.l.id,
        metadata: { item: x.l.item, status: x.l.status, stage: x.stage, due: x.stage.slice(0, 10) },
      });
      continue;
    }
    // Counted from everything waiting on this person here; `stages` below
    // records only what is newly sent tonight.
    const all: Array<{ stage: string }> = waiting.get(`${uid}|${first.project_id}`) ?? list;
    const late = all.filter((x) => x.stage.includes(":late")).length;
    const today = all.filter((x) => x.stage.endsWith(":today")).length;
    const soon = all.length - late - today;
    const parts = [late ? `${late} late` : "", today ? `${today} due today` : "", soon ? `${soon} due in the next ${REMIND_DAYS} days` : ""].filter(Boolean);
    const name = projectOf.get(first.project_id)?.name?.trim();
    rows.push({
      org_id: orgId, user_id: uid, kind: "material_verify",
      title: `${all.length} materials to check${name ? ` on ${name}` : ""}`,
      body: `${parts.join(", ")}. Each shows on the register with its date; mark them "Received, checked" once they are.`,
      link: `/projects/${first.project_id}?tab=materials`, resource_type: "project", resource_id: first.project_id,
      metadata: { count: all.length, stages: Object.fromEntries(list.map((x) => [x.l.id, x.stage])), due: all.map((x) => x.stage.slice(0, 10)).sort()[0] },
    });
  }
  // On the bell, and by email too when it's due today or late (3 days
  // ahead stays on the bell: lib/emailPrefs), through the one sender
  // (lib/notify/sendNotices). The email sender checks each person's
  // settings; the maintenance run sends the queue right after this.
  const emailOf = new Map<string, string>();
  for (const m of (members ?? []) as Array<{ user_id: string; user_email: string | null }>) if (m.user_email?.trim()) emailOf.set(m.user_id, m.user_email.trim());
  for (const o of (orgPeople ?? []) as Array<{ uid: string; email: string | null }>) if (o.email?.trim()) emailOf.set(o.uid, o.email.trim());
  const told = await sendNotices({
    db: supabase, rows, emailOf: (uid: string) => emailOf.get(uid),
    mailFor: (_row, plain) => plain && { ...plain, resourceType: null, metadata: { materials: true } },
  });
  if (told.error) throw new Error(told.error);
  // A queue that didn't take the emails is said in the run's report (the
  // bell notices are in, so tomorrow's run won't send these again).
  const mailed = await told.mail;
  if (mailed.error) throw new Error(`${rows.length} reminder${rows.length === 1 ? "" : "s"} went on the bell, but the emails weren't queued: ${mailed.error}`);
  return rows.length;
}
