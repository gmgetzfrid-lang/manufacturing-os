// lib/libraryAddRule.ts - who may add a new controlled document to a
// library. One question, asked the same way by every door that makes one
// (the package's filing panel, the library page's upload, a link picker's
// upload, a project upload, a filed report) and by the server before a
// document's first file is attached. The library's own rules decide, with
// its folders' rules; Admin and Document Control always may.
//
// It takes the database client it reads with, so the browser and the
// server ask the same thing. An answer it couldn't work out (a library or
// folder that can't be read, a read that failed) is a no, never a yes.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAclIndexFromChain } from "@/lib/acl";
import { canWithAclChain, isControllerRole } from "@/lib/permissions";
import { accessWords } from "@/lib/libraryAccess";
import { normalizeRoles } from "@/lib/roleCapabilities";
import type { AccessControl, AclIndex, NodeVisibility, Role } from "@/types/schema";

/** Who is adding: their roles decide what they may add and make. */
export interface Filer { uid: string; orgId: string; roles: Role[] }
/** May they add there? When they can't, `who` says who can ("Admin and
 *  Document Control"); `unknown` when it couldn't be worked out. */
export interface AddAnswer { ok: boolean; who: string; unknown?: boolean }

type Db = Pick<SupabaseClient, "from">;
type Acl = AccessControl | null | undefined;
const UNKNOWN: AddAnswer = { ok: false, who: "", unknown: true };
const CONTROLLERS = "Admin and Document Control";

const namesATeam = (acls: Acl[]) => acls.some((a) => (a?.rules ?? []).some((r) => r.subject?.type === "team"));

/** The rule itself, from what was read: the library's rules, then each
 *  folder's down to where the file lands. Pure. `teamIds` null: the
 *  person's teams weren't read (still loading, or the read failed). */
export function addAnswer(who: Filer & { teamIds: string[] | null }, libAcl: Acl, folderAcls: Acl[]): AddAnswer {
  const chain = [libAcl ?? undefined, ...folderAcls.map((a) => a ?? undefined)];
  // No role at all is judged as a Viewer (who needs a rule that names them).
  const roles = who.roles.length ? who.roles : (["Viewer"] as Role[]);
  // Teams are named in rules (to allow and to refuse): when a rule here
  // names one and the person's teams weren't read, it isn't known. (Admin
  // and Document Control may whatever the rules say.)
  if (who.teamIds === null && !roles.some(isControllerRole) && namesATeam([libAcl, ...folderAcls])) return UNKNOWN;
  const teamIds = who.teamIds ?? [];
  const ok = roles.some((role) => canWithAclChain({ principal: { uid: who.uid, role, orgId: who.orgId, teamIds, isActiveMember: true }, action: "upload", aclChain: chain }));
  const words = accessWords(libAcl);
  // Refused while the library's own words say "everyone" (rules with no one
  // named, or a folder said no): name who surely can.
  return { ok, who: !ok && words.open ? CONTROLLERS : words.add };
}

/** The library's rules and its folders' down to one folder (null: the
 *  library's top), as stored. Null when any of it can't be read, or the
 *  library isn't this workspace's, or the folder isn't in the library. */
interface Chain { libAcl: Acl; folderAcls: Acl[]; newVisibility: NodeVisibility | null; newAcl: Acl }
async function readChain(db: Db, orgId: string, libraryId: string, folderId: string | null): Promise<Chain | null> {
  const [libRes, folderRes] = await Promise.all([
    db.from("libraries").select("org_id, acl, default_new_visibility, default_new_acl").eq("id", libraryId).maybeSingle(),
    folderId ? db.from("collections").select("library_id, acl, path_ids").eq("id", folderId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const lib = libRes.data as { org_id?: string | null; acl?: Acl; default_new_visibility?: NodeVisibility | null; default_new_acl?: Acl } | null;
  if (libRes.error || !lib || String(lib.org_id ?? "") !== orgId) return null;
  const folderAcls: Acl[] = [];
  if (folderId) {
    const folder = folderRes.data as { library_id?: string | null; acl?: Acl; path_ids?: string[] | null } | null;
    // A folder that can't be read (hidden from them, or the read failed), or
    // one in another library, can't have its rules weighed.
    if (folderRes.error || !folder || String(folder.library_id ?? "") !== libraryId) return null;
    const ids = [...new Set((folder.path_ids ?? []).filter((id) => id !== folderId))];
    if (ids.length) {
      const up = await db.from("collections").select("id, acl").in("id", ids);
      const rows = (up.data ?? []) as Array<{ id: string; acl: Acl }>;
      // Every parent's rules count: one that isn't read is not known.
      if (up.error || rows.length < ids.length) return null;
      const aclOf = new Map(rows.map((c) => [c.id, c.acl]));
      folderAcls.push(...ids.map((id) => aclOf.get(id)));
    }
    folderAcls.push(folder.acl);
  }
  return { libAcl: lib.acl, folderAcls, newVisibility: lib.default_new_visibility ?? null, newAcl: lib.default_new_acl };
}

/** May they add a new document to that library, in that folder (null: the
 *  library's top)? Reads the library, the folder and its parents, and the
 *  person's teams. */
export async function mayAddTo(db: Db, libraryId: string, folderId: string | null, who: Filer): Promise<AddAnswer> {
  try {
    // Admin and Document Control always may, anywhere in their own
    // workspace: a folder that can't be read never refuses them.
    if (who.roles.some(isControllerRole)) {
      const lib = await db.from("libraries").select("org_id").eq("id", libraryId).maybeSingle();
      const orgId = (lib.data as { org_id?: string | null } | null)?.org_id;
      return !lib.error && orgId && String(orgId) === who.orgId ? { ok: true, who: CONTROLLERS } : UNKNOWN;
    }
    const [chain, teamRes] = await Promise.all([
      readChain(db, who.orgId, libraryId, folderId),
      db.from("team_members").select("team_id").eq("uid", who.uid),
    ]);
    if (!chain) return UNKNOWN;
    // Teams that weren't read are passed as not known (see addAnswer).
    const teamIds = teamRes.error ? null : ((teamRes.data ?? []) as Array<{ team_id: string }>).map((t) => t.team_id);
    return addAnswer({ ...who, teamIds }, chain.libAcl, chain.folderAcls);
  } catch { return UNKNOWN; }
}

/** What a new document there is stamped with: the library's setting for new
 *  documents (who sees it, its rules) the way the library page stamps an
 *  upload. Null when the library couldn't be read. */
export async function newDocAccess(db: Db, orgId: string, libraryId: string, folderId: string | null): Promise<{ visibility: NodeVisibility; acl: AccessControl | null; acl_index: AclIndex | null } | null> {
  const chain = await readChain(db, orgId, libraryId, folderId).catch(() => null);
  if (!chain) return null;
  const own = chain.newAcl ?? null;
  return {
    visibility: chain.newVisibility ?? "normal", acl: own,
    acl_index: own ? buildAclIndexFromChain([chain.libAcl ?? undefined, ...chain.folderAcls.map((a) => a ?? undefined), own]) : null,
  };
}

/** The person's roles in the workspace as the database has them (none
 *  when they aren't an active member; null when that couldn't be read). */
export async function rolesIn(db: Db, orgId: string, uid: string): Promise<Role[] | null> {
  const { data, error } = await db.from("org_members").select("role, roles, status").eq("org_id", orgId).eq("uid", uid).maybeSingle();
  if (error) return null;
  const m = data as { role?: unknown; roles?: unknown; status?: string | null } | null;
  if (!m || m.status !== "active") return [];
  return normalizeRoles(m.roles, m.role);
}

/** The database said no to a write (its own row rules, or a guard). */
export function refusedByDatabase(e: unknown): boolean {
  const o = (e ?? {}) as { code?: unknown; message?: unknown };
  return o.code === "42501" || /row-level security|permission denied/i.test(typeof o.message === "string" ? o.message : "");
}

/** What to say when the database refuses a new document: the library's
 *  rule in plain words, never the database's own message. */
export const ADD_REFUSED = "This library doesn't let you add documents. Ask Admin or Document Control to add it, or to give you access in the library's Access settings.";

/** A refusal in words, for the screen and for an error. */
export function addRefusal(a: AddAnswer): string {
  return a.unknown ? "Couldn't check who can add files to this library. Try again in a moment." : `Only ${a.who || CONTROLLERS} can add files to this library.`;
}

/** Stop here unless they may add there: every door that makes a new
 *  controlled document calls this before anything is uploaded or written.
 *  Their roles are read from the database, not taken from the screen. */
export async function assertMayAdd(db: Db, input: { orgId: string; libraryId: string; folderId?: string | null; uid: string }): Promise<void> {
  const roles = await rolesIn(db, input.orgId, input.uid);
  if (roles === null) throw new Error(addRefusal(UNKNOWN));
  if (!roles.length) throw new Error("Only members of this workspace can add files to its libraries.");
  const a = await mayAddTo(db, input.libraryId, input.folderId ?? null, { uid: input.uid, orgId: input.orgId, roles });
  if (!a.ok) throw new Error(addRefusal(a));
}
