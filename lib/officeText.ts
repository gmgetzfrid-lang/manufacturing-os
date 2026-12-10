// lib/officeText.ts — SERVER-ONLY. The words in a Word file, a PowerPoint
// deck or an Excel workbook, so the AI can read what's attached the way it
// reads a PDF. Office files are zips of XML; jszip opens them and the XML is
// walked by hand, so nothing evaluates or trusts what's inside.
//
// Each part is size-checked before it's inflated: a small zip can hold
// gigabytes of XML, and this runs on files people upload.

import JSZip from "jszip";

/** Biggest XML part we will inflate (uncompressed). */
const MAX_PART_BYTES = 30 * 1024 * 1024;
/** Most rows read from one worksheet. */
const MAX_SHEET_ROWS = 5_000;

type ZipEntry = JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };

async function part(zip: JSZip, name: string): Promise<string | null> {
  const f = zip.file(name) as ZipEntry | null;
  if (!f) return null;
  const size = f._data?.uncompressedSize;
  if (typeof size === "number" && size > MAX_PART_BYTES) return null;
  return f.async("string");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** XML character references and the five named entities. */
export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** A Word body as lines: one per paragraph; a table row is one line with
 *  " | " between its cells, the same shape the PDF reader gives a form.
 *  Exported for tests. */
export function docxXmlToText(xml: string): string {
  const lines: string[] = [];
  // Tables can nest: each level keeps its own row and cell.
  const tables: Array<{ row: string[] | null; cell: string }> = [];
  let para = "";
  let inText = false;
  const flushPara = () => {
    const t = para.replace(/[ \t]+/g, " ").trim();
    para = "";
    const tbl = tables[tables.length - 1];
    if (tbl && tbl.row) {
      if (t) tbl.cell = tbl.cell ? `${tbl.cell} ${t}` : t;
    } else if (t) {
      lines.push(t);
    }
  };
  const re = /<(\/?)w:(p|tbl|tr|tc|t|tab|br|cr)\b[^>]*?(\/?)>|<[^>]*>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[4] !== undefined) {
      if (inText) para += decodeXml(m[4]);
      continue;
    }
    const tag = m[2];
    if (!tag) continue;
    const closing = m[1] === "/";
    const selfClosing = m[3] === "/";
    switch (tag) {
      case "t": inText = !closing && !selfClosing; break;
      case "tab": if (!closing) para += " "; break;
      case "br": case "cr": if (!closing) para += " / "; break;
      case "p": if (closing || selfClosing) flushPara(); break;
      case "tbl":
        if (!closing && !selfClosing) tables.push({ row: null, cell: "" });
        else if (closing) tables.pop();
        break;
      case "tr": {
        const tbl = tables[tables.length - 1];
        if (!tbl) break;
        if (!closing && !selfClosing) tbl.row = [];
        else if (closing && tbl.row) {
          const row = tbl.row;
          tbl.row = null;
          if (row.some((c) => c)) {
            const text = row.join(" | ");
            const outer = tables[tables.length - 2];
            // A nested table's row lands in its outer cell.
            if (outer && outer.row) outer.cell = outer.cell ? `${outer.cell} ${text}` : text;
            else lines.push(text);
          }
        }
        break;
      }
      case "tc": {
        const tbl = tables[tables.length - 1];
        if (!tbl || !tbl.row) break;
        if (!closing && !selfClosing) tbl.cell = "";
        else if (closing) { flushPara(); tbl.row.push(tbl.cell.trim()); tbl.cell = ""; }
        break;
      }
    }
  }
  flushPara();
  return lines.join("\n");
}

/** A slide's words, one line per paragraph. Exported for tests. */
export function slideXmlToText(xml: string): string {
  const lines: string[] = [];
  let para = "";
  let inText = false;
  const re = /<(\/?)a:(p|t|br)\b[^>]*?(\/?)>|<[^>]*>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[4] !== undefined) { if (inText) para += decodeXml(m[4]); continue; }
    const tag = m[2];
    if (!tag) continue;
    const closing = m[1] === "/";
    const selfClosing = m[3] === "/";
    if (tag === "t") inText = !closing && !selfClosing;
    else if (tag === "br" && !closing) para += " / ";
    else if (tag === "p" && (closing || selfClosing)) {
      const t = para.replace(/\s+/g, " ").trim();
      if (t) lines.push(t);
      para = "";
    }
  }
  const t = para.replace(/\s+/g, " ").trim();
  if (t) lines.push(t);
  return lines.join("\n");
}

/** "B7" → 1 (zero-based column). */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

/** The text of every <t> inside an <si> or <is>, joined (rich text runs). */
function runText(xml: string): string {
  let out = "";
  const re = /<t\b[^>]*>([^<]*)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out += decodeXml(m[1]);
  return out;
}

/** Shared strings, in index order. Exported for tests. An empty string can
 *  be written <si/>: that form is tried first, or the open-tag pattern would
 *  take it and run on into the NEXT string, and every cell after it would
 *  show its neighbor's text. */
export function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si\b[^>]*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1] ? runText(m[1]) : "");
  return out;
}

/** One worksheet as rows of " | "-separated cells, empty cells kept so the
 *  columns line up under their headers. Exported for tests. */
export function sheetXmlToRows(xml: string, strings: string[], maxRows = MAX_SHEET_ROWS): string[] {
  const rows: string[] = [];
  // An empty row can be written <row r="3"/>: matched on its own first, so it
  // never swallows the row after it.
  const rowRe = /<row\b[^>]*\/>|<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) && rows.length < maxRows) {
    if (rm[1] === undefined) continue;
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let next = 0;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const body = cm[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const col = ref ? colIndex(ref) : next;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "n";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = "";
      if (type === "s") text = v !== undefined ? strings[Number(v)] ?? "" : "";
      else if (type === "inlineStr") text = runText(body);
      else if (type === "b") text = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
      else text = v !== undefined ? decodeXml(v) : "";
      text = text.replace(/\s+/g, " ").trim();
      while (cells.length < col) cells.push("");
      cells[col] = text;
      next = col + 1;
    }
    while (cells.length > 0 && !cells[cells.length - 1]) cells.pop();
    if (cells.length > 0) rows.push(cells.join(" | "));
  }
  return rows;
}

export interface OfficeText {
  text: string;
  /** Pages, slides or sheets the file has. */
  parts: number;
  /** How many of them had words. */
  partsWithText: number;
}

/** Word (.docx): the body, then footnotes if any. */
export async function readDocx(bytes: Uint8Array): Promise<OfficeText> {
  const zip = await JSZip.loadAsync(bytes);
  const body = await part(zip, "word/document.xml");
  if (body === null) throw new Error("not a Word file");
  const notes = await part(zip, "word/footnotes.xml");
  const text = [docxXmlToText(body), notes ? docxXmlToText(notes) : ""].filter(Boolean).join("\n\n--- footnotes ---\n");
  return { text, parts: 1, partsWithText: text.trim() ? 1 : 0 };
}

/** PowerPoint (.pptx): every slide in order, with its number. */
export async function readPptx(bytes: Uint8Array): Promise<OfficeText> {
  const zip = await JSZip.loadAsync(bytes);
  const slides = Object.keys(zip.files)
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (slides.length === 0) throw new Error("not a PowerPoint file");
  const out: string[] = [];
  let withText = 0;
  for (const m of slides) {
    const xml = await part(zip, m[0]);
    const t = xml ? slideXmlToText(xml) : "";
    if (t) { withText++; out.push(`--- slide ${m[1]} ---\n${t}`); }
  }
  return { text: out.join("\n"), parts: slides.length, partsWithText: withText };
}

/** Excel (.xlsx): every sheet by name, rows as " | "-separated cells. */
export async function readXlsx(bytes: Uint8Array): Promise<OfficeText> {
  const zip = await JSZip.loadAsync(bytes);
  const wb = await part(zip, "xl/workbook.xml");
  if (wb === null) throw new Error("not an Excel file");
  const rels = (await part(zip, "xl/_rels/workbook.xml.rels")) ?? "";
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*?\bId="([^"]+)"[^>]*?\bTarget="([^"]+)"/g)) target.set(m[1], m[2]);
  for (const m of rels.matchAll(/<Relationship\b[^>]*?\bTarget="([^"]+)"[^>]*?\bId="([^"]+)"/g)) if (!target.has(m[2])) target.set(m[2], m[1]);
  const strings = sharedStrings((await part(zip, "xl/sharedStrings.xml")) ?? "");
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => ({
    name: decodeXml(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? "Sheet"),
    rid: /\br:id="([^"]+)"/.exec(m[1])?.[1] ?? "",
  }));
  const out: string[] = [];
  let withText = 0;
  for (const s of sheets) {
    let path = target.get(s.rid) ?? "";
    if (!path) continue;
    path = path.startsWith("/") ? path.slice(1) : `xl/${path.replace(/^\.\//, "")}`;
    const xml = await part(zip, path);
    if (!xml) continue;
    const rows = sheetXmlToRows(xml, strings);
    if (rows.length === 0) continue;
    withText++;
    out.push(`--- sheet ${s.name} ---\n${rows.join("\n")}${rows.length >= MAX_SHEET_ROWS ? "\n[… more rows not read]" : ""}`);
  }
  return { text: out.join("\n"), parts: sheets.length, partsWithText: withText };
}

/** Which reader a file needs, by name and type. null = not one we read. */
export function officeKind(name: string, mediaType: string): "docx" | "pptx" | "xlsx" | "text" | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  if (ext === "docx" || mediaType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (ext === "pptx" || mediaType === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "pptx";
  if (ext === "xlsx" || ext === "xlsm" || mediaType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (["txt", "csv", "tsv", "md", "json", "xml", "log", "ini", "cfg", "yaml", "yml"].includes(ext) || /^text\//.test(mediaType)) return "text";
  return null;
}
