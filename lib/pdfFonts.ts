// lib/pdfFonts.ts — SERVER-ONLY. Fonts for drawing PDF pages on the server.
//
// Many PDFs (contractor forms, anything saved from Excel or Word) don't carry
// their own Arial or Times: they expect the computer opening them to have it.
// The server has no fonts installed, so pdf.js drew those pages with every
// typed value missing: a filled-in WPS came out as a blank form with only its
// sketches, and the AI said the form was blank. Pointing pdf.js at its own
// bundled font files (Liberation, Foxit) draws the words without the system.
//
// next.config.ts ships the folder with every server route
// (outputFileTracingIncludes), so the path exists in production too.

import { existsSync } from "node:fs";
import { join } from "node:path";

let cached: { standardFontDataUrl?: string; useSystemFonts?: boolean } | null = null;

/** Options for unpdf's getDocumentProxy so pages render with their words
 *  on a server with no fonts. Empty when the font folder can't be found
 *  (then the system's fonts are used, as before). */
export function pdfRenderOptions(): { standardFontDataUrl?: string; useSystemFonts?: boolean } {
  if (cached) return cached;
  const dirs = [
    join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts"),
    join(process.cwd(), "node_modules/react-pdf/node_modules/pdfjs-dist/standard_fonts"),
  ];
  const dir = dirs.find((d) => existsSync(join(d, "LiberationSans-Regular.ttf")));
  cached = dir ? { standardFontDataUrl: `${dir}/`, useSystemFonts: false } : {};
  return cached;
}
