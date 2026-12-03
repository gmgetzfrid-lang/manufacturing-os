"use client";

// PackagesBar - the project's work order packages once they're built, over
// the scope list: how many are printed, how many signed forms are back and
// how many are filed. (Setting up the kit and building them is the planning
// path's Packages step; this doesn't repeat it.) Its button does the next
// thing for all of them at once: print every approved one as one print
// job, or file every one whose forms are all back. The rest (the kit, a
// contractor's returns link, the network folder) is under its menu.

import React, { useState } from "react";
import { FileStack, FolderOpen, Link2, Printer, Settings2, ShieldCheck } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import { Button } from "@/components/ui/Button";
import PackagePdfView, { type ShownPdf } from "@/components/projects/packages/PackagePdfView";
import MoreMenu from "@/components/ui/MoreMenu";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { field as fieldCls, label as labelCls } from "@/components/admin/kit";
import { sayError } from "@/components/projects/sayError";
import { supabase } from "@/lib/supabase";
import type { ScopeWO } from "@/lib/woIntake";
import { groupsWithPackages } from "@/lib/packageSync";
import { useProjectType } from "@/lib/shiftTimesStore";
import {
  joinPath, packageStage, sayPackagesChanged, updatePackages,
  type PackageKit, type ProjectPackages,
} from "@/lib/woPackages";
import {
  buildPackagePdf, canWriteToFolder, deleteWorkingCopies, printPdf, projectFolder, withDrawings, writeToFolder,
} from "@/lib/packageOps";

export default function PackagesBar({
  orgId, projectId, projectName, workspace, logoUrl, tz, uid, actorEmail, canManage, items, kit, all, onOpenKit,
}: {
  orgId: string; projectId: string; projectName: string; workspace: string; logoUrl?: string | null; tz?: string;
  uid: string | null; actorEmail?: string; canManage: boolean;
  items: ScopeWO[]; kit: PackageKit; all: ProjectPackages;
  onOpenKit: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "link" | "folder" | "security">(null);
  // The kind of project: each package's step-out names its phases for it.
  const ptype = useProjectType(projectId, projectName);
  const [company, setCompany] = useState("");
  const [folder, setFolder] = useState(all.folder ?? "");
  // The approved packages as one file, shown with Print; marked printed
  // when it's printed or saved.
  type Done = Array<{ key: string; drawings: Awaited<ReturnType<typeof buildPackagePdf>>["drawings"] }>;
  const [shown, setShown] = useState<(ShownPdf & { done: Done }) | null>(null);

  const groups = groupsWithPackages(items, all.packages);
  const keys = [...groups.keys()];
  const pkgs = keys.map((k) => all.packages[k]).filter(Boolean);
  const stages = pkgs.map((p) => packageStage(p));
  const approvedOnly = pkgs.filter((p) => p.status === "approved");
  const complete = pkgs.filter((p) => p.status === "issued" && packageStage(p).forms > 0 && packageStage(p).signed === packageStage(p).forms);
  const forms = stages.reduce((n, s) => n + s.forms, 0);
  const signed = stages.reduce((n, s) => n + s.signed, 0);
  const filed = pkgs.filter((p) => p.status === "filed").length;
  const printed = pkgs.filter((p) => p.status === "issued").length;
  // Scans from outside waiting for the team, across the project's packages.
  const toReview = pkgs.reduce((n, p) => n + (p.pending?.length ?? 0), 0);

  // Every approved package as one print job.
  const printApproved = async () => {
    setBusy("Putting the packages together"); setError(null); setNote(null);
    try {
      const merged = await PDFDocument.create();
      const done: Done = [];
      const problems: string[] = [];
      for (const [i, p] of approvedOnly.entries()) {
        setBusy(`Putting together ${i + 1} of ${approvedOnly.length}`);
        const b = await buildPackagePdf({ orgId, projectId, projectName, workspace, logoUrl, pkg: p, kit, tz, who: { email: actorEmail }, group: items.filter((x) => p.wos.includes(x.wo)), projectType: ptype, withQr: true, signed: false });
        const src = await PDFDocument.load(b.pdf);
        for (const pg of await merged.copyPages(src, src.getPageIndices())) merged.addPage(pg);
        done.push({ key: p.key, drawings: b.drawings });
        problems.push(...b.problems.map((x) => `${p.wos[0] ? `WO ${p.wos[0]}` : p.equipment}: ${x}`));
      }
      const bytes = await merged.save();
      // Each package's kept marks are printed on it (buildPackagePdf); shown in the viewer with Print.
      setShown({ pdf: bytes, fileName: `${projectName || "Project"} - ${done.length} work packages.pdf`.replace(/[\\/:*?"<>|]+/g, " "),
        title: `${done.length} approved package${done.length === 1 ? "" : "s"}`, kicker: `${projectName} · ${merged.getPageCount()} pages for the field`, done });
      if (problems.length) setError(`Left out: ${problems.join("; ")}`);
    } catch (e) { setError(sayError(e)); } finally { setBusy(null); }
  };
  const markPrinted = async (done: Done) => {
    try {
      const at = new Date().toISOString();
      await updatePackages(orgId, projectId, (all2) => {
        const next = { ...all2.packages };
        for (const d of done) { const cur = next[d.key]; if (cur && cur.status === "approved") next[d.key] = { ...cur, status: "issued", issuedAt: at, issuedBy: actorEmail, items: withDrawings(cur.items, d.drawings), updatedAt: at }; }
        return { ...all2, packages: next };
      });
      sayPackagesChanged(projectId);
      setNote(`${done.length} package${done.length === 1 ? "" : "s"} marked printed.`);
    } catch (e) { setError(sayError(e)); }
  };

  // Every package with all its forms back, filed in one go.
  const fileComplete = async () => {
    const path = (all.folder ?? "").trim();
    if (!path) { setPanel("folder"); setError("Set the network folder first: the app keeps each file's path in it."); return; }
    if (!canWriteToFolder()) { setError("This browser can't write into a folder. Open each package and file it (it downloads to save there). Chrome and Edge can do them all at once."); return; }
    setError(null); setNote(null);
    const dir = await projectFolder(projectId);
    if (!dir) { setError("No folder picked."); return; }
    setBusy("Filing");
    let ok = 0, deleted = 0;
    const problems: string[] = [];
    try {
      for (const [i, p] of complete.entries()) {
        setBusy(`Filing ${i + 1} of ${complete.length}`);
        try {
          const b = await buildPackagePdf({ orgId, projectId, projectName, workspace, logoUrl, pkg: p, kit, tz, who: { email: actorEmail }, group: items.filter((x) => p.wos.includes(x.wo)), projectType: ptype, withQr: false, signed: true, filing: true });
          await writeToFolder(dir, b.fileName, b.pdf);
          const at = new Date().toISOString();
          await updatePackages(orgId, projectId, (a) => ({ ...a, packages: { ...a.packages, [p.key]: { ...a.packages[p.key], status: "filed", filed: { path: joinPath(path, b.fileName), at, by: actorEmail ?? "", pages: b.pages, bytes: b.pdf.byteLength, how: "folder" }, updatedAt: at } } }));
          const r = await deleteWorkingCopies(p);
          deleted += r.deleted;
          if (!r.failed) await updatePackages(orgId, projectId, (a) => ({ ...a, packages: { ...a.packages, [p.key]: { ...a.packages[p.key], purgedAt: new Date().toISOString() } } }));
          ok++;
        } catch (e) { problems.push(`${p.wos[0] ? `WO ${p.wos[0]}` : p.equipment}: ${sayError(e)}`); }
      }
      sayPackagesChanged(projectId);
      setNote(`${ok} filed to ${path}.${deleted ? ` ${deleted} working copies deleted.` : ""}`);
      if (problems.length) setError(problems.join("; "));
    } finally { setBusy(null); }
  };

  const makeLink = async () => {
    const name = company.trim();
    if (!name) { setError("Whose link is it? Type the contractor's name."); return; }
    setBusy("Making the link"); setError(null);
    try {
      const token = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 40);
      const { error: e } = await supabase.from("project_intake_links").insert({ org_id: orgId, project_id: projectId, token, company_name: name, purpose: "package-returns", allow_auto_supersede: false, created_by: uid });
      if (e) throw e;
      const url = `${window.location.origin}/submit/${token}`;
      let copied = false;
      try { await navigator.clipboard.writeText(url); copied = true; } catch { /* shown below */ }
      setNote(copied ? `Link for ${name} copied. They pick the work order and send signed forms; no login. Turn it off from the Intake tab.` : `Link for ${name}: ${url}`);
      setCompany(""); setPanel(null);
    } catch (e) { setError(sayError(e)); } finally { setBusy(null); }
  };
  const saveFolder = async () => {
    setBusy("Saving the folder"); setError(null);
    try { await updatePackages(orgId, projectId, (a) => ({ ...a, folder: folder.trim() })); sayPackagesChanged(projectId); setPanel(null); }
    catch (e) { setError(sayError(e)); } finally { setBusy(null); }
  };

  const next = !canManage ? null
    : approvedOnly.length ? { label: `Print ${approvedOnly.length} approved`, icon: Printer, run: printApproved }
    : complete.length ? { label: `File ${complete.length} with every form back`, icon: FolderOpen, run: fileComplete }
    : null;

  return (
    <section aria-label="Work order packages" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:px-4 grid gap-2">
      {/* A phone: the name keeps its row with the menu; the button goes
          under it, full width (the name was squeezed to a word a line). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:gap-x-3">
        <FileStack aria-hidden className="shrink-0 w-5 h-5 text-[var(--color-text-muted)]" />
        <div className="min-w-0 flex-1">
          <div className="text-reading font-semibold text-[var(--color-text)]">Work order packages</div>
          <div className="text-body text-[var(--color-text-muted)] tabular-nums">
            {printed + filed ? `${printed + filed} of ${pkgs.length} printed` : "None printed yet"}{printed + filed && forms ? ` · ${signed} of ${forms} forms back` : ""}{filed ? ` · ${filed} filed` : ""}
            {toReview > 0 && <> · <b className="font-semibold text-[var(--state-held-text)]">{toReview} scan{toReview === 1 ? "" : "s"} to review</b></>}
          </div>
        </div>
        {busy && <span role="status" className="text-body text-[var(--color-text-muted)] max-sm:order-last max-sm:basis-full">{busy}…</span>}
        {next && <Button variant="secondary" className="max-sm:order-last max-sm:w-full" onClick={() => void next.run()} loading={!!busy} disabled={!!busy}><next.icon className="w-4 h-4" /> {next.label}</Button>}
        {canManage && (
          <MoreMenu label="Packages: more" items={[
            { icon: <Settings2 aria-hidden className="w-4 h-4" />, label: "Package kit", onClick: onOpenKit },
            { icon: <Link2 aria-hidden className="w-4 h-4" />, label: "Returns link for a contractor", onClick: () => { setPanel("link"); setError(null); } },
            { icon: <FolderOpen aria-hidden className="w-4 h-4" />, label: all.folder ? "Network folder" : "Set the network folder", onClick: () => { setFolder(all.folder ?? ""); setPanel("folder"); setError(null); } },
            { icon: <ShieldCheck aria-hidden className="w-4 h-4" />, label: "QR security", onClick: () => { setPanel("security"); setError(null); } },
          ]} iconOnly triggerClass="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]" />
        )}
      </div>
      {error && <ErrorNote title={error} />}
      {note && <p role="status" className="text-body text-[var(--color-text)]">{note}</p>}

      {panel === "link" && (
        <form onSubmit={(e) => { e.preventDefault(); void makeLink(); }} className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div>
            <label htmlFor="pb-company" className={labelCls}>Contractor</label>
            <input id="pb-company" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. Ancon" className={fieldCls} autoFocus />
          </div>
          <Button type="submit" variant="secondary" loading={busy === "Making the link"}>Make and copy the link</Button>
          <Button type="button" variant="ghost" onClick={() => setPanel(null)}>Cancel</Button>
          <p className="sm:col-span-3 text-caption text-[var(--color-text-muted)]">Their office picks the work order and sends the signed forms, no login. They see only the packages out in the field: nothing else on the project.</p>
        </form>
      )}
      {panel === "folder" && (
        <form onSubmit={(e) => { e.preventDefault(); void saveFolder(); }} className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div>
            <label htmlFor="pb-netfolder" className={labelCls}>Network folder for filed packages</label>
            <input id="pb-netfolder" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="e.g. \\kern-fs01\TAR\2027 Crude\Packages" className={fieldCls} spellCheck={false} autoFocus />
          </div>
          <Button type="submit" variant="secondary" loading={busy === "Saving the folder"}>Save</Button>
          <Button type="button" variant="ghost" onClick={() => setPanel(null)}>Cancel</Button>
          <p className="sm:col-span-3 text-caption text-[var(--color-text-muted)]">Filed packages are saved there; the app keeps only each file&apos;s path and deletes its working copies.</p>
        </form>
      )}
      {panel === "security" && <ReturnsSecurity projectId={projectId} all={all} onClose={() => setPanel(null)} />}
      {shown && <PackagePdfView shown={shown} onClose={() => setShown(null)} onPrinted={() => markPrinted(shown.done)}
        primary={{ label: "Print", icon: Printer, prints: true, run: async (pdf) => { await printPdf(pdf); await markPrinted(shown.done); setShown(null); } }} />}
    </section>
  );
}

/** How the packages take scans from outside: the crew code (made here,
 *  shown once), the day sending closes, and what came in or was refused. */
function ReturnsSecurity({ projectId, all, onClose }: { projectId: string; all: ProjectPackages; onClose: () => void }) {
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
        <p className="text-caption text-[var(--color-text-muted)]">A 6-digit code asked before anything is sent. Give it out in person or by text; it&apos;s never printed. Only its fingerprint is kept, so a new code is made rather than shown again; the old one stops working.</p>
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
