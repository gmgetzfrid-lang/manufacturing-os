// Lays out a unit's flow off the page's thread (lib/flowLayout.ts): the
// page sends what to lay out, the worker sends the layout back.
import { layTrace, type TraceInput } from "./flowLayout";

const me = self as unknown as { onmessage: ((e: MessageEvent<{ key: string; input: TraceInput }>) => void) | null; postMessage: (m: unknown) => void };
me.onmessage = (e) => {
  const { key, input } = e.data;
  try { me.postMessage({ key, layout: layTrace(input) }); }
  catch (err) { me.postMessage({ key, error: String(err) }); }
};
