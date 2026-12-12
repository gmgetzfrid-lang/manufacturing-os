"use client";

// InlineAddRow: add a line the way you would in a spreadsheet. A few boxes
// in one row under the list, each with its name above it, Enter
// adds it and the row is ready for the next one. Rows copied from Excel
// and pasted into the first box are added all at once. Anything else about
// the line is filled in later, on the line itself (design rules W1, F12).
//
// Only the boxes marked `required` must be filled; the rest can stay
// blank. A miss says which box and keeps everything typed (V2, V5).

import React, { useId, useRef, useState } from "react";
import { Plus, Check } from "lucide-react";
import { controlClass } from "@/components/ui/Field";
import { useDraft } from "@/hooks/useDraft";
import { useInSheet } from "@/components/ui/InSheet";
import { Button } from "@/components/ui/Button";
import { MoreDetails } from "@/components/ui/MoreDetails";

export interface AddField {
  key: string;
  /** The box's name, shown above it, and the example when the box is
   *  empty and no placeholder is given. */
  label: string;
  placeholder?: string;
  /** "select": a pick from `options` (no typing); "date": the calendar
   *  opens on a click anywhere in the box. */
  type?: "text" | "date" | "number" | "select";
  /** The choices of a select; the first is what a blank box means. */
  options?: Array<{ value: string; label: string }>;
  /** Tailwind width for the box on wide screens ("w-28", "flex-1"). */
  width?: string;
  /** Suggestions while typing (work orders, people, units). */
  list?: string[];
  required?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  /** In a sheet: half the row even on a phone, for a box that holds a few
   *  characters (size, quantity). Two in a row sit side by side. */
  half?: boolean;
  /** Optional and seldom filled: folded behind "More details" with the
   *  others marked so, under the boxes that are always there. */
  more?: boolean;
}

/** What a save or paste says back: a plain string is a problem to fix;
 *  `{ ok: true, text }` is a result to confirm ("Added 12, skipped the
 *  header row"). */
export type AddResult = void | string | { ok: boolean; text: string };

export function InlineAddRow({ fields, onAdd, onPasteRows, addLabel = "Add", what = "line", disabled, disabledWhy, draftKey, wrap = false, ownRow = false }: {
  /** Many boxes: wrap onto more lines at every width, not one long row. */
  wrap?: boolean;
  /** The button on a row of its own under the boxes. Beside the last box it
   *  read as adding to that box ("Add" next to a name: another name?). */
  ownRow?: boolean;
  fields: AddField[];
  /** Save one line. Throw (or return a message) to keep the boxes as typed. */
  onAdd: (values: Record<string, string>) => Promise<AddResult>;
  /** Lines pasted from a spreadsheet, each split into its cells, in the
   *  order of `fields`. Without it, a paste is plain text. `progress` puts
   *  what the save is doing on the button ("Adding 12 lines"). */
  onPasteRows?: (rows: string[][], progress: (text: string) => void) => Promise<AddResult>;
  /** The button's words; from what's typed when it depends on it ("Add to WO 1001"). */
  addLabel?: string | ((values: Record<string, string>) => string);
  /** The word for one line in messages ("material", "punch item"). */
  what?: string;
  disabled?: boolean;
  disabledWhy?: string;
  /** Keep what is typed but not yet added across a reload (per person). */
  draftKey?: string | null;
}) {
  const blank = () => Object.fromEntries(fields.map((f) => [f.key, ""]));
  const [v, setV] = useState<Record<string, string>>(blank);
  const draft = useDraft<Record<string, string>>(draftKey ?? null, v, setV, (x) => !Object.values(x).some((y) => y?.trim()));
  const [busy, setBusy] = useState(false);
  // What a paste is doing now, said on the button.
  const [doing, setDoing] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const id = useId();

  const missing = fields.find((f) => f.required && !v[f.key]?.trim());
  const add = async () => {
    if (busy || disabled) return;
    if (missing) { setNote({ ok: false, text: `Type the ${missing.label.toLowerCase()} to add it.` }); return; }
    setBusy(true); setNote(null);
    try {
      const msg = await onAdd(Object.fromEntries(fields.map((f) => [f.key, v[f.key]?.trim() ?? ""])));
      if (typeof msg === "string" && msg) { setNote({ ok: false, text: msg }); return; }
      if (msg && typeof msg === "object" && !msg.ok) { setNote(msg); return; }
      const name = v[fields[0].key]?.trim();
      setV(blank());
      draft.clear();
      setNote(msg && typeof msg === "object" ? msg : { ok: true, text: name ? `Added ${name}.` : `Added the ${what}.` });
      first.current?.focus();
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message || `The ${what} wasn't added. Try again.` });
    } finally { setBusy(false); }
  };

  const onPaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!onPasteRows) return;
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.trim())) return; // one value: an ordinary paste
    e.preventDefault();
    const rows = text.replace(/\r/g, "").split("\n").map((l) => l.split("\t").map((c) => c.trim())).filter((r) => r.some(Boolean));
    if (!rows.length) return;
    setBusy(true); setNote(null);
    try {
      const msg = await onPasteRows(rows, setDoing);
      setNote(typeof msg === "string" && msg ? { ok: false, text: msg }
        : msg && typeof msg === "object" ? msg
        : { ok: true, text: `Added ${rows.length} ${what}${rows.length === 1 ? "" : "s"}.` });
    } catch (err) {
      setNote({ ok: false, text: (err as Error).message || "The pasted lines weren't added. Try again." });
    } finally { setBusy(false); setDoing(null); }
  };

  const label = typeof addLabel === "function" ? addLabel(v) : addLabel;
  // In a sheet (a dialog on a computer) the page-wide row doesn't fit: the
  // boxes go two across, the first and the button on rows of their own.
  const inSheet = useInSheet();
  // In a sheet this button is the one that does the work, so it is the
  // accent button and Done in the footer stays quiet (two outline buttons
  // read the same). On a page it stays an outline: the page has its own
  // main button.
  const button = inSheet ? (
    <Button type="submit" variant="primary" loading={busy} disabled={disabled}
      className="w-full !h-auto min-h-10 pointer-coarse:min-h-11 py-2 !whitespace-normal">
      {!busy && <Plus aria-hidden className="w-4 h-4 shrink-0" />}
      {busy ? (doing ?? "Adding") : label}
    </Button>
  ) : (
    <button
      type="submit"
      disabled={disabled || busy}
      className={`ui-press shrink-0 inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 ${ownRow ? "max-sm:w-full min-w-0" : ""}`}
    >
      <Plus aria-hidden className="w-4 h-4 shrink-0" /> <span className="truncate">{busy ? (doing ?? "Adding") : label}</span>
    </button>
  );

  // The boxes folded behind "More details" (`more`); the rest are always there.
  const extra = fields.filter((f) => f.more);
  // Where a box sits. On the page: its own width. In a sheet: two across, a
  // whole row each on a phone unless marked `half`; the first box, and a
  // last one left with no neighbour, take a whole row.
  const place = (f: AddField, i: number): string => {
    if (!inSheet) return f.width ?? (i === 0 ? "flex-1 min-w-[12rem]" : "w-full sm:w-36");
    const list = fields.filter((x) => !x.more === !f.more), n = list.indexOf(f), lead = !f.more;
    const whole = (lead && n === 0) || (n === list.length - 1 && list.length % 2 === (lead ? 0 : 1));
    return whole ? "col-span-2" : f.half ? "" : "col-span-2 sm:col-span-1";
  };
  // Every box is built here, once; the folded ones are drawn inside the fold.
  const boxes = fields.map((f, i) => (
          <label key={f.key} className={`flex flex-col gap-1 min-w-0 ${place(f, i)}`}>
            {/* The box's name stays in sight while typing (rule F2). */}
            <span className="text-body font-medium text-[var(--color-text-muted)] truncate">{f.label}{f.required ? "" : <span className="font-normal"> (optional)</span>}</span>
            {f.type === "select" ? (
              <select
                value={v[f.key] ?? ""}
                disabled={disabled || busy}
                onChange={(e) => { setV((o) => ({ ...o, [f.key]: e.target.value })); if (note && !note.ok) setNote(null); }}
                className={controlClass}
              >
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input
                ref={i === 0 ? first : undefined}
                type={f.type === "number" ? "text" : f.type ?? "text"}
                inputMode={f.inputMode ?? (f.type === "number" ? "decimal" : undefined)}
                enterKeyHint={i === fields.length - 1 ? "done" : "next"}
                list={f.list?.length ? `${id}-${f.key}` : undefined}
                value={v[f.key] ?? ""}
                placeholder={f.placeholder ?? f.label}
                disabled={disabled || busy}
                onChange={(e) => { setV((o) => ({ ...o, [f.key]: e.target.value })); if (note && !note.ok) setNote(null); }}
                onPaste={i === 0 ? onPaste : undefined}
                // The calendar on a click anywhere in a date box, not only its icon.
                onClick={f.type === "date" ? (e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* the browser's own way */ } } : undefined}
                className={controlClass}
              />
            )}
            {f.list?.length ? <datalist id={`${id}-${f.key}`}>{f.list.map((o) => <option key={o} value={o} />)}</datalist> : null}
          </label>
  ));

  return (
    <div>
      <form
        onSubmit={(e) => { e.preventDefault(); void add(); }}
        className={inSheet ? "grid grid-cols-2 gap-3 items-end" : `flex flex-wrap ${wrap ? "gap-x-2 gap-y-3" : "sm:flex-nowrap gap-2"} items-end`}
        aria-label={`Add ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}`}
      >
        {boxes.filter((_, i) => !fields[i].more)}
        {/* The seldom-filled boxes, folded: the line says how many are there
            and how many hold something. A draft brought back opens it when
            one of them is filled (the key starts it again). */}
        {extra.length > 0 && (
          <div className={inSheet ? "col-span-2" : "basis-full"}>
            <MoreDetails key={draft.restored ? "restored" : "typed"} filled={extra.filter((f) => v[f.key]?.trim()).length} total={extra.length}>
              <div className={inSheet ? "grid grid-cols-2 gap-3 items-end" : "flex flex-wrap gap-x-2 gap-y-3 items-end"}>
                {boxes.filter((_, i) => fields[i].more)}
              </div>
            </MoreDetails>
          </div>
        )}
        {inSheet ? (
          <div className="col-span-2 flex">
            {button}
          </div>
        ) : ownRow ? (
          <div className="basis-full flex">
            {button}
          </div>
        ) : button}
      </form>
      <p role={note && !note.ok ? "alert" : "status"} className={`min-h-5 mt-1 text-body ${note && !note.ok ? "font-medium text-[var(--state-overdue-text)]" : "text-[var(--color-text-muted)]"}`}>
        {disabled && disabledWhy ? disabledWhy
          : note ? <span className="inline-flex items-center gap-1.5">{note.ok && <Check aria-hidden className="w-4 h-4 text-[var(--state-released)]" />}{note.text}</span>
          : onPasteRows ? "Enter adds it. Rows copied from Excel can be pasted into the first box." : "Enter adds it."}
      </p>
    </div>
  );
}

export default InlineAddRow;
