import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Found } from "@/lib/scan/detect";
import type { ImageDataLike } from "@/lib/scan/enhance";
import type { Quad } from "@/lib/scan/geometry";
import type { Bows } from "@/lib/scan/bend";
import type { ScanReply } from "@/lib/scan/scan.worker";

// The scanner's pixel work runs off the page's thread. Where this can go
// wrong quietly: no worker, a worker that can't start, pixels that were
// handed to the worker and are gone here, work that was stopped. Each wait
// must end in an answer, in an error the caller hears, or when it is stopped.

const lib = vi.hoisted(() => ({ findPage: vi.fn(), flattenOrSmaller: vi.fn(), cleanLook: vi.fn() }));
vi.mock("@/lib/scan/detect", () => ({ findPage: lib.findPage }));
vi.mock("@/lib/scan/flatten", () => ({ flattenOrSmaller: lib.flattenOrSmaller, cleanLook: lib.cleanLook }));

const quad: Quad = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 120 }, { x: 10, y: 120 }];
const bows: Bows = [null, [3, 5, 6, 7, 6, 5, 3], null, null];
const found: Found = { quad, confident: true, bows };
/** A small made-up picture, a new one each time, as a canvas gives. */
const picture = (): ImageDataLike => ({ data: new Uint8ClampedArray(2 * 2 * 4).fill(200), width: 2, height: 2 });

/** A stand-in for the browser's Worker: it keeps what it was sent, and the
 *  test plays its answers. */
class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((e: { data: ScanReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: { m: unknown; transfer?: unknown[] }[] = [];
  ended = false;
  constructor() { FakeWorker.made.push(this); }
  postMessage(m: unknown, transfer?: unknown[]) { this.posted.push({ m, transfer }); }
  terminate() { this.ended = true; }
}

// A fresh copy each test: the module keeps its worker.
const client = () => import("@/lib/scan/scanClient");

beforeEach(() => {
  vi.resetModules();
  lib.findPage.mockReset();
  lib.flattenOrSmaller.mockReset();
  lib.cleanLook.mockReset();
  FakeWorker.made = [];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the scanner's pixel work off the page's thread", () => {
  it("does the work on this thread where there is no worker", async () => {
    vi.stubGlobal("Worker", undefined);
    lib.findPage.mockReturnValue(found);
    const { findPageOff } = await client();
    const pixels = picture();
    await expect(findPageOff(() => pixels)).resolves.toBe(found);
    expect(lib.findPage).toHaveBeenCalledWith(pixels);
  });

  it("hands the pixels to the worker, not a copy, and gives back its answer", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { flattenPageOff } = await client();
    const pixels = picture();
    const said = flattenPageOff(() => pixels, quad, bows, "bw");
    const w = FakeWorker.made[0];
    expect(w.posted).toHaveLength(1);
    expect(w.posted[0].m).toEqual({ id: 1, kind: "flatten", pixels, quad, bows, look: "bw" });
    expect(w.posted[0].transfer).toHaveLength(1);
    expect(w.posted[0].transfer?.[0]).toBe(pixels.data.buffer);        // handed over, not copied
    const flat = picture(), clean = picture();
    w.onmessage?.({ data: { id: 1, flat, clean } });
    await expect(said).resolves.toEqual({ flat, clean });
    expect(lib.flattenOrSmaller).not.toHaveBeenCalled();
  });

  it("does the work here when the worker can't start, from then on, reading the pixels again", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    lib.findPage.mockReturnValue(found);
    const { findPageOff } = await client();
    const read = vi.fn(picture);
    const said = findPageOff(read);
    const w = FakeWorker.made[0];
    w.onerror?.();
    await expect(said).resolves.toBe(found);
    expect(w.ended).toBe(true);
    // The first pixels went to the worker: the work here reads them again.
    expect(read).toHaveBeenCalledTimes(2);
    await expect(findPageOff(read)).resolves.toBe(found);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it("says so when the pixels went to a worker that failed and can't be read again", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { cleanLookOff } = await client();
    // Pixels read once and kept, as the look switch does.
    const kept = picture();
    const said = cleanLookOff(() => kept, "color");
    // What handing them to a real worker does: the buffer leaves this side.
    structuredClone(kept.data, { transfer: [kept.data.buffer as ArrayBuffer] });
    expect(kept.data.length).toBe(0);
    FakeWorker.made[0].onerror?.();
    await expect(said).rejects.toThrow("pixels are gone");
    expect(lib.cleanLook).not.toHaveBeenCalled();
  });

  it("ends the wait when the work is stopped, ends the worker, and starts a new one for the next page", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { findPageOff, stopScan, ScanStopped } = await client();
    const said = findPageOff(picture);
    stopScan();
    await expect(said).rejects.toBeInstanceOf(ScanStopped);
    expect(FakeWorker.made[0].ended).toBe(true);
    // A late answer from the stopped worker goes nowhere.
    FakeWorker.made[0].onmessage?.({ data: { id: 1, found } });
    const again = findPageOff(picture);
    expect(FakeWorker.made).toHaveLength(2);
    expect(FakeWorker.made[1].posted[0].m).toMatchObject({ id: 2, kind: "find" });
    FakeWorker.made[1].onmessage?.({ data: { id: 2, found } });
    await expect(again).resolves.toBe(found);
  });

  it("stops work that is still waiting its turn on this thread", async () => {
    vi.stubGlobal("Worker", undefined);
    const { cleanLookOff, stopScan, ScanStopped } = await client();
    const said = cleanLookOff(picture, "bw");
    stopScan();
    await expect(said).rejects.toBeInstanceOf(ScanStopped);
    await new Promise((r) => setTimeout(r, 5));
    expect(lib.cleanLook).not.toHaveBeenCalled();
  });

  it("tells the caller when the worker's work fails", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { flattenPageOff } = await client();
    const said = flattenPageOff(picture, quad, bows, "color");
    FakeWorker.made[0].onmessage?.({ data: { id: 1, error: "RangeError: out of memory" } });
    await expect(said).rejects.toThrow("out of memory");
    // Not tried again on the page's thread: the phone is short of memory either way.
    expect(lib.flattenOrSmaller).not.toHaveBeenCalled();
  });
});
