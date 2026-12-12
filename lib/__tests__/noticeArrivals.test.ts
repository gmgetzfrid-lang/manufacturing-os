// Notices that arrive while a page is open: the first answer of a feed is
// what was there already; a notice in a later one is said once.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { noteArrivals, NOTICES_ARRIVED, type ArrivedNotice, type AttentionLoad } from "@/hooks/useTicketNotifications";
import type { NotificationRow } from "@/lib/inAppNotifications";

// The page they are said on: only the part noteArrivals uses.
const said: ArrivedNotice[][] = [];
beforeEach(() => {
  said.length = 0;
  vi.stubGlobal("window", {
    dispatchEvent: (e: Event) => {
      if (e.type === NOTICES_ARRIVED) said.push((e as CustomEvent<{ notices: ArrivedNotice[] }>).detail.notices);
      return true;
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const notice = (id: string, agoMs = 0): NotificationRow => ({
  id, orgId: "o1", userId: "u1", kind: "material_status", title: "Received: Seal rings, E-101 bundle", body: null,
  link: "/projects/p1?tab=materials&line=m1", resourceType: "project_material", resourceId: "m1",
  actorUserId: null, actorName: "Alex", metadata: null, readAt: null, createdAt: new Date(Date.now() - agoMs).toISOString(),
});
const load = (...notifs: NotificationRow[]): AttentionLoad => ({ tickets: [], notifs, problems: [] });

// Each test reads its own feed: what a feed has shown is kept for the tab.
describe("notices that arrive while the page is open", () => {
  it("the first answer of a feed is what was there already: nothing is said", () => {
    noteArrivals("feed-first", load(notice("n1"), notice("n2")));
    expect(said).toEqual([]);
  });
  it("a notice in a later answer is said once, with where it opens", () => {
    noteArrivals("feed-later", load(notice("n1")));
    const next = load(notice("n1"), notice("n2"));
    noteArrivals("feed-later", next);
    expect(said).toHaveLength(1);
    expect(said[0].map((x) => [x.row.id, x.link, x.decision])).toEqual([["n2", "/projects/p1?tab=materials&line=m1", false]]);
    // The same answer read by another screen, and a later one with nothing new, say nothing more.
    noteArrivals("feed-later", next);
    noteArrivals("feed-later", load(notice("n1"), notice("n2")));
    expect(said).toHaveLength(1);
  });
  it("an old notice that only now shows (sent over 15 minutes ago) is not said", () => {
    noteArrivals("feed-old", load());
    noteArrivals("feed-old", load(notice("n9", 16 * 60_000)));
    expect(said).toEqual([]);
  });
  it("each feed keeps its own list", () => {
    noteArrivals("feed-a", load(notice("n1")));
    noteArrivals("feed-b", load());
    noteArrivals("feed-b", load(notice("n1")));
    expect(said.map((list) => list.map((x) => x.row.id))).toEqual([["n1"]]);
  });
});
