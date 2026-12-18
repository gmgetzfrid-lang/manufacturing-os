"use client";

// PackageReturns - the page a printed package's QR opens (and a
// contractor's returns link), with no account.
//
// Dec 10, his words: "I scan that QR code and it opens up this page that
// there's all kinds of options everywhere. And you don't know what to do
// first." He couldn't tell which page a scan would replace, it added pages
// instead of replacing, nothing said it was sent (he sent it twice), and
// every form showed before any code was asked. Now it goes one step at a
// time:
//   1. The answer first: is this printed copy the one to work from, and
//      the facts (components/public/Verdict).
//   2. Who's there: name and company, and the crew code when the project
//      has one, checked by the server before any choice shows
//      (/api/package-returns/unlock). Without a code the choices show at
//      once and the name is asked where it's needed.
//   3. A few big choices, the likely one first: See the latest package
//      (only with a crew code), Replace a document, Add a new document,
//      Fill in and sign here.
//   4. Each choice steps through: which page it takes the place of (any
//      page of the package: forms, drawings, files, photos), scan it or
//      pick the file, check it (what it replaces, in words), send (with
//      how far it's got), and Sent: who has it and what happens next.
// Nothing sent changes the package until the project team accepts it.
// On a computer: each form's blank as a PDF, and files filled in there
// are dropped at once: each finds its form by the code printed on it
// (lib/returnSort), and anything it can't place is asked about first.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { orNotLoaded, OverlayNotLoaded } from "@/components/ui/NotLoaded";
import Link from "next/link";
import {
  ArrowLeft, BookOpen, Camera, CheckCircle2, ChevronRight, CircleAlert, Clock, ExternalLink, FileDown, FilePlus2, FileUp,
  Info, Loader2, LogIn, Monitor, MoreHorizontal, PenLine, Replace, Search, Send, ShieldCheck, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import MoreMenu from "@/components/ui/MoreMenu";
import FormSheet from "@/components/ui/FormSheet";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/Modal";
import { VerdictCard, VerdictChecked, VerdictError, VerdictFact, VerdictHead, VerdictLoading, VerdictPage, type VerdictTone } from "@/components/public/Verdict";
import { field as kitField, label as kitLabel } from "@/components/admin/kit";
import TakePhotosButton, { takePhotosMain } from "@/components/camera/TakePhotosButton";
import DropZone from "@/components/ui/DropZone";
import { Spinner } from "@/components/ui/Spinner";
import FileThumb from "@/components/ui/FileThumb";
import CodeBoxes from "@/components/ui/CodeBoxes";
import { DocScanner, warmScanner } from "@/components/scan/lazy";
import { useScanStart } from "@/components/scan/useScanStart";
import { sayError } from "@/components/projects/sayError";
import { warm } from "@/lib/warm";
import { storedUid } from "@/lib/memberCache";
import { formatBytes } from "@/lib/formatBytes";
import { returnAfterSignin } from "@/lib/afterSignin";
import { useBackStep } from "@/hooks/useBackStep";
import { escapeStackBusy } from "@/hooks/useEscapeClose";
import { appConfirm } from "@/components/providers/DialogProvider";
import { listFilter } from "@/lib/fuzzySearch";
import type { ReturnsPackage, ReturnsPage, ReturnsView } from "@/app/api/package-returns/resolve/route";
// Types only: the fill screen and pdf-lib load when a form is opened to fill
// in (or a PDF holding several forms is dropped and has to be split); the
// scanner and the sign-in code load when they are needed, so the page a crew
// opens on a phone stays light.
import type { Blank, FillDraft } from "@/components/projects/packages/FillAndSign";
import type { FormBox } from "@/lib/formFields";

const SharedPdfViewer = dynamic(orNotLoaded(() => import("@/components/viewers/SharedPdfViewer"), OverlayNotLoaded), { ssr: false });
const FillAndSign = dynamic(orNotLoaded(() => import("@/components/projects/packages/FillAndSign"), OverlayNotLoaded), { ssr: false });

/** Forms filled in part way on this phone, by package: what was typed, so
 *  Back, a call or a locked screen loses nothing. Signatures are never kept
 *  on the phone (they stay for this visit only), and a draft goes after a
 *  day or once the form is sent. */
const DRAFTS = "mfgos:fill-drafts";
/** Does this browser hold a saved sign-in (read from storage, no network)? */
function savedSignIn(): boolean {
  try { return !!storedUid(window.localStorage, window.sessionStorage); } catch { return false; }
}
type Drafts = Record<string, Record<string, FillDraft>>;
const DRAFT_DAY = 24 * 60 * 60 * 1000;
function storedDrafts(): Drafts {
  try {
    const all = JSON.parse(window.localStorage.getItem(DRAFTS) ?? "{}") as Drafts;
    const now = Date.now();
    for (const k of Object.keys(all)) {
      for (const id of Object.keys(all[k] ?? {})) if (!(now - Date.parse(all[k][id]?.at ?? "") < DRAFT_DAY)) delete all[k][id];
      if (!Object.keys(all[k] ?? {}).length) delete all[k];
    }
    return all;
  } catch { return {}; }
}
function keepDraft(pkgKey: string, itemId: string, d: FillDraft | null) {
  try {
    const all = storedDrafts();
    const mine = { ...(all[pkgKey] ?? {}) };
    if (d) {
      const vals = Object.fromEntries(Object.entries(d.vals).filter(([, v]) => !(typeof v === "string" && v.startsWith("data:image/"))));
      mine[itemId] = { ...d, vals };
    } else delete mine[itemId];
    if (Object.keys(mine).length) all[pkgKey] = mine; else delete all[pkgKey];
    const text = JSON.stringify(all);
    if (text.length < 1_500_000) window.localStorage.setItem(DRAFTS, text);
  } catch { /* a convenience */ }
}

const RETURN_ACCEPT = "application/pdf,image/jpeg,image/png";

/** What to say when the server answered with no words of its own: by what
 *  the answer was, so a file that is too big isn't sent again and again. */
function notThrough(status: number, lead: string): string {
  if (status === 413) return "That file is too big to send. Send fewer pages at a time.";
  if (status === 429) return "Too many tries just now. Wait a minute, then try again.";
  if (status >= 500) return `${lead} The server had a problem. Try again in a minute.`;
  return `${lead} Try again.`;
}
const ADD_NAMES = ["Inspection photos", "Torque record", "Hydro test chart", "Punch list", "Material certs", "Field sketch"];
const Card = VerdictCard;
// What Send says when something is missing. The check step reads these back: to mark the field, and to take the words away once it is put right.
const NAME_FIRST = "Give the new document a name first.";
const WHICH_FIRST = "Pick which document this is first.";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const clock = (d = new Date()) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const wosWords = (l: string[]) => `WO ${l.join(", ")}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Where the package stands, in a few words, for the facts card. */
function statusFact(p: ReturnsPackage): { word: string; sub: string | null } {
  if (p.status === "issued") return { word: "Printed for the field", sub: p.issuedAt ? `Last printed ${day(p.issuedAt)}. The print date is at the foot of every page.` : null };
  if (p.issuedAt) return { word: p.status === "approved" ? "Changed since it was printed" : "Being changed since it was printed", sub: `Printed ${day(p.issuedAt)}. A new copy comes once it's approved and printed again.` };
  return { word: p.status === "approved" ? "Approved, not printed yet" : "Draft, not printed yet", sub: null };
}

type Kind = ReturnsPage["kind"];
/** What a send is for: a document of the package it takes the place of, or a new one. */
type Target = { itemId: string; title: string; kind: Kind } | { itemId: "add"; title: string; kind: "add" };
type Step =
  | { at: "home" }
  | { at: "pick"; held?: { file: File; pages: number; pictures?: string[] } | null; said?: string | null }
  | { at: "capture"; target: Target }
  | { at: "check"; target: Target; files: File[]; pages?: number; said?: string | null; codedId?: string | null; from?: "fill"; pictures?: string[] }
  | { at: "sent"; items: Array<{ title: string; what: string }>; time: string; again: "add" | "replace" | "computer" }
  | { at: "computer" }
  | { at: "fill"; itemId?: string };

/** The page a copy goes in as, in words: "the signed Hydro test record". */
function asWords(t: Target, page?: ReturnsPage): { what: string; place: string } {
  if (t.kind === "add") return { what: t.title ? `a new document, "${t.title}"` : "a new document", place: "added to the package" };
  const had = !!page?.back;
  if (t.kind === "form") return { what: `the signed ${t.title}`, place: had ? "in place of the signed copy in now (that one is kept)" : "in place of the blank" };
  if (t.kind === "drawing") return { what: `a marked-up copy of ${t.title}`, place: had ? "in place of the marked-up copy in now (that one is kept)" : "in its place on the package's record" };
  return { what: `a newer copy of ${t.title}`, place: had ? "in place of the copy in now (that one is kept)" : "in its place (the one in now is kept)" };
}

/** A page's state in a few words, for the list. */
function pageState(p: ReturnsPage): string {
  if (p.waiting) return "Sent, waiting for the project team";
  if (p.kind === "form") return p.back ? `Signed copy in, ${when(p.back.at)}` : "Blank";
  if (p.kind === "drawing") return p.back ? `Marked-up copy in, ${when(p.back.at)}` : `Drawing${p.rev ? `, rev ${p.rev}` : ""}`;
  return p.back ? `Newer copy in, ${when(p.back.at)}` : p.kind === "photo" ? "Photo" : "Page";
}

/** One id for each file and the place it goes, made once and kept: the quiet
 *  retry, and a "send it again" after a lost answer, carry the same one, so
 *  the server keeps the scan once. */
const sendIds = new WeakMap<File, Map<string, string>>();
function sendIdOf(file: File, where: string): string {
  let mine = sendIds.get(file);
  if (!mine) { mine = new Map(); sendIds.set(file, mine); }
  let id = mine.get(where);
  if (!id) {
    // randomUUID needs a secure page; anything else gets a long enough made-up one.
    id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2).padEnd(8, "0")}`;
    mine.set(where, id);
  }
  return id;
}

// Photos picked together for an Add go as one PDF, a group at a time
// (lib/photoBatch), so a batch is one send, one row to review and one
// notice. Only JPEGs (what a camera gives); anything else goes on its own.
const isPhoto = (f: File) => f.type === "image/jpeg";
async function planSends(files: File[]): Promise<File[][]> {
  const { photoGroups } = await import("@/lib/photoBatch");
  const photos = files.filter(isPhoto);
  const groups = photoGroups(photos.map((f) => f.size)).map((g) => g.map((i) => photos[i]));
  return [...groups, ...files.filter((f) => !isPhoto(f)).map((f) => [f])];
}
// The PDF made from a group, kept by its first photo: "send it again" sends
// the same file, so it carries the same send id and the server keeps it once.
const joinedOnce = new WeakMap<File, { from: File[]; pdf: File }>();
async function joinedPdf(from: File[]): Promise<File> {
  const had = joinedOnce.get(from[0]);
  if (had && had.from.length === from.length && had.from.every((f, i) => f === from[i])) return had.pdf;
  const [{ jpegSize, JOIN_MAX_BYTES }, { pagesToPdf }] = await Promise.all([import("@/lib/photoBatch"), import("@/lib/scan/toPdf")]);
  const pages: Array<{ jpeg: Uint8Array; w: number; h: number }> = [];
  for (const f of from) {
    const jpeg = new Uint8Array(await f.arrayBuffer());
    const size = jpegSize(jpeg);
    if (!size) throw new Error("A photo couldn't be read.");
    pages.push({ jpeg, w: size.w, h: size.h });
  }
  const bytes = await pagesToPdf(pages);
  if (bytes.byteLength > JOIN_MAX_BYTES + 200_000) throw new Error("Too big to send as one.");
  const pdf = new File([bytes as BlobPart], `${from.length} photos.pdf`, { type: "application/pdf" });
  joinedOnce.set(from[0], { from, pdf });
  return pdf;
}

/** A send with how far it's got (fetch can't say). One quiet retry when the line drops. */
function postWithProgress(url: string, form: FormData, onProgress: (f: number) => void): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  const once = () => new Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.timeout = 180_000;
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let body: Record<string, unknown> | null = null;
      try { body = JSON.parse(x.responseText) as Record<string, unknown>; } catch { /* said below */ }
      resolve({ ok: x.status >= 200 && x.status < 300, status: x.status, body });
    };
    x.onerror = () => reject(new Error("The connection dropped before it went. Check the signal and send it again."));
    x.ontimeout = () => reject(new Error("It took too long to send. Check the signal and send it again."));
    x.send(form);
  });
  return once().catch(async (e) => {
    await new Promise((r) => setTimeout(r, 1500));
    onProgress(0);
    return once().catch(() => { throw e; });
  });
}

/** A big choice: one is the accent (the likely next step), the rest white. */
// `brief`: the one line a phone shows under the title, so both choices fit the first screen of a 320 px phone (the rest is said on the next screen).
function Choice({ icon: Icon, title, sub, brief, onClick, primary, disabled }: { icon: React.ElementType; title: string; sub: string; brief?: string; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`ui-press w-full text-left flex items-center gap-3 min-h-16 px-4 py-3 rounded-xl disabled:opacity-60 ${primary
        ? "bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-fg)] shadow-[var(--shadow-action)]"
        : "bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] text-[var(--color-text)] ui-float"}`}>
      <Icon aria-hidden className="w-6 h-6 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-reading font-semibold">{title}</span>
        <span className={`block text-body ${primary ? "opacity-90" : "text-[var(--color-text-muted)]"}`}>{brief ? <><span className="sm:hidden">{brief}</span><span className="max-sm:hidden">{sub}</span></> : sub}</span>
      </span>
      <ChevronRight aria-hidden className="w-5 h-5 shrink-0 opacity-70" />
    </button>
  );
}

/** A step's card: Back, where you are ("Step 2 of 3"), and its heading (focused on arrival). */
function StepCard({ n, of, title, onBack, backLabel = "Back", children }: { n?: number; of?: number; title: string; onBack: () => void; backLabel?: string; children: React.ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus({ preventScroll: true }); h.current?.scrollIntoView({ block: "nearest" }); }, [title]);
  return (
    <Card>
      <div className="flex items-center gap-2 -mt-1 -ml-2">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 min-h-11 px-2 rounded-lg whitespace-nowrap text-body font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]">
          <ArrowLeft aria-hidden className="w-4 h-4" />{backLabel}
        </button>
        {n && of ? (
          <span className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-caption text-[var(--color-text-muted)]" aria-label={`Step ${n} of ${of}`}>
            {/* Where you are in the main color (rule C8: the accent is a button's fill only); the dashes give way on the narrowest phones. */}
            {Array.from({ length: of }, (_, i) => <span key={i} aria-hidden className={`max-[359px]:hidden h-1.5 rounded-full transition-all ${i < n ? "w-5 bg-[var(--color-main)]" : "w-2.5 bg-[var(--color-border-strong)]"}`} />)}
            <span className="ml-1 tabular-nums">Step {n} of {of}</span>
          </span>
        ) : null}
      </div>
      <h2 ref={h} tabIndex={-1} className="text-section font-semibold text-[var(--color-text)] outline-none">{title}</h2>
      {children}
    </Card>
  );
}

export default function PackageReturns({ code, token }: { code?: string; token?: string }) {
  const q = code ? `c=${encodeURIComponent(code)}` : `t=${encodeURIComponent(token ?? "")}`;
  const [view, setView] = useState<ReturnsView | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>(() => new Date().toISOString());
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [step, setStep] = useState<Step>({ at: "home" });
  const [scanning, setScanning] = useState<null | (({ for: "auto" } | { for: "target"; target: Target }) & { first?: File })>(null);
  // The first tap on a Scan button opens the phone's camera itself; the photo is the scanner's first page (components/scan/useScanStart).
  const camera = useScanStart<{ for: "auto" } | { for: "target"; target: Target }>((what, first) => setScanning({ ...what, first }));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ n: number; of: number; f: number; saving: boolean } | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [addName, setAddName] = useState("");
  // The filled-in form's picture, bigger (to read it before it's sent).
  const [bigPic, setBigPic] = useState(false);
  // Sent from this phone this visit (the home screen says so).
  const [sentHere, setSentHere] = useState<Array<{ title: string; time: string }>>([]);
  // A computer's drop-all: each file waits with its form until Send.
  const [tray, setTray] = useState<{ id: string; target: Target | null; file: File; how?: string }[]>([]);
  const [sorting, setSorting] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  // The facts about this copy (status, each drawing, crew code), in a sheet.
  const [details, setDetails] = useState(false);
  const [fetching, setFetching] = useState<string | null>(null);
  // Who's sending, and the crew code: asked once, kept on this phone.
  const [who, setWho] = useState<{ name: string; company: string; crew: string }>(() => {
    try { const v = JSON.parse(window.localStorage.getItem("mfgos:returns-sender") ?? "{}") as Partial<{ name: string; company: string; crew: string }>; return { name: v.name ?? "", company: v.company ?? "", crew: v.crew ?? "" }; } catch { return { name: "", company: "", crew: "" }; }
  });
  const saveWho = (v: typeof who) => { setWho(v); try { window.localStorage.setItem("mfgos:returns-sender", JSON.stringify(v)); } catch { /* a convenience */ } };
  const [editWho, setEditWho] = useState(false);
  // "Not you?" on a project with no crew code: the name and company, in a sheet.
  const [whoSheet, setWhoSheet] = useState(false);
  // The field people never see (a robot fills it).
  const [trap, setTrap] = useState("");
  // The first step: the crew code checked (projects with one), and what it opens.
  const [gate, setGate] = useState<"ask" | "checking" | "open">("ask");
  const [gateErr, setGateErr] = useState<{ field?: string; text: string } | null>(null);
  // A crew code that was refused empties the boxes for the next try (they are drawn again).
  const [codeTry, setCodeTry] = useState(0);
  // Refused as it was typed at the first step: the empty boxes take the cursor
  // back, so the next try starts without a tap (not on arrival, and not when a
  // send was refused further down the page).
  const [codeBack, setCodeBack] = useState(false);
  // Why the first step was refused is said under its fields: brought into
  // view, since on a small phone it lands below the edge of the screen.
  const gateErrEl = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (gateErr) gateErrEl.current?.scrollIntoView({ block: "nearest" }); }, [gateErr]);
  // A code refused on a send, a blank or the latest package goes the same way as one
  // refused at the first step: out of the boxes (drawn again, empty) and off this phone.
  const dropCrew = () => {
    setWho((w) => ({ ...w, crew: "" }));
    try { window.localStorage.setItem("mfgos:returns-sender", JSON.stringify({ name: who.name, company: who.company, crew: "" })); } catch { /* a convenience */ }
    setCodeBack(false);
    setCodeTry((n) => n + 1);
  };
  const [canView, setCanView] = useState(false);
  // A name, company and crew code kept from last time are checked on arrival.
  // Until that answers, the first step is one quiet line, not the form (a
  // returning crew saw the form flash, and some started typing in it).
  const [storedCheck, setStoredCheck] = useState(() => who.name.trim().length >= 2 && who.company.trim().length >= 2 && /^\d{6}$/.test(who.crew.trim()));
  // The latest package, built for this phone.
  const [latestPdf, setLatestPdf] = useState<{ url: string; name: string; at: string; pages?: number; left: string[] } | null>(null);
  const [building, setBuilding] = useState(false);
  // Signed in on this phone: members get the latest in the app.
  const [signedIn, setSignedIn] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  // Forms filled in part way here: this visit (signatures too), by package and form.
  const [drafts, setDrafts] = useState<Record<string, FillDraft>>({});
  // What this phone kept from an earlier visit: read once when the page
  // opens, not on every draw.
  const [onPhone, setOnPhone] = useState<Drafts>(storedDrafts);
  // Each form fetched to fill in, kept for this visit (Back and in again is
  // instant; asked twice at once, it's fetched once).
  const fillBlanks = useRef(new Map<string, Promise<Blank>>());

  const refresh = useCallback(async () => {
    try {
      // Signed in? Only a browser that holds a saved sign-in loads the
      // sign-in code to ask; a crew with no account never waits on it.
      const session = savedSignIn()
        ? await import("@/lib/supabase").then(({ supabase }) => supabase.auth.getSession()).then((r) => r.data.session, () => null)
        : null;
      setSignedIn(!!session);
      const res = await fetch(`/api/package-returns/resolve?${q}`, { cache: "no-store", headers: session?.access_token ? { authorization: `Bearer ${session.access_token}` } : undefined });
      const body = (await res.json().catch(() => null)) as (ReturnsView & { error?: string }) | null;
      if (!res.ok || !body || body.error) { setProblem(body?.error ?? "This page couldn't be opened just now."); setState("error"); return; }
      setView(body); setState("ok"); setCheckedAt(new Date().toISOString());
      if (body.scope === "package" && body.packages[0]) setOpen(body.packages[0].key);
    } catch { setProblem("This page couldn't be opened just now. Check the signal and try again."); setState("error"); }
  }, [q]);
  useEffect(() => { void refresh(); }, [refresh]);
  // The scanner's code comes while the page is read, so Scan opens at once.
  useEffect(() => { if (state === "ok") warmScanner(); }, [state]);

  const needCode = !!view?.crewCode;
  const ready = who.name.trim().length >= 2 && who.company.trim().length >= 2 && (!needCode || /^\d{6}$/.test(who.crew.trim()));

  const toChoices = useRef(false);
  const choicesTop = useRef<HTMLDivElement>(null);
  // Sent: the word is on screen (scrolled to, read out), and a phone gives a buzz.
  const sentHead = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step.at !== "sent") return;
    try { navigator.vibrate?.(40); } catch { /* not every phone */ }
    const el = sentHead.current;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
  }, [step]);
  // The first step, checked by the server (wrong codes count there).
  const unlock = useCallback(async (v: { name: string; company: string; crew: string }, quiet = false) => {
    setGate("checking"); setGateErr(null);
    try {
      const res = await fetch("/api/package-returns/unlock", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...(code ? { c: code } : { t: token }), key: open, name: v.name.trim(), company: v.company.trim(), crew: v.crew.trim(), website: trap }),
      });
      const b = (await res.json().catch(() => null)) as { ok?: boolean; view?: boolean; error?: string; field?: string } | null;
      if (!res.ok || !b?.ok) {
        setGate("ask");
        if (b?.field === "crew" && res.status === 403) {
          // A wrong code goes. Left in the boxes it would be checked again at the
          // first digit changed (every wrong check counts toward the lock), and
          // kept on the phone it would be tried again on the next visit.
          setWho((w) => ({ ...w, crew: "" }));
          try { window.localStorage.setItem("mfgos:returns-sender", JSON.stringify({ name: v.name, company: v.company, crew: "" })); } catch { /* a convenience */ }
          setCodeBack(!quiet);
          setCodeTry((n) => n + 1);
        }
        // The server's number is for whoever looks into it (the console), not for the crew.
        if (!b?.error) console.warn("package-returns/unlock answered", res.status);
        if (!quiet || b?.field === "crew") setGateErr({ field: b?.field, text: b?.error ?? notThrough(res.status, "That didn't go through.") });
        return;
      }
      // Pressed Continue: the choices come into view (on a phone the button sat far below them).
      if (!quiet) toChoices.current = true;
      setCanView(!!b.view); setCodeBack(false); setGate("open");
    } catch {
      setGate("ask");
      setGateErr({ text: "That couldn't be checked: no connection. Check the signal and press Continue again." });
    }
  }, [code, token, open, trap]);
  useEffect(() => {
    if (gate !== "open" || !toChoices.current) return;
    toChoices.current = false;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => choicesTop.current?.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" }));
  }, [gate]);
  // Kept on this phone from last time: straight through (the server checks the code again).
  const tried = useRef(false);
  useEffect(() => {
    if (!view || tried.current) return;
    tried.current = true;
    if (!view.crewCode) { setGate("open"); return; }
    // Answered either way: the choices, or the form with the kept name in it (no signal, or the code was changed).
    if (ready) void unlock(who, true).then(() => setStoredCheck(false));
  }, [view, ready, unlock, who]);

  const pkg: ReturnsPackage | null = view?.packages.find((p) => p.key === open) ?? null;
  const shown = useMemo(() => {
    const list = view?.packages ?? [];
    if (!find.trim()) return list;
    // A tag however it's typed: "e101" is E-101 (lib/fuzzySearch listFilter).
    const found = listFilter(find);
    return list.filter((p) => found(`${p.wos.map((w) => `WO ${w}`).join(" ")} ${p.equipment} ${p.description}`));
  }, [view, find]);
  // Another package opened: start at its choices.
  useEffect(() => { setTray([]); setStep({ at: "home" }); setMsg(null); }, [open]);

  // ── The phone's Back ──
  // Back means "one step back" here, not "leave the page": while a step, the
  // scanner, the latest package or one work order of several is open, one
  // entry is held in the browser's history (hooks/useBackStep) and Back runs
  // that screen's own Back. Home holds none, so Back there leaves as usual.
  const formCount = pkg ? pkg.pages.filter((p) => p.kind === "form").length : 0;
  const inProject = view?.scope === "project" && !!pkg;
  const backStep = () => {
    // A layer over the page (the scanner, the camera, a sheet, an ask): Back
    // is its own way out, the one Escape takes, with its own ask.
    if (escapeStackBusy() || document.querySelector('body > [role="dialog"][aria-modal="true"]')) {
      const at = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
      at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return;
    }
    // The scanner was asked for and its code is still on the way: called off.
    if (scanning) { setScanning(null); return; }
    if (latestPdf) { URL.revokeObjectURL(latestPdf.url); setLatestPdf(null); return; }
    // A send is going: it stays on screen until it has gone or failed.
    if (busy) return;
    const home = () => { setMsg(null); setStep({ at: "home" }); };
    // A scan or a picked file that isn't sent yet goes with its step: asked first.
    const drop = (then: () => void) => {
      void appConfirm({ title: "Go back without sending?", message: "It isn't sent yet. Going back drops it: you scan or pick it again.", confirmLabel: "Go back without sending", cancelLabel: "Stay here" })
        .then((yes) => { if (yes) then(); });
    };
    if (step.at === "check") {
      const t = step.target;
      // Filled in here: what was typed is kept, so straight back to the form.
      if (step.from === "fill" && t.kind !== "add") { setMsg(null); setStep({ at: "fill", itemId: t.itemId }); return; }
      drop(() => { setMsg(null); setStep({ at: "capture", target: t }); });
      return;
    }
    if (step.at === "pick" && step.held) { drop(home); return; }
    if (step.at === "capture") { setMsg(null); setStep(step.target.kind === "add" ? { at: "home" } : { at: "pick" }); return; }
    if (step.at === "fill" && step.itemId && formCount > 1) { setMsg(null); setStep({ at: "fill" }); return; }
    if (step.at !== "home") { home(); return; }
    // The home of one work order, on a page that lists several: back to the list.
    if (inProject) { setOpen(null); setMsg(null); }
  };
  useBackStep(step.at !== "home" || !!scanning || !!latestPdf || details || inProject, backStep);

  const pdfFile = (pdf: Uint8Array, name: string) => new File([pdf as BlobPart], `${name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "scan"}.pdf`, { type: "application/pdf" });
  const targetOf = (p: ReturnsPage): Target => ({ itemId: p.id, title: p.title, kind: p.kind });
  const pageOf = (t: Target) => (t.kind === "add" ? undefined : pkg?.pages.find((p) => p.id === t.itemId));

  // ── Filling a form in here ──
  // The fill screen's code (the PDF libraries come with it) is fetched ahead
  // in idle time once the choices can offer a form to fill in, and at the
  // tap at the latest. "failed": it didn't come (weak signal); the list says
  // so, and the next press tries again.
  const [fillCode, setFillCode] = useState<"no" | "ready" | "failed">("no");
  const canFill = !!pkg && pkg.send.open && (!needCode || gate === "open") && pkg.pages.some((p) => p.kind === "form");
  useEffect(() => { if (canFill) warm("fill-screen", () => import("@/components/projects/packages/FillAndSign")); }, [canFill]);
  const fillItem = step.at === "fill" ? step.itemId ?? null : null;
  useEffect(() => {
    if (!fillItem || fillCode !== "no") return;
    let alive = true;
    import("@/components/projects/packages/FillAndSign").then(() => { if (alive) setFillCode("ready"); }, () => { if (alive) setFillCode("failed"); });
    return () => { alive = false; };
  }, [fillItem, fillCode]);
  const draftKey = (itemId: string) => `${pkg?.key ?? ""}\u0000${itemId}`;
  const draftOf = (itemId: string): FillDraft | null => (pkg ? drafts[draftKey(itemId)] ?? onPhone[pkg.key]?.[itemId] ?? null : null);
  const setDraft = (itemId: string, d: FillDraft | null) => {
    if (!pkg) return;
    const k = draftKey(itemId);
    setDrafts((o) => { const n = { ...o }; if (d) n[k] = d; else delete n[k]; return n; });
    // Sent or started over: the copy read when the page opened goes too, or it would come back.
    if (!d) {
      const key = pkg.key;
      setOnPhone((o) => {
        if (!o[key]?.[itemId]) return o;
        const mine = { ...o[key] };
        delete mine[itemId];
        return { ...o, [key]: mine };
      });
    }
    keepDraft(pkg.key, itemId, d);
  };
  // The form as the office left it (what they filled in is on it), and its
  // boxes. The crew code goes as a header.
  const fillBlank = (itemId: string): Promise<Blank> => {
    if (!pkg) return Promise.reject(new Error("This package isn't open here any more."));
    const k = draftKey(itemId);
    const kept = fillBlanks.current.get(k);
    if (kept) return kept;
    const getting = fetchBlank(pkg.key, itemId);
    fillBlanks.current.set(k, getting);
    // A failed fetch isn't kept: Try again fetches it again.
    getting.catch(() => { if (fillBlanks.current.get(k) === getting) fillBlanks.current.delete(k); });
    return getting;
  };
  const fetchBlank = async (pkgKey: string, itemId: string): Promise<Blank> => {
    let res: Response;
    try {
      res = await fetch(`/api/package-returns/blank?${q}&key=${encodeURIComponent(pkgKey)}&item=${encodeURIComponent(itemId)}&fill=1`, { cache: "no-store", headers: needCode ? { "x-crew-code": who.crew.trim() } : undefined });
    } catch { throw new Error("The form couldn't be fetched: no connection. Check the signal and try again."); }
    const b = (await res.json().catch(() => null)) as { pdf?: string; fields?: FormBox[]; name?: string; error?: string } | null;
    if (!res.ok || !b?.pdf) {
      if (!b?.error) console.warn("package-returns/blank answered", res.status);
      const why = b?.error ?? notThrough(res.status, "The form couldn't be fetched.");
      if (/crew code/i.test(why)) { if (res.status === 403) dropCrew(); setGate("ask"); setGateErr({ field: "crew", text: why }); }
      throw new Error(why);
    }
    const bin = atob(b.pdf);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n);
    const fields = (Array.isArray(b.fields) ? b.fields : []).filter((f) => f && typeof f.name === "string" && ok(f.page) && ok(f.x) && ok(f.y) && ok(f.w) && ok(f.h));
    return { pdf: bytes, fields, name: b.name };
  };
  // A form opened to fill in: its blank is asked for now, beside the fill
  // screen's code (two waits side by side, not one after the other).
  const openFill = (itemId: string) => {
    setMsg(null);
    if (fillCode === "failed") setFillCode("no");
    void fillBlank(itemId).catch(() => undefined);
    setStep({ at: "fill", itemId });
  };

  // ── Sending: each file its own send, with how far it's got ──
  // `stay`: one of several dropped on a computer. It doesn't say Sent by
  // itself (the rest are still going): the tray says it once, for all of them.
  const sendFiles = async (target: Target, files: File[], title?: string, opts: { stay?: boolean } = {}): Promise<boolean> => {
    if (!pkg || !files.length) return false;
    if (!ready) { setEditWho(true); setMsg({ tone: "err", text: needCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return false; }
    if (target.kind === "add" && !(title ?? "").trim()) { setMsg({ tone: "err", text: "Say what it is (pick a name or type one), then send." }); return false; }
    setBusy(true); setMsg(null);
    // What goes in each send: a file on its own, or the photos of one Add
    // joined into one PDF (made when its turn comes).
    let sends: File[][] = files.map((f) => [f]);
    let done = 0;
    try {
      if (target.kind === "add" && files.filter(isPhoto).length > 1) sends = await planSends(files).catch(() => sends);
      for (let i = 0; i < sends.length; i += 1) {
        setProgress({ n: i + 1, of: sends.length, f: 0, saving: false });
        let file = sends[i][0];
        if (sends[i].length > 1) {
          const pdf = await joinedPdf(sends[i]).catch(() => null);
          // Couldn't be joined (a photo it can't read, or too big as one): each goes on its own, as before.
          if (pdf) file = pdf;
          else { sends.splice(i, 1, ...sends[i].map((f) => [f])); file = sends[i][0]; }
        }
        const form = new FormData();
        if (code) form.set("c", code); else form.set("t", token ?? "");
        form.set("key", pkg.key);
        form.set("itemId", target.itemId);
        if (target.kind === "add") form.set("title", sends.length > 1 ? `${(title ?? "").trim()} (${i + 1} of ${sends.length})` : (title ?? "").trim());
        form.set("name", who.name.trim());
        form.set("company", who.company.trim());
        if (needCode) form.set("crew", who.crew.trim());
        form.set("website", trap);
        // The same id on the quiet retry and on "send it again": the server keeps the scan once.
        form.set("sendId", sendIdOf(file, `${pkg.key}|${target.itemId}`));
        form.set("file", file);
        const r = await postWithProgress("/api/package-returns/upload", form, (f) => setProgress({ n: i + 1, of: sends.length, f, saving: f >= 0.999 }));
        if (!r.ok || !r.body?.ok) {
          if (typeof r.body?.error !== "string") console.warn("package-returns/upload answered", r.status);
          const why = typeof r.body?.error === "string" ? r.body.error : notThrough(r.status, "It didn't go through.");
          if (/crew code/i.test(why)) { if (r.status === 403) dropCrew(); setGate("ask"); setGateErr({ field: "crew", text: why }); }
          throw new Error(why);
        }
        done += 1;
      }
      const words = asWords(target, pageOf(target));
      const t = clock();
      const what = target.kind === "add" ? `${(title ?? "").trim()}${files.length > 1 ? ` (${files.length} files)` : ""}` : target.title;
      setSentHere((s) => [...s, { title: what, time: t }]);
      // A form sent: what was typed on it here is done with.
      if (target.kind !== "add") setDraft(target.itemId, null);
      if (opts.stay) return true;
      setStep({ at: "sent", items: [{ title: what, what: target.kind === "add" ? "New document for the package" : `${cap(words.what)}, ${words.place}` }], time: t, again: target.kind === "add" ? "add" : "replace" });
      setAddName("");
      void refresh();
      return true;
    } catch (e) {
      // The app's own sentence as written; a raw network or database message is put in plain words.
      const t = sayError(e, "It didn't go through.");
      setMsg({ tone: "err", text: done ? `${sends.slice(0, done).flat().length} of ${files.length} went. ${t} The rest are kept here: send again.` : /wait|too many|too big|over 25 MB|paused|locked|closed|replaced|filed|opens once|crew code|isn't in the package|turned off|most it can/i.test(t) ? t : `${t} It's kept here: send it again.` });
      if (done) {
        // What went is out of the list; what's left is kept to send again.
        setStep((s) => (s.at === "check" ? { ...s, files: sends.slice(done).flat() } : s));
        void refresh();
      }
      return false;
    } finally { setBusy(false); setProgress(null); }
  };

  // Files filled in on a computer, dropped together: each sorted to its form.
  const holdSorted = async (files: File[]) => {
    if (!pkg) return;
    setMsg(null);
    const forms = pkg.forms.map((f) => ({ id: f.id, title: f.title }));
    const other = new Set<string>();
    // The sorting code comes with the first drop. On weak signal it may not
    // come: that is said, and no file is listed as "no code found" by mistake.
    setSorting("Reading the files");
    const sorter = await import("@/lib/returnSort").catch(() => null);
    if (!sorter) { setSorting(null); setMsg({ tone: "err", text: "Could not read the files just now. Check the signal and drop them again." }); return; }
    for (const [i, file] of files.entries()) {
      setSorting(files.length > 1 ? `Reading ${file.name} (${i + 1} of ${files.length})` : `Reading ${file.name}`);
      const out = await sorter.sortFile(file, pkg.key, forms).catch(() => [{ file, formId: null, how: "No form code found" }]);
      for (const x of out) if ("otherKey" in x && x.otherKey) other.add(x.otherKey);
      setTray((t) => [...t, ...out.map((x) => {
        const f = x.formId ? pkg.forms.find((y) => y.id === x.formId) : null;
        return { id: uid(), target: f ? ({ itemId: f.id, title: f.title, kind: "form" } as Target) : null, file: x.file, how: x.how };
      })]);
    }
    setSorting(null);
    if (other.size) setMsg({ tone: "err", text: `Some of it is for another package (WO ${[...other].join(", ")}). Send that from its own package, or take it out below.` });
  };
  const unsorted = tray.filter((x) => !x.target).length;
  const sendTray = async () => {
    if (unsorted) {
      setMsg({ tone: "err", text: `Say which form ${unsorted === 1 ? "the file" : `the ${unsorted} files`} marked in red above ${unsorted === 1 ? "is" : "are"}, or take ${unsorted === 1 ? "it" : "them"} out.` });
      // The first one still to sort comes into view with its box ready (it may have scrolled off the top).
      const first = document.querySelector<HTMLSelectElement>('select[aria-invalid="true"][aria-label^="Which form"]');
      first?.scrollIntoView({ block: "center", behavior: "smooth" });
      first?.focus({ preventScroll: true });
      return;
    }
    if (!ready) { setEditWho(true); setMsg({ tone: "err", text: needCode ? "Put your name, company and the crew code first." : "Put your name and company first." }); return; }
    // Each file is its own send, and Sent is said once, when every one has
    // gone. One that fails stops it there: what went leaves the list, the
    // rest stay with the reason in view, to send again.
    const went: Array<{ title: string; what: string }> = [];
    const all = tray.length;
    let failed = false;
    for (const x of tray) {
      if (!x.target) break;
      const ok = await sendFiles(x.target, [x.file], x.target.kind === "add" ? x.target.title : undefined, { stay: true });
      if (!ok) { failed = true; break; }
      went.push({ title: x.target.title, what: x.target.kind === "add" ? "New document" : `The signed ${x.target.title}` });
      setTray((t) => t.filter((y) => y.id !== x.id));
    }
    if (went.length) void refresh();
    if (failed) { if (went.length) setMsg((m) => (m ? { ...m, text: `${went.length} of ${all} sent. ${m.text}` } : m)); return; }
    if (went.length) setStep({ at: "sent", items: went, time: clock(), again: "computer" });
  };

  // A scan is back. For a page picked first: check it. Scanned first: its
  // code says which form it is; else pick the page.
  const scanned = (out: { pdf: Uint8Array; pages: number; qr: string | null; pictures?: string[] }) => {
    const s = scanning;
    setScanning(null);
    if (!pkg || !s) return;
    const m = out.qr ? /^pkgform:(.+):(it_[a-z0-9]+)$/.exec(out.qr) : null;
    if (m && m[1] !== pkg.key) { setMsg({ tone: "err", text: `That page's code is for another package (WO ${m[1]}). Open that package's QR and send it there.` }); return; }
    const coded = m ? pkg.pages.find((p) => p.id === m[2]) : undefined;
    if (s.for === "target") {
      const t = s.target;
      // The page its code names, when that isn't the one picked: carried by its id, so the check step never has to read it back out of the sentence.
      const named = coded && t.kind !== "add" && coded.id !== t.itemId ? coded : null;
      const said = named ? `Its code says this is the ${named.title}, not the ${t.title}.` : null;
      setStep({ at: "check", target: t, files: [pdfFile(out.pdf, t.title || "pages")], pages: out.pages, pictures: out.pictures, said, codedId: named?.id ?? null });
      return;
    }
    if (coded) { setStep({ at: "check", target: targetOf(coded), files: [pdfFile(out.pdf, coded.title)], pages: out.pages, pictures: out.pictures, said: `Its code says it's the ${coded.title}.` }); return; }
    setStep({ at: "pick", held: { file: pdfFile(out.pdf, "scan"), pages: out.pages, pictures: out.pictures }, said: "Its code couldn't be read. Which document does it replace?" });
  };

  // Each form's blank as a PDF, to fill in on a computer (the crew code goes as a header).
  const getBlank = async (itemId: string, title: string) => {
    if (fetching || !pkg) return;
    setFetching(itemId); setMsg(null);
    try {
      const res = await fetch(`/api/package-returns/blank?${q}&key=${encodeURIComponent(pkg.key)}&item=${encodeURIComponent(itemId)}`, { cache: "no-store", headers: needCode ? { "x-crew-code": who.crew.trim() } : undefined });
      if (!res.ok || !/pdf/i.test(res.headers.get("content-type") ?? "")) {
        const b = (await res.json().catch(() => null)) as { error?: string } | null;
        setMsg({ tone: "err", text: b?.error ?? `The blank ${title} couldn't be made just now. Try again.` });
        return;
      }
      const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get("content-disposition") ?? "");
      const name = named ? decodeURIComponent(named[1]) : `${title}.pdf`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setMsg({ tone: "err", text: "The blank couldn't be fetched. Check the connection and try again." });
    } finally { setFetching(null); }
  };

  // The latest package, put together on the server for this phone (crew
  // code needed): a link to it comes back, then the file itself.
  const seeLatest = async () => {
    if (!pkg || building) return;
    setBuilding(true); setMsg(null);
    // The viewer's code comes while the package is being built, not after it.
    void import("@/components/viewers/SharedPdfViewer").catch(() => undefined);
    try {
      const res = await fetch("/api/package-returns/view", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...(code ? { c: code } : { t: token }), key: pkg.key, name: who.name.trim(), company: who.company.trim(), crew: who.crew.trim() }),
      });
      const b = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; name?: string; pages?: number; problems?: string[]; error?: string; field?: string } | null;
      if (!res.ok || !b?.ok || !b.url) {
        if (!b?.error) console.warn("package-returns/view answered", res.status);
        const why = b?.error ?? notThrough(res.status, "The package couldn't be put together just now.");
        if (b?.field === "crew") { if (res.status === 403) dropCrew(); setGate("ask"); setGateErr({ field: "crew", text: why }); }
        setMsg({ tone: "err", text: why });
        return;
      }
      const file = await fetch(b.url, { cache: "no-store" });
      if (!file.ok) { console.warn("the built package's file answered", file.status); setMsg({ tone: "err", text: notThrough(file.status, "The package couldn't be fetched.") }); return; }
      // The file as it came (no second copy made in memory), named a PDF whatever the storage called it.
      const got = await file.blob();
      const blob = got.type === "application/pdf" ? got : got.slice(0, got.size, "application/pdf");
      if (latestPdf) URL.revokeObjectURL(latestPdf.url);
      setLatestPdf({ url: URL.createObjectURL(blob), name: b.name ?? `${pkg.wos[0] ?? pkg.key} package.pdf`, at: clock(), pages: b.pages, left: (b.problems ?? []).slice(0, 6) });
    } catch {
      setMsg({ tone: "err", text: "The package couldn't be fetched: no connection. Check the signal and try again." });
    } finally { setBuilding(false); }
  };
  const saveLatest = () => {
    if (!latestPdf) return;
    const a = document.createElement("a");
    a.href = latestPdf.url; a.download = latestPdf.name;
    document.body.appendChild(a); a.click(); a.remove();
  };

  // A phone hands this page to a computer: the share sheet, or the link copied.
  const toComputer = async () => {
    const url = window.location.href;
    const job = pkg ? (pkg.wos.length ? wosWords(pkg.wos) : pkg.equipment) : "Work package";
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (typeof nav.share === "function") {
      try { await nav.share({ title: `${job} work package`, text: `${job}: fill in the forms on a computer and send them back here.`, url }); setShared(null); return; }
      catch (e) { if ((e as { name?: string })?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); setShared("Link copied. Paste it in an email or a chat to yourself, then open it on the computer."); }
    catch { setShared(`Open this on the computer: ${url}`); }
  };

  // ── Signed in and on the project: the latest of everything is in the app ──
  const latestInApp = (key?: string) => view?.inApp ? (
    <a href={`${view.inApp}${key ? `&package=${encodeURIComponent(key)}` : ""}`}
      className="mb-6 inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-lg bg-[var(--color-surface)] text-[var(--color-text)] text-reading font-semibold ui-float hover:bg-[var(--color-surface-2)]">
      <ExternalLink aria-hidden className="w-4 h-4" /> {key ? "Open the latest in the app" : "Open the project in the app"}
    </a>
  ) : !signedIn ? (
    <p className="-mt-2 mb-6 text-body text-[var(--color-ink-fg)]/90">
      Have an account?{" "}
      <Link href="/" onClick={() => returnAfterSignin(window.location.pathname + window.location.search)}
        className="inline-flex items-center gap-1 min-h-11 font-semibold text-[var(--color-ink-fg)] underline underline-offset-2">
        <LogIn aria-hidden className="w-4 h-4" />Sign in to open the latest
      </Link>
    </p>
  ) : null;

  const message = msg && (msg.tone === "ok"
    ? <p role="status" className="flex items-start gap-1.5 text-body text-[var(--color-text)]"><CheckCircle2 aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-[var(--state-released)]" />{msg.text}</p>
    : <p role="alert" className="flex items-start gap-1.5 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />{msg.text}</p>);

  // The hidden field, in every form that sends.
  const honeypot = (
    <div aria-hidden className="absolute -left-[9999px] w-px h-px overflow-hidden">
      <label htmlFor="pr-web">Website</label>
      <input id="pr-web" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
    </div>
  );
  // `onCode`: all six digits of the crew code are in (the first step checks them there and then).
  const whoFields = (errField?: string, onCode?: (v: { name: string; company: string; crew: string }) => void) => (
    <div className="grid gap-3">
      <div>
        <label htmlFor="pr-name" className={kitLabel}>Your name</label>
        <input id="pr-name" value={who.name} onChange={(e) => saveWho({ ...who, name: e.target.value.slice(0, 60) })} autoComplete="name" className={kitField} aria-invalid={errField === "name" || undefined} />
      </div>
      <div>
        <label htmlFor="pr-co" className={kitLabel}>Company</label>
        <input id="pr-co" value={who.company} onChange={(e) => saveWho({ ...who, company: e.target.value.slice(0, 80) })} autoComplete="organization" className={kitField} aria-invalid={errField === "company" || undefined} />
      </div>
      {needCode && (
        <div>
          <div className={kitLabel}>Crew code</div>
          <CodeBoxes key={codeTry} fit autoFocus={codeBack && !!onCode} defaultValue={who.crew} disabled={gate === "checking"} invalid={errField === "crew"} label="Crew code, 6 digits" describedBy="pr-crew-hint"
            onChange={(crew) => saveWho({ ...who, crew })}
            onDone={(crew) => onCode?.({ ...who, crew })} />
          <p id="pr-crew-hint" className="mt-1 text-caption text-[var(--color-text-muted)]">No code? Ask your project contact. It&apos;s the same for every package on this project.</p>
        </div>
      )}
      {honeypot}
    </div>
  );

  if (state === "loading") return <VerdictPage tone="neutral"><VerdictLoading words="Checking the package…" tall /></VerdictPage>;
  if (state === "error" || !view) {
    return (
      <VerdictPage tone="neutral">
        <VerdictError title="Can't open this package" error={problem}
          hint="If this QR came from a printed work package, ask your project contact before working from it."
          onRetry={() => { setState("loading"); void refresh(); }} />
      </VerdictPage>
    );
  }

  // ── Step one on a project with a crew code: who's there, and the code ──
  const gateCard = needCode && gate !== "open" && storedCheck ? (
    // The code kept on this phone is being checked: no form to start typing in.
    <Card>
      <p role="status" className="flex items-center gap-2 text-reading text-[var(--color-text)]"><Spinner size="sm" className="shrink-0" />Checking your crew code</p>
    </Card>
  ) : needCode && gate !== "open" ? (
    <Card>
      <div className="flex items-start gap-2.5">
        <ShieldCheck aria-hidden className="w-6 h-6 mt-0.5 shrink-0 text-[var(--color-accent-text)]" />
        <div className="min-w-0">
          <h2 className="text-section font-semibold text-[var(--color-text)]">Start here: the crew code</h2>
          <p className="text-body text-[var(--color-text-muted)]">This project keeps its packages to the crew working them. Put in your name and the 6-digit crew code once; then you can see the latest package, send back forms, or fill them in here.</p>
        </div>
      </div>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) void unlock(who); else setGateErr({ text: who.name.trim().length < 2 ? "Put your name." : who.company.trim().length < 2 ? "Put your company." : "The crew code is 6 digits." , field: who.name.trim().length < 2 ? "name" : who.company.trim().length < 2 ? "company" : "crew" }); }}>
        {/* The code is checked on its sixth digit only when the name and company are in; else Continue does it. Every wrong check counts toward the lock, so it is never checked half ready. */}
        {whoFields(gateErr?.field, (v) => { if (gate !== "checking" && v.name.trim().length >= 2 && v.company.trim().length >= 2) void unlock(v); })}
        {gateErr && <p ref={gateErrEl} role="alert" className="scroll-mb-4 flex items-start gap-1.5 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />{gateErr.text}</p>}
        <Button type="submit" className="w-full" loading={gate === "checking"}>{gate === "checking" ? "Checking the code" : "Continue"}</Button>
        <p className="text-caption text-[var(--color-text-muted)]">Kept on this phone. The project team sees your name and company on everything you send.</p>
      </form>
    </Card>
  ) : null;

  // ── The project's packages: pick one ──
  if (!pkg) {
    return (
      <VerdictPage tone="neutral">
        <VerdictHead title="Work packages">{`${view.projectName}. For ${view.company}.`}</VerdictHead>
        {latestInApp()}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {gateCard ?? (
            <Card>
              {/* The search shows once there is something to find (rule L5): an empty list has only its one line. */}
              {view.packages.length > 0 && (
                <>
                  <label htmlFor="pr-find" className={kitLabel}>Find your work order</label>
                  <div className="relative">
                    <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)]" />
                    <input id="pr-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="WO number or equipment, e.g. E-101" className={`${kitField} pl-9`} inputMode="search" autoComplete="off" />
                  </div>
                </>
              )}
              <ul className="grid gap-1.5">
                {shown.map((p) => {
                  const done = p.forms.filter((f) => f.signed).length;
                  return (
                    <li key={p.key}>
                      <button type="button" onClick={() => { setOpen(p.key); setMsg(null); }} className="w-full text-left flex items-center gap-3 min-h-14 px-3 py-2 rounded-lg border border-[var(--color-border)] hover:bg-[var(--color-surface-2)]">
                        <span className="min-w-0 flex-1">
                          <span className="block text-reading font-semibold text-[var(--color-text)] truncate">{p.wos.length ? `WO ${p.wos.join(", ")}` : p.equipment}</span>
                          <span className="block text-body text-[var(--color-text-muted)] truncate">{p.equipment}{!p.changed && p.status !== "issued" ? " · Not printed yet" : ""}</span>
                          {/* On a line of its own, never cut off: the one warning that says the paper in hand is out of date. */}
                          {p.changed && <span className="mt-0.5 flex items-start gap-1 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />Changed since printed</span>}
                        </span>
                        <span className="shrink-0 text-body tabular-nums text-[var(--color-text-muted)]">{done} of {p.forms.length} back</span>
                        <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
                      </button>
                    </li>
                  );
                })}
                {!shown.length && <li className="text-body text-[var(--color-text-muted)]">{view.packages.length ? "No package matches that." : "No packages are out for returns yet."}</li>}
              </ul>
            </Card>
          )}
        </div>
      </VerdictPage>
    );
  }

  // ── One package ──
  const stale = pkg.drawings.filter((d) => !d.current);
  const sendOpen = pkg.send.open;
  const job = pkg.wos.length ? wosWords(pkg.wos) : pkg.equipment;
  // The verdict on this copy: printed and unchanged, with every drawing
  // current, is the only "work from it".
  const outOfDate = pkg.status !== "issued" && !!pkg.issuedAt;
  const notYet = pkg.status !== "issued" && !pkg.issuedAt;
  const ch = pkg.changed;
  const tone: VerdictTone = pkg.replaced || outOfDate || ch || stale.length ? "stop" : notYet ? "held" : "current";
  const verdict = pkg.replaced
    ? { mark: "x" as const, title: "Copy replaced", line: "This printed copy was replaced. Use the newest print of this package." }
    : outOfDate ? { mark: "x" as const, title: "Out of date", line: `The package was changed after this copy was printed${pkg.issuedAt ? ` on ${day(pkg.issuedAt)}` : ""}. Get the new print before working from it.` }
    : ch ? { mark: "x" as const, title: ch.gone ? "Taken off the list" : "Work orders changed", line: ch.gone ? "This work was taken off the work order list after this copy was printed. Ask your project contact before working from it." : `${[ch.added.length ? `${wosWords(ch.added)} added` : "", ch.dropped.length ? `${wosWords(ch.dropped)} dropped` : ""].filter(Boolean).join(", ")} since this copy was printed. Get the new print before working from it.` }
    : notYet ? { mark: "question" as const, title: "Not printed yet", line: `This package isn't out for the field yet${pkg.status === "approved" ? " (approved, waiting to print)" : ""}. Ask your project contact before working from this copy.` }
    : stale.length ? { mark: "x" as const, title: "Drawings changed", line: `${stale.length} of ${pkg.drawings.length} drawing${pkg.drawings.length === 1 ? " has" : "s have"} a newer revision. Get the new print before working from ${stale.length === 1 ? "it" : "them"}.` }
    : { mark: "check" as const, title: "Current", line: `Printed for the field${pkg.issuedAt ? ` ${day(pkg.issuedAt)}` : ""}${!pkg.drawings.length ? ". It has no drawings to check." : pkg.drawings.length === 1 ? ", and the drawing in it is the current revision." : `, and all ${pkg.drawings.length} drawings in it are the current revision.`}` };
  const status = statusFact(pkg);
  const forms = pkg.pages.filter((p) => p.kind === "form");
  const drawings = pkg.pages.filter((p) => p.kind === "drawing");
  const others = pkg.pages.filter((p) => p.kind === "file" || p.kind === "photo");
  const blanks = forms.filter((f) => !f.back && !f.waiting).length;
  const inFlow = step.at !== "home";
  const host = typeof window !== "undefined" ? window.location.host : "";
  const fillable = sendOpen && forms.length > 0;
  const recommend: "view" | "send" = tone === "stop" && canView ? "view" : "send";
  // Everything you can do with this copy. The likely one is the big button;
  // the others go in one "Other ways" menu.
  type Way = { key: string; icon: React.ElementType; title: string; sub: string; brief?: string; menu: string; short: string; go: () => void; disabled?: boolean };
  const ways: Way[] = [];
  if (canView) ways.push({ key: "view", icon: BookOpen, title: building ? "Putting the package together…" : "See the latest package", disabled: building,
    sub: building ? "A few seconds: it's built fresh, as it stands now." : tone === "stop" ? "Your copy is out of date. This is the package as it stands now." : "The package as it stands now, on this phone.",
    brief: building ? "A few seconds." : "As it stands now.", menu: "See the latest package", short: "see the latest", go: () => void seeLatest() });
  // The two things people come to do, in their words (Dec 11: "which button
  // would you click to replace a document, which to add a new document?"):
  // replace one that's in the package, or add a new one. Both in sight.
  if (sendOpen) ways.push({ key: "send", icon: Replace, title: "Replace a document",
    sub: `A signed form, a marked-up drawing or a newer copy. Pick which one it replaces, then scan it.${blanks ? ` ${blanks} form${blanks === 1 ? " is" : "s are"} still blank.` : ""}`,
    brief: "Pick which one, then scan it.", menu: "Replace a document", short: "replace", go: () => { setMsg(null); setStep({ at: "pick" }); } });
  if (fillable) ways.push({ key: "fill", icon: PenLine, title: "Fill in and sign here",
    sub: forms.length === 1 ? `Type into the ${forms[0].title} on this phone and sign with your finger. No paper.` : "Type into a form on this phone and sign with your finger. No paper.",
    menu: "Fill in and sign on this device", short: "fill in here", go: () => { if (forms.length === 1) openFill(forms[0].id); else { setMsg(null); setStep({ at: "fill" }); } } });
  if (sendOpen) ways.push({ key: "add", icon: FilePlus2, title: "Add a new document", sub: "Photos, a test chart, anything not in the package. Nothing is replaced.",
    brief: "Nothing is replaced.", menu: "Add a new document", short: "add", go: () => { setMsg(null); setAddName(""); setStep({ at: "capture", target: { itemId: "add", title: "", kind: "add" } }); } });
  if (sendOpen && forms.length > 0) ways.push({ key: "computer", icon: Monitor, title: "Fill the forms in on a computer", sub: "Get the blanks there and drop them back.",
    menu: "Fill the forms in on a computer", short: "use a computer",
    // On a phone it sends the link to the computer; on a computer it's the drop-all step.
    go: () => { setMsg(null); if (window.matchMedia("(pointer: coarse)").matches) void toComputer(); else setStep({ at: "computer" }); } });
  const main = ways.find((w) => w.key === recommend) ?? ways[0];
  // In sight under the main one: Replace (when the main one is the latest
  // package) and Add. The rest wait in one menu.
  const inSight = ways.filter((w) => w !== main && (w.key === "add" || (w.key === "send" && main?.key === "view")));
  const rest = ways.filter((w) => w !== main && !inSight.includes(w));

  // No crew code on this project: say what that means, to the team and to the field.
  const crewNote = needCode ? null : view.inApp
    ? "Only your team sees this: this project has no crew code. Anyone holding a printed copy can send scans (you check each one before it goes in), and nobody can open the package from this QR. To change that, turn on a crew code in the app: the Plan tab, Packages, then ⋯ and QR security."
    : "To see the latest package here, ask your project contact to set a crew code.";
  const drawingList = (list: typeof pkg.drawings) => (
    <ul className="mt-1 grid gap-1.5">
      {list.map((d, i) => (
        <li key={i} className="flex items-start gap-2">
          <span aria-hidden className={`mt-2 w-2 h-2 rounded-full shrink-0 ${d.current ? "bg-[var(--state-released)]" : "bg-[var(--state-overdue)]"}`} />
          <span className="min-w-0">
            <span className="block text-reading text-[var(--color-text)] break-words">{d.title}</span>
            <span className={`block text-body ${d.current ? "text-[var(--color-text-muted)]" : "font-medium text-[var(--state-overdue-text)]"}`}>{d.current ? `Rev ${d.rev ?? "?"} · current` : `Printed rev ${d.rev ?? "?"} · now rev ${d.currentRev ?? "?"}`}</span>
          </span>
        </li>
      ))}
    </ul>
  );
  // The facts card: what was scanned (the package, the project), any drawing
  // that changed, and the rest (status, every drawing) one tap away.
  const facts = (
    <Card>
      <VerdictFact label="Work package" sub={pkg.wos.length ? [pkg.equipment, pkg.description].filter(Boolean).join(" · ") : pkg.description}>{job}</VerdictFact>
      <div className="pt-2 border-t border-[var(--color-border)]"><VerdictFact label="Project">{view.projectName}</VerdictFact></div>
      {stale.length > 0 && (
        <div className="pt-2 border-t border-[var(--color-border)]">
          <div className="text-body font-medium text-[var(--color-text-muted)]">Changed since this copy</div>
          {drawingList(stale)}
        </div>
      )}
      <button type="button" onClick={() => setDetails(true)}
        className="-mb-1 inline-flex items-center gap-1.5 justify-self-start min-h-11 text-body font-semibold text-[var(--color-accent-text)] hover:underline">
        <Info aria-hidden className="w-4 h-4" />Status{pkg.drawings.length ? `, ${pkg.drawings.length} drawing${pkg.drawings.length === 1 ? "" : "s"}` : ""}{crewNote ? ", crew code" : ""}
      </button>
    </Card>
  );
  const detailsSheet = details && (
    <Modal onClose={() => setDetails(false)} size="sm" labelledBy="copy-details">
      <ModalHeader title={<span id="copy-details">This copy</span>} subtitle={job} onClose={() => setDetails(false)} />
      <ModalBody className="grid gap-3">
        <VerdictFact label="Status" sub={status.sub}>{status.word}</VerdictFact>
        {pkg.drawings.length > 0 && (
          <div className="pt-2 border-t border-[var(--color-border)]">
            <div className="text-body font-medium text-[var(--color-text-muted)]">Drawings</div>
            {drawingList(pkg.drawings)}
          </div>
        )}
        {crewNote && <p className="pt-2 border-t border-[var(--color-border)] text-body text-[var(--color-text-muted)]">{crewNote}</p>}
      </ModalBody>
    </Modal>
  );

  // A page in the pick list: tap to send a copy for it.
  const pageRow = (p: ReturnsPage) => (
    <li key={p.id}>
      <button type="button" disabled={busy}
        onClick={() => {
          setMsg(null);
          const t = targetOf(p);
          if (step.at === "pick" && step.held) { setStep({ at: "check", target: t, files: [step.held.file], pages: step.held.pages, pictures: step.held.pictures }); return; }
          setStep({ at: "capture", target: t });
        }}
        className="w-full text-left flex items-center gap-3 min-h-14 px-3 py-2 rounded-lg border border-[var(--color-border)] hover:bg-[var(--color-surface-2)] disabled:opacity-60">
        <span aria-hidden className={`w-2.5 h-2.5 rounded-full shrink-0 ${p.waiting ? "bg-[var(--state-held)]" : p.back ? "bg-[var(--state-released)]" : "bg-[var(--color-text-faint)]"}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-reading font-medium text-[var(--color-text)] break-words">{p.title}</span>
          <span className="block text-body text-[var(--color-text-muted)]">{pageState(p)}</span>
        </span>
        <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
      </button>
    </li>
  );

  // ── The step in front of them ──
  let work: React.ReactNode = null;
  // The fill-in screen, over the page while a form is open in it.
  let fillLayer: React.ReactNode = null;
  if (needCode && gate !== "open") {
    work = gateCard;
  } else if (step.at === "home") {
    work = (
      <div ref={choicesTop} className="grid grid-cols-[minmax(0,1fr)] gap-3 scroll-mt-4">
        {needCode || (who.name && who.company) ? (
          <p className="flex flex-wrap items-center gap-x-2 text-body text-[var(--color-ink-fg)]/90 text-left">
            <span>{who.name && who.company ? `You're ${who.name}, ${who.company}.` : ""}</span>
            <button type="button" onClick={() => { if (needCode) { setEditWho(true); setStep({ at: "home" }); setGate("ask"); } else setWhoSheet(true); }} className="min-h-11 font-semibold underline underline-offset-2">Not you?</button>
          </p>
        ) : null}
        {sentHere.length > 0 && (
          <p role="status" className="flex items-start gap-2 rounded-xl bg-[var(--color-surface)] px-4 py-3 text-left text-body text-[var(--color-text)] ui-float">
            <CheckCircle2 aria-hidden className="w-5 h-5 shrink-0 text-[var(--state-released)]" />
            <span>You sent {sentHere.length === 1 ? `${sentHere[0].title} at ${sentHere[0].time}` : `${sentHere.length} things this visit, the last at ${sentHere[sentHere.length - 1].time}`}. The project team has {sentHere.length === 1 ? "it" : "them"}.</span>
          </p>
        )}
        {!sendOpen && (
          <Card>
            <p role="status" className="flex items-start gap-2 text-reading text-[var(--color-text)]"><CircleAlert aria-hidden className="w-5 h-5 mt-0.5 shrink-0 text-[var(--state-held-text)]" />{pkg.send.why}</p>
          </Card>
        )}
        {building && main?.key !== "view" && (
          // Asked for from the menu, which has closed: the wait is said here, in view (the big button says it itself when it is the one pressed).
          <p role="status" aria-busy="true" className="flex items-center gap-2 rounded-xl bg-[var(--color-surface)] px-4 py-3 text-left text-body text-[var(--color-text)] ui-float">
            <Spinner size="sm" className="shrink-0" />
            <span>Putting the package together. A few seconds.</span>
          </p>
        )}
        {main && <Choice icon={main.icon} primary title={main.title} sub={main.sub} brief={main.brief} disabled={main.disabled} onClick={main.go} />}
        {inSight.map((w) => <Choice key={w.key} icon={w.icon} title={w.title} sub={w.sub} brief={w.brief} disabled={w.disabled} onClick={w.go} />)}
        {rest.length > 0 && (
          // The other ways, in one menu (a sheet from the bottom on a phone):
          // one obvious thing to do on the page, the rest a tap away.
          <MoreMenu label="Other ways" boxClass="w-full"
            items={rest.map((w) => ({ icon: <w.icon aria-hidden className="w-5 h-5 shrink-0" />, label: w.menu, onClick: w.go }))}
            triggerClass="ui-press w-full flex items-center gap-3 min-h-12 px-4 rounded-xl border border-[var(--color-ink-fg)]/45 text-left text-reading text-[var(--color-ink-fg)] hover:bg-[var(--color-ink-fg)]/10"
            trigger={<><MoreHorizontal aria-hidden className="w-5 h-5 shrink-0" /><span className="shrink-0 font-semibold">Other ways</span><span className="min-w-0 truncate opacity-90">{rest.map((w) => w.short).join(", ")}</span></>} />
        )}
        {message && <Card>{message}</Card>}
        {shared && <p role="status" className="text-body text-left text-[var(--color-ink-fg)] break-words">{shared}{view.deskCode ? <> On the computer you can also go to <b className="font-semibold">{host}/r</b> and type <b className="font-semibold whitespace-nowrap">{view.deskCode}</b>.</> : null}</p>}
      </div>
    );
  } else if (step.at === "pick") {
    work = (
      <StepCard n={1} of={3} title="Which document does it replace?" onBack={() => { setMsg(null); setStep({ at: "home" }); }}>
        {step.said && <p role="status" className="text-body font-medium text-[var(--state-held-text)]">{step.said}</p>}
        <p className="text-body text-[var(--color-text-muted)]">Tap the one it goes in place of. It replaces it in the package once the project team accepts it; the copy in now is kept.</p>
        {!step.held && forms.length > 0 && (
          // A long label: it wraps (at 320 it ran off both edges).
          <Button variant="secondary" wrap className="w-full text-left" onClick={() => { setMsg(null); camera.start({ for: "auto" }); }}>
            <Camera className="w-4 h-4 shrink-0" /> <span className="min-w-0">Not sure which? Scan it to find out</span>
          </Button>
        )}
        {forms.length > 0 && <div><h3 className="text-body font-semibold text-[var(--color-text-muted)] mb-1.5">Forms</h3><ul className="grid gap-1.5">{forms.map(pageRow)}</ul></div>}
        {drawings.length > 0 && <div><h3 className="text-body font-semibold text-[var(--color-text-muted)] mb-1.5">Drawings <span className="font-normal">(a marked-up copy)</span></h3><ul className="grid gap-1.5">{drawings.map(pageRow)}</ul></div>}
        {others.length > 0 && <div><h3 className="text-body font-semibold text-[var(--color-text-muted)] mb-1.5">Other documents <span className="font-normal">(a newer copy)</span></h3><ul className="grid gap-1.5">{others.map(pageRow)}</ul></div>}
        <button type="button" disabled={busy}
          onClick={() => { setMsg(null); setAddName(""); const t: Target = { itemId: "add", title: "", kind: "add" }; if (step.held) setStep({ at: "check", target: t, files: [step.held.file], pages: step.held.pages, pictures: step.held.pictures }); else setStep({ at: "capture", target: t }); }}
          className="w-full text-left flex items-center gap-3 min-h-14 px-3 py-2 rounded-lg border border-dashed border-[var(--color-border-strong)] hover:bg-[var(--color-surface-2)]">
          <FilePlus2 aria-hidden className="w-5 h-5 shrink-0 text-[var(--color-text-muted)]" />
          <span className="min-w-0 flex-1"><span className="block text-reading font-medium text-[var(--color-text)]">None of these: add it as a new document</span><span className="block text-body text-[var(--color-text-muted)]">Nothing is replaced</span></span>
          <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
        </button>
        {message}
      </StepCard>
    );
  } else if (step.at === "capture") {
    const t = step.target;
    const page = pageOf(t);
    const add = t.kind === "add";
    work = (
      <StepCard n={add ? 1 : 2} of={add ? 2 : 3} title={add ? "Add a new document" : t.kind === "form" ? `The signed ${t.title}` : t.kind === "drawing" ? `A marked-up copy of ${t.title}` : `A newer copy of ${t.title}`}
        onBack={() => { setMsg(null); setStep(add ? { at: "home" } : { at: "pick" }); }} backLabel={add ? "Back" : "Pick another document"}>
        {page?.waiting && <p className="flex items-start gap-1.5 text-body text-[var(--color-text)]"><Clock aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-[var(--state-held-text)]" />One is already waiting for the project team. Send this one only if it&apos;s a better copy: they pick.</p>}
        {page?.back && !page.waiting && <p className="text-body text-[var(--color-text)]">A copy came in {when(page.back.at)}. This one takes its place; that one is kept.</p>}
        <p className="text-body text-[var(--color-text-muted)]">{add ? "Take photos, scan the pages, or pick the files. They're added to the package; nothing is replaced. To scan, lay each page flat on a darker surface with all four corners in the photo." : "Lay it flat on a darker surface in good light, with all four corners in the photo. Or pick the file if you have it."}</p>
        {/* A computer can drop or paste the file here, and a wrong kind is
            refused with the reason. The phone keeps exactly these buttons:
            the zone only shows its edge while a file is dragged. */}
        <DropZone variant="wrap" accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" multiple={add} what={add ? "the files" : `the copy of ${t.title}`}
          inputRef={fileIn} disabled={busy} className="rounded-lg"
          onFiles={(fs) => { if (fs.length) setStep({ at: "check", target: t, files: add ? fs : fs.slice(0, 1) }); }}>
        {add ? (
          <div className="grid gap-2">
            <TakePhotosButton title="Photos for this package" everywhere className={`${takePhotosMain} w-full`}
              doneLabel={(n) => `Use ${n} photo${n === 1 ? "" : "s"}`}
              onFiles={(fs) => { if (fs.length) setStep({ at: "check", target: t, files: fs }); }} />
            <Button variant="secondary" className="w-full" onClick={() => camera.start({ for: "target", target: t })}><FilePlus2 className="w-4 h-4" /> Scan pages</Button>
            <Button variant="secondary" className="w-full" onClick={() => fileIn.current?.click()}><FileUp className="w-4 h-4" /> Choose files</Button>
          </div>
        ) : (
          <div className="grid gap-2">
            <Button className="w-full" onClick={() => camera.start({ for: "target", target: t })}><Camera className="w-4 h-4" /> Scan it with the camera</Button>
            <Button variant="secondary" className="w-full" onClick={() => fileIn.current?.click()}><FileUp className="w-4 h-4" /> Choose a file</Button>
          </div>
        )}
        </DropZone>
        {message}
      </StepCard>
    );
  } else if (step.at === "check") {
    const t = step.target;
    const words = asWords(t, pageOf(t));
    const add = t.kind === "add";
    // The page the scan's own code names, when it isn't the one picked: by its id (set in scanned()).
    const codedId = step.codedId;
    const coded = codedId ? pkg.pages.find((p) => p.id === codedId) : undefined;
    const total = step.files.reduce((a, f) => a + f.size, 0);
    // Send said what was missing: the words stay only while it still is.
    const nameMissing = add && !addName.trim() && msg?.text === NAME_FIRST;
    const settled = (msg?.text === NAME_FIRST && !nameMissing) || (msg?.text === WHICH_FIRST && !coded);
    // A package with one form opens it straight away: filling it in was step 1 of 2, so this is 2 of 2.
    const nSteps = add || (step.from === "fill" && forms.length === 1) ? 2 : 3;
    work = (
      <StepCard n={nSteps} of={nSteps} title="Check it, then send" onBack={() => { setMsg(null); setStep(step.from === "fill" && !add ? { at: "fill", itemId: t.itemId } : { at: "capture", target: t }); }} backLabel={step.from === "fill" ? "Back to the form" : "Scan or pick again"}>
        {step.said && <p role="status" className={`text-body font-medium ${coded ? "text-[var(--state-overdue-text)]" : "text-[var(--color-text)]"}`}>{step.said}</p>}
        {coded && (
          <div id="pr-which" className="grid gap-1.5">
            <Button variant="secondary" wrap className="w-full justify-start text-left" onClick={() => setStep({ ...step, target: targetOf(coded), said: null, codedId: null })}>Send it as the {coded.title}</Button>
            <button type="button" onClick={() => setStep({ ...step, said: null, codedId: null })} className="min-h-11 text-left text-body font-medium text-[var(--color-accent-text)] hover:underline">No, it&apos;s the {t.title}</button>
          </div>
        )}
        {step.pictures && step.pictures.length > 0 ? (
          // Filled in here or scanned: the pages as they will go, to look over before they're sent.
          <figure className="grid gap-1.5">
            <figcaption className="flex flex-wrap items-center justify-between gap-x-3 text-body text-[var(--color-text)]">
              <span>{step.from === "fill" ? "This is the filled-in form that goes. Look it over." : `This is the scan that goes: ${step.pages ?? step.pictures.length} page${(step.pages ?? step.pictures.length) === 1 ? "" : "s"}, ${formatBytes(total)}. Look it over.`}</span>
              <button type="button" onClick={() => setBigPic((b) => !b)} aria-pressed={bigPic}
                className="inline-flex items-center gap-1.5 min-h-11 font-medium text-[var(--color-accent-text)] hover:underline">
                {bigPic ? <ZoomOut aria-hidden className="w-4 h-4" /> : <ZoomIn aria-hidden className="w-4 h-4" />}{bigPic ? "Fit it" : "See it bigger"}
              </button>
            </figcaption>
            <div className="grid gap-2 max-h-[60vh] overflow-auto overscroll-contain rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-2">
              {step.pictures.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- a picture drawn on this phone (a data URL)
                <img key={i} src={src} alt={`${t.title || "Scan"}, page ${i + 1}${step.from === "fill" ? ", filled in" : ""}`} className={`h-auto bg-[#fff] shadow-sm ${bigPic ? "w-[240%] max-w-none" : "w-full"}`} />
              ))}
            </div>
            {(step.pages ?? 0) > step.pictures.length && <p className="text-caption text-[var(--color-text-muted)]">The first {step.pictures.length} of {step.pages} pages are shown; all {step.pages} go.</p>}
          </figure>
        ) : (
        <ul className="grid gap-1.5" aria-label="What you're sending">
          {step.files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-3 min-w-0">
              <FileThumb file={f} size={44} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-[var(--color-text)]">{add ? f.name : t.title}</span>
                <span className="block text-caption text-[var(--color-text-muted)]">{step.pages && step.files.length === 1 ? `${step.pages} page${step.pages === 1 ? "" : "s"} · ` : ""}{formatBytes(f.size)}</span>
              </span>
              {step.files.length > 1 && <button type="button" disabled={busy} onClick={() => setStep({ ...step, files: step.files.filter((_, j) => j !== i) })} aria-label={`Take out ${f.name}`}
                className="shrink-0 w-11 h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"><X aria-hidden className="w-4 h-4" /></button>}
            </li>
          ))}
        </ul>
        )}
        {add ? (
          <div>
            <label htmlFor="pr-add" className={kitLabel}>What are they?</label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {ADD_NAMES.map((n) => <button key={n} type="button" aria-pressed={addName === n} onClick={() => setAddName(n)} className="ui-chip">{n}</button>)}
            </div>
            <input id="pr-add" value={addName} onChange={(e) => setAddName(e.target.value.slice(0, 120))} placeholder="e.g. Pressure test chart" className={kitField} aria-invalid={nameMissing || undefined} />
          </div>
        ) : (
          <p className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-reading text-[var(--color-text)]">It goes in as <b className="font-semibold">{words.what}</b>, {words.place}, once the project team accepts it.</p>
        )}
        {ready && !editWho ? (
          <p className="text-body text-[var(--color-text-muted)]">From {who.name}, {who.company}. <button type="button" onClick={() => setEditWho(true)} className="min-h-11 font-medium text-[var(--color-accent-text)] hover:underline">Change</button></p>
        ) : (
          <div className="rounded-lg border border-[var(--color-border)] p-3 grid gap-2">
            <p className="text-body font-semibold text-[var(--color-text)]">Who&apos;s sending</p>
            {whoFields()}
            <p className="text-caption text-[var(--color-text-muted)]">Kept on this phone. The project team sees it on everything you send.</p>
          </div>
        )}
        {/* The one button that sends: pinned to the foot of the screen while this step is open, so it's never hunted for.
            How far the send is, and why one failed, are pinned with it: on a long step they would sit off the screen. */}
        <div className="sticky bottom-0 z-10 -mx-5 -mb-5 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] rounded-b-xl bg-[var(--color-surface)] border-t border-[var(--color-border)] grid gap-1.5">
          {progress ? (
            <div role="status" aria-live="polite" className="grid gap-1.5">
              <div className="h-2 rounded-full bg-[var(--color-surface-2)] overflow-hidden"><div className="h-full rounded-full bg-[var(--color-main)] transition-[width] duration-300" style={{ width: `${Math.round((progress.saving ? 1 : progress.f) * 100)}%` }} /></div>
              <p className="text-body text-[var(--color-text)]">{progress.saving ? "Sent. Saving it for the project team…" : `Sending${progress.of > 1 ? ` ${progress.n} of ${progress.of}` : ""}… ${Math.round(progress.f * 100)}% of ${formatBytes(total)}`}</p>
            </div>
          ) : null}
          {!settled && message}
          {/* Send stays pressable (rule V2): a press with something missing says what, here at the button, and goes to it. */}
          <Button wrap className="w-full" loading={busy}
            onClick={() => {
              if (!step.files.length) { setMsg({ tone: "err", text: "Nothing is here to send. Scan or pick it again." }); return; }
              if (coded) {
                setMsg({ tone: "err", text: WHICH_FIRST });
                document.querySelector<HTMLElement>("#pr-which button")?.focus({ preventScroll: true });
                document.getElementById("pr-which")?.scrollIntoView({ block: "center" });
                return;
              }
              if (add && !addName.trim()) {
                setMsg({ tone: "err", text: NAME_FIRST });
                const el = document.getElementById("pr-add");
                el?.focus({ preventScroll: true });
                el?.scrollIntoView({ block: "center" });
                return;
              }
              setEditWho(false); void sendFiles(t, step.files, add ? addName : undefined);
            }}>
            <Send className="w-4 h-4" /> {busy ? "Sending" : step.files.length > 1 ? `Send all ${step.files.length} to the project team` : "Send to the project team"}
          </Button>
          {!busy && !progress && (!msg || settled) && <p className="text-caption text-[var(--color-text-muted)]">Nothing has gone yet. It goes when you press Send, and the next screen says Sent.</p>}
        </div>
      </StepCard>
    );
  } else if (step.at === "sent") {
    work = (
      <Card>
        <div className="text-center grid justify-items-center gap-2 py-2">
          <CheckCircle2 aria-hidden className="w-16 h-16 text-[var(--state-released)] animate-in zoom-in duration-300" strokeWidth={2.25} />
          <h2 tabIndex={-1} ref={sentHead} className="text-title font-bold text-[var(--color-text)] outline-none">Sent</h2>
          <p className="text-reading text-[var(--color-text)]">The project team has it. They were told at {step.time}.</p>
          {who.name && who.company && <p className="text-body text-[var(--color-text-muted)]">From {who.name}, {who.company}.</p>}
        </div>
        <ul className="grid gap-1.5">
          {step.items.map((x, i) => (
            <li key={i} className="flex items-start gap-2 rounded-lg bg-[var(--color-surface-2)] px-3 py-2">
              <CheckCircle2 aria-hidden className="w-4 h-4 mt-1 shrink-0 text-[var(--state-released)]" />
              <span className="min-w-0"><span className="block text-body font-semibold text-[var(--color-text)] break-words">{x.title}</span><span className="block text-body text-[var(--color-text-muted)]">{x.what}</span></span>
            </li>
          ))}
        </ul>
        <p className="text-body text-[var(--color-text-muted)]">What happens next: someone on the project team checks it and accepts it into the package. Until then it shows here as &quot;Sent, waiting for the project team&quot;. You don&apos;t need to send it again.</p>
        <div className="grid gap-2">
          <Button className="w-full" onClick={() => { setMsg(null); setStep({ at: "home" }); }}>Done, back to the package</Button>
          {/* Again means the same job: added goes back to adding, replaced back to "which does it replace?". */}
          <Button variant="secondary" className="w-full" onClick={() => { setMsg(null); if (step.again === "add") { setAddName(""); setStep({ at: "capture", target: { itemId: "add", title: "", kind: "add" } }); } else setStep(step.again === "computer" ? { at: "computer" } : { at: "pick" }); }}>
            {step.again === "add" ? <><FilePlus2 className="w-4 h-4" /> Add another document</> : step.again === "computer" ? <><FileUp className="w-4 h-4" /> Send more files</> : <><Replace className="w-4 h-4" /> Replace another document</>}
          </Button>
        </div>
      </Card>
    );
  } else if (step.at === "computer") {
    work = (
      <StepCard title="Fill in the forms on this computer" onBack={() => { setMsg(null); setStep({ at: "home" }); }}>
        <ol className="grid gap-1 text-body text-[var(--color-text)] list-decimal pl-5">
          <li>Get each blank below (a PDF with its code on it).</li>
          <li>Fill it in and save it, or print it to PDF.</li>
          <li>Drop the files here: each finds its form by its code. You check before anything is sent.</li>
        </ol>
        <ul className="grid gap-1">
          {forms.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-12 py-1">
              <span aria-hidden className={`w-2 h-2 rounded-full shrink-0 ${f.waiting ? "bg-[var(--state-held)]" : f.back ? "bg-[var(--state-released)]" : "bg-[var(--color-text-faint)]"}`} />
              <span className="min-w-0 flex-1 basis-40"><span className="block text-reading text-[var(--color-text)] break-words">{f.title}</span><span className="block text-caption text-[var(--color-text-muted)]">{pageState(f)}</span></span>
              <Button variant="secondary" disabled={!!fetching} loading={fetching === f.id} onClick={() => void getBlank(f.id, f.title)}><FileDown className="w-4 h-4" /> Get the blank</Button>
            </li>
          ))}
        </ul>
        <DropZone multiple accept={RETURN_ACCEPT} kinds="PDF, JPEG or PNG" what="the filled-in forms"
          label="Drop the filled-in forms here" hint="Each file goes to its form by the code printed on it."
          chooseLabel="Choose files" busy={sorting ?? false} disabled={busy} inputId="pr-drop-all"
          letGo={(n) => n === 1 ? "Let go to find its form" : `Let go to sort all ${n} to their forms`}
          onFiles={(fs) => void holdSorted(fs)} />
        {tray.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-reading font-semibold text-[var(--color-text)]">Ready to send <span className="font-normal text-[var(--color-text-muted)]">· nothing has gone yet</span></h3>
            <ul className="grid gap-1" aria-label="Ready to send">
              {tray.map((x) => (
                <li key={x.id} className="flex items-center gap-3 min-w-0 py-1">
                  <FileThumb file={x.file} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium text-[var(--color-text)]" title={x.file.name}>{x.file.name}</span>
                    <span className={`block text-caption ${x.target ? "text-[var(--color-text-muted)]" : "font-medium text-[var(--state-overdue-text)]"}`}>{x.target ? x.how ?? `As the signed ${x.target.title}` : `${x.how ?? "No form code found"}. Which form is it?`}</span>
                    <select aria-label={`Which form ${x.file.name} is`} value={x.target?.itemId ?? ""} disabled={busy} aria-invalid={!x.target || undefined}
                      onChange={(e) => {
                        const v = e.target.value;
                        const f = pkg.pages.find((y) => y.id === v);
                        const next: Target | null = f ? targetOf(f) : v === "add" ? { itemId: "add", title: x.file.name.replace(/\.[a-z0-9]+$/i, ""), kind: "add" } : null;
                        setTray((tt) => tt.map((y) => y.id === x.id ? { ...y, target: next, how: undefined } : y));
                        setMsg(null);
                      }}
                      className={`${kitField} mt-1`}>
                      {!x.target && <option value="">Pick the document</option>}
                      {pkg.pages.map((f) => <option key={f.id} value={f.id}>{f.kind === "form" ? f.title : `${f.title} (${f.kind === "drawing" ? "marked-up copy" : "newer copy"})`}</option>)}
                      <option value="add">A new document, not in the package</option>
                    </select>
                  </span>
                  <button type="button" disabled={busy} onClick={() => setTray((tt) => tt.filter((y) => y.id !== x.id))} aria-label={`Take out ${x.file.name}`} title="Take it out"
                    className="shrink-0 w-11 h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] disabled:opacity-50"><X aria-hidden className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
            {(!ready || editWho) && <div className="rounded-lg border border-[var(--color-border)] p-3 grid gap-2"><p className="text-body font-semibold text-[var(--color-text)]">Who&apos;s sending</p>{whoFields()}</div>}
            {progress && <p role="status" className="text-body text-[var(--color-text)]">{progress.saving ? "Saving it for the project team…" : `Sending… ${Math.round(progress.f * 100)}%`}</p>}
            {message}
            <Button className="w-full" onClick={() => void sendTray()} loading={busy} disabled={busy}><Send className="w-4 h-4" /> {tray.length === 1 ? "Send it" : `Send all ${tray.length}`}</Button>
          </div>
        )}
        {!tray.length && message}
      </StepCard>
    );
  } else if (step.at === "fill") {
    const stored = onPhone[pkg.key] ?? {};
    const partWay = (id: string) => !!(drafts[draftKey(id)] ?? stored[id]);
    const form = step.itemId ? forms.find((f) => f.id === step.itemId) : undefined;
    work = (
      <StepCard n={1} of={3} title="Which form?" onBack={() => { setMsg(null); setStep({ at: "home" }); }}>
        <p className="text-body text-[var(--color-text-muted)]">It opens as a list of its boxes to fill in, and you sign with your finger. You see the finished form before anything is sent.</p>
        <ul className="grid gap-1.5">
          {forms.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => openFill(f.id)}
                className="w-full text-left flex items-center gap-3 min-h-14 px-3 py-2 rounded-lg border border-[var(--color-border)] hover:bg-[var(--color-surface-2)]">
                <span aria-hidden className={`w-2.5 h-2.5 rounded-full shrink-0 ${f.waiting ? "bg-[var(--state-held)]" : f.back ? "bg-[var(--state-released)]" : partWay(f.id) ? "bg-[var(--color-main)]" : "bg-[var(--color-text-faint)]"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-reading font-medium text-[var(--color-text)] break-words">{f.title}</span>
                  {fillItem === f.id && fillCode === "no"
                    ? <span role="status" className="flex items-center gap-1.5 text-body text-[var(--color-text)]"><Loader2 aria-hidden className="w-4 h-4 shrink-0 animate-spin" />Getting the form</span>
                    : <span className="block text-body text-[var(--color-text-muted)]">{partWay(f.id) ? "Filled in part way on this phone" : pageState(f)}</span>}
                </span>
                <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
              </button>
            </li>
          ))}
        </ul>
        {form && fillCode === "failed" && <p role="alert" className="flex items-start gap-1.5 text-body font-medium text-[var(--state-overdue-text)]"><CircleAlert aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />The form didn&apos;t open. Check the signal and press it again.</p>}
        {message}
      </StepCard>
    );
    // The fill screen goes up once its code is here (until then the list says "Getting the form").
    if (form && fillCode === "ready") {
      fillLayer = (
        <FillAndSign key={`${pkg.key}:${form.id}`} title={form.title}
          stepN={forms.length === 1 ? 1 : 2} stepOf={forms.length === 1 ? 2 : 3}
          getBlank={() => fillBlank(form.id)}
          signer={who.name.trim() || undefined}
          draft={draftOf(form.id)}
          onDraft={(d) => setDraft(form.id, d)}
          onBack={() => { setMsg(null); setStep(forms.length > 1 ? { at: "fill" } : { at: "home" }); }}
          onDone={(pdf, pictures) => { setMsg(null); setStep({ at: "check", target: targetOf(form), files: [pdfFile(pdf, form.title)], said: null, from: "fill", pictures }); }} />
      );
    }
  }

  return (
    <VerdictPage tone={tone}>
      {view.scope === "project" && <button type="button" onClick={() => { setOpen(null); setMsg(null); }} className="mb-4 inline-flex items-center gap-1.5 min-h-11 text-reading font-medium text-[var(--color-ink-fg)] underline underline-offset-2"><ArrowLeft aria-hidden className="w-4 h-4" />All work orders</button>}
      {inFlow ? (
        // In a step: the answer stays in view, small, so the step is on top.
        <p className="mb-4 flex items-center justify-center gap-2 text-reading font-semibold text-[var(--color-ink-fg)]">
          {verdict.mark === "check" ? <CheckCircle2 aria-hidden className="w-5 h-5" /> : verdict.mark === "x" ? <CircleAlert aria-hidden className="w-5 h-5" /> : <Clock aria-hidden className="w-5 h-5" />}
          <span>{job} · {verdict.title}</span>
        </p>
      ) : (
        <>
          <VerdictHead mark={verdict.mark} title={verdict.title}>{verdict.line}</VerdictHead>
          {latestInApp(pkg.key)}
        </>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {work}
        {!inFlow && <div className="mt-5">{facts}</div>}
      </div>
      {!inFlow && <VerdictChecked at={checkedAt} onCheck={() => void refresh()} />}

      {camera.input}
      {scanning && (
        <DocScanner open firstFile={scanning.first}
          title={scanning.for === "auto" ? "Scan it to find out which it replaces" : scanning.target.kind === "add" ? "Scan pages to add" : scanning.target.kind === "form" ? `Scan the signed ${scanning.target.title}` : `Scan the copy of ${scanning.target.title}`}
          mode={scanning.for === "target" && scanning.target.kind !== "form" ? (scanning.target.kind === "photo" ? "photo" : "color") : "bw"}
          onClose={() => setScanning(null)}
          doneLabel={scanning.for === "auto" ? () => "Next: see which it replaces" : () => "Next: check it and send"}
          onDone={scanned} />
      )}
      {fillLayer}
      {detailsSheet}
      {/* "Not you?" with no crew code: the name and company, right there. Kept as typed (like the same fields on the check step), so Done only closes it; the crew code kept on this phone is left as it is. */}
      <FormSheet open={whoSheet} onClose={() => setWhoSheet(false)} title="Who's sending" subtitle="Kept on this phone. The project team sees it on everything you send." size="sm">
        <div>
          <label htmlFor="pr-who-name" className={kitLabel}>Your name</label>
          <input id="pr-who-name" autoFocus value={who.name} onChange={(e) => saveWho({ ...who, name: e.target.value.slice(0, 60) })} autoComplete="name" className={kitField} />
        </div>
        <div>
          <label htmlFor="pr-who-co" className={kitLabel}>Company</label>
          <input id="pr-who-co" value={who.company} onChange={(e) => saveWho({ ...who, company: e.target.value.slice(0, 80) })} autoComplete="organization" className={kitField} />
        </div>
      </FormSheet>
      {latestPdf && (
        <SharedPdfViewer url={latestPdf.url} title={`${job}: the latest package`}
          sub={`As it stands at ${latestPdf.at}${latestPdf.pages ? `, ${latestPdf.pages} pages` : ""}.${latestPdf.left.length ? ` Not on this copy: ${latestPdf.left.join(" ")}` : ""} A saved copy goes out of date: open it here again before you work from it.`}
          onClose={() => { URL.revokeObjectURL(latestPdf.url); setLatestPdf(null); }} onDownload={saveLatest} />
      )}
    </VerdictPage>
  );
}
