"use client";
import { useToast } from "@/components/providers/ToastProvider";

// CustomizeNodeModal — set the presentational appearance of a folder (or
// library): brand color, icon, cover image, palette tint, and a short
// description. Mirrors SharePoint's library/folder customization, tied
// to the workspace palette via the "brand" duotone tint.

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Check, Loader2, ImageIcon } from "lucide-react";
import DropZone from "@/components/ui/DropZone";
import { NODE_ICON_KEYS, NodeIcon } from "@/lib/nodeIcons";
import NodeCover, { type NodeAppearanceLike } from "@/components/documents/NodeCover";
import { getSignedUrlForPath, uploadToPath } from "@/lib/storage";
import { tryUpload } from "@/lib/uploadRetry";
import { useEscapeClose } from "@/components/documents/useEscapeClose";

import { friendlyError } from "@/lib/friendlyError";
import { FieldError } from "@/components/ui/Field";
import { btnRow } from "@/components/admin/kit";
const COLOR_SWATCHES = ["#4f46e5", "#2563eb", "#0ea5e9", "#0d9488", "#059669", "#65a30d", "#ca8a04", "#ea580c", "#dc2626", "#7c3aed", "#475569", "#78716c"];

export interface CustomizeValue {
  description?: string;
  color?: string;
  icon?: string;
  coverImageUrl?: string;
  coverTint?: "none" | "brand" | "mono";
  /** Page hero header size. undefined = auto, "none" = no banner. */
  headerHeight?: "none" | "compact" | "standard" | "tall" | "auto";
  // Page background (bounded; content always sits on opaque cards).
  bgType?: "none" | "tint" | "image";
  bgTint?: "brand" | "neutral";
  bgImagePath?: string;
  bgOpacity?: number;     // 0.05..0.35
}

const isLink = (s: string) => /^(https?:|data:|blob:)/i.test(s);

/** A small picture of the image picked: a link as it is, an upload signed. */
function Thumb({ src }: { src: string }) {
  const direct = isLink(src);
  const [signed, setSigned] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (direct) return;
    let live = true;
    getSignedUrlForPath(src, 3600).then((url) => { if (live) setSigned({ path: src, url }); }).catch(() => { /* the icon stays */ });
    return () => { live = false; };
  }, [src, direct]);
  const url = direct ? src : signed?.path === src ? signed.url : undefined;
  return (
    <span className="shrink-0 w-14 h-10 rounded-md overflow-hidden ring-1 ring-[var(--color-border-strong)] bg-[var(--color-surface-2)] grid place-items-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- a pasted link or a signed storage URL */}
      {url ? <img key={url} src={url} alt="" className="w-full h-full object-cover" draggable={false} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <ImageIcon aria-hidden className="w-4 h-4 text-[var(--color-text-faint)]" />}
    </span>
  );
}

/** "Cover image removed. Undo", right where it was. */
function UndoLine({ text, onUndo }: { text: string; onUndo: () => void }) {
  return (
    <div role="status" className="mt-2 flex items-center gap-3">
      <span className="min-w-0 flex-1 text-body text-[var(--color-text-muted)]">{text}</span>
      <button type="button" onClick={onUndo} className={btnRow}>Undo</button>
    </div>
  );
}

export default function CustomizeNodeModal({
  open, initial, title = "Customize folder", storagePrefix, onClose, onSave,
}: {
  open: boolean;
  initial: CustomizeValue;
  title?: string;
  /** When set (e.g. "orgs/<org>/branding"), enables uploading a cover
   *  image; the uploaded R2 path is stored and signed at render time. */
  storagePrefix?: string;
  onClose: () => void;
  onSave: (v: CustomizeValue) => Promise<void> | void;
}) {
  // Escape closes this dialog (only the top one when they stack).
  useEscapeClose(() => onClose());
  // Parent remounts this modal via `key`, so a plain initializer is the
  // freshest seed (no reseed effect needed).
  const { showToast } = useToast();
  const [v, setV] = useState<CustomizeValue>(initial);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [bgUploading, setBgUploading] = useState(false);
  // The image just taken off (cover or background), for Undo.
  const [taken, setTaken] = useState<{ kind: "cover" | "bg"; patch: Partial<CustomizeValue> } | null>(null);

  if (!open || typeof document === "undefined") return null;

  const preview: NodeAppearanceLike = { color: v.color, icon: v.icon, coverImageUrl: v.coverImageUrl, coverTint: v.coverTint };
  const set = (patch: Partial<CustomizeValue>) => setV((p) => ({ ...p, ...patch }));
  const removeCover = () => { setTaken({ kind: "cover", patch: { coverImageUrl: v.coverImageUrl } }); set({ coverImageUrl: undefined }); };
  // The background stays on Image, so another can go in.
  const removeBg = () => { setTaken({ kind: "bg", patch: { bgImagePath: v.bgImagePath } }); set({ bgImagePath: undefined }); };
  const undoTaken = () => { if (taken) set(taken.patch); setTaken(null); };
  const forget = (kind: "cover" | "bg") => setTaken((t) => (t?.kind === kind ? null : t));

  const handleUpload = async (file: File) => {
    if (!storagePrefix) return;
    setUploading(true);
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const rand = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}`;
      const path = `${storagePrefix.replace(/\/+$/, "")}/covers/${rand}.${ext}`;
      // Wrapped for "Try again" on the corner card with the same image.
      await tryUpload(file.name, () => uploadToPath(file, path, { contentType: file.type }), { onRetried: () => { forget("cover"); set({ coverImageUrl: path }); } });
      forget("cover");
      set({ coverImageUrl: path }); // stored as a storage path; NodeCover signs it
    } catch (e) {
      showToast({ type: "error", title: "The image didn't upload", message: e instanceof Error ? e.message : "Try again." });
    } finally {
      setUploading(false);
    }
  };

  const handleBgUpload = async (file: File) => {
    if (!storagePrefix) return;
    setBgUploading(true);
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const rand = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}`;
      const path = `${storagePrefix.replace(/\/+$/, "")}/backgrounds/${rand}.${ext}`;
      const apply = () => { forget("bg"); set({ bgImagePath: path, bgType: "image", bgOpacity: v.bgOpacity ?? 0.18, bgTint: v.bgTint ?? "neutral" }); };
      await tryUpload(file.name, () => uploadToPath(file, path, { contentType: file.type }), { onRetried: apply });
      apply();
    } catch (e) {
      showToast({ type: "error", title: "The image didn't upload", message: e instanceof Error ? e.message : "Try again." });
    } finally {
      setBgUploading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true); setSaveErr(null);
    try { await onSave(v); onClose(); }
    catch (e) { setSaveErr(`It didn't save: ${friendlyError(e)}.`); }
    finally { setSaving(false); }
  };

  return createPortal(
    <div className="fixed inset-0 z-[400] grid place-items-center p-4 bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)]" onClick={onClose}>
      <div className="w-full max-w-lg rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--color-border)]">
          <h2 className="font-medium text-[var(--color-text)]">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="ui-hit p-1.5 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-auto">
          {/* live preview */}
          <NodeCover appearance={preview} className="h-28 w-full" iconSize="w-7 h-7" />

          {/* description */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)]">Description</label>
            <textarea aria-label="Description" value={v.description ?? ""} onChange={(e) => set({ description: e.target.value })} rows={2}
              placeholder="What lives in this folder?"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] text-body text-[var(--color-text)] resize-none" />
          </div>

          {/* color */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)]">Color</label>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <button onClick={() => set({ color: undefined })} title="Match theme"
                className={`pointer-coarse:h-11 px-2.5 h-7 rounded-full text-body font-medium border ${!v.color ? "border-transparent ring-2 ring-offset-2 ring-[var(--color-text-muted)] ring-offset-[var(--color-surface)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`} style={!v.color ? { background: "var(--brand-gradient)", color: "#fff" } : undefined}>Theme</button>
              {COLOR_SWATCHES.map((c) => (
                <button key={c} onClick={() => set({ color: c })} title={c} aria-label={`Color ${c}`} aria-pressed={v.color === c}
                  className={`pointer-coarse:size-11 w-7 h-7 rounded-full ${v.color === c ? "ring-2 ring-offset-2 ring-[var(--color-text-muted)] ring-offset-[var(--color-surface)]" : ""}`} style={{ backgroundColor: c }}>
                  {v.color === c && <Check className="w-3.5 h-3.5 text-white mx-auto drop-shadow" />}
                </button>
              ))}
            </div>
          </div>

          {/* icon */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)]">Icon</label>
            <div className="mt-1.5 grid grid-cols-9 gap-1.5">
              {NODE_ICON_KEYS.map((k) => {
                const active = v.icon === k;
                return (
                  <button key={k} onClick={() => set({ icon: active ? undefined : k })} title={k} aria-label={k} aria-pressed={active}
                    className={`aspect-square grid place-items-center rounded-lg border transition-colors ${active ? "border-[var(--color-text-muted)] bg-[var(--color-surface)] text-[var(--color-text)] ring-1 ring-[var(--color-text-muted)] shadow-sm" : "border-[var(--color-border)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]"}`}>
                    <NodeIcon name={k} className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* cover image */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)] flex items-center gap-1.5"><ImageIcon className="w-3 h-3" /> Cover image</label>
            <div className="mt-1 space-y-2">
              <input aria-label="Cover image URL" value={v.coverImageUrl ?? ""} onChange={(e) => { forget("cover"); set({ coverImageUrl: e.target.value || undefined }); }}
                placeholder={storagePrefix ? "Paste a link, or add an image below" : "https://…/photo.jpg"}
                className="w-full min-w-0 px-3 py-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] text-body text-[var(--color-text)]" />
              {storagePrefix && (
                <DropZone variant="compact" accept="image/*" what="a cover image" busy={uploading ? "Uploading" : false}
                  onFiles={(fs) => void handleUpload(fs[0])} />
              )}
            </div>
            {v.coverImageUrl && (
              <div className="mt-2 flex items-center gap-3">
                <Thumb src={v.coverImageUrl} />
                <span className="min-w-0 flex-1 truncate text-body text-[var(--color-text-muted)]">{isLink(v.coverImageUrl) ? "Linked image" : "Uploaded image · stored securely"}</span>
                <button type="button" onClick={removeCover} className={btnRow} aria-label="Remove cover image">Remove</button>
              </div>
            )}
            {taken?.kind === "cover" && !v.coverImageUrl && <UndoLine text="Cover image removed." onUndo={undoTaken} />}
          </div>

          {/* page header size */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)]">Page header banner</label>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {([["auto", "Auto"], ["compact", "Compact"], ["standard", "Standard"], ["tall", "Tall"], ["none", "Off"]] as const).map(([key, label]) => {
                const cur = v.headerHeight ?? "auto";
                return (
                  <button key={key} onClick={() => set({ headerHeight: key })}
                    className={`py-1.5 rounded-lg text-body font-medium border ${cur === key ? "border-[var(--color-text)] bg-[var(--color-surface-2)] text-[var(--color-text)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`}>
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="text-body text-[var(--color-text-muted)] mt-1">Auto shows a banner when a cover or color is set. Folders inherit this page&apos;s header unless they set their own.</p>
          </div>

          {/* page background */}
          <div>
            <label className="text-body font-medium text-[var(--color-text-faint)]">Page background</label>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {([["none", "None"], ["tint", "Soft tint"], ["image", "Image"]] as const).map(([key, label]) => {
                const cur = v.bgType ?? "none";
                return (
                  <button key={key} onClick={() => set({ bgType: key })}
                    className={`py-1.5 rounded-lg text-body font-medium border ${cur === key ? "border-[var(--color-text)] bg-[var(--color-surface-2)] text-[var(--color-text)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`}>
                    {label}
                  </button>
                );
              })}
            </div>
            {(v.bgType === "tint" || v.bgType === "image") && (
              <div className="mt-2 flex items-center gap-1.5">
                {([["neutral", "Neutral"], ["brand", "Brand"]] as const).map(([key, label]) => (
                  <button key={key} onClick={() => set({ bgTint: key })}
                    className={`px-2.5 py-1 rounded-lg text-body font-medium border ${(v.bgTint ?? "neutral") === key ? "border-[var(--color-text)] text-[var(--color-text)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`}>
                    {label} tint
                  </button>
                ))}
              </div>
            )}
            {v.bgType === "image" && (
              <div className="mt-2 space-y-2">
                <DropZone variant="compact" accept="image/*" what={v.bgImagePath ? "a new background image" : "a background image"}
                  chooseLabel={v.bgImagePath ? "Replace image" : "Choose an image"} disabled={!storagePrefix}
                  busy={bgUploading ? "Uploading" : false} onFiles={(fs) => void handleBgUpload(fs[0])} />
                {v.bgImagePath && (
                  <div className="flex items-center gap-3">
                    <Thumb src={v.bgImagePath} />
                    <span className="min-w-0 flex-1 truncate text-body text-[var(--color-text-muted)]">Background image</span>
                    <button type="button" onClick={removeBg} className={btnRow} aria-label="Remove background image">Remove</button>
                  </div>
                )}
                {taken?.kind === "bg" && !v.bgImagePath && <UndoLine text="Background image removed." onUndo={undoTaken} />}
                <label className="block text-body text-[var(--color-text-muted)]">
                  Strength {Math.round((v.bgOpacity ?? 0.18) * 100)}%
                  <input type="range" min={5} max={35} value={Math.round((v.bgOpacity ?? 0.18) * 100)}
                    onChange={(e) => set({ bgOpacity: Number(e.target.value) / 100 })}
                    className="w-full mt-1 accent-[var(--color-text)]" />
                </label>
              </div>
            )}
            <p className="text-body text-[var(--color-text-muted)] mt-1">Backgrounds sit behind your content cards (kept subtle so text stays readable).</p>
          </div>

          {/* tint (only meaningful with a cover) */}
          {v.coverImageUrl && (
            <div>
              <label className="text-body font-medium text-[var(--color-text-faint)]">Photo treatment</label>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                {([["none", "Original"], ["brand", "Brand duotone"], ["mono", "Mono"]] as const).map(([key, label]) => (
                  <button key={key} onClick={() => set({ coverTint: key })}
                    className={`py-1.5 rounded-lg text-body font-medium border ${ (v.coverTint ?? "none") === key ? "border-[var(--color-text)] bg-[var(--color-surface-2)] text-[var(--color-text)]" : "border-[var(--color-border)] text-[var(--color-text-muted)]"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--color-border)] flex items-center justify-end gap-2">
          {saveErr && <div className="mr-auto"><FieldError>{saveErr}</FieldError></div>}
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-body font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">Cancel</button>
          <button onClick={handleSave} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-body font-medium text-[var(--color-accent-fg)] disabled:opacity-50" style={{ background: "var(--color-main)" }}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{" "}{saving ? "Saving" : "Save"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
