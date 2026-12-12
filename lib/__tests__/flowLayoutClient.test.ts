import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { TraceInput, TraceLayout } from "@/lib/flowLayout";

// A unit's flow is laid out off the page's thread and kept. Where this can
// go wrong quietly is a wait that never ends: no worker, a worker that
// can't start, a layout that throws, a worker that never answers. Each
// must end in a layout or in an error the caller hears.

const lay = vi.hoisted(() => ({ layTrace: vi.fn() }));
vi.mock("@/lib/flowLayout", () => ({ layTrace: lay.layTrace, packTrace: () => "packed", unpackTrace: () => null, traceKey: () => "key" }));

const input = {} as TraceInput;
const L = { name: "laid out" } as unknown as TraceLayout;

/** A stand-in for the browser's Worker: it keeps what it was sent, and the
 *  test plays its answers. */
class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((e: { data: { key: string; layout?: TraceLayout; error?: string } }) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: unknown[] = [];
  ended = false;
  constructor() { FakeWorker.made.push(this); }
  postMessage(m: unknown) { this.posted.push(m); }
  terminate() { this.ended = true; }
}

// A fresh copy each test: the module keeps its layouts and its worker.
const client = () => import("@/lib/flowLayoutClient");

beforeEach(() => { vi.resetModules(); lay.layTrace.mockReset(); FakeWorker.made = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("laying a flow out off the page's thread", () => {
  it("lays out on this thread where there is no worker, and keeps the layout", async () => {
    vi.stubGlobal("Worker", undefined);
    lay.layTrace.mockReturnValue(L);
    const { layTraceAsync, traceReady } = await client();
    expect(traceReady("a")).toBeNull();
    await expect(layTraceAsync(input, "a")).resolves.toBe(L);
    expect(traceReady("a")).toBe(L);
    await expect(layTraceAsync(input, "a")).resolves.toBe(L);
    expect(lay.layTrace).toHaveBeenCalledTimes(1);              // the same flow is laid out once
  });

  it("tells the caller when the layout throws, and tries again on the next ask", async () => {
    vi.stubGlobal("Worker", undefined);
    lay.layTrace.mockImplementationOnce(() => { throw new Error("bad flow"); }).mockReturnValue(L);
    const { layTraceAsync, traceReady } = await client();
    await expect(layTraceAsync(input, "b")).rejects.toThrow("bad flow");
    expect(traceReady("b")).toBeNull();
    await expect(layTraceAsync(input, "b")).resolves.toBe(L);
  });

  it("lays out here when the worker can't start, from then on", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    lay.layTrace.mockReturnValue(L);
    const { layTraceAsync } = await client();
    const said = layTraceAsync(input, "c");
    const w = FakeWorker.made[0];
    expect(w.posted).toEqual([{ key: "c", input }]);
    w.onerror?.();
    await expect(said).resolves.toBe(L);
    expect(w.ended).toBe(true);
    await expect(layTraceAsync(input, "c2")).resolves.toBe(L);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it("asks the worker once for the same flow and gives its answer to everyone waiting", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { layTraceAsync, traceReady } = await client();
    const first = layTraceAsync(input, "d"), second = layTraceAsync(input, "d");
    const w = FakeWorker.made[0];
    expect(w.posted).toHaveLength(1);
    w.onmessage?.({ data: { key: "d", layout: L } });
    await expect(first).resolves.toBe(L);
    await expect(second).resolves.toBe(L);
    expect(lay.layTrace).not.toHaveBeenCalled();
    expect(traceReady("d")).toBe(L);
  });

  it("gives up on a worker that never answers, and keeps a late answer for the next ask", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { layTraceAsync, traceReady } = await client();
    vi.useFakeTimers();
    const said = layTraceAsync(input, "e").then(() => "laid out", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await said).toBe("The layout took too long.");
    expect(lay.layTrace).not.toHaveBeenCalled();                // the page does not freeze doing it here
    expect(traceReady("e")).toBeNull();
    FakeWorker.made[0].onmessage?.({ data: { key: "e", layout: L } });
    expect(traceReady("e")).toBe(L);
  });
});
