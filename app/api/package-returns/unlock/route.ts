// POST /api/package-returns/unlock  (JSON)
//   { c (package code) or t (returns link token), key?, name, company,
//     crew (when the project asks for one), website (left empty by people) }
//
// The first step on a package's QR page, before any choice is shown: who's
// there, and the crew code when the project has one, checked here (wrong
// tries counted and locking, as for a send). Dec 10: every form and button
// showed before any code was asked, and the page never said whether the
// project even had a code.
//
// Says what this person can do next:
//   * view: see the latest package on the phone. Only with a crew code set
//     and given: without one, anyone holding a photo of the QR could read
//     the whole package.
//   * fill: fill in and sign a form on the phone (its blank, then a send).
// Each of those checks the code again on its own; this only opens the page.

import { NextRequest, NextResponse } from "next/server";
import { openReturns, readPackagesAdmin, visiblePackages } from "@/lib/packageReturnsServer";
import { cleanText, clientIp, crewGate, ipHash, networkBlocked, recordEvent, viewAllowed } from "@/lib/returnsGuard";

export const runtime = "nodejs";

const no = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

export async function POST(req: NextRequest) {
  const ip = ipHash(clientIp(req.headers));
  if (!viewAllowed(ip)) return no("Too many tries from this phone. Wait a minute.", 429);
  if (await networkBlocked(ip)) return no("Too many failed tries from this network. Try again in an hour.", 429);
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { return no("Expected your name and company.", 400); }

  const opened = await openReturns({ code: String(body.c ?? "").slice(0, 200) || null, token: String(body.t ?? "").slice(0, 200) || null });
  if ("error" in opened) {
    await recordEvent({ ip_hash: ip, kind: "bad_code", detail: opened.error.slice(0, 80) });
    return no(opened.error, opened.status);
  }
  const { link, only } = opened;
  const ev = { ip_hash: ip, org_id: link.org_id, project_id: link.project_id, link_id: link.id };

  // A robot fills the field people never see: it learns nothing.
  if (String(body.website ?? "").trim()) {
    await recordEvent({ ...ev, kind: "bot", detail: "filled the hidden field (unlock)" });
    return NextResponse.json({ ok: true, view: false, fill: false });
  }
  const name = cleanText(body.name, 60);
  const company = cleanText(body.company, 80);
  if (name.length < 2) return no("Put your name.", 400, { field: "name" });
  if (company.length < 2) return no("Put your company.", 400, { field: "company" });
  const sender = `${name}, ${company}`;

  const { data: all } = await readPackagesAdmin(link.org_id, link.project_id);
  const key = only ?? (cleanText(body.key, 120) || null);
  if (only && !visiblePackages(all, only).length) return no("This package has been filed or taken off the project. Ask your project contact.", 404);
  const crew = all.returns?.crew;
  const refused = await crewGate({ ip, orgId: link.org_id, projectId: link.project_id, linkId: link.id, packageKey: key, crew, code: body.crew, sender, origin: new URL(req.url).origin });
  if (refused) return no(refused.why, refused.status, { field: "crew" });
  if (crew) await recordEvent({ ...ev, package_key: key, kind: "unlock", sender });

  return NextResponse.json({ ok: true, view: !!crew, fill: true }, { headers: { "cache-control": "no-store" } });
}
