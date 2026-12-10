// lib/ai/providerCall.ts — SERVER-ONLY.
//
// One normalized text-completion call across the three BYO providers the
// knowledge libraries support. Deliberately raw fetch (no provider SDKs):
// the request shapes are small and stable, and three SDKs would be three
// dependency trees for what is ultimately one POST each.
//
// Every call runs on the ORG'S OR USER'S OWN KEY (ai_connections) — the app
// never spends its own money here. Errors are mapped to messages a
// non-developer can act on ("key rejected", "out of credits"), because the
// person seeing them is a doc controller, not an API integrator.
//
// webSearch: true turns on the provider's LIVE web tool where one exists —
// Anthropic's server-side web_search and Gemini's google_search grounding.
// OpenAI's classic chat-completions endpoint has no web tool, so there the
// flag falls back to the model's built-in knowledge; the response marks
// which of the two actually happened so the UI never overclaims.

import { noEmDash } from "@/lib/noEmDash";

export type AiProviderId = "anthropic" | "openai" | "gemini";

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  gemini: "Google (Gemini)",
};

/** Suggested models per provider — free-text everywhere, these just seed the
 *  pickers so people don't have to guess IDs. First entry = default. */
export const PROVIDER_MODEL_SUGGESTIONS: Record<AiProviderId, string[]> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  openai: ["gpt-5.1", "gpt-4o", "gpt-4o-mini"],
  gemini: ["gemini-2.5-pro", "gemini-2.5-flash"],
};

export class AiCallError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** The provider's own HTTP status, when it answered with one (a 400
     *  here means the request itself was refused, e.g. a PDF it can't open). */
    public readonly providerStatus?: number,
  ) {
    super(message);
    this.name = "AiCallError";
  }
}

function friendly(provider: AiProviderId, status: number, detail: string): AiCallError {
  const who = PROVIDER_LABELS[provider];
  if (status === 401 || status === 403) {
    return new AiCallError(`${who} rejected the API key - check it in AI settings.`, 401);
  }
  if (status === 429) {
    return new AiCallError(
      `${who} rate/credit limit hit - the key's owner may need to add credits or wait a moment.`,
      429,
    );
  }
  if (status === 404) {
    return new AiCallError(`${who} doesn't recognize that model - check the model name in AI settings.`, 400);
  }
  if (status === 529 || status === 503) {
    // Anthropic's documented "overloaded_error" and generic service
    // unavailability: their side, not the request. Reached only after the
    // automatic retries below already failed.
    return new AiCallError(
      `${who} is overloaded right now - this is on their side, not yours. Wait a few seconds and ask again.`,
      503,
    );
  }
  return new AiCallError(`${who} call failed (${status}): ${detail.slice(0, 300)}`, 502, status);
}

/** POST with automatic backoff on provider-side transient failures (529
 *  overloaded, 500/502/503). These are explicitly retryable per provider
 *  docs — a 529 surfaced to the user as a dead ask when a 1.5s-later retry
 *  would have answered. Respects the caller's abort budget: an aborted
 *  signal ends the retries immediately. */
const TRANSIENT_STATUS = new Set([500, 502, 503, 529]);
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const signal = (init.signal as AbortSignal | null | undefined) ?? undefined;
  let last: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      if (signal?.aborted) break;
    }
    last = await fetch(url, init);
    if (!TRANSIENT_STATUS.has(last.status)) return last;
  }
  return last!;
}

export interface WebSource {
  url: string;
  title: string | null;
  /** The text on that page the answer relied on (Anthropic cited_text). */
  quote?: string;
}

export interface AiCallResult {
  text: string;
  /** Live web sources the provider consulted (Anthropic/Gemini web tools). */
  webSources: WebSource[];
  /** True only when a LIVE web tool actually ran (vs model knowledge). */
  liveWeb: boolean;
  /** Exact token counts from the provider's response — feeds spend metering.
   *  With prompt caching, inputTokens is the cost-equivalent count (a cache
   *  write counts 1.25 tokens, a cache read 0.1), so a cap never
   *  under-counts. contextTokens is everything the model read on the last
   *  round, cached or not: how full its context window was. */
  usage: { inputTokens: number; outputTokens: number; webSearches?: number; contextTokens?: number };
  /** With documents + citeDocuments: each attached-document span the answer
   *  cites, in the order of the "[A<k>]" marks written into the text
   *  (k = index + 1). Anthropic only. */
  docCitations?: DocCitation[];
}

export interface AiCallImage {
  /** Base64 (no data: prefix). */
  base64: string;
  mediaType: string;   // "image/png"
}

/** A whole file handed to a model that reads documents itself (Claude):
 *  a PDF as it is (Claude gets every page's words AND its picture), or
 *  another file's words (Word, Excel, text). Titled by its file name, so
 *  the model's citations name it. */
export type AiCallDocument =
  | { kind: "pdf"; title: string; base64: string }
  | { kind: "text"; title: string; text: string };

/** One span of an attached document the answer leaned on, as the provider
 *  reported it: the exact words, and where they are. */
export interface DocCitation {
  /** Index into the documents list the call was given. */
  doc: number;
  title: string;
  /** 1-based page, PDFs only. */
  page?: number;
  /** Last page the span runs onto (inclusive), when more than one. */
  pageEnd?: number;
  quote: string;
}

export interface AiCallInput {
  provider: AiProviderId;
  model: string;
  apiKey: string;
  system: string;
  user: string;
  maxTokens?: number;
  webSearch?: boolean;
  /** Page images attached to the user turn — lets the model read tables,
   *  formulas, and figures exactly as printed. */
  images?: AiCallImage[];
  /** Whole attached files, read by the model itself. Anthropic only: other
   *  providers ignore them, so the caller sends their words and pictures
   *  instead. Placed before the images and the text, as Claude prefers. */
  documents?: AiCallDocument[];
  /** With documents: ask the provider for the exact words behind each claim
   *  (Claude's citations). Each cited span is marked "[A<k>]" in the text
   *  right after the words it backs, and listed in docCitations. */
  citeDocuments?: boolean;
  /** Receive the answer as it is generated. When set (and no live web tool
   *  is in play) the Anthropic and OpenAI calls stream; the resolved result
   *  is identical either way. Gemini and web-search calls ignore it. */
  onDelta?: (text: string) => void;
  /** With webSearch: mark each answer sentence that a web page backs with
   *  "[W<k>]", k = its 1-based index in webSources — so every web claim is
   *  tied to the page (and quoted text) it came from. Anthropic only. */
  markWebCitations?: boolean;
  /** Abort the call after this long. Callers running inside a serverless
   *  invocation use it to guarantee they get control back with time to
   *  commit — an unbounded call that outlives its function loses whatever
   *  the caller hadn't written yet. Surfaces as AiCallError status 408. */
  timeoutMs?: number;
  /** The asker stopped: abort the call (and any retries) right away. */
  signal?: AbortSignal;
  /** How hard the newest Claude models think before answering. Unset =
   *  "low" (fast). The final answer of a library question asks for
   *  "medium": better reading of tables and conditions, a little slower. */
  effort?: "low" | "medium" | "high";
  /** Anthropic: keep the instructions and the attached files in the
   *  provider's short-lived cache, so a second round in the same ask (a
   *  fetched page, a chase) re-reads them at a tenth of the price and
   *  starts sooner. */
  cache?: boolean;
}

/** AbortSignal for a call's time budget (undefined = no limit). */
const budgetSignal = (timeoutMs?: number): AbortSignal | undefined =>
  timeoutMs && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;

/** One signal that fires when either does. */
function joinSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;
  return AbortSignal.any([a, b]);
}

/** Recognise "we ran out of time", whatever the runtime calls it. */
export function isTimeoutError(e: unknown): boolean {
  if (e instanceof AiCallError) return e.status === 408;
  const name = (e as { name?: string })?.name ?? "";
  return name === "TimeoutError" || name === "AbortError";
}

const dedupeSources = (sources: WebSource[]): WebSource[] => {
  const seen = new Set<string>();
  return sources.filter((s) => {
    if (!s.url || seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  }).slice(0, 10);
};

/** Walk a text/event-stream body, yielding each `data:` payload. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.startsWith("data:")) yield buf.slice(5).trim();
}

/** How each Claude model is asked for "answer only, no hidden reasoning".
 *  Callers budget max_tokens for the ANSWER, so thinking stays off where a
 *  model allows it. The newest Opus line (and Fable/Mythos) can't turn it
 *  off — the API rejects "disabled" — so it runs at low effort with room
 *  added for the thinking on top of the answer budget. The newest Sonnet
 *  turns it off with "between_tools"; "disabled" is a 400 there too. */
export function claudeThinking(model: string, maxTokens: number, effort: "low" | "medium" | "high" = "low"): Record<string, unknown> {
  const id = model.trim().toLowerCase();
  // Room for the thinking on top of the answer budget, by how hard it thinks.
  const room = effort === "high" ? 24000 : effort === "medium" ? 14000 : 8000;
  if (/^claude-(opus-5-5|fable|mythos)/.test(id)) {
    return { max_tokens: maxTokens + room, output_config: { effort } };
  }
  if (id.startsWith("claude-sonnet-5-5")) {
    // Asked to think (a final answer): adaptive thinking at that effort.
    if (effort !== "low") return { max_tokens: maxTokens + room, thinking: { type: "adaptive" }, output_config: { effort } };
    return { max_tokens: maxTokens, thinking: { type: "between_tools" } };
  }
  return { max_tokens: maxTokens, thinking: { type: "disabled" } };
}

/** Prompt tokens as the bill sees them: a cache write costs 1.25 of a
 *  token, a cache read 0.1 (less on the newest models; this rounds up). */
type ClaudeUsage = { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
const billedInput = (u?: ClaudeUsage): number =>
  Math.round((u?.input_tokens ?? 0) + 1.25 * (u?.cache_creation_input_tokens ?? 0) + 0.1 * (u?.cache_read_input_tokens ?? 0));
const contextOf = (u?: ClaudeUsage): number =>
  (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);

/** Server-side refusal fallback: a classifier decline is re-run on the model
 *  Anthropic recommends for that category, inside the same call. Only the
 *  newest Opus and Sonnet get it; if the API ever refuses the parameter
 *  itself, the call is repeated once without it (claudeFetch). */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const wantsFallback = (model: string) => /^claude-(opus|sonnet)-5-5/.test(model.trim().toLowerCase());

async function claudeFetch(apiKey: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  const send = (withFallback: boolean) => fetchWithRetry("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      ...(withFallback ? { "anthropic-beta": FALLBACK_BETA } : {}),
    },
    body: JSON.stringify(withFallback ? { ...body, fallbacks: "default" } : body),
    signal,
  });
  if (!wantsFallback(String(body.model ?? ""))) return send(false);
  const res = await send(true);
  if (res.status !== 400) return res;
  const detail = await res.clone().text().catch(() => "");
  return /fallback|anthropic-beta/i.test(detail) ? send(false) : res;
}

/** Run one system+user prompt, return the model's text (+ web sources when
 *  webSearch ran). Throws AiCallError. The text, streamed or whole, never
 *  carries an em dash (lib/noEmDash). */
export async function callAiModel(input: AiCallInput): Promise<AiCallResult> {
  const onDelta = input.onDelta;
  const out = await callModel(onDelta ? { ...input, onDelta: (t: string) => onDelta(noEmDash(t)) } : input);
  return { ...out, text: noEmDash(out.text) };
}

async function callModel(input: AiCallInput): Promise<AiCallResult> {
  const { provider, model, apiKey, system, user, webSearch } = input;
  const maxTokens = input.maxTokens ?? 2048;
  const images = input.images ?? [];
  const signal = joinSignals(budgetSignal(input.timeoutMs), input.signal);
  const onDelta = input.onDelta;

  if (provider === "anthropic") {
    type Cite = {
      type?: string; url?: string; title?: string; cited_text?: string;
      document_index?: number; document_title?: string | null;
      start_page_number?: number; end_page_number?: number;
    };
    type Block = { type: string; text?: string; citations?: Cite[] };
    // Whole files first (Claude reads each PDF page's words and picture),
    // then pictures, then the question: the order Claude reads best.
    const documents = input.documents ?? [];
    const cite = !!input.citeDocuments && documents.length > 0;
    const docBlocks = documents.map((d, i) => ({
      type: "document",
      source: d.kind === "pdf"
        ? { type: "base64", media_type: "application/pdf", data: d.base64 }
        : { type: "text", media_type: "text/plain", data: d.text },
      title: d.title.slice(0, 400),
      // All documents or none: the API refuses a mix.
      ...(cite ? { citations: { enabled: true } } : {}),
      // The files are the big, unchanging part of the ask: cached once.
      ...(input.cache && i === documents.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
    }));
    const systemField: unknown = input.cache
      ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }]
      : system;
    const effort = input.effort ?? "low";
    // Server-side web search can pause the turn mid-way (stop_reason
    // "pause_turn"); resume by echoing the assistant content back.
    const userContent: unknown = images.length === 0 && docBlocks.length === 0
      ? user
      : [
          ...docBlocks,
          ...images.map((img) => ({
            type: "image",
            source: { type: "base64", media_type: img.mediaType, data: img.base64 },
          })),
          { type: "text", text: user },
        ];
    const messages: Array<{ role: string; content: unknown }> = [{ role: "user", content: userContent }];
    // Each attached-document span the answer cites, listed once; the text
    // gets "[A<k>]" right after the words it backs, so the caller can turn
    // it into a numbered proof like any other source.
    const docCitations: DocCitation[] = [];
    const docMark = (c: Cite): number | null => {
      if (typeof c.document_index !== "number" || !c.cited_text) return null;
      const d = documents[c.document_index];
      if (!d) return null;
      const page = typeof c.start_page_number === "number" ? c.start_page_number : undefined;
      // The API's end page is exclusive.
      const last = typeof c.end_page_number === "number" ? c.end_page_number - 1 : undefined;
      const quote = c.cited_text.replace(/\s+/g, " ").trim().slice(0, 1200);
      if (!quote) return null;
      let i = docCitations.findIndex((x) => x.doc === c.document_index && x.page === page && x.quote === quote);
      if (i < 0) {
        docCitations.push({
          doc: c.document_index, title: c.document_title || d.title, quote,
          ...(page ? { page } : {}), ...(page && last && last > page ? { pageEnd: last } : {}),
        });
        i = docCitations.length - 1;
      }
      return i + 1;
    };
    const docMarks = (cites: Cite[]): string => {
      if (!cite) return "";
      const ks: number[] = [];
      for (const c of cites) {
        const k = docMark(c);
        if (k && !ks.includes(k)) ks.push(k);
      }
      return ks.map((k) => `[A${k}]`).join("");
    };
    /** A mark goes after the words it backs, before any trailing newline. */
    const withMark = (body: string, mark: string): string => {
      if (!mark) return body;
      const tail = body.match(/\s*$/)?.[0] ?? "";
      return body.slice(0, body.length - tail.length) + mark + tail;
    };

    if (onDelta && !webSearch) {
      // Streamed variant: same request plus stream:true; text deltas go to
      // the caller as they arrive, usage comes from message_start/delta.
      const res = await claudeFetch(apiKey, {
        model, ...claudeThinking(model, maxTokens, effort), system: systemField, messages, stream: true,
      }, signal);
      if (!res.ok) throw friendly(provider, res.status, await res.text().catch(() => ""));
      if (!res.body) throw new AiCallError("The provider returned no stream.", 502);
      let text = "";
      let stopReason: string | undefined;
      const usage = { inputTokens: 0, outputTokens: 0, contextTokens: 0 };
      // Citations arrive one at a time inside the text block they back; the
      // block's mark is written when the block ends. The live preview gets
      // the words only: the final text, with its marks, replaces it.
      let blockCites: Cite[] = [];
      for await (const payload of sseData(res.body)) {
        if (!payload || payload === "[DONE]") continue;
        let ev: {
          type?: string;
          delta?: { type?: string; text?: string; stop_reason?: string; citation?: Cite };
          message?: { usage?: ClaudeUsage };
          usage?: { input_tokens?: number; output_tokens?: number };
          error?: { message?: string };
        };
        try { ev = JSON.parse(payload); } catch { continue; }
        if (ev.type === "message_start") {
          usage.inputTokens += billedInput(ev.message?.usage);
          usage.contextTokens = contextOf(ev.message?.usage);
          usage.outputTokens += ev.message?.usage?.output_tokens ?? 0;
        } else if (ev.type === "content_block_start") {
          blockCites = [];
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
          text += ev.delta.text;
          onDelta(ev.delta.text);
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "citations_delta" && ev.delta.citation) {
          blockCites.push(ev.delta.citation);
        } else if (ev.type === "content_block_stop") {
          if (blockCites.length > 0) text = withMark(text, docMarks(blockCites));
          blockCites = [];
        } else if (ev.type === "message_delta") {
          if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
          if (ev.usage?.output_tokens !== undefined) usage.outputTokens = ev.usage.output_tokens;
        } else if (ev.type === "error") {
          throw new AiCallError(`Anthropic stream error: ${ev.error?.message ?? "unknown"}`, 502);
        }
      }
      if (stopReason === "refusal") throw new AiCallError("The model declined to answer this question.", 422);
      if (!text.trim()) {
        const why = stopReason === "max_tokens"
          ? "the answer-length budget ran out before any text was produced"
          : `no text in the response (stop_reason: ${stopReason ?? "unknown"})`;
        throw new AiCallError(`The model returned an empty answer - ${why}. Try again.`, 502);
      }
      return { text, webSources: [], liveWeb: false, usage, ...(cite ? { docCitations } : {}) };
    }

    let data: {
      stop_reason?: string;
      content?: Block[];
      usage?: ClaudeUsage & { server_tool_use?: { web_search_requests?: number } };
    } = {};
    const usage = { inputTokens: 0, outputTokens: 0, webSearches: 0, contextTokens: 0 };
    for (let round = 0; round < 4; round++) {
      const res = await claudeFetch(apiKey, {
        model,
        // Claude 5-generation models THINK BY DEFAULT when this is omitted,
        // and thinking tokens come out of max_tokens before any visible
        // text. Callers here budget 200–4000 tokens for the ANSWER — with
        // default thinking, a tight budget can be consumed entirely by
        // invisible reasoning, returning zero text blocks ("empty answer").
        // This pipeline is single-turn Q&A over already-retrieved passages;
        // every token the user pays for should be answer text.
        ...claudeThinking(model, maxTokens, effort),
        system: systemField,
        messages,
        ...(webSearch
          ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }] }
          : {}),
      }, signal);
      if (!res.ok) throw friendly(provider, res.status, await res.text().catch(() => ""));
      data = (await res.json()) as typeof data;
      // Each pause_turn round bills separately — sum across rounds.
      usage.inputTokens += billedInput(data.usage);
      usage.contextTokens = contextOf(data.usage);
      usage.outputTokens += data.usage?.output_tokens ?? 0;
      usage.webSearches += data.usage?.server_tool_use?.web_search_requests ?? 0;
      if (data.stop_reason === "refusal") {
        throw new AiCallError("The model declined to answer this question.", 422);
      }
      if (data.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: data.content ?? [] });
    }
    const blocks = data.content ?? [];
    const textBlocks = blocks.filter((b) => b.type === "text");
    let text = textBlocks.map((b) => b.text ?? "").join("");
    // Per-claim provenance: the provider attaches citations to the text
    // block they support. Joining blocks used to throw that pairing away,
    // leaving a source list with no idea which sentence each one backed.
    const sourceOrder: WebSource[] = [];
    const markWeb = !!webSearch && !!input.markWebCitations;
    if (markWeb || cite) {
      const indexOf = (url: string) => sourceOrder.findIndex((s) => s.url === url);
      text = textBlocks.map((b) => {
        const marks: number[] = [];
        for (const c of markWeb ? b.citations ?? [] : []) {
          if (!c.url) continue;
          let i = indexOf(c.url);
          if (i < 0) {
            sourceOrder.push({ url: c.url, title: c.title ?? null, ...(c.cited_text ? { quote: c.cited_text.slice(0, 600) } : {}) });
            i = sourceOrder.length - 1;
          } else if (!sourceOrder[i].quote && c.cited_text) {
            sourceOrder[i].quote = c.cited_text.slice(0, 600);
          }
          if (!marks.includes(i + 1)) marks.push(i + 1);
        }
        // Marker after the cited text, before any trailing newline.
        const web = marks.map((k) => `[W${k}]`).join("");
        return withMark(b.text ?? "", web + docMarks((b.citations ?? []).filter((c) => !c.url)));
      }).join("");
    }
    if (!text.trim()) {
      // Name the reason when the provider gives one — "empty, try again" with
      // no cause is exactly the kind of dead end this app shouldn't produce.
      const why = data.stop_reason === "max_tokens"
        ? "the answer-length budget ran out before any text was produced"
        : `no text in the response (stop_reason: ${data.stop_reason ?? "unknown"})`;
      throw new AiCallError(`The model returned an empty answer - ${why}. Try again.`, 502);
    }
    const webSources = sourceOrder.length > 0 ? sourceOrder : dedupeSources(
      blocks.flatMap((b) => b.citations ?? [])
        .map((c) => ({ url: c.url ?? "", title: c.title ?? null })),
    );
    return { text, webSources, liveWeb: !!webSearch, usage, ...(cite ? { docCitations } : {}) };
  }

  if (provider === "openai") {
    const openAiMessages = [
      { role: "system", content: system },
      {
        role: "user",
        content: images.length === 0
          ? user
          : [
              ...images.map((img) => ({
                type: "image_url",
                image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
              })),
              { type: "text", text: user },
            ],
      },
    ];
    if (onDelta) {
      const res = await fetchWithRetry("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model, max_completion_tokens: maxTokens, messages: openAiMessages,
          stream: true, stream_options: { include_usage: true },
        }),
        signal,
      });
      if (!res.ok) throw friendly(provider, res.status, await res.text().catch(() => ""));
      if (!res.body) throw new AiCallError("The provider returned no stream.", 502);
      let text = "";
      const usage = { inputTokens: 0, outputTokens: 0 };
      for await (const payload of sseData(res.body)) {
        if (!payload || payload === "[DONE]") continue;
        let ev: {
          choices?: Array<{ delta?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
        };
        try { ev = JSON.parse(payload); } catch { continue; }
        const piece = ev.choices?.[0]?.delta?.content;
        if (piece) { text += piece; onDelta(piece); }
        if (ev.usage) {
          usage.inputTokens = ev.usage.prompt_tokens ?? usage.inputTokens;
          usage.outputTokens = ev.usage.completion_tokens ?? usage.outputTokens;
        }
      }
      if (!text.trim()) throw new AiCallError("The model returned an empty answer - try again.", 502);
      return { text, webSources: [], liveWeb: false, usage };
    }
    const res = await fetchWithRetry("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_completion_tokens: maxTokens,
        messages: openAiMessages,
      }),
      signal,
    });
    if (!res.ok) throw friendly(provider, res.status, await res.text().catch(() => ""));
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    if (!text.trim()) throw new AiCallError("The model returned an empty answer - try again.", 502);
    // No live web tool on chat completions — model knowledge only.
    return {
      text, webSources: [], liveWeb: false,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      },
    };
  }

  // gemini
  const res = await fetchWithRetry(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: maxTokens },
        ...(webSearch ? { tools: [{ google_search: {} }] } : {}),
      }),
      signal,
    },
  );
  if (!res.ok) throw friendly(provider, res.status, await res.text().catch(() => ""));
  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  if (!text.trim()) throw new AiCallError("The model returned an empty answer - try again.", 502);
  const webSources = dedupeSources(
    (candidate?.groundingMetadata?.groundingChunks ?? [])
      .map((g) => ({ url: g.web?.uri ?? "", title: g.web?.title ?? null })),
  );
  return {
    text, webSources, liveWeb: !!webSearch,
    usage: {
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    },
  };
}
