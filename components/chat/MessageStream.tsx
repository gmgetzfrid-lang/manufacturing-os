"use client";

// MessageStream — the conversation, scrolled the way people read answers:
//   • a new question is brought up to the top ONCE, and the answer writes
//     itself below it, into room kept for it (a screen's height), so the
//     page never has to move while the words arrive;
//   • nothing scrolls on its own after that: the reader can scroll up to
//     earlier answers while one is being written, and is never pulled back
//     (Dec 9: "the typing on the screen jitters the screen and wont let me
//     scroll to answers above"). Following every word to the bottom was
//     the jitter, and it fought anyone who scrolled less than 80 px;
//   • when the answer lands it keeps that room, so nothing jumps; a
//     "Latest" pill shows when the end is out of sight.

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStreamDraft } from "./streamDraft";
import { glide } from "@/lib/motion";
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

/** The conversation as blocks: each question with the answers after it
 *  (anything before the first question is a block of its own). */
export function turnGroups<T extends { role: string }>(messages: T[]): T[][] {
  const groups: T[][] = [];
  for (const m of messages) {
    if (m.role === "user" || groups.length === 0) groups.push([m]);
    else groups[groups.length - 1].push(m);
  }
  return groups;
}

export interface StreamingState {
  status: string;
  /** The question being answered — rendered as a pending user bubble. */
  question: string;
  attachmentsCount: number;
}

/** The answer being written: the only piece that listens to its words as
 *  they arrive (components/chat/streamDraft), so nothing else redraws. */
function LiveAnswer({ status }: { status: string }) {
  const draft = useStreamDraft();
  return <StreamingAnswer status={status} draft={draft} />;
}

export default function MessageStream({
  messages, streaming, scope, renderUser, renderAssistant, onExample, emptyNote, loading = false, aiKey = "unknown", place = 0,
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
  /** Goes up when the person opens another conversation or starts a new
   *  one: the room kept under the last question belongs to the one left. */
  place?: number;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const lastAssistantId = useRef<string | null>(null);
  const wasStreaming = useRef(false);
  const streamRef = useRef<HTMLDivElement>(null);
  /** Room kept under the question being answered: the screen's height less
   *  the question above it. The last answer keeps it once it lands. */
  const [room, setRoom] = useState(0);
  const [seenPlace, setSeenPlace] = useState(place);
  if (place !== seenPlace) { setSeenPlace(place); setRoom(0); }

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(gap < 80);
  }, []);

  // A new question: keep a screen's room under it and bring it to the top,
  // once. Keyed on the question alone; the streamed words never move the
  // page.
  const activeQuestion = streaming?.question ?? null;
  useLayoutEffect(() => {
    if (!activeQuestion) return;
    const el = scrollerRef.current;
    if (!el) return;
    setRoom(Math.max(0, el.clientHeight - 140));
    wasStreaming.current = true;
  }, [activeQuestion]);
  useEffect(() => {
    if (!activeQuestion || room === 0) return;
    const el = scrollerRef.current, node = streamRef.current;
    if (!el || !node) return;
    // The question bubble sits just above the answer being written.
    el.scrollTo({ top: Math.max(0, node.offsetTop - 120), behavior: glide() });
  }, [activeQuestion, room]);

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
    // The answer keeps the room it was written into (the last turn keeps
    // `room`), so the page doesn't jump when the words become the answer
    // card. Only if the reader is still at the answer is its start brought
    // into view.
    const el = scrollerRef.current;
    const node = el?.querySelector<HTMLElement>(`[data-turn="${last.id}"]`);
    if (!el || !node) return;
    const top = node.offsetTop - 120;
    const near = Math.abs(el.scrollTop - top) < el.clientHeight;
    if (near) el.scrollTo({ top: Math.max(0, top), behavior: glide() });
  }, [messages]);

  const jump = () => {
    const el = scrollerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: glide() });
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
              {/* Each question with its answers is one block, so the
                  question's pinned copy stays only while its own answer is
                  on the screen: two never pile up at the top. (No position
                  on the block: answers are placed by their offsetTop.) */}
              {turnGroups(messages).map((group, gi, groups) => (
                <div key={group[0].id} className="space-y-2">
                  {group.map((m) => {
                    const isLast = m === messages[messages.length - 1] && !streaming;
                    return m.role === "user" ? (
                      <React.Fragment key={m.id}>{renderUser(m)}</React.Fragment>
                    ) : (
                      <div key={m.id} data-turn={m.id} className="pb-6 sm:grid sm:grid-cols-[2rem_minmax(0,1fr)] sm:gap-3 sm:content-start"
                        style={isLast && room > 0 ? { minHeight: room } : undefined}>
                        {/* The AI's face beside its answer (a phone keeps the width). */}
                        <AiMark size={28} className="max-sm:hidden mt-0.5" />
                        <div className="min-w-0">{renderAssistant(m, isLast)}</div>
                      </div>
                    );
                  })}
                  {streaming && gi === groups.length - 1 && (
                    <div ref={streamRef} className="pb-6 sm:grid sm:grid-cols-[2rem_minmax(0,1fr)] sm:gap-3 sm:content-start"
                      style={room > 0 ? { minHeight: room } : undefined}>
                      <AiMark size={28} thinking className="max-sm:hidden mt-0.5" />
                      {/* Typing while it works; then the answer's words as they
                          arrive, in the answer card's own shape. */}
                      <div className="min-w-0"><LiveAnswer status={streaming.status} /></div>
                    </div>
                  )}
                </div>
              ))}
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
