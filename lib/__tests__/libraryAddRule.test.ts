import { describe, expect, it } from "vitest";
import { ADD_REFUSED, addAnswer, addRefusal, assertMayAdd, mayAddTo, newDocAccess, refusedByDatabase, rolesIn } from "@/lib/libraryAddRule";
import { defaultLibraryAccess } from "@/lib/libraryAccess";
import type { AccessControl, AccessRule, Role } from "@/types/schema";

// A stand-in for the database client: tables of rows, read with the same
// calls the rule makes (select, eq, in, maybeSingle, or awaited as a list).
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, broken: string[] = []) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const error = broken.includes(table) ? { message: "read failed" } : null;
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => { rows = rows.filter((r) => r[col] === val); return q; },
        in: (col: string, vals: unknown[]) => { rows = rows.filter((r) => vals.includes(r[col])); return q; },
        maybeSingle: async () => ({ data: error ? null : rows[0] ?? null, error }),
        then: (ok: (v: { data: Row[] | null; error: typeof error }) => unknown) => Promise.resolve({ data: error ? null : rows, error }).then(ok),
      };
      return q;
    },
  } as unknown as Parameters<typeof mayAddTo>[0];
}

const ORG = "org-1";
const allow = (type: AccessRule["subject"]["type"], id: string, ...actions: AccessRule["actions"]): AccessRule => ({ effect: "allow", subject: { type, id }, actions });
const deny = (type: AccessRule["subject"]["type"], id: string, ...actions: AccessRule["actions"]): AccessRule => ({ effect: "deny", subject: { type, id }, actions });
const acl = (...rules: AccessRule[]): AccessControl => ({ inherit: true, visibility: "normal", rules });
const who = (roles: Role[], uid = "u-planner") => ({ uid, orgId: ORG, roles, teamIds: [] as string[] });
// A new library's access as the app makes it: everyone reads, Admin and Document Control add.
const NEW_LIBRARY = defaultLibraryAccess(ORG).acl;

describe("who may add a new document to a library", () => {
  it("a new library: Admin and Document Control add; a manager, an engineer and a viewer don't, and are told who can", () => {
    expect(addAnswer(who(["Admin"]), NEW_LIBRARY, [])).toEqual({ ok: true, who: "Admin and Document Control" });
    expect(addAnswer(who(["DocCtrl"]), NEW_LIBRARY, []).ok).toBe(true);
    for (const role of ["Manager", "Supervisor", "Engineer-1", "Viewer", "Contractor"] as Role[]) {
      expect(addAnswer(who([role]), NEW_LIBRARY, [])).toEqual({ ok: false, who: "Admin and Document Control" });
    }
    expect(addRefusal(addAnswer(who(["Manager"]), NEW_LIBRARY, []))).toBe("Only Admin and Document Control can add files to this library.");
  });

  it("Document Control held as a second role counts", () => {
    expect(addAnswer(who(["Manager", "DocCtrl"]), NEW_LIBRARY, []).ok).toBe(true);
  });

  it("no role at all is judged as a viewer", () => {
    expect(addAnswer(who([]), NEW_LIBRARY, []).ok).toBe(false);
  });

  it("a role, a person or a team the library names may add", () => {
    const lib = acl(...NEW_LIBRARY.rules, allow("role", "Engineer-1", "upload"), allow("user", "u-named", "upload"), allow("team", "t-drafting", "upload"));
    expect(addAnswer(who(["Engineer-1"]), lib, []).ok).toBe(true);
    expect(addAnswer(who(["Viewer"], "u-named"), lib, []).ok).toBe(true);
    expect(addAnswer({ ...who(["Viewer"]), teamIds: ["t-drafting"] }, lib, []).ok).toBe(true);
    const no = addAnswer(who(["Manager"]), lib, []);
    expect(no.ok).toBe(false);
    expect(no.who).toBe("Admin, Document Control and Engineer-1 and people named on it");
  });

  it("a library with no rules lets every member add (the app's long-standing default)", () => {
    expect(addAnswer(who(["Viewer"]), null, []).ok).toBe(true);
    expect(addAnswer(who(["Contractor"]), undefined, [undefined, null]).ok).toBe(true);
  });

  it("a folder's rule can refuse what the library allows, and the refusal names who surely can", () => {
    const open = acl(allow("org", ORG, "discover", "read", "download", "upload"));
    expect(addAnswer(who(["Manager"]), open, []).ok).toBe(true);
    const shut = addAnswer(who(["Manager"]), open, [acl(deny("role", "Manager", "upload"))]);
    // Never "Only everyone in the workspace can add".
    expect(shut).toEqual({ ok: false, who: "Admin and Document Control" });
    // Admin and Document Control are never refused.
    expect(addAnswer(who(["DocCtrl"]), open, [acl(deny("role", "DocCtrl", "upload"))]).ok).toBe(true);
  });

  it("teams that weren't read are 'couldn't check' where a rule names a team, never a flat no or a yes", () => {
    const unread = (roles: Role[]) => ({ uid: "u-planner", orgId: ORG, roles, teamIds: null });
    const unknown = { ok: false, who: "", unknown: true };
    // A team the rules let add: not read is not "in no team".
    expect(addAnswer(unread(["Engineer-1"]), acl(allow("team", "t-drafting", "upload")), [])).toEqual(unknown);
    // A team a folder refuses: not read is not a yes either.
    const open = acl(allow("org", ORG, "upload"));
    expect(addAnswer(unread(["Engineer-1"]), open, [acl(deny("team", "t-drafting", "upload"))])).toEqual(unknown);
    // No rule names a team: teams don't matter, read or not.
    expect(addAnswer(unread(["Engineer-1"]), open, []).ok).toBe(true);
    expect(addAnswer(unread(["Viewer"]), NEW_LIBRARY, [])).toEqual({ ok: false, who: "Admin and Document Control" });
    // Admin and Document Control may, whatever wasn't read.
    expect(addAnswer(unread(["Admin"]), acl(allow("team", "t-drafting", "upload")), []).ok).toBe(true);
  });
});

describe("asking the database", () => {
  const tables = () => ({
    libraries: [
      { id: "lib-drawings", org_id: ORG, acl: NEW_LIBRARY, default_new_visibility: "normal", default_new_acl: NEW_LIBRARY },
      { id: "lib-open", org_id: ORG, acl: null, default_new_visibility: null, default_new_acl: null },
      { id: "lib-team", org_id: ORG, acl: acl(allow("team", "t-drafting", "upload")), default_new_visibility: null, default_new_acl: null },
      { id: "lib-other-org", org_id: "org-2", acl: null },
    ],
    collections: [
      { id: "f-unit", library_id: "lib-open", acl: null, path_ids: [] },
      // Once any rule is set on the way down, adding needs a rule that allows it.
      { id: "f-equipment", library_id: "lib-open", acl: acl(allow("org", ORG, "upload"), deny("role", "Contractor", "upload")), path_ids: ["f-unit"] },
      { id: "f-named-only", library_id: "lib-open", acl: acl(allow("role", "Engineer-1", "upload")), path_ids: ["f-unit"] },
      { id: "f-lost-parent", library_id: "lib-open", acl: null, path_ids: ["f-gone"] },
      { id: "f-elsewhere", library_id: "lib-drawings", acl: null, path_ids: [] },
    ],
    team_members: [{ uid: "u-drafter", team_id: "t-drafting" }],
    org_members: [
      { org_id: ORG, uid: "u-planner", role: "Manager", roles: ["Manager"], status: "active" },
      { org_id: ORG, uid: "u-dc", role: "Manager", roles: ["Manager", "DocCtrl"], status: "active" },
      { org_id: ORG, uid: "u-left", role: "Admin", roles: ["Admin"], status: "removed" },
    ],
  });
  const planner = { uid: "u-planner", orgId: ORG, roles: ["Manager"] as Role[] };

  it("reads the library, the folder and its parents, and the person's teams", async () => {
    const db = fakeDb(tables());
    expect((await mayAddTo(db, "lib-drawings", null, planner)).ok).toBe(false);
    expect((await mayAddTo(db, "lib-open", "f-equipment", planner)).ok).toBe(true);
    expect((await mayAddTo(db, "lib-open", "f-equipment", { ...planner, roles: ["Contractor"] })).ok).toBe(false);
    expect((await mayAddTo(db, "lib-open", "f-unit", planner)).ok).toBe(true);
    expect(await mayAddTo(db, "lib-open", "f-named-only", planner)).toEqual({ ok: false, who: "Admin and Document Control" });
    expect((await mayAddTo(db, "lib-open", "f-named-only", { ...planner, roles: ["Engineer-1"] })).ok).toBe(true);
    expect((await mayAddTo(db, "lib-team", null, { uid: "u-drafter", orgId: ORG, roles: ["Drafter"] as Role[] })).ok).toBe(true);
    expect((await mayAddTo(db, "lib-team", null, planner)).ok).toBe(false);
  });

  it("what it can't work out is a no, never a yes", async () => {
    const unknown = { ok: false, who: "", unknown: true };
    // A library that isn't there, isn't this workspace's, or can't be read.
    expect(await mayAddTo(fakeDb(tables()), "lib-missing", null, planner)).toEqual(unknown);
    expect(await mayAddTo(fakeDb(tables()), "lib-other-org", null, planner)).toEqual(unknown);
    expect(await mayAddTo(fakeDb(tables(), ["libraries"]), "lib-open", null, planner)).toEqual(unknown);
    // A folder that can't be read, is in another library, or has a parent that can't be read.
    expect(await mayAddTo(fakeDb(tables()), "lib-open", "f-missing", planner)).toEqual(unknown);
    expect(await mayAddTo(fakeDb(tables()), "lib-open", "f-elsewhere", planner)).toEqual(unknown);
    expect(await mayAddTo(fakeDb(tables()), "lib-open", "f-lost-parent", planner)).toEqual(unknown);
    expect(await mayAddTo(fakeDb(tables(), ["collections"]), "lib-open", "f-unit", planner)).toEqual(unknown);
    // Teams not read, where a rule names a team; where none does, teams don't matter.
    expect(await mayAddTo(fakeDb(tables(), ["team_members"]), "lib-team", null, planner)).toEqual(unknown);
    expect((await mayAddTo(fakeDb(tables(), ["team_members"]), "lib-open", null, planner)).ok).toBe(true);
    expect(addRefusal(unknown)).toBe("Couldn't check who can add files to this library. Try again in a moment.");
  });

  it("Admin and Document Control add anywhere in their own workspace, without the folder being read", async () => {
    const admin = { uid: "u-admin", orgId: ORG, roles: ["Admin"] as Role[] };
    const yes = { ok: true, who: "Admin and Document Control" };
    expect(await mayAddTo(fakeDb(tables()), "lib-drawings", null, admin)).toEqual(yes);
    // A folder or team read that fails doesn't stop them: they pass every rule anyway.
    expect(await mayAddTo(fakeDb(tables(), ["collections", "team_members"]), "lib-team", "f-unit", { ...admin, roles: ["Manager", "DocCtrl"] })).toEqual(yes);
    // Never in another workspace's library, and never when the library can't be read.
    expect((await mayAddTo(fakeDb(tables()), "lib-other-org", null, admin)).ok).toBe(false);
    expect((await mayAddTo(fakeDb(tables(), ["libraries"]), "lib-open", null, admin)).ok).toBe(false);
  });

  it("a save the database refuses is told apart from any other failure", () => {
    expect(refusedByDatabase({ code: "42501", message: "new row violates row-level security policy" })).toBe(true);
    expect(refusedByDatabase({ message: "new row violates row-level security policy for table \"documents\"" })).toBe(true);
    expect(refusedByDatabase({ message: "permission denied for table documents" })).toBe(true);
    expect(refusedByDatabase({ code: "23505", message: "duplicate key value" })).toBe(false);
    expect(refusedByDatabase(null)).toBe(false);
    expect(ADD_REFUSED).toBe("This library doesn't let you add documents. Ask Admin or Document Control to add it, or to give you access in the library's Access settings.");
  });

  it("takes the person's roles from the database, not from the screen", async () => {
    const db = fakeDb(tables());
    expect(await rolesIn(db, ORG, "u-dc")).toEqual(["Manager", "DocCtrl"]);
    expect(await rolesIn(db, ORG, "u-left")).toEqual([]);
    expect(await rolesIn(db, ORG, "u-nobody")).toEqual([]);
    expect(await rolesIn(fakeDb(tables(), ["org_members"]), ORG, "u-dc")).toBeNull();
  });

  it("stops every door that makes a document, in words that say who can", async () => {
    const db = fakeDb(tables());
    await expect(assertMayAdd(db, { orgId: ORG, libraryId: "lib-drawings", uid: "u-dc" })).resolves.toBeUndefined();
    await expect(assertMayAdd(db, { orgId: ORG, libraryId: "lib-open", folderId: "f-unit", uid: "u-planner" })).resolves.toBeUndefined();
    await expect(assertMayAdd(db, { orgId: ORG, libraryId: "lib-drawings", uid: "u-planner" })).rejects.toThrow("Only Admin and Document Control can add files to this library.");
    await expect(assertMayAdd(db, { orgId: ORG, libraryId: "lib-open", uid: "u-left" })).rejects.toThrow("Only members of this workspace can add files to its libraries.");
    await expect(assertMayAdd(fakeDb(tables(), ["org_members"]), { orgId: ORG, libraryId: "lib-open", uid: "u-planner" })).rejects.toThrow("Couldn't check who can add files to this library.");
  });

  it("stamps a new document the way the library page does", async () => {
    const db = fakeDb(tables());
    const stamped = await newDocAccess(db, ORG, "lib-drawings", null);
    expect(stamped?.visibility).toBe("normal");
    expect(stamped?.acl).toEqual(NEW_LIBRARY);
    expect(stamped?.acl_index?.allow.roles.upload).toEqual(expect.arrayContaining(["Admin", "DocCtrl"]));
    expect(await newDocAccess(db, ORG, "lib-open", "f-unit")).toEqual({ visibility: "normal", acl: null, acl_index: null });
    expect(await newDocAccess(db, ORG, "lib-other-org", null)).toBeNull();
  });
});
