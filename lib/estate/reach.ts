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

/** `help` is the one line under each choice in the covers sheet; `why` is
 *  the longer reason, shown only when someone asks (Why? in the sheet). */
export const REACH_INFO: Record<Reach, { label: string; help: string; why: string }> = {
  site: { label: "Whole site", help: "Codes, standards, safety. Never a gap.", why: "Codes, standards, safety and site-wide procedures. Tied to the site, never a gap. Can apply to equipment types." },
  unit: { label: "A unit", help: "P&IDs, PFDs, unit procedures. A gap until it has a unit.", why: "P&IDs, PFDs, unit procedures. Each belongs to a unit, and a sheet ties to the equipment on it. A gap until it has a unit." },
  equipment: { label: "Equipment", help: "Datasheets, equipment drawings. A gap until tied.", why: "Datasheets, equipment drawings, inspection records. Each belongs to equipment. A gap until it does." },
  compare: { label: "For comparison", help: "Another facility's. Read to compare, never a gap.", why: "Another facility's standards: read to compare, never ours to follow. Never a gap." },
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

/** Rules by what they hang on ("folder:x" to its types). Built once where
 *  many documents are asked about, not again for each one. */
export function indexRules(rules: AppliesRule[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const r of rules) {
    const list = by.get(r.subject);
    if (list) list.push(r.category); else by.set(r.subject, [r.category]);
  }
  return by;
}

/** The rules still in force. A rule counts only while the thing it hangs
 *  on covers the whole site: moving a section to For comparison, or
 *  changing the library above it, leaves its rows in the database, and
 *  another facility's standard must never go on governing. */
export function liveRules(rules: AppliesRule[], reachOf: (subject: string) => Reach | null): AppliesRule[] {
  return rules.filter((r) => reachOf(r.subject) === "site");
}

/** The comparison pairs still in force: only while the other facility's
 *  document is for comparison. */
export function livePairs<T extends { theirs: string }>(pairs: T[], reachOf: (subject: string) => Reach | null): T[] {
  return pairs.filter((p) => reachOf(p.theirs) === "compare");
}

/** Which rules reach a document or folder: its own, its folders', its
 *  library's (a document in "8 - Heat Transfer" carries that section's
 *  types). */
export function rulesOver(world: Pick<ReachWorld, "folderParent">, rules: AppliesRule[] | Map<string, string[]>, at: { docId?: string; folderId?: string | null; libraryId: string }): string[] {
  // A list is indexed here; a caller asking about many documents passes
  // the index it built once (indexRules).
  const bySubject = Array.isArray(rules) ? indexRules(rules) : rules;
  const out = new Set<string>();
  const take = (s: string) => { for (const c of bySubject.get(s) ?? []) out.add(c); };
  if (at.docId) take(`doc:${at.docId}`);
  const seen = new Set<string>();
  for (let cur = at.folderId ?? null; cur && !seen.has(cur); cur = world.folderParent.get(cur) ?? null) { seen.add(cur); take(`folder:${cur}`); }
  take(`lib:${at.libraryId}`);
  return [...out];
}

const typeKey = (category: string) => category.trim().toLowerCase();
const subjectRank = (s: string) => (s.startsWith("doc:") ? 0 : s.startsWith("folder:") ? 1 : 2);

/** Rules by equipment type, each type's subjects most specific first.
 *  Built once where rulesFor is asked for many pieces of equipment. */
export function rulesByType(rules: AppliesRule[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const r of rules) {
    const k = typeKey(r.category);
    const list = by.get(k);
    if (!list) by.set(k, [r.subject]);
    else if (!list.includes(r.subject)) list.push(r.subject);
  }
  for (const list of by.values()) list.sort((a, b) => subjectRank(a) - subjectRank(b));
  return by;
}

/** The rules that govern one equipment type, most specific first (a
 *  document, then a folder, then a library). Takes the list, or the index
 *  rulesByType built from it. */
export function rulesFor(rules: AppliesRule[] | Map<string, string[]>, category: string): string[] {
  const by = Array.isArray(rules) ? rulesByType(rules) : rules;
  return [...(by.get(typeKey(category)) ?? [])];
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
export const QUIET_SKIP = new Set(["belongs_to_unit", "about_asset", "tagged_to"]);
export function dropQuietTies<T extends { a: string; type: string }>(edges: T[], self: string, reach: Reach): T[] {
  if (!quietReach(reach)) return edges;
  return edges.filter((e) => !(e.a === self && QUIET_SKIP.has(e.type)));
}

/** What the covers sheet holds when Save is pressed. */
export interface ReachSaveInput {
  kind: "library" | "folder" | "document";
  /** The setting stored on it now (null: none, it takes from above). */
  own: Reach | null;
  /** The choice in the sheet (null: take it from above). */
  choice: Reach | null;
  /** What it takes from above with nothing set on it. */
  above: Reach;
  /** The equipment types stored on it, and the ones ticked in the sheet. */
  ownRules: string[];
  picked: string[];
  /** The pairs stored on it ("doc:x"), the ones a person took off and the
   *  ones a person added. */
  ownPairs: string[];
  removed: string[];
  added: string[];
}

/** What one save writes: what it covers, then its types, then its pairs. */
export interface ReachSavePlan {
  /** Write the choice. */
  reach: boolean;
  /** The types to store, exactly these; null leaves them as they are. */
  rules: string[] | null;
  /** Its types go because it no longer covers the whole site. */
  rulesCleared: boolean;
  pairsOff: string[];
  pairsOn: string[];
  /** Its pairs go because it is no longer for comparison. */
  pairsCleared: boolean;
  /** A person changed something, so Save lights. */
  changed: boolean;
}

/** What one save of the covers sheet writes. A pair is only ever taken
 *  off by name: one a person pressed X on, or every stored one when the
 *  document stops being for comparison. A pair the sheet could not show
 *  (not read yet, a failed read, a document this person can't open) is
 *  never taken off for being missing from a list. Types and pairs do not
 *  outlive what they hang on: off Whole site the types go, off For
 *  comparison the pairs go. Leftovers alone never light Save; they go
 *  with the next change a person makes here. */
export function reachSavePlan(i: ReachSaveInput): ReachSavePlan {
  const now = i.choice ?? i.above;
  const reach = i.choice !== i.own;
  const ticks = [...new Set(i.picked)];
  const byHand = now === "site" && (ticks.length !== i.ownRules.length || i.ownRules.some((c) => !ticks.includes(c)));
  const comparing = i.kind === "document" && now === "compare";
  const off = comparing ? i.ownPairs.filter((p) => i.removed.includes(p)) : i.ownPairs;
  const on = comparing ? [...new Set(i.added)].filter((p) => !i.ownPairs.includes(p)) : [];
  const changed = reach || byHand || (comparing && off.length + on.length > 0);
  if (!changed) return { reach: false, rules: null, rulesCleared: false, pairsOff: [], pairsOn: [], pairsCleared: false, changed: false };
  const rulesCleared = now !== "site" && i.ownRules.length > 0;
  return {
    reach,
    rules: byHand ? ticks : rulesCleared ? [] : null,
    rulesCleared,
    pairsOff: off,
    pairsOn: on,
    pairsCleared: !comparing && off.length > 0,
    changed,
  };
}

/** The settings a save changes: what each thing covers, the rules and the
 *  comparison pairs (the shape lib/estate/reachClient reads). */
export interface ReachStore {
  settings: Map<string, Reach>;
  rules: AppliesRule[];
  compares: Array<{ theirs: string; ours: string }>;
}

/** The settings as they stand once a plan is saved, so the page can show
 *  the change at once (the database has already said yes) while it reads
 *  them again behind. */
export function settingsAfterPlan(s: ReachStore, subject: string, choice: Reach | null, plan: ReachSavePlan): ReachStore {
  const settings = new Map(s.settings);
  if (plan.reach) { if (choice) settings.set(subject, choice); else settings.delete(subject); }
  const kept = plan.rules;
  const rules = kept ? [...s.rules.filter((r) => r.subject !== subject), ...kept.map((category) => ({ subject, category }))] : s.rules;
  const off = new Set(plan.pairsOff);
  const compares = [...s.compares.filter((c) => !(c.theirs === subject && off.has(c.ours))), ...plan.pairsOn.map((ours) => ({ theirs: subject, ours }))];
  return { settings, rules, compares };
}

const COVERS_SAID: Record<Reach, string> = {
  site: "now covers the whole site",
  unit: "now covers one unit",
  equipment: "now covers equipment",
  compare: "is now for comparison only",
};

/** One plain line for the page's notice after a save ("8 - Heat Transfer
 *  now covers the whole site and applies to Exchangers."). Types or pairs
 *  that went with the change get a sentence of their own, so coming back
 *  to none ticked is not a surprise. */
export function reachSavedLine(name: string, plan: ReachSavePlan, choice: Reach | null, pairNames: { off: string[]; on: string[] }): string {
  const parts: string[] = [];
  // Said first, a part carries "now"; after another it does not.
  const say = (first: string, later: string) => { parts.push(parts.length ? later : first); };
  if (plan.reach) parts.push(choice ? COVERS_SAID[choice] : "now takes what it covers from above");
  if (plan.rules && !plan.rulesCleared) {
    const to = plan.rules.length ? plan.rules.join(", ") : "no equipment type";
    say(`now applies to ${to}`, `applies to ${to}`);
  }
  if (!plan.pairsCleared) {
    if (pairNames.on.length) say(`is now compared with ${pairNames.on.join(", ")}`, `is compared with ${pairNames.on.join(", ")}`);
    if (pairNames.off.length) parts.push(`is no longer compared with ${pairNames.off.join(", ")}`);
  }
  const body = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "was saved";
  let line = `${name} ${body}.`;
  if (plan.rulesCleared) line += " Its equipment types were taken off, since it no longer covers the whole site.";
  if (plan.pairsCleared) line += " Its pairs with our documents were taken off, since it is no longer for comparison.";
  return line;
}
