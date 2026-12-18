"use client";

// ReturnsSecurity - how a project's packages take scans from outside: the
// crew code, the day sending closes, and what came in or was refused. Opened
// from the packages bar (QR security) and from inside a package, by its QR.
// It leads with the answer (locked or open), then one short line per guard:
// a paragraph listing every guard at once wasn't understood.

import React, { useState } from "react";
import { Check, ChevronRight, Copy, Lock, LockOpen, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { useInSheet } from "@/components/ui/InSheet";
import { appConfirm } from "@/components/providers/DialogProvider";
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
    if (!res.ok || !b?.ok) {
      // The server's number is for whoever looks into it (the console), not for the screen.
      if (!b?.error) console.warn("package-returns/settings answered", res.status);
      throw new Error(String(b?.error ?? "It didn't go through. Try again."));
    }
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
  const on = !!r.crew;
  // A new code locks every crew out until they have it, and turning it off
  // drops the only gate on a page with no login: both ask first. Turning the
  // first code on locks nobody out, so it doesn't ask.
  const newCode = async () => {
    if (on && !(await appConfirm({ title: "Make a new crew code?", message: "The old one stops working at once. Crews need the new one.", confirmLabel: "Make a new code", tone: "danger" }))) return;
    await run("code", { action: "crew-new" }, (b) => setShownCode(String(b.code)));
  };
  const codeOff = async () => {
    if (!(await appConfirm({ title: "Turn the crew code off?", message: "Anyone with the printed QR can send without a code.", confirmLabel: "Turn it off", tone: "danger" }))) return;
    await run("off", { action: "crew-off" }, () => setShownCode(null));
  };
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!shownCode) return;
    try { await navigator.clipboard.writeText(shownCode); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* the code is on screen to write down */ }
  };
  const inSheet = useInSheet();
  const head = "text-body font-semibold text-[var(--color-text)]";
  const say = "text-body text-[var(--color-text-muted)]";
  return (
    <div className={inSheet ? "grid gap-4" : "grid gap-4 rounded-lg border border-[var(--color-border)] p-3"}>
      {/* In a sheet the sheet has the title and Done: no box in a box. */}
      {!inSheet && <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
        <h3 className="flex-1 text-reading font-semibold text-[var(--color-text)]">QR security</h3>
        <Button variant="ghost" onClick={onClose}>Done</Button>
      </div>}

      {/* The answer first: is it locked? (The owner didn't follow a paragraph of guards.) */}
      <div role="status" className={`flex items-start gap-2.5 rounded-lg px-3 py-2.5 ${on ? "bg-[color-mix(in_srgb,var(--state-released)_12%,transparent)]" : "bg-[color-mix(in_srgb,var(--state-held)_14%,transparent)]"}`}>
        {on ? <Lock aria-hidden className="w-5 h-5 mt-0.5 shrink-0 text-[var(--state-released-text)]" /> : <LockOpen aria-hidden className="w-5 h-5 mt-0.5 shrink-0 text-[var(--state-held-text)]" />}
        <p className="text-reading text-[var(--color-text)]">
          {on
            ? <><b className="font-semibold">Locked with a crew code.</b> Only people you give the code to can open the package or send forms from its QR.</>
            : <><b className="font-semibold">Open: no crew code.</b> Anyone holding a printed copy can send scans from its QR. Nobody can open the package from it.</>}
        </p>
      </div>

      <section className="grid gap-1.5" aria-label="Crew code">
        <h4 className={head}>Crew code {on ? <span className="font-normal text-[var(--color-text-muted)]">· on since {new Date(r.crew!.setAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : <span className="font-normal text-[var(--color-text-muted)]">· off</span>}</h4>
        <p className={say}>6 digits you give your crew in person or by text. They type it once on their phone. It&apos;s never printed, and it&apos;s the same for every package on this project.</p>
        {shownCode && (
          <div role="status" className="rounded-md bg-[var(--color-surface-2)] px-3 py-2 grid gap-1">
            <div className="text-caption text-[var(--color-text-muted)]">The crew code. Copy it or write it down now: it&apos;s shown only this once.</div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="font-display text-title font-bold tabular-nums tracking-[0.2em] text-[var(--color-text)]">{shownCode}</div>
              <Button variant="secondary" onClick={() => void copy()}>{copied ? <><Check className="w-4 h-4" /> Copied</> : <><Copy className="w-4 h-4" /> Copy</>}</Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === "code"} disabled={!!busy} onClick={() => void newCode()}>{on ? "Make a new code" : "Turn on a crew code"}</Button>
          {on && <Button variant="ghost" disabled={!!busy} onClick={() => void codeOff()}>Turn it off</Button>}
        </div>
        {on && <p className="text-caption text-[var(--color-text-muted)]">A new code stops the old one at once. The app keeps only a fingerprint of it, so it can&apos;t show you the old one again.</p>}
      </section>

      <section className="grid gap-1" aria-label="You check everything first">
        <h4 className={head}>You check everything first</h4>
        <p className={say}>Nothing sent from a QR changes a package until someone on the team accepts it. Each send shows who sent it, with their company.</p>
      </section>

      <form className="grid gap-1.5" aria-label="When sending stops" onSubmit={(e) => { e.preventDefault(); void run("until", { action: "send-until", sendUntil: until || null }); }}>
        <h4 className={head}>When sending stops</h4>
        <label htmlFor="rs-until" className={labelCls}>Sending closes after (optional)</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="rs-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={`${fieldCls} !w-auto`} />
          <Button type="submit" variant="secondary" loading={busy === "until"} disabled={!!busy || until === (r.sendUntil ?? "")}>Save</Button>
          {r.sendUntil && <span className="text-caption text-[var(--color-text-muted)]">Now: closes after {r.sendUntil}.</span>}
        </div>
        <p className="text-caption text-[var(--color-text-muted)]">It also stops for a package once it&apos;s filed. To stop one printed copy now, open its package and press Stop the QR.</p>
      </form>

      <details className="group/g rounded-lg border border-[var(--color-border)]">
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 min-h-11 px-3 rounded-lg hover:bg-[var(--color-surface-2)]">
          <ChevronRight aria-hidden className="ui-chevron w-4 h-4 shrink-0 text-[var(--color-text-muted)] group-open/g:rotate-90" />
          <span className={head}>What the app does on its own</span>
        </summary>
        <ul className="px-3 pb-3 pt-1 grid gap-1 list-disc pl-8 text-body text-[var(--color-text-muted)]">
          <li>Caps how much one phone, one sheet and the project can send.</li>
          <li>Blocks a network that keeps trying wrong codes.</li>
          <li>Pauses a sheet that&apos;s being flooded, and tells you.</li>
          <li>Rebuilds every file as a clean PDF before anyone opens it.</li>
          <li>Links that open the package last 10 minutes.</li>
        </ul>
      </details>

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
