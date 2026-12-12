"use client";

// components/knowledge/answer/AnswerExperience.tsx — the library answer,
// read like an engineering answer: the direct answer first in big condensed
// type, the reasons and conditions as short numbered lists, warnings as rows
// with a status edge, and the sources beside it (below it on a phone) as a
// ruled list: document, page, quote. Every action is a white secondary
// button (the composer's Send is the chat's one filled button); the next
// step on the latest answer gets a graphite edge. Also here: the clarify /
// need rounds, the floating proof card, the thumbs that teach retrieval,
// and the card that fills in while an answer streams.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { glide } from "@/lib/motion";
import { ATTACHMENT_ACCEPT, ATTACHMENT_KINDS, ATTACHMENT_STAYS } from "@/lib/attachmentKinds";
import { useToast } from "@/components/providers/ToastProvider";
import {
  ListChecks, Send, AlertTriangle, ExternalLink, History, Globe,
  ChevronRight, ChevronDown, Copy, Check, PenLine, Eye,
  ThumbsUp, ThumbsDown, FlaskConical, X, Waypoints, Loader2, Printer, RefreshCw, ShieldCheck, Plus, CircleHelp,
  BookOpen, FileText, GraduationCap,
} from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import StepPath from "@/components/ui/StepPath";
import AiMark from "@/components/chat/AiMark";
import { Textarea, FieldError } from "@/components/ui/Field";
import {
  referencedQuote, hasSource, parseAnswerBlocks, extractCitationNumbers, proofTerms, highlightQuote, splitVerdict, quoteWindow,
  structureAnswer, isMissingFact, extractAnswerMeta, type AnswerBlock, type Verdict,
} from "@/lib/knowledgeText";
import type { KnowledgeAnswer, KnowledgeCitation } from "@/lib/knowledge";
import GraphShapeWizard from "@/components/graph/GraphShapeWizard";
import { buildAnswerExport, printableDocument } from "@/lib/answerExport";
import { ANSWER_MODES, type AnswerMode } from "@/lib/answerModes";
import FormFillModal from "@/components/knowledge/answer/FormFillModal";
import { copyText } from "@/lib/clipboard";
import EquipmentTablePanel from "@/components/knowledge/EquipmentTablePanel";
import AnswerTestEditor from "@/components/knowledge/AnswerTestEditor";
import CandidateTablePanel from "@/components/knowledge/answer/CandidateTablePanel";
import { Modal, ModalHeader } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { sayError } from "@/components/projects/sayError";
import { HowItLearnsButton } from "@/components/knowledge/answer/HowItLearns";
import { Segmented } from "@/components/ui/Segmented";
import DropZone from "@/components/ui/DropZone";
import { useDraft } from "@/hooks/useDraft";

export type DocLink = NonNullable<KnowledgeAnswer["mentionedDocs"]>[number];

// ── The look, in one place ────────────────────────────────────────────────
/** The small name of a group (13 px, muted, sentence case). */
const LABEL = "text-body font-medium text-[var(--color-text-muted)]";
/** The direct answer: the one big line, in the condensed display face. */
const HERO = "font-display text-section sm:text-title leading-[1.2] font-semibold text-[var(--color-text)] max-w-[40ch]";
/** A longer direct answer (a sentence or two): still the display face, at a
 *  size that reads as a paragraph, not a poster. */
const HERO_LONG = "font-display text-section leading-normal font-medium text-[var(--color-text)] max-w-[60ch]";
/** Body text of the answer. */
// Reading width capped so an answer never runs as a wall across the screen.
const BODY = "text-reading leading-relaxed text-[var(--color-text)] max-w-[70ch]";
/** A secondary button: white, ruled, graphite text. */
const QUIET_CORE = "inline-flex items-center justify-center gap-1.5 border border-[var(--color-border-strong)] bg-[var(--color-surface)] font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] hover:border-[var(--color-text-faint)] disabled:opacity-40 transition-colors";
/** A quiet action (copy, open a page, ask again). */
const QUIET = `${QUIET_CORE} h-8 px-3 rounded-md text-body`;
const QUIET_LG = `${QUIET_CORE} h-9 px-3.5 rounded-md text-body`;
/** A dialog's one main action (the floating proof card). */
const ORANGE = "inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 px-4 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-fg)] text-body font-medium hover:bg-[var(--color-accent-hover)] disabled:opacity-40 transition-colors";
/** The step that moves the latest answer forward: still a secondary button
 *  (Send is the chat's one filled button), its edge and words in the
 *  brand's "you can act" color, never a black edge (Dec 10). */
const NEXT = `${QUIET_LG} !border-[color-mix(in_oklab,var(--color-main)_60%,var(--color-border-strong))] !text-[var(--color-accent-text)]`;
/** The answer's lead as the app's focal card: Home's "need you" card, the
 *  sheet with the workspace's soft wash in its corner and a light that
 *  follows the pointer. Never a dark slab on the white page (C9). */
const HERO_CARD = "hero-soft ui-spot rounded-panel border p-4 sm:p-5 shadow-[var(--shadow-card)]";
/** A source's number on a card: a small tab in the brand's tint (a cite
 *  that opens), the same in the answer and the proof. */
const NUM_TAB = "inline-grid place-items-center shrink-0 min-w-5 h-5 px-1 rounded-md bg-[var(--color-accent-soft)] text-caption font-semibold tabular-nums leading-none text-[var(--color-accent-text)]";
const act = (primary: boolean) => (primary ? NEXT : QUIET_LG);
/** A link: signal-colored text, underlined on hover. */
const LINK = "inline-flex items-center gap-1 text-body text-[var(--color-accent-text)] hover:underline";
/** A citation number: plain muted figures in a narrow column. */
const NUM = "ui-count shrink-0 font-display w-5 justify-end";
/** A small count badge beside a group name. */
const COUNT = "ui-count";

/** A short numbered list: the number in a narrow column, the text beside
 *  it. Reasons and conditions read top to bottom, no decoration. */
function PathList({ items }: { items: Array<{ key: React.Key; marker: React.ReactNode; body: React.ReactNode; style?: React.CSSProperties }> }) {
  return (
    <ol className="space-y-2">
      {items.map((it) => (
        <li key={it.key} style={it.style} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start">
          <span className="pt-[3px]">{it.marker}</span>
          {it.body}
        </li>
      ))}
    </ol>
  );
}

/** The number of an item on a PathList. */
function StepDot({ n }: { n: React.ReactNode }) {
  return (
    <span className="font-display tabular-nums text-reading leading-6 font-semibold text-[var(--color-text-muted)]">{n}.</span>
  );
}

/** A row whose state is on its left edge: a warning (held), a must-not-miss
 *  or a gap (overdue), a done thing (released). */
function EdgeRow({ tone, children, className = "", style }: {
  tone: "held" | "overdue" | "released"; children: React.ReactNode; className?: string; style?: React.CSSProperties;
}) {
  const bar = tone === "overdue" ? "bg-[var(--state-overdue)]" : tone === "released" ? "bg-[var(--state-released)]" : "bg-[var(--state-held)]";
  return (
    <div style={style} className={`relative pl-4 py-1 ${className}`}>
      <span aria-hidden className={`absolute left-0 inset-y-0 w-[3px] rounded-full ${bar}`} />
      {children}
    </div>
  );
}

const DocLinkContext = React.createContext<{ links: DocLink[]; open: ((d: DocLink) => void) | null }>({ links: [], open: null });

// ── Instant proof ───────────────────────────────────────────────────────────
//
// The verification moment, WHERE THE READER IS. Clicking a citation used to
// jump straight into the full page viewer — a context switch just to check
// one number. Now the first click opens a proof card floating at the
// citation: the exact quoted passage with the claim's own terms marked
// inside it (the at-a-glance evidence that the interpretation matches the
// source), and one tap from there opens the page with the passage
// highlighted for the deep check.
interface ProofState {
  citation: KnowledgeCitation;
  /** The claim text this citation backs — its terms get marked in the quote. */
  context: string;
  x: number;
  y: number;
  /** Anchor was low on screen — the card opens upward. */
  up: boolean;
}
const ProofContext = React.createContext<{
  show: ((c: KnowledgeCitation, context: string, anchor: DOMRect) => void) | null;
}>({ show: null });

const PROOF_W = 440;

/** The passage as proof: when the answer named the exact words that prove
 *  its claim, show THOSE words marked with a little context either side —
 *  not a 1,600-character wall. Older answers fall back to term marking. */
function ProofQuote({ c, context, className }: { c: KnowledgeCitation; context?: string; className: string }) {
  const win = c.highlight ? quoteWindow(c.quote ?? "", c.highlight) : null;
  const segs = useMemo(
    () => (win ? [] : highlightQuote(c.quote ?? "", context ? proofTerms(context) : [])),
    [win, c.quote, context],
  );
  if (!c.quote) {
    return (
      <p className="text-body text-[var(--color-text-muted)]">
        The passage text wasn&apos;t stored for this answer. Open the page to read it in the document.
      </p>
    );
  }
  return (
    <blockquote className={className}>
      {win ? (
        <>
          <span className="text-[var(--color-text-muted)]">{win.clippedStart ? "… " : ""}{win.before}</span>
          <mark className="rounded px-0.5 bg-[color-mix(in_srgb,var(--state-held)_12%,transparent)] text-[var(--color-text)] font-medium">{win.hit}</mark>
          <span className="text-[var(--color-text-muted)]">{win.after}{win.clippedEnd ? " …" : ""}</span>
        </>
      ) : segs.map((sg, i) => sg.hit
        ? <mark key={i} className="rounded px-0.5 bg-[var(--color-border)] dark:bg-[var(--color-surface-2)] text-inherit font-medium">{sg.text}</mark>
        : <React.Fragment key={i}>{sg.text}</React.Fragment>)}
    </blockquote>
  );
}

// Status colors keep one meaning each: green done/fine, amber a condition
// or a wait, red a problem. "Not settled" is plain graphite.
const DOT_GOOD = "bg-[var(--state-released)]";
const DOT_WARN = "bg-[var(--state-held)]";
const DOT_BAD = "bg-[var(--state-overdue)]";
const DOT_PLAIN = "bg-[var(--color-text-faint)]";
const VERDICT_STYLE: Record<Verdict, { label: string; dot: string }> = {
  yes: { label: "Yes", dot: DOT_GOOD },
  conditional: { label: "Yes, with conditions", dot: DOT_WARN },
  no: { label: "No", dot: DOT_BAD },
  unsettled: { label: "Not settled", dot: DOT_PLAIN },
  complies: { label: "Complies", dot: DOT_GOOD },
  fails: { label: "Does not comply", dot: DOT_BAD },
  undetermined: { label: "Can't determine", dot: DOT_PLAIN },
};

/** The `ui-pill` tone for a status color: a tint behind the word in that color. */
const pillOfDot = (dot: string): string => `ui-pill ${dot === DOT_GOOD ? "is-good" : dot === DOT_WARN ? "is-warn" : dot === DOT_BAD ? "is-bad" : "is-muted"}`;

/** A status as a soft pill: green done, amber a condition, red a problem,
 *  grey anything else. */
function StatusTag({ dot, children, title }: { dot: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={pillOfDot(dot)}>{children}</span>;
}

/** The verdict as a soft pill with its mark: the yes/no lands before a word
 *  is read. */
function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const v = VERDICT_STYLE[verdict];
  const Mark = v.dot === DOT_GOOD ? Check : v.dot === DOT_BAD ? X : v.dot === DOT_WARN ? AlertTriangle : CircleHelp;
  return (
    <span className={`${pillOfDot(v.dot)} !h-8 !px-3 !text-reading !gap-1.5`}>
      <Mark className="w-4 h-4" aria-hidden /> {v.label}
    </span>
  );
}

/** The answer line once its verdict word is split off starts mid-sentence
 *  ("test the line at…"): give it its capital back. */
const capFirst = (t: string) => t.replace(/^([^A-Za-z0-9]*)([a-z])/, (_, pre: string, ch: string) => pre + ch.toUpperCase());

/** How long the answer reads, without its citation and bold marks. */
const plainLength = (t: string) => t.replace(/\[\d{1,3}\]|\*\*|`/g, "").trim().length;

/** The direct answer: its verdict, then the answer line. A short answer
 *  is set big; a longer one at paragraph size, so it never shouts. */
function DirectAnswer({ verdict, length, children }: { verdict: Verdict | null; length: number; children: React.ReactNode }) {
  return (
    <div>
      {verdict && <div className="mb-2.5"><VerdictBadge verdict={verdict} /></div>}
      <div className={length < 90 ? HERO : HERO_LONG}>{children}</div>
    </div>
  );
}

function ProofCard({ proof, onClose, onOpenPage }: {
  proof: ProofState;
  onClose: () => void;
  onOpenPage: (c: KnowledgeCitation) => void;
}) {
  const { citation: c, context } = proof;
  // A past job (Ask's findings from close-out reviews): a project, not a page.
  const pastJob = !!c.url && c.url.startsWith("/");
  const hits = useMemo(
    () => c.highlight ? 0 : highlightQuote(c.quote ?? "", proofTerms(context)).filter((s) => s.hit).length,
    [c.highlight, c.quote, context],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    // Scrolling moves the anchor out from under a fixed card — close rather
    // than drift.
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);
  return (
    <>
      {/* Opened over the answer: what's behind dims a little. */}
      <div className="fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--color-ink)_22%,transparent)]" onClick={onClose} />
      <div
        role="dialog" aria-label="Source proof"
        className="fixed z-50 ui-float-in rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float overflow-hidden"
        style={{ left: proof.x, width: Math.min(PROOF_W, typeof window !== "undefined" ? window.innerWidth - 24 : PROOF_W), ...(proof.up ? { bottom: proof.y } : { top: proof.y }) }}
      >
        <div className="px-4 pt-3 pb-4">
          <div className="flex items-center gap-2">
            <span className={`${LABEL} min-w-0 flex-1 truncate`}>
              {pastJob ? "Past job" : <>Page {c.page}{c.section ? ` · ${c.section.slice(0, 30)}` : ""}</>}
            </span>
            <button onClick={onClose} aria-label="Close"
              className="ui-hit shrink-0 w-8 h-8 grid place-items-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-1 font-display text-section font-semibold leading-snug text-[var(--color-text)]">{(c.documentName ?? "Document").replace(/\.pdf$/i, "")}</div>
          {c.claim && (
            <div className="mt-0.5 text-body text-[var(--color-text-muted)]">{c.claim}</div>
          )}
          <ProofQuote c={c} context={context}
            className="mt-2.5 border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 py-0.5 text-body leading-relaxed text-[var(--color-text)] whitespace-pre-wrap max-h-52 overflow-y-auto" />
          <div className="mt-3 flex items-center gap-3 flex-wrap">
            {pastJob ? (
              <a href={c.url} className={ORANGE}>
                <Eye className="w-4 h-4" /> Open the project
              </a>
            ) : (
              <button onClick={() => onOpenPage(c)} className={ORANGE}>
                <Eye className="w-4 h-4" /> Open the page, highlighted
              </button>
            )}
            {c.highlight ? (
              <StatusTag dot={DOT_GOOD}>Exact wording from the page</StatusTag>
            ) : hits > 0 && (
              <StatusTag dot={DOT_GOOD}>{hits} claim term{hits === 1 ? "" : "s"} found in this passage</StatusTag>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** Inline renderer for answer text: **bold** spans, [n] markers as clickable
 *  citation badges, `values` as chips, and named documents as show-me
 *  buttons that open the document itself. */
export function InlineAnswer({ text, citations, onCite }: {
  text: string;
  citations: KnowledgeCitation[];
  onCite: (c: KnowledgeCitation) => void;
}) {
  const { links, open } = React.useContext(DocLinkContext);
  const { show: showProof } = React.useContext(ProofContext);
  // Longest mention first so "EP 5-5-1" never half-matches as "EP 5-5".
  const mentionAlt = links
    .map((d) => d.mention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .sort((a, b) => b.length - a.length)
    .join("|");
  // Bold may contain a lone "*" — standards mark Owner's-Engineer clauses
  // "(*)", and "**(*) Use in water service…**" used to print raw asterisks.
  // "(not from your library)" marks a statement no passage backs — it gets
  // its own tag so it can't pass for a cited fact.
  // A citation number never wraps onto a line of its own: the space before
  // it becomes a no-break space.
  const glued = text.replace(/[ \t]+(?=\[\d{1,3}\])/g, "\u00A0");
  const parts = glued.split(new RegExp(`(\\[\\d{1,3}\\]|\\(not from your library[^)]*\\)|\\*\\*(?:[^*]|\\*(?!\\*))+?\\*\\*|\`[^\`]+\`${mentionAlt ? `|${mentionAlt}` : ""})`, "gi"));
  // Adjacent markers ("[36][37][39]") read as one long number ("363739")
  // unless something separates them.
  const CITE_RE = /^\[(\d{1,3})\]$/;
  const followsCite = (i: number): boolean => {
    for (let j = i - 1; j >= 0; j--) if (parts[j] !== "") return CITE_RE.test(parts[j]);
    return false;
  };
  const linkFor = (s: string) => links.find((d) => d.mention === s);
  const docChip = (d: DocLink, label: string, key: number) => (
    <button key={key} type="button" onClick={() => open?.(d)} title={`Open ${d.name}, page ${d.page}`}
      className="ui-id inline align-baseline underline decoration-[color-mix(in_srgb,var(--color-heading)_40%,transparent)] underline-offset-[3px] cursor-pointer">
      {label}
    </button>
  );
  // A citation travels with the word before it and the punctuation after
  // it ("…on the flange¹, with"): the browser may break a line on either
  // side of a button, even after a no-break space, and a line then
  // started with "¹," (seen on screen, Dec 10).
  const plainPart = (s: string) => !!s && !CITE_RE.test(s) && !s.startsWith("**") && !s.startsWith("`")
    && !/^\(not from your library/i.test(s) && !linkFor(s);
  const heads: Record<number, string> = {};
  const tails: Record<number, string> = {};
  const texts = parts.slice();
  for (let i = 0; i < parts.length; i++) {
    if (!CITE_RE.test(parts[i])) continue;
    // The word before (with its no-break space), when it is plain words.
    if (i > 0 && plainPart(texts[i - 1])) {
      const word = texts[i - 1].match(/\S+ ?$/);
      if (word) { heads[i] = word[0]; texts[i - 1] = texts[i - 1].slice(0, -word[0].length); }
    }
    // The punctuation after.
    const next = texts[i + 1];
    if (next && plainPart(next)) {
      const punct = next.match(/^[,.;:!?)\]]+/);
      if (punct) { tails[i] = punct[0]; texts[i + 1] = next.slice(punct[0].length); }
    }
  }
  return (
    <>
      {texts.map((part, i) => {
        const cite = part.match(CITE_RE);
        if (part === "") return null;
        const sep = cite && followsCite(i);
        const node = (() => {
        if (cite) {
          const c = citations.find((x) => x.n === Number(cite[1]));
          if (c && !c.url) {
            return (
              <button key={i}
                onClick={(e) => {
                  // First tap: the proof card, right here — evidence without
                  // the context switch. The full viewer is one tap further.
                  if (showProof) showProof(c, text, e.currentTarget.getBoundingClientRect());
                  else onCite(c);
                }}
                title={`${c.documentName ?? "Document"} · page ${c.page} - see the exact passage`}
                // Minimal superscript anchor, not a filled badge: a solid
                // chip on every line cluttered the reading flow (design
                // review). p-1.5/-m-1 keeps a real tap target.
                className="ui-hit-y align-super font-display text-caption font-semibold text-[var(--color-accent-text)] underline decoration-dotted decoration-[var(--color-text-faint)] underline-offset-2 hover:decoration-solid hover:decoration-[var(--color-accent-text)] p-1.5 -m-1 cursor-pointer">
                {cite[1]}
              </button>
            );
          }
          if (c && c.url) {
            // A web source: jumps to its card in the proof column, where the
            // page's own quoted text and the link to it are.
            return (
              <button key={i} onClick={(e) => { if (showProof) showProof(c, text, e.currentTarget.getBoundingClientRect()); }}
                title={c.url.startsWith("/") ? `From a past job: ${c.title ?? ""}` : `From the web: ${c.title ?? c.url}`}
                className="ui-hit-y align-super font-display text-caption font-semibold text-[var(--color-accent-text)] underline decoration-dotted decoration-[var(--color-text-faint)] underline-offset-2 hover:decoration-solid hover:decoration-[var(--color-accent-text)] p-1.5 -m-1 cursor-pointer">
                {cite[1]}
              </button>
            );
          }
          return <span key={i} className="align-super font-display text-caption font-semibold text-[var(--color-text)]">{cite[1]}</span>;
        }
        if (/^\(not from your library/i.test(part)) {
          return (
            <span key={i} title="General engineering knowledge or a code that isn't in this library - verify before relying on it"
              className="inline-block align-baseline mx-0.5 px-1.5 rounded border border-[var(--color-border)] text-caption font-medium text-[var(--color-text-muted)] whitespace-nowrap">
              not from your library
            </span>
          );
        }
        if (part.startsWith("**") && part.endsWith("**")) {
          // Recurse so a doc mention INSIDE a bold span still gets its chip —
          // the prompt bolds every identifier, so most mentions live here.
          return <b key={i} className="font-medium"><InlineAnswer text={part.slice(2, -2)} citations={citations} onCite={onCite} /></b>;
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          const inner = part.slice(1, -1);
          const dl = open ? linkFor(inner) : undefined;
          if (dl) return docChip(dl, inner, i);
          // Value chip — exact values pop out, and TAP COPIES the value so a
          // field user grabs "250 ft-lb" without selecting a paragraph.
          return <CopyChip key={i} value={inner} />;
        }
        const dl = open ? linkFor(part) : undefined;
        if (dl) return docChip(dl, part, i);
        return <React.Fragment key={i}>{part}</React.Fragment>;
        })();
        const marked = sep
          ? <React.Fragment key={i}><span className="align-super text-caption text-[var(--color-text-muted)]">,</span>{node}</React.Fragment>
          : node;
        return heads[i] || tails[i]
          ? <span key={i} className="whitespace-nowrap">{heads[i]}{marked}{tails[i]}</span>
          : marked;
      })}
    </>
  );
}

/** The draw-your-eyes-here tier: imperatives, hold points, gaps. The
 *  warning sits on the line it is about, never in a box above. */
function ImportantCallout({ text, citations, onCite }: {
  text: string;
  citations: KnowledgeCitation[];
  onCite: (c: KnowledgeCitation) => void;
}) {
  return (
    <EdgeRow tone="held" className="flex items-start gap-2">
      <AlertTriangle className="w-4 h-4 text-[var(--state-held)] mt-1 shrink-0" />
      <span className="text-reading font-medium text-[var(--color-text)] leading-relaxed">
        <InlineAnswer text={text} citations={citations} onCite={onCite} />
      </span>
    </EdgeRow>
  );
}

/** A value chip you can TAKE with you: tap copies the exact value (torque,
 *  pressure, clause number) for field notes — no paragraph selection. */
function CopyChip({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(value).then((ok) => {
          if (!ok) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      title="Tap to copy"
      className={`mx-0.5 px-1.5 py-0.5 rounded border font-display tabular-nums font-semibold text-[0.98em] transition-colors cursor-pointer ${copied
        ? "bg-[var(--color-surface)] border-[var(--state-released)] text-[var(--state-released)]"
        : "bg-[var(--color-surface-2)] border-[var(--color-border)] text-[var(--color-text)] hover:border-[var(--color-border-strong)]"}`}
    >
      {copied ? "Copied" : value}
    </button>
  );
}

/** Section titles that read as deep-reference material — these default
 *  COLLAPSED (everything else stays open, tap any header to toggle). */
const DEEP_SECTION = /further|ancillary|reference|missing|not retrieved|beyond|background/i;

/** One FACT presented like one: numbered, its sources right under it as
 *  quiet buttons (document · page → the page itself, passage marked). */
function FactCard({ n, text, citations, onCite }: {
  n: number;
  text: string;
  citations: KnowledgeCitation[];
  onCite: (c: KnowledgeCitation) => void;
}) {
  // This fact's own sources, deduped by document+page.
  const seen = new Set<string>();
  const sources: KnowledgeCitation[] = [];
  for (const num of extractCitationNumbers(text)) {
    const c = citations.find((x) => x.n === num && !x.url);
    if (!c) continue;
    const key = `${c.documentName ?? ""}:${c.page ?? 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(c);
    if (sources.length >= 4) break;
  }
  return (
    <div className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start py-1">
      <span className="font-display tabular-nums text-reading leading-relaxed font-semibold text-[var(--color-text-muted)]">
        {n}.
      </span>
      <div className="flex-1 min-w-0">
        <div className={BODY}>
          <InlineAnswer text={text} citations={citations} onCite={onCite} />
        </div>
        {sources.length > 0 && (
          <div className="mt-1 flex items-center gap-x-4 gap-y-1 flex-wrap">
            {/* These open the DOCUMENT ITSELF, at the cited page, passage
                highlighted — the real paper is the proof. The superscript
                anchors remain the quick in-place passage peek. */}
            {sources.map((c) => (
              <button key={c.n}
                onClick={() => onCite(c)}
                title={`Open ${c.documentName ?? "the document"} at page ${c.page} - passage highlighted`}
                className="ui-id inline-flex items-center gap-1.5 text-body">
                <span className={NUM_TAB}>{c.n}</span>
                {(c.documentName ?? "Source").replace(/\.pdf$/i, "").slice(0, 32)}, p. {c.page}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Grouped, collapsible answer sections — the shared renderer for both the
 *  "More" area and the no-hero fallback. Each section is a numbered step on
 *  one line running down the left, so the answer reads as a route; facts
 *  are plain numbered rows; deep-reference sections start collapsed. */
function SectionedBlocks({ blocks, citations, onCite }: {
  blocks: AnswerBlock[];
  citations: KnowledgeCitation[];
  onCite: (c: KnowledgeCitation) => void;
}) {
  const sections = useMemo(() => {
    const out: Array<{ label: string | null; items: AnswerBlock[] }> = [];
    let cur: { label: string | null; items: AnswerBlock[] } = { label: null, items: [] };
    for (const b of blocks) {
      if (b.type === "label") {
        if (cur.label !== null || cur.items.length > 0) out.push(cur);
        cur = { label: b.text, items: [] };
      } else {
        cur.items.push(b);
      }
    }
    if (cur.label !== null || cur.items.length > 0) out.push(cur);
    // An empty labeled section gets NO step. Two ways one appears: a
    // super-heading like **Basis:** whose content all lives in the ###
    // sections right after it (those ARE the steps), and a section whose
    // only lines were `!` imperatives — hoisted above the stepper so they
    // are never hidden. Either way a numbered node with nothing under it
    // reads broken.
    return out.filter((sec) => sec.items.length > 0);
  }, [blocks]);
  const [closed, setClosed] = useState<Set<number>>(() => {
    const s = new Set<number>();
    sections.forEach((sec, i) => { if (sec.label && DEEP_SECTION.test(sec.label)) s.add(i); });
    return s;
  });
  const isCheck = (t: string) => /^\*{0,2}Check:?\*{0,2}/i.test(t);
  // Items rise in one after another (capped stagger) — the reveal itself
  // walks the reader down the step, both on load and on accordion open.
  const enter = (i: number): React.CSSProperties => ({
    animation: "rise 0.35s var(--ease-fluid) backwards",
    animationDelay: `${Math.min(i, 10) * 40}ms`,
  });
  const renderItems = (items: AnswerBlock[]) => {
    let n = 0;
    return items.map((b, i) => {
      if (b.type === "important") {
        return <div key={i} style={enter(i)}><ImportantCallout text={b.text} citations={citations} onCite={onCite} /></div>;
      }
      if (b.type === "bullet") {
        n += 1;
        return <div key={i} style={enter(i)}><FactCard n={n} text={b.text} citations={citations} onCite={onCite} /></div>;
      }
      if (isCheck(b.text)) {
        return (
          <EdgeRow key={i} tone="held" style={enter(i)} className="flex items-start gap-2 text-reading text-[var(--color-text)]">
            <AlertTriangle className="w-4 h-4 mt-1 shrink-0 text-[var(--state-held)]" />
            <span><InlineAnswer text={b.text.replace(/^\*{0,2}Check:?\*{0,2}\s*/i, "")} citations={citations} onCite={onCite} /></span>
          </EdgeRow>
        );
      }
      return (
        <p key={i} style={enter(i)} className={BODY}>
          <InlineAnswer text={b.text} citations={citations} onCite={onCite} />
        </p>
      );
    });
  };
  let step = 0;
  return (
    <div>
      {sections.map((sec, si) => {
        if (sec.label === null) {
          return <div key={si} className="space-y-1.5 pb-2">{renderItems(sec.items)}</div>;
        }
        step += 1;
        const facts = sec.items.filter((b) => b.type === "bullet").length;
        const open = !closed.has(si);
        return (
          <div
            key={si}
            style={{ animation: "rise 0.45s var(--ease-fluid) backwards", animationDelay: `${Math.min(step - 1, 8) * 70}ms` }}
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setClosed((prev) => {
                const next = new Set(prev);
                if (next.has(si)) next.delete(si); else next.add(si);
                return next;
              })}
              className="group/step w-full flex items-center gap-2 pt-3 pb-1.5 text-left border-t border-[var(--color-border)] first:border-t-0"
            >
              <ChevronDown className={`w-4 h-4 text-[var(--color-text-muted)] shrink-0 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
              <span className="font-display text-section font-semibold leading-snug text-[var(--color-heading)] group-hover/step:underline decoration-[var(--color-border-strong)]">{sec.label}</span>
              {facts > 0 && <span className="shrink-0 inline-flex items-center gap-1 text-body text-[var(--color-text-muted)]"><span className={COUNT}>{facts}</span> {facts === 1 ? "fact" : "facts"}</span>}
            </button>
            <div className={`pl-6 ${open ? "pb-3" : "pb-2"}`}>
              {open ? (
                <div className="space-y-1">{renderItems(sec.items)}</div>
              ) : (
                <div className="text-body text-[var(--color-text-muted)]">
                  {facts > 0 ? `${facts} ${facts === 1 ? "item" : "items"}, tap to open` : "Tap to open"}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Structured answer: the Answer line big, then the rest as steps on a
 *  line — never a wall of text. */
export function AnswerView({ answer, citations, onCite }: {
  answer: string;
  citations: KnowledgeCitation[];
  onCite: (c: KnowledgeCitation) => void;
}) {
  const blocks = parseAnswerBlocks(answer);
  const hero = blocks[0]?.type === "hero" ? blocks[0] : null;
  const rest = hero ? blocks.slice(1) : blocks;
  const heroV = hero ? splitVerdict(hero.text) : null;
  return (
    <div className="space-y-4">
      {hero && heroV && (
        <DirectAnswer verdict={heroV.verdict} length={plainLength(heroV.text)}>
          <InlineAnswer text={heroV.verdict ? capFirst(heroV.text) : heroV.text} citations={citations} onCite={onCite} />
        </DirectAnswer>
      )}
      <SectionedBlocks key={answer} blocks={rest} citations={citations} onCite={onCite} />
    </div>
  );
}

/** While the AI works, show WHAT it's doing — staged progress on one path
 *  beats a bare spinner. Stages advance on a timer that tracks the real
 *  pipeline order; the last stage holds until the answer lands. */
const ASK_STAGES = [
  "Writing search queries",
  "Searching the library",
  "Refining with different terms",
  "Reading the passages",
  "Composing the cited answer",
];

export function AskProgress() {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setStage((s) => Math.min(s + 1, ASK_STAGES.length - 1)), 2600);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mt-4 space-y-2.5 animate-rise" role="status" aria-live="polite">
      <StepPath steps={ASK_STAGES} current={stage} />
      <p className="max-sm:hidden flex items-center gap-2 text-body font-medium text-[var(--color-text)]">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--color-text-muted)]" /> {ASK_STAGES[stage]}…
      </p>
    </div>
  );
}

/** A choice: a white secondary button; the picked one has a graphite edge
 *  and a light fill, never a solid block of color. */
const CHOICE = (on: boolean) => `h-8 px-3 rounded-md border text-body font-semibold transition-colors ${on
  ? "border-[var(--color-main)] bg-[var(--color-main)] text-white"
  : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"}`;

// Clarify round (opt-in library feature): the AI found the answer across
// several distinct aspects and asks WHICH before answering — select all that
// apply, or take everything. One round max: the re-ask always carries focus.
export function ClarifyCard({ prompt, options, onAnswer }: {
  prompt: string;
  options: string[];
  onAnswer: (focus: string[]) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (o: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(o)) next.delete(o); else next.add(o);
      return next;
    });
  };
  return (
    <EdgeRow tone="held" className="mt-2 space-y-3 animate-rise">
     <section className="space-y-3" aria-label="One thing before I answer">
      <div className="text-body font-medium text-[var(--color-text-muted)]">One thing before I answer</div>
      <p className="font-display text-section font-semibold leading-snug text-[var(--color-text)]">{prompt}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button key={o} type="button" onClick={() => toggle(o)} aria-pressed={selected.has(o)} className={CHOICE(selected.has(o))}>
            {o}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => onAnswer([...selected])} disabled={selected.size === 0} className={NEXT}>
          <Send className="w-4 h-4" /> Answer selected ({selected.size})
        </button>
        <button type="button" onClick={() => onAnswer(options)} className={QUIET_LG}>
          Answer all of it
        </button>
      </div>
     </section>
    </EdgeRow>
  );
}

// Need round: a calculation answer stopped because it needs user-specific
// values (test temperature, design pressure…). Ask, collect, re-ask — the
// documents can't know these, only the person can.
export function NeedCard({ prompt, onProvide }: {
  prompt: string;
  onProvide: (values: string) => void;
}) {
  const [value, setValue] = useState("");
  // The typed values wait on this device until they're sent.
  const valueDraft = useDraft<string>(`need:${prompt.slice(0, 120)}`, value, setValue, (v) => !v.trim());
  const provide = (v: string) => { valueDraft.clear(); onProvide(v); };
  return (
    <EdgeRow tone="held" className="mt-2 animate-rise">
     <section className="space-y-3" aria-label="A value is needed">
      <div className="text-body font-medium text-[var(--color-text-muted)]">I need a value from you to run this calculation</div>
      <p className="text-reading font-medium leading-relaxed text-[var(--color-text)] whitespace-pre-wrap">{prompt}</p>
      <div className="flex items-end gap-2">
        <Textarea value={value} onChange={(e) => setValue(e.target.value)} rows={1}
          aria-label="The values"
          placeholder='e.g. "test temperature = 150°F, design pressure = 285 psig"'
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && value.trim()) provide(value.trim());
          }}
          className="flex-1 text-reading" />
        <button type="button" onClick={() => provide(value.trim())} disabled={!value.trim()} className={NEXT}>
          <Send className="w-4 h-4" /> Calculate
        </button>
      </div>
     </section>
    </EdgeRow>
  );
}

export function CopyButton({ text, label, link }: { text: string; label: string; /** Drawn as a link (in a source row). */ link?: boolean }) {
  const [copied, setCopied] = useState<boolean | "failed">(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          setCopied(ok ? true : "failed");
          setTimeout(() => setCopied(false), 1600);
        });
      }}
      title={label}
      className={link ? LINK : QUIET}>
      {copied === true ? <Check className="w-3.5 h-3.5 text-[var(--state-released)]" /> : <Copy className="w-3.5 h-3.5" />} {copied === true ? "Copied" : copied === "failed" ? "Copy blocked" : label}
    </button>
  );
}

/** One source = one quiet ROW. The answer above already synthesized this
 *  material — showing quote previews by default read as the same info twice.
 *  Collapsed: identifiers only. Expanded (one tap): the verbatim quote +
 *  the highlighted page. Evidence stays one gesture away without competing
 *  with the answer. */
export function SourceCard({ citation, onOpen, delay }: {
  citation: KnowledgeCitation;
  onOpen: (c: KnowledgeCitation) => void;
  delay: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const c = citation;
  return (
    <div className="border-b border-[var(--color-border)] animate-rise" style={{ animationDelay: `${delay}ms` }}>
      <button onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}
        className="w-full py-2.5 flex items-center gap-2.5 text-left">
        <span className={NUM}>{c.n}</span>
        <span className="text-reading font-medium text-[var(--color-accent-text)] truncate min-w-0">
          {(c.documentName ?? "Document").replace(/\.pdf$/i, "")}
        </span>
        {c.tier && (
          <StatusTag dot={c.tier === "governing" ? DOT_GOOD : DOT_PLAIN}
            title={c.tier === "governing" ? "From the governing library - supersedes reference minimums" : "From a linked reference library"}>
            {c.tier === "governing" ? "Governing" : "Reference"}
          </StatusTag>
        )}
        <span className="shrink-0 font-display tabular-nums text-body text-[var(--color-text-muted)]">p. {c.page}</span>
        <ChevronDown aria-hidden className={`ui-chevron ml-auto shrink-0 w-4 h-4 text-[var(--color-text-muted)] ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <div className="pb-3 pl-9 space-y-2 animate-rise">
          {c.section && <div className="text-body text-[var(--color-text-muted)]">{c.section}</div>}
          <ProofQuote c={c}
            className="border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 py-0.5 text-body leading-relaxed text-[var(--color-text)] whitespace-pre-wrap max-h-64 overflow-y-auto" />
          <div className="flex items-center gap-4 flex-wrap">
            <button onClick={() => onOpen(c)} className={LINK}>
              <ExternalLink className="w-3.5 h-3.5" /> View highlighted page
            </button>
            {c.quote && <CopyButton text={referencedQuote(c)} label="Copy quote" link />}
            {c.tier && c.libraryName && (
              <span className="ml-auto text-body text-[var(--color-text-muted)]">{c.libraryName}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A page of the document, small: a sheet with a folded corner and a few
 *  lines, the source's number on its corner and the page under it. (The
 *  library keeps no page pictures, so this stands for the page.) */
function PageTile({ n, page }: { n: number; page: number | null | undefined }) {
  return (
    <span aria-hidden className="relative shrink-0 w-11 h-14 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] shadow-[var(--shadow-control)] overflow-hidden">
      <span className="absolute top-0 right-0 w-3 h-3 bg-[linear-gradient(225deg,var(--color-canvas)_50%,var(--color-border-strong)_50%)]" />
      <span className="absolute left-2 right-3 top-2.5 grid gap-[3px]">
        {["w-full", "w-4/5", "w-full", "w-3/5"].map((w, i) => <span key={i} className={`block h-[2px] rounded-full bg-[var(--color-border-strong)] ${w}`} />)}
      </span>
      <span className="absolute inset-x-0 bottom-0 h-5 grid place-items-center bg-[var(--color-surface-2)] border-t border-[var(--color-border)] text-caption font-semibold tabular-nums leading-none text-[var(--color-text)]">
        {typeof page === "number" ? `p. ${page}` : "PDF"}
      </span>
      {/* The number on the corner in the brand's tint, never a black tab
          on the white page (Dec 10). */}
      <span className="absolute -top-px -left-px grid place-items-center min-w-5 h-5 px-1 rounded-br-md rounded-tl-md bg-[var(--color-accent-soft)] border-r border-b border-[color-mix(in_oklab,var(--color-main)_25%,var(--color-border))] text-caption font-semibold tabular-nums leading-none text-[var(--color-accent-text)]">{n}</span>
    </span>
  );
}

/** One piece of proof, as a card: the page (its number on the corner, the
 *  page under it), the document and its revision, the section, what it
 *  proves. The card opens the page in the viewer; "Show the words" opens
 *  the exact words marked, here. A cite tap in the answer opens the card
 *  and lights it up. */
function ProofItem({ c, onOpen, onWhole, open, onToggle, flash, domId, rev }: {
  c: KnowledgeCitation;
  onOpen: (c: KnowledgeCitation) => void;
  /** Open the whole document (or file), every proof in it marked. */
  onWhole?: (c: KnowledgeCitation) => void;
  open: boolean;
  onToggle: () => void;
  flash: boolean;
  domId: string;
  /** The revision the answer read, when it was recorded. */
  rev?: string | null;
}) {
  const doc = (c.documentName ?? "Document").replace(/\.pdf$/i, "");
  const where = [rev ? `Rev ${rev}` : null, typeof c.page === "number" ? `Page ${c.page}` : null, c.section || null].filter(Boolean) as string[];
  return (
    <li id={domId} className="scroll-mt-24">
      {/* A card you can open: the pointer's light on it and a small lift. */}
      <div className={`ui-spot ui-lift rounded-xl border bg-[var(--color-surface)] transition-[border-color,box-shadow,transform] duration-300 ${flash
        ? "border-[var(--color-main)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-main)_22%,transparent)]"
        : "border-[var(--color-border)] hover:border-[var(--color-border-strong)]"}`}>
        <div className="relative flex items-start gap-3 p-3">
          <PageTile n={c.n} page={c.page} />
          <div className="min-w-0 flex-1">
            {/* The whole card opens the page (the button's box covers it). */}
            <button type="button" onClick={() => onOpen(c)}
              title={`Open page ${c.page}${c.highlight ? " at these words" : ""}`}
              className="block text-left text-reading font-semibold leading-snug text-[var(--color-text)] hover:text-[var(--color-accent-text)] line-clamp-2 [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-main)]">
              {doc}
            </button>
            {where.length > 0 && (
              <p className="mt-0.5 text-body text-[var(--color-text-muted)] truncate">{where.join(" · ")}</p>
            )}
            {c.claim && <p className="mt-1 text-body leading-snug text-[var(--color-text)]">{c.claim}</p>}
            <div className="relative z-[1] mt-1 -ml-1 flex items-center gap-x-2 flex-wrap">
              <button type="button" onClick={onToggle} aria-expanded={open}
                className="px-1 inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                {open ? "Hide the words" : "Show the words"}
                <ChevronDown aria-hidden className={`ui-chevron w-3.5 h-3.5 ${open ? "rotate-180" : ""}`} />
              </button>
              {onWhole && (
                <button type="button" onClick={() => onWhole(c)}
                  title={c.attachment ? "Your whole file, searchable, every proof in it marked" : "Every page of it, searchable, every proof in it marked"}
                  className="px-1 inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                  <BookOpen aria-hidden className="w-3.5 h-3.5" /> {c.attachment ? "Whole file" : "Whole document"}
                </button>
              )}
            </div>
          </div>
        </div>
        {open && (
          <div className="px-3 pb-3 space-y-2 animate-rise">
            <ProofQuote c={c}
              className="border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 py-0.5 text-body leading-relaxed text-[var(--color-text)] whitespace-pre-wrap max-h-56 overflow-y-auto" />
            <div className="flex items-center gap-x-4 gap-y-1 flex-wrap">
              <button onClick={() => onOpen(c)} className={LINK}>
                <Eye className="w-3.5 h-3.5" /> Open page {c.page}{c.highlight ? " at these words" : ""}
              </button>
              {(c.highlight || c.quote) && <CopyButton text={referencedQuote(c)} label="Copy quote" link />}
              {!c.highlight && c.quote && (
                <span className="text-body text-[var(--color-text-muted)]">Whole passage, no exact words given</span>
              )}
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** The evidence trail, ranked by what each passage does for the answer:
 *  what decides it, what rules a restriction out or limits it, and the rest
 *  collapsed. Answers saved before evidence roles existed show one plain
 *  "Sources" group in the order the answer used them. */
function ProofTrail({ citations: all, onOpen, onWhole, openSet, onToggle, onShowRelated, showRelated, flashN, idPrefix, revs }: {
  citations: KnowledgeCitation[];
  onWhole?: (c: KnowledgeCitation) => void;
  /** The revision of each cited document the answer read (by its id). */
  revs?: Record<string, string> | null;
  onOpen: (c: KnowledgeCitation) => void;
  openSet: Set<number>;
  onToggle: (n: number) => void;
  showRelated: boolean;
  onShowRelated: (v: boolean) => void;
  flashN: number | null;
  idPrefix: string;
}) {
  // What the asker attached is its own group: their file, read whole.
  const files = all.filter((c) => c.attachment);
  const citations = all.filter((c) => !c.attachment);
  const hasRoles = citations.some((c) => c.role);
  const decides = hasRoles ? citations.filter((c) => c.role === "decides") : [];
  const limits = hasRoles ? citations.filter((c) => c.role === "limits") : [];
  const related = hasRoles ? citations.filter((c) => c.role !== "decides" && c.role !== "limits") : [];
  const item = (c: KnowledgeCitation) => (
    <ProofItem key={c.n} c={c} onOpen={onOpen} onWhole={onWhole} open={openSet.has(c.n)} onToggle={() => onToggle(c.n)}
      flash={flashN === c.n} domId={`${idPrefix}-${c.n}`} rev={c.documentId ? revs?.[c.documentId] || null : null} />
  );
  const rows = (list: KnowledgeCitation[]) => (
    // A short list of sources: cards with space between them (B3). One
    // column the list's width, so a long line truncates, never widens it.
    // They arrive one after another when the answer lands.
    <ol className="ui-stagger grid grid-cols-1 gap-2">{list.map(item)}</ol>
  );
  const groupHead = (label: string, dot: string, count: number) => (
    <div className="flex items-center gap-2 pb-1.5">
      <span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden />
      <span className={LABEL}>{label}</span>
      <span className={COUNT}>{count}</span>
    </div>
  );
  if (all.length === 0) {
    return <p className="text-body text-[var(--color-text-muted)]">No library passages were cited for this answer.</p>;
  }
  return (
    <div className="space-y-5">
      {/* The groups that carry the answer wear the brand's color (C8),
          never a black dot. */}
      {files.length > 0 && (
        <div>{groupHead("From your files", "bg-[var(--color-main)]", files.length)}{rows(files)}</div>
      )}
      {!hasRoles && citations.length > 0 && (
        <div>{groupHead("Sources", DOT_PLAIN, citations.length)}{rows(citations)}</div>
      )}
      {decides.length > 0 && (
        <div>{groupHead("Decides the answer", "bg-[var(--color-main)]", decides.length)}{rows(decides)}</div>
      )}
      {limits.length > 0 && (
        <div>{groupHead("Conditions and limits", DOT_WARN, limits.length)}{rows(limits)}</div>
      )}
      {related.length > 0 && (
        <div>
          <button onClick={() => onShowRelated(!showRelated)} aria-expanded={showRelated}
            className="w-full flex items-center gap-2 pb-2 text-left group">
            <span className="w-2 h-2 rounded-full border border-[var(--color-text-faint)]" aria-hidden />
            <span className={`${LABEL} min-w-0 truncate group-hover:text-[var(--color-text)]`}
              title={decides.length + limits.length > 0 ? "Related passages, not needed for the answer" : undefined}>
              {decides.length + limits.length > 0 ? "Related" : "Sources"}
            </span>
            <span className={COUNT}>{related.length}</span>
            <span className="ml-auto shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-body text-[var(--color-accent-text)] group-hover:underline">
              {showRelated ? "Hide" : `Show ${related.length}`}
              <ChevronDown aria-hidden className={`ui-chevron w-3.5 h-3.5 ${showRelated ? "rotate-180" : ""}`} />
            </span>
          </button>
          {showRelated && rows(related)}
        </div>
      )}
    </div>
  );
}

/** "Answering for" — the AI's reading of the question, as chips. A dashed
 *  chip is an input the answer depends on that nobody gave. On the latest
 *  turn any chip can be corrected: the correction re-asks with it as a
 *  given, so the user fixes the reading instead of re-typing the question. */
function AnsweringFor({ chips, onCorrect }: { chips: string[]; onCorrect?: (value: string) => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const start = (i: number) => {
    if (!onCorrect) return;
    setEditing(i);
    setValue(isMissingFact(chips[i]) ? chips[i].replace(/:\s*[^:]*$/, ": ") : chips[i]);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-body font-medium text-[var(--color-text-muted)] mr-1">Answering for</span>
      {chips.map((chip, i) => editing === i ? (
        <form key={i} className="inline-flex items-center gap-1"
          onSubmit={(e) => { e.preventDefault(); if (value.trim()) { onCorrect?.(value.trim()); setEditing(null); } }}>
          <input id={`af-${i}`} autoFocus value={value} onChange={(e) => setValue(e.target.value)}
            aria-label="Correct this and ask again"
            onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}
            className="h-8 text-body px-2.5 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] w-52 focus:outline-none focus:border-[var(--color-main)] focus:ring-2 focus:ring-[var(--color-accent-ring)]/40" />
          <button type="submit" className={QUIET}>Ask again</button>
        </form>
      ) : (
        <button key={i} type="button" onClick={() => start(i)} disabled={!onCorrect}
          title={onCorrect ? (isMissingFact(chip) ? "Add this and ask again" : "Correct this and ask again") : undefined}
          className={`ui-tag !h-8 !px-2.5 !text-body ${isMissingFact(chip)
            ? "!border-dashed !border-[var(--state-held)] !bg-[color-mix(in_srgb,var(--state-held)_10%,var(--color-surface))] !text-[var(--color-text)]"
            : ""} ${onCorrect ? "" : "pointer-events-none"}`}>
          {isMissingFact(chip) && <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-held)]" />}
          {chip}
          {onCorrect && (isMissingFact(chip) ? <Plus className="w-3.5 h-3.5 opacity-80" /> : <PenLine className="w-3.5 h-3.5 opacity-70" />)}
        </button>
      ))}
    </div>
  );
}

/** The one question that would finish the answer — asked AFTER the answer,
 *  never instead of it. Tap an option or type a value; it re-asks with it. */
function OneQuestion({ followup, onAnswer, primary }: {
  followup: { question: string; options: string[] };
  onAnswer?: (value: string) => void;
  primary: boolean;
}) {
  const [value, setValue] = useState("");
  return (
    <EdgeRow tone="held">
     <section className="space-y-2.5">
      <div className="text-body font-medium text-[var(--color-text-muted)]">One thing would finish this</div>
      <p className="font-display text-section font-semibold leading-snug text-[var(--color-text)]">{followup.question}</p>
      {onAnswer && (
        <form className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => { e.preventDefault(); if (value.trim()) onAnswer(`${followup.question} → ${value.trim()}`); }}>
          {followup.options.map((o) => (
            <button key={o} type="button" onClick={() => onAnswer(`${followup.question} → ${o}`)} className={QUIET_LG}>
              {o}
            </button>
          ))}
          <input id="one-question" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Or type the answer"
            aria-label="Type the answer"
            className="h-9 text-body px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] w-48 placeholder:text-[var(--color-text-faint)] focus:outline-none focus:border-[var(--color-main)] focus:ring-2 focus:ring-[var(--color-accent-ring)]/40" />
          <button type="submit" disabled={!value.trim()} className={act(primary)}>
            Finish the answer
          </button>
        </form>
      )}
     </section>
    </EdgeRow>
  );
}

/** The name of a part of the answer. */
function PartHead({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-2 font-display text-section font-semibold text-[var(--color-heading)]">{children}</h4>;
}

/** Copy (a menu: formatted for email or Word, plain text, Markdown for
 *  Teams or Slack, the answer alone, or the references alone) and Print
 *  (the same content on a clean page). The main button copies formatted. */
type CopyKind = "formatted" | "text" | "markdown" | "answer" | "references";
const COPY_OPTIONS: Array<{ kind: CopyKind; label: string; hint: string }> = [
  { kind: "formatted", label: "Formatted", hint: "Email, Word - looks like the card, proof included" },
  { kind: "text", label: "Plain text", hint: "The whole answer and its proof, no formatting" },
  { kind: "markdown", label: "Markdown", hint: "Teams, Slack, notes, tickets" },
  { kind: "answer", label: "Answer only", hint: "The answer line - no proof" },
  { kind: "references", label: "References only", hint: "Each cited document, page and quote" },
];

function ExportButtons({ question, answer }: { question: string; answer: KnowledgeAnswer }) {
  const [state, setState] = useState<{ s: "idle" | "copied" | "failed"; label?: string }>({ s: "idle" });
  const [menu, setMenu] = useState(false);
  const flash = (s: "copied" | "failed", label?: string) => { setState({ s, label }); setTimeout(() => setState({ s: "idle" }), 1800); };
  const copy = async (kind: CopyKind) => {
    setMenu(false);
    const exp = buildAnswerExport(question, answer);
    const label = COPY_OPTIONS.find((o) => o.kind === kind)!.label;
    if (kind === "formatted") {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([exp.html], { type: "text/html" }),
          "text/plain": new Blob([exp.text], { type: "text/plain" }),
        })]);
        flash("copied", label);
      } catch {
        // A browser that won't take formatted copy still gets the text.
        flash((await copyText(exp.text)) ? "copied" : "failed", "Plain text");
      }
      return;
    }
    const body = kind === "text" ? exp.text : kind === "markdown" ? exp.markdown : kind === "answer" ? exp.answerOnly : exp.references;
    flash((await copyText(body)) ? "copied" : "failed", label);
  };
  const print = () => {
    const w = window.open("", "_blank");
    if (!w) { flash("failed"); return; }
    w.document.write(printableDocument(question, buildAnswerExport(question, answer)));
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  };
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <div className="relative inline-flex">
        <button type="button" onClick={() => void copy("formatted")} className={`pointer-coarse:h-11 ${QUIET_CORE} h-8 px-3 text-body rounded-l-md`}
          title="Copy the answer and its proof, formatted - pastes into email or Word looking like the card">
          {state.s === "copied" ? <Check className="w-3.5 h-3.5 text-[var(--state-released)]" /> : <Copy className="w-3.5 h-3.5" />}
          {state.s === "copied" ? `Copied: ${state.label}` : state.s === "failed" ? "Copy blocked" : "Copy"}
        </button>
        <button type="button" onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} title="Other ways to copy" aria-label="Other ways to copy"
          className={`pointer-coarse:h-11 pointer-coarse:w-11 ${QUIET_CORE} h-8 px-1.5 rounded-r-md border-l-0`}>
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
        {menu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} />
            <div role="menu" className="absolute right-0 top-full mt-1 z-50 w-64 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float ui-float-in py-1">
              {COPY_OPTIONS.map((o) => (
                <button key={o.kind} role="menuitem" type="button" onClick={() => void copy(o.kind)}
                  className="w-full text-left px-3 py-2 hover:bg-[var(--color-surface-2)]">
                  <div className="text-body font-medium text-[var(--color-text)]">{o.label}</div>
                  <div className="text-caption text-[var(--color-text-muted)]">{o.hint}</div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <button type="button" onClick={print} className={QUIET} title="Print, or choose Save as PDF in the print dialog">
        <Printer className="w-3.5 h-3.5" /> <span>Print<span className="max-sm:hidden"> / save PDF</span></span>
      </button>
    </div>
  );
}

/** What "I can settle this if you give me" asks for, and the best answer
 *  meanwhile. An item with no words (a stray "*" left when an ask for a
 *  document the library holds was removed) is not something to ask for. */
function settleParts(items: AnswerBlock[]) {
  const best = items.filter((b) => /^\*{0,2}best answer/i.test(b.text));
  const needs = items.filter((b) => b.type !== "label" && !best.includes(b) && b.text.replace(/[*_\s:—–-]/g, "").length > 0);
  return { best, needs };
}

/** "I can settle this if you give me…" — what's missing, why, where the
 *  standards point to it, and a place to drop it. Dropped files ride with
 *  the next question; Rethink re-asks with them. */
function SettleBox({ items, inline, onAttach, onRethink, primary }: {
  items: AnswerBlock[];
  inline: (text: string) => React.ReactNode;
  onAttach?: (files: File[]) => void;
  onRethink?: () => void;
  primary: boolean;
}) {
  // The files go to the question box below, which lists each one with an X
  // to take it out; no second copy of them here that couldn't follow that.
  const [added, setAdded] = useState(0);
  const take = (list: FileList | File[] | null) => {
    const files = list ? [...list] : [];
    if (files.length === 0 || !onAttach) return;
    onAttach(files);
    setAdded((n) => n + files.length);
  };
  const { best, needs } = settleParts(items);
  if (needs.length === 0 && best.length === 0) return null;
  return (
    <section className="space-y-3">
      {needs.length > 0 && (
        // What's missing, as a warning row: amber on its edge.
        <EdgeRow tone="held" className="space-y-1.5">
          <h4 className="font-display text-section font-semibold text-[var(--color-text)]">I can settle this if you give me</h4>
          <ol className="space-y-1">
            {needs.map((b, i) => (
              <li key={i} className={`grid grid-cols-[1.75rem_minmax(0,1fr)] items-start ${BODY}`}>
                <span className="font-display tabular-nums font-semibold text-[var(--color-text-muted)]">{i + 1}.</span>
                <span>{inline(b.text)}</span>
              </li>
            ))}
          </ol>
        </EdgeRow>
      )}
      {best.map((b, i) => (
        <div key={i} className="text-reading leading-relaxed text-[var(--color-text-muted)]">{inline(b.text)}</div>
      ))}
      {onAttach && (
        <DropZone variant="compact" multiple inputId="settle-drop" accept={ATTACHMENT_ACCEPT}
          kinds={ATTACHMENT_KINDS} what="the document, or a photo of the page" photos={{ title: "Photo of the page" }}
          hint={added > 0 ? "Added to the question box below, where its X takes it out. It goes with the next ask." : `${ATTACHMENT_KINDS}. ${ATTACHMENT_STAYS}`}
          onFiles={take} />
      )}
      {onRethink && (
        <button type="button" onClick={onRethink} className={act(primary)}>
          <RefreshCw className="w-4 h-4" /> {added > 0 ? "Ask again with what I added" : "Ask again"}
        </button>
      )}
    </section>
  );
}

const MODES = ANSWER_MODES;

const GOAL_LABEL: Record<string, string> = {
  deviation: "a deviation from the standard",
  compliance: "a compliance check",
  ncr: "a nonconformance report",
  tq: "a technical query",
  moc: "a management of change",
  inspection: "an inspection",
  test: "a test",
  design: "a design decision",
  troubleshoot: "troubleshooting a problem",
  learn: "understanding why the rule exists",
};

const DOC_TYPE_WORD: Record<string, string> = {
  form: "Form", checklist: "Checklist", catalog: "Catalog", standard: "Standard",
  procedure: "Procedure", std_drawing: "Standard drawing", pid: "Drawing", datasheet: "Data sheet", other: "Document",
};

/** The next answer shape that fits where the conversation is heading. */
function helperStep(answer: KnowledgeAnswer, mode: string) {
  const goal = answer.goal;
  return goal?.kind === "deviation" && mode !== "deviation" ? { m: "deviation" as const, label: "Work up the deviation case" }
    : goal?.kind === "compliance" && mode !== "compliance" ? { m: "compliance" as const, label: "Run it as a compliance check" }
    : null;
}

/** The helper: where the conversation seems to be heading, the next step
 *  that fits, and the library documents to use for it — forms to fill,
 *  checklists to open. Offered, never assumed. */
function HelperBand({ answer, mode, onRethink, onOpenDoc, onFill, primary }: {
  answer: KnowledgeAnswer;
  mode: string;
  onRethink?: (m: AnswerMode) => void;
  onOpenDoc?: (d: DocLink) => void;
  onFill: (doc: NonNullable<KnowledgeAnswer["suggestedDocs"]>[number]) => void;
  /** Which of its actions is the answer's one orange, if any. */
  primary: "step" | "fill" | null;
}) {
  const goal = answer.goal;
  const docs = answer.suggestedDocs ?? [];
  const step = helperStep(answer, mode);
  const firstForm = docs.find((d) => d.form)?.documentId;
  if (!goal && docs.length === 0) return null;
  return (
    <section className="space-y-3">
      <PartHead>{goal ? "Next step" : "From your library"}</PartHead>
      {goal && (
        <p className={BODY}>
          Looks like you&apos;re working toward <b className="font-medium">{GOAL_LABEL[goal.kind] ?? goal.kind}</b>{goal.why ? <>: {goal.why}</> : null}.
        </p>
      )}
      {step && onRethink && (
        <button type="button" onClick={() => onRethink(step.m)} className={act(primary === "step")}>
          <RefreshCw className="w-4 h-4" /> {step.label}
        </button>
      )}
      {docs.length > 0 && (
        <ul className="grid gap-1">
          {docs.map((d) => (
            <li key={d.documentId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-48">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="ui-id min-w-0 truncate text-reading">{d.name.replace(/\.pdf$/i, "")}</span>
                  <span className="shrink-0 text-body text-[var(--color-text-muted)]">{DOC_TYPE_WORD[d.type] ?? "Document"}</span>
                </span>
                {d.why && <span className="block text-body text-[var(--color-text-muted)] truncate">{d.why}</span>}
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {d.form && (
                  <button type="button" onClick={() => onFill(d)} className={act(primary === "fill" && d.documentId === firstForm)}>
                    <PenLine className="w-4 h-4" /> Fill it in
                  </button>
                )}
                {d.fileKey && onOpenDoc && (
                  <button type="button" onClick={() => onOpenDoc({ id: d.documentId, name: d.name, fileKey: d.fileKey!, page: 1, mention: d.name })} className={QUIET_LG}>
                    <Eye className="w-4 h-4" /> Open
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The answer's shape, in view above it: the shape it took is picked; any
 *  other asks the same question again in that shape (the new answer comes
 *  in below and this one stays). Picking here never changes the shape of
 *  the next question: that is the composer's Answer menu. */
function ModeRow({ mode, onRethink }: { mode: AnswerMode; onRethink?: (m: AnswerMode) => void }) {
  const label = MODES.find((m) => m.id === mode)?.label ?? "Engineering";
  if (!onRethink) return <span className={LABEL}>{label}</span>;
  return (
    // Five shapes don't fit 320 px: the row scrolls, the next one showing.
    // The lead says what a tap does: another shape asks the question again.
    <div className="min-w-0 -mx-1 px-1 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <span className="shrink-0 text-body text-[var(--color-text-muted)]">Ask again as</span>
      <Segmented fit="scroll" manual label="Ask again as" value={mode}
        onChange={(m) => { if (m !== mode) onRethink(m); }}
        options={MODES.map((m) => ({ value: m.id, label: m.short, title: m.id === mode ? `${m.label}: ${m.hint}` : `Ask again as ${m.label.toLowerCase()}: ${m.hint}` }))} />
    </div>
  );
}

/** One step of the answer, folded: its name, how many points it holds and
 *  any MUST or warning count on the row, so what's inside is known before
 *  it opens. */
function StepFold({ id, title, count, badge, note, open, onToggle, children }: {
  id: StepId; title: string; count: number;
  badge?: React.ReactNode; note?: React.ReactNode;
  open: boolean; onToggle: (id: StepId, open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <details open={open} onToggle={(e) => onToggle(id, (e.currentTarget as HTMLDetailsElement).open)}
      className="group border-t border-[var(--color-border)]">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 min-h-11 -mx-2 px-2 py-1.5 rounded-md hover:bg-[var(--color-surface-2)] transition-colors">
        <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        <span className="min-w-0 truncate text-reading font-medium text-[var(--color-text)]">{title}</span>
        {note}
        <span className="ml-auto shrink-0 inline-flex items-center gap-2">
          {badge}
          <span className={COUNT} aria-label={`${count} point${count === 1 ? "" : "s"}`}>{count}</span>
        </span>
      </summary>
      {/* What's inside slides down into view as the step opens. */}
      {open && <div className="pt-1 pb-4 ui-reveal">{children}</div>}
    </details>
  );
}

type StepId = "why" | "trail" | "ties" | "before" | "watch" | "extra" | "more";
const STEPS_OPEN_KEY = "answer.stepsOpen";

/** On a narrow screen the sources come after the whole answer: the proof
 *  that decides it comes up here, right under the answer line, so answer
 *  and proof read together. Wide, the sources column beside it does this. */
function ProofStrip({ citations, onOpen, onWhole, onAll, idPrefix, flashN }: {
  citations: KnowledgeCitation[];
  onOpen: (c: KnowledgeCitation) => void;
  onWhole?: (c: KnowledgeCitation) => void;
  onAll: () => void;
  /** Each card can be found and lit by a tap on its number in the answer. */
  idPrefix: string;
  flashN: number | null;
}) {
  const ranked = citations.some((c) => c.role)
    ? [...citations.filter((c) => c.role === "decides"), ...citations.filter((c) => c.role === "limits")]
    : citations;
  const lead = ranked.slice(0, 2);
  if (lead.length === 0) return null;
  const btn = "inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2";
  return (
    <section aria-label="The proof" className="@min-[760px]:hidden space-y-2">
      <div className="flex items-center gap-2">
        <span className={LABEL}>Proof</span>
        <span className={COUNT}>{citations.length}</span>
        {citations.length > lead.length && (
          <button type="button" onClick={onAll} className={`ml-auto ${btn}`}>All {citations.length} sources</button>
        )}
      </div>
      <ol className="ui-stagger grid grid-cols-1 gap-2">
        {lead.map((c) => (
          // The whole card opens the page (the name's box covers it); the
          // pointer's light and a small lift say so.
          <li key={c.n} id={`${idPrefix}-strip-${c.n}`}
            className={`ui-spot ui-lift scroll-mt-24 rounded-xl border hover:border-[var(--color-border-strong)] px-3 pt-2.5 pb-1 space-y-1.5 transition-colors duration-500 motion-reduce:transition-none ${flashN === c.n
              ? "border-[var(--color-border-strong)] bg-[var(--color-accent-soft)]"
              : "border-[var(--color-border)] bg-[var(--color-surface)]"}`}>
            <div className="flex items-center gap-2 min-w-0">
              <span className={NUM_TAB}>{c.n}</span>
              <button type="button" onClick={() => onOpen(c)} title={c.attachment ? "Open it" : `Open page ${c.page}`}
                className="min-w-0 flex-1 truncate text-left text-reading font-semibold text-[var(--color-text)] hover:text-[var(--color-accent-text)] after:absolute after:inset-0 after:content-[''] after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-main)]">
                {(c.documentName ?? "Document").replace(/\.pdf$/i, "")}
              </button>
              {typeof c.page === "number" && <span className="shrink-0 text-body text-[var(--color-text-muted)] tabular-nums">p. {c.page}</span>}
            </div>
            <ProofQuote c={c} className="border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 text-body leading-relaxed text-[var(--color-text)] line-clamp-4" />
            <div className="relative z-[1] flex items-center gap-x-4 flex-wrap">
              <button type="button" onClick={() => onOpen(c)} className={btn}>
                <Eye aria-hidden className="w-3.5 h-3.5" /> {c.attachment ? "Open it" : `Open page ${c.page}`}
              </button>
              {onWhole && (
                <button type="button" onClick={() => onWhole(c)} className={btn}>
                  <BookOpen aria-hidden className="w-3.5 h-3.5" /> {c.attachment ? "Whole file" : "Whole document"}
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

type FileReadRow = NonNullable<KnowledgeAnswer["filesRead"]>[number];
/** How a file was read, in a few words. A file that couldn't be read says
 *  why and nothing else; a cut is said in full. */
function readWords(f: FileReadRow): string {
  if (f.note) return `Not read: ${f.note}`;
  const parts = [
    f.pages && f.kind === "pdf" ? `${f.pages} page${f.pages === 1 ? "" : "s"}` : null,
    f.formFields ? `${f.formFields} filled-in field${f.formFields === 1 ? "" : "s"}` : null,
    f.kind === "image" ? "the picture" : f.whole ? (f.cut ? "read as a document" : "read whole") : "words read",
    f.carried ? "from earlier in this conversation" : null,
  ].filter(Boolean);
  const said = parts.join(", ");
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}${f.cut ? `. Left out: ${f.cut}` : ""}`;
}
/** The chip's words: never "whole" when something was cut, never "read"
 *  for a file that couldn't be opened. */
export function filesReadLabel(files: FileReadRow[]): string {
  const read = files.filter((f) => !f.note);
  if (read.length < files.length) return `Read ${read.length} of your ${files.length} file${files.length === 1 ? "" : "s"}`;
  const whole = files.every((f) => f.whole && !f.cut);
  const cut = files.some((f) => f.cut);
  return `${files.length === 1 ? "Read your file" : `Read your ${files.length} files`}${whole ? " whole" : cut ? ", part left out" : ""}`;
}

/** The full answer, laid out like a document: what kind of answer it is,
 *  the verdict and the direct answer in one big line, the short chain of
 *  why as one connected path, what to check before acting, the one
 *  question that would finish it, and everything else folded — with the
 *  ranked sources beside it (below it on narrow screens). A cite tap jumps
 *  to its source row instead of opening a floating popup. */
export function AnswerExperience({ question, answer, onCite, onOpenWhole, onOpenTag, onOpenDoc, onFollowup, onRethink, onAttach, showQuestion = true, latest = false }: {
  question: string;
  answer: KnowledgeAnswer;
  /** The chat shell shows the question as its own bubble — no echo there. */
  showQuestion?: boolean;
  /** The newest answer in the conversation: it alone may carry the one
   *  orange step forward. Older answers keep every action, all quiet. */
  latest?: boolean;
  onCite: (c: KnowledgeCitation) => void;
  /** Open the whole document a citation is from: every page, searchable,
   *  every proof in it marked. */
  onOpenWhole?: (c: KnowledgeCitation) => void;
  /** Open a sheet in the viewer with a tag ringed (equipment table rows). */
  onOpenTag?: (documentId: string, page: number, tag: string, documentName: string) => void;
  /** Open a document the answer names (show-me chips). */
  onOpenDoc?: (d: DocLink) => void;
  /** Latest turn only: re-ask this question with a value the user supplied
   *  (a corrected chip or the answer to the one question). */
  onFollowup?: (value: string) => void;
  /** Re-ask this question, optionally reshaped as another answer mode. */
  onRethink?: (mode?: AnswerMode) => void;
  /** Add files to the next question (the "settle this" drop zone). */
  onAttach?: (files: File[]) => void;
}) {
  // An answer saved before shapes existed was the full stepped answer.
  const mode: AnswerMode = answer.answerMode ?? "engineering";
  const [filling, setFilling] = useState<NonNullable<KnowledgeAnswer["suggestedDocs"]>[number] | null>(null);
  const parts = useMemo(() => structureAnswer(parseAnswerBlocks(answer.answer), answer.answerMode ?? null), [answer.answer, answer.answerMode]);
  const heroV = parts.hero !== null ? splitVerdict(parts.hero) : null;
  const docLinkCtx = useMemo(
    () => ({ links: answer.mentionedDocs ?? [], open: onOpenDoc ?? null }),
    [answer.mentionedDocs, onOpenDoc],
  );
  // Shaping the graph is ADMIN curation of the shared map — the entry point
  // only exists for Admin/DocCtrl, and the server enforces the same gate.
  const { activeOrgId: shapeOrgId, activeRole: shapeRole, uid: shapeUid, userEmail: shapeUserEmail } = useRole();
  const canShape = shapeRole === "Admin" || shapeRole === "DocCtrl";
  const [shaping, setShaping] = useState(false);
  const [proof, setProof] = useState<ProofState | null>(null);
  const libraryCitations = useMemo(() => answer.citations.filter((c) => !c.url), [answer.citations]);
  // A link inside the app ("/projects/…") is a past job (findings kept at a
  // close-out review), not a web page.
  const webCitations = useMemo(() => answer.citations.filter((c) => !!c.url && !c.url.startsWith("/") && answer.knowledgeSource === "documents_and_web"), [answer.citations, answer.knowledgeSource]);
  const jobCitations = useMemo(() => answer.citations.filter((c) => !!c.url && c.url.startsWith("/")), [answer.citations]);
  const hasRoles = libraryCitations.some((c) => c.role);

  // ── The proof trail's state lives here so a cite tap can drive it ──
  const idPrefix = `proof-${(answer.questionId ?? question).replace(/[^A-Za-z0-9]/g, "").slice(0, 24) || "a"}`;
  const [openSet, setOpenSet] = useState<Set<number>>(() => {
    const s = new Set<number>();
    const lead = hasRoles
      ? [...libraryCitations.filter((c) => c.role === "decides").slice(0, 3), ...libraryCitations.filter((c) => c.role === "limits").slice(0, 2)]
      : libraryCitations.slice(0, 2);
    for (const c of lead) s.add(c.n);
    return s;
  });
  const [showRelated, setShowRelated] = useState(false);
  const [flashN, setFlashN] = useState<number | null>(null);
  const toggle = (n: number) => setOpenSet((prev) => {
    const next = new Set(prev);
    if (next.has(n)) next.delete(n); else next.add(n);
    return next;
  });
  useEffect(() => {
    if (flashN === null) return;
    const t = setTimeout(() => setFlashN(null), 1600);
    return () => clearTimeout(t);
  }, [flashN]);

  const [showTaught, setShowTaught] = useState(false);
  const [showFiles, setShowFiles] = useState(false);

  // ── The steps load folded; "Open all" is remembered on this device ──
  const [openSteps, setOpenSteps] = useState<Set<StepId>>(() => new Set());
  useEffect(() => {
    void Promise.resolve().then(() => {
      try { if (window.localStorage.getItem(STEPS_OPEN_KEY) === "1") setOpenSteps(new Set<StepId>(["why", "trail", "ties", "before", "watch", "extra", "more"])); } catch { /* folded */ }
    });
  }, []);
  const toggleStep = (id: StepId, open: boolean) => setOpenSteps((prev) => {
    if (prev.has(id) === open) return prev;
    const next = new Set(prev);
    if (open) next.add(id); else next.delete(id);
    return next;
  });

  const proofCtx = {
    show: (c: KnowledgeCitation, context: string, anchor: DOMRect) => {
      // A cited library passage: open its proof row in the trail and bring
      // it into view. Anything else gets the floating proof card.
      if (!c.url && libraryCitations.some((x) => x.n === c.n)) {
        // On a narrow answer the proof card sits right under the answer:
        // light it there, not the Sources list a screen further down.
        const card = document.getElementById(`${idPrefix}-strip-${c.n}`);
        if (card && card.offsetParent !== null) {
          setFlashN(c.n);
          card.scrollIntoView({ behavior: glide(), block: "nearest" });
          return;
        }
        setOpenSet((prev) => new Set(prev).add(c.n));
        if (hasRoles && c.role !== "decides" && c.role !== "limits") setShowRelated(true);
        setFlashN(c.n);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.getElementById(`${idPrefix}-${c.n}`)?.scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            block: "center",
          });
        }));
        return;
      }
      if (c.url && webCitations.some((x) => x.n === c.n)) {
        setFlashN(c.n);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.getElementById(`${idPrefix}-w-${c.n}`)?.scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            block: "center",
          });
        }));
        return;
      }
      const w = Math.min(PROOF_W, window.innerWidth - 24);
      const up = anchor.bottom > window.innerHeight - 340;
      setProof({
        citation: c,
        context,
        x: Math.min(Math.max(12, anchor.left), window.innerWidth - w - 12),
        y: up ? window.innerHeight - anchor.top + 8 : anchor.bottom + 8,
        up,
      });
    },
  };

  const inline = (text: string) => <InlineAnswer text={text} citations={answer.citations} onCite={onCite} />;
  // Words about "the form" are a source only when a file really was read.
  const attached = (answer.filesRead ?? []).length > 0;
  // Provenance you can see: a claim with no citation — and not something
  // the user told it — is tagged, so nothing unsourced passes for fact.
  const sourced = (text: string) => (
    <>
      {inline(text)}
      {!hasSource(text, { attached }) && (
        <span title="No citation - this line isn't tied to a page in your documents. Don't rely on it without checking."
          className="ml-2 ui-pill is-bad !h-5 !px-2 !text-caption align-[1px]">
          No source
        </span>
      )}
    </>
  );
  // Why: a short numbered list; headings become small group labels.
  const renderWhy = (blocks: AnswerBlock[]) => {
    let n = 0;
    return (
      <PathList items={blocks.map((b, i) => {
        if (b.type === "label") {
          return { key: i, marker: null, body: <div className="pt-1 text-body font-medium text-[var(--color-text-muted)]">{b.text}</div> };
        }
        if (b.type === "bullet") {
          n += 1;
          return { key: i, marker: <StepDot n={n} />, body: <div className={BODY}>{sourced(b.text)}</div> };
        }
        return { key: i, marker: null, body: <p className={BODY}>{sourced(b.text)}</p> };
      })} />
    );
  };
  // Before you act: the conditions as a numbered list; "!" lines are the
  // MUSTs, rows with an amber edge.
  const renderBefore = (blocks: AnswerBlock[]) => {
    let n = 0;
    return blocks.map((b, i) => {
      if (b.type === "label") {
        return <div key={i} className="pt-1 text-body font-medium text-[var(--color-text-muted)]">{b.text}</div>;
      }
      if (b.type === "important") {
        return (
          <EdgeRow key={i} tone="held" className="flex items-start gap-2">
            <AlertTriangle className="mt-1 w-4 h-4 shrink-0 text-[var(--state-held)]" />
            <div className="text-reading font-medium leading-relaxed text-[var(--color-text)]">{sourced(b.text)}</div>
          </EdgeRow>
        );
      }
      n += 1;
      return (
        <div key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start">
          <StepDot n={n} />
          <div className={BODY}>{sourced(b.text)}</div>
        </div>
      );
    });
  };

  // The steps, in reading order: the chain to the answer, the full trail,
  // how the documents tie together, what to do before acting, what to
  // watch out for, general knowledge (walled off), and the rest.
  const points = (list: AnswerBlock[]) => list.filter((b) => b.type !== "label").length;
  const musts = parts.before.filter((b) => b.type === "important").length;
  const steps: Array<{ id: StepId; title: string; count: number; badge?: React.ReactNode; note?: React.ReactNode; body: React.ReactNode }> = [
    ...(parts.why.length > 0 ? [{ id: "why" as const, title: mode === "compliance" ? "Findings" : "Why", count: points(parts.why), body: renderWhy(parts.why) }] : []),
    ...(parts.trail.length > 0 ? [{ id: "trail" as const, title: "Engineering trail", count: points(parts.trail), body: renderWhy(parts.trail) }] : []),
    ...(parts.ties.length > 0 ? [{ id: "ties" as const, title: "How it ties together", count: points(parts.ties), body: renderWhy(parts.ties) }] : []),
    ...(parts.before.length > 0 ? [{
      id: "before" as const, title: mode === "compliance" ? "Required corrections" : "Before you act", count: points(parts.before),
      badge: musts > 0 ? <span className="ui-pill is-warn !h-6">{musts} must{musts === 1 ? "" : "s"}</span> : undefined,
      body: <div className="space-y-2">{renderBefore(parts.before)}</div>,
    }] : []),
    ...(parts.dontMiss.length > 0 ? [{
      id: "watch" as const, title: "Watch out for", count: points(parts.dontMiss),
      badge: <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-overdue)]" />,
      body: (
        <div className="space-y-2">
          {parts.dontMiss.filter((b) => b.type !== "label").map((b, i) => (
            <EdgeRow key={i} tone="overdue" className="flex items-start gap-2">
              <AlertTriangle className="mt-1 w-4 h-4 shrink-0 text-[var(--state-overdue)]" />
              <div className={`${BODY} font-medium`}>{sourced(b.text)}</div>
            </EdgeRow>
          ))}
        </div>
      ),
    }] : []),
    ...(parts.extra.length > 0 ? [{
      id: "extra" as const, title: "Extra knowledge", count: points(parts.extra),
      note: <span className="max-sm:hidden shrink-0 ui-pill is-muted !h-6">Not from your documents</span>,
      body: (
        <div className="space-y-2">
          <p className="text-body text-[var(--color-text-muted)]">General engineering knowledge, not from your documents. It never changes the answer above; check it before you rely on it.</p>
          <PathList items={parts.extra.map((b, i) => b.type === "label"
            ? { key: i, marker: null, body: <div className="pt-1 text-body font-medium text-[var(--color-text-muted)]">{b.text}</div> }
            : { key: i, marker: <span aria-hidden className="mt-2.5 block w-1.5 h-1.5 rounded-full bg-[var(--color-text-faint)]" />, body: <div className={BODY}>{inline(b.text)}</div> })} />
        </div>
      ),
    }] : []),
    ...(parts.more.length > 0 ? [{
      id: "more" as const, title: "More", count: points(parts.more),
      note: <span className="max-sm:hidden min-w-0 truncate text-body text-[var(--color-text-muted)]">related rules, drafts, what would go further</span>,
      body: <SectionedBlocks key={answer.answer} blocks={parts.more} citations={answer.citations} onCite={onCite} />,
    }] : []),
  ];
  const allOpen = steps.length > 0 && steps.every((st) => openSteps.has(st.id));
  const toggleAll = () => {
    const open = !allOpen;
    setOpenSteps(open ? new Set(steps.map((st) => st.id)) : new Set());
    try { window.localStorage.setItem(STEPS_OPEN_KEY, open ? "1" : "0"); } catch { /* this answer only */ }
  };

  // The one orange: the step that moves this answer forward, and only on
  // the latest answer. Everything else stays quiet.
  const settle = heroV ? settleParts(parts.settle) : { best: [], needs: [] };
  const step = helperStep(answer, mode);
  const hasForm = (answer.suggestedDocs ?? []).some((d) => d.form);
  const primary: "followup" | "settle" | "step" | "fill" | null = !latest ? null
    : answer.followup && onFollowup ? "followup"
    : settle.needs.length + settle.best.length > 0 && onRethink ? "settle"
    : step && onRethink ? "step"
    : hasForm && shapeOrgId ? "fill"
    : null;

  return (
    <DocLinkContext.Provider value={docLinkCtx}>
    <ProofContext.Provider value={proofCtx}>
    {proof && (
      <ProofCard
        proof={proof}
        onClose={() => setProof(null)}
        onOpenPage={(c) => { setProof(null); onCite(c); }}
      />
    )}
    {filling && shapeOrgId && (
      <FormFillModal orgId={shapeOrgId} documentId={filling.documentId} formName={filling.name}
        question={question} answer={answer.answer} citations={answer.citations}
        goal={answer.goal ? `${answer.goal.kind}${answer.goal.why ? ` - ${answer.goal.why}` : ""}` : undefined}
        onClose={() => setFilling(null)} />
    )}
    {shaping && shapeOrgId && shapeUid && (
      <GraphShapeWizard
        orgId={shapeOrgId}
        userId={shapeUid}
        userName={shapeUserEmail ?? undefined}
        question={question}
        answer={answer.answer}
        citedKnowledgeDocIds={answer.citations.filter((c) => !c.url && c.documentId).map((c) => c.documentId!)}
        onClose={() => setShaping(false)}
      />
    )}
    <div className={`${showQuestion ? "mt-4" : ""} space-y-6 @container`}>
      {showQuestion && (
        <div className="text-body text-[var(--color-text-muted)] animate-rise">
          You asked: <i>&ldquo;{question}&rdquo;</i>
        </div>
      )}

      {/* A REPLAYED answer must never pass for a fresh run. */}
      {answer.provider === "memory" && (
        <p className="flex items-start gap-2 text-body leading-relaxed text-[var(--color-text-muted)]">
          <History className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            <span className="font-medium text-[var(--color-text)]">Replayed from your team&apos;s record.</span> No new AI run; ask the question fresh for one.
          </span>
        </p>
      )}

      {/* No fade on the whole answer: it lands where it was written, and
          only what is new (the proof cards) arrives one after another. */}
      <article className="grid @min-[760px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* ── The answer column ── */}
        <div className="min-w-0 space-y-5 @min-[760px]:pr-8">
          {/* The shape this answer took, in view: tap another to have the
              same question answered again in that shape. */}
          {answer.mode !== "internet" && <ModeRow mode={mode} onRethink={onRethink} />}

          {/* What it drew on and what it read, and the quiet ways to take
              it with you. */}
          <div className="flex items-center justify-between gap-x-3 gap-y-2 flex-wrap">
            <span className="inline-flex items-center gap-x-2 gap-y-1.5 flex-wrap min-w-0">
              {/* What this answer was allowed to draw on — visible, not assumed. */}
              {answer.knowledgeSource === "documents" && (
                <span title="Every statement is cited to a page in this library or in your files, or is something you said. Extra knowledge, when shown, is labelled as not from your documents."
                  className="ui-pill is-good">
                  <ShieldCheck className="w-3.5 h-3.5" /> Documents only
                </span>
              )}
              {answer.knowledgeSource === "documents_and_web" && (
                <span title="Web was on for this question: documents first and they govern; every web statement links to the page it came from"
                  className="ui-pill is-warn">
                  <Globe className="w-3.5 h-3.5" /> Documents and web{webCitations.length > 0 ? `, ${webCitations.length} web source${webCitations.length === 1 ? "" : "s"}` : ", web not needed"}
                </span>
              )}
              {/* The files it was given, and how each was read. */}
              {(answer.filesRead ?? []).length > 0 && (
                <button type="button" onClick={() => setShowFiles((v) => !v)} aria-expanded={showFiles}
                  title="How each of your files was read"
                  className={`ui-tag ${answer.filesRead!.some((f) => f.note || f.cut) ? "!border-[var(--state-held)]" : ""}`}>
                  <FileText className="w-3.5 h-3.5" /> {filesReadLabel(answer.filesRead!)}
                </button>
              )}
              {/* What the team taught it on similar questions, when this
                  answer was given some: training you can see at work. */}
              {(answer.teachings ?? []).length > 0 && (
                <button type="button" onClick={() => setShowTaught((v) => !v)} aria-expanded={showTaught}
                  title="Your team marked an answer to a similar question wrong and said what is right. This answer was given their words."
                  className="ui-tag">
                  <GraduationCap className="w-3.5 h-3.5" /> Used {answer.teachings!.length} team correction{answer.teachings!.length === 1 ? "" : "s"}
                </button>
              )}
              {/* The Reasoning Skills this question fit — so their help is
                  seen, and the Skill Library is one tap away. */}
              {(answer.skillsApplied ?? []).map((sk) => (
                <a key={sk.id || sk.name} href="/intelligence/skills" title="A Reasoning Skill shaped this answer - open the Skill Library to see or change it"
                  className="ui-tag">
                  <ListChecks aria-hidden className="w-3.5 h-3.5" /> {sk.name}
                </a>
              ))}
            </span>
            <ExportButtons question={question} answer={answer} />
          </div>

          {showFiles && (answer.filesRead ?? []).length > 0 && (
            <EdgeRow tone={answer.filesRead!.some((f) => f.note || f.cut) ? "held" : "released"} className="space-y-1.5">
              <p className="text-body text-[var(--color-text-muted)]">How each of your files was read for this answer.</p>
              <ul className="space-y-1.5">
                {answer.filesRead!.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="text-body leading-relaxed">
                    <span className="font-medium text-[var(--color-text)] break-words">{f.name}</span>
                    <span className={`block ${f.note || f.cut ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{readWords(f)}</span>
                  </li>
                ))}
              </ul>
            </EdgeRow>
          )}

          {showTaught && (answer.teachings ?? []).length > 0 && (
            <EdgeRow tone="released" className="space-y-1.5">
              <p className="text-body text-[var(--color-text-muted)]">
                Taught by your team on similar questions. Notes, not documents: where one disagrees with the documents, the documents decide.
              </p>
              <ul className="space-y-1">
                {answer.teachings!.map((t) => (
                  <li key={t.id} className="text-body leading-relaxed text-[var(--color-text)]">&ldquo;{t.text}&rdquo;</li>
                ))}
              </ul>
            </EdgeRow>
          )}

          {/* The answer first, in the biggest type on the page, on the
              app's focal card (the same card it was written in, so it
              lands without a jump); what it read the question as under it. */}
          {heroV ? (
            <div className={`${HERO_CARD} space-y-4`}>
              <DirectAnswer verdict={heroV.verdict} length={plainLength(heroV.text)}>{inline(heroV.verdict ? capFirst(heroV.text) : heroV.text)}</DirectAnswer>
              {(answer.answeringFor ?? []).length > 0 && (
                <AnsweringFor chips={answer.answeringFor!} onCorrect={onFollowup} />
              )}
            </div>
          ) : (
            <>
              <AnswerView answer={answer.answer} citations={answer.citations} onCite={onCite} />
              {(answer.answeringFor ?? []).length > 0 && (
                <AnsweringFor chips={answer.answeringFor!} onCorrect={onFollowup} />
              )}
            </>
          )}

          {heroV && parts.settle.length > 0 && (
            <SettleBox items={parts.settle} inline={inline} onAttach={onAttach}
              onRethink={onRethink ? () => onRethink(mode) : undefined} primary={primary === "settle"} />
          )}

          {/* The proof, right under the answer on a narrow screen. */}
          <ProofStrip citations={libraryCitations} onOpen={onCite} onWhole={onOpenWhole} idPrefix={idPrefix} flashN={flashN}
            onAll={() => document.getElementById(`${idPrefix}-sources`)?.scrollIntoView({
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start",
            })} />

          {/* The steps behind the answer, folded: each says what it holds. */}
          {heroV && steps.length > 0 && (
            <section aria-label="The steps">
              <div className="flex items-center gap-2 pb-1">
                <span className={LABEL}>The steps</span>
                <button type="button" onClick={toggleAll}
                  className="ml-auto inline-flex items-center min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">
                  {allOpen ? "Close all" : "Open all"}
                </button>
              </div>
              <div className="border-b border-[var(--color-border)]">
                {steps.map((st) => (
                  <StepFold key={st.id} id={st.id} title={st.title} count={st.count} badge={st.badge} note={st.note}
                    open={openSteps.has(st.id)} onToggle={toggleStep}>
                    {st.body}
                  </StepFold>
                ))}
              </div>
            </section>
          )}

          {answer.followup && (
            <OneQuestion followup={answer.followup} onAnswer={onFollowup} primary={primary === "followup"} />
          )}

          <HelperBand answer={answer} mode={mode} onRethink={onRethink} onOpenDoc={onOpenDoc} onFill={setFilling}
            primary={primary === "step" || primary === "fill" ? primary : null} />

          {/* Which renderer drew this card, for support: kept on the
              element, not printed on the screen. */}
          <div className="pt-4 border-t border-[var(--color-border)]" data-fmt="17">
            <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-body text-[var(--color-text-muted)]">
              {canShape && shapeOrgId && shapeUid && (
                <button onClick={() => setShaping(true)}
                  title="AI proposes how this answer attributes to the org graph - you curate, it writes"
                  className={QUIET}>
                  <Waypoints className="w-3.5 h-3.5" /> Shape the graph
                </button>
              )}
              <span className="ml-auto inline-flex items-center gap-1"><span className={COUNT}>{libraryCitations.length}</span> source{libraryCitations.length === 1 ? "" : "s"}</span>
              {answer.model && <span title={answer.provider}>Model {answer.model}</span>}
            </div>
          </div>
        </div>

        {/* ── The sources: quiet rows, beside the answer (below on a phone) ── */}
        <aside aria-label="Sources" id={`${idPrefix}-sources`}
          className="min-w-0 mt-8 pt-6 border-t border-[var(--color-border)] scroll-mt-24 @min-[760px]:mt-0 @min-[760px]:pt-0 @min-[760px]:border-t-0 @min-[760px]:pl-8 @min-[760px]:border-l">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="font-display text-section font-semibold text-[var(--color-text)]">
              Sources
            </h3>
            <span className="text-body text-[var(--color-text-muted)] text-right">Tap a number in the answer to jump here</span>
          </div>
          <ProofTrail citations={libraryCitations} onOpen={onCite} onWhole={onOpenWhole} openSet={openSet} onToggle={toggle}
            showRelated={showRelated} onShowRelated={setShowRelated} flashN={flashN} idPrefix={idPrefix}
            revs={(answer as { citedRevs?: Record<string, string> }).citedRevs} />
          {webCitations.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center gap-2 pb-1">
                <span className={LABEL}>From the web</span>
                <span className={COUNT}>{webCitations.length}</span>
              </div>
              <p className="pb-2 text-body text-[var(--color-text-muted)]">
                Not your controlled documents: check it against the publication.
              </p>
              <ol className="grid gap-1">
                {webCitations.map((c) => {
                  let host = c.url ?? "";
                  try { host = new URL(c.url ?? "").hostname.replace(/^www\./, ""); } catch { /* keep */ }
                  return (
                    <li key={c.n} id={`${idPrefix}-w-${c.n}`}
                      className={`-mx-2 px-2 py-2.5 space-y-2 scroll-mt-24 transition-colors duration-500 ${flashN === c.n ? "bg-[var(--color-accent-soft)]" : ""}`}>
                      <div className="flex items-start gap-3">
                        <span className={NUM}>{c.n}</span>
                        <span className="min-w-0">
                          <span className="block text-reading font-medium text-[var(--color-text)] leading-snug">{c.title ?? host}</span>
                          <span className="block text-body text-[var(--color-text-muted)] truncate">{host}</span>
                        </span>
                      </div>
                      {c.quote && (
                        <blockquote className="ml-9 border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 py-0.5 text-body leading-relaxed text-[var(--color-text)]">
                          &ldquo;{c.quote}&rdquo;
                        </blockquote>
                      )}
                      <div className="ml-9 flex items-center gap-4 flex-wrap">
                        <a href={c.url} target="_blank" rel="noopener noreferrer" className={LINK}>
                          <ExternalLink className="w-3.5 h-3.5" /> Open the page
                        </a>
                        {c.quote && <CopyButton text={referencedQuote(c)} label="Copy quote" link />}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {jobCitations.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center gap-2 pb-1">
                <span className={LABEL}>From past jobs</span>
                <span className={COUNT}>{jobCitations.length}</span>
              </div>
              <p className="pb-2 text-body text-[var(--color-text-muted)]">Kept at the close-out reviews of earlier projects.</p>
              <ol className="grid gap-1">
                {jobCitations.map((c) => (
                  <li key={c.n} className={`-mx-2 px-2 py-2.5 space-y-2 transition-colors duration-500 ${flashN === c.n ? "bg-[var(--color-accent-soft)]" : ""}`}>
                    <div className="flex items-start gap-3">
                      <span className={NUM}>{c.n}</span>
                      <span className="min-w-0 text-body leading-relaxed text-[var(--color-text)]">{c.quote ?? c.title}</span>
                    </div>
                    <a href={c.url} className={`ml-9 ${LINK}`}>Open the project</a>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </aside>
      </article>

      {/* Interactive equipment register — the deterministic table behind
          "show me all equipment". Every sheet chip rings the tag. */}
      {answer.equipmentTable && onOpenTag && (
        <EquipmentTablePanel table={answer.equipmentTable} onOpenTag={onOpenTag} />
      )}

      {/* The shortlist behind a selection answer: the catalog, filtered. */}
      {answer.candidateTable && answer.candidateTable.rows.length > 0 && (
        <CandidateTablePanel table={answer.candidateTable}
          onOpen={onOpenDoc ? (r) => onOpenDoc({ id: r.documentId, name: r.documentName, fileKey: r.fileKey!, page: r.page, mention: r.code }) : undefined} />
      )}

      {/* You-need-this-book: referenced documents no library holds. A
          problem with this answer, so it sits right under it. */}
      {(answer.missingDocs ?? []).length > 0 && (
        // A gap in this answer: a row with a red edge, right under it.
        <EdgeRow tone="overdue" className="space-y-1.5 animate-rise">
          <h4 className="flex items-baseline gap-2 font-display text-section font-semibold text-[var(--color-text)]">
            Not in your libraries
            <span className="ui-count is-bad">{answer.missingDocs!.length}</span>
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {answer.missingDocs!.map((d) => (
              <span key={d} className="font-display font-semibold tabular-nums text-reading text-[var(--color-text)]">{d}</span>
            ))}
          </div>
          <p className="text-body leading-relaxed text-[var(--color-text-muted)]">
            Part of the answer leans on {answer.missingDocs!.length === 1 ? "it" : "them"}. Add {answer.missingDocs!.length === 1 ? "it" : "them"} to a linked library or pull the physical copy.
          </p>
        </EdgeRow>
      )}
    </div>
    </ProofContext.Provider>
    </DocLinkContext.Provider>
  );
}

/** What went wrong, in the same terms the answer tests check. */
const WRONG_REASONS: Array<{ code: string; label: string }> = [
  { code: "missed_page", label: "Missed the right page" },
  { code: "asks_for_held", label: "Asked for a document we have" },
  { code: "unproven_link", label: "Assumed two things are the same" },
  { code: "class_mixup", label: "Wrong rating / class" },
  { code: "missing_fact", label: "Left out something that matters" },
  { code: "misread", label: "Misread the document" },
  { code: "off_topic", label: "Answered a different question" },
];

/** Thumbs on an answer — the loop that makes retrieval smarter with use.
 *  A 👍 stores the verdict on the answer's history row; future similar
 *  questions pull that answer's cited pages into the passage pool first.
 *  A 👎 asks, in one tap, what went wrong. Document controllers can turn
 *  any answer into a test case that every future version must pass. */
export function AnswerFeedback({ questionId, onRated, question, citations }: {
  questionId: string;
  /** Called with the verdict after it is stored (0 = cleared). */
  onRated?: (rating: 1 | -1 | 0) => void;
  /** For "Make this a test case": the question and what the answer cited. */
  question?: string;
  citations?: Array<{ documentName: string; page: number }>;
}) {
  const { activeOrgId, activeRole } = useRole();
  const canTest = !!question && (activeRole === "Admin" || activeRole === "DocCtrl");
  const [state, setState] = useState<1 | -1 | 0>(0);
  const [reasons, setReasons] = useState<string[]>([]);
  const [reasonsSent, setReasonsSent] = useState(false);
  // "Teach it": what's right, in the asker's words. Said back to the AI on
  // similar questions from now on (TEAM CORRECTIONS in the ask handler).
  const [teach, setTeach] = useState("");
  const [taught, setTaught] = useState<string | null>(null);
  const [teaching, setTeaching] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testSaved, setTestSaved] = useState(false);
  // A rating shows at once; if it doesn't save, it's put back and said so.
  const [rateError, setRateError] = useState<string | null>(null);
  const { showToast } = useToast();
  // What was saved on this answer before (a reload, another visit): the
  // thumb, the reasons and what was taught show again instead of a blank box.
  const touched = useRef(false);
  useEffect(() => {
    let live = true;
    void import("@/lib/answerRatings").then(({ savedRating }) => savedRating(questionId)).then((r) => {
      if (!live || !r || touched.current) return;
      setState(r.rating);
      if (r.rating === -1) { setReasons(r.reasons); setReasonsSent(r.reasons.length > 0); setTaught(r.note || null); }
    }).catch(() => undefined);
    return () => { live = false; };
  }, [questionId]);
  const rate = async (r: 1 | -1) => {
    touched.current = true;
    const prev = state;
    const next = state === r ? 0 : r;    // clicking again clears the rating
    // What this tap takes back, kept so one tap on Undo puts it back.
    const was = { reasons, reasonsSent, teach, taught };
    setState(next);
    setReasons([]); setReasonsSent(false); setRateError(null); setTeach(""); setTaught(null);
    try {
      const { rateKnowledgeAnswer } = await import("@/lib/knowledge");
      // Anything but a thumbs-down takes back what was taught on it.
      await rateKnowledgeAnswer(questionId, next, next === -1 ? undefined : { reasons: [], note: "" });
      onRated?.(next);
      if (prev === -1 && was.taught) {
        const words = was.taught;
        showToast({
          type: "info", title: "What you taught was taken back", message: "Similar questions no longer get your words.", duration: 10_000,
          action: { label: "Undo", onClick: () => {
            void rateKnowledgeAnswer(questionId, -1, { reasons: was.reasons, note: words }).then(() => {
              setState(-1); setReasons(was.reasons); setReasonsSent(was.reasonsSent); setTaught(words); setRateError(null);
              onRated?.(-1);
            }).catch((e) => setRateError(`It wasn't put back: ${sayError(e)}`));
          } },
        });
      }
    } catch (e) {
      setState(prev);
      setReasons(was.reasons); setReasonsSent(was.reasonsSent); setTeach(was.teach); setTaught(was.taught);
      setRateError(`Your rating wasn't saved: ${sayError(e)}`);
    }
  };
  const sendReasons = async (list: string[]) => {
    touched.current = true;
    const prev = reasons;
    setReasons(list); setRateError(null);
    try {
      const { rateKnowledgeAnswer } = await import("@/lib/knowledge");
      await rateKnowledgeAnswer(questionId, -1, { reasons: list });
      setReasonsSent(true);
    } catch (e) {
      setReasons(prev);
      setRateError(`That wasn't saved: ${sayError(e)}`);
    }
  };
  const sendTeach = async () => {
    const note = teach.trim();
    if (!note || teaching) return;
    touched.current = true;
    setTeaching(true); setRateError(null);
    try {
      const { rateKnowledgeAnswer } = await import("@/lib/knowledge");
      await rateKnowledgeAnswer(questionId, -1, { note });
      setTaught(note);
    } catch (e) {
      setRateError(`What you taught wasn't saved: ${sayError(e)}`);
    } finally {
      setTeaching(false);
    }
  };
  const btn = (active: boolean) =>
    `w-9 h-9 pointer-coarse:size-11 grid place-items-center rounded-md border transition-colors ${active
      ? "border-[var(--color-text)] text-[var(--color-text)] bg-[var(--color-surface-2)]"
      : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"}`;
  return (
    <div className="mt-4">
      <div className="flex items-center justify-end gap-2 text-body text-[var(--color-text-muted)] flex-wrap">
        <span className="mr-auto inline-flex items-center gap-x-4 gap-y-1 flex-wrap">
          <HowItLearnsButton />
          {canTest && !testSaved && (
            <button onClick={() => setTesting(true)} className={LINK} title="Mark what a right answer must do - every future version is checked against it">
              <FlaskConical className="w-3.5 h-3.5" /> Make this a test case
            </button>
          )}
          {testSaved && <span className="text-[var(--color-text)]">Saved as a test case. See Answer tests on the library page.</span>}
        </span>
        {rateError && <FieldError>{rateError}</FieldError>}
        {!rateError && state === 1 && <StatusTag dot={DOT_GOOD}>Saved. Similar questions will start from these pages.</StatusTag>}
        {!rateError && state === -1 && <span className="text-[var(--color-text)]">{taught ? "Taught. Similar questions will get your words." : reasonsSent ? "Thanks. Now teach it what's right." : "What went wrong?"}</span>}
        {!rateError && state === 0 && <span>Did this answer it?</span>}
        <button onClick={() => void rate(1)} className={btn(state === 1)} aria-pressed={state === 1} aria-label="Right answer" title="Right answer: teach retrieval these pages">
          <ThumbsUp className="w-4 h-4" />
        </button>
        <button onClick={() => void rate(-1)} className={btn(state === -1)} aria-pressed={state === -1} aria-label="Wrong answer" title="Wrong or missed the point">
          <ThumbsDown className="w-4 h-4" />
        </button>
      </div>
      {state === -1 && (
        <div className="mt-2 flex flex-wrap justify-end gap-1.5">
          {WRONG_REASONS.map((r) => {
            const on = reasons.includes(r.code);
            return (
              <button key={r.code} onClick={() => void sendReasons(on ? reasons.filter((x) => x !== r.code) : [...reasons, r.code])}
                aria-pressed={on}
                className={`inline-flex items-center gap-1 ${CHOICE(on)}`}>
                {on && <Check className="w-3.5 h-3.5" />}{r.label}
              </button>
            );
          })}
        </div>
      )}
      {state === -1 && (
        // Teach it: the words that make the next similar answer right.
        <div className="mt-3 ml-auto max-w-xl space-y-2">
          <label htmlFor={`teach-${questionId}`} className="block text-body font-medium text-[var(--color-text)]">
            Teach it what&apos;s right
          </label>
          {taught ? (
            <EdgeRow tone="released" className="space-y-1">
              <p className="text-body leading-relaxed text-[var(--color-text)]">&ldquo;{taught}&rdquo;</p>
              <p className="text-body text-[var(--color-text-muted)]">
                From now on this goes to the AI with similar questions in this library, and the answer says when it used it.
              </p>
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                <button type="button" onClick={() => { setTeach(taught); setTaught(null); }} className={LINK}>Change it</button>
                <button type="button" onClick={() => void rate(-1)} className={LINK}>Take it back</button>
              </span>
            </EdgeRow>
          ) : (
            <>
              <textarea id={`teach-${questionId}`} value={teach} onChange={(e) => setTeach(e.target.value)} rows={2} maxLength={1000}
                placeholder="e.g. For Class 600 flanges it's a spiral-wound gasket (the gasket table in the flange standard), not a sheet gasket"
                className="ui-field block w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-reading leading-6 text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] min-h-11 resize-y" />
              <div className="flex items-center justify-end gap-3 flex-wrap">
                <span className="mr-auto text-body text-[var(--color-text-muted)]">Your words go to the AI with similar questions. The documents still decide.</span>
                <Button variant="secondary" size="sm" loading={teaching} disabled={!teach.trim()} onClick={() => void sendTeach()}>Teach it</Button>
              </div>
            </>
          )}
        </div>
      )}
      {testing && activeOrgId && question && (
        <Modal onClose={() => setTesting(false)} size="lg">
          <ModalHeader icon={FlaskConical} title="Make this a test case" onClose={() => setTesting(false)} />
          <div className="p-5 overflow-y-auto">
            <AnswerTestEditor
              initial={{ question, expect: {}, tags: [], sourceQuestionId: questionId }}
              citations={citations ?? []}
              onCancel={() => setTesting(false)}
              onSave={async (d) => {
                const { saveAnswerTest } = await import("@/lib/knowledge");
                await saveAnswerTest(activeOrgId, null, { question: d.question, expect: d.expect, tags: d.tags, notes: d.notes, sourceQuestionId: questionId });
                setTesting(false); setTestSaved(true);
              }}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Sources as quiet rows: a library passage opens in place (its quote, and
 *  the page one tap further); a web source or past job is a link. */
export function CitationChips({ citations, onOpen }: {
  citations: KnowledgeCitation[];
  onOpen: (c: KnowledgeCitation) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="mt-5">
      <div className="flex items-center gap-2 pb-2">
        <span className="font-display text-section font-semibold text-[var(--color-text)]">Sources</span>
        <span className={COUNT}>{citations.length}</span>
      </div>
      <ol className="grid gap-1">
        {citations.map((c) => c.url?.startsWith("/") ? (
          // A past job → its project.
          <li key={c.n}>
            <a href={c.url} title={c.quote ?? c.title} className="group flex items-center gap-3 py-2.5">
              <span className={NUM}>{c.n}</span>
              <span className="min-w-0 flex-1 truncate text-reading font-medium text-[var(--color-accent-text)] group-hover:underline underline-offset-2">{(c.title ?? "Past job").slice(0, 60)}</span>
              <ChevronRight className="w-4 h-4 text-[var(--color-text-faint)] shrink-0" />
            </a>
          </li>
        ) : c.url ? (
          // Internet citation → the web source itself.
          <li key={c.n}>
            <a href={c.url} target="_blank" rel="noopener noreferrer" title={c.url} className="group flex items-center gap-3 py-2.5">
              <span className={NUM}>{c.n}</span>
              <span className="min-w-0 flex-1">
                <span className="ui-id block truncate text-reading group-hover:underline">{c.title ?? c.url}</span>
                <span className="block truncate text-body text-[var(--color-text-muted)]">{(() => { try { return new URL(c.url ?? "").hostname.replace(/^www\./, ""); } catch { return c.url ?? ""; } })()}</span>
              </span>
              <ExternalLink className="w-4 h-4 text-[var(--color-text-faint)] shrink-0" />
            </a>
          </li>
        ) : (
          // Library citation → its verbatim passage, and the page itself.
          <li key={c.n}>
            <details className="group">
              <summary className="flex items-center gap-3 py-2.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                <span className={NUM}>{c.n}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-3 min-w-0">
                    <span className="ui-id min-w-0 flex-1 truncate text-reading">{(c.documentName ?? "Document").replace(/\.pdf$/i, "")}</span>
                    <span className="shrink-0 ui-pill !h-[22px] !px-2 font-display tabular-nums">p. {c.page}</span>
                  </span>
                  {c.section && <span className="block truncate text-body text-[var(--color-text-muted)]">{c.section.slice(0, 60)}</span>}
                </span>
                <ChevronDown className="w-4 h-4 text-[var(--color-text-faint)] shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="pb-3 pl-9 space-y-2">
                {c.quote ? (
                  <blockquote className="border-l-2 border-[color-mix(in_oklab,var(--color-complement)_70%,var(--color-border-strong))] pl-3 py-0.5 text-body leading-relaxed text-[var(--color-text)] whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {c.quote}
                  </blockquote>
                ) : (
                  <p className="text-body text-[var(--color-text-muted)]">The passage text wasn&apos;t stored for this older answer. Open the page to read it.</p>
                )}
                <button onClick={() => onOpen(c)} className={LINK}>
                  <ExternalLink className="w-3.5 h-3.5" /> Open page {c.page}, passage highlighted
                </button>
              </div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}


// ── While the answer is being written ────────────────────────────────────────
//
// The app's own way of showing the work: the AI's mark (the spectacle
// blind) swinging, what it is doing in words ("Reading the pages") and the
// real pipeline as a process line, each stage a node on a pipe: done
// stages fill, and the pipe into the stage at work carries a flow, like
// flow on the site map. Then the answer in the final card's own shape: the
// answer line as it arrives, and the steps as the same folded rows the
// finished answer has, each counting its points as they are written, the
// row being written showing its words under it. Nothing jumps when the
// answer lands: the rows are already where they will be.

const STAGES = [
  { label: "Reading the question", short: "Question", match: /starting|attachment|search queries|reading all|attached earlier/i },
  { label: "Searching the library", short: "Search", match: /searching the library|nothing matched|rewriting the search/i },
  { label: "Following references", short: "References", match: /reviewing|chasing/i },
  { label: "Reading the pages", short: "Pages", match: /printed page|fetched page|reading \d/i },
  { label: "Writing the answer", short: "Answer", match: /composing|answering/i },
  { label: "Attaching proof", short: "Proof", match: /$^/ },
];

const EVIDENCE_SPLIT = /\n\s*(?:#{1,4}\s*)?\*{0,2}Evidence:?\*{0,2}:?\s*(?:\n|$)/i;

function Shimmer({ className }: { className: string }) {
  const round = /\brounded-/.test(className) ? "" : "rounded-md";
  return (
    <div aria-hidden
      className={`${round} bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-border)_50%,var(--color-surface-2)_100%)] bg-[length:200%_100%] motion-safe:animate-[shimmer_1.8s_linear_infinite] ${className}`} />
  );
}

/** The end of the words written so far. */
function Caret() {
  return <span aria-hidden className="inline-block w-[2px] h-[1.05em] ml-0.5 -mb-[0.15em] rounded-full bg-[var(--color-main)] motion-safe:animate-pulse" />;
}

/** The words of the line being written, without its markup; null for a
 *  line the card doesn't show as words (a label, "Answering for:", the
 *  mode, a note for the app) or one too short to tell yet. */
function liveWords(line: string): string | null {
  const t = line.trim();
  if (!t) return null;
  const bare = t.replace(/^[-*•]\s*/, "").replace(/^\*+/, "");
  if (/^(answering for|mode|heading toward|use this|one question|evidence|options?)\b/i.test(bare)) return null;
  // "**Why:**", "**Before you act:**" become headings, not words.
  if (/^\*\*[^*]{0,40}(\*\*)?:?$/.test(t) && !/\*\*answer/i.test(t)) return null;
  const words = t
    .replace(/^#{1,4}\s*/, "").replace(/^[-*•!]\s+/, "")
    .replace(/^\**\s*answer:?\**:?\s*/i, "")
    .replace(/\*\*/g, "").replace(/`/g, "")
    .replace(/\[(?:\d+|A\d+)(?:\]\[(?:\d+|A\d+))*\]?/g, "").replace(/\s{2,}/g, " ")
    .trim();
  return words || null;
}

/** The pipeline as a process line: one node per stage on a pipe. */
function AnswerFlow({ stage }: { stage: number }) {
  return (
    <ol aria-hidden className="grid grid-cols-6 max-w-xl">
      {STAGES.map((s, i) => (
        <li key={s.label} className="relative min-w-0 flex flex-col items-center">
          {i > 0 && (
            <span className={`answer-pipe absolute top-[5px] right-1/2 w-full h-[2px] ${i < stage ? "is-done" : i === stage ? "is-flowing" : ""}`} />
          )}
          <span className={`relative z-[1] w-3 h-3 rounded-full border-2 transition-colors duration-300 motion-reduce:transition-none ${i < stage
            ? "border-[var(--color-main)] bg-[var(--color-main)]"
            : i === stage ? "border-[var(--color-main)] bg-[var(--color-surface)]"
            : "border-[var(--color-border-strong)] bg-[var(--color-surface)]"}`} />
          <span className={`mt-1.5 max-w-full truncate text-caption leading-tight max-[459px]:hidden ${i <= stage ? "text-[var(--color-text)]" : "text-[var(--color-text-faint)]"} ${i === stage ? "font-semibold" : ""}`}>
            {s.short}
          </span>
        </li>
      ))}
    </ol>
  );
}

function StageStatus({ stage, status }: { stage: number; status: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const extra = status && !STAGES[stage].label.toLowerCase().startsWith(status.toLowerCase().slice(0, 12)) ? status : null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5 min-w-0 text-body" role="status" aria-live="polite">
        {/* On a phone the mark is here; wider, it sits beside the answer. */}
        <AiMark size={24} thinking className="sm:hidden" />
        <span className="font-medium text-[var(--color-text)] shrink-0">{STAGES[stage].label}</span>
        {extra && <span className="min-w-0 truncate text-[var(--color-text-muted)] max-sm:hidden">{extra}</span>}
        <span className="ml-auto shrink-0 tabular-nums text-[var(--color-text-muted)]">{elapsed}s</span>
      </div>
      <AnswerFlow stage={stage} />
    </div>
  );
}

/** The answer, filling in as it streams. `draft` is the raw streamed text:
 *  complete lines settle into the card; the line being written shows its
 *  words as they arrive. */
export function StreamingAnswer({ status, draft }: { status: string; draft: string }) {
  const [body, ...afterEvidence] = draft.split(EVIDENCE_SPLIT);
  const inEvidence = afterEvidence.length > 0;
  const cut = body.lastIndexOf("\n") + 1;
  const complete = inEvidence ? body : body.slice(0, cut);
  const live = inEvidence ? null : liveWords(body.slice(cut));
  const meta = extractAnswerMeta(complete);
  const mode = meta.mode;
  const parts = structureAnswer(parseAnswerBlocks(meta.answer), mode);
  const heroV = parts.hero !== null ? splitVerdict(parts.hero) : null;

  const statusStage = STAGES.findIndex((s) => s.match.test(status));
  const stage = inEvidence ? 5 : heroV || live ? 4 : Math.max(0, statusStage);
  const inline = (text: string) => <InlineAnswer text={text} citations={[]} onCite={() => undefined} />;
  const reveal = { animation: "rise 0.25s var(--ease-fluid) backwards" } as React.CSSProperties;
  const points = (list: AnswerBlock[]) => list.filter((b) => b.type !== "label").length;

  // The same rows, in the same order and words, as the finished answer.
  const steps: Array<{ id: StepId; title: string; count: number; must?: number }> = [
    { id: "why" as const, title: mode === "compliance" ? "Findings" : "Why", count: points(parts.why) },
    { id: "trail" as const, title: "Engineering trail", count: points(parts.trail) },
    { id: "ties" as const, title: "How it ties together", count: points(parts.ties) },
    { id: "before" as const, title: mode === "compliance" ? "Required corrections" : "Before you act", count: points(parts.before), must: parts.before.filter((b) => b.type === "important").length },
    { id: "watch" as const, title: "Watch out for", count: points(parts.dontMiss) },
    { id: "extra" as const, title: "Extra knowledge", count: points(parts.extra) },
    { id: "more" as const, title: "More", count: points(parts.more) },
  ].filter((st) => st.count > 0);
  // The model writes the steps in order: the last one with points is the
  // one being written.
  const writing = heroV && live ? steps[steps.length - 1]?.id ?? null : null;
  const modeLabel = mode ? MODES.find((m) => m.id === mode)?.label ?? null : null;

  return (
    <article className="@container space-y-5" aria-busy="true" aria-label="The answer is being written">
      <StageStatus stage={stage} status={status} />

      {/* The finished answer's columns from the first moment, so nothing
          moves sideways when the answer lands. */}
      <div className="grid @min-[760px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5 @min-[760px]:pr-8">
            {modeLabel && <span className={LABEL} style={reveal}>{modeLabel}</span>}

            {/* The answer's card from the start: a faint outline of the
                answer, then its words as they come, then the answer; the
                finished answer lands on this same card. */}
            <div className={`${HERO_CARD} space-y-4`}>
              {heroV
                ? <div style={reveal}><DirectAnswer verdict={heroV.verdict} length={plainLength(heroV.text)}>{inline(heroV.verdict ? capFirst(heroV.text) : heroV.text)}</DirectAnswer></div>
                : live ? <p className={HERO_LONG}>{live}<Caret /></p>
                : (
                  <div className="space-y-2.5" aria-hidden>
                    <Shimmer className="h-5 w-11/12" />
                    <Shimmer className="h-5 w-2/3" />
                  </div>
                )}
              {meta.answeringFor.length > 0 && <div style={reveal}><AnsweringFor chips={meta.answeringFor} /></div>}
            </div>

            {heroV && (steps.length > 0 || live) && (
              <section aria-label="The steps">
                <div className="pb-1"><span className={LABEL}>The steps</span></div>
                <div className="border-b border-[var(--color-border)]">
                  {steps.map((st) => (
                    <div key={st.id} style={reveal} className="border-t border-[var(--color-border)]">
                      {/* The finished row's own height (StepFold's summary), so the steps
                          don't each drop 12 px when the answer lands. */}
                      <div className="flex items-center gap-2 min-h-11 py-1.5">
                        <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
                        <span className="min-w-0 truncate text-reading font-medium text-[var(--color-text)]">{st.title}</span>
                        <span className="ml-auto shrink-0 inline-flex items-center gap-2">
                          {!!st.must && <span className="ui-pill is-warn !h-6">{st.must} must{st.must === 1 ? "" : "s"}</span>}
                          {st.id === "watch" && <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-overdue)]" />}
                          <span className={COUNT}>{st.count}</span>
                        </span>
                      </div>
                      {writing === st.id && (
                        <p className="pl-6 pb-1.5 text-body leading-relaxed text-[var(--color-text-muted)] line-clamp-2">{live}<Caret /></p>
                      )}
                    </div>
                  ))}
                  {/* Words before the first step lands (or between the answer
                      and the steps) show here, so nothing is written unseen. */}
                  {live && !writing && (
                    <p className="border-t border-[var(--color-border)] py-3 pl-6 text-body leading-relaxed text-[var(--color-text-muted)] line-clamp-2">{live}<Caret /></p>
                  )}
                </div>
              </section>
            )}
          </div>

          {heroV && (
            <aside aria-label="Sources"
              className="min-w-0 mt-8 pt-6 border-t border-[var(--color-border)] @min-[760px]:mt-0 @min-[760px]:pt-0 @min-[760px]:border-t-0 @min-[760px]:pl-8 @min-[760px]:border-l">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h3 className="font-display text-section font-semibold text-[var(--color-text)]">Sources</h3>
                <span className="text-body text-[var(--color-text-muted)] text-right">
                  {inEvidence ? "Marking the exact words on each page" : "They arrive with the answer"}
                </span>
              </div>
              <ol className="grid gap-2" aria-hidden>
                {[0, 1].map((i) => (
                  <li key={i} className="p-3 flex items-start gap-3 rounded-xl border border-[var(--color-border)]">
                    <Shimmer className="w-10 h-12 rounded-lg" />
                    <div className="flex-1 space-y-2 pt-1"><Shimmer className="h-4 w-4/5" /><Shimmer className="h-3 w-2/5" /></div>
                  </li>
                ))}
              </ol>
            </aside>
          )}
      </div>
    </article>
  );
}
