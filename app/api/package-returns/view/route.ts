// POST /api/package-returns/view  (JSON)
//   { c (package code) or t (returns link token), key, name, company, crew }
//
// The package as it stands now, for a phone in the field (the QR page's
// "See the latest package"). Dec 10, his words: someone in the field sees
// their copy is out of date and should be able to look at the current one
// "instead of coming and bugging me to print out a new one".
//
// It's the same PDF a new print would be (lib/packageBuild): the drawings at
// their current revision, the blank forms, the step-out. The cover says
// "View copy" and has no QR; the drawings say "UNCONTROLLED - VIEW COPY".
// Signed copies stay with the project team.
//
// Only with the crew code: the project has to have one (without it, anyone
// holding a photo of the QR could read the whole package), and it has to be
// right (wrong tries count toward the lock, as for a send). Each opening is
// logged with the name and company given, and openings are limited per
// phone, per QR and per project (lib/returnsGuard buildVerdict). The copy is
// kept beside the package and reused while nothing in it changes; the
// answer is a link to it, good for ten minutes.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { openReturns, readPackagesAdmin, visiblePackages } from "@/lib/packageReturnsServer";
import { buildVerdict, cleanText, clientIp, crewGate, ipHash, networkBlocked, recordEvent, viewAllowed } from "@/lib/returnsGuard";
import { EMPTY_KIT, KIT_KEY, type PackageKit } from "@/lib/woPackagesCore";
import { buildPackageCore } from "@/lib/packageBuild";
import { copyFingerprint, copyLink, keepCopy, keptCopy, readDrawingRows, serverDeps, viewCopyPath } from "@/lib/packageBuildServer";
import { projectTypeOf } from "@/lib/projectType";
import type { ScopeWO } from "@/lib/woIntake";

export const runtime = "nodejs";
export const maxDuration = 60;

const no = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: NextRequest) {
  const ip = ipHash(clientIp(req.headers));
  if (!viewAllowed(ip)) return no("Too many tries from this phone. Wait a minute.", 429);
  if (await networkBlocked(ip)) return no("Too many failed tries from this network. Try again in an hour.", 429);
  if (Number(req.headers.get("content-length") ?? 0) > 4096) return no("That request is too big.", 413);
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { return no("Expected the package and your crew code.", 400); }

  const opened = await openReturns({ code: String(body.c ?? "").slice(0, 200) || null, token: String(body.t ?? "").slice(0, 200) || null });
  if ("error" in opened) {
    await recordEvent({ ip_hash: ip, kind: "bad_code", detail: opened.error.slice(0, 80) });
    return no(opened.error, opened.status);
  }
  const { link, only } = opened;
  const key = only ?? cleanText(body.key, 120);
  const { data: all } = await readPackagesAdmin(link.org_id, link.project_id);
  const pkg = visiblePackages(all, only).find((p) => p.key === key);
  if (!pkg) return no("This package isn't open here any more. Ask your project contact.", 404);

  const crew = all.returns?.crew;
  if (!crew) return no("Seeing the package here needs a crew code, and this project doesn't have one yet. Ask your project contact.", 403);
  const name = cleanText(body.name, 60);
  const company = cleanText(body.company, 80);
  if (name.length < 2) return no("Put your name.", 400, { field: "name" });
  if (company.length < 2) return no("Put your company.", 400, { field: "company" });
  const sender = `${name}, ${company}`;
  const refused = await crewGate({ ip, orgId: link.org_id, projectId: link.project_id, linkId: link.id, packageKey: pkg.key, crew, code: body.crew, sender, origin: new URL(req.url).origin });
  if (refused) return no(refused.why, refused.status, { field: "crew" });
  // The crew code has passed. The limit on openings and the reads the copy
  // needs go side by side (nothing of the package is read before the code).
  const [limited, { data: kitRow }, { data: project }, { data: org }] = await Promise.all([
    buildVerdict(ip, link.id, link.project_id),
    supabaseAdmin.from("org_configurations").select("data").eq("org_id", link.org_id).eq("key", KIT_KEY).maybeSingle(),
    supabaseAdmin.from("projects").select("name, timezone, shift_times, setup_state").eq("id", link.project_id).eq("org_id", link.org_id).maybeSingle(),
    supabaseAdmin.from("orgs").select("name").eq("id", link.org_id).maybeSingle(),
  ]);
  if (limited) return no(limited.why, limited.status);
  if (!project) return no("This project isn't there any more. Ask your project contact.", 404);
  const kit = { ...EMPTY_KIT, ...((kitRow?.data as PackageKit | null) ?? {}) } as PackageKit;
  const p = project as { name?: string | null; timezone?: string | null; shift_times?: Record<string, unknown> | null; setup_state?: Record<string, unknown> | null };
  const tz = String(p.timezone || "America/Los_Angeles");
  const keptMaterials = (p.shift_times ?? {})["materials"];
  const day = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const formIds = new Set(pkg.items.filter((i) => i.kind === "form").map((i) => i.formId));
  const withRegister = (kit.forms ?? []).some((f) => f.bom && formIds.has(f.id));
  const drawingIds = [...new Set(pkg.items.filter((i) => i.kind === "drawing" && i.documentId).map((i) => i.documentId as string))];
  const path = viewCopyPath(link.org_id, link.project_id, pkg.key);
  const ev = { ip_hash: ip, org_id: link.org_id, project_id: link.project_id, link_id: link.id, package_key: pkg.key, sender };

  try {
    // The drawings' library rows, read once: the fingerprint and a fresh
    // build both judge a drawing from them.
    const drawings = readDrawingRows(link.org_id, drawingIds);
    // (The project's own crew names are in the fingerprint with the package:
    // a kept copy made before a name changed is stale. The site's are in the kit.)
    const fp = await copyFingerprint({ orgId: link.org_id, projectId: link.project_id, pkg: all.crafts ? { pkg, crafts: all.crafts } : pkg, kit, drawingIds, withRegister, keptMaterials, day, drawings });
    // Nothing in it has changed since the last phone asked: that copy.
    const kept = await keptCopy(path, fp);
    if (kept) {
      const [keptUrl] = await Promise.all([copyLink(path, kept.name), recordEvent({ ...ev, kind: "view", detail: "kept copy" })]);
      return NextResponse.json({ ok: true, url: keptUrl, name: kept.name, pages: kept.pages, builtAt: kept.builtAt, problems: kept.problems }, { headers: { "cache-control": "no-store" } });
    }
    const scope = (p.setup_state ?? {})["scope"] as { items?: ScopeWO[] } | undefined;
    const group = Array.isArray(scope?.items) ? scope!.items.filter((x) => pkg.wos.includes(x.wo)) : undefined;
    const built = await buildPackageCore({
      orgId: link.org_id, projectId: link.project_id, projectName: String(p.name ?? "Project"), workspace: String(org?.name ?? ""),
      pkg, kit, tz, who: { email: null }, group, projectType: projectTypeOf((p.shift_times ?? {})["projectType"], p.name), crafts: all.crafts,
      withQr: false, signed: false, copy: "view",
    }, serverDeps(link.org_id, keptMaterials, { drawings: await drawings, wos: pkg.wos }));
    const builtAt = new Date().toISOString();
    const name = `${built.fileName.replace(/\.pdf$/i, "")} (view copy).pdf`;
    await keepCopy(path, built.pdf, fp, { pages: built.pages, problems: built.problems, builtAt, name });
    const [url] = await Promise.all([copyLink(path, name), recordEvent({ ...ev, kind: "view", bytes: built.pdf.byteLength })]);
    return NextResponse.json({ ok: true, url, name, pages: built.pages, builtAt, problems: built.problems.slice(0, 20) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[package-returns/view]", (e as Error).message);
    return no("The package couldn't be put together just now. Try again in a minute, or ask your project contact.", 503);
  }
}
