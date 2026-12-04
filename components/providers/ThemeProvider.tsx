"use client";

// ThemeProvider: light/dark mode and the workspace's colors, applied to
// the document root as CSS variables (see globals.css). Saved per device.
//
// The workspace's palette (from its logo: primary, secondary, deep) is
// placed on roles, 60 / 30 / 10, by the golden-ratio formula
// (lib/brandColors: golden):
//   page     a light neutral with about 4% of the brand hue (60)
//   side     the side menu in the formula's contrast color (the brand with
//            its brightness × 0.382), calm and dark (30): the brand's, or
//            its own color (a logo's darkest, say)
//   action   the ONE filled color: the main button per screen (10). The
//            formula's accent (the brand's hue turned back 137.5°), or
//            the logo's second color when it is truly another color.
//   soft     the formula's complementary color (the brand with its
//            saturation × 0.382 at brightness 81%): quiet marks and words
//            on the deep shade.
//   brand    the brand's readable shade: links, the current tab's
//            underline, the side menu's marker, the focus ring, the one
//            series that matters in a chart.
// Nothing paints a saturated band behind page headers: --color-band is
// kept for older code and is the page color. The app sets every
// lightness (lib/brandColors), so any logo works.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { signalScale, chartColor, toOklch, fromOklch, mix, deepFor, accentFor, complementFor, tintedNeutrals, isColorful } from "@/lib/brandColors";

export type ThemeMode = "light" | "dark";

const isHex = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s);

/** A workspace's colors: `primary` the brand, `secondary` the accent's
 *  source (the logo's second color; the same as primary means "use the
 *  formula's accent"), `deep` the side menu's own source color (the
 *  brand when unset), `side` the side menu ("deep" by default). */
export interface Palette { id: string; name: string; primary: string; secondary: string; deep?: string; side?: "deep" | "light" | "dark"; base?: string; accent?: string }

/** Ready-made brand colors. The formula makes the rest (the button, the
 *  deep shade, the soft color), so each is one pick. */
export const PALETTE_PRESETS: Palette[] = [
  { id: "blue",   name: "Blue",   primary: "#1f5bd6", secondary: "#1f5bd6" },
  { id: "navy",   name: "Navy",   primary: "#1e3a8a", secondary: "#1e3a8a" },
  { id: "teal",   name: "Teal",   primary: "#0f766e", secondary: "#0f766e" },
  { id: "green",  name: "Green",  primary: "#15803d", secondary: "#15803d" },
  { id: "red",    name: "Red",    primary: "#b91c1c", secondary: "#b91c1c" },
  { id: "orange", name: "Orange", primary: "#c2410c", secondary: "#c2410c" },
  { id: "violet", name: "Violet", primary: "#6d28d9", secondary: "#6d28d9" },
];

/** The side menu as saved: "deep" unless someone chose light. */
export const sideOf = (p: Palette): "deep" | "light" => (p.side === "light" ? "light" : "deep");

/** The color the side menu's deep shade comes from: its own, or the brand. */
export const deepOf = (p: Palette): string => (p.deep && isHex(p.deep) && isColorful(p.deep) ? p.deep : p.primary);

/** Every CSS variable the colors set, worked out once (also saved so the
 *  next page load paints them before React starts). */
export function themeVars(mode: ThemeMode, p: Palette): Record<string, string> {
  const sc = signalScale(p.primary);
  const acc = accentFor(p.primary, p.secondary);
  const soft = complementFor(p.primary);
  const n = tintedNeutrals(p.primary, mode);
  const v: Record<string, string> = {};
  // Greys with a breath of the brand (the page, sheets, hairlines, and a
  // field's resting edge at 3:1).
  v["--color-canvas"] = n.canvas; v["--color-surface"] = n.surface; v["--color-surface-2"] = n.surface2;
  v["--color-border"] = n.border; v["--color-border-strong"] = n.borderStrong; v["--color-border-control"] = n.borderControl;
  // Kept for older code: the page color (no header band any more).
  v["--color-band"] = n.canvas;
  // The brand at full strength (charts, progress).
  v["--color-main"] = sc[600];
  v["--color-main-hover"] = sc[700];
  // The brand's readable shade: links, the current tab and the menu
  // marker, the focus ring.
  v["--color-accent-text"] = mode === "dark" ? sc[300] : sc[700];
  v["--color-current"] = mode === "dark" ? sc[400] : sc[600];
  v["--color-focus"] = mode === "dark" ? sc[400] : sc[600];
  v["--color-accent-ring"] = mode === "dark" ? sc[400] : sc[600];
  if (mode === "light") v["--color-accent-soft"] = sc[100];         // "you are here" tints
  // Action: the one filled button per screen.
  v["--color-accent"] = acc.fill;
  v["--color-accent-hover"] = acc.hover;
  v["--color-accent-fg"] = acc.fg;
  v["--color-accent-2"] = acc.fill;
  v["--color-accent-2-hover"] = acc.hover;
  v["--color-accent-2-fg"] = acc.fg;
  v["--color-accent-2-soft"] = mode === "light" ? sc[50] : mix(sc[900], n.surface, 0.6);
  v["--brand-gradient"] = `linear-gradient(135deg, ${sc[600]}, ${sc[600]})`;
  v["--charcoal-accent-text"] = sc[300];
  // The formula's complementary color: the brand, soft.
  v["--color-complement"] = soft;
  // Charts: the brand first, the accent's hue next.
  v["--viz-cat-1"] = mode === "dark" ? sc[400] : sc[600];
  v["--viz-cat-2"] = chartColor(acc.fill);
  // The door (sign-in and the public pages' header and footer): the deep
  // shade, or light. The deep shade comes from the side menu's own color
  // when one is set; the app still sets its lightness.
  const current = { "--side-current": sideOf(p) === "deep" ? n.surface : n.canvas, "--side-current-text": mode === "dark" ? "#e8ebf0" : "#1f2733" };
  let door: Record<string, string>;
  if (sideOf(p) === "deep") {
    const deep = deepFor(deepOf(p), mode);
    const [dl, , dh] = toOklch(deep);
    door = {
      "--side-bg": deep, "--side-surface": fromOklch(dl + 0.06, 0.04, dh), "--side-text": "#ffffff",
      "--side-muted": "rgb(255 255 255 / 0.78)", "--side-faint": "rgb(255 255 255 / 0.6)",
      "--side-border": "rgb(255 255 255 / 0.12)", "--side-border-strong": "rgb(255 255 255 / 0.22)",
      // The logo's white plate, and a quiet gray for anything drawn on it
      // (the workspace menu's arrow).
      "--side-accent-text": soft, "--side-logo-plate": "#ffffff", "--side-logo-ink": "#5b6675", "--side-glow": sc[400], "--side-depth": "#000000", ...current,
    };
  } else {
    door = {
      "--side-bg": mode === "dark" ? n.surface : "#ffffff", "--side-surface": n.surface2, "--side-text": mode === "dark" ? "#e8ebf0" : "#1f2733",
      "--side-muted": mode === "dark" ? "#a9b2bf" : "#4f5b6b", "--side-faint": mode === "dark" ? "#8a94a3" : "#677283",
      "--side-border": n.border, "--side-border-strong": n.borderStrong,
      "--side-accent-text": mode === "dark" ? sc[300] : sc[700], "--side-logo-plate": "transparent", "--side-logo-ink": mode === "dark" ? "#a9b2bf" : "#4f5b6b", "--side-glow": "transparent", "--side-depth": "#000000", ...current,
    };
  }
  for (const [k, val] of Object.entries(door)) v[k.replace("--side-", "--door-")] = val;
  // The side menu in the app. In dark mode it is the door's colors. In
  // light mode a tinted menu is never the deep shade beside a white page
  // (a hard light/dark split, owner Dec 4): it is the page with a soft
  // wash of the menu's own color, a little stronger in the top corner,
  // with dark words. Its current item is the white of the top bar beside
  // it and joins it.
  if (mode === "light" && sideOf(p) === "deep") {
    const tint = menuTint(p);
    Object.assign(v, door, {
      "--side-bg": mix(n.canvas, tint, 0.2), "--side-surface": mix("#ffffff", tint, 0.08), "--side-text": "#1f2733",
      "--side-muted": "#4f5b6b", "--side-faint": "#545f6f",
      "--side-border": mix(n.border, tint, 0.35), "--side-border-strong": mix(n.borderStrong, tint, 0.3),
      "--side-accent-text": sc[700], "--side-logo-plate": "#ffffff", "--side-logo-ink": "#5b6675", "--side-glow": tint, "--side-depth": tint,
    });
  } else {
    Object.assign(v, door);
  }
  return v;
}

/** The soft color a tinted side menu is washed with in light mode: the
 *  formula's complementary color of the menu's own color (the brand's
 *  when it has none). */
export const menuTint = (p: Palette): string => complementFor(deepOf(p));

const LS_VARS = "mfgos.theme.vars";

function applyTheme(mode: ThemeMode, p: Palette) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  // Clear what an earlier palette set, so nothing lingers.
  // (--color-heading was set by older versions: headings are text now.)
  for (const k of ["--color-accent-soft", "--viz-cat-2", "--color-ink-text", "--color-ink-muted", "--side-accent-soft", "--color-canvas", "--color-surface", "--color-surface-2", "--color-border", "--color-border-strong", "--color-heading"]) root.style.removeProperty(k);
  const vars = themeVars(mode, p);
  for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val);
  try { localStorage.setItem(LS_VARS, JSON.stringify(vars)); } catch { /* noop */ }

  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement("meta"); meta.setAttribute("name", "theme-color"); document.head.appendChild(meta); }
  // The phone's browser bar matches the top bar under it (the white
  // surface), not a brand color.
  meta.setAttribute("content", vars["--color-surface"]);
}

interface ThemeCtx {
  mode: ThemeMode;
  palette: Palette;
  /** The signal color as buttons show it. */
  accent: string;
  /** True when the active palette is enforced by the organization. */
  paletteLocked: boolean;
  setMode: (m: ThemeMode) => void;
  toggleMode: () => void;
  setPalette: (p: Palette) => void;
  /** Set just the brand color. */
  setAccent: (hex: string) => void;
  /** Apply an org-enforced palette (overrides personal; not persisted to
   *  this device). Pass null to fall back to the personal palette. */
  applyOrgPalette: (p: Palette | null) => void;
}

const Ctx = createContext<ThemeCtx | null>(null);
const LS_MODE = "mfgos.theme.mode";
const LS_PALETTE = "mfgos.theme.palette";   // JSON Palette
const LS_ACCENT = "mfgos.theme.accent";     // legacy single hex

// ── lazy initial reads (client-only; pre-paint script handles flash) ──
function initialMode(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try { const m = localStorage.getItem(LS_MODE); if (m === "dark" || m === "light") return m; } catch { /* noop */ }
  return "light";
}
function initialPalette(): Palette {
  if (typeof window === "undefined") return PALETTE_PRESETS[0];
  try {
    const raw = localStorage.getItem(LS_PALETTE);
    if (raw) {
      const o = JSON.parse(raw);
      if (o && isHex(o.primary)) return { id: o.id ?? "custom", name: o.name ?? "Custom", primary: o.primary, secondary: isHex(o.secondary ?? "") ? o.secondary : o.primary, ...(isHex(o.deep ?? "") ? { deep: o.deep } : {}), ...(o.side === "light" ? { side: "light" as const } : {}) };
    }
    const legacy = localStorage.getItem(LS_ACCENT);
    if (legacy && isHex(legacy)) return { id: "custom", name: "Custom", primary: legacy, secondary: legacy };
  } catch { /* noop */ }
  return PALETTE_PRESETS[0];
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Hydration contract: the FIRST client render must match the server's
  // HTML, so state starts at the same defaults the server used. Saved
  // mode/palette sync in after mount — the pre-paint <head> script already
  // set the real classes/CSS vars on <html>, so there's no visual flash;
  // only React's picture of the theme catches up. (Reading localStorage in
  // the useState initializer was the app-wide hydration mismatch — React
  // #418 for anyone with a saved dark mode.)
  const [mode, setModeState] = useState<ThemeMode>("light");
  const [palette, setPaletteState] = useState<Palette>(PALETTE_PRESETS[0]);
  const [hydrated, setHydrated] = useState(false);
  // Org-enforced palette wins when present (source of truth lives in the
  // org record, so it is not persisted to this device).
  const [orgPalette, setOrgPalette] = useState<Palette | null>(null);
  const effective = orgPalette ?? palette;

  useEffect(() => {
    let alive = true;
    (async () => {
      const m = initialMode();
      const p = initialPalette();
      if (!alive) return;
      setModeState(m);
      setPaletteState(p);
      setHydrated(true);
    })();
    return () => { alive = false; };
  }, []);

  // Don't stomp the pre-paint script's correct theme with the default
  // during the first frame — apply only once the saved state is loaded.
  useEffect(() => { if (hydrated) applyTheme(mode, effective); }, [hydrated, mode, effective]);
  // Paper is white: print in the light theme whatever the screen is in, so
  // reports and the shift turnover never print with dark backgrounds.
  useEffect(() => {
    const root = document.documentElement;
    const before = () => root.classList.remove("dark");
    const after = () => root.classList.toggle("dark", mode === "dark");
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, [mode]);

  const persistPalette = (p: Palette) => {
    try { localStorage.setItem(LS_PALETTE, JSON.stringify(p)); } catch { /* noop */ }
  };

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    try { localStorage.setItem(LS_MODE, m); } catch { /* noop */ }
  }, []);
  const toggleMode = useCallback(() => setModeState((m) => {
    const next = m === "dark" ? "light" : "dark";
    try { localStorage.setItem(LS_MODE, next); } catch { /* noop */ }
    return next;
  }), []);
  const setPalette = useCallback((p: Palette) => {
    setPaletteState(p); persistPalette(p);
  }, []);
  const setAccent = useCallback((hex: string) => {
    setPaletteState((prev) => { const p = { ...prev, id: "custom", name: "Custom", primary: hex }; persistPalette(p); return p; });
  }, []);
  const applyOrgPalette = useCallback((p: Palette | null) => { setOrgPalette(p); }, []);

  const value = useMemo(
    () => ({ mode, palette: effective, accent: accentFor(effective.primary, effective.secondary).fill, paletteLocked: !!orgPalette, setMode, toggleMode, setPalette, setAccent, applyOrgPalette }),
    [mode, effective, orgPalette, setMode, toggleMode, setPalette, setAccent, applyOrgPalette],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTheme must be used within ThemeProvider");
  return c;
}

// Pre-paint script: the .dark class and the saved color variables BEFORE
// first paint, so there's no flash. Injected in <head> in layout.tsx.
export const THEME_PREPAINT = `(function(){try{
  var m=localStorage.getItem('${LS_MODE}'); if(m==='dark'){document.documentElement.classList.add('dark');}
  var v=localStorage.getItem('${LS_VARS}'); var st=document.documentElement.style;
  if(v){try{var o=JSON.parse(v); for(var k in o){ if(k.indexOf('--')===0 && typeof o[k]==='string' && o[k].length<120){ if(m!=='dark' || k!=='--color-accent-soft'){st.setProperty(k,o[k]);} } }}catch(e){}}
}catch(e){}})();`;
