// POST /api/package-returns/upload  (multipart)
//   c (package code) or t (returns link token), key (the package),
//   itemId (the blank form it's for, or "add" for pages to add),
//   title (for added pages), name and company (who's sending),
//   crew (the crew code, when the project asks for one), file (PDF, JPEG
//   or PNG; a phone scan is a PDF), website (left empty by people).
//
// No account. Nothing sent here changes the package: it waits in the
// package's review list until someone on the project team accepts it
// (then it takes its blank's place, and the copy it replaces is kept) or
// rejects it (then it's deleted). Nothing is ever deleted by a send.
//
// The guard (lib/returnsGuard) comes first: a network that keeps failing is
// blocked, sends are counted per network, per sheet, per project and per
// package, a crew code being guessed locks, a sheet being flooded pauses
// and the team is told, and every file is rebuilt as a clean PDF.

import { NextRequest, NextResponse } from "next/server";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import { r2, R2_BUCKET } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { openReturns, readPackagesAdmin, updatePackageAdmin, visiblePackages } from "@/lib/packageReturnsServer";
import { LIMITS, cleanText, cleanToPdf, clientIp, crewCodeMatches, crewTallies, crewVerdict, ipHash, networkBlocked, recordEvent, sendTallies, sendVerdict, tally, tellTeam } from "@/lib/returnsGuard";
import { sendState, type PendingReturn } from "@/lib/woPackagesCore";

export const runtime = "nodejs";
export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  // Turned off for everyone (an emergency switch in the hosting settings).
  if (process.env.PACKAGE_RETURNS_OFF === "1") return bad("Sending is turned off for now. Ask your project contact.", 503);
  const ip = ipHash(clientIp(req.headers));

  // 1. A network that keeps failing waits an hour, before anything is read.
  if (await networkBlocked(ip)) return bad("Too many failed tries from this network. Try again in an hour.", 429);
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > LIMITS.requestBytes) { await recordEvent({ ip_hash: ip, kind: "bad_file", detail: `request ${declared} bytes` }); return bad("That file is over 25 MB. Scan it again, or send fewer pages at once.", 413); }

  let form: FormData;
  try { form = await req.formData(); } catch { return bad("Expected a file."); }

  // 2. A robot fills the field people never see: dropped, quietly.
  if (String(form.get("website") ?? "").trim()) {
    await recordEvent({ ip_hash: ip, kind: "bot", detail: "filled the hidden field" });
    return NextResponse.json({ ok: true, message: "Sent." });
  }

  // 3. The sheet's code, or the contractor's link.
  const code = String(form.get("c") ?? "").slice(0, 200) || null;
  const opened = await openReturns({ code, token: String(form.get("t") ?? "").slice(0, 200) || null });
  if ("error" in opened) { await recordEvent({ ip_hash: ip, kind: "bad_code", detail: opened.error.slice(0, 80) }); return bad(opened.error, opened.status); }
  const { link, only, version } = opened;
  const ev = { ip_hash: ip, org_id: link.org_id, project_id: link.project_id, link_id: link.id };

  // 4. Who's sending (no account: as they give it).
  const name = cleanText(form.get("name"), 60);
  const company = cleanText(form.get("company"), 80);
  if (name.length < 2 || company.length < 2) return bad("Put your name and company first.");
  const sender = `${name}, ${company}`;

  // 5. The package, and whether it takes scans now.
  const key = cleanText(form.get("key"), 120);
  const itemId = cleanText(form.get("itemId"), 40);
  const { data: all } = await readPackagesAdmin(link.org_id, link.project_id);
  const pkg = visiblePackages(all, only).find((p) => p.key === key);
  if (!pkg) { await recordEvent({ ...ev, kind: "bad_code", sender, detail: "no such package" }); return bad("That package isn't open for returns.", 404); }
  const state = sendState(pkg, all.returns, only ? version : null);
  if (!state.open) return bad(state.why ?? "This package isn't taking scans now.", 403);
  const target = itemId === "add" ? null : pkg.items.find((i) => i.id === itemId && i.kind === "form" && !i.ref);
  if (itemId !== "add" && !target) return bad("That form isn't in the package.", 404);

  // 6. The crew code, when the project asks for one: tries are counted.
  const crew = all.returns?.crew;
  if (crew) {
    const t = await crewTallies(ip, link.project_id);
    const locked = crewVerdict(t.ip15m, t.project1h);
    if (locked) return bad(locked.why, locked.status);
    if (!crewCodeMatches(form.get("crew"), crew)) {
      await recordEvent({ ...ev, package_key: key, kind: "bad_crew_code", sender });
      // The project's code being guessed: the team is told once, as it locks.
      if (t.project1h + 1 === LIMITS.crewTriesPerProjectHour) {
        await tellTeam(link.org_id, link.project_id, {
          kind: "package_return_abuse", title: "Someone is guessing your crew code",
          body: `${LIMITS.crewTriesPerProjectHour} wrong crew codes in the last hour. Sending is locked for an hour. If it isn't your crews, make a new code (Work order packages, QR security).`,
          link: `/projects/${link.project_id}?tab=plan`, actor: sender,
        });
      }
      return bad("That crew code isn't right. Ask your project contact for it.", 403);
    }
  }

  // 7. The counts: per network, per sheet, per project, per package.
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return bad("Choose or scan the file first.");
  const t = await sendTallies(ip, link.id, link.project_id, pkg.pending?.length ?? 0);
  const refused = sendVerdict(t, file.size);
  if (refused) {
    await recordEvent({ ...ev, package_key: key, kind: refused.kind, sender, detail: refused.why.slice(0, 80) });
    if (refused.flood) {
      // A sheet being flooded: the team is told once an hour.
      const hits = await tally({ link_id: link.id }, ["limited", "blocked"], 60 * 60_000);
      if (hits.n === LIMITS.floodNoticeAt) {
        const woWords = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
        await tellTeam(link.org_id, link.project_id, {
          kind: "package_return_abuse", title: `Too many sends to ${woWords}`,
          body: `The QR or returns link for ${pkg.equipment} has hit its limit (${t.linkSends1h} sends in the last hour, ${t.linkSendsDay} today). It's paused for now. If it isn't your crews, stop that QR from the package (More, Stop the QR on printed copies).`,
          link: `/projects/${link.project_id}?tab=plan&package=${encodeURIComponent(key)}`, actor: sender,
        });
      }
    }
    return bad(refused.why, refused.status);
  }

  // 8. The file, rebuilt as a clean PDF.
  const cleaned = await cleanToPdf(new Uint8Array(await file.arrayBuffer()));
  if ("error" in cleaned) { await recordEvent({ ...ev, package_key: key, kind: "bad_file", sender, detail: cleaned.error.slice(0, 80) }); return bad(cleaned.error); }

  // 9. Stored, and waiting for the team.
  const path = `orgs/${link.org_id}/packages/${link.project_id}/${encodeURIComponent(key)}/returned-${randomUUID()}.pdf`;
  await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: path, Body: cleaned.pdf, ContentType: "application/pdf" }));
  const at = new Date().toISOString();
  const title = itemId === "add" ? (cleanText(form.get("title"), 120) || "Added pages") : target!.title;
  const waiting: PendingReturn = { id: `pr_${randomUUID().slice(0, 12)}`, itemId: itemId === "add" ? "add" : target!.id, title, path, pages: cleaned.pages, bytes: cleaned.pdf.byteLength, at, from: { name, company, via: only ? "qr" : "link" } };
  try {
    await updatePackageAdmin(link.org_id, link.project_id, key, (p) => {
      if ((p.pending?.length ?? 0) >= LIMITS.pendingPerPackage) throw new Error("This package has too many scans waiting for review. Ask the project team to review them first.");
      return { ...p, pending: [...(p.pending ?? []), waiting] };
    });
  } catch (e) {
    // Not recorded: the file doesn't stay behind.
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: path })).catch(() => undefined);
    return bad((e as Error).message || "Couldn't save it. Try again.", 500);
  }
  await recordEvent({ ...ev, package_key: key, kind: "send", bytes: cleaned.pdf.byteLength, sender, detail: title.slice(0, 80) });

  await supabaseAdmin.rpc("bump_intake_use", { p_link: link.id }).then(() => undefined, () => undefined);
  const woWords = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
  await tellTeam(link.org_id, link.project_id, {
    kind: "package_return",
    title: `To review: ${title}, ${woWords}`,
    body: `${sender} sent ${itemId === "add" ? "pages to add" : "a signed copy"} for ${pkg.equipment}. It changes nothing until you accept it.`,
    link: `/projects/${link.project_id}?tab=plan&package=${encodeURIComponent(key)}&review=${encodeURIComponent(waiting.id)}`, actor: sender,
    metadata: { packageKey: key, itemId, pendingId: waiting.id },
  });
  await supabaseAdmin.from("audit_logs").insert({
    action: "PACKAGE_RETURN_SENT", resource_type: "project", resource_id: link.project_id, org_id: link.org_id,
    user_id: null, user_email: null, details: { key, itemId, title, by: sender, pages: cleaned.pages, via: only ? "qr" : "link" },
  }).then(() => undefined, () => undefined);

  return NextResponse.json({ ok: true, message: `Sent. ${title} is waiting for the project team to check it.` });
}
