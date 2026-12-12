"use client";

// lib/pfd/readJob.ts - a PFD being read, kept outside the card that asked
// for it. Reading a drawing takes about a minute; the card that starts it
// goes away when another unit is picked, the phone sheet is lowered or
// Home is left. The read carries on and is saved all the same, and the
// card picks it back up when it is opened again. One read at a time (the
// reader is heavy). Only Stop reading ends one.

import type { UnitPfd } from "@/lib/pfdMaps";
import { forgetLoad } from "@/lib/warmLoads";

/** Which units' flows are switched on, kept in the browser. */
export const PFD_SHOWN_KEY = "site-map:pfd-shown";

export interface PfdJob {
  orgId: string; unit: string; docId: string; label: string;
  /** 0..1 of the read. */
  share: number;
  words: string;
  /** The read is done and being saved (nothing left to stop). */
  saving: boolean;
}

/** How the last read for a unit ended, until the card is told. */
export interface PfdJobEnd {
  /** Plain words (stopped, nothing found, the file can't be read). */
  said?: string;
  /** It failed; trying again could work. */
  failed?: { error: unknown; docId: string; label: string };
}

export interface PfdJobs { job: PfdJob | null; ends: ReadonlyMap<string, PfdJobEnd> }

let running: { job: PfdJob; ctl: AbortController } | null = null;
const ends = new Map<string, PfdJobEnd>();
let snap: PfdJobs = { job: null, ends: new Map() };
const subs = new Set<() => void>();
const savedSubs = new Set<(p: UnitPfd) => void>();
const EMPTY: PfdJobs = { job: null, ends: new Map() };

const keyOf = (orgId: string, unit: string) => `${orgId}|${unit}`;
function emit() {
  snap = { job: running ? { ...running.job } : null, ends: new Map(ends) };
  for (const f of subs) f();
}

export const pfdJobs = {
  subscribe(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; },
  get(): PfdJobs { return snap; },
  /** For the server's first draw. */
  none(): PfdJobs { return EMPTY; },
  /** Hear each read that was saved (Home adds it to its maps). */
  onSaved(f: (p: UnitPfd) => void): () => void { savedSubs.add(f); return () => { savedSubs.delete(f); }; },
  /** The card took the news: forget how the last read for the unit ended. */
  clear(orgId: string, unit: string) { if (ends.delete(keyOf(orgId, unit))) emit(); },
  stop() { running?.ctl.abort(); },
  /** Start reading a unit's drawing. False when another read is running. */
  start(x: { orgId: string; unit: string; doc: { id: string; label: string }; userId: string; userName: string | null }): boolean {
    if (running) return false;
    const ctl = new AbortController();
    const me = { job: { orgId: x.orgId, unit: x.unit, docId: x.doc.id, label: x.doc.label, share: 0, words: "Opening the drawing", saving: false }, ctl };
    running = me;
    const k = keyOf(x.orgId, x.unit);
    ends.delete(k);
    emit();
    const set = (p: Partial<PfdJob>) => { if (running === me) { Object.assign(me.job, p); emit(); } };
    void (async () => {
      try {
        const { loadPfdFile } = await import("@/lib/pfd/sheet");
        const { readPfd } = await import("@/lib/pfd/run");
        const { saveUnitPfd } = await import("@/lib/pfdMaps");
        const file = await loadPfdFile(x.doc.id);
        const book = await readPfd(file.bytes, (p) => set({ share: p.share, words: `Reading sheet ${p.page} of ${p.pages}` }), ctl.signal);
        if (!book.links.length) {
          ends.set(k, { said: `No flows found on ${file.label}. The app reads PDFs drawn in CAD; a scanned drawing can't be read yet.` });
          return;
        }
        set({ share: 1, words: "Saving", saving: true });
        const saved = await saveUnitPfd({ orgId: x.orgId, unitCode: x.unit, documentId: x.doc.id, versionId: file.versionId, revision: file.revision, book, userId: x.userId, userName: x.userName });
        // The next visit to Home reads the maps again.
        forgetLoad(`pfd-maps:${x.orgId}`);
        if (savedSubs.size) for (const f of savedSubs) f(saved);
        else {
          // Home isn't open: the flow is still switched on for the unit.
          try {
            const v = JSON.parse(localStorage.getItem(PFD_SHOWN_KEY) ?? "[]");
            const on = new Set<string>(Array.isArray(v) ? v.filter((s) => typeof s === "string") : []);
            on.add(x.unit);
            localStorage.setItem(PFD_SHOWN_KEY, JSON.stringify([...on]));
          } catch { /* kept for this visit only */ }
        }
      } catch (e) {
        const name = (e as Error)?.name;
        if (name === "AbortError") ends.set(k, { said: "Stopped. Nothing was saved." });
        // Words written for people (no file, not a PDF) are said as they are.
        else if (name === "PfdProblem") ends.set(k, { said: (e as Error).message });
        else ends.set(k, { failed: { error: e, docId: x.doc.id, label: x.doc.label } });
      } finally {
        if (running === me) running = null;
        emit();
      }
    })();
    return true;
  },
};
