// lib/documentMarkups.ts - marks saved on a drawing in the viewer (Edit,
// then Save). They live in document_markups (20261051_rp_phase7_markup_store.sql,
// already in the database): one row per document, revision and person, the
// viewer's per-page marks at scale 1, the checkout session they were drawn
// under (when there is one) as provenance. Anyone who can open the document
// can read them; each person writes only their own. They aren't part of the
// controlled drawing.

import { supabase } from "@/lib/supabase";

export interface SavedMarks {
  pages: Record<number, object>;
  at: string | null;
}

/** Said when the table isn't there (its SQL hasn't been run). */
export const MARKS_TABLE_MISSING = "Saving marks on drawings needs a database update (20261051_rp_phase7_markup_store.sql). Until it's run, use Download with markups.";

type DbError = { code?: string; message?: string } | null;
const missing = (e: DbError) => !!e && (e.code === "42P01" || e.code === "PGRST205" || (/document_markups/.test(e.message ?? "") && /does not exist|not find|schema cache/i.test(e.message ?? "")));

const toPages = (raw: unknown): Record<number, object> => {
  const out: Record<number, object> = {};
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(k);
    if (Number.isInteger(n) && n > 0 && v && typeof v === "object") out[n] = v as object;
  }
  return out;
};
const hasObjects = (st: object) => Array.isArray((st as { objects?: unknown[] }).objects) && (st as { objects: unknown[] }).objects.length > 0;

/** Your saved marks on this revision; null when you have none; "missing" when the table isn't there. */
export async function loadDocumentMarks(documentId: string, versionId: string, uid: string): Promise<SavedMarks | null | "missing"> {
  const { data, error } = await supabase.from("document_markups").select("page_states, updated_at")
    .eq("document_id", documentId).eq("version_id", versionId).eq("user_id", uid).maybeSingle();
  if (missing(error)) return "missing";
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as { page_states: unknown; updated_at: string | null };
  return { pages: toPages(r.page_states), at: r.updated_at };
}

/** Save your marks on this revision (pages with nothing on them are left
 *  out; none at all removes your row). Returns when it was saved. A refused
 *  or failed save throws: it's never said to be saved. */
export async function saveDocumentMarks(input: { orgId: string; documentId: string; versionId: string; pages: Record<number, object>; uid: string }): Promise<string> {
  const pages = Object.fromEntries(Object.entries(input.pages).filter(([, st]) => hasObjects(st)));
  const at = new Date().toISOString();
  if (!Object.keys(pages).length) {
    const { error } = await supabase.from("document_markups").delete()
      .eq("document_id", input.documentId).eq("version_id", input.versionId).eq("user_id", input.uid);
    if (missing(error)) throw new Error(MARKS_TABLE_MISSING);
    if (error) throw new Error(error.message);
    return at;
  }
  // The checkout they hold on it, if any: where the marks came from.
  let session: string | null = null;
  try {
    const { data } = await supabase.from("checkout_sessions").select("id")
      .eq("document_id", input.documentId).eq("user_id", input.uid).eq("status", "active").limit(1).maybeSingle();
    session = ((data as { id?: string } | null)?.id) ?? null;
  } catch { /* provenance only */ }
  const { error } = await supabase.from("document_markups").upsert({
    org_id: input.orgId, document_id: input.documentId, version_id: input.versionId, user_id: input.uid,
    checkout_session_id: session, page_states: pages, page_count: Object.keys(pages).length, updated_at: at,
  }, { onConflict: "document_id,version_id,user_id" });
  if (missing(error)) throw new Error(MARKS_TABLE_MISSING);
  if (error) throw new Error(error.message);
  return at;
}
