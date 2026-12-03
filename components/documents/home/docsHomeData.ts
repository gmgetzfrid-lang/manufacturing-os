// docsHomeData - what the Documents home reads besides the libraries:
// the documents checked out to you, the ones you opened last (or, before
// you have opened any, the ones changed last), and the file behind each so
// its card can show the real first page.
//
// Every read goes through the same row rules as the rest of the app: a
// document someone can't see never comes back, so it never shows here.

import { supabase } from "@/lib/supabase";

export interface HomeDoc {
  id: string;
  libraryId: string;
  /** The document number (or its title or file name when it has none). */
  number: string;
  /** The title, when it says more than the number. */
  title: string | null;
  rev: string | null;
  sheet: string | null;
  status: string | null;
  filePath: string | null;
  fileType: string | null;
  checkedOutBy: string | null;
  checkedOutByName: string | null;
  /** When you opened it last (opened lists) or when it changed (changed lists). */
  at: string | null;
}

export interface RecentDocs { kind: "opened" | "changed"; items: HomeDoc[] }

export interface MyCheckout {
  sessionId: string;
  documentId: string;
  libraryId: string | null;
  number: string;
  title: string | null;
  rev: string | null;
  purpose: string | null;
  startedAt: string;
  expectedReleaseAt: string | null;
  autoExpiresAt: string | null;
}

const DOC_COLS = "id, library_id, document_number, title, name, rev, sheet_number, metadata, status, current_version_id, checked_out_by, checked_out_by_name, updated_at";

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : null);

/** The stored file (path and type) behind each version id. */
export async function filesForVersions(versionIds: string[]): Promise<Map<string, { path: string | null; type: string | null }>> {
  const ids = [...new Set(versionIds.filter(Boolean))];
  const out = new Map<string, { path: string | null; type: string | null }>();
  if (ids.length === 0) return out;
  const { data } = await supabase.from("document_versions").select("id, file_url, file_type").in("id", ids);
  for (const v of (data as Row[] | null) ?? []) out.set(String(v.id), { path: str(v.file_url), type: str(v.file_type) });
  return out;
}

function toHomeDoc(r: Row, at: string | null, files: Map<string, { path: string | null; type: string | null }>): HomeDoc {
  const number = str(r.document_number) ?? str(r.title) ?? str(r.name) ?? "Document";
  const title = str(r.title);
  const meta = (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, unknown>;
  const file = files.get(String(r.current_version_id ?? "")) ?? null;
  return {
    id: String(r.id),
    libraryId: String(r.library_id ?? ""),
    number,
    title: title && title !== number ? title : null,
    rev: str(r.rev),
    sheet: str(r.sheet_number) ?? str(meta.sheet),
    status: str(r.status),
    filePath: file?.path ?? null,
    fileType: file?.type ?? null,
    checkedOutBy: str(r.checked_out_by),
    checkedOutByName: str(r.checked_out_by_name),
    at,
  };
}

/** The documents you opened last, newest first, one card each (the audit
 *  log's views). Before you have opened any (or when the log can't be
 *  read), the ones changed last, so the home is never empty for a newcomer. */
export async function loadRecentDocs(orgId: string, uid: string, n = 8): Promise<RecentDocs> {
  let opened: Array<{ id: string; at: string }> = [];
  try {
    const { data, error } = await supabase.from("audit_logs").select("resource_id, timestamp")
      .eq("org_id", orgId).eq("user_id", uid).eq("action", "VIEW").eq("resource_type", "document")
      .order("timestamp", { ascending: false }).limit(80);
    if (!error) {
      const seen = new Set<string>();
      for (const r of (data as Row[] | null) ?? []) {
        const id = str(r.resource_id), at = str(r.timestamp);
        if (!id || !at || seen.has(id)) continue;
        seen.add(id);
        opened.push({ id, at });
        if (opened.length >= n + 4) break;
      }
    }
  } catch { opened = []; }

  if (opened.length > 0) {
    const { data } = await supabase.from("documents").select(DOC_COLS)
      .in("id", opened.map((o) => o.id)).neq("status", "Archived");
    const rows = new Map(((data as Row[] | null) ?? []).map((r) => [String(r.id), r] as const));
    const kept = opened.filter((o) => rows.has(o.id)).slice(0, n);
    if (kept.length > 0) {
      const files = await filesForVersions(kept.map((o) => String(rows.get(o.id)!.current_version_id ?? "")));
      return { kind: "opened", items: kept.map((o) => toHomeDoc(rows.get(o.id)!, o.at, files)) };
    }
  }

  const { data } = await supabase.from("documents").select(DOC_COLS)
    .eq("org_id", orgId).neq("status", "Archived")
    .order("updated_at", { ascending: false }).limit(n);
  const rows = (data as Row[] | null) ?? [];
  const files = await filesForVersions(rows.map((r) => String(r.current_version_id ?? "")));
  return { kind: "changed", items: rows.map((r) => toHomeDoc(r, str(r.updated_at), files)) };
}

/** Your open checkouts, oldest first, each with its document's number,
 *  title and rev. */
export async function loadMyCheckouts(orgId: string, uid: string): Promise<MyCheckout[]> {
  const { data, error } = await supabase.from("checkout_sessions")
    .select("id, document_id, library_id, purpose, started_at, auto_expires_at, expected_release_at")
    .eq("org_id", orgId).eq("user_id", uid).eq("status", "active")
    .order("started_at", { ascending: true });
  if (error) throw error;
  const sessions = (data as Row[] | null) ?? [];
  const ids = [...new Set(sessions.map((s) => String(s.document_id)))];
  const docs = new Map<string, Row>();
  if (ids.length > 0) {
    const { data: d } = await supabase.from("documents").select("id, library_id, document_number, title, name, rev").in("id", ids);
    for (const r of (d as Row[] | null) ?? []) docs.set(String(r.id), r);
  }
  return sessions.map((s) => {
    const d = docs.get(String(s.document_id));
    const number = (d && (str(d.document_number) ?? str(d.title) ?? str(d.name))) ?? "Document";
    const title = d ? str(d.title) : null;
    return {
      sessionId: String(s.id),
      documentId: String(s.document_id),
      libraryId: str(s.library_id) ?? (d ? str(d.library_id) : null),
      number,
      title: title && title !== number ? title : null,
      rev: d ? str(d.rev) : null,
      purpose: str(s.purpose),
      startedAt: String(s.started_at),
      expectedReleaseAt: str(s.expected_release_at),
      autoExpiresAt: str(s.auto_expires_at),
    };
  });
}
