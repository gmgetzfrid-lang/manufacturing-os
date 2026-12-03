"use client";

// DocsSearch - the one thing the Documents home is for: a big search box
// (drawing numbers, equipment tags, words inside a drawing: the app's own
// find service), with what you searched for lately as chips under it, so
// the next search is one tap. Kept in this browser, per person.

import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Search, X, History } from "lucide-react";

const KEEP = 8;
const SHOW = 6;

// The list lives in this browser's storage; every box on the page reads
// the same copy and hears when it changes (another tab too).
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => { listeners.delete(fn); window.removeEventListener("storage", fn); };
}
function readRaw(key: string | null): string {
  if (!key) return "";
  try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; }
}
function parse(raw: string): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string").slice(0, KEEP) : [];
  } catch { return []; }
}

/** What this person searched for lately, newest first (this browser). */
export function useRecentSearches(uid: string | null) {
  const key = uid ? `mfg-os.docs.recent-searches:${uid}` : null;
  // The server and the first paint know nothing; the list shows right after.
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => "");
  const items = useMemo(() => parse(raw), [raw]);
  const save = useCallback((next: string[]) => {
    if (!key) return;
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* private window: not kept */ }
    listeners.forEach((fn) => fn());
  }, [key]);
  const remember = useCallback((q: string) => {
    const t = q.trim();
    if (t.length < 2) return;
    const cur = parse(readRaw(key));
    if (cur[0] === t) return;
    save([t, ...cur.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, KEEP));
  }, [key, save]);
  const clear = useCallback(() => save([]), [save]);
  return { items, remember, clear };
}

export default function DocsSearch({ value, onChange, onSubmit, placeholder, recent, onClearRecent }: {
  value: string;
  onChange: (v: string) => void;
  /** Enter pressed (the search is kept in the recent list). */
  onSubmit: (v: string) => void;
  placeholder: string;
  recent: string[];
  onClearRecent: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  // With a mouse, the box is ready to type in when the page opens (not on a
  // phone: the keyboard would cover the page).
  useEffect(() => {
    if (value) return;
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chips = recent.filter((r) => r.trim().toLowerCase() !== value.trim().toLowerCase()).slice(0, SHOW);

  return (
    <div className="mt-4 min-w-0">
      <form role="search" className="relative" onSubmit={(e) => { e.preventDefault(); onSubmit(value); input.current?.blur(); }}>
        <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--color-text-muted)]" />
        <input
          ref={input}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); } }}
          placeholder={placeholder}
          title="A drawing number, an equipment tag (E-22) or words inside a drawing"
          aria-label="Search documents and equipment"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          data-find-input
          className="w-full h-14 pl-12 pr-12 rounded-xl border border-[var(--color-border-control)] bg-[var(--color-surface)] text-reading text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] shadow-[var(--shadow-control)] transition-[border-color,box-shadow] hover:border-[var(--color-border-strong)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value && (
          <button type="button" aria-label="Clear the search" title="Clear the search"
            onClick={() => { onChange(""); input.current?.focus(); }}
            className="ui-hit absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
            <X aria-hidden className="w-5 h-5" />
          </button>
        )}
      </form>

      {!value.trim() && (chips.length > 0 ? (
        // Its own strip: it scrolls sideways on a narrow phone, the page doesn't.
        <div className="mt-3 flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap" aria-label="Your recent searches" role="group">
          <History aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)]" />
          {chips.map((q) => (
            <button key={q} type="button" onClick={() => onChange(q)} title={`Search for ${q} again`}
              className="ui-press shrink-0 max-w-[16rem] truncate h-9 pointer-coarse:h-11 px-3 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] hover:border-[var(--color-border-strong)] transition-colors">
              {q}
            </button>
          ))}
          <button type="button" onClick={onClearRecent} title="Forget these searches"
            className="ui-press shrink-0 h-9 pointer-coarse:h-11 px-2.5 rounded-lg text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
            Clear
          </button>
        </div>
      ) : (
        <p className="mt-2.5 text-body text-[var(--color-text-muted)]">Try a drawing number, a tag like E-22, or words inside a drawing.</p>
      ))}
    </div>
  );
}
