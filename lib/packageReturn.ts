// The way back to a package someone stepped out of. A link in the package
// (its equipment's page, the Materials tab, the library) leads to another
// page; the package is remembered here so one tap anywhere brings them back
// into it, on its step-out when that was open ("Back to WO 1001",
// components/projects/packages/PackageReturnChip). Kept for this browser tab
// only, and cleared as soon as the package is open again.

const KEY = "mfgos:pkg-return";
const EVENT = "mfgos:pkg-return";

export interface PackageReturn {
  /** The address that opens the package again. */
  href: string;
  /** What it is, in the chip's words ("WO 1001"). */
  label: string;
}

/** The address that opens a package again, on its step-out when asked. */
export function packageHref(projectId: string, key: string, stepOut = false): string {
  return `/projects/${encodeURIComponent(projectId)}?tab=plan&package=${encodeURIComponent(key)}${stepOut ? "&stepout=1" : ""}`;
}

/** What a package is called on the way back: its work orders, else its equipment. */
export function packageLabel(p: { wos?: string[]; equipment?: string } | null | undefined): string {
  return p?.wos?.length ? `WO ${p.wos.join(", ")}` : p?.equipment?.trim() || "the package";
}

const store = (): Storage | null => {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
};
const say = () => { try { window.dispatchEvent(new Event(EVENT)); } catch { /* no window */ } };

export function rememberPackage(r: PackageReturn): void {
  try { store()?.setItem(KEY, JSON.stringify({ href: r.href, label: r.label })); } catch { /* full, or private mode */ }
  say();
}

export function readPackageReturn(): PackageReturn | null {
  try {
    const raw = store()?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PackageReturn> | null;
    // Only an address inside the app: never somewhere a stored value points to.
    if (!v || typeof v.href !== "string" || typeof v.label !== "string" || !v.href.startsWith("/projects/") || !v.label.trim()) return null;
    return { href: v.href, label: v.label };
  } catch { return null; }
}

/** The way back as one line of text ("" for none): it changes only when the
 *  way back does, so a screen can follow it without reading it over and over. */
export function packageReturnMark(): string {
  const r = readPackageReturn();
  return r ? `${r.href}\n${r.label}` : "";
}

export function clearPackageReturn(): void {
  try { store()?.removeItem(KEY); } catch { /* private mode */ }
  say();
}

/** Told whenever the way back is set or cleared (in this tab). */
export function onPackageReturn(fn: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}
