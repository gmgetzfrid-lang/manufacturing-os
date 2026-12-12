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
export function sheetXmlToRows(xml: string, strings: string[], maxRows = MAX_SHEET_ROWS, formats: CellFormats | null = null): string[] {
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
      else {
        text = v !== undefined ? decodeXml(v) : "";
        // A date or a percent is stored as a bare number; say it the way
        // the sheet shows it, so 45992 reads as a date.
        const kind = formats && type === "n" && text ? formats.kinds[Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1)] : undefined;
        if (kind) text = shownNumber(text, kind, formats!.date1904);
      }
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

type NumberKind = "date" | "datetime" | "time" | "percent";
/** How each cell style shows its number (index = the cell's s="n"). */
export interface CellFormats { kinds: Array<NumberKind | undefined>; date1904: boolean }

/** A number format as a kind we rewrite, or undefined for a plain number. */
function numberKind(id: number, code: string | undefined): NumberKind | undefined {
  if (code === undefined) {
    if (id === 9 || id === 10) return "percent";
    if (id >= 14 && id <= 17) return "date";
    // 46 is [h]:mm:ss, a count of hours and not a time of day: it stays the stored number.
    if ((id >= 18 && id <= 21) || id === 45 || id === 47) return "time";
    if (id === 22) return "datetime";
    return undefined;
  }
  // Elapsed time ([h]:mm, [mm]:ss) counts hours or minutes and is not a time
  // of day: it stays the stored number.
  if (/\[(?:h+|m+|s+)\]/i.test(code.replace(/"[^"]*"/g, ""))) return undefined;
  // Quoted words, [colors] and escaped characters are not format letters.
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  if (/general/i.test(bare)) return undefined;
  const day = /[yd]/i.test(bare);
  const clock = /[hs]|am\/pm/i.test(bare);
  if (day || /m/i.test(bare)) return day && clock ? "datetime" : day || !clock ? "date" : "time";
  if (clock) return "time";
  if (bare.includes("%")) return "percent";
  return undefined;
}

/** xl/styles.xml (and the workbook's date system) as a style-to-kind list.
 *  Exported for tests. */
export function cellFormats(stylesXml: string, workbookXml = ""): CellFormats {
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[1])?.[1] ?? NaN);
    const code = /\bformatCode="([^"]*)"/.exec(m[1])?.[1];
    if (Number.isFinite(id) && code !== undefined) custom.set(id, decodeXml(code));
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? "";
  const kinds = [...xfs.matchAll(/<xf\b([^>]*)\/?>/g)].map((m) => {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0);
    return numberKind(id, custom.get(id));
  });
  return { kinds, date1904: /<workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(workbookXml) };
}

const two = (n: number) => String(n).padStart(2, "0");
/** A stored number the way its format shows it: a date, a time, a percent. */
function shownNumber(raw: string, kind: NumberKind, date1904: boolean): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  if (kind === "percent") return `${Number((n * 100).toFixed(4))}%`;
  if (n < 0 || n > 2_958_465) return raw;
  // Whole seconds since the sheet's day zero (float noise rounded away).
  const secs = Math.round(n * 86_400);
  const d = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + secs * 1000);
  const date = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  const h = d.getUTCHours();
  const clock = `${h % 12 === 0 ? 12 : h % 12}:${two(d.getUTCMinutes())}${d.getUTCSeconds() ? `:${two(d.getUTCSeconds())}` : ""} ${h < 12 ? "AM" : "PM"}`;
  if (kind === "time") return n < 1 ? clock : `${date} ${clock}`;
  if (kind === "date") return secs % 86_400 === 0 || n >= 1 ? date : clock;
  return secs % 86_400 === 0 ? date : `${date} ${clock}`;
}

export interface OfficeText {
  text: string;
  /** Pages, slides or sheets the file has. */
  parts: number;
  /** How many of them had words. */
  partsWithText: number;
  /** What was left out, in plain words, when something was. */
  cut?: string;
}

/** The numbered parts of one kind ("word/header1.xml", "word/header2.xml"…),
 *  in number order. */
function numbered(zip: JSZip, re: RegExp): string[] {
  return Object.keys(zip.files)
    .map((n) => re.exec(n))
    .filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(a[1] || 0) - Number(b[1] || 0))
    .map((m) => m[0]);
}

/** Word (.docx): the page headers (where the document number and revision
 *  usually sit), the body, then footnotes, endnotes, page footers and
 *  comments, each under its own label. */
export async function readDocx(bytes: Uint8Array): Promise<OfficeText> {
  const zip = await JSZip.loadAsync(bytes);
  const body = await part(zip, "word/document.xml");
  if (body === null) throw new Error("not a Word file");
  const read = async (name: string) => { const x = await part(zip, name); return x ? docxXmlToText(x) : ""; };
  // A file often repeats one header on first, odd and even pages: said once.
  const each = async (re: RegExp) => {
    const seen = new Set<string>();
    for (const name of numbered(zip, re)) { const t = await read(name); if (t) seen.add(t); }
    return [...seen].join("\n");
  };
  const header = await each(/^word\/header(\d*)\.xml$/);
  const footer = await each(/^word\/footer(\d*)\.xml$/);
  const sections: Array<[string, string]> = [
    ["footnotes", await read("word/footnotes.xml")],
    ["endnotes", await read("word/endnotes.xml")],
    ["page footer", footer],
    ["comments", await read("word/comments.xml")],
  ];
  const text = [
    header ? `--- page header ---\n${header}\n\n--- body ---\n${docxXmlToText(body)}` : docxXmlToText(body),
    ...sections.filter(([, t]) => t).map(([label, t]) => `--- ${label} ---\n${t}`),
  ].filter(Boolean).join("\n\n");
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
    let t = xml ? slideXmlToText(xml) : "";
    // The speaker's notes for this slide, found through the slide's links.
    const rels = (await part(zip, `ppt/slides/_rels/slide${m[1]}.xml.rels`)) ?? "";
    const target = /\bTarget="[^"]*?(notesSlides\/notesSlide\d+\.xml)"/.exec(rels)?.[1];
    const notesXml = target ? await part(zip, `ppt/${target}`) : null;
    // A notes page repeats the slide number as its own line: not a note.
    const notes = notesXml ? slideXmlToText(notesXml).split("\n").filter((l) => !/^\d{1,4}$/.test(l.trim())).join("\n").trim() : "";
    if (notes) t = `${t}${t ? "\n" : ""}[speaker notes]\n${notes}`;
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
  const styles = await part(zip, "xl/styles.xml");
  const formats = styles ? cellFormats(styles, wb) : null;
  const cutSheets: string[] = [];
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
    // One row past the limit tells a sheet that was cut from one that just fits.
    const rows = sheetXmlToRows(xml, strings, MAX_SHEET_ROWS + 1, formats);
    if (rows.length === 0) continue;
    const more = rows.length > MAX_SHEET_ROWS;
    if (more) { rows.pop(); cutSheets.push(s.name); }
    withText++;
    out.push(`--- sheet ${s.name} ---\n${rows.join("\n")}${more ? "\n[… more rows not read]" : ""}`);
  }
  const limit = MAX_SHEET_ROWS.toLocaleString("en-US");
  const cut = cutSheets.length === 0 ? undefined
    : `rows after ${limit} not read on ${cutSheets.length === 1 ? `sheet ${cutSheets[0]}` : `${cutSheets.length} sheets (${cutSheets.slice(0, 3).join(", ")}${cutSheets.length > 3 ? ", …" : ""})`}`;
  return { text: out.join("\n"), parts: sheets.length, partsWithText: withText, ...(cut ? { cut } : {}) };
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
