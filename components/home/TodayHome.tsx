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
// screen the ring and the cards sit beside Ask and setup, and the map
// takes the full width below them (nothing beside it squeezes it). A
// section with nothing in it isn't drawn. The customizable widgets are one
// tap away (Widgets).

import React, { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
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

// The map panel is the biggest piece of Home (the map's menus, Find, the
// flow code): its code comes after Home's first script, so what needs you
// doesn't wait on it. Its outline (SiteLoading) holds the room meanwhile.
// Its code didn't come (no signal): said in its place, the rest of Home stays up.
// Marked, so the note's height is never kept as the map's room (the keeper below).
function SiteNotLoaded() {
  return <div data-not-loaded><NotLoaded /></div>;
}
const SiteShowcase = React.lazy(orNotLoaded(() => import("./SiteShowcase"), SiteNotLoaded));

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
  // same way (it is tall, and beside what needs you on a wide screen).
  const setupHold = setup.pending && room?.setup ? room.setup : 0;
  useEffect(() => {
    if (!settled || setup.pending || !roomKey) return;
    const id = requestAnimationFrame(() => keepRoomPart(roomKey, {
      hero: heroBox.current?.offsetHeight ?? 0,
      deck: deckBox.current?.offsetHeight ?? 0,
      first: firstKey ? 1 : 0,
      setup: setupBox.current?.offsetHeight ?? 0,
    }));
    return () => cancelAnimationFrame(id);
  }, [settled, roomKey, firstKey, nextCount, setup.pending, setup.show]);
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
  const hasSide = !limited || setup.show || setupHold > 0;
  // Each section settles in as it appears (a section that loads later
  // arrives the same way); still with reduced motion.
  const arrive = "min-w-0 animate-[settle_.24s_var(--ease-fluid)_backwards] motion-reduce:animate-none";

  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-20">
      <div className="@container/today">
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
            sequence). A wide screen puts what needs you beside Ask and
            setup, then the map across the full width, then the rest. */}
        <div className={hasSide
          ? "flex flex-col gap-8 @min-[60rem]/today:grid @min-[60rem]/today:grid-cols-[minmax(0,1fr)_340px] @min-[60rem]/today:gap-x-6 @min-[60rem]/today:gap-y-8 @min-[60rem]/today:items-start"
          : "flex flex-col gap-8"}>
          <div className="contents @min-[60rem]/today:flex @min-[60rem]/today:flex-col @min-[60rem]/today:gap-8 @min-[60rem]/today:min-w-0 @min-[60rem]/today:col-start-1 @min-[60rem]/today:row-start-1">
            {/* Held at exactly last time's height while it loads (the
                outline is a little taller than the loaded card). */}
            <div ref={heroBox} className={`${arrive} order-1 grid [&>*]:min-w-0`} style={hold?.hero ? { height: hold.hero, overflow: "hidden" } : undefined}>
              <NeedsHero needs={needs} holdFirst={!!hold?.first} />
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
          </div>
          {hasSide && (
            <div className="contents @min-[60rem]/today:flex @min-[60rem]/today:flex-col @min-[60rem]/today:gap-6 @min-[60rem]/today:min-w-0 @min-[60rem]/today:col-start-2 @min-[60rem]/today:row-start-1">
              {!limited && <div className={`${arrive} order-4`}><AskCard /></div>}
              {setup.show ? <div ref={setupBox} className={`${arrive} order-5`}><SetupCard setup={setup} /></div>
                : setupHold ? <div aria-hidden className="order-5 min-w-0" style={{ height: setupHold }}><Skeleton className="h-full rounded-panel" /></div> : null}
            </div>
          )}
          {/* Your site, right after what needs you, across the full width:
              the team's work lives in it (its Team view). It draws nothing
              without a workspace; the box then folds away. */}
          <div ref={siteBox} className="min-w-0 order-3 empty:hidden @min-[60rem]/today:col-span-2">{activeOrgId ? <React.Suspense fallback={<SiteLoading holdHeight={room?.site || undefined} />}><SiteShowcase needs={needs} team={teamRows} starred={starredIds} holdHeight={room?.site || undefined} /></React.Suspense> : null}</div>
          {proj && <div className={`${arrive} order-6 @min-[60rem]/today:col-span-2`}><HomeProjects orgId={activeOrgId} projects={proj} /></div>}
          {docs.length > 0 && <div className={`${arrive} order-8 @min-[60rem]/today:col-span-2`}><JumpBackIn docs={docs} /></div>}
        </div>
      </div>
    </div>
  );
}
