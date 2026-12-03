"use client";

// LogoUploadModal: add or change the workspace logo straight from the side
// menu (Admins only). Colors, the palette and the slide template live at
// /admin/branding; this only handles the logo so nobody has to hunt for
// the page. A new logo saves at once, with Undo on the toast after: the
// old logo's file is kept, so Undo points the workspace back at it.

import React, { useRef, useState } from "react";
import Link from "next/link";
import { Upload, CircleAlert, X } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { useOrgBranding } from "@/components/providers/OrgBrandingProvider";
import type { OrgBranding } from "@/lib/orgBranding";
import { appConfirm } from "@/components/providers/DialogProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { uploadToPath } from "@/lib/storage";
import { tryUpload } from "@/lib/uploadRetry";
import DropZone from "@/components/ui/DropZone";
import FileThumb from "@/components/ui/FileThumb";
import { formatBytes } from "@/lib/formatBytes";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { link } from "@/components/admin/kit";
import { bandSeg, bandSegItem } from "@/components/admin/band";
import { said } from "@/components/admin/said";


export default function LogoUploadModal({ onClose }: { onClose: () => void }) {
  const { activeOrgId } = useRole();
  const { branding, logoUrl, save } = useOrgBranding();
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shape, setShape] = useState<"mark" | "full">(branding?.logoShape ?? "full");
  const [picked, setPicked] = useState<File | null>(null);

  const pick = async (file: File | undefined | null) => {
    if (!file || !activeOrgId) return;
    if (!file.type.startsWith("image/")) { setError("Choose an image file (PNG, SVG or JPG)."); return; }
    setBusy("upload"); setError(null); setPicked(file);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "");
      const rand = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}`;
      const path = `orgs/${activeOrgId}/branding/logo-${rand}.${ext}`;
      const before: OrgBranding = { ...branding };
      // Upload, then point the workspace at it. Safe to repeat: same file,
      // same path, and saving the logo again just sets it again.
      await tryUpload(file.name, async () => {
        await uploadToPath(file, path, { contentType: file.type });
        await save({ ...branding, logoPath: path, logoShape: shape });
      });
      onClose();
      // Take it back: the logo from before (or none) is set again.
      showToast({
        type: "success",
        title: before.logoPath ? "Logo replaced" : "Logo added",
        duration: 10000,
        action: {
          label: "Undo",
          onClick: () => {
            save(before).then(
              () => showToast({ type: "success", title: before.logoPath ? "The old logo is back" : "Logo taken off" }),
              (e) => showToast({ type: "error", title: "Couldn't undo the logo", message: said(e) }),
            );
          },
        },
      });
    } catch (e) {
      setError(said(e, "The logo didn't upload."));
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!(await appConfirm({ title: "Remove the workspace logo?", message: "Everyone sees the app's name in its place until a new one is uploaded.", tone: "danger", confirmLabel: "Remove logo" }))) return;
    setBusy("remove"); setError(null);
    try {
      await save({ ...branding, logoPath: undefined, logoShape: shape });
      onClose();
    } catch (e) {
      setError(said(e, "Couldn't remove the logo."));
      setBusy(null);
    }
  };

  return (
    <Modal onClose={onClose} size="sm" dismissable={!busy}>
      <ModalHeader title="Workspace logo" onClose={busy ? undefined : onClose} />
      <ModalBody className="space-y-4">
        {/* With a logo: its picture, and a file dropped on it replaces it.
            Without one: the drop zone. */}
        {logoUrl ? (
          <DropZone variant="wrap" accept="image/*" what="a new logo" inputRef={fileRef} disabled={!!busy}
            onFiles={(fs) => void pick(fs[0])} onReject={(m) => setError(m[0])}
            className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] h-24 grid place-items-center overflow-hidden p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL */}
            <img src={logoUrl} alt="Workspace logo" className="max-h-16 max-w-[80%] object-contain" draggable={false} />
          </DropZone>
        ) : (
          <DropZone accept="image/*" kinds="PNG, SVG or JPG" what="your logo" inputRef={fileRef}
            busy={busy === "upload" ? "Uploading the logo" : false} disabled={!!busy}
            onFiles={(fs) => void pick(fs[0])} onReject={(m) => setError(m[0])} />
        )}

        <div>
          <div className="text-body font-medium text-[var(--color-text)] mb-1.5">Show it as</div>
          <div role="radiogroup" aria-label="Show the logo as" className={bandSeg}>
            {(["full", "mark"] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={shape === s} onClick={() => setShape(s)} className={bandSegItem(shape === s)}>
                {s === "full" ? "Wide wordmark" : "Square mark"}
              </button>
            ))}
          </div>
        </div>

        {picked && (
          <div className="flex items-center gap-2.5">
            <FileThumb file={picked} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium text-[var(--color-text)] truncate">{picked.name}</span>
              <span className="block text-body text-[var(--color-text-muted)]">{formatBytes(picked.size)}{busy === "upload" ? ", uploading" : ""}</span>
            </span>
            {!busy && error && (
              <>
                <Button size="sm" variant="secondary" onClick={() => void pick(picked)}>Try again</Button>
                <button type="button" onClick={() => { setPicked(null); setError(null); }} aria-label={`Remove ${picked.name}`} title="Remove"
                  className="ui-press shrink-0 h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                  <X aria-hidden className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-body font-medium text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-4 h-4 shrink-0 mt-px" /><span>{error}</span></p>}

        {logoUrl && (
          <Button className="w-full" loading={busy === "upload"} disabled={!!busy} onClick={() => fileRef.current?.click()}>
            {busy !== "upload" && <Upload className="w-4 h-4" />}
            {busy === "upload" ? "Uploading" : "Replace logo"}
          </Button>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/admin/branding" onClick={onClose} className={`${link} text-body`}>Colors and slide template</Link>
          {logoUrl && (
            <Button size="sm" variant="danger" loading={busy === "remove"} disabled={!!busy} onClick={() => void remove()}>{busy === "remove" ? "Removing" : "Remove logo"}</Button>
          )}
        </div>
      </ModalBody>
    </Modal>
  );
}
