// The side menu never sits as a dark slab beside a light page (owner,
// Dec 4: "the side bar still has the solid dark light division"). In light
// mode a tinted menu is a soft wash with dark words; deep only in dark
// mode. The sign-in stage keeps the deep shade on its own --door-* colors.

import { describe, it, expect } from "vitest";
import { themeVars, PALETTE_PRESETS, type Palette } from "@/components/providers/ThemeProvider";
import { luminance, contrast } from "@/lib/brandColors";

const palettes: Palette[] = [
  ...PALETTE_PRESETS,
  { id: "own-deep", name: "Own deep", primary: "#1f5bd6", secondary: "#c2410c", deep: "#14532d" },
];

describe("side menu colors", () => {
  for (const p of palettes) {
    it(`${p.name}: light mode tinted menu is light with readable words`, () => {
      const v = themeVars("light", p);
      expect(luminance(v["--side-bg"])).toBeGreaterThan(0.6);
      // Close to the page, not a jump: the page and the menu differ only a little.
      expect(contrast(v["--side-bg"], v["--color-canvas"])).toBeLessThan(1.35);
      expect(contrast(v["--side-text"], v["--side-bg"])).toBeGreaterThanOrEqual(7);
      expect(contrast(v["--side-muted"], v["--side-bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--side-faint"], v["--side-bg"])).toBeGreaterThanOrEqual(4.5);
    });

    it(`${p.name}: dark mode keeps the deep menu; the door is deep in both modes`, () => {
      const dark = themeVars("dark", p);
      expect(luminance(dark["--side-bg"])).toBeLessThan(0.1);
      expect(dark["--side-bg"]).toBe(dark["--door-bg"]);
      expect(luminance(themeVars("light", p)["--door-bg"])).toBeLessThan(0.1);
    });
  }

  it("a plain menu stays white in light mode", () => {
    const v = themeVars("light", { ...PALETTE_PRESETS[0], side: "light" });
    expect(v["--side-bg"]).toBe("#ffffff");
  });
});
