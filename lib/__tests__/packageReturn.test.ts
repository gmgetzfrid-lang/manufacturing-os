// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearPackageReturn, onPackageReturn, packageHref, readPackageReturn, rememberPackage } from "@/lib/packageReturn";

afterEach(() => { window.sessionStorage.clear(); vi.restoreAllMocks(); });

describe("the way back to a package", () => {
  it("builds the address that opens it again, on its step-out when asked", () => {
    expect(packageHref("p-1", "1001")).toBe("/projects/p-1?tab=plan&package=1001");
    expect(packageHref("p-1", "WO 1001/2", true)).toBe("/projects/p-1?tab=plan&package=WO%201001%2F2&stepout=1");
  });

  it("remembers, reads and clears, and says so each time", () => {
    const told = vi.fn();
    const off = onPackageReturn(told);
    expect(readPackageReturn()).toBeNull();
    rememberPackage({ href: packageHref("p-1", "1001"), label: "WO 1001" });
    expect(readPackageReturn()).toEqual({ href: "/projects/p-1?tab=plan&package=1001", label: "WO 1001" });
    clearPackageReturn();
    expect(readPackageReturn()).toBeNull();
    expect(told).toHaveBeenCalledTimes(2);
    off();
    rememberPackage({ href: packageHref("p-1", "1001"), label: "WO 1001" });
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("never gives back an address outside the app, or a broken record", () => {
    window.sessionStorage.setItem("mfgos:pkg-return", JSON.stringify({ href: "https://elsewhere.example/x", label: "WO 1001" }));
    expect(readPackageReturn()).toBeNull();
    window.sessionStorage.setItem("mfgos:pkg-return", JSON.stringify({ href: "//elsewhere.example/projects/", label: "WO 1001" }));
    expect(readPackageReturn()).toBeNull();
    window.sessionStorage.setItem("mfgos:pkg-return", JSON.stringify({ href: "/projects/p-1?tab=plan", label: "  " }));
    expect(readPackageReturn()).toBeNull();
    window.sessionStorage.setItem("mfgos:pkg-return", "{not json");
    expect(readPackageReturn()).toBeNull();
  });

  it("does nothing, quietly, when the browser keeps no storage", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("no room"); });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("not allowed"); });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("not allowed"); });
    expect(() => rememberPackage({ href: packageHref("p-1", "1001"), label: "WO 1001" })).not.toThrow();
    expect(readPackageReturn()).toBeNull();
    expect(() => clearPackageReturn()).not.toThrow();
  });
});
