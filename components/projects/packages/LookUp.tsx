"use client";

// LookUp - what a person needs to read while building a package or writing
// its step-out, beside the work, so nothing has to be closed to read it: the
// work orders as the list has them (every column), what's on file for the
// equipment and anything else in the app (each opens over the work and
// closes back to it), the materials listed for the work, what else is on
// the same equipment and what was done on it before, and the step-outs
// already written on like equipment.
//
// Read only: nothing here changes the package. On a wide screen it is a
// column beside the work (the same column, in the same place, in the
// package and in its step-out); narrower, one row under the title opens it
// in a sheet. The few ways out of it (the equipment's page, the Materials
// tab, the library) leave a way straight back (lib/packageReturn).

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronRight } from "lucide-react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { CopyId } from "@/components/ui/CopyId";
import AddFromApp from "@/components/projects/packages/AddFromApp";
import WorkHistoryPanel from "@/components/assets/WorkHistoryPanel";
import { assetHref } from "@/lib/equipmentIdentity";
import { assetWords, type PackageAsset } from "@/lib/equipmentFiles";
import type { FindDoc } from "@/lib/findEverywhere";
import type { Material } from "@/lib/materials";
import type { ScopeWO, WoOnSchedule } from "@/lib/woIntake";
import type { WoPackage } from "@/lib/woPackagesCore";
import { alsoOn, materialsFor, matsSummary, woFacts } from "@/lib/lookUp";
import { crewShown, hoursWord, isDecision, stepOutsLike, type CraftName, type JobStep, type PhaseName, type StepOutLike } from "@/lib/stepOut";

/** The parts of the column, to bring one into view. */
export type LookUpPart = "wo" | "docs" | "mats" | "eq" | "so";

export interface LookUpData {
  orgId: string;
  projectId: string;
  /** The package's work orders as the list has them. */
  group: ScopeWO[];
  /** Each work order on the schedule (left out until the schedule is read). */
  byWo?: Record<string, WoOnSchedule> | null;
  /** The package's work order numbers, its equipment and its own words. */
  wos: string[];
  equipment: string;
  description?: string;
  /** The equipment in the registry (undefined while it is looked up). */
  asset: PackageAsset | null | undefined;
  assetMissing: string | null;
  /** What's on file for it (null while it is read). */
  onFile: FindDoc[] | null;
  onFileFailed: boolean;
  withheld: number;
  /** The documents already in the package, by id. */
  inPkg: Set<string>;
  /** The materials register (null while it is read). */
  register: Material[] | null;
  registerFailed: boolean;
  onRetryRegister: () => void;
  /** Read the equipment and what's on file for it again (after a failed read). */
  onRetryAsset: () => void;
  /** The project's whole work order list (for other work on the same equipment). */
  scopeItems?: ScopeWO[] | null;
  packages: Record<string, WoPackage>;
  /** The project's other written step-outs. */
  like: StepOutLike[];
  crafts: CraftName[];
  phases: PhaseName[];
}

/** What the column remembers while the package is open: the search and the
 *  step-outs unfolded. Kept by whoever shows it, so the column and the sheet
 *  (and the package and its step-out) show the same thing. */
export interface LookUpState {
  q: string;
  setQ: (q: string) => void;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
}
export function useLookUp(): LookUpState {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; }), []);
  return { q, setQ, open, toggle };
}

const HEAD = "text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]";
const LINK = "ui-press shrink-0 inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2";

export default function LookUp({ data, state, onOpenDoc, onDoor, photo, inPackage, woNote, woExtra, onUseStep, docked = false, focus = null, className = "" }: {
  data: LookUpData;
  state: LookUpState;
  /** Open a document over the work (it closes back to where this was left). */
  onOpenDoc: (docId: string) => void;
  /** A way out to another page (`to`: where, in words: "the Materials tab"). */
  onDoor: (href: string, to: string) => void;
  /** The equipment's photo (the step-out shows it; the package has its cover row). */
  photo?: React.ReactNode;
  /** The package's drawings (the step-out lists them; the package's own list has them). */
  inPackage?: Array<{ title: string; docId?: string }>;
  /** Beside the work orders' heading ("3 not in a step"). */
  woNote?: string;
  /** Under a work order: what the step-out does with its words. */
  woExtra?: (wo: ScopeWO) => React.ReactNode;
  /** A step from a step-out already written, to use in this one. */
  onUseStep?: (step: JobStep) => void;
  /** Standing beside the work: a press on one of its buttons leaves the
   *  typing where it is (the box being typed in keeps its place). */
  docked?: boolean;
  /** The part to bring into view as it opens. */
  focus?: LookUpPart | null;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const el = root.current?.querySelector(`[data-lu="${focus}"]`);
    const raf = requestAnimationFrame(() => el?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(raf);
  }, [focus]);
  const [now] = useState(() => Date.now());

  const { asset, group } = data;
  const facts = woFacts(group, data.byWo);
  const tag = asset?.tag || group.find((g) => g.tag)?.tag || "";
  const first = group.find((g) => g.equipment || g.tag);
  const eqWords = asset ? assetWords(asset) : first ? [first.tag, first.equipmentName, first.equipment ? `(${first.equipment})` : ""].filter(Boolean).join(" ") : data.equipment;
  const category = group.find((g) => g.category && g.category !== "Other")?.category ?? "";
  const also = alsoOn(data.scopeItems, group, data.packages);
  const mats = data.register ? materialsFor(data.register, data.wos, now) : [];
  const listed = mats.reduce((n, m) => n + m.lines.length, 0);
  const likes = stepOutsLike(data.like, data.equipment).slice(0, 8);
  const phase = (s: JobStep) => data.phases.find((p) => p.id === s.phase)?.code ?? "";
  const door = (href: string, to: string, words: React.ReactNode) => (
    <button type="button" onClick={() => onDoor(href, to)} className={`${LINK} justify-self-start`}>{words}<ArrowUpRight aria-hidden className="w-4 h-4" /></button>
  );

  return (
    <div ref={root} data-lookup className={`grid grid-cols-[minmax(0,1fr)] gap-6 content-start ${className}`}
      onMouseDown={docked ? (e) => { if ((e.target as HTMLElement).closest("button")) e.preventDefault(); } : undefined}>
      {photo}

      {/* ── The work orders, with every column the list has ── */}
      <section data-lu="wo" className="grid gap-3">
        <div className="flex items-baseline gap-2">
          <h3 className={`flex-1 ${HEAD}`}>{facts.length === 1 ? "The work order" : "The work orders"}</h3>
          {woNote && <span className="text-caption text-[var(--color-text-muted)] tabular-nums">{woNote}</span>}
        </div>
        {facts.map((f, i) => (
          <div key={f.wo} className="grid gap-1.5">
            <div className="text-body font-semibold text-[var(--color-text)] [overflow-wrap:anywhere]">
              {/^\d/.test(f.wo) ? <CopyId value={f.wo} label="work order number">WO {f.wo}</CopyId> : f.name}
            </div>
            {/^\d/.test(f.wo) && f.what && <p className="text-body text-[var(--color-text)] [overflow-wrap:anywhere]">{f.what}</p>}
            {f.notes && <p className="text-body text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{f.notes}</p>}
            {f.pairs.length > 0 && (
              <dl className="grid gap-0.5">
                {f.pairs.map(([k, v]) => (
                  <div key={k} className="text-caption text-[var(--color-text-muted)] [overflow-wrap:anywhere]"><dt className="inline">{k}: </dt><dd className="inline text-[var(--color-text)]">{v}</dd></div>
                ))}
              </dl>
            )}
            {f.schedule && <p className="text-caption text-[var(--color-text-muted)]">{f.schedule}</p>}
            {woExtra ? woExtra(group[i]) : f.conditional && (
              <p className="flex items-center gap-1.5 text-caption text-[var(--color-text)]"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-held)]" />Depends on what&apos;s found</p>
            )}
          </div>
        ))}
        {!facts.length && <p className="text-body text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{data.description || "No work order words for this package."}</p>}
      </section>

      {/* ── What's on file, and anything else in the app: each opens right here ── */}
      <section data-lu="docs" className="grid gap-3">
        <h3 className={HEAD}>Drawings and documents</h3>
        {inPackage && inPackage.length > 0 && (
          <div className="grid gap-1">
            <div className="text-body font-semibold text-[var(--color-text)]">In the package</div>
            <ul className="grid gap-0.5">
              {inPackage.map((d, i) => (
                <li key={`${d.docId ?? ""}${i}`} className="text-body [overflow-wrap:anywhere]">
                  {d.docId
                    ? <button type="button" onClick={() => onOpenDoc(d.docId!)} title={`Open ${d.title} here`} className="text-left font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11">{d.title}</button>
                    : <span className="text-[var(--color-text)]">{d.title}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <AddFromApp orgId={data.orgId} asset={asset} failed={data.onFileFailed} onRetry={data.onRetryAsset} assetMissing={data.assetMissing} onFile={data.onFile} withheld={data.withheld}
          inPkg={data.inPkg} onOpenDoc={onOpenDoc} q={state.q} onQ={state.setQ} />
        {door("/documents", "the library", "Browse the library")}
      </section>

      {/* ── The materials listed for the work ── */}
      <section data-lu="mats" className="grid gap-2">
        <h3 className={HEAD}>Materials</h3>
        {data.registerFailed ? (
          <p className="text-body text-[var(--color-text-muted)]">Couldn&apos;t read the materials. <button type="button" onClick={data.onRetryRegister} className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11">Try again</button></p>
        ) : data.register === null ? (
          <p role="status" className="text-body text-[var(--color-text-muted)]">Reading the materials…</p>
        ) : !data.wos.length ? (
          <p className="text-body text-[var(--color-text-muted)]">This package has no work order number, so no materials are listed for it.</p>
        ) : !listed ? (
          <p className="text-body text-[var(--color-text-muted)]">No materials listed for {data.wos.length === 1 ? "this work order" : "these work orders"} yet.</p>
        ) : mats.map((m) => (
          <div key={m.wo} className="grid gap-0.5">
            <div className="text-body font-semibold text-[var(--color-text)] tabular-nums">{mats.length > 1 ? `WO ${m.wo}: ` : ""}{matsSummary(m)}</div>
            {m.lines.length > 0 && (
              <ul>
                {m.lines.map((l) => (
                  <li key={l.id} className="py-1.5 border-t border-[var(--color-border)] first:border-t-0">
                    <div className="text-body text-[var(--color-text)] [overflow-wrap:anywhere]">{l.qty && <span className="font-medium tabular-nums">{l.qty} </span>}{l.what}</div>
                    <div className="text-caption text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
                      {l.late ? <><span className="font-medium text-[var(--state-overdue-text)]">{l.late}</span> · {l.status}</> : [l.status, l.need].filter(Boolean).join(", ")}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {door(`/projects/${data.projectId}?tab=materials${data.wos[0] ? `&wo=${encodeURIComponent(data.wos[0])}` : ""}`, "the Materials tab", "Open the Materials tab")}
      </section>

      {/* ── The equipment: what else is on it, and what was done on it before ── */}
      <section data-lu="eq" className="grid gap-2">
        <h3 className={HEAD}>Equipment</h3>
        {eqWords
          ? <p className="text-body text-[var(--color-text)] [overflow-wrap:anywhere]">{eqWords}{category ? <span className="text-[var(--color-text-muted)]"> · {category}</span> : null}</p>
          : <p className="text-body text-[var(--color-text-muted)]">This work is on a whole unit, so there is no one piece of equipment to match.</p>}
        {asset === null && data.assetMissing && (data.onFileFailed
          // (A read that failed is never told as "not in the registry". Its
          // Try again is under Documents, the same read.)
          ? <p className="text-caption text-[var(--color-text-muted)]">Couldn&apos;t read the equipment registry, so its past jobs can&apos;t show. Try again under Documents.</p>
          : <p className="text-caption text-[var(--color-text-muted)]">{data.assetMissing} isn&apos;t in the equipment registry yet, so the app has no history for it.</p>)}
        {also.length > 0 ? (
          <div className="grid gap-1">
            <div className="text-body font-semibold text-[var(--color-text)]">Other work orders on {tag || "it"}</div>
            <ul className="grid gap-1">
              {also.map((a) => (
                <li key={a.wo} className="text-body text-[var(--color-text)] [overflow-wrap:anywhere]">
                  <span className="font-medium tabular-nums">{a.name}</span>{a.what && a.what !== a.name ? ` ${a.what}` : ""}<span className="text-caption text-[var(--color-text-muted)]"> · {a.status}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : data.scopeItems && first?.equipment ? (
          <p className="text-caption text-[var(--color-text-muted)]">No other work order in this project is on {tag || "it"}.</p>
        ) : null}
        {asset && (
          <div className="grid gap-1">
            <div className="text-body font-semibold text-[var(--color-text)]">Past jobs on {asset.tag}</div>
            <WorkHistoryPanel plain orgId={data.orgId} assetId={asset.id} code={asset.code} tag={asset.tag} unitCode={asset.unitCode} />
          </div>
        )}
        {asset && door(assetHref(asset), `${asset.tag}'s page`, <>Open {asset.tag}&apos;s page</>)}
      </section>

      {/* ── Step-outs already written: like equipment first ── */}
      {likes.length > 0 && (
        <section data-lu="so" className="grid gap-1">
          <h3 className={HEAD}>Step-outs already written</h3>
          <ul>
            {likes.map((x) => {
              const isOpen = state.open.has(x.key);
              const steps = x.stepOut.steps.filter((s) => s.task.trim());
              return (
                <li key={x.key} className="py-1.5 border-t border-[var(--color-border)] first:border-t-0">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-body font-medium text-[var(--color-text)] [overflow-wrap:anywhere]">{x.name}</div>
                      <div className="text-caption text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{[x.equipment !== x.name ? x.equipment : "", `${steps.length} step${steps.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</div>
                    </div>
                    <button type="button" aria-expanded={isOpen} onClick={() => state.toggle(x.key)} className={LINK}>{isOpen ? "Hide it" : "Read it"}<span className="sr-only">: {x.name}</span></button>
                  </div>
                  {isOpen && (
                    <ol className="mt-1 mb-1 grid gap-1.5">
                      {steps.map((s) => (
                        <li key={s.id} className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-body text-[var(--color-text)] [overflow-wrap:anywhere]">{s.task}</div>
                            <div className="text-caption text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
                              {[phase(s), isDecision(s) ? "A decision" : crewShown(s.crew, data.crafts).join(", "), !isDecision(s) && s.hours != null ? hoursWord(s.hours) : ""].filter(Boolean).join(" · ")}
                            </div>
                          </div>
                          {onUseStep && !isDecision(s) && <button type="button" onClick={() => onUseStep(s)} className={LINK}>Use this step<span className="sr-only">: {s.task}</span></button>}
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The one row that opens the column in a sheet, on a screen too narrow for
 *  it to stand beside the work: under the title, where it never scrolls away. */
export function LookUpRow({ onClick, second, className = "" }: { onClick: () => void; second: string; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-haspopup="dialog"
      className={`ui-press w-full min-h-11 py-1 flex items-center gap-2.5 rounded-lg text-left hover:bg-[var(--color-surface-2)] ${className}`}>
      <BookOpen aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-[var(--color-accent-text)]">Look up</span>
        <span className="block text-caption text-[var(--color-text-muted)] truncate">{second}</span>
      </span>
      <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
    </button>
  );
}

/** The column in a sheet (a phone, a narrow window): over the work, which
 *  stays as it was underneath. Done, Escape and Back close only the sheet. */
export function LookUpSheet({ onClose, subtitle = "Read only. Nothing here changes the package.", children }: { onClose: () => void; subtitle?: string; children: React.ReactNode }) {
  return (
    <Modal onClose={onClose} size="lg" zIndex={440} label="Look up">
      <ModalHeader icon={BookOpen} title="Look up" subtitle={subtitle} onClose={onClose} />
      <ModalBody className="grid grid-cols-[minmax(0,1fr)]">{children}</ModalBody>
      <ModalFooter><Button type="button" variant="secondary" onClick={onClose}>Done</Button></ModalFooter>
    </Modal>
  );
}
