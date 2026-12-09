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
import { Check, CircleHelp, Route, X as XIcon, ChevronLeft, ChevronRight, Box as BoxIcon } from "lucide-react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { heroPrimary, heroQuiet } from "@/components/ui/PageHero";
import { btnDanger } from "@/components/admin/kit";
import { ProgressRing } from "@/components/ui/Rings";
import { StatusTag } from "@/components/cockpit/ui";
import type { PfdBookLink, PfdBookBypass, PfdSeen } from "@/lib/pfd/book";
import type { FlowViewLine, FlowViewPiece } from "@/components/graph/FlowView3D";
import type { FlowHint } from "@/lib/flowLayout";
import type { Box, Pt } from "@/lib/pfd/vectors";
import {
  PFD_CHECKERS, checkOrder, checkPfdItem, claimDoubt, claimWords, flowTally, flowTallyWords, pfdProgress, progressWords, removeUnitPfd, saveUnitPfd, thingName,
  type PfdItemRow, type PfdVerdict, type UnitPfd,
} from "@/lib/pfdMaps";

export interface PfdDocRef { id: string; label: string; title?: string | null }

const FlowView3D = React.lazy(() => import("@/components/graph/FlowView3D"));

const caption = "text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]";
const linkBtn = "inline-flex items-center min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-link)] hover:underline";
/** Remove sits quiet beside Read again and only turns red under the pointer (A2). */
const removeLink = "inline-flex items-center min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:underline";

/** Beta, always beside the flow wherever it shows. */
export function BetaTag() {
  return <StatusTag tone="muted" className="shrink-0">Beta</StatusTag>;
}

/** Unverified until every claim is checked. */
export function CheckedTag({ pfd }: { pfd: UnitPfd }) {
  return pfd.map.status === "verified"
    ? <StatusTag tone="released" className="shrink-0">Checked</StatusTag>
    : <StatusTag tone="held" className="shrink-0">Unverified</StatusTag>;
}

/** The hover card's line for a unit (the map's meta). */
export function pfdHoverLine(pfds: UnitPfd[], docs: PfdDocRef[]): string | null {
  if (pfds.length) {
    const p = pfdProgress(pfds.flatMap((x) => x.items));
    const verified = pfds.every((x) => x.map.status === "verified");
    return `Process flow (Beta): ${verified ? "checked" : `unverified, ${progressWords(p)}`}`;
  }
  if (docs.length) return `PFD on file (${docs[0].label}). Pick the unit to map its flow (Beta)`;
  return null;
}

function Switch({ on, onToggle, label, hint }: { on: boolean; onToggle: () => void; label: string; hint: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onToggle}
      className="w-full -mx-2 px-2 flex items-start gap-2.5 py-2 min-h-11 rounded-lg text-left hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-[var(--color-text)]">{label}</span>
        <span className="block text-caption text-[var(--color-text-muted)]">{hint}</span>
      </span>
      <span aria-hidden className={`mt-0.5 shrink-0 w-9 h-5 rounded-full p-0.5 transition-colors ${on ? "bg-[var(--color-text)]" : "bg-[var(--color-border-strong)]"}`}>
        <span className={`block w-4 h-4 rounded-full bg-[var(--color-surface)] transition-transform ${on ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

type Reading = { docId: string; share: number; words: string; ctl: AbortController };

/** The section on a unit's card. */
export function PfdFlowSection({ orgId, unitCode, unitLabel, docs, otherDocs, pfds, shown, onShown, canVerify, uid, userName, assetOf, own, lines, pieceOf, dark, reduced, onOpenRecord, onSaved, onRemoved }: {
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
  /** The unit's own equipment (registry ids). */
  own: ReadonlySet<string>;
  /** The unit's name ("Crude Unit"). */
  unitLabel: string;
  /** The unit's flows (record ids at each end), for the 3D view. */
  lines: ReadonlyArray<FlowViewLine & { at?: { a?: readonly [number, number, number]; b?: readonly [number, number, number] } }>;
  /** What a record is: its tag, name and symbol. */
  pieceOf: (id: string) => FlowViewPiece | null;
  dark: boolean;
  reduced: boolean;
  /** Open a record's own page. */
  onOpenRecord: (id: string) => void;
  onSaved: (pfd: UnitPfd) => void;
  onRemoved: (mapId: string) => void;
}) {
  const [reading, setReading] = React.useState<Reading | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState<{ pfd: UnitPfd; readOnly: boolean } | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [removing, setRemoving] = React.useState<UnitPfd | null>(null);
  const [view3d, setView3d] = React.useState(false);
  // A read in progress stops when the card closes (not when it moves on).
  const running = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => running.current?.abort(), []);

  const mapIt = async (doc: PfdDocRef) => {
    if (!uid) return;
    running.current?.abort();
    const ctl = new AbortController();
    running.current = ctl;
    setSaid(null);
    setReading({ docId: doc.id, share: 0, words: "Opening the drawing", ctl });
    try {
      const { loadPfdFile } = await import("@/lib/pfd/sheet");
      const { readPfd } = await import("@/lib/pfd/run");
      const file = await loadPfdFile(doc.id);
      const book = await readPfd(file.bytes, (p) => {
        setReading((r) => r && r.ctl === ctl ? { ...r, share: p.share, words: `Reading sheet ${p.page} of ${p.pages}` } : r);
      }, ctl.signal);
      if (!book.links.length) {
        setSaid(`No flows found on ${file.label}. The app reads PDFs drawn in CAD; a scanned drawing can't be read yet.`);
        return;
      }
      setReading((r) => r && r.ctl === ctl ? { ...r, share: 1, words: "Saving" } : r);
      const saved = await saveUnitPfd({ orgId, unitCode, documentId: doc.id, versionId: file.versionId, revision: file.revision, book, userId: uid, userName });
      onSaved(saved);
      onShown(true);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") setSaid("Stopped. Nothing was saved.");
      else setSaid(`Couldn't map it: ${(e as Error)?.message ?? "something went wrong"}.`);
    } finally {
      setReading((r) => (r?.ctl === ctl ? null : r));
      if (running.current === ctl) running.current = null;
    }
  };

  if (!pfds.length && !docs.length && !otherDocs.length) return null;
  const all = pfds.flatMap((p) => p.items);
  const prog = pfdProgress(all);
  const mapped = new Set(pfds.map((p) => p.map.document_id));
  const unmapped = docs.filter((d) => !mapped.has(d.id));
  const tally = flowTally(pfds, assetOf, own);

  // No drawing reads as a PFD: one quiet way to map one anyway.
  if (!pfds.length && !unmapped.length && !reading) {
    return (
      <section aria-label="Process flow" className="mt-3 pt-3 border-t border-[var(--color-border)]">
        <div className="flex flex-wrap items-center gap-x-2">
          <button type="button" onClick={() => setPicking(true)} className={`${linkBtn} gap-1.5`}>
            <Route aria-hidden className="w-4 h-4" /> Map its PFD&apos;s flow
          </button>
          <BetaTag />
        </div>
        {said && <p role="status" className="mt-2 text-body text-[var(--color-text)] break-words">{said}</p>}
        {picking && <PfdDocPicker docs={otherDocs} onPick={(d) => { setPicking(false); void mapIt(d); }} onClose={() => setPicking(false)} />}
      </section>
    );
  }

  return (
    <section aria-label="Process flow" className="mt-3 pt-3 border-t border-[var(--color-border)]">
      <div className="flex flex-wrap items-center gap-1.5">
        <Route aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
        <p className={caption}>Process flow</p>
        <BetaTag />
        {pfds.length > 0 && <CheckedTag pfd={pfds.find((p) => p.map.status !== "verified") ?? pfds[0]} />}
      </div>

      {reading ? (
        <div className="mt-2" aria-live="polite">
          <p className="text-body text-[var(--color-text)]">{reading.words}…</p>
          <div className="mt-1.5 h-1.5 rounded-full bg-[var(--color-surface-2)] overflow-hidden">
            <div className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-300" style={{ width: `${Math.round(reading.share * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-caption text-[var(--color-text-muted)]">About a minute for a five-sheet PFD. Keep this open.</p>
          <button type="button" onClick={() => reading.ctl.abort()} className={`${heroQuiet} mt-2`}>Stop reading</button>
        </div>
      ) : pfds.length === 0 ? (
        <div className="mt-2">
          {unmapped.length > 0 ? (
            <>
              <p className="text-body text-[var(--color-text)] break-words">
                {unmapped[0].label} is this unit&apos;s PFD. Map its flow on the graph?
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => void mapIt(unmapped[0])} disabled={!uid} className={heroPrimary}>Map the PFD</button>
                {unmapped.length > 1 && unmapped.slice(1, 3).map((d) => (
                  <button key={d.id} type="button" onClick={() => void mapIt(d)} className={heroQuiet}>Map {d.label}</button>
                ))}
              </div>
            </>
          ) : null}
          <p className="mt-2 text-caption text-[var(--color-text-muted)]">
            Beta. The app reads the drawing&apos;s lines, arrows and tags here on this device. The flow stays on a switch, labelled Unverified, until people check it against the drawing.
          </p>
          {otherDocs.length > 0 && <button type="button" onClick={() => setPicking(true)} className={`${linkBtn} mt-1`}>Map another of its drawings</button>}
        </div>
      ) : (
        <div className="mt-1">
          <Switch on={shown} onToggle={() => { const on = !shown; onShown(on); if (on) setView3d(true); }} label="Show the flow in 3D"
            hint={flowTallyWords(tally)} />
          {shown && (
            <button type="button" onClick={() => setView3d(true)} className={`${heroQuiet} mt-1 gap-1.5`}>
              <BoxIcon aria-hidden className="w-4 h-4" /> Open the 3D flow
            </button>
          )}
          {view3d && (
            <Flow3DModal unitLabel={unitLabel} pfds={pfds} tally={flowTallyWords(tally)} lines={lines} pieceOf={pieceOf} dark={dark} reduced={reduced}
              onOpenRecord={(id) => { setView3d(false); onOpenRecord(id); }} onClose={() => setView3d(false)} />
          )}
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
          <div className="mt-2 flex flex-wrap items-center gap-x-3">
            <button type="button" onClick={() => setChecking({ pfd: pfds[0], readOnly: !canVerify })} className={linkBtn}>See every flow</button>
            {canVerify && unmapped.length > 0 && <button type="button" onClick={() => void mapIt(unmapped[0])} className={linkBtn}>Map {unmapped[0].label}</button>}
          </div>
          {pfds.map((p) => (
            <p key={p.map.id} className="mt-1 text-caption text-[var(--color-text-muted)] break-words">
              Read from {docs.find((d) => d.id === p.map.document_id)?.label ?? otherDocs.find((d) => d.id === p.map.document_id)?.label ?? "the PFD"}{p.map.revision ? ` Rev ${p.map.revision}` : ""}
              {p.map.created_by_name ? ` by ${p.map.created_by_name}` : ""}, {new Date(p.map.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
            </p>
          ))}
          {canVerify && pfds.map((p) => (
            <div key={`do:${p.map.id}`} className="flex flex-wrap items-center gap-x-4">
              <button type="button" onClick={() => { const d = [...docs, ...otherDocs].find((x) => x.id === p.map.document_id); if (d) void mapIt(d); }} className={linkBtn}>Read again</button>
              <button type="button" onClick={() => setRemoving(p)} className={removeLink}>Remove</button>
            </div>
          ))}
        </div>
      )}
      {said && <p role="status" className="mt-2 text-body text-[var(--color-text)] break-words">{said}</p>}

      {checking && (
        <PfdCheck pfd={pfds.find((p) => p.map.id === checking.pfd.map.id) ?? checking.pfd} readOnly={checking.readOnly}
          docLabel={[...docs, ...otherDocs].find((d) => d.id === checking.pfd.map.document_id)?.label ?? "the PFD"}
          assetOf={assetOf(checking.pfd)} uid={uid} userName={userName}
          onChange={onSaved} onClose={() => setChecking(null)} />
      )}
      {picking && (
        <PfdDocPicker docs={otherDocs} onPick={(d) => { setPicking(false); void mapIt(d); }} onClose={() => setPicking(false)} />
      )}
      {removing && (
        <Modal onClose={() => setRemoving(null)} size="sm" label="Remove the PFD map">
          <ModalHeader title="Remove the PFD map?" onClose={() => setRemoving(null)} />
          <ModalBody>
            <p className="text-body text-[var(--color-text)]">The flow comes off the map with every check made on it. Flows already confirmed in the unit&apos;s process flow stay.</p>
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => setRemoving(null)} className={heroQuiet}>Keep it</button>
            <button type="button" onClick={async () => {
              const r = removing; setRemoving(null);
              try { await removeUnitPfd(r.map.id); onRemoved(r.map.id); } catch (e) { setSaid(`Couldn't remove it: ${(e as Error).message}.`); }
            }} className={btnDanger}>Remove PFD map</button>
          </ModalFooter>
        </Modal>
      )}
    </section>
  );
}

/** Pick one of the unit's drawings to map. */
function PfdDocPicker({ docs, onPick, onClose }: { docs: PfdDocRef[]; onPick: (d: PfdDocRef) => void; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  const shown = docs.filter((d) => !q.trim() || `${d.label} ${d.title ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60);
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

function SheetPart({ docId, seen, size, fromBox, toLabel, fromLabel }: {
  docId: string; seen: PfdSeen; size?: [number, number]; fromBox: Box | null; fromLabel: string; toLabel: string;
}) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [state, setState] = React.useState<{ scale: number; box: Box; wide: boolean } | "fail" | null>(null);
  React.useEffect(() => {
    const sig = { cancelled: false };
    setState(null);
    void (async () => {
      try {
        const { openPfdSheets, drawSheetPart } = await import("@/lib/pfd/sheet");
        const doc = await openPfdSheets(docId);
        if (sig.cancelled || !canvas.current || !wrap.current) return;
        const box = cropFor(seen, size);
        const width = wrap.current.clientWidth || 300;
        // Big enough to read the drawing's lettering: on a phone a long
        // line runs past the edge and scrolls sideways, from its start.
        const bw = box[2] - box[0], bh = box[3] - box[1];
        const scale = Math.min(6, 420 / bh, Math.max(width / bw, 2));
        await drawSheetPart(doc, seen.page, box, scale, canvas.current, sig);
        if (sig.cancelled) return;
        const wide = bw * scale > width + 2;
        setState({ scale, box, wide });
        const start = seen.path ? pathEnds(seen.path, fromBox)?.[0] : null;
        if (wide && wrap.current) wrap.current.scrollLeft = Math.max(0, ((start?.[0] ?? box[0]) - box[0]) * scale - 48);
      } catch { if (!sig.cancelled) setState("fail"); }
    })();
    return () => { sig.cancelled = true; };
  }, [docId, seen, size, fromBox]);
  const ok = state && state !== "fail" ? state : null;
  const X = (x: number) => (ok ? (x - ok.box[0]) * ok.scale : 0), Y = (y: number) => (ok ? (y - ok.box[1]) * ok.scale : 0);
  const ends = seen.path ? pathEnds(seen.path, fromBox) : null;
  return (
    <>
    <div ref={wrap} role="img" aria-label={`The drawing where the flow from ${fromLabel} to ${toLabel} was read`} className="w-full rounded-lg border border-[var(--color-border)] bg-white overflow-x-auto overflow-y-hidden overscroll-x-contain">
      {!ok && <div className="h-40 grid place-items-center text-body text-[var(--color-text-muted)]">{state === "fail" ? "Couldn't open the drawing." : "Opening the drawing…"}</div>}
      <div className="relative w-max">
      <canvas ref={canvas} className={`block ${ok ? "" : "invisible h-0"}`} />
      {ok && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${(ok.box[2] - ok.box[0]) * ok.scale} ${(ok.box[3] - ok.box[1]) * ok.scale}`} preserveAspectRatio="xMinYMin meet" aria-hidden>
          {seen.path ? (
            <>
              {seen.path.map(([a, b], i) => <line key={i} x1={X(a[0])} y1={Y(a[1])} x2={X(b[0])} y2={Y(b[1])} stroke="var(--color-accent)" strokeOpacity={0.6} strokeWidth={6} strokeLinecap="round" />)}
              {ends && (
                <>
                  <circle cx={X(ends[0][0])} cy={Y(ends[0][1])} r={7} fill="var(--color-accent)" />
                  <circle cx={X(ends[1][0])} cy={Y(ends[1][1])} r={7} fill="#ffffff" stroke="var(--color-accent)" strokeWidth={4} />
                  {[[ends[0], "From"], [ends[1], "To"]].map(([p, t], i) => (
                    <text key={i} x={X((p as Pt)[0]) + 10} y={Y((p as Pt)[1]) - 10} fontSize={13} fontWeight={600} fill="#111827" stroke="#ffffff" strokeWidth={4} paintOrder="stroke">{t as string}</text>
                  ))}
                </>
              )}
            </>
          ) : (
            <rect x={X(seen.box[0]) - 6} y={Y(seen.box[1]) - 6} width={(seen.box[2] - seen.box[0]) * ok.scale + 12} height={(seen.box[3] - seen.box[1]) * ok.scale + 12}
              fill="none" stroke="var(--color-accent)" strokeWidth={4} rx={6} />
          )}
        </svg>
      )}
      </div>
    </div>
    {ok?.wide && <p className="mt-1 text-caption text-[var(--color-text-muted)]">Swipe sideways to follow the line.</p>}
    </>
  );
}

/** The unit's flow in 3D, as big as the screen allows (owner, Dec 9: "I
 *  want a 3d representation and you can take up as much room as you
 *  need"). Beta and Unverified stay on it. */
function Flow3DModal({ unitLabel, pfds, tally, lines, pieceOf, dark, reduced, onOpenRecord, onClose }: {
  unitLabel: string; pfds: UnitPfd[]; tally: string;
  lines: ReadonlyArray<FlowViewLine & { at?: { a?: readonly [number, number, number]; b?: readonly [number, number, number] } }>;
  pieceOf: (id: string) => FlowViewPiece | null;
  dark: boolean; reduced: boolean;
  onOpenRecord: (id: string) => void; onClose: () => void;
}) {
  const hint: FlowHint = React.useMemo(() => {
    const spot = new Map<string, readonly [number, number, number]>();
    for (const l of lines) {
      if (l.at?.a && !spot.has(l.a)) spot.set(l.a, l.at.a);
      if (l.at?.b && !spot.has(l.b)) spot.set(l.b, l.at.b);
    }
    return (id: string) => spot.get(id);
  }, [lines]);
  const titleId = React.useId();
  return (
    <Modal onClose={onClose} size="screen" labelledBy={titleId}>
      <div className="flex items-start gap-3 px-4 sm:px-5 py-3 border-b border-[var(--color-border)] shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 id={titleId} className="font-display text-section font-semibold text-[var(--color-text)]">{unitLabel} · Process flow</h2>
            <BetaTag />
            {pfds.length > 0 && <CheckedTag pfd={pfds.find((p) => p.map.status !== "verified") ?? pfds[0]} />}
          </div>
          <p className="mt-0.5 text-caption text-[var(--color-text-muted)]">{tally} <span className="max-sm:hidden">Drag to turn it, scroll or pinch to come closer, point at or click a piece to follow its lines.</span><span className="sm:hidden">Drag to turn, pinch to zoom, tap a piece.</span></p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close the 3D flow" className="ui-press -mr-1.5 grid place-items-center w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
          <XIcon aria-hidden className="w-5 h-5" />
        </button>
      </div>
      <React.Suspense fallback={<p role="status" className="p-5 text-body text-[var(--color-text-muted)]">Drawing the flow…</p>}>
        <FlowView3D lines={lines} piece={pieceOf} hint={hint} dark={dark} reduced={reduced} onOpen={onOpenRecord} />
      </React.Suspense>
    </Modal>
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
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => () => { void import("@/lib/pfd/sheet").then((m) => m.closePfdSheets()); }, []);
  const item = pfd.items.find((i) => i.id === order[at]) ?? null;
  const prog = pfdProgress(pfd.items);
  const book = pfd.map.book;
  const seen = item ? ((item.data as PfdBookLink | PfdBookBypass).seen?.[0] ?? null) : null;
  const sheetSize = seen ? book.sizes?.[seen.page] : undefined;
  const link = item?.kind === "link" ? (item.data as PfdBookLink) : null;
  const fromThing = link ? book.things.find((t) => t.key === link.from) : null;
  const fromBox = fromThing?.seen.find((s) => s.page === seen?.page)?.box ?? null;

  const next = React.useCallback(() => {
    setWrongFor(null); setNote(""); setErr(null);
    setAt((a) => {
      for (let k = a + 1; k < order.length; k++) if (!pfd.items.find((i) => i.id === order[k])?.verdict) return k;
      return Math.min(order.length - 1, a + 1);
    });
  }, [order, pfd.items]);

  const say = async (verdict: PfdVerdict | null, why: string | null) => {
    if (!item || !uid || busy) return;
    setBusy(true); setErr(null);
    try {
      const out = await checkPfdItem(pfd, item, verdict, why, { userId: uid, userName, docName: docLabel, assetOf: (k) => assetOf.get(k) ?? null });
      onChange(out);
      if (verdict) next();
    } catch (e) { setErr(`Couldn't save: ${(e as Error).message}.`); }
    finally { setBusy(false); }
  };

  React.useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "r" || e.key === "R") { e.preventDefault(); void say("right", null); }
      else if (e.key === "w" || e.key === "W") { e.preventDefault(); setWrongFor(item?.id ?? null); }
      else if (e.key === "s" || e.key === "S" || e.key === "ArrowRight") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const allDone = prog.checked === prog.total;
  const doubt = item ? claimDoubt(item) : null;
  return (
    <Modal onClose={onClose} size="xl" label="Check the process flow" zIndex={420}>
      <ModalHeader title={readOnly ? "The process flow" : "Check the process flow"}
        subtitle={<span className="inline-flex flex-wrap items-center gap-1.5"><BetaTag /><CheckedTag pfd={pfd} /><span>{docLabel} · {progressWords(prog)}</span></span>}
        onClose={onClose} />
      <ModalBody>
        {item ? (
          <>
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 font-display text-reading font-semibold text-[var(--color-text)] break-words">{claimWords(book, item)}</p>
              <span className="shrink-0 text-caption tabular-nums text-[var(--color-text-muted)] pt-1">{(at + 1).toLocaleString("en-US")} of {order.length.toLocaleString("en-US")}</span>
            </div>
            <p className="mt-0.5 text-body text-[var(--color-text-muted)]">
              Sheet {seen?.page ?? "?"}
              {item.verdict && <> · {item.verdict === "right" ? "checked right" : "checked wrong"}{item.checked_by_name ? ` by ${item.checked_by_name}` : ""}{item.note ? `: ${item.note}` : ""}</>}
            </p>
            {doubt && <p className="mt-1 flex items-start gap-1.5 text-body text-[var(--color-text)]"><CircleHelp aria-hidden className="mt-0.5 w-4 h-4 shrink-0 text-[var(--state-held)]" />{doubt}</p>}
            <div className="mt-3">
              {seen && <SheetPart docId={pfd.map.document_id} seen={seen} size={sheetSize} fromBox={fromBox}
                fromLabel={link ? thingName(book, link.from) : ""} toLabel={link ? thingName(book, link.to) : ""} />}
            </div>
            {!readOnly && <p className="mt-2 text-caption text-[var(--color-text-muted)]">The highlighted line is what the app read: solid dot where it starts, open dot where it ends. Right if the drawing shows that flow.</p>}
            {wrongFor === item.id && (
              <div className="mt-3">
                <label htmlFor="pfd-wrong-note" className="block text-body font-medium text-[var(--color-text)]">What&apos;s wrong? (optional)</label>
                <input id="pfd-wrong-note" autoFocus value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void say("wrong", note); }}
                  placeholder="It flows the other way, or goes to E-103"
                  className="mt-1 w-full h-10 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-body pointer-coarse:text-[16px] text-[var(--color-text)]" />
              </div>
            )}
            {err && <p role="alert" className="mt-2 text-body text-[var(--state-overdue)]">{err}</p>}
            {allDone && !readOnly && <p className="mt-3 flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]"><Check aria-hidden className="w-4 h-4 text-[var(--state-released)]" />Every flow is checked. Thank you.</p>}
          </>
        ) : <p className="text-body text-[var(--color-text-muted)]">Nothing to check.</p>}
      </ModalBody>
      <ModalFooter className="flex-wrap">
        <button type="button" onClick={() => { setWrongFor(null); setAt((a) => Math.max(0, a - 1)); }} disabled={at === 0} aria-label="Back" title="Back"
          className={`${heroQuiet} px-2.5 mr-auto`}><ChevronLeft aria-hidden className="w-4 h-4" /></button>
        {readOnly || !item ? (
          <button type="button" onClick={() => setAt((a) => Math.min(order.length - 1, a + 1))} disabled={at >= order.length - 1} className={heroQuiet}>Next <ChevronRight aria-hidden className="w-4 h-4" /></button>
        ) : wrongFor === item.id ? (
          <>
            <button type="button" onClick={() => setWrongFor(null)} className={heroQuiet}>Cancel</button>
            <button type="button" onClick={() => void say("wrong", note)} disabled={busy} className={heroPrimary}>Mark wrong</button>
          </>
        ) : (
          <>
            <button type="button" onClick={next} className={heroQuiet} title="Skip (S)">Skip</button>
            <button type="button" onClick={() => setWrongFor(item.id)} disabled={busy} className={heroQuiet} title="Wrong (W)"><XIcon aria-hidden className="w-4 h-4" />Wrong</button>
            <button type="button" onClick={() => void say("right", null)} disabled={busy} className={heroPrimary} title="Right (R)"><Check aria-hidden className="w-4 h-4" />Right</button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}

export type { PfdItemRow };
