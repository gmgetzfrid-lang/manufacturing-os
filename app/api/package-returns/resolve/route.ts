// GET /api/package-returns/resolve?c=<package code> | ?t=<returns link token>
//
// What the returns page shows, without an account: the package (or the
// project's packages out in the field), each blank form and whether its
// signed copy is in, and whether each drawing in it is still the current
// revision. Nothing else about the project.

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { logoLinkFor } from "@/lib/brandServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { deskCode, openReturns, readPackagesAdmin, visiblePackages } from "@/lib/packageReturnsServer";
import { clientIp, ipHash, networkBlocked, recordEvent, viewAllowed } from "@/lib/returnsGuard";
import { pageItems, replaceable, sendState, type PackageStatus } from "@/lib/woPackagesCore";
import { packageChanges, printedCopyChange } from "@/lib/packageSync";
import type { ScopeWO } from "@/lib/woIntake";

export const runtime = "nodejs";

export interface ReturnsForm { id: string; title: string; signed: { at: string; via: string } | null; waiting: boolean }
export interface ReturnsDrawing { title: string; rev: string | null; current: boolean; currentRev: string | null }
/** A page in the package a copy from the field can take the place of, in
 *  print order: a form (its signed copy), a drawing (a marked-up copy), a
 *  file or a photo (a newer copy). */
export interface ReturnsPage {
  id: string; title: string; kind: "form" | "drawing" | "file" | "photo";
  /** A copy from the field is in its place now (when it came). */
  back: { at: string } | null;
  /** Sent, and waiting for the project team. */
  waiting: boolean;
  /** A drawing: the revision printed. */
  rev?: string | null;
}
export interface ReturnsPackage {
  key: string; wos: string[]; equipment: string; description: string; forms: ReturnsForm[]; added: Array<{ id: string; title: string; at: string | null }>; drawings: ReturnsDrawing[];
  /** Every page a copy from the field can take the place of, in print order. */
  pages: ReturnsPage[];
  /** Whether it takes scans now, and why not. */
  send: { open: boolean; why?: string };
  /** Scans sent and waiting for the team (count only). */
  waiting: number;
  /** Where it stands: back in draft means a printed copy is out of date. */
  status: PackageStatus;
  /** When it was last printed (the date at the foot of every printed page). */
  issuedAt: string | null;
  /** Work orders added or dropped since it was printed (lib/packageSync):
   *  the printed copy is behind. `gone`: none of its work orders is in the
   *  list now. */
  changed: { added: string[]; dropped: string[]; gone: boolean } | null;
  /** The QR on this copy was stopped (Stop the QR): a newer print is the one to use. */
  replaced: boolean;
}
export interface ReturnsView {
  projectName: string; orgName: string | null; orgLogo: string | null; company: string; scope: "package" | "project"; packages: ReturnsPackage[]; crewCode: boolean;
  /** Someone signed in who can see the project: where it opens in the app
   *  (add &package=<key>), with the latest of everything. Null otherwise. */
  inApp: string | null;
  /** One package's page: the short code printed under its QR, typed in at
   *  <site>/r on a computer ("Send to my computer" shows it). */
  deskCode: string | null;
}

/** The project in the app, when the one scanning is signed in and may see it
 *  (the database's own rule, as them). */
async function inAppFor(req: NextRequest, projectId: string): Promise<string | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anon) return null;
  try {
    const asThem = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const { data } = await asThem.from("projects").select("id").eq("id", projectId).maybeSingle();
    return data ? `/projects/${projectId}?tab=plan` : null;
  } catch { return null; }
}

export async function GET(req: NextRequest) {
  const ip = ipHash(clientIp(req.headers));
  if (!viewAllowed(ip)) return NextResponse.json({ error: "Too many tries from this phone. Wait a minute." }, { status: 429 });
  if (await networkBlocked(ip)) return NextResponse.json({ error: "Too many failed tries from this network. Try again in an hour." }, { status: 429 });
  const opened = await openReturns({ code: req.nextUrl.searchParams.get("c")?.slice(0, 200) ?? null, token: req.nextUrl.searchParams.get("t")?.slice(0, 200) ?? null });
  if ("error" in opened) {
    // Codes made up or edited count against the network.
    await recordEvent({ ip_hash: ip, kind: "bad_code", detail: opened.error.slice(0, 80) });
    return NextResponse.json({ error: opened.error }, { status: opened.status });
  }
  const { link, only, version } = opened;

  const [{ data: project }, { data: org }, orgLogo, { data: all }, inApp] = await Promise.all([
    supabaseAdmin.from("projects").select("name, setup_state").eq("id", link.project_id).maybeSingle(),
    supabaseAdmin.from("orgs").select("name").eq("id", link.org_id).maybeSingle(),
    logoLinkFor(link.org_id),
    readPackagesAdmin(link.org_id, link.project_id),
    inAppFor(req, link.project_id),
  ]);
  // What the work order list changed on each package since it was printed.
  const scopeItems = ((project?.setup_state as { scope?: { items?: ScopeWO[] } } | null)?.scope?.items ?? []).filter((x) => x && typeof x.wo === "string");
  const moved = new Map(packageChanges(all, scopeItems).map((c) => [c.key, c]));
  const pkgs = visiblePackages(all, only);
  if (only && !pkgs.length) return NextResponse.json({ error: "This package has been filed or taken off the project. Ask your project contact." }, { status: 404 });

  // Drawings: the revision printed vs the current one.
  const docIds = [...new Set(pkgs.flatMap((p) => p.items.filter((i) => i.kind === "drawing" && i.documentId).map((i) => i.documentId!)))];
  const current = new Map<string, { versionId: string | null; rev: string | null }>();
  if (docIds.length) {
    // Only this workspace's documents: a package item can't name another's.
    const { data: docs } = await supabaseAdmin.from("documents").select("id, current_version_id").eq("org_id", link.org_id).in("id", docIds);
    const vIds = ((docs ?? []) as Array<{ current_version_id: string | null }>).map((d) => d.current_version_id).filter(Boolean) as string[];
    const { data: vers } = vIds.length ? await supabaseAdmin.from("document_versions").select("id, revision_label").in("id", vIds) : { data: [] };
    const revOf = new Map(((vers ?? []) as Array<{ id: string; revision_label: string | null }>).map((v) => [v.id, v.revision_label]));
    for (const d of (docs ?? []) as Array<{ id: string; current_version_id: string | null }>) current.set(d.id, { versionId: d.current_version_id, rev: d.current_version_id ? revOf.get(d.current_version_id) ?? null : null });
  }

  const view: ReturnsView = {
    projectName: String(project?.name ?? "Project"),
    orgName: (org?.name as string | null) ?? null,
    orgLogo,
    company: link.company_name,
    scope: only ? "package" : "project",
    crewCode: !!all.returns?.crew,
    inApp,
    deskCode: only && version !== null && version >= (all.packages[only]?.qrVersion ?? 1) ? deskCode(link.id, only, version) : null,
    packages: pkgs.map((p) => ({
      key: p.key, wos: p.wos, equipment: p.equipment, description: p.description,
      send: sendState(p, all.returns, only ? version : null),
      waiting: p.pending?.length ?? 0,
      status: p.status,
      issuedAt: p.issuedAt ?? null,
      changed: printedCopyChange(p, moved.get(p.key)),
      replaced: only !== null && version !== null && version < (p.qrVersion ?? 1),
      forms: p.items.filter((i) => i.kind === "form" && !i.ref).map((i) => ({ id: i.id, title: i.title, signed: i.signed ? { at: i.signed.at, via: i.signed.via } : null, waiting: (p.pending ?? []).some((x) => x.itemId === i.id) })),
      // Pages that came in from the field as pages of their own.
      added: p.items.filter((i) => i.kind === "file" && i.signed && i.signed.path === i.path).map((i) => ({ id: i.id, title: i.title, at: i.signed?.at ?? null })),
      pages: pageItems(p.items).filter(replaceable).map((i) => ({
        id: i.id, title: i.title, kind: i.kind,
        back: i.signed && !(i.kind === "file" && i.signed.path === i.path) ? { at: i.signed.at } : null,
        waiting: (p.pending ?? []).some((x) => x.itemId === i.id),
        ...(i.kind === "drawing" ? { rev: i.rev ?? null } : {}),
      })),
      drawings: p.items.filter((i) => i.kind === "drawing").map((i) => {
        const c = i.documentId ? current.get(i.documentId) : undefined;
        return { title: i.title, rev: i.rev ?? null, current: !c || !i.versionId || c.versionId === i.versionId, currentRev: c?.rev ?? null };
      }),
    })),
  };
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
