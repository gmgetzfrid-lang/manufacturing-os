"use client";

// MessageStream — the conversation, scrolled the way people read answers:
//   • while a question runs, the thread stays put and a ghost turn shows the
//     live status line and the answer as it streams;
//   • when the answer lands, the START of it is brought into view (not the
//     footer), unless the reader has scrolled away — then a "latest" pill;
//   • auto-follow while pinned to the bottom, hands-off the moment you
//     scroll up.

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown, ArrowRight, Gauge, Wrench, CalendarClock, FileSearch, BookOpen, Waypoints, FolderSearch, Globe, Thermometer, KeyRound,
} from "lucide-react";
import { StreamingAnswer } from "@/components/knowledge/answer/AnswerExperience";
import type { ChatMessage, ChatScope } from "@/lib/chatClient";
import { EXAMPLES } from "./shared";
import AiMark from "./AiMark";
import { SkeletonText } from "@/components/ui/Skeleton";

/** A picture for each suggestion, in the order EXAMPLES lists them. */
const EXAMPLE_ICONS: Record<ChatScope, Array<typeof Gauge>> = {
  library: [Gauge, Wrench, CalendarClock],
  tools: [FileSearch, BookOpen, Waypoints, FolderSearch],
  internet: [Globe, Thermometer],
};

/** The one line under the greeting: what it reads, and that it shows where
 *  each answer came from. */
function readsLine(scope: ChatScope): string {
  if (scope === "library") return "It reads the documents in this library that are cleared for AI, and shows the page each answer came from.";
  if (scope === "tools") return "It looks up your documents, equipment and history, and shows where each answer came from. Changes are only proposed, never made on its own.";
  return "It answers from the web, not your controlled documents. Each statement links to where it came from.";
}

export interface StreamingState {
  status: string;
  draft: string;
  /** The question being answered — rendered as a pending user bubble. */
  question: string;
  attachmentsCount: number;
}

export default function MessageStream({
  messages, streaming, scope, renderUser, renderAssistant, onExample, emptyNote, loading = false, aiKey = "unknown",
}: {
  messages: ChatMessage[];
  streaming: StreamingState | null;
  scope: ChatScope;
  renderUser: (m: ChatMessage) => React.ReactNode;
  renderAssistant: (m: ChatMessage, isLast: boolean) => React.ReactNode;
  onExample: (q: string) => void;
  emptyNote?: string | null;
  /** A conversation is being opened: show that, not the empty state. */
  loading?: boolean;
  /** Whether this person has an AI key saved (questions run on it). */
  aiKey?: "ok" | "missing" | "unknown";
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const lastAssistantId = useRef<string | null>(null);
  const wasStreaming = useRef(false);

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(gap < 80);
  }, []);

  // A new question: go to the bottom so the pending turn is in view. Keyed
  // on the question alone — every streamed delta must NOT drag the reader
  // back down if they scrolled up to re-read.
  const activeQuestion = streaming?.question ?? null;
  useEffect(() => {
    if (!activeQuestion) return;
    const el = scrollerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    wasStreaming.current = true;
  }, [activeQuestion]);

  // Follow the stream only while pinned to the bottom.
  const draftLength = streaming?.draft.length ?? 0;
  const statusText = streaming?.status ?? "";
  useEffect(() => {
    if (!activeQuestion || !atBottom) return;
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [draftLength, statusText, activeQuestion, atBottom]);

  // Opening a long conversation lands at the top: measure once the turns
  // are in, so the "Latest" pill tells the truth without a first scroll.
  useEffect(() => {
    const raf = requestAnimationFrame(onScroll);
    return () => cancelAnimationFrame(raf);
  }, [messages.length, onScroll]);

  // The answer landed: anchor its START at the top of the viewport.
  useLayoutEffect(() => {
    const last = [...messages].reverse().find((m) => m.role === "assistant");
    if (!last || last.id === lastAssistantId.current) return;
    const fresh = wasStreaming.current;
    lastAssistantId.current = last.id;
    if (!fresh) return;
    wasStreaming.current = false;
    const el = scrollerRef.current;
    const node = el?.querySelector<HTMLElement>(`[data-turn="${last.id}"]`);
    if (!el || !node) return;
    // Leave room for the one-line question pill that pins above it.
    const top = node.offsetTop - 48;
    el.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [messages]);

  const jump = () => {
    const el = scrollerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const empty = messages.length === 0 && !streaming;

  return (
    <div className="relative flex-1 min-h-0">
      <div ref={scrollerRef} onScroll={onScroll} data-chat-scroller className="h-full overflow-y-auto px-4 sm:px-6">
        {/* Wide enough for the answer + proof columns side by side; the
            question bubble and prose still cap themselves narrower. */}
        <div className="mx-auto max-w-5xl pt-4 pb-6">
          {empty && loading ? (
            <div className="pt-6 max-w-3xl mx-auto"><SkeletonText lines={5} /></div>
          ) : empty ? (
            // The empty chat: the AI's face, one question, one line on what
            // it reads, then the questions it can start from as cards.
            <div className="pt-[4vh] sm:pt-[8vh] max-w-2xl mx-auto">
              <div className="flex flex-col items-center text-center animate-rise">
                <AiMark size={56} />
                <h2 className="mt-4 font-display text-title leading-tight font-semibold text-[var(--color-text)]">What do you need to know?</h2>
                <p className="mt-2 max-w-[46ch] text-reading leading-snug text-[var(--color-text-muted)]">{readsLine(scope)}</p>
              </div>
              {aiKey === "missing" ? (
                // No key: say what to do, once, with the way there.
                <div className="mt-6 flex items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] p-4 animate-rise">
                  <span aria-hidden className="grid place-items-center w-10 h-10 shrink-0 rounded-xl bg-[color-mix(in_srgb,var(--state-held)_15%,var(--color-surface))] text-[var(--state-held-text)]"><KeyRound className="w-[18px] h-[18px]" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-reading font-semibold text-[var(--color-text)]">Add your AI key to start asking</p>
                    <p className="mt-0.5 text-body text-[var(--color-text-muted)]">Questions run on your own key. Saving it takes a minute.</p>
                    <Link href="/intelligence/setup" className="ui-press mt-3 inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] shadow-[var(--shadow-control)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                      Open AI setup <ArrowRight aria-hidden className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              ) : emptyNote ? (
                <p className="mt-6 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-body text-[var(--color-text)] animate-rise">
                  <span className="ui-pill is-warn mr-2">Can&apos;t ask yet</span>{emptyNote}
                </p>
              ) : null}
              <h3 className="sr-only">Start from one of these</h3>
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2 ui-stagger">
                {EXAMPLES[scope].map((e, i) => {
                  const Icon = EXAMPLE_ICONS[scope][i] ?? ArrowRight;
                  return (
                    <button key={e} type="button" onClick={() => onExample(e)} disabled={!!emptyNote}
                      className="ui-spot ui-lift ui-press group flex items-start gap-3 min-h-11 p-3.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] text-left hover:border-[var(--color-border-strong)] disabled:opacity-60 disabled:pointer-events-none">
                      <span aria-hidden className="grid place-items-center w-9 h-9 shrink-0 rounded-lg bg-[color-mix(in_srgb,var(--color-main)_11%,var(--color-surface))] text-[var(--color-accent-text)]">
                        <Icon className="w-[18px] h-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1 pt-1.5 text-body leading-snug text-[var(--color-text)]">{e}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {messages.map((m, i) => {
                const isLast = i === messages.length - 1 && !streaming;
                return m.role === "user" ? (
                  <React.Fragment key={m.id}>{renderUser(m)}</React.Fragment>
                ) : (
                  <div key={m.id} data-turn={m.id} className="pb-6 animate-rise sm:grid sm:grid-cols-[2rem_minmax(0,1fr)] sm:gap-3">
                    {/* The AI's face beside its answer (a phone keeps the width). */}
                    <AiMark size={28} className="max-sm:hidden mt-0.5" />
                    <div className="min-w-0">{renderAssistant(m, isLast)}</div>
                  </div>
                );
              })}
              {streaming && (
                <div className="pb-6 animate-rise sm:grid sm:grid-cols-[2rem_minmax(0,1fr)] sm:gap-3">
                  <AiMark size={28} thinking className="max-sm:hidden mt-0.5" />
                  {/* Typing while it works; then the answer's words as they
                      arrive, in the answer card's own shape. */}
                  <div className="min-w-0"><StreamingAnswer status={streaming.status} draft={streaming.draft} /></div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {!atBottom && !empty && (
        <button onClick={jump}
          className="absolute left-1/2 -translate-x-1/2 bottom-3 inline-flex items-center gap-1.5 h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] ui-float hover:bg-[var(--color-surface-2)] transition-colors animate-pop">
          <ArrowDown className="w-3.5 h-3.5" /> Latest
        </button>
      )}
    </div>
  );
}
