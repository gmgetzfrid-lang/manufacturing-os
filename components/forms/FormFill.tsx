"use client";

// components/forms/FormFill.tsx
//
// FILLING IN A FORM ON SCREEN. The pieces the package viewer and the QR
// page's "Fill in and sign here" share:
//   • useFormFill: the values typed so far, which box is open, Back / Next.
//   • BoxLayer: the form's boxes over a drawn page. Tinted so they're easy
//     to find, the open one ringed, and a changed value shown in its box
//     the way it will print.
//   • FillBar: the open box's name and its control (text, tick, choice,
//     signature), with Back and Next, docked under the page.
//   • SignDialog: sign with a finger, a stylus or the mouse.
// Values go on the PDF with lib/formFields (fillFields / drawFields).

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, LocateFixed, PenLine, Trash2, X, Keyboard } from "lucide-react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Field";
import SignaturePad from "@/components/signatures/SignaturePad";
import { isBlankValue, isSignature, isTruthy, readingOrder, sameValue, SIGNATURE_AIM, type FieldKind, type FillValue, type FormBox } from "@/lib/formFields";

/** A box on screen: a form's box with the key its value goes by (the field's
 *  name, or the package page's item and name). `placed`: put on the page
 *  by hand (a form with no boxes of its own). */
export interface FillBox extends FormBox { key: string; placed?: boolean }
export type FillVals = Record<string, FillValue>;

/** A pdf.js page viewport, the parts used here: where a box in PDF points
 *  lands on the drawn page, and back. */
export interface PageView {
  width: number;
  height: number;
  convertToViewportRectangle(rect: number[]): number[];
  convertToPdfPoint(x: number, y: number): number[];
}

/** One answer on the form: a field, in every place it shows (a radio group
 *  is one, its buttons its places). */
export interface FillGroup { key: string; kind: FieldKind; label: string; boxes: FillBox[] }

export function groupsOf(boxes: FillBox[]): FillGroup[] {
  const by = new Map<string, FillGroup>();
  for (const b of boxes) {
    const g = by.get(b.key);
    if (g) g.boxes.push(b);
    else by.set(b.key, { key: b.key, kind: b.kind, label: b.label, boxes: [b] });
  }
  return [...by.values()];
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** What a box holds now: typed here, else what's printed in it. */
export const valueIn = (vals: FillVals, b: { key: string; value?: FillValue }): FillValue | undefined => (own(vals, b.key) ? vals[b.key] : b.value);
/** A value typed here that isn't what's printed. */
export const changedIn = (vals: FillVals, b: FillBox): boolean => own(vals, b.key) && !sameValue(b.kind, vals[b.key], b.value);
/** Today, the way a US form wants it. */
export const today = () => new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
/** A box that asks for a person's name. */
const NAME = /\b(name|by|inspector|technician|tech|witness|foreman|supervisor|operator|contractor|performed|verified|checked|completed|witnessed|tested|printed)\b/i;

export interface FormFill {
  groups: FillGroup[];
  vals: FillVals;
  set: (key: string, v: FillValue) => void;
  /** Put the values back (as saved, or none). */
  reset: (v?: FillVals) => void;
  open: string | null;
  /** The open box's place in the list, -1 when none is open. */
  at: number;
  go: (key: string | null) => void;
  next: () => void;
  prev: () => void;
  signing: string | null;
  sign: (key: string | null) => void;
  /** A box pressed on the page: a tick box ticks, a round button picks,
   *  a signature box opens the pad, the rest open in the bar. */
  pick: (b: FillBox) => void;
  /** Answers given and wanted (tick boxes don't count: a blank one is an answer). */
  done: number;
  total: number;
  firstEmpty: () => string | null;
  /** The last signature drawn on this form by the person at it now, offered
   *  for the next signature box. Held only while this screen is open. */
  lastSignature: string | null;
  keepSignature: (png: string) => void;
}

export function useFormFill(boxes: FillBox[], opts?: { initial?: FillVals; onEdit?: () => void; signer?: string | null }): FormFill {
  const groups = useMemo(() => groupsOf(boxes), [boxes]);
  const [vals, setVals] = useState<FillVals>(() => opts?.initial ?? {});
  const [open, setOpen] = useState<string | null>(null);
  const [signing, setSigning] = useState<string | null>(null);
  // The last signature drawn here, and who was signing. It is offered again
  // only to that same person and it goes when this screen closes. (It used
  // to be one value for the whole tab, so the next person at a shared phone
  // or plant PC was offered the last person's signature.)
  const by = opts?.signer ?? null;
  const [signed, setSigned] = useState<{ png: string; by: string | null } | null>(null);
  const keepSignature = useCallback((png: string) => setSigned({ png, by }), [by]);
  const onEdit = useRef(opts?.onEdit);
  useEffect(() => { onEdit.current = opts?.onEdit; });
  const set = useCallback((key: string, v: FillValue) => {
    setVals((o) => (own(o, key) && o[key] === v ? o : { ...o, [key]: v }));
    onEdit.current?.();
  }, []);
  const reset = useCallback((v?: FillVals) => { setVals(v ?? {}); setOpen(null); setSigning(null); }, []);
  const at = open ? groups.findIndex((g) => g.key === open) : -1;
  const step = (d: 1 | -1) => {
    if (!groups.length) return;
    const i = at < 0 ? (d > 0 ? 0 : groups.length - 1) : at + d;
    setOpen(i >= 0 && i < groups.length ? groups[i].key : null);
  };
  const need = groups.filter((g) => g.kind !== "check");
  const done = need.filter((g) => !isBlankValue(valueIn(vals, g.boxes[0]))).length;
  const pick = (b: FillBox) => {
    setOpen(b.key);
    const v = valueIn(vals, b);
    if (b.kind === "check") set(b.key, !isTruthy(v));
    else if (b.kind === "radio" && b.option !== undefined) set(b.key, v === b.option ? "" : b.option);
    // (Signed already, it opens in the bar: Sign again is there.)
    else if (b.kind === "signature" && !isSignature(v) && v !== true) setSigning(b.key);
  };
  return {
    groups, vals, set, reset, open, at, go: setOpen, next: () => step(1), prev: () => step(-1),
    signing, sign: setSigning, pick, done, total: need.length,
    lastSignature: signed && signed.by === by ? signed.png : null, keepSignature,
    firstEmpty: () => need.find((g) => isBlankValue(valueIn(vals, g.boxes[0])))?.key ?? groups[0]?.key ?? null,
  };
}

// ─── The boxes on a page ──────────────────────────────────────────────────

let measurer: CanvasRenderingContext2D | null = null;
/** Width of text at 100 px in the print face (Helvetica, else Arial). */
function width100(text: string): number {
  if (typeof document === "undefined") return text.length * 55;
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 55;
  measurer.font = "100px Helvetica, Arial, sans-serif";
  return measurer.measureText(text).width;
}

/** The size a value prints at (as lib/formFields draws it), in points. */
function printSize(b: FormBox, text: string): number {
  const multi = !!b.multiline;
  let size = b.size && b.size > 0 && b.size <= (multi ? 24 : Math.max(14, b.h)) ? b.size : multi ? 10 : Math.min(12, Math.max(7, b.h * 0.6));
  if (!multi && !b.comb) {
    const w = (width100(text) * size) / 100;
    const room = Math.max(4, b.w - 4);
    if (w > room) size = Math.max(6, (size * room) / w);
  }
  return size;
}

/** A value in its box, as it will print: words, a tick, a dot, a signature. */
function Shown({ b, v, k }: { b: FillBox; v: FillValue | undefined; k: number }) {
  const ink = "var(--color-ink)";
  if (b.kind === "check") return isTruthy(v) ? <Check aria-hidden className="w-full h-full" strokeWidth={3} style={{ color: ink }} /> : null;
  if (b.kind === "radio") return v !== undefined && v === b.option
    ? <span aria-hidden className="absolute rounded-full" style={{ inset: "22%", background: ink }} /> : null;
  // eslint-disable-next-line @next/next/no-img-element -- a signature is a data URL the image optimizer can't take
  if (isSignature(v)) return <img src={v} alt="" className="w-full h-full object-contain object-bottom" draggable={false} />;
  const text = typeof v === "string" ? v : "";
  if (!text.trim()) return null;
  const size = printSize(b, text) * k;
  const font = "Helvetica, Arial, sans-serif";
  if (b.comb && b.maxLen && b.maxLen > 0) {
    return (
      <span aria-hidden className="absolute inset-0 flex items-center" style={{ fontFamily: font, fontSize: Math.min(size, ((b.w / b.maxLen) * 1.1) * k, b.h * 0.7 * k), color: ink }}>
        {Array.from(text.replace(/\n/g, " ")).slice(0, b.maxLen).map((ch, i) => <span key={i} className="text-center" style={{ width: `${100 / b.maxLen!}%` }}>{ch}</span>)}
      </span>
    );
  }
  return (
    <span aria-hidden className={`absolute inset-0 flex overflow-hidden ${b.multiline ? "items-start whitespace-pre-wrap break-words" : "items-center whitespace-pre"}`}
      style={{ fontFamily: font, fontSize: size, lineHeight: b.multiline ? 1.16 : 1, color: ink, padding: `${b.multiline ? 2 * k : 0}px ${2 * k}px` }}>
      {b.multiline ? text : text.replace(/\n/g, " ")}
    </span>
  );
}

/** The form's boxes over one drawn page. `active`: they take presses (with
 *  a drawing tool chosen they don't, but changed values still show). */
export function BoxLayer({ boxes, view, fill, active, onPick, onMove }: {
  /** This page's boxes. */
  boxes: FillBox[];
  view: PageView;
  fill: FormFill;
  active: boolean;
  /** A press on a box, just before the box answers it (the viewer goes
   *  into Edit first, so the change counts as an edit). */
  onPick?: (b: FillBox) => void;
  /** A box put on by hand, dragged: its new corner in PDF points. */
  onMove?: (key: string, x: number, y: number) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<{ key: string; id: number; sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);
  // Points to screen pixels (the page drawn bigger or smaller).
  const k = useMemo(() => { const r = view.convertToViewportRectangle([0, 0, 100, 100]); return Math.abs(r[2] - r[0]) / 100 || 1; }, [view]);
  const { open } = fill;
  // The open box comes into view.
  useEffect(() => {
    if (!open) return;
    const el = layer.current?.querySelector<HTMLElement>(`[data-box="${CSS.escape(open)}"]`);
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", inline: "center", behavior: still ? "auto" : "smooth" });
  }, [open]);
  const at = (e: React.PointerEvent) => {
    const r = layer.current!.getBoundingClientRect();
    return view.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top);
  };
  return (
    <div ref={layer} className="absolute inset-0 z-[55]" style={{ pointerEvents: "none" }}>
      {boxes.map((b, i) => {
        const [x1, y1, x2, y2] = view.convertToViewportRectangle([b.x, b.y, b.x + b.w, b.y + b.h]);
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const width = Math.abs(x2 - x1);
        const height = Math.abs(y2 - y1);
        const v = valueIn(fill.vals, b);
        const changed = changedIn(fill.vals, b);
        const isOpen = open === b.key;
        // Paper over what's printed when the value changed (a radio only
        // where its printed dot goes away).
        const paper = changed && (b.kind !== "radio" || (b.value !== undefined && b.value === b.option));
        const show = changed || (b.placed && !isBlankValue(v));
        // A small box gets a bigger place to press (a finger is bigger than a tick box).
        const grow = active ? Math.max(0, Math.min(12, (28 - Math.min(width, height)) / 2)) : 0;
        const said = b.kind === "check" ? (isTruthy(v) ? "checked" : "not checked")
          : b.kind === "radio" ? (v === b.option ? "chosen" : "not chosen")
          : isSignature(v) || v === true ? "signed" : typeof v === "string" && v.trim() ? v.slice(0, 80) : "empty";
        const movable = !!(b.placed && isOpen && onMove);
        return (
          <button key={`${b.key}\u0000${i}`} type="button" data-box={b.key} tabIndex={active ? 0 : -1}
            aria-label={`${b.label}${b.kind === "radio" && b.option ? `: ${b.option}` : ""}, ${said}`}
            aria-pressed={b.kind === "check" || b.kind === "radio" ? (b.kind === "check" ? isTruthy(v) : v === b.option) : undefined}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!movable) return;
              const [px, py] = at(e);
              drag.current = { key: b.key, id: e.pointerId, sx: px, sy: py, x: b.x, y: b.y, moved: false };
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the press still works */ }
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.id !== e.pointerId || !onMove) return;
              const [px, py] = at(e);
              if (!d.moved && Math.hypot(px - d.sx, py - d.sy) * k < 5) return;
              d.moved = true;
              onMove(d.key, d.x + px - d.sx, d.y + py - d.sy);
            }}
            onPointerUp={(e) => { const d = drag.current; if (d && d.id === e.pointerId) { drag.current = null; if (d.moved) e.currentTarget.dataset.dragged = "1"; } }}
            onClick={(e) => {
              e.stopPropagation();
              if (e.currentTarget.dataset.dragged) { delete e.currentTarget.dataset.dragged; return; }
              onPick?.(b);
              fill.pick(b);
            }}
            className={`absolute rounded-[2px] focus-visible:outline-2 focus-visible:outline-[var(--color-main)] ${movable ? "cursor-move touch-none" : "cursor-pointer"}`}
            style={{
              left, top, width, height,
              pointerEvents: active ? "auto" : "none",
              background: paper ? "#fff" : active ? `color-mix(in srgb, var(--color-main) ${isOpen ? 16 : 9}%, transparent)` : "transparent",
              outline: isOpen ? "2px solid var(--color-main)" : active ? "1px solid color-mix(in srgb, var(--color-main) 50%, transparent)" : "none",
              outlineOffset: isOpen ? 1 : 0,
            }}>
            {grow > 0 && <span aria-hidden className="absolute" style={{ inset: -grow }} />}
            {show && <Shown b={b} v={v} k={k} />}
          </button>
        );
      })}
    </div>
  );
}

// ─── The bar where the open box is filled in ──────────────────────────────

const iconBtn = "w-11 h-11 shrink-0 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] disabled:opacity-40 disabled:pointer-events-none transition-colors";

/** A box typed in: text, or a signature typed rather than drawn. */
const typedIn = (g: FillGroup, v: FillValue | undefined, typing: string | null) =>
  g.kind === "text" || (g.kind === "signature" && (typing === g.key || (typeof v === "string" && !!v && !isSignature(v))));

/** One answer's control: a field to type in (with Today or the signer's
 *  name to tap), a tick, its choices, or Sign. */
function FieldControl({ g, fill, signer, id, typing, setTyping, input, onEnter, last, keep }: {
  g: FillGroup;
  fill: FormFill;
  signer?: string;
  /** The field's id (its label points at it; `${id}-l` is the label's). */
  id: string;
  typing: string | null;
  setTyping: (key: string | null) => void;
  input?: React.Ref<HTMLInputElement & HTMLTextAreaElement>;
  /** Enter (Ctrl+Enter in a box of lines): on to the next one. */
  onEnter: () => void;
  /** The last one to type in: a phone's key says Done, not Next. */
  last: boolean;
  /** A press that keeps the field focused (the keyboard stays up). */
  keep?: (e: React.PointerEvent) => void;
}) {
  const b = g.boxes[0];
  const v = valueIn(fill.vals, b);
  const str = typeof v === "string" && !isSignature(v) ? v : "";
  const asText = typedIn(g, v, typing);
  const max = b.maxLen && b.maxLen > 0 ? b.maxLen : 4000;
  const chips: Array<{ label: string; value: string }> = [];
  if (asText && b.date) chips.push({ label: "Today", value: today() });
  if (asText && signer && NAME.test(g.label) && !b.date) chips.push({ label: signer, value: signer });

  if (asText) {
    return (
      <div className="grid gap-1.5">
        {b.multiline ? (
          <Textarea ref={input} id={id} value={str} rows={3} className="max-h-40"
            onChange={(e) => fill.set(g.key, e.target.value.slice(0, max))}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onEnter(); } }} />
        ) : (
          <Input ref={input} id={id} value={str} maxLength={max} autoComplete="off" enterKeyHint={last ? "done" : "next"}
            inputMode={b.date ? "text" : undefined}
            onChange={(e) => fill.set(g.key, e.target.value.slice(0, max))}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} />
        )}
        {(chips.length > 0 || g.kind === "signature") && (
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <button key={c.label} type="button" className="ui-chip" aria-pressed={str === c.value} onPointerDown={keep}
                onClick={() => fill.set(g.key, c.value)}>{c.label}</button>
            ))}
            {g.kind === "signature" && (
              <button type="button" className="ui-chip" onClick={() => { setTyping(null); fill.set(g.key, ""); fill.sign(g.key); }}>
                <PenLine aria-hidden className="w-4 h-4" />Sign instead
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  if (g.kind === "check") {
    const on = isTruthy(v);
    return (
      <button type="button" role="checkbox" aria-checked={on} aria-labelledby={`${id}-l`} onClick={() => fill.set(g.key, !on)}
        className="w-full min-h-11 px-3 flex items-center gap-3 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-left hover:bg-[var(--color-surface-2)]">
        <span aria-hidden className={`w-6 h-6 shrink-0 rounded-md border-2 grid place-items-center ${on ? "bg-[var(--color-main)] border-[var(--color-main)] text-white" : "border-[var(--color-border-control)]"}`}>
          {on && <Check className="w-4 h-4" strokeWidth={3} />}
        </span>
        <span className="text-reading text-[var(--color-text)]">{on ? "Checked" : "Not checked"}</span>
        <span className="ml-auto text-body text-[var(--color-text-muted)]">Tap to {on ? "clear" : "check"}</span>
      </button>
    );
  }
  if (g.kind === "radio") {
    const opts = b.options?.length ? b.options : g.boxes.map((x) => x.option ?? "").filter(Boolean);
    return (
      <div role="radiogroup" aria-labelledby={`${id}-l`} className="flex flex-wrap gap-1.5">
        {opts.map((o) => (
          <button key={o} type="button" role="radio" aria-checked={v === o} className="ui-chip max-w-full"
            onClick={() => fill.set(g.key, v === o ? "" : o)}>
            {v === o && <Check aria-hidden className="w-4 h-4 shrink-0" />}<span className="truncate">{o}</span>
          </button>
        ))}
      </div>
    );
  }
  if (g.kind === "choice") {
    return (
      <Select id={id} value={typeof v === "string" ? v : ""} onChange={(e) => fill.set(g.key, e.target.value)}>
        <option value="">Choose one</option>
        {(b.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        {typeof v === "string" && v && !(b.options ?? []).includes(v) && <option value={v}>{v}</option>}
      </Select>
    );
  }
  // A signature: drawn with a finger, or typed.
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signature is a data URL the image optimizer can't take */}
      {isSignature(v) && <img src={v} alt="Your signature" className="h-12 max-w-[55%] object-contain rounded-md border border-[var(--color-border)] bg-[#fff] px-2" />}
      {v === true && <span className="w-full text-body text-[var(--color-text-muted)]">Signed on the form already. Sign again to put a new one in its place.</span>}
      <Button variant="secondary" onClick={() => fill.sign(g.key)}><PenLine className="w-4 h-4" /> {isSignature(v) || v === true ? "Sign again" : "Sign"}</Button>
      {isSignature(v)
        ? <Button variant="ghost" onClick={() => fill.set(g.key, "")}>Clear</Button>
        : <Button variant="ghost" onClick={() => setTyping(g.key)}><Keyboard className="w-4 h-4" /> Type it</Button>}
    </div>
  );
}

/** The open box: its name, where it is in the list, its control, Back and
 *  Next. Enter goes to the next box. Signing opens the pad. */
export function FillBar({ fill, signer, onRemove, className = "" }: {
  fill: FormFill;
  /** The person filling it in: offered for a box that wants a name. */
  signer?: string;
  /** Take off a box put on by hand. */
  onRemove?: (key: string) => void;
  className?: string;
}) {
  const g = fill.at >= 0 ? fill.groups[fill.at] : null;
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const key = g?.key ?? null;
  // A box opened: its field takes the keys (a phone's keyboard stays up between boxes).
  useEffect(() => {
    if (!key) return;
    const t = window.setTimeout(() => input.current?.focus({ preventScroll: true }), 30);
    return () => window.clearTimeout(t);
  }, [key, typing]);
  if (!g) return null;
  const b = g.boxes[0];
  const v = valueIn(fill.vals, b);
  const last = fill.at === fill.groups.length - 1;
  const id = `fill-${fill.at}`;
  const asText = typedIn(g, v, typing);
  // Pressing Back or Next keeps the field focused (the keyboard stays up).
  const keep = (e: React.PointerEvent) => e.preventDefault();
  const control = (
    <FieldControl g={g} fill={fill} signer={signer} id={id} typing={typing} setTyping={setTyping}
      input={input} onEnter={fill.next} last={last} keep={keep} />
  );

  return (
    <div role="region" aria-label="Fill in this box"
      className={`shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] ${className}`}>
      <div className="max-w-2xl mx-auto grid gap-2">
        <div className="flex items-center gap-0.5">
          <label htmlFor={asText || g.kind === "choice" ? id : undefined} id={`${id}-l`} className="min-w-0 flex-1">
            <span className="block truncate text-reading font-semibold">{g.label}</span>
            <span className="block text-caption text-[var(--color-text-muted)] tabular-nums">
              Box {fill.at + 1} of {fill.groups.length}{b.date && asText ? " · a date" : ""}{b.maxLen && asText ? ` · up to ${b.maxLen} letters` : ""}
            </span>
          </label>
          <button type="button" className={iconBtn} aria-label="Back a box" title="Back a box" disabled={fill.at <= 0} onPointerDown={keep} onClick={fill.prev}>
            <ChevronLeft aria-hidden className="w-5 h-5" />
          </button>
          <button type="button" className={iconBtn} aria-label={last ? "That's the last box: close it" : "Next box"} title={last ? "Last box" : "Next box (Enter)"} onPointerDown={keep} onClick={fill.next}>
            <ChevronRight aria-hidden className="w-5 h-5" />
          </button>
          <button type="button" className={iconBtn} aria-label="Close this box" title="Close this box" onClick={() => fill.go(null)}>
            <X aria-hidden className="w-5 h-5" />
          </button>
        </div>
        {control}
        {b.placed && onRemove && (
          <button type="button" onClick={() => onRemove(g.key)}
            className="justify-self-start inline-flex items-center gap-1.5 min-h-11 px-1 text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
            <Trash2 aria-hidden className="w-4 h-4" />Take this box off the page
          </button>
        )}
      </div>
      {fill.signing && (
        <SignDialog label={fill.groups.find((x) => x.key === fill.signing)?.label ?? "Signature"} last={fill.lastSignature}
          onClose={() => fill.sign(null)}
          onDone={(png) => { const k = fill.signing!; fill.sign(null); setTyping(null); fill.keepSignature(png); fill.set(k, png); }} />
      )}
    </div>
  );
}

// ─── Every box as a list (a phone) ────────────────────────────────────────

/** Every box on the form as a field with its name over it, in the order
 *  they read on the form: big enough to fill in on a phone. */
export function FillList({ fill, signer, onRemove, onShow }: {
  fill: FormFill;
  signer?: string;
  onRemove?: (key: string) => void;
  /** See this box where it sits on the form. */
  onShow?: (key: string) => void;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  const list = useMemo(() => readingOrder(fill.groups), [fill.groups]);
  const pages = useMemo(() => {
    const by: Array<{ page: number; items: Array<{ g: FillGroup; i: number }> }> = [];
    list.forEach((g, i) => {
      const page = Math.min(...g.boxes.map((b) => b.page));
      const last = by[by.length - 1];
      if (last && last.page === page) last.items.push({ g, i }); else by.push({ page, items: [{ g, i }] });
    });
    return by;
  }, [list]);
  const typesAt = (i: number) => { const g = list[i]; return typedIn(g, valueIn(fill.vals, g.boxes[0]), typing) || g.kind === "choice"; };
  let lastTyped = -1;
  list.forEach((_, i) => { if (typesAt(i)) lastTyped = i; });
  // Enter: on to the next box to type in (a tick or a choice is a tap), else the keyboard goes down.
  const onEnter = (i: number) => {
    for (let j = i + 1; j < list.length; j += 1) {
      const el = document.getElementById(`fl-${j}`);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: "center" });
        return;
      }
    }
    (document.activeElement as HTMLElement | null)?.blur();
  };
  return (
    <div className="grid gap-4">
      {/* How much is left, said once at the top: a filled row goes back to plain (no tick on every one). */}
      {fill.total > 0 && (
        <p className="text-body text-[var(--color-text-muted)] tabular-nums">
          {fill.done >= fill.total ? "All filled in." : `${fill.total - fill.done} left to fill in`}
        </p>
      )}
      {pages.map(({ page, items }) => (
        <section key={page} aria-label={pages.length > 1 ? `Page ${page + 1}` : undefined} className="grid gap-2.5">
          {pages.length > 1 && <h3 className="text-body font-semibold text-[var(--color-text-muted)]">Page {page + 1}</h3>}
          <ol className="grid gap-2.5">
            {items.map(({ g, i }) => {
              const b = g.boxes[0];
              const v = valueIn(fill.vals, b);
              const id = `fl-${i}`;
              const asText = typedIn(g, v, typing);
              // A tick box left blank is an answer: only the others are still wanted.
              const needed = g.kind !== "check";
              const filled = needed && !isBlankValue(v);
              const hint = asText && b.date ? "A date" : asText && b.maxLen ? `Up to ${b.maxLen} letters` : null;
              return (
                <li key={g.key} data-field={g.key}
                  className={`grid gap-2 rounded-xl border bg-[var(--color-surface)] px-3 py-2.5 ${needed && !filled ? "border-[var(--color-border-strong)]" : "border-[var(--color-border)]"}`}>
                  <div className="flex items-start gap-1">
                    <label htmlFor={asText || g.kind === "choice" ? id : undefined} id={`${id}-l`} className="min-w-0 flex-1 pt-2">
                      <span className="block text-reading font-semibold text-[var(--color-text)] break-words">{g.label}</span>
                      {hint && <span className="block text-caption text-[var(--color-text-muted)]">{hint}</span>}
                    </label>
                    {filled && <span className="sr-only">Filled in</span>}
                    {onShow && (
                      <button type="button" aria-label={`See ${g.label} on the form`} title="See it on the form" onClick={() => onShow(g.key)}
                        className="shrink-0 inline-flex items-center gap-1 min-h-11 px-1.5 rounded-lg whitespace-nowrap text-caption font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] transition-colors">
                        <LocateFixed aria-hidden className="w-4 h-4" />On the form
                      </button>
                    )}
                  </div>
                  <FieldControl g={g} fill={fill} signer={signer} id={id} typing={typing} setTyping={setTyping}
                    onEnter={() => onEnter(i)} last={i >= lastTyped} />
                  {b.placed && onRemove && (
                    <button type="button" onClick={() => onRemove(g.key)}
                      className="justify-self-start inline-flex items-center gap-1.5 min-h-11 px-1 text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                      <Trash2 aria-hidden className="w-4 h-4" />Take this box off the page
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {fill.signing && (
        <SignDialog label={fill.groups.find((x) => x.key === fill.signing)?.label ?? "Signature"} last={fill.lastSignature}
          onClose={() => fill.sign(null)}
          onDone={(png) => { const k = fill.signing!; fill.sign(null); setTyping(null); fill.keepSignature(png); fill.set(k, png); }} />
      )}
    </div>
  );
}

// ─── Signing ──────────────────────────────────────────────────────────────

/** The ink of a drawn signature, cut to its edges and made small (it goes
 *  in the package's record): a PNG, or null when nothing was drawn. */
async function trimInk(src: string): Promise<string | null> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("unreadable"));
    i.src = src;
  });
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  if (!W || !H) return null;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (d[(y * W + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(W, H) * 0.01) + 2;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  let k = Math.min(1, 640 / cw, 240 / ch);
  for (let tries = 0; tries < 6; tries += 1) {
    const o = document.createElement("canvas");
    o.width = Math.max(1, Math.round(cw * k));
    o.height = Math.max(1, Math.round(ch * k));
    const oc = o.getContext("2d");
    if (!oc) return null;
    oc.imageSmoothingQuality = "high";
    oc.drawImage(c, x0, y0, cw, ch, 0, 0, o.width, o.height);
    const url = o.toDataURL("image/png");
    if (url.length <= SIGNATURE_AIM) return url;
    k *= 0.7;
  }
  return null;
}

/** Sign in a box: draw it, then Use this signature. `last`: the one drawn a
 *  moment ago on this form by the same person, to use again. */
export function SignDialog({ label, last, onClose, onDone }: { label: string; last?: string | null; onClose: () => void; onDone: (png: string) => void }) {
  const [ink, setInk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const use = async () => {
    if (!ink || busy) return;
    setBusy(true); setErr(null);
    try {
      const png = await trimInk(ink);
      if (!png) { setErr("Nothing is drawn yet. Sign in the white box."); return; }
      onDone(png);
    } catch {
      setErr("The signature couldn't be read. Clear it and sign again.");
    } finally { setBusy(false); }
  };
  return (
    <Modal onClose={onClose} size="md" label={`Sign: ${label}`} zIndex={500}>
      <ModalHeader icon={PenLine} title="Sign" subtitle={label} onClose={onClose} />
      <ModalBody className="grid gap-3">
        <SignaturePad onChange={(v) => { setInk(v); setErr(null); }} height={180} />
        {last && !ink && (
          <div className="flex flex-wrap items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a signature is a data URL the image optimizer can't take */}
            <img src={last} alt="The signature you drew a moment ago" className="h-10 max-w-[50%] object-contain rounded-md border border-[var(--color-border)] bg-[#fff] px-2" />
            <Button variant="secondary" onClick={() => onDone(last)}>Use this one again</Button>
          </div>
        )}
        {err && <p role="alert" className="text-body font-medium text-[var(--state-overdue-text)]">{err}</p>}
      </ModalBody>
      {/* A narrow phone stacks them, the main one on top, so neither runs off the card. */}
      <ModalFooter className="max-[399px]:flex-col-reverse max-[399px]:items-stretch">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void use()} disabled={!ink} loading={busy}><Check className="w-4 h-4" /> Use this signature</Button>
      </ModalFooter>
    </Modal>
  );
}

// ─── A phone's keyboard ───────────────────────────────────────────────────

/** A full-screen layer's place when a phone's keyboard is up: the part of
 *  the screen left above it (so the box being typed in isn't under it). */
export function useAboveKeyboard(on = true): React.CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!on || !vv) return;
    const fit = () => {
      // Zoomed in with two fingers is not a keyboard.
      if (Math.abs(vv.scale - 1) > 0.01) { setBox(null); return; }
      const kb = window.innerHeight - vv.height;
      const top = Math.round(vv.offsetTop);
      const height = Math.round(vv.height);
      // The same place as last time: keep the old one, so a scroll that moved nothing draws nothing again.
      setBox((o) => (kb > 80 ? (o && o.top === top && o.height === height ? o : { top, height }) : null));
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); setBox(null); };
  }, [on]);
  return box ? { top: box.top, height: box.height, bottom: "auto" } : undefined;
}
