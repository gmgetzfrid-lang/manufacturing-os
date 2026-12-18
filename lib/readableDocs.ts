// lib/readableDocs.ts - which of these documents may the person signed in
// read? Asked of the server (/api/documents/readable), which weighs each
// library's and folder's "who can read" rules; the database's own row rule
// hides only private and hidden documents. For any screen that offers
// documents by id to put somewhere else (a work package's drawings).
// It throws when the check didn't go through: not checked is not a yes.

import { estatePost } from "@/lib/estate/client";

export async function readableDocIds(orgId: string, ids: string[]): Promise<Set<string>> {
  const want = [...new Set(ids)];
  const ok = new Set<string>();
  for (let i = 0; i < want.length; i += 400) {
    const r = await estatePost<{ ids?: string[] }>("/api/documents/readable", { orgId, ids: want.slice(i, i + 400) });
    for (const id of r.ids ?? []) ok.add(id);
  }
  return ok;
}
