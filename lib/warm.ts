// lib/warm.ts
//
// Code a screen will need in a moment (the scanner, the full-size viewer, a
// tab's panel), fetched ahead while the browser is idle: the tap that opens
// it doesn't wait on a download, and the first paint doesn't pay for it.
// Once per key per visit; a fetch that fails is forgotten, so the next call
// tries again. Skipped when the phone asks to save data: then the code
// comes when it's asked for.

const warmed = new Map<string, Promise<unknown>>();

/** The browser's next quiet moment (1.5 s from now at the latest). Where it
 *  can't say when it is quiet (Safari), a short pause. */
export function whenIdle(): Promise<void> {
  return new Promise<void>((resolve) => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 1500 }); else window.setTimeout(resolve, 200);
  });
}

export function warm(key: string, load: () => Promise<unknown>): void {
  if (typeof window === "undefined" || warmed.has(key)) return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  warmed.set(key, whenIdle().then(load).catch(() => { warmed.delete(key); }));
}
