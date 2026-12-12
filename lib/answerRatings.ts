// lib/answerRatings.ts: what an answer was rated, read back.
//
// A thumbs up or down, its reasons and what was taught on it are saved on
// the answer's row, but the box under an answer used to start blank on every
// load: a correction someone taught looked gone. Every answer on screen
// asks here; the asks of one moment go to the database as one read.

import { supabase } from "@/lib/supabase";

export interface SavedRating { rating: 1 | -1 | 0; reasons: string[]; note: string }

type Row = { id: string; rating: number | null; feedback_reasons?: string[] | null; feedback_note?: string | null };

let waiting = new Map<string, Array<(r: SavedRating | null) => void>>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush(): Promise<void> {
  const batch = waiting;
  waiting = new Map();
  timer = null;
  const ids = [...batch.keys()];
  const answer = (rows: Row[] | null) => {
    const by = new Map((rows ?? []).map((r) => [r.id, r]));
    for (const [id, fns] of batch) {
      const r = by.get(id);
      const out: SavedRating | null = r
        ? { rating: r.rating === 1 ? 1 : r.rating === -1 ? -1 : 0, reasons: Array.isArray(r.feedback_reasons) ? r.feedback_reasons : [], note: (r.feedback_note ?? "").trim() }
        : null;
      for (const fn of fns) fn(out);
    }
  };
  try {
    const full = await supabase.from("knowledge_questions").select("id, rating, feedback_reasons, feedback_note").in("id", ids);
    if (!full.error) { answer(full.data as Row[] | null); return; }
    // A database without the reasons and note columns still has the rating.
    if (!/feedback_/i.test(full.error.message)) { answer(null); return; }
    const plain = await supabase.from("knowledge_questions").select("id, rating").in("id", ids);
    answer(plain.error ? null : (plain.data as Row[] | null));
  } catch { answer(null); }
}

/** The saved rating of one answer, or null when it can't be read. */
export function savedRating(questionId: string): Promise<SavedRating | null> {
  return new Promise((resolve) => {
    const list = waiting.get(questionId) ?? [];
    list.push(resolve);
    waiting.set(questionId, list);
    if (!timer) timer = setTimeout(() => void flush(), 30);
  });
}
