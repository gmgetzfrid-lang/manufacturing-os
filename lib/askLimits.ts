// lib/askLimits.ts — how long a question may be, known on both sides: the
// ask route cuts at this length, and the chat builds a steered question so
// that the cut never takes the steer note.

/** The most the ask route reads of a question. */
export const QUESTION_MAX = 2000;
/** The most a steer note may be. */
export const STEER_NOTE_MAX = 500;

/** A question with a steer note on its end. The question is shortened to
 *  make room; the note never is. */
export function steerText(question: string, note: string): string {
  const tail = `\n\nSteer: ${note.trim().slice(0, STEER_NOTE_MAX)}`;
  const room = QUESTION_MAX - tail.length;
  const q = question.length > room ? `${question.slice(0, Math.max(0, room - 1)).trimEnd()}…` : question;
  return `${q}${tail}`;
}
