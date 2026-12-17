import { describe, it, expect } from "vitest";
import { orIlike, orStartsWith, orTag, orTyped, readEach, typedFilters } from "@/lib/orFilter";

describe("orIlike", () => {
  it("quotes the value so commas and parentheses aren't read as syntax", () => {
    expect(orIlike(["a", "b"], "EP 5-3-10 (A), x")).toBe('a.ilike."%EP 5-3-10 (A), x%",b.ilike."%EP 5-3-10 (A), x%"');
  });
  it("escapes quotes and backslashes inside the value", () => {
    expect(orIlike(["a"], 'say "hi" \\')).toBe('a.ilike."%say \\"hi\\" \\\\%"');
  });
});

describe("typed text, a tag however it's written", () => {
  it("orStartsWith: the text at the start, quoted the same way", () => {
    expect(orStartsWith(["a", "b"], "D-10, x")).toBe('a.ilike."D-10, x%",b.ilike."D-10, x%"');
  });
  it("orTag: the tag typed as a pattern the database matches without regard to case; none typed, null", () => {
    const or = orTag(["tag", "name"], "v4")!;
    // The pattern holds a comma of its own ({0,3}), so it is always quoted.
    expect(or.match(/(?:^|",)(\w+\.imatch)\."/g)?.map((m) => m.replace(/^",|\."$/g, ""))).toEqual(["tag.imatch", "name.imatch"]);
    expect(or).toContain("0*4");
    // Its own quotes and backslashes are escaped like any other value.
    expect(or.startsWith('tag.imatch."')).toBe(true);
    expect(orTag(["tag"], "datasheet")).toBeNull();
    expect(orTag(["tag"], "")).toBeNull();
  });
  it("orTyped: everything 'contains' found, and the tag any way it's written", () => {
    expect(orTyped(["name"], "datasheet")).toBe(orIlike(["name"], "datasheet"));
    expect(orTyped(["name"], "v4")).toBe(`${orIlike(["name"], "v4")},${orTag(["name"], "v4")}`);
  });
});

describe("a capped read of typed text", () => {
  it("typedFilters: the tag's own filter first, then the plain one; no tag typed, no tag filter", () => {
    expect(typedFilters(["name"], "v4")).toEqual([orTag(["name"], "v4"), orIlike(["name"], "v4")]);
    expect(typedFilters(["name"], "datasheet")).toEqual([null, orIlike(["name"], "datasheet")]);
  });
  it("readEach: one read per filter, the tag's rows first, a row once", async () => {
    const asked: string[] = [];
    const rows = await readEach<{ id: string }>(["tag", null, "plain"], async (f) => {
      asked.push(f);
      return { data: f === "tag" ? [{ id: "v4" }, { id: "v04" }] : [{ id: "rev4" }, { id: "v4" }] };
    });
    expect(asked).toEqual(["tag", "plain"]);
    expect(rows.map((r) => r.id)).toEqual(["v4", "v04", "rev4"]);
  });
  it("readEach: a read that came back with nothing is no rows, not a crash", async () => {
    expect(await readEach(["a"], async () => ({ data: null }))).toEqual([]);
  });
});
