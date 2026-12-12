// lib/knowledge.ts — client-side access to the AI knowledge libraries.
//
// Reads go straight to supabase (RLS scopes them); anything involving the
// PDF pipeline or a provider key goes through the /api routes with a bearer
// token (same contract as lib/storage.ts).

import type { AnswerMode } from "@/lib/answerModes";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { uploadToPath, type UploadProgress } from "@/lib/storage";
import type { AiJob, JobModels } from "@/lib/ai/jobModels";

export interface KnowledgeLibrary {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  /** Standing orders injected into every question asked of this library. */
  aiInstructions: string | null;
  /** Additive AI feature toggles (Library AI setup checkboxes). */
  aiFeatures: KnowledgeAiFeatures;
  createdByName: string | null;
  createdAt: string;
  documentCount?: number;
}

export interface KnowledgeAiFeatures {
  /** Ask which aspects to answer when a question spans several (safety vs
   *  fabrication vs design…) instead of answering everything at once. */
  clarifyFacets?: boolean;
  /** Deep read: attach images of the top-cited pages to the answer so the
   *  model reads tables, typeset formulas, and figures exactly as printed. */
  visionPages?: boolean;
  /** Indexing: read EVERY page with AI vision, not just pages whose text
   *  layer is unreadable. For drawing sets where extraction can't be
   *  trusted at all. Costs per page — on by choice, not by default. */
  visionAllPages?: boolean;
  /** Owner-taught drawing-number scheme ("first two digits = unit: 20 =
   *  Crude Unit…"). Unit pairs are machine-read; the rest goes to the
   *  model verbatim. */
  decoder?: string;
  /** This library is a DRAWING SET — show the Drawing Intelligence panel
   *  (equipment census, reference audit, register export). Off by default:
   *  a standards library mentioning document numbers is not a drawing set,
   *  and unrequested drawing tooling on it reads as the app deciding what
   *  the library is. */
  drawingIntel?: boolean;
  /** Legend / symbols / line-key documents (ids from THIS library) whose
   *  content rides along with every question. Max 3. */
  legendDocIds?: string[];
  /** What this library holds. A hint for mapping and answers — every
   *  document is still profiled on its own, so a mixed library works. */
  kind?: LibraryKind;
}

export const LIBRARY_KINDS = [
  { id: "mixed", label: "Mixed - figure it out per document" },
  { id: "standards", label: "Engineering standards / practices (EPs)" },
  { id: "pipe_specs", label: "Specifications, data sheets & material lists" },
  { id: "forms", label: "Forms & checklists" },
  { id: "std_drawings", label: "Standard drawings / typical details" },
  { id: "pids", label: "P&IDs & plant drawings" },
  { id: "procedures", label: "Procedures & work instructions" },
] as const;
export type LibraryKind = typeof LIBRARY_KINDS[number]["id"];

export interface KnowledgeLibraryLink {
  id: string;
  linkedLibraryId: string;
  linkedLibraryName: string;
}

export interface KnowledgeDocument {
  id: string;
  libraryId: string;
  name: string;
  fileKey: string;
  fileSize: number | null;
  pageCount: number | null;
  pagesIndexed: number;
  status: "pending" | "indexing" | "ready" | "stale" | "error";
  error: string | null;
  createdByName: string | null;
  createdAt: string;
  /** Set when this doc mirrors a CONTROLLED document (a knowledge source)
   *  instead of a direct upload — managed by sync, not deletable by hand. */
  sourceId: string | null;
  sourceDocumentId: string | null;
  sourceRev: string | null;
  /** Pages that had no text layer and were read by AI vision instead. */
  visionPages: number;
}

/** Library answers cite (document, page, verbatim quote); internet answers
 *  cite (url, title). */
export interface KnowledgeCitation {
  n: number;
  documentId?: string;
  documentName?: string;
  page?: number;
  /** Section heading in force where the passage sits, e.g. "5.3 Pipe Supports". */
  section?: string | null;
  /** The exact passage text the answer was built from. */
  quote?: string;
  /** Equipment tags from this cited page that the answer talks about — the
   *  viewer points at them on the sheet. Drawings only. */
  tags?: string[];
  /** Which library the passage came from + its precedence tier (when the
   *  asked library has linked reference libraries). */
  libraryName?: string;
  tier?: "governing" | "reference";
  /** The exact words in `quote` that prove the claim — what the page viewer
   *  marks. Absent on older answers and when the model's span didn't match. */
  highlight?: string;
  /** How this passage bears on the answer: it settles it, limits it (a
   *  condition, exception, or a rule shown not to apply), or is context. */
  role?: "decides" | "limits" | "context";
  /** What this passage proves, in a few words. */
  claim?: string;
  url?: string;
  title?: string;
  /** Proof from a file the asker attached (read whole by the AI): where the
   *  file is stored, so the viewer can open it at the cited words. */
  attachment?: { path: string; name: string; kind: string };
  /** The last page of a cited span that runs over more than one page. */
  pageEnd?: number;
}

/** How full the AI's context window was on the final answer round, and what
 *  filled it (provider total, split by estimate). */
export interface AnswerContext {
  used: number;
  limit: number;
  parts: { files: number; library: number; instructions: number; conversation: number };
  /** The attached files went to the AI whole (it read them itself). */
  filesWhole: boolean;
  /** Part of a file was left out (too long, too many pages or rows). */
  filesCut?: boolean;
}

/** One attached file as the server read it for this answer. */
export interface FileRead {
  name: string;
  kind: string;
  pages?: number;
  textPages?: number;
  formFields?: number;
  /** It went to the AI as a document it read itself. */
  whole?: boolean;
  carried?: boolean;
  /** Why it couldn't be read at all. */
  note?: string;
  /** What was left out of it, in plain words. */
  cut?: string;
}

export type AskMode = "library" | "internet";

export interface CandidateTable {
  /** How the shortlist was made, in words. */
  basis: string;
  /** The name of the catalog the entries come from, when it is one. */
  catalog?: string | null;
  total: number;
  /** Entries matched only on a related word, left off the table. */
  related: number;
  /** Fields on which the shortlist differs — what would narrow it. */
  differ: Array<{ field: string; values: string[] }>;
  rows: Array<{
    code: string; documentId: string; documentName: string; fileKey: string | null; page: number;
    rating: string | null; service: string | null;
    attrs: Record<string, string>;
    matched: Array<{ term: string; how: "asker" | "company" | "lead" }>;
  }>;
}

export interface KnowledgeAnswer {
  answer: string;
  citations: KnowledgeCitation[];
  provider: string;
  model: string;
  mode: AskMode;
  /** Saved history row id — the handle a thumbs-up/down rating attaches to. */
  questionId?: string | null;
  /** Documents present in the library whose index is incomplete. */
  partialDocs?: string[];
  /** Documents the answer text NAMES (matched by designation against the
   *  reachable roster) — each becomes a clickable open-the-document chip
   *  inline in the answer, even when no [n] cites it. */
  mentionedDocs?: Array<{ id: string; name: string; fileKey: string; page: number; mention: string }>;
  /** Internet mode only: whether a LIVE web tool ran (vs model knowledge). */
  liveWeb?: boolean;
  /** Documents the passages referenced that no linked library contains —
   *  the "you need this book" list. */
  missingDocs?: string[];
  /** Month spend after this ask vs the asker's cap (governed workspaces). */
  budget?: { spentUsd: number; capUsd: number };
  /** How the passages were found. "keyword" is not a degraded state — it's
   *  what this product has always done, and it's excellent at exact tags.
   *  It's stated so an answer can never IMPLY a meaning-based search that
   *  didn't run. */
  retrieval?: "keyword" | "hybrid";
  /** Clarify round (opt-in feature): no answer yet — the AI found the
   *  question's answer across several distinct aspects and asks which to
   *  cover. Re-ask with `focus` to get the actual answer. */
  clarification?: { question: string; options: string[] };
  /** What the AI understood the question to be about — rendered as chips
   *  the asker can correct. "x: not given" marks a missing input. */
  answeringFor?: string[];
  /** The one question whose answer would change or finish this answer. */
  followup?: { question: string; options: string[] };
  /** The shape this answer took: direct answer, compliance check, or
   *  exploration — the model's pick unless the asker chose one. */
  answerMode?: AnswerMode;
  /** Where the conversation is heading, when the model saw it. */
  goal?: { kind: string; why: string };
  /** What the answer was allowed to draw on — always this library's
   *  documents only (and what the asker said). Shown on the answer. */
  knowledgeSource?: "documents" | "documents_and_web";
  /** Library documents to use for what the user is doing — forms,
   *  checklists, specs — resolved against the catalog. */
  suggestedDocs?: Array<{
    documentId: string; name: string; libraryName: string; fileKey: string | null;
    type: string; title: string; why: string;
    form?: { purpose: string; fillable: boolean; fieldCount: number };
  }>;
  /** Structured, clickable equipment register — attached when the question
   *  asks for equipment lists/tables. Deterministic data, never model
   *  output; every sheet reference opens the drawing with the tag ringed. */
  equipmentTable?: EquipmentTable;
  /** "Which spec should I use": the catalog filtered to a shortlist. */
  candidateTable?: CandidateTable;
  /** Reasoning Skills this question fit, shown on the answer. */
  skillsApplied?: Array<{ id: string; name: string }>;
  /** How full the AI's context window was, and with what. */
  context?: AnswerContext;
  /** The attached files and how each was read. */
  filesRead?: FileRead[];
  /** Team corrections that matched this question and were given to the AI. */
  teachings?: Array<{ id: string; text: string }>;
}

export interface EquipmentTable {
  total: number;
  truncated: boolean;
  filteredTo: string | null;
  categories: Array<{
    prefix: string;
    label: string;
    count: number;
    items: Array<{
      tag: string;
      note: string | null;
      sheets: Array<{
        documentId: string; documentName: string; page: number;
        /** "SHT 3" when the title block declared it, else "p.N". */
        sheetLabel?: string;
      }>;
    }>;
  }>;
}

export interface KnowledgeQuestion {
  id: string;
  /** Conversation this ask belongs to; null for pre-thread history. */
  threadId?: string | null;
  question: string;
  answer: string | null;
  citations: KnowledgeCitation[];
  userName: string | null;
  mode: AskMode;
  createdAt: string;
}

export interface AiConnectionInfo {
  provider: string;
  model: string;
  keyLast4: string | null;
  updatedAt: string;
  /** The SEPARATE embeddings key. Null until someone adds one — Anthropic
   *  makes no embeddings model, so a Claude chat key can't double as this. */
  embeddingProvider: string | null;
  embeddingModel: string | null;
  embeddingKeyLast4: string | null;
}

async function authToken(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Not authenticated");
  return session.access_token;
}

async function apiPost<T>(url: string, body: unknown): Promise<T> {
  const token = await authToken();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) {
    // A gateway timeout / cold-start failure answers with HTML, not JSON —
    // that's the platform, not the request. Flag it so resumable loops can
    // retry instead of treating an infrastructure hiccup as a dead end.
    const transient = !data && [408, 500, 502, 503, 504].includes(res.status);
    // Carry structured fields (e.g. agreementRequired/agreementText on 428)
    // so callers can react to more than a message string.
    throw Object.assign(
      new Error(data?.error || `HTTP ${res.status}`),
      { transient },
      data && typeof data === "object" ? data : {},
    );
  }
  return data;
}

// ── Libraries ──────────────────────────────────────────────────────────────

const mapLibrary = (r: Record<string, unknown>): KnowledgeLibrary => ({
  id: r.id as string,
  orgId: r.org_id as string,
  name: r.name as string,
  description: (r.description as string | null) ?? null,
  aiInstructions: (r.ai_instructions as string | null) ?? null,
  aiFeatures: (r.ai_features as KnowledgeAiFeatures | null) ?? {},
  createdByName: (r.created_by_name as string | null) ?? null,
  createdAt: r.created_at as string,
});

export async function listKnowledgeLibraries(orgId: string): Promise<KnowledgeLibrary[]> {
  const { data, error } = await supabase
    .from("knowledge_libraries").select("*").eq("org_id", orgId)
    .order("created_at", { ascending: true });
  if (error) return [];
  const libs = (data ?? []).map(mapLibrary);
  if (libs.length > 0) {
    const { data: docs } = await supabase
      .from("knowledge_documents").select("library_id")
      .in("library_id", libs.map((l) => l.id));
    const counts = new Map<string, number>();
    for (const d of (docs ?? []) as Array<{ library_id: string }>) {
      counts.set(d.library_id, (counts.get(d.library_id) ?? 0) + 1);
    }
    for (const l of libs) l.documentCount = counts.get(l.id) ?? 0;
  }
  return libs;
}

export async function getKnowledgeLibrary(id: string): Promise<KnowledgeLibrary | null> {
  const { data } = await supabase.from("knowledge_libraries").select("*").eq("id", id).maybeSingle();
  return data ? mapLibrary(data as Record<string, unknown>) : null;
}

export async function createKnowledgeLibrary(input: {
  orgId: string; name: string; description?: string; userId: string; userName: string;
}): Promise<KnowledgeLibrary> {
  const { data, error } = await supabase.from("knowledge_libraries").insert({
    org_id: input.orgId, name: input.name.trim(),
    description: input.description?.trim() || null,
    created_by: input.userId, created_by_name: input.userName,
  }).select().single();
  if (error) throw new Error(error.message);
  await supabase.from("audit_logs").insert({
    action: "KNOWLEDGE_LIBRARY_CREATED",
    resource_type: "knowledge_library", resource_id: (data as { id: string }).id,
    org_id: input.orgId, user_id: input.userId,
    details: { name: input.name.trim() },
  });
  return mapLibrary(data as Record<string, unknown>);
}

/** Remove knowledge documents (documentIds) or a whole library (no ids).
 *  The server works in bounded passes; this repeats until it's done and
 *  reports progress as documents go. A gateway hiccup is retried. */
export async function purgeKnowledge(
  orgId: string, libraryId: string, documentIds?: string[],
  onProgress?: (removed: number, remaining: number) => void,
): Promise<number> {
  let removed = 0;
  let misses = 0;
  for (let pass = 0; pass < 200; pass++) {
    try {
      const r = await apiPost<{ done: boolean; removedDocuments: number; remainingDocuments: number }>(
        "/api/knowledge/purge", { orgId, libraryId, ...(documentIds ? { documentIds } : {}) });
      removed += r.removedDocuments;
      onProgress?.(removed, r.remainingDocuments);
      if (r.done) return removed;
      misses = 0;
    } catch (e) {
      if (!(e as { transient?: boolean }).transient || ++misses > 3) throw e;
      await new Promise((res) => setTimeout(res, 1500 * misses));
    }
  }
  throw new Error("Removal is still running - reopen the library to finish it.");
}

export async function deleteKnowledgeLibrary(orgId: string, id: string,
  onProgress?: (removed: number, remaining: number) => void): Promise<void> {
  await purgeKnowledge(orgId, id, undefined, onProgress);
}

/** Save the library's standing AI instructions (controllers; RLS enforces). */
export async function saveLibraryAiInstructions(libraryId: string, instructions: string): Promise<void> {
  const { error } = await supabase.from("knowledge_libraries")
    .update({ ai_instructions: instructions.trim() || null }).eq("id", libraryId);
  if (error) throw new Error(error.message);
}

/** Save the library's AI feature toggles (controllers; RLS enforces). */
export async function saveLibraryAiFeatures(libraryId: string, features: KnowledgeAiFeatures): Promise<void> {
  // MERGE onto what's stored. A full replace used to wipe every key this
  // modal doesn't edit — drawingIntel, autoRead, embedBuild, the tag-reader
  // version — each time someone saved their standing instructions.
  const { data: current } = await supabase.from("knowledge_libraries")
    .select("ai_features").eq("id", libraryId).maybeSingle();
  const merged = { ...((current?.ai_features ?? {}) as Record<string, unknown>), ...features };
  const { error } = await supabase.from("knowledge_libraries")
    .update({ ai_features: merged }).eq("id", libraryId);
  if (error) {
    throw new Error(
      error.code === "PGRST204" || /ai_features/.test(error.message)
        ? "AI features need migration 20260918 - run it in Supabase first."
        : error.message,
    );
  }
}

export async function listLibraryLinks(libraryId: string): Promise<KnowledgeLibraryLink[]> {
  const { data, error } = await supabase
    .from("knowledge_library_links")
    .select("id, linked_library_id, knowledge_libraries!knowledge_library_links_linked_library_id_fkey(name)")
    .eq("library_id", libraryId);
  if (error) return [];
  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    linkedLibraryId: r.linked_library_id as string,
    linkedLibraryName:
      ((r.knowledge_libraries as { name?: string } | null)?.name as string) ?? "Library",
  }));
}

/** Replace the library's reference links with exactly this set. */
export async function setLibraryLinks(input: {
  orgId: string; libraryId: string; linkedLibraryIds: string[];
}): Promise<void> {
  const { error: delErr } = await supabase
    .from("knowledge_library_links").delete().eq("library_id", input.libraryId);
  if (delErr) throw new Error(delErr.message);
  if (input.linkedLibraryIds.length === 0) return;
  const { error } = await supabase.from("knowledge_library_links").insert(
    input.linkedLibraryIds.map((linked) => ({
      org_id: input.orgId, library_id: input.libraryId, linked_library_id: linked,
    })),
  );
  if (error) throw new Error(error.message);
}

// ── Documents + ingestion ─────────────────────────────────────────────────

const mapDocument = (r: Record<string, unknown>): KnowledgeDocument => ({
  id: r.id as string,
  libraryId: r.library_id as string,
  name: r.name as string,
  fileKey: r.file_key as string,
  fileSize: (r.file_size as number | null) ?? null,
  pageCount: (r.page_count as number | null) ?? null,
  pagesIndexed: (r.pages_indexed as number) ?? 0,
  status: (r.status as KnowledgeDocument["status"]) ?? "pending",
  error: (r.error as string | null) ?? null,
  createdByName: (r.created_by_name as string | null) ?? null,
  createdAt: r.created_at as string,
  sourceId: (r.source_id as string | null) ?? null,
  sourceDocumentId: (r.source_document_id as string | null) ?? null,
  sourceRev: (r.source_rev as string | null) ?? null,
  visionPages: (r.vision_pages as number | null) ?? 0,
});

export async function listKnowledgeDocuments(libraryId: string): Promise<KnowledgeDocument[]> {
  // Every page. One request stops at 1,000 rows without saying so — a big
  // linked library read "1k documents" and the indexer never saw the rest.
  const { rows } = await fetchAllRows<Record<string, unknown>>((from, to) => supabase
    .from("knowledge_documents").select("*").eq("library_id", libraryId)
    // Retired copies (kept for reuse, invisible to search) aren't shelf items.
    .neq("status", "retired")
    .order("created_at", { ascending: true }).order("id").range(from, to));
  return rows.map(mapDocument);
}

/** One document's row, read again (indexing progress on a shelf, without
 *  reading the whole library). Null when it is gone. */
export async function getKnowledgeDocument(documentId: string): Promise<KnowledgeDocument | null> {
  const { data, error } = await supabase
    .from("knowledge_documents").select("*").eq("id", documentId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapDocument(data as Record<string, unknown>) : null;
}

/** Upload the PDF to R2, register the document row, and drive the ingest
 *  loop until every page is indexed. onProgress reports both phases. */
export async function addKnowledgeDocument(input: {
  orgId: string; libraryId: string; file: File; userId: string; userName: string;
  onUpload?: (p: UploadProgress) => void;
  onIndex?: (indexed: number, total: number | null) => void;
  /** false = upload and queue only; the library's indexer drains it. Bulk
   *  uploads use this so 300 files don't wait on 300 sequential indexes. */
  index?: boolean;
}): Promise<KnowledgeDocument> {
  const safe = input.file.name.replace(/[^\w.\- ]+/g, "_");
  const fileKey = `orgs/${input.orgId}/knowledge/${input.libraryId}/${Date.now()}-${safe}`;
  await uploadToPath(input.file, fileKey, {
    contentType: input.file.type || "application/pdf",
    onProgress: input.onUpload,
  });

  const { data, error } = await supabase.from("knowledge_documents").insert({
    org_id: input.orgId, library_id: input.libraryId,
    name: input.file.name, file_key: fileKey, file_size: input.file.size,
    created_by: input.userId, created_by_name: input.userName,
  }).select().single();
  if (error) throw new Error(error.message);
  const doc = mapDocument(data as Record<string, unknown>);

  if (input.index !== false) await ingestKnowledgeDocument(doc.id, input.onIndex);
  return doc;
}

/** Drive (or resume) the batch ingest loop for a document. */
export interface IngestProgress {
  indexed: number;
  total: number | null;
  /** Pages read by AI vision so far this run (no text layer). */
  visionPages: number;
  /** Pages whose earlier transcript was reused instead of vision. */
  reusedPages?: number;
  /** Set when vision couldn't run (no key / cap reached). */
  visionSkipReason?: string | null;
  /** Set while waiting out a busy server — said, never silent. */
  waiting?: string | null;
}

// One driver per document per tab. Two loops POSTing the same document race
// each other over the same page range — the app-shell background driver and
// a library page's own loop must never overlap. (Across browsers and people
// the server holds a per-document lease: see /api/knowledge/ingest.)
const activeIngests = new Set<string>();

/** True while some loop in THIS tab is already driving the document. */
export function isIngestActive(documentId: string): boolean {
  return activeIngests.has(documentId);
}

/** The browser-wide lock every indexing loop shares: the app-shell driver
 *  (KnowledgeIndexIndicator), a library page's queue, Connect everything.
 *  One loop per browser indexes; the others wait their turn. */
export const KNOWLEDGE_DRAIN_LOCK = "mfgos.knowledge-drain";

/** Run `fn` holding KNOWLEDGE_DRAIN_LOCK. When another loop holds it,
 *  `onWaiting` is called once and `fn` runs as soon as the lock is free.
 *  Browsers without Web Locks just run `fn`. */
export async function withKnowledgeDrainLock<T>(fn: () => Promise<T>, onWaiting?: () => void): Promise<T> {
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) return fn();
  const now = { held: false, value: undefined as T | undefined };
  await locks.request(KNOWLEDGE_DRAIN_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    now.held = true;
    now.value = await fn();
  });
  if (now.held) return now.value as T;
  onWaiting?.();
  const later = { value: undefined as T | undefined };
  await locks.request(KNOWLEDGE_DRAIN_LOCK, async () => { later.value = await fn(); });
  return later.value as T;
}

// Pages that show documents hear about progress made by ANY loop in this
// tab (the app-shell driver included) and re-read that one row, instead of
// re-reading the whole library after every batch.
const ingestListeners = new Set<(documentId: string) => void>();

/** Called with the document's id whenever a loop in this tab reports
 *  progress on it. Returns the unsubscribe. */
export function onIngestProgress(listener: (documentId: string) => void): () => void {
  ingestListeners.add(listener);
  return () => { ingestListeners.delete(listener); };
}

export async function ingestKnowledgeDocument(
  documentId: string,
  onIndex?: (indexed: number, total: number | null, progress?: IngestProgress) => void,
): Promise<void> {
  // Another loop in this tab already owns the document — let it finish.
  // Progress lives on the row, so the caller's refreshes still see movement.
  if (activeIngests.has(documentId)) return;
  activeIngests.add(documentId);
  try {
    await ingestLoop(documentId, (indexed, total, progress) => {
      onIndex?.(indexed, total, progress);
      for (const l of ingestListeners) {
        try { l(documentId); } catch { /* a listener never stops indexing */ }
      }
    });
  } finally {
    activeIngests.delete(documentId);
  }
}

/** Best-effort: mark a file the browser gave up on as failed, with why. */
async function markStalled(documentId: string, reason: string): Promise<void> {
  await apiPost("/api/knowledge/ingest", { documentId, action: "stalled", reason }).catch(() => undefined);
}

async function ingestLoop(
  documentId: string,
  onIndex?: (indexed: number, total: number | null, progress?: IngestProgress) => void,
): Promise<void> {
  // Bounded loop. Vision-read pages advance in small batches (render +
  // transcribe is seconds per page), so the round budget is generous.
  //
  // Two things make this survivable. The server commits partial progress and
  // returns before the platform's kill timer, so every round moves the mark
  // forward. And a round that dies at the gateway is retried rather than
  // abandoned — progress lives on the document row, so re-POSTing is safe.
  // What we refuse to do is spin: rounds that succeed without indexing a
  // single new page mean something is genuinely wrong, and that gets said.
  let visionPages = 0;
  let reusedPages = 0;
  let lastIndexed = -1;
  let noProgressRounds = 0;
  let transientFailures = 0;
  let busyRounds = 0;
  for (let i = 0; i < 2000; i++) {
    let out: {
      done: boolean; pageCount: number; pagesIndexed: number;
      visionPages?: number; reusedPages?: number; visionSkipReason?: string | null;
      /** Another worker holds the document right now (server lease). */
      busy?: boolean; message?: string;
    };
    try {
      out = await apiPost("/api/knowledge/ingest", { documentId });
      transientFailures = 0;
    } catch (e) {
      if ((e as { transient?: boolean }).transient && transientFailures >= 4) {
        await markStalled(documentId, "The server timed out 5 times in a row reading this file (usually heavy load). Repair in Library health, at the top of the library's page, retries it.");
      }
      if (!(e as { transient?: boolean }).transient || ++transientFailures > 4) throw e;
      // Back off and pick up where the last committed batch stopped — and
      // say so: a busy server is information, not something to hide.
      const wait = 1500 * transientFailures;
      onIndex?.(Math.max(0, lastIndexed), null, {
        indexed: Math.max(0, lastIndexed), total: null, visionPages, reusedPages,
        waiting: `The server is busy - trying again in ${Math.round(wait / 1000)}s (attempt ${transientFailures + 1} of 5). Pages already read are saved.`,
      });
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (out.busy) {
      // Someone else is reading this file (another person, another tab, the
      // server's own drain), or this loop's last request is still finishing
      // on the server. A lease lasts a minute: look again a few times, then
      // leave the file to whoever has it.
      if (++busyRounds > 3) {
        throw Object.assign(new Error(out.message || "This file is being indexed by someone else right now."), { busy: true });
      }
      const at = out.pagesIndexed ?? Math.max(0, lastIndexed);
      onIndex?.(at, out.pageCount ?? null, {
        indexed: at, total: out.pageCount ?? null, visionPages, reusedPages,
        waiting: "Someone else is indexing this file right now - checking again in 25s. Nothing is read twice.",
      });
      await new Promise((r) => setTimeout(r, 25_000));
      continue;
    }
    busyRounds = 0;
    visionPages += out.visionPages ?? 0;
    reusedPages += out.reusedPages ?? 0;
    onIndex?.(out.pagesIndexed, out.pageCount, {
      indexed: out.pagesIndexed, total: out.pageCount,
      visionPages, reusedPages, visionSkipReason: out.visionSkipReason ?? null,
    });
    if (out.done) return;

    noProgressRounds = out.pagesIndexed > lastIndexed ? 0 : noProgressRounds + 1;
    lastIndexed = Math.max(lastIndexed, out.pagesIndexed);
    if (noProgressRounds >= 3) {
      // Recorded on the file, so it stops being retried at every login and
      // the Health panel says why.
      await markStalled(documentId,
        `No page could be read in the time one server request allows (stuck at page ${out.pagesIndexed + 1}` +
        `${out.pageCount ? ` of ${out.pageCount}` : ""}). Repair in Library health, at the top of the library's page, retries it.`);
      throw new Error(
        `Indexing stalled at page ${out.pagesIndexed}${out.pageCount ? ` of ${out.pageCount}` : ""} - ` +
        "that page is taking longer than one server run allows. Turn off \"Index every page with " +
        "AI vision\" in Library AI setup if it's on, then rebuild.",
      );
    }
  }
  throw new Error("Indexing did not finish - reopen the library to resume.");
}

/** Thumbs-up/down on an answer. 1 = useful (its cited pages will seed
 *  retrieval for similar future questions), -1 = wrong/missed, 0 = clear. */
export async function rateKnowledgeAnswer(questionId: string, rating: 1 | -1 | 0, why?: { reasons?: string[]; note?: string }): Promise<void> {
  await apiPost("/api/knowledge/feedback", {
    questionId, rating,
    ...(why?.reasons !== undefined ? { reasons: why.reasons } : {}),
    ...(why?.note !== undefined ? { note: why.note } : {}),
  });
}

/** What the team has taught the AI so far: answers marked right (their
 *  pages lead similar questions) and corrections (said back to the AI on
 *  similar questions). Null when a count can't be read. */
export async function learningCounts(orgId: string): Promise<{ right: number | null; taught: number | null }> {
  const count = async (build: () => PromiseLike<{ count: number | null; error: unknown }>) => {
    try { const { count: n, error } = await build(); return error ? null : n ?? 0; } catch { return null; }
  };
  const [right, taught] = await Promise.all([
    count(() => supabase.from("knowledge_questions").select("id", { count: "exact", head: true })
      .eq("org_id", orgId).eq("rating", 1)),
    count(() => supabase.from("knowledge_questions").select("id", { count: "exact", head: true })
      .eq("org_id", orgId).eq("rating", -1).not("feedback_note", "is", null)),
  ]);
  return { right, taught };
}

export async function deleteKnowledgeDocuments(orgId: string, libraryId: string, ids: string[],
  onProgress?: (removed: number, remaining: number) => void): Promise<number> {
  if (ids.length === 0) return 0;
  return purgeKnowledge(orgId, libraryId, ids, onProgress);
}

// ── Ask + history ─────────────────────────────────────────────────────────

export async function askKnowledgeLibrary(
  orgId: string, libraryId: string, question: string, mode: AskMode = "library",
  focus?: string[], inputs?: string,
  /** Conversation continuation: prior turns + the thread they belong to. */
  thread?: { history: Array<{ question: string; answer: string }>; threadId: string },
): Promise<KnowledgeAnswer> {
  return apiPost<KnowledgeAnswer>("/api/knowledge/ask", {
    orgId, libraryId, question, mode,
    ...(focus && focus.length > 0 ? { focus } : {}),
    ...(inputs ? { inputs } : {}),
    ...(thread ? { history: thread.history, threadId: thread.threadId } : {}),
  });
}

/** A calculation answer that stopped because it needs user-specific values
 *  (test temperature, design pressure…) starts with a **Need:** line —
 *  detect it so the UI can ask instead of showing a dead-end answer. */
export function parseNeedPrompt(answer: string): string | null {
  const m = answer.trim().match(/^\*\*Need:\*\*\s*([\s\S]+)$/);
  return m ? m[1].trim() : null;
}

/** Ask memory: search the ORG's past Q&A before spending a fresh AI call.
 *  FTS via the generated search_tsv (websearch syntax); falls back to a plain
 *  ilike on a pre-migration DB so the feature degrades, never breaks. */
export interface PastAsk {
  id: string; library_id: string; question: string; answer: string;
  user_name: string | null; created_at: string;
  citations: unknown;
}
export async function searchAskHistory(
  orgId: string, query: string, limit = 5,
): Promise<PastAsk[]> {
  const q = query.trim();
  if (q.length < 8) return []; // too short to mean anything
  try {
    const { data, error } = await supabase
      .from("knowledge_questions")
      .select("id, library_id, question, answer, user_name, created_at, citations")
      .eq("org_id", orgId)
      .textSearch("search_tsv", q, { type: "websearch", config: "english" })
      .order("created_at", { ascending: false })
      .limit(limit);
    if (!error && data) return data as PastAsk[];
  } catch { /* fall through */ }
  const { data } = await supabase
    .from("knowledge_questions")
    .select("id, library_id, question, answer, user_name, created_at, citations")
    .eq("org_id", orgId)
    .ilike("question", `%${q.slice(0, 60).replace(/[%_]/g, " ")}%`)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data as PastAsk[]) ?? [];
}

export async function listKnowledgeQuestions(
  libraryId: string, limit = 25,
): Promise<KnowledgeQuestion[]> {
  const { data, error } = await supabase
    .from("knowledge_questions").select("*").eq("library_id", libraryId)
    .order("created_at", { ascending: false }).limit(limit);
  if (error) return [];
  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    threadId: (r.thread_id as string | null) ?? null,
    question: r.question as string,
    answer: (r.answer as string | null) ?? null,
    citations: Array.isArray(r.citations) ? (r.citations as KnowledgeCitation[]) : [],
    userName: (r.user_name as string | null) ?? null,
    mode: (r.mode as AskMode) === "internet" ? "internet" as const : "library" as const,
    createdAt: r.created_at as string,
  }));
}

// ── AI connection (BYO keys — always via the API, never direct) ───────────

export async function getAiConnections(orgId: string): Promise<{
  org: AiConnectionInfo | null;
  personal: AiConnectionInfo | null;
  effective: AiConnectionInfo | null;
  canManageOrg: boolean;
  /** Model per AI job (lib/ai/jobModels); "main" = the main model. */
  jobModels?: JobModels;
  /** False until 20261108_job_models.sql is run. */
  jobModelsReady?: boolean;
  /** Their own average size of one use of each job. */
  jobUse?: Partial<Record<AiJob, { inputTokens: number; outputTokens: number; n: number }>>;
}> {
  const token = await authToken();
  const res = await fetch(`/api/ai/connection?orgId=${encodeURIComponent(orgId)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((data as { error?: string } | null)?.error || `Couldn't load AI settings (HTTP ${res.status})`);
  }
  return data;
}

/** Which model each AI job runs on. */
export async function saveJobModels(orgId: string, jobModels: JobModels): Promise<void> {
  await apiPost("/api/ai/connection", { orgId, action: "job-models", jobModels });
}

export async function saveAiConnection(input: {
  orgId: string; scope: "org" | "personal"; provider: string; model: string; apiKey?: string;
}): Promise<void> {
  await apiPost("/api/ai/connection", input);
}

/**
 * Save (or clear) the embeddings key.
 *
 * Deliberately a separate call from the chat key: they are different services
 * with different providers, and collapsing them is what made semantic search
 * unreachable for anyone using Claude.
 */
export async function saveEmbeddingKey(input: {
  orgId: string;
  embeddingProvider: string;
  embeddingModel?: string;
  embeddingApiKey?: string;
}): Promise<void> {
  await apiPost("/api/ai/connection", { action: "embedding", ...input });
}

export async function removeEmbeddingKey(orgId: string): Promise<void> {
  await apiPost("/api/ai/connection", { action: "embedding", orgId, clearEmbedding: true });
}

/** Live 1-word embed call against the pasted key (or the saved one when no
 *  key given) — a bad Voyage/OpenAI key fails here with a clear message. */
export async function testEmbeddingKey(input: {
  orgId: string; embeddingProvider?: string; embeddingModel?: string; embeddingApiKey?: string;
}): Promise<{ ok: boolean }> {
  return apiPost("/api/ai/connection", { action: "embedding-test", ...input });
}

/** Fields the ask API attaches to a 428 when the user hasn't yet signed the
 *  acceptable-use agreement — apiPost carries them onto the thrown Error. */
export interface AgreementRequiredError extends Error {
  agreementRequired?: boolean;
  agreementText?: string;
  agreementVersion?: string;
}

/** Record the current user's acceptance of the AI acceptable-use agreement
 *  (current version) for this workspace. */
export async function acceptAiAgreement(orgId: string): Promise<void> {
  await apiPost("/api/ai/agreement", { orgId });
}

export async function testAiConnection(input: {
  orgId: string; scope: "org" | "personal"; provider?: string; model?: string; apiKey?: string;
}): Promise<{ ok: boolean; reply?: string }> {
  return apiPost("/api/ai/connection", { ...input, action: "test" });
}

export async function removeAiConnection(orgId: string, scope: "org" | "personal"): Promise<void> {
  const token = await authToken();
  const res = await fetch("/api/ai/connection", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ orgId, scope }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

// ── AI usage meter + monthly caps ──────────────────────────────────────────

export interface AiUsageSummary {
  spentUsd: number;
  /** Part of spentUsd from indexing and other background work, not questions. */
  backgroundUsd?: number;
  capUsd: number;
  percent: number;
  inputTokens: number;
  outputTokens: number;
  asks: number;
  avgPromptTokens: number;
  monthLabel: string;
  /** Controllers only — the org-default cap and everyone's month spend. */
  orgCapUsd?: number;
  team?: Array<{
    userId: string; name: string; spentUsd: number; asks: number;
    inputTokens: number; outputTokens: number;
    /** The cap that actually applies to this person (override or default). */
    capUsd: number;
    /** True when this person has their own cap instead of the org default. */
    hasOverride: boolean;
  }>;
}

export async function getAiUsage(orgId: string): Promise<AiUsageSummary> {
  const token = await authToken();
  const res = await fetch(`/api/ai/usage?orgId=${encodeURIComponent(orgId)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((data as { error?: string } | null)?.error || `Couldn't load AI usage (HTTP ${res.status})`);
  }
  return data as AiUsageSummary;
}

/** Controllers: set the org-default monthly cap, or one person's cap when
 *  userId is given. capUsd null (with userId) clears the person's override
 *  so they fall back to the org default. */
export async function setAiCap(orgId: string, capUsd: number | null, userId?: string): Promise<void> {
  await apiPost("/api/ai/usage", { orgId, capUsd, ...(userId ? { userId } : {}) });
}

// ── Knowledge sources: doc-control containers feeding a library ────────────

export interface KnowledgeSource {
  id: string;
  sourceType: "library" | "folder";
  sourceId: string;
  sourceName: string;
  createdByName: string | null;
  createdAt: string;
  documentCount: number;
}

export interface SourceBrowseResult {
  libraries: Array<{ id: string; name: string }>;
  folders: Array<{
    id: string; name: string; libraryId: string; libraryName: string;
    parentId: string | null; pathNames: string[];
  }>;
  canManage: boolean;
}

export interface SourceSyncResult {
  added: number;
  refreshed: number;
  removed: number;
  errors: string[];
}

async function apiGet<T>(url: string): Promise<T> {
  const token = await authToken();
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) {
    // Same rule as apiPost: a gateway timeout answers with no JSON, and is
    // the platform, not the request — flagged so callers can retry.
    const transient = !data && [408, 500, 502, 503, 504].includes(res.status);
    throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { transient });
  }
  return data;
}

export async function listKnowledgeSources(orgId: string, libraryId: string): Promise<{
  sources: KnowledgeSource[]; canManage: boolean;
}> {
  return apiGet(`/api/knowledge/sources?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}`);
}

/** Document-control containers the CALLER can read (the picker's options —
 *  the server re-verifies on add, so this filter is convenience, not law). */
export async function browseKnowledgeContainers(orgId: string): Promise<SourceBrowseResult> {
  return apiGet(`/api/knowledge/sources?orgId=${encodeURIComponent(orgId)}&action=browse`);
}

export async function addKnowledgeSources(
  orgId: string,
  libraryId: string,
  add: Array<{ type: "library" | "folder"; id: string }>,
): Promise<SourceSyncResult & { linked: number }> {
  return apiPost("/api/knowledge/sources", { orgId, libraryId, add });
}

export async function syncKnowledgeSources(orgId: string, libraryId: string): Promise<SourceSyncResult> {
  return apiPost("/api/knowledge/sources", { orgId, libraryId, action: "sync" });
}

// ── Drawing intelligence (P&ID census, reference audit, register) ──────────

export interface DrawingIntel {
  sheetCount: number;
  readyCount: number;
  /** Ready documents that produced ZERO text — scanned images. */
  textlessCount?: number;
  census: import("./drawingText").EquipmentCensus;
  audit: import("./drawingText").RefAudit;
  suggestions: string[];
  /** OPC box numbers captured across the set (vision transcripts). */
  opcBoxCount?: number;
  /** Connector boxes whose number never reappears on the continuation
   *  sheet they name — the pairing check engineers do by eye. */
  opcUnreturned?: Array<{ box: string; from: string; to: string; line: string }>;
  /** Connectors with NO drawing number at all — broken by definition:
   *  nothing tells the reader where to continue. */
  opcNoRef?: Array<{ box: string; sheet: string; page: number; line: string }>;
  /** Per-sheet fact table — what each drawing actually produced. */
  sheets?: Array<{
    id: string; name: string; status: string;
    /** Pages the entity index holds NOTHING for — the fingerprint of an
     *  interrupted vision rebuild. Empty when every page produced tags. */
    gapPages?: number[];
    pages: number; pagesIndexed: number;
    chars: number; tags: number; visionPages: number;
    verdict: "text" | "vision" | "text-no-tags" | "empty" | "indexing" | "error";
    /** The identity the sheet's OWN title block declares ("025-PID-0101",
     *  or "025-A-1001 (12 sh)"). Null = no readable DRAWING NO field. */
    declared?: string | null;
    error: string | null;
  }>;
}

export async function getDrawingIntel(orgId: string, libraryId: string): Promise<DrawingIntel> {
  return apiGet(`/api/knowledge/drawing?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}&action=census`);
}

/** Controllers: wipe and re-extract everything (chunks AND entities). The
 *  page's auto-indexer picks the stale docs up immediately. */
/**
 * Hold a document back from the AI, or let it back in.
 *
 * Excluding is destructive by design: the server deletes the document's
 * indexed copy in the same call, so the boundary is true the moment the UI
 * says it is. Un-excluding only clears the flag — the next sync re-mirrors
 * and re-indexes from the CURRENT version, which is the only file the model
 * should ever be shown.
 */
export async function setDocumentAiExclusion(
  orgId: string, documentId: string, excluded: boolean,
): Promise<{ excluded: boolean; purged: number }> {
  return apiPost("/api/knowledge/exclusion", { orgId, documentId, excluded });
}

export interface SemanticProgress {
  /** Passages embedded by THIS call. */
  embedded: number;
  total: number;
  coveredNow: number;
  remaining: number;
  done: boolean;
  error: string | null;
  spentThisRun: number;
  /** Provider said "slow down" (free-tier RPM/TPM). Pacing, not failure. */
  rateLimited?: boolean;
  retryAfterMs?: number;
  /** The database was too busy this round. Pacing, not failure. */
  busy?: boolean;
  /** With busy: another build of this library holds it (another tab or
   *  person, or the background build). This call waited, nothing lost. */
  elsewhere?: boolean;
  /** Counts are last-known plus this call's writes (counting was too slow). */
  estimated?: boolean;
  /** No numbers at all right now — keep showing the previous ones. */
  countUnavailable?: boolean;
  /** The tab stopped waiting on a busy database; the background build
   *  carries on from where this stopped. Not an error. */
  paused?: boolean;
}

/** Coverage only — spends nothing, so it's safe to call on page load. */
/** Tell the knowledge layer a doc-control library's contents changed —
 *  upload, move, restructure — so any AI library watching it re-syncs NOW
 *  instead of at the next cron heartbeat. Fire-and-forget by design: filing
 *  a document must never fail because the mirror hiccuped. */
export function nudgeKnowledgeSources(orgId: string, dcLibraryId: string): void {
  void apiPost("/api/knowledge/sources", { orgId, libraryId: "-", action: "dc-changed", dcLibraryId })
    .catch(() => { /* the cron remains the backstop */ });
}

export async function semanticStatus(orgId: string, libraryId: string, known?: SemanticProgress | null): Promise<SemanticProgress> {
  return apiPost("/api/knowledge/embed", {
    orgId, libraryId, action: "status",
    ...(known && !known.countUnavailable ? { known: { total: known.total, covered: known.coveredNow } } : {}),
  });
}

/** Fire-and-forget: ask the server to continue any pending meaning-index
 *  build in the background (up to ~4 minutes of server-side embedding).
 *  Called on library page load so merely OPENING the app advances a large
 *  build — the browser tab stopped being the engine. Never awaited, never
 *  surfaces errors: the hourly cron covers whatever this misses. */
export function nudgeEmbedDrain(): void {
  // At most once per 10 minutes per browser: every library visit used to
  // start another up-to-4-minute server build, overlapping the last one and
  // piling write load onto the database (sign-in waits on that database).
  const KEY = "embedDrainNudgedAt";
  try {
    const last = Number(window.localStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 10 * 60_000) return;
    window.localStorage.setItem(KEY, String(Date.now()));
  } catch { /* storage blocked: nudge, the server side is single-flight too */ }
  void (async () => {
    try {
      const token = await authToken();
      void fetch("/api/cron/embed-drain", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        keepalive: true,
      }).catch(() => undefined);
    } catch { /* signed out — nothing to nudge */ }
  })();
}

/** Clear every vector in a library so the next build re-embeds from scratch.
 *
 *  Needed whenever the thing that PRODUCED the vectors changes — better
 *  chunking at ingestion, a different embedding model. The build only fills
 *  passages whose vector is null, so without this an upgrade reaches only
 *  documents added afterwards and the library sits half-indexed under two
 *  regimes at once. */
export async function resetSemanticIndex(orgId: string, libraryId: string): Promise<SemanticProgress> {
  return apiPost("/api/knowledge/embed", { orgId, libraryId, action: "reset" });
}

/** Embed one batch. The server stops on a time budget rather than trying to
 *  finish, so callers LOOP until `done` — every committed batch is permanent,
 *  which is what makes this survivable on a platform that can kill a request
 *  at 60 seconds. */
export async function embedBatch(orgId: string, libraryId: string, batch?: number, known?: SemanticProgress | null): Promise<SemanticProgress> {
  return apiPost("/api/knowledge/embed", {
    orgId, libraryId, ...(batch ? { batch } : {}),
    ...(known && !known.countUnavailable ? { known: { total: known.total, covered: known.coveredNow } } : {}),
  });
}

/**
 * Build the whole meaning index, batch by batch.
 *
 * Stops on the first server-reported error rather than looping into a
 * rejected key or an exhausted quota, and reports progress so the caller can
 * show something truthful while it runs.
 */
/** Small batch used once a free-tier TPM limit shows itself — sized so one
 *  call fits inside Voyage's no-card 10K tokens/minute window. */
const RATE_LIMITED_BATCH = 6;

export async function buildSemanticIndex(
  orgId: string, libraryId: string,
  onProgress?: (p: SemanticProgress) => void,
  shouldStop?: () => boolean,
  known?: SemanticProgress | null,
): Promise<SemanticProgress> {
  // Once rate-limited, stay in paced mode for the rest of the build — the
  // provider's window doesn't grow back mid-run, and flapping between full
  // and tiny batches just burns the budget re-discovering the limit.
  let paced = false;
  const sleepUnlessStopped = async (ms: number) => {
    const until = Date.now() + ms;
    while (Date.now() < until && !shouldStop?.()) {
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  // Gateway hiccups (a 504 from an invocation the platform killed, a cold
  // start answering 502) and a busy database are the WEATHER on serverless,
  // not the build failing — every committed batch is already permanent, so
  // the only correct response is to wait a moment and call again. After a
  // long patch of it the tab stops waiting and says so plainly: the build
  // carries on in the background from exactly where it is.
  let weather = 0;
  const MAX_WEATHER = 10;
  let last: SemanticProgress | null = known ?? null;
  const paused = (): SemanticProgress => ({
    ...(last ?? { embedded: 0, total: 0, coveredNow: 0, remaining: 0, done: false, spentThisRun: 0 }),
    embedded: 0, done: false, error: null, paused: true,
  });

  for (;;) {
    if (shouldStop?.()) break;
    let next: SemanticProgress;
    try {
      next = await embedBatch(orgId, libraryId, paced ? RATE_LIMITED_BATCH : undefined, last);
    } catch (e) {
      if (!(e as { transient?: boolean }).transient) throw e;
      if (++weather > MAX_WEATHER) return paused();
      await sleepUnlessStopped(Math.min(30_000, 3_000 * weather));
      continue;
    }
    // A round with no numbers keeps the previous ones on screen.
    if (next.countUnavailable && last) next = { ...next, total: last.total, coveredNow: last.coveredNow + next.embedded, remaining: Math.max(0, last.remaining - next.embedded) };
    last = next;
    onProgress?.(next);
    if (next.done || next.error) break;
    if (next.rateLimited) {
      // Pacing, not failure: wait out the provider's per-minute window and
      // continue with a batch small enough to fit inside it.
      paced = true;
      weather = 0;
      await sleepUnlessStopped(next.retryAfterMs ?? 65_000);
      continue;
    }
    if (next.busy) {
      if (next.embedded > 0) weather = 0;
      if (++weather > MAX_WEATHER) return paused();
      await sleepUnlessStopped(Math.min(30_000, 4_000 * weather));
      continue;
    }
    weather = 0;
    // Embedded nothing, not done, not rate-limited, not busy — stuck. Hand
    // back what happened rather than spinning forever.
    if (next.embedded === 0) break;
  }
  return last ?? paused();
}

export async function rebuildDrawingIndex(orgId: string, libraryId: string): Promise<{ docs: number }> {
  return apiPost("/api/knowledge/drawing", { orgId, libraryId, action: "rebuild" });
}

/** Re-read the documents whose figure pages were indexed as labels only,
 *  so their drawings are looked at (their pages stay searchable meanwhile). */
export async function readLibraryFigures(orgId: string, libraryId: string): Promise<{ docs: number; pages: number }> {
  return apiPost("/api/knowledge/drawing", { orgId, libraryId, action: "read-figures" });
}

export interface RecordedAuditSheet {
  sheetNumber: string;
  revision: string;
  status: "passed" | "broken_connectors" | "flagged" | "skipped";
  findings: string[];
}

/** Commit the reference audit to the permanent record — one verdict per
 *  sheet, filed under the revision that was read. The server recomputes it;
 *  a verdict the browser could dictate would be worthless. */
export async function recordDrawingAudit(orgId: string, libraryId: string): Promise<{
  recorded: number;
  counts: Partial<Record<RecordedAuditSheet["status"], number>>;
  sheets: RecordedAuditSheet[];
}> {
  return apiPost("/api/knowledge/drawing", { orgId, libraryId, action: "record-audit" });
}

export interface TagPosition {
  tag: string;
  /** 0..1 from the left edge / from the TOP edge. */
  nx: number;
  ny: number;
  /** "text" = exact, from the PDF's coordinates. "vision" = the model
   *  looked at the page and pointed — close, not surveyed. */
  source: "text" | "vision";
}

/** A tag that isn't on the open page, with where it actually lives — the
 *  viewer turns these into jump buttons. */
export interface TagElsewhere {
  tag: string;
  documentId: string;
  documentName: string;
  fileKey: string;
  page: number;
  sameDocument: boolean;
}

/** Where these tags sit on a drawing sheet, so the viewer can point at them.
 *  Cheap and cached; the first ask on an AI-read sheet costs one small call. */
export async function locateTagsOnPage(input: {
  orgId: string; documentId: string; page: number; tags: string[];
}): Promise<{
  positions: TagPosition[];
  notOnPage?: string[];
  notVisible?: string[];
  elsewhere?: TagElsewhere[];
  skipped?: string;
}> {
  return apiPost("/api/knowledge/locate", input);
}


/** Download the equipment register as CSV (opens straight into Excel). */
export async function downloadEquipmentRegister(orgId: string, libraryId: string): Promise<void> {
  const token = await authToken();
  const res = await fetch(
    `/api/knowledge/drawing?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}&action=export`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "equipment-register.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export async function removeKnowledgeSource(orgId: string, sourceId: string): Promise<void> {
  const token = await authToken();
  const res = await fetch("/api/knowledge/sources", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ orgId, sourceId }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}


// ── Library catalog + forms ─────────────────────────────────────────────────

export interface CatalogSummaryEntry {
  documentId: string; name: string; type: string; designation: string | null; title: string;
  purpose: string; checklistFor: string | null;
  form: { purpose: string; fillable: boolean; fieldCount: number } | null;
  catalog: CatalogMarkInfo | null;
}

export async function getLibraryCatalog(orgId: string, libraryId: string): Promise<{
  canMap: boolean; entries: CatalogSummaryEntry[]; unmapped: number; notReady: number; catalogs: CatalogListingInfo[];
}> {
  return apiGet(`/api/knowledge/catalog?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}`);
}

/** Map the library: repeated bounded passes until nothing is left, or a
 *  pass makes no progress (then it says so instead of spinning). */
export async function mapLibraryCatalog(
  orgId: string, libraryId: string,
  onProgress?: (p: { profiled: number; remaining: number }) => void,
  documentId?: string,
): Promise<void> {
  let stalls = 0;
  let total = { profiled: 0 };
  for (let i = 0; i < 400; i++) {
    let out: { profiled: number; remaining: number; failed: number };
    try {
      out = await apiPost("/api/knowledge/catalog", { orgId, libraryId, ...(documentId ? { documentId } : {}) });
    } catch (e) {
      if (!(e as { transient?: boolean }).transient || ++stalls > 4) throw e;
      await new Promise((r) => setTimeout(r, 1500 * stalls));
      continue;
    }
    total = { profiled: total.profiled + out.profiled };
    onProgress?.({ ...total, remaining: out.remaining });
    if (out.remaining === 0) return;
    if (out.profiled === 0) {
      if (++stalls >= 3) {
        throw new Error(`Mapping stopped with ${out.remaining} document(s) left${out.failed ? ` - ${out.failed} failed to read` : ""}. Try again, or check your AI key and monthly budget.`);
      }
    } else stalls = 0;
  }
}

/** A catalog a person marked: a document whose sections are entries, or a
 *  library whose documents are. */
export interface CatalogMarkInfo {
  name: string; entries: number; fields?: string[]; method?: string; readAt?: string; problem?: string;
  markedAt?: string;
}
export interface CatalogListingInfo {
  name: string; scope: "document" | "library"; documentId?: string; documentName?: string;
  libraryId: string; libraryName: string; mark: CatalogMarkInfo;
}

/** Mark a document (or, with no documentId, the library) as a catalog and
 *  read it. Returns what reading it found. */
export async function markCatalog(orgId: string, libraryId: string, name: string, documentId?: string): Promise<CatalogMarkInfo> {
  const out = await apiPost<{ mark: CatalogMarkInfo }>("/api/knowledge/catalog", { orgId, libraryId, action: "markCatalog", name, ...(documentId ? { documentId } : {}) });
  return out.mark;
}

export async function unmarkCatalog(orgId: string, libraryId: string, documentId?: string): Promise<void> {
  await apiPost("/api/knowledge/catalog", { orgId, libraryId, action: "unmarkCatalog", ...(documentId ? { documentId } : {}) });
}

export interface DraftedFormField {
  name: string; label: string; kind: "text" | "long" | "date" | "check" | "choice" | "signature";
  options?: string[]; value: string;
}
export interface DraftedForm {
  form: { documentId: string; name: string; title: string; purpose: string; fillable: boolean; fields: DraftedFormField[] };
  needsInput: string[];
  notes: string;
}

export async function draftLibraryForm(input: {
  orgId: string; documentId: string; question: string; answer: string;
  citations: KnowledgeCitation[]; goal?: string;
}): Promise<DraftedForm> {
  return apiPost<DraftedForm>("/api/knowledge/forms", {
    action: "draft", orgId: input.orgId, documentId: input.documentId,
    question: input.question, answer: input.answer, goal: input.goal,
    citations: input.citations.filter((c) => !c.url).map((c) => ({
      documentName: c.documentName, section: c.section, page: c.page, highlight: c.highlight, quote: c.quote?.slice(0, 600),
    })),
  });
}

/** Render the filled form and save it to the user's downloads. */
export async function downloadLibraryForm(orgId: string, documentId: string, values: Record<string, string>): Promise<void> {
  const token = await authToken();
  const res = await fetch("/api/knowledge/forms", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "render", orgId, documentId, values }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "form - completed.pdf";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ── Health check + repair ─────────────────────────────────────────────────

export type { KnowledgeHealthReport, RepairResult, NameRepairResponse } from "@/lib/knowledgeHealthServer";

export async function getLibraryHealth(orgId: string, libraryId: string): Promise<import("@/lib/knowledgeHealthServer").KnowledgeHealthReport> {
  return apiGet(`/api/knowledge/health?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}`);
}

export async function repairLibrary(orgId: string, libraryId: string): Promise<import("@/lib/knowledgeHealthServer").RepairResult> {
  return apiPost("/api/knowledge/health", { orgId, libraryId });
}

export async function fixLinkedDocumentNames(orgId: string, libraryId: string, exclude: string[] = []): Promise<import("@/lib/knowledgeHealthServer").NameRepairResponse> {
  return apiPost("/api/knowledge/health", { orgId, libraryId, action: "fixNames", exclude });
}

// ── Answer tests ──────────────────────────────────────────────────────────
// Questions an engineer marked with what a right answer must do, asked
// again on demand and scored by fixed checks (lib/eval/checks.ts).

export interface AnswerTestExpect {
  mustCite?: Array<{ document: string; page: number; tolerance?: number }>;
  mustContain?: string[];
  mustNot?: string[];
  askedClass?: string;
  termRules?: Array<{ term: string; mustNotEquate: string[] }>;
  skip?: string[];
}
export interface AnswerTestCase {
  id: string; library_id: string; question: string; expect: AnswerTestExpect;
  tags: string[]; status: "draft" | "active" | "archived"; notes: string | null;
  source_question_id: string | null; created_by_name: string | null; created_at: string;
}
export interface AnswerTestCheck { code: string; pass: boolean; detail: string }
export interface AnswerTestRun {
  id: string; engine_version: string | null; scope: string; status: "running" | "done" | "stopped";
  stop_reason: string | null; started_by_name: string | null; cost_cap_usd: number; cost_usd: number;
  total: number; passed: number; failed: number; is_baseline: boolean; created_at: string; finished_at: string | null;
}
export interface AnswerTestResult {
  run_id: string; case_id: string; answer: string | null; checks: AnswerTestCheck[];
  pass: boolean | null; cost_usd: number | null; error: string | null; trace_id: string | null;
  citations: Array<{ n: number; documentName: string; page: number }> | null;
}
export interface AnswerTestsState {
  cases: AnswerTestCase[]; runs: AnswerTestRun[]; results: AnswerTestResult[]; runId: string | null;
  baseline: { runId: string; results: Array<{ case_id: string; pass: boolean | null }> } | null;
}

export async function loadAnswerTests(orgId: string, libraryId: string, runId?: string): Promise<AnswerTestsState> {
  return apiGet(`/api/knowledge/eval?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}${runId ? `&runId=${encodeURIComponent(runId)}` : ""}`);
}

export async function saveAnswerTest(orgId: string, libraryId: string | null, c: {
  id?: string; question: string; expect: AnswerTestExpect; tags?: string[]; status?: "draft" | "active";
  notes?: string; sourceQuestionId?: string | null;
}): Promise<AnswerTestCase> {
  const out = await apiPost<{ case: AnswerTestCase }>("/api/knowledge/eval", { action: "saveCase", orgId, libraryId, ...c });
  return out.case;
}

export async function archiveAnswerTest(orgId: string, id: string): Promise<void> {
  await apiPost("/api/knowledge/eval", { action: "deleteCase", orgId, id });
}

export async function setAnswerTestBaseline(orgId: string, runId: string): Promise<void> {
  await apiPost("/api/knowledge/eval", { action: "setBaseline", orgId, runId });
}

export async function stopAnswerTests(orgId: string, runId: string): Promise<void> {
  await apiPost("/api/knowledge/eval", { action: "stopRun", orgId, runId });
}

/** Run test cases: each is a full question on your key, two at a time. The
 *  run stops at its dollar limit, on Stop, or when every case is scored. */
export async function runAnswerTests(orgId: string, libraryId: string, opts: {
  caseIds?: string[]; tag?: string; costCapUsd?: number;
  onProgress?: (p: { run: AnswerTestRun; done: number; total: number; lastCase?: string; lastPass?: boolean }) => void;
  signal?: { stopped: boolean };
}): Promise<AnswerTestRun> {
  const { run, caseIds } = await apiPost<{ run: AnswerTestRun; caseIds: string[] }>("/api/knowledge/eval", {
    action: "startRun", orgId, libraryId, caseIds: opts.caseIds, tag: opts.tag, costCapUsd: opts.costCapUsd ?? 5,
  });
  let current = run;
  let done = 0;
  opts.onProgress?.({ run: current, done, total: caseIds.length });
  const queue = [...caseIds];
  const worker = async () => {
    while (queue.length > 0 && !opts.signal?.stopped && current.status === "running") {
      const caseId = queue.shift()!;
      let out: { pass: boolean; run: AnswerTestRun; skipped?: boolean } | null = null;
      for (let attempt = 0; attempt < 2 && !out; attempt++) {
        try {
          out = await apiPost("/api/knowledge/eval", { action: "runCase", orgId, runId: run.id, caseId });
        } catch (e) {
          // A timed-out case is retried once; a second failure is recorded
          // by the server as an error result only if the ask itself failed.
          if (!(e as { transient?: boolean }).transient || attempt === 1) break;
        }
      }
      done++;
      if (out?.run) current = out.run;
      opts.onProgress?.({ run: current, done, total: caseIds.length, lastCase: caseId, lastPass: out?.pass });
    }
  };
  await Promise.all([worker(), worker()]);
  if (opts.signal?.stopped && current.status === "running") await stopAnswerTests(orgId, run.id).catch(() => undefined);
  return current;
}
