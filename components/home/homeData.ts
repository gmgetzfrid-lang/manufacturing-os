// The loads Today shows beside what needs you: the documents to jump back
// into (starred first, then what you opened last, with the first page as
// the picture where the file is a PDF) and what the team did lately. Each
// is read once and kept (lib/warmLoads), so Today opened again shows the
// last answer at once and reads afresh behind it. Every key names the
// workspace and the account.

import { supabase } from "@/lib/supabase";
import { shownRevision } from "@/lib/revisionShown";

// ─── Jump back in ──────────────────────────────────────────────────
export interface JumpDoc {
  id: string;
  href: string;
  /** The document number, when it has one. */
  number: string | null;
  title: string;
  rev: string | null;
  starred: boolean;
  /** When it was starred or last opened. */
  at: string | null;
  /** The current file and its type (a PDF's first page, or a photo, is
   *  the picture; anything else shows its file type). */
  filePath: string | null;
  fileType: string | null;
}

export const jumpKey = (orgId: string, uid: string) => `home-jump:${orgId}|${uid}`;

export async function loadJumpBackIn(orgId: string, uid: string): Promise<JumpDoc[]> {
  const [favs, views] = await Promise.all([
    supabase.from("document_favorites").select("document_id, created_at")
      .eq("org_id", orgId).eq("user_id", uid).order("created_at", { ascending: false }).limit(4),
    supabase.from("recently_viewed_docs").select("document_id, viewed_at")
      .eq("user_id", uid).eq("org_id", orgId).order("viewed_at", { ascending: false }).limit(10),
  ]);
  if (favs.error && views.error) throw new Error(views.error.message);
  const fav0 = (favs.data ?? []) as Array<{ document_id: string; created_at: string | null }>;
  const view0 = (views.data ?? []) as Array<{ document_id: string; viewed_at: string | null }>;
  const ids = [...new Set([...fav0.map((r) => r.document_id), ...view0.map((r) => r.document_id)])];
  if (!ids.length) return [];
  // Only this workspace's documents (a recently viewed one may be another's).
  const { data: docs, error } = await supabase.from("documents")
    .select("id, document_number, title, name, original_name:metadata->>original_name, library_id, rev, current_version_id")
    .in("id", ids).eq("org_id", orgId);
  if (error) throw new Error(error.message);
  const byId = new Map(((docs ?? []) as Array<{ id: string; document_number: string | null; title: string | null; name: string | null; original_name?: string | null; library_id: string | null; rev: string | null; current_version_id: string | null }>).map((d) => [d.id, d]));
  // The current file of each, for its first page.
  const verIds = [...new Set([...byId.values()].map((d) => d.current_version_id).filter((v): v is string => !!v))];
  const fileByVer = new Map<string, { path: string | null; type: string | null }>();
  if (verIds.length) {
    const { data: vers } = await supabase.from("document_versions").select("id, file_url, file_type").in("id", verIds);
    for (const v of (vers ?? []) as Array<{ id: string; file_url: string | null; file_type: string | null }>) fileByVer.set(v.id, { path: v.file_url, type: v.file_type });
  }
  const item = (id: string, at: string | null, starred: boolean): JumpDoc | null => {
    const d = byId.get(id);
    if (!d) return null;
    const file = d.current_version_id ? fileByVer.get(d.current_version_id) ?? null : null;
    const number = d.document_number?.trim() || null;
    const title = (d.title || d.name || "").trim();
    return {
      id,
      href: d.library_id ? `/documents/${d.library_id}?doc=${id}` : `/documents?doc=${id}`,
      number,
      title: title && title !== number ? title : number ? "" : "Untitled",
      // A revision the old file-name reader cut out of a word ("Rev esponse")
      // is not shown, as in the library.
      rev: shownRevision(d.rev ? String(d.rev) : null, d.original_name || d.name),
      starred,
      at,
      filePath: file?.path ?? null,
      fileType: file?.type ?? null,
    };
  };
  const starred = fav0.map((r) => item(r.document_id, r.created_at, true)).filter((x): x is JumpDoc => !!x);
  const seen = new Set(starred.map((s) => s.id));
  const recent = view0.filter((r) => !seen.has(r.document_id)).map((r) => item(r.document_id, r.viewed_at, false)).filter((x): x is JumpDoc => !!x);
  return [...starred, ...recent].slice(0, 8);
}

// ─── Team activity ─────────────────────────────────────────────────
export interface TeamEntry {
  id: string;
  at: string;
  /** "checked in", "published a new revision of". */
  verb: string;
  /** What it was done to, when it is named. */
  label: string | null;
  href: string | null;
  /** Bad news (a hold, a forced release, a missed step): a red dot. */
  bad: boolean;
  /** Where it happened on the site map (a document, a project, a piece of
   *  equipment), when it is there. */
  node: string | null;
  who: { uid: string | null; email: string | null; name: string | null };
}

export const teamKey = (orgId: string, uid: string) => `home-team:${orgId}|${uid}`;

/** What each recorded action reads as (the /activity page's words).
 *  Looking and downloading aren't news; they're left out. */
const VERBS: Record<string, { verb: string; bad?: boolean }> = {
  CHECK_OUT: { verb: "checked out" },
  CHECK_IN: { verb: "checked in" },
  DOCUMENT_CHECKOUT: { verb: "checked out" },
  DOCUMENT_CHECKIN: { verb: "checked in" },
  ABANDON: { verb: "gave up the checkout on" },
  FORCE_RELEASE: { verb: "force-released the lock on", bad: true },
  REV_UP: { verb: "published a new revision of" },
  REV_BACKFILL: { verb: "added an older revision of" },
  SUPERSEDE_DOC: { verb: "superseded" },
  ARCHIVE_DOC: { verb: "archived" },
  DOC_SPLIT: { verb: "split" },
  DOC_MERGED: { verb: "merged" },
  DOC_RENUMBERED: { verb: "renumbered" },
  HOLD_OPENED: { verb: "put a hold on", bad: true },
  HOLD_RELEASED: { verb: "released the hold on" },
  MILESTONE_CREATED: { verb: "added a step to" },
  MILESTONE_COMPLETED: { verb: "finished a step on" },
  MILESTONE_MISSED: { verb: "missed a step on", bad: true },
  MILESTONE_BLOCKED: { verb: "blocked a step on", bad: true },
  EQUIPMENT_STATE_CHANGED: { verb: "changed the state of" },
  NOTE_CREATED: { verb: "added a note to" },
  PROJECT_CREATED: { verb: "started the project" },
  MARKUP_REQUESTED: { verb: "asked for markups on" },
};
const QUIET = new Set(["VIEW", "DOWNLOAD", "DATA_EXPORT", "LOGIN", "LOGOUT", "SIGN_IN", "SIGN_OUT", "NOTE_DELETED"]);

export async function loadTeamActivity(orgId: string, uid: string, myEmail: string | null): Promise<TeamEntry[]> {
  const { data, error } = await supabase.from("audit_logs")
    .select("id, action, timestamp, user_id, user_email, resource_type, resource_id, details")
    .eq("org_id", orgId).order("timestamp", { ascending: false }).limit(60);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ id: string; action: string | null; timestamp: string | null; user_id: string | null; user_email: string | null; resource_type: string | null; resource_id: string | null; details: Record<string, unknown> | null }>)
    // Other people's work, not looking around.
    .filter((r) => r.timestamp && r.action && !QUIET.has(r.action) && (r.user_id || r.user_email)
      && r.user_id !== uid && !(myEmail && r.user_email && r.user_email.toLowerCase() === myEmail.toLowerCase()))
    .slice(0, 12);
  // Name each thing in one read per kind.
  const idsOf = (t: string) => [...new Set(rows.filter((r) => (r.resource_type ?? "").toLowerCase() === t && r.resource_id).map((r) => r.resource_id as string))];
  const [docIds, tIds, pIds] = [idsOf("document"), idsOf("ticket"), idsOf("project")];
  const named = new Map<string, { label: string; href: string | null }>();
  await Promise.all([
    docIds.length ? supabase.from("documents").select("id, document_number, title, name, library_id").in("id", docIds).then(({ data: ds }) => {
      for (const d of (ds ?? []) as Array<{ id: string; document_number: string | null; title: string | null; name: string | null; library_id: string | null }>) {
        named.set(`document:${d.id}`, { label: d.document_number || d.title || d.name || "a document", href: d.library_id ? `/documents/${d.library_id}?doc=${d.id}` : null });
      }
    }) : null,
    tIds.length ? supabase.from("tickets").select("id, ticket_id, title").in("id", tIds).then(({ data: ts }) => {
      for (const t of (ts ?? []) as Array<{ id: string; ticket_id: string | null; title: string | null }>) named.set(`ticket:${t.id}`, { label: t.ticket_id || t.title || "a request", href: `/requests/${t.id}` });
    }) : null,
    pIds.length ? supabase.from("projects").select("id, name").in("id", pIds).then(({ data: ps }) => {
      for (const p of (ps ?? []) as Array<{ id: string; name: string | null }>) named.set(`project:${p.id}`, { label: p.name || "a project", href: `/projects/${p.id}` });
    }) : null,
  ]);
  return rows.map((r) => {
    const meta = VERBS[r.action as string];
    const t = (r.resource_type ?? "").toLowerCase();
    const n = named.get(`${t}:${r.resource_id}`);
    const fromDetails = (r.details?.document_number ?? r.details?.name ?? r.details?.title) as string | undefined;
    const projectId = typeof r.details?.project_id === "string" ? r.details.project_id : null;
    const node = !r.resource_id ? (projectId ? `proj:${projectId}` : null)
      : t === "document" ? `doc:${r.resource_id}`
      : t === "project" ? `proj:${r.resource_id}`
      : t === "asset" || t === "equipment" ? `asset:${r.resource_id}`
      : projectId ? `proj:${projectId}` : null;
    return {
      id: r.id,
      at: r.timestamp as string,
      verb: meta?.verb ?? (r.action as string).toLowerCase().replace(/_/g, " "),
      label: n?.label ?? fromDetails ?? null,
      href: n?.href ?? null,
      bad: !!meta?.bad,
      node,
      who: { uid: r.user_id, email: r.user_email, name: r.user_email ? r.user_email.split("@")[0] : null },
    };
  });
}
