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
import { verifyDate, type MaterialStatus } from "@/lib/materials";
import { emailEventFor } from "@/lib/emailPrefs";
import { emailUrl } from "@/lib/emailUrl";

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
const dayWord = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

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
  const { data, error } = await supabase.from("project_materials").select("*").eq("org_id", orgId).not("status", "in", "(checked,used,cancelled)");
  if (error) {
    // No register table in this workspace's database yet: nothing to remind.
    if (/does not exist|schema cache|could not find the table/i.test(error.message)) return 0;
    throw new Error(error.message);
  }
  const lines = (data ?? []) as Line[];
  const projectIds = [...new Set(lines.map((l) => l.project_id))];
  if (!projectIds.length) return 0;

  // Each project's name and time zone (a database without the time zone
  // column still names them).
  let projects: Array<{ id: string; name: string | null; timezone?: string | null }> = [];
  {
    const withTz = await supabase.from("projects").select("id, name, timezone").in("id", projectIds);
    if (!withTz.error) projects = (withTz.data ?? []) as typeof projects;
    else {
      const plain = await supabase.from("projects").select("id, name").in("id", projectIds);
      projects = (plain.data ?? []) as typeof projects;
    }
  }
  const projectOf = new Map(projects.map((p) => [p.id, p]));

  const due = lines.flatMap((l) => {
    const today = readingDay(now, projectOf.get(l.project_id)?.timezone);
    const d = verifyDate({ verifyBy: l.verify_by ?? null, needBy: l.need_by });
    if (!d) return [];
    const stage = reminderStage(d, today);
    const r = stage ? reminderFor(l, now, today) : null;
    return stage && r ? [{ l, stage, r }] : [];
  });
  if (!due.length) return 0;

  // Who each line's owner is: the project's people, then the workspace's.
  const [{ data: members }, { data: orgPeople }] = await Promise.all([
    supabase.from("project_members").select("project_id, user_id, user_name, user_email").in("project_id", projectIds),
    supabase.from("org_members").select("uid, email, display_name").eq("org_id", orgId).eq("status", "active"),
  ]);
  const find = personFinder(
    (members ?? []) as Array<{ project_id: string; user_id: string; user_name: string | null; user_email: string | null }>,
    (orgPeople ?? []) as Array<{ uid: string; email: string | null; display_name: string | null }>,
  );

  // What each person was already told about each line (this stage once).
  const { data: sent } = await supabase.from("notifications").select("user_id, resource_id, metadata")
    .eq("org_id", orgId).in("kind", STAGE_KINDS).gte("created_at", new Date(now - 120 * DAY).toISOString());
  const done = new Set<string>();
  for (const s of (sent ?? []) as Array<{ user_id: string; resource_id: string | null; metadata: Record<string, unknown> | null }>) {
    const st = s.metadata?.stage;
    if (typeof st === "string" && s.resource_id) done.add(`${s.user_id}|${s.resource_id}|${st}`);
    const many = s.metadata?.stages;
    if (many && typeof many === "object") for (const [lineId, v] of Object.entries(many as Record<string, unknown>)) if (typeof v === "string") done.add(`${s.user_id}|${lineId}|${v}`);
  }

  type Due = { l: Line; stage: string; r: { title: string; body: string }; uid: string; note: string };
  const toSend: Due[] = [];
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
    if (!uid || done.has(`${uid}|${x.l.id}|${x.stage}`)) continue;
    toSend.push({ ...x, uid, note });
  }
  if (!toSend.length) return 0;

  // One person, one project: a few are each their own notice; more are one.
  const groups = new Map<string, Due[]>();
  for (const x of toSend) {
    const k = `${x.uid}|${x.l.project_id}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const rows: Array<Record<string, unknown>> = [];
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
    const late = list.filter((x) => x.stage.includes(":late")).length;
    const today = list.filter((x) => x.stage.endsWith(":today")).length;
    const soon = list.length - late - today;
    const parts = [late ? `${late} late` : "", today ? `${today} due today` : "", soon ? `${soon} due in the next ${REMIND_DAYS} days` : ""].filter(Boolean);
    const name = projectOf.get(first.project_id)?.name?.trim();
    rows.push({
      org_id: orgId, user_id: uid, kind: "material_verify",
      title: `${list.length} materials to check${name ? ` on ${name}` : ""}`,
      body: `${parts.join(", ")}. Each shows on the register with its date; mark them "Received, checked" once they are.`,
      link: `/projects/${first.project_id}?tab=materials`, resource_type: "project", resource_id: first.project_id,
      metadata: { count: list.length, stages: Object.fromEntries(list.map((x) => [x.l.id, x.stage])), due: list.map((x) => x.stage.slice(0, 10)).sort()[0] },
    });
  }
  const { error: insErr } = await supabase.from("notifications").insert(rows);
  if (insErr) throw new Error(insErr.message);
  // By email too when it's due today or late (3 days ahead stays on the
  // bell: lib/emailPrefs). The sender checks each person's settings; the
  // maintenance run sends the queue right after this.
  const emailOf = new Map<string, string>();
  for (const m of (members ?? []) as Array<{ user_id: string; user_email: string | null }>) if (m.user_email?.trim()) emailOf.set(m.user_id, m.user_email.trim());
  for (const o of (orgPeople ?? []) as Array<{ uid: string; email: string | null }>) if (o.email?.trim()) emailOf.set(o.uid, o.email.trim());
  const mail = rows.flatMap((r) => {
    const uid = String(r.user_id), to = emailOf.get(uid);
    const ev = emailEventFor(String(r.kind), r.metadata as Record<string, unknown>);
    return ev && to ? [{
      org_id: orgId, to_user_id: uid, to_email: to, subject: String(r.title),
      body_text: `${String(r.body)}\n\nOpen it: ${emailUrl(String(r.link))}`,
      resource_type: null, resource_id: r.resource_id, event_type: ev, status: "queued",
      metadata: { materials: true },
    }] : [];
  });
  if (mail.length) await supabase.from("email_notifications").insert(mail).then(() => undefined, () => undefined);
  return rows.length;
}
