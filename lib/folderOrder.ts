// lib/folderOrder.ts - one order for folders everywhere: a place someone
// set by hand first, then by name the way people count (1, 2, 3 ... 10,
// 11, never 1, 10, 11, 2). The owner, Dec 8: the library listed
// "1 - Index & Use, 10 - Material Requirements, ..., 19, 2 - Documentation
// Requirements". Pure.

// Made once: localeCompare with options builds a new collator on every
// call, and sorting a library's folders makes thousands of calls.
const BY_COUNT = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const EXACT = new Intl.Collator();

/** Names in counting order: "2 - Piping" before "10 - Material", and
 *  "Pump" beside "pump". */
export const naturalCompare = (a: string, b: string): number => BY_COUNT.compare(a, b) || EXACT.compare(a, b);

export interface OrderedFolder { name: string; sortOrder?: number | null }

/** A folder's place among its neighbours: hand-set ones first, in that
 *  order; the rest by name in counting order. */
export function compareFolders(a: OrderedFolder, b: OrderedFolder): number {
  const ao = typeof a.sortOrder === "number" ? a.sortOrder : null;
  const bo = typeof b.sortOrder === "number" ? b.sortOrder : null;
  if (ao !== null && bo !== null && ao !== bo) return ao - bo;
  if (ao !== null && bo === null) return -1;
  if (ao === null && bo !== null) return 1;
  return naturalCompare(a.name ?? "", b.name ?? "");
}

/** What a library's folder table can be sorted by (besides as filed). */
export type FolderSortKey = "name" | "files" | "subfolders" | "changed" | "created";
export interface FolderSort { key: FolderSortKey; dir: "asc" | "desc" }

/** A column's first click: names A to Z, counts and dates most or newest
 *  first. */
export const firstFolderDir = (k: FolderSortKey): "asc" | "desc" => (k === "name" ? "asc" : "desc");

/** Clicking a column: its first direction, then the other way, then back
 *  to as filed (null). Another column starts over at its first. */
export function nextFolderSort(cur: FolderSort | null, key: FolderSortKey): FolderSort | null {
  if (!cur || cur.key !== key) return { key, dir: firstFolderDir(key) };
  if (cur.dir === firstFolderDir(key)) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  return null;
}

/** One order the folder table can be in, with the words that name it. */
export interface FolderSortChoice { v: string; label: string; sort: FolderSort | null }

/** Every order the table can be in: as filed, and each column both ways.
 *  The narrow table's Sort picker lists these, so whatever a column header
 *  can set, the picker can name (a test holds the two together). */
export const FOLDER_SORT_CHOICES: FolderSortChoice[] = [
  { v: "", label: "As filed", sort: null },
  { v: "name-asc", label: "Name, A to Z", sort: { key: "name", dir: "asc" } },
  { v: "name-desc", label: "Name, Z to A", sort: { key: "name", dir: "desc" } },
  { v: "files-desc", label: "Most files", sort: { key: "files", dir: "desc" } },
  { v: "files-asc", label: "Fewest files", sort: { key: "files", dir: "asc" } },
  { v: "subfolders-desc", label: "Most subfolders", sort: { key: "subfolders", dir: "desc" } },
  { v: "subfolders-asc", label: "Fewest subfolders", sort: { key: "subfolders", dir: "asc" } },
  { v: "changed-desc", label: "Changed lately", sort: { key: "changed", dir: "desc" } },
  { v: "changed-asc", label: "Changed longest ago", sort: { key: "changed", dir: "asc" } },
  { v: "created-desc", label: "Newest folders", sort: { key: "created", dir: "desc" } },
  { v: "created-asc", label: "Oldest folders", sort: { key: "created", dir: "asc" } },
];

/** Folders in the table's order: as filed (null), or by a column. A folder
 *  with nothing for that column (no files, so no last change) goes last
 *  either way; ties keep the filed order. */
export function sortFolders<T extends OrderedFolder>(
  folders: T[],
  sort: FolderSort | null,
  valueOf: (f: T, key: Exclude<FolderSortKey, "name">) => number | null | undefined,
): T[] {
  const out = [...folders];
  if (!sort) return out.sort(compareFolders);
  const flip = sort.dir === "asc" ? 1 : -1;
  return out.sort((a, b) => {
    if (sort.key === "name") return flip * naturalCompare(a.name ?? "", b.name ?? "") || compareFolders(a, b);
    const va = valueOf(a, sort.key), vb = valueOf(b, sort.key);
    const na = va == null || !Number.isFinite(va), nb = vb == null || !Number.isFinite(vb);
    if (na !== nb) return na ? 1 : -1;
    if (!na && va !== vb) return flip * ((va as number) - (vb as number));
    return compareFolders(a, b);
  });
}
