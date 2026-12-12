// lib/brandQr.ts
//
// One QR look for everything the app prints or shows: the package cover,
// the verify code stamped on drawings, a form's code, labels and hold
// cards, the transmittal sheet, and the codes on screen. Rounded dots and
// softly rounded corner eyes in the workspace's colors (the dots dark
// enough for any camera, the eye centers in its second color, darkened
// until they still read), its logo on a white badge in the middle when the
// code is big enough and the logo is square enough to read there. The
// same shape in black when the workspace has no colors.
//
// Checked against two decoders (zxing and OpenCV) at print resolutions,
// blurred, tilted and dimmed: rounder eyes than these stop OpenCV finding
// them, and a hole bigger than about a sixteenth of the code costs more
// than error level Q should spend.
//
// The paper half (drawing a code into a PDF) lives in lib/brandQrPdf.ts, so
// screens that only show a code never load the PDF library.

export type QrLevel = "L" | "M" | "Q" | "H";
/** A QR's modules: n x n, row by row, 1 = dark. */
export interface QrCode { n: number; dark: Uint8Array }
/** A workspace's QR look: two inks (hex) and its logo as a PNG, when it has one. */
export interface QrStyle { color: string; eye: string; logo?: QrLogo | null }
export interface QrLogo { bytes: Uint8Array; width: number; height: number }

/** White modules around the code, inside its drawn size. */
export const QR_QUIET = 2;
/** The smallest size the logo goes in at (points or px): below it, the dots alone. */
export const QR_LOGO_MIN = 56;

// ─── Making the code ─────────────────────────────────────────────────────

type Create = (t: string, o?: { errorCorrectionLevel?: QrLevel }) => { modules: { size: number; data: Uint8Array } };
let creating: Promise<Create | null> | null = null;
function creator(): Promise<Create | null> {
  creating ??= import("qrcode").then(
    (m) => { const mod = m as unknown as { create?: Create; default?: { create?: Create } }; return mod.create ?? mod.default?.create ?? null; },
    () => null,
  );
  return creating;
}

/** A maker that works without waiting once loaded (for many codes in one
 *  document). Null for empty text or text too long for a code. */
export async function qrMaker(): Promise<(text: unknown, level?: QrLevel) => QrCode | null> {
  const create = await creator();
  const made = new Map<string, QrCode | null>();
  return (raw, level = "M") => {
    const t = String(raw ?? "").trim();
    if (!t || !create) return null;
    const k = `${level}|${t}`;
    if (!made.has(k)) {
      let code: QrCode | null = null;
      try { const q = create(t, { errorCorrectionLevel: level }); code = { n: q.modules.size, dark: q.modules.data }; } catch { code = null; }
      made.set(k, code);
    }
    return made.get(k) ?? null;
  };
}

/** One code. */
export async function qrCode(text: unknown, level: QrLevel = "M"): Promise<QrCode | null> {
  return (await qrMaker())(text, level);
}

/** The level for a code: Q when the logo will sit in it (it reads with a
 *  quarter of it gone), M otherwise (bigger dots at the same size). */
export function qrLevelFor(style: QrStyle | null | undefined, withLogo = true): QrLevel {
  return withLogo && logoReads(style?.logo) ? "Q" : "M";
}

// ─── The shape ───────────────────────────────────────────────────────────

/** A logo goes in the middle only when it's square enough to read there;
 *  a wide wordmark would shrink to an unreadable strip. */
export function logoReads(logo: { width: number; height: number } | null | undefined): boolean {
  if (!logo || !(logo.width > 0) || !(logo.height > 0)) return false;
  const ar = logo.width / logo.height;
  return ar >= 0.6 && ar <= 1.7;
}

/** Where things go, in modules (y down from the top-left module): the data
 *  dots, the three eyes' corners, and the logo's hole (whole modules,
 *  centered, about a sixteenth of the code, shaped like the logo). */
export function qrLayout(q: QrCode, logo?: { width: number; height: number } | null) {
  const n = q.n;
  let hw = 0, hh = 0;
  if (logo && logoReads(logo)) {
    const ar = logo.width / logo.height;
    const area = (n * 0.25) ** 2;
    hw = Math.min(Math.round(n * 0.3), Math.max(5, Math.round(Math.sqrt(area * ar))));
    hh = Math.min(Math.round(n * 0.3), Math.max(5, Math.round(area / hw)));
    if ((n - hw) % 2) hw += 1;
    if ((n - hh) % 2) hh += 1;
  }
  const hc = (n - hw) / 2, hr = (n - hh) / 2;
  const eye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const inHole = (r: number, c: number) => hw > 0 && r >= hr && r < hr + hh && c >= hc && c < hc + hw;
  const dots: Array<[number, number]> = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) if (q.dark[r * n + c] && !eye(r, c) && !inHole(r, c)) dots.push([r, c]);
  }
  return {
    n,
    dots,
    eyes: [[0, 0], [0, n - 7], [n - 7, 0]] as Array<[number, number]>,
    hole: hw ? { r: hr, c: hc, w: hw, h: hh } : null,
  };
}

/** A rounded rectangle as an SVG path (y down from the top-left). */
export function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + k} ${y}h${w - 2 * k}q${k} 0 ${k} ${k}v${h - 2 * k}q0 ${k} ${-k} ${k}h${-(w - 2 * k)}q${-k} 0 ${-k} ${-k}v${-(h - 2 * k)}q0 ${-k} ${k} ${-k}z`;
}

// The proportions, in modules: a dot's corner, the eye's ring, white and center.
const DOT_R = 0.3, RING_R = 0.9, GAP_R = 0.55, CORE_R = 0.4;
/** The logo badge: its corner and the room around the logo, in modules. */
export const BADGE_R = 1.2, BADGE_PAD = 0.6;

/** The paths for a code laid out at m units per module, y down, the
 *  modules starting at (0, 0). */
export function qrPaths(L: ReturnType<typeof qrLayout>, m: number) {
  const dots = L.dots.map(([r, c]) => roundRect(c * m, r * m, m, m, m * DOT_R)).join("");
  const rings = L.eyes.map(([r, c]) => roundRect(c * m, r * m, 7 * m, 7 * m, RING_R * m)).join("");
  const gaps = L.eyes.map(([r, c]) => roundRect((c + 1) * m, (r + 1) * m, 5 * m, 5 * m, GAP_R * m)).join("");
  const cores = L.eyes.map(([r, c]) => roundRect((c + 2) * m, (r + 2) * m, 3 * m, 3 * m, CORE_R * m)).join("");
  return { dots, rings, gaps, cores };
}

export const BLACK_HEX = "#000000";

// ─── On screen and in HTML (SVG) ─────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]!));

/** The code as SVG markup (it scales to its box; white behind it). The
 *  logo goes in from `logoHref` (a URL or data URL) when the style has a
 *  logo that reads and `withLogo` isn't false. */
export function qrSvg(q: QrCode, style?: QrStyle | null, opts?: { logoHref?: string | null; withLogo?: boolean; title?: string }): string {
  const logo = opts?.withLogo !== false && opts?.logoHref && style?.logo && logoReads(style.logo) ? style.logo : null;
  const L = qrLayout(q, logo);
  const span = q.n + QR_QUIET * 2;
  const p = qrPaths(L, 1);
  const color = style?.color ?? BLACK_HEX, eye = style?.eye ?? color;
  let badge = "";
  if (logo && L.hole && opts?.logoHref) {
    const { r, c, w, h } = L.hole;
    const k = Math.min((w - 2 * BADGE_PAD) / logo.width, (h - 2 * BADGE_PAD) / logo.height);
    const lw = logo.width * k, lh = logo.height * k;
    badge = `<path d="${roundRect(c, r, w, h, BADGE_R)}" fill="#fff"/><image href="${esc(opts.logoHref)}" x="${c + (w - lw) / 2}" y="${r + (h - lh) / 2}" width="${lw}" height="${lh}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-QR_QUIET} ${-QR_QUIET} ${span} ${span}" shape-rendering="geometricPrecision" role="img" aria-label="${esc(opts?.title ?? "QR code")}">`
    + `<rect x="${-QR_QUIET}" y="${-QR_QUIET}" width="${span}" height="${span}" fill="#fff"/>`
    + (p.dots ? `<path d="${p.dots}" fill="${color}"/>` : "")
    + `<path d="${p.rings}" fill="${color}"/><path d="${p.gaps}" fill="#fff"/><path d="${p.cores}" fill="${eye}"/>`
    + badge + `</svg>`;
}

/** The logo as a data URL, for SVG and HTML. */
export function logoDataUrl(logo: QrLogo | null | undefined): string | null {
  if (!logo) return null;
  let s = "";
  for (let i = 0; i < logo.bytes.length; i += 0x8000) s += String.fromCharCode(...logo.bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${typeof btoa === "function" ? btoa(s) : Buffer.from(logo.bytes).toString("base64")}`;
}

// ─── The workspace's look ────────────────────────────────────────────────

/** A PNG's size from its header; null when it isn't a PNG. */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}
