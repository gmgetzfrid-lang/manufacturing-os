// The room a part of a screen took last time, kept on this device, so the
// same room is held while it loads again and what's under it doesn't jump
// when the answer lands. Only sizes are kept (numbers), never what was in
// them, and only for the same screen width: a turned phone or a resized
// window lays out differently.

const PREFIX = "mfgos.room.";

/** The sizes kept under `key` (pixels, by the names they were kept with), or
 *  null: nothing kept, another screen width, or no storage. */
export function roomLastTime(key: string | null): Record<string, number> | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const v = JSON.parse(window.localStorage.getItem(PREFIX + key) ?? "null") as { w?: unknown; h?: unknown } | null;
    if (!v || typeof v.w !== "number" || Math.abs(v.w - window.innerWidth) > 4) return null;
    if (!v.h || typeof v.h !== "object") return null;
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v.h as Record<string, unknown>)) {
      if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 4000) out[k] = Math.round(n);
    }
    return out;
  } catch {
    return null;
  }
}

/** Keep some of the sizes, leaving the others kept for this width as they
 *  were (parts of one screen that settle at different times). */
export function keepRoomPart(key: string | null, sizes: Record<string, number>): void {
  keepRoom(key, { ...(roomLastTime(key) ?? {}), ...sizes });
}

/** Keep the sizes for next time. A full or blocked storage is fine: the
 *  screen then loads the way it did before. */
export function keepRoom(key: string | null, sizes: Record<string, number>): void {
  if (!key || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ w: window.innerWidth, h: sizes }));
  } catch { /* fine */ }
}
