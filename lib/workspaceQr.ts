// lib/workspaceQr.ts
//
// The open workspace's QR look (lib/brandQr draws it): its colors and its
// logo, read once per workspace and kept until its branding changes. The
// branding provider says which workspace is open, so codes drawn where no
// workspace is named (a drawing's verify stamp, labels, the transmittal
// sheet, codes on screen) still wear it.

import { qrInks } from "@/lib/brandColors";
import { getOrgBranding } from "@/lib/orgBranding";
import { pngSize, type QrLogo, type QrStyle } from "@/lib/brandQr";

type Brand = { palette?: { primary?: string; secondary?: string; deep?: string } | null; logoPath?: string | null };
const looks = new Map<string, Promise<QrStyle | null>>();
let current: string | null = null;

/** The look from a workspace's branding (its colors; its logo as the app
 *  serves it to outside pages: margin cut off, on its own background when
 *  it needs one). Null when it has neither. */
async function lookOf(orgId: string, brand: Brand | null): Promise<QrStyle | null> {
  let logo: QrLogo | null = null;
  if (brand?.logoPath && typeof fetch === "function") {
    try {
      const res = await fetch(`/api/brand/logo?ws=${encodeURIComponent(orgId)}&plate=1`);
      if (res.ok && /png/.test(res.headers.get("content-type") ?? "")) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        const size = pngSize(bytes);
        if (size) logo = { bytes, ...size };
      }
    } catch { /* the dots alone */ }
  }
  const p = brand?.palette;
  if (!p?.primary && !logo) return null;
  return { ...qrInks(p?.primary, p?.secondary, p?.deep), logo };
}

/** A workspace's QR look (read once, then kept until its branding changes). */
export function qrStyleFor(orgId: string | null | undefined): Promise<QrStyle | null> {
  if (!orgId) return Promise.resolve(null);
  let hit = looks.get(orgId);
  if (!hit) {
    hit = getOrgBranding(orgId).catch(() => null).then((b) => lookOf(orgId, b));
    looks.set(orgId, hit);
  }
  return hit;
}

/** The branding provider says which workspace is open (and that its
 *  branding changed): codes drawn without a workspace named use its look. */
export function rememberWorkspaceBrand(orgId: string | null, brand?: Brand | null): void {
  current = orgId;
  if (orgId) looks.set(orgId, lookOf(orgId, brand ?? null));
}

/** The open workspace's QR look, for codes drawn where no workspace is named
 *  (a drawing's verify stamp, labels). Null outside a workspace. */
export function workspaceQrStyle(): Promise<QrStyle | null> {
  return qrStyleFor(current);
}
