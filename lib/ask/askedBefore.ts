// lib/ask/askedBefore.ts — "a similar question was asked before".
//
// The learning loops (answers marked right lead the next similar question;
// corrections are said back on similar questions) need one test of
// "similar". Postgres full-text search with the whole question ANDs every
// word, so a question worded a little differently never matched and the
// loops rarely fired. Here: the question's key words go to the search as
// OR, and the rows that come back are kept only when they share enough of
// those words: at least two, at least half of the shorter question's, and
// at least a quarter of the longer one's (so a long question that happens
// to share two words with a short one is not "similar").

const STOP = new Set((
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its " +
  "me my no not of on or our should so than that the their them then there these they this those to was we " +
  "what when where which while who why will with would you your about any some also just only more most " +
  "need needs use used using get got like want tell show give make please find look know does doing done " +
  "same other each every all per via vs" ).split(" "));

/** The words that carry a question: lower case, no stop words, numbers
 *  and codes kept ("510", "a106"), short plain words dropped. */
export function keyTerms(question: string, max = 12): string[] {
  const out: string[] = [];
  for (const raw of question.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw || STOP.has(raw)) continue;
    const hasDigit = /\d/.test(raw);
    if (!hasDigit && raw.length < 3) continue;
    if (hasDigit && raw.length < 2) continue;
    if (!out.includes(raw)) out.push(raw);
    if (out.length >= max) break;
  }
  return out;
}

/** The OR query for Postgres websearch_to_tsquery. */
export function orQuery(terms: string[]): string {
  return terms.join(" or ");
}

/** How much two questions share: the words in common, over the shorter
 *  question's words (share) and over the longer one's (cover). */
export function sharedShare(a: string[], b: string[]): { shared: number; share: number; cover: number } {
  const B = new Set(b);
  const shared = a.filter((t) => B.has(t)).length;
  const smaller = Math.max(1, Math.min(a.length, b.length));
  const larger = Math.max(1, a.length, b.length);
  return { shared, share: shared / smaller, cover: shared / larger };
}

/** Rows whose question is similar to this one, most similar first. */
export function similarRows<T extends { question: string }>(question: string, rows: T[], keep = 3): T[] {
  const mine = keyTerms(question);
  if (mine.length === 0) return [];
  return rows
    .map((r) => ({ r, ...sharedShare(mine, keyTerms(r.question)) }))
    .filter((x) => x.shared >= 2 && x.share >= 0.5 && x.cover >= 0.25)
    .sort((x, y) => y.share - x.share || y.shared - x.shared)
    .slice(0, keep)
    .map((x) => x.r);
}
