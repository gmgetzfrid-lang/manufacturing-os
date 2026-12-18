// lib/firstFile.ts - the browser's side of giving a new document its first
// file. The server does it (/api/documents/attach-version) after checking
// the library's "who can add files" rule, so every door that makes a new
// controlled document is held to that rule in one place.

import { supabase } from "@/lib/supabase";
import { estatePost } from "@/lib/estate/client";

/** Attach the first file to a document this person just made. Returns the
 *  new revision's id; throws with the server's words when it's refused.
 *  (One retry when the connection drops, as every server call here.) */
export async function attachFirstFile(input: {
  orgId: string; documentId: string; revisionLabel: string; fileUrl: string;
  fileType?: string | null; size: number; fileHash?: string | null; changeLog?: string;
}): Promise<string> {
  const out = await estatePost<{ versionId?: string }>("/api/documents/attach-version", input);
  if (!out.versionId) throw new Error("Couldn't save the file to the document.");
  return out.versionId;
}

/** A "no" that trying again won't change: the library's rule refused it
 *  (403) or the document already has a file (409). Anything else (a dropped
 *  connection, the server couldn't check) is worth another try. */
export function isFinalRefusal(e: unknown): boolean {
  const o = (e ?? {}) as { status?: unknown; final?: unknown };
  return o.final === true || o.status === 403 || o.status === 409;
}

/** Take back a document this person just made whose first file never
 *  attached, so no empty record sits in the library. Admin and Document
 *  Control delete it; for anyone else the database refuses a delete, so it
 *  is put away as Archived the way a failed split or merge is rolled back
 *  (out of the library's list, its number free again). Quiet: a tidy-up. */
export async function takeBackEmptyDocument(documentId: string, uid: string): Promise<void> {
  try {
    const del = await supabase.from("documents").delete().eq("id", documentId).is("current_version_id", null).select("id");
    if (!del.error && del.data?.length) return;
    const now = new Date().toISOString();
    await supabase.from("documents").update({
      status: "Archived", archived_at: now, updated_at: now, updated_by: uid,
      supersession_reason: "Rolled back - its first file never attached",
    }).eq("id", documentId).is("current_version_id", null);
  } catch { /* the error that brought us here is the one to show */ }
}
