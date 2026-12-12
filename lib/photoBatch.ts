// lib/photoBatch.ts - photos picked together for one "Add a new document"
// go in as one PDF, not one send each (the 11th photo of a batch was
// refused for 10 minutes, and the team got a row to review and a notice
// for every photo). The PDF itself is the scanner's (lib/scan/toPdf); this
// says which photos go together, and reads each one's size for it.

/** The most one joined PDF holds. The host refuses a request over about
 *  4.5 MB, so a batch stays under 4 MB; the server takes 60 pages a file. */
export const JOIN_MAX_BYTES = 4 * 1024 * 1024;
export const JOIN_MAX_PAGES = 60;

/** Which photos go together, as indexes into `sizes` (bytes each), in
 *  order: a group ends before it would pass the size or the page count. A
 *  photo too big to share a send is a group of its own. */
export function photoGroups(sizes: number[], maxBytes = JOIN_MAX_BYTES, maxPages = JOIN_MAX_PAGES): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let bytes = 0;
  sizes.forEach((size, i) => {
    if (cur.length && (bytes + size > maxBytes || cur.length >= maxPages)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(i);
    bytes += size;
  });
  if (cur.length) out.push(cur);
  return out;
}

/** A JPEG's size in pixels as its own header gives it (what the PDF writer
 *  draws), or null when the bytes aren't a JPEG it can read. */
export function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    // Fill bytes between segments, and markers with nothing after them.
    if (m === 0xff) { i += 1; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    // The picture's own data: no size came before it.
    if (m === 0xd9 || m === 0xda) return null;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    // A start-of-frame segment (not the tables that share its range).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = (b[i + 5] << 8) | b[i + 6];
      const w = (b[i + 7] << 8) | b[i + 8];
      return w > 0 && h > 0 ? { w, h } : null;
    }
    i += 2 + len;
  }
  return null;
}
