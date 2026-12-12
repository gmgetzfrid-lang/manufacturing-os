// One page, from the photo to the cleaned scan: the steps the scanner runs
// when "Use this page" is tapped, kept here as one pure function (no DOM)
// so they can be tested end to end and run off the page's thread.

import { type Quad, insetQuad } from "./geometry";
import { type Bows, curvedOutputSize, insetFrame, pageLongSide, straighten, warpCurved } from "./bend";
import { type ImageDataLike, toColor, toDocument, toPhoto, warp } from "./enhance";

/** How a page is cleaned: black and white, color with the shadows taken
 *  out, or as shot ("photo", for a page that is a picture). */
export type Look = "bw" | "color" | "photo";

/** Trim a hair (0.5%) off the page's edge, as a copier does, so no line of desk shows. */
const EDGE_TRIM = 0.005;

/** A squared-up page cleaned to its look. */
export function cleanLook(flat: ImageDataLike, look: Look): ImageDataLike {
  return look === "bw" ? toDocument(flat) : look === "color" ? toColor(flat) : toPhoto(flat);
}

/** The page inside `quad` and its (maybe bent) edges, squared up and
 *  cleaned. `flat` is the squared-up page before cleaning (kept so the
 *  look can be switched later); `clean` is the scan. The long side is as
 *  many pixels as the page covers in the photo, never more than `cap`. */
export function flattenPage(pixels: ImageDataLike, quad: Quad, bows: Bows, look: Look, cap = 2200): { flat: ImageDataLike; clean: ImageDataLike } {
  const { w, h } = curvedOutputSize(quad, bows, pageLongSide(quad, bows, Math.min(1400, cap), cap));
  let flat: ImageDataLike;
  if (bows.some(Boolean)) {
    const frame = insetFrame(quad, bows, EDGE_TRIM);
    // A bent page's lines still wave a little inside; even them out.
    flat = straighten(warpCurved(pixels, frame.quad, frame.bows, w, h));
  } else {
    // A flat page (most are) takes the plain perspective warp: the same
    // picture as the curved one gives, with less work for each pixel. It
    // is left exactly as squared.
    flat = warp(pixels, insetQuad(quad, EDGE_TRIM), w, h);
  }
  return { flat, clean: cleanLook(flat, look) };
}

/** Flattens and cleans the page. If that fails (most often the phone is
 *  out of memory), once more at a smaller size before giving up. */
export function flattenOrSmaller(pixels: ImageDataLike, quad: Quad, bows: Bows, look: Look): { flat: ImageDataLike; clean: ImageDataLike } {
  try {
    return flattenPage(pixels, quad, bows, look);
  } catch (e) {
    console.error("scan: flatten", e);
    return flattenPage(pixels, quad, bows, look, 1600);
  }
}
