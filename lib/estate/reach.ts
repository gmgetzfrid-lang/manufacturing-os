// lib/estate/reach.ts — what a document covers, and so how it is tied.
//
// Not every document belongs to a thing (owner, Dec 8: "the eps are
// applicable everywhere and should probably just be tied to the site ...
// there would be an insane amount of link lines everywhere"; then: "asme
// code books ... apply everywhere", "reference material ... standards from
// another facility ... they apply but then again they dont", "procedures
// can be tied to units and equipment but some wont", "safety documents
// that are also site wide"). Four answers cover them:
//
//   site       codes, our standards, safety, site-wide procedures. Hang off
//              the site; never a gap; no lines to equipment. A rule can say
//              which equipment types they govern ("8 - Heat Transfer" →
//              Exchangers), shown on each piece of that type.
//   compare    another facility's standards: read to compare, never ours to
//              follow. Never a gap, never governs; can be paired with our
//              document on the same topic.
//   unit       P&IDs, PFDs, plot plans, unit procedures: belong to a unit;
//              a sheet ties to the equipment drawn on it. A gap with no unit.
//   equipment  datasheets, equipment drawings, inspection records: belong
//              to equipment. A gap until they do.
//
// Set on a library, changed on a folder or one document; the nearest wins.
// With nothing set, the library's name gives the first guess. Stored as
// estate_edges rows { a: "lib:x" | "folder:x" | "doc:x", b: "reach:site",
// type: "covers" }; rules as { a, b: "etype:Exchangers", type: "applies_to" };
// a comparison as { a: "doc:theirs", b: "doc:ours", type: "compares_with" }.
// Pure; tested in lib/__tests__/estateReach.test.ts.

export type Reach = "site" | "compare" | "unit" | "equipment";
export const REACHES: Reach[] = ["site", "unit", "equipment", "compare"];

export const REACH_INFO: Record<Reach, { label: string; help: string }> = {
  site: { label: "Whole site", help: "Codes, standards, safety and site-wide procedures. Tied to the site, never a gap. Can apply to equipment types." },
  unit: { label: "A unit", help: "P&IDs, PFDs, unit procedures. Each belongs to a unit, and a sheet ties to the equipment on it. A gap until it has a unit." },
  equipment: { label: "Equipment", help: "Datasheets, equipment drawings, inspection records. Each belongs to equipment. A gap until it does." },
  compare: { label: "For comparison", help: "Another facility's standards: read to compare, never ours to follow. Never a gap." },
};

/** The link types this file reads and writes. */
export const COVERS = "covers";
export const APPLIES = "applies_to";
export const COMPARES = "compares_with";

export const reachNode = (r: Reach) => `reach:${r}`;
export function reachFromNode(b: string): Reach | null {
  const r = b.startsWith("reach:") ? b.slice(6) : "";
  return (REACHES as string[]).includes(r) ? (r as Reach) : null;
}
/** An equipment type as a rule's target: the map's category name. */
export const typeNode = (category: string) => `etype:${category}`;
export const typeFromNode = (b: string): string | null => (b.startsWith("etype:") && b.length > 6 ? b.slice(6) : null);

/** Hang off the site, never a gap, no automatic ties. */
export const quietReach = (r: Reach) => r === "site" || r === "compare";

/** The first guess from a library's name, before anyone says. Codes and
 *  safety govern wherever they sit ("Codes and References"); then
 *  reference ("Reference Standards" is someone else's); then what else
 *  governs; then equipment; anything else is a unit's. */
export function guessReach(libraryName: string): Reach {
  const n = ` ${libraryName.toLowerCase().replace(/[^a-z0-9&]+/g, " ")} `;
  if (/ (codes?|code books?|asme|api|nfpa|osha|safety) /.test(n)) return "site";
  if (/ (references?|other (site|sites|facility|facilities|plant|plants|refinery|refineries)|benchmarks?|comparisons?) /.test(n)) return "compare";
  if (/ (standards?|practices?|specs?|specifications?|policy|policies|procedures?|guidelines?|manuals?|eps?|rps?) /.test(n)) return "site";
  if (/ (equipment|assets?|vendor|vendors|datasheets?|data sheets?|inspection|inspections|records?) /.test(n)) return "equipment";
  return "unit";
}

export interface ReachWorld {
  /** Library id → name. */
  libraries: Map<string, string>;
  /** Folder id → parent folder id (null at a library's top). */
  folderParent: Map<string, string | null>;
  /** "lib:x" | "folder:x" | "doc:x" → what a person set there. */
  settings: Map<string, Reach>;
}
export interface ReachAnswer {
  reach: Reach;
  /** Where it was set: on the document, a folder above it, the library,
   *  or a guess from the library's name. */
  from: "document" | "folder" | "library" | "guess";
  /** The node it was set on ("folder:x", "lib:x"; the library for a guess). */
  at: string;
}

/** What a folder covers, from the folder up (the folder itself first). */
export function folderReach(world: ReachWorld, folderId: string | null | undefined, libraryId: string): ReachAnswer {
  const seen = new Set<string>();
  for (let cur = folderId ?? null; cur && !seen.has(cur); cur = world.folderParent.get(cur) ?? null) {
    seen.add(cur);
    const r = world.settings.get(`folder:${cur}`);
    if (r) return { reach: r, from: "folder", at: `folder:${cur}` };
  }
  const lib = world.settings.get(`lib:${libraryId}`);
  if (lib) return { reach: lib, from: "library", at: `lib:${libraryId}` };
  return { reach: guessReach(world.libraries.get(libraryId) ?? ""), from: "guess", at: `lib:${libraryId}` };
}

/** What a document covers: its own setting, else its folders', else its
 *  library's, else the guess. */
export function docReach(world: ReachWorld, doc: { id: string; libraryId: string; folderId?: string | null }): ReachAnswer {
  const own = world.settings.get(`doc:${doc.id}`);
  if (own) return { reach: own, from: "document", at: `doc:${doc.id}` };
  return folderReach(world, doc.folderId, doc.libraryId);
}

/** Where a setting comes from, in words ("set on the folder 9 - Storage
 *  Tanks", "guessed from the library's name"). */
export function reachSource(a: ReachAnswer, names: { folder?: (id: string) => string | undefined; library?: (id: string) => string | undefined }): string {
  if (a.from === "document") return "set on this document";
  if (a.from === "folder") { const n = names.folder?.(a.at.slice(7)); return n ? `set on the folder ${n}` : "set on a folder above it"; }
  const lib = names.library?.(a.at.slice(4));
  if (a.from === "library") return lib ? `set on the ${lib} library` : "set on its library";
  return lib ? `guessed from the library's name (${lib})` : "guessed from its library's name";
}

/** A rule: a section, document or library that governs equipment types. */
export interface AppliesRule { subject: string; category: string }

/** Which rules reach a document or folder: its own, its folders', its
 *  library's (a document in "8 - Heat Transfer" carries that section's
 *  types). */
export function rulesOver(world: Pick<ReachWorld, "folderParent">, rules: AppliesRule[], at: { docId?: string; folderId?: string | null; libraryId: string }): string[] {
  const bySubject = new Map<string, string[]>();
  for (const r of rules) bySubject.set(r.subject, [...(bySubject.get(r.subject) ?? []), r.category]);
  const out = new Set<string>();
  const take = (s: string) => { for (const c of bySubject.get(s) ?? []) out.add(c); };
  if (at.docId) take(`doc:${at.docId}`);
  const seen = new Set<string>();
  for (let cur = at.folderId ?? null; cur && !seen.has(cur); cur = world.folderParent.get(cur) ?? null) { seen.add(cur); take(`folder:${cur}`); }
  take(`lib:${at.libraryId}`);
  return [...out];
}

/** The rules that govern one equipment type, most specific first (a
 *  document, then a folder, then a library). */
export function rulesFor(rules: AppliesRule[], category: string): string[] {
  const rank = (s: string) => (s.startsWith("doc:") ? 0 : s.startsWith("folder:") ? 1 : 2);
  const want = category.trim().toLowerCase();
  return [...new Set(rules.filter((r) => r.category.trim().toLowerCase() === want).map((r) => r.subject))].sort((a, b) => rank(a) - rank(b));
}

/** Words in a section's name that say which equipment it governs, and the
 *  stems those types' names carry. A section on piping, structures,
 *  electrical or documentation governs the whole site: no type. */
const SECTION_STEMS: Array<[RegExp, string[]]> = [
  [/heat transfer/, ["exchanger", "cooler", "condenser", "reboiler", "heater", "furnace", "boiler"]],
  [/storage tanks?|tankage|\btanks?\b/, ["tank"]],
  [/rotating/, ["pump", "compressor", "blower", "fan", "turbine", "mixer", "agitator"]],
  [/pressure vessels?/, ["vessel", "drum", "column", "tower", "reactor", "separator", "accumulator"]],
  [/pressure reliev|relief/, ["relief"]],
  [/\bpumps?\b/, ["pump"]],
  [/compressors?|blowers?/, ["compressor", "blower"]],
  [/exchangers?|air.?coolers?|fin.?fans?/, ["exchanger", "cooler"]],
  [/fired heaters?|heaters?|furnaces?/, ["heater", "furnace"]],
  [/boilers?/, ["boiler"]],
  [/columns?|towers?/, ["column", "tower"]],
  [/reactors?/, ["reactor"]],
  [/\bdrums?\b|\bvessels?\b/, ["vessel", "drum"]],
  [/filters?|strainers?/, ["filter", "strainer"]],
  [/mixers?|agitators?/, ["mixer", "agitator"]],
];

/** The equipment types a section's name says it governs, from the types
 *  this site has ("8 - Heat Transfer Equipment" → Exchangers, Heaters /
 *  Furnaces). A suggestion only: a person confirms it. */
export function suggestTypes(sectionName: string, known: string[]): string[] {
  const n = sectionName.toLowerCase();
  const stems = new Set<string>();
  for (const [re, s] of SECTION_STEMS) if (re.test(n)) for (const x of s) stems.add(x);
  if (!stems.size) return [];
  return known.filter((k) => { const kl = k.toLowerCase(); return [...stems].some((s) => kl.includes(s)); });
}

/** Whether a document can be a gap, and when it is one, from what it
 *  covers (lib/estate/reach): site-wide and comparison documents never
 *  are (owner, Dec 8: "the eps are applicable everywhere and should
 *  probably just be tied to the site"); a unit's document is one until it
 *  is on a unit or a piece of equipment; an equipment document until it
 *  is on equipment. A document with no reach is held to equipment, as
 *  before. Null: not a gap. */
export function gapWhy(reach: string | undefined, onUnit: boolean, onEquipment: boolean): string | null {
  if (reach === "site" || reach === "compare") return null;
  if (reach === "unit") return onUnit || onEquipment ? null : "Not tied to a unit or any equipment";
  return onEquipment ? null : "Not tied to any equipment";
}

/** The ties the matcher never makes for a site-wide or comparison folder
 *  or document: they hang off the site, not off a unit or equipment. A
 *  project link stays. */
const QUIET_SKIP = new Set(["belongs_to_unit", "about_asset", "tagged_to"]);
export function dropQuietTies<T extends { a: string; type: string }>(edges: T[], self: string, reach: Reach): T[] {
  if (!quietReach(reach)) return edges;
  return edges.filter((e) => !(e.a === self && QUIET_SKIP.has(e.type)));
}
