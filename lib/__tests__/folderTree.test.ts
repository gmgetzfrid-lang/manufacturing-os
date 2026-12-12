import { describe, it, expect } from "vitest";
import { folderTree, type TreeFolder } from "@/lib/estateTree";

// A library's folders on the map. What is promised: every folder and every
// document shows once, under the folder it is filed in, and a folder whose
// parent is gone or that sits in a loop shows at the top, never lost.

const LIB = "lib1";
const TOP = "lib:lib1";
const F = (id: string, name: string, parentId: string | null = null, extra: Partial<TreeFolder> = {}): TreeFolder => ({ id, name, parentId, libraryId: LIB, ...extra });
const D = (id: string, label: string, folderId: string | null = null) => ({ id: `doc:${id}`, label, folderId });
/** A folder's id on the map. */
const fid = (id: string) => `${TOP}/f:${id}`;

function tree(docs: Array<ReturnType<typeof D>>, folders: TreeFolder[], all = false) {
  const t = folderTree(TOP, LIB, docs, folders, { all });
  const at = (id: string) => t.find((n) => n.id === id);
  return { t, at, folder: (id: string) => at(fid(id)), labels: t.filter((n) => n.kind === "folder").map((n) => n.label) };
}

describe("a library's folders as a tree", () => {
  const folders = [F("unit", "Unit 100"), F("pumps", "Pumps", "unit"), F("curves", "Curves", "pumps")];
  const docs = [D("1", "P-101 datasheet", "pumps"), D("2", "P-101 curve", "curves"), D("3", "Unit 100 overview", "unit"), D("4", "Loose sheet")];

  it("nests each folder under the one it sits in, counted however deep", () => {
    const { t, at, folder } = tree(docs, folders);
    expect(folder("unit")?.label).toBe("Unit 100 (3)");
    expect(folder("pumps")?.label).toBe("Pumps (2)");
    expect(folder("curves")?.label).toBe("Curves (1)");
    expect(folder("unit")?.parentId).toBe(TOP);
    expect(folder("pumps")?.parentId).toBe(fid("unit"));
    expect(folder("curves")?.parentId).toBe(fid("pumps"));
    expect(at("doc:1")?.parentId).toBe(fid("pumps"));
    expect(at("doc:2")?.parentId).toBe(fid("curves"));
    expect(at("doc:3")?.parentId).toBe(fid("unit"));
    expect(at("doc:4")?.parentId).toBe(TOP);                    // in no folder: under the library
    expect(folder("pumps")?.href).toBe("/documents/lib1?folderId=pumps");
    expect(t.filter((n) => n.kind === "document")).toHaveLength(4);
    expect(new Set(t.map((n) => n.id)).size).toBe(t.length);    // nothing twice
  });

  it("says where each one is filed", () => {
    const { at, folder } = tree(docs, folders);
    expect(folder("pumps")?.why).toBe("Pumps is filed in Unit 100");
    expect(at("doc:1")?.why).toBe("P-101 datasheet is filed in Pumps");
    expect(at("doc:4")?.why).toBe("Loose sheet is filed in the library");
    const named = folderTree(TOP, LIB, docs, folders, { scopeLabel: "Engineering" });
    expect(named.find((n) => n.id === "doc:4")?.why).toBe("Loose sheet is filed in Engineering");
  });

  it("shows a folder whose parent is gone at the top, with its documents", () => {
    const { at, folder } = tree([D("1", "E-101 datasheet", "ex")], [F("ex", "Exchangers", "deleted-folder")]);
    expect(folder("ex")?.label).toBe("Exchangers (1)");
    expect(folder("ex")?.parentId).toBe(TOP);
    expect(at("doc:1")?.parentId).toBe(fid("ex"));
  });

  it("never loses folders that sit in a loop", () => {
    // Pumps is filed in Exchangers and Exchangers in Pumps; Vessels is
    // filed in itself.
    const { t, at, folder } = tree(
      [D("1", "P-101 datasheet", "a"), D("2", "E-101 datasheet", "b"), D("3", "V-101 datasheet", "self")],
      [F("a", "Pumps", "b"), F("b", "Exchangers", "a"), F("self", "Vessels", "self")],
    );
    expect(folder("self")?.label).toBe("Vessels (1)");
    expect(folder("self")?.parentId).toBe(TOP);
    expect(folder("a")?.parentId).toBe(TOP);                    // the loop is cut at the top
    expect(folder("b")?.parentId).toBe(fid("a"));
    expect(t.filter((n) => n.kind === "folder")).toHaveLength(3);
    expect(at("doc:1")?.parentId).toBe(fid("a"));
    expect(at("doc:2")?.parentId).toBe(fid("b"));
    expect(at("doc:3")?.parentId).toBe(fid("self"));
    expect(new Set(t.map((n) => n.id)).size).toBe(t.length);
  });

  it("leaves out folders with nothing in them, unless every folder is asked for", () => {
    const fs = [F("pumps", "Pumps"), F("empty", "Empty"), F("shell", "Shell"), F("inner", "Inner", "shell")];
    const ds = [D("1", "P-101 datasheet", "pumps")];
    expect(tree(ds, fs).labels).toEqual(["Pumps (1)"]);
    const { folder, labels } = tree(ds, fs, true);
    expect(labels).toHaveLength(4);
    expect(folder("empty")?.label).toBe("Empty (0)");
    expect(folder("inner")?.label).toBe("Inner (0)");
    expect(folder("inner")?.parentId).toBe(fid("shell"));
  });

  it("draws only this library's folders: a document filed in another's sits under the library", () => {
    const { at, folder } = tree(
      [D("1", "P-101 datasheet", "pumps"), D("2", "E-101 datasheet", "other")],
      [F("pumps", "Pumps"), F("other", "Other site", null, { libraryId: "lib2" })],
    );
    expect(folder("pumps")?.label).toBe("Pumps (1)");
    expect(folder("other")).toBeUndefined();
    expect(at("doc:2")?.parentId).toBe(TOP);
  });

  it("keeps the library's order: hand-set places first, then names in counting order", () => {
    const { t, labels } = tree(
      [D("1", "P-10 datasheet", "f10"), D("2", "P-2 datasheet", "f10"), D("3", "E-101 datasheet", "f2"), D("4", "V-101 datasheet", "f1"), D("5", "WO-1001 package", "last")],
      [F("f10", "10 Pumps"), F("f2", "2 Exchangers"), F("f1", "1 Vessels"), F("last", "Work packages", null, { order: 0 })],
    );
    expect(labels).toEqual(["Work packages (1)", "1 Vessels (1)", "2 Exchangers (1)", "10 Pumps (2)"]);
    expect(t.filter((n) => n.parentId === fid("f10")).map((n) => n.label)).toEqual(["P-2 datasheet", "P-10 datasheet"]);
  });
});
