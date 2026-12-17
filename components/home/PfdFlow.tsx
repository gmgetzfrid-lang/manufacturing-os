"use client";

// The unit's process flow, read off its PFD (Beta): the section on a
// unit's card on the site map, and the panel where people check it.
//
// A unit with a PFD on file asks whether to map it. The app reads the
// drawing on this device (lib/pfd: its lines, arrows, tags and normally
// closed valves) and the flow goes on the map behind a switch, labelled
// Unverified, until people check each claim against the drawing. Checking
// is for engineers, managers, admins and document control; everyone sees
// how far it has got and who can help.

import React from "react";
import Link from "next/link";
import { Check, CircleHelp, Route, X as XIcon, ChevronLeft, ChevronRight } from "lucide-react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { heroPrimary, heroQuiet } from "@/components/ui/PageHero";
import { appConfirm } from "@/components/providers/DialogProvider";
import { ProgressRing } from "@/components/ui/Rings";
import { StatusTag } from "@/components/cockpit/ui";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { friendlyError } from "@/lib/friendlyError";
import { pfdJobs, type PfdJobEnd } from "@/lib/pfd/readJob";
import type { PfdBookLink, PfdBookBypass, PfdSeen } from "@/lib/pfd/book";
import type { Box, Pt } from "@/lib/pfd/vectors";
import {
  PFD_CHECKERS, checkOrder, checkPfdItem, claimDoubt, claimWords, flowTally, freshPfd, flowTallyWords, pfdProgress, pfdsChecked, progressWords, removeUnitPfd, thingName, type FlowCtx,
  type PfdItemRow, type PfdVerdict, type UnitPfd,
} from "@/lib/pfdMaps";
import { listFilter } from "@/lib/fuzzySearch";

export interface PfdDocRef { id: string; label: string; title?: string | null; /** The revision on file now. */ rev?: string | null }

const caption = "text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]";
const linkBtn = "inline-flex items-center min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-link)] hover:underline";
/** Remove sits quiet beside Read again and only turns red under the pointer (A2). */
const removeLink = "inline-flex items-center min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:underline";

/** Beta, always beside the flow wherever it shows. */
export function BetaTag() {
  return <StatusTag tone="muted" className="shrink-0">Beta</StatusTag>;
}

/** Unverified until every claim is checked. */
export function CheckedTag({ pfd }: { pfd: UnitPfd | ReadonlyArray<UnitPfd> }) {
  return pfdsChecked(Array.isArray(pfd) ? pfd : [pfd as UnitPfd])
    ? <StatusTag tone="released" className="shrink-0">Checked</StatusTag>
    : <StatusTag tone="held" className="shrink-0">Unverified</StatusTag>;
}

/** The hover card's line for a unit (the map's meta). */
export function pfdHoverLine(pfds: UnitPfd[], docs: PfdDocRef[]): string | null {
  if (pfds.length) {
    const p = pfdProgress(pfds.flatMap((x) => x.items));
    const verified = pfdsChecked(pfds);
    return `Process flow (Beta): ${verified ? "checked" : `unverified, ${progressWords(p)}`}`;
  }
  if (docs.length) return `PFD on file (${docs[0].label}). Pick the unit to map its flow (Beta)`;
  return null;
}

function Switch({ on, onToggle, label, hint, disabled }: { on: boolean; onToggle: () => void; label: string; hint: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-disabled={disabled || undefined} onClick={disabled ? undefined : onToggle}
      className={`w-full -mx-2 px-2 flex items-start gap-2.5 py-2 min-h-11 rounded-lg text-left ${disabled ? "cursor-not-allowed" : "hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]"}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-[var(--color-text)]">{label}</span>
        <span className="block text-caption text-[var(--color-text-muted)]">{hint}</span>
      </span>
      <span aria-hidden className={`mt-0.5 shrink-0 w-9 h-5 rounded-full p-0.5 transition-colors motion-reduce:transition-none ${on ? "bg-[var(--color-main)]" : "bg-[var(--color-border-strong)]"} ${disabled ? "opacity-50" : ""}`}>
        <span className={`block w-4 h-4 rounded-full bg-[#fff] shadow-sm transition-transform motion-reduce:transition-none ${on ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

/** Something that failed, said in plain words, with a way to try again. */
type Failed = { what: string; error: unknown; again?: () => void };

/** The section on a unit's card. */
export function PfdFlowSection({ orgId, unitCode, docs, otherDocs, pfds, shown, onShown, canVerify, uid, userName, assetOf, flowCtx, onSaved, onRemoved }: {
  orgId: string; unitCode: string;
  /** The unit's documents that read as PFDs. */
  docs: PfdDocRef[];
  /** The unit's other drawings, to map one that isn't named as a PFD. */
  otherDocs: PfdDocRef[];
  pfds: UnitPfd[];
  shown: boolean; onShown: (on: boolean) => void;
  canVerify: boolean; uid: string | null; userName: string | null;
  /** Drawing thing key ("tag:E-101") to registry asset id. */
  assetOf: (pfd: UnitPfd) => Map<string, string>;
  /** What a read's flow is drawn with (lib/pfdMaps unitFlow). */
  flowCtx: (pfd: UnitPfd) => FlowCtx;
  onSaved: (pfd: UnitPfd) => void;
  onRemoved: (mapId: string) => void;
}) {
  // The read lives outside this card (lib/pfd/readJob): it carries on when
  // another unit is picked or the sheet is lowered, and shows here again.
  const jobs = React.useSyncExternalStore(pfdJobs.subscribe, pfdJobs.get, pfdJobs.none);
  const reading = jobs.job && jobs.job.orgId === orgId && jobs.job.unit === unitCode ? jobs.job : null;
  const other = jobs.job && !reading ? jobs.job : null;
  // This card takes the news and the store forgets it: the note lasts as
  // long as the card that showed it, not the whole visit.
  const news = jobs.ends.get(`${orgId}|${unitCode}`);
  const [told, setTold] = React.useState<PfdJobEnd | null>(null);
  React.useEffect(() => {
    if (!news) return;
    setTold(news);
    pfdJobs.clear(orgId, unitCode);
  }, [news, orgId, unitCode]);
  const end = news ?? told;
  const [local, setLocal] = React.useState<Failed | null>(null);
  const [checking, setChecking] = React.useState<{ pfd: UnitPfd; readOnly: boolean } | null>(null);
  const [picking, setPicking] = React.useState(false);

  const mapIt = (doc: PfdDocRef) => {
    if (!uid) return;
    setLocal(null);
    if (pfdJobs.start({ orgId, unit: unitCode, doc: { id: doc.id, label: doc.label }, userId: uid, userName })) setTold(null);
  };
  const said = end?.said ?? null;
  const failed: Failed | null = local ?? (end?.failed ? { what: "Couldn't map it.", error: end.failed.error, again: () => mapIt({ id: end.failed!.docId, label: end.failed!.label }) } : null);
  const setFailed = setLocal;
  /** Why a read can't start now: another unit's drawing is being read. */
  const busy = other ? `Reading ${other.label} now. One drawing at a time.` : null;

  if (!pfds.length && !docs.length && !otherDocs.length) return null;
  const all = pfds.flatMap((p) => p.items);
  const prog = pfdProgress(all);
  const mapped = new Set(pfds.map((p) => p.map.document_id));
  const unmapped = docs.filter((d) => !mapped.has(d.id));
  const tally = flowTally(pfds, flowCtx);
  const canDraw = tally.drawn >= 2;
  // Two short lines: what's drawn, then why the rest isn't.
  const tallyLines = flowTallyWords(tally).split(/ (?=Not drawn: )/);
  const docName = (id: string) => docs.find((d) => d.id === id)?.label ?? otherDocs.find((d) => d.id === id)?.label ?? "the PFD";

  /** Remove a drawing's map, once the shared confirm says yes. */
  const removeMap = async (p: UnitPfd) => {
    const n = p.items.length, c = p.items.filter((i) => i.verdict).length;
    const ok = await appConfirm({
      title: `Remove the map read from ${docName(p.map.document_id)}?`,
      message: `Its ${n.toLocaleString("en-US")} ${n === 1 ? "flow comes" : "flows come"} off the map${c ? `, with the ${c.toLocaleString("en-US")} ${c === 1 ? "check" : "checks"} made on ${n === 1 ? "it" : "them"}` : ""}. Flows already confirmed in the unit's process flow stay.`,
      confirmLabel: "Remove the map", cancelLabel: "Keep it", tone: "danger",
    });
    if (!ok) return;
    setFailed(null);
    try { await removeUnitPfd(p.map.id); onRemoved(p.map.id); } catch (e) { setFailed({ what: "Couldn't remove it.", error: e }); }
  };

  // No drawing reads as a PFD: one quiet way to map one anyway.
  if (!pfds.length && !unmapped.length && !reading) {
    return (
      <section aria-label="Process flow" className="mt-3 pt-3 border-t border-[var(--color-border)]">
        <div className="flex flex-wrap items-center gap-x-2">
          <button type="button" onClick={() => setPicking(true)} disabled={!!busy} className={`${linkBtn} gap-1.5 disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed`}>
            <Route aria-hidden className="w-4 h-4" /> Map its PFD&apos;s flow
          </button>
          <BetaTag />
        </div>
        {busy && <p className="text-caption text-[var(--color-text-muted)]">{busy}</p>}
        {said && <p role="status" className="mt-2 text-body text-[var(--color-text)] break-words">{said}</p>}
        {failed && <ErrorNote compact className="mt-2" title={failed.what} next={friendlyError(failed.error)} onRetry={failed.again} />}
        {picking && <PfdDocPicker docs={otherDocs} onPick={(d) => { setPicking(false); mapIt(d); }} onClose={() => setPicking(false)} />}
      </section>
    );
  }

  return (
    <section aria-label="Process flow" className="mt-3 pt-3 border-t border-[var(--color-border)]">
      <div className="flex flex-wrap items-center gap-1.5">
        <Route aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
        <p className={caption}>Process flow</p>
        <BetaTag />
        {pfds.length > 0 && <CheckedTag pfd={pfds} />}
      </div>

      {reading ? (
        <div className="mt-2" aria-live="polite">
          <p className="text-body text-[var(--color-text)]">{reading.words}…</p>
          <div className="mt-1.5 h-1.5 rounded-full bg-[var(--color-surface-2)] overflow-hidden">
            <div className="h-full rounded-full bg-[var(--color-main)] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${Math.round(reading.share * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-caption text-[var(--color-text-muted)]">{reading.saving ? "Almost done." : "About a minute for a five-sheet PFD. It carries on if you look at something else."}</p>
          {/* Nothing to stop once the read is being saved. */}
          {!reading.saving && <button type="button" onClick={() => pfdJobs.stop()} className={`${heroQuiet} mt-2`}>Stop reading</button>}
        </div>
      ) : pfds.length === 0 ? (
        <div className="mt-2">
          {unmapped.length > 0 ? (
            <>
              <p className="text-body text-[var(--color-text)] break-words">
                {unmapped[0].label} is this unit&apos;s PFD. Map its flow on the graph?
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => mapIt(unmapped[0])} disabled={!uid || !!busy} className={heroPrimary}>Map the PFD</button>
                {unmapped.length > 1 && unmapped.slice(1, 3).map((d) => (
                  <button key={d.id} type="button" onClick={() => mapIt(d)} disabled={!uid || !!busy} className={heroQuiet}>Map {d.label}</button>
                ))}
              </div>
              {busy && <p className="mt-1.5 text-caption text-[var(--color-text-muted)]">{busy}</p>}
            </>
          ) : null}
          <p className="mt-2 text-caption text-[var(--color-text-muted)]">
            Beta. The app reads the drawing&apos;s lines, arrows and tags here on this device. The flow stays on a switch, labelled Unverified, until people check it against the drawing.
          </p>
          {otherDocs.length > 0 && !busy && <button type="button" onClick={() => setPicking(true)} className={`${linkBtn} mt-1`}>Map another of its drawings</button>}
        </div>
      ) : (
        <div className="mt-1">
          {/* Fewer than two lines between registry equipment: nothing can be
              laid out, so the switch says so instead of looking on. */}
          <Switch on={shown && canDraw} disabled={!canDraw} onToggle={() => onShown(!shown)} label="Show the flow on the map"
            hint={canDraw ? (
              <>{tallyLines[0]}{tallyLines[1] && <span className="block">{tallyLines[1]}</span>}</>
            ) : (
              <>Nothing to draw yet: {tally.drawn === 1 ? "only 1 line" : "no line"} of the {tally.links.toLocaleString("en-US")} read can be placed on the map.{tallyLines[1] && <span className="block">{tallyLines[1]}</span>}</>
            )} />
          {!canDraw && <Link href="/assets" className={linkBtn}>Add its equipment in Operating areas</Link>}
          <div className="mt-1 flex items-center gap-3">
            <ProgressRing value={prog.checked} max={prog.total} size={40} stroke={4} label={`${progressWords(prog)}`} />
            <p className="min-w-0 text-body text-[var(--color-text)]">
              {progressWords(prog)}
              {prog.wrong > 0 && <span className="text-[var(--color-text-muted)]"> · {prog.wrong.toLocaleString("en-US")} found wrong</span>}
            </p>
          </div>
          {prog.checked < prog.total && (canVerify ? (
            <div className="mt-2">
              <p className="text-body text-[var(--color-text)]">Do you want to help check it? Each flow takes a few seconds against the drawing.</p>
              <button type="button" onClick={() => setChecking({ pfd: pfds.find((p) => p.items.some((i) => !i.verdict)) ?? pfds[0], readOnly: false })} className={`${heroPrimary} mt-2`}>Help check</button>
            </div>
          ) : (
            <p className="mt-2 text-body text-[var(--color-text-muted)]">{PFD_CHECKERS} check it against the drawing.</p>
          ))}
          {canVerify && unmapped.length > 0 && !busy && <button type="button" onClick={() => mapIt(unmapped[0])} className={`${linkBtn} mt-1`}>Map {unmapped[0].label}</button>}
          {/* One row per drawing read: what it is, then its own actions. */}
          <ul className="mt-1">
            {pfds.map((p) => {
              const name = docName(p.map.document_id);
              const d = [...docs, ...otherDocs].find((x) => x.id === p.map.document_id);
              return (
                <li key={p.map.id} className="pt-1">
                  <p className="text-caption text-[var(--color-text-muted)] break-words">
                    Read from <span className="font-medium text-[var(--color-text)]">{name}</span>{p.map.revision ? ` Rev ${p.map.revision}` : ""}
                    {p.map.created_by_name ? ` by ${p.map.created_by_name}` : ""}, {new Date(p.map.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
                  </p>
                  {/* The document moved on: the map still shows the older read. */}
                  {p.moved && (
                    <p className="text-caption text-[var(--color-text)] break-words">
                      {d?.rev ? `Rev ${d.rev} is on file now.` : "A newer revision is on file now."} This was read from {p.map.revision ? `Rev ${p.map.revision}` : "an older one"}.{canVerify ? " Read it again to map the new one." : ""}
                    </p>
                  )}
                  {(p.map.book.sheetsInFile ?? 0) > p.map.book.pages && (
                    <p className="text-caption text-[var(--color-text)] break-words">
                      Read sheets 1 to {p.map.book.pages.toLocaleString("en-US")} of {p.map.book.sheetsInFile!.toLocaleString("en-US")}. {(p.map.book.sheetsInFile! - p.map.book.pages).toLocaleString("en-US")} not read.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-4">
                    <button type="button" onClick={() => setChecking({ pfd: p, readOnly: !canVerify })} className={linkBtn} aria-label={`See every flow read from ${name}`}>See every flow</button>
                    {canVerify && d && !busy && <button type="button" onClick={() => mapIt(d)} className={linkBtn} aria-label={`Read ${name} again`}>Read again</button>}
                    {canVerify && <button type="button" onClick={() => void removeMap(p)} className={removeLink} aria-label={`Remove the map read from ${name}`}>Remove</button>}
                  </div>
                </li>
              );
            })}
          </ul>
          {!canVerify && <p className="mt-1 text-caption text-[var(--color-text-muted)]">{PFD_CHECKERS} can read it again or remove it.</p>}
        </div>
      )}
      {said && <p role="status" className="mt-2 text-body text-[var(--color-text)] break-words">{said}</p>}
        {failed && <ErrorNote compact className="mt-2" title={failed.what} next={friendlyError(failed.error)} onRetry={failed.again} />}

      {checking && (
        <PfdCheck pfd={pfds.find((p) => p.map.id === checking.pfd.map.id) ?? checking.pfd} readOnly={checking.readOnly}
          docLabel={[...docs, ...otherDocs].find((d) => d.id === checking.pfd.map.document_id)?.label ?? "the PFD"}
          assetOf={assetOf(checking.pfd)} uid={uid} userName={userName}
          onChange={onSaved} onClose={() => setChecking(null)} />
      )}
      {picking && (
        <PfdDocPicker docs={otherDocs} onPick={(d) => { setPicking(false); mapIt(d); }} onClose={() => setPicking(false)} />
      )}
    </section>
  );
}

/** Pick one of the unit's drawings to map. */
function PfdDocPicker({ docs, onPick, onClose }: { docs: PfdDocRef[]; onPick: (d: PfdDocRef) => void; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  // A tag in a drawing's number or title is found however it's typed ("v4" is V-4).
  const holds = listFilter(q);
  const found = docs.filter((d) => holds(`${d.label} ${d.title ?? ""}`));
  const shown = found.slice(0, 60);
  return (
    <Modal onClose={onClose} size="md" label="Map one of the unit's drawings">
      <ModalHeader title="Map one of its drawings" subtitle="Beta. Pick the unit's process flow diagram." onClose={onClose} />
      <ModalBody>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a drawing" aria-label="Find a drawing"
          className="w-full h-10 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-body pointer-coarse:text-[16px] text-[var(--color-text)]" />
        <ul className="mt-2">
          {shown.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => onPick(d)} className="w-full text-left px-2 py-2 min-h-11 rounded-lg hover:bg-[var(--color-surface-2)]">
                <span className="block text-body font-medium text-[var(--color-text)] break-words">{d.label}</span>
                {d.title && <span className="block text-caption text-[var(--color-text-muted)] break-words">{d.title}</span>}
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-2 py-2 text-body text-[var(--color-text-muted)]">No drawing matches.</li>}
        </ul>
        {found.length > shown.length && (
          <p className="mt-1 px-2 text-caption text-[var(--color-text-muted)]">{shown.length.toLocaleString("en-US")} of {found.length.toLocaleString("en-US")} shown. Type to narrow.</p>
        )}
      </ModalBody>
    </Modal>
  );
}

// ─── Checking ───────────────────────────────────────────────────────────────

/** Where a claim was seen, with room around it. */
function cropFor(seen: PfdSeen, size: [number, number] | undefined): Box {
  const [x0, y0, x1, y1] = seen.box;
  const padX = Math.max(30, (90 - (x1 - x0)) / 2), padY = Math.max(24, (70 - (y1 - y0)) / 2);
  const W = size?.[0] ?? 1224, H = size?.[1] ?? 792;
  return [Math.max(0, x0 - padX), Math.max(0, y0 - padY), Math.min(W, x1 + padX), Math.min(H, y1 + padY)];
}

/** The path's two ends, the one nearest the "from" thing first. */
function pathEnds(path: Array<[Pt, Pt]>, near: Box | null): [Pt, Pt] | null {
  if (!path.length) return null;
  const k = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  const deg = new Map<string, { p: Pt; n: number }>();
  for (const [a, b] of path) for (const p of [a, b]) { const e = deg.get(k(p)) ?? { p, n: 0 }; e.n++; deg.set(k(p), e); }
  const ends = [...deg.values()].filter((e) => e.n === 1).map((e) => e.p);
  const [a, b] = ends.length >= 2 ? [ends[0], ends[ends.length - 1]] : [path[0][0], path[path.length - 1][1]];
  if (!near) return [a, b];
  const d = (p: Pt) => Math.hypot(Math.max(near[0] - p[0], 0, p[0] - near[2]), Math.max(near[1] - p[1], 0, p[1] - near[3]));
  return d(a) <= d(b) ? [a, b] : [b, a];
}

function SheetPart({ docId, versionId, seen, size, fromBox, toLabel, fromLabel }: {
  docId: string; versionId: string | null; seen: PfdSeen; size?: [number, number]; fromBox: Box | null; fromLabel: string; toLabel: string;
}) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  // What the canvas shows now: the claim it was drawn for goes with it, so
  // the marks over the drawing always match the picture under them. The
  // last piece stays up (dimmed) while the next one draws: no blank, no jump.
  const [drawn, setDrawn] = React.useState<{ scale: number; box: Box; wide: boolean; tall: boolean; seen: PfdSeen; fromBox: Box | null; to: [number, number] } | null>(null);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [tries, setTries] = React.useState(0);
  React.useEffect(() => {
    const sig: { cancelled: boolean; stop?: () => void } = { cancelled: false };
    setFailed(null);
    void (async () => {
      try {
        const { openPfdSheets, drawSheetPart, sheetSize } = await import("@/lib/pfd/sheet");
        const doc = await openPfdSheets(docId, versionId);
        if (sig.cancelled || !canvas.current || !wrap.current) return;
        // The sheet's own size when the map has none saved (a full-size
        // sheet is far bigger than the 17 x 11 once assumed).
        const box = cropFor(seen, size ?? await sheetSize(doc, seen.page).catch(() => undefined));
        if (sig.cancelled || !canvas.current || !wrap.current) return;
        const width = wrap.current.clientWidth || 300, height = wrap.current.clientHeight || 420;
        // Never under twice size, so the drawing's lettering reads (rule
        // S8): a long or tall line runs past the edge and scrolls, from
        // where it starts.
        const bw = box[2] - box[0], bh = box[3] - box[1];
        const scale = Math.max(2, Math.min(6, height / bh, Math.max(width / bw, 2)));
        if (!(await drawSheetPart(doc, seen.page, box, scale, canvas.current, sig))) return;
        const wide = bw * scale > width + 2, tall = bh * scale > height + 2;
        // Where the line starts. The stage scrolls there once the canvas is
        // on screen (the layout effect below): a hidden canvas has no room.
        const start = seen.path ? pathEnds(seen.path, fromBox)?.[0] : null;
        setDrawn({ scale, box, wide, tall, seen, fromBox, to: [
          wide ? Math.max(0, ((start?.[0] ?? box[0]) - box[0]) * scale - 48) : 0,
          tall ? Math.max(0, ((start?.[1] ?? box[1]) - box[1]) * scale - 48) : 0,
        ] });
      } catch (e) { if (!sig.cancelled) setFailed(e ?? new Error("")); }
    })();
    return () => { sig.cancelled = true; sig.stop?.(); };
  }, [docId, versionId, seen, size, fromBox, tries]);
  React.useLayoutEffect(() => {
    if (!drawn || !wrap.current) return;
    wrap.current.scrollLeft = drawn.to[0];
    wrap.current.scrollTop = drawn.to[1];
  }, [drawn]);
  const ok = drawn;
  const fresh = !!ok && ok.seen === seen;
  const at = ok?.seen ?? seen;
  const X = (x: number) => (ok ? (x - ok.box[0]) * ok.scale : 0), Y = (y: number) => (ok ? (y - ok.box[1]) * ok.scale : 0);
  const ends = at.path ? pathEnds(at.path, ok?.fromBox ?? fromBox) : null;
  const again = () => { void import("@/lib/pfd/sheet").then((m) => { m.closePfdSheets(); setTries((n) => n + 1); }); };
  return (
    <>
    {/* The paper is white in both themes (bg-white turns dark at night),
        at one height so the buttons under it never move between claims. */}
    <div ref={wrap} data-pfd-stage role="img" tabIndex={0} aria-busy={!fresh && !failed}
      aria-label={`The drawing where the flow from ${fromLabel} to ${toLabel} was read. Scroll to follow the line.`}
      className="flex w-full h-[min(26.25rem,46dvh)] rounded-lg border border-[var(--color-border)] bg-[#fff] overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-ring)]">
      {failed ? (
        <div className="m-auto px-4 py-3 text-center">
          {(failed as Error)?.name === "PfdProblem"
            ? <p className="text-body text-[#374151]">{(failed as Error).message}</p>
            : <>
                <p className="text-body text-[#374151]">Couldn&apos;t open the drawing. {friendlyError(failed)}</p>
                <button type="button" onClick={again} className="mt-1 inline-flex items-center min-h-11 px-2 text-body font-medium text-[#0a4bce] hover:underline">Try again</button>
              </>}
        </div>
      ) : !ok && <div className="m-auto text-body text-[#6b7280]">Opening the drawing…</div>}
      <div className={`relative w-max shrink-0 m-auto transition-opacity duration-150 motion-reduce:transition-none ${failed ? "hidden" : fresh ? "" : "opacity-50"}`}>
      <canvas ref={canvas} className={`block ${ok ? "" : "hidden"}`} />
      {ok && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${(ok.box[2] - ok.box[0]) * ok.scale} ${(ok.box[3] - ok.box[1]) * ok.scale}`} preserveAspectRatio="xMinYMin meet" aria-hidden>
          {at.path ? (
            <>
              {at.path.map(([a, b], i) => <line key={i} x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} stroke="var(--mark-on-paper)" strokeOpacity={0.5} strokeWidth={7} strokeLinecap="round" />)}
              {ends && (
                <>
                  <circle cx={X(ends[0][0])} cy={Y(ends[0][1])} r={7} fill="var(--mark-on-paper)" />
                  <circle cx={X(ends[1][0])} cy={Y(ends[1][1])} r={7} fill="#ffffff" stroke="var(--mark-on-paper)" strokeWidth={4} />
                  {[[ends[0], "From"], [ends[1], "To"]].map(([p, t], i) => (
                    <text key={i} x={X((p as Pt)[0]) + 10} y={Y((p as Pt)[1]) - 10} fontSize={13} fontWeight={600} fill="#111827" stroke="#ffffff" strokeWidth={4} paintOrder="stroke">{t as string}</text>
                  ))}
                </>
              )}
            </>
          ) : (
            <rect x={X(at.box[0]) - 6} y={Y(at.box[1]) - 6} width={(at.box[2] - at.box[0]) * ok.scale + 12} height={(at.box[3] - at.box[1]) * ok.scale + 12}
              fill="none" stroke="var(--mark-on-paper)" strokeWidth={4} rx={6} />
          )}
        </svg>
      )}
      </div>
    </div>
    {ok && (ok.wide || ok.tall) && !failed && <p className="mt-1 text-caption text-[var(--color-text-muted)]">{ok.wide && ok.tall ? "Swipe to follow the line." : ok.wide ? "Swipe sideways to follow the line." : "Swipe up and down to follow the line."}</p>}
    </>
  );
}

/** Check the read, claim by claim, against the drawing. */
export function PfdCheck({ pfd, readOnly, docLabel, assetOf, uid, userName, onChange, onClose }: {
  pfd: UnitPfd; readOnly: boolean; docLabel: string; assetOf: Map<string, string>;
  uid: string | null; userName: string | null;
  onChange: (pfd: UnitPfd) => void; onClose: () => void;
}) {
  // The order is set when the panel opens, so it doesn't jump as you go.
  const [order] = React.useState(() => checkOrder(pfd.items).map((i) => i.id));
  const [at, setAt] = React.useState(0);
  const [wrongFor, setWrongFor] = React.useState<string | null>(null);
  /** A checked claim being judged again (Change). */
  const [redo, setRedo] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<PfdVerdict | null>(null);
  const [err, setErr] = React.useState<unknown>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  /** The revision on file now, when this was read from an older one. */
  const [newer, setNewer] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => () => { void import("@/lib/pfd/sheet").then((m) => m.closePfdSheets()); }, []);
  // What other people checked since this tab read the map.
  const latest = React.useRef({ pfd, onChange });
  React.useEffect(() => { latest.current = { pfd, onChange }; });
  React.useEffect(() => {
    let live = true;
    void freshPfd(latest.current.pfd).then((p) => {
      const cur = latest.current.pfd;
      const same = p.items.length === cur.items.length && p.items.every((i, k) => i.id === cur.items[k].id && i.verdict === cur.items[k].verdict && i.note === cur.items[k].note);
      if (live && !same) latest.current.onChange({ ...cur, items: p.items });
    }, () => undefined);
    return () => { live = false; };
  }, []);
  const item = pfd.items.find((i) => i.id === order[at]) ?? null;
  const showing = React.useRef<string | null>(null);
  React.useEffect(() => { showing.current = item?.id ?? null; });
  const prog = pfdProgress(pfd.items);
  const book = pfd.map.book;
  const seen = item ? ((item.data as PfdBookLink | PfdBookBypass).seen?.[0] ?? null) : null;
  const sheetSize = seen ? book.sizes?.[seen.page] : undefined;
  const link = item?.kind === "link" ? (item.data as PfdBookLink) : null;
  const fromThing = link ? book.things.find((t) => t.key === link.from) : null;
  const fromBox = fromThing?.seen.find((s) => s.page === seen?.page)?.box ?? null;
  const hasSeen = !!seen;
  React.useEffect(() => {
    if (!hasSeen) return;
    let live = true;
    void import("@/lib/pfd/sheet").then(async (m) => {
      await m.openPfdSheets(pfd.map.document_id, pfd.map.version_id).catch(() => undefined);
      const f = await m.openPfdFile()?.catch(() => null);
      if (live && f) setNewer(f.newer);
    });
    return () => { live = false; };
  }, [hasSeen, pfd.map.document_id, pfd.map.version_id]);

  const isOpen = (items: ReadonlyArray<PfdItemRow>, k: number) => !items.find((i) => i.id === order[k])?.verdict;
  /** On to the next claim still open: ahead first, then back round to any
   *  skipped earlier. `stay`: with none left, stay here (the last one). */
  const next = (items: ReadonlyArray<PfdItemRow> = pfd.items, stay = false) => {
    setWrongFor(null); setRedo(null); setNote(""); setErr(null);
    setAt((a) => {
      for (let k = a + 1; k < order.length; k++) if (isOpen(items, k)) return k;
      for (let k = 0; k < a; k++) if (isOpen(items, k)) return k;
      return stay ? a : Math.min(order.length - 1, a + 1);
    });
  };
  const back = () => { setWrongFor(null); setRedo(null); setNote(""); setErr(null); setSaid(null); setAt((a) => Math.max(0, a - 1)); };

  const say = async (verdict: PfdVerdict, why: string | null) => {
    if (!item || !uid || busy) return;
    const id = item.id;
    setBusy(verdict); setErr(null); setSaid(null);
    try {
      const { said: told, ...out } = await checkPfdItem(pfd, item, verdict, why, { userId: uid, userName, docName: docLabel, assetOf: (k) => assetOf.get(k) ?? null });
      onChange(out);
      // Only when the claim just judged is still the one in view.
      if (showing.current === id) {
        if (told) { setSaid(told); setWrongFor(null); setRedo(null); setNote(""); }
        else next(out.items, true);
      }
    } catch (e) { setErr(e ?? new Error("")); }
    finally { setBusy(null); }
  };

  const allDone = prog.total > 0 && prog.checked === prog.total;
  const judging = !readOnly && !!item && (!allDone || redo === item.id) && !(item.verdict && redo !== item.id && said);
  const skipped = order.reduce((n, _id, k) => n + (k < at && isOpen(pfd.items, k) ? 1 : 0), 0);
  const act = React.useRef({ say, next, back, judging, busy, item, wrongFor });
  React.useEffect(() => { act.current = { say, next, back, judging, busy, item, wrongFor }; });
  React.useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      const a = act.current;
      // A letter alone, pressed once: Ctrl+R / Cmd+R is the browser's reload
      // (never a "Right" under someone's name), and a held key repeats.
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      // Nothing moves while a verdict is being saved, or the note is open.
      if (a.busy || a.wrongFor) return;
      const arrow = e.key === "ArrowRight" || e.key === "ArrowLeft";
      // On the drawing, the arrows scroll it.
      if (arrow && t?.closest?.("[data-pfd-stage]")) return;
      if (e.key === "r" || e.key === "R") { if (a.judging) { e.preventDefault(); void a.say("right", null); } }
      else if (e.key === "w" || e.key === "W") { if (a.judging) { e.preventDefault(); setWrongFor(a.item?.id ?? null); } }
      else if (e.key === "s" || e.key === "S" || e.key === "ArrowRight") { e.preventDefault(); setSaid(null); a.next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); a.back(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readOnly]);

  const doubt = item ? claimDoubt(item) : null;
  const key = (k: string) => <kbd aria-hidden className="hidden sm:pointer-fine:inline font-sans text-caption font-normal opacity-60">{k}</kbd>;
  return (
    <Modal onClose={onClose} size="xl" label="Check the process flow" zIndex={420}>
      <ModalHeader title={readOnly ? "The process flow" : "Check the process flow"}
        subtitle={<span className="inline-flex flex-wrap items-center gap-1.5"><BetaTag /><CheckedTag pfd={pfd} /><span>{docLabel}{pfd.map.revision ? ` Rev ${pfd.map.revision}` : ""} · {progressWords(prog)}</span></span>}
        onClose={onClose} />
      <ModalBody>
        {item ? (
          <>
            {newer !== undefined && (
              <p className="mb-2 flex items-start gap-1.5 text-body text-[var(--color-text)]">
                <CircleHelp aria-hidden className="mt-0.5 w-4 h-4 shrink-0 text-[var(--state-held)]" />
                <span>{newer ? `Rev ${newer} is on file now. ` : "A newer revision is on file now. "}This was read from {pfd.map.revision ? `Rev ${pfd.map.revision}` : "an older one"}, shown here. Read the drawing again to check the new one.</span>
              </p>
            )}
            <div className="flex items-start gap-2">
              <p aria-live="polite" className="min-w-0 flex-1 font-display text-reading font-semibold text-[var(--color-text)] break-words">{claimWords(book, item)}</p>
              <span className="shrink-0 text-caption tabular-nums text-[var(--color-text-muted)] pt-1">{(at + 1).toLocaleString("en-US")} of {order.length.toLocaleString("en-US")}</span>
            </div>
            <p className="mt-0.5 text-body text-[var(--color-text-muted)]">
              Sheet {seen?.page ?? "?"}
              {item.verdict && <> · {item.verdict === "right" ? "checked right" : "checked wrong"}{item.checked_by_name ? ` by ${item.checked_by_name}` : ""}{item.note ? `: ${item.note}` : ""}</>}
              {item.verdict && !readOnly && !judging && !busy && wrongFor !== item.id && (
                <> · <button type="button" onClick={() => { setSaid(null); setRedo(item.id); }} className="inline-flex items-center min-h-8 pointer-coarse:min-h-11 font-medium text-[var(--color-link)] hover:underline">Change</button></>
              )}
            </p>
            {doubt && <p className="mt-1 flex items-start gap-1.5 text-body text-[var(--color-text)]"><CircleHelp aria-hidden className="mt-0.5 w-4 h-4 shrink-0 text-[var(--state-held)]" />{doubt}</p>}
            <div className="mt-3">
              {seen && <SheetPart docId={pfd.map.document_id} versionId={pfd.map.version_id} seen={seen} size={sheetSize} fromBox={fromBox}
                fromLabel={link ? thingName(book, link.from) : ""} toLabel={link ? thingName(book, link.to) : ""} />}
            </div>
            {!readOnly && <p className="mt-2 text-caption text-[var(--color-text-muted)]">The highlighted line is what the app read: solid dot where it starts, open dot where it ends. Right if the drawing shows that flow.</p>}
            {wrongFor === item.id && (
              <div className="mt-3">
                <label htmlFor="pfd-wrong-note" className="block text-body font-medium text-[var(--color-text)]">What&apos;s wrong? (optional)</label>
                <input id="pfd-wrong-note" autoFocus value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat) void say("wrong", note); }}
                  placeholder="It flows the other way, or goes to E-103"
                  className="mt-1 w-full h-10 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-body pointer-coarse:text-[16px] text-[var(--color-text)]" />
              </div>
            )}
            {err != null && <ErrorNote compact className="mt-2" title="That wasn't saved." next={friendlyError(err)} />}
            {said && <p role="status" className="mt-2 text-body text-[var(--color-text)] break-words">{said}</p>}
            {!readOnly && !allDone && skipped > 0 && at === order.length - 1 && (
              <p className="mt-2 text-body text-[var(--color-text-muted)]">{skipped.toLocaleString("en-US")} skipped. Skip goes back to {skipped === 1 ? "it" : "the first"}.</p>
            )}
            {allDone && !readOnly && <p role="status" className="mt-3 flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]"><Check aria-hidden className="w-4 h-4 text-[var(--state-released)]" />Every flow is checked. Thank you.</p>}
          </>
        ) : <p className="text-body text-[var(--color-text-muted)]">Nothing to check.</p>}
      </ModalBody>
      <ModalFooter className="flex-wrap">
        <button type="button" onClick={back} disabled={at === 0 || !!busy} aria-label="Back" title="Back"
          className={`${heroQuiet} min-w-11 px-2.5 mr-auto`}><ChevronLeft aria-hidden className="w-4 h-4" /></button>
        {!item ? (
          <button type="button" onClick={onClose} className={heroQuiet}>Close</button>
        ) : wrongFor === item.id ? (
          <>
            <button type="button" onClick={() => setWrongFor(null)} disabled={!!busy} className={heroQuiet}>Cancel</button>
            <button type="button" onClick={() => void say("wrong", note)} disabled={!!busy} aria-busy={busy === "wrong"} className={heroPrimary}>{busy === "wrong" ? "Saving…" : "Mark wrong"}</button>
          </>
        ) : judging ? (
          <>
            <button type="button" onClick={() => { setSaid(null); next(); }} disabled={!!busy} className={heroQuiet}>Skip{key("S")}</button>
            <button type="button" onClick={() => setWrongFor(item.id)} disabled={!!busy} className={heroQuiet}><XIcon aria-hidden className="w-4 h-4" />Wrong{key("W")}</button>
            <button type="button" onClick={() => void say("right", null)} disabled={!!busy} aria-busy={busy === "right"} className={`${heroPrimary} min-w-[6.5rem]`}>
              {busy === "right" ? "Saving…" : <><Check aria-hidden className="w-4 h-4" />Right{key("R")}</>}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => { setSaid(null); setRedo(null); setAt((a) => Math.min(order.length - 1, a + 1)); }} disabled={at >= order.length - 1} className={heroQuiet}>Next <ChevronRight aria-hidden className="w-4 h-4" /></button>
            {/* The one main button: Right while checking, Done at the end. */}
            {!readOnly && (allDone ? <button type="button" onClick={onClose} className={heroPrimary}>Done</button>
              : <button type="button" onClick={() => { setSaid(null); next(); }} className={heroPrimary}>Next to check</button>)}
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}

export type { PfdItemRow };
