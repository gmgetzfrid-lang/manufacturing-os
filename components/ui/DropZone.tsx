"use client";

// DropZone: the one place a file goes in, everywhere in the app. Drag files
// onto it, choose them (a button, or Enter on the zone), paste them, or on
// a phone take photos straight in. Every way ends in the same `onFiles`.
//
//   <DropZone what="drawings" accept=".pdf" multiple maxSizeMb={100}
//     onFiles={(files) => upload(files)} />
//
// Three shapes:
//   box      (default) a big target: an upload arrow, one line of what to
//            drop, what it takes and how big, and Choose files
//   compact  one row, for a dialog field or a tight spot
//   wrap     drop onto an area that's already there (a list, a panel, the
//            chat box); its outline shows only while a file is dragged.
//            The area keeps its own buttons for choosing (`inputRef`
//            reaches this zone's picker).
//
// How it answers:
//   - A file dragged anywhere into the window: every zone on the page shows
//     a quiet "you can drop here" edge, so people see where files can go.
//   - Over the zone: a solid edge and a soft tint in the "you are here"
//     colors, a small lift, and the words say what letting go does
//     ("Let go to add 3 files"). A kind it can't take is refused while
//     still over it ("PDFs only"), with the cursor saying no.
//   - Let go, picked or pasted: files it can't take are named with the
//     reason under the zone ("plan.dwg isn't a PDF file."); the rest go on.
//   - Paste: with the zone, or anything in its part of the page, in focus,
//     a pasted image or file is added. A field keeps a paste of text.
//   - Touch screens never say "drop" (there's no dragging on a phone).
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Ban, Loader2, Upload, X, type LucideIcon } from "lucide-react";
import TakePhotosButton from "@/components/camera/TakePhotosButton";
import type { CameraFacing } from "@/components/camera/CameraSheet";
import FileThumb from "@/components/ui/FileThumb";
import { useFileDrag } from "@/hooks/useFileDrag";
import { checkFiles, describeAccept, hintLine, letGoWords } from "@/lib/fileDrop";
import { formatBytes } from "@/lib/formatBytes";
import { dropUploadRetry } from "@/lib/uploadRetry";

export type DropZoneVariant = "box" | "compact" | "wrap";

/** Files held before they're sent are shown, and each one can be taken
 *  back out: a zone given `files` must be given `onRemove` too. */
type Held =
  | { files?: undefined; onRemove?: undefined }
  | {
      /** The picked files: one shows in the zone (Replace and an X), many are listed under it, each with an X. */
      files: File[];
      onRemove: (index: number) => void;
    };

export type DropZoneProps = DropZoneBase & Held;

interface DropZoneBase {
  /** The files this place takes (already checked against accept and size). */
  onFiles: (files: File[]) => void;
  /** As for <input accept>: ".pdf", "image/*", ".xlsx,.csv". */
  accept?: string;
  multiple?: boolean;
  /** Bigger files are refused with the reason. */
  maxSizeMb?: number;
  disabled?: boolean;
  /** Said in the zone while it's off (E4: off, with the reason). */
  disabledWhy?: string;
  /** Working: a spinner and these words in place of the line; drops wait. */
  busy?: boolean | string;
  variant?: DropZoneVariant;
  /** What goes here, for "Drop drawings here or choose files". */
  what?: string;
  /** The whole main line, in place of the one made from `what`. */
  label?: React.ReactNode;
  /** Plain words for what it takes ("Excel or CSV"); worked out from accept. */
  kinds?: string;
  /** The muted line, in place of "PDF · up to 25 MB". */
  hint?: React.ReactNode;
  /** The choose button's words; "Choose files" or "Choose a file". */
  chooseLabel?: string;
  /** The app's camera on touch screens, for places that take pictures. */
  photos?: boolean | { title?: string; max?: number; facing?: CameraFacing; label?: string; doneLabel?: (n: number) => string };
  /** Takes nothing right now, and says why: while a file is over it and
   *  when one is let go ("Two photos fill the cover. Take one off first."). */
  refuse?: string | null;
  /** Refused files go here instead of under the zone. */
  onReject?: (messages: string[]) => void;
  /** Take the whole drop instead (dragged folders); onFiles isn't called for drops. */
  onDropEvent?: (e: React.DragEvent) => void;
  /** Words while a file is over it, for n files ("Let go to import the schedule"). */
  letGo?: (count: number) => string;
  /** This zone's file picker, for a caller's own button (wrap). */
  inputRef?: React.Ref<HTMLInputElement>;
  /** The picker chooses a folder (its files come with their paths). */
  directory?: boolean;
  /** The picker's id, so a <label htmlFor> elsewhere can open it. */
  inputId?: string;
  /** In place of the upload arrow. */
  icon?: LucideIcon;
  /** Paste into this zone from its part of the page (on unless false). */
  paste?: boolean;
  className?: string;
  /** wrap: the area files drop onto. box and compact: shown under the words. */
  children?: React.ReactNode;
}

// ── Paste from anywhere in the zone's part of the page ───────────────
// One document listener for every zone. A paste with files goes to the
// one zone nearest the focus, never past a dialog's edge; when two zones
// are equally near, nobody guesses.
const zones = new Map<HTMLElement, (files: File[]) => void>();
const editable = (el: Element | null) => !!el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
function onDocPaste(e: ClipboardEvent) {
  if (e.defaultPrevented) return;
  const files = Array.from(e.clipboardData?.files ?? []);
  if (!files.length) return;
  const target = e.target instanceof Element ? e.target : null;
  // A field keeps a paste that carries words (Excel cells come with a picture too).
  if (editable(target) && (e.clipboardData?.types ?? []).includes("text/plain")) return;
  const start = target && target !== document.body ? target : null;
  // Nothing in focus while a dialog is open: not sure where it belongs.
  if (!start && document.querySelector("[role='dialog'], [aria-modal='true']")) return;
  const live = [...zones.keys()].filter((z) => z.isConnected && z.getClientRects().length > 0);
  for (let n: Element | null = start ?? document.body; n; n = n.parentElement) {
    const node = n;
    let inside = live.filter((z) => node.contains(z));
    // A zone inside another wins over the one around it.
    inside = inside.filter((z) => !inside.some((o) => o !== z && z.contains(o)));
    if (inside.length === 1) {
      e.preventDefault();
      zones.get(inside[0])?.(files);
      return;
    }
    if (inside.length > 1) return;
    if (node.matches("[role='dialog'], [aria-modal='true']")) return;
  }
}
function registerZone(el: HTMLElement, take: (files: File[]) => void) {
  if (zones.size === 0) document.addEventListener("paste", onDocPaste);
  zones.set(el, take);
  return () => {
    zones.delete(el);
    if (zones.size === 0) document.removeEventListener("paste", onDocPaste);
  };
}

/** Hands the picker to a caller's ref (an object or a callback). */
function setRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as React.RefObject<T | null>).current = value;
}

/** How many drop zones this one sits inside. */
const ZoneDepth = React.createContext(0);

const quietButton =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-8 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] shadow-[var(--shadow-control)]";

export default function DropZone({
  onFiles, accept, multiple = false, maxSizeMb, disabled = false, disabledWhy, busy, variant = "box",
  what, label, kinds: kindsProp, hint, chooseLabel, photos, files, onRemove, refuse, onReject, onDropEvent, letGo,
  inputRef, directory = false, inputId, icon, paste = true, className = "", children,
}: DropZoneProps) {
  const pickerRef = useRef<HTMLInputElement | null>(null);
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const hintId = useId();
  const errId = useId();
  const off = disabled || !!busy;
  const kinds = kindsProp ?? describeAccept(accept);

  const take = useCallback((list: File[]) => {
    if (off || !list.length) return;
    if (refuse) { if (onReject) onReject([refuse]); else setErrors([refuse]); return; }
    const { accepted, refused } = checkFiles(list, { accept, multiple, maxSizeMb, kinds });
    if (onReject) { if (refused.length) onReject(refused); setErrors([]); }
    else setErrors(refused);
    if (accepted.length) onFiles(accepted);
  }, [off, refuse, accept, multiple, maxSizeMb, kinds, onReject, onFiles]);

  const drag = useFileDrag(take, off, refuse ? undefined : onDropEvent, { accept, kinds: kindsProp, multiple, refuse });
  // A zone inside another (a cover row inside the package) draws its
  // answer above the outer one's.
  const depth = React.useContext(ZoneDepth);
  const lift = depth > 0 ? { zIndex: 20 + depth } : undefined;

  // Paste from this zone's part of the page.
  const takeRef = useRef(take);
  useEffect(() => { takeRef.current = take; }, [take]);
  useEffect(() => {
    const el = zoneRef.current;
    if (!el || !paste || off) return;
    return registerZone(el, (fs) => takeRef.current(fs));
  }, [paste, off]);

  const setInput = useCallback((el: HTMLInputElement | null) => {
    pickerRef.current = el;
    setRef(inputRef, el);
  }, [inputRef]);

  const choose = () => { if (!off) pickerRef.current?.click(); };

  const input = (
    <input
      ref={setInput}
      id={inputId}
      type="file"
      accept={accept}
      multiple={multiple || directory}
      disabled={off}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      {...(directory ? { webkitdirectory: "", directory: "" } as Record<string, string> : {})}
      onChange={(e) => {
        const list = Array.from(e.target.files ?? []);
        e.target.value = "";
        // A folder comes as many files, whatever `multiple` says.
        if (directory) { if (list.length) onFiles(list); return; }
        take(list);
      }}
    />
  );

  const errorLines = errors.length > 0 && (
    <div id={errId} role="alert" className="mt-2 flex flex-col gap-1">
      {errors.map((m, i) => (
        <p key={i} className="flex items-start gap-1.5 text-body text-[var(--state-overdue-text)]">
          <AlertCircle aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{m}</span>
          {i === 0 && (
            <button type="button" onClick={() => setErrors([])} aria-label="Dismiss"
              className="ml-auto shrink-0 -my-1 h-6 w-6 pointer-coarse:h-11 pointer-coarse:w-11 grid place-items-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
              <X aria-hidden className="w-3.5 h-3.5" />
            </button>
          )}
        </p>
      ))}
    </div>
  );

  // ── wrap: drop onto an area that's already there ────────────────────
  if (variant === "wrap") {
    const showEdge = drag.over || drag.page;
    return (
      <>
      <div ref={zoneRef} {...drag.bind} className={`relative ${className}`}>
        <ZoneDepth.Provider value={depth + 1}>{children}</ZoneDepth.Provider>
        {input}
        {showEdge && (
          <div aria-hidden style={lift} className={`pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-[inherit] border-2 transition-colors duration-150 motion-reduce:transition-none ${
            drag.refused
              ? "border-solid border-[var(--state-overdue)] bg-[var(--color-surface)]/80"
              : drag.over
                ? "border-solid border-[var(--color-current)] bg-[var(--color-accent-soft)]/90"
                : "border-dashed border-[var(--color-current)] bg-[var(--color-accent-soft)]/30"}`}>
            {/* Sticky, so on a tall list the words stay on screen. */}
            <span className={`sticky top-[40vh] bottom-[40vh] inline-flex items-center gap-2 max-w-[calc(100%-16px)] rounded-lg px-3 py-2 text-body font-medium shadow-[var(--shadow-control)] bg-[var(--color-surface)] ${
              drag.refused ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"}`}>
              {drag.refused ? <Ban className="w-4 h-4 shrink-0" /> : <Upload className="w-4 h-4 shrink-0 text-[var(--color-current)]" />}
              <span className="min-w-0">
                {drag.refused ?? (drag.over ? (letGo ?? ((n: number) => letGoWords(n, multiple)))(drag.count) : `Drop ${what ?? (multiple ? "files" : "a file")} here`)}
              </span>
            </span>
          </div>
        )}
        <span className="sr-only" aria-live="polite">{drag.over ? (drag.refused ?? drag.say) : ""}</span>
      </div>
      {errorLines}
      </>
    );
  }

  // ── box and compact ─────────────────────────────────────────────────
  // Holding its one file: the zone is a row showing the file, to replace
  // or remove it. Many files are listed under the zone.
  const held = !multiple && files?.length ? files[0] : null;
  const compact = variant === "compact" || !!held;
  const Icon = busy ? Loader2 : drag.refused ? Ban : icon ?? Upload;
  const noun = what ?? (multiple ? "files" : "a file");
  const chooseWords = chooseLabel ?? (held ? "Replace" : multiple ? "Choose files" : "Choose a file");
  const sub = hint !== undefined ? hint : hintLine(kinds, maxSizeMb);
  const photoOpts = photos ? (photos === true ? {} : photos) : null;

  // The main line, by state. A phone gets words without "drop".
  const normal: React.ReactNode = label ?? (
    <>
      <span className="pointer-coarse:hidden">{compact ? `Drop ${noun} here` : `Drop ${noun} here or choose ${multiple ? "files" : "a file"}`}</span>
      <span className="pointer-fine:hidden">Add {noun}</span>
    </>
  );
  let line: React.ReactNode;
  if (busy) line = typeof busy === "string" ? busy : "Working";
  else if (disabled) line = disabledWhy ?? normal;
  else if (drag.refused) line = drag.refused;
  else if (drag.over) line = (letGo ?? ((n: number) => letGoWords(n, multiple)))(drag.count);
  else if (drag.page) line = held ? "Drop here to replace it" : `Drop ${noun} here`;
  else line = normal;
  const name = disabled && disabledWhy
    ? `${chooseWords}. ${disabledWhy}`
    : held ? `Replace ${held.name}`
      : typeof label === "string" ? `${chooseWords}. ${label}` : `${chooseWords}${what ? `: ${what}` : ""}`;
  // The held file shows in place of the words until a drag or work says otherwise.
  const showHeld = !!held && !busy && !drag.over && !drag.page && !(disabled && disabledWhy);

  const state = drag.refused ? "refused" : drag.over ? "over" : drag.page ? "page" : "idle";
  const edge = {
    idle: `${held ? "border-solid" : "border-dashed"} border-[var(--color-border-strong)] ${off ? "" : "hover:bg-[var(--color-surface-2)]"}`,
    page: "border-dashed border-[var(--color-current)] bg-[var(--color-accent-soft)]/40",
    over: "border-solid border-[var(--color-current)] bg-[var(--color-accent-soft)] motion-safe:scale-[1.01] motion-safe:-translate-y-0.5",
    refused: "border-solid border-[var(--state-overdue)] bg-[var(--color-surface-2)]",
  }[state];
  const iconColor = state === "refused" ? "text-[var(--state-overdue-text)]" : state === "idle" ? "text-[var(--color-text-muted)]" : "text-[var(--color-current)]";

  // The main line and the hint under it.
  const words = (
    <span className={`min-w-0 flex flex-col ${compact ? "flex-1" : "items-center"}`}>
      <span className={`font-medium ${compact ? "text-body" : "text-reading"} ${state === "refused" ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"} break-words`}>{line}</span>
      {sub && <span id={hintId} className="text-caption text-[var(--color-text-muted)]">{sub}</span>}
    </span>
  );

  const target = (
    <div
      role="button"
      tabIndex={off ? -1 : 0}
      aria-disabled={off || undefined}
      aria-label={name}
      aria-describedby={[sub && !showHeld ? hintId : "", errors.length ? errId : ""].filter(Boolean).join(" ") || undefined}
      onClick={choose}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); }
      }}
      className={`dz-target ui-field-bare min-w-0 ${off ? "cursor-not-allowed" : "cursor-pointer"} ${compact
        // One row. When a narrow phone would leave the words under 5.5rem
        // beside the button, the button drops under them: the words are
        // never squeezed to a sliver that breaks mid-word.
        ? `flex-1 flex items-center gap-x-3 gap-y-1 min-h-11 ${showHeld ? "" : "flex-wrap"}`
        : "flex flex-col items-center text-center gap-2 w-full"}`}
    >
      {showHeld && held ? (
        <>
          <FileThumb file={held} size={32} />
          <span className="min-w-0 flex-1 flex flex-col">
            <span className="truncate text-body font-medium text-[var(--color-text)]" title={held.name}>{held.name}</span>
            <span className="text-caption text-[var(--color-text-muted)]">{formatBytes(held.size)}</span>
          </span>
        </>
      ) : (
        compact ? (
          // The icon and the words stay together as one piece of the row,
          // and ask for room for about a dozen letters (5.5rem of words).
          <span className="min-w-0 flex-[1_1_7.5rem] flex items-center gap-3">
            <Icon aria-hidden className={`shrink-0 w-5 h-5 transition-colors duration-150 motion-reduce:transition-none ${iconColor} ${busy ? "animate-spin motion-reduce:animate-none" : ""} ${state === "over" ? "dz-bob" : ""}`} />
            {words}
          </span>
        ) : (
          <>
            {/* The arrow sits in a soft circle that lights up, and bobs, while
                a file is over it (decoration: nothing waits on it; none with
                reduced motion). */}
            <span aria-hidden className={`grid place-items-center w-14 h-14 rounded-full transition-[background-color,scale] duration-150 ease-out motion-reduce:transition-none ${
              state === "refused" ? "bg-[color-mix(in_srgb,var(--state-overdue)_12%,var(--color-surface))]"
                : state === "over" ? "bg-[color-mix(in_srgb,var(--color-current)_16%,var(--color-surface))] motion-safe:scale-110"
                  : state === "page" ? "bg-[color-mix(in_srgb,var(--color-current)_10%,var(--color-surface))]"
                    : "bg-[var(--color-surface-2)]"}`}>
              <Icon className={`w-7 h-7 transition-colors duration-150 motion-reduce:transition-none ${iconColor} ${busy ? "animate-spin motion-reduce:animate-none" : ""} ${state === "over" ? "dz-bob" : ""}`} />
            </span>
            {words}
          </>
        )
      )}
      {!busy && (
        <span aria-hidden className={`${quietButton} shrink-0 ${off ? "opacity-50" : "hover:bg-[var(--color-surface-2)]"} ${compact ? "" : "mt-1"}`}>{chooseWords}</span>
      )}
    </div>
  );

  return (
    <div className={className}>
      <div
        ref={zoneRef}
        {...drag.bind}
        style={state !== "idle" ? lift : undefined}
        onClick={(e) => {
          // A click on the zone's empty edge chooses too; its buttons keep theirs.
          if (e.target === e.currentTarget) choose();
        }}
        className={`relative rounded-xl transition-[scale,translate,background-color,border-color] duration-150 ease-out motion-reduce:transition-none has-[.dz-target:focus-visible]:outline-2 has-[.dz-target:focus-visible]:outline-offset-2 has-[.dz-target:focus-visible]:outline-[var(--color-focus)] ${off ? "opacity-60" : ""} ${edge} ${compact
          ? "border flex flex-wrap items-center gap-2 px-3 py-1"
          : "border-2 flex flex-col items-center gap-2 px-4 py-6 sm:px-6 sm:py-8"}`}
      >
        {target}
        {photoOpts && !busy && (
          <TakePhotosButton
            title={photoOpts.title ?? "Photos"}
            max={photoOpts.max ?? (multiple ? undefined : 1)}
            facing={photoOpts.facing}
            label={photoOpts.label}
            doneLabel={photoOpts.doneLabel}
            disabled={off}
            onFiles={take}
            className={`ui-press ${quietButton} shrink-0 hover:bg-[var(--color-surface-2)] disabled:opacity-50`}
          />
        )}
        {held && onRemove && !busy && (
          <button type="button" onClick={() => { dropUploadRetry(held.name); onRemove(0); }} disabled={off} aria-label={`Remove ${held.name}`} title="Remove"
            className="ui-press shrink-0 -mr-1 h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50">
            <X aria-hidden className="w-4 h-4" />
          </button>
        )}
        {children}
        {input}
        <span className="sr-only" aria-live="polite">{drag.over ? (drag.refused ?? drag.say) : ""}</span>
      </div>
      {errorLines}
      {multiple && files && files.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1" aria-label="Files picked">
          {files.map((f, i) => (
            <li key={`${f.name}-${f.size}-${f.lastModified}-${i}`} className="flex items-center gap-3 min-w-0 py-1">
              <FileThumb file={f} size={36} />
              <span className="min-w-0 flex-1 flex flex-col">
                <span className="truncate text-body font-medium text-[var(--color-text)]" title={f.name}>{f.name}</span>
                <span className="text-caption text-[var(--color-text-muted)]">{formatBytes(f.size)}</span>
              </span>
              {onRemove && (
                <button type="button" onClick={() => { dropUploadRetry(f.name); onRemove(i); }} disabled={!!busy} aria-label={`Remove ${f.name}`} title="Remove"
                  className="ui-press shrink-0 h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50">
                  <X aria-hidden className="w-4 h-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
