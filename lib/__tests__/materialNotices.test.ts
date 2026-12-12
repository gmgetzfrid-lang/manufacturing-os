import { describe, it, expect, vi, beforeEach } from "vitest";

// A made-up workspace: one project, its people, and the workspace's people.
// Every name, tag and date here is invented.
const db = vi.hoisted(() => ({
  lines: [] as Array<Record<string, unknown>>,
  projects: [{ id: "p1", name: "Unit 100 turnaround", timezone: "America/Chicago" }] as Array<Record<string, unknown>>,
  members: [] as Array<Record<string, unknown>>,
  org: [] as Array<Record<string, unknown>>,
  sent: [] as Array<Record<string, unknown>>,
  inserted: [] as Array<Record<string, unknown>>,
  insertError: null as null | { message: string },
  // Every table asked of, and reads or inserts that fail: by table for a
  // read, "insert:<table>" for an insert.
  asked: [] as string[],
  fail: {} as Record<string, { message: string }>,
}));
vi.mock("@/lib/supabase", () => {
  const rowsFor = (t: string) =>
    t === "project_materials" ? db.lines
    : t === "projects" ? db.projects
    : t === "project_members" ? db.members
    : t === "org_members" ? db.org
    : t === "notifications" ? db.sent
    : [];
  const from = (t: string) => {
    db.asked.push(t);
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "in", "not", "gte", "order", "limit"]) q[k] = () => q;
    // Like the database: one request answers 1,000 rows at most, and a
    // range asks for its own slice.
    q.range = async (a: number, b: number) => ({ data: rowsFor(t).slice(a, b + 1), error: null });
    q.maybeSingle = async () => ({ data: rowsFor(t)[0] ?? null, error: null });
    q.insert = async (rows: Array<Record<string, unknown>>) => {
      if (db.insertError) return { error: db.insertError };
      if (db.fail[`insert:${t}`]) return { error: db.fail[`insert:${t}`] };
      db.inserted.push(...rows);
      return { error: null };
    };
    q.then = (ok: (v: unknown) => void) => ok(db.fail[t] ? { data: null, error: db.fail[t] } : { data: rowsFor(t).slice(0, 1000), error: null });
    return q;
  };
  return { supabase: { from } };
});

// Email goes through lib/notifications (its settings check, its queue).
const mail = vi.hoisted(() => ({ queued: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/notifications", () => ({
  queueEmail: async (x: Record<string, unknown>) => { mail.queued.push(x); },
}));

import { reminderStage, reminderDays, readingDay, dayIn, personFinder, scanMaterialReminders, MAX_SINGLE } from "@/lib/materialReminders";
import { planNotices, toldWords, tellLinePeople, mayNotify, STATUS_AUDIENCE } from "@/lib/materialNotices";
import { blankMaterial, changedSince, type MaterialFields, type SavedMaterial } from "@/lib/materials";
import { forgetLoads } from "@/lib/warmLoads";

const line = (x: Partial<MaterialFields> = {}): MaterialFields => ({
  ...blankMaterial(null), item: "Seal rings, E-101 bundle", spec: "Per task sheet", owner: "", crewOwner: "", workOrder: "WO-1001", status: "ready", ...x,
});
const saved = (x: Partial<SavedMaterial> = {}): SavedMaterial => ({
  ...line(), id: "m1", createdBy: "u-adder", createdByName: "Ada Adder", heldBack: [], ...x,
} as SavedMaterial);

beforeEach(() => {
  db.lines = []; db.members = []; db.org = []; db.sent = []; db.inserted = []; db.insertError = null; db.asked = []; db.fail = {};
  mail.queued = [];
  forgetLoads(); // the people lookup is shared for a few seconds
});

describe("reminder stages", () => {
  it("each reminder goes once: 3 days out, on the day, then weekly while late", () => {
    expect(reminderStage("2026-12-14", "2026-12-10")).toBeNull();
    expect(reminderStage("2026-12-14", "2026-12-11")).toBe("2026-12-14:soon");
    expect(reminderStage("2026-12-14", "2026-12-13")).toBe("2026-12-14:soon");
    expect(reminderStage("2026-12-14", "2026-12-14")).toBe("2026-12-14:today");
    expect(reminderStage("2026-12-14", "2026-12-15")).toBe("2026-12-14:late0");
    expect(reminderStage("2026-12-14", "2026-12-21")).toBe("2026-12-14:late0");
    expect(reminderStage("2026-12-14", "2026-12-22")).toBe("2026-12-14:late1");
  });
  it("says which days they come, leaving out a day already gone", () => {
    expect(reminderDays("2026-12-14", "2026-12-01")).toEqual({ before: "2026-12-11", on: "2026-12-14", after: "2026-12-15" });
    expect(reminderDays("2026-12-14", "2026-12-12").before).toBeNull();
  });
  it("dates the night run for the next morning where the project is", () => {
    const run = Date.parse("2026-12-10T03:00:00Z"); // 9 PM the evening before in Chicago
    expect(dayIn(run, "America/Chicago")).toBe("2026-12-09");
    expect(readingDay(run, "America/Chicago")).toBe("2026-12-10");
    expect(dayIn(run, "Not/A_Zone")).toBe("2026-12-10");
  });
});

describe("finding a line's people", () => {
  const find = personFinder(
    [{ project_id: "p1", user_id: "u-pat", user_name: "Pat Planner", user_email: "pat@example.test" }],
    [
      { uid: "u-pat", email: "pat@example.test", display_name: "Pat Planner" },
      { uid: "u-lee1", email: "lee1@example.test", display_name: "Lee" },
      { uid: "u-lee2", email: "lee2@example.test", display_name: "Lee" },
      { uid: "u-sam", email: "sam@example.test", display_name: "Sam Stores" },
    ],
  );
  it("by name or email, the project's people first, then the workspace's", () => {
    expect(find("p1", " pat planner ")).toBe("u-pat");
    expect(find("p1", "PAT@example.test")).toBe("u-pat");
    expect(find("p1", "Sam Stores")).toBe("u-sam");
  });
  it("nobody for a name two people share, or a name nobody goes by", () => {
    expect(find("p1", "Lee")).toBeNull();
    expect(find("p1", "lee2@example.test")).toBe("u-lee2");
    expect(find("p1", "Warehouse")).toBeNull();
    expect(find("p1", "")).toBeNull();
  });
});

describe("what a change to a line sends", () => {
  const at = Date.parse("2026-12-10T15:00:00Z");
  it("a new owner hears they own it; the move to Ordered goes to the owner and the adder", () => {
    const plan = planNotices(line(), line({ owner: "Sam Stores", status: "ordered", verifyBy: "2026-12-20" }), "Pat Planner", at, "2026-12-10");
    expect(plan.map((n) => [n.role, n.kind])).toEqual([["owner", "material_assigned"], ["owner", "material_status"], ["creator", "material_status"]]);
    expect(plan[0].title).toBe("You own Seal rings, E-101 bundle");
    expect(plan[1].title).toBe("Ordered: Seal rings, E-101 bundle");
    expect(plan[1].body).toContain("by Sun, Dec 20");
  });
  it("Delivered tells the adder, the owner and the crew", () => {
    const was = line({ owner: "Sam Stores", crewOwner: "Lee", status: "ordered" });
    const plan = planNotices(was, { ...was, status: "received" }, "Sam Stores", at, "2026-12-10");
    expect(plan.map((n) => n.role)).toEqual(STATUS_AUDIENCE.received);
    expect(plan[0].title).toBe("Received: Seal rings, E-101 bundle");
  });
  it("nothing for steps only the doer cares about, or a save that changed nothing", () => {
    expect(planNotices(null, line({ status: "to_specify" }), "Pat", at, "2026-12-10")).toEqual([]);
    expect(planNotices(null, line({ status: "ready" }), "Pat", at, "2026-12-10")).toEqual([]);
    const same = line({ owner: "Sam Stores", status: "ordered" });
    expect(planNotices(same, { ...same, spec: "Changed words" }, "Pat", at, "2026-12-10")).toEqual([]);
  });
  it("a verify-by date already close sends the owner's reminder now, once per date", () => {
    const was = line({ owner: "Sam Stores", status: "ordered" });
    const plan = planNotices(was, { ...was, verifyBy: "2026-12-12" }, "Pat", at, "2026-12-10");
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ role: "owner", kind: "material_verify", stage: "2026-12-12:soon" });
    expect(planNotices(was, { ...was, verifyBy: "2026-12-30" }, "Pat", at, "2026-12-10")).toEqual([]);
  });
  it("a form saved over a line that moved under it sends only what it changed: no old status, no notice", () => {
    // The form opened on a Received line; "Mark checked" moved the line under
    // it; then the quantity was changed in the form and saved.
    const opened = line({ crewOwner: "Alex", status: "received" });
    const current = { ...opened, status: "checked" as const };
    const typed = { ...opened, qty: "12" };
    expect(changedSince(opened, typed)).toEqual({ qty: "12" });
    const fields = { ...current, ...changedSince(opened, typed) };
    expect(fields.status).toBe("checked");
    expect(fields.qty).toBe("12");
    expect(planNotices(current, fields, "Alex", at, "2026-12-10")).toEqual([]);
    // The whole copy the form held, as it used to be sent, said Received again.
    expect(planNotices(current, typed, "Alex", at, "2026-12-10").map((n) => n.title)).toContain("Received: Seal rings, E-101 bundle");
  });
});

describe("telling them", () => {
  beforeEach(() => {
    db.members = [
      { project_id: "p1", user_id: "u-pat", user_name: "Pat Planner", user_email: "pat@example.test", role: "owner" },
      { project_id: "p1", user_id: "u-adder", user_name: "Ada Adder", user_email: "ada@example.test", role: "member" },
    ];
    db.org = [
      { uid: "u-pat", email: "pat@example.test", display_name: "Pat Planner" },
      { uid: "u-adder", email: "ada@example.test", display_name: "Ada Adder" },
      { uid: "u-sam", email: "sam@example.test", display_name: "Sam Stores" },
    ];
  });
  it("one notice per person, never the one who saved it, and says who was told", async () => {
    const was = line();
    const now = saved({ owner: "Sam Stores", crewOwner: "Night crew", status: "ordered" });
    const told = await tellLinePeople({ orgId: "o1", projectId: "p1", line: now, was, actor: { id: "u-adder", name: "Ada Adder" } });
    expect(db.inserted.map((r) => [r.user_id, r.kind])).toEqual([["u-sam", "material_assigned"]]);
    expect(db.inserted[0].body).toMatch(/It's ordered now\.$/);
    expect(db.inserted[0].link).toBe("/projects/p1?tab=materials&line=m1");
    expect(told.told).toEqual([{ name: "Sam Stores", as: "warehouse owner" }]);
    expect(told.notTold).toEqual([{ name: "Night crew", as: "crew owner" }]);
  });
  it("a save that changes nothing a notice cares about reads nothing and tells nobody", async () => {
    const was = line({ owner: "Sam Stores", status: "ordered" });
    const told = await tellLinePeople({ orgId: "o1", projectId: "p1", line: saved({ ...was, qty: "12", note: "Two boxes" }), was, actor: { id: "u-adder", name: "Ada Adder" } });
    expect(told).toEqual({ told: [], notTold: [] });
    expect(db.asked).toEqual([]);
    expect(mayNotify(was, { ...was, status: "received" })).toBe(true);
    expect(mayNotify(null, line({ status: "ready" }))).toBe(false);
  });
  it("the check-by date is the warehouse owner's to meet, not the crew owner's", async () => {
    db.org.push({ uid: "u-lee", email: "lee@example.test", display_name: "Lee Crew" });
    const now = saved({ owner: "Sam Stores", crewOwner: "Lee Crew", verifyBy: "2026-12-30" });
    await tellLinePeople({ orgId: "o1", projectId: "p1", line: now, was: line(), actor: { id: "u-adder", name: "Ada Adder" } });
    const meta = Object.fromEntries(db.inserted.map((r) => [String(r.user_id), r.metadata as Record<string, unknown>] as const));
    expect(meta["u-sam"].due).toBe("2026-12-30");
    expect(meta["u-lee"]).not.toHaveProperty("due");
  });
  it("emails the ones that need someone to act: a new owner, and Delivered", async () => {
    const was = line();
    await tellLinePeople({ orgId: "o1", projectId: "p1", line: saved({ owner: "Sam Stores", status: "ordered" }), was, actor: { id: "u-adder", name: "Ada Adder" } });
    await Promise.resolve();
    expect(mail.queued.map((m) => [m.toUserId, m.toEmail, m.eventType])).toEqual([["u-sam", "sam@example.test", "material_assigned"]]);
    expect(mail.queued[0].bodyText).toMatch(/Open it: .*tab=materials&line=m1/);

    mail.queued = [];
    const ordered = line({ owner: "Sam Stores", status: "ordered" });
    await tellLinePeople({ orgId: "o1", projectId: "p1", line: saved({ owner: "Sam Stores", status: "received" }), was: ordered, actor: { id: "u-sam", name: "Sam Stores" } });
    await Promise.resolve();
    expect(mail.queued.map((m) => [m.toUserId, m.eventType])).toEqual([["u-adder", "material_delivered"]]);
  });
  it("no email for a line just marked Ordered: the bell is enough", async () => {
    const was = line({ owner: "Sam Stores", status: "ready" });
    await tellLinePeople({ orgId: "o1", projectId: "p1", line: saved({ owner: "Sam Stores", status: "ordered" }), was, actor: { id: "u-pat", name: "Pat Planner" } });
    await Promise.resolve();
    expect(db.inserted.length).toBeGreaterThan(0);
    expect(mail.queued).toEqual([]);
  });
  it("a people list that can't be read is a failed tell, not a wrong name; the next try reads again", async () => {
    db.fail.project_members = { message: "connection reset" };
    const input = { orgId: "o1", projectId: "p1", line: saved({ owner: "Sam Stores", status: "ordered" }), was: line(), actor: { id: "u-pat", name: "Pat Planner" } };
    const told = await tellLinePeople(input);
    expect(told).toMatchObject({ told: [], notTold: [], failed: true });
    expect(db.inserted).toEqual([]);
    db.fail = {};
    expect((await tellLinePeople(input)).told.map((x) => x.name)).toEqual(["Sam Stores", "Ada Adder"]);
  });
  it("says so when the notices can't be saved, and doesn't throw", async () => {
    db.insertError = { message: "permission denied" };
    const told = await tellLinePeople({ orgId: "o1", projectId: "p1", line: saved({ owner: "Sam Stores", status: "ordered" }), was: line(), actor: { id: "u-pat", name: "Pat Planner" } });
    expect(told.failed).toBe(true);
    const words = toldWords([told]);
    expect(words?.title).toBe("Saved, but the notices didn't go out");
    // Saving the line again would find no change and send nothing: the
    // failed tell itself is sent again, with what the line was before.
    db.insertError = null;
    const again = await words?.again?.();
    expect(again?.[0].failed).toBeUndefined();
    expect(again?.[0].told.map((x) => x.name)).toEqual(["Sam Stores", "Ada Adder"]);
    expect(db.inserted.map((r) => r.user_id)).toEqual(["u-sam", "u-adder"]);
  });
});

describe("what the screen says after saves", () => {
  it("names who was told, or who wasn't, or nothing at all", () => {
    expect(toldWords([{ told: [], notTold: [] }])).toBeNull();
    expect(toldWords([{ told: [{ name: "Sam Stores", as: "warehouse owner" }], notTold: [] }])).toMatchObject({ tone: "success", title: "Told Sam Stores" });
    expect(toldWords([
      { told: [{ name: "Sam Stores", as: "warehouse owner" }], notTold: [] },
      { told: [{ name: "Ada Adder", as: "added the line" }], notTold: [] },
    ])?.title).toBe("Told 2 people");
    const miss = toldWords([{ told: [{ name: "Sam Stores", as: "warehouse owner" }], notTold: [{ name: "Night crew", as: "crew owner" }] }]);
    expect(miss).toMatchObject({ tone: "warning", title: "Night crew wasn't told" });
    expect(miss?.message).toContain("Told: Sam Stores.");
  });
});

describe("the nightly reminder run", () => {
  const run = Date.parse("2026-12-10T03:00:00Z"); // reads as Dec 10 in Chicago
  const open = (id: string, x: Record<string, unknown> = {}) => ({
    id, org_id: "o1", project_id: "p1", item: `Item ${id}`, owner: "Sam Stores", status: "ordered", need_by: null, verify_by: "2026-12-12", kind: "material", created_by: "u-adder", ...x,
  });
  beforeEach(() => {
    db.members = [{ project_id: "p1", user_id: "u-adder", user_name: "Ada Adder", user_email: "ada@example.test" }];
    db.org = [{ uid: "u-sam", email: "sam@example.test", display_name: "Sam Stores" }, { uid: "u-adder", email: "ada@example.test", display_name: "Ada Adder" }];
  });
  it("reminds the owner once per stage", async () => {
    db.lines = [open("a")];
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    expect(db.inserted[0]).toMatchObject({ user_id: "u-sam", kind: "material_verify", metadata: { stage: "2026-12-12:soon", due: "2026-12-12" } });
    db.sent = db.inserted.map((r) => ({ user_id: r.user_id, resource_id: r.resource_id, metadata: r.metadata }));
    db.inserted = [];
    expect(await scanMaterialReminders("o1", run)).toBe(0);
  });
  it("a people list that can't be read sends nothing and says so, not the reminder to the wrong person", async () => {
    db.lines = [open("a")];
    db.fail.org_members = { message: "connection reset" };
    await expect(scanMaterialReminders("o1", run)).rejects.toThrow(/people couldn't be read/);
    expect(db.inserted).toEqual([]);
  });
  it("emails that can't be queued are said in the run's report", async () => {
    db.lines = [open("a", { verify_by: "2026-12-10" })]; // due today: goes by email too
    db.fail["insert:email_notifications"] = { message: "permission denied" };
    await expect(scanMaterialReminders("o1", run)).rejects.toThrow(/1 reminder went on the bell, but the emails weren't queued: permission denied/);
    expect(db.inserted.map((r) => r.kind)).toEqual(["material_verify"]);
  });
  it("a name nobody goes by comes to whoever added the line, saying why", async () => {
    db.lines = [open("a", { owner: "Warehouse" })];
    await scanMaterialReminders("o1", run);
    expect(db.inserted[0].user_id).toBe("u-adder");
    expect(db.inserted[0].body).toContain(`Nobody here goes by "Warehouse"`);
  });
  it("a finished, cancelled or archived job reminds nobody; a paused one still does", async () => {
    const kept = db.projects;
    try {
      db.lines = [open("a")];
      for (const status of ["completed", "cancelled", "archived"]) {
        db.projects = [{ id: "p1", name: "Unit 100", timezone: "America/Chicago", status }];
        expect(await scanMaterialReminders("o1", run)).toBe(0);
      }
      // A line whose project is gone reminds nobody either.
      db.projects = [];
      expect(await scanMaterialReminders("o1", run)).toBe(0);
      expect(db.inserted).toEqual([]);
      db.projects = [{ id: "p1", name: "Unit 100", timezone: "America/Chicago", status: "paused" }];
      expect(await scanMaterialReminders("o1", run)).toBe(1);
    } finally { db.projects = kept; }
  });
  it("more than a few at once for one person is one notice that counts them", async () => {
    db.lines = Array.from({ length: MAX_SINGLE + 1 }, (_, i) => open(`l${i}`, i === 0 ? { verify_by: "2026-12-10" } : {}));
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    expect(db.inserted[0].title).toBe(`${MAX_SINGLE + 1} materials to check on Unit 100 turnaround`);
    expect(db.inserted[0].body).toMatch(/^1 due today, 4 due in the next 3 days\./);
    expect(db.inserted[0].metadata).toMatchObject({ count: MAX_SINGLE + 1, due: "2026-12-10" });
    // Each line's stage is remembered, so the next run doesn't send it again.
    db.sent = db.inserted.map((r) => ({ user_id: r.user_id, resource_id: r.resource_id, metadata: r.metadata }));
    db.inserted = [];
    expect(await scanMaterialReminders("o1", run)).toBe(0);
  });
  it("a second group for the same project counts everything still waiting, and records only what is new", async () => {
    const first = Array.from({ length: MAX_SINGLE + 1 }, (_, i) => open(`a${i}`));
    db.lines = first;
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    db.sent = db.inserted.map((r) => ({ user_id: r.user_id, resource_id: r.resource_id, metadata: r.metadata }));
    db.inserted = [];
    // The next night as many again come due; the first ones still aren't checked.
    const more = Array.from({ length: MAX_SINGLE + 1 }, (_, i) => `b${i}`);
    db.lines = [...first, ...more.map((id) => open(id))];
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    expect(String(db.inserted[0].title)).toMatch(new RegExp(`^${2 * (MAX_SINGLE + 1)} materials to check on `));
    const meta = db.inserted[0].metadata as { count: number; stages: Record<string, string> };
    expect(meta.count).toBe(2 * (MAX_SINGLE + 1));
    expect(Object.keys(meta.stages).sort()).toEqual(more);
  });
  it("remembers who was told past the first 1,000 notices, and reads lines past 1,000", async () => {
    // A busy job: 1,200 older notices sit ahead of the one that matters.
    db.lines = [open("a")];
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    const old = Array.from({ length: 1200 }, (_, i) => ({ user_id: "u-pat", resource_id: `x${i}`, metadata: { stage: "2026-11-01:soon" } }));
    db.sent = [...old, ...db.inserted.map((r) => ({ user_id: r.user_id, resource_id: r.resource_id, metadata: r.metadata }))];
    db.inserted = [];
    expect(await scanMaterialReminders("o1", run)).toBe(0);
    // And a due line that is row 1,101 of the register still gets its reminder.
    db.sent = [];
    db.lines = [...Array.from({ length: 1100 }, (_, i) => open(`n${i}`, { verify_by: null })), open("late-row")];
    expect(await scanMaterialReminders("o1", run)).toBe(1);
    expect(db.inserted[0].resource_id).toBe("late-row");
  });
});
