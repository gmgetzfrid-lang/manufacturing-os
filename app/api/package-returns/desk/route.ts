// GET /api/package-returns/desk?d=<short code>
//
// The short code printed under a package cover's QR ("301470-K7Q4MD") is for
// someone at a computer with no camera: they type it at <site>/r and land on
// the same page the QR opens. This turns the short code back into the QR's
// long code. Wrong codes count against the network like any other bad code.

import { NextRequest, NextResponse } from "next/server";
import { openDeskCode } from "@/lib/packageReturnsServer";
import { clientIp, ipHash, networkBlocked, recordEvent, viewAllowed } from "@/lib/returnsGuard";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const ip = ipHash(clientIp(req.headers));
  if (!viewAllowed(ip)) {
    return NextResponse.json({ error: "Too many tries from this computer. Wait a minute." }, { status: 429 });
  }
  if (await networkBlocked(ip)) {
    return NextResponse.json({ error: "Too many wrong codes from this network. Try again in an hour." }, { status: 429 });
  }
  const typed = (req.nextUrl.searchParams.get("d") ?? "").slice(0, 80);
  const hit = await openDeskCode(typed).catch(() => null);
  if (!hit) {
    await recordEvent({ ip_hash: ip, kind: "bad_code", detail: "computer code" });
    return NextResponse.json(
      { error: "That code wasn't found. It's under the QR on the package's cover: the work order number, then 6 letters and numbers." },
      { status: 404 },
    );
  }
  return NextResponse.json(hit, { headers: { "cache-control": "no-store" } });
}
