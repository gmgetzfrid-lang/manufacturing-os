"use client";

// IntakePanel — the project's controlled drop point (internal door).
// Manage tokenized submit links for contracted companies (no site access:
// they get /submit/<token>), and review the submissions that arrive:
// approve (promotes via the same finalize pipeline as any reviewed
// revision — supersede notices, ack rosters, the works) or reject with the
// reason on the record. Trusted links (auto-supersede own work) are marked.
// A link that ran out (or is about to) can be extended instead of making
// the company a new one.

import { Card } from "@/components/ui/PageHero";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Link2, Loader2, Check, X, Copy, Ban, ShieldCheck, Clock,
  FilePlus2, Search, CalendarPlus, ChevronRight, Plus,
} from "lucide-react";
import HelpTooltip from "@/components/ui/HelpTooltip";
import MoreMenu from "@/components/ui/MoreMenu";
import { MoreDetails } from "@/components/ui/MoreDetails";
import { controlClass } from "@/components/ui/Field";
import FormSheet from "@/components/ui/FormSheet";
import { supabase } from "@/lib/supabase";
import { dayOfIso, endOfDayIso, extendedExpiry, isExpired } from "@/lib/intakeExpiry";
import { finalizeReviewedRevision } from "@/lib/reviewControl";
import { appConfirm } from "@/components/providers/DialogProvider";
import TransitionInPanel from "@/components/projects/TransitionInPanel";
import { flagCollisionToDrafting, TransitionCandidate, TransitionImpact } from "@/lib/transitionIn";
import { sayError } from "@/components/projects/sayError";
import { SkeletonRows } from "@/components/ui/Skeleton";

interface IntakeLink {
  id: string; token: string; companyName: string; contactEmail: string | null;
  allowAutoSupersede: boolean; expiresAt: string | null; revokedAt: string | null;
  submissionCount: number; lastUsedAt: string | null;
  assignedDocIds: string[];
}
interface PendingSub {
  docId: string; label: string; pendingVersionId: string; revLabel: string | null;
  company: string | null; submittedAt: string | null; changeLog: string | null;
}

export default function IntakePanel({ orgId, projectId, canManage, uid, userEmail }: {
  orgId: string; projectId: string; canManage: boolean; uid: string; userEmail?: string | null;
}) {
  const [links, setLinks] = useState<IntakeLink[]>([]);
  const [pending, setPending] = useState<PendingSub[]>([]);
  const [libs, setLibs] = useState<Array<{ id: string; name: string }>>([]);
  const [intakeLibraryId, setIntakeLibraryId] = useState<string | null>(null);
  const [intakeCollectionId, setIntakeCollectionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Assign-existing-documents picker (per link)
  const [assignOpen, setAssignOpen] = useState<string | null>(null);
  const [assignQ, setAssignQ] = useState("");
  const [assignResults, setAssignResults] = useState<Array<{ id: string; label: string }>>([]);
  const [assignSearching, setAssignSearching] = useState(false);
  const [docLabels, setDocLabels] = useState<Map<string, string>>(new Map());

  // New-link form
  const [company, setCompany] = useState("");
  // The new-link form, in a sheet from one button (B9).
  const [linkSheet, setLinkSheet] = useState(false);
  const [email, setEmail] = useState("");
  const [expires, setExpires] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [libPick, setLibPick] = useState("");
  // Revoked links fold away under the ones in use.
  const [showRevoked, setShowRevoked] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: lk, error: lkErr }, { data: proj, error: projErr }, { data: ls }] = await Promise.all([
        supabase.from("project_intake_links")
          .select("id, token, company_name, contact_email, allow_auto_supersede, expires_at, revoked_at, submission_count, last_used_at, assigned_doc_ids, purpose")
          .eq("project_id", projectId).order("created_at", { ascending: false }),
        supabase.from("projects").select("intake_library_id, intake_collection_id").eq("id", projectId).maybeSingle(),
        supabase.from("libraries").select("id, name").eq("org_id", orgId).order("name"),
      ]);
      // A failed read says so, instead of looking like no links.
      if (lkErr) throw lkErr;
      if (projErr) throw projErr;
      const linkRows = (((lk ?? []) as Array<Record<string, unknown>>)).map((r) => ({
        // Package returns links (made from the packages bar) say so here,
        // where every link on the project can be turned off.
        id: String(r.id), token: String(r.token), companyName: `${String(r.company_name)}${r.purpose === "package-returns" ? " (package returns)" : ""}`,
        contactEmail: (r.contact_email as string | null) ?? null,
        allowAutoSupersede: !!r.allow_auto_supersede,
        expiresAt: (r.expires_at as string | null) ?? null,
        revokedAt: (r.revoked_at as string | null) ?? null,
        submissionCount: Number(r.submission_count ?? 0),
        lastUsedAt: (r.last_used_at as string | null) ?? null,
        assignedDocIds: ((r.assigned_doc_ids as string[] | null) ?? []),
      }));
      setLinks(linkRows);
      // Labels for every assigned document across all links (chips need names).
      const assignedAll = [...new Set(linkRows.flatMap((l) => l.assignedDocIds))];
      if (assignedAll.length) {
        const { data: labelDocs } = await supabase
          .from("documents").select("id, document_number, title, name").in("id", assignedAll);
        setDocLabels(new Map((((labelDocs ?? []) as Array<Record<string, unknown>>)).map((d) => [
          String(d.id), String(d.document_number || d.title || d.name || "Document"),
        ])));
      } else {
        setDocLabels(new Map());
      }
      setLibs((((ls ?? []) as Array<{ id: string; name: string }>)));
      const libId = (proj?.intake_library_id as string | null) ?? null;
      setIntakeLibraryId(libId);
      setIntakeCollectionId((proj?.intake_collection_id as string | null) ?? null);
      // Pending submissions: every in-review version submitted through one of
      // THIS project's links — covers new intake documents AND revisions of
      // assigned org documents (which live in their own collections).
      const linkIds = linkRows.map((l) => l.id);
      if (linkIds.length) {
        const { data: subVers } = await supabase
          .from("document_versions")
          .select("id, record_id, revision_label, created_by_name, created_at, change_log")
          .in("intake_link_id", linkIds)
          .eq("review_state", "in_review");
        const vRows = ((subVers ?? []) as Array<Record<string, unknown>>);
        const recIds = [...new Set(vRows.map((v) => String(v.record_id)))];
        const { data: docs } = recIds.length
          ? await supabase.from("documents")
              .select("id, document_number, title, name, pending_version_id")
              .in("id", recIds).not("pending_version_id", "is", null)
          : { data: [] };
        const dMap = new Map((((docs ?? []) as Array<Record<string, unknown>>)).map((d) => [String(d.id), d]));
        setPending(vRows
          .filter((v) => String(dMap.get(String(v.record_id))?.pending_version_id ?? "") === String(v.id))
          .map((v) => {
            const d = dMap.get(String(v.record_id));
            return {
              docId: String(v.record_id),
              label: String(d?.document_number || d?.title || d?.name || "Document"),
              pendingVersionId: String(v.id),
              revLabel: (v.revision_label as string | null) ?? null,
              company: (v.created_by_name as string | null) ?? null,
              submittedAt: (v.created_at as string | null) ?? null,
              changeLog: (v.change_log as string | null) ?? null,
            };
          })
          .sort((a, b) => String(a.submittedAt ?? "").localeCompare(String(b.submittedAt ?? ""))));
      } else {
        setPending([]);
      }
    } catch (e) {
      setMsg(`Couldn't load intake data: ${sayError(e)}`);
    } finally { setLoading(false); }
  }, [orgId, projectId]);
  useEffect(() => { void refresh(); }, [refresh]);

  const createLink = async () => {
    if (!company.trim()) { setMsg("Company name is required."); return; }
    const lib = intakeLibraryId ?? libPick;
    if (!lib) { setMsg("Pick the library where intake documents will live."); return; }
    setBusy("create"); setMsg(null);
    try {
      if (!intakeLibraryId) {
        const { error: libErr } = await supabase.from("projects").update({ intake_library_id: lib }).eq("id", projectId);
        if (libErr) throw new Error(`Couldn't set the intake library: ${libErr.message}`);
      }
      const token = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 40);
      const { error } = await supabase.from("project_intake_links").insert({
        org_id: orgId, project_id: projectId, token,
        company_name: company.trim(), contact_email: email.trim() || null,
        allow_auto_supersede: trusted,
        expires_at: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
        created_by: uid,
      });
      if (error) throw error;
      await supabase.from("audit_logs").insert({
        action: "INTAKE_LINK_CREATED",
        resource_type: "project_intake_link", resource_id: projectId,
        org_id: orgId, user_id: uid, user_email: userEmail ?? null,
        details: { company: company.trim(), trusted, expires: expires || null },
      }).then(() => undefined, () => undefined);
      const name = company.trim();
      setCompany(""); setEmail(""); setExpires(""); setTrusted(false);
      setLinkSheet(false);
      await refresh();
      // Straight to the next step: the link is on the clipboard, ready to send.
      let copied = false;
      try { await navigator.clipboard.writeText(portalUrl(token)); copied = true; } catch { /* the Copy button below still works */ }
      setMsg(copied ? `Link for ${name} created and copied. Paste it into your email to them.` : `Link for ${name} created. Copy it below and send it to them.`);
    } catch (e) { setMsg(sayError(e)); }
    finally { setBusy(null); }
  };

  const revoke = async (l: IntakeLink) => {
    if (!(await appConfirm({ title: `Revoke ${l.companyName}'s submit link?`, message: "They lose access right away.", tone: "danger", confirmLabel: "Revoke link" }))) return;
    setBusy(l.id);
    try {
      const { error } = await supabase.from("project_intake_links").update({ revoked_at: new Date().toISOString() }).eq("id", l.id);
      if (error) { setMsg(`Couldn't revoke: ${error.message}`); return; }
      await supabase.from("audit_logs").insert({
        action: "INTAKE_LINK_REVOKED",
        resource_type: "project_intake_link", resource_id: l.id,
        org_id: orgId, user_id: uid, user_email: userEmail ?? null,
        details: { company: l.companyName, projectId },
      }).then(() => undefined, () => undefined);
      await refresh();
    } finally { setBusy(null); }
  };

  // Move a link's end date out (or take it off). The company keeps the same
  // link - nothing to resend.
  const [extendOpen, setExtendOpen] = useState<string | null>(null);
  const [extendDay, setExtendDay] = useState("");
  const extend = async (l: IntakeLink, expiresAt: string | null) => {
    setBusy(l.id); setMsg(null);
    try {
      const { data, error } = await supabase.from("project_intake_links").update({ expires_at: expiresAt }).eq("id", l.id).select("id");
      if (error) throw new Error(`Couldn't extend: ${error.message}`);
      if (!data || data.length === 0) throw new Error("Not extended. Only the project's owner, a co-owner or Document Control can change its links.");
      await supabase.from("audit_logs").insert({
        action: "INTAKE_LINK_EXTENDED",
        resource_type: "project_intake_link", resource_id: l.id,
        org_id: orgId, user_id: uid, user_email: userEmail ?? null,
        details: { company: l.companyName, projectId, from: l.expiresAt, to: expiresAt },
      }).then(() => undefined, () => undefined);
      setExtendOpen(null);
      await refresh();
      setMsg(expiresAt
        ? `${l.companyName}'s link now works through ${new Date(expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. Same link, nothing to resend.`
        : `${l.companyName}'s link no longer expires.`);
    } catch (e) { setMsg(sayError(e)); }
    finally { setBusy(null); }
  };

  // Assign an existing controlled document to a link. Assigned docs show on
  // the company's portal register and accept revision submissions — always
  // through review (auto-supersede never applies to org-authored documents).
  const searchSeq = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAssignable = (q: string) => {
    setAssignQ(q);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // Strip characters that are grammar in PostgREST filter strings — raw
    // interpolation let a comma or paren rewrite the query itself.
    const term = q.trim().replace(/[,().\\%]/g, " ").replace(/\s+/g, " ").trim();
    if (term.length < 2) { setAssignResults([]); setAssignSearching(false); return; }
    setAssignSearching(true);
    const seq = ++searchSeq.current;
    searchTimer.current = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from("documents")
          .select("id, document_number, title, name")
          .eq("org_id", orgId)
          .or(`document_number.ilike.%${term}%,title.ilike.%${term}%,name.ilike.%${term}%`)
          .limit(8);
        if (seq !== searchSeq.current) return; // a newer keystroke superseded us
        setAssignResults((((data ?? []) as Array<Record<string, unknown>>)).map((d) => ({
          id: String(d.id), label: String(d.document_number || d.title || d.name || "Document"),
        })));
      } finally {
        if (seq === searchSeq.current) setAssignSearching(false);
      }
    }, 250);
  };

  const updateAssigned = async (l: IntakeLink, ids: string[], addedLabel?: string) => {
    setBusy(l.id); setMsg(null);
    try {
      const { error } = await supabase.from("project_intake_links")
        .update({ assigned_doc_ids: ids }).eq("id", l.id);
      if (error) throw error;
      await supabase.from("audit_logs").insert({
        action: "INTAKE_ASSIGNMENT_CHANGED",
        resource_type: "project_intake_link", resource_id: l.id,
        org_id: orgId, user_id: uid, user_email: userEmail ?? null,
        details: { company: l.companyName, projectId, before: l.assignedDocIds, after: ids },
      }).then(() => undefined, () => undefined);
      setAssignQ(""); setAssignResults([]);
      await refresh();
      if (addedLabel) setMsg(`${addedLabel} assigned to ${l.companyName}. Revisions they submit come to review.`);
    } catch (e) { setMsg(sayError(e)); }
    finally { setBusy(null); }
  };

  const approve = async (p: PendingSub) => {
    setBusy(p.docId); setMsg(null);
    try {
      const res = await finalizeReviewedRevision({
        orgId, documentId: p.docId, actorId: uid, actorName: userEmail ?? "Reviewer",
        requireRosterComplete: false,
      });
      if (!res.published) throw new Error(res.reason || "Couldn't approve");
      setMsg(`${p.label} Rev ${p.revLabel ?? ""} approved. It is now the current revision.`);
      await refresh();
    } catch (e) { setMsg(sayError(e)); }
    finally { setBusy(null); }
  };

  const reject = async (p: PendingSub) => {
    if (!(await appConfirm({ title: `Reject ${p.label} Rev ${p.revLabel ?? ""}?`, message: "The company will see it as not accepted.", tone: "danger", confirmLabel: "Reject revision" }))) return;
    setBusy(p.docId); setMsg(null);
    try {
      // Mark the version first — if the DB refuses (pre-migration CHECK),
      // we stop BEFORE clearing pending, so nothing half-completes.
      const { error: vErr } = await supabase.from("document_versions")
        .update({ review_state: "rejected" }).eq("id", p.pendingVersionId);
      if (vErr) throw new Error(`Couldn't reject: ${vErr.message}`);
      const { error: dErr } = await supabase.from("documents")
        .update({ pending_version_id: null, updated_at: new Date().toISOString() }).eq("id", p.docId);
      if (dErr) throw new Error(`Couldn't clear the pending revision: ${dErr.message}`);
      await supabase.from("audit_logs").insert({
        action: "INTAKE_REJECTED",
        resource_type: "document", resource_id: p.docId,
        org_id: orgId, user_id: uid, user_email: userEmail ?? null,
        details: { projectId, versionId: p.pendingVersionId, revLabel: p.revLabel, company: p.company },
      }).then(() => undefined, () => undefined);
      setMsg(`${p.label} Rev ${p.revLabel ?? ""} rejected. The record and portal now show it as not accepted.`);
      await refresh();
    } catch (e) { setMsg(sayError(e)); }
    finally { setBusy(null); }
  };

  const portalUrl = (token: string) =>
    `${typeof window !== "undefined" ? window.location.origin : ""}/submit/${token}`;

  // Transition-in flag: collision/overlap → drafting ticket in the
  // assignment queue, pre-loaded with both sides of the conflict.
  const flagCollision = async (candidate: TransitionCandidate, impact: TransitionImpact) => {
    setMsg(null);
    const res = await flagCollisionToDrafting({
      orgId, projectId, candidate, impact,
      actorId: uid, actorEmail: userEmail ?? null, actorRole: null,
    });
    setMsg(res.ok
      ? `${candidate.label} flagged to drafting. Ticket ${res.ticketNumber} is in the assignment queue.`
      : (res.error ?? "Couldn't flag the collision."));
  };

  if (loading) return <SkeletonRows rows={5} cols={2} what="intake" />;

  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const active = links.filter((l) => !l.revokedAt);
  const revoked = links.filter((l) => l.revokedAt);
  const btn = "ui-press inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors";
  const moreBtn = "ui-press inline-flex items-center justify-center w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]";
  const lab = "block text-caption font-medium text-[var(--color-text-muted)] mb-1";
  const copy = (l: IntakeLink) => { void navigator.clipboard.writeText(portalUrl(l.token)).then(() => setMsg(`Copied ${l.companyName}'s link.`), () => setMsg(`Couldn't copy: your browser blocked it. The link is ${portalUrl(l.token)}`)); };
  const openExtend = (l: IntakeLink) => { setExtendOpen(extendOpen === l.id ? null : l.id); setExtendDay(dayOfIso(extendedExpiry(l.expiresAt, 7))); };
  const openAssign = (l: IntakeLink) => { setAssignOpen(assignOpen === l.id ? null : l.id); setAssignQ(""); setAssignResults([]); };

  const linkRow = (l: IntakeLink) => {
    const expired = !!l.expiresAt && isExpired(l.expiresAt);
    const usable = !l.revokedAt && (!l.expiresAt || Date.parse(l.expiresAt) > Date.now());
    const more = [
      // An expired link shows Extend as its button, so it isn't offered twice.
      ...(l.expiresAt && !expired ? [{ icon: <CalendarPlus className="w-4 h-4" />, label: "Extend", onClick: () => openExtend(l) }] : []),
      { icon: <FilePlus2 className="w-4 h-4" />, label: "Assign documents", onClick: () => openAssign(l) },
      { icon: <Ban className="w-4 h-4" />, label: "Revoke link", tone: "bad" as const, line: true, onClick: () => revoke(l) },
    ];
    return (
      <li key={l.id} className="py-2.5 text-body">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
              <span className={`font-medium ${l.revokedAt ? "text-[var(--color-text-muted)]" : "text-[var(--color-text)]"}`}>{l.companyName}</span>
              {l.allowAutoSupersede && <span className="inline-flex items-center gap-1 text-caption font-medium text-[var(--color-text)]"><ShieldCheck className="w-3.5 h-3.5" /> Trusted</span>}
              {l.revokedAt && <span className="ui-pill is-muted">Revoked</span>}
              {expired && !l.revokedAt && <span className="ui-pill is-bad">Expired {day(l.expiresAt!)}</span>}
            </div>
            <div className="text-[var(--color-text-muted)]">
              {l.submissionCount} submission{l.submissionCount === 1 ? "" : "s"}{l.expiresAt && !expired ? ` · works through ${day(l.expiresAt)}` : !l.expiresAt && !l.revokedAt ? " · no end date" : ""}{l.contactEmail ? ` · ${l.contactEmail}` : ""}
            </div>
          </div>
          {canManage && !l.revokedAt && (busy === l.id
            ? <Loader2 className="w-4 h-4 mt-1 animate-spin text-[var(--color-text-muted)] shrink-0" />
            : <span className="shrink-0 flex items-center gap-1">
                {usable
                  ? <button onClick={() => copy(l)} className={btn}><Copy className="w-3.5 h-3.5" /> Copy link</button>
                  : expired && <button onClick={() => openExtend(l)} className={btn}><CalendarPlus className="w-3.5 h-3.5" /> Extend</button>}
                <MoreMenu iconOnly label={`More for ${l.companyName}'s link`} triggerClass={moreBtn} items={more} />
              </span>)}
        </div>
        {extendOpen === l.id && canManage && !l.revokedAt && (
          <div className="mt-2 pt-2 border-t border-[var(--color-border)] flex items-end gap-2 flex-wrap">
            <button onClick={() => void extend(l, extendedExpiry(l.expiresAt, 7))} disabled={busy === l.id} className={btn}>
              {busy === l.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarPlus className="w-3.5 h-3.5" />} 7 more days
            </button>
            <label className="block"><span className={lab}>Or works through</span>
              <input type="date" value={extendDay} onChange={(e) => setExtendDay(e.target.value)} min={dayOfIso(new Date().toISOString())}
                className={`${controlClass} !w-auto [color-scheme:light] dark:[color-scheme:dark]`} /></label>
            <button onClick={() => extendDay && void extend(l, endOfDayIso(extendDay))} disabled={busy === l.id || !extendDay} className={btn}>Set date</button>
            <button onClick={() => void extend(l, null)} disabled={busy === l.id} className={btn}>No end date</button>
            <button onClick={() => setExtendOpen(null)} className={btn}>Cancel</button>
          </div>
        )}
        {/* Assigned org documents: on the company's portal; their revisions always come to review. */}
        {(l.assignedDocIds.length > 0 || assignOpen === l.id) && !l.revokedAt && (
          <div className="mt-2 pt-2 border-t border-[var(--color-border)] space-y-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-caption font-medium text-[var(--color-text-muted)]">Assigned <HelpTooltip><span className="font-normal">Assigned documents appear on {l.companyName}&rsquo;s portal. Their revisions of your documents <b>always</b> go through review, even on trusted links.</span></HelpTooltip></span>
              {l.assignedDocIds.length === 0 && <span className="text-caption text-[var(--color-text-muted)]">none yet</span>}
              {l.assignedDocIds.map((id) => (
                <span key={id} className="inline-flex items-center gap-1 pl-2 rounded-md bg-[var(--color-surface-2)] border border-[var(--color-border-strong)] text-caption font-medium text-[var(--color-text)]">
                  {docLabels.get(id) ?? "Document"}
                  {canManage && (
                    <button onClick={() => void updateAssigned(l, l.assignedDocIds.filter((x) => x !== id))} disabled={busy === l.id} title="Unassign" aria-label={`Unassign ${docLabels.get(id) ?? "document"}`} className="ui-hit inline-flex items-center justify-center w-6 h-6 text-[var(--color-text-faint)] hover:text-[var(--state-overdue-text)]">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            {assignOpen === l.id && canManage && (
              <div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-faint)]" />
                  <input
                    type="search" aria-label="Search documents to assign"
                    value={assignQ}
                    onChange={(e) => searchAssignable(e.target.value)}
                    placeholder="Search documents by number or title…"
                    autoFocus
                    className={`${controlClass} pl-8`}
                  />
                </div>
                {assignSearching && <div className="mt-1 text-body text-[var(--color-text-muted)]">Searching…</div>}
                {assignResults.length > 0 && (
                  <ul className="mt-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)] overflow-hidden">
                    {assignResults.filter((r) => !l.assignedDocIds.includes(r.id)).map((r) => (
                      <li key={r.id}>
                        <button
                          onClick={() => void updateAssigned(l, [...l.assignedDocIds, r.id], r.label)}
                          disabled={busy === l.id}
                          className="w-full text-left px-3 min-h-10 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50"
                        >
                          {r.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      {/* The answer first: what is waiting for a decision. */}
      <Card>
        <p className="text-reading text-[var(--color-text)]">
          {pending.length
            ? <><b className="font-display text-title leading-none font-bold tabular-nums">{pending.length}</b> submission{pending.length === 1 ? "" : "s"} waiting for review</>
            : "Nothing waiting for review."}
        </p>
        {msg && <div role="status" className="mt-2 text-body font-medium text-[var(--color-text)] flex items-center gap-2"><span className="min-w-0 flex-1">{msg}</span><button onClick={() => setMsg(null)} aria-label="Dismiss" className="ui-hit shrink-0 p-1 text-[var(--color-text-faint)] hover:text-[var(--color-text)]"><X className="w-3.5 h-3.5" /></button></div>}
        {pending.length > 0 && (
          <ul className="mt-2 divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
            {pending.map((p) => (
              <li key={p.docId} className="py-2.5">
                <div className="flex items-start gap-2 flex-wrap">
                  <Clock className="w-4 h-4 mt-0.5 text-[var(--state-held-text)] shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <span className="text-body font-medium text-[var(--color-text)]">{p.label}</span>
                    <div className="text-body text-[var(--color-text-muted)]">Rev {p.revLabel ?? "-"} · {p.company ?? "external"}{p.submittedAt ? ` · ${day(p.submittedAt)}` : ""}</div>
                    {p.changeLog && <div className="mt-0.5 text-body text-[var(--color-text-muted)] italic">&ldquo;{p.changeLog}&rdquo;</div>}
                  </div>
                  {canManage && (
                    <span className="shrink-0 flex items-center gap-1.5">
                      <button onClick={() => void approve(p)} disabled={busy === p.docId} className={btn}>
                        {busy === p.docId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve
                      </button>
                      <button onClick={() => void reject(p)} disabled={busy === p.docId} className={`${btn} !text-[var(--state-overdue-text)]`}>
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Transition-in: adopt intake sheets into the controlled register. */}
      {intakeCollectionId && (
        <TransitionInPanel
          orgId={orgId} projectId={projectId} intakeCollectionId={intakeCollectionId}
          canManage={canManage} uid={uid} userEmail={userEmail}
          onFlagCollision={(c, i) => void flagCollision(c, i)}
        />
      )}

      {/* Submit links */}
      <Card label={<span className="inline-flex items-center gap-1.5">Contractor submit links <HelpTooltip><span className="font-normal">Each company gets its own link to upload to this project. No account needed, upload only.</span></HelpTooltip></span>}
        action={canManage ? (
          <button type="button" onClick={() => { setMsg(null); setLinkSheet(true); }} className="inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
            <Plus aria-hidden className="w-4 h-4" /> New link
          </button>
        ) : undefined}>
        {active.length === 0 && <p className="text-body text-[var(--color-text-muted)]">{revoked.length ? "No links in use." : "No links yet."}</p>}
        {active.length > 0 && <ul className="-mt-2.5 divide-y divide-[var(--color-border)]">{active.map(linkRow)}</ul>}
        {revoked.length > 0 && (
          <div className="mt-1">
            <button onClick={() => setShowRevoked((v) => !v)} aria-expanded={showRevoked} className="ui-press inline-flex items-center gap-1.5 min-h-8 pointer-coarse:min-h-11 px-2 -mx-2 rounded-md text-body font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]">
              <ChevronRight className={`w-4 h-4 transition-transform ${showRevoked ? "rotate-90" : ""}`} /> {revoked.length} revoked
            </button>
            {showRevoked && <ul className="divide-y divide-[var(--color-border)]">{revoked.map(linkRow)}</ul>}
          </div>
        )}

        <FormSheet open={linkSheet && canManage} onClose={() => setLinkSheet(false)} icon={Link2} title="New submit link"
          subtitle="One company's own upload link. Made and copied, ready to paste into your email to them.">
          <form onSubmit={(e) => { e.preventDefault(); void createLink(); }} className="space-y-3">
            {msg && <p role="alert" className="text-body font-medium text-[var(--state-overdue-text)]">{msg}</p>}
            <div className="grid grid-cols-1 gap-3">
              <label className="block min-w-0"><span className={lab}>Company name <span className="font-normal">· stamped on every submission</span></span>
                <input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" className={controlClass} /></label>
              <label className="block min-w-0"><span className={lab}>Contact email (optional)</span>
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={controlClass} /></label>
              {!intakeLibraryId && (
                <label className="block min-w-0"><span className={lab}>Intake documents go to the library</span>
                  <select value={libPick} onChange={(e) => setLibPick(e.target.value)} className={controlClass}>
                    <option value="">Pick a library</option>
                    {libs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select></label>
              )}
            </div>
            <MoreDetails label="End date and trust" filled={(expires ? 1 : 0) + (trusted ? 1 : 0)} total={2}>
              <label className="block max-w-xs"><span className={lab}>Link works through (optional)</span>
                <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} min={new Date().toISOString().slice(0, 10)} className={`${controlClass} [color-scheme:light] dark:[color-scheme:dark]`} /></label>
              <label className="flex items-start gap-2 text-body text-[var(--color-text)]">
                <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} className="mt-0.5 w-4 h-4" />
                <span>Trusted: their revisions of <b>their own documents</b> publish immediately (skip review)</span>
              </label>
            </MoreDetails>
            <button type="submit" disabled={busy === "create"} className="inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-fg)] text-body font-medium hover:bg-[var(--color-accent-hover)] disabled:opacity-50">
              {busy === "create" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} {busy === "create" ? "Creating link" : "Create link"}
            </button>
          </form>
        </FormSheet>
      </Card>
    </div>
  );
}
