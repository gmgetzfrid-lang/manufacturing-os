// Reading the words in Word, PowerPoint and Excel files, so the AI reads an
// attached .docx/.pptx/.xlsx the way it reads a PDF. The files here are
// built in the test from made-up content.

import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  decodeXml, docxXmlToText, slideXmlToText, sharedStrings, sheetXmlToRows,
  readDocx, readPptx, readXlsx, officeKind, cellFormats,
} from "@/lib/officeText";

const zip = async (files: Record<string, string>): Promise<Uint8Array> => {
  const z = new JSZip();
  for (const [name, body] of Object.entries(files)) z.file(name, body);
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE" });
};

const p = (text: string) => `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:rPr/><w:t>${text}</w:t></w:r></w:p>`;
const cell = (text: string) => `<w:tc><w:tcPr/>${p(text)}</w:tc>`;
const row = (...cells: string[]) => `<w:tr><w:trPr/>${cells.join("")}</w:tr>`;

describe("decodeXml", () => {
  it("decodes the named entities and number references", () => {
    expect(decodeXml("&lt;b&gt; &amp; &#65;&#x42; &quot;q&quot; &apos;")).toBe(`<b> & AB "q" '`);
  });
  it("drops a reference to no character, leaves unknown names alone", () => {
    expect(decodeXml("a&#0;b &nbsp;")).toBe("ab &nbsp;");
  });
});

describe("docxXmlToText", () => {
  it("one line per paragraph; tabs and line breaks kept as space and slash", () => {
    const xml = `<w:document><w:body>
      <w:p><w:r><w:t>Design pressure</w:t></w:r><w:r><w:tab/><w:t>450 psi</w:t></w:r></w:p>
      <w:p><w:r><w:t xml:space="preserve">Line one</w:t><w:br/><w:t>line two</w:t></w:r></w:p>
      ${p("A &amp; B")}
      <w:p/>
    </w:body></w:document>`;
    expect(docxXmlToText(xml)).toBe("Design pressure 450 psi\nLine one / line two\nA & B");
  });

  it("a table row is one line, cells split by bars; empty rows go", () => {
    const xml = `<w:body><w:tbl><w:tblPr/>
      ${row(cell("Tag"), cell("Rating"))}
      ${row(cell("E-101"), cell("Class 600"))}
      ${row(cell(""), cell(""))}
    </w:tbl>${p("After the table")}</w:body>`;
    expect(docxXmlToText(xml)).toBe("Tag | Rating\nE-101 | Class 600\nAfter the table");
  });

  it("a table inside a cell lands in that cell", () => {
    const inner = `<w:tbl>${row(cell("In1"), cell("In2"))}</w:tbl><w:p/>`;
    const xml = `<w:body><w:tbl>${row(cell("Outer"), `<w:tc>${inner}</w:tc>`)}</w:tbl></w:body>`;
    expect(docxXmlToText(xml)).toBe("Outer | In1 | In2");
  });

  it("deleted text in tracked changes is not read", () => {
    const xml = `<w:p><w:r><w:t>Keep</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>`;
    expect(docxXmlToText(xml)).toBe("Keep");
  });
});

describe("slideXmlToText", () => {
  it("one line per paragraph, line breaks as a slash", () => {
    const xml = `<p:sld><p:cSld><p:spTree><p:sp><p:txBody>
      <a:p><a:pPr/><a:r><a:rPr lang="en-US"/><a:t>Shutdown sequence</a:t></a:r></a:p>
      <a:p><a:r><a:t>Stop P-101</a:t></a:r><a:br/><a:r><a:t>then isolate E-101</a:t></a:r></a:p>
      <a:p/>
    </p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    expect(slideXmlToText(xml)).toBe("Shutdown sequence\nStop P-101 / then isolate E-101");
  });
});

describe("sharedStrings", () => {
  it("joins rich-text runs and keeps empty strings in their place", () => {
    const xml = `<sst><si><t>Tag</t></si><si><r><t>Rat</t></r><r><rPr/><t>ing</t></r></si><si/><si><t>A &amp; B</t></si><si><t/></si></sst>`;
    expect(sharedStrings(xml)).toEqual(["Tag", "Rating", "", "A & B", ""]);
  });
});

describe("sheetXmlToRows", () => {
  const strings = ["Tag", "Rating", "E-101", "P-101 & P-102"];
  const sheet = `<worksheet><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Checked</t></is></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>600</v></c><c r="C2" s="3"/><c r="D2" t="b"><v>1</v></c></row>
    <row r="3"/>
    <row r="4"><c r="A4" t="s"><v>3</v></c><c r="B4" t="str"><f>A4</f><v>calc</v></c></row>
  </sheetData></worksheet>`;

  it("rows of cells, gaps kept so columns line up, empty rows skipped", () => {
    expect(sheetXmlToRows(sheet, strings)).toEqual([
      "Tag | Rating |  | Checked",
      "E-101 | 600 |  | TRUE",
      "P-101 & P-102 | calc",
    ]);
  });

  it("stops at the row limit", () => {
    expect(sheetXmlToRows(sheet, strings, 2)).toHaveLength(2);
  });
});

describe("readDocx", () => {
  it("reads the body, then the footnotes", async () => {
    const bytes = await zip({
      "word/document.xml": `<w:document><w:body>${p("Torque the bolts in a star pattern.")}</w:body></w:document>`,
      "word/footnotes.xml": `<w:footnotes><w:footnote>${p("See the bolting procedure.")}</w:footnote></w:footnotes>`,
    });
    const out = await readDocx(bytes);
    expect(out.text).toBe("Torque the bolts in a star pattern.\n\n--- footnotes ---\nSee the bolting procedure.");
    expect(out.parts).toBe(1);
    expect(out.partsWithText).toBe(1);
  });

  it("a zip that is not a Word file is refused", async () => {
    await expect(readDocx(await zip({ "other.xml": "<x/>" }))).rejects.toThrow(/not a Word file/);
  });

  it("an oversized part is never inflated (zip bomb guard)", async () => {
    const huge = `<w:document><w:body>${"<w:p/>".repeat(5_300_000)}</w:body></w:document>`; // ~32 MB unpacked, tiny packed
    const bytes = await zip({ "word/document.xml": huge });
    expect(bytes.length).toBeLessThan(1_000_000);
    await expect(readDocx(bytes)).rejects.toThrow(/not a Word file/);
  });
});

describe("readPptx", () => {
  it("reads slides in number order and counts the empty ones", async () => {
    const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
    const bytes = await zip({
      "ppt/slides/slide10.xml": slide("Ten"),
      "ppt/slides/slide2.xml": slide("Two"),
      "ppt/slides/slide1.xml": slide("One"),
      "ppt/slides/slide3.xml": "<p:sld/>",
      "ppt/slides/_rels/slide1.xml.rels": "<Relationships/>",
    });
    const out = await readPptx(bytes);
    expect(out.text).toBe("--- slide 1 ---\nOne\n--- slide 2 ---\nTwo\n--- slide 10 ---\nTen");
    expect(out.parts).toBe(4);
    expect(out.partsWithText).toBe(3);
  });

  it("a zip with no slides is refused", async () => {
    await expect(readPptx(await zip({ "ppt/presentation.xml": "<p/>" }))).rejects.toThrow(/not a PowerPoint file/);
  });
});

describe("readXlsx", () => {
  it("reads every sheet by name through the workbook's links", async () => {
    const bytes = await zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Line &amp; tags" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/><sheet name="Notes" sheetId="3" r:id="rId3"/></sheets></workbook>`,
      // Both attribute orders and an absolute target, as real files have.
      "xl/_rels/workbook.xml.rels": `<Relationships>
        <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
        <Relationship Target="/xl/worksheets/sheet2.xml" Type="worksheet" Id="rId2"/>
        <Relationship Id="rId3" Type="worksheet" Target="./worksheets/sheet3.xml"/>
      </Relationships>`,
      "xl/sharedStrings.xml": `<sst><si><t>Tag</t></si><si/><si><t>E-101</t></si></sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>450</v></c></row></sheetData></worksheet>`,
      "xl/worksheets/sheet2.xml": `<worksheet><sheetData/></worksheet>`,
      "xl/worksheets/sheet3.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Checked</t></is></c></row></sheetData></worksheet>`,
    });
    const out = await readXlsx(bytes);
    expect(out.text).toBe("--- sheet Line & tags ---\nTag\nE-101 | 450\n--- sheet Notes ---\nChecked");
    expect(out.parts).toBe(3);
    expect(out.partsWithText).toBe(2);
  });

  it("a zip with no workbook is refused", async () => {
    await expect(readXlsx(await zip({ "xl/other.xml": "<x/>" }))).rejects.toThrow(/not an Excel file/);
  });
});

describe("officeKind", () => {
  it("knows the reader by extension or type", () => {
    expect(officeKind("Spec.DOCX", "")).toBe("docx");
    expect(officeKind("deck", "application/vnd.openxmlformats-officedocument.presentationml.presentation")).toBe("pptx");
    expect(officeKind("list.xlsm", "")).toBe("xlsx");
    expect(officeKind("tags.csv", "")).toBe("text");
    expect(officeKind("readme", "text/plain")).toBe("text");
  });
  it("old binary Office files and pictures are not read here", () => {
    expect(officeKind("old.doc", "application/msword")).toBeNull();
    expect(officeKind("photo.png", "image/png")).toBeNull();
  });
});

describe("dates and percents on a sheet", () => {
  const styles = `<styleSheet>
    <numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yy"/><numFmt numFmtId="165" formatCode="#,##0.00 &quot;days&quot;"/></numFmts>
    <cellXfs count="6"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="22"/></cellXfs>
  </styleSheet>`;
  const f = cellFormats(styles);
  const sheet = (cells: string) => `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`;

  it("a date cell reads as a date, by a built-in format and by a custom one", () => {
    expect(sheetXmlToRows(sheet(`<c r="A1" s="1"><v>45992</v></c><c r="B1" s="3"><v>45992</v></c>`), [], 10, f)).toEqual(["2025-12-01 | 2025-12-01"]);
  });
  it("a date with a time keeps the time, in AM/PM", () => {
    expect(sheetXmlToRows(sheet(`<c r="A1" s="5"><v>45992.604166667</v></c>`), [], 10, f)).toEqual(["2025-12-01 2:30 PM"]);
  });
  it("a percent cell reads as a percent", () => {
    expect(sheetXmlToRows(sheet(`<c r="A1" s="2"><v>0.125</v></c>`), [], 10, f)).toEqual(["12.5%"]);
  });
  it("plain numbers and numbers with words in the format are left alone", () => {
    expect(sheetXmlToRows(sheet(`<c r="A1" s="0"><v>45992</v></c><c r="B1" s="4"><v>12</v></c><c r="C1"><v>0.125</v></c>`), [], 10, f)).toEqual(["45992 | 12 | 0.125"]);
  });
  it("an elapsed-time cell ([h]:mm, built-in [h]:mm:ss) stays the stored number, never a date or a clock time", () => {
    const elapsed = cellFormats(`<styleSheet>
      <numFmts count="1"><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts>
      <cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="166"/><xf numFmtId="46"/></cellXfs>
    </styleSheet>`);
    expect(sheetXmlToRows(sheet(`<c r="A1" s="1"><v>1.5</v></c><c r="B1" s="2"><v>0.75</v></c>`), [], 10, elapsed)).toEqual(["1.5 | 0.75"]);
  });
  it("a workbook on the 1904 date system is read on it", () => {
    const f1904 = cellFormats(styles, `<workbook><workbookPr date1904="1"/></workbook>`);
    expect(sheetXmlToRows(sheet(`<c r="A1" s="1"><v>0</v></c>`), [], 10, f1904)).toEqual(["1904-01-01"]);
  });
  it("readXlsx uses the workbook's styles", async () => {
    const bytes = await zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Dates" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/styles.xml": styles,
      "xl/worksheets/sheet1.xml": sheet(`<c r="A1" t="inlineStr"><is><t>Review by</t></is></c><c r="B1" s="1"><v>45992</v></c>`),
    });
    const out = await readXlsx(bytes);
    expect(out.text).toBe("--- sheet Dates ---\nReview by | 2025-12-01");
    expect(out.cut).toBeUndefined();
  });
});

describe("a Word file's headers, footers and notes", () => {
  it("reads the page header first, then the body, then the rest under labels", async () => {
    const bytes = await zip({
      "word/document.xml": `<w:document><w:body>${p("Torque the bolts in a star pattern.")}</w:body></w:document>`,
      "word/header1.xml": `<w:hdr>${p("Doc No. PRC-1001")}</w:hdr>`,
      "word/header2.xml": `<w:hdr>${p("Doc No. PRC-1001")}</w:hdr>`,
      "word/footer1.xml": `<w:ftr>${p("Rev 3")}</w:ftr>`,
      "word/endnotes.xml": `<w:endnotes><w:endnote>${p("See the gasket table.")}</w:endnote></w:endnotes>`,
      "word/comments.xml": `<w:comments><w:comment>${p("Check this value.")}</w:comment></w:comments>`,
    });
    const out = await readDocx(bytes);
    expect(out.text).toBe([
      "--- page header ---\nDoc No. PRC-1001\n\n--- body ---\nTorque the bolts in a star pattern.",
      "--- endnotes ---\nSee the gasket table.",
      "--- page footer ---\nRev 3",
      "--- comments ---\nCheck this value.",
    ].join("\n\n"));
  });
});

describe("a deck's speaker notes", () => {
  it("are read with their slide, without the notes page's slide number", async () => {
    const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
    const bytes = await zip({
      "ppt/slides/slide1.xml": slide("Scope"),
      "ppt/slides/_rels/slide1.xml.rels": `<Relationships><Relationship Id="rId2" Type="notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
      "ppt/notesSlides/notesSlide1.xml": `<p:notes><a:p><a:r><a:t>Say the outage starts in March.</a:t></a:r></a:p><a:p><a:fld><a:t>1</a:t></a:fld></a:p></p:notes>`,
    });
    const out = await readPptx(bytes);
    expect(out.text).toBe("--- slide 1 ---\nScope\n[speaker notes]\nSay the outage starts in March.");
  });
});
