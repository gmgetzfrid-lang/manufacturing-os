// packageAsset - a work package's equipment in the registry. One lookup for
// the browser (as the person signed in: lib/equipmentFiles) and the server
// (the QR page's copy: lib/packageBuildServer), so both find the same piece.

import type { SupabaseClient } from "@supabase/supabase-js";
import { tagKey } from "@/lib/findCore";

export interface PackageAsset { id: string; tag: string; code: string | null; unitCode: string | null; description: string | null; typeId?: string | null }

/** The package's equipment in the registry: by its number, else by its tag
 *  when only one piece has it. Null when the registry doesn't have it (or
 *  the work is on a whole unit, "20 - Crude"). A read that fails throws:
 *  "couldn't read" is never passed off as "not in the registry". */
export async function findPackageAssetWith(
  client: Pick<SupabaseClient, "from">, orgId: string,
  group: Array<{ equipment?: string | null; tag?: string | null }>,
): Promise<PackageAsset | null> {
  const first = group.find((x) => x.equipment || x.tag);
  if (!first) return null;
  type Row = { id: string; tag: string; code: string | null; unit_code: string | null; description: string | null; type_id: string | null };
  const pick = (r: Row): PackageAsset => ({ id: r.id, tag: r.tag, code: r.code, unitCode: r.unit_code, description: r.description, typeId: r.type_id });
  const cols = "id, tag, code, unit_code, description, type_id";
  if (first.equipment) {
    const { data, error } = await client.from("assets").select(cols).eq("org_id", orgId).eq("archived", false).eq("code", first.equipment).limit(3);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    if (rows.length) return pick(rows[0]);
  }
  if (first.tag) {
    const key = tagKey(first.tag);
    const { data, error } = await client.from("assets").select(`${cols}, tag_normalized`).eq("org_id", orgId).eq("archived", false).ilike("tag_normalized", key).limit(3);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    if (rows.length === 1) return pick(rows[0]);
  }
  return null;
}
