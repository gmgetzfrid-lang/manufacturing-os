// lib/materialNotices.ts - a material line tells its people what changed.
//
// Dec 10: he set a line's verify-by date, marked it Ordered, and nobody heard
// a thing. A line has its people: the warehouse owner (gets it in and checks
// it), the crew owner (makes sure it's used on the job), whoever put it on the
// register, and the project's owner. When it changes, the people it matters
// to hear at once, on the bell:
//   * named as an owner: told so, with the date and what reminders follow;
//   * its status moved: told who it matters to (STATUS_AUDIENCE), never the
//     person who moved it, and nothing for steps only the doer cares about;
//   * its verify-by date is already close: the owner's reminder now, not
//     at the next night's run (the run won't send that one again).
// One save sends one notice per person. What was sent, and to whom, comes
// back to the screen (Told) so it can say so.

import { supabase } from "@/lib/supabase";
import type { NotificationKind } from "@/lib/inAppNotifications";
import { saveMaterial, verifyDate, STATUS_WORD, type MaterialFields, type MaterialStatus, type SavedMaterial } from "@/lib/materials";
import { dayIn, personFinder, reminderFor, reminderStage } from "@/lib/materialReminders";
import { emailEventFor } from "@/lib/emailPrefs";
import { queueEmail } from "@/lib/notifications";
import { emailUrl } from "@/lib/emailUrl";

export type LineRole = "owner" | "crew" | "creator" | "projectOwner";
export const ROLE_WORD: Record<LineRole, string> = { owner: "warehouse owner", crew: "crew owner", creator: "added the line", projectOwner: "project owner" };

/** Who hears of a move to each status (never the one who moved it). */
export const STATUS_AUDIENCE: Record<MaterialStatus, LineRole[]> = {
  to_specify: [],
  ready: [],
  ordered: ["owner", "creator"],
  at_vendor: ["owner", "creator"],
  received: ["creator", "owner", "crew"],
  checked: ["creator", "crew"],
  used: ["creator"],
  short: ["creator", "owner", "crew", "projectOwner"],
  cancelled: ["owner", "crew"],
};

export interface PlannedNotice { role: LineRole; kind: NotificationKind; title: string; body: string; stage?: string; rank: number }

const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const forWo = (wo: string) => (wo.trim() ? ` for work order ${wo.trim()}` : "");
const dayWord = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function statusWords(m: MaterialFields, by: string): { title: string; body: string } {
  const item = m.item.trim() || "A material";
  const wo = forWo(m.workOrder);
  const d = verifyDate(m);
  switch (m.status) {
    case "ordered": return { title: `Ordered: ${item}`, body: `${by} marked it ordered${wo}.${d ? ` It's to be in hand and checked by ${dayWord(d)}.` : ""}` };
    case "at_vendor": return { title: `At the shop: ${item}`, body: `${by} sent it out for repair${wo}${m.eta ? `, back ${dayWord(m.eta)}` : ""}.` };
    case "received": return { title: `Delivered: ${item}`, body: `${by} marked it received${wo}. Next: check it and mark it "Received, checked".` };
    case "checked": return { title: `Checked and ready: ${item}`, body: `${by} checked it${wo}. It's ready for the job.` };
    case "used": return { title: `Used on the job: ${item}`, body: `${by} marked it used${wo}.` };
    case "short": return { title: `Short or wrong: ${item}`, body: `${by} marked it short or wrong${wo}.${m.question.trim() ? ` "${m.question.trim()}"` : ""} Open the line to sort it out.` };
    case "cancelled": return { title: `Cancelled: ${item}`, body: `${by} cancelled it${wo}.` };
    default: return { title: `${STATUS_WORD[m.status]}: ${item}`, body: `${by} changed it${wo}.` };
  }
}

/** The notices a change sends, by whom they're for (`was` null: a new
 *  line). `today` is the project's day ("YYYY-MM-DD"). Lower rank wins
 *  when one person is more than one of the roles. */
export function planNotices(was: MaterialFields | null, now: MaterialFields, by: string, at: number, today: string): PlannedNotice[] {
  const out: PlannedNotice[] = [];
  const item = now.item.trim() || "A material";
  const d = verifyDate(now);
  if (key(now.owner) && key(now.owner) !== key(was?.owner)) out.push({
    role: "owner", kind: "material_assigned", rank: 0, title: `You own ${item}`,
    body: `${by} named you its warehouse owner${forWo(now.workOrder)}: get it in and check it${d ? ` by ${dayWord(d)}` : ""}. Reminders come 3 days before, on the day, and weekly if it's late.`,
  });
  if (key(now.crewOwner) && key(now.crewOwner) !== key(was?.crewOwner)) out.push({
    role: "crew", kind: "material_assigned", rank: 0, title: `You're the crew owner of ${item}`,
    body: `${by} named you${forWo(now.workOrder)}: make sure it's used on the job. You'll hear when it's delivered and when it's checked.`,
  });
  const moved = was ? was.status !== now.status : !["to_specify", "ready"].includes(now.status);
  if (moved) for (const role of STATUS_AUDIENCE[now.status]) out.push({ role, kind: "material_status", rank: 1, ...statusWords(now, by) });
  if (d && (!was || verifyDate(was) !== d)) {
    const stage = reminderStage(d, today);
    const r = stage ? reminderFor({ item, status: now.status, need_by: now.needBy, verify_by: now.verifyBy }, at, today) : null;
    if (stage && r) out.push({ role: "owner", kind: "material_verify", rank: 2, title: r.title, body: r.body, stage });
  }
  return out;
}

export interface Told {
  /** Who was told, and as what ("crew owner"). */
  told: Array<{ name: string; as: string }>;
  /** Named on the line but nobody here goes by it: not told. */
  notTold: Array<{ name: string; as: string }>;
  /** The notices couldn't be saved. */
  failed?: boolean;
}

/** Send what a change to a line calls for. Best-effort: never throws. */
export async function tellLinePeople(input: {
  orgId: string; projectId: string; line: SavedMaterial; was: MaterialFields | null; actor: { id: string | null; name: string | null };
}): Promise<Told> {
  const { orgId, projectId, line, was, actor } = input;
  try {
    const [pm, om, proj] = await Promise.all([
      supabase.from("project_members").select("project_id, user_id, user_name, user_email, role").eq("project_id", projectId),
      supabase.from("org_members").select("uid, email, display_name").eq("org_id", orgId).eq("status", "active"),
      supabase.from("projects").select("timezone").eq("id", projectId).maybeSingle(),
    ]);
    const members = (pm.data ?? []) as Array<{ project_id: string; user_id: string; user_name: string | null; user_email: string | null; role: string | null }>;
    const org = (om.data ?? []) as Array<{ uid: string; email: string | null; display_name: string | null }>;
    const find = personFinder(members, org);
    const nameOf = (uid: string | null | undefined): string | null => {
      if (!uid) return null;
      const m = members.find((x) => x.user_id === uid);
      const o = org.find((x) => x.uid === uid);
      return (o?.display_name || m?.user_name || o?.email || m?.user_email || "").trim() || null;
    };
    const by = nameOf(actor.id) ?? actor.name ?? "Someone";
    const tz = (proj.data as { timezone?: string | null } | null)?.timezone ?? null;
    const plan = planNotices(was, line, by, Date.now(), dayIn(Date.now(), tz));
    if (!plan.length) return { told: [], notTold: [] };

    const holder: Record<LineRole, { uid: string | null; name: string }> = {
      owner: { uid: find(projectId, line.owner), name: line.owner.trim() },
      crew: { uid: find(projectId, line.crewOwner), name: line.crewOwner.trim() },
      creator: { uid: line.createdBy ?? null, name: nameOf(line.createdBy) ?? line.createdByName ?? "" },
      projectOwner: (() => { const o = members.find((m) => m.role === "owner"); return { uid: o?.user_id ?? null, name: nameOf(o?.user_id) ?? "" }; })(),
    };
    // One notice per person: the first by rank; a status move rides along
    // on a "you're named" notice.
    const per = new Map<string, { n: PlannedNotice; as: LineRole[]; extra: string; stage?: string }>();
    const notTold = new Map<string, { name: string; as: string }>();
    for (const n of [...plan].sort((a, b) => a.rank - b.rank)) {
      const h = holder[n.role];
      if (!h.uid) {
        if (h.name && (n.role === "owner" || n.role === "crew")) notTold.set(`${n.role}|${key(h.name)}`, { name: h.name, as: ROLE_WORD[n.role] });
        continue;
      }
      if (h.uid === actor.id) continue;
      const had = per.get(h.uid);
      if (!had) { per.set(h.uid, { n, as: [n.role], extra: "", stage: n.stage }); continue; }
      if (!had.as.includes(n.role)) had.as.push(n.role);
      if (n.kind === "material_status" && had.n.kind === "material_assigned" && !had.extra) had.extra = ` It's ${STATUS_WORD[line.status].toLowerCase()} now.`;
      if (n.stage && !had.stage) had.stage = n.stage;
    }
    if (!per.size) return { told: [], notTold: [...notTold.values()] };
    const rows = [...per].map(([uid, x]) => ({
      org_id: orgId, user_id: uid, kind: x.n.kind, title: x.n.title, body: `${x.n.body}${x.extra}`,
      link: `/projects/${projectId}?tab=materials&line=${line.id}`, resource_type: "project_material", resource_id: line.id,
      actor_user_id: actor.id, actor_name: by,
      metadata: {
        item: line.item, status: line.status, ...(x.stage ? { stage: x.stage } : {}),
        // A thing to do by a date (named its owner, or its reminder): the
        // date, so "needs you" counts it once it's late.
        ...(x.n.kind !== "material_status" && verifyDate(line) ? { due: verifyDate(line) } : {}),
      },
    }));
    const { error } = await supabase.from("notifications").insert(rows);
    if (error) return { told: [], notTold: [...notTold.values()], failed: true };
    // By email too, for the ones that need someone to act (named owner,
    // delivered or short, due today or late: lib/emailPrefs). The person's
    // settings decide; the save doesn't wait on it.
    const emailOf = (uid: string) => (org.find((x) => x.uid === uid)?.email || members.find((m) => m.user_id === uid)?.user_email || "").trim();
    void Promise.all(rows.map((r) => {
      const ev = emailEventFor(r.kind, r.metadata);
      const to = emailOf(r.user_id);
      if (!ev || !to) return undefined;
      return queueEmail({
        orgId, toUserId: r.user_id, toEmail: to, subject: r.title,
        bodyText: `${r.body}\n\nOpen it: ${emailUrl(r.link)}`,
        resourceId: line.id, eventType: ev, metadata: { item: line.item, status: line.status },
      });
    })).catch(() => undefined);
    return {
      told: [...per].map(([uid, x]) => ({ name: nameOf(uid) ?? "someone", as: x.as.map((r) => ROLE_WORD[r]).join(" and ") })),
      notTold: [...notTold.values()],
    };
  } catch {
    return { told: [], notTold: [], failed: true };
  }
}

/** Save a line, then tell its people (waits up to 5 s for that; the save
 *  itself never waits on it failing). */
export async function saveAndTell(input: Parameters<typeof saveMaterial>[0]): Promise<SavedMaterial & { told: Told | null }> {
  const saved = await saveMaterial(input);
  const told = await Promise.race([
    tellLinePeople({ orgId: input.orgId, projectId: input.projectId, line: saved, was: input.was ?? null, actor: input.actor }),
    new Promise<null>((r) => setTimeout(() => r(null), 5_000)),
  ]);
  return { ...saved, told };
}

/** What to say on screen after saves: null when there was nobody to tell. */
export function toldWords(all: Told[]): { tone: "success" | "warning"; title: string; message: string } | null {
  const told = new Map<string, string>();
  const notTold = new Map<string, string>();
  let failed = false;
  for (const t of all) {
    for (const x of t.told) told.set(x.name, told.has(x.name) ? told.get(x.name)! : x.as);
    for (const x of t.notTold) notTold.set(x.name, x.as);
    failed ||= !!t.failed;
  }
  if (failed) return { tone: "warning", title: "Saved, but nobody was told", message: "The notices didn't go out. Save the line again to send them." };
  if (notTold.size) {
    const [name, as] = [...notTold][0];
    const more = notTold.size - 1;
    return {
      tone: "warning",
      title: `${name} wasn't told`,
      message: `Nobody here goes by "${name}" (${as})${more ? ` or ${more} other name${more === 1 ? "" : "s"}` : ""}. Pick a name from the list so they hear about it.${told.size ? ` Told: ${[...told.keys()].join(", ")}.` : ""}`,
    };
  }
  if (!told.size) return null;
  const list = [...told];
  return {
    tone: "success",
    title: list.length === 1 ? `Told ${list[0][0]}` : `Told ${list.length} people`,
    message: list.length === 1 ? `As the ${list[0][1]}. It's on their bell now.` : `${list.map(([n, a]) => `${n} (${a})`).join(", ")}. It's on their bell now.`,
  };
}
