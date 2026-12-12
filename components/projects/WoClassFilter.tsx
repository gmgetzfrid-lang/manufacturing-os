"use client";

// WoClassFilter - filter work by unit and equipment type, the same way in
// every view: Work orders, the calendar and schedule, the reports. A work
// order's unit and type come from Setup › Units & equipment (lib/woClass):
// confirmed there, else read from its equipment number.

import React, { useMemo } from "react";
import type { Milestone } from "@/types/schema";
import { useProjectEquipment, withSavedHere } from "@/components/projects/EquipmentSetup";
import { classChoices, classOfStep, classPasses, type WoClass } from "@/lib/woClass";
import type { Codebook } from "@/lib/codebook";

export interface WoClasses {
  /** Read (the codebook and the project's units are in). */
  ready: boolean;
  book: Codebook | null;
  /** By the work order's task id. */
  classes: Map<string, WoClass>;
  /** A step's or task's class: its work order's. */
  classOf: (m: Milestone) => WoClass | null;
  choices: ReturnType<typeof classChoices>;
}

const EMPTY_CHOICES = { units: [], types: [] };

/** Every work order's unit and type on this project. */
export function useWoClasses(projectId: string | null | undefined, milestones: Milestone[]): WoClasses {
  const orgId = milestones.find((m) => m.orgId)?.orgId ?? null;
  const pid = projectId ?? milestones.find((m) => m.projectId)?.projectId ?? "";
  const ms = useMemo(() => (pid ? withSavedHere(pid, milestones) : milestones), [pid, milestones]);
  const { data, matches } = useProjectEquipment(pid ? orgId : null, pid, ms);
  return useMemo(() => {
    const classes = new Map(matches.map((m) => [m.ownerId, m.cls]));
    const byId = new Map<string, Milestone>();
    for (const m of ms) if (m.id) byId.set(m.id, m);
    return {
      ready: !!data,
      book: data?.book ?? null,
      classes,
      classOf: (m: Milestone) => classOfStep(m, byId, classes),
      choices: data ? classChoices(classes.values(), data.book) : EMPTY_CHOICES,
    };
  }, [data, matches, ms]);
}

/** Filter a list by the picked unit and type (none picked: all). */
export function passes(c: WoClasses, m: Milestone, units: string[], types: string[]): boolean {
  if (!units.length && !types.length) return true;
  return classPasses(c.classOf(m), units, types);
}

type Choice = { code: string; label: string; n: number; eq?: number };

/** A choice says what its numbers count: "Exchangers · 34 WOs on 21 pieces". */
const choiceWords = (x: Choice) => `${x.label} · ${x.n} WO${x.n === 1 ? "" : "s"}${x.eq != null ? ` on ${x.eq} piece${x.eq === 1 ? "" : "s"}` : ""}`;

/** The Unit and Type pickers. Hidden while there's nothing to pick from:
 *  the unit when the work is all on one, the type when none is known. */
export function WoClassSelects({ c, units, types, onUnits, onTypes, className = "", stacked = false }: {
  /** The choices (a schedule's work orders, or the work order list's); `n`
   *  counts work orders, `eq` (when given) the pieces of equipment. */
  c: { ready: boolean; choices: { units: Choice[]; types: Choice[] } }; units: string[]; types: string[];
  onUnits: (v: string[]) => void; onTypes: (v: string[]) => void; className?: string;
  /** In a phone's filter sheet, where there is room: each picker's name
   *  shows above it, like the pickers beside it there. A tight toolbar
   *  leaves it off (the name is hidden on a phone; the picker reads "All
   *  units"). Wider screens look the same either way. */
  stacked?: boolean;
}) {
  const showUnit = c.choices.units.length > 1 || units.length > 0;
  const showType = c.choices.types.some((t) => t.code !== "-") || types.length > 0;
  if (!c.ready || (!showUnit && !showType)) return null;
  // On a phone each has the full row, its word hidden (it reads "All
  // units", "All types" or what is picked), so a name is never cut off.
  // Picked, it reads just the name: its counts are in the line under the
  // filters. Quiet on the card (warm fill); picked, it's framed in ink.
  // `stacked`, on a phone: the word shows, above its picker (a block, not a
  // row: a picker in a column of a flex box would lose its height).
  const row = `flex items-center gap-1.5 min-w-0 max-sm:w-full sm:flex-none ${stacked ? "max-sm:block" : ""}`;
  const word = `shrink-0 text-body text-[var(--color-text-muted)] ${stacked ? "max-sm:block max-sm:mb-1 max-sm:font-medium" : "max-sm:sr-only"}`;
  const sel = (on: boolean) => `${stacked ? "max-sm:w-full " : ""}h-9 pointer-coarse:h-11 min-w-0 flex-1 sm:flex-none sm:max-w-[14rem] truncate rounded-lg border px-2 text-body font-medium text-[var(--color-text)] ${on ? "border-[var(--color-text)] bg-[var(--color-surface)]" : "border-transparent bg-[var(--color-surface-2)]"}`;
  return (
    <span className={`flex max-sm:flex-col sm:inline-flex sm:flex-wrap sm:items-center gap-1.5 min-w-0 max-w-full ${stacked ? "max-sm:gap-4" : ""} ${className}`}>
      {showUnit && (
        <label className={row}>
          <span className={word}>Unit</span>
          <select value={units[0] ?? ""} onChange={(e) => onUnits(e.target.value ? [e.target.value] : [])} className={sel(units.length > 0)}>
            <option value="">All units</option>
            {c.choices.units.map((u) => <option key={u.code} value={u.code}>{units[0] === u.code ? u.label : choiceWords(u)}</option>)}
          </select>
        </label>
      )}
      {showType && (
        <label className={row}>
          <span className={word}>Type</span>
          <select value={types[0] ?? ""} onChange={(e) => onTypes(e.target.value ? [e.target.value] : [])} className={sel(types.length > 0)}>
            <option value="">All types</option>
            {c.choices.types.map((t) => <option key={t.code} value={t.code}>{types[0] === t.code ? t.label : choiceWords(t)}</option>)}
          </select>
        </label>
      )}
    </span>
  );
}
