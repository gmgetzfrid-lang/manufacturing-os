"use client";

// NodePeek — the panel that made the graph worth using.
//
// Before this, clicking a node told you its type and its degree, and the only
// way to see the thing was a hard navigation that threw the map away. So the
// graph was a picture of your data rather than a way through it: you could
// admire the shape and then you had to leave.
//
// This is the Obsidian behaviour, which is: you never leave. Clicking a node
// opens a peek — what it is, WHY it's connected (quoted from the document),
// and where you can go from here. You walk the web node by node, with a back
// stack, and the map stays under you the whole time. Only when you actually
// want the document do you open it, and even then you can come straight back.

import React from "react";
import Link from "next/link";
import {
  X, ArrowUpRight, ArrowLeft, Focus, Crosshair, Quote, Loader2,
  CornerDownLeft, Layers, FileText, Link2, Waypoints,
} from "lucide-react";
import { documentsGraphHref } from "@/lib/estate/lenses";
import type { GraphNode } from "@/lib/orgGraph";
import type { Standard } from "@/lib/siteShowcase";
import { mentionsForAsset, mentionsForDocument, type MentionEvidence } from "@/lib/mentions";

export interface NodePeekProps {
  node: GraphNode;
  orgId: string;
  /** Nodes one hop away, for walking the web without leaving. */
  connections: GraphNode[];
  /** Why each connection exists, by the other node's id. */
  reasons?: Map<string, string>;
  /** A document: what it covers, the types it governs, what it is
   *  compared with (lib/siteShowcase reachLines). */
  reachLines?: string[];
  /** Equipment: the site's standards that govern its type. */
  standards?: Standard[];
  /** True when the map is currently collapsed to a neighbourhood. */
  focused: boolean;
  /** How many steps back the peek can go. */
  historyDepth: number;
  /** A record's color: equipment in its type's color, the rest by kind. */
  colorFor: (n: GraphNode) => string;
  labelFor: (t: GraphNode["type"]) => string;
  onSelect: (n: GraphNode) => void;
  onBack: () => void;
  onGoIn: () => void;
  onGoOut: () => void;
  onOpen: () => void;
  onPath: () => void;
  /** Start drawing a manual connection from this node (documents and
   *  equipment only — other ties are derived from the registry). */
  onConnect?: () => void;
  onClose: () => void;
}

export default function NodePeek({
  node, orgId, connections, reasons, reachLines = [], standards = [], focused, historyDepth,
  colorFor, labelFor, onSelect, onBack, onGoIn, onGoOut, onOpen, onPath, onConnect, onClose,
}: NodePeekProps) {
  const [evidence, setEvidence] = React.useState<MentionEvidence[] | null>(null);
  const [loading, setLoading] = React.useState(false);

  // Evidence load is per-node and cancellable: walking the web quickly must
  // never let a slow earlier request overwrite a newer node's panel.
  React.useEffect(() => {
    const [kind, id] = splitId(node.id);
    if (kind !== "asset" && kind !== "doc") { setEvidence(null); return; }
    let live = true;
    setLoading(true);
    setEvidence(null);
    const load = kind === "asset"
      ? mentionsForAsset(orgId, id, 40)
      : mentionsForDocument(orgId, id, 40);
    load
      .then((rows) => { if (live) setEvidence(rows); })
      .catch(() => { if (live) setEvidence([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [node.id, orgId]);

  const isAsset = node.id.startsWith("asset:");

  return (
    <div data-peek className="absolute bottom-12 right-3 w-80 max-w-[calc(100%-1.5rem)] max-h-[70%] max-sm:max-h-[48%] flex flex-col rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/97 backdrop-blur shadow-2xl z-10">
      {/* Header */}
      <div className="flex items-start gap-2 p-3 pb-2 shrink-0">
        {historyDepth > 0 && (
          <button onClick={onBack} title="Back to the previous node" aria-label="Back to the previous node"
            className="ui-hit mt-0.5 p-1 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <span className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: colorFor(node) }} />
        <div className="flex-1 min-w-0">
          <div className="text-body font-medium text-[var(--color-text)] break-words">{node.label}</div>
          {node.sub && <div className="text-body text-[var(--color-text-muted)] break-words">{node.sub}</div>}
          <div className="text-body text-[var(--color-text-faint)] mt-0.5">
            {labelFor(node.type)} · {node.degree} connection{node.degree === 1 ? "" : "s"}
          </div>
        </div>
        <button onClick={onClose} aria-label="Close"
          className="ui-hit p-1 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)]"><X className="w-3.5 h-3.5" /></button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 space-y-2 min-h-0">
        {reachLines.length > 0 && (
          <div className="border-t border-[var(--color-border)] pt-2 space-y-0.5">
            {reachLines.map((l) => <p key={l} className="text-body text-[var(--color-text-muted)] leading-snug break-words">{l}</p>)}
          </div>
        )}
        {/* Site-wide standards are tied to the site, not drawn to every
            piece; the ones that govern this type are listed here. */}
        {standards.length > 0 && (
          <div className="border-t border-[var(--color-border)] pt-2">
            <div className="text-body font-medium text-[var(--color-text-muted)] mb-1">Standards that apply · {standards.length}</div>
            {standards.map((st) => (
              <a key={st.subject} href={st.href} className="flex items-start gap-1.5 px-1.5 py-1 min-h-8 pointer-coarse:min-h-11 rounded-lg text-body font-medium text-[var(--color-link)] hover:underline">
                <FileText className="w-3 h-3 mt-1 shrink-0" />
                <span className="min-w-0 break-words">{st.label}</span>
              </a>
            ))}
          </div>
        )}
        {/* WHY — the reason this thing sits where it sits. A link you can't
            interrogate is a link nobody trusts. */}
        {(loading || (evidence && evidence.length > 0)) && (
          <div className="border-t border-[var(--color-border)] pt-2">
            <div className="flex items-center gap-1 text-body font-medium text-[var(--color-text-muted)] mb-1">
              <Quote className="w-3 h-3" />
              {isAsset ? "Mentioned in" : "Mentions"}
              {evidence && <span className="text-[var(--color-text-faint)]">· {evidence.length}</span>}
            </div>
            {loading && (
              <div className="flex items-center gap-1.5 text-body text-[var(--color-text-faint)] py-1">
                <Loader2 className="w-3 h-3 animate-spin" /> Reading the evidence…
              </div>
            )}
            {evidence?.slice(0, 12).map((e, i) => (
              <div key={`${e.assetId}-${e.knowledgeDocumentId ?? e.documentId}-${e.page}-${i}`}
                className="mb-1.5 rounded-lg bg-[var(--color-surface-2)] px-2 py-1.5">
                <div className="flex items-center gap-1 text-body font-medium text-[var(--color-text)]">
                  <FileText className="w-3 h-3 shrink-0 text-[var(--color-text-faint)]" />
                  <span className="truncate">{isAsset ? e.documentName : e.assetTag}</span>
                  <span className="ml-auto shrink-0 text-[var(--color-text-faint)] font-medium">
                    p.{e.page}{e.count > 1 ? ` · ${e.count}×` : ""}
                  </span>
                </div>
                {/* The sentence. This is the entire point of the panel. */}
                <div className="text-body text-[var(--color-text-muted)] leading-snug mt-0.5 italic">
                  “{e.snippet}”
                </div>
                {e.confidence < 0.9 && (
                  <div className="text-body font-medium text-[var(--state-held)] mt-0.5">
                    {e.origin} match · unreviewed
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {evidence !== null && evidence.length === 0 && !loading && (isAsset || node.id.startsWith("doc:")) && (
          <div className="border-t border-[var(--color-border)] pt-2 text-body text-[var(--color-text-faint)] leading-snug">
            No text mentions indexed yet. Run the mention indexer to derive links
            from what your documents actually say.
          </div>
        )}

        {/* WHERE TO — walking the web is the whole interaction. */}
        {connections.length > 0 && (
          <div className="border-t border-[var(--color-border)] pt-2">
            <div className="text-body font-medium text-[var(--color-text-muted)] mb-1">
              Connected · {connections.length}
            </div>
            <div className="space-y-0.5">
              {connections.map((c) => (
                <button key={c.id} onClick={() => onSelect(c)}
                  className="w-full flex items-start gap-1.5 px-1.5 py-1 rounded-lg hover:bg-[var(--color-surface-2)] text-left group">
                  <span className="mt-1 w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: colorFor(c) }} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body font-medium text-[var(--color-text)] truncate">{c.label}</span>
                    {reasons?.get(c.id) && <span className="block text-body text-[var(--color-text-muted)] leading-snug">{reasons.get(c.id)}</span>}
                  </span>
                  <CornerDownLeft className="mt-0.5 w-3 h-3 shrink-0 text-[var(--color-text-faint)] opacity-0 group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Movement. In, out, across, through — without losing the map. */}
      <div className="p-3 pt-2 space-y-1.5 shrink-0 border-t border-[var(--color-border)]">
        <div className="flex items-center gap-1.5">
          <button onClick={onGoIn} title="Collapse the map to this node's neighbourhood"
            className="pointer-coarse:min-h-11 flex-1 inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-text)] border border-[var(--color-border)] hover:bg-[var(--color-surface-2)] rounded-lg px-2 py-1.5">
            <Focus className="w-3.5 h-3.5" /> Go in
          </button>
          <button onClick={onGoOut} disabled={!focused} title="Back to the whole map"
            className="pointer-coarse:min-h-11 flex-1 inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-text)] border border-[var(--color-border)] rounded-lg px-2 py-1.5 hover:bg-[var(--color-surface-2)] disabled:opacity-40">
            <Layers className="w-3.5 h-3.5" /> Go out
          </button>
          <button onClick={onPath} title="Trace how this connects to something else" aria-label="Trace a path"
            className="pointer-coarse:min-h-11 inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-text)] border border-[var(--color-border)] hover:bg-[var(--color-surface-2)] rounded-lg px-2 py-1.5">
            <Crosshair className="w-3.5 h-3.5" />
          </button>
          {onConnect && (
            <button onClick={onConnect} title="Draw a connection: click this node, then the other one" aria-label="Draw a connection"
              className="pointer-coarse:min-h-11 inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-text)] border border-[var(--color-border)] rounded-lg px-2 py-1.5 hover:bg-[var(--color-surface-2)]">
              <Link2 aria-hidden className="w-3.5 h-3.5" /> Link
            </button>
          )}
        </div>
        <button onClick={onOpen}
          className="pointer-coarse:min-h-11 w-full inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-accent-fg)] bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] rounded-lg px-2 py-1.5">
          Open {labelFor(node.type).replace(/s$/, "").toLowerCase()} <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
        {(node.type === "document" || node.type === "asset" || node.type === "unit" || node.type === "project") && (
          <Link href={documentsGraphHref(node.id, node.label)}
            className="pointer-coarse:min-h-11 mt-1.5 w-full inline-flex items-center justify-center gap-1 text-body font-medium text-[var(--color-text)] border border-[var(--color-border)] hover:bg-[var(--color-surface-2)] rounded-lg px-2 py-1.5">
            <Waypoints className="w-3.5 h-3.5" /> {node.type === "document" ? "Find it on the Documents map" : "Everything filed about it, on the Documents map"}
          </Link>
        )}
      </div>
    </div>
  );
}

/** "asset:abc" → ["asset", "abc"]. Ids are namespaced so one selection model
 *  can carry six entity kinds. */
function splitId(id: string): [string, string] {
  const at = id.indexOf(":");
  return at < 0 ? ["", id] : [id.slice(0, at), id.slice(at + 1)];
}
