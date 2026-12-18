"use client";

// ListChanges - what a new work order list did to the packages, said where
// it matters: before the list goes in (what each package will get), on the
// Plan tab after (which packages to open, which to delete), and inside a
// package (what came and went, the pages that calls for, one tap each).
// The rules are lib/packageSync.

import React, { useState } from "react";
import { Check, Package, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { appConfirm } from "@/components/providers/DialogProvider";
import { sayError } from "@/components/projects/sayError";
import { purgeItemFiles } from "@/lib/packageItemFiles";
import { changeWords, groupsWithPackages, packageChanges, packageName, syncPackages, type PackageChange } from "@/lib/packageSync";
import { sayPackagesChanged, updatePackages, type PackageKit, type ProjectPackages } from "@/lib/woPackages";
import type { ScopeWO } from "@/lib/woIntake";

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);
const titles = (l: Array<{ title: string }>) => l.map((f) => f.title).join(", ");

/** What to do about one change, in a few words. */
function todo(c: PackageChange): string {
  const st = c.pkg.status;
  if (!c.group) return st === "issued" ? "Printed: file it when it comes back." : "Delete it, or put its work orders back in the list.";
  if (!c.applied) {
    return st === "approved" ? "Approved before the change: update it, then approve it again."
      : st === "issued" ? "Printed before the change: update it, then print it again."
      : "Its cover and contents update when a planner next opens this list.";
  }
  const pages = [c.addForms.length ? `add ${titles(c.addForms)}` : "", c.dropForms.length ? `take out ${titles(c.dropForms)}` : ""].filter(Boolean).join(", ");
  const head = st === "issued" ? "Updated. Print it again" : "Cover and contents updated";
  return pages ? `${head}; ${pages}.` : `${head}. Check its pages.`;
}

/** On the Plan tab: every package the list changed, to open or delete. */
export default function ListChanges({ className = "", orgId, projectId, changes, canManage, onOpen, onChanged, bare = false }: {
  className?: string; orgId: string; projectId: string; changes: PackageChange[]; canManage: boolean; tz?: string;
  /** In a sheet that already says what this is: no tint, no heading of its own. */
  bare?: boolean;
  onOpen: (key: string) => void;
  onChanged: (next: ProjectPackages) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openable = changes.filter((c) => c.group);

  const remove = async (c: PackageChange) => {
    const pages = c.pkg.items.length;
    if (!(await appConfirm({
      title: `Delete the package for ${packageName(c.pkg)}?`,
      message: `None of its work orders is in the list now. ${pages ? `Its ${pages} ${s(pages, "page", "pages")} and the photos and files in it go with it. ` : ""}This can't be undone.`,
      confirmLabel: "Delete the package", tone: "danger",
    }))) return;
    setBusy(c.key); setError(null);
    try {
      const next = await updatePackages(orgId, projectId, (all) => {
        const { [c.key]: gone, ...rest } = all.packages;
        void gone;
        return { ...all, packages: rest };
      });
      for (const it of c.pkg.items) purgeItemFiles(it);
      onChanged(next);
      sayPackagesChanged(projectId);
    } catch (e) { setError(sayError(e)); } finally { setBusy(null); }
  };

  return (
    <section aria-labelledby="list-changes" className={`${className} grid gap-2 ${bare ? "" : "rounded-md bg-[color-mix(in_srgb,var(--state-held)_12%,transparent)] px-3 py-2.5"}`}>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${bare && !(canManage && openable.length > 1) ? "sr-only" : ""}`}>
        {/* On a phone the heading takes the line and the button goes under it. */}
        <h3 id="list-changes" className={`min-w-0 flex-1 basis-56 text-body font-semibold text-[var(--state-held-text)] ${bare ? "sr-only" : ""}`}>
          The work order list changed {changes.length} {s(changes.length, "package", "packages")}
        </h3>
        {canManage && openable.length > 1 && (
          <Button variant="secondary" onClick={() => onOpen(openable[0].key)}><Package className="w-4 h-4" /> Go through them</Button>
        )}
      </div>
      {error && <ErrorNote title={error} />}
      <ul className="grid gap-1.5">
        {changes.map((c) => (
          <li key={c.key} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 ${bare ? "border border-[var(--color-border)]" : "bg-[var(--color-surface)]"}`}>
            <span className="min-w-0 flex-1 basis-60">
              <span className="block text-body font-medium text-[var(--color-text)] break-words">
                {c.pkg.equipment}{c.pkg.wos.length > 0 && <span className="font-normal text-[var(--color-text-muted)]"> · {packageName(c.pkg)}</span>}
              </span>
              <span className="block text-caption text-[var(--color-text-muted)] break-words">
                <span className="font-medium text-[var(--color-text)]">{changeWords(c)}</span> · {todo(c)}
              </span>
            </span>
            {c.group ? (
              <button type="button" onClick={() => onOpen(c.key)}
                className="inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                <Package aria-hidden className="w-3.5 h-3.5" />Open the package
              </button>
            ) : canManage && (c.pkg.status === "draft" || c.pkg.status === "approved") ? (
              <Button variant="ghost" onClick={() => void remove(c)} loading={busy === c.key} disabled={!!busy}><Trash2 className="w-4 h-4" /> Delete</Button>
            ) : (
              // Printed or filed, its work orders off the list: it still opens (its scans, and filing).
              <button type="button" onClick={() => onOpen(c.key)}
                className="inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                <Package aria-hidden className="w-3.5 h-3.5" />Open the package
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Before a list goes in: what it does to the packages already built. */
export function ListChangesPreview({ all, before, after, kit }: { all: ProjectPackages; before: ScopeWO[]; after: ScopeWO[]; kit: PackageKit | null }) {
  const had = new Map(packageChanges(all, before, kit).map((c) => [c.key, changeWords(c)]));
  const synced = syncPackages(all, after).next;
  const changes = packageChanges(synced, after, kit).filter((c) => had.get(c.key) !== changeWords(c));
  const known = new Set(before.map((x) => x.wo));
  const fresh = [...groupsWithPackages(after, synced.packages)].filter(([k, g]) => !synced.packages[k] && !g.some((x) => x.pkg) && g.every((x) => !known.has(x.wo))).length;
  if (!changes.length && !fresh) return null;
  return (
    <div>
      <div className="text-body font-semibold text-[var(--color-text)]">Packages · {changes.length + fresh}</div>
      <ul className="mt-0.5 grid gap-0.5 text-body text-[var(--color-text)] max-h-48 overflow-y-auto">
        {changes.map((c) => (
          <li key={c.key} className="break-words">
            <span className="font-medium">{all.packages[c.key]?.equipment ?? c.pkg.equipment}</span>: {changeWords(c)}. {todo(c)}
          </li>
        ))}
        {fresh > 0 && <li>{fresh} new {s(fresh, "piece", "pieces")} of equipment: build {s(fresh, "its package", "their packages")} from the kit after.</li>}
      </ul>
    </div>
  );
}

/** Inside a package: what the list changed, the pages it calls for, and
 *  Got it (or, approved or printed before the change, Update it). */
export function ListChangeNote({ change: c, group, stepOutStarted, busy, canManage, when, onAddForms, onTakeOut, onAck, onUpdate }: {
  change: PackageChange; group: ScopeWO[]; stepOutStarted: boolean; busy: boolean; canManage: boolean;
  when: (iso: string) => string;
  onAddForms: (ids: string[]) => void; onTakeOut: (itemIds: string[]) => void; onAck: () => void; onUpdate: () => void;
}) {
  const what = new Map(group.map((x) => [x.wo, x.what]));
  const st = c.pkg.status;
  const link = "min-h-9 pointer-coarse:min-h-11 inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 disabled:opacity-50";
  const at = c.pkg.listChange?.at;
  return (
    <section aria-labelledby="pb-list-change" className="rounded-lg border border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_8%,var(--color-surface))] p-3 grid gap-1.5">
      <h3 id="pb-list-change" className="text-reading font-semibold text-[var(--color-text)] flex items-center gap-2">
        <RefreshCw aria-hidden className="w-4 h-4 text-[var(--state-held-text)]" />
        {c.applied || st === "draft" ? "The work order list changed this package" : `The list changed after it was ${st === "issued" ? "printed" : "approved"}`}
        {c.applied && at && <span className="font-normal text-caption text-[var(--color-text-muted)]">{when(at)}</span>}
      </h3>
      {c.added.length > 0 && (
        <p className="text-body text-[var(--color-text)]"><b>Added</b>: {c.added.map((w) => `WO ${w}${what.get(w) ? ` (${what.get(w)})` : ""}`).join(", ")}</p>
      )}
      {c.dropped.length > 0 && <p className="text-body text-[var(--color-text)]"><b>Dropped</b>: {c.dropped.map((w) => `WO ${w}`).join(", ")}</p>}
      {c.applied ? (
        <p className="text-caption text-[var(--color-text-muted)]">
          The cover, title, contents and bill of materials now list {c.pkg.wos.length ? `WO ${c.pkg.wos.join(", ")}` : "its jobs"}.
          {st === "issued" ? " Print it again so the crew has it." : ""}
          {c.added.length > 0 && stepOutStarted ? " Check the step-out covers the new work." : ""}
        </p>
      ) : (
        <p className="text-caption text-[var(--color-text-muted)]">
          {st === "approved" ? "Updating it puts the new work orders on its cover and contents. It goes back to draft to check and approve again."
            : st === "issued" ? "Updating it puts the new work orders on its cover and contents; then print it again. Forms already back stay."
            : "Its cover and contents update when a planner next opens this list."}
        </p>
      )}
      {canManage && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {c.applied && c.addForms.map((f) => (
            <button key={f.id} type="button" disabled={busy} onClick={() => onAddForms([f.id])} className={link}>Add {f.title}</button>
          ))}
          {c.applied && c.dropForms.map((i) => (
            <button key={i.id} type="button" disabled={busy} onClick={() => onTakeOut([i.id])} className={link}>Take out {i.title}</button>
          ))}
          {!c.applied && (st === "approved" || st === "issued") && (
            <Button variant="secondary" onClick={onUpdate} disabled={busy}><RefreshCw className="w-4 h-4" /> Update it to the new list</Button>
          )}
          {c.applied && (
            <button type="button" disabled={busy} onClick={onAck} className={link}><Check aria-hidden className="w-4 h-4" />Got it</button>
          )}
        </div>
      )}
    </section>
  );
}
