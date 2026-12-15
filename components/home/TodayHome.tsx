"use client";

// Today (Home): one focal thing and the one next action, the rest a swipe
// or a tap away.
//
// Top to bottom on a phone: what needs you as a ring with the one to do
// first (the screen's one accent button, always first: he wants it on
// top); the ones after it as a swiped row of cards; your site as a 3D map
// that lights what needs you, what changed this week, the gaps and what's
// in work, and what the team did, each face where the work happened
// (SiteShowcase); Ask; a new workspace's setup steps (admins, only while
// unfinished); your projects; the documents to jump back into. On a wide
// screen the ring and the cards sit beside Ask, and the map takes the full
// width below them (nothing beside it squeezes it). The room beside Ask is
// used there: with no row of cards the setup steps come up under the ring,
// or your projects, or the documents to jump back into, and Ask runs down
// to where that column ends (components/home/besideAsk has the rule). With
// a row of cards the setup steps take a row of their own above the map. A
// section with nothing in it isn't drawn. The customizable widgets are one
// tap away (Widgets).

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { heroQuiet } from "@/components/ui/PageHero";
import { Skeleton } from "@/components/ui/Skeleton";
import { keepRoomPart, roomLastTime } from "@/lib/roomLastTime";
import { useTodayNeeds } from "./useTodayNeeds";
import NeedsHero from "./NeedsHero";
import NeedsDeck from "./NeedsDeck";
import AskCard from "./AskCard";
import SetupCard, { useSetupSteps } from "./SetupCard";
import HomeProjects, { useMyProjects } from "./HomeProjects";
import { useTeamActivity } from "./TeamActivity";
import JumpBackIn from "./JumpBackIn";
import SiteLoading from "./SiteLoading";
import { NotLoaded, orNotLoaded } from "@/components/ui/NotLoaded";
import { jumpKey, loadJumpBackIn, type JumpDoc } from "./homeData";
import { useKept } from "./useKept";
import { besideAsk } from "./besideAsk";

// The map panel is the biggest piece of Home (the map's menus, Find, the
// flow code): its code comes after Home's first script, so what needs you
// doesn't wait on it. Its outline (SiteLoading) holds the room meanwhile.
// Its code didn't come (no signal): said in its place, the rest of Home stays up.
// Marked, so the note's height is never kept as the map's room (the keeper below).
function SiteNotLoaded() {
  return <div data-not-loaded><NotLoaded /></div>;
}
const SiteShowcase = React.lazy(orNotLoaded(() => import("./SiteShowcase"), SiteNotLoaded));

// On a wide screen only: grow to fill the column (a phone's column has no
// set height, so there it does nothing). `grow`, not `flex-1`: an outline
// held at last time's height keeps that height as its base.
const wideGrow = "@min-[60rem]/today:grow";

// The date is local time: read in the browser, never baked in on the
// server (the same hydration-safe read as the widgets page).
const subscribeNever = () => () => {};
const dateNow = () => new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

export default function TodayHome() {
  const { uid, activeOrgId, activeRole } = useRole();
  const date = useSyncExternalStore(subscribeNever, dateNow, () => "");
  // Viewers and contractors have no Ask and no team log (the menu's Work
  // group only).
  const limited = activeRole === "Viewer" || activeRole === "Contractor";

  const needs = useTodayNeeds();
  const setup = useSetupSteps();
  const projects = useMyProjects(activeOrgId, uid);
  const team = useTeamActivity(!limited);
  const jump = useKept<JumpDoc[]>(activeOrgId && uid ? jumpKey(activeOrgId, uid) : null, () => loadJumpBackIn(activeOrgId as string, uid as string));


  const proj = projects.data && projects.data.list.length ? projects.data : null;
  const teamRows = team.data && team.data.length ? team.data : null;
  // Your starred documents are ringed on the site map as watched.
  const starredIds = React.useMemo(() => (jump.data ?? []).filter((d) => d.starred).map((d) => `doc:${d.id}`), [jump.data]);
  const docs = jump.data ?? [];
  const hasDeck = needs.next.length > 0;
  // What needs you loads a moment after the page. The room it took last
  // time (on this device, at this width) is held while it loads, so the map
  // and everything under it don't jump down when it lands.
  const roomKey = uid && activeOrgId ? `today:${activeOrgId}:${uid}` : null;
  const room = useMemo(() => roomLastTime(roomKey), [roomKey]);
  const pageBox = useRef<HTMLDivElement>(null);
  const topBox = useRef<HTMLDivElement>(null);
  const heroBox = useRef<HTMLDivElement>(null);
  const deckBox = useRef<HTMLDivElement>(null);
  const setupBox = useRef<HTMLDivElement>(null);
  const siteBox = useRef<HTMLDivElement>(null);
  const waiting = needs.loading && needs.total === 0 && !needs.loadError;
  const hold = waiting ? room : null;
  const settled = !needs.loading && !needs.loadError;
  const firstKey = needs.first?.key ?? "";
  const nextCount = needs.next.length;
  // The setup card reads its counts on its own clock: its room is held the
  // same way (it is tall, and above the map on a wide screen).
  const setupHold = setup.pending && room?.setup ? room.setup : 0;
  // Whether the two columns are showing, read from the page itself (the
  // column box only becomes a box at the width the styles say), so it can
  // never disagree with them. Until it is read: what it was last time.
  const [twoCols, setTwoCols] = useState<boolean | null>(null);
  // Whether the ring's card has the room to put First up beside the ring,
  // read the same way (from a mark in the card that only shows at that
  // width). In a narrow column First up goes under the ring instead.
  const [ringBeside, setRingBeside] = useState<boolean | null>(null);
  const [cardFactsIn, setCardFactsIn] = useState(false);
  useLayoutEffect(() => {
    const page = pageBox.current, box = topBox.current;
    if (!page || !box) return;
    const read = () => {
      setTwoCols(getComputedStyle(box).display !== "contents");
      const mark = heroBox.current?.querySelector("[data-ring-beside]");
      setRingBeside(mark ? getComputedStyle(mark).display !== "none" : null);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(page);
    return () => ro.disconnect();
  }, []);
  const wide = twoCols ?? !!room?.wide;
  const hasSide = !limited || setup.show || setupHold > 0;
  const cards = hasDeck || !!hold?.deck;
  const setupOn = setup.show || setupHold > 0;
  // A wide screen, two columns: what goes under the ring so the room beside
  // Ask isn't left empty (he: "the wasted blank space with no notifications
  // in place"). A phone's one column stays as it always was.
  const beside = besideAsk({
    side: hasSide,
    wide,
    cards,
    setup: setupOn,
    projects: proj ? "some" : projects.loading ? "loading" : "none",
    docs: docs.length ? "some" : jump.loading ? "loading" : "none",
    settled: !waiting && !setup.pending,
    // While it loads: whether First up was there last time, so the setup
    // steps are drawn once, in their place.
    tallRing: (!!firstKey || !!hold?.first) && ringBeside === false,
  });
  // Your projects or the documents are under the ring now.
  const underNow = (beside.projects === "under" && !!proj) || (beside.jump === "under" && docs.length > 0);
  // The top row (the ring's column beside Ask) is still filling: something
  // that decides what stands in it hasn't been read yet, or the project
  // cards under the ring are still to grow (a card reads its schedule
  // after it is drawn).
  const topLoading = waiting || setup.pending || projects.loading || jump.loading
    || (beside.projects === "under" && !!proj && !cardFactsIn);
  // The room under the ring is free as far as is known, and the two
  // columns are showing: what stood there last time is held meanwhile, so
  // nothing jumps when the reads land.
  const freeSoFar = hasSide && wide && topLoading && !cards && !setupOn && !underNow;
  // A section came up under the ring last time: its outline, until it lands.
  const holdUnder = freeSoFar && !!room?.under;
  // The ring's card stood as tall as Ask last time: it stays tall (while
  // what needs you loads, its kept height already holds it).
  const heroTall = beside.heroFills || (freeSoFar && !waiting && !!room?.fills);
  // With everything in, the ring's card takes whatever the column has left
  // over, so its foot is level with Ask's when what's under it is short.
  // Not while it fills: the outline under it has that room then.
  const heroGrows = heroTall || !topLoading;
  // The height the ring's card ended at last time, kept while the rest of
  // the row lands (two columns only), so the outline under it has the room
  // the real piece will have.
  const heroHold = hold?.hero ? { height: hold.hero, overflow: "hidden" as const }
    : wide && hasSide && topLoading && room?.hero ? { minHeight: room.hero } : undefined;
  useEffect(() => {
    if (!settled || setup.pending || !roomKey) return;
    const id = requestAnimationFrame(() => keepRoomPart(roomKey, {
      hero: heroBox.current?.offsetHeight ?? 0,
      deck: deckBox.current?.offsetHeight ?? 0,
      first: firstKey ? 1 : 0,
      setup: setupBox.current?.offsetHeight ?? 0,
      wide: wide ? 1 : 0,
      // How the top row ended, once every read is in (on a phone the
      // column box is no box, so its height is 0 and nothing is held).
      ...(topLoading ? {} : { top: topBox.current?.offsetHeight ?? 0, under: underNow ? 1 : 0, fills: beside.heroFills ? 1 : 0 }),
    }));
    return () => cancelAnimationFrame(id);
  }, [settled, roomKey, firstKey, nextCount, setup.pending, setup.show, wide, topLoading, underNow, beside.heroFills, beside.setup]);
  // The site map reads on its own clock too, and is the tallest thing on the
  // page: its drawn height is kept whenever it changes (never its outline's),
  // and its outline takes that height next time, so what is under it (your
  // projects, Jump back in) doesn't drop a screen when the map lands.
  useEffect(() => {
    const box = siteBox.current;
    if (!box || !roomKey || typeof ResizeObserver === "undefined") return;
    let id = 0;
    const keep = () => {
      cancelAnimationFrame(id);
      id = requestAnimationFrame(() => {
        if (box.offsetHeight && !box.querySelector(':scope > [aria-busy="true"], :scope > [data-not-loaded]')) keepRoomPart(roomKey, { site: box.offsetHeight });
      });
    };
    const ro = new ResizeObserver(keep);
    ro.observe(box);
    return () => { cancelAnimationFrame(id); ro.disconnect(); };
  }, [roomKey]);
  // Each section settles in as it appears (a section that loads later
  // arrives the same way); still with reduced motion.
  const arrive = "min-w-0 animate-[settle_.24s_var(--ease-fluid)_backwards] motion-reduce:animate-none";
  // The three pieces whose place besideAsk decides. `order` keeps one
  // column (a phone) in the same sequence wherever they sit.
  const setupPiece = (place: string) => setup.show
    ? <div ref={setupBox} className={`${arrive} order-5 grid ${place}`}><SetupCard setup={setup} /></div>
    : setupHold ? <div aria-hidden className={`order-5 min-w-0 ${place}`} style={{ height: setupHold }}><Skeleton className="h-full rounded-panel" /></div> : null;
  const projectsPiece = (place: string) => proj && <div className={`${arrive} order-6 ${place}`}><HomeProjects orgId={activeOrgId} projects={proj} onSettled={setCardFactsIn} /></div>;
  const jumpPiece = (place: string) => docs.length > 0 && <div className={`${arrive} order-8 ${place}`}><JumpBackIn docs={docs} /></div>;
  // Across both columns on a wide screen.
  const across = "@min-[60rem]/today:col-span-2";

  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-20">
      <div ref={pageBox} className="@container/today">
        <header className="flex items-end gap-3 mb-4 sm:mb-5">
          <div className="min-w-0">
            <p className="text-body text-[var(--color-text-muted)] min-h-5">{date}</p>
            <h1 className="font-display text-title font-semibold leading-tight">Today</h1>
          </div>
          {/* The customizable widgets, one tap away (B6). */}
          <Link href="/dashboard?view=widgets" className={`${heroQuiet} ml-auto`} title="Your widgets: add, arrange and customize them">
            <LayoutGrid aria-hidden className="w-4 h-4" /><span>Widgets</span>
          </Link>
        </header>

        {/* A phone reads one column in the order below (the two column
            boxes step aside, display: contents, and `order` sets the
            sequence). A wide screen puts what needs you beside Ask, with
            what besideAsk brings up under the ring, then the setup steps
            when they have a row of their own, then the map across the
            full width, then the rest. */}
        <div className={hasSide
          ? "flex flex-col gap-8 @min-[60rem]/today:grid @min-[60rem]/today:grid-cols-[minmax(0,1fr)_340px] @min-[60rem]/today:gap-x-6 @min-[60rem]/today:gap-y-8"
          : "flex flex-col gap-8"}>
          {/* While the reads that fill it are out, the column keeps the
              height it ended at last time, so the map under it stays put. */}
          <div ref={topBox} style={topLoading && room?.top ? { minHeight: room.top } : undefined}
            className="contents @min-[60rem]/today:flex @min-[60rem]/today:flex-col @min-[60rem]/today:gap-8 @min-[60rem]/today:min-w-0 @min-[60rem]/today:col-start-1 @min-[60rem]/today:row-start-1">
            {/* Held at exactly last time's height while it loads (the
                outline is a little taller than the loaded card). With
                nothing to put under it, it stands as tall as Ask. */}
            <div ref={heroBox} className={`${arrive} order-1 grid [&>*]:min-w-0 ${heroGrows ? wideGrow : ""}`} style={heroHold}>
              <NeedsHero needs={needs} holdFirst={!!hold?.first} roomy={heroTall || !!hold?.fills} />
            </div>
            {hasDeck ? <div ref={deckBox} className={`${arrive} order-2`}><NeedsDeck needs={needs} /></div>
              : hold?.deck ? (
                // The row of cards that was here last time, as its outline.
                <div aria-hidden className="order-2 min-w-0 grid grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-hidden" style={{ height: hold.deck }}>
                  <Skeleton className="w-40 h-6" />
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Skeleton className="h-full rounded-panel" />
                    <Skeleton className="h-full rounded-panel max-sm:hidden" />
                    <Skeleton className="h-full rounded-panel max-sm:hidden" />
                  </div>
                </div>
              ) : null}
            {beside.setup === "under" && setupPiece("")}
            {beside.projects === "under" && projectsPiece("")}
            {beside.jump === "under" && jumpPiece("")}
            {/* What came up here last time, as its outline, in the room the
                column kept for it. Two columns only. */}
            {holdUnder && <div aria-hidden className={`order-9 min-w-0 hidden @min-[60rem]/today:grid ${wideGrow}`}><Skeleton className="h-full rounded-panel" /></div>}
          </div>
          {hasSide && (
            <div className="contents @min-[60rem]/today:flex @min-[60rem]/today:flex-col @min-[60rem]/today:gap-6 @min-[60rem]/today:min-w-0 @min-[60rem]/today:col-start-2 @min-[60rem]/today:row-start-1">
              {/* On a wide screen Ask is this column by itself and runs
                  down to where the other column ends: no hole under it. */}
              {!limited && <div className={`${arrive} order-4 grid ${wideGrow}`}><AskCard /></div>}
              {beside.setup === "side" && setupPiece("")}
            </div>
          )}
          {/* Beside a row of cards the steps would make Ask's column twice
              the height of the other: they take a row of their own, above
              the map as before. */}
          {beside.setup === "row" && setupPiece(`${across} @min-[60rem]/today:order-2`)}
          {/* Your site, right after what needs you, across the full width:
              the team's work lives in it (its Team view). It draws nothing
              without a workspace; the box then folds away. */}
          <div ref={siteBox} className={`min-w-0 order-3 empty:hidden ${across}`}>{activeOrgId ? <React.Suspense fallback={<SiteLoading holdHeight={room?.site || undefined} />}><SiteShowcase needs={needs} team={teamRows} starred={starredIds} holdHeight={room?.site || undefined} /></React.Suspense> : null}</div>
          {beside.projects === "below" && projectsPiece(across)}
          {beside.jump === "below" && jumpPiece(across)}
        </div>
      </div>
    </div>
  );
}
