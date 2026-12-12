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
import HelpTooltip from "@/components/ui/HelpTooltip";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button, useActionFeedback } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { Skeleton, SkeletonText } from "@/components/ui/Skeleton";
import { Input, FieldError } from "@/components/ui/Field";
import { friendlyError } from "@/lib/friendlyError";
import { searchDocuments } from "@/lib/search";
import { Spinner } from "@/components/ui/Spinner";
import { sharedLoad, lastLoaded, keepLoaded } from "@/lib/warmLoads";
import { roomLastTime, keepRoomPart } from "@/lib/roomLastTime";
import { categoryOf } from "@/lib/estateTree";
import {
  REACHES, REACH_INFO, indexRules, docReach, folderReach, reachSource, rulesOver, suggestTypes, quietReach,
  reachSavePlan, settingsAfterPlan, reachSavedLine,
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

/** Every setting, rule and pair in the org. It starts from the last good
 *  read (lib/warmLoads, kept per workspace and account) and keeps it when
 *  a refresh fails. A failed first read is an error, never "nothing is
 *  set": that stated a guess over a person's setting, and a save from it
 *  could take rules off. */
export function useReachSettings(orgId: string | null | undefined, userId?: string | null) {
  const key = orgId ? `reach-settings:${orgId}|${userId ?? ""}` : "";
  const [got, setGot] = React.useState<{ key: string; v: ReachSettings } | null>(null);
  const [failed, setFailed] = React.useState<{ key: string; error: unknown } | null>(null);
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    if (!orgId) return;
    let live = true;
    loadReachSettings(orgId).then(
      (v) => { keepLoaded(key, v); if (live) { setGot({ key, v }); setFailed(null); } },
      (e: unknown) => { if (live) setFailed({ key, error: e }); },
    );
    return () => { live = false; };
  }, [orgId, key, nonce]);
  // This visit's own read (or a save's result). The sheet edits only on
  // this: a form opened on an older read kept its choice when the fresh
  // read landed, lit Save untouched and wrote the old choice back.
  const fresh = got && got.key === key ? got.v : null;
  const data = (fresh ?? lastLoaded<ReachSettings>(key)) ?? null;
  // Only when there is nothing to show: a failed refresh keeps the last read.
  const error = !data && failed && failed.key === key ? failed.error : null;
  // This visit's read failed, whether or not an older read is on show (for the sheet).
  const refreshError = failed && failed.key === key ? failed.error : null;
  const reload = React.useCallback(() => { setFailed(null); setNonce((n) => n + 1); }, []);
  // A save's result, shown at once; the read after it confirms.
  const put = React.useCallback((v: ReachSettings) => { if (!key) return; keepLoaded(key, v); setGot({ key, v }); }, [key]);
  return { data, fresh, error, refreshError, reload, put };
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
export function ReachLine({ world, target, folderName, onOpen, canEdit = true, error, onRetry, roomKey }: {
  world: ReachWorld | null; target: ReachTarget; folderName: (id: string) => string | undefined; onOpen: () => void;
  /** Off for people who can only read it: the button says Why. */
  canEdit?: boolean;
  /** The settings read failed and there is no earlier read to show. */
  error?: unknown;
  onRetry?: () => void;
  /** Names the place (lib/roomLastTime): the room the answer took here last
   *  time on this device is held while it is read. On a phone the answer
   *  wraps to three rows, and a one-row wait let it push the page down. */
  roomKey?: string | null;
}) {
  const box = React.useRef<HTMLDivElement | null>(null);
  const held = React.useMemo(() => roomLastTime(roomKey ?? null)?.reach ?? 0, [roomKey]);
  const kept = React.useRef(-1);
  React.useEffect(() => {
    const h = world ? box.current?.offsetHeight ?? 0 : 0;
    if (!roomKey || !h || h === kept.current) return;
    kept.current = h;
    keepRoomPart(roomKey, { reach: h });
  });
  // No settings yet. After a failed read say so, never a guess stated as
  // fact. While reading, hold the line's height so what is under it does
  // not jump down when the answer lands.
  if (!world) {
    if (error) return <ErrorNote compact className="min-h-8 pointer-coarse:min-h-11 content-center" title="Couldn't read what this covers." next="" onRetry={onRetry} />;
    return (
      <div role="status" className="flex items-start min-h-8 pointer-coarse:min-h-11" style={held ? { minHeight: held } : undefined}>
        <span className="sr-only">Reading what this covers</span>
        <Skeleton className="w-56 max-w-full mt-2 pointer-coarse:mt-3.5" />
      </div>
    );
  }
  const a = answerFor(world, target);
  const Icon = ICON[a.reach];
  const why = reachSource(a, { folder: folderName, library: (id) => world.libraries.get(id) });
  return (
    <div ref={box} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-[var(--color-text-muted)]">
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
  const { rows, error } = await fetchAllRows<{ tag: string; description: string | null; type_id: string | null; type_set: string | null }>((from, to) =>
    supabase.from("assets").select("tag, description, type_id, type_set:metadata->>typeSetBy").eq("org_id", orgId).eq("archived", false).order("id").range(from, to));
  // A failed read is not "no equipment types": the sheet says so and offers Try again.
  if (error) throw new Error(error);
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

function ReachForm({ onHold, orgId, target, world, settings, canEdit, actor, folderName, onClose, onSaved, onReread }: {
  orgId: string;
  target: ReachTarget;
  world: ReachWorld;
  settings: ReachSettings;
  canEdit: boolean;
  actor: { userId: string | null; name: string | null };
  folderName: (id: string) => string | undefined;
  onClose: () => void;
  /** Tells the sheet around it while a save is under way, so it can't be closed then. */
  onHold?: (held: boolean) => void;
  /** Saved: a line saying what changed, for the page's notice, and the
   *  settings as they now stand, for the page to show at once. */
  onSaved: (said: string, after: ReachSettings) => void;
  /** A save failed part way: the page reads the settings again. */
  onReread?: () => void;
}) {
  const subject = subjectOf(target);
  const own = world.settings.get(subject) ?? null;
  const above = fromAbove(world, target);
  const names = { folder: folderName, library: (id: string) => world.libraries.get(id) };
  const [choice, setChoice] = React.useState<Reach | null>(own);
  const effective = choice ?? above.reach;

  // The types it governs: its own rules; what it takes from above is shown,
  // not edited here.
  // Indexed by what they hang on, once per read of the settings.
  const rulesBy = React.useMemo(() => indexRules(settings.rules), [settings]);
  const ownRules = React.useMemo(() => rulesBy.get(subject) ?? [], [rulesBy, subject]);
  const inherited = React.useMemo(() => {
    const at = target.kind === "document" ? { docId: undefined, folderId: target.folderId, libraryId: target.libraryId }
      : target.kind === "folder" ? { folderId: world.folderParent.get(target.id) ?? null, libraryId: target.libraryId }
      : null;
    if (!at) return [];
    return rulesOver(world, rulesBy, at).filter((c) => !ownRules.includes(c));
  }, [rulesBy, world, target, ownRules]);
  // The site's equipment types. Read only for someone who can change them
  // (a viewer sees just what is set), and kept a few minutes per workspace
  // and account (lib/warmLoads), so the next open starts with the list.
  const typesKey = `reach-types:${orgId}|${actor.userId ?? ""}`;
  const [typesGot, setTypesGot] = React.useState<{ key: string; v: string[] } | null>(null);
  const [typesFailed, setTypesFailed] = React.useState(false);
  const [typesTry, setTypesTry] = React.useState(0);
  const types = (typesGot && typesGot.key === typesKey ? typesGot.v : lastLoaded<string[]>(typesKey)) ?? null;
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(ownRules));
  const wantTypes = canEdit && effective === "site";
  React.useEffect(() => {
    if (!wantTypes) return;
    let live = true;
    sharedLoad(typesKey, () => loadTypes(orgId), { maxAgeMs: 5 * 60_000 }).then(
      (v) => { if (live) { setTypesGot({ key: typesKey, v }); setTypesFailed(false); } },
      () => { if (live) setTypesFailed(true); },
    );
    return () => { live = false; };
  }, [wantTypes, orgId, typesKey, typesTry]);
  const suggested = React.useMemo(() => (types ? suggestTypes(target.name, types) : []), [types, target.name]);

  // Another facility's document: which of ours it is compared with.
  const ownPairs = React.useMemo(() => settings.compares.filter((c) => c.theirs === subject).map((c) => c.ours), [settings, subject]);
  // The saved pairs stand until he takes one off: only what he adds or
  // takes off here is written. (The list used to start empty and fill in
  // from a later read, so a save before that read, after a failed one, or
  // with a paired document he can't open, removed the pairs it didn't show.)
  const [labels, setLabels] = React.useState<Map<string, string>>(() => new Map());
  // Which pairs the names were last read for, and whether that read came
  // back. A failed read says so with Try again; it used to show every row
  // as "A document you can't open", which is a different thing.
  const pairsKey = ownPairs.join("|");
  const [namesRead, setNamesRead] = React.useState<{ key: string; ok: boolean } | null>(null);
  const [namesTry, setNamesTry] = React.useState(0);
  const [added, setAdded] = React.useState<DocHit[]>([]);
  const [removed, setRemoved] = React.useState<Set<string>>(() => new Set());
  React.useEffect(() => {
    if (!ownPairs.length) return;
    let live = true;
    const key = ownPairs.join("|");
    void supabase.from("documents").select("id, document_number, title").in("id", ownPairs.map((p) => p.slice(4))).then(({ data, error: readErr }) => {
      if (!live) return;
      if (readErr) { setNamesRead({ key, ok: false }); return; }
      const read = (data as Array<{ id: string; document_number: string | null; title: string | null }> | null) ?? [];
      // Added to the names already known, never in place of them.
      setLabels((m) => { const n = new Map(m); for (const d of read) n.set(`doc:${d.id}`, docLabel(d)); return n; });
      setNamesRead({ key, ok: true });
    }, () => { if (live) setNamesRead({ key, ok: false }); });
    return () => { live = false; };
  }, [ownPairs, namesTry]);
  const namesFor = namesRead && namesRead.key === pairsKey ? namesRead : null;
  const namesState = !ownPairs.length || namesFor?.ok ? "ok" : namesFor ? "failed" : "reading";
  const pairs: DocHit[] = React.useMemo(() => [
    ...ownPairs.filter((p) => !removed.has(p)).map((p) => ({
      id: p,
      // One added a moment ago keeps the name it was picked by.
      label: labels.get(p) ?? added.find((h) => h.id === p)?.label
        ?? (namesState === "ok" ? "A document you can't open" : namesState === "failed" ? "Name not read" : "Reading its name…"),
    })),
    ...added.filter((h) => !ownPairs.includes(h.id)),
  ], [ownPairs, removed, labels, namesState, added]);
  // A paired document this person can't open (deleted, or hidden from
  // them) stays paired until someone takes it off, and the sheet says so.
  const unnamed = namesState === "ok" && ownPairs.some((p) => !removed.has(p) && !labels.has(p) && !added.some((h) => h.id === p));
  const takeOff = (id: string) => {
    if (ownPairs.includes(id)) setRemoved((s) => new Set(s).add(id));
    else setAdded((s) => s.filter((x) => x.id !== id));
  };
  const putOn = (h: DocHit) => {
    if (ownPairs.includes(h.id)) setRemoved((s) => { const n = new Set(s); n.delete(h.id); return n; });
    else setAdded((s) => (s.some((x) => x.id === h.id) ? s : [...s, h]));
  };
  const [q, setQ] = React.useState("");
  // The app's own document search (lib/search), not a lesser one beside it.
  // The answer is kept with the words it answers, so "still looking" is
  // read from that and no flag is set in the effect.
  const term = q.trim();
  const [found, setFound] = React.useState<{ term: string; hits: DocHit[]; error: string | null } | null>(null);
  const findRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (term.length < 2) return;
    let live = true;
    const t = window.setTimeout(() => {
      void searchDocuments({ orgId, query: term, notStatus: "Archived", limit: 9 }).then(
        (rows) => {
          if (!live) return;
          const list = rows.filter((d) => d.status !== "Archived" && d.id !== target.id).slice(0, 8).map((d) => ({ id: `doc:${d.id}`, label: docLabel(d) }));
          setFound({ term, hits: list, error: null });
        },
        (e: unknown) => { if (live) setFound({ term, hits: [], error: friendlyError(e) }); },
      );
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [term, orgId, target.id]);
  const answer = term.length >= 2 && found && found.term === term ? found : null;
  const searching = term.length >= 2 && !answer;
  // One already on the list is not offered again.
  const hits = (answer?.hits ?? []).filter((h) => !pairs.some((p) => p.id === h.id));

  const [error, setError] = React.useState<string | null>(null);
  const saving = useActionFeedback();
  // Held while it saves and through the Saved moment after, so a second
  // tap can't save it twice or close it early.
  const busy = saving.loading || saving.done;
  // What a save would write (lib/estate/reach reachSavePlan, tested there).
  const plan = reachSavePlan({
    kind: target.kind, own, choice, above: above.reach, ownRules, picked: [...picked],
    ownPairs, removed: [...removed], added: added.map((h) => h.id),
  });
  const changed = plan.changed;

  const save = async () => {
    if (busy || !plan.changed) return;
    setError(null);
    const nameOf = (id: string) => labels.get(id) ?? added.find((h) => h.id === id)?.label ?? "a document";
    try {
      await saving.run(async () => {
        // In this order: what it covers, then its types, then its pairs.
        if (plan.reach) await setReach(orgId, subject, choice, actor, target.name);
        if (plan.rules) await setRules(orgId, subject, plan.rules, actor, target.name);
        // The pair writes go together, and every one is waited for, so the
        // read after a failure sees what really went through.
        const done = await Promise.allSettled([
          ...plan.pairsOff.map((p) => setCompare(orgId, subject, p, false, actor, { theirs: target.name, ours: nameOf(p) })),
          ...plan.pairsOn.map((p) => setCompare(orgId, subject, p, true, actor, { theirs: target.name, ours: nameOf(p) })),
        ]);
        const bad = done.find((d): d is PromiseRejectedResult => d.status === "rejected");
        if (bad) throw bad.reason instanceof Error ? bad.reason : new Error(String(bad.reason));
      });
    } catch (e) {
      setError(friendlyError(e));
      // Part of it may have gone through: the page reads again, so the
      // line and this sheet show what the database holds now.
      onReread?.();
      return;
    }
    onSaved(
      reachSavedLine(target.name, plan, choice, { off: plan.pairsOff.map(nameOf), on: plan.pairsOn.map(nameOf) }),
      settingsAfterPlan(settings, subject, choice, plan),
    );
    // The button shows Saved for a moment, then the sheet closes.
    window.setTimeout(onClose, 600);
  };

  // The sheet around this form owns the dialog: it is told while a save is
  // under way, so it can't be closed then.
  React.useEffect(() => { onHold?.(busy); }, [busy, onHold]);

  const kindWord = target.kind === "library" ? "library" : target.kind === "folder" ? "folder" : "document";
  const option = (r: Reach | null) => {
    const shown = r ?? above.reach;
    const Icon = ICON[shown];
    const on = choice === r;
    return (
      <label key={r ?? "above"} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 min-h-11 ${canEdit ? "cursor-pointer" : ""} ${on ? "border-[var(--color-border-strong)] bg-[var(--color-surface-2)]" : "border-[var(--color-border)]"}`}>
        <input type="radio" name="reach" className="mt-1 w-4 h-4 shrink-0" checked={on} disabled={!canEdit} onChange={() => setChoice(r)} />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]">
            <Icon className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden />
            {r ? REACH_INFO[r].label : `${target.kind === "library" ? "From its name" : "As above"}: ${REACH_INFO[above.reach].label}`}
          </span>
          <span className="block text-body text-[var(--color-text-muted)] break-words">
            {r ? REACH_INFO[r].help : reachSource(above, names).replace(/^set on/, "Set on").replace(/^guessed/, "Guessed")}
          </span>
        </span>
      </label>
    );
  };

  const toggle = (c: string) => setPicked((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  // Someone who can't change it sees only what it governs. An editor sees
  // what is ticked at once; the site's other types join when they are read.
  const typeList = !canEdit ? [...picked] : types ? [...new Set([...suggested, ...[...picked].filter((c) => !types.includes(c)), ...types])] : [...picked];

  return (
    <>
      <ModalHeader icon={ICON[effective]} title={<span id="reach-title">What this {kindWord} covers</span>} subtitle={target.name} onClose={busy ? undefined : onClose} />
      <ModalBody className="space-y-4">
        <div className="space-y-1 text-body text-[var(--color-text-muted)]">
          <p>{target.kind === "library" ? "Everything in the library takes this, unless a folder or a document says otherwise." : target.kind === "folder" ? "Everything in the folder takes this, unless a folder inside it or a document says otherwise." : "Only this document."}</p>
          {/* The longer reasons wait behind Why?, so the sheet does not open on a wall of small print. */}
          <HelpTooltip label="Why?">
            <div className="space-y-2">
              {REACHES.map((r) => <p key={r}><span className="font-medium">{REACH_INFO[r].label}.</span> {REACH_INFO[r].why}</p>)}
              <p>Site-wide and comparison documents hang off the site on the map and are never gaps.</p>
            </div>
          </HelpTooltip>
        </div>
        <fieldset className="space-y-2" disabled={!canEdit || busy}>
          <legend className="sr-only">What it covers</legend>
          {option(null)}
          {REACHES.map((r) => option(r))}
        </fieldset>

        {effective === "site" && (
          <section aria-labelledby="reach-types" className="space-y-2">
            <h3 id="reach-types" className="text-body font-semibold text-[var(--color-text)]">Equipment types it governs</h3>
            <p className="text-body text-[var(--color-text-muted)]">Each piece of these types lists it under Standards that apply. No lines are drawn to every piece.{canEdit && " Leave all off for one that governs the whole site (piping, structures, electrical)."}</p>
            {inherited.length > 0 && <p className="text-caption text-[var(--color-text-muted)]">From above: {inherited.join(", ")}</p>}
            {canEdit && !types && !typesFailed && <p role="status" className="text-caption text-[var(--color-text-muted)]">Reading the site&apos;s equipment types…</p>}
            {canEdit && !types && typesFailed && <ErrorNote compact title="Couldn't read the site's equipment types." next="" onRetry={() => { setTypesFailed(false); setTypesTry((n) => n + 1); }} />}
            {!canEdit && !typeList.length && <p className="text-caption text-[var(--color-text-muted)]">None set here.</p>}
            {canEdit && types && !typeList.length && <p className="text-caption text-[var(--color-text-muted)]">No equipment types on the site yet.</p>}
            {/* Someone who can't change it reads what is set as a sentence, not as faded buttons. */}
            {!canEdit && typeList.length > 0 && <p className="text-body text-[var(--color-text)] break-words">Applies to {typeList.join(", ")}</p>}
            {canEdit && typeList.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pointer-coarse:gap-2.5">
                {typeList.map((c) => {
                  const on = picked.has(c), hint = !ownRules.length && suggested.includes(c) && !on;
                  // The app's chip (.ui-chip), so a picked type looks like a picked
                  // chip everywhere else. A chip never wraps, so a long name shortens.
                  return (
                    <button key={c} type="button" disabled={busy} aria-pressed={on} onClick={() => toggle(c)}
                      className={`ui-chip max-w-full ${hint ? "!border-dashed" : ""}`}>
                      {on && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden />}
                      <span className="min-w-0 truncate">{c}</span>
                      {hint && <span className="shrink-0 text-caption text-[var(--color-text-muted)]">suggested</span>}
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
            <p className="text-body text-[var(--color-text-muted)]">Our document on the same topic. Both cards say so, and the map draws one quiet line between them.</p>
            {namesState === "failed" && <ErrorNote compact title="Couldn't read these documents' names." next="" onRetry={() => { setNamesRead(null); setNamesTry((n) => n + 1); }} />}
            {unnamed && <p className="text-body text-[var(--color-text-muted)]">A document you can&apos;t open stays paired until someone takes it off.</p>}
            {pairs.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-body">
                <span className="min-w-0 flex-1 break-words text-[var(--color-text)]">{p.label}</span>
                {canEdit && <button type="button" disabled={busy} onClick={() => takeOff(p.id)} aria-label={`Take off ${p.label}`}
                  className="shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)]"><X className="w-4 h-4" aria-hidden /></button>}
              </div>
            ))}
            {canEdit && (
              <div ref={findRef} className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-faint)]" aria-hidden />
                  {/* On a touch screen the box goes to the top of the sheet when tapped, so the matches under it have room above the keyboard. */}
                  <Input type="search" enterKeyHint="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
                    onFocus={() => { if (window.matchMedia("(pointer: coarse)").matches) findRef.current?.scrollIntoView({ block: "start" }); }}
                    placeholder="Find our document by number or title" aria-label="Find our document" className="pl-9" />
                </div>
                {searching && <p role="status" className="flex items-center gap-2 min-h-11 px-3 text-body text-[var(--color-text-muted)]"><Spinner size="sm" />Looking…</p>}
                {answer?.error && <FieldError>{answer.error}</FieldError>}
                {answer && !answer.error && answer.hits.length === 0 && <p className="px-3 text-body text-[var(--color-text-muted)]">No document matches. Try its number or a word from the title.</p>}
                {answer && !answer.error && answer.hits.length > 0 && hits.length === 0 && <p className="px-3 text-body text-[var(--color-text-muted)]">Already on the list above.</p>}
                {hits.map((h) => (
                  <button key={h.id} type="button" onClick={() => { putOn(h); setQ(""); }}
                    className="w-full text-left min-h-11 px-3 rounded-lg text-body text-[var(--color-text)] hover:bg-[var(--color-surface-2)] break-words">{h.label}</button>
                ))}
              </div>
            )}
          </section>
        )}

        {!canEdit && <p className="text-caption text-[var(--color-text-muted)]">Admins, Document Control, Managers and Supervisors can change this.</p>}
        {error && <FieldError>{error}</FieldError>}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose} disabled={busy}>{canEdit ? "Cancel" : "Close"}</Button>
        {canEdit && <Button {...saving.state} doneLabel="Saved" onClick={() => void save()} disabled={!changed && !saving.done}>Save what it covers</Button>}
      </ModalFooter>
    </>
  );
}

/** The covers sheet. It opens the moment it is asked for: while the
 *  settings are still being read it shows a loading body with Save off,
 *  and after a failed read it says so with Try again. It never opens for
 *  editing on settings that were not read. */
export default function ReachSheet({ world, settings, loadError, onRetry, ...form }: Omit<React.ComponentProps<typeof ReachForm>, "world" | "settings" | "onHold"> & {
  world: ReachWorld | null;
  settings: ReachSettings | null;
  /** The settings read failed and there is no earlier read to show. */
  loadError?: unknown;
  onRetry?: () => void;
}) {
  // A save under way holds the sheet open (the form says when).
  const [held, setHeld] = React.useState(false);
  const { target, canEdit, onClose } = form;
  const ready = !!world && !!settings;
  // One Modal for both bodies, so the sheet does not close and open again
  // when the settings land.
  return (
    <Modal onClose={onClose} size="md" dismissable={!(ready && held)} labelledBy="reach-title">
      {world && settings ? <ReachForm {...form} world={world} settings={settings} onHold={setHeld} /> : (
        <>
          <ModalHeader icon={ICON.site} title={<span id="reach-title">What this {target.kind} covers</span>} subtitle={target.name} onClose={onClose} />
          <ModalBody className="space-y-4">
            {loadError
              ? <ErrorNote compact title="Couldn't read what this covers." next="" onRetry={onRetry} />
              : <SkeletonText lines={5} />}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={onClose}>{canEdit ? "Cancel" : "Close"}</Button>
            {canEdit && <Button disabled>Save what it covers</Button>}
          </ModalFooter>
        </>
      )}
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
