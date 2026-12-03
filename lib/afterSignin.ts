// afterSignin - where to go once signed in, when a page sent someone to
// sign in (a package's QR page: "Sign in to open the latest"). Kept on this
// device for half an hour, used once, and only ever a page of this app.

const KEY = "mfgos:after-signin";
const KEEP_MS = 30 * 60 * 1000;

/** A page of this app ("/r/abc"), never another site ("//evil", "https:"). */
export function safeAppPath(p: unknown): string | null {
  if (typeof p !== "string" || p.length > 500) return null;
  if (!p.startsWith("/") || p.startsWith("//") || p.startsWith("/\\")) return null;
  if (/[\u0000-\u001f]/.test(p)) return null;
  return p;
}

/** Come back to this page after signing in. */
export function returnAfterSignin(path: string): void {
  const p = safeAppPath(path);
  if (!p) return;
  try { window.localStorage.setItem(KEY, JSON.stringify({ p, at: Date.now() })); } catch { /* lands on Home */ }
}

/** The page to go back to, if one was asked for in the last half hour; then forgotten. */
export function takeAfterSignin(now = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    window.localStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { p?: unknown; at?: unknown };
    if (typeof v.at !== "number" || now - v.at > KEEP_MS || v.at > now + 60_000) return null;
    return safeAppPath(v.p);
  } catch { return null; }
}
