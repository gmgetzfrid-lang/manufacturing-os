// lib/woPackagesCore.ts - work order packages: the shapes and the pure
// rules (no database, no browser), shared by the app and the server routes
// contractors' returns go through. The story is in lib/woPackages.ts.

import type { CraftNames, StepOut } from "@/lib/stepOut";
import { isTypedItem, type ScopeWO } from "@/lib/woIntake";
import type { FieldPlacement, TocCols } from "@/lib/packagePdf";

// ── The kit ──────────────────────────────────────────────────

export interface KitFile { path: string; name: string; pages: number; size?: number }
export interface KitForm extends KitFile {
  id: string;
  /** "Exchanger closure". */
  title: string;
  /** Equipment words it's for ("exchanger", "vessel"); empty: every package. */
  for: string[];
  /** What the app writes on it (its header: WO, equipment, date), read
   *  from its labels and checked by the owner. None: printed blank. */
  fields?: FieldPlacement[];
  /** false: a reference sheet, printed with the package and never coming
   *  back (no QR, not counted, nothing to swap). Default: it comes back
   *  filled in and signed. */
  returns?: boolean;
  /** The bill of materials: its rows are filled from the materials register
   *  (the package's work orders' lines) each time the package is printed,
   *  as many copies as the lines need (lib/bomForm). */
  bom?: boolean;
  /** Rows on one copy of the bill of materials (for the page count). */
  bomRows?: number;
}
export interface PackageKit {
  cover: (KitFile & { fields?: FieldPlacement[] }) | null;
  toc: (KitFile & { region?: { x: number; y: number; w: number; h: number; cols?: TocCols } }) | null;
  forms: KitForm[];
  /** The site's own names for the crafts on a step-out's crews, for every
   *  project that keeps none of its own (lib/stepOut craftsInForce). */
  crafts?: CraftNames;
  updatedAt?: string;
  updatedBy?: string;
}
export const EMPTY_KIT: PackageKit = { cover: null, toc: null, forms: [] };

/** Equipment words offered for a form's "For" (the owner's own can be typed). */
export const EQUIPMENT_WORDS = ["Exchanger", "Vessel", "Tower", "Drum", "Heater", "Piping", "Pump", "Valve", "PSV", "Tank", "Fin fan", "Compressor"];

// ── A project's packages ─────────────────────────────────────

export type ItemKind = "form" | "drawing" | "photo" | "file";
export interface SignedCopy {
  path: string; pages: number; at: string; by: string; via: "app" | "link" | "scan"; mime?: string;
  /** Sent from the QR or a returns link: who sent it (as they gave it), and who on the team accepted it. */
  from?: { name: string; company: string };
  acceptedBy?: string; acceptedAt?: string;
  /** The waiting scan it came in as (so its notice can say it's done, and Undo can put it back). */
  pendingId?: string;
  /** The sender's own id for that send (PendingReturn.sendId), kept so a late retry still finds it. */
  sendId?: string;
}

/** A scan sent from the package's QR (or a contractor's returns link),
 *  waiting for the project team: nothing in the package changes until
 *  someone accepts it. Always a clean PDF (the server rebuilds it). */
export interface PendingReturn {
  id: string;
  /** The blank form it's for, or "add" (new pages, named). */
  itemId: string;
  title: string;
  path: string; pages: number; bytes: number;
  at: string;
  /** Who sent it, as they gave it (no account), and from where. */
  from: { name: string; company: string; via: "qr" | "link" };
  /** The phone's own id for this send: one per file, the same on a retry, so
   *  a repeat on weak signal is kept once. A page loaded before this sends none. */
  sendId?: string;
}

/** How the project's packages take scans from outside (set by the team). */
export interface ReturnsSettings {
  /** A 6-digit crew code is asked before sending (stored hashed only). */
  crew?: { salt: string; hash: string; setAt: string; setBy?: string };
  /** Sending closes after this day ("YYYY-MM-DD"). */
  sendUntil?: string;
}
export interface PkgItem {
  id: string;
  kind: ItemKind;
  title: string;
  /** A kit form (its blank comes from the kit). */
  formId?: string;
  /** A drawing from the library, at the revision when it was added. */
  documentId?: string;
  libraryId?: string | null;
  versionId?: string | null;
  rev?: string | null;
  /** An uploaded photo or file (a working copy, deleted when filed). */
  path?: string;
  mime?: string;
  pages?: number;
  /** The signed form that came back, in the blank's place. */
  signed?: SignedCopy;
  /** Earlier signed copies, kept when a newer one took their place (oldest first). */
  history?: SignedCopy[];
  /** A reference sheet from the kit: printed, never comes back. */
  ref?: boolean;
  /** A photo printed on the cover (two at most), not on a page of its own. */
  cover?: boolean;
  /** A photo of the equipment from the registry: used here, never deleted with the package. */
  shared?: boolean;
  /** Added straight onto the cover (never a page): taking it off the cover takes it out of the package. */
  coverOnly?: boolean;
  /** A blank form typed into in the app (the package viewer), by its
   *  fields' names (lib/formFields). Printed on every copy until a copy
   *  back from the field takes the form's place. */
  fill?: Record<string, string | boolean>;
  /** When it was last typed into, and by whom. */
  fillAt?: string;
  fillBy?: string;
}

/** Photos that go on the cover: two at most, in package order. */
export const COVER_PHOTOS = 2;
export const coverPhotos = (items: PkgItem[]) => items.filter((i) => i.kind === "photo" && i.cover).slice(0, COVER_PHOTOS);
/** The items that print as pages of their own (cover photos don't). */
export const pageItems = (items: PkgItem[]) => { const c = new Set(coverPhotos(items).map((i) => i.id)); return items.filter((i) => !c.has(i.id)); };
export type PackageStatus = "draft" | "approved" | "issued" | "filed";
export interface WoPackage {
  /** The equipment group's key: its first work order. */
  key: string;
  wos: string[];
  equipment: string;
  description: string;
  items: PkgItem[];
  status: PackageStatus;
  approvedBy?: string;
  approvedAt?: string;
  /** Printed for the field. */
  issuedAt?: string;
  issuedBy?: string;
  /** Its pages last changed (added, taken out, moved, renamed) after it was
   *  approved: the builder says so, and "Print again" leads once the copy
   *  in the field is older than the package. */
  changedAt?: string;
  /** "No step-out for this job": the builder stops asking for one. Page 2
   *  keeps its place and prints blank, to fill by hand. */
  noStepOut?: boolean;
  /** Filed: the finished PDF's path on the network drive. */
  filed?: { path: string; at: string; by: string; pages: number; bytes: number; how: "folder" | "download" };
  /** Scans sent from the QR or a returns link, waiting for the team (oldest first). */
  pending?: PendingReturn[];
  /** The QR's version: "Stop the QR" moves it on, and copies printed
   *  before then open the package to look at only. 1 when unset. */
  qrVersion?: number;
  /** The working copies were deleted (after filing). */
  purgedAt?: string;
  /** Working copies a delete couldn't remove (it can be tried again); gone once they all are. */
  copiesLeft?: number;
  /** Marks drawn on the package in the viewer (pen, text, clouds, stamps),
   *  by the sheet they're on (Assembled.anchors), as the viewer keeps them
   *  (at scale 1). Printed on every copy. */
  markups?: Record<string, object>;
  /** The step-out (page 2): the job's steps, crew and hours (lib/stepOut). */
  stepOut?: StepOut;
  /** The work order list changed it (lib/packageSync): the work orders it
   *  had before, kept until someone has looked (Got it, or Approve). */
  listChange?: { at: string; was: string[] };
  updatedAt: string;
}
export interface ProjectPackages {
  /** The network folder filed packages go to ("\\server\TAR\Crude\Packages"). */
  folder?: string;
  packages: Record<string, WoPackage>;
  /** How the packages take scans from outside (crew code, closing date). */
  returns?: ReturnsSettings;
  /** This project's own names for the crafts on its step-outs' crews
   *  (unset: the site's, else the app's). */
  crafts?: CraftNames;
}
export const EMPTY_PROJECT_PACKAGES: ProjectPackages = { packages: {} };

export const KIT_KEY = "package_kit";
export const packagesKey = (projectId: string) => `wo_packages:${projectId}`;

// ── Pure helpers ─────────────────────────────────────────────

export const newItemId = () => `it_${Math.random().toString(36).slice(2, 9)}`;

/** The words a group of work orders goes by, for matching kit forms. */
function words(group: ScopeWO[]): string {
  return group.map((x) => `${x.category} ${x.tag} ${x.equipmentName} ${x.equipment} ${x.what}`).join(" ").toLowerCase();
}

/** The kit forms this equipment gets by default: forms for every package,
 *  and forms whose equipment words appear in its group, tag or name
 *  ("Exchanger" matches an "Exchanger" group or an "E-101 ... exchanger"). */
export function formsFor(kit: PackageKit, group: ScopeWO[]): KitForm[] {
  const w = words(group);
  const tag = group.map((x) => x.tag.toUpperCase()).join(" ");
  // Common tag letters, so "E-101" finds exchanger forms without the word.
  const byTag: Record<string, RegExp> = { exchanger: /\bE-?\d/, vessel: /\bV-?\d/, drum: /\bD-?\d/, tower: /\b(T|C)-?\d/, pump: /\bP-?\d/, heater: /\bH-?\d|\bF-?\d/, tank: /\bTK-?\d/, psv: /\bPSV-?\d/ };
  return kit.forms.filter((f) => !f.for.length || f.for.some((raw) => {
    const k = raw.trim().toLowerCase();
    if (!k) return false;
    const stem = k.replace(/s$/, "");
    return w.includes(stem) || (byTag[stem]?.test(tag) ?? false);
  }));
}

/** What a package says about its group: its work orders in number order
 *  (typed jobs have none; the list's own order can change), its equipment
 *  and the jobs. The cover, title, file name and bill of materials go by
 *  these. */
export function groupProfile(list: ScopeWO[]): Pick<WoPackage, "wos" | "equipment" | "description"> {
  const group = [...list].sort((a, b) => a.wo.localeCompare(b.wo, undefined, { numeric: true }));
  const first = group[0];
  const tag = group.find((x) => x.tag)?.tag ?? "";
  const name = group.find((x) => x.equipmentName)?.equipmentName || first.equipment;
  return {
    wos: group.filter((x) => !isTypedItem(x.wo)).map((x) => x.wo),
    equipment: [tag, name].filter(Boolean).join(" ") || first.what,
    description: [...new Set(group.map((x) => x.what))].join("; "),
  };
}

/** A new package for an equipment group, drafted from the kit. */
export function draftPackage(group: ScopeWO[], kit: PackageKit, at = new Date().toISOString(), key = group[0].wo): WoPackage {
  return {
    key,
    ...groupProfile(group),
    items: formsFor(kit, group).map((f) => kitItem(f)),
    status: "draft",
    updatedAt: at,
  };
}

/** A draft from the kit for every group that has no package yet. A group
 *  whose work orders carry an attached package file is left alone: it has
 *  its package, and a draft over it would count it as a draft again.
 *  Returns the packages and the work orders now in a new draft. */
export function draftGroups(packages: Record<string, WoPackage>, groups: Map<string, ScopeWO[]>, kit: PackageKit, at?: string): { packages: Record<string, WoPackage>; made: string[] } {
  const next = { ...packages };
  const made: string[] = [];
  for (const [k, g] of groups) {
    if (next[k] || g.some((x) => x.pkg)) continue;
    next[k] = draftPackage(g, kit, at, k);
    made.push(...g.map((x) => x.wo));
  }
  return { packages: next, made };
}

/** A kit form as a package item. */
export function kitItem(f: KitForm): PkgItem {
  return { id: newItemId(), kind: "form", title: f.title, formId: f.id, pages: f.pages, ...(f.returns === false ? { ref: true } : {}) };
}

/** Forms that come back signed (not reference sheets). */
export const returnsForms = (items: PkgItem[]) => items.filter((i) => i.kind === "form" && !i.ref);

/** Where a package stands, in numbers. */
export function packageStage(p: WoPackage | undefined) {
  const forms = p ? returnsForms(p.items) : [];
  return {
    built: !!p,
    approved: !!p && p.status !== "draft",
    issued: !!p && (p.status === "issued" || p.status === "filed"),
    filed: !!p?.filed,
    forms: forms.length,
    signed: forms.filter((i) => i.signed).length,
  };
}

/** Where a work order's package stands, as one word to find it by: no
 *  package yet, a draft, approved, printed (no forms back yet), some forms
 *  back, every form back (ready to file), filed. A package the list or a
 *  file says is drafted or approved counts as that. */
/** The packages one after another, in the work order list's order as it's
 *  filtered ("Exchangers"): each by its key and how it's named. */
export interface PackageWalk {
  items: Array<{ key: string; label: string }>;
  /** What the list is narrowed to, in words ("Exchangers · Draft"); empty: all of it. */
  said: string;
}

/** Where one package is in a walk, and the way to the one before and after. */
export interface PackageNav {
  at: number;
  of: number;
  said: string;
  prev: { key: string; label: string } | null;
  next: { key: string; label: string } | null;
  /** Open that package; `stepOut`: straight on its step-out. */
  go: (key: string, opts?: { stepOut?: boolean }) => void;
}

/** A package's place in a walk; null when it isn't in it, or it's the only one. */
export function navIn(walk: PackageWalk, key: string, go: PackageNav["go"]): PackageNav | null {
  const i = walk.items.findIndex((x) => x.key === key);
  if (i < 0 || walk.items.length < 2) return null;
  return { at: i + 1, of: walk.items.length, said: walk.said, prev: walk.items[i - 1] ?? null, next: walk.items[i + 1] ?? null, go };
}

export type PackageState = "none" | "draft" | "approved" | "printed" | "partial" | "back" | "filed";
export const PACKAGE_STATES: PackageState[] = ["none", "draft", "approved", "printed", "partial", "back", "filed"];
export const PACKAGE_STATE_WORDS: Record<PackageState, string> = {
  none: "No package", draft: "Draft", approved: "Approved", printed: "Printed",
  partial: "Some forms back", back: "All forms back", filed: "Filed",
};
export function packageState(x: Pick<ScopeWO, "pkg" | "approved" | "drafted">, pkg?: WoPackage): PackageState {
  if (pkg) {
    if (pkg.status === "filed") return "filed";
    if (pkg.status === "draft") return "draft";
    if (pkg.status === "approved") return "approved";
    const s = packageStage(pkg);
    return !s.forms || !s.signed ? "printed" : s.signed < s.forms ? "partial" : "back";
  }
  if (x.approved) return "approved";
  return x.pkg || x.drafted ? "draft" : "none";
}

/** The words a package can be found by: its equipment, description and
 *  every item in it (forms, drawings, photos, files). */
export const packageWords = (p: WoPackage) => [p.equipment, p.description, ...p.items.map((i) => i.title)].join(" ");

/** A package's marks by page number, for the pages as built (anchors). */
export function marksToPages(markups: Record<string, object> | undefined, anchors: string[]): Record<number, object> {
  const out: Record<number, object> = {};
  if (!markups) return out;
  anchors.forEach((a, i) => { if (markups[a]) out[i + 1] = markups[a]; });
  return out;
}
const hasObjects = (st: object | undefined) => Array.isArray((st as { objects?: unknown[] } | undefined)?.objects) && (st as { objects: unknown[] }).objects.length > 0;
/** The viewer's marks by page, back onto the package's sheets: the pages
 *  shown replace what was kept for them (an emptied page drops), sheets not
 *  shown keep theirs, and marks on items no longer in it go. */
export function pagesToMarks(states: Record<number, object>, anchors: string[], kept: Record<string, object> | undefined, items: PkgItem[]): Record<string, object> {
  const ids = new Set(items.map((i) => i.id));
  // The step-out's pages ("item:stepout:<n>") are the package's own, not an item's.
  const live = (a: string) => !a.startsWith("item:") || a.split(":")[1] === "stepout" || ids.has(a.split(":")[1]);
  const out: Record<string, object> = {};
  for (const [a, st] of Object.entries(kept ?? {})) if (live(a) && !anchors.includes(a)) out[a] = st;
  anchors.forEach((a, i) => { if (live(a) && hasObjects(states[i + 1])) out[a] = states[i + 1]; });
  return out;
}
/** Most a form's typed values can hold (a drawn signature is a few KB). */
export const FILL_MAX = 160_000;

/** Values typed into the package's blank forms, by item then field name,
 *  merged over what each form had: a value typed again replaces the last
 *  ("" empties a box). Values that aren't text, a tick or a drawn
 *  signature are dropped. A form whose values would run past FILL_MAX is
 *  left as it was, and its title is added to `refused` so the caller can
 *  say so. Items no longer in the package are skipped. */
export function setFills(p: WoPackage, fills: Record<string, Record<string, string | boolean>>, by: string, at: string, refused?: string[]): WoPackage {
  const ok = (v: unknown): v is string | boolean => typeof v === "boolean" || (typeof v === "string" && (v.length <= 4000 || (v.length <= 120_000 && /^data:image\/png;base64,/.test(v))));
  let changed = false;
  const items = p.items.map((it) => {
    const typed = fills[it.id];
    if (!typed || it.kind !== "form") return it;
    const next: Record<string, string | boolean> = { ...(it.fill ?? {}) };
    for (const [name, v] of Object.entries(typed)) if (name && name.length <= 300 && ok(v)) next[name] = v;
    const json = JSON.stringify(next);
    if (json === JSON.stringify(it.fill ?? {})) return it;
    // Too much to keep: left as it was, and said (it used to go without a word).
    if (json.length > FILL_MAX) { refused?.push(it.title); return it; }
    changed = true;
    return { ...it, fill: next, fillAt: at, fillBy: by };
  });
  return changed ? { ...p, items } : p;
}

/** Forms with something typed into them in the app (for "2 forms filled in"). */
export const filledForms = (p: WoPackage) => p.items.filter((i) => i.kind === "form" && i.fill && Object.values(i.fill).some((v) => v === true || (typeof v === "string" && v.trim()))).length;

/** Marks kept on a package, as a number (for "3 pages marked up"). */
export const markedPages = (p: WoPackage) => Object.values(p.markups ?? {}).filter(hasObjects).length;

/** Moving one item to another place in the list (drag and drop). */
export function moveItem(items: PkgItem[], from: number, to: number): PkgItem[] {
  if (from === to || from < 0 || from >= items.length) return items;
  const next = items.slice();
  const [it] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, it);
  return next;
}

/** The working copies a package keeps in storage (photos, files, signed
 *  copies): deleted once the package is filed. Kit forms and library
 *  drawings are never deleted here. */
export function workingPaths(p: WoPackage): string[] {
  // (Each path once: a copy put back into place is in the history too.)
  return [...new Set([
    ...p.items.flatMap((i) => [(i.kind === "photo" || i.kind === "file") && !i.shared ? i.path : undefined, i.signed?.path, ...(i.history ?? []).map((h) => h.path)]),
    ...(p.pending ?? []).map((x) => x.path),
  ].filter((x): x is string => !!x))];
}

// ── Scans from outside: reviewed before they change anything ──

/** Scans waiting for the team. */
export const pendingCount = (p: WoPackage | undefined) => p?.pending?.length ?? 0;

/** Pages a copy from the field can take the place of: a form that comes
 *  back (the signed copy), a drawing (a marked-up copy), a file or a photo
 *  printed as a page (a newer copy). Reference sheets never come back, and
 *  a cover photo stays a photo. (Dec 10: only forms could be replaced, so
 *  a newer copy of anything else went in as extra pages.) */
export const replaceable = (i: PkgItem): boolean =>
  i.kind === "form" ? !i.ref : i.kind === "drawing" ? true : (i.kind === "file" || i.kind === "photo") && !i.cover && !i.coverOnly;

/** What a copy that came back is called, by what it replaces. */
export const copyWord = (i: Pick<PkgItem, "kind">): { one: string; the: string } =>
  i.kind === "form" ? { one: "a signed copy", the: "the signed copy" }
  : i.kind === "drawing" ? { one: "a marked-up copy", the: "the marked-up copy" }
  : { one: "a newer copy", the: "the newer copy" };

/** A waiting scan accepted: it takes the place of the page it was sent for
 *  (the copy it replaces is kept in that page's history, so Copies puts it
 *  back), or joins the package as new pages. If that page was taken out
 *  since, it joins as new pages. */
export function acceptPending(p: WoPackage, id: string, by: string, at = new Date().toISOString()): WoPackage {
  const x = (p.pending ?? []).find((r) => r.id === id);
  if (!x) return p;
  const signed: SignedCopy = { path: x.path, pages: x.pages, at: x.at, by: `${x.from.name}, ${x.from.company}`, via: "link", mime: "application/pdf", from: { name: x.from.name, company: x.from.company }, acceptedBy: by, acceptedAt: at, pendingId: x.id, ...(x.sendId ? { sendId: x.sendId } : {}) };
  const pending = (p.pending ?? []).filter((r) => r.id !== id);
  const target = x.itemId === "add" ? undefined : p.items.find((i) => i.id === x.itemId && replaceable(i));
  if (!target) {
    return { ...p, pending, items: [...p.items, { id: newItemId(), kind: "file", title: x.title, path: x.path, mime: "application/pdf", pages: x.pages, signed }] };
  }
  return { ...p, pending, items: p.items.map((i) => (i.id !== target.id ? i : { ...i, signed, history: i.signed ? [...(i.history ?? []), i.signed] : i.history })) };
}

/** A send the package already holds, by the sender's own id for it: still
 *  waiting, accepted into a page, or kept with a page's earlier copies. A
 *  retry on weak signal finds itself here and isn't kept twice. (A rejected
 *  scan is deleted, so sending that one again is a new send.) */
export function findSend(p: WoPackage, sendId: string): { id: string; at: string; pages: number; title: string } | null {
  const waiting = (p.pending ?? []).find((r) => r.sendId === sendId);
  if (waiting) return { id: waiting.id, at: waiting.at, pages: waiting.pages, title: waiting.title };
  for (const i of p.items) {
    const copy = [i.signed, ...(i.history ?? [])].find((c) => c?.sendId === sendId);
    if (copy) return { id: copy.pendingId ?? "", at: copy.at, pages: copy.pages, title: i.title };
  }
  return null;
}

/** A scan that came in as pages of its own (not in place of a page). */
const cameAsNew = (i: PkgItem, path: string) => i.kind === "file" && i.path === path;

/** An accept taken back: the scan waits for review again, and the page it
 *  replaced has the copy it had before (an earlier copy, the blank or the
 *  original). Pages it added come out. Nothing is deleted. */
export function undoAccept(p: WoPackage, x: PendingReturn): WoPackage {
  const pending = (p.pending ?? []).some((r) => r.id === x.id) ? p.pending : [...(p.pending ?? []), x];
  const items = p.items.flatMap((i): PkgItem[] => {
    if (i.signed?.path !== x.path) return [i];
    // It came in as pages of its own: out again.
    if (cameAsNew(i, x.path)) return [];
    const history = (i.history ?? []).slice();
    const before = history.pop();
    return [{ ...i, signed: before, history: history.length ? history : undefined }];
  });
  return { ...p, pending, items };
}

/** A form back to its blank: the signed copy is kept with the earlier ones,
 *  so it can be put back. */
export function backToBlank(p: WoPackage, itemId: string): WoPackage {
  return { ...p, items: p.items.map((i) => (i.id !== itemId || !i.signed ? i : { ...i, signed: undefined, history: [...(i.history ?? []), i.signed] })) };
}

/** An earlier copy of a form put back in the package, in place of the one
 *  in it now (kept with the earlier ones). Null path: the blank. */
export function putCopyBack(p: WoPackage, itemId: string, path: string | null): WoPackage {
  if (path === null) return backToBlank(p, itemId);
  return { ...p, items: p.items.map((i) => {
    if (i.id !== itemId) return i;
    const pick = (i.history ?? []).find((h) => h.path === path);
    if (!pick) return i;
    const rest = (i.history ?? []).filter((h) => h !== pick);
    return { ...i, signed: pick, history: [...rest, ...(i.signed ? [i.signed] : [])] };
  }) };
}

/** A waiting scan rejected: out of the package (its file is deleted by the caller). */
export function rejectPending(p: WoPackage, id: string): { pkg: WoPackage; path: string | null } {
  const x = (p.pending ?? []).find((r) => r.id === id);
  return { pkg: { ...p, pending: (p.pending ?? []).filter((r) => r.id !== id) }, path: x?.path ?? null };
}

/** Whether a package takes scans from outside right now, and why not. */
export function sendState(p: WoPackage, settings: ReturnsSettings | undefined, codeVersion: number | null, now = Date.now()): { open: boolean; why?: string } {
  if (p.status === "filed") return { open: false, why: "This package is filed. Nothing more can be sent to it." };
  if (p.status !== "issued") return { open: false, why: p.issuedAt ? "This package is being changed. Sending opens again once the new copy is printed." : "Sending opens once this package is printed for the field." };
  if (codeVersion !== null && codeVersion < (p.qrVersion ?? 1)) return { open: false, why: "This copy of the sheet was replaced. Scan the QR on the newest printed copy to send." };
  if (settings?.sendUntil && now > Date.parse(`${settings.sendUntil}T23:59:59Z`)) return { open: false, why: `Sending closed after ${settings.sendUntil}. Ask your project contact.` };
  return { open: true };
}

/** A path on the network drive: the folder and the file name, with the
 *  folder's own slashes ("\\server\TAR" or "/mnt/tar"). */
export function joinPath(folder: string, file: string): string {
  const f = folder.trim().replace(/[\\/]+$/, "");
  const sep = f.includes("\\") || /^[a-z]:/i.test(f) ? "\\" : "/";
  return f ? `${f}${sep}${file}` : file;
}

/** Storage keys (fresh each time; nothing is ever overwritten). */
const rand = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
export const kitPath = (orgId: string, ext: string) => `orgs/${orgId}/package-kit/${rand()}.${ext}`;
export const packageFilePath = (orgId: string, projectId: string, key: string, ext: string) => `orgs/${orgId}/packages/${projectId}/${encodeURIComponent(key)}/${rand()}.${ext}`;


// The packages-changed signal lives on its own (lib/packagesChanged), so
// the app's frame can tell it without loading this file.
export { PACKAGES_CHANGED, sayPackagesChanged } from "@/lib/packagesChanged";
