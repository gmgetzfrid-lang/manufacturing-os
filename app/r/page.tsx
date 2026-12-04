"use client";

// /r - a work order package on a computer with no camera: type the short
// code printed under the QR on the package's cover ("301470-K7Q4MD") and
// land on the same page the QR opens. A pasted package link works too.

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { VerdictCard, VerdictHead, VerdictPage } from "@/components/public/Verdict";
import { field as kitField, label as kitLabel } from "@/components/admin/kit";

export default function PackageCodeEntry() {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = typed.trim();
    if (!t) { setError("Type the code from under the QR on the package's cover."); return; }
    // The whole link, pasted: straight to it.
    const link = /\/r\/([0-9a-f]{32}\.[A-Za-z0-9_.-]{24,200})/.exec(t);
    if (link) { router.push(`/r/${link[1]}`); return; }
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/package-returns/desk?d=${encodeURIComponent(t)}`, { cache: "no-store" });
      const b = (await res.json().catch(() => null)) as { code?: string; error?: string } | null;
      if (!res.ok || !b?.code) { setError(b?.error ?? "That code wasn't found. Check it and try again."); return; }
      router.push(`/r/${encodeURIComponent(b.code)}`);
    } catch {
      setError("It couldn't be checked just now. Check the connection and try again.");
    } finally { setBusy(false); }
  };

  return (
    <VerdictPage tone="neutral">
      <VerdictHead title="Open a work package">Type the code printed under the QR on the package&apos;s cover.</VerdictHead>
      <VerdictCard>
        <form onSubmit={(e) => void open(e)} className="grid gap-3">
          <div>
            <label htmlFor="r-code" className={kitLabel}>Code from the cover</label>
            <input id="r-code" value={typed} onChange={(e) => { setTyped(e.target.value.slice(0, 220)); setError(null); }}
              placeholder="e.g. 301470-K7Q4MD" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus
              aria-invalid={!!error || undefined} aria-describedby={error ? "r-code-err" : "r-code-hint"}
              className={`${kitField} tracking-wide`} />
            {error
              ? <p id="r-code-err" role="alert" className="mt-1.5 flex items-start gap-1.5 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>
              : <p id="r-code-hint" className="mt-1.5 text-body text-[var(--color-text-muted)]">The work order number, then 6 letters and numbers. Capitals don&apos;t matter.</p>}
          </div>
          <Button type="submit" loading={busy} disabled={busy} className="w-full">Open the package <ArrowRight className="w-4 h-4" /></Button>
        </form>
        <p className="text-body text-[var(--color-text-muted)]">On the package page you can get each blank form as a PDF, and send the filled-in files back. No account needed.</p>
      </VerdictCard>
    </VerdictPage>
  );
}
