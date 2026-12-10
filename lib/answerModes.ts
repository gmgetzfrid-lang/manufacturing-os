// lib/answerModes.ts — the shapes an answer can take. Picked BEFORE asking
// (the composer's Mode picker) or AFTER (the mode switch on an answer) —
// one list, so the two never disagree.

export type AnswerMode = "answer" | "engineering" | "compliance" | "explore" | "deviation";

export const ANSWER_MODES: Array<{ id: AnswerMode; label: string; short: string; hint: string }> = [
  { id: "answer", label: "Direct answer", short: "Direct", hint: "The answer and its proof, nothing extra" },
  { id: "engineering", label: "Engineering", short: "Engineering", hint: "The full stepped answer: why, how it ties together, before you act, what to watch out for, extra knowledge" },
  { id: "compliance", label: "Compliance check", short: "Compliance", hint: "Does what was done meet the standard? Findings with quoted proof, and a note you can send" },
  { id: "deviation", label: "Deviation case", short: "Deviation", hint: "Why the rule exists, whether that reason applies to you, and a justification ready for the form" },
  { id: "explore", label: "Design review", short: "Design", hint: "Brainstorm or review a design: related rules and what to consider" },
];

export const AUTO_MODE_HINT = "The assistant picks the shape from your question (the full stepped answer when unsure)";

export function isAnswerMode(v: unknown): v is AnswerMode {
  return typeof v === "string" && ANSWER_MODES.some((m) => m.id === v);
}
