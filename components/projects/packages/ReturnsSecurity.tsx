"use client";

// ReturnsSecurity - how a project's packages take scans from outside: the
// crew code, the day sending closes, and what came in or was refused. Opened
// from the packages bar (QR security) and from inside a package, by its QR.

import React, { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { field as fieldCls, label as labelCls } from "@/components/admin/kit";
import { sayError } from "@/components/projects/sayError";
import { supabase } from "@/lib/supabase";
import { sayPackagesChanged, type ProjectPackages } from "@/lib/woPackages";

/** How the packages take scans from outside: the crew code (made here,
 *  shown once), the day sending closes, and what came in or was refused. */
export default function ReturnsSecurity({ projectId, all, onClose }: { projectId: string; all: ProjectPackages; onClose: () => void }) {
  const r = all.returns ?? {};
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shownCode, setShownCode] = useState<string | null>(null);
  const [until, setUntil] = useState(r.sendUntil ?? "");
  const [act, setAct] = useState<null | { ready: boolean; day: Record<string, number>; week: Record<string, number>; recent: Array<{ kind: string; at: string; packageKey: string | null; sender: string | null; detail: string | null; network: string }> }>(null);
  const call = async (body: Record<string, unknown>) => {
    const { data } = await supabase.auth.getSession();
    const res = await fetch("/api/package-returns/settings", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify({ projectId, ...body }) });
    const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !b?.ok) throw new Error(String(b?.error ?? `It didn't go through (HTTP ${res.status}).`));
    return b;
  };
  const run = async (words: string, body: Record<string, unknown>, after?: (b: Record<string, unknown>) => void) => {
    setBusy(words); setErr(null);
    try { const b = await call(body); after?.(b); sayPackagesChanged(projectId); }
    catch (e) { setErr(sayError(e)); } finally { setBusy(null); }
  };
  React.useEffect(() => { void call({ action: "activity" }).then((b) => setAct(b as never), () => setAct(null)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const WORD: Record<string, string> = { send: "sent", bad_code: "bad or made-up codes", bad_crew_code: "wrong crew codes", bad_file: "files refused", limited: "over a limit", blocked: "blocked", bot: "robots" };
  const sum = (c: Record<string, number>) => Object.entries(c).map(([k, n]) => `${n} ${WORD[k] ?? k}`).join(" · ") || "nothing";
  return (
    <div className="grid gap-3 rounded-lg border border-[var(--color-border)] p-3">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
        <h3 className="flex-1 text-reading font-semibold text-[var(--color-text)]">QR security</h3>
        <Button variant="ghost" onClick={onClose}>Done</Button>
      </div>
      <p className="text-body text-[var(--color-text-muted)]">Anyone holding a printed package can look at it. Scans they send wait for your review, with their name and company. The server limits how much one phone, one sheet and the project can send, blocks a network that keeps failing, pauses a sheet being flooded and tells you, and rebuilds every file as a clean PDF.</p>

      <div className="grid gap-1.5">
        <div className="text-body font-medium text-[var(--color-text)]">Crew code {r.crew ? <span className="font-normal text-[var(--color-text-muted)]">· on since {new Date(r.crew.setAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : <span className="font-normal text-[var(--color-text-muted)]">· off</span>}</div>
        <p className="text-caption text-[var(--color-text-muted)]">A 6-digit code asked before anything is sent from a QR or a returns link, one code for every package in this project. People type it once on their phone. Give it out in person or by text; it&apos;s never printed. Only its fingerprint is kept, so a new code is made rather than shown again; the old one stops working.</p>
        {shownCode && (
          <div role="status" className="rounded-md bg-[var(--color-surface-2)] px-3 py-2">
            <div className="text-caption text-[var(--color-text-muted)]">The crew code (shown this once)</div>
            <div className="font-display text-title font-bold tabular-nums tracking-[0.2em] text-[var(--color-text)]">{shownCode}</div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === "code"} disabled={!!busy} onClick={() => void run("code", { action: "crew-new" }, (b) => setShownCode(String(b.code)))}>{r.crew ? "Make a new code" : "Turn on a crew code"}</Button>
          {r.crew && <Button variant="ghost" disabled={!!busy} onClick={() => void run("off", { action: "crew-off" }, () => setShownCode(null))}>Turn it off</Button>}
        </div>
      </div>

      <form className="grid gap-1.5" onSubmit={(e) => { e.preventDefault(); void run("until", { action: "send-until", sendUntil: until || null }); }}>
        <label htmlFor="rs-until" className={labelCls}>Sending closes after (optional)</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="rs-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={`${fieldCls} !w-auto`} />
          <Button type="submit" variant="secondary" loading={busy === "until"} disabled={!!busy || until === (r.sendUntil ?? "")}>Save</Button>
          {r.sendUntil && <span className="text-caption text-[var(--color-text-muted)]">Now: closes after {r.sendUntil}.</span>}
        </div>
        <p className="text-caption text-[var(--color-text-muted)]">Sending also stops for a package once it&apos;s filed. To stop one sheet now, open the package: Stop the QR on printed copies.</p>
      </form>

      <div className="grid gap-1">
        <div className="text-body font-medium text-[var(--color-text)]">What came in</div>
        {!act ? <p className="text-caption text-[var(--color-text-muted)]">Reading…</p>
          : !act.ready ? <p className="text-caption text-[var(--state-held-text)]">The activity log isn&apos;t set up yet (20261202_package_return_events.sql). The limits still hold, per server.</p>
          : <>
            <p className="text-body text-[var(--color-text)]">Last 24 hours: {sum(act.day)}</p>
            <p className="text-caption text-[var(--color-text-muted)]">Last 7 days: {sum(act.week)}</p>
            {act.recent.length > 0 && (
              <ul className="mt-1 grid gap-0.5">
                {act.recent.map((e, i) => (
                  <li key={i} className="text-caption text-[var(--color-text-muted)]">
                    <span className="tabular-nums">{new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span> · <span className="font-medium text-[var(--state-held-text)]">{WORD[e.kind] ?? e.kind}</span>{e.packageKey ? ` · WO ${e.packageKey}` : ""}{e.sender ? ` · ${e.sender}` : ""}{e.detail ? ` · ${e.detail}` : ""} · network {e.network}
                  </li>
                ))}
              </ul>
            )}
          </>}
      </div>
      {err && <ErrorNote title={err} />}
    </div>
  );
}
