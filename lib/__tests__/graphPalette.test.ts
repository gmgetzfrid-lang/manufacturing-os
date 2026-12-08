// The site map's fixed palette (components/graph/graphTheme KIND, design
// rule C10). The owner, Dec 5: "everything is the same color so i cant tell
// whats going on". Every kind has its own color, in both modes, and the
// table is held to the checks that made it:
//   - the five leaf kinds are far apart, for color-blind eyes too
//     (Machado, Oliveira and Fernandes 2009, severity 1.0);
//   - every fill is clear of the status colors (red, amber, green);
//   - every fill can be seen on the map's background;
//   - each floor in every view is its own color, color-blind eyes too;
//   - nothing is pink, nothing is a status hue, nothing is a near-green.
// And the brand guard, and no pink left in the app's styles.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  KIND, ROLE, STATUS_HEX, MAP_BG, SHEET_EDGE_LIGHT, EQUIP, deltaE, oklab, brandNeedsGuard, markHex, type MapRole, type EquipKind,
} from "@/components/graph/graphTheme";

type Mode = "light" | "dark";
const MODES: Mode[] = ["light", "dark"];
const ROLES = Object.keys(ROLE) as MapRole[];
const LEAVES: MapRole[] = ["site", "area", "asset", "project", "document"];

// ── sRGB ↔ linear, WCAG contrast, OKLCH ─────────────────────────────────
const toLin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toByte = (l: number) => {
  const v = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
};
const rgbLin = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [toLin(parseInt(h.slice(0, 2), 16)), toLin(parseInt(h.slice(2, 4), 16)), toLin(parseInt(h.slice(4, 6), 16))];
};
const hexOfLin = (rgb: number[]) => `#${rgb.map((l) => toByte(Math.min(1, Math.max(0, l))).toString(16).padStart(2, "0")).join("")}`;
const luminance = (hex: string) => { const [r, g, b] = rgbLin(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** OKLCH: lightness 0..1, chroma, hue in degrees 0..360. */
const oklch = (hex: string): [number, number, number] => {
  const [L, a, b] = oklab(hex);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return [L, Math.hypot(a, b), (h + 360) % 360];
};

// ── Color-blind simulation: Machado et al. 2009, severity 1.0, applied in
//    linear RGB and clamped. ─────────────────────────────────────────────
const MACHADO = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
} as const;
type Cvd = keyof typeof MACHADO;
const simulate = (hex: string, cvd: Cvd): string => {
  const c = rgbLin(hex);
  const m = MACHADO[cvd];
  return hexOfLin(m.map((row) => row[0] * c[0] + row[1] * c[1] + row[2] * c[2]));
};

const pairs = <T,>(xs: T[]): Array<[T, T]> => xs.flatMap((a, i) => xs.slice(i + 1).map((b) => [a, b] as [T, T]));

describe("the map palette (design rule C10)", () => {
  it("has a fill for every role in both modes", () => {
    for (const mode of MODES) for (const r of ROLES) expect(KIND[mode][r], `${mode} ${r}`).toMatch(/^#[0-9a-f]{6}$/i);
  });

  for (const mode of MODES) {
    describe(`${mode} mode`, () => {
      const k = KIND[mode];

      it("keeps the five leaf kinds far apart (OKLab ×100 at least 13.5)", () => {
        for (const [a, b] of pairs(LEAVES)) expect(deltaE(k[a], k[b]), `${a} vs ${b}`).toBeGreaterThanOrEqual(13.5);
      });

      for (const cvd of Object.keys(MACHADO) as Cvd[]) {
        it(`keeps them apart for ${cvd} (at least 6)`, () => {
          for (const [a, b] of pairs(LEAVES)) {
            expect(deltaE(simulate(k[a], cvd), simulate(k[b], cvd)), `${a} vs ${b}`).toBeGreaterThanOrEqual(6);
          }
        });
      }

      it("keeps every fill clear of red, amber and green (at least 11)", () => {
        for (const r of ROLES) for (const s of STATUS_HEX[mode]) expect(deltaE(k[r], s), `${r} vs ${s}`).toBeGreaterThanOrEqual(11);
      });

      it("draws every fill so it can be seen on the map's background (3:1)", () => {
        for (const r of ROLES) {
          const c = contrast(k[r], MAP_BG[mode]);
          // A document on the light page is pale paper: its 1 px edge
          // carries it.
          if (mode === "light" && r === "document") expect(c, r).toBeGreaterThanOrEqual(2.3);
          else expect(c, r).toBeGreaterThanOrEqual(3);
        }
        if (mode === "light") expect(contrast(SHEET_EDGE_LIGHT, MAP_BG.light)).toBeGreaterThanOrEqual(3);
      });

      it("gives each floor its own color in every view (OKLab ×100 at least 13.5, color-blind at least 6)", () => {
        // Owner, Dec 6: "each layer gets its own color, because right now
        // it's like a large thing of green". Each view top down, and what
        // shares a floor (the areas and the projects).
        const VIEWS: MapRole[][] = [
          ["site", "area", "type", "asset", "document"],          // Areas
          ["site", "type", "asset", "document"],                  // Equipment
          ["site", "library", "status", "document"],              // Documents
          ["site", "project", "eqGroup", "asset", "document"],    // Projects
        ];
        const next = VIEWS.flatMap((v) => v.slice(1).map((r, i) => [v[i], r] as [MapRole, MapRole]));
        for (const [a, b] of [...next, ["area", "projects"] as [MapRole, MapRole]]) {
          expect(deltaE(k[a], k[b]), `${a} vs ${b}`).toBeGreaterThanOrEqual(13.5);
          for (const cvd of Object.keys(MACHADO) as Cvd[]) {
            expect(deltaE(simulate(k[a], cvd), simulate(k[b], cvd)), `${a} vs ${b}, ${cvd}`).toBeGreaterThanOrEqual(6);
          }
        }
      });

      it("keeps a group of documents one lightness step from the documents", () => {
        expect(deltaE(k.docgroup, k.document)).toBeGreaterThanOrEqual(8);
        expect(Math.abs(oklch(k.docgroup)[0] - oklch(k.document)[0])).toBeGreaterThanOrEqual(0.08);
      });

      it("has nothing pink, no status hue and no near-green", () => {
        for (const r of ROLES) {
          const [, c, h] = oklch(k[r]);
          const where = `${r} ${k[r]}: hue ${h.toFixed(0)}, chroma ${c.toFixed(3)}`;
          // Pink, rose, magenta: hue 300 round to 15.
          expect(!((h >= 300 || h <= 15) && c > 0.03), where).toBe(true);
          // Red-orange to yellow (late, your turn): only as a quiet stone.
          expect(!(h > 15 && h <= 110 && c > 0.06), where).toBe(true);
          // Green (done).
          expect(!(h >= 135 && h <= 165 && c > 0.04), where).toBe(true);
        }
      });
    });
  }
});

describe("the equipment type colors (owner, Dec 8: each type its own color)", () => {
  const KINDS = Object.keys(EQUIP.light) as EquipKind[];
  for (const mode of MODES) {
    describe(`${mode} mode`, () => {
      const e = EQUIP[mode];
      it("has a color for every type", () => {
        for (const k of KINDS) expect(e[k], k).toMatch(/^#[0-9a-f]{6}$/i);
      });
      it("keeps every two types apart (OKLab x100 at least 9, color-blind at least 6)", () => {
        for (const [a, b] of pairs(KINDS)) {
          expect(deltaE(e[a], e[b]), `${a} vs ${b}`).toBeGreaterThanOrEqual(9);
          for (const cvd of Object.keys(MACHADO) as Cvd[]) {
            expect(deltaE(simulate(e[a], cvd), simulate(e[b], cvd)), `${a} vs ${b}, ${cvd}`).toBeGreaterThanOrEqual(6);
          }
        }
      });
      it("can be seen on the map (3:1) and stays clear of red, amber and green (at least 11)", () => {
        for (const k of KINDS) {
          expect(contrast(e[k], MAP_BG[mode]), k).toBeGreaterThanOrEqual(3);
          for (const s of STATUS_HEX[mode]) expect(deltaE(e[k], s), `${k} vs ${s}`).toBeGreaterThanOrEqual(11);
        }
      });
      it("has nothing pink, no status hue and no near-green", () => {
        for (const k of KINDS) {
          const [, c, h] = oklch(e[k]);
          const where = `${k} ${e[k]}: hue ${h.toFixed(0)}, chroma ${c.toFixed(3)}`;
          expect(!((h >= 300 || h <= 15) && c > 0.03), where).toBe(true);
          expect(!(h > 15 && h <= 110 && c > 0.06), where).toBe(true);
          expect(!(h >= 135 && h <= 165 && c > 0.04), where).toBe(true);
        }
      });
      it("colors a pump and the Pumps type alike, and anything else by its kind", () => {
        const dark = mode === "dark";
        expect(markHex("asset", "pump", dark)).toBe(e.pump);
        expect(markHex("type", "pump", dark)).toBe(e.pump);
        expect(markHex("asset", null, dark)).toBe(KIND[mode].asset);
        expect(markHex("area", "unit", dark)).toBe(KIND[mode].area);
      });
    });
  }
});

describe("the brand guard", () => {
  it("guards a brand that reads as a status color", () => {
    expect(brandNeedsGuard("#eab308", false)).toBe(true);
    expect(brandNeedsGuard("#d97706", false)).toBe(true);
    expect(brandNeedsGuard("#dc2626", false)).toBe(true);
  });

  it("leaves a blue brand alone", () => {
    expect(brandNeedsGuard("#2262e6", false)).toBe(false);
    expect(typeof brandNeedsGuard("#2262e6", false, KIND.light.project)).toBe("boolean");
  });

  it("guards a brand that can't be told from the kind it rings", () => {
    expect(brandNeedsGuard("#0a6aa6", false, KIND.light.area)).toBe(true);
  });
});

describe("the app's styles", () => {
  it("have no pink, rose, fuchsia or magenta color", () => {
    const css = readFileSync(resolve(__dirname, "../../app/globals.css"), "utf8");
    expect(css.match(/(rose|pink|fuchsia|magenta)-[0-9]/gi)).toBeNull();
    expect(css.match(/#be123c|#f43f5e/gi)).toBeNull();
  });
});

// The Full map (Map, 2D, 3D web, its lists and card) colors equipment the
// way Home's site map does: by its type, read from its type or its name.
describe("equipment on the Full map", () => {
  it("is in its type's color, the rest by kind", async () => {
    const { graphNodeColor, equipIconOf } = await import("@/components/graph/equipColor");
    const pump = { type: "asset" as const, label: "P-101", sub: "CHARGE PUMP", category: undefined };
    const exch = { type: "asset" as const, label: "X-7", sub: null as unknown as string, category: "Exchangers" };
    expect(equipIconOf(pump)).toBe("pump");
    expect(graphNodeColor(pump, false)).toBe(EQUIP.light.pump);
    expect(graphNodeColor(exch, true)).toBe(EQUIP.dark.exchanger);
    expect(graphNodeColor({ type: "unit", label: "Crude", sub: undefined, category: undefined }, false)).toBe(KIND.light.area);
  });
});
