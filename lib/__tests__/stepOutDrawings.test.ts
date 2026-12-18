// What the step-out says about a package's equipment drawings, and which
// one it starts the Drawing box with.
import { describe, it, expect } from "vitest";
import { drawingNo, drawingsOnFile, heldBack, onFileSplit, oneDrawing, sheetKind, type OnFileDoc } from "@/lib/stepOutDrawings";

const doc = (id: string, number: string | null, title: string | null, folderId: string | null, folderName: string | null = null): OnFileDoc =>
  ({ id, number, title, name: `${id}.pdf`, folderId, folderName });
const OWN = "f-v4";
const ga = doc("ga", "D-1004", "V-4 general arrangement", OWN);
const noz = doc("noz", "D-1005", "V-4 nozzle schedule", OWN);
const pid = doc("pid", "D-2001", "Unit 100 P&ID sheet 1", "f-pids", "P&IDs");
const pid2 = doc("pid2", "D-2002", "Unit 100 piping and instrumentation sheet 2", "f-pids");
const pfd = doc("pfd", "D-3001", "Unit 100 process flow diagram", "f-pfd");

describe("a drawing's name", () => {
  it("is its document number, else its title, else its file", () => {
    expect(drawingNo(ga)).toBe("D-1004");
    expect(drawingNo({ number: null, title: "V-4 general arrangement", name: "x.pdf" })).toBe("V-4 general arrangement");
    expect(drawingNo({ number: "", title: "", name: "x.pdf" })).toBe("x.pdf");
    expect(drawingNo({ number: null, title: null, name: null })).toBe("");
  });
});

describe("own drawings apart from sheets it's only tagged on", () => {
  it("splits by the equipment's own folder; no folder, nobody can say", () => {
    expect(onFileSplit([ga, pid, noz], OWN)).toEqual({ own: [ga, noz], linked: [pid] });
    expect(onFileSplit([pid], OWN)).toEqual({ own: [], linked: [pid] });
    expect(onFileSplit([ga, pid], null)).toEqual({ own: null, linked: [ga, pid] });
  });
  it("says P&ID or PFD when the title, file or folder does", () => {
    expect(sheetKind(pid)).toBe("P&ID");
    expect(sheetKind(pid2)).toBe("P&ID");
    expect(sheetKind(pfd)).toBe("PFD");
    expect(sheetKind({ title: "Sheet 4", name: "s4.pdf", folderName: "P and ID" })).toBe("P&ID");
    expect(sheetKind(ga)).toBeNull();
  });
});

describe("the one drawing the Drawing box starts with", () => {
  it("the only one filed under the equipment, else the only document on file", () => {
    expect(oneDrawing([ga, pid, pid2], OWN)).toBe(ga);
    expect(oneDrawing([pid], OWN)).toBe(pid);
    expect(oneDrawing([pid], null)).toBe(pid);
  });
  it("several, or none: nobody guesses", () => {
    expect(oneDrawing([ga, noz, pid], OWN)).toBeNull();
    expect(oneDrawing([pid, pid2], OWN)).toBeNull();
    expect(oneDrawing([ga, pid], null)).toBeNull();
    expect(oneDrawing([], OWN)).toBeNull();
    expect(oneDrawing(null, OWN)).toBeNull();
  });
});

describe("what the step-out says about the drawings on file", () => {
  const say = (docs: OnFileDoc[], inPkg: string[] = [], ownFolder: string | null = OWN) => drawingsOnFile({ tag: "V-4", docs, ownFolder, inPkg: new Set(inPkg) });
  it("nothing on file: offers to add them, to the library and the package", () => {
    expect(say([])).toEqual({ lead: "No drawings on file for V-4 yet.", rest: "Add them now. They go in the library under V-4 and in this package.", missing: [], more: "Add drawings" });
  });
  it("only a linked P&ID: says so, never calls it the equipment's drawing", () => {
    const w = say([pid], ["pid"]);
    expect(w.lead).toBe("No equipment drawings on file for V-4 yet.");
    expect(w.rest).toBe("1 P&ID has V-4 on it: D-2001 (in the package). Add V-4's own drawings now. They go in the library under V-4 and in this package.");
    expect(w.more).toBe("Add V-4's drawings");
    expect(w.missing).toEqual([]);
    expect(say([pid, pid2]).rest).toContain("2 P&IDs have V-4 on them: D-2001, D-2002 (not in the package yet).");
    expect(say([pid, pid2], ["pid"]).rest).toContain("(1 not in the package yet)");
    expect(say([pid, pfd]).rest).toContain("2 linked documents have V-4 on them");
  });
  it("a tied drawing outside its folder is never called missing equipment drawings", () => {
    const tied = doc("t", "D-1004", "V-4 general arrangement", "f-vessels");
    expect(say([tied]).lead).toBe("1 document on file for V-4 isn't in the package:");
    expect(say([tied, pid]).lead).toBe("2 documents on file for V-4 aren't in the package:");
    expect(say([tied], ["t"]).rest).toBe("The 1 document on file for V-4 is in the package.");
  });
  it("drawings on file and not in the package: counted, named, offered", () => {
    const six = [ga, noz, pid, pid2, pfd, doc("ds", "D-1006", "V-4 datasheet", OWN)];
    const w = say(six);
    expect(w.lead).toBe("6 documents on file for V-4 aren't in the package:");
    expect(w.rest).toBe("D-1004, D-1005, D-2001 and 3 more.");
    expect(w.missing).toHaveLength(6);
    expect(w.more).toBe("Pick, or add more");
    const one = say(six, ["ga", "noz", "pid", "pid2", "pfd"]);
    expect(one.lead).toBe("1 document on file for V-4 isn't in the package:");
    expect(one.rest).toBe("D-1006.");
    expect(one.missing.map((d) => d.id)).toEqual(["ds"]);
  });
  it("everything in the package: one quiet line", () => {
    expect(say([ga], ["ga"])).toEqual({ lead: "", rest: "The 1 document on file for V-4 is in the package.", missing: [], more: "Add more" });
    expect(say([ga, noz, pid], ["ga", "noz", "pid"]).rest).toBe("All 3 documents on file for V-4 are in the package.");
  });
  it("no folder kept for the equipment: nothing is called its own or linked", () => {
    const w = say([pid], [], null);
    expect(w.lead).toBe("1 document on file for V-4 isn't in the package:");
  });
  it("documents this person can't read are said, never passed off as nothing on file", () => {
    const held = (docs: OnFileDoc[], withheld: number, inPkg: string[] = []) => drawingsOnFile({ tag: "V-4", docs, ownFolder: OWN, inPkg: new Set(inPkg), withheld });
    expect(held([], 1)).toEqual({ lead: "1 document on file for V-4 isn't yours to read. Ask Document Control.", rest: "Or add its drawings from this computer.", missing: [], more: "Add drawings" });
    expect(held([], 2).lead).toBe("2 documents on file for V-4 aren't yours to read. Ask Document Control.");
    expect(held([ga], 2, ["ga"]).rest).toBe("The 1 document on file for V-4 is in the package. 2 more documents on file for V-4 aren't yours to read. Ask Document Control.");
    expect(heldBack(1, "V-4", true)).toBe("1 more document on file for V-4 isn't yours to read. Ask Document Control.");
    // None held back: the words are the same as before.
    expect(held([], 0)).toEqual(say([]));
  });
});
