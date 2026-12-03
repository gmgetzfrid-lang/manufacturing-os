import { describe, it, expect } from "vitest";
import { dropUploadRetry, subscribeUploadRetries, tryUpload, type UploadRetryEvent } from "@/lib/uploadRetry";

function listen() {
  const seen: UploadRetryEvent[] = [];
  const stop = subscribeUploadRetries((e) => seen.push(e));
  return { seen, stop };
}

describe("tryUpload and the corner card", () => {
  it("a failed send offers Try again under its id, and its success says done under the same id", async () => {
    const { seen, stop } = listen();
    let n = 0;
    await expect(tryUpload("a.pdf", async () => { n++; if (n === 1) throw new Error("too big"); return "ok"; }, undefined, "row-1")).rejects.toThrow("too big");
    const failed = seen.find((e) => e.kind === "failed");
    expect(failed && failed.id).toBe("row-1");
    await expect(tryUpload("a.pdf", async () => "ok", undefined, "row-1")).resolves.toBe("ok");
    expect(seen.at(-1)).toEqual({ kind: "done", id: "row-1", name: "a.pdf" });
    stop();
  });

  it("taking a failed file out tells the corner card by its name", () => {
    const { seen, stop } = listen();
    dropUploadRetry("E-301-markups.pdf");
    expect(seen).toEqual([{ kind: "dropped", id: "", name: "E-301-markups.pdf" }]);
    stop();
  });
});
