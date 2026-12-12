// How sharp a PDF page can be drawn on screen. A phone's browser has a limit
// on one picture: about 16 million dots, and 4,096 along a side on an
// iPhone. Past it the page comes out blank, or the tab reloads and takes
// what was typed with it. So the screen's own sharpness is used only while
// the page stays under both.

/** The longest side of one drawn page, in device pixels. */
export const MAX_CANVAS_SIDE = 4096;
/** The most device pixels in one drawn page (a little under an iPhone's 16.7 million). */
export const MAX_CANVAS_AREA = 16_000_000;

/** How many device pixels to draw per CSS pixel: the screen's own (`screen`,
 *  window.devicePixelRatio) unless that would make the picture too long on a
 *  side or too big. `width` and `height` are the page on screen, in CSS
 *  pixels. Text is a little softer at the top zoom on a big phone; that
 *  beats a blank page. */
export function pageCanvasRatio(width: number, height: number, screen: number): number {
  const w = width > 1 ? width : 1;
  const h = height > 1 ? height : 1;
  const sharp = screen > 0 ? screen : 1;
  return Math.min(sharp, MAX_CANVAS_SIDE / Math.max(w, h), Math.sqrt(MAX_CANVAS_AREA / (w * h)));
}
