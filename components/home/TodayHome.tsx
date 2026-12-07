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

import React, { useSyncExternalStore } from "react";
import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { heroQuiet } from "@/components/ui/PageHero";
import { useTodayNeeds } from "./useTodayNeeds";
import NeedsHero from "./NeedsHero";
import NeedsDeck from "./NeedsDeck";
import AskCard from "./AskCard";
import SetupCard, { useSetupSteps } from "./SetupCard";
import HomeProjects, { useMyProjects } from "./HomeProjects";
import { useTeamActivity } from "./TeamActivity";
import JumpBackIn from "./JumpBackIn";
import SiteShowcase from "./SiteShowcase";
import { jumpKey, loadJumpBackIn, type JumpDoc } from "./homeData";
import { useKept } from "./useKept";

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
  const hasSide = !limited || setup.show;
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
            <div className={`${arrive} order-1`}><NeedsHero needs={needs} /></div>
            {hasDeck && <div className={`${arrive} order-2`}><NeedsDeck needs={needs} /></div>}
          </div>
          {hasSide && (
            <div className="contents @min-[60rem]/today:flex @min-[60rem]/today:flex-col @min-[60rem]/today:gap-6 @min-[60rem]/today:min-w-0 @min-[60rem]/today:col-start-2 @min-[60rem]/today:row-start-1">
              {!limited && <div className={`${arrive} order-4`}><AskCard /></div>}
              {setup.show && <div className={`${arrive} order-5`}><SetupCard setup={setup} /></div>}
            </div>
          )}
          {/* Your site, right after what needs you, across the full width:
              the team's work lives in it (its Team view). It draws nothing
              without a workspace; the box then folds away. */}
          <div className="min-w-0 order-3 empty:hidden @min-[60rem]/today:col-span-2"><SiteShowcase needs={needs} team={teamRows} starred={starredIds} /></div>
          {proj && <div className={`${arrive} order-6 @min-[60rem]/today:col-span-2`}><HomeProjects orgId={activeOrgId} projects={proj} /></div>}
          {docs.length > 0 && <div className={`${arrive} order-8 @min-[60rem]/today:col-span-2`}><JumpBackIn docs={docs} /></div>}
        </div>
      </div>
    </div>
  );
}
