// Home's site map: every count is a list of real ids, every light sits
// where the thing is drawn (or on what it's folded into), and Find reaches
// documents that are folded away.

import { describe, it, expect } from "vitest";
import { siteFacts, lensItems, lensSummary, teamLens, nodeForLink, filedAt, standardsFor, reachLines, recordLines, metaLines, findOnMap, agoShort, rollUp, rollWords, worstSev, openWord, tiesOf, STRUCTURAL, type LensColors } from "@/lib/siteShowcase";
import { estateGlobe } from "@/lib/estate3d";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, type, label, href: "#", degree: 0, ...extra });

// Dec 5, 2026 at 3:00 PM local time.
const NOW = new Date(2026, 11, 5, 15, 0, 0).getTime();
const at = (daysAgo: number, hour = 10) => { const d = new Date(2026, 11, 5 - daysAgo, hour, 0, 0); return d.toISOString(); };

const nodes: GraphNode[] = [
  N("cbunit:20", "unit", "Crude"),
  N("cbunit:30", "unit", "Vacuum"),
  N("asset:v", "asset", "V-14", { href: "/assets/V-14", category: "Vessels" }),
  N("asset:e", "asset", "E-101", { href: "/assets/E-101", category: "Exchangers" }),
  N("doc:s", "document", "SHT05", { href: "/documents/pid?doc=s", meta: { status: "Issued", rev: "3", updatedAt: at(0) } }),
  N("doc:t", "document", "SHT06", { href: "/documents/pid?doc=t", meta: { status: "Draft", updatedAt: at(1), checkedOutBy: "Rosa K." } }),
  N("doc:lost", "document", "Loose memo", { href: "/documents/memo?doc=lost", meta: { status: "Draft", updatedAt: at(9) } }),
  N("lib:a", "library", "P&IDs"),
  N("proj:p1", "project", "2027 Turnaround", { href: "/projects/p1" }),
];
const edges: GraphEdge[] = [
  { a: "asset:v", b: "cbunit:20", type: "unit" },
  { a: "asset:e", b: "cbunit:30", type: "unit" },
  { a: "doc:s", b: "asset:v", type: "tag" },
  { a: "doc:t", b: "asset:v", type: "mention" },
  { a: "doc:lost", b: "lib:a", type: "library" },
];
const colors: LensColors = { late: "#d00", turn: "#d90", changed: "#26e", gap: "#d91", out: "#27e", draft: "#8ad" };

describe("site facts", () => {
  const f = siteFacts(nodes, edges, NOW);

  it("counts what is on the site", () => {
    expect(f.areas).toBe(2);
    expect(f.equipment).toBe(2);
    expect(f.documents).toBe(3);
  });

  it("measures how much is tied to equipment, and names the gaps", () => {
    expect(f.tiedPct).toBe(67);
    expect(f.untied).toEqual(["doc:lost"]);
    expect(f.bare).toEqual(["asset:e"]);
    expect(siteFacts([N("asset:x", "asset", "X")], [], NOW).tiedPct).toBeNull();
  });

  // Owner, Dec 8: the site's engineering practices showed as gaps in
  // Storage. What a document covers decides whether it can be a gap.
  it("site-wide and comparison documents are never gaps; a unit's document is tied once it is on its unit", () => {
    const ns: GraphNode[] = [
      N("cbunit:72", "unit", "Storage"),
      N("asset:t", "asset", "T-1"),
      N("doc:ep", "document", "EP 5 Piping", { meta: { reach: "site" } }),
      N("doc:theirs", "document", "Other site's EP", { meta: { reach: "compare" } }),
      N("doc:pid", "document", "P&ID sheet 1", { meta: { reach: "unit" } }),
      N("doc:pid2", "document", "P&ID sheet 2", { meta: { reach: "unit" } }),
      N("doc:ds", "document", "T-1 datasheet", { meta: { reach: "equipment" } }),
      N("doc:ds2", "document", "Loose datasheet", { meta: { reach: "equipment" } }),
    ];
    const es: GraphEdge[] = [
      { a: "doc:pid", b: "cbunit:72", type: "unit" },
      { a: "doc:ds", b: "asset:t", type: "tag" },
      { a: "doc:ds2", b: "cbunit:72", type: "unit" },
    ];
    const g = siteFacts(ns, es, NOW);
    expect(g.untied.sort()).toEqual(["doc:ds2", "doc:pid2"]);
    expect(g.untiedWhy.get("doc:pid2")).toBe("Not tied to a unit or any equipment");
    expect(g.untiedWhy.get("doc:ds2")).toBe("Not tied to any equipment");
    // Two of the four unit and equipment documents are tied: 50%.
    expect(g.tiedPct).toBe(50);
    // Only site-wide documents: nothing can be a gap, so no share at all.
    expect(siteFacts([ns[2], ns[3]], [], NOW).tiedPct).toBeNull();
    const items = lensItems("gaps", { nodes: new Map(ns.map((x) => [x.id, x])), facts: g, place: new Map(ns.map((x) => [x.id, x.id])), needs: [], colors }).items;
    expect(items.find((i) => i.id === "doc:pid2")?.detail).toBe("Not tied to a unit or any equipment");
  });

  it("lists this week's changes newest first, with one count per day", () => {
    expect(f.week).toEqual(["doc:s", "doc:t"]);
    expect(f.spark).toHaveLength(7);
    expect(f.spark[6]).toBe(1);   // today
    expect(f.spark[5]).toBe(1);   // yesterday
    expect(f.spark.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("knows what is in work", () => {
    expect(f.out).toEqual(["doc:t"]);
    expect(f.drafts).toEqual(["doc:t", "doc:lost"]);
  });
});

describe("what each view lights", () => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const facts = siteFacts(nodes, edges, NOW);
  const shut = estateGlobe(nodes, edges);

  it("folded documents light the equipment they sit on", () => {
    const v = lensItems("week", { nodes: byId, facts, place: shut.place, needs: [], colors, now: NOW });
    expect(v.items.map((i) => i.id)).toEqual(["doc:s", "doc:t"]);
    expect(v.items.every((i) => i.at === "asset:v")).toBe(true);
    expect([...v.lights.keys()]).toEqual(["asset:v"]);
    expect(v.items[0].detail).toBe("Changed today");
    expect(v.items[1].detail).toBe("Changed yesterday");
  });

  it("opened, a document lights itself", () => {
    const open = estateGlobe(nodes, edges, { open: new Set(["asset:v"]) });
    expect(open.place.get("doc:s")).toBe("doc:s");
    const v = lensItems("week", { nodes: byId, facts, place: open.place, needs: [], colors, now: NOW });
    expect(v.lights.get("doc:s")).toBe(colors.changed);
  });

  it("needs: only what's late or your turn (the Today card's number); late is red, your turn amber", () => {
    const needs = [
      { key: "a", name: "SHT05", todo: "Approve Rev 3", link: "/documents/pid?doc=s&ask=approve", overdue: true, yourTurn: true },
      { key: "b", name: "V-14", todo: "Inspection due", link: "/assets/V-14", overdue: false, yourTurn: true },
      { key: "c", name: "Shift note", todo: "Read it", link: "/shift/123", overdue: false, yourTurn: false },
      { key: "d", name: "Old ask", todo: "Answer it", link: "/inbox", overdue: true, yourTurn: false },
      { key: "e", name: "News on SHT06", todo: "Revised", link: "/documents/pid?doc=t", overdue: false, yourTurn: false },
    ];
    const v = lensItems("needs", { nodes: byId, facts, place: shut.place, needs, colors });
    expect(v.items.map((i) => [i.id, i.color, i.sev, i.needKey])).toEqual([["doc:s", colors.late, "late", "a"], ["asset:v", colors.turn, "turn", "b"]]);
    // News (c, e) isn't on it at all; a late one with nothing on the map is
    // counted elsewhere. The total is what the Today card says: 3.
    expect(v.offMap).toBe(1);
    expect(v.total).toBe(3);
    // Both sit on V-14; the most urgent wins, and V-14 ripples once.
    expect(v.lights.get("asset:v")).toBe(colors.late);
    expect(v.lightSev.get("asset:v")).toBe("late");
    expect(v.ripple).toEqual(["asset:v"]);
  });

  // Owner, Dec 9: Site-wide said "14 need you" and listed one procedure
  // 14 times (a weekly review notice each), and nothing said it was filed
  // in Procedures, not Site Standards.
  it("needs: one row per document however many notices, at its worst, counted once; each says where it's filed", () => {
    const ns = [...nodes,
      N("lib:pro", "library", "Procedures"),
      N("doc:erp", "document", "1-Emergency Planning and ERP", { href: "/documents/pro?doc=erp", meta: { folderId: "f-ep" } }),
    ];
    const ids = new Map(ns.map((x) => [x.id, x]));
    const place = new Map(ns.map((x) => [x.id, x.id]));
    const weekly = Array.from({ length: 14 }, (_, i) => ({ key: `n${i}`, name: "1-Emergency Planning and ERP", todo: "Periodic review", link: `/documents/pro?doc=erp&ask=review&n=n${i}`, overdue: true, yourTurn: true }));
    const needs = [
      ...weekly,
      { key: "ob", name: "1-Emergency Planning and ERP", todo: "Owner behind", link: "/documents/pro?doc=erp", overdue: true, yourTurn: false },
      { key: "off1", name: "Gone", todo: "Answer it", link: "/inbox?ask=reply&n=a", overdue: true, yourTurn: false },
      { key: "off2", name: "Gone", todo: "Answer it", link: "/inbox?ask=reply&n=b", overdue: true, yourTurn: false },
    ];
    const v = lensItems("needs", { nodes: ids, facts: siteFacts(ns, edges, NOW), place, needs, colors, folders: new Map([["f-ep", { name: "Emergency Planning and Response", parentId: "f-psm" }], ["f-psm", { name: "PSM", parentId: null }]]) });
    expect(v.items).toHaveLength(1);
    expect(v.items[0]).toMatchObject({ id: "doc:erp", sev: "late", detail: "Periodic review \u00b7 Owner behind", where: "Procedures \u203a PSM \u203a Emergency Planning and Response", needKey: "n0" });
    // The same ask off the map, sent twice, is one thing too.
    expect(v.offMap).toBe(1);
    expect(v.total).toBe(2);
  });

  it("filedAt: library and folder in words, library alone at its top, nothing for other kinds", () => {
    const ids = new Map([...nodes, N("lib:pro", "library", "Procedures")].map((x) => [x.id, x]));
    const d = N("doc:x", "document", "X", { href: "/documents/pro?doc=x", meta: { folderId: "f1" } });
    expect(filedAt(d, ids, new Map([["f1", { name: "Fire", parentId: null }]]))).toBe("Procedures \u203a Fire");
    const deep = new Map([["f1", { name: "Valves", parentId: "f2" }], ["f2", { name: "Piping", parentId: "f3" }], ["f3", { name: "Mechanical", parentId: "f4" }], ["f4", { name: "Practices", parentId: null }]]);
    expect(filedAt(d, ids, deep)).toBe("Procedures \u203a Practices \u203a \u2026 \u203a Piping \u203a Valves");
    expect(filedAt({ ...d, meta: {} }, ids)).toBe("Procedures");
    expect(filedAt({ ...d, href: "/documents/nope?doc=x", meta: {} }, ids)).toBeNull();
    expect(filedAt(N("asset:v", "asset", "V-14", { href: "/assets/V-14" }), ids)).toBeNull();
  });

  it("the worst thing at a point wins its light, whatever the list order", () => {
    const open = estateGlobe(nodes, edges, { open: new Set(["asset:v"]) });
    const needs = [
      { key: "b", name: "V-14", todo: "Inspection due", link: "/assets/V-14", overdue: false, yourTurn: true },
      { key: "a", name: "SHT05", todo: "Approve", link: "/documents/pid?doc=s", overdue: true, yourTurn: true },
      { key: "x", name: "V-14 again", todo: "Sign", link: "/assets/V-14", overdue: true, yourTurn: true },
    ];
    const v = lensItems("needs", { nodes: byId, facts, place: open.place, needs, colors });
    expect(v.ripple).toEqual(["asset:v", "doc:s"]);
    expect(v.lightSev.get("asset:v")).toBe("late");
    expect(v.lights.get("asset:v")).toBe(colors.late);
  });

  it("each view's total is the same in every view: on the map plus elsewhere", () => {
    const shutWeek = lensItems("week", { nodes: byId, facts, place: shut.place, needs: [], colors, now: NOW });
    const noAreas = estateGlobe(nodes, edges, { tree: [] });
    const emptyWeek = lensItems("week", { nodes: byId, facts, place: noAreas.place, needs: [], colors, now: NOW });
    expect(shutWeek.total).toBe(2);
    expect(emptyWeek.items).toEqual([]);
    expect(emptyWeek.total).toBe(2);
  });

  it("gaps and work list real ids", () => {
    const g = lensItems("gaps", { nodes: byId, facts, place: shut.place, needs: [], colors });
    expect(g.items.map((i) => i.id).sort()).toEqual(["asset:e", "doc:lost"]);
    expect(g.items.every((i) => i.sev === "gap")).toBe(true);
    // Each says which kind of gap it is, so the card can say what's missing.
    expect(Object.fromEntries(g.items.map((i) => [i.id, i.gap]))).toEqual({ "asset:e": "bare", "doc:lost": "untied" });
    const w = lensItems("work", { nodes: byId, facts, place: shut.place, needs: [], colors });
    expect(w.items.map((i) => [i.id, i.detail, i.sev])).toEqual([["doc:t", "Checked out to Rosa K.", "out"], ["doc:lost", "Draft", "draft"]]);
  });

  it("says the site-wide number, then how many this view draws", () => {
    expect(lensSummary("needs", 10, 7)).toBe("10 need you. 7 are on the map in this view, 3 elsewhere.");
    expect(lensSummary("needs", 1, 1)).toBe("1 needs you. It's on the map.");
    expect(lensSummary("needs", 4, 4)).toBe("4 need you. All 4 are on the map.");
    expect(lensSummary("needs", 3, 0)).toBe("3 need you. None are in this view.");
    expect(lensSummary("gaps", 0, 0)).toBe("No gaps: every unit and equipment document is tied, and all equipment has documents.");
    expect(lensSummary("needs", 0, 0)).toBe("Nothing needs you right now.");
    expect(lensSummary("week", 12, 11)).toBe("12 documents changed in the last 7 days. 11 are on the map in this view, 1 elsewhere.");
    expect(lensSummary("work", 1, 0)).toBe("1 checked out or in draft. None is in this view.");
    expect(lensSummary("team", 6, 4)).toBe("6 updates from your team. 4 are on the map in this view, 2 elsewhere.");
    expect(lensSummary("team", 0, 0)).toBe("Nothing new from your team.");
  });
});

describe("what's lit, rolled up the tree", () => {
  const info = new Map<string, { parentId: string | null }>([
    ["__estate__", { parentId: null }],
    ["area", { parentId: "__estate__" }],
    ["type", { parentId: "area" }],
    ["eq1", { parentId: "type" }],
    ["eq2", { parentId: "type" }],
    ["proj", { parentId: "__estate__" }],
  ]);

  it("counts each item on its point and every point above it, not on the site", () => {
    const r = rollUp([{ at: "eq1", sev: "late" }, { at: "eq2", sev: "turn" }, { at: "eq2", sev: "turn" }, { at: "proj", sev: "turn" }], info);
    expect(r.has("__estate__")).toBe(false);
    expect(r.get("area")).toMatchObject({ late: 1, turn: 2, total: 3 });
    expect(r.get("type")).toMatchObject({ late: 1, turn: 2, total: 3 });
    expect(r.get("eq2")).toMatchObject({ turn: 2, total: 2 });
    expect(r.get("proj")).toMatchObject({ turn: 1, total: 1 });
    expect(worstSev(r.get("area")!)).toBe("late");
    expect(worstSev(r.get("proj")!)).toBe("turn");
  });

  it("says it in words", () => {
    const z = { late: 0, turn: 0, gap: 0, changed: 0, out: 0, draft: 0 };
    expect(rollWords({ ...z, late: 1, turn: 2 })).toBe("Needs you here: 1 late · 2 your turn");
    expect(rollWords({ ...z, turn: 1 })).toBe("Needs you here: 1 your turn");
    expect(rollWords({ ...z, gap: 9 })).toBe("9 gaps");
    expect(rollWords({ ...z, changed: 12 })).toBe("12 changed this week");
    expect(rollWords({ ...z, out: 2, draft: 3 })).toBe("5 in work");
    expect(worstSev({ ...z, changed: 1, gap: 1 })).toBe("gap");
  });

  it("badges groups, not records", () => {
    for (const r of ["area", "type", "project", "library", "status", "unplaced"] as const) expect(STRUCTURAL.has(r)).toBe(true);
    for (const r of ["asset", "document", "site", "docgroup"] as const) expect(STRUCTURAL.has(r)).toBe(false);
  });
});

describe("buttons say where they go; a record's other ties", () => {
  it("names the place an Open button goes", () => {
    expect(openWord("/admin/assets?unit=20&cat=Pumps")).toBe("Open in Operating areas");
    expect(openWord("/documents/pid?doc=s")).toBe("Open in the library");
    expect(openWord("/projects/p1")).toBe("Open the project");
    expect(openWord("/assets/V-14")).toBe("Open the equipment page");
    expect(openWord("/plot-plans/pp1")).toBe("Open the plot plan");
    expect(openWord("/admin/scope")).toBe("Open");
  });

  it("lists the other things a record is tied to, once each, not what it hangs under", () => {
    const es: GraphEdge[] = [
      { a: "doc:s", b: "asset:v", type: "tag" },
      { a: "doc:s", b: "asset:e", type: "mention" },
      { a: "proj:p1", b: "doc:s", type: "project" },
      { a: "doc:s", b: "asset:e", type: "tag" },
      { a: "doc:s", b: "lib:a", type: "library" },
    ];
    expect(tiesOf("doc:s", es, new Set(["asset:v"]))).toEqual(["asset:e", "proj:p1"]);
    expect(tiesOf("doc:s", es)).toEqual(["asset:v", "asset:e", "proj:p1"]);
  });
});

describe("links, hover lines, find", () => {
  it("finds the graph node a Home link points at", () => {
    expect(nodeForLink("/documents/pid?doc=s&ask=approve", nodes)).toBe("doc:s");
    expect(nodeForLink("/projects/p1", nodes)).toBe("proj:p1");
    expect(nodeForLink("/assets/V-14?code=x", nodes)).toBe("asset:v");
    expect(nodeForLink("/inbox", nodes)).toBeNull();
    expect(nodeForLink("/documents/pid?doc=gone", nodes)).toBeNull();
  });

  it("says a record's facts in short lines", () => {
    expect(metaLines(nodes[4], NOW)).toEqual(["Issued · Rev 3", "Changed today"]);
    expect(metaLines(nodes[5], NOW)).toEqual(["Draft", "Changed yesterday", "Checked out to Rosa K."]);
    expect(metaLines(nodes[0], NOW)).toEqual([]);
    expect(agoShort(new Date(2026, 11, 2, 9).getTime(), NOW)).toBe("3 days ago");
  });

  it("finds tags and drawings, starts-with first, ignoring dashes and case", () => {
    expect(findOnMap("sht", nodes).map((n) => n.id)).toEqual(["doc:s", "doc:t"]);
    expect(findOnMap("sht", nodes).map((n) => n.score)).toEqual([3, 3]);
    expect(findOnMap("v14", nodes).map((n) => n.id)).toEqual(["asset:v"]);
    expect(findOnMap("memo", nodes).map((n) => [n.id, n.score])).toEqual([["doc:lost", 2]]);
    expect(findOnMap("p", nodes).length).toBe(0);
  });

  it("returns every match, with why it matched", () => {
    const many = Array.from({ length: 30 }, (_, i) => N(`asset:x${i}`, "asset", `X-${i + 1}`, { category: "Exchangers" }));
    expect(findOnMap("x", many).length).toBe(0);
    expect(findOnMap("x-", many).length).toBe(0);
    expect(findOnMap("x1", many).length).toBe(11);
    const hits = findOnMap("exch", [...nodes, ...many], edges);
    expect(hits.find((h) => h.id === "asset:e")).toMatchObject({ score: 1, why: "Equipment · type Exchangers" });
    expect(hits.length).toBe(31);
  });

  it("finds equipment by area, documents by status, by who has them, and by library", () => {
    const hits = (q: string) => findOnMap(q, nodes, edges).map((h) => [h.id, h.score, h.why]);
    // The area itself first, then what's in it.
    expect(hits("crude")).toEqual([["cbunit:20", 3, "Operating area"], ["asset:v", 1, "Equipment · in Crude"]]);
    expect(hits("draft")).toEqual([["doc:lost", 1, "Document · Draft"], ["doc:t", 1, "Document · Draft"]]);
    expect(hits("rosa")).toEqual([["doc:t", 1, "Document · checked out to Rosa K."]]);
    // A library by its name, and its documents.
    expect(hits("pids")).toEqual([["lib:a", 3, "Library"], ["doc:lost", 1, "Document · in P&IDs"]]);
    expect(findOnMap("v14", nodes)[0].why).toBe("Equipment · Vessels");
  });
});

describe("where everything sits on the globe", () => {
  it("every document has a place: itself once opened, else what holds it", () => {
    const shut = estateGlobe(nodes, edges);
    for (const n of nodes) if (n.type === "document" || n.type === "asset") expect(shut.place.has(n.id)).toBe(true);
    expect(shut.place.get("asset:v")).toBe("asset:v");
    expect(shut.place.get("doc:s")).toBe("asset:v");
    expect(shut.nodes.some((n) => n.id === shut.place.get("doc:lost"))).toBe(true);
  });
});

describe("teamLens", () => {
  it("lights each place the team worked once, newest first, and counts work off the map", () => {
    const place = new Map([["doc:a", "doc:a"], ["proj:p", "proj:p"], ["doc:b", "asset:x"]]);
    const v = teamLens([
      { id: "1", node: "proj:p" },
      { id: "2", node: "doc:b" },
      { id: "3", node: "proj:p" },
      { id: "4", node: null },
      { id: "5", node: "doc:gone" },
    ], { place, color: "#2262e6" });
    expect(v.ripple).toEqual(["proj:p", "asset:x"]);
    expect(v.lights.get("asset:x")).toBe("#2262e6");
    expect(v.lightSev.get("proj:p")).toBe("changed");
    expect(v.at.get("2")).toBe("asset:x");
    expect(v.at.has("4")).toBe(false);
    expect(v.offMap).toBe(2);
    expect(v.total).toBe(5);
  });
});

describe("standards and what a document covers", () => {
  const ns: GraphNode[] = [
    N("lib:std", "library", "Site Standards", { href: "/documents/std" }),
    N("lib:ref", "library", "Other Facility References", { href: "/documents/ref" }),
    N("asset:e1", "asset", "E-101", { category: "Exchangers" }),
    N("asset:p1", "asset", "P-26", { category: "Pumps" }),
    N("doc:ep8", "document", "EP 8.1 Shell and tube", { href: "/documents/std?doc=ep8", meta: { reach: "site", reachWhy: "guessed from the library's name (Site Standards)", governs: ["Exchangers"] } }),
    N("doc:theirs", "document", "Their EP 8.1", { meta: { reach: "compare", reachWhy: "set on the Other Facility References library" } }),
  ];
  const byId = new Map(ns.map((n) => [n.id, n]));
  const facts = {
    rules: [
      { subject: "lib:std", category: "Exchangers" },
      { subject: "folder:f8", category: "Exchangers" },
      { subject: "doc:ep8", category: "Exchangers" },
      { subject: "folder:gone", category: "Exchangers" },
    ],
    compares: [{ theirs: "doc:theirs", ours: "doc:ep8" }],
    folders: [{ id: "f8", name: "8 - Heat Transfer", libraryId: "std" }],
  };

  it("equipment lists the standards for its type, most specific first, each with where it opens", () => {
    expect(standardsFor(byId.get("asset:e1")!, byId, facts)).toEqual([
      { subject: "doc:ep8", label: "EP 8.1 Shell and tube", href: "/documents/std?doc=ep8", kind: "document" },
      { subject: "folder:f8", label: "8 - Heat Transfer (Site Standards)", href: "/documents/std?folderId=f8", kind: "folder" },
      { subject: "lib:std", label: "Site Standards", href: "/documents/std", kind: "library" },
    ]);
    expect(standardsFor(byId.get("asset:p1")!, byId, facts)).toEqual([]);
  });

  it("the equipment's record line counts them in good English", () => {
    const one = { ...facts, rules: [{ subject: "folder:f8", category: "Exchangers" }] };
    const line = (r: typeof facts) => recordLines(ns, [], siteFacts(ns, []), Date.now(), r).get("asset:e1")!.join(" · ");
    expect(line(one)).toContain("1 standard applies");
    expect(line(facts)).toContain("3 standards apply");
  });

  it("a document says what it covers, what it governs and what it is compared with, on both sides", () => {
    expect(reachLines(byId.get("doc:ep8")!, byId, facts)).toEqual([
      "Covers the whole site, guessed from the library's name (Site Standards)",
      "Applies to Exchangers",
      "Compared with Their EP 8.1 (another facility's)",
    ]);
    expect(reachLines(byId.get("doc:theirs")!, byId, facts)).toEqual([
      "For comparison only (another facility's), set on the Other Facility References library",
      "Compared with EP 8.1 Shell and tube",
    ]);
  });
});
