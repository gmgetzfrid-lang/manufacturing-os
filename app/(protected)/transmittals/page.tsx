"use client";

// /transmittals — the transmittal register. A transmittal is the formal,
// numbered record of ISSUING documents (at specific revs) to a party for a
// stated purpose, with a printable cover sheet and receipt tracking. This is
// the canonical engineering doc-control artifact the rest of the app fed into
// but never produced.
//
// The page is both the register (list of every transmittal) and the composer
// (pick documents, set recipient + purpose, save draft or issue). It degrades
// gracefully if the `transmittals` table hasn't been migrated yet.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Send, Loader2, RefreshCw, Plus, Search, X, FileText,
  Printer, CheckCircle2, Trash2, Ban, Pencil, Building2, Mail, User,
  Link as LinkIcon,
} from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { useToast } from "@/components/providers/ToastProvider";
import { supabase } from "@/lib/supabase";
import { readEach, typedFilters } from "@/lib/orFilter";
import { bestDocs, pickRead, pickTerm } from "@/lib/docPick";
import { PageShell } from "@/components/ui/PageShell";
import { PageHero, PageBody, Card, heroPrimary, heroQuiet } from "@/components/ui/PageHero";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { StatusTag, humanDate } from "@/components/documents/StatusTag";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { Spinner } from "@/components/ui/Spinner";
import { appConfirm, appPrompt } from "@/components/providers/DialogProvider";
import DocViewTabs from "@/components/documents/DocViewTabs";
import DocThumb from "@/components/documents/DocThumb";
import DocHoverPreview from "@/components/documents/DocHoverPreview";
import { SkeletonRows } from "@/components/ui/Skeleton";
import ErrorNote from "@/components/ui/ErrorNote";
import CopyId from "@/components/ui/CopyId";
import { friendlyError } from "@/lib/friendlyError";
import { copyText } from "@/lib/clipboard";
import { useEscapeClose } from "@/components/documents/useEscapeClose";
import { useDraft } from "@/hooks/useDraft";
import {
  listTransmittals, createTransmittal, updateTransmittalDraft, issueTransmittal,
  acknowledgeTransmittal, voidTransmittal, deleteTransmittal, openTransmittalSheet,
  transmittalStatusMeta, isTransmittalIssuable, TRANSMITTAL_PURPOSES,
  transmittalPortalUrl,
  type Transmittal, type TransmittalItem,
} from "@/lib/transmittals";

interface DocHit {
  id: string;
  number: string;
  title: string;
  rev: string | null;
  versionId: string | null;
}


export default function TransmittalsPage() {
  const { activeOrgId, uid, userEmail, activeRole } = useRole();
  const { showToast } = useToast();
  const [list, setList] = useState<Transmittal[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editing, setEditing] = useState<Transmittal | null>(null);
  const [preloadDoc, setPreloadDoc] = useState<TransmittalItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // ?t=<id> (from a notification or a document's trail) opens the register at
  // that transmittal: scrolled to and outlined. A just-saved one gets the same.
  const [highlightId, setHighlightId] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = new URLSearchParams(window.location.search).get("t");
    if (t) setHighlightId(t);
  }, []);
  useEffect(() => {
    if (!highlightId || !list) return;
    const el = document.querySelector(`[data-transmittal-id="${CSS.escape(highlightId)}"]`);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [highlightId, list]);

  const actor = useMemo(() => ({
    orgId: activeOrgId ?? "",
    actorUserId: uid ?? "",
    actorName: userEmail ?? undefined,
    actorRole: activeRole ?? undefined,
  }), [activeOrgId, uid, userEmail, activeRole]);

  // Transmittals whose recipient now holds a superseded rev (any live item
  // whose as-sent rev differs from the document's current rev).
  const [staleIds, setStaleIds] = useState<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true); setError(null);
    try {
      const rows = await listTransmittals(activeOrgId);
      setList(rows);
      const live = rows.filter((t) => t.status === "issued" || t.status === "acknowledged");
      const docIds = [...new Set(live.flatMap((t) => t.items.map((i) => i.documentId)).filter(Boolean))];
      if (docIds.length) {
        const { data } = await supabase.from("documents").select("id, rev").in("id", docIds);
        const revOf = new Map((((data ?? []) as Array<{ id: string; rev: string | null }>)).map((d) => [d.id, d.rev]));
        setStaleIds(new Set(live
          .filter((t) => t.items.some((i) => i.rev && revOf.has(i.documentId) && revOf.get(i.documentId) && revOf.get(i.documentId) !== i.rev))
          .map((t) => t.id)));
      } else {
        setStaleIds(new Set());
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }, [activeOrgId]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Deep-link: /transmittals?compose=1&doc=<id> opens the composer with that
  // document pre-added (so the inspector can "Issue via transmittal").
  useEffect(() => {
    if (typeof window === "undefined" || !activeOrgId) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("compose") !== "1") return;
    const docId = params.get("doc");
    // Clear the params so a refresh doesn't reopen.
    window.history.replaceState(null, "", "/transmittals");
    (async () => {
      if (docId) {
        const { data } = await supabase
          .from("documents")
          .select("id, document_number, title, name, rev, current_version_id")
          .eq("id", docId)
          .maybeSingle();
        if (data) {
          setPreloadDoc({
            documentId: String(data.id),
            number: (data.document_number as string) || (data.title as string) || (data.name as string) || "-",
            title: (data.title as string) || null,
            rev: (data.rev as string) ?? null,
            versionId: (data.current_version_id as string) ?? null,
          });
        }
      }
      setEditing(null);
      setComposerOpen(true);
    })();
  }, [activeOrgId]);

  const openNew = () => { setEditing(null); setPreloadDoc(null); setComposerOpen(true); };
  const openEdit = (t: Transmittal) => { setEditing(t); setPreloadDoc(null); setComposerOpen(true); };

  const doAcknowledge = async (t: Transmittal) => {
    const name = await appPrompt({ message: "Who acknowledged receipt? (name)", defaultValue: t.recipientName || "", confirmLabel: "Record receipt" });
    if (name === null) return;
    setBusyId(t.id);
    try {
      await acknowledgeTransmittal(t.id, name, actor);
      showToast({ type: "success", title: "Receipt recorded", message: `${t.number} marked acknowledged.` });
      await refresh();
    } catch (e) {
      showToast({ type: "error", title: "Couldn't record receipt", message: friendlyError(e) });
    } finally { setBusyId(null); }
  };

  const doVoid = async (t: Transmittal) => {
    if (!(await appConfirm({
      title: `Void ${t.number}?`,
      message: "It stays on the register as a voided record (it was issued, so it can't be deleted).",
      confirmLabel: "Void transmittal",
      tone: "danger",
    }))) return;
    setBusyId(t.id);
    try {
      await voidTransmittal(t.id, actor);
      showToast({ type: "success", title: "Transmittal voided", message: `${t.number} marked voided.` });
      await refresh();
    } catch (e) {
      showToast({ type: "error", title: "Couldn't void", message: friendlyError(e) });
    } finally { setBusyId(null); }
  };

  const doDelete = async (t: Transmittal) => {
    if (!(await appConfirm({
      title: `Delete draft ${t.number}?`,
      message: "This can't be undone.",
      confirmLabel: "Delete draft",
      tone: "danger",
    }))) return;
    setBusyId(t.id);
    try {
      await deleteTransmittal(t.id);
      showToast({ type: "success", title: "Draft deleted", message: `${t.number} removed.` });
      await refresh();
    } catch (e) {
      showToast({ type: "error", title: "Couldn't delete", message: friendlyError(e) });
    } finally { setBusyId(null); }
  };

  const needsMigration = error?.toLowerCase().includes("aren't set up") || error?.toLowerCase().includes("migration");


  // The answer: how many went out, and how many still owe a receipt.
  const all = list ?? [];
  const waiting = all.filter((t) => t.status === "issued").length;
  const drafts = all.filter((t) => t.status === "draft").length;
  const received = all.filter((t) => t.status === "acknowledged").length;
  const answer = loading && !list ? "Transmittals"
    : error && all.length === 0 ? "Transmittals didn't load."
    : all.length === 0 ? "No transmittals yet."
    : waiting > 0 ? `${waiting.toLocaleString()} waiting on a receipt.`
    : `${all.length.toLocaleString()} transmittal${all.length === 1 ? "" : "s"}.`;
  const answerSub = "Documents issued to others, each with a number, a cover sheet and a receipt.";
  // The numbers behind it, small; a zero is not a cell (B7). An old rev
  // out is the one number that needs someone, so it leads when there is one.
  const answerFacts = all.length === 0 ? undefined : [
    ...(staleIds.size > 0 ? [{ label: "Old rev out", value: staleIds.size.toLocaleString(), tone: "bad" as const, hero: true }] : []),
    ...(waiting > 0 ? [{ label: "In all", value: all.length.toLocaleString() }] : []),
    ...(drafts > 0 ? [{ label: "Drafts", value: drafts.toLocaleString() }] : []),
    ...(received > 0 ? [{ label: "Received", value: received.toLocaleString() }] : []),
  ];

  return (
    <PageShell width="work">
      <PageHero
        kicker="Document control"
        title={answer}
        sub={answerSub}
        facts={answerFacts}
        factsHero={staleIds.size > 0 ? "auto" : "none"}
        tools={
          <button type="button" onClick={() => void refresh()} disabled={loading} className={heroQuiet} aria-label="Refresh" title="Refresh the register">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        }
        primary={
          <button type="button" onClick={openNew} className={heroPrimary}>
            <Plus className="w-4 h-4" /> New transmittal
          </button>
        }
      >
        <DocViewTabs />
      </PageHero>

      <PageBody>
        {loading && !list && <SkeletonRows rows={4} cols={4} what="transmittals" />}
        {error && (needsMigration ? (
          <ErrorNote title="Transmittals aren't set up in this workspace yet." next="An admin turns them on by running the database update for transmittals." />
        ) : (
          <ErrorNote error={error} title="The transmittals didn't load." onRetry={() => void refresh()} />
        ))}
        {highlightId && list && !list.some((t) => t.id === highlightId) && !error && (
          <Card>
            <p className="text-reading text-[var(--color-text)]">
              That transmittal isn&apos;t on this register. It may have been deleted, or it&apos;s in another workspace.
            </p>
          </Card>
        )}

        {!error && list && list.length === 0 ? (
          <Card>
            <p className="text-reading text-[var(--color-text)]">
              Nothing on the register yet. A transmittal sends documents at their current revision, with a cover sheet and a receipt.
            </p>
          </Card>
        ) : (list ?? []).length > 0 && (
          <section>
            <h2 className="flex items-baseline gap-2 font-display text-section leading-tight font-semibold text-[var(--color-heading)] mb-3">
              Register <span className="font-sans text-body font-normal tabular-nums text-[var(--color-text-muted)]">{(list ?? []).length}</span>
            </h2>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
              <table className="w-full text-body">
                <thead className="text-body text-[var(--color-text-muted)] text-left max-md:hidden border-b border-[var(--color-border)]">
                  <tr>
                    <th className="font-medium px-4 h-10 w-36">Number</th>
                    <th className="font-medium px-4">Subject</th>
                    <th className="font-medium px-4 hidden lg:table-cell">To</th>
                    <th className="font-medium px-4 text-right w-28">Documents</th>
                    <th className="font-medium px-4 w-36">Status</th>
                    <th className="font-medium px-4 w-28">Issued</th>
                    <th className="w-48"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                {(list ?? []).map((t) => {
                  const meta = transmittalStatusMeta(t.status);
                  const stale = staleIds.has(t.id);
                  const to = [t.recipientName, t.recipientCompany].filter(Boolean).join(", ");
                  const statusTone = t.status === "acknowledged" ? "good" : t.status === "issued" ? "warn" : "none";
                  const more: MoreItem[] = [
                    { icon: <Printer className="w-4 h-4" />, label: "Cover sheet", onClick: () => openTransmittalSheet(t) },
                  ];
                  if (t.portalToken && t.status !== "voided") more.push({
                    icon: <LinkIcon className="w-4 h-4" />, label: "Copy portal link",
                    onClick: () => {
                      void copyText(transmittalPortalUrl(t.portalToken!)).then((ok) => showToast(ok
                        ? { type: "success", title: "Portal link copied", message: `Send it to ${t.recipientName || t.recipientCompany || "the recipient"}. They can download the files and confirm receipt themselves.` }
                        : { type: "error", title: "Couldn't copy the link", message: "Your browser blocked the clipboard. Open the cover sheet: the link is printed on it." }));
                    },
                  });
                  if (t.status === "draft") more.push({ icon: <Trash2 className="w-4 h-4" />, label: "Delete draft", tone: "bad", line: true, onClick: () => doDelete(t) });
                  if (t.status === "issued") more.push({ icon: <Ban className="w-4 h-4" />, label: "Void (issued in error)", tone: "bad", line: true, onClick: () => doVoid(t) });
                  const small = "inline-flex items-center gap-1.5 whitespace-nowrap h-8 pointer-coarse:h-11 px-2.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50 transition-colors";
                  return (
                    <tr key={t.id} data-transmittal-id={t.id} className={`scroll-mt-24 align-top md:align-middle max-md:block max-md:relative ${highlightId === t.id ? "bg-[var(--color-accent-soft)]" : "hover:bg-[var(--color-surface-2)]"}`}>
                      <td className="px-4 pt-3 md:py-3 relative max-md:block">
                        {(stale || highlightId === t.id) && <span aria-hidden className={`absolute left-0 inset-y-0 w-[3px] ${stale ? "bg-[var(--state-overdue)]" : "bg-[var(--color-main)]"}`} />}
                        <span className="text-reading whitespace-nowrap"><CopyId value={t.number} label="transmittal number" /></span>
                        <span className="md:hidden ml-3"><StatusTag tone={statusTone} status={meta.label} /></span>
                      </td>
                      <td className="px-4 md:py-3 max-md:block max-md:pr-4 min-w-0">
                        <div className="font-medium text-[var(--color-text)]">{t.subject || "Document transmittal"}</div>
                        <div className="mt-0.5 text-body text-[var(--color-text-muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
                          {t.purpose && <span>{t.purpose}</span>}
                          {stale && <span className="ui-pill is-bad" title="A document on it has a newer revision now. The recipient has an old one.">They have an old revision</span>}
                          {t.status === "acknowledged" && t.acknowledgedAt && (
                            <span>Received {humanDate(t.acknowledgedAt)}{t.acknowledgedByName ? ` by ${t.acknowledgedByName}` : ""}{t.acknowledgedVia === "portal" ? ", confirmed by them" : t.acknowledgedVia === "manual" ? ", recorded by us" : ""}</span>
                          )}
                          {/* Phone: the facts under the subject. */}
                          <span className="md:hidden">{to || "No recipient"}</span>
                          <span className="md:hidden">{t.items.length} doc{t.items.length === 1 ? "" : "s"}</span>
                          {t.issuedAt && <span className="md:hidden">Issued {humanDate(t.issuedAt)}</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text)] hidden lg:table-cell">{to || <span className="text-[var(--color-text-muted)]">-</span>}</td>
                      <td className="px-4 py-3 text-right max-md:hidden tabular-nums text-[var(--color-text)]">{t.items.length}</td>
                      <td className="px-4 py-3 max-md:hidden"><StatusTag tone={statusTone} status={meta.label} /></td>
                      <td className="px-4 py-3 whitespace-nowrap max-md:hidden">{t.issuedAt ? humanDate(t.issuedAt) : <span className="text-[var(--color-text-muted)]">-</span>}</td>
                      <td className="px-3 pb-3 md:py-3 max-md:block">
                        <div className="flex items-center gap-1.5 md:justify-end">
                          {t.status === "draft" && (
                            <button type="button" onClick={() => openEdit(t)} className={small}>
                              <Pencil className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> Edit
                            </button>
                          )}
                          {t.status === "issued" && (
                            <button type="button" onClick={() => doAcknowledge(t)} disabled={busyId === t.id} title="Record that they received it" className={small}>
                              {busyId === t.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-text-muted)]" />} Record receipt
                            </button>
                          )}
                          <MoreMenu items={more} iconOnly label={`More for ${t.number}`} triggerClass="inline-grid place-items-center w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </PageBody>

      {composerOpen && (
        <TransmittalComposer
          orgId={activeOrgId ?? ""}
          editing={editing}
          preloadDoc={preloadDoc}
          actor={actor}
          onClose={() => { setComposerOpen(false); setEditing(null); setPreloadDoc(null); }}
          onSaved={async (issued, t) => {
            setComposerOpen(false); setEditing(null); setPreloadDoc(null);
            await refresh();
            // Straight to what was just saved: scrolled to and outlined.
            if (t?.id) setHighlightId(t.id);
            if (issued && t) openTransmittalSheet(t);
            showToast({
              type: "success",
              title: issued ? "Transmittal issued" : "Draft saved",
              message: issued
                ? `${t?.number} issued - ${t?.recipientEmail?.trim() ? `portal link emailed to ${t.recipientEmail.trim()} and ` : ""}cover sheet opened.`
                : "Saved to the register.",
            });
          }}
          onError={(msg) => showToast({ type: "error", title: "Couldn't save", message: msg })}
        />
      )}
    </PageShell>
  );
}

// ─── Composer ───────────────────────────────────────────────────────────────

interface ComposerProps {
  orgId: string;
  editing: Transmittal | null;
  preloadDoc: TransmittalItem | null;
  actor: { orgId: string; actorUserId: string; actorName?: string; actorRole?: string };
  onClose: () => void;
  onSaved: (issued: boolean, t: Transmittal | null) => void | Promise<void>;
  onError: (msg: string) => void;
}

function TransmittalComposer({ orgId, editing, preloadDoc, actor, onClose, onSaved, onError }: ComposerProps) {
  const [subject, setSubject] = useState(editing?.subject ?? "");
  const [recipientName, setRecipientName] = useState(editing?.recipientName ?? "");
  const [recipientCompany, setRecipientCompany] = useState(editing?.recipientCompany ?? "");
  const [recipientEmail, setRecipientEmail] = useState(editing?.recipientEmail ?? "");
  // A new transmittal starts from the purpose used last time on this device.
  const [purpose, setPurpose] = useState<string>(() => {
    if (editing?.purpose) return editing.purpose;
    try {
      const last = typeof window !== "undefined" ? window.localStorage.getItem(`mfg.transmittal.purpose.${orgId}`) : null;
      if (last && (TRANSMITTAL_PURPOSES as readonly string[]).includes(last)) return last;
    } catch { /* private mode */ }
    return "For Review";
  });
  const [notes, setNotes] = useState(editing?.notes ?? "");
  // A new transmittal's notes are kept on this device until it's saved.
  useDraft<string>(editing ? null : `transmittal-new:${orgId}`, notes, setNotes, (v) => !v.trim());
  useEscapeClose(() => onClose());
  const [projectId, setProjectId] = useState<string>(editing?.projectId ?? "");
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  // Known outside companies (intake links + cost parties) feed the
  // recipient-company suggestions so the same contractor isn't three
  // different free-typed strings across the system.
  const [companySuggestions, setCompanySuggestions] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ data: pj }, { data: links }, { data: parties }] = await Promise.all([
        supabase.from("projects").select("id, name").eq("org_id", orgId).in("status", ["active", "paused"]).order("name"),
        supabase.from("project_intake_links").select("company_name").eq("org_id", orgId).limit(200),
        supabase.from("project_parties").select("name").eq("org_id", orgId).limit(200),
      ]);
      if (!alive) return;
      setProjects(((pj ?? []) as Array<{ id: string; name: string }>));
      const names = new Set<string>();
      for (const r of ((links ?? []) as Array<{ company_name: string | null }>)) if (r.company_name) names.add(r.company_name);
      for (const r of ((parties ?? []) as Array<{ name: string | null }>)) if (r.name) names.add(r.name);
      setCompanySuggestions([...names].sort());
    })();
    return () => { alive = false; };
  }, [orgId]);
  const [items, setItems] = useState<TransmittalItem[]>(() => {
    const base = editing?.items ? [...editing.items] : [];
    if (preloadDoc && !base.some((i) => i.documentId === preloadDoc.documentId)) base.push(preloadDoc);
    return base;
  });
  const [saving, setSaving] = useState<null | "draft" | "issue">(null);

  // Document picker.
  const [pq, setPq] = useState("");
  const [hits, setHits] = useState<DocHit[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const q = pq.trim();
    if (q.length < 2) { setHits([]); return; }
    let cancelled = false;
    const handle = window.setTimeout(async () => {
      setSearching(true);
      // The typed text, quoted for the database; a tag however it's typed
      // ("v4" is V-4), then the best 12 of a wider read (lib/docPick).
      const safe = pickTerm(q);
      try {
        const rows = await readEach<Record<string, unknown> & { id: string; document_number?: string | null; title?: string | null; name?: string | null }>(
          typedFilters(["document_number", "title", "name"], safe), (f) => supabase
            .from("documents")
            .select("id, document_number, title, name, rev, current_version_id")
            .eq("org_id", orgId)
            .neq("status", "Archived")
            .or(f)
            .limit(pickRead(12)));
        if (cancelled) return;
        setHits(bestDocs(rows, safe, 12).map((d) => ({
          id: String(d.id),
          number: (d.document_number as string) || (d.title as string) || (d.name as string) || "-",
          title: (d.title as string) || "",
          rev: (d.rev as string) ?? null,
          versionId: (d.current_version_id as string) ?? null,
        })));
      } catch { if (!cancelled) setHits([]); /* a failed search just shows no matches; typing again retries */ }
      finally { if (!cancelled) setSearching(false); }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(handle); };
  }, [pq, orgId]);

  const addDoc = (h: DocHit) => {
    setItems((prev) => prev.some((i) => i.documentId === h.id) ? prev : [...prev, {
      documentId: h.id, number: h.number, title: h.title || null, rev: h.rev, versionId: h.versionId,
    }]);
    setPq(""); setHits([]);
  };
  const removeItem = (documentId: string) => setItems((prev) => prev.filter((i) => i.documentId !== documentId));

  const issuable = isTransmittalIssuable({ items, recipientName, recipientCompany });

  const save = async (issue: boolean) => {
    if (issue && !issuable) { onError("Add at least one document and a recipient before issuing."); return; }
    setSaving(issue ? "issue" : "draft");
    try { window.localStorage.setItem(`mfg.transmittal.purpose.${orgId}`, purpose); } catch { /* private mode */ }
    try {
      const fields = { subject, recipientName, recipientCompany, recipientEmail, purpose, notes, items, projectId: projectId || null };
      if (editing) {
        await updateTransmittalDraft(editing.id, fields);
        if (issue) await issueTransmittal(editing.id, actor);
        await onSaved(issue, issue ? { ...editing, ...fields, status: "issued", issuedAt: new Date().toISOString() } : { ...editing, ...fields });
      } else {
        const created = await createTransmittal({ orgId, ...fields, actorUserId: actor.actorUserId, actorName: actor.actorName, actorRole: actor.actorRole, issueNow: issue });
        setNotes("");
        await onSaved(issue, created);
      }
    } catch (e) {
      onError(friendlyError(e));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)] animate-in fade-in p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="tr-composer-h" className="ui-float ui-float-in bg-[var(--color-surface)] w-full sm:max-w-2xl sm:rounded-xl rounded-t-xl max-h-[92vh] flex flex-col pb-[env(safe-area-inset-bottom)]" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center justify-between">
          <h2 id="tr-composer-h" className="font-display text-section font-semibold text-[var(--color-heading)]">
            {editing ? `Edit ${editing.number}` : "New transmittal"}
          </h2>
          <button aria-label="Close" onClick={onClose} className="ui-hit w-10 h-10 rounded-lg hover:bg-[var(--color-surface-2)] flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Recipient + purpose */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Recipient name" icon={User}>
              <Input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Jane Doe" />
            </Field>
            <Field label="Company" icon={Building2}>
              <Input value={recipientCompany} onChange={(e) => setRecipientCompany(e.target.value)} placeholder="BuildCo" list="transmittal-companies" />
              <datalist id="transmittal-companies">
                {companySuggestions.map((c) => <option key={c} value={c} />)}
              </datalist>
            </Field>
            <Field label="Email (optional)" icon={Mail}>
              <Input type="email" autoComplete="email" inputMode="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="jane@buildco.com" />
            </Field>
            <Field label="Purpose">
              <Select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                {TRANSMITTAL_PURPOSES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
          </div>

          <Field label="Subject">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Issued for Construction - Area 200" />
          </Field>

          {projects.length > 0 && (
            <Field label="Project (optional: it goes on the project's record and evidence pack)">
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}

          {/* Document picker */}
          <div>
            <div className="text-body font-medium text-[var(--color-text)] mb-1.5">Documents <span className="font-normal text-[var(--color-text-muted)] tabular-nums">{items.length}</span></div>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--color-text-faint)] absolute left-3 top-1/2 -translate-y-1/2" />
              <Input type="search" aria-label="Search documents to add" value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Search by number or title to add…" className="pl-9" />
              {searching && <Spinner size="sm" className="absolute right-3 top-1/2 -translate-y-1/2" />}
            </div>
            {hits.length > 0 && (
              <div className="mt-1.5 border border-[var(--color-border)] rounded-xl divide-y divide-[var(--color-border)] overflow-hidden max-h-52 overflow-y-auto">
                {hits.map((h) => {
                  const added = items.some((i) => i.documentId === h.id);
                  return (
                    <button key={h.id} onClick={() => addDoc(h)} disabled={added} className="w-full text-left px-3 min-h-11 hover:bg-[var(--color-surface-2)] transition-colors flex items-center gap-2 disabled:opacity-60">
                      <FileText className="w-4 h-4 text-[var(--color-text-faint)] shrink-0" />
                      <span className="ui-id text-reading">{h.number}</span>
                      {h.rev && <span className="text-body text-[var(--color-text-muted)]">Rev <span className="ui-id text-[var(--color-text)]">{h.rev}</span></span>}
                      {h.title && h.title !== h.number && <span className="text-body text-[var(--color-text-muted)] truncate">{h.title}</span>}
                      <span className={`ml-auto shrink-0 text-body font-medium ${added ? "text-[var(--color-text-muted)]" : "text-[var(--color-accent-text)]"}`}>{added ? "Added" : "Add"}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {items.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {items.map((it) => (
                  <li key={it.documentId} className="flex items-center gap-2 border border-[var(--color-border)] rounded-lg px-3 py-2">
                    <DocHoverPreview documentId={it.documentId}>
                      <DocThumb documentId={it.documentId} width={28} />
                    </DocHoverPreview>
                    <span className="ui-id text-reading">{it.number}</span>
                    {it.rev && <span className="text-body text-[var(--color-text-muted)]">Rev <span className="ui-id text-[var(--color-text)]">{it.rev}</span></span>}
                    {it.title && it.title !== it.number && <span className="text-body text-[var(--color-text-muted)] truncate">{it.title}</span>}
                    <button aria-label={`Remove ${it.number}`} onClick={() => removeItem(it.documentId)} className="ml-auto w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] hover:bg-[var(--color-surface-2)] transition-colors"><X className="w-4 h-4" /></button>
                  </li>
                ))}
              </ul>
            )}
            {items.length === 0 && <div className="mt-2 text-body text-[var(--color-text-muted)]">No documents yet. Search above to add them.</div>}
          </div>

          <Field label="Notes (optional)">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Anything the recipient should know…" className="resize-y" />
          </Field>
        </div>

        <div className="px-5 py-4 border-t border-[var(--color-border)] flex items-center justify-between gap-2">
          <span className="text-body text-[var(--color-text-muted)]">{issuable ? "Ready to issue" : "Add a document and a recipient to issue"}</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => save(false)} disabled={!!saving} loading={saving === "draft"}>
              Save draft
            </Button>
            <Button onClick={() => save(true)} disabled={!!saving || !issuable} loading={saving === "issue"}>
              {saving !== "issue" && <Send className="w-4 h-4" />} Issue
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// A label above its field (the label names it; no icon needed).
function Field({ label, children }: { label: string; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">{label}</span>
      {children}
    </label>
  );
}
