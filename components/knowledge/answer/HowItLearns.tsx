"use client";

// How it learns — every way the team teaches the library's AI, in one
// place, with how much each has been used. Asked for Dec 10 ("i dont really
// understand how to train my system"): the loops existed (a thumbs-up
// steers retrieval, AI instructions, skills, answer tests) but nothing said
// so, and a thumbs-down's words went nowhere. Shown from under every answer
// (a modal) and on the Intelligence overview (a card); one piece for both.
//
// What it says is what the code does: the AI model is never retrained; it
// learns from what is listed here, kept in the workspace, and each can be
// seen and undone.

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, FlaskConical, GraduationCap, ListChecks, PenLine, ScrollText, ThumbsUp } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import { learningCounts } from "@/lib/knowledge";
import { countActiveInstructions } from "@/lib/aiInstructions";
import { useAnswerSkills } from "@/components/chat/AskControls";

type Counts = { right: number | null; taught: number | null; rules: number | null };

function useLearningCounts(orgId: string | null): Counts | null {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void Promise.all([
      learningCounts(orgId),
      countActiveInstructions(orgId, "knowledge").catch(() => null),
    ]).then(([lc, rules]) => { if (!cancelled) setCounts({ ...lc, rules }); });
    return () => { cancelled = true; };
  }, [orgId]);
  return counts;
}

const LINK = "inline-flex items-center gap-1 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2";

/** The ways it learns, as rows: what you do, what it then does, how much. */
export function HowItLearnsList({ compact = false }: { compact?: boolean }) {
  const { activeOrgId, activeRole } = useRole();
  const counts = useLearningCounts(activeOrgId ?? null);
  const skills = useAnswerSkills(activeOrgId ?? null);
  const isAdmin = activeRole === "Admin";
  const canTest = activeRole === "Admin" || activeRole === "DocCtrl";
  const skillsOn = skills === null ? null : skills.filter((s) => s.enabled).length;
  const n = (v: number | null | undefined, one: string, many: string) =>
    v === null || v === undefined ? null : `${v} ${v === 1 ? one : many}`;

  const rows: Array<{ icon: typeof ThumbsUp; title: string; body: string; count: string | null; link?: React.ReactNode }> = [
    {
      icon: ThumbsUp, title: "Mark an answer right",
      body: "Thumbs up under an answer. The pages it cited come first the next time anyone asks something similar.",
      count: n(counts?.right, "answer marked right", "answers marked right"),
    },
    {
      icon: PenLine, title: "Teach it what's right",
      body: "Thumbs down, then say what's right. From then on your words go to the AI with similar questions, and the answer says when it used them. The documents still decide.",
      count: n(counts?.taught, "correction", "corrections"),
    },
    {
      icon: ScrollText, title: "AI instructions",
      body: "Standing rules for every library answer, like \"always give the EP number\" or \"our site calls it the HDS unit\".",
      count: n(counts?.rules, "instruction on", "instructions on"),
      link: isAdmin ? <Link href="/admin/ai-instructions" className={LINK}>Open AI instructions</Link> : null,
    },
    {
      icon: ListChecks, title: "Reasoning skills",
      body: "How to think through a kind of question: a deviation, picking a material, a calculation. They apply themselves when a question fits.",
      count: n(skillsOn, "skill on", "skills on"),
      link: <Link href="/intelligence/skills" className={LINK}>Open the skill library</Link>,
    },
    {
      icon: FlaskConical, title: "Answer tests",
      body: canTest
        ? "Lock in what a right answer must say (Make this a test case, under an answer). Every change to the AI is checked against them on the library's page."
        : "Document controllers lock in what a right answer must say. Every change to the AI is checked against them.",
      count: null,
    },
    {
      icon: BookOpen, title: "The library itself",
      body: "It can only cite what is in the library and cleared for AI. Add the missing document and every answer can use it.",
      count: null,
    },
  ];

  return (
    <div className="space-y-4">
      <ol className={compact ? "grid gap-3 @min-[640px]:grid-cols-2" : "space-y-3"}>
        {rows.map(({ icon: Icon, title, body, count, link }) => (
          <li key={title} className="flex items-start gap-3">
            <span aria-hidden className="mt-0.5 w-8 h-8 shrink-0 grid place-items-center rounded-lg bg-[var(--color-surface-2)] text-[var(--color-text)]">
              <Icon className="w-4 h-4" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-baseline gap-x-2 flex-wrap">
                <span className="text-reading font-semibold text-[var(--color-text)]">{title}</span>
                {count && <span className="text-body tabular-nums text-[var(--color-text-muted)]">{count}</span>}
              </div>
              <p className="text-body leading-relaxed text-[var(--color-text-muted)]">{body}</p>
              {link}
            </div>
          </li>
        ))}
      </ol>
      <p className="text-body leading-relaxed text-[var(--color-text-muted)]">
        The AI model itself is never retrained. It learns only from what&apos;s listed here, kept in your workspace. A correction is changed or taken back on its answer, by the person who gave it.
      </p>
    </div>
  );
}

/** The quiet link under an answer, and the panel it opens. */
export function HowItLearnsButton({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 ${className}`}>
        <GraduationCap className="w-3.5 h-3.5" /> How it learns
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} size="md">
          <ModalHeader icon={GraduationCap} title="How it learns" subtitle="Every way your team teaches it" onClose={() => setOpen(false)} />
          <ModalBody>
            <HowItLearnsList />
          </ModalBody>
        </Modal>
      )}
    </>
  );
}
