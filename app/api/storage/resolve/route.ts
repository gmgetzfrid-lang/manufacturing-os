// GET /api/storage/resolve?path=<r2 key>
//
// The archive-aware file opener. Given a storage key it returns EITHER a signed
// URL (binary present) OR archived metadata (binary shed for space) so the UI
// can prompt the user — any user — to provide the named offline archive instead
// of showing a broken link.
//
//   { archived:false, url }                              → open it normally
//   { archived:true, archiveId, root, fileName }         → prompt: provide
//                                                          <root>/data/<id>.zip

import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2, R2_BUCKET } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { assertSafeStorageKey } from "@/lib/storageKey";
import { fileRefusal } from "@/lib/fileAccessServer";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const path = req.nextUrl.searchParams.get("path") || "";
  if (!path) return NextResponse.json({ error: "path is required" }, { status: 400 });
  try { assertSafeStorageKey(path); } catch { return NextResponse.json({ error: "Invalid path" }, { status: 400 }); }

  // The key says whose file it is: every key the app makes starts
  // `orgs/<orgId>/`. That prefix, not a row that merely names the key, picks
  // the workspace whose membership is checked: a member of another workspace
  // can add a version row of their own pointing at this key, and their row
  // must not speak for the file. (The other signer, /api/storage/download-url,
  // gates on the prefix the same way.)
  const keyOrg = path.match(/^orgs\/([0-9a-fA-F-]{36})\//)?.[1] ?? null;

  // Which version owns this binary? Drives archive status (and, for an old
  // key with no prefix, the membership check).
  let verQuery = supabaseAdmin
    .from("document_versions")
    .select("org_id, archived_at, archive_id, created_at")
    .eq("file_url", path);
  if (keyOrg) verQuery = verQuery.eq("org_id", keyOrg);
  const { data: ver } = await verQuery
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let v = ver as { org_id?: string; archived_at?: string | null; archive_id?: string | null } | null;
  // Ticket-attachment keys have no document_versions row — attribute them via
  // the owning ticket so a shed attachment still gets a NAMED archive prompt
  // instead of "ask an admin".
  if (!v) {
    let ticketQuery = supabaseAdmin
      .from("tickets")
      .select("org_id, archived_at, archive_id")
      .contains("attachments", JSON.stringify([{ url: path }]));
    if (keyOrg) ticketQuery = ticketQuery.eq("org_id", keyOrg);
    const { data: tk } = await ticketQuery
      .limit(1)
      .maybeSingle();
    if (tk) v = tk as { org_id?: string; archived_at?: string | null; archive_id?: string | null };
  }
  // The workspace this file belongs to: the key's own prefix, else (an old key
  // without one) the row that names it. So the membership gate below ALWAYS
  // applies, even for ticket-attachment keys that aren't in document_versions.
  const orgId = keyOrg ?? v?.org_id;
  const fileName = path.split("/").pop() || "file";

  // If we can attribute the file to an org, require the caller to be a member.
  if (orgId) {
    const { data: m } = await supabaseAdmin
      .from("org_members").select("uid")
      .eq("org_id", orgId).eq("uid", user.id).eq("status", "active").maybeSingle();
    if (!m) return NextResponse.json({ error: "Not a member of this workspace" }, { status: 403 });
    // The same check the other signer asks (/api/storage/download-url):
    // a private or hidden document's file, a "deny download" rule, and a
    // package's kept phone copy are refused here too.
    const no = await fileRefusal(orgId, user.id, path);
    if (no) return NextResponse.json({ error: no.error }, { status: no.status });
  }

  const settingsFor = async (): Promise<{ root: string | null; namingNote: string | null }> => {
    if (!orgId) return { root: null, namingNote: null };
    const { data } = await supabaseAdmin.from("archive_settings").select("location_hint, naming").eq("org_id", orgId).maybeSingle();
    const s = data as { location_hint?: string | null; naming?: string | null } | null;
    return { root: s?.location_hint ?? null, namingNote: s?.naming ?? null };
  };

  // Explicitly shed for space.
  if (v?.archived_at) {
    const s = await settingsFor();
    return NextResponse.json({ archived: true, archiveId: v.archive_id ?? null, root: s.root, namingNote: s.namingNote, fileName });
  }

  // Otherwise sign it — but if the object is actually gone from R2, fall back to
  // the archived prompt so the user still has a path forward.
  try {
    await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: path }));
    const url = await getSignedUrl(r2, new GetObjectCommand({ Bucket: R2_BUCKET, Key: path }), { expiresIn: 3600 });
    return NextResponse.json({ archived: false, url });
  } catch {
    const s = await settingsFor();
    return NextResponse.json({ archived: true, missing: true, archiveId: v?.archive_id ?? null, root: s.root, namingNote: s.namingNote, fileName });
  }
}
