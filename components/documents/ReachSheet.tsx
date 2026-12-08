"use client";

// components/documents/ReachSheet.tsx — say what a library, folder or
// document covers (lib/estate/reach), and for a site-wide one, which
// equipment types it governs; for another facility's document, which of
// ours it is compared with.
//
// Owner, Dec 8: "the eps are applicable everywhere and should probably just
// be tied to the site", then ASME code books, other facilities' standards
// ("they apply but then again they dont"), procedures that are and aren't a
// unit's, site-wide safety documents. One question answers all of them:
// what does it cover? Set on the library, changed on a folder or one
// document; the nearest wins.

import React from "react";
import { Globe2, Factory, Cpu, Scale, Check, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input, FieldError } from "@/components/ui/Field";
import { friendlyError } from "@/lib/friendlyError";
import { categoryOf } from "@/lib/estateTree";
import {
  REACHES, REACH_INFO, docReach, folderReach, reachSource, rulesOver, suggestTypes, quietReach,
  type Reach, type ReachWorld, type ReachAnswer,
} from "@/lib/estate/reach";
import { loadReachSettings, setReach, setRules, setCompare, type ReachSettings } from "@/lib/estate/reachClient";

/** The roles the database lets change links (estate_edges RLS). */
export const REACH_EDITORS = new Set(["Admin", "DocCtrl", "Manager", "Supervisor"]);

export interface ReachTarget {
  kind: "library" | "folder" | "document";
  /** The library's, folder's or document's id (no prefix). */
  id: string;
  name: string;
  libraryId: string;
  /** A document's folder, or a folder's own id. */
  folderId?: string | null;
}

const ICON: Record<Reach, React.ComponentType<{ className?: string }>> = { site: Globe2, unit: Factory, equipment: Cpu, compare: Scale };

/** Every setting, rule and pair in the org, kept fresh after a save. */
export function useReachSettings(orgId: string | null | undefined) {
  const [data, setData] = React.useState<ReachSettings | null>(null);
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    if (!orgId) return;
    let live = true;
    loadReachSettings(orgId).then((d) => { if (live) setData(d); }).catch(() => { if (live) setData({ settings: new Map(), rules: [], compares: [] }); });
    return () => { live = false; };
  }, [orgId, nonce]);
  return { data, reload: () => setNonce((n) => n + 1) };
}

export function subjectOf(t: Pick<ReachTarget, "kind" | "id">): string {
  return t.kind === "library" ? `lib:${t.id}` : t.kind === "folder" ? `folder:${t.id}` : `doc:${t.id}`;
}

/** What a target covers now, and where that comes from. */
export function answerFor(world: ReachWorld, t: ReachTarget): ReachAnswer {
  if (t.kind === "document") return docReach(world, { id: t.id, libraryId: t.libraryId, folderId: t.folderId });
  if (t.kind === "folder") return folderReach(world, t.id, t.libraryId);
  return folderReach(world, null, t.libraryId);
}

/** What it would take from above with nothing set on it. */
function fromAbove(world: ReachWorld, t: ReachTarget): ReachAnswer {
  const without = new Map(world.settings);
  without.delete(subjectOf(t));
  return answerFor({ ...world, settings: without }, t);
}

const COVERS_SHORT: Record<Reach, string> = {
  site: "Covers the whole site",
  unit: "Covers one unit",
  equipment: "Covers equipment",
  compare: "For comparison only",
};

/** One line saying what this library or folder covers, with a button to
 *  see or change it. */
export function ReachLine({ world, target, folderName, onOpen, canEdit = true }: {
  world: ReachWorld | null; target: ReachTarget; folderName: (id: string) => string | undefined; onOpen: () => void;
  /** Off for people who can only read it: the button says Why. */
  canEdit?: boolean;
}) {
  if (!world) return null;
  const a = answerFor(world, target);
  const Icon = ICON[a.reach];
  const why = reachSource(a, { folder: folderName, library: (id) => world.libraries.get(id) });
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-[var(--color-text-muted)]">
      <Icon className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" aria-hidden />
      <span className="text-[var(--color-text)] font-medium">{COVERS_SHORT[a.reach]}</span>
      <span className="min-w-0 break-words">{why}</span>
      <button type="button" onClick={onOpen} className="min-h-8 pointer-coarse:min-h-11 px-1 font-medium text-[var(--color-link)] hover:underline">{canEdit ? "Change" : "Why"}</button>
    </div>
  );
}

/** Every equipment type on the site, by how many pieces carry it (the
 *  same names the map uses). */
async function loadTypes(orgId: string): Promise<string[]> {
  const { rows } = await fetchAllRows<{ tag: string; description: string | null; type_id: string | null; type_set: string | null }>((from, to) =>
    supabase.from("assets").select("tag, description, type_id, type_set:metadata->>typeSetBy").eq("org_id", orgId).eq("archived", false).order("id").range(from, to));
  const names = new Map<string, string>();
  if (rows.some((r) => r.type_id && r.type_set === "person")) {
    const { data } = await supabase.from("asset_types").select("id, name").eq("org_id", orgId);
    for (const t of (data as Array<{ id: string; name: string }> | null) ?? []) names.set(t.id, t.name);
  }
  const count = new Map<string, number>();
  for (const r of rows) {
    const c = categoryOf(r.tag, r.description, r.type_id && r.type_set === "person" ? names.get(r.type_id) : null);
    if (c === "Other equipment") continue;
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

interface DocHit { id: string; label: string }
const docLabel = (d: { document_number: string | null; title: string | null }) =>
  [d.document_number, d.title].filter(Boolean).join(" · ") || "Untitled";

export default function ReachSheet({ orgId, target, world, settings, canEdit, actor, folderName, onClose, onSaved }: {
  orgId: string;
  target: ReachTarget;
  world: ReachWorld;
  settings: ReachSettings;
  canEdit: boolean;
  actor: { userId: string | null; name: string | null };
  folderName: (id: string) => string | undefined;
  onClose: () => void;
  /** Saved: a line saying what changed, for the page's notice. */
  onSaved: (said: string) => void;
}) {
  const subject = subjectOf(target);
  const own = world.settings.get(subject) ?? null;
  const above = fromAbove(world, target);
  const names = { folder: folderName, library: (id: string) => world.libraries.get(id) };
  const [choice, setChoice] = React.useState<Reach | null>(own);
  const effective = choice ?? above.reach;

  // The types it governs: its own rules; what it takes from above is shown,
  // not edited here.
  const ownRules = React.useMemo(() => settings.rules.filter((r) => r.subject === subject).map((r) => r.category), [settings, subject]);
  const inherited = React.useMemo(() => {
    const at = target.kind === "document" ? { docId: undefined, folderId: target.folderId, libraryId: target.libraryId }
      : target.kind === "folder" ? { folderId: world.folderParent.get(target.id) ?? null, libraryId: target.libraryId }
      : null;
    if (!at) return [];
    return rulesOver(world, settings.rules, at).filter((c) => !ownRules.includes(c));
  }, [settings, world, target, ownRules]);
  const [types, setTypes] = React.useState<string[] | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(ownRules));
  React.useEffect(() => {
    if (effective !== "site" || types) return;
    let live = true;
    loadTypes(orgId).then((t) => { if (live) setTypes(t); }).catch(() => { if (live) setTypes([]); });
    return () => { live = false; };
  }, [effective, orgId, types]);
  const suggested = React.useMemo(() => (types ? suggestTypes(target.name, types) : []), [types, target.name]);

  // Another facility's document: which of ours it is compared with.
  const ownPairs = React.useMemo(() => settings.compares.filter((c) => c.theirs === subject).map((c) => c.ours), [settings, subject]);
  const [pairs, setPairs] = React.useState<DocHit[]>([]);
  React.useEffect(() => {
    if (!ownPairs.length) return;
    let live = true;
    void supabase.from("documents").select("id, document_number, title").in("id", ownPairs.map((p) => p.slice(4))).then(({ data }) => {
      if (live) setPairs(((data as Array<{ id: string; document_number: string | null; title: string | null }> | null) ?? []).map((d) => ({ id: `doc:${d.id}`, label: docLabel(d) })));
    });
    return () => { live = false; };
  }, [ownPairs]);
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<DocHit[]>([]);
  React.useEffect(() => {
    const term = q.replace(/[,()%*\\]/g, " ").trim();
    if (term.length < 2) { setHits([]); return; }
    let live = true;
    const t = window.setTimeout(() => {
      void supabase.from("documents").select("id, document_number, title").eq("org_id", orgId).neq("status", "Archived")
        .or(`document_number.ilike.%${term}%,title.ilike.%${term}%`).neq("id", target.id).limit(8)
        .then(({ data }) => { if (live) setHits(((data as Array<{ id: string; document_number: string | null; title: string | null }> | null) ?? []).map((d) => ({ id: `doc:${d.id}`, label: docLabel(d) }))); });
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [q, orgId, target.id]);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const rulesChanged = effective === "site" && (picked.size !== ownRules.length || ownRules.some((c) => !picked.has(c)));
  const pairsChanged = pairs.length !== ownPairs.length || pairs.some((p) => !ownPairs.includes(p.id));
  const changed = choice !== own || rulesChanged || (target.kind === "document" && effective === "compare" && pairsChanged);

  const save = async () => {
    setBusy(true); setError(null);
    try {
      if (choice !== own) await setReach(orgId, subject, choice, actor, target.name);
      if (rulesChanged) await setRules(orgId, subject, [...picked], actor, target.name);
      if (target.kind === "document" && effective === "compare" && pairsChanged) {
        for (const p of ownPairs) if (!pairs.some((x) => x.id === p)) await setCompare(orgId, subject, p, false, actor, { theirs: target.name, ours: p });
        for (const p of pairs) if (!ownPairs.includes(p.id)) await setCompare(orgId, subject, p.id, true, actor, { theirs: target.name, ours: p.label });
      }
      const parts: string[] = [];
      if (choice !== own) parts.push(choice ? `covers: ${REACH_INFO[choice].label.toLowerCase()}` : "takes what it covers from above");
      if (rulesChanged) parts.push(picked.size ? `applies to ${[...picked].join(", ")}` : "applies to no equipment type");
      if (target.kind === "document" && effective === "compare" && pairsChanged) parts.push(pairs.length ? `compared with ${pairs.map((p) => p.label).join(", ")}` : "compared with none of ours");
      onSaved(`Saved. ${target.name} ${parts.join("; ")}.`);
      onClose();
    } catch (e) { setError(friendlyError(e)); }
    finally { setBusy(false); }
  };

  const kindWord = target.kind === "library" ? "library" : target.kind === "folder" ? "folder" : "document";
  const option = (r: Reach | null) => {
    const shown = r ?? above.reach;
    const Icon = ICON[shown];
    const on = choice === r;
    return (
      <label key={r ?? "above"} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 min-h-11 ${canEdit ? "cursor-pointer" : ""} ${on ? "border-[var(--color-border-strong)] bg-[var(--color-surface-2)]" : "border-[var(--color-border)]"}`}>
        <input type="radio" name="reach" className="mt-1 w-4 h-4 shrink-0 accent-[var(--color-accent)]" checked={on} disabled={!canEdit} onChange={() => setChoice(r)} />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]">
            <Icon className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden />
            {r ? REACH_INFO[r].label : `${target.kind === "library" ? "From its name" : "As above"}: ${REACH_INFO[above.reach].label}`}
          </span>
          <span className="block text-caption text-[var(--color-text-muted)] break-words">
            {r ? REACH_INFO[r].help : reachSource(above, names).replace(/^set on/, "Set on").replace(/^guessed/, "Guessed")}
          </span>
        </span>
      </label>
    );
  };

  const toggle = (c: string) => setPicked((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  // Someone who can't change it sees only what it governs.
  const typeList = !canEdit ? [...picked] : types ? [...new Set([...suggested, ...[...picked].filter((c) => !types.includes(c)), ...types])] : [];

  return (
    <Modal onClose={onClose} size="md" dismissable={!busy} labelledBy="reach-title">
      <ModalHeader icon={ICON[effective]} title={<span id="reach-title">What this {kindWord} covers</span>} subtitle={target.name} onClose={busy ? undefined : onClose} />
      <ModalBody className="space-y-4">
        <p className="text-body text-[var(--color-text-muted)]">
          {target.kind === "library" ? "Everything in the library takes this, unless a folder or a document says otherwise." : target.kind === "folder" ? "Everything in the folder takes this, unless a folder inside it or a document says otherwise." : "Only this document."}
          {" "}Site-wide and comparison documents hang off the site on the map and are never gaps.
        </p>
        <fieldset className="space-y-2" disabled={!canEdit || busy}>
          <legend className="sr-only">What it covers</legend>
          {option(null)}
          {REACHES.map((r) => option(r))}
        </fieldset>

        {effective === "site" && (
          <section aria-labelledby="reach-types" className="space-y-2">
            <h3 id="reach-types" className="text-body font-semibold text-[var(--color-text)]">Equipment types it governs</h3>
            <p className="text-caption text-[var(--color-text-muted)]">Each piece of these types lists it under Standards that apply. No lines are drawn to every piece.{canEdit && " Leave all off for one that governs the whole site (piping, structures, electrical)."}</p>
            {inherited.length > 0 && <p className="text-caption text-[var(--color-text-muted)]">From above: {inherited.join(", ")}</p>}
            {canEdit && !types && <p className="text-caption text-[var(--color-text-muted)]">Reading the site&apos;s equipment types…</p>}
            {!canEdit && !typeList.length && <p className="text-caption text-[var(--color-text-muted)]">None set here.</p>}
            {canEdit && types && !typeList.length && <p className="text-caption text-[var(--color-text-muted)]">No equipment types on the site yet.</p>}
            {typeList.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {typeList.map((c) => {
                  const on = picked.has(c), hint = !ownRules.length && suggested.includes(c) && !on;
                  return (
                    <button key={c} type="button" disabled={!canEdit || busy} aria-pressed={on} onClick={() => toggle(c)}
                      className={`inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 px-2.5 rounded-full border text-body font-medium disabled:opacity-60 ${on
                        ? "border-[var(--color-border-strong)] bg-[var(--color-surface-2)] text-[var(--color-text)]"
                        : hint ? "border-dashed border-[var(--color-border-strong)] text-[var(--color-text)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`}>
                      {on && <Check className="w-3.5 h-3.5" aria-hidden />}{c}{hint && <span className="text-caption text-[var(--color-text-muted)]">suggested</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {target.kind === "document" && effective === "compare" && (
          <section aria-labelledby="reach-pairs" className="space-y-2">
            <h3 id="reach-pairs" className="text-body font-semibold text-[var(--color-text)]">Our document it compares with</h3>
            <p className="text-caption text-[var(--color-text-muted)]">Our document on the same topic. Both cards say so, and the map draws one quiet line between them.</p>
            {pairs.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-body">
                <span className="min-w-0 flex-1 break-words text-[var(--color-text)]">{p.label}</span>
                {canEdit && <button type="button" disabled={busy} onClick={() => setPairs((s) => s.filter((x) => x.id !== p.id))} aria-label={`Take off ${p.label}`}
                  className="shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)]"><X className="w-4 h-4" aria-hidden /></button>}
              </div>
            ))}
            {canEdit && (
              <>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-faint)]" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find our document by number or title" aria-label="Find our document" className="pl-9" />
                </div>
                {hits.filter((h) => !pairs.some((p) => p.id === h.id)).map((h) => (
                  <button key={h.id} type="button" onClick={() => { setPairs((s) => [...s, h]); setQ(""); }}
                    className="w-full text-left min-h-11 px-3 rounded-lg text-body text-[var(--color-text)] hover:bg-[var(--color-surface-2)] break-words">{h.label}</button>
                ))}
              </>
            )}
          </section>
        )}

        {!canEdit && <p className="text-caption text-[var(--color-text-muted)]">Admins, Document Control, Managers and Supervisors can change this.</p>}
        {error && <FieldError>{error}</FieldError>}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose} disabled={busy}>{canEdit ? "Cancel" : "Close"}</Button>
        {canEdit && <Button onClick={() => void save()} loading={busy} disabled={!changed}>Save what it covers</Button>}
      </ModalFooter>
    </Modal>
  );
}

/** The world the sheet reasons in: this library's name, its folders'
 *  parents, everyone's settings. */
export function reachWorldOf(libraryId: string, libraryName: string, folders: Array<{ id: string; parentId?: string | null }>, settings: ReachSettings | null): ReachWorld | null {
  if (!settings) return null;
  return { libraries: new Map([[libraryId, libraryName]]), folderParent: new Map(folders.map((f) => [f.id, f.parentId ?? null])), settings: settings.settings };
}

export { quietReach };
