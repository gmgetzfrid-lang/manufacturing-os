// GET /api/public/ping - "this address has the package page, and anyone can
// reach it." The app asks this of the address printed in a package's QR
// before it prints, from the browser, without a session: if the address is
// behind a sign-in (Vercel's own), doesn't exist, or is an older version of
// the app without the package page, the answer doesn't come back, and the
// app says so before anyone relies on the QR. Says nothing about anyone.

import { NextResponse } from "next/server";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", "cache-control": "no-store" };

export function GET() {
  return NextResponse.json({ ok: true, packagePage: true }, { headers: CORS });
}
export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
