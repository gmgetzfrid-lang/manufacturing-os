// POST /api/package-returns/settings  { projectId, action, sendUntil? }
//
// How a project's packages take scans from outside, set by someone who can
// edit the project (signed in):
//   action "crew-new":    a new 6-digit crew code, returned once (only its
//                         hash is kept; the old code stops working)
//   action "crew-off":    no crew code asked
//   action "send-until":  sending closes after this day (null: no date)
//   action "activity":    what's come in and what was refused, the last day
//                         and week (networks shown by a short hash only)

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { updateReturnsSettingsAdmin } from "@/lib/packageReturnsServer";
import { hashCrewCode, newCrewCode } from "@/lib/returnsGuard";

export const runtime = "nodejs";

const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return no("Sign in again.", 401);
  let body: { projectId?: string; action?: string; sendUntil?: string | null } = {};
  try { body = await req.json(); } catch { /* checked below */ }
  const projectId = String(body.projectId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return no("Which project?", 400);

  // Someone who can edit the project (the database's own rule, as them).
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  const asThem = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: who } = await asThem.auth.getUser();
  if (!who?.user) return no("Sign in again.", 401);
  const { data: can, error: canErr } = await asThem.rpc("can_edit_project", { p_project: projectId });
  if (canErr) return no("Couldn't check your access just now. Try again.", 503);
  if (!can) return no("Only people who can edit this project can change this.", 403);
  const { data: project } = await supabaseAdmin.from("projects").select("org_id").eq("id", projectId).maybeSingle();
  if (!project) return no("Project not found.", 404);
  const orgId = String(project.org_id);
  const by = who.user.email ?? who.user.id;

  if (body.action === "crew-new") {
    const code = newCrewCode();
    const h = hashCrewCode(code);
    await updateReturnsSettingsAdmin(orgId, projectId, (r) => ({ ...r, crew: { ...h, setAt: new Date().toISOString(), setBy: by } }));
    return NextResponse.json({ ok: true, code });
  }
  if (body.action === "crew-off") {
    await updateReturnsSettingsAdmin(orgId, projectId, (r) => { const next = { ...r }; delete next.crew; return next; });
    return NextResponse.json({ ok: true });
  }
  if (body.action === "send-until") {
    const d = body.sendUntil ? String(body.sendUntil) : null;
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return no("Pick the day on the calendar.", 400);
    await updateReturnsSettingsAdmin(orgId, projectId, (r) => { const next = { ...r }; if (d) next.sendUntil = d; else delete next.sendUntil; return next; });
    return NextResponse.json({ ok: true });
  }
  if (body.action === "activity") {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { data, error } = await supabaseAdmin.from("package_return_events")
      .select("kind, created_at, package_key, sender, detail, ip_hash, bytes")
      .eq("project_id", projectId).gte("created_at", since).order("created_at", { ascending: false }).limit(1000);
    if (error) return NextResponse.json({ ok: true, ready: false, day: {}, week: {}, recent: [] });
    const rows = (data ?? []) as Array<{ kind: string; created_at: string; package_key: string | null; sender: string | null; detail: string | null; ip_hash: string; bytes: number }>;
    const dayAgo = Date.now() - 86_400_000;
    const count = (list: typeof rows) => list.reduce<Record<string, number>>((a, r) => { a[r.kind] = (a[r.kind] ?? 0) + 1; return a; }, {});
    return NextResponse.json({
      ok: true, ready: true,
      day: count(rows.filter((r) => Date.parse(r.created_at) >= dayAgo)), week: count(rows),
      recent: rows.filter((r) => r.kind !== "send").slice(0, 15).map((r) => ({ kind: r.kind, at: r.created_at, packageKey: r.package_key, sender: r.sender, detail: r.detail, network: r.ip_hash.slice(0, 6) })),
    });
  }
  return no("What should change?", 400);
}
