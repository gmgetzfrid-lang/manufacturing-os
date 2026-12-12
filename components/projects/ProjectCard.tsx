"use client";
// ProjectCard - the one project card for the whole app (the projects list,
// Home's "Your projects"). A project at a glance, the way the owner's mock
// has it: its name and kind; the one big number, a countdown (days to
// shutdown, days left, done); where it is in its life (PhaseStrip: Plan,
// its phases, Close); how far along it is as a ring with the words beside
// it (packages ready while planning, the work's % once it runs); the crew
// as faces; on the list, a small calendar with today marked.
//
//   const { facts } = useProjectCardFacts(orgId, projects);
//   <ProjectCard project={p} facts={facts.get(p.id!)} />
//
// The whole card opens the project (its name is the link, stretched over
// the card); the MOC number stays a button you can copy. Every number is
// read from the project, its schedule and its scope (projectLife).

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Lock } from "lucide-react";
import { badgeText } from "@/lib/badge";
import type { ProjectNeeds } from "@/hooks/useTicketNotifications";
import { supabase } from "@/lib/supabase";
import { listMilestones } from "@/lib/milestones";
import { scheduleByWo } from "@/lib/woIntake";
import type { ScopeState } from "@/lib/scopeStore";
import { packagesKey, type WoPackage } from "@/lib/woPackagesCore";
import { listedTypeOf, isDefaultType } from "@/lib/projectType";
import { PhaseStrip } from "@/components/ui/PhaseStrip";
import { ProgressRing } from "@/components/ui/Rings";
import { AvatarStack, type StackPerson } from "@/components/ui/AvatarStack";
import { CopyId } from "@/components/ui/CopyId";
import type { Milestone, Project } from "@/types/schema";
import {
  countdown, isLate, lifeOf, planFacts, progressOf, schedRowsOf, spansOf, todayFor, workFacts,
  type CardWork, type ProjectCardFacts, type Span,
} from "@/components/projects/projectLife";

export type { ProjectCardFacts } from "@/components/projects/projectLife";

// ── The card ──

export function ProjectCard({ project: p, facts, timeline, needs, className = "" }: {
  project: Project;
  /** What waits on you here (useProjectNeeds): a red count on the card's
   *  corner and a line that opens the first one. */
  needs?: ProjectNeeds;
  /** From useProjectCardFacts; missing while it reads. */
  facts?: ProjectCardFacts;
  /** A calendar shared by the cards on a list (windowOf): shows the
   *  project's days on it, with today marked. */
  timeline?: { a: string; b: string } | null;
  className?: string;
}) {
  const today = todayFor(p);
  const work = facts?.work, plan = facts?.plan;
  const cd = countdown(p, work, today);
  const life = lifeOf(p, work, plan, today);
  const prog = progressOf(p, work, plan, life);
  const late = isLate(p, work, today);
  const type = listedTypeOf(p);
  const live = p.status === "active" || p.status === "paused";
  const reading = live && !facts?.read;
  const spans = timeline && live ? spansOf(p, work) : [];
  const href = `/projects/${p.id}`;
  const crew = facts?.crew ?? (p.ownerUserId ? [{ uid: p.ownerUserId, name: p.ownerUserName ?? null }] : []);
  const toneText = cd.tone === "bad" ? "text-[var(--state-overdue-text)]" : cd.tone === "good" ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]";
  return (
    <article className={`ui-spot ui-lift ui-press relative grid gap-3.5 content-start min-w-0 rounded-2xl border ${needs ? "border-[color-mix(in_srgb,var(--state-overdue)_45%,var(--color-border))] bg-[color-mix(in_srgb,var(--state-overdue)_4%,var(--color-surface))]" : "border-[var(--color-border)] bg-[var(--color-surface)]"} shadow-[var(--shadow-card)] p-4 ${className}`}>
      {late && <span aria-hidden className="absolute left-0 top-4 bottom-4 w-[3px] rounded-r-full bg-[var(--state-overdue)]" />}
      {/* Waiting on you: the count on the card's corner (as on the side menu's Projects). */}
      {needs && <span aria-hidden className="ui-badge absolute -top-2 -right-2 z-[2] shadow-[0_0_0_2px_var(--color-bg)]">{badgeText(needs.n)}</span>}
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-reading font-semibold leading-snug text-[var(--color-text)] line-clamp-2 [overflow-wrap:anywhere]">
            {/* The name is the link; its hit area is the whole card. */}
            <Link href={href} title={p.description || undefined}
              className="outline-none after:content-[''] after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-focus)]">
              {p.name}
            </Link>
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-body text-[var(--color-text-muted)]">
            {!isDefaultType(type) && <span>{type.word}</span>}
            {late && <span className="ui-pill is-bad">Late</span>}
            {p.status === "paused" && <span className="ui-pill is-warn">Paused</span>}
            {p.visibility === "private" && <span className="inline-flex items-center gap-1"><Lock aria-hidden className="w-3 h-3" /> Private</span>}
            {p.mocReference && <CopyId value={p.mocReference} label="MOC number" className="relative z-[1] text-body" />}
          </p>
        </div>
        {/* The one big number: what the calendar says. */}
        <div className="shrink-0 max-w-[112px] text-right" role="img" aria-label={cd.said}>
          {cd.big && <b aria-hidden className={`block font-display text-title font-bold leading-none tabular-nums ${toneText}`}>{cd.big}</b>}
          <span aria-hidden className={`block ${cd.big ? "mt-1" : ""} text-caption leading-tight line-clamp-2 ${cd.tone === "bad" ? "text-[var(--state-overdue-text)] font-medium" : "text-[var(--color-text-muted)]"}`}>{cd.unit}</span>
          {cd.day && <span aria-hidden className="block text-caption leading-tight text-[var(--color-text-faint)]">{cd.day}</span>}
        </div>
      </div>

      {needs && (
        <Link href={needs.href} className="relative z-[1] -my-1.5 justify-self-start inline-flex items-center gap-1.5 min-h-11 text-body font-semibold text-[var(--state-overdue-text)] hover:underline underline-offset-2">
          {needs.words}<span className="font-medium">· Review</span><ArrowRight aria-hidden className="w-4 h-4" />
        </Link>
      )}

      <PhaseStrip compact phases={life.names} current={life.current} progress={life.progress} />

      {spans.length > 0 && timeline && <MiniTimeline spans={spans} win={timeline} today={today} />}

      <div className="flex items-center gap-3 min-h-11">
        {prog?.ring ? (
          <ProgressRing value={prog.ring.value} max={prog.ring.max} size={44} stroke={5} color={prog.ring.color} label={prog.ring.label}>
            {prog.ring.done ? <Check aria-hidden className="w-4 h-4 text-[var(--state-released-text)]" /> : prog.ring.center}
          </ProgressRing>
        ) : reading ? <span aria-hidden className="shrink-0 w-11 h-11 rounded-full border-[5px] border-[var(--color-surface-2)]" /> : null}
        <p className="min-w-0 flex-1 text-body font-medium leading-snug text-[var(--color-text)]">
          {prog ? prog.line : reading ? <span className="ui-skeleton block h-3.5 w-32 rounded" aria-label="Reading" /> : <span className="font-normal text-[var(--color-text-muted)]">{p.status === "cancelled" ? "Cancelled" : p.status === "archived" ? "Archived" : "No schedule or scope yet"}</span>}
          {prog?.small && <span className={`block font-normal ${prog.smallTone === "bad" ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text-muted)]"}`}>{prog.small}</span>}
        </p>
        <AvatarStack people={crew} max={3} size={28} label={crewLabel(crew)} className="shrink-0" />
      </div>
    </article>
  );
}

export default ProjectCard;

const crewLabel = (c: StackPerson[]) => `${c.length} ${c.length === 1 ? "person" : "people"} on it`;

// ── A small calendar: the project's days, today marked ──

const dayN = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

function MiniTimeline({ spans, win, today }: { spans: Span[]; win: { a: string; b: string }; today: string }) {
  const a = dayN(win.a), total = Math.max(1, dayN(win.b) - a);
  const x = (d: string, end = false) => Math.max(0, Math.min(100, ((dayN(d) + (end ? 1 : 0) - a) / total) * 100));
  // The first of each month in the window; no more than six named.
  const months: Array<{ at: number; label: string }> = [];
  const [y0, m0] = win.a.split("-").map(Number);
  for (let y = y0, m = m0; ; m++) {
    if (m > 12) { m = 1; y++; }
    const d = `${y}-${String(m).padStart(2, "0")}-01`;
    if (d > win.b) break;
    if (d >= win.a) months.push({ at: x(d), label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) });
    if (months.length > 30) break;
  }
  const every = Math.max(1, Math.ceil(months.length / 6));
  const shown = months.filter((_, i) => i % every === 0);
  const t = x(today);
  return (
    <div aria-hidden className="relative h-[34px]">
      <span className="absolute inset-x-0 top-1 h-2 rounded-full bg-[var(--color-surface-2)] shadow-[inset_0_0_0_1px_var(--color-border)]" />
      {spans.map((s, i) => {
        const l = x(s.a), w = Math.max(1.5, x(s.b, true) - l);
        const past = s.b < today;
        return <span key={i} title={s.name} className="ui-grow absolute top-1 h-2 rounded-full"
          style={{ left: `${Math.min(l, 98.5)}%`, width: `${w}%`, background: past ? "var(--state-released)" : "color-mix(in srgb, var(--color-main) 80%, transparent)" }} />;
      })}
      <span className="absolute -top-0.5 h-4 w-0.5 -translate-x-1/2 rounded-full bg-[var(--color-text)]" style={{ left: `${t}%` }}>
        <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--color-text)]" />
      </span>
      {shown.map((mo, i) => (
        <span key={i} className="absolute bottom-0 text-caption leading-none text-[var(--color-text-faint)] whitespace-nowrap"
          style={{ left: `${mo.at}%`, transform: mo.at > 92 ? "translateX(-100%)" : undefined }}>{mo.label}</span>
      ))}
    </div>
  );
}

// ── Reading the facts ──

/** Read the schedules of at most this many running projects. */
export const WORK_CAP = 30;
const FRESH_MS = 120_000;

type Meta = { scope: ScopeState | null; awarded: number; crew: StackPerson[]; packages: Record<string, WoPackage> | null;
  /** The packages read failed: their numbers are not known (not "none built"). */
  pkgUnread?: boolean };
const metaCache = new Map<string, { at: number; v: Meta }>();
const workCache = new Map<string, { at: number; v: Promise<{ work: CardWork | null; path: { wos: string[]; named: string[]; steps: number } | null }> }>();

const fresh = (x: { at: number } | undefined) => !!x && Date.now() - x.at < FRESH_MS;

function crewOf(p: Project, rows: Array<{ user_id?: string; user_name?: string | null; user_email?: string | null }>): StackPerson[] {
  const out: StackPerson[] = [];
  const seen = new Set<string>();
  if (p.ownerUserId) { out.push({ uid: p.ownerUserId, name: p.ownerUserName ?? null }); seen.add(p.ownerUserId); }
  for (const r of rows) {
    const k = r.user_id || r.user_email || r.user_name || "";
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ uid: r.user_id ?? null, name: r.user_name ?? null, email: r.user_email ?? null });
  }
  return out;
}

/** The scope, members and awards of many projects, in three reads. */
async function readMeta(projects: Project[], live: Set<string>): Promise<Map<string, Meta>> {
  const ids = projects.map((p) => p.id!).filter(Boolean);
  const liveIds = ids.filter((id) => live.has(id));
  // Each running project's packages, to count them as built and approved
  // (the list's own marks say it only for packages attached as files).
  const orgIds = [...new Set(projects.map((p) => p.orgId).filter(Boolean))] as string[];
  const [sc, mem, par, pk] = await Promise.all([
    liveIds.length ? Promise.resolve(supabase.from("projects").select("id, scope:setup_state->scope").in("id", liveIds)).catch(() => null) : null,
    ids.length ? Promise.resolve(supabase.from("project_members").select("project_id, user_id, user_name, user_email").in("project_id", ids)).catch(() => null) : null,
    liveIds.length ? Promise.resolve(supabase.from("project_parties").select("project_id").in("project_id", liveIds).not("contract_value", "is", null)).catch(() => null) : null,
    liveIds.length && orgIds.length ? Promise.resolve(supabase.from("org_configurations").select("key, packages:data->packages").in("org_id", orgIds).in("key", liveIds.map(packagesKey))).catch(() => null) : null,
  ]);
  // A failed read is not "no packages": the cards say they weren't read.
  const pkFailed = liveIds.length > 0 && orgIds.length > 0 && (!pk || !!pk.error);
  const pkgsOf = new Map<string, Record<string, WoPackage>>();
  for (const r of ((pk && !pk.error ? pk.data : null) ?? []) as Array<{ key: string; packages?: Record<string, WoPackage> | null; data?: { packages?: Record<string, WoPackage> | null } | null }>) {
    const got = r.packages ?? r.data?.packages;
    if (got && typeof got === "object") pkgsOf.set(r.key.slice(r.key.indexOf(":") + 1), got);
  }
  const scopes = new Map<string, ScopeState | null>();
  for (const r of ((sc && !sc.error ? sc.data : null) ?? []) as Array<{ id: string; scope?: unknown; setup_state?: { scope?: unknown } | null }>) {
    const s = (r.scope ?? r.setup_state?.scope) as ScopeState | undefined;
    scopes.set(r.id, s && Array.isArray(s.items) ? { ...s, coming: s.coming ?? [], imports: s.imports ?? [] } : null);
  }
  const members = new Map<string, Array<{ user_id?: string; user_name?: string | null; user_email?: string | null }>>();
  for (const r of ((mem && !mem.error ? mem.data : null) ?? []) as Array<{ project_id: string; user_id?: string; user_name?: string | null; user_email?: string | null }>) {
    const l = members.get(r.project_id) ?? [];
    l.push(r);
    members.set(r.project_id, l);
  }
  const awarded = new Map<string, number>();
  for (const r of ((par && !par.error ? par.data : null) ?? []) as Array<{ project_id: string }>) awarded.set(r.project_id, (awarded.get(r.project_id) ?? 0) + 1);
  const out = new Map<string, Meta>();
  for (const p of projects) {
    if (!p.id) continue;
    out.set(p.id, { scope: scopes.get(p.id) ?? null, awarded: awarded.get(p.id) ?? 0, crew: crewOf(p, members.get(p.id) ?? []), packages: pkgsOf.get(p.id) ?? null, pkgUnread: pkFailed && live.has(p.id) });
  }
  return out;
}

/** A project's schedule, read once a couple of minutes: its work, and the
 *  work orders on it (for the planning path). */
function readWork(orgId: string, p: Project) {
  const key = `${orgId}:${p.id}`;
  const hit = workCache.get(key);
  if (fresh(hit)) return hit!.v;
  const v = listMilestones({ orgId, projectId: p.id!, includeGhost: true }).then((ms: Milestone[]) => {
    const live = ms.filter((m) => !m.cancelledAt);
    const { byWo, named } = scheduleByWo(schedRowsOf(ms));
    return {
      work: workFacts(ms, p, { now: Date.now() }),
      path: live.length ? { wos: Object.keys(byWo).filter((w) => !byWo[w].cancelled), named, steps: live.length } : null,
    };
  });
  v.catch(() => workCache.delete(key));
  workCache.set(key, { at: Date.now(), v });
  return v;
}

/** What the cards of these projects show beyond the rows: each one's work
 *  (its schedule; running projects only, at most WORK_CAP), planning (its
 *  scope) and crew. Read a few at a time; kept a couple of minutes so Home
 *  and the list share them. `settled`: everything to be read has been. */
export function useProjectCardFacts(orgId: string | null | undefined, projects: Project[]): { facts: Map<string, ProjectCardFacts>; settled: boolean } {
  const [facts, setFacts] = useState<Map<string, ProjectCardFacts>>(new Map());
  const list = useRef(projects);
  // Kept current before the read below runs (effects run in order).
  useEffect(() => { list.current = projects; });
  const idsKey = useMemo(() => projects.map((p) => `${p.id}:${p.status}`).join(","), [projects]);
  useEffect(() => {
    const ps = list.current.filter((p) => !!p.id);
    if (!orgId || !ps.length) return;
    let alive = true;
    const isLive = (p: Project) => p.status === "active" || p.status === "paused";
    const live = new Set(ps.filter(isLive).map((p) => p.id!));
    const capped = new Set([...live].slice(0, WORK_CAP));
    const put = (id: string, f: ProjectCardFacts) => { if (alive) setFacts((m) => new Map(m).set(id, { ...m.get(id), ...f })); };
    void (async () => {
      // Scope, crew and awards: from the cache, the rest in three reads.
      const want = ps.filter((p) => !fresh(metaCache.get(p.id!)));
      if (want.length) {
        const got = await readMeta(want, live).catch(() => new Map<string, Meta>());
        // Packages not read: used for this draw, and read again on the next.
        for (const [id, v] of got) metaCache.set(id, { at: v.pkgUnread ? 0 : Date.now(), v });
      }
      if (!alive) return;
      for (const p of ps) {
        const m = metaCache.get(p.id!)?.v;
        put(p.id!, { crew: m?.crew, ...(isLive(p) && capped.has(p.id!) ? {} : { read: true }) });
      }
      // Each running project's schedule, three at a time.
      const queue = ps.filter((p) => capped.has(p.id!));
      const worker = async () => {
        for (let p = queue.shift(); p && alive; p = queue.shift()) {
          const id = p.id!;
          const m = metaCache.get(id)?.v;
          const r = await readWork(orgId, p).catch(() => null);
          if (!r) { put(id, { read: true }); continue; }
          put(id, { work: r.work, plan: planFacts(m?.scope ?? null, r.path ? { ...r.path, awarded: m?.awarded ?? 0 } : (m?.awarded ? { wos: [], named: [], steps: 0, awarded: m.awarded } : null), m?.packages, !!m?.pkgUnread), read: true });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    })();
    return () => { alive = false; };
  }, [orgId, idsKey]);
  const settled = useMemo(() => projects.every((p) => !p.id || !!facts.get(p.id)?.read), [projects, facts]);
  return { facts, settled };
}
