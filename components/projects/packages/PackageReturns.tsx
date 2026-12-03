"use client";

// PackageReturns - where signed package forms come back, with no account:
// opened by the QR on a printed package's cover (that one package) or by a
// contractor's returns link (the project's packages out in the field).
//
// One main action: "Scan a signed form". The phone's camera takes the page;
// each printed form carries a small code, so the scan knows which blank it's
// for. Nothing sent here changes the package: it waits for the project
// team to check it. Senders give their name and company once (kept on the
// phone), and the crew code when the project asks for one. When the code can't be read, it asks which form
// it is. Pages that aren't one of the forms (extra test charts, photos)
// are added to the package with a name. The drawings line says whether
// every drawing in the package is still the current revision.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Camera, CheckCircle2, CircleAlert, Clock, FilePlus2, Search, Send, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { VerdictCard, VerdictChecked, VerdictError, VerdictFact, VerdictHead, VerdictLoading, VerdictPage, type VerdictTone } from "@/components/public/Verdict";
import { field as kitField, label as kitLabel } from "@/components/admin/kit";
import TakePhotosButton from "@/components/camera/TakePhotosButton";
import DropZone from "@/components/ui/DropZone";
import FileThumb from "@/components/ui/FileThumb";
import DocScanner from "@/components/scan/DocScanner";
import { friendlyError } from "@/lib/friendlyError";
import { tryUpload } from "@/lib/uploadRetry";
import type { ReturnsPackage, ReturnsView } from "@/app/api/package-returns/resolve/route";

const RETURN_ACCEPT = "application/pdf,image/jpeg,image/png";

// The same page as every printed QR opens (components/public/Verdict):
// the drawings' verdict fills the screen, the facts and the returns on
// white cards under it.
const Card = VerdictCard;

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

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
  const [tray, setTray] = useState<{ id: string; target: Target; file: File }[]>([]);
  // Who's sending, and the crew code: asked once, kept on this phone.
  const [who, setWho] = useState<{ name: string; company: string; crew: string }>(() => {
    try { const v = JSON.parse(window.localStorage.getItem("mfgos:returns-sender") ?? "{}") as Partial<{ name: string; company: string; crew: string }>; return { name: v.name ?? "", company: v.company ?? "", crew: v.crew ?? "" }; } catch { return { name: "", company: "", crew: "" }; }
  });
  const saveWho = (v: typeof who) => { setWho(v); try { window.localStorage.setItem("mfgos:returns-sender", JSON.stringify(v)); } catch { /* a convenience */ } };
  // The field people never see (a robot fills it).
  const [trap, setTrap] = useState("");
  const [askWho, setAskWho] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/package-returns/resolve?${q}`, { cache: "no-store" });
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
      return target.itemId === "add" ? [...t, ...add] : [...t.filter((x) => x.target.itemId !== target.itemId), add[0]];
    });
  };
  const sendTray = async () => {
    if (!ready) { setAskWho(true); setMsg({ tone: "err", text: view?.crewCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return; }
    let sent = 0;
    for (const x of tray) {
      if (!(await send(x.target, x.file, true))) break;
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
                      <span className="block text-body text-[var(--color-text-muted)] truncate">{p.equipment}</span>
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
            <input id="pr-name" value={who.name} onChange={(e) => saveWho({ ...who, name: e.target.value.slice(0, 60) })} autoComplete="name" className={kitField} />
          </div>
          <div>
            <label htmlFor="pr-co" className={kitLabel}>Company</label>
            <input id="pr-co" value={who.company} onChange={(e) => saveWho({ ...who, company: e.target.value.slice(0, 80) })} autoComplete="organization" className={kitField} />
          </div>
          {view.crewCode && (
            <div>
              <label htmlFor="pr-crew" className={kitLabel}>Crew code (from your project contact)</label>
              <input id="pr-crew" value={who.crew} onChange={(e) => saveWho({ ...who, crew: e.target.value.replace(/\D/g, "").slice(0, 6) })} inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" className={`${kitField} tabular-nums tracking-widest`} />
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
  const tone: VerdictTone = !pkg.drawings.length ? "neutral" : stale.length ? "stop" : "current";
  const job = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
  return (
    <VerdictPage tone={tone}>
      {view.scope === "project" && <button type="button" onClick={() => { setOpen(null); setMsg(null); }} className="mb-4 min-h-11 text-reading font-medium text-[var(--color-ink-fg)] underline underline-offset-2">All work orders</button>}
      {!pkg.drawings.length
        ? <VerdictHead title={job}>{pkg.wos.length ? pkg.equipment : pkg.description}</VerdictHead>
        : stale.length
          ? <VerdictHead mark="x" title="Drawings changed">{`${stale.length} of ${pkg.drawings.length} drawing${pkg.drawings.length === 1 ? " has" : "s have"} a newer revision. Get the new print before working from ${stale.length === 1 ? "it" : "them"}.`}</VerdictHead>
          : <VerdictHead mark="check" title="Current">{pkg.drawings.length === 1 ? "The drawing in this package is the current revision." : `All ${pkg.drawings.length} drawings in this package are the current revision.`}</VerdictHead>}

      {/* The facts card: the package, and each drawing as printed. */}
      <Card>
        <VerdictFact label="Work package" sub={pkg.wos.length ? [pkg.equipment, pkg.description].filter(Boolean).join(" · ") : pkg.description}>{job}</VerdictFact>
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
                className="flex items-center gap-3 min-h-12 py-1 rounded-lg">
              <span aria-hidden className={`w-2 h-2 rounded-full shrink-0 ${f.signed ? "bg-[var(--state-released)]" : "bg-[var(--color-text-faint)]"}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-reading text-[var(--color-text)] break-words sm:truncate">{f.title}</span>
                <span className="block text-caption text-[var(--color-text-muted)]">{tray.some((x) => x.target.itemId === f.id) ? "Ready to send, below" : f.waiting ? "Sent, waiting for the project team" : f.signed ? `Signed copy in, ${when(f.signed.at)}` : "Blank"}</span>
              </span>
              {sendOpen && <>
                <button type="button" disabled={busy} onClick={() => { setMsg(null); if (!ready) { setAskWho(true); return; } setScanning({ itemId: f.id, title: f.title }); }} aria-label={`Scan ${f.title}`}
                  className="shrink-0 inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border-strong)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                  <Camera aria-hidden className="w-4 h-4" /> {f.signed || f.waiting ? "Rescan" : "Scan"}
                </button>
                <button type="button" disabled={busy} onClick={() => document.getElementById(`pr-up-${f.id}`)?.click()}
                  className="shrink-0 inline-flex items-center justify-center w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] disabled:opacity-50" title={`Upload ${f.title} as a file`} aria-label={`Upload ${f.title} as a file`}>
                  <Upload aria-hidden className="w-4 h-4" />
                </button>
              </>}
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
                <span className="block text-caption text-[var(--color-text-muted)]">{x.target.itemId === "add" ? "As new pages" : `As the signed ${x.target.title}`}</span>
              </span>
              <button type="button" disabled={busy} onClick={() => setTray((t) => t.filter((y) => y.id !== x.id))} aria-label={`Take out ${x.file.name}`} title="Take it out"
                className="shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] disabled:opacity-50">
                <X aria-hidden className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={() => void sendTray()} loading={busy} disabled={busy}><Send className="w-4 h-4" /> {tray.length === 1 ? "Send it" : `Send all ${tray.length}`}</Button>
          {tray.length > 1 && <button type="button" disabled={busy} onClick={() => setTray([])} className="min-h-11 px-2 text-body text-[var(--color-text-muted)] hover:underline disabled:opacity-50">Take them all out</button>}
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
