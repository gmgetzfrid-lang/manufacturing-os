// stepOutDrawings - what the app says about a package's equipment drawings
// where the step-out asks for one (Dec 17, his words: "hey i dont see
// equipment drawings to v-4 do you want to add them to the library and
// package now all i see is the linked p&id"). Pure: the words, the split
// and the name a drawing goes by, so the screen and the tests agree.

import { docTypesIn } from "@/lib/fileFinder/docTypes";

export interface OnFileDoc {
  id: string;
  number: string | null; title: string | null; name: string | null;
  folderId: string | null; folderName?: string | null;
}

/** A drawing as the step-out names it: its document number (the printed
 *  step-out uses the same: lib/packageOps label), else its title or file. */
export const drawingNo = (d: Pick<OnFileDoc, "number" | "title" | "name">): string => d.number || d.title || d.name || "";

/** What's on file for a piece of equipment, split the way a person means
 *  it: `own` are filed under the equipment itself (its Equipment Files
 *  folder); `linked` are sheets it's only tagged on (a P&ID, a list).
 *  `own` is null when the workspace keeps no folder for it: then nobody
 *  can say which is which. */
export function onFileSplit<T extends { folderId: string | null }>(docs: T[], ownFolder: string | null): { own: T[] | null; linked: T[] } {
  if (!ownFolder) return { own: null, linked: docs };
  return { own: docs.filter((d) => d.folderId === ownFolder), linked: docs.filter((d) => d.folderId !== ownFolder) };
}

/** "P&ID" or "PFD" when the document's own title, file or folder says so. */
export function sheetKind(d: Pick<OnFileDoc, "title" | "name" | "folderName">): "P&ID" | "PFD" | null {
  const words = `${d.title ?? ""} ${d.name ?? ""} ${d.folderName ?? ""}`.toLowerCase().replace(/p\s*(&|and)\s*id/g, "pid").replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const kinds = docTypesIn(words);
  return kinds.includes("pid") ? "P&ID" : kinds.includes("pfd") ? "PFD" : null;
}

/** The one drawing to start the step-out's Drawing box with: the only one
 *  filed under the equipment, else the only document on file at all. With
 *  several, nobody guesses. */
export function oneDrawing<T extends OnFileDoc>(docs: T[] | null, ownFolder: string | null): T | null {
  if (!docs?.length) return null;
  const { own } = onFileSplit(docs, ownFolder);
  return own?.length === 1 ? own[0] : docs.length === 1 ? docs[0] : null;
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const names = (list: OnFileDoc[]) => list.slice(0, 3).map(drawingNo).filter(Boolean).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");

export interface OnFileWords<T> {
  /** Said first, in bold ("" when there's nothing to lead with). */
  lead: string;
  rest: string;
  /** On file and not in the package: what "Add all" adds. */
  missing: T[];
  /** The button that opens the rest (pick, search, add files). */
  more: string;
}

/** What the step-out says about the equipment's drawings, by what's on
 *  file and what's already in the package. */
export function drawingsOnFile<T extends OnFileDoc>(o: { tag: string; docs: T[]; ownFolder: string | null; inPkg: ReadonlySet<string>; withheld?: number }): OnFileWords<T> {
  const said = onFileWords(o);
  // Documents held back from this person are said, never passed off as
  // "nothing on file" (which would offer to file them a second time).
  return o.withheld && o.docs.length ? { ...said, rest: `${said.rest} ${heldBack(o.withheld, o.tag, true)}` } : said;
}

/** "2 documents on file for V-4 aren't yours to read. Ask Document Control." */
export function heldBack(n: number, tag: string, more = false): string {
  return `${many(n, more ? "more document" : "document")} on file for ${tag} ${n === 1 ? "isn't" : "aren't"} yours to read. Ask Document Control.`;
}

function onFileWords<T extends OnFileDoc>(o: { tag: string; docs: T[]; ownFolder: string | null; inPkg: ReadonlySet<string>; withheld?: number }): OnFileWords<T> {
  const { tag, docs, inPkg } = o;
  const missing = docs.filter((d) => !inPkg.has(d.id));
  const goes = `They go in the library under ${tag} and in this package.`;
  if (!docs.length && o.withheld) return { lead: heldBack(o.withheld, tag), rest: "Or add its drawings from this computer.", missing, more: "Add drawings" };
  if (!docs.length) return { lead: `No drawings on file for ${tag} yet.`, rest: `Add them now. ${goes}`, missing, more: "Add drawings" };
  const { own, linked } = onFileSplit(docs, o.ownFolder);
  if (own && !own.length && linked.every((d) => sheetKind(d))) {
    // Only P&IDs or PFDs it's tagged on: said as that, never as its own
    // drawings. A tied document that isn't one of those may well be its
    // drawing (filed in another folder), so nothing is claimed about it.
    const kinds = new Set(linked.map(sheetKind));
    const kind = kinds.size === 1 ? [...kinds][0] : null;
    const one = linked.length === 1;
    const where = !missing.length ? "in the package" : missing.length === linked.length ? "not in the package yet" : `${missing.length} not in the package yet`;
    return {
      lead: `No equipment drawings on file for ${tag} yet.`,
      rest: `${kind ? many(linked.length, kind) : many(linked.length, "linked document")} ${one ? "has" : "have"} ${tag} on ${one ? "it" : "them"}: ${names(linked)} (${where}). Add ${tag}'s own drawings now. ${goes}`,
      missing, more: `Add ${tag}'s drawings`,
    };
  }
  if (missing.length) return { lead: `${many(missing.length, "document")} on file for ${tag} ${missing.length === 1 ? "isn't" : "aren't"} in the package:`, rest: `${names(missing)}.`, missing, more: "Pick, or add more" };
  return { lead: "", rest: docs.length === 1 ? `The 1 document on file for ${tag} is in the package.` : `All ${docs.length} documents on file for ${tag} are in the package.`, missing, more: "Add more" };
}
