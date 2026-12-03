// The words and checks behind every drop zone (components/ui/DropZone):
// does a file fit what this place takes, how to name what it takes, and
// what letting go will do. Pure, so the same answers hold everywhere and
// are tested (lib/__tests__/fileDrop.test.ts).
import { formatBytes } from "@/lib/formatBytes";

/** File types by extension, for the checks that only get one or the other
 *  (a dragged file shows its type but not its name; Windows often gives a
 *  picked .dwg or .xer no type at all). */
const TYPES: Record<string, string[]> = {
  pdf: ["application/pdf"],
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  gif: ["image/gif"],
  webp: ["image/webp"],
  svg: ["image/svg+xml"],
  heic: ["image/heic"],
  heif: ["image/heif"],
  tif: ["image/tiff"],
  tiff: ["image/tiff"],
  bmp: ["image/bmp"],
  zip: ["application/zip", "application/x-zip-compressed", "application/x-zip"],
  json: ["application/json"],
  csv: ["text/csv", "application/csv"],
  txt: ["text/plain"],
  xml: ["application/xml", "text/xml"],
  xls: ["application/vnd.ms-excel"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  xlsm: ["application/vnd.ms-excel.sheet.macroenabled.12"],
  doc: ["application/msword"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ppt: ["application/vnd.ms-powerpoint"],
  pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  potx: ["application/vnd.openxmlformats-officedocument.presentationml.template"],
  mpp: ["application/vnd.ms-project"],
  dwg: ["image/vnd.dwg", "application/acad", "image/x-dwg", "application/x-dwg"],
  dxf: ["image/vnd.dxf", "application/dxf"],
  mp4: ["video/mp4"],
  mov: ["video/quicktime"],
};

/** Every type we know, back to its extensions. */
const EXTS_BY_TYPE: Record<string, string[]> = {};
for (const [ext, types] of Object.entries(TYPES)) {
  for (const t of types) (EXTS_BY_TYPE[t] ??= []).push(ext);
}

/** The pieces of an `accept` string, lower case: ".pdf", "image/*", "application/pdf". */
export function acceptTokens(accept?: string | null): string[] {
  return (accept ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

/** Drawings that call themselves images (image/vnd.dwg) aren't pictures. */
const CAD_TYPES = new Set([...TYPES.dwg, ...TYPES.dxf]);

function typeMatches(type: string, token: string): boolean {
  if (!type) return false;
  if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1)) && !CAD_TYPES.has(type);
  return type === token;
}

/** Does this file fit the place's `accept`? No accept takes anything. */
export function fileMatches(file: { name: string; type: string }, accept?: string | null): boolean {
  const tokens = acceptTokens(accept);
  if (!tokens.length) return true;
  const ext = extOf(file.name);
  const type = (file.type || "").toLowerCase();
  // A file with no type is judged by its name.
  const types = type ? [type] : (TYPES[ext] ?? []);
  return tokens.some((t) => (t.startsWith(".") ? t.slice(1) === ext || (EXTS_BY_TYPE[type] ?? []).includes(t.slice(1)) : types.some((ty) => typeMatches(ty, t))));
}

/** While a file is still being dragged, only its type is known (often not
 *  even that). "no" only when we know it doesn't fit; an unknown type is
 *  given the benefit of the doubt and checked by name on the drop. */
export function typeVerdict(type: string, accept?: string | null): "yes" | "no" | "unknown" {
  const tokens = acceptTokens(accept);
  if (!tokens.length) return "yes";
  const ty = (type || "").toLowerCase();
  if (!ty || ty === "application/octet-stream") return "unknown";
  const exts = EXTS_BY_TYPE[ty] ?? [];
  const fits = tokens.some((t) => (t.startsWith(".") ? exts.includes(t.slice(1)) : typeMatches(ty, t)));
  if (fits) return "yes";
  // Only say no for a type we can name; anything else is checked on the drop.
  return exts.length > 0 ? "no" : "unknown";
}

/** Plain names for what a place takes: "PDF", "JPG", "Excel". */
const WORDS: Record<string, string> = {
  pdf: "PDF", "application/pdf": "PDF",
  "image/*": "images",
  jpg: "JPG", jpeg: "JPG", "image/jpeg": "JPG",
  png: "PNG", "image/png": "PNG",
  webp: "WebP", "image/webp": "WebP",
  gif: "GIF", "image/gif": "GIF",
  svg: "SVG", "image/svg+xml": "SVG",
  heic: "HEIC", "image/heic": "HEIC",
  xls: "Excel", xlsx: "Excel", xlsm: "Excel",
  "application/vnd.ms-excel": "Excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
  csv: "CSV", "text/csv": "CSV",
  doc: "Word", docx: "Word",
  "application/msword": "Word",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  ppt: "PowerPoint", pptx: "PowerPoint", potx: "PowerPoint",
  zip: "ZIP", "application/zip": "ZIP",
  json: "JSON", "application/json": "JSON",
  xml: "XML", mpp: "MS Project", xer: "P6 XER", txt: "text", dwg: "DWG", dxf: "DXF",
  "video/*": "videos",
};

/** "PDF", "PDF, JPG or PNG", "images"; null when the place takes anything. */
export function describeAccept(accept?: string | null): string | null {
  const tokens = acceptTokens(accept);
  if (!tokens.length) return null;
  const words: string[] = [];
  for (const t of tokens) {
    const key = t.startsWith(".") ? t.slice(1) : t;
    const w = WORDS[key] ?? (t.startsWith(".") ? t.slice(1).toUpperCase() : null);
    if (w && !words.includes(w)) words.push(w);
  }
  // "images" already covers JPG and PNG.
  const list = words.includes("images") ? words.filter((w) => !["JPG", "PNG", "WebP", "GIF", "SVG", "HEIC"].includes(w)) : words;
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
}

/** What a refused drag says: "PDFs only", "Only PDF, JPG or PNG". */
export function onlyWords(kinds: string): string {
  if (/ or /.test(kinds)) return `Only ${kinds}`;
  if (kinds === "images") return "Images only";
  if (kinds === "videos") return "Videos only";
  if (/^[A-Z0-9]+$/.test(kinds)) return `${kinds}s only`;
  return `${kinds} files only`;
}

/** The muted line under a zone: "PDF, JPG or PNG · up to 25 MB". */
export function hintLine(kinds: string | null, maxSizeMb?: number | null): string | null {
  const size = maxSizeMb ? `up to ${maxSizeMb >= 1024 ? `${+(maxSizeMb / 1024).toFixed(1)} GB` : `${maxSizeMb} MB`}` : null;
  const k = kinds ? kinds[0].toUpperCase() + kinds.slice(1) : null;
  if (k && size) return `${k} · ${size}`;
  if (k) return k;
  return size ? `Any file ${size}` : null;
}

/** What letting go does, said while the file is over the zone. */
export function letGoWords(count: number, multiple: boolean): string {
  if (!multiple && count > 1) return `Let go to add the first of ${count}`;
  return count > 1 ? `Let go to add ${count} files` : "Let go to add it";
}

export interface DropCheck {
  accepted: File[];
  /** One plain line per refused file, naming it and why. */
  refused: string[];
}

/** Sort the dropped, picked or pasted files into the ones this place takes
 *  and the ones it doesn't, with the reason in words. */
export function checkFiles(
  files: File[],
  opts: { accept?: string | null; multiple?: boolean; maxSizeMb?: number | null; kinds?: string | null },
): DropCheck {
  const kinds = opts.kinds ?? describeAccept(opts.accept);
  const accepted: File[] = [];
  const refused: string[] = [];
  for (const f of files) {
    if (!fileMatches(f, opts.accept)) {
      refused.push(kinds ? `${f.name} isn't ${kindNoun(kinds)}.` : `${f.name} can't go here.`);
      continue;
    }
    if (opts.maxSizeMb && f.size > opts.maxSizeMb * 1024 * 1024) {
      refused.push(`${f.name} is ${formatBytes(f.size)}. The limit is ${opts.maxSizeMb} MB.`);
      continue;
    }
    accepted.push(f);
  }
  if (!opts.multiple && accepted.length > 1) {
    const [first, ...rest] = accepted;
    refused.push(`This takes one file at a time. Added ${first.name}, left out ${rest.length === 1 ? rest[0].name : `${rest.length} others`}.`);
    return { accepted: [first], refused };
  }
  return { accepted, refused };
}

/** "a PDF file", "an Excel or CSV file", "an image": for "x isn't ___". */
export function kindNoun(kinds: string): string {
  if (/\b(images|videos)\b/.test(kinds)) {
    // One of them: "an image or PDF".
    const one = kinds.replace(/\bimages\b/, "image").replace(/\bvideos\b/, "video").replace(/\b([A-Z]{2,})s\b/g, "$1");
    return `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;
  }
  // "PDF or photo" already names a thing: no "file" after it.
  if (/\bphoto$/.test(kinds)) return `a ${kinds}`;
  // Letters said with a vowel sound first (an SVG, an MS Project file).
  const an = /^(?:[AEIOU]|[FHLMNRSX](?:[A-Z0-9]|\s|$))/.test(kinds);
  return `${an ? "an" : "a"} ${kinds} file`;
}
