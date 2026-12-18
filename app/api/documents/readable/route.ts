// /api/documents/readable - which of these documents may the caller read?
//
// The database's own row rule hides only private and hidden documents; a
// library's and a folder's "who can read" rules are the app's. A screen
// that offers documents by id (a work package's "on file for this
// equipment", its Add from the app) asks here first, so a package can't
// pull in a drawing from a library its builder isn't let into. The same
// check Find, Ask and Send already run on the server
// (lib/knowledgeAccess.ts), judged for each role the person holds.
//
// POST { orgId, ids } → { ids: [the ones they may read] }

import { NextRequest, NextResponse } from "next/server";
import { requireMember } from "@/lib/estate/serverAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadPrincipal, readableControlledDocIds } from "@/lib/knowledgeAccess";
import { rolesIn } from "@/lib/libraryAddRule";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let body: { orgId?: unknown; ids?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 }); }
  const orgId = String(body.orgId ?? "");
  const auth = await requireMember(req, orgId);
  if (auth.error) return NextResponse.json({ error: auth.error.message }, { status: auth.error.status });
  const uid = auth.caller!.userId;
  const asked = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))].filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 400);
  if (!asked.length) return NextResponse.json({ ids: [] });
  try {
    const [principal, roles, own] = await Promise.all([
      loadPrincipal(orgId, uid),
      rolesIn(supabaseAdmin, orgId, uid),
      // Only this workspace's documents are ever answered for.
      supabaseAdmin.from("documents").select("id").eq("org_id", orgId).in("id", asked),
    ]);
    if (!principal) return NextResponse.json({ error: "Not a member of this workspace" }, { status: 403 });
    if (roles === null || own.error) throw new Error("not read");
    const ids = ((own.data ?? []) as Array<{ id: string }>).map((r) => r.id);
    // Someone with more than one role may read what any of them may.
    const ok = new Set<string>();
    for (const role of roles.length ? roles : [principal.role]) {
      if (ok.size === ids.length) break;
      // Strict: rules that couldn't be read are "couldn't check" (the 503
      // below), never "readable" and never "not yours".
      for (const id of await readableControlledDocIds({ ...principal, role }, ids, { strict: true })) ok.add(id);
    }
    return NextResponse.json({ ids: ids.filter((id) => ok.has(id)) });
  } catch {
    return NextResponse.json({ error: "Couldn't check which of these you can read. Try again in a moment." }, { status: 503 });
  }
}
