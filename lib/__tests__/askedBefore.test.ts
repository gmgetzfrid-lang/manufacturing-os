// "A similar question was asked before": the one test behind both learning
// loops (answers marked right lead the next similar question; corrections
// are said back on similar questions). If it is too strict the loops never
// fire; too loose and an unrelated correction steers an answer.

import { describe, it, expect } from "vitest";
import { keyTerms, orQuery, sharedShare, similarRows } from "@/lib/ask/askedBefore";

describe("keyTerms", () => {
  it("keeps the words that carry the question, numbers and codes included", () => {
    expect(keyTerms("What is the max pressure for a Class 600 flange on P-101?"))
      .toEqual(["max", "pressure", "class", "600", "flange", "101"]);
  });

  it("drops stop words and short plain words, keeps short codes with digits", () => {
    expect(keyTerms("Can I use an A1 gasket on it?")).toEqual(["a1", "gasket"]);
    expect(keyTerms("is it ok")).toEqual([]);
  });

  it("lists each word once and stops at the cap", () => {
    expect(keyTerms("flange flange FLANGE rating")).toEqual(["flange", "rating"]);
    expect(keyTerms("alpha bravo charlie delta echo foxtrot", 3)).toEqual(["alpha", "bravo", "charlie"]);
  });
});

describe("orQuery", () => {
  it("joins the words as OR for the full-text search", () => {
    expect(orQuery(["gasket", "class", "600"])).toBe("gasket or class or 600");
    expect(orQuery([])).toBe("");
  });
});

describe("sharedShare", () => {
  it("counts shared words over the shorter list", () => {
    expect(sharedShare(["a", "b", "c"], ["b", "c", "d", "e"])).toEqual({ shared: 2, share: 2 / 3, cover: 2 / 4 });
    expect(sharedShare([], ["a"])).toEqual({ shared: 0, share: 0, cover: 0 });
  });
});

describe("similarRows", () => {
  const asked = "What is the max pressure for a Class 600 flange?";

  it("keeps rows that share two words, half the shorter and a quarter of the longer, most similar first", () => {
    const rows = [
      { id: 1, question: "Class 600 gasket type?" },                          // class, 600: 2 of 4
      { id: 2, question: "How do I torque the bolts on E-101?" },              // nothing shared
      { id: 3, question: "What pressure is allowed for a class 600 flange?" }, // 4 of 5
      { id: 4, question: "Flange paint color" },                              // one word only
    ];
    expect(similarRows(asked, rows).map((r) => r.id)).toEqual([3, 1]);
  });

  it("a long question that shares two words out of many is not similar", () => {
    // pressure, flange: 2 of the asker's 5 words, but only 2 of the row's 12.
    const rows = [{ id: 1, question: "Pressure test procedure steps for flange joints after hot work, hydro or pneumatic, with hold points and witness sign off" }];
    expect(similarRows(asked, rows)).toEqual([]);
  });

  it("keeps at most the number asked for", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i, question: `Class 600 flange pressure ${i}` }));
    expect(similarRows(asked, rows, 2)).toHaveLength(2);
  });

  it("a question with no key words matches nothing", () => {
    expect(similarRows("is it ok?", [{ question: "is it ok?" }])).toEqual([]);
  });
});
