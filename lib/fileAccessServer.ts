// lib/fileAccessServer.ts - may this member have this stored file? Server
// only. Both routes that sign a link to a file ask here
// (/api/storage/download-url and /api/storage/resolve), so neither is a way
// round the other.
//
// Membership of the workspace is checked by the caller. This adds what
// membership alone doesn't cover:
//   - a work package's kept phone copy is never handed out here: it is
//     behind the package's QR and crew code, and only that route signs it;
//   - a file of a private or hidden document needs its rules to let the
//     person find it;
//   - a "deny download" rule on a document binds its file.
// A check that can't be read is a refusal (503), never a yes.

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { canDiscover } from "@/lib/permissions";
import type { AccessControl, NodeVisibility, Role } from "@/types/schema";

export interface FileRefusal { status: number; error: string }

/** A work package's kept phone copy (lib/packageBuildServer viewCopyPath). */
const PACKAGE_COPY = /^orgs\/[0-9a-fA-F-]{36}\/packages\/[^/]+\/[^/]+\/view-copy\.pdf$/;

/** Null when they may have it; else what to answer. */
export async function fileRefusal(orgId: string, userId: string, path: string): Promise<FileRefusal | null> {
  if (PACKAGE_COPY.test(path)) return { status: 404, error: "Not found" };
  try {
    // EVERY document whose versions use this file, not just the first: a
    // member could otherwise add a version of their own pointing at a
    // restricted file's key, so the check read their row instead.
    const { data: vers, error: verErr } = await supabaseAdmin
      .from("document_versions")
      .select("record_id")
      .eq("file_url", path)
      .limit(50);
    if (verErr) throw verErr;
    const docIds = [...new Set(((vers ?? []) as Array<{ record_id: string | null }>).map((v) => v.record_id).filter(Boolean) as string[])];
    // Only this workspace's documents speak for the file: a document in
    // another workspace that merely names the key neither opens it nor
    // locks this workspace's people out of it.
    const { data: docRows, error: docErr } = docIds.length
      ? await supabaseAdmin.from("documents").select("id, visibility, acl, acl_index, org_id").eq("org_id", orgId).in("id", docIds)
      : { data: [], error: null };
    if (docErr) throw docErr;
    const docs = (docRows ?? []) as Array<{ id: string; visibility: NodeVisibility | null; acl: unknown; acl_index: unknown; org_id: string }>;
    // Who's asking, read once (only when a document needs it).
    let who: { roles: string[]; role: Role; teamIds: string[] } | null = null;
    const asker = async () => {
      if (who) return who;
      const [{ data: mem, error: memErr }, { data: teams, error: teamsErr }] = await Promise.all([
        supabaseAdmin.from("org_members").select("role, roles").eq("org_id", orgId).eq("uid", userId).eq("status", "active").maybeSingle(),
        supabaseAdmin.from("team_members").select("team_id").eq("uid", userId),
      ]);
      if (memErr || teamsErr) throw memErr ?? teamsErr;
      const role = ((mem?.role as Role | undefined) ?? "Viewer");
      who = { role, roles: ((mem?.roles as string[] | null) ?? [role]), teamIds: (teams ?? []).map((t) => t.team_id as string) };
      return who;
    };
    for (const doc of docs) {
      const visibility = (doc.visibility ?? "normal") as NodeVisibility;
      if (visibility === "private" || visibility === "hidden") {
        const w = await asker();
        const allowed = canDiscover({
          principal: { uid: userId, role: w.role, orgId, teamIds: w.teamIds, isActiveMember: true },
          aclChain: [doc.acl as AccessControl | undefined],
          visibility,
        });
        if (!allowed) return { status: 403, error: "Not authorized for this document" };
      }
      // Explicit DOWNLOAD deny rules bind here too: the link is where the
      // bytes are let out, so a "deny download" must not be routable around
      // by a hand-built request. acl_index is chain-resolved, so inherited
      // denies are covered.
      const idx = (doc.acl_index as { deny?: { users?: Record<string, string[]>; roles?: Record<string, string[]>; teams?: Record<string, string[]> } } | null) ?? null;
      const dl = idx?.deny;
      if (dl && ((dl.users?.download?.length ?? 0) > 0 || (dl.roles?.download?.length ?? 0) > 0 || (dl.teams?.download?.length ?? 0) > 0)) {
        const w = await asker();
        const denied =
          (dl.users?.download ?? []).includes(userId) ||
          w.roles.some((r) => (dl.roles?.download ?? []).includes(r)) ||
          w.teamIds.some((t) => (dl.teams?.download ?? []).includes(t));
        if (denied) return { status: 403, error: "Downloading this document is denied for your account" };
      }
    }
    return null;
  } catch {
    return { status: 503, error: "Couldn't check access to this file. Try again." };
  }
}
