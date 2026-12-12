"use client";

// AskControls — the controls under every question box, the same everywhere
// someone can ask (the chat, a library's page, the dashboard card):
//
//   Sources ▾  where answers come from — a library (with "also search the
//              web" inside it), system tools, or the internet only
//   Answer ▾   how to answer — its shape (Auto, Direct, Compliance,
//              Deviation, Explore) and the Reasoning Skills that ride on
//              this question, each switchable, with what it does
//   SkillHint  as you type, which skills will kick in for this question
//   Context    after an answer: how full the AI's reading window was, and
//              what filled it (your files, library pages, instructions,
//              this conversation)
//
// Skills are the workspace's own (Skill Library); picking here changes only
// this question. Leaving them alone keeps the workspace's defaults.

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Globe, LayoutList, ListChecks, SlidersHorizontal, Check, BookOpen, Bot, Wand2 } from "lucide-react";
import { ANSWER_MODES, AUTO_MODE_HINT, type AnswerMode } from "@/lib/answerModes";
import { skillFits } from "@/lib/answerSkillsData";
import type { AnswerSkill } from "@/lib/answerSkills";
import type { KnowledgeLibrary, AnswerContext } from "@/lib/knowledge";
import { ProgressRing } from "@/components/ui/Rings";
import { Modal, isPhone } from "@/components/ui/Modal";
import type { ChatScope } from "@/lib/chatClient";

/** The workspace's skills this member can see (built-ins seeded on first
 *  use). The list is shared by every piece that asks (lib/answerSkills), so
 *  a screen with the menu, the hint and the count reads it once. */
export function useAnswerSkills(orgId: string | null): AnswerSkill[] | null {
  const [got, setGot] = useState<{ org: string; list: AnswerSkill[] } | null>(null);
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void import("@/lib/answerSkills")
      .then((m) => m.answerSkillsShared(orgId))
      .catch((e: unknown) => { console.warn("[skills] list failed", e); return [] as AnswerSkill[]; })
      .then((list) => { if (!cancelled) setGot({ org: orgId, list }); });
    return () => { cancelled = true; };
  }, [orgId]);
  return got && got.org === orgId ? got.list : null;
}

/** Ids on for this question: the picked set, else the workspace's enabled. */
export const skillsOn = (skills: AnswerSkill[] | null, picked: string[] | null) =>
  picked ?? (skills ?? []).filter((s) => s.enabled).map((s) => s.id);

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone the menu is the app's sheet, which closes itself (its
    // backdrop, its handle, Escape).
    if (!open || isPhone()) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open, close]);
  return ref;
}

/** A menu button under the question box: a white, ruled secondary button. */
const pill = "ui-hit h-8 inline-flex items-center gap-1.5 px-2.5 rounded-md text-body font-medium whitespace-nowrap border transition-colors";

// ─── Sources ─────────────────────────────────────────────────────────

export function SourcesMenu({ scope, libraryId, libraries, onScopeChange, scopeLocked, webOn, onToggleWeb, fixedLibrary, librariesOnly, down }: {
  scope: ChatScope;
  libraryId: string | null;
  libraries: KnowledgeLibrary[];
  onScopeChange?: (scope: ChatScope, libraryId: string | null) => void;
  scopeLocked?: boolean;
  webOn: boolean;
  onToggleWeb: () => void;
  /** Asking from a library's own page: the library is fixed; only web toggles. */
  fixedLibrary?: string;
  /** Libraries (and web) only — no system tools or internet-only. */
  librariesOnly?: boolean;
  /** Open below the button (for controls at the top of a card). */
  down?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const libName = fixedLibrary ?? (scope !== "tools" ? libraries.find((l) => l.id === libraryId)?.name ?? "Pick a library" : null);
  const label = scope === "tools" ? "System tools" : scope === "internet" ? "Internet only" : `${libName}${webOn ? " + web" : ""}`;
  const Icon = scope === "tools" ? Bot : scope === "internet" ? Globe : BookOpen;
  const tone = "border-[var(--color-border-strong)] text-[var(--color-text)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)]";
  return (
    // Shrinks first on a narrow phone (the name truncates) so Send stays in sight.
    <div ref={ref} className="relative min-w-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
        title={`Where answers come from: ${label}`} aria-label={`Where answers come from: ${label}`}
        className={`${pill} max-w-full min-[360px]:max-w-[min(100%,136px)] sm:max-w-[min(100%,280px)] @max-[22rem]/tools:px-2 @max-[22rem]/tools:gap-1 ${tone}`}>
        {/* A narrow row (a 320 px phone) keeps the book and the arrow; the
            name is in the menu and under the chat's title. */}
        <Icon className="w-3.5 h-3.5 shrink-0" /> <span className="truncate @max-[22rem]/tools:hidden">{label}</span>
        {webOn && scope === "library" && <Globe className="w-3 h-3 shrink-0" />}
        {/* On a narrow row the globe stands in for the arrow, so "web on"
            costs no width (the row is full at 320 px). */}
        <ChevronDown className={`w-3 h-3 shrink-0 opacity-70 ${webOn && scope === "library" ? "@max-[22rem]/tools:hidden" : ""}`} />
      </button>
      <Pop open={open} onClose={() => setOpen(false)} label="Where answers come from" className={`absolute left-0 ${down ? "top-10" : "bottom-10"} z-50 w-80 max-w-[90vw] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float ui-float-in p-1.5`}>
          <Head>Where answers come from</Head>
          {scopeLocked && <div className="px-2 pb-1 text-body text-[var(--color-text-muted)]">Picking another source starts a new conversation</div>}
          {fixedLibrary ? (
            <Item active label={fixedLibrary} sub="This library's documents, cited to the page" icon={BookOpen} />
          ) : (
            <div className="max-h-44 overflow-y-auto">
              {libraries.map((l) => (
                <Item key={l.id} active={scope === "library" && libraryId === l.id} icon={BookOpen} label={l.name}
                  sub={`${l.documentCount ?? 0} documents, cited to the page`}
                  onClick={() => { setOpen(false); onScopeChange?.("library", l.id); }} />
              ))}
            </div>
          )}
          {scope === "library" && (
            <button type="button" onClick={onToggleWeb} role="menuitemcheckbox" aria-checked={webOn}
              className="mt-1 w-full flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--color-surface-2)]">
              <Toggle on={webOn} />
              <span className="min-w-0">
                <span className="block text-body font-medium text-[var(--color-text)]">Also search the web</span>
                <span className="block text-caption text-[var(--color-text-muted)]">Your documents first, they govern. Every web statement links to its page.</span>
              </span>
            </button>
          )}
          {!fixedLibrary && !librariesOnly && onScopeChange && (
            <>
              <div className="my-1 h-px bg-[var(--color-border)]" />
              <Item active={scope === "tools"} icon={Bot} label="System tools" sub="Documents, equipment, audit history, P&ID traces"
                onClick={() => { setOpen(false); onScopeChange("tools", null); }} />
              <Item active={scope === "internet"} icon={Globe} label="Internet only" sub="Web and general knowledge, not your documents"
                onClick={() => { setOpen(false); onScopeChange("internet", libraryId ?? libraries[0]?.id ?? null); }} />
            </>
          )}
      </Pop>
    </div>
  );
}

// ─── Answer: shape + skills ──────────────────────────────────────────

export function AnswerMenu({ answerMode, onAnswerMode, skills, picked, onPick, question, instructionCount, onOpenInstructions, down }: {
  answerMode: AnswerMode | null;
  onAnswerMode: (m: AnswerMode | null) => void;
  skills: AnswerSkill[] | null;
  /** Skills picked for this question; null = the workspace's defaults. */
  picked: string[] | null;
  onPick: (ids: string[] | null) => void;
  question: string;
  instructionCount?: number;
  onOpenInstructions?: () => void;
  down?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const on = skillsOn(skills, picked);
  const modeLabel = answerMode ? ANSWER_MODES.find((m) => m.id === answerMode)?.label ?? "Auto" : "Auto";
  const toggle = (id: string) => onPick(on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
        title="How to answer: the answer's shape and the skills it uses"
        className={`${pill} @max-[22rem]/tools:px-2 @max-[22rem]/tools:gap-1 border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] ${answerMode || picked ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
        {/* On a 320 px phone the word goes (the source's name needs the room). */}
        <LayoutList aria-hidden className="w-3.5 h-3.5" /> <span className="max-[359px]:sr-only">{modeLabel}</span><span className="max-sm:hidden @max-[40rem]/tools:hidden"> · {on.length} skill{on.length === 1 ? "" : "s"}</span> <ChevronDown className="w-3 h-3" />
      </button>
      <Pop open={open} onClose={() => setOpen(false)} label="How to answer" className={`absolute ${down ? "right-0 top-10" : "left-0 bottom-10"} z-50 w-[22rem] max-w-[90vw] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float ui-float-in p-1.5 max-h-[70vh] overflow-y-auto`}>
          <Head>Shape of the answer</Head>
          {[{ id: null as AnswerMode | null, label: "Auto", hint: AUTO_MODE_HINT }, ...ANSWER_MODES].map((m) => (
            <button key={m.id ?? "auto"} type="button" role="menuitemradio" aria-checked={answerMode === m.id}
              onClick={() => onAnswerMode(m.id)}
              className={`w-full text-left px-2 py-1.5 pointer-coarse:min-h-11 rounded-md flex items-start gap-2 hover:bg-[var(--color-surface-2)] ${answerMode === m.id ? "bg-[var(--color-surface-2)]" : ""}`}>
              <span className="w-3.5 mt-0.5 shrink-0">{answerMode === m.id && <Check className="w-3.5 h-3.5 text-[var(--color-text)]" />}</span>
              <span className="min-w-0"><span className="block text-body font-medium text-[var(--color-text)]">{m.label}</span>
                <span className="block text-caption text-[var(--color-text-muted)]">{m.hint}</span></span>
            </button>
          ))}
          <div className="my-1.5 h-px bg-[var(--color-border)]" />
          <div className="flex items-center justify-between pr-1">
            <Head>Skills for this question</Head>
            {picked && <button type="button" onClick={() => onPick(null)} className="inline-flex items-center pointer-coarse:min-h-11 text-body text-[var(--color-accent-text)] hover:underline">Back to workspace defaults</button>}
          </div>
          <div className="px-2 pb-1 text-caption text-[var(--color-text-muted)]">A skill applies itself when the question fits what you typed.</div>
          {skills === null && <div className="px-2 py-1.5 text-caption text-[var(--color-text-muted)]">Loading skills…</div>}
          {[...(skills ?? [])].sort((a, b) => Number(skillFits(b, question)) - Number(skillFits(a, question))).map((s) => {
            const fits = skillFits(s, question);
            return (
              <button key={s.id} type="button" role="menuitemcheckbox" aria-checked={on.includes(s.id)} onClick={() => toggle(s.id)}
                className="w-full text-left px-2 py-1.5 rounded-md flex items-start gap-2 hover:bg-[var(--color-surface-2)]">
                <Toggle on={on.includes(s.id)} />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-body font-medium text-[var(--color-text)]">
                    {s.name}
                    {fits && <span className="inline-flex items-center gap-1 text-caption font-medium text-[var(--color-text)]"><span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-released)]" />Fits</span>}
                    {s.visibility === "private" && <span className="text-caption font-normal text-[var(--color-text-muted)]">Yours</span>}
                  </span>
                  {s.description && <span className="block text-caption text-[var(--color-text-muted)] line-clamp-2">{s.description}</span>}
                </span>
              </button>
            );
          })}
          <div className="my-1.5 h-px bg-[var(--color-border)]" />
          <div className="flex items-center justify-between gap-2 px-2 py-1 text-body">
            <Link href="/intelligence/skills" className="inline-flex items-center gap-1 pointer-coarse:min-h-11 text-[var(--color-accent-text)] hover:underline"><Wand2 className="w-3.5 h-3.5" /> Write your own skill</Link>
            {onOpenInstructions && (
              <button type="button" onClick={() => { setOpen(false); onOpenInstructions(); }} className="inline-flex items-center gap-1 pointer-coarse:min-h-11 text-[var(--color-accent-text)] hover:underline">
                <SlidersHorizontal className="w-3.5 h-3.5" /> Instructions{instructionCount ? ` (${instructionCount})` : ""}
              </button>
            )}
          </div>
      </Pop>
    </div>
  );
}

/** As you type: which skills will kick in, so their help is never a secret. */
export function SkillHint({ skills, picked, question, answerMode }: { skills: AnswerSkill[] | null; picked: string[] | null; question: string; answerMode?: AnswerMode | null }) {
  const on = new Set(skillsOn(skills, picked));
  const fit = (skills ?? []).filter((s) => on.has(s.id) && skillFits(s, question));
  const off = (skills ?? []).filter((s) => !on.has(s.id) && skillFits(s, question));
  if (fit.length === 0 && off.length === 0 && !answerMode) return null;
  return (
    <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-caption text-[var(--color-text-muted)]">
      {fit.length > 0 && <span className="inline-flex items-center gap-1"><ListChecks aria-hidden className="w-3 h-3" /> Will apply: {fit.map((s) => <b key={s.id} className="font-medium text-[var(--color-text)]">{s.name}</b>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ", ", x] : [x]), [])}</span>}
      {off.length > 0 && <span className="text-[var(--color-text-faint)]">Fits but switched off: {off.map((s) => s.name).join(", ")}</span>}
      {answerMode && <span>Shape: <b className="font-medium text-[var(--color-text)]">{ANSWER_MODES.find((m) => m.id === answerMode)?.label}</b></span>}
    </div>
  );
}

// ─── Context window ──────────────────────────────────────────────────

const kTokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M`
  : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** How much of what the AI can read at once the last answer used, as a
 *  small ring; tapped, what filled it. Each question reads the library
 *  afresh, so it doesn't fill up as a conversation goes on: only the
 *  conversation part grows, and only the last few turns ride along. */
export function ContextGauge({ context, down }: { context: AnswerContext; down?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const share = Math.min(1, context.used / Math.max(1, context.limit));
  const pct = Math.max(1, Math.round(share * 100));
  // The workspace's soft mark while there's room (as on the parts below);
  // a warning color only when it matters: amber past 60 %, red past 80 %.
  const tone = share >= 0.8 ? "var(--state-overdue)" : share >= 0.6 ? "var(--state-held)" : "var(--color-complement)";
  const parts = ([
    ["Your files", context.parts.files],
    ["Library pages", context.parts.library],
    ["Instructions and skills", context.parts.instructions],
    ["This conversation", context.parts.conversation],
  ] as const).filter(([, n]) => n > 0);
  const biggest = Math.max(1, ...parts.map(([, n]) => n));
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={open}
        title={`Context window: the last answer used ${pct}% of what the AI can read at once`}
        aria-label={`Context window: ${pct}% used on the last answer`}
        className="ui-hit h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 inline-flex items-center justify-center gap-1.5 px-1.5 rounded-md text-body font-medium tabular-nums text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
        <ProgressRing value={share} max={1} size={20} stroke={3} color={tone} label={`${pct}% of the context window used`}>{""}</ProgressRing>
        <span className="max-sm:hidden @max-[30rem]/tools:hidden">{pct}%</span>
      </button>
      <Pop open={open} onClose={() => setOpen(false)} label="Context window" dialog className={`absolute right-0 ${down ? "top-10" : "bottom-10"} z-50 w-[20rem] max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float ui-float-in p-3 space-y-2.5`}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-body font-semibold text-[var(--color-text)]">Context window</span>
            <span className="text-body tabular-nums text-[var(--color-text-muted)]">{kTokens(context.used)} of {kTokens(context.limit)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--color-surface-2)] overflow-hidden" aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${Math.max(2, share * 100)}%`, background: tone }} />
          </div>
          <p className="text-body leading-relaxed text-[var(--color-text-muted)]">
            The last answer used {pct}% of what the AI can read at once.
          </p>
          {parts.length > 0 && (
            <ul className="space-y-1.5">
              {parts.map(([label, n]) => (
                <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 items-center text-body">
                  <span className="text-[var(--color-text)]">{label}</span>
                  <span className="tabular-nums text-[var(--color-text-muted)]">{kTokens(n)}</span>
                  <span aria-hidden className="col-span-2 h-1 rounded-full bg-[var(--color-surface-2)] overflow-hidden">
                    <span className="block h-full rounded-full bg-[var(--color-complement)]" style={{ width: `${(n / biggest) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {context.parts.files > 0 && (
            <p className="text-body leading-relaxed text-[var(--color-text-muted)]">
              {context.filesCut
                ? "Part of a file was left out for length. The answer's \"Read your files\" tag says which part."
                : context.filesWhole
                  ? "Your files went to the AI whole: every page, pictures and tables included."
                  : "Your files went to the AI as words and page pictures, not whole."}
            </p>
          )}
          {share >= 0.6 && (
            <p className="text-body leading-relaxed text-[var(--color-text)]">
              Getting full. For a new topic, start a new chat so nothing old crowds out the pages.
            </p>
          )}
      </Pop>
    </div>
  );
}

/** One of the question box's menus: a popover from its button at the desk;
 *  on a phone the app's bottom sheet. A popover pinned to its button runs
 *  off a 320 px screen, and the chat can't scroll sideways to reach it. */
function Pop({ open, onClose, label, className, dialog = false, children }: {
  open: boolean; onClose: () => void; label: string; className: string;
  /** A panel to read (the context window), not a menu of choices. */
  dialog?: boolean;
  children: React.ReactNode;
}) {
  if (!open) return null;
  if (isPhone()) {
    return (
      <Modal onClose={onClose} size="sm" label={label}>
        <div className={`overflow-y-auto ${dialog ? "p-4 space-y-2.5" : "p-1.5"}`}>{children}</div>
      </Modal>
    );
  }
  return <div role={dialog ? "dialog" : undefined} aria-label={dialog ? label : undefined} className={className}>{children}</div>;
}

function Head({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pt-1 pb-0.5 text-body font-medium text-[var(--color-text-muted)]">{children}</div>;
}

function Toggle({ on }: { on: boolean }) {
  return (
    // On in the brand's "you are here" color, never a black switch (Dec 10).
    <span className={`mt-0.5 shrink-0 inline-flex w-7 h-4 rounded-full transition-colors ${on ? "bg-[var(--color-current)]" : "bg-[var(--color-border-strong)]"}`}>
      <span className={`m-0.5 w-3 h-3 rounded-full bg-[var(--color-surface)] transition-transform ${on ? "translate-x-3" : ""}`} />
    </span>
  );
}

function Item({ active, icon: Icon, label, sub, onClick }: {
  active: boolean; icon: React.ComponentType<{ className?: string }>; label: string; sub?: string; onClick?: () => void;
}) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={`w-full flex items-start gap-2.5 px-2 py-1.5 rounded-md text-left ${active ? "bg-[var(--color-accent-soft)]" : "hover:bg-[var(--color-surface-2)]"}`}>
      <span aria-hidden className={`ui-icon-tile is-sm ${active ? "is-solid" : ""}`}><Icon className="w-4 h-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-[var(--color-text)] truncate">{label}</span>
        {sub && <span className="block text-caption text-[var(--color-text-muted)] truncate">{sub}</span>}
      </span>
    </button>
  );
}
