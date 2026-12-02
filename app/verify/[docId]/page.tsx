"use client";

// /verify/[docId]?v=[versionId] — the page behind the QR code stamped on
// every uncontrolled copy. A contractor scans a paper print in the field
// and gets ONE unmissable answer: is this paper still current?
//
// Design rules: mobile-first (it's a phone screen at arm's length in a
// plant), zero login, one giant verdict, details second. Green means work,
// red means stop and get the current revision.

import { friendlyError } from "@/lib/friendlyError";
import React, { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { VerdictCard, VerdictChecked, VerdictError, VerdictFact, VerdictHead, VerdictLoading, VerdictPage, type VerdictTone } from "@/components/public/Verdict";

interface VerifyResult {
  docNumber: string | null;
  title: string | null;
  printedRev: string | null;
  printedAt: string | null;
  currentRev: string | null;
  currentIssuedAt: string | null;
  effectiveDate: string | null;
  notYetEffective: boolean;
  docStatus: string | null;
  isCurrent: boolean;
  checkedAt: string;
}

export default function VerifyPage() {
  const params = useParams<{ docId: string }>();
  const search = useSearchParams();
  const versionId = search.get("v");

  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const check = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ doc: params.docId });
      if (versionId) qs.set("v", versionId);
      const res = await fetch(`/api/verify?${qs.toString()}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "Could not verify this code");
      }
      setResult((await res.json()) as VerifyResult);
    } catch (e) {
      setError(friendlyError(e));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [params.docId, versionId]);

  useEffect(() => { void check(); }, [check]);

  const fmt = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "-";

  const tone: VerdictTone = loading || error || !result ? "neutral" : result.notYetEffective ? "held" : result.isCurrent ? "current" : "stop";
  return (
    <VerdictPage tone={tone}>
      {loading ? (
        <VerdictLoading words="Checking revision…" />
      ) : error ? (
        <VerdictError title="Can't verify this code" error={error}
          hint="If this QR came from a printed drawing, contact Document Control before using the print." onRetry={() => void check()} />
      ) : result && (
        <>
          {/* THE VERDICT — readable at arm's length in a plant. */}
          <VerdictHead mark={result.notYetEffective ? "question" : result.isCurrent ? "check" : "x"}
            title={result.notYetEffective ? "Not in effect yet" : result.isCurrent ? "Current" : "Do not use"}>
            {result.notYetEffective
              ? `This is the latest revision, but it comes into force ${result.effectiveDate ? new Date(result.effectiveDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "later"}. Until then, keep working to the prior in-force revision.`
              : result.isCurrent
              ? "This print matches the current revision."
              : result.docStatus === "Superseded" || result.docStatus === "Archived"
                ? `This document has been ${result.docStatus?.toLowerCase()}.`
                : `This print is Rev ${result.printedRev ?? "?"}. The current revision is Rev ${result.currentRev ?? "?"}.`}
          </VerdictHead>

          {/* The facts card */}
          <VerdictCard>
            <VerdictFact label="Document" sub={result.title}>{result.docNumber ?? "-"}</VerdictFact>
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--color-border)]">
              <div>
                <div className="text-body font-medium text-[var(--color-text-muted)]">This print</div>
                <div className={`text-reading font-medium ${result.isCurrent ? "text-[var(--state-released-text)]" : "text-[var(--state-overdue-text)]"}`}>
                  Rev {result.printedRev ?? "?"}
                </div>
                <div className="text-caption text-[var(--color-text-muted)]">issued {fmt(result.printedAt)}</div>
              </div>
              <div>
                <div className="text-body font-medium text-[var(--color-text-muted)]">Current</div>
                <div className="text-reading font-medium text-[var(--color-text)]">Rev {result.currentRev ?? "?"}</div>
                <div className="text-caption text-[var(--color-text-muted)]">issued {fmt(result.currentIssuedAt)}</div>
              </div>
            </div>
            {!result.isCurrent && (
              <div className="pt-2 border-t border-[var(--color-border)] text-body text-[var(--color-text)] leading-relaxed">
                Get the current revision from Document Control before performing any work
                from this drawing. Mark this print &ldquo;SUPERSEDED&rdquo; or destroy it.
              </div>
            )}
          </VerdictCard>

          <VerdictChecked at={result.checkedAt} onCheck={() => void check()} />
        </>
      )}
    </VerdictPage>
  );
}
