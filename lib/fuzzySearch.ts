// fuzzySearch - one search for every list of steps and work orders, the way
// people type in the field: "v1", "v-1", "V 01" and "V-01" are the same
// tag; "E-2" is "E-02"; a typo in a word ("shultz", "condensor",
// "debutanizr") still finds it; a WO number can be typed in part ("3045").
//
//   const m = searchMatcher("v1 tower");
//   m("V-01 - De-Butanizer Column Clean Tower")   // > 0: a match
//
// Every word typed must be found. The score says how well (exact before a
// prefix before a typo), so lists put the best matches first.

/** Lower case, accents off. */
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** "007" -> "7", "0" stays "0". */
const zeros = (d: string) => d.replace(/^0+(?=\d)/, "");

type Part = { s: string; digit: boolean; sep: string };

/** The letter runs and number runs in order, each with what came before it. */
function partsOf(text: string): Part[] {
  const t = norm(text);
  const out: Part[] = [];
  const re = /[a-z]+|\d+/g;
  let last = 0;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    out.push({ s: m[0], digit: /\d/.test(m[0][0]), sep: t.slice(last, m.index) });
    last = m.index + m[0].length;
  }
  return out;
}

/** Between a tag's letters and its number: nothing, a dash, a space, "#",
 *  or what a file name joins them with ("V_4", "V.4"; one, with no space:
 *  the end of a sentence is not a tag, "Unit B. 20 valves"). */
const TAG_SEP = /^(?:[\s#-]{0,3}|[_.])$/;
/** A tag's letters: V, E, PSV, LRU, MCC, XV, UIT, TO (up to 5). */
const tagLetters = (p: Part) => !p.digit && p.s.length <= 5;

interface SearchIndex { words: string[]; nums: string[]; tags: Set<string> }

/** What a text can be found by: its words (hyphenated ones joined too),
 *  its numbers (leading zeros off), and its tags ("v1", "psv209", "v12a"). */
export function searchIndex(text: string): SearchIndex {
  const ps = partsOf(text);
  const words = new Set<string>(), nums = new Set<string>(), tags = new Set<string>();
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], next = ps[i + 1];
    if (p.digit) nums.add(zeros(p.s)); else words.add(p.s);
    // De-Butanizer: also "debutanizer".
    if (!p.digit && next && !next.digit && next.sep === "-") words.add(p.s + next.s);
    if (tagLetters(p) && next?.digit && TAG_SEP.test(next.sep)) {
      const tag = p.s + zeros(next.s);
      tags.add(tag);
      const suf = ps[i + 2];
      if (suf && !suf.digit && suf.sep === "" && suf.s.length <= 2) tags.add(tag + suf.s);
      // A train letter written with a dash: P-101-A is P-101A too.
      else if (suf && !suf.digit && suf.sep === "-" && suf.s.length === 1) tags.add(tag + suf.s);
    }
  }
  return { words: [...words], nums: [...nums], tags };
}

type Term = { kind: "tag"; tag: string; letters: string; num: string } | { kind: "num"; s: string } | { kind: "word"; s: string };

/** What was typed, as terms: a tag ("v-1"), a number, or a word. */
function termsOf(query: string): Term[] {
  const ps = partsOf(query);
  const out: Term[] = [];
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], next = ps[i + 1];
    if (tagLetters(p) && next?.digit && TAG_SEP.test(next.sep)) {
      let tag = p.s + zeros(next.s);
      const suf = ps[i + 2];
      if (suf && !suf.digit && suf.sep === "" && suf.s.length <= 2) { tag += suf.s; i++; }
      out.push({ kind: "tag", tag, letters: p.s, num: zeros(next.s) });
      i++;
      continue;
    }
    // "de-butanizer" typed with its dash: one word.
    if (!p.digit && next && !next.digit && next.sep === "-") { out.push({ kind: "word", s: p.s + next.s }); i++; continue; }
    out.push(p.digit ? { kind: "num", s: zeros(p.s) } : { kind: "word", s: p.s });
  }
  return out;
}

/** Edits between two words (a swap of two letters is one). */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** Typos allowed in a word this long: none under 4 letters, one up to 7, two past that. */
const allowed = (n: number) => (n < 4 ? 0 : n < 8 ? 1 : 2);

function wordScore(q: string, words: string[]): number {
  let best = 0;
  const typos = allowed(q.length);
  for (const w of words) {
    if (w === q) return 3;
    if (q.length >= 2 && w.startsWith(q)) { best = Math.max(best, 2); continue; }
    if (!typos || best >= 1) continue;
    // A typo in the whole word, or in what's typed so far of a longer one.
    if (editDistance(q, w, typos) <= typos) best = 1;
    else if (q.length >= 5 && w.length > q.length && editDistance(q, w.slice(0, q.length), 1) <= 1) best = 1;
  }
  return best;
}

function termScore(t: Term, ix: SearchIndex): number {
  if (t.kind === "tag") {
    if (ix.tags.has(t.tag)) return 3;
    // Typed part of a longer number ("lru07" for LRU-078): two digits or more.
    if (t.num.length >= 2) for (const g of ix.tags) if (g.startsWith(t.tag)) return 2;
    // A word and a number ("tower 2"), not an equipment tag.
    if (t.letters.length >= 3 && wordScore(t.letters, ix.words) > 0 && ix.nums.includes(t.num)) return 1;
    return 0;
  }
  if (t.kind === "num") {
    if (ix.nums.includes(t.s)) return 3;
    if (t.s.length >= 3 && ix.nums.some((n) => n.startsWith(t.s))) return 2;
    return 0;
  }
  return wordScore(t.s, ix.words);
}

/** A matcher for what was typed: 0 = no match, higher = better. An empty
 *  search matches everything (score 1). */
export function searchMatcher(query: string): (text: string | SearchIndex) => number {
  const terms = termsOf(query);
  if (!terms.length) return () => 1;
  return (text) => {
    const ix = typeof text === "string" ? searchIndex(text) : text;
    let sum = 0;
    for (const t of terms) { const s = termScore(t, ix); if (!s) return 0; sum += s; }
    return sum;
  };
}

/** Something was typed to search by. */
export const hasQuery = (query: string) => termsOf(query).length > 0;

/** Does the text match what was typed? */
export const searchMatches = (query: string, text: string) => searchMatcher(query)(text) > 0;

/** The items that match, best first (ties keep their order). An empty
 *  search keeps them all as they are. */
export function searchFilter<T>(items: T[], query: string, textOf: (x: T) => string): T[] {
  if (!hasQuery(query)) return items;
  const m = searchMatcher(query);
  return items.map((x, i) => ({ x, i, s: m(textOf(x)) })).filter((y) => y.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map((y) => y.x);
}

/** For a short pick list fed by a wider read: the rows that hold what was
 *  typed, best match first, cut to the number shown. The rows listFilter
 *  keeps lead (V-4 before V-41). After them come rows that only hold the
 *  text as typed: a number typed in part ("p-1" on the way to P-101,
 *  "dr-00" on the way to DR-0012) still lists while it's being typed, as a
 *  plain "contains" always did. Ties keep the order they came in. */
export function pickBest<T>(rows: T[], query: string, textOf: (x: T) => string, limit: number): T[] {
  if (!hasQuery(query)) return rows.slice(0, limit);
  const found = listFilter(query), score = searchMatcher(query), plain = norm(query).trim();
  return rows.map((x, i) => { const t = textOf(x); return { x, i, s: found(t) ? 1 + score(t) : norm(t).includes(plain) ? 0 : -1 }; })
    .filter((y) => y.s >= 0).sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit).map((y) => y.x);
}

// A little word between two numbers joins them ("pages 1 to 5", "3 of 4",
// "2 by 4"): it is not a tag's letters.
const BETWEEN_NUMBERS = /(\d)\s+(?:to|or|of|by|in|at|on)\s+(?=\d)/gi;

/** The tags in what was typed, squashed: "v 04 datasheet" -> ["v4"]. */
export const typedTags = (query: string): string[] =>
  termsOf(query.replace(BETWEEN_NUMBERS, "$1 / ")).flatMap((t) => (t.kind === "tag" ? [t.tag] : []));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** For a search the database runs: a "contains" there only finds text as
 *  it's written, so "v4" misses a title that says "V-4". This is the typed
 *  text as a pattern (Postgres "~*", case ignored) in which each tag is
 *  found however it's written: "v4" finds V-4, V 4, V#4, V_4, V-04 and V4,
 *  and not V-41 or "Rev 4". Null when no tag was typed (a plain "contains"
 *  already finds everything). Used through lib/orFilter orTyped. */
export function tagPattern(query: string): string | null {
  const typed = norm(query).trim().replace(/\s+/g, " ");
  const hits = [...typed.matchAll(/(^|[^a-z0-9])([a-z]{1,5})(?:[\s#-]{0,3}|[_.])(\d+)/g)];
  if (!hits.length) return null;
  // Typed words between the tags: as they stand, any run of spaces between them.
  const plain = (s: string) => escapeRe(s).replace(/ /g, "[[:space:]]+");
  let out = "", at = 0;
  for (const m of hits) {
    const from = (m.index ?? 0) + m[1].length;
    // The tag starts a word ("v4" is not the end of "Rev 4").
    out += (from === 0 ? "(^|[^a-z0-9])" : plain(typed.slice(at, from))) + `${m[2]}(?:[-#[:space:]]{0,3}|[_.])0*${zeros(m[3])}`;
    at = (m.index ?? 0) + m[0].length;
  }
  // ...and its number ends there (V-4 is not V-41) unless more was typed after it.
  return out + (at === typed.length ? "($|[^0-9])" : plain(typed.slice(at)));
}

/** A filter for a list that stays in its own order (a register, a table):
 *  does a row's text hold what was typed? Every word typed must be found.
 *  A tag is found however it's typed: "v4", "v 4" and "V-04" are V-4, and
 *  V-4 is not V-41 (as in every other search here). Anything else is found
 *  as it stands, anywhere in the text (so part of a work order number or of
 *  a word still finds it), or as the same word or number written another
 *  way ("debutanizer" is De-Butanizer, "2010.4" is 2010.04). Words are not
 *  guessed at (no typos): a filter that keeps the rows a ranked search
 *  would put last only adds noise. Nothing typed keeps every row. */
export function listFilter(query: string): (text: string) => boolean {
  const q = norm(query).trim();
  if (!q) return () => true;
  // A tag typed with a space ("v 4", "psv 823", and so "v 4 tunnel") is one thing to find.
  const typed = q.split(/\s+/);
  const tokens: string[] = [];
  for (let i = 0; i < typed.length; i++) {
    const pair = /^[a-z]+$/.test(typed[i]) && /^\d/.test(typed[i + 1] ?? "") ? `${typed[i]} ${typed[i + 1]}` : "";
    const ts = pair ? termsOf(pair) : [];
    if (ts.length === 1 && ts[0].kind === "tag") { tokens.push(pair); i++; continue; }
    // Tags typed in one piece with a slash or a comma between ("e-101/e-102",
    // "v-1,v-2") are each looked for, wherever they are in the row.
    const bits = typed[i].split(/[/,;&+]+/).filter(Boolean);
    const eachATag = bits.length > 1 && bits.every((b) => { const t = termsOf(b); return t.length === 1 && t[0].kind === "tag"; });
    tokens.push(...(eachATag ? bits : [typed[i]]));
  }
  const wants = tokens.map((w) => {
    // A pasted blob is not a tag or a document number: past 200 characters
    // it is only looked for as it stands (its pattern would be too large to
    // build, and the screen would fall over instead of finding nothing).
    const ts = w.length <= 200 ? termsOf(w) : [];
    const tag = ts.length === 1 && ts[0].kind === "tag" ? ts[0] : null;
    // A word and a number typed with a space ("tower 310", "rf 300") read
    // as a tag too, and may not be one: each half is also looked for on its
    // own. Never for one letter ("v 4" is V-4 and nothing else).
    const apart = tag && /\s/.test(w) && tag.letters.length >= 2 ? tag : null;
    // As typed, but not the start of a longer number ("v-4" inside "V-41").
    // A number typed with its zeros ("dr-00", "pid-01") is a padded number
    // being typed as it's written: that one may go on ("DR-0012").
    const padded = !!tag && /(^|\D)0\d*\D*$/.test(w);
    // ...whatever joins it to its letters ("pid 0012" and "pid0012" are
    // PID-0012, and PID_0012 in a file name, and "rev0" is "Rev. 0").
    const ps = tag ? partsOf(w) : [];
    const typedAs = padded && ps.length >= 2 ? `${ps[0].s}[^a-z0-9]{0,3}${ps.slice(1).map((p) => p.s).join("")}` : escapeRe(w);
    // A long number behind a few letters ("d100401") may be a document
    // number typed without its dashes (D-1004-01): found by its letters and
    // digits alone. Never a short one: "v4" is not inside "V-41".
    const long = tag && ps.length >= 2 && ps[1].s.length >= 5 ? ps.map((p) => p.s).join("") : "";
    // ...and not the tail of longer letters ("v4" in "Rev4", "v 4" in "Rev 4", "v-4" in "PSV-4").
    return { w, ts, tag, apart, padded, long, asTyped: tag ? new RegExp(`(^|[^a-z])${typedAs}${padded ? "" : "(?!\\d)"}`) : null };
  });
  // A number typed in parts ("1/2", "2010.4", "12/5/2025") is the same
  // number written another way only with its parts side by side and in
  // order: not a 1 and a 2 somewhere in the row. So is a document number
  // typed in one piece ("d-1004-01", "100-pid-0012", "x-31-ds-001"): found
  // however its parts are joined and whatever zeros lead a number, and not
  // by a "pid" and a 12 somewhere in the row (a sheet number, a rev). Words
  // typed in one piece ("crude/vacuum") are still each looked for.
  const inOrder = new Map<string, RegExp>();
  // ...or typed without its dashes, as far as it has been typed ("100pid001").
  const joined = new Map<string, string>();
  // Tags typed short ("e-22a/b", "e-101/102", "p-1a,b,c"), each in full.
  const each = new Map<string, string[]>();
  for (const { w, ts } of wants) {
    const ps = ts.length > 1 ? partsOf(w) : [];
    if (!ps.some((p) => p.digit)) continue;
    const last = ps[ps.length - 1];
    // A grade typed in one piece ("a106-b", "sa-516-70") is often written
    // with "Gr" or "Grade" before it (A106 Gr B). Never inside a plain
    // number: "1/2" is not "1 in Gr 2".
    const mixed = ps.some((p) => !p.digit);
    const gr = "[^a-z0-9]*gr(?:ade)?[^a-z0-9]*";
    const between = (p: Part, before: Part) => (p.digit && before.digit ? (mixed ? `(?:[^a-z0-9]+|${gr})` : "[^a-z0-9]+") : `[^a-z0-9]*(?:${gr})?`);
    const body = ps.map((p, i) => (i ? between(p, ps[i - 1]) : "") + (p.digit ? `0*${zeros(p.s)}` : p.s)).join("");
    inOrder.set(w, new RegExp(`(^|[^${ps[0].digit ? "0-9" : "a-z"}])${body}${last.digit ? "(?!\\d)" : last.s.length === 1 ? "(?![a-z])" : ""}`));
    if (mixed) joined.set(w, ps.map((p) => p.s).join(""));
    const [first, ...rest] = w.split(/[/,;&+]+/).filter(Boolean);
    const m = /^([a-z]{1,5})(?:[#-]{0,3}|[_.])(\d+)-?([a-z]?)$/.exec(first ?? "");
    if (m && rest.length && rest.every((b) => /^(\d+|[a-z])$/.test(b))) each.set(w, [m[1] + zeros(m[2]) + m[3], ...rest.map((b) => (/\d/.test(b) ? m[1] + zeros(b) : m[1] + zeros(m[2]) + b))]);
  }
  return (text) => {
    const hay = norm(text);
    let ix: SearchIndex | null = null;
    const index = () => (ix ??= searchIndex(hay));
    // Each run of text between spaces, by its letters and digits alone.
    let sq: string[] | null = null;
    const squashedWords = () => (sq ??= hay.split(/\s+/).map((tok) => tok.replace(/[^a-z0-9]+/g, "")).filter(Boolean));
    // The number as a whole one, or the start of a long one (a WO number typed in part).
    const numbered = (n: string) => index().nums.includes(n) || (n.length >= 3 && index().nums.some((x) => x.startsWith(n)));
    return wants.every(({ w, ts, tag, apart, padded, long, asTyped }) => {
      if (tag) {
        if (asTyped!.test(hay)) return true;
        // A number typed with its zeros is whole from the left: "0012" is 12
        // (or the start of 00123 as it's written, above), not the start of
        // 120, and not a 12 somewhere else in the row.
        if (padded ? index().tags.has(tag.tag) : termScore(tag, index()) > 0) return true;
        if (long && squashedWords().some((tok) => tok.includes(long))) return true;
        if (!apart) return false;
        // Three letters or more is a word ("tower", "mech"): found as it
        // always was, anywhere. Two ("rf", "pv") could be a tag's letters,
        // so they must stand as their own word beside the number.
        return apart.letters.length >= 3 ? w.split(/\s+/).every((p) => hay.includes(p)) : index().words.includes(apart.letters) && numbered(apart.num);
      }
      if (hay.includes(w)) return true;
      const parts = inOrder.get(w);
      if (parts) {
        if (parts.test(hay)) return true;
        const j = joined.get(w);
        if (j && j.length >= 3 && squashedWords().some((tok) => tok.includes(j))) return true;
        // Typed short and written out in full (E-22A/E-22B, "E-101 and
        // E-102"): every one of the tags is in the row.
        return !!each.get(w)?.every((t) => index().tags.has(t));
      }
      return ts.length > 0 && ts.every((t) => (t.kind === "word" ? index().words.includes(t.s) : termScore(t, index()) > 0));
    });
  };
}
