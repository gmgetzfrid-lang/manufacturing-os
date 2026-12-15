"use client";

// Your projects on Today: the running projects you own or are on, newest
// activity first, as the app's one project card (components/projects/
// ProjectCard, the same card as the projects list). Swiped sideways on a
// phone; two across on a larger screen, with the rest on Projects.

import React, { useEffect } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ProjectCard, useProjectCardFacts } from "@/components/projects/ProjectCard";
import { listProjects, myProjectIds } from "@/lib/projects";
import type { Project } from "@/types/schema";
import { useProjectNeeds } from "@/hooks/useTicketNotifications";
import { useKept } from "./useKept";

const SHOW = 6;

export interface MyProjects { list: Project[]; total: number }

export const myProjectsKey = (orgId: string, uid: string) => `home-projcards:${orgId}|${uid}`;

async function loadMyProjects(orgId: string, uid: string): Promise<MyProjects> {
  const [all, mine] = await Promise.all([
    listProjects({ orgId, status: "active", visibleToUserId: uid }),
    myProjectIds(orgId, uid),
  ]);
  const list = all.filter((p) => !!p.id && (mine.has(p.id) || p.ownerUserId === uid));
  return { list: list.slice(0, SHOW), total: list.length };
}

export function useMyProjects(orgId: string | null, uid: string | null) {
  return useKept<MyProjects>(orgId && uid ? myProjectsKey(orgId, uid) : null, () => loadMyProjects(orgId as string, uid as string));
}

export default function HomeProjects({ orgId, projects, onSettled }: {
  orgId: string | null; projects: MyProjects;
  /** Told when the cards have everything they read after they are drawn
   *  (a card grows when its schedule lands), and again if that changes. */
  onSettled?: (settled: boolean) => void;
}) {
  const { facts, settled } = useProjectCardFacts(orgId, projects.list);
  useEffect(() => { onSettled?.(settled); }, [settled, onSettled]);
  const needs = useProjectNeeds();
  if (!projects.list.length) return null;
  return (
    <section aria-labelledby="today-proj-h" className="min-w-0">
      <div className="flex items-baseline gap-3 mb-3">
        <h2 id="today-proj-h" className="font-display text-section font-semibold">Your projects</h2>
        <Link href="/projects" className="ml-auto inline-flex items-center gap-0.5 min-h-11 md:min-h-0 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
          {projects.total > 2 ? `All ${projects.total}` : "All projects"}<ChevronRight aria-hidden className="w-4 h-4" />
        </Link>
      </div>
      <ul className="ui-deck [--deck-cols:2] sm:[&>*:nth-child(n+3)]:hidden" aria-label="Your projects">
        {projects.list.map((p) => (
          <li key={p.id} className="grid min-w-0">
            <ProjectCard project={p} facts={facts.get(p.id!)} needs={needs.get(p.id!)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
