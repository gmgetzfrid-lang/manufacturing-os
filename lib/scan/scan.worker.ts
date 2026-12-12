// The scanner's pixel work, off the page's thread (lib/scan/scanClient.ts):
// the page sends a picture's pixels and what to do with them, the worker
// sends the answer back. Pixels are handed over both ways, never copied.
import { type Found, findPage } from "./detect";
import type { ImageDataLike } from "./enhance";
import { type Look, cleanLook, flattenOrSmaller } from "./flatten";
import type { Quad } from "./geometry";
import type { Bows } from "./bend";

export type ScanAsk =
  | { id: number; kind: "find"; pixels: ImageDataLike }
  | { id: number; kind: "flatten"; pixels: ImageDataLike; quad: Quad; bows: Bows; look: Look }
  | { id: number; kind: "clean"; pixels: ImageDataLike; look: Look };

/** `error` when the work failed, else what was asked for. */
export type ScanReply = { id: number; error?: string; found?: Found; flat?: ImageDataLike; clean?: ImageDataLike };

const me = self as unknown as {
  onmessage: ((e: MessageEvent<ScanAsk>) => void) | null;
  postMessage: (m: ScanReply, transfer?: Transferable[]) => void;
};

/** Each picture's buffer, once: the same buffer can't be handed over twice. */
function buffers(...imgs: ImageDataLike[]): Transferable[] {
  return [...new Set(imgs.map((i) => i.data.buffer as ArrayBuffer))];
}

me.onmessage = (e) => {
  const ask = e.data;
  try {
    if (ask.kind === "find") {
      me.postMessage({ id: ask.id, found: findPage(ask.pixels) });
    } else if (ask.kind === "flatten") {
      const { flat, clean } = flattenOrSmaller(ask.pixels, ask.quad, ask.bows, ask.look);
      me.postMessage({ id: ask.id, flat, clean }, buffers(flat, clean));
    } else {
      const clean = cleanLook(ask.pixels, ask.look);
      me.postMessage({ id: ask.id, clean }, buffers(clean));
    }
  } catch (err) {
    me.postMessage({ id: ask.id, error: String(err) });
  }
};
