// lib/knowledgeText.ts
//
// Pure text machinery for the AI knowledge libraries — no supabase, no
// network, no provider imports, so the unit tests exercise exactly what
// ingestion and ask-time use.

/** Make extracted text safe to store through PostgREST/Postgres.
 *
 *  PDF text layers with broken font CMaps emit LONE UTF-16 SURROGATES —
 *  JSON.stringify encodes them as unpaired \udXXX escapes, and Postgres's
 *  JSON parser rejects the whole insert with "invalid input syntax for type
 *  json", which surfaced in production as "Indexing failed — chunk insert
 *  failed" killing an entire rebuild over one bad glyph. NUL and other C0
 *  control bytes are equally unstorable (text columns refuse the NUL byte).
 *  Drops both; keeps \n and \t. Explicit charCode loop (not a regex) so no
 *  tool in the chain can mangle a control character in the source. */
export function sanitizeStorageText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {              // high surrogate…
      const d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (d >= 0xdc00 && d <= 0xdfff) { out += s[i] + s[i + 1]; i++; }  // …paired: keep
      continue;                                     // …lone: drop
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;       // lone low surrogate: drop
    if (c === 0x7f || (c < 32 && c !== 10 && c !== 9)) continue; // controls: drop
    out += s[i];
  }
  return out;
}

/** A caption line: "TABLE 3 — BOLT TORQUES", "Figure 5-1: ..." — the name a
 *  document uses when it tells the reader to go look at something. */
export const CAPTION_RE = /^\s*(TABLE|FIGURE|FIG\.?|CHART|DETAIL)\s+([A-Z]?\d[\w.-]*)/i;

/** Lines that read as TABLE ROWS: vision transcripts render tables with
 *  " | " separators; text-layer extractions keep column alignment as runs
 *  of spaces. Two signals, either is enough. */
const isTableLine = (l: string): boolean =>
  l.split(" | ").length >= 3 || /\S(\s{2,})\S+(\s{2,})\S/.test(l);

/** Split page text into TABLE blocks and prose runs, BEFORE any whitespace
 *  collapse. This exists because the old pipeline collapsed all whitespace
 *  first — turning a stress table into an undelimited number soup — and the
 *  answer prompt then had to carry a standing "PDF table extraction jumbles
 *  numbers" disclaimer. A table kept intact row-by-row needs no disclaimer.
 *
 *  A table block is 3+ consecutive table-looking lines; the caption line
 *  sitting up to 2 lines above it travels WITH it, because "TABLE 3" glued
 *  to its rows is what makes the chunk findable when prose says "see
 *  Table 3". */
export function splitTables(raw: string): Array<{ kind: "prose" | "table"; text: string }> {
  const lines = raw.split("\n");
  const out: Array<{ kind: "prose" | "table"; text: string }> = [];
  let i = 0;
  let proseStart = 0;
  const flushProse = (until: number) => {
    const t = lines.slice(proseStart, until).join("\n").trim();
    if (t) out.push({ kind: "prose", text: t });
  };
  while (i < lines.length) {
    if (isTableLine(lines[i])) {
      let j = i;
      while (j < lines.length && (isTableLine(lines[j]) || lines[j].trim() === "")) j++;
      // trim trailing blanks from the block
      let end = j;
      while (end > i && lines[end - 1].trim() === "") end--;
      if (end - i >= 3) {
        // caption within 2 lines above joins the table
        let capStart = i;
        for (let k = i - 1; k >= Math.max(proseStart, i - 2); k--) {
          if (CAPTION_RE.test(lines[k])) { capStart = k; break; }
        }
        flushProse(capStart);
        out.push({ kind: "table", text: lines.slice(capStart, end).join("\n").trim() });
        proseStart = end;
        i = j;
        continue;
      }
    }
    i++;
  }
  flushProse(lines.length);
  return out;
}

/** Split one PDF page's text into search-friendly chunks. Target ~1400 chars
 *  with sentence-boundary preference and 160-char overlap so a fact that
 *  straddles a boundary is findable from either side.
 *
 *  TABLES ARE ATOMIC. A table block (see splitTables) becomes its own
 *  chunk with rows and columns intact; an oversized table splits at ROW
 *  boundaries with the caption + header row repeated on each part, so no
 *  part is ever a headerless slab of numbers. */
export function chunkPageText(raw: string, target = 1400, overlap = 160): string[] {
  const parts = splitTables(raw);
  if (parts.some((p) => p.kind === "table")) {
    const chunks: string[] = [];
    for (const part of parts) {
      if (part.kind === "prose") {
        chunks.push(...chunkProse(part.text, target, overlap));
        continue;
      }
      if (part.text.length <= target * 2) {
        chunks.push(part.text);
        continue;
      }
      // Oversized table: split at row boundaries, re-heading each part.
      const rows = part.text.split("\n");
      const headCount = CAPTION_RE.test(rows[0]) ? 2 : 1;
      const head = rows.slice(0, headCount).join("\n");
      let buf: string[] = [];
      let size = head.length;
      for (const row of rows.slice(headCount)) {
        if (size + row.length > target * 2 && buf.length > 0) {
          chunks.push([head, ...buf].join("\n"));
          buf = []; size = head.length;
        }
        buf.push(row); size += row.length + 1;
      }
      if (buf.length > 0) chunks.push([head, ...buf].join("\n"));
    }
    return chunks.filter((c) => c.length >= 40);
  }
  return chunkProse(raw, target, overlap);
}

/** Slice boundaries must never land INSIDE a surrogate pair. A cut through
 *  an astral character turns its two valid halves into two lone surrogates —
 *  text that sanitizeStorageText already passed becomes JSON-unstorable
 *  AFTER chunking, and the insert dies with "invalid input syntax for type
 *  json". Found by reproduction: astral-dense pages (broken PDF fonts map
 *  glyphs to Plane-1 codepoints) poisoned 3 of 5 chunks. */
const alignEnd = (s: string, i: number): number =>
  i > 0 && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff ? i - 1 : i;
const alignStart = (s: string, i: number): number =>
  i < s.length && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff ? i + 1 : i;

function chunkProse(raw: string, target = 1400, overlap = 160): string[] {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length < 40) return [];            // page furniture / stray marks
  if (text.length <= target) return [text];

  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + target, text.length);
    if (end < text.length) {
      // Prefer to break at a sentence end inside the last 40% of the window.
      const window = text.slice(start + Math.floor(target * 0.6), end);
      const lastStop = window.lastIndexOf(". ");
      if (lastStop > 0) end = start + Math.floor(target * 0.6) + lastStop + 1;
    }
    end = alignEnd(text, end);
    chunks.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = alignStart(text, Math.max(end - overlap, start + 1));
  }
  return chunks.filter((c) => c.length >= 40);
}

/** Truncate without ever leaving half a surrogate pair at the cut. Use for
 *  every slice(0, n) whose result lands in a DB row or a provider JSON
 *  body — a plain slice can poison both. */
export function truncateSafe(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, alignEnd(s, n));
}

/** Pull a JSON array of strings out of model output that may be wrapped in
 *  prose or a code fence. Falls back to the raw question if nothing parses —
 *  a bad model answer must never kill the search step. */
export function parseSearchQueries(modelOutput: string, fallback: string, max = 5): string[] {
  const tryParse = (s: string): string[] | null => {
    try {
      const v = JSON.parse(s) as unknown;
      if (Array.isArray(v)) {
        const strs = v.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
        return strs.length > 0 ? strs : null;
      }
    } catch { /* keep trying */ }
    return null;
  };

  const direct = tryParse(modelOutput.trim());
  if (direct) return direct.slice(0, max);

  const match = modelOutput.match(/\[[\s\S]*?\]/);
  if (match) {
    const fromBlock = tryParse(match[0]);
    if (fromBlock) return fromBlock.slice(0, max);
  }
  return [fallback];
}

/** Refinement-round parsing: "[]" (or a READY sentinel) means the model has
 *  enough passages — return no new queries. Otherwise same semantics as
 *  parseSearchQueries but WITHOUT the fallback (no new queries ≠ error). */
export function parseRefineQueries(modelOutput: string): string[] {
  const trimmed = modelOutput.trim();
  if (trimmed === "[]" || /\bREADY\b/.test(trimmed)) return [];
  const parsed = parseSearchQueries(modelOutput, "__none__");
  return parsed[0] === "__none__" ? [] : parsed;
}

export interface FollowupPlan {
  queries: string[];
  /** Documents the passages reference that the libraries apparently lack. */
  missingDocs: string[];
  /** Optional clarify proposal (only when the library enables the feature):
   *  the answer spans several distinct aspects and the model wants the asker
   *  to pick which one(s) before answering. */
  clarify: { question: string; options: string[] } | null;
  /** Documents IN the library an engineer would open for this question,
   *  chosen from the titles shown to the planner. Present only when given. */
  open?: string[];
}

/** Parse the reference-chasing round: expects a JSON object
 *  {"queries": [...], "missing_documents": [...]} but tolerates a bare
 *  array (old behavior), prose wrapping, READY sentinels, and garbage. */
export function parseFollowupPlan(modelOutput: string): FollowupPlan {
  const none: FollowupPlan = { queries: [], missingDocs: [], clarify: null };
  const trimmed = modelOutput.trim();
  if (trimmed === "[]" || trimmed === "{}" || /\bREADY\b/.test(trimmed)) return none;

  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 6) : [];

  // A clarify proposal must be well-formed to surface: a real question and
  // 2-6 short option labels — anything else is dropped, never shown broken.
  const clarifyOf = (v: unknown): FollowupPlan["clarify"] => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const c = v as Record<string, unknown>;
    const question = typeof c.question === "string" ? c.question.trim().slice(0, 300) : "";
    const options = strings(c.options).map((o) => o.trim().slice(0, 60));
    if (!question || options.length < 2) return null;
    return { question, options };
  };

  const tryObject = (s: string): FollowupPlan | null => {
    try {
      const v = JSON.parse(s) as Record<string, unknown>;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const open = strings(v.open_documents ?? v.openDocuments).slice(0, 3);
        return {
          queries: strings(v.queries),
          missingDocs: strings(v.missing_documents ?? v.missingDocuments),
          clarify: clarifyOf(v.clarify),
          ...(open.length > 0 ? { open } : {}),
        };
      }
    } catch { /* keep trying */ }
    return null;
  };

  const direct = tryObject(trimmed);
  if (direct) return direct;
  const objMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const fromBlock = tryObject(objMatch[0]);
    if (fromBlock) return fromBlock;
  }
  // Bare array -> treat as queries only (old refine format).
  return { queries: parseRefineQueries(modelOutput), missingDocs: [], clarify: null };
}

/** Which [n] citation markers does the answer actually use? Ordered, deduped.
 *  Three digits: whole-document mode routinely numbers past [100], and a
 *  two-digit pattern silently dropped every high marker — the chips died and
 *  the citation hygiene stopped seeing them. 1-999 with n>=1; callers bound
 *  against the real citation count. */
export function extractCitationNumbers(answer: string): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const m of answer.matchAll(/\[(\d{1,3})\]/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 999 && !seen.has(n)) { seen.add(n); out.push(n); }
  }
  return out;
}

// ── Section awareness ──────────────────────────────────────────────────────

/** "5.3 Pipe Supports", "SECTION 7 — TESTING", "APPENDIX C Tables". */
const HEADING_RE =
  /^(?:\d{1,2}(?:\.\d{1,3}){0,3}[.)]?\s+[A-Z][A-Za-z0-9 ,\-/&()']{2,70}|(?:SECTION|PART|CHAPTER|APPENDIX|ANNEX)\s+[A-Z0-9][A-Za-z0-9 .\-—:]{0,70})$/;

export function isSectionHeading(line: string): boolean {
  const t = line.trim();
  return t.length >= 4 && t.length <= 80 && HEADING_RE.test(t);
}

export interface PageSegment {
  section: string | null;
  text: string;
}

/** Walk a page's lines, splitting at section headings. carrySection is the
 *  heading in force when the page begins (sections span pages). Returns the
 *  segments plus the heading in force when the page ends. */
export function splitPageIntoSections(
  lines: string[], carrySection: string | null,
): { segments: PageSegment[]; lastSection: string | null } {
  const segments: PageSegment[] = [];
  let section = carrySection;
  let buf: string[] = [];
  // Lines stay lines. Joining with spaces here used to flatten every table
  // before chunkPageText could see it — splitTables needs 3+ separate rows,
  // so pipe-class tables and material lists were indexed as prose soup.
  // Prose is whitespace-collapsed later in chunkProse, so nothing else moves.
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text.length > 0) segments.push({ section, text });
    buf = [];
  };
  for (const line of lines) {
    if (isSectionHeading(line)) {
      flush();
      section = line.trim();
    } else {
      buf.push(line);
    }
  }
  flush();
  return { segments, lastSection: section };
}

// ── Structured answers ─────────────────────────────────────────────────────

export interface AnswerBlock {
  type: "hero" | "label" | "bullet" | "important" | "text";
  text: string;
}

/** Split on a separator only where it sits at paren/bracket depth zero, so
 *  "joint type (butt weld, socket weld), Field Fit Welds" cuts after the
 *  close-paren, never inside it. */
function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/** Carve an over-long clause into bullet-sized facts at top-level commas.
 *  Fragments under 30 chars glue back onto their neighbor so a trailing
 *  "socket weld only where permitted" never strands alone. */
function carveClause(piece: string): string[] {
  if (piece.length <= 200) return [piece];
  const parts = splitTopLevel(piece, ", ");
  if (parts.length < 2) return [piece];
  const out: string[] = [];
  for (const p of parts) {
    const t = p.replace(/^(?:and|plus|but|or)\s+/i, "").trim();
    if (t.length < 30 && out.length > 0) out[out.length - 1] += `, ${t}`;
    else out.push(t);
  }
  return out;
}

/** Hard-wrap at word boundaries — the last resort for text with no
 *  punctuation to split on (table soup, OCR runs). Arbitrary rows beat one
 *  unbroken slab. A single space-less monster gets sliced outright. */
function hardWrap(text: string, width: number): string[] {
  const rows: string[] = [];
  let buf = "";
  for (const w of text.split(" ")) {
    if (buf && buf.length + w.length + 1 > width) { rows.push(buf); buf = w; }
    else buf = buf ? `${buf} ${w}` : w;
  }
  if (buf) rows.push(buf);
  if (rows.length === 1 && rows[0].length > width * 1.5) {
    const sliced: string[] = [];
    for (let i = 0; i < text.length; i += width) sliced.push(text.slice(i, i + width));
    return sliced;
  }
  return rows;
}

const RUN_ON_MAX = 260;

/** A hero (or bare paragraph) past ~260 chars is not a direct answer — it's
 *  the whole answer crammed into one breath, the exact wall of text this
 *  parser exists to prevent. Explode it: the lead sentence/clause stays the
 *  headline, the rest becomes bullets, and a trailing Note:/Caution:/Gap:
 *  escalates to the important tier. Returns null when the text is short
 *  enough, or genuinely unsplittable, to leave alone. */
export function explodeRunOn(text: string, max = RUN_ON_MAX): AnswerBlock[] | null {
  if (text.length <= max) return null;
  const notes: string[] = [];
  let body = text.trim();
  const note = body.match(/(?:^|\s)\*{0,2}(?:Note|Caution|Gap)s?:\*{0,2}\s[\s\S]+$/);
  if (note) {
    notes.push(note[0].trim().replace(/^\*{0,2}(?:Note|Caution|Gap)s?:\*{0,2}\s*/, ""));
    body = body.slice(0, body.length - note[0].length).trim();
  }
  // Sentences first; a true run-on often has none, so fall back to em-dash
  // clauses, then semicolons.
  let pieces = body.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(`*])/).map((s) => s.trim()).filter(Boolean);
  if (pieces.length === 1) pieces = splitTopLevel(body, " - ");
  if (pieces.length === 1) pieces = splitTopLevel(body, " – ");
  if (pieces.length === 1) pieces = splitTopLevel(body, "; ");
  const first = pieces[0] ?? body;
  let hero: string;
  let leadRest: string[] = [];
  if (first.length <= 420) {
    // A COMPLETE first sentence beats a fragment, even a long one — a
    // headline cut mid-thought reads broken.
    hero = first;
  } else {
    const lead = carveClause(first);
    hero = lead[0] ?? first;
    leadRest = lead.slice(1);
    if (hero.length > 320) {
      const rows = hardWrap(hero, 240);
      hero = rows[0];
      leadRest = [...rows.slice(1), ...leadRest];
    }
    // When the headline genuinely had to be cut, make the cut read
    // intentional: trail the hero and lead the continuation with ellipses.
    if (leadRest.length > 0) {
      hero = `${hero} …`;
      leadRest[0] = `… ${leadRest[0]}`;
    }
  }
  const bullets = [...leadRest, ...pieces.slice(1).flatMap(carveClause)];
  // INVARIANT: no single block leaves this function longer than 420 chars —
  // a complete sentence up to that length stays whole (a headline cut
  // mid-thought reads broken); anything past it was carved/wrapped above.
  if (bullets.length === 0 && notes.length === 0) return null;
  const blocks: AnswerBlock[] = [{ type: "hero", text: hero }];
  if (bullets.length > 0) blocks.push({ type: "label", text: "Key points" });
  for (const b of bullets) blocks.push({ type: "bullet", text: b });
  for (const n of notes) blocks.push({ type: "important", text: n });
  return blocks;
}

// ── Proof highlighting ──────────────────────────────────────────────────────
//
// The verification moment: a reader clicks a citation and must see, inside
// the quoted source passage, THE TERMS THAT BACK THE CLAIM — identifiers,
// values, and content words — marked. That is what "the interpretation is
// correct" looks like at a glance: the claim's own words, in the source.

const PROOF_STOPWORDS = new Set([
  "the", "this", "that", "with", "from", "have", "been", "will", "when",
  "where", "which", "their", "there", "these", "those", "than", "then",
  "each", "every", "under", "over", "into", "only", "also", "after",
  "before", "should", "would", "could", "between", "during", "against",
  "within", "without", "other", "same", "such", "more", "less", "least",
  "about", "above", "below", "being", "does", "must", "shall", "required",
  "requirement", "requirements", "applies", "apply", "used", "using",
]);

/** The words in a claim worth finding in its source passage. Designations
 *  and numeric values are the strongest anchors; content words fill in. */
export function proofTerms(claim: string): string[] {
  const out = new Set<string>();
  for (const m of claim.match(/\b[A-Za-z]{1,8}[- ]?\d+(?:[-.]\d+)*[A-Za-z]?\b/g) ?? []) out.add(m);
  // Values, with their unit glued on ("200F", "6.4mm", "150%") — a bare \d+
  // regex misses digit-then-letter tokens entirely, and the unit is half
  // the proof.
  for (const m of claim.match(/\b\d+(?:\.\d+)?[A-Za-z%°/]{0,4}\b/g) ?? []) { if (m.length >= 2) out.add(m); }
  for (const m of claim.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) {
    if (!PROOF_STOPWORDS.has(m)) out.add(m);
  }
  return [...out].slice(0, 24);
}

/** Split a source quote into plain and highlighted segments per proofTerms.
 *  Pure so it's testable; the client wraps `hit: true` segments in <mark>. */
export function highlightQuote(quote: string, terms: string[]): Array<{ text: string; hit: boolean }> {
  if (!quote) return [];
  if (terms.length === 0) return [{ text: quote, hit: false }];
  const escaped = terms
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .sort((a, b) => b.length - a.length);
  const splitter = new RegExp(`(${escaped.join("|")})`, "gi");
  const isHit = new RegExp(`^(?:${escaped.join("|")})$`, "i");
  return quote.split(splitter)
    .filter((p) => p.length > 0)
    .map((p) => ({ text: p, hit: isHit.test(p) }));
}

// ── Verdict + evidence spans ────────────────────────────────────────────────
//
// "Can I use it?" deserves a yes or a no before anything else. Decision
// questions open their Answer line with one of four verdict words; the UI
// turns it into a badge. And every cited passage comes back with the EXACT
// words that prove the claim — so the page viewer marks one sentence, not a
// 1,600-character chunk the reader still has to hunt through.

export type Verdict = "yes" | "conditional" | "no" | "unsettled" | "complies" | "fails" | "undetermined";

/** Uppercase only: "No welding is permitted…" is an answer, not a verdict. */
const VERDICT_RE = /^\s*\**\s*(YES,?\s+WITH\s+CONDITIONS|NOT\s+SETTLED|DOES\s+NOT\s+COMPLY|COMPLIES|CAN'?T\s+DETERMINE|CANNOT\s+DETERMINE|YES|NO)\b\**\s*(?:[—–:-]+\s*|\.\s+|$)/;

/** Capitals always count; any case counts when a dash follows ("Yes, with
 *  conditions — …", or " - " as the model's text now has it), which an
 *  ordinary sentence never has. */
function matchVerdict(hero: string): RegExpMatchArray | null {
  return hero.match(VERDICT_RE)
    ?? hero.match(/^\s*\**\s*(yes,?\s+with\s+conditions|not\s+settled|does\s+not\s+comply|complies|can'?t\s+determine|cannot\s+determine|yes|no)\**(?:\s*[—–]\s*|\s+-\s+)/i);
}

/** Split a leading verdict word off the Answer line. */
export function splitVerdict(hero: string): { verdict: Verdict | null; text: string } {
  const m = matchVerdict(hero);
  if (!m) return { verdict: null, text: hero };
  const word = m[1].replace(/\s+/g, " ").toUpperCase();
  const verdict: Verdict = word.startsWith("YES") ? (/CONDITIONS/.test(word) ? "conditional" : "yes")
    : word === "NO" ? "no"
    : word === "COMPLIES" ? "complies"
    : word.startsWith("DOES NOT") ? "fails"
    : /DETERMINE/.test(word) ? "undetermined"
    : "unsettled";
  return { verdict, text: hero.slice(m[0].length).trim() };
}

export type EvidenceRole = "decides" | "limits" | "context";

export interface EvidenceSpan {
  n: number;
  role: EvidenceRole;
  /** What this passage proves, in a few words. */
  claim: string;
  /** The words the model says it copied from passage n. */
  quote: string;
}

/** Pull the trailing "**Evidence:**" block out of an answer. The block is
 *  machinery, not prose: it is removed from the text the reader sees and
 *  becomes per-citation highlight data. Lines that don't parse are dropped. */
export function extractEvidenceBlock(answer: string): { answer: string; spans: EvidenceSpan[] } {
  const lines = answer.split("\n");
  const start = lines.findIndex((l) => /^\s*(?:#{1,4}\s*)?\*{0,2}Evidence:?\*{0,2}:?\s*$/i.test(l));
  if (start < 0) return { answer, spans: [] };
  const spans: EvidenceSpan[] = [];
  for (const raw of lines.slice(start + 1)) {
    const m = raw.trim().match(/^(?:[-*•]\s*)?\[(\d{1,3})\]\s*\(?\s*(decides|limits|context)\s*\)?\s*[—–:-]*\s*(.*)$/i);
    if (!m) continue;
    const rest = m[3];
    const q = rest.match(/["“]([^"”]{3,})["”]\s*\.?\s*$/);
    if (!q) continue;
    const claim = rest.slice(0, rest.length - q[0].length).replace(/[\s—–:|-]+$/, "").replace(/\*\*/g, "").trim();
    spans.push({ n: Number(m[1]), role: m[2].toLowerCase() as EvidenceRole, claim: claim.slice(0, 120), quote: q[1].trim() });
  }
  return { answer: lines.slice(0, start).join("\n").trimEnd(), spans };
}

/** The two meta lines of an answer — what the model understood the question
 *  to be about ("Answering for") and the one question that would finish it —
 *  pulled out of the prose into fields the UI renders as chips and an ask
 *  box. Removed from the text either way. */
import type { AnswerMode } from "@/lib/answerModes";
export type { AnswerMode };

export const GOAL_KINDS = [
  "deviation", "compliance", "ncr", "tq", "moc", "inspection", "test", "design", "troubleshoot", "learn",
] as const;
export type GoalKind = typeof GOAL_KINDS[number];

export function extractAnswerMeta(answer: string): {
  answer: string;
  answeringFor: string[];
  followup: { question: string; options: string[] } | null;
  mode: AnswerMode | null;
  /** Where the conversation is heading, when the model saw it. */
  goal: { kind: GoalKind; why: string } | null;
  /** Library documents the model says to use, by written name. */
  useThis: Array<{ name: string; why: string }>;
} {
  let answeringFor: string[] = [];
  let followup: { question: string; options: string[] } | null = null;
  let mode: AnswerMode | null = null;
  let goal: { kind: GoalKind; why: string } | null = null;
  const useThis: Array<{ name: string; why: string }> = [];
  const kept: string[] = [];
  for (const raw of answer.split("\n")) {
    const md = raw.trim().match(/^\*{0,2}Mode:?\*{0,2}:?\s*\**\s*(answer|engineering|compliance|explore|deviation)\b/i);
    if (md && !mode) { mode = md[1].toLowerCase() as AnswerMode; continue; }
    const ht = raw.trim().match(/^\*{0,2}Heading toward:?\*{0,2}:?\s*\**\s*([a-z]+)\**\s*(?:[—–:-]+\s*(.*))?$/i);
    if (ht) {
      const kind = ht[1].toLowerCase();
      if (!goal && (GOAL_KINDS as readonly string[]).includes(kind)) {
        goal = { kind: kind as GoalKind, why: (ht[2] ?? "").replace(/\*\*/g, "").trim().slice(0, 200) };
      }
      continue;
    }
    const ut = raw.trim().match(/^(?:[-*•]\s*)?\*{0,2}Use this:?\*{0,2}:?\s*(.+)$/i);
    if (ut) {
      const body = ut[1].replace(/\*\*/g, "").trim();
      const [namePart, ...whyParts] = body.split(/\s+[—–]\s+|\s+-\s+/);
      const name = namePart.replace(/^["“'`]|["”'`]$/g, "").trim();
      if (name && useThis.length < 3) useThis.push({ name: name.slice(0, 160), why: whyParts.join(" - ").trim().slice(0, 200) });
      continue;
    }
    const af = raw.trim().match(/^\*{0,2}Answering for:?\*{0,2}:?\s*(.+)$/i);
    if (af && answeringFor.length === 0) {
      answeringFor = af[1].replace(/\*\*/g, "").split(/\s*[·•|]\s*/).map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 80).slice(0, 6);
      continue;
    }
    const oq = raw.trim().match(/^\*{0,2}One question:?\*{0,2}:?\s*(.+)$/i);
    if (oq && !followup) {
      const [q, opts] = oq[1].replace(/\*\*/g, "").split(/\s*\|\s*options?:\s*/i);
      const options = (opts ?? "").split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
      if (q.trim()) followup = { question: q.trim().slice(0, 240), options };
      continue;
    }
    kept.push(raw);
  }
  return { answer: kept.join("\n").trim(), answeringFor, followup, mode, goal, useThis };
}

/** "B31 — EP-5-5-1.pdf" → "EP 5-5-1": the designation a reader would write,
 *  else the file name without its extension. */
export function docDesignation(documentName: string): string {
  const name = documentName.replace(/\.pdf$/i, "").trim();
  const m = name.match(/\b([A-Z]{1,6})[- ]?(\d+(?:[-.]\d+)+[A-Z]?)\b/);
  return m ? `${m[1]} ${m[2]}` : name;
}

/** The clause a quoted sentence sits under: the last clause number printed
 *  before it in the passage ("6.2.3 Slip-on flanges…"), else the number of
 *  the section heading in force. null when neither has one. */
export function clauseFor(quote: string, highlight: string | null | undefined, section: string | null | undefined): string | null {
  const at = highlight ? quote.indexOf(highlight) : -1;
  const before = at >= 0 ? quote.slice(0, at + Math.min(12, highlight!.length)) : quote.slice(0, 40);
  let last: string | null = null;
  // A clause number is printed before capitalised text ("6.2.3 Slip-on…");
  // a value ("CE of 0.43 per…") isn't, so it can't pose as one.
  for (const m of before.matchAll(/(?:^|[\s(])(\d{1,2}(?:\.\d{1,3}){1,4})\.?(?=\s+[A-Z(])/g)) last = m[1];
  if (last) return last;
  const sec = section?.match(/^\s*(?:SECTION\s+)?(\d{1,2}(?:\.\d{1,3}){0,4})\b/i);
  return sec ? sec[1] : null;
}

/** A quote you can paste anywhere and still trace: designation, clause,
 *  the exact words, page. Web sources carry their title and address. */
export function referencedQuote(c: {
  documentName?: string; section?: string | null; page?: number; quote?: string; highlight?: string;
  url?: string; title?: string;
}): string {
  const words = (c.highlight ?? c.quote ?? "").replace(/\s+/g, " ").trim();
  if (c.url) return `"${words}" - ${c.title ?? c.url}, ${c.url}`;
  const doc = docDesignation(c.documentName ?? "Document");
  const clause = clauseFor(c.quote ?? "", c.highlight, c.section);
  return `${doc}${clause ? ` §${clause}` : ""}: "${words}"${c.page ? ` (p.${c.page})` : ""}`;
}

/** Does this line carry its provenance — a [n] citation, or an explicit
 *  "you said / you told me" for a fact the user supplied? Words about "the
 *  form" or "your WPS" count only when the answer really read a file the
 *  asker attached (`attached`): with nothing attached there is no form, so
 *  "Found nothing that forbids it" is a claim like any other. */
export function hasSource(text: string, opts: { attached?: boolean } = {}): boolean {
  if (/\[\d{1,3}\]/.test(text)) return true;
  if (/\b(you said|you told|you mentioned|you stated|from your question)\b/i.test(text)) return true;
  const t = text.replace(/\*\*/g, "").trim();
  if (opts.attached) {
    if (/\b(per your|from your (?:photo|attachment|form|forms|documents?|files?))\b/i.test(t)) return true;
    // What was read off the asker's own documents is sourced by them, not
    // by the library ("Found: 1/8 in on WPS-101").
    if (/^(found|on the form|on your|your (?:form|wps|pqr|procedure|document))\b/i.test(t)) return true;
    if (/\b(on|in) (?:the|your) (?:attached )?(?:form|forms|wps|pqr|procedure|attachment|document)s?\b/i.test(t)) return true;
  }
  // A label states no fact: a lead-in that ends with a colon ("Root gap:"),
  // one word ("Yes."), or the form check's own heading. Any other short
  // line ("PWHT is not required", "Max 450 psi") needs its source.
  if (t.length <= 80 && (/:$/.test(t) || !/\s/.test(t) || /^checked and ok\.?$/i.test(t))) return true;
  return false;
}

/** Documents-only, enforced in code: any line the model itself marked as
 *  coming from outside the library is removed before the reader sees it,
 *  and one line says how many — nothing vanishes silently. (A model that
 *  adds outside knowledge WITHOUT marking it can't be caught here; the
 *  prompt forbids it, and this catches every case it confesses to.) */
export function enforceDocumentsOnly(answer: string): { answer: string; removed: number } {
  let removed = 0;
  // The Extra knowledge section is general knowledge by design, shown under
  // its own "not from your documents" label: its lines stay.
  let inExtra = false;
  const kept = answer.split("\n").filter((line) => {
    // A section label ("**Extra knowledge:**") opens or closes the section;
    // a bullet that starts with bold ("- **Note:** ...") does not. Only a
    // dash or star FOLLOWED BY A SPACE is a bullet: "**" is bold.
    const label = line.trim().match(/^#{0,3}\s*\*\*([^*]+?):?\*\*:?/);
    if (label && !/^[-*•]\s/.test(line.trim())) inExtra = EXTRA_LABEL.test(label[1].trim());
    if (inExtra) return true;
    const outside = /\(not from (?:your|the) library[^)]*\)/i.test(line);
    if (outside) removed++;
    return !outside;
  });
  let out = kept.join("\n");
  if (removed > 0) {
    out += `\n\n! ${removed} statement${removed === 1 ? "" : "s"} not backed by your documents ` +
      `${removed === 1 ? "was" : "were"} removed - this library answers from its documents only.`;
  }
  return { answer: out, removed };
}

/** "line class: not given" — a fact the answer depends on that the asker
 *  hasn't supplied. Rendered as a dashed chip that invites the value. */
export function isMissingFact(chip: string): boolean {
  return /:\s*(?:not given|unknown|not stated|\?)\s*$/i.test(chip);
}

export interface StructuredAnswer {
  hero: string | null;
  /** What would settle an unsettled answer, and the best reading meanwhile. */
  settle: AnswerBlock[];
  /** The full provision-by-provision chain — the forwardable proof. */
  trail: AnswerBlock[];
  /** What to watch out for: what the user didn't ask about but should
   *  know before acting (shown as "Watch out for"; "Don't miss" before). */
  dontMiss: AnswerBlock[];
  /** How the governing documents and requirements connect for this case. */
  ties: AnswerBlock[];
  /** General engineering knowledge, NOT from the documents: shown
   *  collapsed under its own label, never part of the proof. */
  extra: AnswerBlock[];
  /** The chain to the answer: numbered steps, with group headings. */
  why: AnswerBlock[];
  /** Conditions, approvals, hold points, verifications — the checklist. */
  before: AnswerBlock[];
  /** Everything useful but not needed to act — shown collapsed. */
  more: AnswerBlock[];
}

const MAX_WHY = 4;
const MAX_BEFORE = 6;
const MAX_DONT_MISS = 4;
const MAX_TIES = 6;
const MAX_EXTRA = 6;
const SETTLE_LABEL = /^(to settle this|i can settle this|what would settle)/i;
const TRAIL_LABEL = /^(engineering trail|full trail|proof chain|engineering logic)/i;
const DONT_MISS_LABEL = /^(don'?t miss|do not miss|watch out(?: for)?|watch for|look out for)/i;
const TIES_LABEL = /^(how (?:it|this|these|they|the (?:documents|requirements)) (?:all )?(?:ties?|fits?|connects?|link)(?: together| up)?|ties together|how the documents connect)/i;
export const EXTRA_LABEL = /^(extra knowledge|general (?:engineering )?knowledge|from general (?:engineering )?practice|beyond your (?:documents|library))/i;
const BEFORE_LABEL = /^(before you (act|install|use|proceed|start)|check|checks|verify|verification|hold points?|conditions?|what to check)\b/i;
const MORE_LABEL = /^(more|further|to go further|related|background|also|technical query|tq|draft|notes?|reference)\b/i;
const WHY_LABEL = /^(why|basis|key points|reasoning|how this was decided)\b/i;

/** Sort parsed blocks into the answer's four parts. Labels name the part;
 *  any other heading is a group INSIDE the current part (a checklist answer's
 *  "### Preheat" groups stay under Why). "!" imperatives always land in the
 *  checklist, and Check: lines too — the reader acts on them. Older answers
 *  ("Basis", "Check", "To go further I need") map onto the same parts. */
export function structureAnswer(input: AnswerBlock[], mode: AnswerMode | null = null): StructuredAnswer {
  let blocks = input;
  const out: StructuredAnswer = { hero: null, settle: [], why: [], trail: [], ties: [], before: [], dontMiss: [], extra: [], more: [] };
  let part: "settle" | "why" | "trail" | "ties" | "before" | "dontMiss" | "extra" | "more" = "why";
  // No "Answer:" line, but the answer is laid out in the stepped sections:
  // its opening paragraph is the answer. Without this, a model that skipped
  // the label lost the whole stepped view.
  const sectioned = blocks.some((b) => b.type === "label" && [WHY_LABEL, BEFORE_LABEL, DONT_MISS_LABEL, TIES_LABEL, EXTRA_LABEL, TRAIL_LABEL].some((re) => re.test(b.text)));
  if (!blocks.some((b) => b.type === "hero") && sectioned && blocks[0]?.type === "text") {
    blocks = [{ type: "hero", text: blocks[0].text }, ...blocks.slice(1)];
  }
  for (const b of blocks) {
    if (b.type === "hero" && out.hero === null) { out.hero = b.text; continue; }
    if (b.type === "label") {
      if (WHY_LABEL.test(b.text)) { part = "why"; continue; }
      if (SETTLE_LABEL.test(b.text)) { part = "settle"; continue; }
      if (TRAIL_LABEL.test(b.text)) { part = "trail"; continue; }
      if (DONT_MISS_LABEL.test(b.text)) { part = "dontMiss"; continue; }
      if (TIES_LABEL.test(b.text)) { part = "ties"; continue; }
      if (EXTRA_LABEL.test(b.text)) { part = "extra"; continue; }
      if (BEFORE_LABEL.test(b.text)) { part = "before"; continue; }
      if (MORE_LABEL.test(b.text)) { part = "more"; out.more.push(b); continue; }
      out[part].push(b);
      continue;
    }
    // General knowledge stays in its own walled-off part, whatever its form.
    if (part === "extra") { out.extra.push(b); continue; }
    if (b.type === "important") { (part === "dontMiss" ? out.dontMiss : out.before).push(b); continue; }
    // Only the "Check:" LABEL (older answers: "**Check:** verify the table").
    // A line that just starts with the word ("Check the flange faces",
    // "Checked and OK") keeps its words: stripping it lost the verb.
    const CHECK_LABEL = /^(?:\*\*Check:\*\*:?|\*\*Check\*\*:|Check:)\s*/i;
    if (CHECK_LABEL.test(b.text)) {
      out.before.push({ type: "bullet", text: b.text.replace(CHECK_LABEL, "") });
      continue;
    }
    // Filler the model sometimes leaves behind.
    if (/^(details|see) (below|above)\.?$/i.test(b.text.trim())) continue;
    out[part].push(b);
  }
  // A Why bullet that only repeats a checklist imperative is noise.
  const norm = (t: string) => t.toLowerCase().replace(/\[\d{1,3}\]|\*\*|[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  const imperatives = new Set(out.before.map((b) => norm(b.text)));
  out.why = out.why.filter((b) => b.type !== "bullet" || !imperatives.has(norm(b.text)));
  // A group heading left with nothing under it goes.
  const dropEmptyLabels = (list: AnswerBlock[]) =>
    list.filter((b, i) => b.type !== "label" || (list[i + 1] && list[i + 1].type !== "label"));
  // Hard limits, so an answer can't trail off: Why is the CHAIN to the
  // answer (4 steps), the checklist is what changes the outcome (5 items).
  // Overflow moves under More instead of vanishing. A requirements-list
  // answer — Why grouped under headings — is exempt: there, completeness
  // is the point. "!" MUSTs are never moved.
  const maxWhy = mode === "explore" ? 8 : MAX_WHY;
  const maxDontMiss = mode === "explore" ? 6 : MAX_DONT_MISS;
  if (!out.why.some((b) => b.type === "label")) {
    const steps = out.why.filter((b) => b.type === "bullet");
    if (steps.length > maxWhy) {
      const extra = new Set(steps.slice(maxWhy));
      out.more = [{ type: "label", text: "More of the reasoning" }, ...out.why.filter((b) => extra.has(b)), ...out.more];
      out.why = out.why.filter((b) => !extra.has(b));
    }
  }
  const checks = out.before.filter((b) => b.type === "bullet");
  if (checks.length > MAX_BEFORE) {
    const extra = new Set(checks.slice(MAX_BEFORE));
    out.more = [...out.more, { type: "label", text: "More checks" }, ...out.before.filter((b) => extra.has(b))];
    out.before = out.before.filter((b) => !extra.has(b));
  }
  if (out.dontMiss.length > maxDontMiss) {
    out.more = [...out.more, { type: "label", text: "Also worth knowing" }, ...out.dontMiss.slice(maxDontMiss)];
    out.dontMiss = out.dontMiss.slice(0, maxDontMiss);
  }
  out.why = dropEmptyLabels(out.why);
  out.before = dropEmptyLabels(out.before);
  out.more = dropEmptyLabels(out.more);
  out.trail = dropEmptyLabels(out.trail).slice(0, 14);
  out.ties = dropEmptyLabels(out.ties).slice(0, MAX_TIES);
  out.extra = dropEmptyLabels(out.extra).slice(0, MAX_EXTRA);
  out.settle = dropEmptyLabels(out.settle);
  return out;
}

/** Lowercased, whitespace-collapsed, quote/dash-unified copy of `s`, with a
 *  map from each normalized index back to the original index. */
function normalizeWithMap(s: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < s.length; i++) {
    let ch = s[i];
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      ch = " ";
      lastSpace = true;
    } else {
      lastSpace = false;
      if (ch === "“" || ch === "”" || ch === "″") ch = '"';
      else if (ch === "‘" || ch === "’" || ch === "′") ch = "'";
      else if (ch === "–" || ch === "\u2014" || ch === "‐" || ch === "‑") ch = "-";
      else ch = ch.toLowerCase();
    }
    norm += ch;
    map.push(i);
  }
  return { norm, map };
}

/** Find `span` inside `source` despite whitespace, case, and quote/dash
 *  differences, and return the source's OWN text for it (so the page viewer
 *  matches the PDF's text layer). Falls back to the longest piece around an
 *  ellipsis, then to the stretch between the span's first and last words.
 *  null when the model's words aren't really in the passage. */
export function locateSpan(source: string, span: string): string | null {
  if (!source || !span) return null;
  const src = normalizeWithMap(source);
  const slice = (start: number, len: number) =>
    source.slice(src.map[start], src.map[start + len - 1] + 1).trim();
  const find = (needle: string): string | null => {
    const n = normalizeWithMap(needle).norm.trim();
    if (n.length < 8) return null;
    const at = src.norm.indexOf(n);
    return at >= 0 ? slice(at, n.length) : null;
  };
  const direct = find(span);
  if (direct) return direct;
  const pieces = span.split(/\s*(?:\.\.\.|…)\s*/).filter((p) => p.trim().length >= 15)
    .sort((a, b) => b.length - a.length);
  for (const p of pieces) {
    const hit = find(p);
    if (hit) return hit;
  }
  // Ends-anchored: the first and last six words both present, in order, at
  // most 400 chars apart — the model paraphrased the middle.
  const words = normalizeWithMap(span).norm.trim().split(" ");
  if (words.length >= 12) {
    const head = words.slice(0, 6).join(" ");
    const tail = words.slice(-6).join(" ");
    const a = src.norm.indexOf(head);
    if (a >= 0) {
      const b = src.norm.indexOf(tail, a + head.length);
      if (b >= 0 && b + tail.length - a <= 400) return slice(a, b + tail.length - a);
    }
  }
  return null;
}

/** A display window of `text` around `highlight`: up to `radius` chars of
 *  context either side, cut at word boundaries. null when the highlight
 *  isn't in the text. */
export function quoteWindow(
  text: string, highlight: string, radius = 220,
): { before: string; hit: string; after: string; clippedStart: boolean; clippedEnd: boolean } | null {
  if (!text || !highlight) return null;
  const at = text.indexOf(highlight);
  if (at < 0) return null;
  const end = at + highlight.length;
  let from = Math.max(0, at - radius);
  let to = Math.min(text.length, end + radius);
  if (from > 0) { const sp = text.indexOf(" ", from); if (sp >= 0 && sp < at) from = sp + 1; }
  if (to < text.length) { const sp = text.lastIndexOf(" ", to); if (sp > end) to = sp; }
  return {
    before: text.slice(from, at), hit: highlight, after: text.slice(end, to),
    clippedStart: from > 0, clippedEnd: to < text.length,
  };
}

/** Parse the model's structured answer into renderable blocks:
 *  "**Answer:** …" → hero; "**Basis:**" / "**Check:**" → label;
 *  "- …" → bullet; "! …" (or IMPORTANT:/WARNING:/MUST:/Note:) → important —
 *  the draw-your-eyes-here emphasis tier; anything else → text. Never
 *  throws — a model that ignores the format degrades to text blocks. */
export function parseAnswerBlocks(answer: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  // "**Answer:**" alone on its own line, direct answer on the NEXT line — a
  // shape models produce constantly. Without this flag the marker line
  // parsed as junk (a one-char "*" hero) and the real answer fell through
  // as plain text.
  let heroPending = false;
  // The answer line is the hero wherever it lands. A model that opens with a
  // line of its own ("I read your file in full.") used to push "**Answer:**"
  // off the top, and then no hero was found and the whole stepped answer
  // (Why, Before you act, Watch out for) fell back to one flat block. Short
  // chatter before the answer line goes; anything longer stays, after it.
  // A short opening before the Answer line is dropped only when it is
  // plainly filler ("I read your file in full.", "Sure, here is…") and says
  // nothing about what was NOT read or known. "I could only read pages 1 to
  // 40." is a caveat the person needs: it stays, after the answer.
  const FILLER = /^(sure|certainly|of course|ok(ay)?\b|here(['’]s| is| are)|i(['’]ve| have)? (read|reviewed|looked|checked|went|gone|searched)|based on|according to|looking at|let me|thanks|thank you|got it|understood|great question)/i;
  const CAVEAT = /\b(not|no|only|cannot|unable|missing|except|but|however|without|partly|partial|unreadable|blurry|truncated|unclear|unsure|left out|cut off|could ?n['’]?t|can['’]?t|did ?n['’]?t|was ?n['’]?t|is ?n['’]?t|does ?n['’]?t)\b/i;
  const setHero = (text: string) => {
    const before = blocks.splice(0, blocks.length);
    const chatter = before.every((b) => b.type === "text") && before.reduce((n, b) => n + b.text.length, 0) <= 400
      && (before.length === 0 || FILLER.test(before[0].text.replace(/^[*_\s]+/, ""))) && !before.some((b) => CAVEAT.test(b.text));
    blocks.push({ type: "hero", text });
    if (!chatter) blocks.push(...before);
  };
  const hasHero = () => blocks.some((b) => b.type === "hero");
  for (const raw of answer.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (!hasHero() && /^\*{0,2}Answer:?\*{0,2}:?\s*$/i.test(line)) { heroPending = true; continue; }
    if (heroPending) {
      heroPending = false;
      if (!/^[-*•#!]/.test(line)) { setHero(line); continue; }
    }
    const hero = line.match(/^\*{0,2}Answer:?\*{0,2}:?\s*(.+)$/i);
    if (hero && !hasHero()) { setHero(hero[1].trim()); continue; }
    const important = line.match(/^(?:!\s+|[-*•]\s+!\s+|\*{0,2}(?:IMPORTANT|WARNING|MUST|CRITICAL):?\*{0,2}:?\s+|\*{0,2}(?:Note|NOTE|Caution|CAUTION|Gap|GAP)s?:\*{0,2}\s*)(.+)$/);
    if (important) { blocks.push({ type: "important", text: important[1].trim() }); continue; }
    const label = line.match(/^\*{0,2}([A-Z][A-Za-z0-9 /&()'.’-]{2,58}?):\*{0,2}\s*(.*)$/);
    if (label && !line.startsWith("-") && label[2].length === 0) {
      blocks.push({ type: "label", text: label[1].trim() });
      continue;
    }
    // Group headings inside a long Basis: the model writes them as a line
    // that is ENTIRELY bold ("**Governing documents (which wins)**") or a
    // markdown heading. These used to fall through to plain text — every
    // section header of a big answer rendered at body size, which is what
    // turned rich answers into an unscannable wall.
    // Markdown headings run long when the model names a table ("### Table 1
    // — Applicable SEMI Programs … (EP 19-1-1, p.4) [2]"); past 70 chars
    // they used to render as literal "### …" text.
    const boldHeading = line.match(/^\*\*([^*]{3,70})\*\*$/) ?? line.match(/^#{1,4}\s+(.{3,140})$/);
    if (boldHeading) {
      blocks.push({ type: "label", text: boldHeading[1].replace(/\s*\[\d{1,3}\]/g, "").replace(/\*\*/g, "").replace(/:$/, "").trim() });
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.+)$/) ?? line.match(/^\d{1,2}[.)]\s+(.+)$/);
    if (bullet) { blocks.push({ type: "bullet", text: bullet[1].trim() }); continue; }
    blocks.push({ type: "text", text: line });
  }
  // Run-on pass: a hero — or a bare paragraph — long past what a "direct
  // answer in two sentences" can be gets exploded into headline + bullets
  // + escalated note, so a model that crams everything into one breath
  // still renders sectioned.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.type !== "hero" && !(b.type === "text" && b.text.length > 320)) continue;
    // A verdict ("NOT SETTLED — …") is not a clause to split on: the em dash
    // after it used to cut the badge off its own sentence and scatter the
    // rest into Why. Explode only what follows the verdict, and only when
    // the answer box genuinely can't hold it (it holds two full sentences).
    const verdict = b.type === "hero" ? matchVerdict(b.text)?.[0] ?? "" : "";
    const parts = explodeRunOn(b.text.slice(verdict.length), b.type === "hero" ? 420 : RUN_ON_MAX);
    if (!parts) continue;
    if (verdict) parts[0] = { ...parts[0], text: `${verdict}${parts[0].text}` };
    if (b.type === "text") {
      // Mid-answer paragraph: keep the lead as prose, skip the "Key points"
      // label — the bullets alone break the wall.
      parts[0] = { ...parts[0], type: "text" };
      blocks.splice(i, 1, ...parts.filter((p) => p.type !== "label"));
    } else {
      blocks.splice(i, 1, ...parts);
    }
  }
  // Paragraph runs: two-plus CONSECUTIVE prose paragraphs are a wall even
  // when bullets exist elsewhere in the answer — models often write a
  // multi-paragraph intro above their "### " groups, and that intro was
  // slipping through every other pass. Keep the first paragraph of each
  // run as prose; the rest become bullets.
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].type !== "text") continue;
    let j = i;
    let runLen = blocks[i].text.length;
    while (j + 1 < blocks.length && blocks[j + 1].type === "text") {
      j++;
      runLen += blocks[j].text.length;
    }
    if (j > i && runLen > 240) {
      for (let k = i + 1; k <= j; k++) blocks[k] = { ...blocks[k], type: "bullet" };
    }
    i = j;
  }
  // Post-pass: a short citation-free line with no sentence-ending punctuation
  // sitting right above a bullet run is a heading the model wrote as plain
  // prose ("Preheat requirements" then the bullets). Left as text it renders
  // at body size and the sections blur into one wall — promote it to label.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const next = blocks[i + 1];
    if (
      b.type === "text" && next &&
      (next.type === "bullet" || next.type === "label") &&
      b.text.length <= 60 &&
      !/\[\d/.test(b.text) &&
      !/[.!?;,]$/.test(b.text.replace(/\*+$/, "")) &&
      !/^(and|or|but|so|because|however|note)\b/i.test(b.text)
    ) {
      blocks[i] = { type: "label", text: b.text.replace(/\*+/g, "").replace(/:$/, "").trim() };
    }
  }
  return blocks;
}

export interface RetrievedChunk {
  id: string;
  document_id: string;
  page: number;
  content: string;
  rank: number;
  section?: string | null;
}

/** Merge multi-query search results by RECIPROCAL RANK, not raw score.
 *
 *  ts_rank is not calibrated across queries: a rare two-word query yields
 *  systematically higher scores than a six-word facet query, so sorting the
 *  union by raw rank let whichever query was lexically rarest crowd out the
 *  facets of a checklist question. Each batch is treated as a ranked list
 *  and fused positionally (RRF, k=60 — same constant as lib/hybridRank,
 *  which exists because exactly this mistake was made once already at the
 *  keyword/semantic seam). */
export function mergeRetrievedRRF(
  batches: RetrievedChunk[][], cap = 14, maxChars = 1600,
): RetrievedChunk[] {
  const score = new Map<string, { chunk: RetrievedChunk; s: number }>();
  for (const batch of batches) {
    batch.forEach((c, i) => {
      const prev = score.get(c.id);
      const add = 1 / (60 + i + 1);
      if (prev) prev.s += add;
      else score.set(c.id, { chunk: c, s: add });
    });
  }
  return [...score.values()]
    .sort((a, b) => b.s - a.s || a.chunk.id.localeCompare(b.chunk.id))
    .slice(0, cap)
    .map(({ chunk }) => ({ ...chunk, content: chunk.content.slice(0, maxChars) }));
}

/** Merge multi-query search results: dedupe by chunk id keeping best rank,
 *  order by rank, cap the count and each chunk's length so the prompt stays
 *  a predictable size on any provider. */
export function mergeRetrieved(
  batches: RetrievedChunk[][], cap = 14, maxChars = 1600,
): RetrievedChunk[] {
  const best = new Map<string, RetrievedChunk>();
  for (const batch of batches) {
    for (const c of batch) {
      const prev = best.get(c.id);
      if (!prev || c.rank > prev.rank) best.set(c.id, c);
    }
  }
  return [...best.values()]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, cap)
    .map((c) => ({ ...c, content: c.content.slice(0, maxChars) }));
}

/** pdf.js (bundled inside unpdf) calls Math.sumPrecise in some font/geometry
 *  paths — an ES2026 API that Node runtimes don't ship yet. Without this,
 *  ingestion fails with "Math.sumPrecise is not a function" on exactly the
 *  PDFs that exercise those paths (the bulk-upload mystery: some documents
 *  worked, some didn't). Neumaier compensated summation matches the spec's
 *  precision intent for this workload. Idempotent; a runtime that ships the
 *  real thing keeps it. */
export function ensurePdfPolyfills(): void {
  const m = Math as Math & { sumPrecise?: (values: Iterable<number>) => number };
  if (typeof m.sumPrecise !== "function") {
    m.sumPrecise = (values: Iterable<number>): number => {
      let sum = 0;
      let c = 0;
      for (const v of values) {
        const t = sum + v;
        if (Math.abs(sum) >= Math.abs(v)) c += sum - t + v;
        else c += v - t + sum;
        sum = t;
      }
      return sum + c;
    };
  }
}
