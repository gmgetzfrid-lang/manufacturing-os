"use client";

// The scanner's pixel work (find the page, flatten it, clean it) off the
// page's thread, so the screen keeps answering while a page is in work and
// the work can be stopped. Where a worker can't start, the same work runs
// on the page's thread, as it used to.
import { type Found, findPage } from "./detect";
import type { ImageDataLike } from "./enhance";
import { type Look, cleanLook, flattenOrSmaller } from "./flatten";
import type { Quad } from "./geometry";
import type { Bows } from "./bend";
import type { ScanAsk, ScanReply } from "./scan.worker";

/** What a wait ends with when its work was stopped (Cancel, Retake, Close). */
export class ScanStopped extends Error {
  constructor() {
    super("The scan was stopped.");
    this.name = "ScanStopped";
  }
}

type Job = {
  /** The worker's answer. */
  answer: (r: ScanReply) => void;
  /** The worker failed: do the work on this thread instead. */
  here: () => void;
  /** The work was stopped: end the wait. */
  stop: () => void;
};

let worker: Worker | null | undefined;
let nextId = 1;
/** Work the worker has, by id. */
const waiting = new Map<number, Job>();
/** Work waiting its turn on this thread: how to stop each. */
const queued = new Set<() => void>();

function theWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const w = new Worker(new URL("./scan.worker.ts", import.meta.url), { type: "module" });
    worker = w;
    w.onmessage = (e: MessageEvent<ScanReply>) => {
      const job = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      job?.answer(e.data);
    };
    w.onerror = () => {
      // The last word of a worker that was stopped: nothing waits on it.
      if (worker !== w) return;
      // A worker that can't start, or fell over: do the work here, from now on.
      w.terminate();
      worker = null;
      const jobs = [...waiting.values()];
      waiting.clear();
      for (const job of jobs) job.here();
    };
  } catch { worker = null; }
  return worker ?? null;
}

/** One piece of pixel work: in the worker when there is one, else on this
 *  thread. `read` gives the pixels. It is asked again if the work has to
 *  move to this thread, because pixels handed to a worker are gone here.
 *  There is no time limit on purpose: a phone that sleeps mid-page must
 *  not wake to a failure, and the person can stop the wait (stopScan). */
function work<T>(
  read: () => ImageDataLike,
  ask: (id: number, pixels: ImageDataLike) => ScanAsk,
  answer: (r: ScanReply) => T | undefined,
  here: (pixels: ImageDataLike) => T,
): Promise<T> {
  return new Promise<T>((ok, no) => {
    const onThisThread = () => {
      const stop = () => { clearTimeout(timer); queued.delete(stop); no(new ScanStopped()); };
      // After the caller's wait has begun, as a worker's answer would come.
      const timer = setTimeout(() => {
        queued.delete(stop);
        try {
          const pixels = read();
          if (pixels.data.length !== pixels.width * pixels.height * 4) throw new Error("The picture's pixels are gone.");
          ok(here(pixels));
        } catch (e) { no(e); }
      }, 0);
      queued.add(stop);
    };
    const w = theWorker();
    if (!w) { onThisThread(); return; }
    const id = nextId++;
    waiting.set(id, {
      answer: (r) => {
        const got = r.error === undefined ? answer(r) : undefined;
        if (got !== undefined) ok(got);
        else no(new Error(r.error ?? "The scan sent back nothing."));
      },
      here: onThisThread,
      stop: () => no(new ScanStopped()),
    });
    try {
      const pixels = read();
      // A plain object, not the canvas's own ImageData, and its buffer handed
      // over: 20 MB of photo is moved, not copied.
      w.postMessage(ask(id, { data: pixels.data, width: pixels.width, height: pixels.height }), [pixels.data.buffer as ArrayBuffer]);
    } catch (e) {
      waiting.delete(id);
      no(e);
    }
  });
}

/** Finds the page in a photo (lib/scan/detect.ts). */
export function findPageOff(read: () => ImageDataLike): Promise<Found> {
  return work<Found>(read, (id, pixels) => ({ id, kind: "find", pixels }), (r) => r.found, findPage);
}

/** Squares up a page and cleans it (lib/scan/flatten.ts). */
export function flattenPageOff(read: () => ImageDataLike, quad: Quad, bows: Bows, look: Look): Promise<{ flat: ImageDataLike; clean: ImageDataLike }> {
  return work<{ flat: ImageDataLike; clean: ImageDataLike }>(
    read,
    (id, pixels) => ({ id, kind: "flatten", pixels, quad, bows, look }),
    (r) => (r.flat && r.clean ? { flat: r.flat, clean: r.clean } : undefined),
    (pixels) => flattenOrSmaller(pixels, quad, bows, look),
  );
}

/** A squared-up page cleaned to a look. */
export function cleanLookOff(read: () => ImageDataLike, look: Look): Promise<ImageDataLike> {
  return work<ImageDataLike>(read, (id, pixels) => ({ id, kind: "clean", pixels, look }), (r) => r.clean, (pixels) => cleanLook(pixels, look));
}

/** Starts the worker ahead of the first photo, so its code is fetched while
 *  the camera is open or the scanner is opening, not while "Reading the
 *  photo…" shows. A worker that is already there is kept. */
export function warmScan(): void {
  theWorker();
}

/** Stops whatever is in work: each wait ends with ScanStopped. Ending the
 *  worker is the only way to stop it mid-page; the next piece of work
 *  starts a new one. */
export function stopScan(): void {
  const stops = [...[...waiting.values()].map((job) => job.stop), ...queued];
  waiting.clear();
  queued.clear();
  if (worker) { worker.terminate(); worker = undefined; }
  for (const stop of stops) stop();
}
