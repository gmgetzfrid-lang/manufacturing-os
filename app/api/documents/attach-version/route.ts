// /api/documents/attach-version - give a new document its FIRST file, on
// the server. Every door that makes a new controlled document ends here
// (the library page's upload, the package's "file to the equipment", a link
// picker's upload, a project upload, a filed report), so the library's
// "who can add files" rule is held in one place the browser can't skip:
// lib/libraryAddRule.ts, the same check the screens ask.
//
// Deliberately narrow, so it can't become a way around permissions: it only
// attaches the first revision to a document that THE CALLER created, in an
// org they're an active member of, in a library and folder whose rules let
// them add files, that has no current file yet, pointing at a file inside
// that org's own storage prefix.
//
// It is also the way past two database rules that stop a browser doing this
// itself: a row-rule loop on document_versions ("infinite recursion detected
// in policy"), and the publish guard, which lets only Admin, Document
// Control and people given "publish" point a document at a file.
//
// POST { orgId, documentId, revisionLabel, fileUrl, fileType, size, fileHash?, changeLog? }
//   → { versionId }

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { addRefusal, mayAddTo, rolesIn } from "@/lib/libraryAddRule";
import { isSafeStorageKey } from "@/lib/storageKey";

export const runtime = "nodejs";

function bad(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

/** A database failure: its own text goes to the server log, the app's words
 *  to the screen. */
function failed(what: string, err: { message?: string } | null, words: string) {
  console.error(`[attach-version] ${what}:`, err?.message ?? "unknown error");
  return bad(words, 500);
}

export async function POST(req: NextRequest) {
  const h = req.headers.get("authorization");
  if (!h?.startsWith("Bearer ")) return bad("Unauthorized", 401);
  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(h.slice(7));
  if (authErr || !user) return bad("Unauthorized", 401);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return bad("Invalid JSON body"); }
  const orgId = String(b.orgId ?? "");
  const documentId = String(b.documentId ?? "");
  const fileUrl = String(b.fileUrl ?? "");
  if (!orgId || !documentId || !fileUrl) return bad("orgId, documentId and fileUrl are required");
  // A whole "." or ".." step in the path is refused; dots inside a name
  // ("P-101..pdf", a folder called "Misc...") are fine.
  if (!fileUrl.startsWith(`orgs/${orgId}/`) || !isSafeStorageKey(fileUrl)) return bad("That file isn't in this organization's storage.", 403);

  const roles = await rolesIn(supabaseAdmin, orgId, user.id);
  if (roles === null) return bad("Couldn't check your membership. Try again in a moment.", 503);
  if (!roles.length) return bad("Not a member of this organization.", 403);

  const { data: doc } = await supabaseAdmin.from("documents")
    .select("id, org_id, library_id, collection_id, created_by, current_version_id").eq("id", documentId).maybeSingle();
  if (!doc || doc.org_id !== orgId) return bad("Document not found.", 404);
  if (doc.created_by !== user.id) return bad("Only the person who created this document can attach its first file here.", 403);
  if (doc.current_version_id) {
    // The same ask sent twice (the first answer was lost on the way back):
    // this person's own file is already the document's, so say yes again.
    const { data: cur } = await supabaseAdmin.from("document_versions")
      .select("id, file_url, created_by").eq("id", doc.current_version_id).maybeSingle();
    if (cur && cur.file_url === fileUrl && cur.created_by === user.id) return NextResponse.json({ versionId: cur.id as string });
    return bad("This document already has a file.", 409);
  }

  // The library's own rule on who adds files, with its folders' rules.
  const may = await mayAddTo(supabaseAdmin, String(doc.library_id ?? ""), (doc.collection_id as string | null) ?? null, { uid: user.id, orgId, roles });
  if (!may.ok) return bad(addRefusal(may), may.unknown ? 503 : 403);
  // The file is one uploaded for this library, and no other document's: a
  // new document can't be pointed at a file that is already someone else's.
  if (!fileUrl.startsWith(`orgs/${orgId}/libraries/${doc.library_id}/`)) return bad("That file isn't in this document's library.", 403);
  const { data: used, error: usedErr } = await supabaseAdmin.from("document_versions")
    .select("id").eq("file_url", fileUrl).neq("record_id", documentId).limit(1);
  if (usedErr) return failed("file check", usedErr, "Couldn't check the file. Try again in a moment.");
  if (used?.length) return bad("That file already belongs to another document.", 409);

  // A revision the browser already saved for this same file (its own insert
  // went through and only the pointer was refused) is the one to point at.
  const { data: have, error: haveErr } = await supabaseAdmin.from("document_versions")
    .select("id, file_url, created_by").eq("record_id", documentId).limit(2);
  if (haveErr) return failed("revisions read", haveErr, "Couldn't read the document's revisions. Try again in a moment.");
  const rows = (have ?? []) as Array<{ id: string; file_url: string | null; created_by: string | null }>;
  let versionId: string | null = null;
  if (rows.length === 1 && rows[0].file_url === fileUrl && rows[0].created_by === user.id) versionId = rows[0].id;
  else if (rows.length) return bad("This document already has a revision.", 409);

  const now = new Date().toISOString();
  if (!versionId) {
    const { data: ver, error: vErr } = await supabaseAdmin.from("document_versions").insert({
      org_id: orgId,
      record_id: documentId,
      revision_label: String(b.revisionLabel ?? "0").slice(0, 40) || "0",
      file_url: fileUrl,
      file_type: String(b.fileType ?? "application/octet-stream").slice(0, 200),
      size: Number(b.size) || 0,
      file_hash: typeof b.fileHash === "string" && /^[0-9a-f]{64}$/.test(b.fileHash) ? b.fileHash : null,
      ...(typeof b.changeLog === "string" && b.changeLog.trim() ? { change_log: b.changeLog.trim().slice(0, 500), released_at: now } : {}),
      created_by: user.id,
      created_by_name: user.email ?? user.id,
      created_at: now,
    }).select("id").single();
    if (vErr || !ver) return failed("revision insert", vErr, "Couldn't save the file to the document. Try again in a moment.");
    versionId = ver.id as string;
  }

  const { error: uErr } = await supabaseAdmin.from("documents")
    .update({ current_version_id: versionId }).eq("id", documentId).is("current_version_id", null);
  if (uErr) return failed("pointer update", uErr, "Saved the file but couldn't make it the document's current one. Try again in a moment.");
  return NextResponse.json({ versionId });
}
