"use client";

// PackageReturns - where signed package forms come back, with no account:
// opened by the QR on a printed package's cover (that one package) or by a
// contractor's returns link (the project's packages out in the field).
//
// One main action: "Scan a signed form". The phone's camera takes the page;
// each printed form carries a small code, so the scan knows which blank it's
// for. Nothing sent here changes the package: it waits for the project
// team to check it. The page says where the package stands (printed, or
// changed since this copy was printed), and someone signed in who can see
// the project gets "Open the latest in the app". Senders give their name and company once (kept on the
// phone), and the crew code when the project asks for one. When the code can't be read, it asks which form
// it is. Pages that aren't one of the forms (extra test charts, photos)
// are added to the package with a name. The drawings line says whether
// every drawing in the package is still the current revision.
//
// On a computer: each form's blank comes as a PDF (Get the blank), and
// files filled in there are dropped all at once: each one finds its form
// by the code printed on it (lib/returnSort), and anything it can't place
// is asked about before Send. A phone sends the page to a computer (the
// share sheet, or the link copied), with the short code from the cover.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Camera, CheckCircle2, CircleAlert, Clock, ExternalLink, FileDown, FilePlus2, LogIn, Monitor, Search, Send, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { VerdictCard, VerdictChecked, VerdictError, VerdictFact, VerdictHead, VerdictLoading, VerdictPage, type VerdictTone } from "@/components/public/Verdict";
import { field as kitField, label as kitLabel } from "@/components/admin/kit";
import TakePhotosButton from "@/components/camera/TakePhotosButton";
import DropZone from "@/components/ui/DropZone";
import FileThumb from "@/components/ui/FileThumb";
import DocScanner from "@/components/scan/DocScanner";
import { friendlyError } from "@/lib/friendlyError";
import { tryUpload } from "@/lib/uploadRetry";
import { supabase } from "@/lib/supabase";
import { returnAfterSignin } from "@/lib/afterSignin";
import { sortFile } from "@/lib/returnSort";
import type { ReturnsPackage, ReturnsView } from "@/app/api/package-returns/resolve/route";

const RETURN_ACCEPT = "application/pdf,image/jpeg,image/png";

// The same page as every printed QR opens (components/public/Verdict):
// the drawings' verdict fills the screen, the facts and the returns on
// white cards under it.
const Card = VerdictCard;

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const wosWords = (l: string[]) => `WO ${l.join(", ")}`;

/** Where the package stands, in a few words, for the facts card. */
function statusFact(p: ReturnsPackage): { word: string; sub: string | null } {
  if (p.status === "issued") return { word: "Printed for the field", sub: p.issuedAt ? `Last printed ${day(p.issuedAt)}. The print date is at the foot of every page.` : null };
  if (p.issuedAt) return { word: p.status === "approved" ? "Changed since it was printed" : "Being changed since it was printed", sub: `Printed ${day(p.issuedAt)}. A new copy comes once it's approved and printed again.` };
  return { word: p.status === "approved" ? "Approved, not printed yet" : "Draft, not printed yet", sub: null };
}

/** What the scan or file is for: one of the package's blank forms, or new pages. */
type Target = { itemId: string; title: string } | { itemId: "add"; title: string };

export default function PackageReturns({ code, token }: { code?: string; token?: string }) {
  const q = code ? `c=${encodeURIComponent(code)}` : `t=${encodeURIComponent(token ?? "")}`;
  const [view, setView] = useState<ReturnsView | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>(() => new Date().toISOString());
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [scanning, setScanning] = useState<Target | "auto" | null>(null);
  const [pending, setPending] = useState<{ pdf: Uint8Array; pages: number } | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // Files dropped or chosen wait here, each with an X, until Send: once
  // sent, only the project team can turn one down (nothing is deleted).
  // A file dropped on the drop-all area that couldn't be placed has no
  // target yet: it's asked about, and nothing sends until it's answered.
  const [tray, setTray] = useState<{ id: string; target: Target | null; file: File; how?: string }[]>([]);
  const [sorting, setSorting] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  const [fetching, setFetching] = useState<string | null>(null);
  // Who's sending, and the crew code: asked once, kept on this phone.
  const [who, setWho] = useState<{ name: string; company: string; crew: string }>(() => {
    try { const v = JSON.parse(window.localStorage.getItem("mfgos:returns-sender") ?? "{}") as Partial<{ name: string; company: string; crew: string }>; return { name: v.name ?? "", company: v.company ?? "", crew: v.crew ?? "" }; } catch { return { name: "", company: "", crew: "" }; }
  });
  const saveWho = (v: typeof who) => { setWho(v); try { window.localStorage.setItem("mfgos:returns-sender", JSON.stringify(v)); } catch { /* a convenience */ } };
  // The field people never see (a robot fills it).
  const [trap, setTrap] = useState("");
  const [askWho, setAskWho] = useState(false);
  // Signed in on this phone: the page asks as them, and members get the latest.
  const [signedIn, setSignedIn] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const session = await supabase.auth.getSession().then((r) => r.data.session, () => null);
      setSignedIn(!!session);
      const res = await fetch(`/api/package-returns/resolve?${q}`, { cache: "no-store", headers: session?.access_token ? { authorization: `Bearer ${session.access_token}` } : undefined });
      const body = (await res.json().catch(() => null)) as (ReturnsView & { error?: string }) | null;
      if (!res.ok || !body || body.error) { setProblem(body?.error ?? "This page couldn't be opened just now."); setState("error"); return; }
      setView(body); setState("ok"); setCheckedAt(new Date().toISOString());
      if (body.scope === "package" && body.packages[0]) setOpen(body.packages[0].key);
    } catch { setProblem("This page couldn't be opened just now. Check the signal and try again."); setState("error"); }
  }, [q]);
  useEffect(() => { void refresh(); }, [refresh]);

  const pkg: ReturnsPackage | null = view?.packages.find((p) => p.key === open) ?? null;
  const shown = useMemo(() => {
    const t = find.trim().toLowerCase();
    const list = view?.packages ?? [];
    return t ? list.filter((p) => `${p.wos.join(" ")} ${p.equipment} ${p.description}`.toLowerCase().includes(t)) : list;
  }, [view, find]);

  const ready = who.name.trim().length >= 2 && who.company.trim().length >= 2 && (!view?.crewCode || /^\d{6}$/.test(who.crew.trim()));
  const send = async (target: Target, file: File, quiet = false): Promise<boolean> => {
    if (!pkg) return false;
    if (!ready) { setAskWho(true); setMsg({ tone: "err", text: view?.crewCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return false; }
    setBusy(true); setMsg(null);
    try {
      const form = new FormData();
      if (code) form.set("c", code); else form.set("t", token ?? "");
      form.set("key", pkg.key);
      form.set("itemId", target.itemId);
      if (target.itemId === "add") form.set("title", target.title);
      form.set("name", who.name.trim());
      form.set("company", who.company.trim());
      if (view?.crewCode) form.set("crew", who.crew.trim());
      form.set("website", trap);
      form.set("file", file);
      const message = await tryUpload(file.name, async () => {
        const res = await fetch("/api/package-returns/upload", { method: "POST", body: form });
        const b = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null;
        if (!res.ok || !b?.ok) throw new Error(b?.error || `It didn't go through (HTTP ${res.status}).`);
        return b.message;
      });
      if (!quiet) setMsg({ tone: "ok", text: message ?? "Sent." });
      setPending(null); setAddTitle("");
      if (!quiet) await refresh();
      return true;
    } catch (e) {
      const t = friendlyError(e);
      if (/crew code/i.test(t)) setAskWho(true);
      setMsg({ tone: "err", text: /wait|too many|paused|locked|closed|replaced|filed|opens once/i.test(t) ? t : `${t} ${quiet ? "It's kept below" : "The scan is kept"}: tap Send again.` });
      return false;
    } finally { setBusy(false); }
  };
  // Held to send: a form keeps one file (a new one replaces it); new pages add up.
  const hold = (target: Target, files: File[]) => {
    setMsg(null);
    setTray((t) => {
      const add = files.map((file) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, target, file }));
      return target.itemId === "add" ? [...t, ...add] : [...t.filter((x) => x.target?.itemId !== target.itemId), add[0]];
    });
  };
  // Files filled in on a computer, dropped together: each sorted to its form.
  const holdSorted = async (files: File[]) => {
    if (!pkg) return;
    setMsg(null);
    const forms = pkg.forms.map((f) => ({ id: f.id, title: f.title }));
    const other = new Set<string>();
    for (const [i, file] of files.entries()) {
      setSorting(files.length > 1 ? `Reading ${file.name} (${i + 1} of ${files.length})` : `Reading ${file.name}`);
      const out = await sortFile(file, pkg.key, forms).catch(() => [{ file, formId: null, how: "No form code found" }]);
      for (const x of out) if ("otherKey" in x && x.otherKey) other.add(x.otherKey);
      setTray((t) => [...t, ...out.map((x) => {
        const f = x.formId ? pkg.forms.find((y) => y.id === x.formId) : null;
        return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, target: f ? { itemId: f.id, title: f.title } : null, file: x.file, how: x.how };
      })]);
    }
    setSorting(null);
    if (other.size) setMsg({ tone: "err", text: `Some of it is for another package (WO ${[...other].join(", ")}). Send that from its own package, or take it out below.` });
  };
  const unsorted = tray.filter((x) => !x.target).length;
  const sendTray = async () => {
    if (unsorted) { setMsg({ tone: "err", text: `Say which form ${unsorted === 1 ? "the file" : `the ${unsorted} files`} marked below ${unsorted === 1 ? "is" : "are"}, or take ${unsorted === 1 ? "it" : "them"} out.` }); return; }
    if (!ready) { setAskWho(true); setMsg({ tone: "err", text: view?.crewCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return; }
    let sent = 0;
    for (const x of tray) {
      if (!x.target || !(await send(x.target, x.file, true))) break;
      sent += 1;
      setTray((t) => t.filter((y) => y.id !== x.id));
    }
    if (sent) { await refresh(); if (sent === tray.length) setMsg({ tone: "ok", text: `Sent ${sent === 1 ? "it" : `all ${sent}`}. The project team checks ${sent === 1 ? "it" : "them"} before ${sent === 1 ? "it goes" : "they go"} in the package.` }); }
  };
  // Another package opened: what was held was for the last one.
  useEffect(() => { setTray([]); }, [open]);
  const pdfFile = (pdf: Uint8Array, name: string) => new File([pdf as BlobPart], `${name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "scan"}.pdf`, { type: "application/pdf" });

  // A scan is back: its code says which form it is; else ask.
  const scanned = (out: { pdf: Uint8Array; pages: number; qr: string | null }) => {
    const t = scanning;
    setScanning(null);
    if (!pkg) return;
    if (t && t !== "auto") { void send(t, pdfFile(out.pdf, t.title)); return; }
    const m = out.qr ? /^pkgform:(.+):(it_[a-z0-9]+)$/.exec(out.qr) : null;
    const form = m && m[1] === pkg.key ? pkg.forms.find((f) => f.id === m[2]) : null;
    if (form) { void send({ itemId: form.id, title: form.title }, pdfFile(out.pdf, form.title)); return; }
    if (m && m[1] !== pkg.key) { setMsg({ tone: "err", text: `That form belongs to another package (WO ${m[1]}). Open that package and scan it there.` }); return; }
    setPending(out);
  };

  // The latest of everything is in the app: for someone signed in who can
  // see the project, one tap; for someone not signed in, the way to sign in
  // and come back here.
  const latest = (key?: string) => view?.inApp ? (
    <a href={`${view.inApp}${key ? `&package=${encodeURIComponent(key)}` : ""}`}
      className="mb-6 inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-lg bg-[var(--color-surface)] text-[var(--color-text)] text-reading font-semibold ui-float hover:bg-[var(--color-surface-2)]">
      <ExternalLink aria-hidden className="w-4 h-4" /> {key ? "Open the latest in the app" : "Open the project in the app"}
    </a>
  ) : !signedIn ? (
    <p className="-mt-2 mb-6 text-body text-[var(--color-ink-fg)]/90">
      Have an account?{" "}
      <Link href="/" onClick={() => returnAfterSignin(window.location.pathname + window.location.search)}
        className="inline-flex items-center gap-1 min-h-11 font-semibold text-[var(--color-ink-fg)] underline underline-offset-2">
        <LogIn aria-hidden className="w-4 h-4" />Sign in to open the latest
      </Link>
    </p>
  ) : null;

  if (state === "loading") return <VerdictPage tone="neutral"><VerdictLoading words="Checking the package…" /></VerdictPage>;
  if (state === "error" || !view) {
    return (
      <VerdictPage tone="neutral">
        <VerdictError title="Can't open this package" error={problem}
          hint="If this QR came from a printed work package, ask your project contact before working from it."
          onRetry={() => { setState("loading"); void refresh(); }} />
      </VerdictPage>
    );
  }

  // ── The project's packages: pick one ──
  if (!pkg) {
    return (
      <VerdictPage tone="neutral">
        <VerdictHead title="Return signed forms">{`${view.projectName}. For ${view.company}: pick the work order.`}</VerdictHead>
        {latest()}
        <Card>
          <label htmlFor="pr-find" className={kitLabel}>Find a work order</label>
          <div className="relative">
            <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)]" />
            <input id="pr-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="WO number or equipment, e.g. E-101" className={`${kitField} pl-9`} inputMode="search" autoComplete="off" />
          </div>
          <ul className="mt-3 grid gap-1.5">
            {shown.map((p) => {
              const done = p.forms.filter((f) => f.signed).length;
              return (
                <li key={p.key}>
                  <button type="button" onClick={() => { setOpen(p.key); setMsg(null); }} className="w-full text-left flex items-center gap-3 min-h-14 px-3 py-2 rounded-lg border border-[var(--color-border)] hover:bg-[var(--color-surface-2)]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-reading font-semibold text-[var(--color-text)] truncate">{p.wos.length ? `WO ${p.wos.join(", ")}` : p.equipment}</span>
                      <span className="block text-body text-[var(--color-text-muted)] truncate">{p.equipment}{p.changed ? <span className="font-medium text-[var(--state-overdue-text)]"> · Changed since printed</span> : p.status !== "issued" ? " · Not printed yet" : ""}</span>
                    </span>
                    <span className="shrink-0 text-body tabular-nums text-[var(--color-text-muted)]">{done} of {p.forms.length} back</span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="text-body text-[var(--color-text-muted)]">{view.packages.length ? "No package matches that." : "No packages are out for returns yet."}</li>}
          </ul>
        </Card>
      </VerdictPage>
    );
  }

  // ── One package ──
  const stale = pkg.drawings.filter((d) => !d.current);
  const blanks = pkg.forms.filter((f) => !f.signed).length;
  const sendOpen = pkg.send.open;
  const whoBox = (
    <Card>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex-1 min-w-0 text-reading font-semibold text-[var(--color-text)]">{ready && !askWho ? `Sending as ${who.name}, ${who.company}` : "Who's sending"}</h2>
        {ready && !askWho && <button type="button" onClick={() => setAskWho(true)} className="min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline">Change</button>}
      </div>
      {(!ready || askWho) && (
        <form className="mt-2 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (ready) { setAskWho(false); setMsg(null); } }}>
          <div>
            <label htmlFor="pr-name" className={kitLabel}>Your name</label>
            <input id="pr-name" value={who.name} onChange={(e) => { setAskWho(true); saveWho({ ...who, name: e.target.value.slice(0, 60) }); }} autoComplete="name" className={kitField} />
          </div>
          <div>
            <label htmlFor="pr-co" className={kitLabel}>Company</label>
            <input id="pr-co" value={who.company} onChange={(e) => { setAskWho(true); saveWho({ ...who, company: e.target.value.slice(0, 80) }); }} autoComplete="organization" className={kitField} />
          </div>
          {view.crewCode && (
            <div>
              <label htmlFor="pr-crew" className={kitLabel}>Crew code (from your project contact)</label>
              <input id="pr-crew" value={who.crew} onChange={(e) => { setAskWho(true); saveWho({ ...who, crew: e.target.value.replace(/\D/g, "").slice(0, 6) }); }} inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" className={`${kitField} tabular-nums tracking-widest`} />
            </div>
          )}
          {/* People never see this; a robot fills it. */}
          <div aria-hidden className="absolute -left-[9999px] w-px h-px overflow-hidden">
            <label htmlFor="pr-web">Website</label>
            <input id="pr-web" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
          </div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <Button type="submit" variant="secondary" disabled={!ready}>Done</Button>
            <span className="text-caption text-[var(--color-text-muted)]">Kept on this phone. The project team sees it on everything you send.</span>
          </div>
        </form>
      )}
    </Card>
  );
  const job = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
  // The verdict on this copy: printed and unchanged, with every drawing
  // current, is the only "work from it". Changed since it was printed (back
  // in draft, or work orders moved) or stopped is "get the new print".
  const outOfDate = pkg.status !== "issued" && !!pkg.issuedAt;
  const notYet = pkg.status !== "issued" && !pkg.issuedAt;
  const ch = pkg.changed;
  const tone: VerdictTone = pkg.replaced || outOfDate || ch || stale.length ? "stop" : notYet ? "held" : "current";
  const head = pkg.replaced
    ? <VerdictHead mark="x" title="Copy replaced">This printed copy was replaced. Use the newest print of this package.</VerdictHead>
    : outOfDate
      ? <VerdictHead mark="x" title="Out of date">{`The package was changed after this copy was printed${pkg.issuedAt ? ` on ${day(pkg.issuedAt)}` : ""}. Get the new print before working from it.`}</VerdictHead>
    : ch
      ? <VerdictHead mark="x" title={ch.gone ? "Taken off the list" : "Work orders changed"}>
          {ch.gone ? "This work was taken off the work order list after this copy was printed. Ask your project contact before working from it."
            : `${[ch.added.length ? `${wosWords(ch.added)} added` : "", ch.dropped.length ? `${wosWords(ch.dropped)} dropped` : ""].filter(Boolean).join(", ")} since this copy was printed. Get the new print before working from it.`}
        </VerdictHead>
    : notYet
      ? <VerdictHead mark="question" title="Not printed yet">{`This package isn't out for the field yet${pkg.status === "approved" ? " (approved, waiting to print)" : ""}. Ask your project contact before working from this copy.`}</VerdictHead>
    : stale.length
      ? <VerdictHead mark="x" title="Drawings changed">{`${stale.length} of ${pkg.drawings.length} drawing${pkg.drawings.length === 1 ? " has" : "s have"} a newer revision. Get the new print before working from ${stale.length === 1 ? "it" : "them"}.`}</VerdictHead>
    : <VerdictHead mark="check" title="Current">
        {`Printed for the field${pkg.issuedAt ? ` ${day(pkg.issuedAt)}` : ""}${!pkg.drawings.length ? ". It has no drawings to check." : pkg.drawings.length === 1 ? ", and the drawing in it is the current revision." : `, and all ${pkg.drawings.length} drawings in it are the current revision.`}`}
      </VerdictHead>;
  const status = statusFact(pkg);
  // Each form's blank as a PDF, with its code, to fill in on a computer.
  const blankHref = (itemId: string) => `/api/package-returns/blank?${q}&key=${encodeURIComponent(pkg.key)}&item=${encodeURIComponent(itemId)}`;
  // Fetched first, so a problem says so here instead of saving an error as a file.
  const getBlank = async (itemId: string, title: string) => {
    if (fetching) return;
    setFetching(itemId); setMsg(null);
    try {
      const res = await fetch(blankHref(itemId), { cache: "no-store" });
      if (!res.ok || !/pdf/i.test(res.headers.get("content-type") ?? "")) {
        const b = (await res.json().catch(() => null)) as { error?: string } | null;
        setMsg({ tone: "err", text: b?.error ?? `The blank ${title} couldn't be made just now. Try again.` });
        return;
      }
      const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get("content-disposition") ?? "");
      const name = named ? decodeURIComponent(named[1]) : `${job} ${title}.pdf`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setMsg({ tone: "err", text: "The blank couldn't be fetched. Check the connection and try again." });
    } finally { setFetching(null); }
  };
  // A phone hands this page to a computer: the share sheet (email, a chat
  // to yourself, AirDrop), or the link copied.
  const toComputer = async () => {
    const url = window.location.href;
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (typeof nav.share === "function") {
      try { await nav.share({ title: `${job} work package`, text: `${job}: fill in the forms on a computer and send them back here.`, url }); setShared(null); return; }
      catch (e) { if ((e as { name?: string })?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); setShared("Link copied. Paste it in an email or a chat to yourself, then open it on the computer."); }
    catch { setShared(`Open this on the computer: ${url}`); }
  };
  const host = typeof window !== "undefined" ? window.location.host : "";
  return (
    <VerdictPage tone={tone}>
      {view.scope === "project" && <button type="button" onClick={() => { setOpen(null); setMsg(null); }} className="mb-4 min-h-11 text-reading font-medium text-[var(--color-ink-fg)] underline underline-offset-2">All work orders</button>}
      {head}
      {latest(pkg.key)}

      {/* The facts card: the package, and each drawing as printed. */}
      <Card>
        <VerdictFact label="Work package" sub={pkg.wos.length ? [pkg.equipment, pkg.description].filter(Boolean).join(" · ") : pkg.description}>{job}</VerdictFact>
        <div className="pt-2 border-t border-[var(--color-border)]">
          <VerdictFact label="Status" sub={status.sub}>{status.word}</VerdictFact>
        </div>
        <div className="pt-2 border-t border-[var(--color-border)]">
          <VerdictFact label="Project">{view.projectName}</VerdictFact>
        </div>
        {pkg.drawings.length > 0 && (
          <div className="pt-2 border-t border-[var(--color-border)]">
            <div className="text-body font-medium text-[var(--color-text-muted)]">Drawings</div>
            <ul className="mt-1 grid gap-1.5">
              {pkg.drawings.map((d, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span aria-hidden className={`mt-2 w-2 h-2 rounded-full shrink-0 ${d.current ? "bg-[var(--state-released)]" : "bg-[var(--state-overdue)]"}`} />
                  <span className="min-w-0">
                    <span className="block text-reading text-[var(--color-text)]">{d.title}</span>
                    <span className={`block text-body ${d.current ? "text-[var(--color-text-muted)]" : "font-medium text-[var(--state-overdue-text)]"}`}>
                      {d.current ? `Rev ${d.rev ?? "?"} · current` : `Printed rev ${d.rev ?? "?"} · now rev ${d.currentRev ?? "?"}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <VerdictChecked at={checkedAt} onCheck={() => void refresh()} />

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-3">

      {sendOpen ? whoBox : (
        <Card>
          <p role="status" className="flex items-start gap-2 text-reading text-[var(--color-text)]"><CircleAlert aria-hidden className="w-5 h-5 mt-0.5 shrink-0 text-[var(--state-held-text)]" />{pkg.send.why}</p>
        </Card>
      )}

      <Card>
        <div className="flex items-baseline gap-3">
          <h2 className="text-section font-semibold text-[var(--color-text)] flex-1 min-w-0">Signed forms</h2>
          <span className="shrink-0 text-body text-[var(--color-text-muted)] tabular-nums">{pkg.forms.length - blanks} of {pkg.forms.length} back</span>
        </div>
        {sendOpen && <Button className="w-full" variant={tray.length ? "secondary" : "primary"} onClick={() => { setMsg(null); if (!ready) { setAskWho(true); return; } setScanning("auto"); }} disabled={busy}><Camera className="w-4 h-4" /> Scan a signed form</Button>}
        {sendOpen && <p className="mt-1 text-body text-[var(--color-text-muted)]">Lay the form flat in good light. The project team checks it before it goes in the package.</p>}
        {/* Filled in on a computer: every file at once, each to its form by the code printed on it. */}
        {sendOpen && pkg.forms.length > 0 && <>
          {/* A computer: a big place to drop them. */}
          <div className="pointer-coarse:hidden">
            <DropZone className="mt-3" multiple accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" what="the filled-in forms"
              label="Filled in on a computer? Drop them all here"
              hint="Each file goes to its form by the code printed on it. You check before anything is sent."
              chooseLabel="Choose files" busy={sorting ?? false} disabled={busy} inputId="pr-drop-all"
              letGo={(n) => n === 1 ? "Let go to find its form" : `Let go to sort all ${n} to their forms`}
              onFiles={(fs) => void holdSorted(fs)} />
          </div>
          {/* A phone: scanning comes first, files filled in on it are one line. */}
          <div className="pointer-fine:hidden">
            <DropZone className="mt-3" variant="compact" multiple accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" what="the filled-in forms"
              label="Forms filled in on this phone" hint={null}
              chooseLabel="Choose files" busy={sorting ?? false} disabled={busy} inputId="pr-drop-all-phone"
              onFiles={(fs) => void holdSorted(fs)} />
          </div>
        </>}
        {pkg.waiting > 0 && <p className="mt-1 flex items-center gap-1.5 text-body text-[var(--color-text)]"><Clock aria-hidden className="w-4 h-4 text-[var(--state-held-text)]" />{pkg.waiting} sent and waiting for the project team.</p>}
        {msg && (msg.tone === "ok"
          ? <p role="status" className="mt-3 flex items-start gap-1.5 text-body text-[var(--color-text)]"><CheckCircle2 aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-[var(--state-released)]" />{msg.text}</p>
          : <p role="alert" className="mt-3 flex items-start gap-1.5 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />{msg.text}</p>)}

        {/* A scan whose code couldn't be read: which form is it? */}
        {pending && (
          <div className="mt-3 rounded-lg border border-[var(--color-border-strong)] p-3">
            <p className="text-reading font-semibold text-[var(--color-text)]">Which form is this? ({pending.pages} page{pending.pages === 1 ? "" : "s"})</p>
            <div className="mt-2 grid gap-1.5">
              {pkg.forms.map((f) => (
                <Button key={f.id} variant="secondary" disabled={busy} className="justify-start" onClick={() => void send({ itemId: f.id, title: f.title }, pdfFile(pending.pdf, f.title))}>
                  {f.title}{f.signed ? " (a newer copy)" : ""}
                </Button>
              ))}
            </div>
            <div className="mt-3">
              <label htmlFor="pr-add" className={kitLabel}>Or add it as new pages, named</label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {["Inspection photos", "Torque record", "Hydro test chart", "Punch list", "Material certs", "Field sketch"].map((n) => (
                  <button key={n} type="button" aria-pressed={addTitle === n} onClick={() => setAddTitle(n)} className="ui-chip">{n}</button>
                ))}
              </div>
              <div className="flex gap-2">
                <input id="pr-add" value={addTitle} onChange={(e) => setAddTitle(e.target.value)} placeholder="e.g. Hydro test chart" className={kitField} />
                <Button variant="secondary" disabled={busy || !addTitle.trim()} onClick={() => void send({ itemId: "add", title: addTitle.trim() }, pdfFile(pending.pdf, addTitle))}>Add</Button>
              </div>
            </div>
            <button type="button" onClick={() => setPending(null)} className="mt-2 min-h-11 text-body text-[var(--color-text-muted)] hover:underline">Throw this scan away</button>
          </div>
        )}

        <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-1">
          {pkg.forms.map((f) => (
            <li key={f.id}>
              {/* A signed copy dropped on the form's row goes in as that form. */}
              <DropZone variant="wrap" accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" what={`the signed ${f.title}`}
                disabled={!sendOpen || busy} inputId={`pr-up-${f.id}`}
                letGo={() => `Let go to send it as ${f.title}`}
                onFiles={(fs) => hold({ itemId: f.id, title: f.title }, fs.slice(0, 1))}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-12 py-1 rounded-lg">
              <span aria-hidden className={`w-2 h-2 rounded-full shrink-0 ${f.signed ? "bg-[var(--state-released)]" : "bg-[var(--color-text-faint)]"}`} />
              {/* The title keeps room to read; on a narrow phone the buttons go under it. */}
              <span className="min-w-0 flex-1 basis-40">
                <span className="block text-reading text-[var(--color-text)] break-words">{f.title}</span>
                <span className="flex flex-wrap items-baseline gap-x-2 text-caption text-[var(--color-text-muted)]">
                  <span>{tray.some((x) => x.target?.itemId === f.id) ? "Ready to send, below" : f.waiting ? "Sent, waiting for the project team" : f.signed ? `Signed copy in, ${when(f.signed.at)}` : "Blank"}</span>
                  {/* The blank as a PDF, with its code, to fill in on a computer. */}
                  {sendOpen && <a href={blankHref(f.id)} download onClick={(e) => { e.preventDefault(); void getBlank(f.id, f.title); }}
                    title={`The blank ${f.title} as a PDF, to fill in on a computer`} aria-label={`Get the blank ${f.title} (PDF)`}
                    className="inline-flex items-center gap-1 font-medium text-[var(--color-accent-text)] whitespace-nowrap hover:underline">
                    <FileDown aria-hidden className="w-3.5 h-3.5 self-center" />{fetching === f.id ? "Getting it…" : "Get the blank (PDF)"}
                  </a>}
                </span>
              </span>
              {sendOpen && <span className="ml-auto flex shrink-0 items-center gap-3">
                <button type="button" disabled={busy} onClick={() => { setMsg(null); if (!ready) { setAskWho(true); return; } setScanning({ itemId: f.id, title: f.title }); }} aria-label={`Scan ${f.title}`}
                  className="shrink-0 inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-strong)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                  <Camera aria-hidden className="w-4 h-4" /> {f.signed || f.waiting ? "Rescan" : "Scan"}
                </button>
                <button type="button" disabled={busy} onClick={() => document.getElementById(`pr-up-${f.id}`)?.click()}
                  className="shrink-0 inline-flex items-center justify-center w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] disabled:opacity-50" title={`Upload ${f.title} as a file`} aria-label={`Upload ${f.title} as a file`}>
                  <Upload aria-hidden className="w-4 h-4" />
                </button>
              </span>}
              </DropZone>
            </li>
          ))}
          {!pkg.forms.length && <li className="text-body text-[var(--color-text-muted)]">This package has no forms to return.</li>}
        </ul>
      </Card>

      {sendOpen && tray.length > 0 && <Card>
        <h2 className="text-reading font-semibold text-[var(--color-text)]">Ready to send</h2>
        <p className="mt-0.5 text-body text-[var(--color-text-muted)]">Nothing has gone yet. Take out anything that&apos;s wrong, then send.</p>
        <ul className="mt-2 grid gap-1" aria-label="Ready to send">
          {tray.map((x) => (
            <li key={x.id} className="flex items-center gap-3 min-w-0 py-1">
              <FileThumb file={x.file} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-[var(--color-text)]" title={x.file.name}>{x.file.name}</span>
                {x.how === undefined
                  ? <span className="block text-caption text-[var(--color-text-muted)]">{x.target?.itemId === "add" ? "As new pages" : `As the signed ${x.target?.title}`}</span>
                  : <>
                    <span className={`block text-caption ${x.target ? "text-[var(--color-text-muted)]" : "font-medium text-[var(--state-overdue-text)]"}`}>{x.target ? x.how : `${x.how}. Which form is it?`}</span>
                    <select aria-label={`Which form ${x.file.name} is`} value={x.target?.itemId ?? ""} disabled={busy}
                      aria-invalid={!x.target || undefined}
                      onChange={(e) => {
                        const v = e.target.value;
                        const f = pkg.forms.find((y) => y.id === v);
                        const next: Target | null = f ? { itemId: f.id, title: f.title } : v === "add" ? { itemId: "add", title: x.file.name.replace(/\.[a-z0-9]+$/i, "") } : null;
                        setTray((t) => t.map((y) => y.id === x.id ? { ...y, target: next } : y));
                        setMsg(null);
                      }}
                      className={`${kitField} mt-1`}>
                      {!x.target && <option value="">Pick the form</option>}
                      {pkg.forms.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
                      <option value="add">New pages, not one of the forms</option>
                    </select>
                  </>}
              </span>
              <button type="button" disabled={busy} onClick={() => setTray((t) => t.filter((y) => y.id !== x.id))} aria-label={`Take out ${x.file.name}`} title="Take it out"
                className="shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] disabled:opacity-50">
                <X aria-hidden className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={() => void sendTray()} loading={busy} disabled={busy || unsorted > 0}><Send className="w-4 h-4" /> {tray.length === 1 ? "Send it" : `Send all ${tray.length}`}</Button>
          {tray.length > 1 && <button type="button" disabled={busy} onClick={() => setTray([])} className="min-h-11 px-2 text-body text-[var(--color-text-muted)] hover:underline disabled:opacity-50">Take them all out</button>}
          {unsorted > 0 && <span className="basis-full text-body font-medium text-[var(--state-overdue-text)]">Pick the form for {unsorted === 1 ? "the file" : `the ${unsorted} files`} marked above, or take {unsorted === 1 ? "it" : "them"} out.</span>}
        </div>
      </Card>}

      {sendOpen && <Card>
        <h2 className="text-reading font-semibold text-[var(--color-text)]">Other pages</h2>
        <p className="mt-0.5 text-body text-[var(--color-text-muted)]">A chart, a photo, anything else that belongs with this package.</p>
        {pkg.added.length > 0 && (
          <ul className="mt-2 grid gap-0.5">{pkg.added.map((a) => <li key={a.id} className="text-body text-[var(--color-text)]">{a.title}{a.at ? <span className="text-[var(--color-text-muted)]"> · {when(a.at)}</span> : null}</li>)}</ul>
        )}
        <DropZone className="mt-3" variant="compact" multiple accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" what="files" hint={null}
          chooseLabel="Upload files" disabled={busy}
          onFiles={(fs) => { for (const file of fs) hold({ itemId: "add", title: file.name.replace(/\.[a-z0-9]+$/i, "") }, [file]); }} />
        <div className="mt-2 flex flex-wrap gap-2">
          <TakePhotosButton title="Photos for this package" disabled={busy}
            doneLabel={(n) => `Send ${n} photo${n === 1 ? "" : "s"}`}
            onFiles={(fs) => {
              if (!ready) { setAskWho(true); setMsg({ tone: "err", text: view?.crewCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return; }
              void (async () => { for (const f of fs) await send({ itemId: "add", title: `Photo, ${when(new Date(f.lastModified).toISOString())}` }, f); })();
            }} />
          <Button variant="secondary" disabled={busy} onClick={() => { setMsg(null); setPending(null); setScanning({ itemId: "add", title: "" }); }}><FilePlus2 className="w-4 h-4" /> Scan pages to add</Button>
        </div>
      </Card>}

      {/* A phone hands the page to a computer, to fill the forms in there. */}
      {sendOpen && pkg.forms.length > 0 && <Card className="pointer-fine:hidden">
        <h2 className="text-reading font-semibold text-[var(--color-text)]">Filling the forms in on a computer?</h2>
        <p className="text-body text-[var(--color-text-muted)]">
          Send this page to yourself. On the computer, get each blank as a PDF, fill it in, and drop the files back on the page.
          {view.deskCode ? <> Or on the computer go to <b className="font-semibold text-[var(--color-text)]">{host}/r</b> and type <b className="font-semibold text-[var(--color-text)] whitespace-nowrap">{view.deskCode}</b>, printed under the QR.</> : null}
        </p>
        <Button variant="secondary" className="w-full" onClick={() => void toComputer()}><Monitor className="w-4 h-4" /> Send to my computer</Button>
        {shared && <p role="status" className="text-body text-[var(--color-text)] break-words">{shared}</p>}
      </Card>}

      {scanning && (
        <DocScanner open title={scanning === "auto" ? "Scan a signed form" : scanning.itemId === "add" ? "Scan pages to add" : `Scan the signed ${scanning.title}`}
          mode={scanning !== "auto" && scanning.itemId === "add" ? "color" : "bw"}
          onClose={() => setScanning(null)}
          onDone={(out) => {
            // Pages to add: named after the scan.
            if (scanning !== "auto" && scanning.itemId === "add") { setScanning(null); setPending(out); return; }
            scanned(out);
          }} />
      )}
      </div>
    </VerdictPage>
  );
}
