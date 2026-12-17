"use client";

// CollectionModal — single component that does view + create + edit.
//
// Modes:
//   create — empty form, scope picker, save creates the collection
//   view   — header + items list. Click "Edit" to enter edit mode.
//   edit   — same form as create but with existing values; +/− doc
//            management; reorder items.
//
// Drag-reorder is intentionally simple (move-up / move-down arrows)
// to avoid the complexity + bundle weight of a drag-drop library.

import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  X, Save, Trash2, Plus, ArrowUp, ArrowDown, Edit3, ListChecks,
  Loader2, AlertTriangle, FileText, Search, Pin, User as UserIcon,
  BookOpen, Folder, ArrowUpDown, GripVertical,
} from "lucide-react";
import {
  type CuratedCollection, type CuratedCollectionItem,
  createCollection, updateCollection, deleteCollection,
  listItems, addItem, removeItem, reorderItems,
} from "@/lib/collections";
import { supabase } from "@/lib/supabase";
import { appConfirm } from "@/components/providers/DialogProvider";
import { useDraft } from "@/hooks/useDraft";

import { friendlyError } from "@/lib/friendlyError";
import { listFilter } from "@/lib/fuzzySearch";
type Mode = "create" | "view" | "edit";

interface LibraryDoc {
  id: string;
  documentNumber: string;
  title: string;
  rev?: string;
  status?: string;
  sheetNumber?: number | null;
}

interface CollectionModalProps {
  mode: Mode;
  collectionId?: string;
  orgId: string;
  libraryId: string;
  /** Folder the new book is pinned to. null = library root. */
  folderId?: string | null;
  /** All folders in the library, for the "lives in" picker. */
  folders?: Array<{ id?: string; name?: string; pathNames?: string[] }>;
  userId: string;
  isAdmin: boolean;
  libraryDocs: LibraryDoc[];
  onClose: () => void;
  onChanged: () => void;
  /** Open the collection as a unified book in MultiDocViewer. The parent
   *  page is responsible for hydrating the doc IDs into full DocumentRecord
   *  objects (it already has them in state) and mounting the viewer. */
  onOpenAsBook?: (docIds: string[], collectionId?: string) => void;
}

export default function CollectionModal({
  mode: initialMode, collectionId, orgId, libraryId, folderId, folders = [], userId, isAdmin,
  libraryDocs, onClose, onChanged, onOpenAsBook,
}: CollectionModalProps) {
  const [mode, setMode] = useState<Mode>(initialMode);
  // Render the modal in a <body> portal so it escapes the documents page's
  // isolated stacking context (the body wrapper uses `isolate`), which would
  // otherwise let the top nav bar paint over the modal's header — hiding the
  // close button. mounted keeps this client-only (SSR-safe).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [collection, setCollection] = useState<CuratedCollection | null>(null);
  const [items, setItems] = useState<CuratedCollectionItem[]>([]);
  const [loading, setLoading] = useState(initialMode !== "create");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  // A new collection's description is kept on this device until it's made.
  const descDraft = useDraft<string>(mode === "create" ? `collection-new:${libraryId}:${folderId ?? "root"}` : null, description, setDescription, (v) => !v.trim());
  const [scope, setScope] = useState<"org" | "user">(isAdmin ? "org" : "user");
  const [pinned, setPinned] = useState(true);
  // Which folder this book lives in (null = library root). Defaults to the
  // folder you're currently browsing when creating.
  const [targetFolderId, setTargetFolderId] = useState<string | null>(folderId ?? null);

  // Folder options for the "lives in" picker, labeled by their full path.
  const folderOptions = useMemo(
    () => folders
      .filter((f): f is { id: string; name?: string; pathNames?: string[] } => !!f.id)
      .map((f) => ({ id: f.id, label: [...(f.pathNames ?? []), f.name ?? ""].filter(Boolean).join(" / ") || "(folder)" }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [folders],
  );
  const folderLabel = (id: string | null | undefined) =>
    id ? (folderOptions.find((f) => f.id === id)?.label ?? "This folder") : "Library root";

  // Doc picker
  const [showPicker, setShowPicker] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");

  // Load existing collection
  const load = useCallback(async () => {
    if (!collectionId) return;
    setLoading(true);
    try {
      const { data } = await supabase.from("curated_collections").select("*").eq("id", collectionId).maybeSingle();
      if (data) {
        const c = data as CuratedCollection;
        setCollection(c);
        setName(c.name);
        setDescription(c.description || "");
        setScope(c.scope);
        setPinned(c.pinned);
        setTargetFolderId(c.folder_id ?? null);
      }
      const its = await listItems(collectionId);
      setItems(its);
    } catch (e) {
      setError(friendlyError(e));
    } finally { setLoading(false); }
  }, [collectionId]);

  useEffect(() => { void load(); }, [load]);

  // Escape always gets you out — closes the doc picker first if it's open,
  // otherwise closes the modal. A modal must never trap the user.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (showPicker) setShowPicker(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPicker, onClose]);

  const isOwner = collection?.scope === "user"
    ? collection.owner_user_id === userId
    : isAdmin;

  const canEdit = mode === "create" ? true : isOwner;

  // ── Save form (create or edit) ────────────────────────────────
  const save = async () => {
    if (!name.trim()) { setError("Name required"); return; }
    setError(null); setBusy(true);
    try {
      if (mode === "create") {
        const c = await createCollection({
          orgId, libraryId, folderId: targetFolderId,
          name: name.trim(), description: description.trim() || undefined,
          scope, ownerUserId: scope === "user" ? userId : undefined,
          pinned, createdBy: userId,
        });
        descDraft.clear();
        setCollection(c);
        setMode("edit");
        onChanged();
      } else if (collection) {
        await updateCollection(collection.id, {
          name: name.trim(),
          description: description.trim() || null,
          pinned,
          folder_id: targetFolderId,
        }, userId);
        setMode("view");
        onChanged();
        void load();
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally { setBusy(false); }
  };

  const onDelete = async () => {
    if (!collection) return;
    if (!(await appConfirm({ title: "Delete this collection?", message: "Only the grouping is deleted. The documents stay where they are.", confirmLabel: "Delete collection", tone: "danger" }))) return;
    setBusy(true);
    try {
      await deleteCollection(collection.id);
      onChanged();
      onClose();
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  // ── Item operations ───────────────────────────────────────────
  const onAddDoc = async (docId: string) => {
    if (!collection) return;
    setBusy(true);
    try {
      await addItem({ collectionId: collection.id, documentId: docId, addedBy: userId });
      const its = await listItems(collection.id);
      setItems(its);
    } catch (e) {
      setError(friendlyError(e));
    } finally { setBusy(false); }
  };

  const onRemoveDoc = async (docId: string) => {
    if (!collection) return;
    setBusy(true);
    try {
      await removeItem(collection.id, docId);
      setItems(items.filter((it) => it.document_id !== docId));
    } catch (e) {
      setError(friendlyError(e));
    } finally { setBusy(false); }
  };

  const onMove = async (docId: string, dir: -1 | 1) => {
    if (!collection) return;
    const order = items.map((it) => it.document_id);
    const idx = order.indexOf(docId);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[idx], next[target]] = [next[target], next[idx]];
    setItems(next.map((id, i) => {
      const orig = items.find((it) => it.document_id === id)!;
      return { ...orig, sort_order: i };
    }));
    setBusy(true);
    try {
      await reorderItems(collection.id, next);
    } catch (e) {
      setError(friendlyError(e));
      void load();
    } finally { setBusy(false); }
  };

  // Resolve doc info for display
  const docMap = useMemo(() => {
    const m = new Map<string, LibraryDoc>();
    for (const d of libraryDocs) m.set(d.id, d);
    return m;
  }, [libraryDocs]);

  // ── Drag-reorder + sort-by-sheet for the book's page order ──
  const [dragItemIdx, setDragItemIdx] = useState<number | null>(null);
  const [hoverItemIdx, setHoverItemIdx] = useState<number | null>(null);

  const persistOrder = async (order: string[]) => {
    if (!collection) return;
    setItems((prev) => order.map((id, i) => {
      const orig = prev.find((it) => it.document_id === id)!;
      return { ...orig, sort_order: i };
    }));
    setBusy(true);
    try { await reorderItems(collection.id, order); }
    catch (e) { setError(friendlyError(e)); void load(); }
    finally { setBusy(false); }
  };

  const reorderItemsTo = async (from: number, to: number) => {
    if (from === to) return;
    const order = items.map((it) => it.document_id);
    const [moved] = order.splice(from, 1);
    order.splice(to, 0, moved);
    await persistOrder(order);
  };

  // Reorder the book by each doc's sheet number (nulls last). The book opens in
  // this saved order, so this makes it open in sheet order.
  const sortBySheet = async () => {
    const ranked = items
      .map((it) => ({ it, sheet: docMap.get(it.document_id)?.sheetNumber }))
      .sort((a, b) => {
        if (a.sheet == null && b.sheet == null) return 0;
        if (a.sheet == null) return 1;
        if (b.sheet == null) return -1;
        return Number(a.sheet) - Number(b.sheet);
      });
    await persistOrder(ranked.map((r) => r.it.document_id));
  };

  const itemsHydrated = items.map((it) => ({
    item: it,
    doc: docMap.get(it.document_id),
  }));

  // Doc picker list: docs not already in collection, filtered by search
  const availableDocs = useMemo(() => {
    const have = new Set(items.map((i) => i.document_id));
    // A tag in a number or title is found however it's typed ("v4" is V-4).
    const found = listFilter(pickerSearch);
    return libraryDocs.filter((d) => !have.has(d.id) && found(`${d.documentNumber} ${d.title}`));
  }, [libraryDocs, items, pickerSearch]);

  // ── Render ────────────────────────────────────────────────────
  const modalTree = (
    <div className="fixed inset-0 z-[300] bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)] animate-in fade-in flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-[var(--color-surface)] rounded-lg shadow-2xl border border-[var(--color-border)] overflow-hidden my-8 flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--color-border)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`p-2 rounded-lg shrink-0 ${scope === "org" ? "bg-[var(--color-surface-2)]" : "bg-[var(--color-surface-2)]"}`}>
              <ListChecks className={`w-5 h-5 ${scope === "org" ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-muted)]"}`} />
            </div>
            <div className="min-w-0">
              <div className="text-body font-medium text-[var(--color-text)] truncate">
                {mode === "create" ? "New Collection" : (collection?.name ?? "Collection")}
              </div>
              <div className="text-body text-[var(--color-text-muted)] truncate">
                {scope === "org" ? "Visible to everyone in your org" : "Personal: only you can see this"}
              </div>
            </div>
          </div>
          <button aria-label="Close" onClick={onClose} className="ui-hit p-2 rounded-lg hover:bg-[var(--color-surface-2)] text-[var(--color-text-faint)] hover:text-[var(--color-text)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="p-8 text-center text-body text-[var(--color-text-muted)]"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading…</div>
          ) : (
            <>
              {/* Form (create + edit) */}
              {(mode === "create" || mode === "edit") && (
                <div className="p-6 space-y-4 border-b border-[var(--color-border)]">
                  <Field label="Name *">
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Crude Cold Side - Receipt to Surge" className="w-full px-3 py-2 border border-[var(--color-border-strong)] rounded-lg text-body" />
                  </Field>
                  <Field label="Description" hint="Optional. Describe what this collection is for.">
                    <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="e.g. P&IDs and isos for crude unit cold side, in flow order." className="w-full px-3 py-2 border border-[var(--color-border-strong)] rounded-lg text-body resize-y" />
                  </Field>
                  <Field label="Lives in" hint="The folder this book belongs to. It only appears when browsing that folder.">
                    <div className="flex items-center gap-2">
                      <Folder className="w-4 h-4 text-[var(--color-text-muted)] shrink-0" />
                      <select
                        value={targetFolderId ?? ""}
                        onChange={(e) => setTargetFolderId(e.target.value || null)}
                        className="flex-1 px-3 py-2 border border-[var(--color-border-strong)] rounded-lg text-body bg-[var(--color-surface)]"
                      >
                        <option value="">Library root</option>
                        {folderOptions.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </div>
                  </Field>
                  {mode === "create" && (
                    <Field label="Visibility">
                      <div className="flex bg-[var(--color-surface-2)] p-1 rounded-lg w-fit">
                        {isAdmin && (
                          <button onClick={() => setScope("org")} className={`px-3 py-1.5 text-body font-medium rounded-md ${scope === "org" ? "bg-[var(--color-surface)] shadow text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
                            Org-wide
                          </button>
                        )}
                        <button onClick={() => setScope("user")} className={`px-3 py-1.5 text-body font-medium rounded-md flex items-center gap-1 ${scope === "user" ? "bg-[var(--color-surface)] shadow text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
                          <UserIcon className="w-3 h-3" /> Personal
                        </button>
                      </div>
                    </Field>
                  )}
                  <label className="flex items-center gap-2 text-body">
                    <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
                    <Pin className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> Pin to top of library
                  </label>
                </div>
              )}

              {/* View / Items list */}
              {(mode === "view" || mode === "edit") && collection && (
                <div className="p-6">
                  {mode === "view" && (
                    <div className="mb-3 inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-md px-2 py-1">
                      <Folder className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> {folderLabel(collection.folder_id)}
                    </div>
                  )}
                  {mode === "view" && collection.description && (
                    <p className="text-body text-[var(--color-text-muted)] mb-4 leading-relaxed">{collection.description}</p>
                  )}

                  <div className="flex items-center justify-between mb-2 gap-2">
                    <div className="text-body font-medium text-[var(--color-text-muted)] shrink-0">
                      Documents ({itemsHydrated.length})
                    </div>
                    {mode === "edit" && (
                      <div className="flex items-center gap-3">
                        <button onClick={() => void sortBySheet()} disabled={busy || itemsHydrated.length < 2} className="inline-flex items-center gap-1 text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] disabled:opacity-40" title="Reorder the book by sheet number, the book opens in this order">
                          <ArrowUpDown className="w-3 h-3" /> Sort by Sheet #
                        </button>
                        <button onClick={() => setShowPicker(true)} className="inline-flex items-center gap-1 text-body font-medium text-[var(--color-accent-text)] hover:text-[var(--color-accent-hover)]">
                          <Plus className="w-3 h-3" /> Add documents
                        </button>
                      </div>
                    )}
                  </div>
                  {mode === "edit" && itemsHydrated.length > 1 && (
                    <div className="text-body text-[var(--color-text-faint)] mb-1.5 -mt-1">Drag rows to set the page order (or use the arrows).</div>
                  )}

                  {itemsHydrated.length === 0 ? (
                    <div className="text-center text-body text-[var(--color-text-faint)] italic py-8 border border-dashed border-[var(--color-border)] rounded-lg">
                      No documents in this collection yet.
                      {mode === "edit" && <> Click <b>Add documents</b> to pick some.</>}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {itemsHydrated.map(({ item, doc }, idx) => (
                        <div
                          key={item.document_id}
                          draggable={mode === "edit"}
                          onDragStart={(e) => { if (mode !== "edit") return; setDragItemIdx(idx); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", item.document_id); }}
                          onDragOver={(e) => { if (mode !== "edit" || dragItemIdx === null) return; e.preventDefault(); if (hoverItemIdx !== idx) setHoverItemIdx(idx); }}
                          onDrop={(e) => { if (mode !== "edit") return; e.preventDefault(); if (dragItemIdx !== null && dragItemIdx !== idx) void reorderItemsTo(dragItemIdx, idx); setDragItemIdx(null); setHoverItemIdx(null); }}
                          onDragEnd={() => { setDragItemIdx(null); setHoverItemIdx(null); }}
                          className={`bg-[var(--color-surface-2)] border rounded-lg px-3 py-2 flex items-center gap-2 transition-all ${dragItemIdx === idx ? "opacity-40 border-[var(--color-border-strong)]" : (hoverItemIdx === idx && dragItemIdx !== null ? "border-[var(--color-border-strong)] ring-1 ring-[var(--color-border-strong)]" : "border-[var(--color-border)]")} ${mode === "edit" ? "cursor-grab active:cursor-grabbing" : ""}`}
                        >
                          {mode === "edit" && <GripVertical className="w-3.5 h-3.5 text-[var(--color-text-faint)] shrink-0" />}
                          <span className="text-body font-display tabular-nums text-[var(--color-text-faint)] w-5 text-right">{idx + 1}.</span>
                          <FileText className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" />
                          <div className="flex-1 min-w-0">
                            {doc ? (
                              <>
                                <div className="text-body font-medium text-[var(--color-text)] truncate">{doc.documentNumber}</div>
                                <div className="text-body text-[var(--color-text-muted)] truncate">{doc.title}</div>
                              </>
                            ) : (
                              <div className="text-body text-[var(--color-text-faint)] italic">(Document removed or no longer accessible)</div>
                            )}
                          </div>
                          {doc?.rev && (
                            <span className="text-body font-medium text-[var(--color-text-muted)] shrink-0">Rev {doc.rev}</span>
                          )}
                          {mode === "edit" && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button aria-label="Move up" onClick={() => onMove(item.document_id, -1)} disabled={idx === 0 || busy} className="inline-flex items-center justify-center pointer-coarse:size-11 p-1 text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] rounded disabled:opacity-30">
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button aria-label="Move down" onClick={() => onMove(item.document_id, 1)} disabled={idx === itemsHydrated.length - 1 || busy} className="inline-flex items-center justify-center pointer-coarse:size-11 p-1 text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] rounded disabled:opacity-30">
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button aria-label="Remove from collection" onClick={() => onRemoveDoc(item.document_id)} disabled={busy} className="inline-flex items-center justify-center pointer-coarse:size-11 p-1 text-[var(--color-text-faint)] hover:text-[var(--state-overdue)] hover:bg-[color-mix(in_srgb,var(--state-overdue)_10%,transparent)] rounded">
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Doc picker overlay */}
              {showPicker && collection && (
                <div className="fixed inset-0 z-[310] bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)] animate-in fade-in flex items-start sm:items-center justify-center overflow-y-auto p-4">
                  <div className="w-full max-w-lg bg-[var(--color-surface)] rounded-lg shadow-2xl border border-[var(--color-border)] overflow-hidden flex flex-col max-h-[80vh] animate-in fade-in zoom-in-95">
                    <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between">
                      <div className="text-body font-medium text-[var(--color-text)]">Add documents</div>
                      <button aria-label="Close" onClick={() => setShowPicker(false)} className="ui-hit p-1.5 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="px-4 py-2 border-b border-[var(--color-border)]">
                      <div className="flex items-center gap-2 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-2 py-1.5">
                        <Search className="w-3.5 h-3.5 text-[var(--color-text-faint)]" />
                        <input type="search" aria-label="Search documents" value={pickerSearch} onChange={(e) => setPickerSearch(e.target.value)} placeholder="Search document #, title…" className="flex-1 bg-transparent text-body outline-none" />
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                      {availableDocs.length === 0 ? (
                        <div className="text-center text-body text-[var(--color-text-faint)] py-8">No matches.</div>
                      ) : (
                        availableDocs.map((d) => (
                          <button
                            key={d.id}
                            onClick={() => void onAddDoc(d.id)}
                            disabled={busy}
                            className="w-full text-left flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-[var(--color-surface-2)] disabled:opacity-50"
                          >
                            <FileText className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="text-body font-medium text-[var(--color-text)] truncate">{d.documentNumber}</div>
                              <div className="text-body text-[var(--color-text-muted)] truncate">{d.title}</div>
                            </div>
                            {d.rev && <span className="text-body text-[var(--color-text-faint)]">Rev {d.rev}</span>}
                            <Plus className="w-3.5 h-3.5 text-[var(--color-text-faint)]" />
                          </button>
                        ))
                      )}
                    </div>
                    <div className="px-4 py-2 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] text-right">
                      <button onClick={() => setShowPicker(false)} className="text-body font-medium text-[var(--color-text)] px-3 py-1.5 rounded hover:bg-[var(--color-surface-2)]">Done</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {error && (
          <div className="mx-5 my-2 text-body flex items-start gap-2 shrink-0 border-l-2 border-[var(--state-overdue)] pl-3 text-[var(--state-overdue)]">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {error}
          </div>
        )}

        {/* Footer actions */}
        <div className="px-6 py-3 bg-[var(--color-surface-2)] border-t border-[var(--color-border)] flex items-center justify-between shrink-0">
          <div>
            {mode === "view" && canEdit && collection && (
              <button onClick={onDelete} disabled={busy} className="text-body font-medium text-[var(--state-overdue)] hover:text-[var(--state-overdue)] inline-flex items-center gap-1">
                <Trash2 className="w-3 h-3" /> Delete collection
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3 py-2 rounded-lg text-body font-medium text-[var(--color-text)] bg-[var(--color-surface)] border border-[var(--color-border)] hover:bg-[var(--color-surface-2)]">
              {mode === "view" ? "Close" : "Cancel"}
            </button>
            {mode === "view" && onOpenAsBook && items.length > 0 && (
              <button
                onClick={() => {
                  onOpenAsBook(items.map((it) => it.document_id).filter(Boolean), items[0]?.collection_id);
                  onClose();
                }}
                title="Open every document in this collection as a single book in the multi-doc viewer."
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-body font-medium text-[var(--color-accent-fg)] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] shadow"
              >
                <BookOpen className="w-3.5 h-3.5" /> Open as Book
              </button>
            )}
            {mode === "view" && canEdit && (
              <button onClick={() => setMode("edit")} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-body font-medium text-[var(--color-accent-fg)] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] shadow">
                <Edit3 className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            {(mode === "create" || mode === "edit") && (
              <button onClick={save} disabled={busy || !name.trim()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-body font-medium bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-fg)] disabled:opacity-50 shadow">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {mode === "create" ? "Create" : "Save"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  // Portal to <body> so no ancestor stacking context can cover the modal.
  if (!mounted) return null;
  return createPortal(modalTree, document.body);
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-body font-medium text-[var(--color-text)] ">{label}</label>
      {hint && <div className="text-body text-[var(--color-text-muted)] mt-0.5">{hint}</div>}
      <div className="mt-1">{children}</div>
    </div>
  );
}
