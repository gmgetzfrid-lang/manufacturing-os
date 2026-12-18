"use client";

// CrewNames - the names the crafts on a step-out's crews go by, changed in
// a sheet: each craft's short name (on every step and the printed page)
// and its full name, a craft added or taken off the list. Kept for this
// project, or by an admin for the whole site (every project that keeps no
// names of its own). A step keeps each person's craft by a key that never
// changes, so a new name shows on every step already written.

import React, { useRef, useState } from "react";
import { Plus, Users, X } from "lucide-react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { field as fieldCls } from "@/components/admin/kit";
import { sayError } from "@/components/projects/sayError";
import { appConfirm } from "@/components/providers/DialogProvider";
import { craftCode, craftsProblem, namedCrafts, type CraftName } from "@/lib/stepOut";

/** The names in force for a step-out, and how they're changed. */
export interface CrewNaming {
  list: CraftName[];
  /** Whose they are: this project's own, the site's, or the app's to start with. */
  from: "project" | "site" | "app";
  /** An admin: may keep the names for the whole site. */
  canSite: boolean;
  /** The site keeps its own names (a project with its own can go back to them). */
  siteHasOwn: boolean;
  save: (list: CraftName[], where: "project" | "site") => Promise<void>;
  /** The project stops keeping its own names. */
  useSite: () => Promise<void>;
}

type Row = { id: string; key: string | null; code: string; word: string };
let rowSeq = 0;
const rowId = () => `cn_${(rowSeq += 1)}`;
const FORM = "crew-names-form";
/** A craft typed on a step, as it reads ("FITTER" for the key "FITTER#2"). */
const typedCode = (t: string) => craftCode(t.replace(/#\d+$/, ""));
const linkBtn = "min-h-10 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline";

export default function CrewNames({ naming, typed = [], projectName, onClose }: {
  naming: CrewNaming;
  /** Crafts typed on this step-out that the list doesn't have. They are
   *  shown apart and join the list only when asked to. */
  typed?: string[];
  projectName?: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => naming.list.map((c) => ({ id: rowId(), key: c.key, code: c.code, word: c.word })));
  // Crafts taken off in this sheet, each with its place, so one tap puts it back.
  const [off, setOff] = useState<Array<{ row: Row; at: number }>>([]);
  // Names kept for the site are changed for the site (an admin), unless they say this project only.
  const [where, setWhere] = useState<"project" | "site">(naming.canSite && naming.from === "site" ? "site" : "project");
  const [saving, setSaving] = useState<"save" | "site" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const said = (rs: Row[]) => JSON.stringify(rs.map((r) => [r.key, r.code, r.word]));
  const first = useRef(said(rows));
  const set = (id: string, patch: Partial<Row>) => { setErr(null); setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r))); };
  // The newest row's short name, in view and ready to type in.
  const toLastRow = () => requestAnimationFrame(() => {
    const made = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].pop();
    made?.scrollIntoView({ block: "nearest" });
    made?.querySelector<HTMLInputElement>("input")?.focus();
  });
  const add = () => { setErr(null); setRows((rs) => [...rs, { id: rowId(), key: null, code: "", word: "" }]); toLastRow(); };
  // A craft typed on this step-out joins the list under the key its steps already use.
  const addTyped = (t: string) => { setErr(null); setRows((rs) => [...rs, { id: rowId(), key: t, code: typedCode(t), word: "" }]); toLastRow(); };
  const takeOff = (r: Row) => {
    setErr(null);
    const at = rows.findIndex((x) => x.id === r.id);
    setRows((rs) => rs.filter((x) => x.id !== r.id));
    // An empty row just goes; a craft with a name can be put back (a typed one goes back under the list).
    if ((r.code.trim() || r.word.trim()) && !(r.key && typed.includes(r.key))) setOff((o) => [...o, { row: r, at }]);
  };
  const putBack = (o: { row: Row; at: number }) => {
    setErr(null);
    setRows((rs) => { const next = [...rs]; next.splice(Math.min(o.at, next.length), 0, o.row); return next; });
    setOff((xs) => xs.filter((x) => x.row.id !== o.row.id));
  };
  // Typed on this step-out and not (yet) on the list.
  const typedOff = typed.filter((t) => !rows.some((r) => r.key === t));

  // Closing with names changed and not saved asks first (a tap outside the sheet would lose them).
  const close = async () => {
    if (saving) return;
    if (said(rows) !== first.current && !(await appConfirm({ title: "Close without saving the crew names?", message: "The names you changed here are not kept.", confirmLabel: "Close without saving" }))) return;
    onClose();
  };
  const save = async () => {
    const problem = craftsProblem(rows);
    if (problem) { setErr(problem); return; }
    // A craft keeps its key; a new one takes its short name as its key (one typed back in gets its own back).
    const out = namedCrafts(rows, naming.list);
    setSaving("save"); setErr(null);
    try { await naming.save(out, naming.canSite ? where : "project"); onClose(); }
    catch (e) { setErr(sayError(e)); }
    finally { setSaving(null); }
  };
  const backToSite = async () => {
    const whose = naming.siteHasOwn ? "the site's" : "the app's";
    if (!(await appConfirm({ title: `Use ${whose} crew names in this project?`, message: `This project's own names are dropped. Every step already written shows ${whose} names, here and on the printed page.`, confirmLabel: `Use ${whose} names` }))) return;
    setSaving("site"); setErr(null);
    try { await naming.useSite(); onClose(); }
    catch (e) { setErr(sayError(e)); }
    finally { setSaving(null); }
  };

  const cols = "grid grid-cols-[6.5rem_minmax(0,1fr)_2.25rem] pointer-coarse:grid-cols-[6.5rem_minmax(0,1fr)_2.75rem] gap-2 items-center";
  const project = projectName || "this project";
  return (
    <Modal onClose={() => void close()} label="Crew names">
      <ModalHeader icon={Users} title="Crew names" onClose={() => void close()}
        subtitle={naming.from === "project" ? `${projectName || "This project"} keeps its own names.` : naming.from === "site" ? "These are the site's names." : "These are the names the app starts with."} />
      <ModalBody>
        <form id={FORM} aria-label="Crew names" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {/* Where they're kept, first: this project, or (an admin) the whole site. */}
          {naming.canSite ? (
            <div className="grid gap-2">
              <div id="cn-where" className="text-body font-medium text-[var(--color-text)]">Keep these names for</div>
              <div role="radiogroup" aria-labelledby="cn-where" className="inline-flex flex-wrap justify-self-start rounded-lg border border-[var(--color-border-strong)] p-0.5">
                {([["project", "This project"], ["site", "The whole site"]] as const).map(([w, word]) => (
                  <button key={w} type="button" role="radio" aria-checked={where === w} onClick={() => setWhere(w)}
                    className={`h-9 pointer-coarse:h-11 px-3 rounded-md text-body font-medium ${where === w ? "bg-[var(--color-text)] text-[var(--color-surface)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>{word}</button>
                ))}
              </div>
              <p className="text-caption text-[var(--color-text-muted)]">
                {where === "site"
                  ? `Every project's step-outs and printed packages use them from now on${naming.from === "project" ? `. ${project} drops its own names and uses them too` : ", this one too"}. Another project that keeps its own names stays as it is.`
                  : `Only ${project === "this project" ? "this project's" : `${project}'s`} step-outs and printed packages use them.`}
              </p>
            </div>
          ) : (
            <p className="text-caption text-[var(--color-text-muted)]">Kept for {project}: only its step-outs and printed packages use them. An admin can keep names for the whole site.</p>
          )}

          <div ref={list} className="grid gap-2">
            <p className="text-body text-[var(--color-text-muted)]">The short name goes on every step and the printed page. Steps already written follow a new name.</p>
            <div aria-hidden className={`${cols} text-caption font-medium text-[var(--color-text-muted)]`}><span>Short name</span><span>Full name</span><span /></div>
            {rows.map((r) => (
              <div key={r.id} data-row className={cols}>
                <input aria-label={`Short name${r.word.trim() ? ` for ${r.word.trim()}` : ""}`} value={r.code} maxLength={12} autoComplete="off" autoCapitalize="characters" placeholder="MECH"
                  onChange={(e) => set(r.id, { code: e.target.value.toUpperCase() })} className={`${fieldCls} font-semibold`} />
                <input aria-label={`Full name${r.code.trim() ? ` for ${r.code.trim()}` : ""}`} value={r.word} maxLength={40} autoComplete="off" placeholder="Mechanical"
                  onChange={(e) => set(r.id, { word: e.target.value })} className={fieldCls} />
                <button type="button" aria-label={`Take ${r.code.trim() || r.word.trim() || "this craft"} off the list`} onClick={() => takeOff(r)}
                  className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]"><X aria-hidden className="w-4 h-4" /></button>
              </div>
            ))}
            {/* Taken off by a tap: said, with the way back, until the sheet is saved. */}
            {off.map((o) => (
              <div key={o.row.id} role="status" className="flex flex-wrap items-center gap-x-3 text-body text-[var(--color-text-muted)]">
                <span><b className="font-semibold text-[var(--color-text)]">{o.row.code.trim() || o.row.word.trim()}</b> taken off the list.</span>
                <button type="button" onClick={() => putBack(o)} aria-label={`Put ${o.row.code.trim() || o.row.word.trim()} back on the list`} className={linkBtn}>Undo</button>
              </div>
            ))}
            <button type="button" onClick={add} className={`justify-self-start ${linkBtn}`}><Plus aria-hidden className="inline w-4 h-4 -mt-0.5 mr-1" />Add a craft</button>
          </div>

          {/* Crafts typed on a step here that the list doesn't have: they join it only when asked to. */}
          {typedOff.length > 0 && (
            <div className="grid gap-1">
              <p className="text-body text-[var(--color-text-muted)]">On this step-out, not on the list:</p>
              {typedOff.map((t) => (
                <div key={t} className="flex flex-wrap items-center gap-x-3">
                  <span className="text-body font-semibold text-[var(--color-text)]">{typedCode(t)}</span>
                  <button type="button" onClick={() => addTyped(t)} aria-label={`Add ${typedCode(t)} to the list`} className={linkBtn}>Add to the list</button>
                </div>
              ))}
            </div>
          )}
          {/* A problem with what's typed already says what to fix; only a save that failed says "try again". */}
          {err && <ErrorNote title={err} next={err === craftsProblem(rows) ? "" : undefined} />}
        </form>
      </ModalBody>
      {/* The save stays in view however long the list is. */}
      <ModalFooter>
        {naming.from === "project" && (
          <Button type="button" variant="ghost" className="sm:mr-auto" loading={saving === "site"} disabled={!!saving} onClick={() => void backToSite()}>{naming.siteHasOwn ? "Use the site's names here" : "Go back to the app's names"}</Button>
        )}
        <Button type="button" variant="secondary" disabled={!!saving} onClick={() => void close()}>Cancel</Button>
        <Button type="submit" form={FORM} loading={saving === "save"} disabled={!!saving}>{naming.canSite && where === "site" ? "Save for the whole site" : "Save for this project"}</Button>
      </ModalFooter>
    </Modal>
  );
}
