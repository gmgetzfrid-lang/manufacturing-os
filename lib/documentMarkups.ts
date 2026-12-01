// lib/documentMarkups.ts - marks saved on a drawing in the viewer (Edit,
// then Save), one set per revision, shared with everyone who can open the
// document (supabase/migrations/20261201_document_markups.sql). They aren't
// part of the controlled drawing.

import { supabase } from "@/lib/supabase";

export interface SavedMarks {
  pages: Record<number, object>;
  at: string | null;
  byName: string | null;
  by: string | null;
}

/** Said when the table isn't there yet (the SQL hasn't been run). */
export const MARKS_TABLE_MISSING = "Saving marks on drawings needs a database update (20261201_document_markups.sql). Until it's run, use Download with markups.";

type DbError = { code?: string; message?: string } | null;
const missing = (e: DbError) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache|could not find the table/i.test(e.message ?? ""));

const toPages = (raw: unknown): Record<number, object> => {
  const out: Record<number, object> = {};
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(k);
    if (Number.isInteger(n) && n > 0 && v && typeof v === "object") out[n] = v as object;
  }
  return out;
};
const hasObjects = (st: object) => Array.isArray((st as { objects?: unknown[] }).objects) && (st as { objects: unknown[] }).objects.length > 0;

/** The revision's saved marks; null when none are saved; "missing" when the table isn't there. */
export async function loadDocumentMarks(documentId: string, versionId: string): Promise<SavedMarks | null | "missing"> {
  const { data, error } = await supabase.from("document_markups").select("pages, updated_at, updated_by, updated_by_name")
    .eq("document_id", documentId).eq("version_id", versionId).maybeSingle();
  if (missing(error)) return "missing";
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as { pages: unknown; updated_at: string | null; updated_by: string | null; updated_by_name: string | null };
  return { pages: toPages(r.pages), at: r.updated_at, by: r.updated_by, byName: r.updated_by_name };
}

/** Save the revision's marks (pages with nothing on them are left out; none at all clears them). */
export async function saveDocumentMarks(input: { orgId: string; documentId: string; versionId: string; pages: Record<number, object>; uid: string; name: string | null }): Promise<string> {
  const pages = Object.fromEntries(Object.entries(input.pages).filter(([, st]) => hasObjects(st)));
  const at = new Date().toISOString();
  const { error } = Object.keys(pages).length
    ? await supabase.from("document_markups").upsert({
        document_id: input.documentId, version_id: input.versionId, org_id: input.orgId, pages,
        updated_by: input.uid, updated_by_name: input.name, updated_at: at,
      }, { onConflict: "document_id,version_id" })
    : await supabase.from("document_markups").delete().eq("document_id", input.documentId).eq("version_id", input.versionId);
  if (missing(error)) throw new Error(MARKS_TABLE_MISSING);
  if (error) throw new Error(error.message);
  return at;
}
