"use client";

// ChatShell — one chat, every source.
//
// Three columns: the conversations rail, the stream with its floating
// composer, and an on-demand panel. The library engine, the tool-calling
// controller and internet mode are scopes of ONE conversation model, so
// the reader never has to know which API route they are talking to.
//
// Everything the two old surfaces had is here, placed by how often it is
// needed: inline for decisions (confirm an action, pick a facet, give a
// value), collapsed for what's about one answer (the trace), the panel for
// reading (a cited page, a past answer, instructions), one corner chip for
// status. Nothing was removed; the stream is quiet because of where things
// live, not because something was cut.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { friendlyError } from "@/lib/friendlyError";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { useRouter, useSearchParams } from "next/navigation";
import { PanelLeftOpen, BookOpen, Waypoints, GitPullRequest, Puzzle, Gauge, Settings2 } from "lucide-react";
import MoreMenu from "@/components/ui/MoreMenu";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDraft, clearDraft } from "@/hooks/useDraft";
import { useRole } from "@/components/providers/RoleContext";
import { useToast } from "@/components/providers/ToastProvider";
import { appConfirm } from "@/components/providers/DialogProvider";
import { useIsMobile } from "@/hooks/useIsMobile";
import { tryUpload } from "@/lib/uploadRetry";
import {
  listThreads, getThread, createThread, updateThread, deleteThread, listMessages, insertReplayedTurn,
  searchPastAnswers, citedSourcesChanged, getProfile, saveProfile, uploadChatAttachment, classifyAttachment,
  askTurn, mapMessage, mergeMessagePayload, ChatTablesMissingError, ATTACHMENT_LIMITS,
  type ChatThread, type ChatMessage, type ChatScope, type ChatAttachment, type PastAnswer, type ChatProfile,
  type AssistantPayload,
} from "@/lib/chatClient";
import {
  listKnowledgeLibraries, listKnowledgeDocuments, listLibraryLinks, acceptAiAgreement,
  type KnowledgeLibrary, type KnowledgeDocument, type KnowledgeCitation, type AnswerContext,
} from "@/lib/knowledge";
import { countActiveInstructions, saveAiInstruction } from "@/lib/aiInstructions";
import { executeAction, type PendingAction } from "@/lib/orchestratorClient";
import { ANSWER_MODES, type AnswerMode } from "@/lib/answerModes";
import { steerText } from "@/lib/askLimits";
import type { DocLink } from "@/components/knowledge/answer/AnswerExperience";
import ThreadRail from "./ThreadRail";
import MessageStream, { type StreamingState } from "./MessageStream";
import { streamDraft } from "./streamDraft";
import { useAnswerSkills } from "./AskControls";
import Composer, { type PendingAttachment } from "./Composer";
import MemoryStrip from "./MemoryStrip";
import StatusChip from "./StatusChip";
import RightPanel, { type PanelState, type ViewerTarget } from "./RightPanel";
import { UserTurn, AssistantTurn, type ActionState } from "./Turns";

/** No action taken on an answer yet: one shared value, so an answer with
 *  none is not handed a new one on every draw. */
const NO_ACTIONS: ActionState = { approved: [], outcomes: {} };
import { SCOPE_META } from "./shared";

/** How a question is sent: the choices that ride with it. */
type SendOpts = {
  focus?: string[]; inputs?: string; approved?: string[]; retry?: boolean;
  answerMode?: AnswerMode;
  /** Choices handed over with the question (from a library page). */
  skills?: string[] | null; web?: boolean;
  /** A steer: the answer being written was stopped to ask this instead. */
  steer?: boolean;
};

const LAST_SCOPE_KEY = "chat-last-scope";
// The library used last, kept apart from the scope: a chat with the system
// tools must not make every new chat skip the library.
const LAST_LIB_KEY = "chat-last-library";
// The answer shape picked in the composer. A new key: the old one was also
// set by re-asking a single answer in another shape, so one tap on "Direct
// answer" quietly made every later answer the short one.
const MODE_KEY = "chat.answerShape";
const EMPTY_PROFILE: ChatProfile = { discipline: "", units: "", defaultLibraryId: null, notes: "" };

export default function ChatShell() {
  const { activeOrgId, uid, userEmail, activeRole } = useRole();
  const { showToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMobile = useIsMobile();
  const orgId = activeOrgId ?? "";
  const canPromote = activeRole === "Admin" || activeRole === "DocCtrl";

  // ── Rail ──
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(true);
  // Phones start with the rail closed; it is a drawer there.
  useEffect(() => {
    if (!isMobile) return;
    const t = setTimeout(() => setRailOpen(false), 0);
    return () => clearTimeout(t);
  }, [isMobile]);
  const [libraries, setLibraries] = useState<KnowledgeLibrary[]>([]);
  const libraryFilterId = searchParams.get("library");

  // ── The conversation ──
  const [active, setActive] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Opening a conversation: never a blank stream while its turns load, and
  // a failed read says so instead of looking empty.
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draftScope, setDraftScope] = useState<ChatScope>("library");
  const [draftLibraryId, setDraftLibraryId] = useState<string | null>(null);
  const [draftInstructions, setDraftInstructions] = useState("");
  const scope: ChatScope = active?.scope ?? draftScope;
  const libraryId = active ? active.libraryId : draftLibraryId;

  // ── Composer + run ──
  const [value, setValue] = useState("");
  // An unsent question survives a reload or leaving the page.
  const chatDraftKey = orgId ? `chat:${orgId}:${active?.id ?? "new"}` : null;
  useDraft<string>(chatDraftKey, value, setValue, (v) => !v.trim());
  // "?q=" fills the box with a question to start from (an example offered
  // elsewhere, like Status's "What do we have on E-101?"); it never sends
  // on its own, and never overwrites what someone already typed.
  const prefill = searchParams.get("q");
  const prefilledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!prefill || prefilledRef.current === prefill) return;
    prefilledRef.current = prefill;
    setValue((v) => (v.trim() ? v : prefill.slice(0, 2000)));
  }, [prefill]);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  // The Web switch. Off on every page load — documents only is the default
  // a user can rely on; turning the web on is a choice made each session.
  const [useWeb, setUseWeb] = useState(false);
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const overloadRetried = useRef(false);
  /** The choices the answer being written was asked with (a steer keeps them). */
  const lastOptsRef = useRef<SendOpts>({});
  const [statusBump, setStatusBump] = useState(0);
  // Whether this person has an AI key saved (StatusChip reads it): the
  // empty chat says what to do when not.
  const [aiKey, setAiKey] = useState<"ok" | "missing" | "unknown">("unknown");
  const [actions, setActions] = useState<Record<string, ActionState>>({});

  // ── Panel + memory ──
  const [panel, setPanel] = useState<PanelState | null>(null);
  // Goes up when another conversation is opened or a new one started
  // (MessageStream lets go of the room it kept under the last question).
  const [place, setPlace] = useState(0);
  // A reading panel needs the room: on a laptop-width screen, opening it
  // folds the conversations rail (one tap on the band brings it back).
  const panelShown = panel !== null;
  useEffect(() => {
    if (!panelShown || isMobile || window.innerWidth >= 1500) return;
    const t = setTimeout(() => setRailOpen(false), 0);
    return () => clearTimeout(t);
  }, [panelShown, isMobile]);
  const [past, setPast] = useState<PastAnswer | null>(null);
  const [pastChanged, setPastChanged] = useState<string[] | null>(null);
  const dismissedRef = useRef("");
  const [profile, setProfile] = useState<ChatProfile>(EMPTY_PROFILE);
  const [standingCount, setStandingCount] = useState(0);

  // ── Library documents (citations open the real page) ──
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [docsFor, setDocsFor] = useState<string | null>(null);

  const libraryNames = useMemo(() => new Map(libraries.map((l) => [l.id, l.name])), [libraries]);
  const userName = userEmail;

  // ── Boot: libraries, profile, standing instructions, rail, deep link ──
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void (async () => {
      const [libs, prof, count] = await Promise.all([
        listKnowledgeLibraries(orgId).catch((e: unknown) => {
          showToast({ type: "error", title: "Couldn't load the libraries", message: friendlyError(e) });
          return [] as KnowledgeLibrary[];
        }),
        uid ? getProfile(orgId, uid).catch(() => null) : Promise.resolve(null),
        countActiveInstructions(orgId, "knowledge").catch(() => 0),
      ]);
      if (cancelled) return;
      setLibraries(libs);
      if (prof) setProfile(prof);
      setStandingCount(count);
      // Default scope: the deep link, else the library used last (or the
      // internet, if that was last), else the profile's default library,
      // else the first library, else the tools. The system tools are never
      // remembered: they answer without the library's stepped answer, and a
      // remembered "tools" made every new chat skip the library unseen.
      const wanted = searchParams.get("scope");
      let last: string | null = null;
      let lastLibKept: string | null = null;
      try {
        last = window.localStorage.getItem(LAST_SCOPE_KEY);
        lastLibKept = window.localStorage.getItem(LAST_LIB_KEY);
      } catch { /* ignore */ }
      const lastScope = (last?.split(":")[0] ?? "") as ChatScope;
      const lastLib = last?.split(":")[1] || lastLibKept;
      if (libraryFilterId && libs.some((l) => l.id === libraryFilterId)) {
        setDraftScope(wanted === "internet" ? "internet" : "library");
        setDraftLibraryId(libraryFilterId);
      } else if (wanted === "tools") {
        setDraftScope("tools"); setDraftLibraryId(null);
      } else if (lastLib && libs.some((l) => l.id === lastLib)) {
        setDraftScope(lastScope === "internet" ? "internet" : "library"); setDraftLibraryId(lastLib);
      } else if (prof?.defaultLibraryId && libs.some((l) => l.id === prof.defaultLibraryId)) {
        setDraftScope("library"); setDraftLibraryId(prof.defaultLibraryId);
      } else if (libs[0]) {
        setDraftScope("library"); setDraftLibraryId(libs[0].id);
      } else {
        setDraftScope("tools"); setDraftLibraryId(null);
      }
    })();
    return () => { cancelled = true; };
    // Boot once per org; the deep-link params are read at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, uid]);

  const refreshThreads = useCallback(async () => {
    if (!orgId) return;
    try {
      const list = await listThreads(orgId, { libraryId: libraryFilterId });
      setThreads(list);
      setThreadsError(null);
    } catch (e) {
      setThreadsError(e instanceof ChatTablesMissingError ? e.message : friendlyError(e));
    } finally {
      setThreadsLoading(false);
    }
  }, [orgId, libraryFilterId]);
  useEffect(() => { void refreshThreads(); }, [refreshThreads]);

  // Open the deep-linked thread (or close when the param goes away).
  const threadParam = searchParams.get("thread");
  // A conversation named in the address that hasn't loaded yet.
  const opening = !active && !!threadParam && !threadError;
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    if (!threadParam) {
      queueMicrotask(() => { if (!cancelled) { setActive(null); setMessages([]); setThreadLoading(false); setThreadError(null); } });
      return () => { cancelled = true; };
    }
    void (async () => {
      // A thread that just landed is already on screen: refresh it quietly.
      if (active?.id !== threadParam) setThreadLoading(true);
      setThreadError(null);
      let t: ChatThread | null;
      try { t = await getThread(threadParam); }
      catch (e) {
        if (cancelled) return;
        setThreadLoading(false);
        setThreadError(`Couldn't open this conversation: ${friendlyError(e)}`);
        return;
      }
      if (cancelled) return;
      if (!t || t.orgId !== orgId) { setThreadLoading(false); showToast({ type: "error", title: "That conversation isn't here anymore." }); router.replace("/assistant"); return; }
      let ms: ChatMessage[] = [];
      try { ms = await listMessages(t.id); }
      catch (e) { if (!cancelled) setThreadError(`Couldn't load this conversation's turns: ${friendlyError(e)}`); }
      if (cancelled) return;
      setThreadLoading(false);
      setActive(t); setMessages(ms); setPanel(null); setPast(null);
      // Outcomes already recorded on turns come back as done.
      const next: Record<string, ActionState> = {};
      for (const m of ms) {
        const p = m.payload as (AssistantPayload & { outcomes?: ActionState["outcomes"]; approved?: string[] }) | null;
        if (m.role === "assistant" && p && (p.outcomes || p.approved)) {
          next[m.id] = { approved: p.approved ?? [], outcomes: p.outcomes ?? {} };
        }
      }
      setActions(next);
    })();
    return () => { cancelled = true; };
    // `active` is read only to keep a reload of the thread on screen quiet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadParam, orgId, router, showToast]);

  // Documents of the library in play (plus linked libraries), for citations.
  useEffect(() => {
    if (!libraryId || scope === "tools") { queueMicrotask(() => setDocs([])); return; }
    let cancelled = false;
    void (async () => {
      const [own, links] = await Promise.all([
        listKnowledgeDocuments(libraryId).catch((e: unknown) => {
          showToast({ type: "error", title: "Couldn't load this library's documents", message: friendlyError(e) });
          return [] as KnowledgeDocument[];
        }),
        listLibraryLinks(libraryId).catch(() => []),
      ]);
      const linked = await Promise.all(links.map((l) => listKnowledgeDocuments(l.linkedLibraryId).catch(() => [])));
      if (!cancelled) { setDocs([...own, ...linked.flat()]); setDocsFor(libraryId); }
    })();
    return () => { cancelled = true; };
  }, [libraryId, scope, showToast]);

  // Remember the source for next time. Not before one is picked: the
  // first render (a library scope with no library yet) wrote "library:"
  // over what was remembered, so the last source never came back.
  useEffect(() => {
    if (scope !== "tools" && !libraryId) return;
    try {
      window.localStorage.setItem(LAST_SCOPE_KEY, `${scope}:${libraryId ?? ""}`);
      if (libraryId) window.localStorage.setItem(LAST_LIB_KEY, libraryId);
    } catch { /* ignore */ }
  }, [scope, libraryId]);

  // Asked-before: debounced, strong matches only, remembered dismissals.
  useEffect(() => {
    const q = value.trim();
    if (!orgId || q.length < 12 || q === dismissedRef.current) { queueMicrotask(() => { setPast(null); setPastChanged(null); }); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      const hits = await searchPastAnswers(orgId, q, { scope, limit: 6 }).catch(() => []);
      if (cancelled) return;
      const top = hits[0];
      if (!top || top.similarity < 0.45) { setPast(null); setPastChanged(null); return; }
      setPast(top);
      const changed = await citedSourcesChanged(top.payload).catch(() => []);
      if (!cancelled) setPastChanged(changed);
    }, 600);
    return () => { cancelled = true; clearTimeout(t); };
  }, [value, orgId, scope]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // ── Navigation ──
  const openThread = useCallback((t: ChatThread) => {
    if (streaming) return;
    setPlace((n) => n + 1);
    const params = new URLSearchParams();
    params.set("thread", t.id);
    if (libraryFilterId) params.set("library", libraryFilterId);
    router.replace(`/assistant?${params.toString()}`);
    if (isMobile) setRailOpen(false);
  }, [router, libraryFilterId, isMobile, streaming]);

  const startNew = useCallback((next?: { scope: ChatScope; libraryId: string | null }) => {
    if (streaming) return;
    setPlace((n) => n + 1);
    if (next) { setDraftScope(next.scope); setDraftLibraryId(next.libraryId); }
    setDraftInstructions("");
    setValue(""); setAttachments([]); setPanel(null); setPast(null);
    const params = new URLSearchParams();
    if (libraryFilterId) params.set("library", libraryFilterId);
    router.replace(params.toString() ? `/assistant?${params.toString()}` : "/assistant");
    if (isMobile) setRailOpen(false);
  }, [router, libraryFilterId, isMobile, streaming]);

  // ── Rail actions ──
  const patchThread = (id: string, patch: Partial<ChatThread>) => {
    setThreads((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    setActive((a) => (a && a.id === id ? { ...a, ...patch } : a));
  };
  // Shown at once; on failure it's put back and the person is told.
  const saveThread = async (t: ChatThread, patch: Partial<ChatThread>, what: string) => {
    patchThread(t.id, patch);
    try { await updateThread(t.id, patch); }
    catch (e) {
      patchThread(t.id, { pinned: t.pinned, settledAt: t.settledAt, title: t.title });
      showToast({ type: "error", title: `Couldn't ${what}`, message: friendlyError(e) });
    }
  };
  const onPin = (t: ChatThread, pinned: boolean) => saveThread(t, { pinned }, pinned ? "pin it" : "unpin it");
  const onSettle = (t: ChatThread, settled: boolean) => saveThread(t, { settledAt: settled ? new Date().toISOString() : null }, settled ? "settle it" : "reopen it");
  const onRename = (t: ChatThread, title: string) => saveThread(t, { title }, "rename it");
  const onDelete = async (t: ChatThread) => {
    const ok = await appConfirm({ title: "Delete this conversation?", message: `"${t.title || "Untitled"}" and its turns will be removed for everyone. Attachments stay in storage.`, confirmLabel: "Delete conversation", tone: "danger" });
    if (!ok) return;
    try {
      await deleteThread(t.id);
      setThreads((ts) => ts.filter((x) => x.id !== t.id));
      if (active?.id === t.id) startNew();
    } catch (e) { showToast({ type: "error", title: friendlyError(e) }); }
  };

  // ── Attachments ──
  const addFiles = useCallback((files: File[]) => {
    if (!orgId || !uid) return;
    const room = ATTACHMENT_LIMITS.maxFiles - attachments.length;
    if (room <= 0) { showToast({ type: "error", title: `Up to ${ATTACHMENT_LIMITS.maxFiles} attachments per question.` }); return; }
    for (const file of files.slice(0, room)) {
      const cls = classifyAttachment(file);
      const localId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      if ("error" in cls) {
        setAttachments((as) => [...as, { localId, att: null, name: file.name, size: file.size, kind: "pdf", percent: 0, error: cls.error }]);
        continue;
      }
      const previewUrl = cls.kind === "image" ? URL.createObjectURL(file) : undefined;
      setAttachments((as) => [...as, { localId, att: null, name: file.name, size: file.size, kind: cls.kind, percent: 0, previewUrl, file }]);
      startUpload(localId, file, cls.kind);
    }
    // startUpload only reads ids that don't change while this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, uid, attachments.length, active?.id, showToast]);
  // One file's upload, on its own: a failure shows on its pill with Try
  // again (and on the corner card), and never holds up the others.
  const startUpload = (localId: string, file: File, kind: "image" | "pdf" | "file") => {
    if (!orgId || !uid) return;
    const put = (patch: Partial<PendingAttachment>) => setAttachments((as) => as.map((a) => (a.localId === localId ? { ...a, ...patch } : a)));
    put({ error: undefined, retryable: false, percent: 0 });
    void tryUpload(file.name, () => uploadChatAttachment({
      orgId, threadId: active?.id ?? null, uid, file, kind,
      onProgress: (p) => put({ percent: p.percent }),
    }), { onRetried: (att) => put({ att, percent: 100, error: undefined, retryable: false }) }).then(
      (att) => put({ att, percent: 100 }),
      (e) => put({ error: friendlyError(e), retryable: true }),
    );
  };
  const retryAttachment = (localId: string) => {
    const a = attachments.find((x) => x.localId === localId);
    if (a?.file) startUpload(localId, a.file, a.kind);
  };
  const removeAttachment = (localId: string) => setAttachments((as) => {
    const a = as.find((x) => x.localId === localId);
    if (a?.previewUrl) URL.revokeObjectURL(a.previewUrl);
    return as.filter((x) => x.localId !== localId);
  });

  // ── The answer's shape, picked before asking (Auto: the full stepped
  //    engineering answer, or the shape the question plainly asks for).
  //    Re-asking one answer in another shape does NOT move this picker: that
  //    made one tap on "Direct answer" shorten every later answer, unseen.
  const [pickedMode, setPickedMode] = useState<AnswerMode | null>(null);
  // Remembered on this device; read after mount so the server render and
  // the first client render agree.
  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        window.localStorage.removeItem("chat.answerMode");
        const v = window.localStorage.getItem(MODE_KEY);
        if (ANSWER_MODES.some((m) => m.id === v)) setPickedMode(v as AnswerMode);
      } catch { /* nothing remembered */ }
    });
  }, []);
  const pickMode = useCallback((m: AnswerMode | null) => {
    setPickedMode(m);
    try { if (m) window.localStorage.setItem(MODE_KEY, m); else window.localStorage.removeItem(MODE_KEY); } catch { /* this tab only */ }
  }, []);

  // ── Reasoning Skills: the workspace's, and any picked for this question
  //    (null = the workspace's defaults). Remembered on this device.
  const skills = useAnswerSkills(orgId ?? null);
  const [pickedSkills, setPickedSkills] = useState<string[] | null>(null);
  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const v = window.localStorage.getItem("chat.skills");
        if (v) setPickedSkills(JSON.parse(v) as string[]);
      } catch { /* nothing remembered */ }
    });
  }, []);
  const pickSkills = useCallback((ids: string[] | null) => {
    setPickedSkills(ids);
    try { if (ids) window.localStorage.setItem("chat.skills", JSON.stringify(ids)); else window.localStorage.removeItem("chat.skills"); } catch { /* this tab only */ }
  }, []);

  // A question handed over from another place to ask (a library's page, the
  // dashboard) brings its choices with it: ?mode=…&web=1&skills=a,b
  useEffect(() => {
    const m = searchParams.get("mode");
    if (m && ANSWER_MODES.some((x) => x.id === m)) setPickedMode(m as AnswerMode);
    if (searchParams.get("web") === "1") setUseWeb(true);
    const sk = searchParams.get("skills");
    if (sk !== null) setPickedSkills(sk ? sk.split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : []);
  }, [searchParams]);

  // ── The turn ──
  const send = useCallback(async (question: string, opts: SendOpts = {}) => {
    const q = question.trim();
    // A steer replaces the answer being written (already stopped), so it
    // may start while that one is still on screen.
    if (!orgId || !uid || !q || (streaming && !opts.steer)) return;
    if (attachments.some((a) => !a.att && !a.error)) {
      showToast({ type: "info", title: "Wait for the attachment to finish uploading, then ask again." });
      return;
    }
    if (scope !== "tools" && !libraryId) { showToast({ type: "error", title: "Pick a library first." }); return; }
    const atts = attachments.filter((a) => a.att).map((a) => a.att as ChatAttachment);

    // A brand-new conversation that already has instructions is created
    // here so the server has them from the first turn.
    let threadId = active?.id ?? null;
    if (!threadId && draftInstructions.trim()) {
      try {
        const t = await createThread({ orgId, scope, libraryId, title: q.slice(0, 120), uid, userName });
        await updateThread(t.id, { instructions: draftInstructions.trim() });
        threadId = t.id;
      } catch (e) { showToast({ type: "error", title: friendlyError(e) }); return; }
    }

    const tmpId = `tmp-${Date.now()}`;
    setMessages((ms) => [...ms, {
      id: tmpId, threadId: threadId ?? "", role: "user", content: q,
      payload: opts.focus || opts.inputs ? { focus: opts.focus, inputs: opts.inputs } : null,
      attachments: atts, userId: uid, userName, status: "done", error: null, createdAt: new Date().toISOString(),
    }]);
    streamDraft.reset();
    setStreaming({ status: "Starting", question: q, attachmentsCount: atts.length });
    lastOptsRef.current = opts;
    setValue(""); setPast(null); dismissedRef.current = "";
    if (chatDraftKey) clearDraft(chatDraftKey);
    const controller = new AbortController();
    abortRef.current = controller;

    let landedThreadId = threadId;
    let needsAgreement: { text: string } | null = null;
    let overloaded = false;
    try {
      await askTurn({
        orgId, scope, libraryId: scope === "tools" ? null : libraryId, threadId, question: q,
        focus: opts.focus, inputs: opts.inputs, approved: opts.approved, attachments: atts,
        ...((opts.answerMode ?? pickedMode) ? { answerMode: opts.answerMode ?? pickedMode ?? undefined } : {}),
        ...(scope === "library" && (opts.web ?? useWeb) ? { useWeb: true } : {}),
        ...(scope === "library" && (opts.skills !== undefined ? opts.skills : pickedSkills) ? { skills: (opts.skills !== undefined ? opts.skills : pickedSkills)! } : {}),
      }, (ev) => {
        if (controller.signal.aborted) return;
        switch (ev.t) {
          case "thread": {
            const t = ev.thread as Record<string, unknown>;
            landedThreadId = t.id as string;
            if (!active || active.id !== landedThreadId) {
              const mapped: ChatThread = {
                id: t.id as string, orgId: t.org_id as string, scope: t.scope as ChatScope,
                libraryId: (t.library_id as string | null) ?? null, title: (t.title as string) ?? "",
                instructions: (t.instructions as string | null) ?? null, pinned: !!t.pinned,
                settledAt: (t.settled_at as string | null) ?? null, createdBy: (t.created_by as string | null) ?? null,
                createdByName: (t.created_by_name as string | null) ?? null, createdAt: t.created_at as string,
                lastMessageAt: (t.last_message_at as string) ?? (t.created_at as string),
              };
              setActive(mapped);
              setThreads((ts) => (ts.some((x) => x.id === mapped.id) ? ts : [mapped, ...ts]));
            }
            break;
          }
          case "user":
            setMessages((ms) => ms.map((m) => (m.id === tmpId ? mapMessage(ev.message) : m)));
            break;
          case "status":
            setStreaming((s) => (s ? { ...s, status: ev.text } : s));
            break;
          case "delta":
            // Not the shell's state: only the answer being written redraws (streamDraft).
            streamDraft.add(ev.text);
            break;
          case "reset":
            // The words so far stay until the new answer's first words land.
            streamDraft.restart();
            break;
          case "result": {
            if (ev.message) setMessages((ms) => [...ms, mapMessage(ev.message as Record<string, unknown>)]);
            const now = new Date().toISOString();
            setThreads((ts) => ts.map((t) => (t.id === ev.threadId ? { ...t, lastMessageAt: now, settledAt: null } : t)));
            setActive((a) => (a && a.id === ev.threadId ? { ...a, lastMessageAt: now, settledAt: null } : a));
            if (active?.settledAt) void updateThread(ev.threadId, { settledAt: null }).catch((e: unknown) => showToast({ type: "error", title: "Couldn't move it back to Active", message: friendlyError(e) }));
            break;
          }
          case "error": {
            if (ev.agreementRequired) { needsAgreement = { text: String(ev.agreementText ?? "") }; break; }
            if (/overloaded/i.test(String(ev.error ?? "")) && !overloadRetried.current) { overloaded = true; break; }
            if (ev.withdrawn) {
              setMessages((ms) => ms.filter((m) => m.id !== tmpId));
              if (!threadId && ev.threadId) setThreads((ts) => ts.filter((t) => t.id !== ev.threadId));
              if (!threadId) setActive(null);
              showToast({ type: "error", title: String(ev.error ?? "The question didn't run."), duration: 8000 });
            } else if (ev.threadId) {
              // The server recorded the failed turn — show it as it is.
              void listMessages(ev.threadId).then(setMessages).catch((e: unknown) => setThreadError(`Couldn't reload the conversation: ${friendlyError(e)}`));
            }
            break;
          }
          default: break;
        }
      }, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) {
        setMessages((ms) => ms.filter((m) => m.id !== tmpId));
        showToast({ type: "error", title: friendlyError(e) });
      }
    } finally {
      if (!controller.signal.aborted) {
        setStreaming(null);
        setAttachments((as) => { as.forEach((a) => a.previewUrl && URL.revokeObjectURL(a.previewUrl)); return []; });
        setStatusBump((b) => b + 1);
        if (landedThreadId && !threadParam) {
          const params = new URLSearchParams();
          params.set("thread", landedThreadId);
          if (libraryFilterId) params.set("library", libraryFilterId);
          router.replace(`/assistant?${params.toString()}`);
        }
      }
    }

    if (needsAgreement) {
      setMessages((ms) => ms.filter((m) => m.id !== tmpId));
      const agreed = await appConfirm({
        title: "Before your first question",
        message: (needsAgreement as { text: string }).text ||
          "Everything you type is sent to the workspace's AI provider. Never enter passwords, financial details or personal identity information. Work questions only.",
        confirmLabel: "I agree",
      });
      if (!agreed) return;
      try { await acceptAiAgreement(orgId); }
      catch (e) { setValue(q); showToast({ type: "error", title: "Your agreement wasn't saved", message: friendlyError(e) }); return; }
      setValue(q);
      showToast({ type: "success", title: "Thanks. Send your question again." });
      return;
    }
    if (overloaded) {
      overloadRetried.current = true;
      setMessages((ms) => ms.filter((m) => m.id !== tmpId));
      showToast({ type: "info", title: "The AI provider is busy. Trying again in a few seconds…" });
      setTimeout(() => { void send(q, { ...opts, retry: true }); }, 6_000);
      return;
    }
    overloadRetried.current = false;
  }, [chatDraftKey, orgId, uid, scope, libraryId, streaming, attachments, active, draftInstructions, userName, showToast, threadParam, libraryFilterId, router, useWeb, pickedMode, pickedSkills]);

  // ── Asked from the library page: "?ask=" runs the question as soon as the
  //    library it was asked of is selected. Once — the URL is rewritten to
  //    the new thread when it lands, and the ref stops a re-run meanwhile.
  const askParam = searchParams.get("ask");
  const askedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!askParam || askedRef.current === askParam) return;
    if (!orgId || !uid || streaming || active || !libraryFilterId || draftLibraryId !== libraryFilterId) return;
    askedRef.current = askParam;
    const m = searchParams.get("mode");
    const sk = searchParams.get("skills");
    void send(askParam, {
      ...(m && ANSWER_MODES.some((x) => x.id === m) ? { answerMode: m as AnswerMode } : {}),
      ...(sk !== null ? { skills: sk ? sk.split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : [] } : {}),
      ...(searchParams.get("web") === "1" ? { web: true } : {}),
    });
  }, [askParam, orgId, uid, streaming, active, libraryFilterId, draftLibraryId, send, searchParams]);

  // ── Stop, and steer: a note typed while the answer is being written
  //    stops it and asks the same question again with the note added (the
  //    same files, shape and skills). The stopped turn stays, said quietly.
  //    The server stops the AI call too and keeps the turn as "Stopped".
  const stoppedTurn = (question: string): ChatMessage => ({
    id: `stopped-${Date.now()}`, threadId: active?.id ?? "", role: "assistant", content: "",
    payload: { kind: scope === "tools" ? "tools" : "library", question } as unknown as AssistantPayload,
    attachments: [], userId: uid ?? null, userName, status: "error", error: "Stopped before it finished.",
    createdAt: new Date().toISOString(),
  });
  const stop = () => {
    const q = streaming?.question ?? "";
    abortRef.current?.abort();
    setStreaming(null);
    setMessages((ms) => [...ms, stoppedTurn(q)]);
  };
  const steer = () => {
    const note = value.trim();
    const q = streaming?.question;
    if (!note || !q) return;
    abortRef.current?.abort();
    setMessages((ms) => [...ms, stoppedTurn(q)]);
    void send(steerText(q, note), { ...lastOptsRef.current, steer: true });
  };

  // How full the AI's reading window was on the last answer (the composer's
  // gauge). Each question reads the library afresh, so this is per answer.
  const lastContext = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant" || m.status !== "done") continue;
      return ((m.payload as { context?: AnswerContext } | null)?.context) ?? null;
    }
    return null;
  }, [messages]);

  // ── Citations open the real page ──
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  /** The citations of the answer a citation belongs to. */
  const citationPool = useCallback((c: KnowledgeCitation): KnowledgeCitation[] => {
    const pools = messages.map((m) => (m.payload as AssistantPayload | null)?.kind === "library" ? ((m.payload as AssistantPayload & { citations?: KnowledgeCitation[] }).citations ?? []) : []);
    return pools.find((p) => p.includes(c)) ?? [c];
  }, [messages]);
  // The whole document a citation is from: every page, searchable, with
  // every passage this answer cited from it marked. A file the asker
  // attached opens the same way (its proof came from reading it whole).
  const openWhole = useCallback((c: KnowledgeCitation) => {
    const pool = citationPool(c);
    const proofsOf = (same: (x: KnowledgeCitation) => boolean) => pool.filter((x) => !x.url && same(x))
      .map((x) => ({ n: x.n, page: x.page ?? 1, quote: x.highlight ?? x.quote ?? null, label: x.claim ?? x.section ?? null }));
    if (c.attachment) {
      const a = c.attachment;
      if (a.kind !== "pdf") {
        // The file as it was attached (its real size and kind), and the
        // words this answer quoted from it: the pane can't show a Word or
        // Excel file, but it can show what was read off it.
        const real = messages.flatMap((m) => m.attachments ?? []).find((x) => x.path === a.path);
        setPanel({
          kind: "attachment",
          att: real ?? { id: a.path, kind: a.kind === "image" ? "image" : "file", name: a.name, path: a.path, size: 0, mediaType: "" },
          quoted: proofsOf((x) => x.attachment?.path === a.path).filter((p) => p.quote).map((p) => ({ n: p.n, quote: p.quote as string, label: p.label })),
        });
        return;
      }
      setPanel({ kind: "document", target: {
        fileKey: a.path, title: a.name, page: c.page ?? 1, source: "attachment",
        proofs: proofsOf((x) => x.attachment?.path === a.path),
      } });
      return;
    }
    const doc = docById.get(c.documentId ?? "");
    if (!doc) { showToast({ type: "error", title: "That document is no longer in the library." }); return; }
    setPanel({ kind: "document", target: {
      fileKey: doc.fileKey, title: c.documentName ?? doc.name, page: c.page ?? 1, documentId: doc.id, source: "library",
      proofs: proofsOf((x) => x.documentId === doc.id),
    } });
  }, [citationPool, docById, showToast, messages]);
  // From the cited-page viewer: the same, for the page on screen.
  const openWholeAt = useCallback((at: { fileKey: string; title: string; documentId?: string; page: number }) => {
    setPanel((p) => {
      const t = p?.kind === "viewer" ? p.target : null;
      const list = t ? (t.sources ?? [{ fileKey: t.fileKey, page: t.page, quote: t.quote, title: t.title, section: t.section, documentId: t.documentId, n: undefined }]) : [];
      const key = at.documentId ?? at.fileKey;
      const proofs = list.filter((s) => (s.documentId ?? s.fileKey) === key)
        .map((s, i) => ({ n: s.n ?? i + 1, page: s.page, quote: s.quote, label: s.section ?? null }));
      return { kind: "document", target: { fileKey: at.fileKey, title: at.title, page: at.page, documentId: at.documentId, source: "library", proofs } };
    });
  }, []);
  const openCitation = useCallback((c: KnowledgeCitation) => {
    // Proof from the asker's own file: it opens whole, at the cited words.
    if (c.attachment) { openWhole(c); return; }
    const doc = docById.get(c.documentId ?? "");
    if (!doc) { showToast({ type: "error", title: "That document is no longer in the library." }); return; }
    const siblings = citationPool(c);
    const sources = siblings.filter((x) => !x.url && x.documentId).map((x) => {
      const d = docById.get(x.documentId!);
      return d ? { fileKey: d.fileKey, page: x.page ?? 1, quote: x.highlight ?? x.quote ?? null, title: x.documentName ?? d.name, section: x.section ?? null, documentId: d.id, tags: x.tags, n: x.n } : null;
    }).filter((s): s is NonNullable<typeof s> => s !== null);
    const byN = sources.findIndex((s) => s.n === c.n);
    const sourceIndex = Math.max(0, byN >= 0 ? byN : sources.findIndex((s) => s.documentId === c.documentId && s.page === (c.page ?? 1)));
    const target: ViewerTarget = {
      fileKey: doc.fileKey, page: c.page ?? 1, quote: c.highlight ?? c.quote ?? null, title: c.documentName ?? doc.name,
      section: c.section ?? null, documentId: doc.id, tags: c.tags,
      ...(sources.length > 1 ? { sources, sourceIndex } : {}),
    };
    setPanel({ kind: "viewer", target });
  }, [docById, citationPool, openWhole, showToast]);
  const openMentionedDoc = useCallback((d: DocLink) => {
    setPanel({ kind: "viewer", target: { fileKey: d.fileKey, page: d.page, quote: null, title: d.name, section: null, documentId: d.id } });
  }, []);
  const openTag = useCallback((documentId: string, page: number, tag: string, documentName: string) => {
    const doc = docById.get(documentId);
    if (!doc) { showToast({ type: "error", title: "That sheet is no longer in the library." }); return; }
    setPanel({ kind: "viewer", target: { fileKey: doc.fileKey, page, quote: null, title: documentName || doc.name, section: null, documentId, tags: [tag] } });
  }, [docById, showToast]);

  // ── Proposed writes: confirm runs EXACTLY the proposal, server-side ──
  const confirmAction = useCallback(async (m: ChatMessage, action: PendingAction) => {
    if (!orgId) return;
    const fp = action.fingerprint;
    setActions((as) => ({ ...as, [m.id]: { approved: as[m.id]?.approved ?? [], outcomes: as[m.id]?.outcomes ?? {}, executing: fp } }));
    let outcome: { ok: boolean; note: string };
    try {
      const result = await executeAction(orgId, action);
      outcome = { ok: true, note: String(result.status ?? "done") };
    } catch (e) {
      outcome = { ok: false, note: friendlyError(e) };
    }
    let next: ActionState = { approved: [], outcomes: {} };
    setActions((as) => {
      const cur = as[m.id] ?? { approved: [], outcomes: {} };
      next = { approved: outcome.ok ? [...cur.approved, fp] : cur.approved, outcomes: { ...cur.outcomes, [fp]: outcome }, executing: null };
      return { ...as, [m.id]: next };
    });
    void mergeMessagePayload(m.id, { approved: next.approved, outcomes: next.outcomes }).catch((e: unknown) =>
      showToast({ type: "error", title: "The result shows here but wasn't saved with the conversation", message: friendlyError(e) }));
  }, [orgId, showToast]);

  // ── Memory: reuse a past answer here ──
  const reusePast = useCallback(async (p: PastAnswer) => {
    if (!orgId || !uid) return;
    try {
      let t = active;
      if (!t) {
        t = await createThread({ orgId, scope: p.scope, libraryId: p.libraryId, title: p.question.slice(0, 120), uid, userName });
        setActive(t); setThreads((ts) => [t!, ...ts]);
        const params = new URLSearchParams(); params.set("thread", t.id);
        if (libraryFilterId) params.set("library", libraryFilterId);
        router.replace(`/assistant?${params.toString()}`);
      }
      const added = await insertReplayedTurn({
        orgId, threadId: t.id, uid, userName, question: p.question, answer: p.answer, payload: p.payload,
        replayedFrom: { messageId: p.messageId, threadId: p.threadId, userName: p.userName, createdAt: p.createdAt },
      });
      setMessages((ms) => [...ms, ...added]);
      setValue(""); setPast(null); setPanel(null);
    } catch (e) { showToast({ type: "error", title: friendlyError(e) }); }
  }, [orgId, uid, active, userName, libraryFilterId, router, showToast]);

  // ── Instructions + profile ──
  const instructions = active ? (active.instructions ?? "") : draftInstructions;
  const saveInstructions = async (text: string) => {
    if (active) { await updateThread(active.id, { instructions: text.trim() || null }); patchThread(active.id, { instructions: text.trim() || null }); }
    else setDraftInstructions(text);
  };
  const saveProfileNow = async (p: ChatProfile) => { if (!uid) return; await saveProfile(orgId, uid, p); setProfile(p); };
  const promote = async (text: string) => {
    if (!uid) return;
    await saveAiInstruction(orgId, { scope: "knowledge", title: `From a conversation${active?.title ? `: ${active.title.slice(0, 60)}` : ""}`, body: text }, uid, userName ?? undefined);
    setStandingCount((c) => c + 1);
    showToast({ type: "success", title: "Added to AI instructions. It applies to every library answer from now on." });
  };

  // ── Thumbs-up settles the conversation (the answered-questions shelf) ──
  const onRated = useCallback((rating: 1 | -1 | 0) => {
    if (!active || rating !== 1 || active.settledAt) return;
    void onSettle(active, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const readyDocs = scope === "library" ? docs.filter((d) => d.libraryId === libraryId && d.status === "ready").length : 1;
  const disabledReason = scope === "library" && libraryId && docsFor === libraryId && readyDocs === 0
    ? "Nothing indexed in this library yet. Add PDFs on its page, or pick another source."
    : scope !== "tools" && !libraryId ? "Pick a library to ask." : null;

  // The turns are drawn again only when they change. Typing a question used
  // to re-render every answer in the conversation on each key. The handlers
  // are reached through a ref, always the newest, so they are not a reason
  // to redraw.
  // Asking again in another shape is a new AI run. While an answer is being
  // written it can't start, and the tap says so (it used to do nothing).
  const rethink = (question: string, answerMode?: AnswerMode) => {
    if (streaming) { showToast({ type: "info", title: "An answer is being written.", message: "Stop it, or wait for it, then ask again." }); return; }
    void send(question, answerMode ? { answerMode } : {});
  };
  const live = useRef({ send, rethink, openCitation, openWhole, openMentionedDoc, openTag, confirmAction, addFiles, onRated });
  useEffect(() => { live.current = { send, rethink, openCitation, openWhole, openMentionedDoc, openTag, confirmAction, addFiles, onRated }; });
  const turns = useMemo(() => (
    <MessageStream
      messages={messages} streaming={streaming} scope={scope} place={place}
      loading={threadLoading}
      emptyNote={disabledReason}
      aiKey={aiKey}
      onExample={(q) => void live.current.send(q)}
      renderUser={(m) => (
        <UserTurn key={m.id} m={m} mine={m.userId === uid}
          onOpenAttachment={(a) => setPanel({ kind: "attachment", att: a })} />
      )}
      renderAssistant={(m, isLast) => (
        <AssistantTurn
          m={m} isLast={isLast}
          onCite={(c) => live.current.openCitation(c)} onOpenWhole={(c) => live.current.openWhole(c)}
          onOpenDoc={(d) => live.current.openMentionedDoc(d)} onOpenTag={(...a) => live.current.openTag(...a)}
          onClarify={(question, focus) => void live.current.send(question, { focus })}
          onNeed={(question, values, focus, priorInputs) => void live.current.send(question, { focus, inputs: priorInputs ? `${priorInputs}; ${values}` : values })}
          onConfirm={(...a) => live.current.confirmAction(...a)}
          actions={actions[m.id] ?? NO_ACTIONS}
          onRetry={(question) => void live.current.send(question)}
          onRethink={(question, answerMode) => live.current.rethink(question, answerMode)}
          onAttach={(files) => live.current.addFiles(files)}
          onRated={(r) => live.current.onRated(r)}
        />
      )}
    />
  ), [messages, streaming, scope, threadLoading, disabledReason, aiKey, actions, uid, place]);

  if (!orgId) return <div className="p-8 text-body text-[var(--color-text-muted)]">Select a workspace to continue.</div>;

  const libraryFilter = libraryFilterId ? { id: libraryFilterId, name: libraryNames.get(libraryFilterId) ?? "This library" } : null;
  const panelOpen = panel !== null;
  const ScopeIcon = SCOPE_META[scope].icon;

  const sourceName = scope === "library" ? (libraries.find((l) => l.id === libraryId)?.name ?? "a library") : null;
  const contextLine = scope === "library" ? `Asking ${sourceName}` : scope === "tools" ? "Asking the system tools" : "Asking the internet";


  return (
    // The chat keeps the full height: the conversation is the page. Its
    // parts are white sheets on the grey panel: conversations (left), the
    // stream under a slim brand band that says what you're asking (middle),
    // the reading panel (right).
    // On a phone the conversation runs edge to edge (no sheet in a sheet).
    <div className="relative flex h-full min-h-0 overflow-hidden gap-3 sm:px-4 lg:px-6 sm:pt-1 sm:pb-4">
      {/* Rail */}
      {railOpen && (
        <div className={isMobile
          ? "absolute inset-y-0 left-0 z-40 w-[85vw] max-w-xs ui-float rounded-r-xl overflow-hidden"
          // Until the screen is known to be a phone (one frame after the
          // first paint), the list in the row is hidden under 768 px by the
          // stylesheet: drawn there it took 288 px of a 375 px phone, so the
          // conversation opened squeezed into a strip and then jumped wide.
          : "hidden md:block w-72 shrink-0 rounded-lg overflow-hidden border border-[var(--color-border)]"}>
          <ThreadRail
            threads={threads} activeId={active?.id ?? null} libraryNames={libraryNames} uid={uid}
            libraryFilter={libraryFilter}
            onClearLibraryFilter={() => router.replace(active ? `/assistant?thread=${active.id}` : "/assistant")}
            onFilterLibrary={(id) => router.replace(`/assistant?${active ? `thread=${active.id}&` : ""}library=${encodeURIComponent(id)}`)}
            onOpen={openThread} onNew={() => startNew()}
            onPin={onPin} onSettle={onSettle} onRename={onRename} onDelete={onDelete}
            onClose={() => setRailOpen(false)}
            loading={threadsLoading} error={threadsError}
          />
        </div>
      )}
      {isMobile && railOpen && <div className="absolute inset-0 z-30 bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)]" onClick={() => setRailOpen(false)} />}

      {/* Stream */}
      <div className="flex-1 min-w-0 flex flex-col sm:rounded-lg overflow-hidden bg-[var(--color-surface)] sm:border border-[var(--color-border)]">
        {/* The conversation's header: plain, on the sheet, like every page's
            header now (no colored band). */}
        <div className={`page-head border-b border-[var(--color-border)] px-3 sm:px-5 py-2 sm:py-2.5 flex items-center gap-2 shrink-0 ${active || opening ? "min-h-[56px] sm:min-h-[60px]" : "min-h-[52px]"}`}>
          {!railOpen && (
            <button onClick={() => setRailOpen(true)} title="Conversations" aria-label="Show conversations"
              className="ui-hit h-9 w-9 -ml-1 shrink-0 inline-flex items-center justify-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          {active ? (
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-section leading-tight font-semibold text-[var(--color-text)] truncate">{active.title || "Conversation"}</h1>
              <div className="mt-0.5 flex items-center gap-1.5 text-body text-[var(--color-text-muted)] min-w-0">
                <ScopeIcon className="w-3.5 h-3.5 shrink-0" aria-hidden />
                <span className="truncate">{contextLine}</span>
              </div>
            </div>
          ) : opening ? (
            // A conversation opened from a link, still loading: its header
            // already has the room of the title, so the page under it
            // doesn't step down when the name lands.
            <div className="min-w-0 flex-1" aria-busy="true">
              <h1 className="sr-only">Opening the conversation</h1>
              <div aria-hidden className="h-[25px] flex items-center"><Skeleton className="w-48 max-w-[70%] h-4" /></div>
              <div className="mt-0.5 flex items-center gap-1.5 text-body text-[var(--color-text-muted)] min-w-0">
                <ScopeIcon className="w-3.5 h-3.5 shrink-0" aria-hidden />
                <span className="truncate">{contextLine}</span>
              </div>
            </div>
          ) : (
            // A new conversation has no title yet: the header only says what
            // you're asking; the greeting below is the page's one big line.
            <div className="min-w-0 flex-1">
              <h1 className="sr-only">Ask: new conversation</h1>
              <div className="flex items-center gap-1.5 text-body text-[var(--color-text-muted)] min-w-0">
                <ScopeIcon className="w-4 h-4 shrink-0" aria-hidden />
                <span className="truncate">{contextLine}</span>
              </div>
            </div>
          )}
          <StatusChip orgId={orgId} bump={statusBump} onKey={setAiKey} />
          {/* The rest of Intelligence, one tap away (the chat is its front door). */}
          <MoreMenu iconOnly label="Knowledge, graph, review, skills, status, setup" triggerClass="shrink-0 h-9 w-9 inline-flex items-center justify-center rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"
            items={[
              { icon: <BookOpen className="w-4 h-4" />, label: "Knowledge", onClick: () => router.push("/knowledge") },
              { icon: <Waypoints className="w-4 h-4" />, label: "Graph", onClick: () => router.push("/graph") },
              { icon: <GitPullRequest className="w-4 h-4" />, label: "Review links", onClick: () => router.push("/admin/proposed-links") },
              { icon: <Puzzle className="w-4 h-4" />, label: "Skills", onClick: () => router.push("/intelligence/skills") },
              { icon: <Gauge className="w-4 h-4" />, label: "Status", onClick: () => router.push("/intelligence"), line: true },
              { icon: <Settings2 className="w-4 h-4" />, label: "Setup", onClick: () => router.push("/intelligence/setup") },
            ]} />
        </div>

        {threadError && (
          // Said in place, at the top of the conversation it is about.
          <ErrorNote compact className="mx-4 sm:mx-6 mt-4" title={threadError} next="" />
        )}
        {turns}

        <div className="shrink-0 px-3 sm:px-6 pb-3 sm:pb-4 pt-1">
          <div className="mx-auto max-w-3xl">
            {past && !streaming && (
              <MemoryStrip past={past} changed={pastChanged}
                onReview={() => setPanel({ kind: "review", past, changed: pastChanged })}
                onReuse={() => void reusePast(past)}
                onDismiss={() => { dismissedRef.current = value.trim(); setPast(null); }} />
            )}
            <Composer
              value={value} onChange={setValue}
              onSend={() => void send(value)} onStop={stop} onSteer={steer} busy={!!streaming}
              context={scope === "library" ? lastContext : null}
              scope={scope} libraryId={libraryId} libraries={libraries}
              onScopeChange={(s, lib) => {
                if (active) startNew({ scope: s, libraryId: lib });
                else { setDraftScope(s); setDraftLibraryId(lib); }
              }}
              scopeLocked={!!active}
              attachments={attachments} onAddFiles={addFiles} onRemoveAttachment={removeAttachment} onRetryAttachment={retryAttachment}
              instructionsActive={!!instructions.trim()}
              instructionCount={standingCount + (instructions.trim() ? 1 : 0)}
              onToggleInstructions={() => setPanel((p) => (p?.kind === "instructions" ? null : { kind: "instructions" }))}
              // On the empty chat the reason is said once, above the
              // suggestions; the box only says it's off.
              disabledReason={disabledReason && messages.length === 0 && !streaming && !threadLoading ? "Can't ask yet." : disabledReason}
              autoFocus={!isMobile}
              webOn={useWeb} onToggleWeb={() => setUseWeb((v) => !v)}
              answerMode={pickedMode} onAnswerMode={pickMode}
              skills={skills} pickedSkills={pickedSkills} onPickSkills={pickSkills}
            />
            {/* On a phone the empty chat says this; the box keeps the room. */}
            <p className="max-sm:hidden mt-1.5 px-1 text-body text-[var(--color-text-muted)] truncate">
              {scope === "library" && useWeb
                ? "Documents first, they govern. Web is on: every web statement links to the page it came from."
                : SCOPE_META[scope].hint}
            </p>
          </div>
        </div>
      </div>

      {/* Panel: docked beside the stream on a wide screen; on a phone a
          sheet over the chat, which dims behind it. */}
      {panelOpen && isMobile && (
        <div aria-hidden className="absolute inset-0 z-30 bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)]" onClick={() => setPanel(null)} />
      )}
      {panelOpen && (
        <div className={isMobile
          ? "absolute inset-x-0 bottom-0 top-3 z-40 rounded-t-lg overflow-hidden shadow-[0_-30px_60px_-30px_rgb(0_0_0/0.6)] bg-[var(--color-surface)] animate-rise"
          : "w-[420px] xl:w-[500px] 2xl:w-[560px] shrink-0 rounded-lg overflow-hidden border border-[var(--color-border)] bg-[var(--color-surface)]"}>
          <RightPanel
            state={panel!} onClose={() => setPanel(null)} orgId={orgId} thread={active} libraries={libraries}
            canPromote={canPromote}
            instructions={instructions} onSaveInstructions={saveInstructions}
            profile={profile} onSaveProfile={saveProfileNow} standingCount={standingCount}
            onPromote={promote} onReuse={(p) => void reusePast(p)} onCite={openCitation}
            onOpenWhole={openWholeAt}
          />
        </div>
      )}
    </div>
  );
}
