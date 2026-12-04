// GET /api/package-returns/blank?c=<package code>&item=<form item id>
//     (or ?t=<returns link token>&key=<package key>&item=...)
//
// One blank form from a package, for someone filling it in on a computer:
// the same sheet the package prints (its header filled in, the bill of
// materials filled from the register), with the form's code on every page
// as a QR, as hidden text and in the file's keywords. A copy filled in and
// saved, or printed to PDF, then sorts itself back to this form when it's
// dropped on the package's page. Only forms of a package the code opens.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchBytes } from "@/lib/r2Bytes";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { openReturns, readPackagesAdmin, visiblePackages } from "@/lib/packageReturnsServer";
import { clientIp, ipHash, networkBlocked, recordEvent, viewAllowed } from "@/lib/returnsGuard";
import { EMPTY_KIT, KIT_KEY, type PackageKit } from "@/lib/woPackagesCore";
import { formPdf, type PackPart } from "@/lib/packagePdf";
import { qrInks } from "@/lib/brandColors";
import { materialFromRow, type Material } from "@/lib/materials";
import { bomLinesFor, bomRows } from "@/lib/bom";
import { fillBom } from "@/lib/bomForm";

export const runtime = "nodejs";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** The register's lines for the project, as the app reads them (the table and the ones kept on the project). */
async function registerOf(projectId: string, keptRows: unknown): Promise<Material[]> {
  const { rows } = await fetchAllRows<unknown>((from, to) => supabaseAdmin.from("project_materials").select("*").eq("project_id", projectId).order("created_at").order("id").range(from, to));
  const kept = Array.isArray(keptRows) ? keptRows.filter((r) => r && typeof (r as { id?: unknown }).id === "string" && typeof (r as { item?: unknown }).item === "string") : [];
  return [...rows, ...kept].map((r) => materialFromRow(r as Parameters<typeof materialFromRow>[0]));
}

/** A file name a computer keeps: letters, numbers, spaces and a few marks. */
const fileWord = (s: string) => s.replace(/[^\w .()-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export async function GET(req: NextRequest) {
  const ip = ipHash(clientIp(req.headers));
  if (!viewAllowed(ip)) return fail("Too many tries from this computer. Wait a minute.", 429);
  if (await networkBlocked(ip)) return fail("Too many failed tries from this network. Try again in an hour.", 429);
  const q = req.nextUrl.searchParams;
  const opened = await openReturns({ code: q.get("c")?.slice(0, 200) ?? null, token: q.get("t")?.slice(0, 200) ?? null });
  if ("error" in opened) {
    await recordEvent({ ip_hash: ip, kind: "bad_code", detail: opened.error.slice(0, 80) });
    return fail(opened.error, opened.status);
  }
  const { link, only } = opened;
  const key = only ?? (q.get("key") ?? "").slice(0, 80);
  const itemId = (q.get("item") ?? "").slice(0, 80);

  const { data: all } = await readPackagesAdmin(link.org_id, link.project_id);
  const pkg = visiblePackages(all, only).find((p) => p.key === key);
  if (!pkg) return fail("This package isn't open here any more. Ask your project contact.", 404);
  const it = pkg.items.find((i) => i.id === itemId && i.kind === "form" && !i.ref);
  if (!it) return fail("That form isn't in this package any more.", 404);

  const [{ data: kitRow }, { data: project }, { data: org }, { data: brandRow }] = await Promise.all([
    supabaseAdmin.from("org_configurations").select("data").eq("org_id", link.org_id).eq("key", KIT_KEY).maybeSingle(),
    supabaseAdmin.from("projects").select("name, timezone, shift_times").eq("id", link.project_id).maybeSingle(),
    supabaseAdmin.from("orgs").select("name").eq("id", link.org_id).maybeSingle(),
    supabaseAdmin.from("org_configurations").select("data").eq("org_id", link.org_id).eq("key", "branding").maybeSingle(),
  ]);
  const kit = { ...EMPTY_KIT, ...((kitRow?.data as PackageKit | null) ?? {}) };
  const f = (kit.forms ?? []).find((x) => x.id === it.formId);
  if (!f || !f.path || /^(https?:|blob:|data:)/i.test(f.path)) return fail("The blank for this form is no longer in the kit. Ask your project contact.", 404);

  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await fetchBytes(f.path)); }
  catch { return fail("The blank form couldn't be found. Ask your project contact.", 404); }

  const tz = String((project as { timezone?: string | null } | null)?.timezone || "America/Los_Angeles");
  const projectName = String(project?.name ?? "Project");
  const back = f.returns !== false;
  const qr = back ? `pkgform:${pkg.key}:${it.id}` : undefined;
  let fields = f.fields;
  // The bill of materials: the register's lines for these work orders, as it stands now.
  if (f.bom) {
    try {
      const kept = ((project as { shift_times?: Record<string, unknown> | null } | null)?.shift_times ?? {})["materials"];
      const when = new Date().toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });
      const filled = await fillBom(bytes, { wo: pkg.wos.join(", "), equipment: pkg.equipment, project: projectName, date: when, by: "" }, bomRows(bomLinesFor(await registerOf(link.project_id, kept), pkg.wos)));
      if (filled) { bytes = filled.bytes; fields = undefined; }
    } catch { /* the blank sheet */ }
  }
  const palette = (brandRow?.data as { palette?: { primary?: string; secondary?: string; deep?: string } | null } | null)?.palette;
  const part: PackPart = { id: it.id, title: it.title, kind: "form", bytes, mime: "application/pdf", fields, ...(qr ? { qr } : {}) };
  let pdf: Uint8Array;
  try {
    pdf = await formPdf({
      workspace: String(org?.name ?? ""), project: projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description,
      printedAt: new Date(), timeZone: tz,
      qrStyle: palette?.primary ? { ...qrInks(palette.primary, palette.secondary, palette.deep), logo: null } : null,
      status: pkg.status === "approved" ? "Approved" : "Issued",
    }, part);
  } catch {
    return fail("The blank form couldn't be read. Ask your project contact.", 422);
  }
  const name = `${fileWord(`${pkg.wos[0] ?? pkg.key} ${it.title}`) || "Form"}.pdf`;
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${name.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
