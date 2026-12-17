// docPick - "type to pick a document": the one read behind every small
// picker that asks for a document by its number or title (a project's
// documents, intake, a test record, the summary of work, a company's file).
//
// Six screens each had their own copy of this query, and each asked the
// database for the text exactly as typed, so "v4" never found a drawing
// numbered or titled "V-4 ...". One read now, and a tag is found however
// it's typed, as in every other search (lib/fuzzySearch).

import { supabase } from "@/lib/supabase";
import { readEach, typedFilters } from "@/lib/orFilter";
import { pickBest } from "@/lib/fuzzySearch";

export interface PickedDoc { id: string; label: string }

type Named = { document_number?: string | null; title?: string | null; name?: string | null };

/** What a picker's row says: the number, else the title, else the file name. */
export const pickLabel = (d: Named) => String(d.document_number || d.title || d.name || "Document");

/** What the typed text becomes for the database: "%" and "*" are wildcards
 *  there and "\" escapes, so they can't come from typing. (Commas, dots and
 *  brackets are safe: the value is quoted, so "2010.04" stays whole.) */
export const pickTerm = (typed: string) => typed.replace(/[%*\\]/g, " ").replace(/\s+/g, " ").trim();

/** How many rows to read for a list that shows `shown`: more than shown,
 *  since "v-4" as typed is also inside "V-41" and those are dropped after. */
export const pickRead = (shown: number) => Math.max(40, shown * 5);

export { typedFilters, readEach };

/** Of the rows read, the ones that hold what was typed, best first. */
export function bestDocs<T extends Named>(rows: T[], term: string, shown: number): T[] {
  return pickBest(rows, term, (d) => `${d.document_number ?? ""} ${d.title ?? ""} ${d.name ?? ""}`, shown);
}

/** The workspace's documents whose number, title or file name holds what
 *  was typed (two characters or more). Never throws: a failed read is no
 *  rows, as the pickers always treated it. */
export async function pickDocuments(orgId: string, typed: string, limit = 8): Promise<PickedDoc[]> {
  const term = pickTerm(typed);
  if (term.length < 2) return [];
  try {
    const rows = await readEach<{ id: string } & Named>(typedFilters(["document_number", "title", "name"], term), (f) =>
      supabase.from("documents").select("id, document_number, title, name").eq("org_id", orgId).or(f).limit(pickRead(limit)));
    return bestDocs(rows, term, limit).map((d) => ({ id: String(d.id), label: pickLabel(d) }));
  } catch {
    return [];
  }
}
