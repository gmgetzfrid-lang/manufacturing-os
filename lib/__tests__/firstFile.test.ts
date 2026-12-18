import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { isFinalRefusal } from "@/lib/firstFile";

describe("a no that trying again won't change", () => {
  it("the library's rule refused it, or the document already has a file", () => {
    expect(isFinalRefusal(Object.assign(new Error("Only Admin can add files here."), { status: 403 }))).toBe(true);
    expect(isFinalRefusal(Object.assign(new Error("This document already has a file."), { status: 409 }))).toBe(true);
    expect(isFinalRefusal(Object.assign(new Error("refused before the upload"), { final: true }))).toBe(true);
  });

  it("a dropped connection or a server that couldn't check is worth another try", () => {
    expect(isFinalRefusal(new Error("Failed to fetch"))).toBe(false);
    expect(isFinalRefusal(Object.assign(new Error("Couldn't check the file."), { status: 500 }))).toBe(false);
    expect(isFinalRefusal(Object.assign(new Error("couldn't check"), { final: false }))).toBe(false);
    expect(isFinalRefusal(null)).toBe(false);
    expect(isFinalRefusal(undefined)).toBe(false);
    expect(isFinalRefusal("403")).toBe(false);
  });
});
