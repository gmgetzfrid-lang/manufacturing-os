"use client";

// SiteMap3D: the site map in 3D (Home's "Your site", /graph's estate).
//
// What you see (owner, Dec 5: "everything is the same color so i cant tell
// whats going on"; Dec 6: "each layer gets its own color", "generic
// symbols for pumps, for columns, for exchangers", "bubbles … don't tell
// me what they are"):
//   Each floor has its own color and each point a symbol (mapSymbols):
//   areas are blue unit symbols, equipment types violet rings with the
//   type's symbol inside, equipment teal pump / column / exchanger / tank
//   symbols, documents sand sheets, libraries brown, statuses slate rings,
//   projects indigo diamonds (graphTheme KIND). Small points stay plain
//   balls; the symbol shows once there is room for it.
//   Each point is drawn by one shader from a symbol atlas: shaded, with a
//   crisp edge, cut details (a pump's eye, a column's trays) once big
//   enough. Bubbles beside a point say what they count ("3 need you").
//   One floor per level with the site on top, each floor a faint ring and
//   named at its left end; a ground under it all with each area's patch and
//   a soft shadow under every structural point; far things fade into the
//   page (or the night sky in dark mode).
// How it moves (lib/graphMotion, design rules M6 and M7):
//   The site grows out level by level on first show. A view change: what
//   leaves folds into its parent, what stays glides level by level, what's
//   new grows out of what it sits in. The camera flies (ease in and out,
//   rising on a far jump). A pulse runs once down the branch you point at
//   or tap, then the branch stays inked. What needs you ripples once in
//   the list's order, then holds still. With Play on, a slow turn that
//   holds while you use the map and picks up again by itself; without
//   Play, one slow turn after 6 s untouched. Pause motion stops whatever
//   starts by itself; reduced motion swaps instantly.
// How you use it:
//   Fingertip picking (the nearest point within reach), a card on hover
//   with the point's path, counts (badges) on what holds lit things, Find
//   rings every match, a pick draws its other ties across the tree.

import React from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";
import type { SiteMapProps, LitSev } from "@/components/graph/siteMapTypes";
import { traceTimes, type TraceTimes } from "@/lib/flowLayout";
import { KIND, MAP_BG, ROLE, SHEET_EDGE_LIGHT, ACCENT, themeColor, brandNeedsGuard, markHex, type MapRole } from "@/components/graph/graphTheme";
import { HUB, type GlobeInfo } from "@/lib/estate3d";
import { GATHER_PITCH, type FlowIsland } from "@/lib/mapGather";
import { NAME_CLEAR, NAME_ENTER, NAME_GAP, NAME_STAY, boxGap, nameOffX, nameOffY, nameSpots, spotAt, spotTier } from "@/lib/mapNames";
import { T, ease, chase, motionScale, rippleStarts, buildLength, flightLength, flightLift, traceLength } from "@/lib/graphMotion";
import { BADGE_DRAWN, BADGE_H, badgeRank, badgeText, badgeSpots as spotBadges } from "@/lib/mapBadges";
import { KindMark } from "@/components/graph/KindMark";
import { ICONS, ICON_INDEX, ICON_MODE, ROLE_ICON, SYMBOLS, drawSymbol, type MapIcon } from "@/components/graph/mapSymbols";

type Three = typeof import("three");

// ── Small color helpers (the scene works in linear sRGB) ────────────────
const s2l = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const hexLin = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [s2l(parseInt(h.slice(0, 2), 16) / 255), s2l(parseInt(h.slice(2, 4), 16) / 255), s2l(parseInt(h.slice(4, 6), 16) / 255)];
};
/** Mix two linear colors as the eye sees it (in gamma). */
/** A unit's flow trace: one step (one column of the flow) in ms; how long
 *  it holds with all of it lit; how long it fades before it runs again. */
const FLOW_STEP = 430, FLOW_HOLD = 2600, FLOW_FADE = 700;
const mixLin = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => {
  const g = (x: number) => Math.pow(Math.max(0, x), 1 / 2.2), l = (x: number) => Math.pow(x, 2.2);
  return [l(g(a[0]) + (g(b[0]) - g(a[0])) * t), l(g(a[1]) + (g(b[1]) - g(a[1])) * t), l(g(a[2]) + (g(b[2]) - g(a[2])) * t)];
};

/** How strongly a structural kind is named: landmarks, then the view's
 *  kinds, then the rest (design rule TY2: 16 / 14 / 12 px). */
const TIER = {
  land: { text: 16, weight: 600 },
  mid: { text: 14, weight: 600 },
  base: { text: 12, weight: 500 },
} as const;
type Tier = keyof typeof TIER;

/** Which kinds a fingertip prefers when two are equally near. */
const PICK_RANK: Record<MapRole, number> = {
  site: 6, area: 6, areaGroup: 5, type: 5, eqGroup: 5, project: 5, projects: 5, library: 5, status: 4, unplaced: 4, container: 4,
  asset: 3, folder: 2, docgroup: 2, document: 1,
};
/** Name priority by kind. */
const NAME_RANK: Record<MapRole, number> = {
  site: 60, area: 95, areaGroup: 70, type: 55, eqGroup: 70, project: 80, projects: 75, library: 70, status: 60, unplaced: 70, container: 60,
  asset: 45, folder: 48, docgroup: 42, document: 20,
};
/** How far past a point's edge the pointer can drift and still be on it. */
const HOLD_PX = 10;
/** Groups of like pieces: the name of one may lie on its own pieces. */
const NAME_OVER_OWN = new Set<MapRole>(["type", "eqGroup", "status", "docgroup", "folder"]);
/** Where a floor's name sits out from the middle: its ring, or the
 *  outer edge of an exploded floor's slices. */
const floorNameR = (f: { r: number; pieces?: Array<{ cx: number; cz: number }> }) => f.r + (f.pieces?.[0] ? Math.hypot(f.pieces[0].cx, f.pieces[0].cz) : 0);
/** Where a floor's name sits, toward the camera's left (lx, lz): at the
 *  ring's left end, or on an orb's shell up and to the left, so each
 *  shell's name sits on its own ring round the site. */
const floorNameAt = (f: { y: number; r: number; ball?: boolean; pieces?: Array<{ cx: number; cz: number }> }, lx: number, lz: number): [number, number, number] => {
  const ll = Math.hypot(lx, lz) || 1;
  if (f.ball) return [(lx / ll) * f.r * 0.72, f.y + f.r * 0.69, (lz / ll) * f.r * 0.72];
  const fr = floorNameR(f);
  return [(lx / ll) * fr, f.y, (lz / ll) * fr];
};
const STRUCTURAL = new Set<MapRole>(["site", "area", "areaGroup", "type", "eqGroup", "project", "projects", "library", "status", "unplaced", "container"]);
/** How big each kind is drawn, at the view's own distance (owner, Dec 8:
 *  "i think icons should be bigger"). Every point on one floor is drawn
 *  the size of what that floor holds, so no symbol is smaller than its
 *  neighbours (owner, Dec 8: "its dumb that some are smaller than
 *  others"); where there isn't room for it at that size, it folds into
 *  its group instead of shrinking. */
const SIZE: Record<MapRole, number> = {
  site: 28, area: 26, areaGroup: 24, type: 24, asset: 18, eqGroup: 22, project: 22, projects: 22, library: 22, folder: 18, status: 20, docgroup: 16, unplaced: 20, document: 14, container: 18,
};
/** The smallest a thing is drawn as itself: under this its symbol can't be
 *  read or hit, so it folds into its group instead. */
const readPx = (role: MapRole) => (role === "document" ? 8 : role === "asset" ? 9 : 10);
/** The least a point is drawn, folded or far off: never dust. */
const minPxOf = (role: MapRole) => (role === "document" ? 4 : role === "asset" ? 5 : 6);
/** The least a floor's points are drawn at the middle of the view, where
 *  a symbol (a pump, an exchanger, a sheet) still reads: nearer ones are
 *  drawn bigger than this, farther ones smaller. */
const midReadPx = (role: MapRole, coarse: boolean) => (role === "document" || role === "docgroup" ? 10 : 13) + (coarse ? 2 : 0);
/** What always stands on the map, however little room there is (the rest
 *  folds into these until you come close). */
const ANCHOR = new Set<MapRole>(["site", "areaGroup", "projects", "status"]);
/** How far a symbol reaches from its middle, against its round size: a
 *  solid symbol is drawn square, so its corners reach a little further. */
const reachOf = (role: MapRole) => (ICON_MODE[role] === "solid" ? 1.15 : 1);

/** One shader draws every point: ball, ring, sheet, diamond, dashed or
 *  hollow ring, with the pick ring, the hover ring, Find's ring and the
 *  small "changed" dot, and fades it toward what's behind it. */
function shapeShader(THREE: Three, mat: InstanceType<Three["MeshBasicMaterial"]>, uniforms: Record<string, { value: unknown }>) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
attribute float aKind; attribute vec2 aSel; attribute vec2 aPadK; attribute vec3 aPip; attribute float aIcon;
uniform float uFocal;
varying vec2 vQ; varying float vPx; varying float vKind; varying vec2 vSel; varying vec2 vPadK; varying vec3 vPip; varying float vIcon;`)
      .replace("#include <project_vertex>", `#include <project_vertex>
vQ = position.xy * 2.0;
vPx = length(instanceMatrix[0].xyz) * uFocal / max(1.0, -mvPosition.z);
vKind = aKind; vSel = aSel; vPadK = aPadK; vPip = aPip; vIcon = aIcon;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
uniform vec3 uBgLight; uniform float uDark; uniform vec2 uRes; uniform vec3 uSel; uniform vec3 uInk; uniform vec3 uHover; uniform vec3 uFind;
uniform vec3 uSurface; uniform vec3 uLightDir; uniform float uDpr; uniform vec3 uSheetEdge; uniform float uGuard; uniform vec3 uStar;
uniform sampler2D uAtlas; uniform vec2 uGrid; uniform float uGlyph; uniform float uCell;
varying vec2 vQ; varying float vPx; varying float vKind; varying vec2 vSel; varying vec2 vPadK; varying vec3 vPip; varying float vIcon;
vec3 bgAt() {
  if (uDark < 0.5) return uBgLight;
  // The night sky behind the map (the panel's CSS gradient, in linear).
  vec2 f = gl_FragCoord.xy / uRes;
  float t = clamp(length(vec2((f.x - 0.5) / 1.2, ((1.0 - f.y) - 0.35) / 0.9)), 0.0, 1.0);
  vec3 c0 = vec3(0.00802, 0.01444, 0.06848), c1 = vec3(0.00402, 0.00651, 0.03071), c2 = vec3(0.00152, 0.00212, 0.00518);
  return t < 0.45 ? mix(c0, c1, t / 0.45) : mix(c1, c2, (t - 0.45) / 0.55);
}
vec4 over(vec4 dst, vec4 src) {
  float a = src.a + dst.a * (1.0 - src.a);
  if (a < 1e-4) return vec4(0.0);
  return vec4((src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / a, a);
}
float band(float r, float a, float b, float aa) { return smoothstep(a - aa, a + aa, r) * (1.0 - smoothstep(b - aa, b + aa, r)); }
// Fades toward the page are mixed as the eye sees them (gamma), not in
// linear light, where 18% toward white already looks like half.
vec3 mixSeen(vec3 a, vec3 b, float t) { return pow(mix(pow(max(a, 0.0), vec3(1.0 / 2.2)), pow(max(b, 0.0), vec3(1.0 / 2.2)), t), vec3(2.2)); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  float D = uDpr;
  float aa = 0.65;
  vec2 p = vQ * vPx * 0.5;
  float rr = length(p);
  float R = max(0.8, (vPx - vPadK.x * D) * 0.5);
  vec3 c = diffuseColor.rgb;
  vec3 bg = bgAt();
  float kind = vKind;
  // Packed: shape + 10 lit + 100 glow + 1000 watched.
  float watch = floor(kind / 1000.0 + 0.001); kind -= watch * 1000.0;
  float glw = floor(kind / 100.0 + 0.001); kind -= glw * 100.0;
  float lit = floor(kind / 10.0 + 0.01);
  float shp = kind - lit * 10.0;
  int sh = int(shp + 0.5);
  float shade = smoothstep(6.0 * D, 11.0 * D, 2.0 * R);
  // Its symbol (components/graph/mapSymbols): the body (green) and the cut
  // parts (red) from the atlas, read here, outside any branch, so the edge
  // math holds. Solid: the symbol is the point. In a ring: small inside it.
  float hasIc = step(-0.5, vIcon);
  float ringIn = step(31.5, vIcon);
  // Whole numbers: the index reaches the pixel as 7.99999 as often as 8.0
  // (it's interpolated), and mod(7.99999, 8.0) is the far edge of the
  // sheet, not its first column. The symbols at the start of a row (the
  // vessel, the library) went blank on some frames as the map turned
  // (owner, Dec 9: "all the icons flicker").
  float icIdx = floor(max(0.0, vIcon - 32.0 * ringIn) + 0.5);
  float icK = mix(1.0, 0.56, ringIn);
  vec2 loc = p / max(1.0, 2.0 * R * icK);
  vec2 cuv = clamp(vec2(0.5 + loc.x * uGlyph, 0.5 - loc.y * uGlyph), 0.0, 1.0);
  float icRow = floor((icIdx + 0.5) / uGrid.x);
  vec2 cell = vec2(icIdx - icRow * uGrid.x, icRow);
  vec2 auv = vec2((cell.x + cuv.x) / uGrid.x, 1.0 - (cell.y + cuv.y) / uGrid.y);
  float lod = clamp(log2(uCell * uGlyph / max(1.0, 2.0 * R * icK)), 0.0, 3.0);
  vec2 icS = textureLod(uAtlas, auv, lod).rg;
  float icSd = (0.5 - icS.y) / max(fwidth(icS.y), 1e-3);
  float icCut = clamp((icS.x - 0.5) / max(fwidth(icS.x), 1e-3) + 0.5, 0.0, 1.0);
  float sd;
  vec3 col = c;
  float bandMask = 1.0;
  if (hasIc > 0.5 && ringIn < 0.5) {
    sd = icSd;
    col = c * mix(1.0, 0.86 + 0.24 * clamp(p.y / R * 0.5 + 0.5, 0.0, 1.0), shade);
    if (uDark < 0.5) col = mix(col, c * 0.64, smoothstep(-1.6 * D, -0.5 * D, sd));
    else col = mix(col, mix(c, vec3(1.0), 0.3), smoothstep(-1.4 * D, -0.2 * D, sd) * 0.5);
    // The details show once it's big enough to read them.
    float det = icCut * smoothstep(9.0 * D, 15.0 * D, 2.0 * R);
    col = mix(col, mixSeen(c, bg, uDark < 0.5 ? 0.86 : 0.8), det);
    // A gap: just the outline of the symbol.
    if (sh == 5) { float bw = max(0.2 * R, 1.6 * D); bandMask = smoothstep(-bw - aa, -bw + aa, sd); }
  } else if (sh == 2) {
    vec2 b = vec2(0.70, 0.92) * R; float cr = 0.16 * R;
    vec2 d = abs(p) - b + cr;
    sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - cr;
    col = c * mix(1.0, 0.90 + 0.14 * (p.y / R * 0.5 + 0.5), shade);
    if (uDark < 0.5) col = mix(col, uSheetEdge, smoothstep(-1.6 * D, -0.7 * D, sd));
  } else if (sh == 3) {
    sd = (abs(p.x) + abs(p.y) - 0.98 * R) * 0.7071;
    col = c * mix(1.0, p.y > 0.0 ? 1.06 : 0.9, shade);
    if (uDark < 0.5) col = mix(col, c * 0.7, smoothstep(-1.5 * D, -0.6 * D, sd));
  } else if (sh == 1 || sh == 4 || sh == 5) {
    sd = rr - R;
    float bw = max(0.30 * R, 1.6 * D);
    bandMask = smoothstep(R - bw - aa, R - bw + aa, rr);
    if (sh == 4) { float ang = atan(p.y, p.x) / 6.28318 + 0.5; bandMask *= step(0.4, fract(ang * 14.0)); }
    vec3 ringCol = c * mix(1.0, 0.92 + 0.12 * (p.y / R), shade);
    vec3 fillIn = mixSeen(c, bg, 0.62);
    col = mix(fillIn, ringCol, bandMask);
    // What the group holds, small inside its ring.
    if (hasIc > 0.5 && sh != 5) {
      float a2 = (1.0 - smoothstep(-aa, aa, icSd)) * smoothstep(5.0 * D, 9.0 * D, R) * (1.0 - bandMask);
      vec3 symC = c * mix(1.0, 0.9 + 0.16 * (p.y / R), shade);
      symC = mix(symC, fillIn, icCut * smoothstep(12.0 * D, 20.0 * D, 2.0 * R * icK));
      col = mix(col, symC, a2);
    }
  } else {
    sd = rr - R;
    vec2 n2 = p / R;
    float z = sqrt(max(0.0, 1.0 - dot(n2, n2)));
    vec3 N = vec3(n2, z);
    float lam = max(dot(N, uLightDir), 0.0);
    vec3 H = normalize(uLightDir + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(N, H), 0.0), 24.0) * (uDark > 0.5 ? 0.12 : 0.07);
    vec3 shaded = c * (0.64 + 0.46 * lam) + spec;
    if (uDark > 0.5) shaded += 0.12 * pow(1.0 - z, 2.2) * mix(c, vec3(1.0), 0.4);
    else shaded = mix(shaded, c * 0.62, smoothstep(R - 1.7 * D, R - 0.3 * D, rr));
    col = mix(c, shaded, shade);
  }
  float alpha = 1.0 - smoothstep(-aa, aa, sd);
  // A gap is a hollow ring: only its band is drawn.
  if (sh == 5) alpha *= bandMask;
  vec4 o = vec4(col, alpha);
  // Changed, in work, a draft: a small dot on the north-east edge.
  if (lit > 0.5) {
    vec2 pc = vec2(0.7071, 0.7071) * R;
    float pr = 3.0 * D;
    float dd = length(p - pc);
    float rim = 1.0 - smoothstep(pr + 1.5 * D - aa, pr + 1.5 * D + aa, dd);
    float dotM = 1.0 - smoothstep(pr - aa, pr + aa, dd);
    if (lit > 1.5) dotM *= smoothstep(pr - 1.6 * D - aa, pr - 1.6 * D + aa, dd);
    o = over(o, vec4(uSurface, rim));
    o = over(o, vec4(vPip, dotM));
  }
  // A rim in the page's color round every point: lines, and a floor's
  // edge, stop short of it, so each symbol reads crisp on what's behind it.
  if (sh != 5) o = over(vec4(uDark < 0.5 ? uSurface : bg, (1.0 - smoothstep(2.0 * D - aa, 2.0 * D + aa, sd)) * vPadK.y), o);
  // On: a soft glow in its own color on the night map; on a light page no
  // glow (lesson 80), a crisp ring in its color instead.
  if (glw > 0.5) {
    if (uDark > 0.5) {
      float G = max(3.0 * D, 0.5 * vPadK.x * D - 1.0 * D);
      float h = 1.0 - smoothstep(0.0, G, max(0.0, rr - R));
      o = over(vec4(mix(c, vec3(1.0), 0.2), h * h * 0.6), o);
    } else {
      o = over(o, vec4(c * 0.82, band(rr, R + 2.5 * D, R + 4.0 * D, aa) * 0.95));
    }
  }
  // Watched: a dashed ring in the star's color.
  if (watch > 0.5) {
    float wr0 = R + 5.5 * D;
    float wa = atan(p.y, p.x) / 6.28318 + 0.5;
    o = over(o, vec4(uStar, band(rr, wr0, wr0 + 2.0 * D, aa) * step(0.38, fract(wa * 12.0))));
  }
  float mode = vSel.x;
  float st = vSel.y;
  if (mode > 0.5 && mode < 1.5) {
    // The pick: a thin gap, then a 2 px ring in the main color, drawn in
    // from further out.
    float off = (1.0 - st) * 0.6 * R;
    float g0 = R, g1 = R + 1.5 * D + off, r1 = g1 + 2.0 * D;
    o = over(o, vec4(bg, band(rr, g0, g1, aa) * st));
    vec3 rc = uSel;
    if (uGuard > 0.5) rc = rr < g1 + 1.0 * D ? uSel : uInk;
    o = over(o, vec4(rc, band(rr, g1, r1, aa) * st));
  } else if (mode > 1.5 && mode < 2.5) {
    o = over(o, vec4(uHover, band(rr, R + 1.0 * D, R + 2.5 * D, aa) * 0.9));
  } else if (mode > 2.5) {
    // Find: a gap in the page's color, then a firm ring in ink, both sized
    // to the point and drawn in from further out. On a dark map a soft
    // light round it too; on a light page none (lesson 80).
    float gw = clamp(0.14 * R, 1.25 * D, 2.5 * D), rw = clamp(0.16 * R, 1.5 * D, 2.5 * D);
    float off = (1.0 - st) * 0.5 * R;
    float f0 = R + gw + off, f1 = f0 + rw;
    if (uDark > 0.5) {
      float hl = 1.0 - smoothstep(f1, f1 + 5.0 * D, rr);
      o = over(vec4(uFind, hl * hl * 0.22 * st), o);
    }
    o = over(o, vec4(bg, band(rr, R, f0, aa) * st));
    o = over(o, vec4(uFind, band(rr, f0, f1, aa) * st));
  }
  // All but gone ("Only this", arriving, leaving): see-through too, so
  // it doesn't print a pale dot on a floor's band.
  o.a *= smoothstep(0.0, 0.25, vPadK.y);
  if (o.a < 0.02) discard;
  vec3 fin = mixSeen(o.rgb, bg, 1.0 - vPadK.y);
  #ifdef USE_FOG
    fin = mixSeen(fin, bg, smoothstep(fogNear, fogFar, vFogDepth));
  #endif
  diffuseColor = vec4(fin, o.a * opacity);
}`)
      .replace("#include <fog_fragment>", "");
  };
  mat.needsUpdate = true;
}

/** Links you follow (the way down to a pick or to Find's matches, a pick's
 *  own links and its ties, the line under the pointer): a firm line a few
 *  px wide with a thin edge in the page's color, so it reads clear of the
 *  hairlines behind it. Drawn in screen space: the same width near and
 *  far, never a thick line in the distance. Each one can draw in from its
 *  start (aW.y). */
function ribbonMaterial(THREE: Three, U: { uRes: { value: unknown }; uDpr: { value: unknown } }) {
  return new THREE.ShaderMaterial({
    uniforms: { uRes: U.uRes, uDpr: U.uDpr, uEdge: { value: new THREE.Vector3(1, 1, 1) }, uEdgeA: { value: 0.92 } },
    transparent: true, depthWrite: false, depthTest: true,
    vertexShader: `
attribute vec3 aA; attribute vec3 aB; attribute vec4 aCol; attribute vec2 aW;
uniform vec2 uRes; uniform float uDpr;
varying vec4 vCol; varying float vX; varying float vCore; varying float vHalf;
void main() {
  vCol = aCol;
  vec4 a = modelViewMatrix * vec4(aA, 1.0);
  vec4 b = modelViewMatrix * vec4(aB, 1.0);
  b = mix(a, b, aW.y);
  float nz = -2.0;
  if ((a.z > nz && b.z > nz) || aW.y <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vCol.a = 0.0; vX = 0.0; vCore = 0.0; vHalf = 1.0; return; }
  if (a.z > nz) a = mix(a, b, (a.z - nz) / (a.z - b.z));
  if (b.z > nz) b = mix(b, a, (b.z - nz) / (b.z - a.z));
  vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
  vec2 sa = ca.xy / ca.w * 0.5 * uRes, sb = cb.xy / cb.w * 0.5 * uRes;
  vec2 d = sb - sa;
  float len = length(d);
  vec2 dir = len > 0.001 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  vCore = aW.x * 0.5 * uDpr;
  vHalf = vCore + 1.5 * uDpr + 1.0;
  bool head = position.x > 0.5;
  vec4 c = head ? cb : ca;
  vec2 sp = (head ? sb : sa) + nrm * position.y * vHalf + dir * (head ? 1.0 : -1.0) * vCore;
  vX = position.y * vHalf;
  gl_Position = vec4(sp / (0.5 * uRes) * c.w, c.z, c.w);
}`,
    fragmentShader: `
uniform vec3 uEdge; uniform float uEdgeA;
varying vec4 vCol; varying float vX; varying float vCore; varying float vHalf;
void main() {
  float r = abs(vX);
  float aa = 0.8;
  float core = 1.0 - smoothstep(vCore - aa, vCore + aa, r);
  float edge = (1.0 - smoothstep(vHalf - 1.0 - aa, vHalf - 1.0 + aa, r)) * uEdgeA;
  float a = core + edge * (1.0 - core);
  if (a * vCol.a < 0.01) discard;
  vec3 col = (vCol.rgb * core + uEdge * edge * (1.0 - core)) / max(a, 1e-4);
  gl_FragColor = vec4(col, a * vCol.a);
  #include <colorspace_fragment>
}`,
  });
}

/** The map's links: smooth lines as wide and as deep in color as what
 *  they carry, the strongest with a soft glow in their own color (owner,
 *  Dec 8: "the link lines should be easier to see and have a darker or
 *  glow or something showing when links are stronger than others"). */
function linkGlowMaterial(THREE: Three, U: { uRes: { value: unknown }; uDpr: { value: unknown } }) {
  return new THREE.ShaderMaterial({
    uniforms: { uRes: U.uRes, uDpr: U.uDpr },
    transparent: true, depthWrite: false, depthTest: true, fog: false,
    vertexShader: `
attribute vec3 aA; attribute vec3 aB; attribute vec4 aCol; attribute vec2 aW;
uniform vec2 uRes; uniform float uDpr;
varying vec4 vCol; varying float vX; varying float vCore; varying float vHalf; varying float vG;
void main() {
  vCol = aCol; vG = aW.y;
  vec4 a = modelViewMatrix * vec4(aA, 1.0);
  vec4 b = modelViewMatrix * vec4(aB, 1.0);
  float nz = -2.0;
  if ((a.z > nz && b.z > nz) || aCol.a <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vCol.a = 0.0; vX = 0.0; vCore = 0.0; vHalf = 1.0; return; }
  if (a.z > nz) a = mix(a, b, (a.z - nz) / (a.z - b.z));
  if (b.z > nz) b = mix(b, a, (b.z - nz) / (b.z - a.z));
  vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
  vec2 sa = ca.xy / ca.w * 0.5 * uRes, sb = cb.xy / cb.w * 0.5 * uRes;
  vec2 d = sb - sa;
  float len = length(d);
  vec2 dir = len > 0.001 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  vCore = aW.x * 0.5 * uDpr;
  vHalf = vCore + (1.0 + aW.y * 5.0) * uDpr + 1.0;
  bool head = position.x > 0.5;
  vec4 c = head ? cb : ca;
  vec2 sp = (head ? sb : sa) + nrm * position.y * vHalf;
  vX = position.y * vHalf;
  gl_Position = vec4(sp / (0.5 * uRes) * c.w, c.z, c.w);
}`,
    fragmentShader: `
uniform float uDpr;
varying vec4 vCol; varying float vX; varying float vCore; varying float vHalf; varying float vG;
void main() {
  float r = abs(vX);
  float aa = 0.75;
  float core = 1.0 - smoothstep(vCore - aa, vCore + aa, r);
  float glow = vG * 0.42 * exp(-pow(max(0.0, r - vCore) / (2.4 * uDpr), 2.0));
  float a = core + glow * (1.0 - core);
  if (a * vCol.a < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb, a * vCol.a);
  #include <colorspace_fragment>
}`,
  });
}

/** Per-instance alpha on a basic material (ripples, pulses, shadows). */
function withInstanceAlpha(mat: InstanceType<Three["MeshBasicMaterial"]>) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aAlpha; varying float vAlpha;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAlpha = aAlpha;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vAlpha;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vAlpha;");
  };
  mat.needsUpdate = true;
}

function canvasTexture(THREE: Three, size: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  draw(canvas.getContext("2d")!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
const dotTexture = (THREE: Three) => canvasTexture(THREE, 128, (ctx) => {
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.45, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
});
const ringTexture = (THREE: Three) => canvasTexture(THREE, 128, (ctx) => {
  ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.lineWidth = 5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
});
const groundTexture = (THREE: Three) => canvasTexture(THREE, 256, (ctx) => {
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.6, "rgba(255,255,255,0.7)"); g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
});

// ── The symbols' atlas ──────────────────────────────────────────────────
const ATLAS_COLS = 8, ATLAS_CELL = 192, ATLAS_GLYPH = 148;
/** A box blur, twice, so a sharp edge becomes a ramp the shader can cut
 *  crisply at any size (a cheap distance field). */
function soften(a: Float32Array, W: number, H: number, r: number) {
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += a[row + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) { t[row + x] = sum / n; sum += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += t[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) { a[y * W + x] = sum / n; sum += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x]; }
    }
  }
  return a;
}
/** Every symbol in one texture: green is the body, red its cut parts. */
function symbolAtlas(THREE: Three) {
  const rows = Math.ceil(ICONS.length / ATLAS_COLS);
  const W = ATLAS_COLS * ATLAS_CELL, H = rows * ATLAS_CELL, off = (ATLAS_CELL - ATLAS_GLYPH) / 2;
  const layer = (only?: "cut") => {
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ICONS.forEach((k, i) => drawSymbol(ctx, k, (i % ATLAS_COLS) * ATLAS_CELL + off, Math.floor(i / ATLAS_COLS) * ATLAS_CELL + off, ATLAS_GLYPH, "#fff", only ? "#fff" : null, only));
    const d = ctx.getImageData(0, 0, W, H).data;
    const a = new Float32Array(W * H);
    for (let j = 0; j < a.length; j++) a[j] = d[j * 4 + 3] / 255;
    return soften(a, W, H, 2);
  };
  const body = layer(), cut = layer("cut");
  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const octx = out.getContext("2d")!;
  const img = octx.createImageData(W, H);
  for (let j = 0; j < body.length; j++) { img.data[j * 4] = Math.round(cut[j] * 255); img.data[j * 4 + 1] = Math.round(body[j] * 255); img.data[j * 4 + 3] = 255; }
  octx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return { tex, cols: ATLAS_COLS, rows };
}
/** A point's symbol as the shader reads it: -1 none, the atlas index for a
 *  solid symbol, 32 more for one small inside a ring. */
function iconCode(role: MapRole, icon: MapIcon | null | undefined): number {
  const mode = ICON_MODE[role];
  const ic = icon ?? ROLE_ICON[role];
  if (!ic || mode === "none") return -1;
  return ICON_INDEX[ic] + (mode === "ring" ? 32 : 0);
}

/** A name on the map: ink text on a soft halo, drawn at the size it's
 *  shown. A point's name is the words alone: its symbol is right beside it,
 *  and a second small one in front of the name read as another thing
 *  (owner, Dec 15: "there are multiple icons"). Only a floor's name, which
 *  has no point of its own, carries its kind's small mark in front. */
function makeLabel(THREE: Three, text: string, tier: Tier, dark: boolean, mark: { color: string; shape: number; icon?: MapIcon | null; ring?: boolean } | null, muted = false) {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const { text: px, weight } = TIER[tier];
  const box = Math.round(px / 0.76);
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
  const font = `${weight} ${px}px ${family}`;
  const m = document.createElement("canvas").getContext("2d")!;
  m.font = font;
  const tw = Math.ceil(m.measureText(text).width);
  const glyph = mark ? Math.round(box * (mark.icon ? 0.66 : 0.5)) : 0;
  const pad = 4;
  const w = pad * 2 + (glyph ? glyph + 4 : 0) + tw, h = box;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  ctx.font = font;
  ctx.textBaseline = "middle";
  const tx = pad + (glyph ? glyph + 4 : 0);
  ctx.lineWidth = 4; ctx.lineJoin = "round";
  ctx.strokeStyle = dark ? "rgba(14,20,48,0.85)" : "rgba(255,255,255,0.92)";
  ctx.strokeText(text, tx, h / 2 + 0.5);
  ctx.fillStyle = muted ? (dark ? "#c3cad4" : "#4a5565") : dark ? "#f1f4f8" : "#161d28";
  ctx.fillText(text, tx, h / 2 + 0.5);
  if (mark && glyph && mark.icon && !mark.ring) {
    drawSymbol(ctx, mark.icon, pad, (h - glyph) / 2, glyph, mark.color, "erase");
  } else if (mark && glyph && mark.icon) {
    // A group: its ring, with what it holds small inside.
    const cx = pad + glyph / 2, cy = h / 2, r = glyph / 2;
    ctx.strokeStyle = mark.color; ctx.lineWidth = Math.max(1.4, glyph * 0.13);
    ctx.beginPath(); ctx.arc(cx, cy, r - ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke();
    const inner = glyph * 0.56;
    drawSymbol(ctx, mark.icon, cx - inner / 2, cy - inner / 2, inner, mark.color, null);
  } else if (mark && glyph) {
    const cx = pad + glyph / 2, cy = h / 2, r = glyph / 2;
    ctx.fillStyle = mark.color; ctx.strokeStyle = mark.color; ctx.lineWidth = Math.max(1.5, glyph * 0.18);
    ctx.beginPath();
    if (mark.shape === 2) { const ww = glyph * 0.74, hh = glyph; ctx.roundRect(cx - ww / 2, cy - hh / 2, ww, hh, glyph * 0.16); ctx.fill(); }
    else if (mark.shape === 3) { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); ctx.fill(); }
    else if (mark.shape === 1 || mark.shape === 4) { if (mark.shape === 4) ctx.setLineDash([glyph * 0.26, glyph * 0.18]); ctx.arc(cx, cy, r - ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    else { ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 10;
  Object.assign(sprite.userData, { w, h, glyph, pad });
  return sprite;
}

/** Per point, everything the frame needs that survives a rebuild. */
interface PointState {
  x: number; y: number; z: number;
  fx: number; fy: number; fz: number;
  tx: number; ty: number; tz: number;
  t0: number; delay: number; dur: number;
  mode: "rest" | "stay" | "enter" | "exit" | "build";
  scale0: number; fade0: number; fadeDur: number;
  /** Eased now: presence 0..1, brightness 0..1, size emphasis, pick ring. */
  fade: number; k: number; em: number; selT: number;
  /** Find's ring drawing in (0..1). */
  findT: number;
  /** Folded into its group for want of room on screen (0..1). */
  fold: number;
  kSince: number;
  // A point on its way out keeps how it looked.
  role: MapRole; level: number; px: number; color: [number, number, number]; icon: number;
}

/** A steady 0..1 from a string (the same point lands in the same place of
 *  the cloud every time). */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}

export default function SiteMap3D(props: SiteMapProps) {
  const { tone } = props;
  const light = tone === "light";
  const [hover, setHover] = React.useState<null | { x: number; y: number; r?: number; title: string; kind?: string; role?: MapRole; icon?: MapIcon | null; lines: string[]; hint?: string; flipX?: boolean; flipY?: boolean }>(null);
  const [linkCard, setLinkCard] = React.useState<{ x: number; y: number; a: GraphNode; b: GraphNode; why: string } | null>(null);
  const [ready, setReady] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const badgeEls = React.useRef(new Map<string, HTMLElement>());
  /** Find's matches off the view: a marker on each edge toward them. */
  const edgeEls = React.useRef<Array<HTMLButtonElement | null>>([null, null, null, null]);
  const frameFoundRef = React.useRef<() => void>(() => {});
  const live = React.useRef(props);
  live.current = props;
  const extra = React.useRef({ setHover, setLinkCard });
  extra.current = { setHover, setLinkCard };
  /** Something changed: draw for a while. */
  const wake = React.useRef<() => void>(() => {});
  React.useEffect(() => { wake.current(); });

  React.useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      let THREE: Three;
      try { THREE = await import("three"); } catch { if (!disposed) setFailed("The 3D map couldn't load. The full map has everything except depth."); return; }
      if (disposed) return;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, 1, 1, 60000);
      let renderer: InstanceType<Three["WebGLRenderer"]>;
      try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" }); }
      catch { if (!disposed) setFailed("This device doesn't support 3D drawing (WebGL). The full map works everywhere."); return; }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x000000, 0);
      mount.appendChild(renderer.domElement);
      const el = renderer.domElement;
      el.style.touchAction = "none";
      el.style.display = "block";
      el.style.outline = "none";

      const reducedQ = window.matchMedia?.("(prefers-reduced-motion: reduce)");
      let reduced = reducedQ?.matches ?? false;
      const onReduced = () => { reduced = reducedQ?.matches ?? false; wakeUp(); };
      reducedQ?.addEventListener?.("change", onReduced);
      const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      const TS = motionScale(window.location.search);
      let onScreen = true;
      const io = new IntersectionObserver((es) => { onScreen = es.some((x) => x.isIntersecting); if (onScreen) wakeUp(); }, { threshold: 0 });
      io.observe(mount);

      let wakeUntil = 0;
      const wakeUp = (ms = 600) => { wakeUntil = Math.max(wakeUntil, performance.now() + ms); };
      wake.current = () => wakeUp();

      // ── Uniforms shared by the point shader ────────────────────────────
      const atlas = symbolAtlas(THREE);
      const U = {
        uFocal: { value: 600 }, uBgLight: { value: new THREE.Vector3(1, 1, 1) }, uDark: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
        uSel: { value: new THREE.Vector3() }, uStar: { value: new THREE.Vector3() }, uInk: { value: new THREE.Vector3() }, uHover: { value: new THREE.Vector3() }, uFind: { value: new THREE.Vector3() },
        uSurface: { value: new THREE.Vector3(1, 1, 1) }, uLightDir: { value: new THREE.Vector3(0, 0, 1) }, uDpr: { value: 1 },
        uSheetEdge: { value: new THREE.Vector3() }, uGuard: { value: 0 },
        uAtlas: { value: atlas.tex }, uGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) }, uGlyph: { value: ATLAS_GLYPH / ATLAS_CELL }, uCell: { value: ATLAS_CELL },
      };
      const setV3 = (v: InstanceType<Three["Vector3"]>, c: [number, number, number]) => v.set(c[0], c[1], c[2]);

      // ── Points ──────────────────────────────────────────────────────────
      const nodeMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: true, fog: true });
      shapeShader(THREE, nodeMat, U);
      let nodeMesh: InstanceType<Three["InstancedMesh"]> | null = null;
      let cap = 0;
      let aIcon: Float32Array = new Float32Array(0);
      let aKind: Float32Array = new Float32Array(0), aSel: Float32Array = new Float32Array(0), aPadK: Float32Array = new Float32Array(0), aPip: Float32Array = new Float32Array(0), aColor: Float32Array = new Float32Array(0);
      const ensureCap = (n: number) => {
        if (n <= cap && nodeMesh) return;
        cap = Math.max(64, Math.ceil(n * 1.3));
        if (nodeMesh) { scene.remove(nodeMesh); nodeMesh.geometry.dispose(); nodeMesh.dispose(); }
        const geo = new THREE.PlaneGeometry(1, 1);
        aIcon = new Float32Array(cap).fill(-1);
        aKind = new Float32Array(cap); aSel = new Float32Array(cap * 2); aPadK = new Float32Array(cap * 2); aPip = new Float32Array(cap * 3); aColor = new Float32Array(cap * 3);
        geo.setAttribute("aKind", new THREE.InstancedBufferAttribute(aKind, 1));
        geo.setAttribute("aSel", new THREE.InstancedBufferAttribute(aSel, 2));
        geo.setAttribute("aPadK", new THREE.InstancedBufferAttribute(aPadK, 2));
        geo.setAttribute("aPip", new THREE.InstancedBufferAttribute(aPip, 3));
        geo.setAttribute("aIcon", new THREE.InstancedBufferAttribute(aIcon, 1));
        nodeMesh = new THREE.InstancedMesh(geo, nodeMat, cap);
        nodeMesh.instanceColor = new THREE.InstancedBufferAttribute(aColor, 3);
        nodeMesh.frustumCulled = false;
        nodeMesh.renderOrder = 1;
        nodeMesh.count = 0;
        scene.add(nodeMesh);
      };

      // ── Links (tree), ties across the tree, floors ─────────────────────
      const lineMat = () => new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: true });
      const linkGeo = new THREE.BufferGeometry();
      // The hairlines stay as the pointer's target (a link under the
      // pointer); what you see is drawn by the link ribbons below.
      const links = new THREE.LineSegments(linkGeo, lineMat());
      links.frustumCulled = false; links.renderOrder = 0;
      (links.material as InstanceType<Three["LineBasicMaterial"]>).visible = false;
      scene.add(links);
      const lnkGeo = new THREE.InstancedBufferGeometry();
      lnkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
      lnkGeo.setIndex([0, 1, 2, 2, 1, 3]);
      let lnkA = new Float32Array(0), lnkB = new Float32Array(0), lnkC = new Float32Array(0), lnkW = new Float32Array(0);
      const lnkMat = linkGlowMaterial(THREE, U);
      const lnks = new THREE.Mesh(lnkGeo, lnkMat);
      lnks.frustumCulled = false; lnks.renderOrder = 0;
      scene.add(lnks);
      /** How much each point's link to its parent carries, 0 to 1: the
       *  documents and equipment under it, against the biggest. */
      let linkS = new Float32Array(0);
      let linkPos = new Float32Array(0), linkCol = new Float32Array(0);
      /** The link each drawn segment belongs to (a header's trunk: none). */
      let drawnEdges: Array<GraphEdge | null> = [];
      // Links you follow: firm lines over the hairlines, under the points.
      const RIB_MAX = 6000;
      const ribGeo = new THREE.InstancedBufferGeometry();
      ribGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
      ribGeo.setIndex([0, 1, 2, 2, 1, 3]);
      const ribA = new Float32Array(RIB_MAX * 3), ribB = new Float32Array(RIB_MAX * 3), ribC = new Float32Array(RIB_MAX * 4), ribW = new Float32Array(RIB_MAX * 2);
      ribGeo.setAttribute("aA", new THREE.InstancedBufferAttribute(ribA, 3));
      ribGeo.setAttribute("aB", new THREE.InstancedBufferAttribute(ribB, 3));
      ribGeo.setAttribute("aCol", new THREE.InstancedBufferAttribute(ribC, 4));
      ribGeo.setAttribute("aW", new THREE.InstancedBufferAttribute(ribW, 2));
      ribGeo.instanceCount = 0;
      const ribMat = ribbonMaterial(THREE, U);
      const ribbons = new THREE.Mesh(ribGeo, ribMat);
      ribbons.frustumCulled = false; ribbons.renderOrder = 0.5;
      scene.add(ribbons);
      /** When the pick changed (its links draw in). */
      let ribSel = -1, ribSelT0 = 0;
      const floorGeo = new THREE.BufferGeometry();
      const floorLines = new THREE.LineSegments(floorGeo, lineMat());
      floorLines.frustumCulled = false; floorLines.renderOrder = -2;
      scene.add(floorLines);
      // Each floor is a deck in the color of what stands on it: a soft wash
      // that deepens toward its rim, so the levels read apart from any side.
      const deckGeo = new THREE.BufferGeometry();
      const deckMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
      const decks = new THREE.Mesh(deckGeo, deckMat);
      decks.frustumCulled = false; decks.renderOrder = -3;
      scene.add(decks);
      // The Ball's shell: clear in the middle, a soft edge all round, so the
      // shape reads as a ball from any side (owner, Dec 8: "this is not a
      // ball"). Only drawn while the map is a ball in one piece.
      const shellMat = new THREE.ShaderMaterial({
        uniforms: { uCol: { value: new THREE.Color() }, uA: { value: 0 } },
        vertexShader: "varying vec3 vN; varying vec3 vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }",
        fragmentShader: "uniform vec3 uCol; uniform float uA; varying vec3 vN; varying vec3 vV; void main() { float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(uCol, uA * (0.12 + 0.88 * pow(f, 2.6))); \n#include <colorspace_fragment>\n }",
        transparent: true, depthWrite: false,
      });
      const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 72, 36), shellMat);
      shell.frustumCulled = false; shell.renderOrder = -3; shell.visible = false;
      scene.add(shell);
      // The Ball's orb: a shell per floor round the site, in the floor's
      // color, clear in the middle with a soft edge, so the layers read as
      // rings round the site from any side (owner, Dec 8: "the ball still
      // isnt a orb with the site as an epicenter"). Pulled apart, each
      // area's segment of every shell slides out with it.
      const orbGroup = new THREE.Group();
      scene.add(orbGroup);
      const orbMats: Array<InstanceType<Three["ShaderMaterial"]>> = [];
      const orbA: number[] = [];

      // ── Ground, territories, contact shadows ───────────────────────────
      const groundTex = groundTexture(THREE);
      const groundMat = new THREE.MeshBasicMaterial({ map: groundTex, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
      const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 96), groundMat);
      ground.rotation.x = -Math.PI / 2; ground.renderOrder = -5;
      scene.add(ground);
      const terrGeo = new THREE.BufferGeometry();
      const terrMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
      const terr = new THREE.Mesh(terrGeo, terrMat);
      terr.renderOrder = -4; terr.frustumCulled = false;
      scene.add(terr);
      const terrLineGeo = new THREE.BufferGeometry();
      const terrLines = new THREE.LineSegments(terrLineGeo, lineMat());
      terrLines.renderOrder = -4; terrLines.frustumCulled = false;
      scene.add(terrLines);
      // A plot-plan grid on the ground: scale, and depth as you move in.
      const gridGeo = new THREE.BufferGeometry();
      const gridLines = new THREE.LineSegments(gridGeo, lineMat());
      gridLines.renderOrder = -5; gridLines.frustumCulled = false;
      scene.add(gridLines);
      const dot = dotTexture(THREE);
      const SHADOW_MAX = 96;
      const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      const shadowAlpha = new Float32Array(SHADOW_MAX);
      shadowGeo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(shadowAlpha, 1));
      const shadowMat = new THREE.MeshBasicMaterial({ map: dot, transparent: true, depthWrite: false, fog: true });
      withInstanceAlpha(shadowMat);
      const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, SHADOW_MAX);
      shadows.frustumCulled = false; shadows.renderOrder = -3; shadows.count = 0;
      scene.add(shadows);

      // ── Ripples and the trace pulse ────────────────────────────────────
      const ringTex = ringTexture(THREE);
      const RIP_MAX = 48;
      const ripGeo = new THREE.PlaneGeometry(1, 1);
      const ripAlpha = new Float32Array(RIP_MAX);
      ripGeo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(ripAlpha, 1));
      const ripMat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, fog: false });
      withInstanceAlpha(ripMat);
      const ripples = new THREE.InstancedMesh(ripGeo, ripMat, RIP_MAX);
      ripples.frustumCulled = false; ripples.renderOrder = 2; ripples.count = 0;
      ripples.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(RIP_MAX * 3), 3);
      scene.add(ripples);
      const pulseGeo = new THREE.PlaneGeometry(1, 1);
      const pulseAlpha = new Float32Array(2);
      pulseGeo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(pulseAlpha, 1));
      const pulseMat = new THREE.MeshBasicMaterial({ map: dot, transparent: true, depthWrite: false, depthTest: false, fog: false });
      withInstanceAlpha(pulseMat);
      const pulse = new THREE.InstancedMesh(pulseGeo, pulseMat, 2);
      pulse.frustumCulled = false; pulse.renderOrder = 3; pulse.count = 0;
      pulse.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(6), 3);
      scene.add(pulse);
      // Lights that run: the team's work arriving down its branch, and the
      // flow along a pick's links into it.
      const SPARK_MAX = 160;
      const sparkGeo = new THREE.PlaneGeometry(1, 1);
      const sparkAlpha = new Float32Array(SPARK_MAX);
      sparkGeo.setAttribute("aAlpha", new THREE.InstancedBufferAttribute(sparkAlpha, 1));
      const sparkMat = new THREE.MeshBasicMaterial({ map: dot, transparent: true, depthWrite: false, depthTest: false, fog: false });
      withInstanceAlpha(sparkMat);
      const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_MAX);
      sparkMesh.frustumCulled = false; sparkMesh.renderOrder = 3; sparkMesh.count = 0;
      sparkMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SPARK_MAX * 3), 3);
      scene.add(sparkMesh);
      type Arrival = { path: number[]; t0: number; dur: number; land: number };
      let arrivals: Arrival[] = [];
      let arrivalKey = "";
      let flowKey = "", flowT0 = 0;
      let flowEnds: Array<{ i: number; arc: boolean }> = [];
      // HTML pinned to points (faces): found in the map's box, kept over
      // their point.
      let pinEls: HTMLElement[] = [];
      let pinW: Array<[number, number]> = [];
      let pinsAt = -1e9;

      // ── Labels ──────────────────────────────────────────────────────────
      const labelLayer = new THREE.Group();
      scene.add(labelLayer);
      type LabelEntry = { sprite: InstanceType<Three["Sprite"]>; key: string; alpha: number; used: number; shownAt: number;
        /** The spot round its point it is drawn on, and how far along its move there it is (1: there). */
        side: number; mix: number;
        /** Where that move began and where it was drawn last, from its point's middle in px (x right, y up). */
        fx: number; fy: number; ox: number; oy: number;
        /** Its point's ring as the name follows it: it eases out as the ring draws in. */
        ring: number };
      const labels = new Map<string, LabelEntry>();
      const LABEL_LRU = coarse ? 120 : 240;
      const dropLabel = (id: string) => { const e = labels.get(id); if (!e) return; labelLayer.remove(e.sprite); e.sprite.material.map?.dispose(); e.sprite.material.dispose(); labels.delete(id); };

      // ── Scratch ─────────────────────────────────────────────────────────
      const m4 = new THREE.Matrix4();
      const qId = new THREE.Quaternion();
      const vPos = new THREE.Vector3(), vScale = new THREE.Vector3(), vTmp = new THREE.Vector3(), upVec = new THREE.Vector3(), rightVec = new THREE.Vector3();
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const plane = new THREE.Plane();
      const hit = new THREE.Vector3();
      const camDir = new THREE.Vector3();
      const camFwd = new THREE.Vector3();

      // ── Camera rig ─────────────────────────────────────────────────────
      const target = new THREE.Vector3();
      const sph = { radius: 2400, theta: 0.7, phi: 1.15 };
      const want = { radius: 2400, theta: 0.7, phi: 1.15, tx: 0, ty: 0, tz: 0 };
      // A drag turns it any way: round and round, and over the top or under
      // the ground and back, with no stop on any axis. The camera's up
      // follows the turn, so going over the top never snaps or rolls.
      // Flying to a thing comes back upright: from straight down (a plot
      // plan) to eye level.
      const PHI_MIN = 0.3, PHI_MAX = 1.52;
      const TAU = Math.PI * 2;
      /** The same tilt, as near as it can be to `near` (whole turns apart). */
      const phiNear = (ph: number, near: number) => ph + TAU * Math.round((near - ph) / TAU);
      /** The tilt as an upright view: straight down to eye level. */
      const upright = (ph: number) => {
        const p = phiNear(ph, 0);                 // -π..π; below 0 is over the top
        return Math.min(PHI_MAX, Math.max(PHI_MIN, Math.abs(p)));
      };
      const MIN_R = 18;
      let fit = { radius: 2400, tx: 0, ty: 0, tz: 0 };
      let flight: null | { t0: number; dur: number; ez: (t: number) => number; lift: number; a: { r: number; th: number; ph: number; x: number; y: number; z: number }; b: { r: number; th: number; ph: number; x: number; y: number; z: number } } = null;
      let lastInput = performance.now();
      /** When you last moved the camera yourself (or a pick flew it). */
      let movedAt = 0;
      let dragging = false;
      let idleTurned = 0;
      /** Last frame the slow turn moved the map. */
      let spinAt = 0;
      /** Play: the last frame something held the turn (the pointer on a
       *  thing or a line, a pick, a Find trace, a drag, a view change). */
      let heldAt = 0, spinSeen = live.current.spin ?? 0;
      const playOn = () => live.current.play === true && live.current.motion !== false && !reduced;
      /** Map units per screen px at the whole view, when the floors were
       *  last built: their colored edge keeps a lane clear of the things. */
      let floorPerPx = 0;
      let lastAway = false, awayCheck = 0;
      const applyCamera = () => {
        const sp = Math.sin(sph.phi), cp = Math.cos(sph.phi), st = Math.sin(sph.theta), ct = Math.cos(sph.theta);
        camera.position.set(target.x + sph.radius * sp * st, target.y + sph.radius * cp, target.z + sph.radius * sp * ct);
        // Up is the way the tilt moves, so it is always square to the view
        // and turns smoothly past straight down and straight up.
        camera.up.set(-cp * st, sp, -cp * ct);
        camera.lookAt(target);
        camera.updateMatrixWorld();
      };
      const startFlight = (b: { r: number; th: number; ph: number; x: number; y: number; z: number }, dur?: number, ez = ease.inOut) => {
        const a = { r: sph.radius, th: sph.theta, ph: sph.phi, x: target.x, y: target.y, z: target.z };
        // The shorter way round, for the turn and the tilt.
        let th = b.th;
        while (th - a.th > Math.PI) th -= Math.PI * 2;
        while (th - a.th < -Math.PI) th += Math.PI * 2;
        const to = { ...b, th, ph: phiNear(b.ph, a.ph) };
        const viewW = 2 * Math.max(a.r, to.r) * Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.5, camera.aspect);
        const pan = Math.hypot(to.x - a.x, to.y - a.y, to.z - a.z) / Math.max(1, viewW);
        if (reduced) { Object.assign(want, { radius: to.r, theta: to.th, phi: to.ph, tx: to.x, ty: to.y, tz: to.z }); sph.radius = to.r; sph.theta = to.th; sph.phi = to.ph; target.set(to.x, to.y, to.z); flight = null; return; }
        flight = { t0: performance.now(), dur: (dur ?? flightLength(a.r, to.r, pan)) * TS, ez, lift: flightLift(pan), a, b: to };
        wakeUp();
      };
      const cancelFlight = () => {
        if (!flight) return;
        flight = null;
        Object.assign(want, { radius: sph.radius, theta: sph.theta, phi: sph.phi, tx: target.x, ty: target.y, tz: target.z });
      };

      // ── Sizing ─────────────────────────────────────────────────────────
      let W = 1, H = 1, dpr = 1;
      const resize = () => {
        const r = mount.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        W = r.width; H = r.height;
        dpr = Math.min(2, window.devicePixelRatio || 1);
        renderer.setPixelRatio(dpr);
        renderer.setSize(W, H);
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        U.uRes.value.set(W * dpr, H * dpr);
        U.uDpr.value = dpr;
        wakeUp();
      };
      // Controls drawn over the map (marked data-map-overlay by the page):
      // names keep clear of them and the frame leaves room under them.
      let overlayRects: Array<[number, number, number, number]> = [];
      let overlaysAt = 0;
      const readOverlays = () => {
        overlaysAt = performance.now();
        const host = mount.parentElement;
        if (!host) return;
        const mr = mount.getBoundingClientRect();
        overlayRects = [...host.querySelectorAll<HTMLElement>("[data-map-overlay]")]
          .map((e) => { const r = e.getBoundingClientRect(); return [r.left - mr.left, r.top - mr.top, r.right - mr.left, r.bottom - mr.top] as [number, number, number, number]; })
          .filter((r) => r[2] - r[0] > 1 && r[3] - r[1] > 1);
      };
      resize();
      readOverlays();
      const ro = new ResizeObserver(() => { resize(); readOverlays(); });
      ro.observe(mount);
      const focalCss = () => H / (2 * Math.tan((camera.fov * Math.PI) / 360));

      // ── The current layout, by index ───────────────────────────────────
      let ids: string[] = [];
      let idx = new Map<string, number>();
      let infoArr: Array<GlobeInfo | undefined> = [];
      let nodeArr: GraphNode[] = [];
      let parentIdx: Int32Array = new Int32Array(0);
      let builtGlobe: unknown = null;
      const st = new Map<string, PointState>();
      let exits: PointState[] = [];
      let exitIds: string[] = [];
      let builtOnce = false;
      let buildEnd = 0;
      let groundFade = 1, groundFade0 = 0;
      let maxLevel = 0;
      // Screen positions of what's drawn, for picking, labels and badges.
      let sx = new Float32Array(0), sy = new Float32Array(0), sr = new Float32Array(0), sd = new Float32Array(0), sk = new Float32Array(0);
      /** How far past its symbol a point's ring reaches (the pick's, Find's, a lit
       *  or watched point's): a name keeps clear of the ring as well. */
      let sRing = new Float32Array(0);
      /** Its radius as the names see it: without the pointer's part, so
       *  pointing at a thing (or at a kind in the count line) never moves a
       *  name. And whether its symbol is solid (measured as a square). */
      let sNm = new Float32Array(0), solidArr = new Uint8Array(0);
      /** On screen last frame, folded or not; the radius it may have there
       *  (room to its neighbours); folded for want of that room; a group
       *  standing in for a match folded into it. */
      const dbgOn = /[?&]mapdebug/.test(window.location.search);
      let dbgFoldLinks = 0, dbgFlips = 0;
      const dbgFlipBy = new Map<number, number>();
      let sOn = new Uint8Array(0), sCap = new Float32Array(0), sWant = new Float32Array(0), sRest = new Float32Array(0), foldTo = new Uint8Array(0), standIn = new Uint8Array(0);
      /** Each point's size at the view's distance: its floor's. */
      let basePx = new Float32Array(0);
      /** Where each point is laid out, the floor's flat directions taken at
       *  half (a ring on a floor reads about half as deep as it is wide
       *  from the usual view). Fixed for a layout: the map turns without
       *  changing it, so what stands at one angle stands at every angle
       *  (owner, Dec 8: "certain angles makes things dissapeaar"); only
       *  coming closer or pulling back opens or folds. */
      let place3 = new Float32Array(0);
      /** Points in the order they claim room: a group before what it
       *  holds, the fuller of two neighbours first. */
      let treeOrder = new Int32Array(0);
      /** How much more room a point needs in this shape (a ball's near and
       *  far sides share the screen). */
      let roomK = 1;
      /** Debug: what kept each folded point folded (-1: its group). */
      let foldBy = new Int32Array(0);
      /** The picked group's island (what it gathered round it): all of it
       *  stands, sharing the room it has, so every piece shows (owner,
       *  Dec 9: "thats not even close to all the equipment"). */
      let islandArr = new Uint8Array(0);
      /** The island is a unit laid out by its process flow (Beta): a trace
       *  runs on it from where the flow comes in down the line, splitting where the
       *  flow splits and joining where it joins, and each piece lights as
       *  the trace reaches it (owner, Dec 9: "i want it on my graph and i
       *  want to see the animation of where it travels from the first
       *  pump"). Its tree lines step back: the flow is the picture there. */
      let flowIsle: FlowIsland | null = null;
      /** `via`: its corners, each from where its piece `a` stands (the
       *  island moves as it opens and the floors pull apart, so the corners
       *  go where the piece goes). */
      let fLines: Array<{ key: string; ia: number; ib: number; via: ReadonlyArray<readonly number[]>; c: [number, number, number] | null; checked: boolean; joined: boolean; gap?: number; shut?: boolean }> = [];
      /** On the flow with no open line (only a closed one, or none read):
       *  never reached by a trace, drawn at a steady half tone. */
      let fStill = new Uint8Array(0);
      /** A carried line's two tips, each named for the other end ("to E-101",
       *  "from P-101"), the way a flow sheet carries a line it can't run
       *  across without crossing another. */
      let fTips: Array<{ key: string; at: readonly number[]; text: string; of: number }> = [];
      /** Lines with one the other way between the same two pieces. */
      let fBoth = new Set<string>();  // `at`: from where piece `of` stands
      /** On the flow (1), and when the trace reaches each point, in steps. */
      let fOn = new Uint8Array(0), fLit = new Float32Array(0);
      /** Lines at each point on the flow: a busy piece's name goes first. */
      let fDeg = new Uint8Array(0);
      /** The color the trace arrives at each point in. */
      let fArrC: Array<readonly number[] | null> = [];
      let fTimes: TraceTimes | null = null, fFromKey = "", fT0 = 0, fHeld: number | null = null, fNowKey = "";
      /** What has rippled this run (pieces lit, lines joined). */
      let fFired = new Set<string>();
      /** Where the trace is now (steps; -1: no flow), and how much of the
       *  run still shows (0 as it fades before it starts again). */
      let fT = -1, fShow = 1;
      /** Each trace head this frame, for its light: where, color, and its
       *  tail (points back along the line). */
      let fHeads: Array<{ p: number[]; c: readonly number[]; tail: number[][] }> = [];
      let dbgFlowRibs = 0;
      /** Closed inside its group (Collapsed): it is not drawn at all, and
       *  the group's name says how many it holds. Never a few of a group
       *  shown as if that were all of it (owner, Dec 9: "you should just
       *  show none under it until i click on [it] not lie and show a
       *  couple like only a couple exist"). */
      let shutArr = new Uint8Array(0);
      /** Asked for while Collapsed (a Find match, Only this): stands at its floor's size, so all of what you asked for fits. */
      let askArr = new Uint8Array(0);
      /** Expanded: each point's floor (its level and kind), and how small
       *  that floor is drawn from here so all of it fits: one size per
       *  floor, never a few big and the rest dots. */
      let floorOf = new Int32Array(0), floorN = 0;
      /** The room among what you asked for while Collapsed, per floor (the
       *  same measure as floorRoom, among those alone), kept until what you
       *  asked for changes. */
      let askRoom = new Float32Array(0), askPx = new Float32Array(0), askSig = "";
      let floorRoom = new Float32Array(0), floorPx = new Float32Array(0);
      const foldBig: number[] = [];

      const dark = () => live.current.tone !== "light";
      // A point's own color: a pump in the pump's color, an exchanger in the
      // exchanger's (graphTheme EQUIP); anything else in its kind's.
      // Each kind-and-symbol pair gets a number once (rebuild gives every
      // point its pair's number), so the frame loop finds a color by number
      // and builds no text to look it up. Number 0 is a plain document.
      const markIds = new Map<string, number>([["document|", 0]]);
      const markKinds: Array<[MapRole, string | null]> = [["document", null]];
      let markOf = new Int32Array(0);
      const markRgb: { light: Array<[number, number, number] | undefined>; dark: Array<[number, number, number] | undefined> } = { light: [], dark: [] };
      const pointRgb = (i: number, dk: boolean): [number, number, number] => {
        const k = markOf[i] ?? 0, m = dk ? markRgb.dark : markRgb.light;
        let c = m[k];
        if (!c) { const [role, icon] = markKinds[k]; c = hexLin(markHex(role, icon, dk)); m[k] = c; }
        return c;
      };

      const rebuild = () => {
        const g = live.current.globe;
        if (g === builtGlobe) return;
        builtGlobe = g;
        const now = performance.now();
        const oldInfo = new Map<string, GlobeInfo | undefined>(ids.map((id, i) => [id, infoArr[i]]));
        const prev = new Set(ids);
        ids = g.nodes.map((n) => n.id);
        nodeArr = g.nodes;
        nameText = g.nodes.map((nd) => nd.label.slice(0, 44));
        idx = new Map(ids.map((id, i) => [id, i]));
        infoArr = ids.map((id) => g.info.get(id));
        // Each point's color number (pointRgb reads it).
        markOf = new Int32Array(ids.length);
        for (let i = 0; i < ids.length; i++) {
          const inf = infoArr[i];
          const role: MapRole = inf?.role ?? "document", icon: string | null = inf?.icon ?? null;
          const key = `${role}|${icon ?? ""}`;
          let k = markIds.get(key);
          if (k === undefined) { k = markKinds.length; markIds.set(key, k); markKinds.push([role, icon]); }
          markOf[i] = k;
        }
        parentIdx = new Int32Array(ids.length);
        maxLevel = 0;
        ids.forEach((id, i) => { const p = infoArr[i]?.parentId; parentIdx[i] = p ? idx.get(p) ?? -1 : -1; maxLevel = Math.max(maxLevel, infoArr[i]?.level ?? 0); });
        ensureCap(ids.length + 64);
        // One size per floor: the size of what most of the floor holds
        // (the first floor, the site's own ring, a little bigger); the
        // documents and their groups each one size wherever they hang.
        {
          const floorRole = new Map<number, MapRole>(g.floors.map((f) => [f.level, f.role]));
          basePx = new Float32Array(ids.length);
          ids.forEach((id, i) => {
            const inf = infoArr[i];
            const role: MapRole = inf?.role ?? "document";
            const doc = role === "document" || role === "docgroup" || role === "folder";
            const lvl = inf?.level ?? 0;
            let b = SIZE[doc || lvl <= 0 ? role : floorRole.get(lvl) ?? role];
            const isRoot = !!inf && (inf.parentId === HUB || (inf.parentId === null && role !== "site"));
            if (isRoot && !doc) b *= 1.12;
            basePx[i] = b;
          });
          const load = (i: number) => { const inf = infoArr[i]; return inf ? 1 + (inf.docs ?? 0) + 3 * (inf.equipment ?? 0) + (inf.role === "asset" ? 3 : 0) : 1; };
          let most = 1;
          ids.forEach((_, i) => { if (parentIdx[i] >= 0) most = Math.max(most, load(i)); });
          linkS = new Float32Array(ids.length);
          ids.forEach((_, i) => { linkS[i] = Math.min(1, Math.log(load(i)) / Math.log(Math.max(2, most))); });
        }
        depthOf = new Float32Array(ids.length); viewZ = new Float32Array(ids.length);
        sx = new Float32Array(ids.length); sy = new Float32Array(ids.length); sr = new Float32Array(ids.length); sd = new Float32Array(ids.length); sk = new Float32Array(ids.length); sRing = new Float32Array(ids.length); sNm = new Float32Array(ids.length);
        solidArr = Uint8Array.from(infoArr, (inf) => (ICON_MODE[inf?.role ?? "document"] === "solid" ? 1 : 0));
        sOn = new Uint8Array(ids.length); sCap = new Float32Array(ids.length).fill(1e6); sWant = new Float32Array(ids.length); sRest = new Float32Array(ids.length); foldTo = new Uint8Array(ids.length); standIn = new Uint8Array(ids.length);
        // Where each point claims room, and the order it claims it in (a
        // group before what it holds).
        {
          place3 = new Float32Array(ids.length * 3);
          foldBy = new Int32Array(ids.length).fill(-1);
          const island = (g as { island?: Set<string> }).island;
          islandArr = new Uint8Array(ids.length);
          shutArr = new Uint8Array(ids.length);
          askArr = new Uint8Array(ids.length); askSig = "";
          {
            const fk = new Map<string, number>();
            floorOf = new Int32Array(ids.length);
            ids.forEach((_, i) => {
              const key = `${infoArr[i]?.level ?? 0}:${infoArr[i]?.role ?? "document"}`;
              let f = fk.get(key);
              if (f === undefined) { f = fk.size; fk.set(key, f); }
              floorOf[i] = f;
            });
            floorN = fk.size;
            floorRoom = new Float32Array(floorN);
            floorPx = new Float32Array(floorN).fill(-1);
          }
          if (island) ids.forEach((id, i) => { if (island.has(id)) islandArr[i] = 1; });
          flowIsle = island ? (g as { flowIsland?: FlowIsland }).flowIsland ?? null : null;
          fLines = []; fTips = []; fBoth = new Set(); fOn = new Uint8Array(ids.length); fStill = new Uint8Array(ids.length); fDeg = new Uint8Array(ids.length); fLit = new Float32Array(ids.length).fill(Infinity); fArrC = []; fTimes = null; fFromKey = "";
          if (flowIsle) {
            const from = (id: string, p: readonly number[]) => { const o = g.pos[id] ?? [0, 0, 0]; return [p[0] - o[0], p[1] - o[1], p[2] - o[2]]; };
            for (const l of flowIsle.lines) {
              const ia = idx.get(l.a), ib = idx.get(l.b);
              if (ia === undefined || ib === undefined || ia === ib) continue;
              // Black on the drawing is the page's ink here.
              const c = l.color && !/^#0{6}$/i.test(l.color) ? hexLin(l.color) : null;
              fLines.push({ key: l.key, ia, ib, via: l.via.map((p) => from(l.a, p)), c, checked: l.checked, joined: l.undirected, gap: l.gap, ...(l.shut ? { shut: true } : {}) });
              if (!l.shut) { fDeg[ia] = Math.min(255, fDeg[ia] + 1); fDeg[ib] = Math.min(255, fDeg[ib] + 1); }
            }
            const keys = new Set(fLines.map((l) => l.key));
            for (const l of flowIsle.lines) if (keys.has(`${l.b}>${l.a}`)) fBoth.add(l.key);
            // A pump and its spare are named together ("to P-101/P-101A").
            const pairOf = new Map<string, string[]>();
            for (const p of flowIsle.layout.pairs) for (const id of p) pairOf.set(id, p);
            const tagOf = (id: string) => { const i = idx.get(id); return i === undefined ? id : g.nodes[i].label.replace(/ · [\d,]+ docs?$/, ""); };
            const nameOf = (id: string) => (pairOf.get(id) ?? [id]).map(tagOf).join("/");
            const tipSeen = new Set<string>();
            for (const l of flowIsle.lines) {
              if (l.gap === undefined) continue;
              const ta = l.via[l.gap - 1], tb = l.via[l.gap], ia = idx.get(l.a), ib = idx.get(l.b);
              if (!ta || !tb || ia === undefined || ib === undefined) continue;
              // Where the line goes outside the unit: a note says the way
              // itself ("PRODUCT TO STORAGE"); a piece elsewhere by its tag.
              const way = (id: string, w: "to" | "from") => {
                if (!id.startsWith("end:")) return `${w} ${nameOf(id)}`;
                const t = tagOf(id);
                return /\b(TO|FROM|FM)\b/i.test(t) ? t : `${w} ${t.split(" · ")[0]}`;
              };
              for (const [p, text, of, id] of [[ta, way(l.b, "to"), ia, l.a], [tb, way(l.a, "from"), ib, l.b]] as const) {
                const k = `${text}|${Math.round(p[0])}|${Math.round(p[1])}|${Math.round(p[2])}`;
                if (tipSeen.has(k)) continue;
                tipSeen.add(k);
                fTips.push({ key: k, at: from(id, p), text, of });
              }
            }
            for (const id of flowIsle.layout.at.keys()) { const i = idx.get(id); if (i !== undefined) { fOn[i] = 1; fStill[i] = 1; } }
            for (const l of fLines) if (!l.shut) { fStill[l.ia] = 0; fStill[l.ib] = 0; }
            if (!fLines.length) flowIsle = null;
          }
          // A ball's near and far sides share the same disc on screen: it
          // takes its room whole, and more of it.
          const ball = !!(g.orb || g.shell);
          roomK = ball ? 1.5 : 1;
          // A floor's room is measured on the floor as it's laid out, not
          // halved for the usual tilt: halved, every piece was drawn a few
          // pixels across (owner, Dec 9, again: the icons are "too ...
          // small"). Seen at a tilt, a neighbour behind sits partly behind
          // the nearer one, as real things do: the nearer is drawn in front
          // and the one behind steps back (Seen behind another).
          ids.forEach((id, i) => {
            const q = g.pos[id] ?? [0, 0, 0];
            place3[i * 3] = q[0]; place3[i * 3 + 1] = q[1]; place3[i * 3 + 2] = q[2];
          });
          // Expanded: how close each floor's points sit to each other, laid
          // out (so the size never changes as the map turns, only as you
          // come closer).
          // A floor is as tight as its tightest few (the 5th of a hundred),
          // so one odd pair doesn't shrink the whole floor.
          {
            const CELL = 120, near = new Float32Array(ids.length).fill(1e9), grid = new Map<number, number[]>();
            const key = (x: number, y: number, z: number) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
            ids.forEach((_, i) => { const k = key(Math.floor(place3[i * 3] / CELL), Math.floor(place3[i * 3 + 1] / CELL), Math.floor(place3[i * 3 + 2] / CELL)); const c = grid.get(k); if (c) c.push(i); else grid.set(k, [i]); });
            ids.forEach((_, i) => {
              const x = place3[i * 3], y = place3[i * 3 + 1], z = place3[i * 3 + 2];
              const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL);
              let best = 1e18;
              for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) for (let c = cz - 1; c <= cz + 1; c++) {
                for (const j of grid.get(key(a, b, c)) ?? []) {
                  if (j === i || floorOf[j] !== floorOf[i]) continue;
                  const d = (place3[j * 3] - x) ** 2 + (place3[j * 3 + 1] - y) ** 2 + (place3[j * 3 + 2] - z) ** 2;
                  if (d < best) best = d;
                }
              }
              near[i] = best < 1e17 ? Math.max(6, Math.sqrt(best)) : 1e9;
            });
            const per: number[][] = Array.from({ length: floorN }, () => []);
            ids.forEach((_, i) => { if (near[i] < 1e8) per[floorOf[i]].push(near[i]); });
            per.forEach((l, f) => { l.sort((a, b) => a - b); floorRoom[f] = l.length ? l[Math.floor(l.length * 0.05)] : 1e9; });
          }
          const depth = new Int32Array(ids.length);
          ids.forEach((_, i) => { let d = 0, up = parentIdx[i]; while (up >= 0 && d < 64) { d++; up = parentIdx[up]; } depth[i] = d; });
          const weight = (i: number) => { const inf = infoArr[i]; return inf ? (inf.docs ?? 0) + 3 * (inf.equipment ?? 0) : 0; };
          treeOrder = Int32Array.from(ids.map((_, i) => i)).sort((a, b) => depth[a] - depth[b] || weight(b) - weight(a) || a - b);
        }
        hoverId = null; hoverSince = 0;
        extra.current.setHover(null);

        const first = !builtOnce && ids.length > 0;
        const animate = !reduced;
        const build = first && !!live.current.entrance && live.current.motion !== false && animate;
        if (first) builtOnce = true;
        // What moves, what's new, what leaves.
        let moves = 0;
        const gone: string[] = [];
        for (const id of prev) if (!idx.has(id)) gone.push(id);
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          const p = g.pos[id];
          const s = st.get(id);
          if (s && prev.has(id) && s.mode !== "exit" && (Math.abs(s.tx - p[0]) + Math.abs(s.ty - p[1]) + Math.abs(s.tz - p[2])) > 0.5) moves++;
        }
        const enterAt = gone.length || moves ? T.ENTER_AT : 0;
        const drawnOf = (id: string): [number, number, number] | null => { const s = st.get(id); return s ? [s.x, s.y, s.z] : null; };
        // Opened documents fan in by angle around their owner.
        const openStagger = new Map<string, number>();
        for (let i = 0; i < ids.length; i++) {
          if (prev.has(ids[i])) continue;
          const pi = parentIdx[i];
          if (pi < 0) continue;
          const k = openStagger.get(ids[pi]) ?? 0;
          openStagger.set(ids[pi], k + 1);
        }
        const kidCount = new Map<string, number>();
        const cloudR = Math.max(300, g.ground.R * 0.8), cloudY = g.ground.y * 0.45;
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          const p = g.pos[id];
          const inf = infoArr[i];
          const lvl = inf?.level ?? 0;
          let s = st.get(id);
          const role = inf?.role ?? "document";
          // Collapsed: what sits inside a group comes in closed, so it never
          // flashes up and folds away.
          const startShut = live.current.nest === "collapsed" && !!inf?.parentId && inf.parentId !== HUB && !(g as { island?: Set<string> }).island?.has(id) && id !== live.current.selectedId ? 1 : 0;
          if (build) {
            // Out of a loose cloud round the site, each point flies into its
            // place, a level at a time: the map blows into its shape.
            const h1 = hash01(id), h2 = hash01(`${id}~`), h3 = hash01(`${id}^`);
            const dy = 2 * h1 - 1, ring = Math.sqrt(Math.max(0, 1 - dy * dy)), ang = h2 * Math.PI * 2;
            const rad = cloudR * (0.45 + 0.55 * Math.cbrt(h3));
            const from: [number, number, number] = [ring * Math.cos(ang) * rad, cloudY + dy * rad * 0.7, ring * Math.sin(ang) * rad];
            s = { x: from[0], y: from[1], z: from[2], fx: from[0], fy: from[1], fz: from[2], tx: p[0], ty: p[1], tz: p[2], t0: now, delay: (lvl * T.BUILD_LEVEL + h1 * T.BUILD_SWEEP) * TS, dur: T.BUILD_CLOUD * TS, mode: "build", scale0: 0.6, fade0: 0, fadeDur: T.ENTER_FADE * TS, fade: 0, k: 1, em: 1, selT: 0, findT: 0, fold: startShut, kSince: 0, role, level: lvl, px: 8, color: [1, 1, 1], icon: iconCode(role, inf?.icon) };
            st.set(id, s);
            continue;
          }
          if (s && prev.has(id) && s.mode !== "exit") {
            s.role = role; s.level = lvl; s.icon = iconCode(role, inf?.icon);
            const far = (Math.abs(s.tx - p[0]) + Math.abs(s.ty - p[1]) + Math.abs(s.tz - p[2])) > 0.5;
            if (far) {
              if (!animate) { s.x = s.tx = p[0]; s.y = s.ty = p[1]; s.z = s.tz = p[2]; s.mode = "rest"; continue; }
              Object.assign(s, { fx: s.x, fy: s.y, fz: s.z, tx: p[0], ty: p[1], tz: p[2], t0: now, delay: (T.STAY_DELAY + lvl * T.LEVEL_STAGGER) * TS, dur: T.STAY * TS, mode: "stay", scale0: 1, fade0: s.fade, fadeDur: T.ENTER_FADE * TS });
            }
            continue;
          }
          // New: from what it sits in, as drawn right now.
          let from: [number, number, number] | null = null;
          let up = inf?.parentId ?? null;
          while (up && !from) { from = drawnOf(up) ?? (g.pos[up] ? [g.pos[up][0], g.pos[up][1], g.pos[up][2]] : null); up = g.info.get(up)?.parentId ?? null; }
          from ??= [p[0], p[1], p[2]];
          const pid = inf?.parentId ?? "";
          const nth = kidCount.get(pid) ?? 0;
          kidCount.set(pid, nth + 1);
          const opened = (role === "document" || role === "docgroup" || role === "folder") && !gone.length && !moves;
          const delay = opened ? Math.min(T.OPEN_STAGGER_CAP, nth * T.OPEN_STAGGER) : enterAt + lvl * T.LEVEL_STAGGER;
          s = { x: from[0], y: from[1], z: from[2], fx: from[0], fy: from[1], fz: from[2], tx: p[0], ty: p[1], tz: p[2], t0: now, delay: delay * TS, dur: T.ENTER * TS, mode: animate ? "enter" : "rest", scale0: 0.6, fade0: 0, fadeDur: T.ENTER_FADE * TS, fade: animate ? 0 : 1, k: 1, em: 1, selT: 0, findT: 0, fold: startShut, kSince: 0, role, level: lvl, px: 8, color: [1, 1, 1], icon: iconCode(role, inf?.icon) };
          if (!animate) { s.x = p[0]; s.y = p[1]; s.z = p[2]; }
          st.set(id, s);
        }
        // Leaving: fold into the nearest thing that stays.
        const keepExits: PointState[] = [], keepExitIds: string[] = [];
        for (const id of gone) {
          const s = st.get(id);
          st.delete(id);
          if (!s || !animate) continue;
          let up = oldInfo.get(id)?.parentId ?? null;
          let to: [number, number, number] = [0, 0, 0];
          while (up) {
            if (idx.has(up)) { const q = g.pos[up]; to = [q[0], q[1], q[2]]; break; }
            up = oldInfo.get(up)?.parentId ?? null;
          }
          Object.assign(s, { fx: s.x, fy: s.y, fz: s.z, tx: to[0], ty: to[1], tz: to[2], t0: now, delay: 0, dur: T.EXIT * TS, mode: "exit", scale0: 1, fade0: s.fade, fadeDur: T.EXIT * TS });
          keepExits.push(s); keepExitIds.push(id);
        }
        exits = [...exits.filter((e) => now - e.t0 < e.dur + e.delay), ...keepExits].slice(-1500);
        exitIds = [...exitIds.slice(-(exits.length - keepExits.length)), ...keepExitIds].slice(-1500);
        if (exits.length !== exitIds.length) { exits = keepExits; exitIds = keepExitIds; }
        ensureCap(ids.length + exits.length + 8);

        if (build) {
          buildEnd = now + buildLength(maxLevel) * TS;
          groundFade = 0; groundFade0 = now;
        } else if (first) { buildEnd = now; groundFade = 1; }
        else if (animate && moves > Math.max(8, ids.length * 0.3)) {
          // A new shape: the floors and ground come back once the points
          // have mostly landed, instead of jumping ahead of them.
          groundFade = 0; groundFade0 = now + (T.STAY_DELAY + T.STAY * 0.7 + maxLevel * T.LEVEL_STAGGER) * TS;
        }

        buildGround(g);
        buildFloors(g);
        labelsDirty = true;
        litKey = "\u0000"; // the lights refer to new indices (never the "" of no lights)
        litRef = null; // and are read again, whatever Maps come
        // (Never the null a cleared Find sends: clearing a Find that had
        // gathered an island rebuilds the map, and the matches must go.)
        foundRef = undefined;
        wakeUp(1500);
      };

      // ── Ground: disc, territories, floors ──────────────────────────────
      const buildGround = (g: SiteMapProps["globe"]) => {
        const dk = dark();
        ground.position.set(0, g.ground.y, 0);
        ground.scale.setScalar(g.ground.R);
        groundMat.color.setRGB(...hexLin(dk ? "#9fb0d6" : "#1f2a38"));
        groundMat.opacity = dk ? 0.05 : 0.022;
        const tri: number[] = [], col: number[] = [], ln: number[] = [], lc: number[] = [];
        let n = 0;
        const y = g.ground.y + 0.4;
        // Under the Ball, no wedges: they read as a fan, not a ball's shadow.
        for (const [, s] of g.shell || g.orb ? [] : g.sectors) {
          const base = hexLin(KIND[dk ? "dark" : "light"][s.role]);
          const fam = ROLE[s.role].family;
          const stone = fam === "document";
          // Washes stay faint (rule C9): a hint of the area, never a shaded
          // block (owner, Dec 8: "if you do do shading it has to be way more
          // subtle").
          const a = (n++ % 2 ? (dk ? (stone ? 0.04 : 0.06) : stone ? 0.035 : 0.04) : (dk ? (stone ? 0.03 : 0.045) : stone ? 0.025 : 0.03));
          const dashed = s.role === "unplaced";
          const gap = (s.a1 - s.a0) * 0.015;
          const a0 = s.a0 + gap, a1 = s.a1 - gap;
          const seg = 32;
          for (let i = 0; i < seg; i++) {
            const u0 = a0 + ((a1 - a0) * i) / seg, u1 = a0 + ((a1 - a0) * (i + 1)) / seg;
            const p00 = [s.r0 * Math.cos(u0), y, s.r0 * Math.sin(u0)], p01 = [s.r1 * Math.cos(u0), y, s.r1 * Math.sin(u0)];
            const p10 = [s.r0 * Math.cos(u1), y, s.r0 * Math.sin(u1)], p11 = [s.r1 * Math.cos(u1), y, s.r1 * Math.sin(u1)];
            if (!dashed) {
              tri.push(...p00, ...p01, ...p11, ...p00, ...p11, ...p10);
              for (let k = 0; k < 6; k++) col.push(base[0], base[1], base[2], a);
            }
            // Outline: the outer and inner arcs (dashed for Not placed yet).
            if (!dashed || i % 2 === 0) {
              ln.push(...p01, ...p11, ...p00, ...p10);
              for (let k = 0; k < 4; k++) lc.push(base[0], base[1], base[2], dashed ? 0.4 : 0.22);
            }
          }
          for (const u of [a0, a1]) {
            ln.push(s.r0 * Math.cos(u), y, s.r0 * Math.sin(u), s.r1 * Math.cos(u), y, s.r1 * Math.sin(u));
            lc.push(base[0], base[1], base[2], dashed ? 0.4 : 0.22, base[0], base[1], base[2], dashed ? 0.4 : 0.22);
          }
        }
        terrGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tri.length ? tri : [0, 0, 0, 0, 0, 0, 0, 0, 0]), 3));
        terrGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col.length ? col : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4));
        terrLineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ln.length ? ln : [0, 0, 0, 0, 0, 0]), 3));
        terrLineGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(lc.length ? lc : [0, 0, 0, 0, 0, 0, 0, 0]), 4));
        terrGeo.computeBoundingSphere(); terrLineGeo.computeBoundingSphere();
        // The grid: a round step about a ninth of the ground, fading out
        // toward the rim.
        const R = g.ground.R, gy = g.ground.y + 0.2;
        const raw = R / 9, mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, raw))));
        const step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) ?? raw;
        const gc = hexLin(dk ? "#9fb0d6" : "#1f2a38"), ga = dk ? 0.1 : 0.07;
        const fadeAt = (x: number, z: number) => ga * Math.max(0, 1 - Math.pow(Math.hypot(x, z) / R, 1.6));
        const gp: number[] = [], gcol: number[] = [];
        const lines = Math.floor(R / step);
        for (let k = -lines; k <= lines; k++) {
          const c = k * step, half = Math.sqrt(Math.max(0, R * R - c * c)), seg = 14;
          for (let j = 0; j < seg; j++) {
            const a0 = -half + (2 * half * j) / seg, a1 = -half + (2 * half * (j + 1)) / seg;
            gp.push(c, gy, a0, c, gy, a1, a0, gy, c, a1, gy, c);
            gcol.push(gc[0], gc[1], gc[2], fadeAt(c, a0), gc[0], gc[1], gc[2], fadeAt(c, a1), gc[0], gc[1], gc[2], fadeAt(a0, c), gc[0], gc[1], gc[2], fadeAt(a1, c));
          }
        }
        gridGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(gp.length ? gp : [0, 0, 0, 0, 0, 0]), 3));
        gridGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(gcol.length ? gcol : [0, 0, 0, 0, 0, 0, 0, 0]), 4));
        gridGeo.computeBoundingSphere();
      };
      const buildFloors = (g: SiteMapProps["globe"]) => {
        const dk = dark();
        // The rim and the deck take the floor's kind color (C10): Operating
        // areas petrol, Equipment types deep teal, Equipment teal, Projects
        // violet. No new hues; the floor's name carries the same mark. The
        // edge is a lighter tint than the things on it, and runs just outside
        // them on a clear lane, never through a symbol (owner, Dec 8: "the
        // line on the floor is the same color as the icons its terrible").
        // Fills stay faint: the line carries the floor, the wash only hints
        // at it (owner, Dec 8: "in the ball or things the shading is a
        // distraction", "it has to be way more subtle").
        const rimA = dk ? 0.5 : 0.42, bandA = dk ? 0.16 : 0.11, deckA = dk ? 0.045 : 0.03;
        const lane = 14 * (floorPerPx || 2400 / Math.max(1, focalCss()));
        const pos: number[] = [], col: number[] = [];
        const tri: number[] = [], tcol: number[] = [];
        shell.visible = false;
        for (const m of [...orbGroup.children]) { orbGroup.remove(m); (m as InstanceType<Three["Mesh"]>).geometry.dispose(); }
        for (const m of orbMats) m.dispose();
        orbMats.length = 0; orbA.length = 0;
        if (g.orb) {
          const { y: cy, shells, slices } = g.orb;
          const parts = slices.length > 1 ? slices : [{ id: "", a0: 0, a1: Math.PI * 2, push: [0, 0, 0] as [number, number, number] }];
          const whole = parts.every((sl) => sl.push[0] === 0 && sl.push[2] === 0);
          shells.forEach((sh, k) => {
            const P: number[] = [], N: number[] = [], I: number[] = [];
            for (const sl of parts) {
              const nA = Math.max(3, Math.round((64 * (sl.a1 - sl.a0)) / (Math.PI * 2))), nT = 32;
              const base = P.length / 3;
              for (let t = 0; t <= nT; t++) {
                const th = (Math.PI * t) / nT, z = Math.cos(th), c = Math.sin(th);
                for (let a = 0; a <= nA; a++) {
                  const u = sl.a0 + ((sl.a1 - sl.a0) * a) / nA;
                  const nx = c * Math.cos(u), nz = c * Math.sin(u);
                  P.push(sl.push[0] + sh.r * nx, cy + sl.push[1] + sh.r * z, sl.push[2] + sh.r * nz);
                  N.push(nx, z, nz);
                }
              }
              for (let t = 0; t < nT; t++) for (let a = 0; a < nA; a++) {
                const q = base + t * (nA + 1) + a;
                I.push(q, q + nA + 1, q + 1, q + 1, q + nA + 1, q + nA + 2);
              }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3));
            geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(N), 3));
            geo.setIndex(I);
            const mat = shellMat.clone();
            mat.uniforms.uCol.value.setRGB(...hexLin(KIND[dk ? "dark" : "light"][sh.role]));
            const mesh = new THREE.Mesh(geo, mat);
            mesh.frustumCulled = false; mesh.renderOrder = -3;
            orbGroup.add(mesh);
            orbMats.push(mat);
            // The outer shell a touch stronger: it is the orb's skin.
            orbA.push(k === shells.length - 1 ? 1 : 0.8);
          });
          // In one piece, a faint line between areas on the outer shell,
          // pole to pole, like an orange's segments.
          const outer = shells[shells.length - 1];
          if (whole && outer && parts.length > 1) {
            const ink = hexLin(dk ? "#9fb0d6" : "#1f2a38"), inkA = dk ? 0.16 : 0.11;
            for (const sl of parts) {
              const nT = 40;
              for (let t = 0; t < nT; t++) {
                const t0 = (Math.PI * t) / nT, t1 = (Math.PI * (t + 1)) / nT;
                pos.push(outer.r * Math.sin(t0) * Math.cos(sl.a0), cy + outer.r * Math.cos(t0), outer.r * Math.sin(t0) * Math.sin(sl.a0),
                  outer.r * Math.sin(t1) * Math.cos(sl.a0), cy + outer.r * Math.cos(t1), outer.r * Math.sin(t1) * Math.sin(sl.a0));
                col.push(ink[0], ink[1], ink[2], inkA, ink[0], ink[1], ink[2], inkA);
              }
            }
          }
        }
        let ox = 0, oz = 0; // the arc's middle (an exploded floor's slice)
        const quad = (r0: number, r1: number, a0: number, a1: number, c0: number, s0: number, c1: number, s1: number, y: number, c: [number, number, number]) => {
          tri.push(ox + r0 * c0, y, oz + r0 * s0, ox + r1 * c0, y, oz + r1 * s0, ox + r1 * c1, y, oz + r1 * s1,
            ox + r0 * c0, y, oz + r0 * s0, ox + r1 * c1, y, oz + r1 * s1, ox + r0 * c1, y, oz + r0 * s1);
          tcol.push(c[0], c[1], c[2], a0, c[0], c[1], c[2], a1, c[0], c[1], c[2], a1,
            c[0], c[1], c[2], a0, c[0], c[1], c[2], a1, c[0], c[1], c[2], a0);
        };
        for (const f of g.shell || g.orb ? [] : g.floors) {
          const c = hexLin(KIND[dk ? "dark" : "light"][f.role]);
          const rIn = f.r * 0.72;
          // The deck's edge: a solid band in the floor's color, so a dark
          // teal floor and a bright teal floor read as two colors, not two
          // washes of the same pale tint.
          const band = Math.max(5, f.r * 0.013), rOut = f.r + lane + band, rBand = f.r + lane;
          // A whole ring, or (exploded) one arc per area where its slice went.
          for (const arc of f.pieces ?? [{ a0: 0, a1: Math.PI * 2, cx: 0, cz: 0 }]) {
            ox = arc.cx; oz = arc.cz;
            const seg = Math.max(4, Math.round((120 * (arc.a1 - arc.a0)) / (Math.PI * 2)));
            for (let i = 0; i < seg; i++) {
              const u0 = arc.a0 + ((arc.a1 - arc.a0) * i) / seg, u1 = arc.a0 + ((arc.a1 - arc.a0) * (i + 1)) / seg;
              const c0 = Math.cos(u0), s0 = Math.sin(u0), c1 = Math.cos(u1), s1 = Math.sin(u1);
              pos.push(ox + rOut * c0, f.y, oz + rOut * s0, ox + rOut * c1, f.y, oz + rOut * s1);
              col.push(c[0], c[1], c[2], rimA, c[0], c[1], c[2], rimA);
              // The deck: clear at its inner edge, the full wash at the band.
              quad(rIn, rBand, 0, deckA, c0, s0, c1, s1, f.y, c);
              quad(rBand, rOut, bandA, bandA, c0, s0, c1, s1, f.y, c);
            }
          }
          ox = 0; oz = 0;
        }
        floorGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos.length ? pos : [0, 0, 0, 0, 0, 0]), 3));
        floorGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col.length ? col : [0, 0, 0, 0, 0, 0, 0, 0]), 4));
        floorGeo.computeBoundingSphere();
        deckGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tri.length ? tri : [0, 0, 0, 0, 0, 0, 0, 0, 0]), 3));
        deckGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(tcol.length ? tcol : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4));
        deckGeo.computeBoundingSphere();
      };

      // ── Lights, finds and badges, by index ─────────────────────────────
      let litKey = "";
      /** The lights as last read (the two Maps, and how many are lit): the
       *  same ones again means nothing changed, so the key above is built
       *  only when a new Map comes. null: read them again whatever comes. */
      let litRef: Map<string, string> | null | undefined = null, litSevRef: Map<string, LitSev> | null | undefined = null, litN = -1;
      let litSev = new Int8Array(0);          // 0 none, 1 late, 2 turn, 3 gap, 4 changed, 5 out, 6 draft
      let litCol = new Float32Array(0);
      let anyLit = false;
      const SEV_CODE: Record<LitSev, number> = { late: 1, turn: 2, gap: 3, changed: 4, out: 5, draft: 6 };
      type Ripple = { i: number; t0: number; dur: number; c: [number, number, number]; a: number };
      let rippleList: Ripple[] = [];
      const lastRipple = new Map<string, number>();
      let rippledFor = new Set<string>();
      let rippleLens = "";
      const syncLights = (now: number) => {
        const lt = live.current.lights, sev = live.current.lightSev;
        // This runs on every tick, asleep or not. A caller hands over new
        // Maps when the lit set changes, so the same Maps at the same size
        // mean there is nothing to do, and no key is built.
        if (lt === litRef && sev === litSevRef && (lt?.size ?? 0) === litN) return;
        litRef = lt; litSevRef = sev; litN = lt?.size ?? 0;
        const key = lt ? [...lt.entries()].map(([k, v]) => `${k}:${v}:${sev?.get(k) ?? ""}`).sort().join("|") : "";
        if (key === litKey) return;
        litKey = key;
        litSev = new Int8Array(ids.length);
        litCol = new Float32Array(ids.length * 3);
        anyLit = false;
        if (!lt) return;
        for (const [id, hex] of lt) {
          const i = idx.get(id);
          if (i === undefined) continue;
          const s = sev?.get(id);
          litSev[i] = s ? SEV_CODE[s] : 1;
          const c = hexLin(hex);
          litCol[i * 3] = c[0]; litCol[i * 3 + 1] = c[1]; litCol[i * 3 + 2] = c[2];
          anyLit = true;
        }
        // One ripple per newly lit point, in the list's order, once the map
        // has landed. A lens switch is new; a refresh of the same lens isn't.
        const lens = [...new Set([...(sev?.values() ?? [])])].sort().join(",");
        if (lens !== rippleLens) { rippleLens = lens; rippledFor = new Set(); }
        if (live.current.motion === false || reduced) { for (const id of lt.keys()) rippledFor.add(id); return; }
        const order = (live.current.rippleOrder ?? [...lt.keys()]).filter((id) => lt.has(id) && idx.has(id) && !rippledFor.has(id));
        for (const id of lt.keys()) rippledFor.add(id);
        const starts = rippleStarts(order.length);
        const at = Math.max(now, buildEnd);
        starts.forEach((t, k) => {
          const i = idx.get(order[k])!;
          const sv = litSev[i];
          if (sv === 3) return;   // gaps hold still; their counts carry them
          rippleList.push({ i, t0: at + t * TS, dur: T.RIPPLE * TS, c: sv <= 2 ? [litCol[i * 3], litCol[i * 3 + 1], litCol[i * 3 + 2]] : hexLin(dark() ? "#ffffff" : "#1f2a38"), a: sv <= 2 ? (dark() ? 0.6 : 0.55) : dark() ? 0.4 : 0.35 });
        });
        wakeUp(5000);
      };
      const replayRipple = (i: number, now: number) => {
        const id = ids[i];
        if (!id || !litSev[i] || litSev[i] === 3) return;
        if (now - (lastRipple.get(id) ?? -1e9) < T.RIPPLE_REPLAY) return;
        lastRipple.set(id, now);
        const sv = litSev[i];
        rippleList.push({ i, t0: now, dur: T.RIPPLE * TS, c: sv <= 2 ? [litCol[i * 3], litCol[i * 3 + 1], litCol[i * 3 + 2]] : hexLin(dark() ? "#ffffff" : "#1f2a38"), a: sv <= 2 ? (dark() ? 0.6 : 0.55) : dark() ? 0.4 : 0.35 });
        wakeUp(1200);
      };
      let foundRef: Set<string> | null | undefined = null;
      let foundArr = new Uint8Array(0);
      /** The way down from the site to each match (not the matches). */
      let foundPath = new Uint8Array(0);
      let anyFound = false;
      let foundN = 0;
      let foundT0 = 0;
      /** Matches that sit inside a neighbour's ring on screen: lit, no ring. */
      let ringOff = new Uint8Array(0);
      const ringGrid = new Map<number, number[]>();
      /** Seen behind a nearer point this frame (it steps back, never goes). */
      let behind = new Uint8Array(0);
      const backGrid = new Map<number, number[]>();
      /** The team's work: a light runs from the site down to each place,
       *  one after another (what you asked to see, so Pause doesn't stop
       *  it; reduced motion does). */
      const syncArrivals = (now: number) => {
        const a = live.current.arrivals;
        const key = a ? a.key : "";
        if (key === arrivalKey || (a && !ids.length)) return;
        arrivalKey = key;
        arrivals = [];
        if (!a || reduced) return;
        let k = 0;
        for (const id of a.ids) {
          const i = idx.get(id);
          if (i === undefined) continue;
          const path: number[] = [];
          let p = i, guard = 0;
          while (p >= 0 && guard++ < 64) { path.unshift(p); p = parentIdx[p]; }
          if (path.length < 2) path.unshift(i);
          arrivals.push({ path, t0: now + (T.ARRIVE_AT + k * T.ARRIVE_GAP) * TS, dur: T.ARRIVE * TS, land: i });
          if (++k >= T.ARRIVE_MAX) break;
        }
        if (arrivals.length) wakeUp();
      };
      const syncFound = () => {
        const f = live.current.found;
        if (f === foundRef && foundArr.length === ids.length) return;
        const was = anyFound;
        foundRef = f;
        foundArr = new Uint8Array(ids.length);
        foundPath = new Uint8Array(ids.length);
        ringOff = new Uint8Array(ids.length);
        anyFound = false;
        foundN = 0;
        if (f) for (const id of f) { const i = idx.get(id); if (i !== undefined && !foundArr[i]) { foundArr[i] = 1; anyFound = true; foundN++; } }
        if (anyFound) for (let i = 0; i < ids.length; i++) {
          if (!foundArr[i]) continue;
          let p = parentIdx[i], guard = 0;
          while (p >= 0 && !foundPath[p] && guard++ < 64) { if (!foundArr[p]) foundPath[p] = 1; p = parentIdx[p]; }
        }
        // The ways down draw in when a search starts, not on every letter.
        if (anyFound && !was) foundT0 = performance.now();
        wakeUp();
      };

      // ── Watched points, and "Only this" ──────────────────────────────
      let watchRef: Set<string> | null | undefined = undefined;
      let watchArr = new Uint8Array(0);
      const syncWatch = () => {
        const w = live.current.watched;
        if (w === watchRef && watchArr.length === ids.length) return;
        watchRef = w;
        watchArr = new Uint8Array(ids.length);
        if (w) for (const id of w) { const i = idx.get(id); if (i !== undefined) watchArr[i] = 1; }
      };
      let isoFor = "";
      let iso: Uint8Array | null = null;
      const syncIsolate = () => {
        const one = live.current.isolate ?? null;
        const key = `${one ?? ""}|${ids.length}`;
        if (key === isoFor) return;
        isoFor = key;
        iso = null;
        const si = one ? idx.get(one) : undefined;
        if (si === undefined) return;
        // Its branch: up to the site, and everything under it.
        iso = new Uint8Array(ids.length);
        iso[si] = 1;
        let p = parentIdx[si];
        while (p >= 0 && !iso[p]) { iso[p] = 1; p = parentIdx[p]; }
        let grew = true;
        while (grew) { grew = false; for (let i = 0; i < ids.length; i++) if (!iso[i] && parentIdx[i] >= 0 && iso[parentIdx[i]] && (parentIdx[i] === si || isUnder(parentIdx[i], si))) { iso[i] = 1; grew = true; } }
        wakeUp();
      };
      const isUnder = (i: number, top: number) => { let c = i, g = 0; while (c >= 0 && g++ < 64) { if (c === top) return true; c = parentIdx[c]; } return false; };

      // ── The pick's family, the traced branch, ties across the tree ────
      let focusFor = "";
      let focus: Uint8Array | null = null;
      let tieEnds: number[] = [];
      const syncFocus = () => {
        const sel = live.current.selectedId;
        const key = `${sel ?? ""}|${ids.length}|${String(builtGlobe === live.current.globe)}`;
        if (key === focusFor) return;
        focusFor = key;
        focus = null; tieEnds = [];
        const si = sel ? idx.get(sel) : undefined;
        if (si === undefined) return;
        focus = new Uint8Array(ids.length);
        focus[si] = 1;
        let p = parentIdx[si];
        while (p >= 0 && !focus[p]) { focus[p] = 1; p = parentIdx[p]; }
        const kids = new Map<number, number[]>();
        for (let i = 0; i < ids.length; i++) if (parentIdx[i] >= 0) kids.set(parentIdx[i], [...(kids.get(parentIdx[i]) ?? []), i]);
        const walk = (i: number) => { for (const k of kids.get(i) ?? []) if (!focus![k]) { focus![k] = 1; walk(k); } };
        walk(si);
        // The record's other ties (a document's other equipment, a piece
        // of equipment on a project): lifted arcs to where they sit.
        const rec = nodeArr[si]?.ref ?? sel!;
        const place = live.current.globe.place;
        const ties = live.current.ties;
        if (ties && place) {
          const seen = new Set<number>();
          for (const e of ties) {
            if (e.type !== "tag" && e.type !== "mention" && e.type !== "finding" && e.type !== "plot" && e.type !== "project") continue;
            const other = e.a === rec ? e.b : e.b === rec ? e.a : null;
            if (!other) continue;
            const at = place.get(other);
            const oi = at ? idx.get(at) : undefined;
            if (oi === undefined || oi === si || parentIdx[si] === oi || parentIdx[oi] === si || seen.has(oi)) continue;
            seen.add(oi);
            tieEnds.push(oi);
            focus[oi] = 1;
            if (tieEnds.length >= 30) break;
          }
        }
      };
      // Trace: the branch from the site down to what you point at.
      let traceKey = "";
      let chain: number[] = [];
      let chainSet = new Uint8Array(0);
      let traceT0 = 0, traceDur = 0;
      let selLanded = "";

      // ── Picking: the nearest drawn point within reach ──────────────────
      const local = (cx: number, cy: number) => { const r = el.getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top }; };
      const pickAt = (cx: number, cy: number): number => {
        const { x, y } = local(cx, cy);
        const reach = coarse ? 22 : 6;
        let best = -1, bestD = Infinity, bestDepth = Infinity, bestRank = 0;
        let fallback = -1, fallbackD = Infinity;
        for (let i = 0; i < ids.length; i++) {
          const r = sr[i];
          if (r <= 0) continue;
          const d = Math.hypot(sx[i] - x, sy[i] - y) - r;
          if (d > reach) continue;
          const rank = PICK_RANK[infoArr[i]?.role ?? "document"];
          if (sk[i] < 0.3) { if (d < fallbackD) { fallbackD = d; fallback = i; } continue; }
          const dd = Math.max(0, d);
          if (dd < bestD - 4 || (Math.abs(dd - bestD) <= 4 && (sd[i] < bestDepth - 1 || (Math.abs(sd[i] - bestDepth) <= 1 && rank > bestRank)))) {
            best = i; bestD = dd; bestDepth = sd[i]; bestRank = rank;
          }
        }
        return best >= 0 ? best : fallback;
      };
      const pickEdgeAt = (cx: number, cy: number): GraphEdge | null => {
        if (!drawnEdges.length) return null;
        const r = el.getBoundingClientRect();
        ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
        raycaster.setFromCamera(ndc, camera);
        raycaster.params.Line = { threshold: Math.max(2, sph.radius * 0.004) };
        linkGeo.computeBoundingSphere();
        // Only a line you can see well: not one stepped back behind a pick,
        // Find or a lens.
        for (const h of raycaster.intersectObject(links, false)) {
          if (h.index === undefined) continue;
          const e = drawnEdges[Math.floor(h.index / 2)];
          if (!e) continue;
          const ia = idx.get(e.a), ib = idx.get(e.b);
          if (ia === undefined || ib === undefined) continue;
          if (sk[ia] < 0.6 || sk[ib] < 0.6) continue;
          // (A folded dot has no lines.)
          if ((st.get(e.a)?.fold ?? 0) > 0.5 || (st.get(e.b)?.fold ?? 0) > 0.5) continue;
          return e;
        }
        return null;
      };

      /** Where each bubble goes now: the most urgent first, beside its
       *  point, never on another, and only the few most urgent on a phone
       *  so the names stay readable (the list under the map has them all).
       *  The rules are in lib/mapBadges, with a test. Only a bubble that
       *  has an element can show, so only those are given a spot. */
      const badgeDrawn = (id: string) => badgeEls.current.has(id);
      const badgePoint = (id: string) => {
        const i = idx.get(id);
        if (i === undefined || sr[i] < 4 || sk[i] <= 0.3) return -1;
        // A search is the question now: only its matches keep a bubble.
        return anyFound && !foundArr[i] ? -1 : i;
      };
      const badgeSpots = (badges: Map<string, { n: number; sev: LitSev }> | undefined, W: number) => spotBadges(badges, W, badgeDrawn, badgePoint, sx, sy, sr);
      /** Where each bubble was last put ("" for hidden), so a frame writes
       *  a style only when that changes. */
      const badgeWas = new WeakMap<HTMLElement, string>();

      /** A closed group's name with what it holds ("Crude Unit · 98
       *  equipment", a library "Procedures · 412 docs"); a name that counts
       *  already ("Pumps (29)") stays as it is. */
      const heldName = (i: number): [string, string] | null => {
        const base = nodeArr[i]?.label ?? "", inf = infoArr[i];
        if (!inf || /\([\d,]+\)$/.test(base)) return null;
        const name = base.replace(/ · [\d,]+ docs?$/, "");
        const eq = inf.equipment ?? 0, dc = inf.docs ?? 0;
        const held = eq ? `${eq.toLocaleString("en-US")} equipment` : dc ? `${dc.toLocaleString("en-US")} doc${dc === 1 ? "" : "s"}` : "";
        return held ? [name, ` · ${held}`] : null;
      };

      /** What the hover card says. */
      const describe = (i: number) => {
        const n = nodeArr[i];
        const inf = infoArr[i];
        const title = n.label.replace(/ · \d+ docs?$/, "");
        const extraLines = live.current.meta?.get(n.ref ?? n.id) ?? [];
        const lines: string[] = [];
        // Where it sits: its path, short.
        const path: string[] = [];
        let p = parentIdx[i];
        while (p >= 0 && path.length < 4) { if (ids[p] !== HUB) path.unshift(nodeArr[p].label.replace(/ · \d+ docs?$/, "")); p = parentIdx[p]; }
        if (path.length) lines.push(`In ${path.join(" › ")}`);
        if (inf) {
          const counts = [inf.equipment && inf.kind !== "asset" ? `${inf.equipment.toLocaleString("en-US")} equipment` : "", inf.docs ? `${inf.docs.toLocaleString("en-US")} document${inf.docs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
          if (counts) lines.push(counts);
          if (inf.kind === "asset" && !inf.docs && !n.ref) lines.push("No documents tied to it yet");
        }
        const b = live.current.badges?.get(n.id);
        if (b) lines.push(badgeWords(b.n, b.sev));
        // Skip a line the path already says ("In Crude Unit" under "In Crude Unit › Pumps").
        for (const l of extraLines) if (!lines.some((x) => x === l || x.startsWith(`${l} ›`))) lines.push(l);
        const hint = inf?.openable ? (inf.open ? (inf.role === "folder" ? "Click again to close this folder" : "Click again to fold its documents") : inf.role === "folder" ? "Click to open this folder" : `Click to show ${inf.kind === "docgroup" ? "these" : "its"} documents`)
          : inf?.kind === "document" ? "Double-click to open the document" : "Click to go there";
        // Equipment says what it is: "Equipment · Pump".
        const kind = inf?.kind === "asset" && inf.icon && inf.icon !== "equipment" ? `${inf.kindLabel} · ${SYMBOLS[inf.icon].label}` : inf?.kindLabel;
        return { title: /\(\d[\d,]*\)$/.test(title) && inf && (inf.docs || inf.equipment) ? title.replace(/ \(\d[\d,]*\)$/, "") : title, kind, role: inf?.role, icon: inf?.icon ?? null, lines: lines.slice(0, 6), hint };
      };

      // ── Input ──────────────────────────────────────────────────────────
      let hoverId: number | null = null;
      let hoverSince = 0;
      let hoverEdge: GraphEdge | null = null;
      /** The pointer is over the map (a mouse or pen): the slow turn waits,
       *  so nothing slides out from under it. */
      let pointerIn = false;
      let hoverClear = 0, edgeRest = 0, listFollow = 0;
      let edgeAt: { x: number; y: number } | null = null;
      /** Take a point as the one under the pointer (or none). The card sits
       *  beside the point itself and holds still while the pointer moves on
       *  it; the list follows once the pointer rests. */
      const setHoverPoint = (id: number | null) => {
        window.clearTimeout(hoverClear); hoverClear = 0;
        if (id === hoverId) return;
        hoverId = id; hoverSince = performance.now();
        el.style.cursor = id !== null ? "pointer" : dragging ? "grabbing" : "grab";
        window.clearTimeout(listFollow);
        listFollow = window.setTimeout(() => live.current.onHoverChange?.(hoverId !== null ? ids[hoverId] : null), id !== null ? T.LIST_FOLLOW : 0);
        if (id === null) { extra.current.setHover(null); wakeUp(); return; }
        const par = parentIdx[id];
        extra.current.setHover({ x: sx[id], y: sy[id], r: sr[id], flipX: par >= 0 && sx[par] > sx[id] + 8, flipY: par >= 0 && sy[par] > sy[id] + 8, ...describe(id) });
        wakeUp();
      };
      const clearEdge = () => {
        window.clearTimeout(edgeRest); edgeRest = 0;
        if (!hoverEdge && !edgeAt) return;
        hoverEdge = null; edgeAt = null;
        if (hoverId === null) { extra.current.setHover(null); el.style.cursor = dragging ? "grabbing" : "grab"; }
        wakeUp();
      };
      let press: { i: number; t0: number } | null = null;
      const pointers = new Map<number, { x: number; y: number }>();
      let drag: { x: number; y: number; moved: number; mode: "orbit" | "pan" } | null = null;
      let pinch = 0;
      let pinchMid: { x: number; y: number } | null = null;
      let lastTap = { t: 0, x: 0, y: 0 };
      const input = () => {
        lastInput = performance.now();
        movedAt = lastInput;
        idleTurned = 0;
        cancelFlight();
        // Pressing ends the entrance at once: the map is yours.
        if (performance.now() < buildEnd) endBuild();
        wakeUp();
      };
      const endBuild = () => {
        buildEnd = 0;
        for (const s of st.values()) if (s.mode === "build") { s.mode = "rest"; s.x = s.tx; s.y = s.ty; s.z = s.tz; s.fade = 1; }
        groundFade = 1;
        for (const r of rippleList) r.t0 = Math.min(r.t0, performance.now() + 250);
      };
      const onDown = (e: PointerEvent) => {
        input();
        window.clearTimeout(edgeRest); edgeRest = 0;
        el.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(b.x - a.x, b.y - a.y); pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; drag = null; return; }
        drag = { x: e.clientX, y: e.clientY, moved: 0, mode: e.button === 2 || e.shiftKey ? "pan" : "orbit" };
        dragging = true;
        const i = pickAt(e.clientX, e.clientY);
        press = i >= 0 ? { i, t0: performance.now() } : null;
      };
      const onMove = (e: PointerEvent) => {
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(b.x - a.x, b.y - a.y);
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (pinch > 0) {
            const before = want.radius;
            want.radius = Math.min(fit.radius * 3, Math.max(MIN_R, want.radius * (pinch / Math.max(1, d))));
            // Toward the middle of the two fingers.
            zoomToward(mid.x, mid.y, 1 - want.radius / before);
          }
          // Two fingers moving together slide the map, as a right-drag does.
          if (pinchMid) {
            const mx = mid.x - pinchMid.x, my = mid.y - pinchMid.y;
            const scale = sph.radius * 0.0016;
            rightVec.setFromMatrixColumn(camera.matrix, 0); upVec.setFromMatrixColumn(camera.matrix, 1);
            want.tx += -mx * scale * rightVec.x + my * scale * upVec.x;
            want.ty += -mx * scale * rightVec.y + my * scale * upVec.y;
            want.tz += -mx * scale * rightVec.z + my * scale * upVec.z;
          }
          pinch = d; pinchMid = mid;
          input();
          return;
        }
        if (!drag) {
          // Without Play, the pointer on the map holds the idle turn back;
          // with Play on, only the pointer on a thing or a line holds it.
          if (e.pointerType !== "touch" && !pointerIn) { pointerIn = true; if (!playOn()) lastInput = performance.now(); }
          const { x, y } = local(e.clientX, e.clientY);
          let i = pickAt(e.clientX, e.clientY);
          // The point you're on stays yours while the pointer is on it or
          // just round it, so a crowd of neighbours doesn't flick between
          // them as the pointer drifts.
          if (hoverId !== null && i !== hoverId && sr[hoverId] > 0 && Math.hypot(sx[hoverId] - x, sy[hoverId] - y) <= sr[hoverId] + HOLD_PX) i = hoverId;
          if (i >= 0) { clearEdge(); setHoverPoint(i); return; }
          // Off every point: let go a beat later, so the gap to the next
          // one keeps the card steady.
          if (hoverId !== null && !hoverClear) hoverClear = window.setTimeout(() => { hoverClear = 0; setHoverPoint(null); }, T.HOVER_HOLD);
          // A line answers only once the pointer rests on it; passing over
          // the lines on the way somewhere lights nothing.
          if (edgeAt && Math.hypot(edgeAt.x - x, edgeAt.y - y) <= 6) return;
          clearEdge();
          const cx = e.clientX, cy = e.clientY;
          edgeRest = window.setTimeout(() => {
            edgeRest = 0;
            if (hoverId !== null || drag) return;
            const edge = pickEdgeAt(cx, cy);
            if (!edge?.why) return;
            hoverEdge = edge; edgeAt = { x, y };
            const la = nodeArr[idx.get(edge.a) ?? -1]?.label ?? "", lb = nodeArr[idx.get(edge.b) ?? -1]?.label ?? "";
            el.style.cursor = "help";
            extra.current.setHover({ x, y, r: 0, title: `${la.replace(/ · \d+ docs?$/, "")} - ${lb.replace(/ · \d+ docs?$/, "")}`, lines: [edge.why], hint: "Click the line to keep this" });
            wakeUp();
          }, T.LINE_REST);
          return;
        }
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.x = e.clientX; drag.y = e.clientY;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        if (drag.moved > 6) press = null;
        lastInput = performance.now();
        wakeUp();
        if (drag.mode === "orbit") {
          // Upside down, a drag to the right still moves the map right.
          want.theta -= dx * 0.005 * (Math.sin(sph.phi) < 0 ? -1 : 1);
          want.phi -= dy * 0.004;
        } else {
          const scale = sph.radius * 0.0016;
          rightVec.setFromMatrixColumn(camera.matrix, 0); upVec.setFromMatrixColumn(camera.matrix, 1);
          want.tx += -dx * scale * rightVec.x + dy * scale * upVec.x;
          want.ty += -dx * scale * rightVec.y + dy * scale * upVec.y;
          want.tz += -dx * scale * rightVec.z + dy * scale * upVec.z;
        }
      };
      const onUp = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) { pinch = 0; pinchMid = null; }
        const d = drag;
        drag = null; dragging = false; press = null;
        wakeUp();
        if (!d || d.moved >= 6) return;
        const i = pickAt(e.clientX, e.clientY);
        const now = performance.now();
        const { x, y } = local(e.clientX, e.clientY);
        // A double tap on empty map: the whole site.
        if (i < 0 && now - lastTap.t < 300 && Math.hypot(x - lastTap.x, y - lastTap.y) < 24) { flyToFit(800); lastTap = { t: 0, x: 0, y: 0 }; return; }
        lastTap = { t: now, x, y };
        if (i < 0) {
          const edge = pickEdgeAt(e.clientX, e.clientY);
          if (edge?.why) {
            const a = nodeArr[idx.get(edge.a) ?? -1], b = nodeArr[idx.get(edge.b) ?? -1];
            if (a && b) { extra.current.setLinkCard({ x, y, a, b, why: edge.why }); return; }
          }
        }
        extra.current.setLinkCard(null);
        extra.current.setHover(null);
        clearEdge();
        // What you pick answers once with its ripple, if it is lit.
        if (i >= 0) replayRipple(i, now);
        live.current.onSelect(i >= 0 ? nodeArr[i] : null);
      };
      const zoomToward = (cx: number, cy: number, k: number) => {
        if (k <= 0) return;
        const r = el.getBoundingClientRect();
        ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
        // Dive toward the thing under the cursor: the nearest point on
        // screen, at its own depth, so zooming in gets right up to it.
        const lx = cx - r.left, ly = cy - r.top;
        let best = -1, bd = 90 * 90;
        for (let i = 0; i < ids.length; i++) {
          if (sr[i] <= 0 || sk[i] < 0.3) continue;
          const d = (sx[i] - lx) ** 2 + (sy[i] - ly) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
        const s = best >= 0 ? st.get(ids[best]) : undefined;
        if (s) { want.tx += (s.x - want.tx) * k; want.ty += (s.y - want.ty) * k; want.tz += (s.z - want.tz) * k; return; }
        raycaster.setFromCamera(ndc, camera);
        camera.getWorldDirection(camDir);
        vTmp.set(want.tx, want.ty, want.tz);
        plane.setFromNormalAndCoplanarPoint(camDir, vTmp);
        if (raycaster.ray.intersectPlane(plane, hit)) { want.tx += (hit.x - want.tx) * k; want.ty += (hit.y - want.ty) * k; want.tz += (hit.z - want.tz) * k; }
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        input();
        // The map moves under the pointer: the card lets go until it moves.
        if (hoverId !== null) setHoverPoint(null);
        clearEdge();
        const before = want.radius;
        want.radius = Math.min(fit.radius * 3, Math.max(MIN_R, want.radius * Math.exp(e.deltaY * 0.0012)));
        zoomToward(e.clientX, e.clientY, 1 - want.radius / before);
      };
      const onDouble = (e: MouseEvent) => {
        const i = pickAt(e.clientX, e.clientY);
        if (i >= 0) live.current.onOpen(nodeArr[i]);
      };
      const onLeave = () => {
        window.clearTimeout(hoverClear); window.clearTimeout(edgeRest); window.clearTimeout(listFollow);
        hoverClear = edgeRest = listFollow = 0;
        hoverId = null; hoverEdge = null; edgeAt = null; extra.current.setHover(null);
        live.current.onHoverChange?.(null);
        // The slow turn waits its usual while after the pointer leaves.
        if (pointerIn) { pointerIn = false; if (!playOn()) lastInput = performance.now(); }
        if (!dragging) el.style.cursor = "grab";
        wakeUp();
      };
      // A key holds the slow turn back, nothing more: typing in Find or
      // Esc isn't moving the map, so it never stops a flight or counts as
      // moving the camera yourself.
      const onKey = () => { lastInput = performance.now(); idleTurned = 0; };
      const onContext = (ev: Event) => ev.preventDefault();
      el.addEventListener("pointerdown", onDown);
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
      el.addEventListener("pointercancel", onUp);
      el.addEventListener("pointerleave", onLeave);
      el.addEventListener("wheel", onWheel, { passive: false });
      el.addEventListener("dblclick", onDouble);
      el.addEventListener("contextmenu", onContext);
      window.addEventListener("keydown", onKey);
      const onVis = () => { if (!document.hidden) wakeUp(); };
      document.addEventListener("visibilitychange", onVis);

      // ── Framing ────────────────────────────────────────────────────────
      const boundsOf = (list: number[] | string[]) => {
        const g = live.current.globe;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity, n = 0;
        for (const k of list) {
          const id = typeof k === "number" ? ids[k] : k;
          const p = g.pos[id];
          if (!p) continue;
          n++;
          minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
        }
        if (!n) return null;
        const c = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
        let R = 0;
        for (const k of list) { const p = g.pos[typeof k === "number" ? ids[k] : k]; if (p) R = Math.max(R, Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z)); }
        return { c, R: Math.max(40, R), span: Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) };
      };
      /** The camera distance that fits a sphere of radius R in view. */
      const fitDistance = (R: number) => {
        const halfV = (camera.fov * Math.PI) / 360;
        const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
        // The floors are wide and flat: a little less room than a sphere.
        return (R * (live.current.showcase ? 0.86 : 0.95)) / Math.sin(Math.min(halfV, halfH));
      };
      /** Frame these points as they'll look from (th, ph): measured on
       *  screen, not by a sphere, so the wide lower floors don't push the
       *  map off the bottom. Room is left above for names. */
      const fitCam = new THREE.PerspectiveCamera();
      const fitView = (list: string[], th: number, ph: number, fill = 1, room?: { right: number; bottom: number } | null) => {
        const b = boundsOf(list);
        if (!b) return null;
        const g = live.current.globe;
        const pts = list.map((id) => g.pos[id]).filter(Boolean);
        fitCam.fov = camera.fov; fitCam.aspect = camera.aspect; fitCam.near = camera.near; fitCam.far = camera.far;
        fitCam.updateProjectionMatrix();
        const small = W < 480;
        let mT = small ? 30 : 40;
        let mB = small ? 16 : 28;
        const mS = small ? 14 : 28;
        // Find's results over the map's right side: frame left of them.
        let mL = mS, mR = room && room.right > 0 && room.right < 0.6 * W && room.bottom > 0.4 * H ? room.right + 20 : mS;
        readOverlays();
        // Room under the controls along the top edge (not an open panel):
        // the ones this page marks, and the ones the map was told to keep
        // clear (a phone's Shape, Layers and Key), with half a symbol more,
        // as what's framed is the symbols' middles.
        const half = small ? 12 : 14;
        const marks = [...overlayRects, ...(live.current.avoid ?? []).map((r) => [r.x, r.y, r.x + r.w, r.y + r.h])];
        for (const r of marks) if (r[1] < 24 && r[3] - r[1] < 0.4 * H) mT = Math.max(mT, r[3] + 8 + half);
        // And beside what sits on its left or right edge (a desk's Key).
        let edgeL = 0, edgeR = 0;
        for (const r of marks) {
          // (Not a panel: wide, or tall and wide. A tall narrow strip, the
          // camera pad, or the Key, counts.)
          if (r[1] < 24 || r[2] - r[0] > 0.3 * W || (r[3] - r[1] > 0.4 * H && r[2] - r[0] > 0.2 * W)) continue;
          if (r[0] < 24) edgeL = Math.max(edgeL, r[2] + 8 + half);
          else if (r[2] > W - 24) edgeR = Math.max(edgeR, W - r[0] + 8 + half);
        }
        // Over the map's foot (the two numbers at its bottom left, while
        // nothing is picked): framed above them, so nothing sits under one.
        if (!live.current.selectedId) for (const r of marks) if (r[3] > H - 24 && r[1] > 0.5 * H && r[3] - r[1] < 0.3 * H) mB = Math.max(mB, H - r[1] + 8 + half);
        // The pick's sheet over the map's foot: the view is lifted by half
        // of it (the camera's offset), and what's framed sits above it.
        const inset = live.current.viewInset ?? 0;
        if (inset > 0) { const off = Math.min(H * 0.4, inset * 0.5); mT += off; mB += inset - off; }
        mL = Math.max(mL, edgeL); mR = Math.max(mR, edgeR);
        const availW = Math.max(60, (W - mL - mR) * fill), availH = Math.max(60, (H - mT - mB) * fill);
        let r = fitDistance(b.R), tx = b.c.x, ty = b.c.y, tz = b.c.z;
        for (let it = 0; it < 6; it++) {
          fitCam.position.set(tx + r * Math.sin(ph) * Math.sin(th), ty + r * Math.cos(ph), tz + r * Math.sin(ph) * Math.cos(th));
          fitCam.lookAt(tx, ty, tz);
          fitCam.updateMatrixWorld();
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          for (const p of pts) {
            vTmp.set(p[0], p[1], p[2]).project(fitCam);
            const x = ((vTmp.x + 1) / 2) * W, y = ((1 - vTmp.y) / 2) * H;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
          }
          const perPx = (2 * r * Math.tan((fitCam.fov * Math.PI) / 360)) / H;
          const dx = (x0 + x1) / 2 - (mL + (W - mR)) / 2, dy = (y0 + y1) / 2 - (mT + (H - mB)) / 2;
          rightVec.setFromMatrixColumn(fitCam.matrixWorld, 0); upVec.setFromMatrixColumn(fitCam.matrixWorld, 1);
          tx += (rightVec.x * dx - upVec.x * dy) * perPx; ty += (rightVec.y * dx - upVec.y * dy) * perPx; tz += (rightVec.z * dx - upVec.z * dy) * perPx;
          const f = Math.max((x1 - x0) / availW, (y1 - y0) / availH);
          r *= Math.max(0.6, Math.min(1.6, f || 1));
        }
        return { r: Math.max(60, r), x: tx, y: ty, z: tz };
      };
      let lastFrame: GraphNode[] | null = null;
      let seenRefit = live.current.refit ?? 0;
      let lastFly = 0;
      /** How near a flight to a pick comes: an island may come closer than
       *  anything else (it was made to fill the view), but a small one no
       *  nearer than its pieces 64 px apart, or a group of four fills the
       *  map with four huge symbols. */
      const flyRadius = (r: number, island: boolean) =>
        Math.min(fit.radius * 1.05, Math.max(fit.radius * (island ? 0.05 : 0.14), island ? (focalCss() * GATHER_PITCH) / 64 : 0, r));
      /** The last flight to a pick, to frame it again if the phone's sheet
       *  comes up (or changes height), or the map grows for it, just after:
       *  a frame worked out before would sit under the map's buttons. Not
       *  once you've moved the map yourself. */
      let flyRedo: { ids: string[]; th: number; ph: number; island: boolean; inset: number; h: number; at: number } | null = null;
      /** A unit's flow too big to read whole (a phone): the camera follows
       *  the trace close enough to read each tag, and shows the whole flow
       *  again when it ends. Set by the flight to the flow; off once you
       *  move the camera yourself. */
      let follow: { at: number; whole: { r: number; th: number; ph: number; x: number; y: number; z: number } } | null = null;
      let following = false;
      /** Where an island is seen from: from well above, so its rows don't
       *  squash together, with its long side across the view; on the ball,
       *  face on. */
      const islandLook = (c: { x: number; y: number; z: number }) => {
        let th = faceToward(c), ph = upright(sph.phi);
        const g = live.current.globe;
        const ny = c.y - (g.orb?.y ?? g.shell?.y ?? 0), l = Math.hypot(c.x, ny, c.z);
        if ((g.orb || g.shell) && l > 1) { th = phiNear(Math.atan2(c.x, c.z), sph.theta); ph = Math.min(PHI_MAX, Math.max(PHI_MIN, Math.acos(ny / l))); }
        else {
          if (Math.hypot(c.x, c.z) > 20) th = phiNear(Math.atan2(c.x, c.z), sph.theta);
          // A unit laid out by its flow reads like its drawing: from nearly
          // straight above, so its rows don't squash together.
          ph = flowIsle ? PHI_MIN + 0.04 : Math.min(ph, 0.62);
        }
        return { th, ph };
      };
      /** The tilt a fit looks from: the shape's best (flat from higher up). */
      const tilt0 = () => live.current.tilt ?? 1.15;
      let lastCam = live.current.camera?.nonce ?? 0;
      let lastShot = live.current.capture?.nonce ?? 0;
      /** The whole site, framed: Collapsed frames what stands (the site and
       *  its roots), not the empty floors under them. */
      const wholeIds = (list: string[]) => {
        const on = list.filter((id) => idx.has(id));
        if (live.current.nest !== "collapsed") return on;
        const top = on.filter((id) => { const p = infoArr[idx.get(id)!]?.parentId; return id === HUB || !p || p === HUB; });
        return top.length >= 2 ? top : on;
      };
      let seenNest: string | null = null;
      const flyToFit = (dur?: number, ez = ease.inOut) => {
        const v = fitView(wholeIds(lastFrame?.map((n) => n.id) ?? ids), sph.theta, tilt0(), (live.current.showcase ? 1 : 0.96) * (live.current.nest === "collapsed" ? 0.9 : 1));
        if (!v) return;
        fit = { radius: v.r, tx: v.x, ty: v.y, tz: v.z };
        refDist = v.r;
        startFlight({ r: v.r, th: sph.theta, ph: tilt0(), x: v.x, y: v.y, z: v.z }, dur, ez);
      };
      let refDist = 2400;
      const syncCamera = (now: number) => {
        const fa = live.current.frame;
        const refit = live.current.refit ?? 0;
        if (refit !== seenRefit) { seenRefit = refit; movedAt = now; flyToFit(800); }
        // Collapsed and Expanded frame what each shows: switching glides to
        // it (not while something is picked: that keeps its frame).
        const nestNow = live.current.nest ?? "expanded";
        if (nestNow !== seenNest) {
          const was = seenNest;
          seenNest = nestNow;
          if (was !== null && lastFrame && !live.current.selectedId) { movedAt = now; flyToFit(800); }
        }
        if (fa && fa !== lastFrame && ids.length) {
          const firstFit = !lastFrame;
          lastFrame = fa;
          const v = fitView(wholeIds(fa.map((n) => n.id)), firstFit ? 0.7 : sph.theta, tilt0(), (live.current.showcase ? 1 : 0.96) * (live.current.nest === "collapsed" ? 0.9 : 1));
          if (v) {
            const radius = v.r;
            fit = { radius, tx: v.x, ty: v.y, tz: v.z };
            refDist = radius;
            if (firstFit) {
              const building = now < buildEnd;
              // The entrance: the camera flies in from high above and round,
              // settling as the last level grows in.
              sph.radius = radius * (building ? 1.9 : 1); sph.theta = 0.7 + (building ? 0.75 : 0); sph.phi = building ? 0.55 : tilt0();
              target.set(v.x, v.y, v.z);
              Object.assign(want, { radius, theta: 0.7, phi: tilt0(), tx: v.x, ty: v.y, tz: v.z });
              if (building) { flight = { t0: now, dur: T.BUILD_CAMERA * TS, ez: ease.fluid, lift: 0, a: { r: sph.radius, th: sph.theta, ph: sph.phi, x: v.x, y: v.y, z: v.z }, b: { r: radius, th: 0.7, ph: tilt0(), x: v.x, y: v.y, z: v.z } }; }
            } else startFlight({ r: radius, th: sph.theta, ph: tilt0(), x: v.x, y: v.y, z: v.z }, 800);
          }
        }
        // The floors' clear lane is sized to the whole view on this screen
        // and to the tilt (a ring seen at a slant squeezes the lane at its
        // near and far sides by cos of the tilt), so the edge stays clear
        // of the things all the way round: build them again when that
        // changes (a new fit, a new size, a new tilt).
        if (H > 0 && live.current.globe) {
          const pp = refDist / focalCss() / Math.max(0.18, Math.abs(Math.cos(sph.phi)));
          // The scale is kept either way, but only a shape with lanes is
          // built again for it: the ball and the shell draw none, so a tilt
          // would throw theirs away and rebuild them for nothing. (A change
          // of shape builds its floors in rebuild, with this scale.)
          if (Math.abs(pp - floorPerPx) > floorPerPx * 0.15) {
            floorPerPx = pp;
            const g = live.current.globe;
            if (!g.shell && !g.orb) buildFloors(g);
          }
        }
        // The camera pad: one move per press.
        const cm = live.current.camera;
        if (cm && cm.nonce !== lastCam) {
          lastCam = cm.nonce;
          lastInput = now;
          movedAt = now;
          const at = { r: sph.radius, th: sph.theta, ph: sph.phi, x: target.x, y: target.y, z: target.z };
          const lo = Math.max(60, fit.radius * 0.1), hi = fit.radius * 2.5;
          if (cm.move === "fit") flyToFit(700);
          else if (cm.move === "left" || cm.move === "right") startFlight({ ...at, th: at.th + (cm.move === "left" ? -0.6 : 0.6) }, 600);
          else if (cm.move === "up" || cm.move === "down") startFlight({ ...at, ph: Math.max(0.05, Math.min(1.5, upright(at.ph) + (cm.move === "up" ? -0.3 : 0.3))) }, 600);
          else if (cm.move === "in" || cm.move === "out") startFlight({ ...at, r: Math.max(lo, Math.min(hi, at.r * (cm.move === "in" ? 0.7 : 1.4))) }, 600);
          else if (cm.move === "top") startFlight({ ...at, ph: 0.05, x: fit.tx, y: fit.ty, z: fit.tz, r: Math.max(at.r, fit.radius) }, 800);
          else if (cm.move === "side") startFlight({ ...at, ph: 1.45, x: fit.tx, y: fit.ty, z: fit.tz, r: Math.max(at.r, fit.radius) }, 800);
        }
        const fly = live.current.flyTo;
        if (fly && fly.nonce !== lastFly && fly.ids.length && ids.length) {
          const known = fly.ids.filter((id) => idx.has(id));
          const b = boundsOf(known);
          if (b) {
            lastFly = fly.nonce;
            const { th, ph } = fly.island ? islandLook(b.c) : { th: faceToward(b.c), ph: upright(sph.phi) };
            // An island fills the view (it was made to fit it); it may come
            // closer than anything else does.
            const v = fitView(known, th, ph, fly.island ? 0.88 : 0.8, live.current.sideRoom) ?? { r: fitDistance(b.R), x: b.c.x, y: b.c.y, z: b.c.z };
            startFlight({ r: flyRadius(v.r, !!fly.island), th, ph, x: v.x, y: v.y, z: v.z });
            flyRedo = { ids: known, th, ph, island: !!fly.island, inset: live.current.viewInset ?? 0, h: H, at: now };
            follow = fly.island && flowIsle ? { at: now, whole: { r: flyRadius(v.r, true), th, ph, x: v.x, y: v.y, z: v.z } } : null;
            following = false;
          }
        }
        if (flyRedo && (movedAt > flyRedo.at || now - flyRedo.at > 2500)) flyRedo = null;
        if (flyRedo && ((live.current.viewInset ?? 0) !== flyRedo.inset || H !== flyRedo.h)) {
          flyRedo.inset = live.current.viewInset ?? 0; flyRedo.h = H;
          const v = fitView(flyRedo.ids, flyRedo.th, flyRedo.ph, flyRedo.island ? 0.88 : 0.8, live.current.sideRoom);
          if (v) {
            startFlight({ r: flyRadius(v.r, flyRedo.island), th: flyRedo.th, ph: flyRedo.ph, x: v.x, y: v.y, z: v.z }, flight ? Math.max(350, flight.dur - (now - flight.t0)) : 450);
            if (follow) follow.whole = { r: flyRadius(v.r, flyRedo.island), th: flyRedo.th, ph: flyRedo.ph, x: v.x, y: v.y, z: v.z };
          }
        }
        // Find: frame its matches once the search settles; when it's
        // cleared, back to where you were, unless you've moved since.
        const ff = live.current.frameFound ?? null;
        if (ff !== seenFindFrame) {
          seenFindFrame = ff;
          if (ff !== null && anyFound) frameFoundNow(now);
        }
        // (Something picked keeps the camera on it.)
        if (ff === null && preFind) {
          if (movedAt < findFlownAt && !live.current.selectedId) startFlight(preFind, 800);
          preFind = null;
        }
      };
      /** Turn toward a place when it sits behind the middle, a little. */
      const faceToward = (c: { x: number; z: number }) => {
        let th = sph.theta;
        if (Math.hypot(c.x, c.z) > 20) {
          const at = Math.atan2(c.x, c.z);
          let d = at - th;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          if (Math.abs(d) > Math.PI / 2) th += Math.sign(d) * Math.min(0.8, Math.abs(d) - Math.PI / 2 + 0.3);
        }
        return th;
      };
      frameFoundRef.current = () => { movedAt = 0; frameFoundNow(performance.now()); };
      let seenFindFrame: number | null = live.current.frameFound ?? null;
      let preFind: { r: number; th: number; ph: number; x: number; y: number; z: number } | null = null;
      let findFlownAt = 0;
      /** Frame every match, clear of the results over the map. Most of the
       *  site matching: the whole site is the frame already. */
      const frameFoundNow = (now: number) => {
        const list: string[] = [];
        const parents = new Set<number>();
        for (let i = 0; i < ids.length; i++) if (foundArr[i]) { list.push(ids[i]); if (parentIdx[i] >= 0) parents.add(parentIdx[i]); }
        if (!list.length) return;
        // The matches gathered as an island (all in one group): framed as a
        // tap on that group frames it, close enough to read every piece.
        if (islandArr.length === ids.length && list.some((id) => islandArr[idx.get(id) ?? -1] === 1)) {
          const isle: string[] = [];
          for (let i = 0; i < ids.length; i++) if (islandArr[i]) isle.push(ids[i]);
          const bi = boundsOf(isle);
          if (!bi) return;
          const { th, ph } = islandLook(bi.c);
          const v = fitView(isle, th, ph, 0.88, live.current.sideRoom);
          if (!v) return;
          if (!preFind || movedAt > findFlownAt) preFind = { r: sph.radius, th: sph.theta, ph: sph.phi, x: target.x, y: target.y, z: target.z };
          findFlownAt = now;
          startFlight({ r: flyRadius(v.r, true), th, ph, x: v.x, y: v.y, z: v.z }, 900);
          return;
        }
        // Most of the site matching: the whole site is the frame. A few
        // groups holding them all: those come into the frame too, so you
        // see what the matches hang from.
        const all = list.length > 0.6 * ids.length;
        const frameIds = all ? (lastFrame?.map((n) => n.id) ?? ids).filter((id) => idx.has(id)) : parents.size <= 3 ? [...list, ...[...parents].map((p) => ids[p])] : list;
        const b = boundsOf(frameIds);
        if (!b) return;
        const th = all ? sph.theta : faceToward(b.c), ph = all ? tilt0() : upright(sph.phi);
        const v = fitView(frameIds, th, ph, all ? 1 : 0.84, live.current.sideRoom);
        if (!v) return;
        const radius = all ? v.r : Math.min(fit.radius * 1.05, Math.max(fit.radius * 0.18, v.r));
        // Already framed about so: stay put (no flight for nothing).
        const off = Math.hypot(v.x - target.x, v.y - target.y, v.z - target.z) / Math.max(1, sph.radius);
        if (Math.abs(radius - sph.radius) / Math.max(1, sph.radius) < 0.1 && off < 0.06 && Math.abs(th - sph.theta) < 0.08) return;
        if (!preFind || movedAt > findFlownAt) preFind = { r: sph.radius, th: sph.theta, ph: sph.phi, x: target.x, y: target.y, z: target.z };
        findFlownAt = now;
        startFlight({ r: radius, th, ph, x: v.x, y: v.y, z: v.z }, 900);
      };

      // ── Frame ──────────────────────────────────────────────────────────
      let raf = 0;
      let lastT = performance.now();
      let lastTone = "";
      let labelsDirty = true;
      let lastLabelPass = 0;
      /** Each edge marker as the loop last left it (the node, its count's
       *  node, shown or not, its words, its size, its spot), so a frame
       *  writes only what changed and measures only when the count's
       *  width does. */
      const edgeWas: Array<{ el: HTMLButtonElement; label: Element | null; on: boolean; text: string; w: number; h: number; to: string } | null> = [null, null, null, null];
      type Cand = { i: number; floor?: number; pri: number; x: number; y: number; tier: Tier; text: string; nodePx: number; key: string; muted?: boolean; markRole?: MapRole | null; held?: [string, string];
        /** Named whatever symbols stand round it: what you picked, a piece on the running flow. */
        must?: boolean;
        /** What you found: named where its name comes close to another symbol, never where it would lie on one. */
        near?: boolean;
        /** How wide the pass laid it out, and whether it slid it clear of a panel: between passes the name rides its point by these. */
        w?: number; slid?: boolean;
        /** The spot round its point the pass gave it (lib/mapNames lists them). */
        side?: number;
        /** A carried line's tip (world), its name's key, and the way its stub runs on screen: the name sits past the tip. */
        tip?: readonly number[]; tipKey?: string; dir?: [number, number] };
      let placed = new Map<string, Cand>();
      /** Names that turning or zooming would take off or bring on: one
       *  that something passes over keeps its place a moment, and a new one
       *  waits until it has had room a moment, so as the map turns the names
       *  don't come and go (owner, Dec 9: "things still dissappear"). */
      const nameBlocked = new Map<string, number>(), nameWait = new Map<string, number>();
      const NAME_HOLD = 320, NAME_WAIT = 420;
      /** Each point's name as the pass shows it, cut once when the points
       *  change (rebuild), not for every point on every pass. */
      let nameText: string[] = [];
      /** The balls a name may not sit on, by where they are on screen (40 px
       *  cells), filled at the start of each pass. */
      const nameGrid = new Map<number, number[]>();
      let dbgTicks = 0;
      // The frame loop's own lists, kept from one frame to the next and
      // emptied and filled again each time, so a turning map makes no new
      // arrays or maps 60 times a second: the draw order, each point's
      // distance and depth (sized in rebuild, when the points change), and
      // the links' headers.
      const order: number[] = [];
      let depthOf = new Float32Array(0), viewZ = new Float32Array(0);
      const jSum = new Map<number, [number, number, number, number, number, number]>();
      const kidR = new Map<number, number>();
      const junction = new Map<number, [number, number, number]>();
      const trunk = new Map<number, { c: [number, number, number]; a: number; ink: boolean }>();
      const debugFrames: Array<[number, number]> | null = dbgOn ? [] : null;
      const frame = () => {
        if (disposed) return;
        raf = requestAnimationFrame(frame);
        const now = performance.now();
        const dt = Math.min(64, now - lastT);
        lastT = now;
        if (!onScreen || document.hidden) return;
        dbgTicks++;
        rebuild();
        syncLights(now);
        syncFound();
        syncWatch();
        syncIsolate();
        syncFocus();
        syncCamera(now);
        syncArrivals(now);
        // Play pressed: the turn starts now (no wait).
        const spinNow = live.current.spin ?? 0;
        if (spinNow !== spinSeen) {
          spinSeen = spinNow;
          idleTurned = 0; heldAt = 0; lastInput = Math.min(lastInput, now - T.PLAY_REST);
          if (now < buildEnd) endBuild();
          wakeUp(600);
        }
        // The slow turn starts by itself: wake for it once it's due.
        if (now > wakeUntil && !flight && !anyAnimating && now > buildEnd) {
          const P0 = live.current;
          if (playOn()) {
            // Held by something on the map: wait a beat after it lets go.
            if (P0.selectedId || hoverId !== null || hoverEdge || P0.traceId || dragging) heldAt = now;
            else if (now - lastInput > T.PLAY_REST && now - heldAt > T.PLAY_BEAT) wakeUp(300);
          } else if (idleTurned < Math.PI * 2 && now - lastInput > T.IDLE_START) {
            if (P0.motion !== false && !reduced && !P0.selectedId && hoverId === null && !pointerIn && !P0.traceId) wakeUp(300);
          }
        }
        if (now > wakeUntil) return;
        if (!nodeMesh) return;
        const P = live.current;
        const dk = P.tone !== "light";
        const mode = dk ? "dark" : "light";
        const toneKey = `${mode}`;
        if (toneKey !== lastTone) {
          lastTone = toneKey;
          for (const id of [...labels.keys()]) dropLabel(id);
          const g = P.globe;
          buildGround(g); buildFloors(g);
          ripMat.blending = dk ? THREE.AdditiveBlending : THREE.NormalBlending; ripMat.needsUpdate = true;
          pulseMat.blending = dk ? THREE.AdditiveBlending : THREE.NormalBlending; pulseMat.needsUpdate = true;
          sparkMat.blending = dk ? THREE.AdditiveBlending : THREE.NormalBlending; sparkMat.needsUpdate = true;
          shadowMat.color.setRGB(...hexLin(dk ? "#000000" : "#1f2a38"));
          labelsDirty = true;
        }
        const bgHex = dk ? MAP_BG.dark : themeColor("--color-surface", MAP_BG.light);
        const bg = hexLin(bgHex);
        // Haze: the light page or the night sky behind it.
        if (!scene.fog) scene.fog = new THREE.Fog(new THREE.Color(), 1, 2);
        (scene.fog as InstanceType<Three["Fog"]>).color.setRGB(bg[0], bg[1], bg[2]);
        U.uBgLight.value.set(bg[0], bg[1], bg[2]);
        U.uDark.value = dk ? 1 : 0;
        U.uSurface.value.set(...hexLin(dk ? "#1b1e24" : themeColor("--color-surface", "#ffffff")));
        U.uSheetEdge.value.set(...hexLin(SHEET_EDGE_LIGHT));
        const brand = dk ? ACCENT.focusOnDark : ACCENT.focus;
        setV3(U.uSel.value, hexLin(brand));
        setV3(U.uStar.value, hexLin(themeColor("--state-held", "#d97706")));
        setV3(U.uInk.value, hexLin(dk ? "#ffffff" : "#1f2a38"));
        setV3(U.uHover.value, hexLin(dk ? "#ffffff" : "#414a56"));
        setV3(U.uFind.value, hexLin(dk ? "#f1f4f8" : "#1f2733"));
        const curHex = themeColor("--color-current", dk ? "#73a3fd" : "#2262e6");
        const draftHex = themeColor("--color-complement", "#8ca1cf");

        // ── Camera ───────────────────────────────────────────────────────
        let moving = false;
        // Only the slow turn moves the view (Play's, or the idle one).
        let turnOnly = false;
        if (flight) {
          heldAt = now;   // a flight holds Play's turn too
          const t = Math.min(1, (now - flight.t0) / flight.dur);
          const e = flight.ez(t);
          const a = flight.a, b = flight.b;
          sph.radius = (a.r + (b.r - a.r) * e) * (1 + flight.lift * Math.sin(Math.PI * t));
          sph.theta = a.th + (b.th - a.th) * e;
          sph.phi = a.ph + (b.ph - a.ph) * e;
          target.set(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, a.z + (b.z - a.z) * e);
          moving = true;
          if (t >= 1) { flight = null; Object.assign(want, { radius: b.r, theta: b.th, phi: b.ph, tx: b.x, ty: b.y, tz: b.z }); }
        } else {
          const idle = now - lastInput;
          const sel = P.selectedId;
          if (playOn()) {
            // Play: turning until Pause. Using the map holds the turn (the
            // pointer on a thing or a line, a pick, a Find trace, a drag, a
            // view change); it picks up again by itself, easing in, 2.5 s
            // after a drag, a scroll or a click and a beat after the rest
            // let go. Nothing here turns Play off.
            const held = !!sel || hoverId !== null || !!hoverEdge || !!P.traceId || dragging || anyAnimating || now <= buildEnd;
            if (held) heldAt = now;
            const since = Math.min(idle - T.PLAY_REST, now - heldAt - T.PLAY_BEAT);
            if (!held && since > 0) {
              const step = (T.IDLE_SPEED / 1000) * dt * Math.min(1, since / T.IDLE_RAMP);
              want.theta += step;
              moving = true;
              spinAt = now;
            }
          } else {
            // Without Play: a slow turn when nobody has touched it for a
            // while, once round.
            const canTurn = P.motion !== false && !reduced && !sel && hoverId === null && !pointerIn && !P.traceId && now > buildEnd && idleTurned < Math.PI * 2 && !anyAnimating;
            if (canTurn && idle > T.IDLE_START) {
              const ramp = Math.min(1, (idle - T.IDLE_START) / T.IDLE_RAMP);
              const step = (T.IDLE_SPEED / 1000) * dt * ramp;
              want.theta += step; idleTurned += step;
              moving = true;
              spinAt = now;
            }
          }
          // Following the trace: where its heads are now, close enough to
          // read (about 34 px a unit of the layout), all of them in view.
          if (follow && (movedAt > follow.at || !flowIsle || reduced)) { follow = null; following = false; }
          if (follow && flowIsle && fTimes && fT >= 0) {
            const tanH = Math.tan((camera.fov * Math.PI) / 360);
            const readR = (flowIsle.step * H) / (2 * (W < 640 ? 34 : 28) * tanH);
            const done = fT >= fTimes.end - 1e-6 || fShow < 1;
            if (readR < follow.whole.r * 0.85 && !done && fHeads.length) {
              // The heads near the middle of them (a far branch may run off
              // the edge a moment, rather than the view going too small to
              // read again).
              const med = (k: number) => { const v = fHeads.map((h) => h.p[k]).sort((a, b) => a - b); return v[v.length >> 1]; };
              const mx = med(0), mz = med(2), reach = flowIsle.step * 5;
              let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
              for (const h of fHeads) {
                if (Math.hypot(h.p[0] - mx, h.p[2] - mz) > reach) continue;
                x0 = Math.min(x0, h.p[0]); x1 = Math.max(x1, h.p[0]); y0 = Math.min(y0, h.p[1]); y1 = Math.max(y1, h.p[1]); z0 = Math.min(z0, h.p[2]); z1 = Math.max(z1, h.p[2]);
              }
              const span = Math.hypot(x1 - x0, z1 - z0) + flowIsle.step * 2;
              const r = Math.min(follow.whole.r, Math.max(readR, span / (1.2 * tanH * Math.min(1, W / H))));
              Object.assign(want, { radius: r, theta: phiNear(follow.whole.th, sph.theta), phi: follow.whole.ph, tx: (x0 + x1) / 2, ty: (y0 + y1) / 2, tz: (z0 + z1) / 2 });
              following = true;
            } else if (done && following) {
              following = false;
              Object.assign(want, { radius: follow.whole.r, theta: phiNear(follow.whole.th, sph.theta), phi: follow.whole.ph, tx: follow.whole.x, ty: follow.whole.y, tz: follow.whole.z });
            }
          }
          const k = chase(dt, following ? T.CAM_TAU * 2.5 : dragging ? T.CAM_TAU_DRAG : T.CAM_TAU);
          const dr = want.radius - sph.radius, dth = want.theta - sph.theta, dph = want.phi - sph.phi;
          sph.radius += dr * k; sph.theta += dth * k; sph.phi += dph * k;
          target.x += (want.tx - target.x) * k; target.y += (want.ty - target.y) * k; target.z += (want.tz - target.z) * k;
          if (Math.abs(dr) > 0.05 || Math.abs(dth) > 1e-4 || Math.abs(dph) > 1e-4 || Math.abs(want.tx - target.x) + Math.abs(want.ty - target.y) + Math.abs(want.tz - target.z) > 0.05) moving = true;
          // The slow turn stepped this frame and nothing else moves the view:
          // no zoom, tilt or slide with it, no faster turn still settling.
          turnOnly = spinAt === now && Math.abs(dr) <= 0.05 && Math.abs(dth) <= 0.02 && Math.abs(dph) <= 1e-4 && Math.abs(want.tx - target.x) + Math.abs(want.ty - target.y) + Math.abs(want.tz - target.z) <= 0.05;
        }
        // A phone sheet covers the bottom: keep the subject above it.
        const inset = P.viewInset ?? 0;
        if (inset > 0) camera.setViewOffset(W, H, 0, Math.min(H * 0.4, inset * 0.5), W, H); else if (camera.view) camera.clearViewOffset();
        applyCamera();
        camera.updateProjectionMatrix();
        if (now - awayCheck > 250) {
          awayCheck = now;
          const away = Math.abs(sph.radius / Math.max(1, fit.radius) - 1) > 0.2 || Math.hypot(target.x - fit.tx, target.y - fit.ty, target.z - fit.tz) > 0.15 * fit.radius
            || Math.abs(phiNear(sph.phi, tilt0()) - tilt0()) > 0.6;
          if (away !== lastAway) { lastAway = away; P.onAway?.(away); }
        }
        // Light from the upper left, fixed to the world: highlights slide as
        // the map turns.
        vTmp.set(-0.45, 0.8, 0.4).normalize().transformDirection(camera.matrixWorldInverse);
        U.uLightDir.value.copy(vTmp);
        const fc = focalCss();
        U.uFocal.value = fc * dpr;
        const layoutR = Math.max(200, P.globe.ground.R);
        const dCam = sph.radius;
        const Rv = Math.max(60, Math.min(layoutR, Math.max(0.55 * dCam, 0.35 * layoutR)));
        // Depth haze, gentle: nothing in front, about a quarter at the back
        // edge, so far things still read in their own color.
        const fogNear = Math.max(1, dCam - 0.2 * Rv), fogFar = fogNear + 4.3 * Rv;
        (scene.fog as InstanceType<Three["Fog"]>).near = fogNear;
        (scene.fog as InstanceType<Three["Fog"]>).far = fogFar;
        const fogAt = (d: number) => Math.max(0, Math.min(1, (d - fogNear) / (fogFar - fogNear)));

        // ── Trace source ─────────────────────────────────────────────────
        const hoverEff = hoverId !== null && now - hoverSince >= T.HOVER_INTENT ? hoverId : null;
        const traceIdx = P.traceId ? idx.get(P.traceId) ?? null : null;
        const selIdx = P.selectedId ? idx.get(P.selectedId) ?? null : null;
        if (selIdx !== null && !flight && selLanded !== P.selectedId) selLanded = P.selectedId!;
        if (selIdx === null) selLanded = "";
        const src = hoverEff ?? traceIdx ?? (selIdx !== null && selLanded === P.selectedId ? selIdx : null);
        const tKey = src !== null ? `${ids[src]}|${ids.length}` : "";
        if (tKey !== traceKey) {
          traceKey = tKey;
          chain = [];
          chainSet = new Uint8Array(ids.length);
          if (src !== null) {
            let c = src;
            while (c >= 0 && !chainSet[c]) { chain.unshift(c); chainSet[c] = 1; c = parentIdx[c]; }
            traceT0 = now; traceDur = (reduced ? 0 : traceLength(Math.max(1, chain.length - 1))) * TS;
          }
        }

        // ── Points ───────────────────────────────────────────────────────
        const phoneK = Math.max(0.85, Math.min(1, Math.min(W, H) / 400));
        const subj = P.subject ?? [];
        const preview = P.preview ?? null;
        const pickedRole = selIdx !== null ? infoArr[selIdx]?.role : undefined;
        const guard = brandNeedsGuard(brand, dk, pickedRole ? KIND[mode][pickedRole] : undefined);
        U.uGuard.value = guard ? 1 : 0;
        const kRecede = chase(dt, T.RECEDE_TAU), kRestore = chase(dt, T.RESTORE_TAU), kScale = chase(dt, T.SCALE_TAU);
        order.length = 0;
        let anim = false;
        const n = ids.length;
        // Positions first (links and labels read them).
        const ptOf = (s: PointState, isExit: boolean) => {
          if (s.mode === "rest") return;
          const t = (now - s.t0 - s.delay) / s.dur;
          if (t < 0) { anim = true; return; }
          const u = Math.min(1, t);
          const e = s.mode === "exit" ? ease.accel(u) : s.mode === "stay" ? ease.inOut(u) : ease.fluid(u);
          s.x = s.fx + (s.tx - s.fx) * e; s.y = s.fy + (s.ty - s.fy) * e; s.z = s.fz + (s.tz - s.fz) * e;
          const tf = Math.min(1, Math.max(0, (now - s.t0 - s.delay) / s.fadeDur));
          s.fade = s.mode === "exit" ? s.fade0 * (1 - tf) : s.mode === "stay" ? Math.max(s.fade0, 1) : s.fade0 + (1 - s.fade0) * tf;
          if (u >= 1 && !isExit) { s.mode = "rest"; s.x = s.tx; s.y = s.ty; s.z = s.tz; s.fade = 1; }
          anim = true;
        };
        for (let i = 0; i < n; i++) { const s = st.get(ids[i]); if (s) ptOf(s, false); }
        for (const s of exits) ptOf(s, true);
        exits = exits.filter((s, j) => { const keep = now - s.t0 - s.delay < s.dur; if (!keep) exitIds[j] = ""; return keep; });
        exitIds = exitIds.filter(Boolean);
        anyAnimating = anim;

        // Depth order, far first, so soft edges blend over what's behind.
        // Sorted by depth along the view, the depth the GPU tests: each
        // symbol faces the camera, so that is its depth all over. Sorted by
        // straight-line distance, two near the edge of the view came in the
        // wrong order now and then as it turned, and the nearer one's soft
        // edge or glow hid the other for a frame (owner, Dec 9).
        camera.getWorldDirection(camFwd);
        for (let i = 0; i < n; i++) {
          const s = st.get(ids[i]);
          if (!s) { depthOf[i] = -1; viewZ[i] = 0; continue; }
          const dx = s.x - camera.position.x, dy = s.y - camera.position.y, dz = s.z - camera.position.z;
          depthOf[i] = Math.hypot(dx, dy, dz);
          viewZ[i] = dx * camFwd.x + dy * camFwd.y + dz * camFwd.z;
          order.push(i);
        }
        // Far to near, with the pick, its trace and what you point at drawn
        // last, so no angle puts something in front of what you chose.
        {
          const top = (i: number) => (i === selIdx || i === hoverId || (chain.length > 0 && chainSet[i] === 1) ? 1 : 0);
          order.sort((a, b) => top(a) - top(b) || viewZ[b] - viewZ[a]);
        }
        const curRgb = hexLin(curHex), draftRgb = hexLin(draftHex);
        let slot = 0;
        const writePoint = (s: PointState, px: number, pad: number, k: number, col: [number, number, number], kind: number, selMode: number, selT: number, pip: [number, number, number], front = false, dot = false) => {
          aIcon[slot] = dot ? -1 : s.icon;
          // In front: drawn on the same line of sight, nearer the eye, so it
          // sits in the same place on screen but nothing hides it. A folded
          // dot a touch further back, so what stands always covers it.
          const f = front ? 0.55 : dot ? 1.03 : 1;
          const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
          const dist = Math.max(1, Math.hypot(cx - s.x, cy - s.y, cz - s.z) * f);
          const world = ((px + pad) * dist) / fc;
          vPos.set(cx + (s.x - cx) * f, cy + (s.y - cy) * f, cz + (s.z - cz) * f);
          vScale.set(world, world, 1);
          m4.compose(vPos, camera.quaternion, vScale);
          nodeMesh!.setMatrixAt(slot, m4);
          aColor[slot * 3] = col[0]; aColor[slot * 3 + 1] = col[1]; aColor[slot * 3 + 2] = col[2];
          aKind[slot] = kind;
          aSel[slot * 2] = selMode; aSel[slot * 2 + 1] = selT;
          aPadK[slot * 2] = pad; aPadK[slot * 2 + 1] = k;
          aPip[slot * 3] = pip[0]; aPip[slot * 3 + 1] = pip[1]; aPip[slot * 3 + 2] = pip[2];
          slot++;
        };
        const NONE: [number, number, number] = [0, 0, 0];
        const glowAll = P.glow !== false;
        const sel = selIdx;
        const branchOn = chain.length > 0;
        // Room on screen (owner, Dec 8: "when things over lap they become
        // very hard to click and see. having space brings clarity"). What
        // stands is decided by Collapsed or Expanded and what you picked or
        // asked for, never by crowding: a group is all there or closed
        // (owner, Dec 9: "what you have here is deception"). Room is won by
        // size instead: each floor drawn as small as its tightest few need,
        // measured where they're laid out, so nothing changes as the map
        // turns (owner, Dec 8: "certain angles makes things dissapeaar").
        if (sOn.length === ids.length && sx.length === ids.length && place3.length === ids.length * 3) {
          // Clear space between symbols: 10 px on a desk, 15 on touch.
          const GAP = coarse ? 15 : 10, STAY = 0.8;
          const pxPerU = focalCss() / Math.max(1, sph.radius);
          foldBig.length = 0;
          sCap.fill(1e6); standIn.fill(0);
          // A picked group's island claims its room before anything else
          // but the pick and its trace, and its pieces, a fixed step apart,
          // need only a little clear space between them and their smallest
          // readable size: framed, every piece stands; pulled far back, they
          // fold into dots like the rest, never on top of each other.
          const ISLAND_GAP = 3;
          const isle = islandArr.length === ids.length;
          const isl = (i: number) => isle && islandArr[i] === 1;
          const always = (i: number): boolean => {
            const role = infoArr[i]?.role ?? "document";
            return sel === i || (branchOn && chainSet[i] === 1) || ANCHOR.has(role);
          };
          /** How far a symbol reaches from its middle: a solid one (a unit,
           *  a pump, a sheet) is drawn square, so its corners reach past the
           *  circle; the room is measured to what you see. */
          const ext = (i: number) => reachOf(infoArr[i]?.role ?? "document");
          /** The least that can still be read and hit (what always stands
           *  may be drawn this small to fit). */
          const rRead = (i: number) => (readPx(infoArr[i]?.role ?? "document") / 2) * ext(i);
          /** Two of what always stands that come close share the room: each
           *  keeps its smallest readable size first, the rest goes by size. */
          const share = (i: number, j: number) => {
            const wi = sWant[i] * ext(i), wj = sWant[j] * ext(j), d = Math.hypot(sx[j] - sx[i], sy[j] - sy[i]);
            const floorOf = (k: number, w: number) => (ANCHOR.has(infoArr[k]?.role ?? "site") ? Math.min(w, rRead(k)) : rRead(k));
            const mi = floorOf(i, wi), mj = floorOf(j, wj);
            // An island's pieces squeeze to a little clear space only when
            // the view is small; with room, the same gap as everything else
            // (owner, Dec 6: "we cant cramp it").
            const room = d - (isle && islandArr[i] && islandArr[j] ? Math.max(ISLAND_GAP, Math.min(GAP * STAY, 0.3 * d - 3)) : GAP * STAY);
            if (room >= Math.max(wi, mi) + Math.max(wj, mj) || wi + wj <= 0) return;
            const gi = Math.max(0, wi - mi), gj = Math.max(0, wj - mj), over = gi + gj;
            const extra = Math.max(0, room - mi - mj);
            const ri = mi + (over > 0 ? (gi / over) * extra : 0), rj = mj + (over > 0 ? (gj / over) * extra : 0);
            sCap[i] = Math.min(sCap[i], ri / ext(i)); sCap[j] = Math.min(sCap[j], rj / ext(j));
          };
          // Collapsed or Expanded, never a few of a group (owner, Dec 9:
          // "i would liike to have a collapsed mode all thinghs are nested
          // and you onl;y see roots then exploded all things un un collapsed
          // and everything is there"). Collapsed: the roots stand, each
          // saying what it holds, and the rest stays inside until you open
          // it (its island) or ask for it (Find, Only this). Expanded:
          // everything stands, each floor drawn as small as it must be to
          // fit, all of it one size.
          const shut = P.nest === "collapsed";
          const rootish = (i: number) => { const p = parentIdx[i]; return p < 0 || ids[p] === HUB; };
          const asked = (i: number) => (anyFound && (foundArr[i] === 1 || foundPath[i] === 1)) || (!!focus && focus[i] === 1);
          shutArr.fill(0); askArr.fill(0);
          // What always stands claims its room first (the pick, its trace),
          // then the pick's island, so nothing else stands in their way; then
          // the rest, a group before what it holds.
          for (let pass = 0; pass < 3; pass++) for (let k = 0; k < treeOrder.length; k++) {
            const i = treeOrder[k];
            if ((always(i) ? 0 : isl(i) ? 1 : 2) !== pass) continue;
            const p = parentIdx[i];
            let ok: boolean, pathUp = false;
            if (always(i)) ok = true;
            else if (p >= 0 && foldTo[p] === 1 && !always(p) && !(shut && asked(i))) { ok = false; if (shut) shutArr[i] = 1; }   // in a folded group
            else if (p >= 0 && infoArr[p]?.open && (infoArr[i]?.kind === "document" || infoArr[i]?.kind === "docgroup")) ok = true;   // you opened it
            else if (p < 0) ok = true;
            else if (!shut || isl(i) || rootish(i) || p === sel || (branchOn && chainSet[p] === 1)) ok = true;
            else if (!asked(i)) { ok = false; shutArr[i] = 1; }
            // What you asked for all stands: the matches (or the branch you
            // kept) at their floor's size, so every one fits; the way down
            // to them shares its room like the roots.
            else { ok = true; if (anyFound && foundPath[i] === 1 && foundArr[i] !== 1) pathUp = true; else askArr[i] = 1; }
            if (dbgOn && foldTo[i] !== (ok ? 0 : 1)) { dbgFlips++; dbgFlipBy.set(i, (dbgFlipBy.get(i) ?? 0) + 1); }
            foldTo[i] = ok ? 0 : 1;
            foldBy[i] = -1;
            // What always stands, and the island's pieces, share the room
            // they have: each drawn no wider than it.
            if (ok && (always(i) || isl(i) || (shut && (rootish(i) || pathUp))) && sOn[i]) foldBig.push(i);
          }
          for (let a = 0; a < foldBig.length; a++) for (let b = a + 1; b < foldBig.length; b++) share(foldBig[a], foldBig[b]);
          // Each floor as small as its tightest few need, so all of it fits
          // with a little clear space; the same size across the floor, near
          // or far, at any angle (Expanded, and what you asked for while
          // Collapsed).
          // What you asked for while Collapsed stands alone on its floor,
          // so it takes the room among itself, not the whole floor's.
          if (shut) {
            const mine: number[] = [];
            for (let i = 0; i < ids.length; i++) if (askArr[i]) mine.push(i);
            const sig = `${ids.length}:${mine.join(",")}`;
            if (sig !== askSig) {
              askSig = sig;
              if (askRoom.length !== floorN) { askRoom = new Float32Array(floorN); askPx = new Float32Array(floorN); }
              const per: number[][] = Array.from({ length: floorN }, () => []);
              for (const i of mine) per[floorOf[i]]?.push(i);
              per.forEach((list, f) => {
                const near: number[] = [];
                for (const i of list) {
                  let best = Infinity;
                  for (const j of list) {
                    if (j === i) continue;
                    const dx = place3[j * 3] - place3[i * 3], dy = place3[j * 3 + 1] - place3[i * 3 + 1], dz = place3[j * 3 + 2] - place3[i * 3 + 2];
                    best = Math.min(best, dx * dx + dy * dy + dz * dz);
                  }
                  if (best < Infinity) near.push(Math.max(6, Math.sqrt(best)));
                }
                near.sort((a, b) => a - b);
                askRoom[f] = near.length ? near[Math.floor(near.length * 0.05)] : 1e9;
              });
            }
          }
          for (let f = 0; f < floorN; f++) {
            const room = floorRoom[f] < 1e8 ? (floorRoom[f] * pxPerU) / roomK : 1e9;
            floorPx[f] = room - Math.min(GAP * STAY, Math.max(ISLAND_GAP, 0.3 * room));
            if (shut && askRoom.length === floorN) {
              const ar = askRoom[f] < 1e8 ? (askRoom[f] * pxPerU) / roomK : 1e9;
              askPx[f] = ar - Math.min(GAP * STAY, Math.max(ISLAND_GAP, 0.3 * ar));
            }
          }
          // A match folded away: the group it sits in takes its ring, when
          // that group stands on screen (never a far-off area).
          if (anyFound) for (let i = 0; i < ids.length; i++) {
            if (!foundArr[i] || !foldTo[i] || !sOn[i]) continue;
            const p = parentIdx[i];
            if (p >= 0 && sOn[p] && !foldTo[p] && !ANCHOR.has(infoArr[p]?.role ?? "site") && infoArr[p]?.role !== "area") standIn[p] = 1;
          }
        }
        // Find's rings make room: where matches sit closer together on
        // screen than their rings, one keeps its ring and the rest stay lit
        // without one, so a row of pumps never reads as a coil. Zoom in and
        // the rings come back as the room opens (last frame's places; a
        // margin each way so they don't blink on the edge).
        if (anyFound && ringOff.length === ids.length && sx.length === ids.length) {
          ringGrid.clear();
          const C = 24;
          for (let i = 0; i < ids.length; i++) {
            if (!(foundArr[i] || standIn[i]) || sr[i] <= 0) continue;
            const r = sr[i] + Math.max(2.75, Math.min(5, sr[i] * 0.3)) + 1;
            const lim = r * (ringOff[i] ? 1.7 : 1.3);
            const cx = Math.floor(sx[i] / C), cy = Math.floor(sy[i] / C), reach = Math.ceil(lim / C);
            let crowded = false;
            for (let gx = cx - reach; gx <= cx + reach && !crowded; gx++) {
              for (let gy = cy - reach; gy <= cy + reach && !crowded; gy++) {
                const cell = ringGrid.get(gx * 100003 + gy);
                if (!cell) continue;
                for (const j of cell) {
                  const dx = sx[j] - sx[i], dy = sy[j] - sy[i];
                  if (dx * dx + dy * dy < lim * lim) { crowded = true; break; }
                }
              }
            }
            ringOff[i] = crowded ? 1 : 0;
            if (!crowded) {
              const key = cx * 100003 + cy, cell = ringGrid.get(key);
              if (cell) cell.push(i); else ringGrid.set(key, [i]);
            }
          }
        }
        // Seen behind another: where the view lines up a point behind a
        // nearer one (a ring's side seen edge on, a lower floor under an
        // upper one), the one behind steps back a little instead of
        // folding away, so turning the map never takes anything off it;
        // the one in front reads and takes the click. Last frame's places.
        if (behind.length !== n) behind = new Uint8Array(n);
        behind.fill(0);
        if (sx.length === n && sd.length === n) {
          backGrid.clear();
          const C = 40;
          for (let i = 0; i < n; i++) if (sr[i] > 0) { const key = Math.floor(sx[i] / C) * 100003 + Math.floor(sy[i] / C); const c = backGrid.get(key); if (c) c.push(i); else backGrid.set(key, [i]); }
          for (let i = 0; i < n; i++) {
            if (sr[i] <= 0) continue;
            const cx = Math.floor(sx[i] / C), cy = Math.floor(sy[i] / C), reach = Math.ceil((sr[i] + 75) / C);
            let hid = false;
            for (let gx = cx - reach; gx <= cx + reach && !hid; gx++) for (let gy = cy - reach; gy <= cy + reach && !hid; gy++) {
              const c = backGrid.get(gx * 100003 + gy);
              if (!c) continue;
              for (const j of c) {
                if (j === i || sd[j] >= sd[i]) continue;
                // Covers a third of it or more.
                if (Math.hypot(sx[j] - sx[i], sy[j] - sy[i]) < sr[j] + sr[i] * 0.33) { hid = true; break; }
              }
            }
            if (hid) behind[i] = 1;
          }
        }
        const camR = Math.max(1, sph.radius);
        const zoomK = Math.max(0.62, Math.min(3.2, Math.pow(refDist / camR, 0.6)));
        // ── The process flow's trace: where it is now ──────────────────
        // From a piece you picked on the flow, else the unit's tour: the
        // trace from where the flow comes in, then each feed's, one after
        // another (never along a closed line). It sets
        // off once every piece has landed, runs, holds a moment with all of
        // it lit, fades, and runs again; Pause holds it where it is.
        fT = -1; fShow = 1;
        if (flowIsle && fLines.length) {
          const pick = selIdx !== null && fOn[selIdx] ? ids[selIdx] : null;
          const fk = `${pick ?? ""}|${P.flowReplay ?? 0}`;
          if (fk !== fFromKey || !fTimes) {
            fFromKey = fk;
            fTimes = traceTimes(flowIsle.layout, pick ? [pick] : undefined);
            fLit.fill(Infinity); fArrC = new Array(ids.length).fill(null);
            for (const [id, t] of fTimes.lit) { const i = idx.get(id); if (i !== undefined) fLit[i] = t; }
            for (const l of fLines) { const g0 = fTimes.go.get(l.key); if (g0 && Math.abs(g0.t0 + g0.dur - fLit[l.ib]) < 1e-6) fArrC[l.ib] = l.c ?? []; }
            fT0 = now; fFired = new Set(); fHeld = null;
          }
          let landed = true;
          for (const l of fLines) { const a = st.get(ids[l.ia]), b = st.get(ids[l.ib]); if (!a || !b || a.mode !== "rest" || b.mode !== "rest") { landed = false; break; } }
          const STEP = FLOW_STEP * TS, end = fTimes.end, runMs = end * STEP;
          if (reduced) fT = end;
          else if (!landed) { fT0 = now; fT = 0; anim = true; }
          else {
            if (P.flowPlay === false) { if (fHeld === null) fHeld = now; }
            else if (fHeld !== null) { fT0 += now - fHeld; fHeld = null; }
            let el = (fHeld ?? now) - fT0;
            if (el >= runMs + FLOW_HOLD + FLOW_FADE) { fT0 = now; fFired = new Set(); el = 0; }
            fT = Math.min(end, el / STEP);
            fShow = el <= runMs + FLOW_HOLD ? 1 : Math.max(0, 1 - (el - runMs - FLOW_HOLD) / FLOW_FADE);
            if (fHeld === null) anim = true;
          }
          let ti = 0;
          fTimes.tour.forEach((tr, k) => { if (fT >= tr.t0 - 1e-6) ti = k; });
          const tr = fTimes.tour[ti], done = fT >= end - 1e-6;
          const nk = `${tr?.from.join(",")}|${ti}|${fTimes.tour.length}|${pick ?? ""}|${done}`;
          // A picked piece no open line runs (closed, out of service, not
          // read): the bar says so rather than going away.
          if (nk !== fNowKey) { fNowKey = nk; P.onFlow?.(tr ? { from: tr.from, i: ti, n: fTimes.tour.length, picked: !!pick, ...(fTimes.to ? { to: fTimes.to } : {}), done } : pick ? { from: [pick], i: 0, n: 0, picked: true, none: true, done: true } : null); }
        } else if (fNowKey) { fNowKey = ""; P.onFlow?.(null); }
        const expanded = P.nest !== "collapsed";
        for (const i of order) {
          const s = st.get(ids[i])!;
          const inf = infoArr[i];
          const role: MapRole = inf?.role ?? "document";
          const sev = litSev[i] ?? 0;
          const isSel = sel === i;
          const isHover = hoverId === i;
          const isFound = anyFound && foundArr[i] === 1;
          const inChain = branchOn && chainSet[i] === 1;
          // Size: its floor's. It grows as you move in, slower than the
          // gaps between things, so they open out with room between them
          // (owner, Dec 6: "we cant cramp it"). One floor is one size where
          // it stands (owner, Dec 8: "its dumb that some are smaller than
          // others"), seen the way real things are: nearer is bigger,
          // farther is smaller (owner, Dec 9: "objects far away are large
          // and the ones up close are small it doesnt make sense"). The
          // room each claims is its size at the middle of the view, so
          // turning never folds anything away (lesson 82). No count or
          // status makes one bigger than its neighbours: what needs you is
          // lit, not swollen.
          let px = basePx[i] * zoomK * phoneK;
          if (sCap.length === n) sRest[i] = Math.max(minPxOf(role), Math.min(150, px)) / 2;
          // Emphasis, after the size: only while you point at it or pick it.
          let emT = 1;
          if (isHover) emT *= 1.18;
          if (isSel) emT *= 1.3;
          if (preview && role === preview) emT *= 1.15;
          if (press && press.i === i) emT *= 0.92;
          s.em += (emT - s.em) * kScale;
          // The size the names see goes through the same steps without the
          // pointer's part (the pick's own growth lasts, so it counts).
          let nm = px * (isSel ? Math.min(1.3, Math.max(1, s.em)) : 1);
          px *= s.em;
          // Expanded: its floor's size, so the whole floor fits (the pick,
          // its trace and its island keep their own room). Like the size
          // above, it is the size at the middle of the view, and never
          // under what its symbol reads at there: pulled far back over a
          // crowded floor, neighbours may touch rather than turn to specks
          // (owner, Dec 9, again: the icons are "too ... small").
          const fits = (expanded || (askArr.length === n && askArr[i] === 1)) && floorOf.length === n && floorPx[floorOf[i]] >= 0 && !isSel && !ANCHOR.has(role) && !(islandArr.length === n && islandArr[i]);
          // (For the names a branch the pointer lit keeps its floor's size.)
          const floorSized = fits && !inChain, floorNm = fits && (!inChain || hoverEff !== null);
          if (fits) {
            const cap = Math.max((!expanded && askPx.length === floorN ? askPx[floorOf[i]] : floorPx[floorOf[i]]) / reachOf(role), midReadPx(role, coarse));
            if (floorSized) px = Math.min(px, cap);
            if (floorNm) nm = Math.min(nm, cap);
          }
          // Then seen from where you stand, last, so nothing undoes it: as
          // much bigger in front of the middle, and smaller behind it, as
          // the gaps between things are (owner, Dec 9: "the ones farther
          // away on the same level are bigger"; a floor's fitted size used
          // to come after this and drew the whole floor one size, front to
          // back). The gaps grow the same way, so this never crowds.
          const seenK = Math.max(0.4, Math.min(3, camR / Math.max(1, depthOf[i])));
          px *= seenK; nm *= seenK;
          // And never wider than its room on screen, where depth can bring
          // two neighbours close (a ring's side seen edge on).
          if (sCap.length === n) { sWant[i] = px / 2; if (sCap[i] < 1e5) { px = Math.min(px, 2 * sCap[i]); nm = Math.min(nm, 2 * sCap[i]); } }
          px = Math.max(minPxOf(role), Math.min(150, px));
          nm = Math.max(minPxOf(role), Math.min(150, nm));
          // What stands is drawn big enough to read its symbol and hit it.
          if (foldTo.length === n && sOn[i] && !foldTo[i] && !ANCHOR.has(role)) {
            if (!floorSized) px = Math.max(px, readPx(role));
            if (!floorNm) nm = Math.max(nm, readPx(role));
          }
          const nmK = nm / px;
          // Folded for want of room: it shrinks to a small dot in its own
          // color where it sits (quick to make room, a beat slower to open
          // out), so nothing leaves the map as you turn or pull back (owner,
          // Dec 9: "things still dissappear").
          const foldTarget = foldTo.length === n ? foldTo[i] : 0;
          // Out of room it folds quickly, even while the view turns, so two
          // points never show on top of each other; opening is slower, and
          // slower still while the view turns, so the turn stays calm.
          s.fold += (foldTarget - s.fold) * chase(dt, reduced ? 0 : foldTarget ? T.FOLD / 3 : now - spinAt < 200 ? T.FOLD_TURN / 3 : T.UNFOLD / 3);
          if (Math.abs(foldTarget - s.fold) > 0.01) anim = true;
          const DOT = coarse ? 6 : 5;
          // Closed inside its group (Collapsed): it shrinks into the group
          // and is gone, not left as a dot.
          const closed = shutArr.length === n && shutArr[i] === 1;
          if (closed) px *= 1 - 0.6 * s.fold;
          else px += (Math.min(px, DOT) - px) * s.fold;
          // Presence (entering, leaving) and the entrance's growth.
          const grow = s.mode === "rest" ? 1 : s.scale0 + (1 - s.scale0) * Math.min(1, Math.max(0, (now - s.t0 - s.delay) / s.dur));
          px *= grow;
          // How far it steps back.
          let kT = 1;
          // Pointing steps nothing back (its branch lights instead), so a
          // sweep across the map never strobes it.
          if (focus) { if (!focus[i] && !inChain) kT = dk ? 0.3 : 0.28; }
          // A list (Needs you, This week...) lights its own points by size,
          // fill, ripple and counts; the rest stays in its color, a step
          // quieter, so the kinds still read (owner, Dec 5: "everything is
          // the same color").
          if (anyLit && !sev && !(focus && focus[i]) && !inChain) kT = Math.min(kT, STRUCTURAL.has(role) ? (dk ? 0.78 : 0.82) : dk ? 0.6 : 0.66);
          // Find: the matches at full strength, the way down to them a step
          // back (so you see where they sit), the rest far back.
          if (anyFound && !isFound && !(focus && focus[i])) kT = Math.min(kT, foundPath[i] ? (dk ? 0.72 : 0.7) : dk ? 0.24 : 0.2);
          if (preview && role !== preview) kT = Math.min(kT, dk ? 0.3 : 0.25);
          if (behind[i] && !ANCHOR.has(role)) kT = Math.min(kT, dk ? 0.5 : 0.45);
          // A unit's flow: a piece lights the moment the trace reaches it;
          // till then it waits a step back, and what no trace runs (the
          // unit, its types, equipment on no open line) stays a step back.
          let fUp = false;
          if (fT >= 0 && islandArr.length === n && islandArr[i]) {
            if (fOn[i] && fStill[i]) kT = Math.min(kT, dk ? 0.6 : 0.55);
            else if (fOn[i]) { fUp = fT >= fLit[i] && fShow > 0.5; kT = Math.min(kT, fUp ? 1 : dk ? 0.36 : 0.32); }
            else kT = Math.min(kT, dk ? 0.55 : 0.5);
          }
          if (isSel || isHover) kT = 1;
          // "Only this": the rest all but gone.
          const isoOut = !!iso && !iso[i];
          if (isoOut) kT = dk ? 0.07 : 0.06;
          // Recede fast, come back a beat later.
          if (kT < s.k) { s.k += (kT - s.k) * kRecede; s.kSince = now; }
          else if (fUp) s.k += (kT - s.k) * chase(dt, 70);
          else if (now - s.kSince > T.RESTORE_GRACE) s.k += (kT - s.k) * kRestore;
          if (Math.abs(kT - s.k) > 0.004) anim = true;
          const kOut = s.k * s.fade * (closed ? 1 - s.fold : 1 - 0.35 * s.fold);
          // Fill: its kind; late and your turn take the status color; a gap
          // is a hollow amber ring; the pick a step deeper.
          let col = pointRgb(i, dk);
          let shape: number = ROLE[role].shape;
          if (sev === 1 || sev === 2) col = [litCol[i * 3], litCol[i * 3 + 1], litCol[i * 3 + 2]];
          else if (sev === 3) { col = [litCol[i * 3], litCol[i * 3 + 1], litCol[i * 3 + 2]]; shape = 5; }
          if (isSel) col = mixLin(col, dk ? [1, 1, 1] : [0, 0, 0], 0.18);
          s.color = col; s.px = px; s.role = role;
          const lit = sev >= 4 ? (sev === 6 ? 2 : 1) : 0;
          const pip = sev === 4 || sev === 5 ? curRgb : sev === 6 ? draftRgb : NONE;
          // The pick ring draws in.
          const selTarget = isSel ? 1 : 0;
          s.selT += (selTarget - s.selT) * chase(dt, reduced ? 1 : selTarget ? T.PICK / 3 : T.UNPICK / 3);
          if (Math.abs(selTarget - s.selT) > 0.01) anim = true;
          // Find's ring draws in from further out, all at once (quick: it
          // answers what you typed).
          const findTarget = ((isFound && foldTarget === 0) || (standIn.length === n && standIn[i] === 1)) && !ringOff[i] ? 1 : 0;
          s.findT += (findTarget - s.findT) * chase(dt, reduced ? 1 : findTarget ? T.PICK / 3 : T.UNPICK / 4);
          if (Math.abs(findTarget - s.findT) > 0.01) anim = true;
          const selMode = s.selT > 0.02 ? 1 : isHover ? 2 : s.findT > 0.02 ? 3 : 0;
          // What's on glows (night) or gets a ring in its color (light);
          // a watched point a dashed ring. Each needs room round the point.
          const glowOn = glowAll && !isoOut && kOut > 0.45 && (sev > 0 || (dk && isSel));
          const watchOn = watchArr[i] === 1 && !isoOut && kOut > 0.3;
          // Find's ring is sized to the point: a small point a fine ring
          // close in, so a row of matches never piles into one smear.
          const findPad = Math.max(7, Math.min(14, 4 + px * 0.3)) + (dk ? 10 : 0);
          let pad = selMode === 1 ? 10 + (1 - s.selT) * 0.6 * px : selMode === 3 ? findPad + (1 - s.findT) * 0.5 * px : selMode === 2 ? 7 : lit ? 10 : 5;
          if (glowOn) pad = Math.max(pad, dk ? Math.min(44, px * 0.9 + 12) : 10);
          if (watchOn) pad = Math.max(pad, 17);
          if (closed) {
            // On its way into the group it sits in: it glides there as it
            // shrinks and fades.
            const p = parentIdx[i], ps = p >= 0 ? st.get(ids[p]) : undefined;
            if (s.fold < 0.97) {
              const t = ease.quick(Math.min(1, s.fold));
              const g = ps ? { ...s, x: s.x + (ps.x - s.x) * t, y: s.y + (ps.y - s.y) * t, z: s.z + (ps.z - s.z) * t } : s;
              writePoint(g, px, 1.5, kOut, col, s.fold > 0.5 ? 0 : shape, 0, 1, NONE, false, s.fold > 0.5);
            }
          } else if (s.fold > 0.5) writePoint(s, px, 1.5, kOut, col, 0, 0, 1, NONE, false, true);
          else writePoint(s, px, pad, kOut, col, shape + lit * 10 + (glowOn ? 100 : 0) + (watchOn ? 1000 : 0), selMode, selMode === 1 ? ease.quick(Math.max(0, Math.min(1, s.selT))) : selMode === 3 ? ease.quick(Math.max(0, Math.min(1, s.findT))) : 1, pip, isSel || isHover || inChain);
          // Where it is on screen.
          vTmp.set(s.x, s.y, s.z).project(camera);
          const on = vTmp.z < 1 && Math.abs(vTmp.x) < 1.2 && Math.abs(vTmp.y) < 1.2;
          sx[i] = ((vTmp.x + 1) / 2) * W; sy[i] = ((1 - vTmp.y) / 2) * H;
          sOn[i] = on && s.fade > 0.5 && s.mode !== "exit" && !isoOut ? 1 : 0;
          sr[i] = sOn[i] && s.fold < 0.5 ? px / 2 : 0;
          sNm[i] = sr[i] * nmK;
          // (Find's ring by what was found, not by what is drawn this frame:
          // pointing at a match swaps its ring for the pointer's.)
          sRing[i] = sr[i] > 0 && !closed ? Math.max(selMode === 1 ? 5 : s.findT > 0.02 ? findPad / 2 : 0, lit || (glowOn && !dk) ? 5 : 0, watchOn ? 8.5 : 0) : 0;
          sd[i] = Math.max(1, depthOf[i]); sk[i] = kOut;
        }
        for (const s of exits) {
          const grow = 1 - 0.4 * Math.min(1, Math.max(0, (now - s.t0) / s.dur));
          writePoint(s, s.px * grow, 2, s.fade, s.color, ROLE[s.role].shape, 0, 1, NONE);
        }
        nodeMesh.count = slot;
        nodeMesh.instanceMatrix.needsUpdate = true;
        nodeMesh.instanceColor!.needsUpdate = true;
        for (const a of ["aKind", "aSel", "aPadK", "aPip", "aIcon"]) (nodeMesh.geometry.getAttribute(a) as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true;

        // ── Links ────────────────────────────────────────────────────────
        const es = P.globe.edges;
        // Room for each link and, when bundled, one trunk per parent.
        if (linkPos.length < es.length * 12 + 12) { linkPos = new Float32Array(es.length * 12 + 12); linkCol = new Float32Array(es.length * 16 + 16); linkGeo.setAttribute("position", new THREE.BufferAttribute(linkPos, 3)); linkGeo.setAttribute("color", new THREE.BufferAttribute(linkCol, 4)); }
        // Headers: a parent with three or more things runs one line to a
        // junction toward them, and branches from there (a pipe header,
        // not a starburst). The junction follows the things as they move.
        const bundleOn = P.bundle !== false;
        // [x, y, z, n, ux, uz]: the things' sum, how many, and the sum of
        // their directions round the parent (flat), so a parent with its
        // things all round it (the site over its areas) drops its header
        // straight down instead of toward wherever most of them crowd
        // (owner, Dec 8: "why is the line from the epicenter of site off
        // senter it appears its only going to one thing").
        jSum.clear();
        // How far the things sit from the map's middle, so a parent on the
        // middle (the site, whose areas ring it) never leans at all.
        kidR.clear();
        if (bundleOn) for (const e of es) {
          const ia = idx.get(e.a), ib = idx.get(e.b);
          if (ia === undefined || ib === undefined) continue;
          const parent = parentIdx[ib] === ia ? ia : parentIdx[ia] === ib ? ib : -1;
          if (parent < 0) continue;
          const kid = parent === ia ? ib : ia;
          const sk2 = st.get(ids[kid]), sp2 = st.get(ids[parent]);
          if (!sk2 || !sp2) continue;
          const t = jSum.get(parent) ?? [0, 0, 0, 0, 0, 0];
          t[0] += sk2.x; t[1] += sk2.y; t[2] += sk2.z; t[3]++;
          const hx = sk2.x - sp2.x, hz = sk2.z - sp2.z, hl = Math.hypot(hx, hz);
          if (hl > 1e-3) { t[4] += hx / hl; t[5] += hz / hl; }
          jSum.set(parent, t);
          kidR.set(parent, (kidR.get(parent) ?? 0) + Math.hypot(sk2.x, sk2.z));
        }
        junction.clear();
        for (const [pi, t] of jSum) {
          if (t[3] < 3) continue;
          const sp = st.get(ids[pi]);
          if (!sp) continue;
          const cx = t[0] / t[3], cy = t[1] / t[3], cz = t[2] / t[3];
          // How one-sided the things are: 1 all one way, 0 all round.
          const side = Math.min(1, Math.hypot(t[4], t[5]) / t[3]);
          const onAxis = Math.hypot(sp.x, sp.z) < 0.2 * ((kidR.get(pi) ?? 0) / t[3]);
          const lean = onAxis ? 0 : 0.6 * ease.quick(Math.max(0, Math.min(1, (side - 0.3) / 0.5)));
          // On the middle, the split drops into the open middle of the
          // ring, clear of the names along its back edge.
          junction.set(pi, [sp.x + (cx - sp.x) * lean, sp.y + (cy - sp.y) * (onAxis ? 0.72 : 0.55), sp.z + (cz - sp.z) * lean]);
        }
        trunk.clear();
        let li = 0;
        if (lnkA.length < es.length * 6 + 6) {
          const m = es.length * 2 + 2;
          lnkA = new Float32Array(m * 3); lnkB = new Float32Array(m * 3); lnkC = new Float32Array(m * 4); lnkW = new Float32Array(m * 2);
          lnkGeo.setAttribute("aA", new THREE.InstancedBufferAttribute(lnkA, 3));
          lnkGeo.setAttribute("aB", new THREE.InstancedBufferAttribute(lnkB, 3));
          lnkGeo.setAttribute("aCol", new THREE.InstancedBufferAttribute(lnkC, 4));
          lnkGeo.setAttribute("aW", new THREE.InstancedBufferAttribute(lnkW, 2));
        }
        let ln = 0;
        const lnkInk = hexLin(dk ? "#eef2f8" : "#1b2533");
        /** One link as you see it: wider, deeper and (strong ones) glowing
         *  by what it carries, fading with the haze far off. */
        const lnk = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: readonly number[], a: number, str: number, firm: boolean) => {
          if (a <= 0.004 || ln * 3 + 3 > lnkA.length) return;
          const d = Math.hypot((x0 + x1) / 2 - camera.position.x, (y0 + y1) / 2 - camera.position.y, (z0 + z1) / 2 - camera.position.z);
          const deep = firm ? 0 : (dk ? 0.3 : 0.5) * str;
          const o3 = ln * 3, o4 = ln * 4;
          lnkA[o3] = x0; lnkA[o3 + 1] = y0; lnkA[o3 + 2] = z0;
          lnkB[o3] = x1; lnkB[o3 + 1] = y1; lnkB[o3 + 2] = z1;
          lnkC[o4] = c[0] + (lnkInk[0] - c[0]) * deep; lnkC[o4 + 1] = c[1] + (lnkInk[1] - c[1]) * deep; lnkC[o4 + 2] = c[2] + (lnkInk[2] - c[2]) * deep;
          lnkC[o4 + 3] = Math.min(0.92, a * (firm ? 1 : 1.25 + 1.5 * str)) * (1 - 0.6 * fogAt(d));
          lnkW[ln * 2] = firm ? 1.6 : 1.1 + 2.3 * str * str;
          lnkW[ln * 2 + 1] = firm ? 0 : Math.max(0, (str - 0.45) / 0.55) * (dk ? 1 : 0.75);
          ln++;
        };
        dbgFoldLinks = 0;
        drawnEdges = [];
        const traceRgb = hexLin(dk ? "#e6ebf2" : "#2b3644");
        const traced = traceDur <= 0 ? 1 : Math.min(1, (now - traceT0) / traceDur);
        for (const e of es) {
          const ia = idx.get(e.a), ib = idx.get(e.b);
          if (ia === undefined || ib === undefined) continue;
          const sa = st.get(e.a), sb = st.get(e.b);
          if (!sa || !sb) continue;
          const child = parentIdx[ib] === ia ? ib : ia;
          const role = infoArr[child]?.role ?? "document";
          const inChain = branchOn && chainSet[ia] === 1 && chainSet[ib] === 1;
          let c = pointRgb(child, dk);
          // Hairlines: quiet, so the points carry the picture.
          let a = (dk ? 0.3 : 0.24) * Math.min(sa.fade * (1 - sa.fold), sb.fade * (1 - sb.fold));
          if (role === "document" || role === "docgroup" || role === "folder") a *= 0.8;
          if (focus && !(focus[ia] && focus[ib])) a *= 0.15;
          if (iso && !(iso[ia] && iso[ib])) a *= 0.04;
          if (anyFound && !((foundArr[ia] || foundPath[ia]) && (foundArr[ib] || foundPath[ib]))) a *= 0.35;
          // On a unit laid out by its flow, what holds what steps back: the
          // flow's lines are the picture there.
          // The pick's path from the site stops at the unit: inked across
          // the flow it would cross the flow's own lines (owner, Dec 9:
          // "lines that cross over eachother will never work").
          const onFlow = flowIsle && islandArr[ia] === 1 && islandArr[ib] === 1;
          if (onFlow) a = role === "asset" ? 0 : a * 0.5;
          if (inChain && !onFlow) {
            // Inked once the pulse has passed it.
            const ja = chain.indexOf(Math.min(ia, ib) === ia ? ia : ib);
            const reached = traced * (chain.length - 1) >= Math.max(chain.indexOf(ia), chain.indexOf(ib)) - 0.001 || ja < 0;
            if (reached) { c = traceRgb; a = 0.9; }
          }
          if (hoverEdge === e) { c = hexLin(brand); a = 1; }
          if (dbgOn && (st.get(ids[child])?.fold ?? 0) > 0.5 && a > 0.02) dbgFoldLinks++;
          // Bundled: from the parent's junction to the thing; the trunk
          // (parent to junction) is drawn once, below, as strong as its
          // strongest branch.
          const pj = child === ib ? ia : ib;
          const j = parentIdx[child] === pj ? junction.get(pj) : undefined;
          const from = child === ib ? sa : sb, to = child === ib ? sb : sa;
          let x0 = from.x, y0 = from.y, z0 = from.z;
          if (j) {
            x0 = j[0]; y0 = j[1]; z0 = j[2];
            const t = trunk.get(pj);
            const ink = inChain && c === traceRgb;
            if (!t || a > t.a || ink) trunk.set(pj, { c: ink || !t || !t.ink ? c : t.c, a: Math.max(t?.a ?? 0, a), ink: ink || !!t?.ink });
          }
          linkPos[li * 6] = x0; linkPos[li * 6 + 1] = y0; linkPos[li * 6 + 2] = z0;
          linkPos[li * 6 + 3] = to.x; linkPos[li * 6 + 4] = to.y; linkPos[li * 6 + 5] = to.z;
          linkCol.set([c[0], c[1], c[2], a, c[0], c[1], c[2], a], li * 8);
          lnk(x0, y0, z0, to.x, to.y, to.z, c, a, linkS[child] ?? 0, c === traceRgb || hoverEdge === e);
          drawnEdges.push(e);
          li++;
        }
        for (const [pi, t] of trunk) {
          const sp = st.get(ids[pi]), j = junction.get(pi);
          if (!sp || !j) continue;
          const a = Math.min(1, t.ink ? t.a : t.a * 1.35);
          linkPos[li * 6] = sp.x; linkPos[li * 6 + 1] = sp.y; linkPos[li * 6 + 2] = sp.z;
          linkPos[li * 6 + 3] = j[0]; linkPos[li * 6 + 4] = j[1]; linkPos[li * 6 + 5] = j[2];
          linkCol.set([t.c[0], t.c[1], t.c[2], a, t.c[0], t.c[1], t.c[2], a], li * 8);
          // A header carries everything under its parent.
          lnk(sp.x, sp.y, sp.z, j[0], j[1], j[2], t.c, t.a, linkS[pi] ?? 1, t.ink);
          drawnEdges.push(null);
          li++;
        }
        lnkGeo.instanceCount = ln;
        if (ln) for (const a of ["aA", "aB", "aCol", "aW"]) (lnkGeo.getAttribute(a) as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true;
        (linkGeo.getAttribute("position") as InstanceType<Three["BufferAttribute"]>).needsUpdate = true;
        (linkGeo.getAttribute("color") as InstanceType<Three["BufferAttribute"]>).needsUpdate = true;
        linkGeo.setDrawRange(0, li * 2);

        // ── Links you follow ─────────────────────────────────────────────
        // The way down to what you point at or picked, the pick's own links
        // and its ties, the way down to each of Find's matches, the line
        // under the pointer: firm lines with a thin edge in the page's
        // color, so they read clear of everything behind them (owner, Dec
        // 8: "most 3d graphs are hard to see links its a hunt").
        let ribN = 0;
        ribMat.uniforms.uEdge.value.set(bg[0], bg[1], bg[2]);
        ribMat.uniforms.uEdgeA.value = dk ? 0.85 : 0.92;
        const rib = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: readonly number[], a: number, w: number, draw: number) => {
          if (ribN >= RIB_MAX || a <= 0.01 || draw <= 0) return;
          // Far ones fade toward the page with the haze.
          const d = Math.hypot((x0 + x1) / 2 - camera.position.x, (y0 + y1) / 2 - camera.position.y, (z0 + z1) / 2 - camera.position.z);
          const o3 = ribN * 3, o4 = ribN * 4;
          ribA[o3] = x0; ribA[o3 + 1] = y0; ribA[o3 + 2] = z0;
          ribB[o3] = x1; ribB[o3 + 1] = y1; ribB[o3 + 2] = z1;
          ribC[o4] = c[0]; ribC[o4 + 1] = c[1]; ribC[o4 + 2] = c[2]; ribC[o4 + 3] = a * (1 - 0.7 * fogAt(d));
          ribW[ribN * 2] = w; ribW[ribN * 2 + 1] = Math.min(1, draw);
          ribN++;
        };
        /** One link, parent to child, the way the hairline runs (through
         *  its header's junction); a trunk only once per set. */
        const ribLink = (p: number, ch: number, c: readonly number[], a: number, w: number, draw: number, trunks: Set<number>, trunk?: { a: number; w: number }) => {
          const sp = st.get(ids[p]), sc = st.get(ids[ch]);
          if (!sp || !sc) return;
          const fade = Math.min(sp.fade * (1 - sp.fold), sc.fade * (1 - sc.fold)), fa = a * fade;
          const j = parentIdx[ch] === p ? junction.get(p) : undefined;
          if (!j) { rib(sp.x, sp.y, sp.z, sc.x, sc.y, sc.z, c, fa, w, draw); return; }
          if (!trunks.has(p)) { trunks.add(p); rib(sp.x, sp.y, sp.z, j[0], j[1], j[2], c, trunk ? trunk.a * fade : fa, trunk?.w ?? w, Math.min(1, draw * 2)); }
          rib(j[0], j[1], j[2], sc.x, sc.y, sc.z, c, fa, w, draw * 2 - 1);
        };
        const inkRgb = traceRgb;
        // Find: the way down from the site to each match, drawn in level by
        // level when the search starts.
        if (anyFound && foundN <= 400) {
          const trunks = new Set<number>();
          const done = new Uint8Array(n);
          const levels = Math.max(1, P.globe.floors.length);
          const fT = reduced ? levels + 1 : ((now - foundT0) / (T.FIND_PATH * TS)) * (levels + 1);
          if (fT < levels + 1) anim = true;
          const fa = dk ? 0.62 : 0.5;
          for (let i = 0; i < n; i++) {
            if (!foundArr[i] || (iso && !iso[i])) continue;
            let ch = i, p = parentIdx[i], guard = 0;
            while (p >= 0 && !done[ch] && guard++ < 64) {
              done[ch] = 1;
              const lvl = st.get(ids[p])?.level ?? 0;
              const dim = focus && !(focus[p] && focus[ch]) ? 0.45 : 1;
              // The way down firm; the last hop into each match finer, so a
              // big group's fan stays light.
              const last = ch === i;
              ribLink(p, ch, inkRgb, fa * dim * (last ? 0.75 : 1), last ? 1.25 : 1.75, fT - lvl, trunks, { a: fa * dim, w: 1.75 });
              ch = p; p = parentIdx[p];
            }
          }
        }
        // The pick's own links (in each thing's color) and its ties across
        // the tree (in ink), drawn in once it's picked.
        if (sel !== ribSel) { ribSel = sel ?? -1; ribSelT0 = now; }
        if (sel !== null) {
          const pT = reduced ? 1 : (now - ribSelT0) / (T.PICK_LINKS * TS);
          if (pT < 1) anim = true;
          const trunks = new Set<number>();
          let kids = 0;
          for (let i = 0; i < n && kids < 160; i++) {
            if (parentIdx[i] !== sel || (iso && !iso[i])) continue;
            if (flowIsle && islandArr[sel] && islandArr[i]) continue;
            kids++;
            const c = pointRgb(i, dk);
            ribLink(sel, i, c, dk ? 0.85 : 0.8, 1.5, pT, trunks);
          }
          const ss = st.get(ids[sel]);
          if (ss) for (const oi of tieEnds) {
            const so = st.get(ids[oi]);
            if (!so) continue;
            const mx = (ss.x + so.x) / 2, mz = (ss.z + so.z) / 2;
            const len = Math.hypot(so.x - ss.x, so.y - ss.y, so.z - ss.z);
            const my = Math.max(ss.y, so.y) + Math.min(400, len * 0.35);
            let px0 = ss.x, py0 = ss.y, pz0 = ss.z;
            for (let k = 1; k <= 16; k++) {
              const t = k / 16, u = 1 - t;
              const x = u * u * ss.x + 2 * u * t * mx + t * t * so.x;
              const y = u * u * ss.y + 2 * u * t * my + t * t * so.y;
              const z = u * u * ss.z + 2 * u * t * mz + t * t * so.z;
              rib(px0, py0, pz0, x, y, z, inkRgb, (dk ? 0.7 : 0.62) * Math.min(ss.fade, so.fade), 1.5, pT * 16 - (k - 1));
              px0 = x; py0 = y; pz0 = z;
            }
          }
        }
        // The way down to what you point at (or the pick, once it lands):
        // follows the pulse down the branch.
        if (branchOn && chain.length > 1) {
          const L = chain.length - 1;
          const u = traceDur <= 0 ? L : ease.sine(Math.min(1, (now - traceT0) / traceDur)) * L;
          const trunks = new Set<number>();
          for (let j = 0; j < L; j++) {
            const p = chain[j], ch = chain[j + 1];
            if (parentIdx[ch] !== p) continue;
            if (flowIsle && fOn.length === n && fOn[ch]) continue;
            ribLink(p, ch, inkRgb, dk ? 0.95 : 0.9, 2.25, u - j, trunks);
          }
        }
        // The line under the pointer.
        if (hoverEdge) {
          const ia = idx.get(hoverEdge.a), ib = idx.get(hoverEdge.b);
          if (ia !== undefined && ib !== undefined) {
            const p = parentIdx[ib] === ia ? ia : ib, ch = p === ia ? ib : ia;
            ribLink(p, ch, hexLin(brand), 1, 2.25, 1, new Set());
          }
        }
        // ── The process flow (Beta) ──────────────────────────────────────
        // Each line straight from piece to piece, none crossing another,
        // faint in its stream's color and dashed until a person checks it;
        // one through a closed valve or out of service dotted in the page's
        // ink, with no arrowhead, and never run.
        // A line that can't run across without crossing is carried: a stub
        // out of each end, its tip naming the other end, and the trace
        // jumps from one tip to the other. As the trace runs a line it
        // fills in behind a light; where the flow splits, the trace splits;
        // an arrowhead half way along (on each stub of a carried line) says
        // which way it runs.
        fHeads = [];
        const ribAtFlow = ribN;
        if (fT >= 0 && flowIsle && fTimes) {
          const S = flowIsle.step, up = flowIsle.up;
          const dash = 0.2 * S, gapL = 0.09 * S, per = dash + gapL, dot = 0.05 * S, perDot = 0.16 * S;
          for (const l of fLines) {
            const sa = st.get(ids[l.ia]), sb = st.get(ids[l.ib]);
            if (!sa || !sb) continue;
            const fade = Math.min(sa.fade * (1 - sa.fold), sb.fade * (1 - sb.fold));
            if (fade < 0.05) continue;
            const way: ReadonlyArray<readonly number[]> = [[sa.x, sa.y, sa.z], ...l.via.map((o) => [sa.x + o[0], sa.y + o[1], sa.z + o[2]]), [sb.x, sb.y, sb.z]];
            const segL: number[] = [];
            let tot = 0;
            // The jump across a carried line takes a moment (half a unit),
            // as the trace's timing counts it (lineLength).
            for (let k = 1; k < way.length; k++) { const d = k - 1 === l.gap ? 0.5 * S : Math.hypot(way[k][0] - way[k - 1][0], way[k][1] - way[k - 1][1], way[k][2] - way[k - 1][2]); segL.push(d); tot += d; }
            if (tot <= 0) continue;
            const go = fTimes.go.get(l.key);
            const p = go ? Math.max(0, Math.min(1, (fT - go.t0) / Math.max(1e-6, go.dur))) : 0;
            const run = p * tot;
            const dotted = !!l.shut;
            let c: readonly number[] = dotted ? inkRgb : l.c ?? inkRgb;
            if (dk && l.c && !dotted) c = mixLin(l.c, [1, 1, 1], 0.22);
            const baseA = fade * (dotted ? (dk ? 0.42 : 0.36) : dk ? 0.3 : 0.26), trailA = fade * fShow * (dk ? 0.95 : 0.9);
            /** The spot `at` along the line, the way it runs there, and
             *  whether that's in a carried line's jump (not drawn). */
            const spot = (at: number): { q: number[]; t: number[]; jump: boolean } => {
              let acc = 0;
              for (let k = 1; k < way.length; k++) {
                const d = segL[k - 1];
                if (acc + d >= at || k === way.length - 1) {
                  const e = d > 0 ? Math.max(0, Math.min(1, (at - acc) / d)) : 0, A = way[k - 1], B = way[k];
                  const len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
                  return { q: [A[0] + (B[0] - A[0]) * e, A[1] + (B[1] - A[1]) * e, A[2] + (B[2] - A[2]) * e], t: len > 0 ? [(B[0] - A[0]) / len, (B[1] - A[1]) / len, (B[2] - A[2]) / len] : [0, 0, 0], jump: k - 1 === l.gap };
                }
                acc += d;
              }
              return { q: [...way[way.length - 1]], t: [0, 0, 0], jump: false };
            };
            let acc = 0;
            for (let k = 1; k < way.length; k++) {
              const A = way[k - 1], B = way[k], d = segL[k - 1];
              if (d > 1e-6 && k - 1 !== l.gap) {
                const pieces: Array<[number, number]> = [];
                const [dl, pl] = dotted ? [dot, perDot] : [dash, per];
                if (l.checked && !dotted) pieces.push([0, d]);
                else for (let s0 = Math.floor(acc / pl) * pl - acc; s0 < d; s0 += pl) { const a0 = Math.max(0, s0), a1 = Math.min(d, s0 + dl); if (a1 > a0 + 1e-6) pieces.push([a0, a1]); }
                for (const [a0, a1] of pieces) {
                  const x0 = A[0] + ((B[0] - A[0]) * a0) / d, y0 = A[1] + ((B[1] - A[1]) * a0) / d, z0 = A[2] + ((B[2] - A[2]) * a0) / d;
                  const x1 = A[0] + ((B[0] - A[0]) * a1) / d, y1 = A[1] + ((B[1] - A[1]) * a1) / d, z1 = A[2] + ((B[2] - A[2]) * a1) / d;
                  rib(x0, y0, z0, x1, y1, z1, c, baseA, 1.3, 1);
                  const cov = run - acc - a0;
                  if (cov > 0) rib(x0, y0, z0, x1, y1, z1, c, trailA, 2.6, cov / (a1 - a0));
                }
              }
              acc += d;
            }
            // Which way it runs (none where the drawing shows no arrow): half
            // way along; on a carried line, near the tip of the stub out and
            // half way down the stub in.
            if (!l.joined && !dotted) {
              // Sharing its line with one the other way: each arrowhead short
              // of the middle, so the two read apart.
              let marks = [tot * (fBoth.has(l.key) ? 0.38 : 0.5)];
              if (l.gap !== undefined) {
                const upTo = (k: number) => segL.slice(0, k).reduce((a, b) => a + b, 0);
                marks = [upTo(l.gap - 1) + segL[l.gap - 1] * 0.8, upTo(l.gap + 1) + segL[l.gap + 1] * 0.5];
              }
              for (const m of marks) {
                const { q, t } = spot(m);
                let n0 = up[1] * t[2] - up[2] * t[1], n1 = up[2] * t[0] - up[0] * t[2], n2 = up[0] * t[1] - up[1] * t[0];
                const nl = Math.hypot(n0, n1, n2) || 1; n0 /= nl; n1 /= nl; n2 /= nl;
                const AL = 0.11 * S, AW = 0.07 * S, past = run >= m;
                for (const sg of [1, -1]) rib(q[0], q[1], q[2], q[0] - t[0] * AL + n0 * AW * sg, q[1] - t[1] * AL + n1 * AW * sg, q[2] - t[2] * AL + n2 * AW * sg, c, past ? trailA : Math.min(1, baseA * 2), past ? 2.6 : 1.5, 1);
              }
            }
            // The trace's head on its way along it, with a short tail; out
            // of sight while it jumps across a carried line.
            if (p > 0 && p < 1 && fShow >= 1) {
              const h = spot(run);
              if (!h.jump) {
                const tail: number[][] = [];
                for (let k = 1; k <= 3; k++) { const at = run - k * 0.13 * S; if (at <= 0) break; const tq = spot(at); if (tq.jump) break; tail.push(tq.q); }
                fHeads.push({ p: h.q, c, tail });
              }
            }
            // Where a line arrives at a piece the trace already reached, the
            // two traces join: a small ring there.
            if (go && !reduced && fT >= go.t0 + go.dur && fLit[l.ib] < go.t0 + go.dur - 1e-6 && !fFired.has(`j${l.key}`)) {
              fFired.add(`j${l.key}`);
              rippleList.push({ i: l.ib, t0: now, dur: T.RIPPLE * TS * 0.8, c: [...c] as [number, number, number], a: dk ? 0.45 : 0.4 });
            }
          }
          // Each piece the trace reaches: a ring in the color it came in.
          if (!reduced) for (let i = 0; i < n; i++) {
            if (!fOn[i] || !(fT >= fLit[i]) || fFired.has(`p${i}`)) continue;
            fFired.add(`p${i}`);
            const ac = fArrC[i];
            const rc: [number, number, number] = ac && ac.length ? [...ac] as [number, number, number] : ac ? [...inkRgb] as [number, number, number] : hexLin(brand);
            rippleList.push({ i, t0: now, dur: T.RIPPLE * TS, c: dk && ac && ac.length ? mixLin(rc, [1, 1, 1], 0.22) : rc, a: dk ? 0.7 : 0.6 });
          }
        }
        dbgFlowRibs = ribN - ribAtFlow;
        ribGeo.instanceCount = ribN;
        if (ribN) for (const a of ["aA", "aB", "aCol", "aW"]) (ribGeo.getAttribute(a) as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true;

        // ── The pulse down the branch ────────────────────────────────────
        pulse.count = 0;
        // (On a unit's flow the trace is the light: no pulse down the tree.)
        const quietTrace = !!flowIsle && chain.length > 1 && fOn.length === n && fOn[chain[chain.length - 1]] === 1;
        if (branchOn && chain.length > 1 && traceDur > 0 && now - traceT0 < traceDur && !quietTrace) {
          const u = ease.sine((now - traceT0) / traceDur) * (chain.length - 1);
          const j = Math.min(chain.length - 2, Math.floor(u));
          const f = u - j;
          const a = st.get(ids[chain[j]]), b = st.get(ids[chain[j + 1]]);
          if (a && b) {
            vPos.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
            const d = camera.position.distanceTo(vPos);
            const w = (7 * 1.8 * d) / fc;
            vScale.set(w, w, 1);
            m4.compose(vPos, camera.quaternion, vScale);
            pulse.setMatrixAt(0, m4);
            pulse.instanceColor!.setXYZ(0, ...hexLin(brand));
            pulseAlpha[0] = 1;
            pulse.count = 1;
            pulse.instanceMatrix.needsUpdate = true; pulse.instanceColor!.needsUpdate = true;
            (pulseGeo.getAttribute("aAlpha") as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true;
            anim = true;
          }
        } else if (branchOn && traceDur > 0 && now - traceT0 < traceDur + 50) anim = true;

        // ── Lights that run ─────────────────────────────────────────────
        let spc = 0;
        const brandLin = hexLin(brand);
        const putSpark = (x: number, y: number, z: number, size: number, c: readonly number[], alpha: number) => {
          if (spc >= SPARK_MAX || alpha <= 0.01) return;
          vPos.set(x, y, z);
          const w = (size * 1.8 * camera.position.distanceTo(vPos)) / fc;
          vScale.set(w, w, 1);
          m4.compose(vPos, camera.quaternion, vScale);
          sparkMesh.setMatrixAt(spc, m4);
          sparkMesh.instanceColor!.setXYZ(spc, c[0], c[1], c[2]);
          sparkAlpha[spc] = alpha;
          spc++;
        };
        // The team's work arriving: a head and a short tail down the
        // branch; where it lands, a ring.
        if (arrivals.length) {
          arrivals = arrivals.filter((a) => {
            const t = (now - a.t0) / a.dur;
            if (t < 0) { anim = true; return true; }
            if (t >= 1) {
              const c: [number, number, number] = litSev[a.land] ? [litCol[a.land * 3], litCol[a.land * 3 + 1], litCol[a.land * 3 + 2]] : brandLin;
              rippleList.push({ i: a.land, t0: now, dur: T.RIPPLE * TS, c, a: dk ? 0.65 : 0.55 });
              anim = true;
              return false;
            }
            anim = true;
            const L = a.path.length - 1;
            for (let k = 0; k < 4; k++) {
              const u = ease.inOut(t) * L - k * 0.14;
              if (u < 0) break;
              const j = Math.min(L - 1, Math.floor(u)), f = u - j;
              const sa = st.get(ids[a.path[j]]), sb = st.get(ids[a.path[j + 1]]);
              if (!sa || !sb) break;
              putSpark(sa.x + (sb.x - sa.x) * f, sa.y + (sb.y - sa.y) * f, sa.z + (sb.z - sa.z) * f, 8 - k * 1.7, brandLin, (1 - k * 0.26) * Math.min(1, t * 8));
            }
            return true;
          });
        }
        // A pick's links carry light into it, link by link, while it's
        // picked (not when motion is paused or reduced).
        const fk = sel === null ? "" : `${sel}|${tieEnds.length}`;
        if (fk !== flowKey) {
          flowKey = fk; flowT0 = now; flowEnds = [];
          if (sel !== null) {
            if (parentIdx[sel] >= 0) flowEnds.push({ i: parentIdx[sel], arc: false });
            for (let i = 0; i < ids.length && flowEnds.length < T.FLOW_MAX; i++) if (parentIdx[i] === sel) flowEnds.push({ i, arc: false });
            for (const oi of tieEnds) { if (flowEnds.length >= T.FLOW_MAX) break; flowEnds.push({ i: oi, arc: true }); }
          }
        }
        if (sel !== null && flowEnds.length && P.motion !== false && !reduced && !flight && !(flowIsle && islandArr[sel])) {
          const ss = st.get(ids[sel]);
          if (ss && ss.mode === "rest") {
            const tt = (now - flowT0) / (T.FLOW * TS) - 0.3;
            flowEnds.forEach((fe, k) => {
              const so = st.get(ids[fe.i]);
              if (!so || so.fade < 0.5 || so.mode === "exit") return;
              const raw = tt - (k % 8) * 0.13;
              if (raw < 0) return;
              const ph = raw % 1, e = ease.inOut(ph);
              const al = Math.sin(Math.PI * ph) * (dk ? 0.95 : 0.8);
              if (fe.arc) {
                const len = Math.hypot(so.x - ss.x, so.y - ss.y, so.z - ss.z);
                const mx = (ss.x + so.x) / 2, mz = (ss.z + so.z) / 2, my = Math.max(ss.y, so.y) + Math.min(400, len * 0.35);
                const u = 1 - e;
                putSpark(u * u * so.x + 2 * u * e * mx + e * e * ss.x, u * u * so.y + 2 * u * e * my + e * e * ss.y, u * u * so.z + 2 * u * e * mz + e * e * ss.z, 5.5, brandLin, al);
              } else putSpark(so.x + (ss.x - so.x) * e, so.y + (ss.y - so.y) * e, so.z + (ss.z - so.z) * e, 5.5, brandLin, al);
            });
            anim = true;
          }
        }
        // The flow's trace heads: a light at each, a soft glow round it and
        // a short tail behind, so you can follow where it runs.
        for (const h of fHeads) {
          if (dk) putSpark(h.p[0], h.p[1], h.p[2], 16, h.c, 0.3);
          h.tail.forEach((q, k) => putSpark(q[0], q[1], q[2], 7 - k * 1.6, h.c, 0.8 - k * 0.22));
          putSpark(h.p[0], h.p[1], h.p[2], 8.5, dk ? [1, 1, 1] : h.c, 1);
        }
        sparkMesh.count = spc;
        if (spc) {
          sparkMesh.instanceMatrix.needsUpdate = true; sparkMesh.instanceColor!.needsUpdate = true;
          (sparkGeo.getAttribute("aAlpha") as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true;
        }

        // ── Ripples ──────────────────────────────────────────────────────
        let rc = 0;
        rippleList = rippleList.filter((r) => now - r.t0 < r.dur);
        for (const r of rippleList) {
          if (now < r.t0 || rc >= RIP_MAX) { anim = true; continue; }
          const s = st.get(ids[r.i]);
          if (!s) continue;
          const t = (now - r.t0) / r.dur;
          const e = ease.fluid(t);
          const d = Math.max(1, camera.position.distanceTo(vPos.set(s.x, s.y, s.z)));
          const w = ((s.px * (1 + 1.4 * e) * 1.15) * d) / fc;
          vScale.set(w, w, 1);
          m4.compose(vPos, camera.quaternion, vScale);
          ripples.setMatrixAt(rc, m4);
          ripples.instanceColor!.setXYZ(rc, r.c[0], r.c[1], r.c[2]);
          ripAlpha[rc] = r.a * (1 - e);
          rc++;
          anim = true;
        }
        ripples.count = rc;
        if (rc) { ripples.instanceMatrix.needsUpdate = true; ripples.instanceColor!.needsUpdate = true; (ripGeo.getAttribute("aAlpha") as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true; }

        // ── Ground and shadows ───────────────────────────────────────────
        if (groundFade < 1) {
          groundFade = Math.min(1, Math.max(0, (now - groundFade0) / (T.BUILD_GROUND * TS)));
          anim = true;
        }
        const gy = P.globe.ground.y;
        groundMat.opacity = (dk ? 0.05 : 0.022) * groundFade;
        terrMat.opacity = groundFade;
        (gridLines.material as InstanceType<Three["LineBasicMaterial"]>).opacity = groundFade;
        (terrLines.material as InstanceType<Three["LineBasicMaterial"]>).opacity = groundFade;
        (floorLines.material as InstanceType<Three["LineBasicMaterial"]>).opacity = groundFade;
        deckMat.opacity = groundFade;
        shellMat.uniforms.uA.value = (dk ? 0.14 : 0.1) * groundFade;
        orbMats.forEach((m, k) => { m.uniforms.uA.value = (dk ? 0.2 : 0.14) * orbA[k] * groundFade; });
        let shc = 0;
        const S = Math.max(1, P.globe.floors[0] && !P.globe.orb ? -P.globe.floors[0].y : 200);
        const shadowRoles = (i: number) => { const r = infoArr[i]?.role; return !!r && r !== "document" && r !== "docgroup" && r !== "folder" && (STRUCTURAL.has(r) || i === hoverId || i === sel || r === "asset"); };
        // Structural points first, then equipment near the pick or hover.
        const shadowList: number[] = [];
        for (const i of order) if (shadowRoles(i) && STRUCTURAL.has(infoArr[i]!.role)) shadowList.push(i);
        if (hoverId !== null && !shadowList.includes(hoverId)) shadowList.push(hoverId);
        if (sel !== null && !shadowList.includes(sel)) shadowList.push(sel);
        // The orb floats: no shadows on the ground under it.
        if (P.globe.orb) shadowList.length = 0;
        for (const i of shadowList) {
          if (shc >= SHADOW_MAX) break;
          const s = st.get(ids[i]);
          if (!s) continue;
          const h = s.y - gy;
          const d = Math.max(1, camera.position.distanceTo(vPos.set(s.x, gy + 0.6, s.z)));
          const world = (s.px * d) / fc;
          const w = world * (1.3 + h / (4 * S)) * (i === sel ? 1.35 : 1);
          vScale.set(w * 1.6, 1, w * 1.6);
          m4.compose(vPos, qId, vScale);
          shadows.setMatrixAt(shc, m4);
          shadowAlpha[shc] = (dk ? 0.14 : 0.07) * (1 - Math.min(0.75, h / (4 * S))) * groundFade * s.fade * Math.max(0.35, s.k) * (i === sel ? 0.6 : 1);
          shc++;
        }
        shadows.count = shc;
        if (shc) { shadows.instanceMatrix.needsUpdate = true; (shadowGeo.getAttribute("aAlpha") as InstanceType<Three["InstancedBufferAttribute"]>).needsUpdate = true; }

        // ── Labels: placed on screen, most important first, never over each
        // other or the overlays, and clear of every other thing's symbol;
        // they fade, never blink.
        const namesOn = P.labels !== false;
        // The slow turn alone does not ask for a pass on every frame: the
        // names ride their points between passes (where they are drawn,
        // below), so the 90 ms beat is enough, as when nothing moves.
        // Anything else that moves the view still does, and so does a flow
        // with its tips' names up (each sits at a spot only the pass works
        // out).
        const tipsUp = fT >= 0 && !!flowIsle && fTips.length > 0;
        if (labelsDirty || now - lastLabelPass > 90 || (moving && (!turnOnly || tipsUp)) || anim) {
          labelsDirty = false;
          lastLabelPass = now;
          const cands: Cand[] = [];
          // Collapsed: a group's name says what it holds, in words, so a
          // closed group never reads as empty or small (owner, Dec 9: "the
          // user might not ever knbow they should click it to show more").
          const shutView = P.nest === "collapsed";
          // The balls a name may not sit on, by where they are now, so each
          // name looks at the few near it and not at every point on the map.
          // (Its own grid: the one for "seen behind another" holds last
          // frame's places, and a ball that came on this frame is not in it.)
          nameGrid.clear();
          let rMax = 0;
          for (let i = 0; i < n; i++) {
            if (sr[i] <= 0) continue;
            if (sNm[i] + sRing[i] > rMax) rMax = sNm[i] + sRing[i];
            const gk = Math.floor(sx[i] / 40) * 100003 + Math.floor(sy[i] / 40), cell = nameGrid.get(gk);
            if (cell) cell.push(i); else nameGrid.set(gk, [i]);
          }
          // How much clear space this box has from the symbols round it,
          // nearer or farther, anywhere along the box: the least gap to
          // another thing's symbol (`gapOther`) and to one of its own
          // pieces (`gapOwn`). Under 0: the box lies on one. `stop`: for a
          // name that needs the spot clear, the first gap under this
          // settles it (both are then that gap).
          let gapOther = 0, gapOwn = 0;
          const symbolGaps = (ax0: number, ay0: number, ax1: number, ay1: number, self: number, stop: number) => {
            const reach = rMax + NAME_CLEAR + NAME_ENTER;
            gapOther = gapOwn = reach;
            const gi1 = Math.floor((ax1 + reach) / 40), gj1 = Math.floor((ay1 + reach) / 40);
            for (let gi = Math.floor((ax0 - reach) / 40); gi <= gi1; gi++) for (let gj = Math.floor((ay0 - reach) / 40); gj <= gj1; gj++) {
              const cell = nameGrid.get(gi * 100003 + gj);
              if (!cell) continue;
              for (const j of cell) {
                if (j === self) continue;
                const gap = boxGap(ax0, ay0, ax1, ay1, sx[j], sy[j], sNm[j] + sRing[j], solidArr[j] === 1);
                if (gap < stop) { gapOther = gapOwn = gap; return; }
                if (parentIdx[j] === self) { if (gap < gapOwn) gapOwn = gap; } else if (gap < gapOther) gapOther = gap;
              }
            }
          };
          for (let i = 0; i < n; i++) {
            if (sr[i] <= 0) continue;
            const inf = infoArr[i];
            const role: MapRole = inf?.role ?? "document";
            const s = st.get(ids[i])!;
            // The point under the pointer gets no say here: its card names
            // it, so passing over things never shuffles the names round.
            const isSel = sel === i, inChain = branchOn && chainSet[i] === 1, isFound = anyFound && foundArr[i] === 1;
            if (!namesOn && !isSel && !inChain && !isFound) continue;
            if (focus && !focus[i] && !inChain && role !== "area" && role !== "site" && inf?.parentId !== HUB) continue;
            // A piece on a unit's flow keeps its name while the trace runs
            // (the tag is how he reads the flow), lit or not yet.
            const onFlow = fT >= 0 && fOn.length === n && fOn[i] === 1;
            if (s.k < 0.5 && !isSel && !inChain && !isFound && role !== "area" && !onFlow) continue;
            if (s.mode !== "rest" && s.mode !== "stay" && !isSel) continue;
            // Moving fast: names wait until it lands.
            if (s.mode === "stay" && now - s.t0 - s.delay < s.dur && now - s.t0 - s.delay > 0) continue;
            const isRoot = !!inf && (inf.parentId === HUB || (inf.parentId === null && role !== "site"));
            let pri = NAME_RANK[role] - sd[i] / 600;
            if (isSel) pri += 1000;
            if (isFound) pri += 600;
            else if (anyFound && foundPath[i]) pri += 300;
            if (role === "area" || role === "site" || isRoot) pri += 400;
            if (inChain) pri += 250;
            if (focus && focus[i]) pri += 200;
            if (subj.includes(role)) pri += 150;
            if (litSev[i]) pri += 120;
            if (placed.has(ids[i])) pri += 60;
            if (onFlow) pri += 350 + Math.min(60, (fDeg[i] ?? 0) * 8);
            // Where the flow goes outside the unit ("PRODUCT TO STORAGE"): named
            // as the drawing names it, the size of the pieces' names.
            const isEnd = onFlow && ids[i].startsWith("end:");
            const tier: Tier = isEnd ? "base" : role === "site" || role === "area" || isRoot ? "land" : subj.includes(role) || role === "type" || role === "project" ? "mid" : "base";
            const held = shutView && isRoot && !isSel && !inChain ? heldName(i) : null;
            // On the flow: the tag alone, no document count, so the names
            // fit a column apart.
            const text = held ? held.join("") : onFlow ? nodeArr[i].label.replace(/ · [\d,]+ docs?$/, "").slice(0, isEnd ? 40 : 24) : nameText[i] ?? nodeArr[i].label.slice(0, 44);
            // (Its key is made when it is placed, below: most of these never are.)
            // What you picked and a piece on the running flow are named
            // whatever symbols stand round them; what you found, only where
            // its name would not lie on one.
            cands.push({ i, pri, x: sx[i], y: sy[i], tier, text, nodePx: sNm[i] + sRing[i], key: "", held: held ?? undefined, must: isSel || onFlow, near: isFound });
          }
          // Floor names, at the left end of each floor ring, carry the
          // floor's kind mark: the map's own legend.
          if (namesOn) {
            rightVec.setFromMatrixColumn(camera.matrixWorld, 0);
            const lx = -rightVec.x, lz = -rightVec.z;
            P.globe.floors.forEach((f, k) => {
              vTmp.set(...floorNameAt(f, lx, lz)).project(camera);
              if (vTmp.z > 1) return;
              const x = ((vTmp.x + 1) / 2) * W, y = ((1 - vTmp.y) / 2) * H;
              cands.push({ i: -1, floor: k, pri: 470 - k, x: Math.max(70, x), y: y + 14, tier: "base", text: f.label, nodePx: 0, key: `${f.label}|floor|${mode}`, muted: true, markRole: f.role });
            });
          }
          // A carried line's tips: "to E-101" past the stub out, "from P-101"
          // past the stub in, while the flow is on the map. Before the
          // pieces' own names: a stub without its name says nothing.
          if (fT >= 0 && flowIsle && fOn.length === n) for (const tp of fTips) {
            const s = st.get(ids[tp.of]);
            if (!s || s.fade < 0.5 || sr[tp.of] <= 0) continue;
            const wat = [s.x + tp.at[0], s.y + tp.at[1], s.z + tp.at[2]];
            vTmp.set(wat[0], wat[1], wat[2]).project(camera);
            if (vTmp.z > 1) continue;
            const x = ((vTmp.x + 1) / 2) * W, y = ((1 - vTmp.y) / 2) * H;
            const dx = x - sx[tp.of], dy = y - sy[tp.of], dl = Math.hypot(dx, dy) || 1;
            cands.push({ i: -1, pri: 850, x, y, tier: "base", text: tp.text, nodePx: 0, key: `${tp.text}|tip|${mode}`, muted: true, tip: wat, tipKey: tp.key, dir: [dx / dl, dy / dl] });
          }
          cands.sort((a, b) => b.pri - a.pri);
          const max = W < 480 ? 40 : 110;
          const rects: Array<[number, number, number, number]> = [];
          for (const r of P.avoid ?? []) rects.push([r.x, r.y, r.x + r.w, r.y + r.h]);
          if (now - overlaysAt > 500) readOverlays();
          for (const r of overlayRects) rects.push([r[0] - 4, r[1] - 4, r[2] + 4, r[3] + 4]);
          const panels = rects.length;
          // Badges keep their spot.
          for (const [bx, by, bw] of badgeSpots(P.badges, W).values()) rects.push([bx - 2, by - 2, bx + bw + 2, by + BADGE_H + 2]);
          const next = new Map<string, Cand>();
          const seenNames = new Set<string>();
          // While you turn or zoom it (a finger or the mouse on it, and the
          // glide after), the names that are up stay up and no new one comes
          // in: they settle once it rests, so nothing blinks as it turns
          // (owner, Dec 9: "things still dissappear").
          const turning = (!!drag && drag.moved > 6) || pinch > 0 || (moving && now - lastInput < 1200);
          for (const c of cands) {
            if (next.size >= max) break;
            const nid = c.i >= 0 ? ids[c.i] : c.tipKey ? `__tip:${c.tipKey}` : `__floor:${c.floor}`;
            const was = placed.has(nid);
            seenNames.add(nid);
            // No new name while it turns (what you picked aside): not looked
            // for either, so a drag costs only the names that are up.
            if (!was && turning && c.pri < 1000) { nameWait.delete(nid); continue; }
            const box = Math.round(TIER[c.tier].text / 0.76);
            // Only a floor's name has a mark in front (as makeLabel draws it).
            const glyph = c.markRole ? Math.round(box * (ICON_MODE[c.markRole] !== "none" && ROLE_ICON[c.markRole] ? 0.66 : 0.5)) + 4 : 0;
            let text = c.text;
            const widthOf = (t: string) => measure(t, c.tier) + 8 + glyph;
            let w = widthOf(text);
            // A closed group's count is the point of its name: when room is
            // short the unit's own short name goes first ("LRU · 53
            // equipment"), then the name is cut, never the count.
            if (c.held && w > Math.min(W - 8, 0.8 * W)) {
              const [name, tail] = c.held;
              const abbr = /\(([A-Z][A-Z0-9]{1,5})\)$/.exec(name)?.[1];
              let head = abbr ?? name.slice(0, 44);
              text = head + tail; w = widthOf(text);
              while (w > W - 8 && head.length > 4) { head = `${head.slice(0, -2).trimEnd()}…`; text = head + tail; w = widthOf(text); }
            }
            while (w > W - 8 && text.length > 8) { text = `${text.slice(0, -2).trimEnd()}…`; w = widthOf(text); }
            let x0 = c.x - w / 2, y0 = 0, y1 = 0, side = 0, blocked = true, off = true;
            const hits = (a: number, b0: number, b1: number) => rects.some((r) => a < r[2] && a + w > r[0] && b0 < r[3] && b1 > r[1]);
            if (c.i < 0) {
              // A floor's name under its ring's end, or a tip's name past
              // the tip, the way its stub runs: the one spot it has.
              y1 = c.y + box / 2;
              if (c.dir) {
                const [dx, dy] = c.dir;
                if (Math.abs(dx) >= Math.abs(dy) * 0.7) x0 = dx > 0 ? c.x + 4 : c.x - 4 - w;
                else y1 = dy > 0 ? c.y + 3 + box : c.y - 3;
              }
              if (x0 < 4) x0 = 4; else if (x0 + w > W - 4) x0 = W - 4 - w;
              y0 = y1 - box;
              off = y0 < 2 || y1 > H - 2;
              blocked = !off && hits(x0, y0, y1);
            } else {
              // A point's name sits over its point. Where that would touch
              // another thing's symbol it takes the next spot that is
              // clear: right of its own symbol, left of it, under it, or
              // over or under it running to one side. A name on or against
              // another symbol reads as that thing's name (owner, Dec 15: a
              // heater's symbol in front of the filters' name, a filter's
              // tag right under a heater). Where no spot is clear it waits
              // until you come closer. One that is up keeps its spot while
              // that spot is clear, and while the map turns unless the
              // spot has left the map.
              // Some names may take a spot that is not clear (lib/mapNames
              // spotTier), and then take the one with the most room: the
              // name of a group of like pieces may lie on its own pieces,
              // and what must be named (what you picked, a piece on the
              // running flow) is named whatever symbols stand round it.
              // What you found may come close to another symbol but never
              // lies on one: the list beside the map names every match.
              const px = c.x, py = c.y, own = c.nodePx;
              const overOwn = NAME_OVER_OWN.has(infoArr[c.i]?.role ?? "document");
              // A name that only takes a clear spot: the first symbol too
              // near settles a spot, the rest are not looked at.
              const plain = !overOwn && !c.must && !c.near;
              // A short name has nowhere to run to: the four sides only.
              const spots = nameSpots(w);
              const was0 = placed.get(nid)?.side ?? 0, prev = was0 < spots ? was0 : 0;
              // Where it is held a moment if every spot is taken (the first
              // spot on the map), and the best spot that is not clear.
              let hx = 0, hy = 0, hSide = 0, hSlid = false, mx = 0, my = 0, mSide = 0, mSlid = false, mTier = 0, mRoom = 0;
              for (let t = 0; t < spots; t++) {
                // (`off` still set: the spot it has is off the map.)
                if (t === 1 && was && turning && !off) break;
                const k = spotAt(t, prev);
                let a = px + nameOffX(k, own + NAME_GAP, w / 2, 0) - w / 2;
                const b0 = py - nameOffY(k, own + NAME_GAP, box / 2) - box / 2, b1 = b0 + box;
                if (k === 0 || k === 3) { if (a < 4) a = 4; else if (a + w > W - 4) a = W - 4 - w; }
                else if (a < 4 || a + w > W - 4) continue;
                if (b0 < 2 || b1 > H - 2) continue;
                let bad = hits(a, b0, b1), slid = false;
                // A panel on the map (the Key, the camera pad) in the way:
                // the name slides clear of it, as long as it still sits
                // over its point.
                if (bad && k === 0) {
                  for (let q = 0; q < panels; q++) {
                    const r = rects[q];
                    if (!(a < r[2] && a + w > r[0] && b0 < r[3] && b1 > r[1])) continue;
                    const a2 = px < (r[0] + r[2]) / 2 ? r[0] - 1 - w : r[2] + 1;
                    if (a2 >= 4 && a2 + w <= W - 4 && px > a2 + 10 && px < a2 + w - 10 && !hits(a2, b0, b1)) { a = a2; bad = false; slid = true; }
                    break;
                  }
                }
                if (off) { off = false; hx = a; hy = b0; hSide = k; hSlid = slid; }
                if (bad) continue;
                // The spot it has needs 6 px clear to stay; any other, a
                // little more to come in.
                const has = was && k === prev;
                symbolGaps(a, b0, a + w, b1, c.i, plain ? (has ? NAME_CLEAR : NAME_CLEAR + NAME_ENTER) : -Infinity);
                const tier = spotTier(gapOther, gapOwn, has, overOwn, !!c.must, !!c.near);
                if (tier === 3) { x0 = a; y0 = b0; y1 = b1; side = k; c.slid = slid; blocked = false; break; }
                // Not clear: the best kind of spot, then the most room, and
                // the spot it has unless another is plainly better.
                const score = Math.min(gapOther, gapOwn) + (has ? NAME_STAY : 0);
                if (tier > mTier || (tier > 0 && tier === mTier && score > mRoom)) { mTier = tier; mRoom = score; mx = a; my = b0; mSide = k; mSlid = slid; }
              }
              if (blocked && !off) {
                if (mTier) { x0 = mx; y0 = my; side = mSide; c.slid = mSlid; blocked = false; y1 = y0 + box; }
                // Held a moment where it is, never moved to a spot that is
                // not clear (while the map turns it stays up: its own spot
                // left the map, so the first one still on it).
                else if (was && (hSide === prev || turning)) { x0 = hx; y0 = hy; side = hSide; c.slid = hSlid; y1 = y0 + box; }
                else off = true;
              }
            }
            if (off) { nameBlocked.delete(nid); nameWait.delete(nid); continue; }
            if (blocked) {
              nameWait.delete(nid);
              if (!was) continue;
              const since = turning ? now : nameBlocked.get(nid) ?? now;
              nameBlocked.set(nid, since);
              if (now - since > NAME_HOLD) continue;
            } else {
              nameBlocked.delete(nid);
              // What you picked comes in at once; what you found too (not
              // while it turns: above).
              if (!was && c.pri < 600) {
                const since = nameWait.get(nid) ?? now;
                nameWait.set(nid, since);
                if (now - since < NAME_WAIT) continue;
              }
            }
            nameWait.delete(nid);
            rects.push([x0 - 3, y0 - 2, x0 + w + 3, y1 + 2]);
            c.text = text; c.w = w; c.x = x0 + w / 2; c.y = (y0 + y1) / 2; c.side = side; c.key = `${text}|${c.tier}|${mode}|${c.muted ? 1 : 0}`;
            next.set(nid, c);
          }
          placed = next;
          for (const k of nameWait.keys()) if (!seenNames.has(k)) nameWait.delete(k);
          for (const k of nameBlocked.keys()) if (!placed.has(k)) nameBlocked.delete(k);
        }
        // A name waiting to come in or held a moment: keep looking.
        if (nameWait.size || nameBlocked.size) anim = true;
        // Draw them: each fades toward shown or gone.
        const fcNow = fc;
        for (const [id, c] of placed) {
          let e = labels.get(id);
          if (e && e.key !== c.key) { dropLabel(id); e = undefined; }
          if (!e) {
            // A point's symbol is its one icon: its name is the words alone.
            // A floor's name has no point, so it carries the floor's mark.
            const role = c.i < 0 ? c.markRole ?? null : null;
            const mark = role ? { color: KIND[mode][role], shape: ROLE[role].shape, icon: ICON_MODE[role] === "none" ? null : ROLE_ICON[role], ring: ICON_MODE[role] === "ring" } : null;
            const sprite = makeLabel(THREE, c.text, c.tier, dk, mark, c.muted);
            labelLayer.add(sprite);
            e = { sprite, key: c.key, alpha: 0, used: now, shownAt: now, side: c.side ?? 0, mix: 1, fx: 0, fy: 0, ox: 0, oy: 0, ring: 0 };
            labels.set(id, e);
          }
          // One that is not on screen comes in on its spot: nothing to
          // glide from.
          if (e.alpha < 0.02) { e.side = c.side ?? 0; e.mix = 1; if (c.i >= 0) e.ring = sRing[c.i]; }
          e.used = now;
        }
        rightVec.setFromMatrixColumn(camera.matrixWorld, 0);
        upVec.setFromMatrixColumn(camera.matrixWorld, 1);
        camera.getWorldDirection(camDir);
        for (const [id, e] of labels) {
          const c = placed.get(id);
          const shown = !!c;
          const goal = shown ? 1 : 0;
          const tau = goal > e.alpha ? T.LABEL_IN / 2.5 : T.LABEL_OUT / 2.5;
          e.alpha += (goal - e.alpha) * (reduced ? 1 : chase(dt, tau));
          if (Math.abs(goal - e.alpha) > 0.01) anim = true;
          if (!shown && e.alpha < 0.02) { e.sprite.visible = false; continue; }
          e.sprite.visible = true;
          // Where: by its point, on the spot the pass gave it (or at the
          // floor's end), the size it reads.
          const cc = c ?? null;
          if (cc) {
            let wx: number, wy: number, wz: number, d: number;
            if (cc.i >= 0) {
              const s = st.get(ids[cc.i]);
              if (!s) { e.sprite.visible = false; continue; }
              // Its depth straight ahead of the camera, not its distance:
              // a name at the side of the view reads the same size as one
              // in the middle.
              d = (s.x - camera.position.x) * camDir.x + (s.y - camera.position.y) * camDir.y + (s.z - camera.position.z) * camDir.z;
              if (d < 1) { e.sprite.visible = false; continue; }
              wx = s.x; wy = s.y; wz = s.z;
              // Between passes the name rides its point as the map turns:
              // on the side the pass gave it, at the size the point is
              // drawn now, held in from the map's edges just as the pass
              // holds it, so it never lags its point and never jumps when
              // the next pass comes. One the pass slid clear of a panel
              // keeps the spot the pass gave it.
              // (A ring that comes on draws in: the name moves out with it,
              // not in one step.)
              const ringTo = sRing[cc.i];
              if (reduced || Math.abs(ringTo - e.ring) < 0.2) e.ring = ringTo;
              else { e.ring += (ringTo - e.ring) * chase(dt, T.PICK / 3); anim = true; }
              const r0 = (sr[cc.i] > 0 ? sr[cc.i] + e.ring : cc.nodePx) + NAME_GAP, hh = (e.sprite.userData.h as number) / 2, hw = (e.sprite.userData.w as number) / 2;
              let nx = cc.x;
              if (!cc.slid && cc.w !== undefined) {
                let nx0 = sx[cc.i] - cc.w / 2;
                if (nx0 < 4) nx0 = 4; else if (nx0 + cc.w > W - 4) nx0 = W - 4 - cc.w;
                nx = nx0 + cc.w / 2;
              }
              // A name the pass moved to another spot glides there, from
              // where it was drawn last (so a second move part way through
              // the first never jumps).
              const k = cc.side ?? 0;
              if (e.side !== k) { e.side = k; if (reduced) e.mix = 1; else { e.fx = e.ox; e.fy = e.oy; e.mix = 0; } }
              let ox = nameOffX(k, r0, hw, nx - sx[cc.i]), oy = nameOffY(k, r0, hh);
              if (e.mix < 1) {
                e.mix = Math.min(1, e.mix + dt / T.LABEL_IN);
                const m = e.mix * e.mix * (3 - 2 * e.mix);
                ox = e.fx + (ox - e.fx) * m; oy = e.fy + (oy - e.fy) * m;
                anim = true;
              }
              e.ox = ox; e.oy = oy;
              const lift = (oy * d) / fcNow, side = (ox * d) / fcNow;
              wx += upVec.x * lift + rightVec.x * side; wy += upVec.y * lift + rightVec.y * side; wz += upVec.z * lift + rightVec.z * side;
            } else {
              // A floor name (or a carried line's tip name) sits at a screen
              // point: unproject at the floor's (the tip's) depth.
              if (cc.tip) vTmp.set(cc.tip[0], cc.tip[1], cc.tip[2]);
              else vTmp.set(...floorNameAt(P.globe.floors[cc.floor!], -rightVec.x, -rightVec.z));
              d = camera.position.distanceTo(vTmp);
              vTmp.project(camera);
              const behind = vTmp.z > 1 || vTmp.z < -1;
              // Between passes a floor's name rides the floor's end as the
              // map turns, held in from the edges just as the pass holds it.
              let fnx = cc.x, fny = cc.y;
              if (!cc.tip && cc.w !== undefined) {
                let fx0 = Math.max(70, ((vTmp.x + 1) / 2) * W) - cc.w / 2;
                if (fx0 < 4) fx0 = 4; else if (fx0 + cc.w > W - 4) fx0 = W - 4 - cc.w;
                fnx = fx0 + cc.w / 2; fny = ((1 - vTmp.y) / 2) * H + 14;
              }
              vTmp.set((fnx / W) * 2 - 1, -(fny / H) * 2 + 1, vTmp.z).unproject(camera);
              wx = vTmp.x; wy = vTmp.y; wz = vTmp.z;
              // Its size from its own depth, so up close it stays label-sized.
              camera.getWorldDirection(camDir);
              d = (wx - camera.position.x) * camDir.x + (wy - camera.position.y) * camDir.y + (wz - camera.position.z) * camDir.z;
              if (behind || d < 1) { e.sprite.visible = false; continue; }
            }
            e.sprite.position.set(wx, wy, wz);
            const worldH = ((e.sprite.userData.h as number) * d) / fcNow;
            e.sprite.scale.set(((e.sprite.userData.w as number) / (e.sprite.userData.h as number)) * worldH, worldH, 1);
            // Haze, but never under 0.72 (text stays 4.5:1 or better).
            const haze = cc.i >= 0 ? Math.max(0.72, 1 - 0.28 * fogAt(d)) : 1;
            e.sprite.material.opacity = e.alpha * haze;
          } else e.sprite.material.opacity = e.alpha * e.sprite.material.opacity;
        }
        // Forget the least recently used names past the cap.
        if (labels.size > LABEL_LRU) {
          const old = [...labels.entries()].filter(([id]) => !placed.has(id)).sort((a, b) => a[1].used - b[1].used);
          for (const [id] of old.slice(0, labels.size - LABEL_LRU)) dropLabel(id);
        }

        // ── Badges (DOM, so they're the app's own badge) ─────────────────
        // Each says what it counts ("3 need you"); the most urgent first,
        // and one never sits on another.
        const spots = badgeSpots(P.badges, W);
        for (const [id, span] of badgeEls.current) {
          const at = spots.get(id);
          // Written only when its spot changes: there can be many bubbles,
          // and on most frames none of them has moved.
          const to = at ? `translate3d(${at[0]}px, ${at[1]}px, 0)` : "";
          if (badgeWas.get(span) === to) continue;
          badgeWas.set(span, to);
          if (!at) { span.style.opacity = "0"; span.style.pointerEvents = "none"; continue; }
          span.style.opacity = "1";
          span.style.pointerEvents = "auto";
          span.style.transform = to;
        }

        // Find's matches off the view: a marker on that edge says how many
        // and which way; a tap frames them all. Not while the camera flies.
        {
          const cnt = [0, 0, 0, 0], at = [0, 0, 0, 0];
          if (anyFound && !flight) for (let i = 0; i < n; i++) {
            if (!foundArr[i] || (iso && !iso[i])) continue;
            const s = st.get(ids[i]);
            if (!s || s.fade < 0.5) continue;
            vTmp.set(s.x, s.y, s.z).applyMatrix4(camera.matrixWorldInverse);
            let dx: number, dy: number;
            if (vTmp.z > -1) { dx = vTmp.x; dy = -vTmp.y; }
            else {
              if (sx[i] >= 0 && sx[i] <= W && sy[i] >= 0 && sy[i] <= H) continue;
              dx = sx[i] - W / 2; dy = sy[i] - H / 2;
            }
            const ax = dx / (W / 2), ay = dy / (H / 2), m = Math.max(Math.abs(ax), Math.abs(ay)) || 1;
            const side = Math.abs(ax) >= Math.abs(ay) ? (ax < 0 ? 0 : 1) : ay < 0 ? 2 : 3;
            cnt[side]++;
            at[side] += side < 2 ? H / 2 + dy / m : W / 2 + dx / m;
          }
          const room = P.sideRoom;
          edgeEls.current.forEach((b, side) => {
            if (!b) return;
            let mk = edgeWas[side];
            // A new node (Find came back on) starts hidden, as it is drawn.
            if (!mk || mk.el !== b) mk = edgeWas[side] = { el: b, label: b.querySelector("[data-n]"), on: false, text: "", w: 0, h: 0, to: "" };
            if (!cnt[side]) {
              // Nothing that way: out of sight, out of the tab order and
              // out of a screen reader's way, told once.
              if (mk.on) {
                mk.on = false;
                b.style.opacity = "0"; b.style.pointerEvents = "none";
                b.tabIndex = -1; b.setAttribute("aria-hidden", "true");
                if (document.activeElement === b) b.blur();
              }
              return;
            }
            const text = `${cnt[side].toLocaleString("en-US")} more`;
            if (text !== mk.text) {
              // Tabular figures: as many characters is as wide, so the size
              // is read again only when the count gains or loses one.
              if (text.length !== mk.text.length) mk.w = 0;
              mk.text = text;
              if (mk.label) mk.label.textContent = text;
              b.setAttribute("aria-label", `${text} ${EDGE_WAY[side]}: frame every match`);
            }
            if (!mk.w) { mk.w = b.offsetWidth; mk.h = b.offsetHeight; }
            const w = mk.w || 90, h = mk.h || 32;
            let x: number, y: number;
            const pos = at[side] / cnt[side];
            if (side < 2) { y = Math.max(56, Math.min(H - h - 12, pos - h / 2)); x = side === 0 ? 12 : W - w - 12; }
            else { x = Math.max(12, Math.min(W - w - 12, pos - w / 2)); y = side === 2 ? 56 : H - h - 12; }
            // Clear of Find's results over the right side.
            if (room && room.right > 0 && room.right < 0.6 * W && y < room.bottom && x + w > W - room.right - 8) x = W - room.right - 8 - w;
            const to = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
            if (to !== mk.to) { mk.to = to; b.style.transform = to; }
            // Showing: back in the tab order and named for a screen reader.
            if (!mk.on) { mk.on = true; b.style.opacity = "1"; b.style.pointerEvents = "auto"; b.tabIndex = 0; b.removeAttribute("aria-hidden"); }
          });
        }

        // Faces and other pins: over their point, hidden when it isn't drawn.
        if (P.pins) {
          if (now - pinsAt > 250) {
            pinsAt = now;
            const next = mount.parentElement ? [...mount.parentElement.querySelectorAll<HTMLElement>("[data-map-pin]")] : [];
            if (next.length !== pinEls.length) wakeUp();
            pinEls = next;
            pinW = next.map((pe) => [pe.offsetWidth, pe.offsetHeight]);
          }
          // Newest first; a face that would cover a newer one waits until
          // the view opens up (the list with the map has everyone).
          const placed: number[] = [];
          pinEls.forEach((pe, k) => {
            const i = idx.get(pe.dataset.at ?? "");
            const [w, h] = pinW[k] ?? [0, 0];
            const x = i === undefined ? 0 : sx[i], y = i === undefined ? 0 : sy[i] - sr[i] - 4;
            // Off the map's edge (it would sit over the list): hidden.
            let hide = i === undefined || sr[i] <= 0 || sk[i] < 0.3 || x - w / 2 < 4 || x + w / 2 > W - 4 || y - h < 4 || y > H - 4;
            for (let j = 0; !hide && j < placed.length; j += 4) {
              if (x - w / 2 < placed[j + 2] && x + w / 2 > placed[j] && y - h < placed[j + 3] && y > placed[j + 1]) hide = true;
            }
            if (hide) {
              if (pe.style.opacity !== "0") { pe.style.opacity = "0"; pe.style.pointerEvents = "none"; }
              return;
            }
            placed.push(x - w / 2, y - h, x + w / 2, y);
            pe.style.opacity = "1"; pe.style.pointerEvents = "auto";
            pe.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -100%)`;
          });
        } else if (pinEls.length) { pinEls = []; pinW = []; }

        const jsEnd = performance.now();
        renderer.render(scene, camera);
        // A picture: copied off the canvas right after it's drawn (before
        // the browser clears it), on the page's color.
        const shot = P.capture;
        if (shot && shot.nonce !== lastShot) {
          lastShot = shot.nonce;
          try {
            const c2 = document.createElement("canvas");
            c2.width = renderer.domElement.width; c2.height = renderer.domElement.height;
            const x2 = c2.getContext("2d");
            if (!x2) shot.done(null);
            else {
              x2.fillStyle = bgHex;
              x2.fillRect(0, 0, c2.width, c2.height);
              x2.drawImage(renderer.domElement, 0, 0);
              c2.toBlob((b) => shot.done(b), "image/png");
            }
          } catch { shot.done(null); }
        }
        if (debugFrames) { debugFrames.push([jsEnd - now, performance.now() - jsEnd]); if (debugFrames.length > 600) debugFrames.shift(); }
        if (moving || anim || flight || dragging) wakeUp(250);
      };
      let anyAnimating = false;
      const measureCache = new Map<string, number>();
      const mctx = document.createElement("canvas").getContext("2d");
      const measure = (t: string, tier: Tier) => {
        const k = `${tier}|${t}`;
        const hit = measureCache.get(k);
        if (hit !== undefined) return hit;
        const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
        let w = t.length * TIER[tier].text * 0.58;
        if (mctx) { mctx.font = `${TIER[tier].weight} ${TIER[tier].text}px ${family}`; w = Math.ceil(mctx.measureText(t).width); }
        if (measureCache.size > 5000) measureCache.clear();
        measureCache.set(k, w);
        return w;
      };
      raf = requestAnimationFrame(frame);
      setReady(true);
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMap = () => {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < ids.length; i++) if (sr[i] > 0) { x0 = Math.min(x0, sx[i]); x1 = Math.max(x1, sx[i]); y0 = Math.min(y0, sy[i]); y1 = Math.max(y1, sy[i]); }
        const js = (debugFrames ?? []).map((f) => f[0]).sort((a, b) => a - b), gl = (debugFrames ?? []).map((f) => f[1]).sort((a, b) => a - b);
        const med = (a: number[]) => a[Math.floor(a.length / 2)] ?? 0, p90 = (a: number[]) => a[Math.floor(a.length * 0.9)] ?? 0;
        const probe = ids.slice(0, 12).map((id, i) => { const s = st.get(id); return { id: id.slice(0, 24), role: infoArr[i]?.role, k: s && +s.k.toFixed(2), fade: s && +s.fade.toFixed(2), sk: +sk[i].toFixed(2), sev: litSev[i] ?? 0, mode: s?.mode }; });
        // Crowding: visible points closer than their sizes (overlap) or
        // with under 3 px between them (touch), by kind.
        const vis: number[] = [];
        for (let i = 0; i < ids.length; i++) if (sr[i] > 0 && sk[i] > 0.3) vis.push(i);
        // And how many stand closer than the clear space the rule promises
        // (8 px desk, 12 touch), and the smallest gap on screen.
        let overlap = 0, touch = 0, tight = 0, minGap = Infinity; const byRole: Record<string, number> = {}; const ex: string[] = [];
        const promise = coarse ? 12 : 8;
        for (const i of vis) {
          let hit = 0, close = false;
          for (const j of vis) {
            if (j === i) continue;
            const d = Math.hypot(sx[i] - sx[j], sy[i] - sy[j]);
            // To what you see: a solid symbol's corners reach past its circle.
            const ri = sr[i] * reachOf(infoArr[i]?.role ?? "document"), rj = sr[j] * reachOf(infoArr[j]?.role ?? "document");
            minGap = Math.min(minGap, d - ri - rj);
            if (d < ri + rj + promise - 0.5) close = true;
            if (d < ri + rj) { hit = 2; break; }
            if (d < ri + rj + 3) hit = 1;
          }
          if (close) tight++;
          if (hit === 2) { overlap++; const r = infoArr[i]?.role ?? "?"; byRole[r] = (byRole[r] ?? 0) + 1; if (ex.length < 8) ex.push(`${nodeArr[i]?.label ?? ""} ${Math.round(sr[i] * 2)}px`); }
          else if (hit === 1) touch++;
        }
        let on = 0, fTo = 0, fNow = 0;
        for (let i = 0; i < ids.length; i++) { if (sOn[i]) { on++; if (foldTo[i]) fTo++; if ((st.get(ids[i])?.fold ?? 0) > 0.5) fNow++; } }
        const crowd = { visible: vis.length, overlap, touch, tight, minGap: Number.isFinite(minGap) ? Math.round(minGap * 10) / 10 : null, byRole, ex, fold: { on, to: fTo, now: fNow, links: dbgFoldLinks, flips: dbgFlips, back: [...dbgFlipBy.values()].filter((v) => v >= 3).length, who: [...dbgFlipBy].filter(([, v]) => v >= 3).slice(0, 8).map(([i, v]) => `${nodeArr[i]?.label ?? ""}:${infoArr[i]?.role}:${v}`) } };
        dbgFlipBy.clear();
        const flow = flowIsle ? { lines: fLines.length, t: +fT.toFixed(2), end: fTimes?.end, show: +fShow.toFixed(2), tour: fTimes?.tour.map((t) => ({ from: t.from.map((id) => nodeArr[idx.get(id) ?? -1]?.label ?? id), t0: t.t0 })), ribs: dbgFlowRibs, heads: fHeads.length, lit: [...fOn].filter((v, i) => v && fT >= fLit[i]).length, on: [...fOn].filter(Boolean).length, held: fHeld !== null } : null;
        return { flow, names: [...placed.keys()].filter((k) => !k.startsWith("__floor:")).map((k) => nodeArr[idx.get(k) ?? -1]?.label ?? k), nameAt: [...placed.values()].map((c) => [c.text, Math.round(c.x), Math.round(c.y)]), avoid: live.current.avoid ?? [], overlayRects, foundProp: live.current.found?.size ?? null, foundN, onScreen, ticks: dbgTicks, sel: live.current.selectedId ?? null, trace: live.current.traceId ?? null, crowd, probe, anyLit, anyFound, findCam: { pre: !!preFind, movedAt: Math.round(movedAt), flownAt: Math.round(findFlownAt), seen: seenFindFrame, ff: live.current.frameFound ?? null, room: live.current.sideRoom ?? null }, focus: !!focus, hover: hoverId, sparks: sparkMesh?.count ?? 0, arrivals: arrivals.length, frames: { n: js.length, jsMed: med(js), jsP90: p90(js), glMed: med(gl), glP90: p90(gl) }, W, H, sph: { ...sph }, fit, target: target.toArray(), n: ids.length, box: [x0, y0, x1, y1], floors: live.current.globe.floors.map((f) => [f.y, Math.round(f.r), f.role, f.label]), floorLanePx: +(14 * floorPerPx * focalCss() / Math.max(1, sph.radius)).toFixed(1), ground: live.current.globe.ground };
      };
      // Every point drawn as itself: where, how big, what (screen tests).
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapPts = () => {
        const out: Array<[string, string, number, number, number, number, number, number, number, number, number, number]> = [];
        for (let i = 0; i < ids.length; i++) if (sOn[i]) out.push([(nodeArr[i]?.label ?? "").slice(0, 18), infoArr[i]?.role ?? "?", Math.round(sx[i]), Math.round(sy[i]), Math.round(sr[i] * 2), +(st.get(ids[i])?.fold ?? 0).toFixed(2), sCap[i] < 1e5 ? Math.round(sCap[i] * 20) / 10 : -1, Math.round(sWant[i] * 20) / 10, infoArr[i]?.level ?? -1, +sk[i].toFixed(2), st.get(ids[i])?.icon ?? -1, Math.round(sd[i] ?? 0)]);
        return out;
      };
      // Each name up: [text, x, y, w, h, whose, the other symbols it lies on,
      // its spot, the least gap to another thing's symbol, how many of its
      // own pieces it lies on], measured the way the pass measures.
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapNames = () => [...placed.values()].map((c) => {
        const box = Math.round(TIER[c.tier].text / 0.76), w = c.w ?? 0, x0 = c.x - w / 2, y0 = c.y - box / 2;
        const hit: string[] = [];
        let least = 99, own = 0;
        for (let j = 0; j < ids.length; j++) {
          if (j === c.i || sr[j] <= 0) continue;
          const gap = boxGap(x0, y0, x0 + w, y0 + box, sx[j], sy[j], sNm[j] + sRing[j], solidArr[j] === 1);
          if (c.i >= 0 && parentIdx[j] === c.i) { if (gap < 0) own++; continue; }
          if (gap < least) least = gap;
          if (gap < 0) hit.push((nodeArr[j]?.label ?? "").slice(0, 18));
        }
        return [c.text, Math.round(x0), Math.round(y0), Math.round(w), box, c.i >= 0 ? (nodeArr[c.i]?.label ?? "").slice(0, 18) : "", hit, c.side ?? 0, Math.round(least), own];
      });
      // What folded and why: [name, role, fold, what crowded it out (or
      // "group"), how far apart in screen px, what the two need].
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapRoom = () => {
        const pxPerU = focalCss() / Math.max(1, sph.radius);
        const out: Array<[string, string, number, string, number]> = [];
        for (let i = 0; i < ids.length; i++) {
          if (parentIdx[i] < 0) continue;
          const j = foldBy[i];
          const d = j >= 0 ? Math.hypot(place3[j * 3] - place3[i * 3], place3[j * 3 + 1] - place3[i * 3 + 1], place3[j * 3 + 2] - place3[i * 3 + 2]) * pxPerU : -1;
          out.push([(nodeArr[i]?.label ?? "").slice(0, 18), infoArr[i]?.role ?? "?", foldTo[i], j >= 0 ? (nodeArr[j]?.label ?? "").slice(0, 18) : "group", Math.round(d)]);
        }
        return out;
      };
      // Where a named point is on the page (screen tests point at it).
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapIsland = () => {
        let n = 0, on = 0, stand = 0, dots = 0;
        for (let i = 0; i < ids.length; i++) {
          if (!islandArr[i] || infoArr[i]?.role !== "asset") continue;
          n++;
          if (sOn[i]) { on++; if ((st.get(ids[i])?.fold ?? 0) < 0.5) stand++; else dots++; }
        }
        return { n, on, stand, dots };
      };
      // Debug: any group showing only some of what it holds (should be none).
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapNest = () => {
        const kids = new Map<number, [number, number]>();
        let stand = 0, closed = 0, dots = 0;
        for (let i = 0; i < ids.length; i++) {
          const p = parentIdx[i], s = st.get(ids[i]);
          if (!s) continue;
          const up = (s.fold ?? 0) < 0.5;
          if (up) stand++; else if (shutArr[i]) closed++; else dots++;
          if (p < 0) continue;
          const k = kids.get(p) ?? [0, 0];
          k[0]++; if (up) k[1]++;
          kids.set(p, k);
        }
        const partial: string[] = [];
        for (const [p, [all, up]] of kids) if (up > 0 && up < all && (st.get(ids[p])?.fold ?? 0) < 0.5) partial.push(`${(nodeArr[p]?.label ?? "").slice(0, 24)} ${up}/${all}`);
        const px: Record<string, number> = {};
        for (let i = 0; i < ids.length; i++) if (sOn[i] && sr[i] > 0) { const r = infoArr[i]?.role ?? "?"; px[r] = Math.max(px[r] ?? 0, Math.round(sr[i] * 2)); }
        const floors: Record<string, [number, number]> = {};
        for (let i = 0; i < ids.length; i++) { const f = floorOf[i]; const k = `${infoArr[i]?.role ?? "?"}${infoArr[i]?.level ?? 0}`; if (!(k in floors)) floors[k] = [Math.round(floorRoom[f]), Math.round(floorPx[f])]; }
        return { nest: live.current.nest ?? "expanded", stand, closed, dots, partial: partial.slice(0, 12), nPartial: partial.length, px, floors, r: Math.round(sph.radius), phi: Math.round((sph.phi * 180) / Math.PI) };
      };
      // A floor's tightest pairs, laid out: [a, b, distance, a's group, b's group].
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapTight = (role: string, k = 12) => {
        const list: number[] = [];
        for (let i = 0; i < ids.length; i++) if ((infoArr[i]?.role ?? "") === role) list.push(i);
        const pairs: Array<[string, string, number, string, string]> = [];
        for (const i of list) {
          let best = Infinity, bj = -1;
          for (const j of list) {
            if (j === i || floorOf[j] !== floorOf[i]) continue;
            const d = Math.hypot(place3[j * 3] - place3[i * 3], place3[j * 3 + 1] - place3[i * 3 + 1], place3[j * 3 + 2] - place3[i * 3 + 2]);
            if (d < best) { best = d; bj = j; }
          }
          if (bj >= 0) pairs.push([nodeArr[i]?.label ?? "", nodeArr[bj]?.label ?? "", Math.round(best), nodeArr[parentIdx[i]]?.label ?? "", nodeArr[parentIdx[bj]]?.label ?? ""]);
        }
        pairs.sort((a, b) => a[2] - b[2]);
        const all = pairs.map((p) => p[2]);
        return { n: pairs.length, p5: all[Math.floor(all.length * 0.05)], p50: all[Math.floor(all.length * 0.5)], tight: pairs.slice(0, k) };
      };
      if (dbgOn) (window as unknown as Record<string, unknown>).__siteMapAt = (q: string) => {
        const r = el.getBoundingClientRect();
        for (let i = 0; i < ids.length; i++) if (sr[i] > 0 && (nodeArr[i]?.label ?? "").startsWith(q)) return [Math.round(r.left + sx[i]), Math.round(r.top + sy[i])];
        return null;
      };
      wakeUp(2000);

      cleanup = () => {
        cancelAnimationFrame(raf);
        // The ?mapdebug hooks go with the map, so one that is gone can no
        // longer be reached through them.
        if (dbgOn) for (const k of ["__siteMap", "__siteMapPts", "__siteMapNames", "__siteMapRoom", "__siteMapIsland", "__siteMapNest", "__siteMapTight", "__siteMapAt"]) delete (window as unknown as Record<string, unknown>)[k];
        ro.disconnect(); io.disconnect();
        reducedQ?.removeEventListener?.("change", onReduced);
        el.removeEventListener("pointerdown", onDown);
        window.clearTimeout(hoverClear); window.clearTimeout(edgeRest); window.clearTimeout(listFollow);
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
        el.removeEventListener("pointercancel", onUp);
        el.removeEventListener("pointerleave", onLeave);
        el.removeEventListener("wheel", onWheel);
        el.removeEventListener("dblclick", onDouble);
        el.removeEventListener("contextmenu", onContext);
        window.removeEventListener("keydown", onKey);
        document.removeEventListener("visibilitychange", onVis);
        for (const id of [...labels.keys()]) dropLabel(id);
        nodeMesh?.geometry.dispose(); nodeMesh?.dispose(); nodeMat.dispose();
        linkGeo.dispose(); lnkGeo.dispose(); lnkMat.dispose(); floorGeo.dispose(); deckGeo.dispose(); deckMat.dispose(); shell.geometry.dispose(); shellMat.dispose(); for (const m of orbGroup.children) (m as InstanceType<Three["Mesh"]>).geometry.dispose(); for (const m of orbMats) m.dispose(); atlas.tex.dispose(); terrGeo.dispose(); terrLineGeo.dispose();
        (links.material as InstanceType<Three["LineBasicMaterial"]>).dispose();
        (floorLines.material as InstanceType<Three["LineBasicMaterial"]>).dispose(); (terrLines.material as InstanceType<Three["LineBasicMaterial"]>).dispose();
        ground.geometry.dispose(); groundMat.dispose(); groundTex.dispose(); terrMat.dispose();
        shadowGeo.dispose(); shadowMat.dispose(); shadows.dispose(); dot.dispose();
        ripGeo.dispose(); ripMat.dispose(); ripples.dispose(); ringTex.dispose();
        pulseGeo.dispose(); pulseMat.dispose(); pulse.dispose();
        sparkGeo.dispose(); sparkMat.dispose(); sparkMesh.dispose(); gridGeo.dispose();
        ribGeo.dispose(); ribMat.dispose();
        // Hand the GL context back now. dispose alone leaves that to the
        // browser, and going between Home and the Full map many times piled
        // contexts up until the oldest was dropped.
        renderer.forceContextLoss();
        renderer.dispose();
        if (el.parentNode === mount) mount.removeChild(el);
      };
    })();
    return () => { disposed = true; cleanup?.(); };
  }, []);

  const badges = props.badges;
  // A bubble's group, so a tap on the bubble opens it.
  const nodeOf = React.useMemo(() => new Map((props.globe?.nodes ?? []).map((n) => [n.id, n])), [props.globe]);
  return (
    <div ref={mountRef} className="absolute inset-0 overflow-hidden"
      style={{ background: light ? "transparent" : "radial-gradient(120% 90% at 50% 35%, #16204a 0%, #0d1330 45%, #05070f 100%)" }}>
      {failed && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <p className="text-body max-w-xs text-[var(--color-text-muted)]">{failed}</p>
        </div>
      )}
      {/* Find's matches off the view: which way, how many; a tap frames them.
          Each starts hidden, so it is out of the tab order and unseen by a
          screen reader until the frame loop shows it (it puts both back). */}
      {props.found && props.found.size > 0 && ([0, 1, 2, 3] as const).map((side) => (
        <button key={side} type="button" ref={(el) => { edgeEls.current[side] = el; }} onClick={() => frameFoundRef.current()}
          tabIndex={-1} aria-hidden aria-label={`More matches ${EDGE_WAY[side]}: frame every match`}
          className="absolute left-0 top-0 z-[15] inline-flex items-center gap-1 h-8 pointer-coarse:h-11 pl-2 pr-2.5 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-caption font-semibold text-[var(--color-text)] shadow-[var(--shadow-xs)] opacity-0 pointer-events-none transition-opacity duration-150 motion-reduce:transition-none hover:bg-[var(--color-surface-2)]"
          style={{ willChange: "transform" }}>
          {React.createElement([ArrowLeft, ArrowRight, ArrowUp, ArrowDown][side], { "aria-hidden": true, className: "w-3.5 h-3.5 text-[var(--color-text-muted)]" })}
          <span data-n className="tabular-nums" />
        </button>
      ))}
      {/* Counts on what holds lit things: the app's own badge. Each is a
          button: a tap opens that group's card, which lists each one it
          counts and what it is ("it just tells me there's gaps, I can't
          click and find out"). Only a bubble on screen takes a tap. */}
      {/* A pointer shortcut: the keyboard and a screen reader get the same
          list under the map (the Light up chips), so these stay out of the
          tab order and out of the reading order. */}
      <div aria-hidden className="absolute inset-0 pointer-events-none overflow-hidden">
        {badges && [...badges.entries()].sort((a, b) => badgeRank(a[1]) - badgeRank(b[1])).slice(0, BADGE_DRAWN).map(([id, b]) => {
          const node = nodeOf.get(id);
          return (
            <button key={id} type="button" tabIndex={-1} ref={(el) => { if (el) badgeEls.current.set(id, el); else badgeEls.current.delete(id); }}
              onClick={() => { if (node) (props.onBadge ?? props.onSelect)(node); }}
              aria-label={`${badgeWords(b.n, b.sev)}${node ? `: ${node.label.replace(/ · \d+ docs?$/, "")}` : ""}. Show the list`}
              title={`${badgeWords(b.n, b.sev)}. Show the list`}
              className={`ui-badge whitespace-nowrap absolute left-0 top-0 opacity-0 pointer-events-none cursor-pointer transition-[opacity,filter] duration-150 motion-reduce:transition-none ring-[1.5px] ring-[var(--color-surface)] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus,currentColor)] after:absolute after:-inset-x-1 after:-inset-y-1 pointer-coarse:after:-inset-y-3 ${b.sev === "late" ? "" : b.sev === "turn" || b.sev === "gap" ? "is-warn" : "is-info"}`}
              style={{ willChange: "transform", animation: "none" /* no pop: it would fly in from the map's corner */ }}>
              {badgeText(b.n, b.sev)}
            </button>
          );
        })}
      </div>
      {hover && !linkCard && (
        <div className={`absolute z-20 pointer-events-none max-w-[280px] rounded-lg border px-2.5 py-1.5 text-body shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))] animate-[float-in_.14s_var(--ease-out-quick)_backwards] motion-reduce:animate-none ${light
          ? "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)]"
          : "border-[var(--color-ink-line)] bg-[var(--color-ink)] text-[var(--color-ink-text)]"}`}
          style={cardSpot(hover, mountRef.current)}>
          {hover.kind && (
            <div className={`text-caption font-medium uppercase tracking-wide flex items-center gap-1.5 ${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-ink-muted)]"}`}>
              {hover.role && <KindMark role={hover.role} icon={hover.icon} size={14} />}{hover.kind}
            </div>
          )}
          <div className={`font-medium break-words ${light ? "text-[var(--color-text)]" : "text-[var(--color-ink-fg)]"}`}>{hover.title}</div>
          {hover.lines.map((l, i) => <div key={i} className={`${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-ink-muted)]"} leading-snug`}>{l}</div>)}
          {hover.hint && <div className={`mt-0.5 ${light ? "text-[var(--color-text-faint)]" : "text-[var(--color-ink-muted)]"}`}>{hover.hint}</div>}
        </div>
      )}
      {linkCard && (
        <div className={`absolute z-20 w-72 max-w-[calc(100%-16px)] rounded-lg border p-2.5 text-body shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))] ${light ? "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]" : "border-[var(--color-ink-line)] bg-[var(--color-ink)] text-[var(--color-ink-text)]"}`}
          style={{ left: Math.max(8, Math.min(linkCard.x + 10, (mountRef.current?.clientWidth ?? 9999) - 300)), top: Math.max(8, Math.min(linkCard.y + 10, (mountRef.current?.clientHeight ?? 9999) - 150)) }}>
          <div className="flex items-start justify-between gap-2">
            <div className={`font-medium ${light ? "text-[var(--color-text)]" : "text-[var(--color-ink-fg)]"}`}>Why these are linked</div>
            <button type="button" onClick={() => setLinkCard(null)} aria-label="Close" className={`ui-hit ${light ? "text-[var(--color-text-muted)] hover:text-[var(--color-text)]" : "text-[var(--color-ink-muted)] hover:text-[var(--color-ink-fg)]"}`}>✕</button>
          </div>
          <div className={`mt-1 leading-snug ${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-ink-text)]"}`}>{linkCard.why}</div>
          <div className="mt-2 flex flex-wrap gap-1">
            {[linkCard.a, linkCard.b].map((n) => (
              <button key={n.id} type="button" onClick={() => { setLinkCard(null); props.onSelect(n); }}
                className={`rounded-full px-2.5 min-h-8 pointer-coarse:min-h-11 font-medium truncate max-w-full ${light ? "bg-[var(--color-surface-2)] hover:bg-[var(--color-border)]" : "bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)]"}`}>
                {n.label.replace(/ · \d+ docs?$/, "")}
              </button>
            ))}
          </div>
        </div>
      )}
      {!ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="text-body font-medium text-[var(--color-text-faint)]">Drawing your site</p>
        </div>
      )}
    </div>
  );
}

/** A badge's count in words, for the hover card. (What a bubble says, which
 *  wins a crowded spot and where each goes: lib/mapBadges.) */
function badgeWords(n: number, sev: LitSev): string {
  if (sev === "late" || sev === "turn") return `${n} need${n === 1 ? "s" : ""} you here`;
  if (sev === "gap") return `${n} gap${n === 1 ? "" : "s"} here`;
  if (sev === "changed") return `${n} changed this week`;
  return `${n} in work`;
}

/** Which way each edge marker points, in words (its name for a screen
 *  reader: "3 more to the left"). */
const EDGE_WAY = ["to the left", "to the right", "above", "below"] as const;

/** Where the hover card goes: beside the point itself (it holds still
 *  while the pointer moves on it), on the side away from what the thing
 *  hangs on, never off the edge. */
function cardSpot(h: { x: number; y: number; r?: number; flipX?: boolean; flipY?: boolean }, el: HTMLElement | null): React.CSSProperties {
  const W = el?.clientWidth ?? 9999, H = el?.clientHeight ?? 9999;
  const gap = Math.round((h.r ?? 0) * 0.75) + 12;
  const CW = 290, CH = 150;
  const out: React.CSSProperties = {};
  // Its own side, unless there's no room there: then the other side, so it
  // never gets pushed over the point it's about.
  const canLeft = h.x - gap >= CW, canRight = h.x + gap + CW <= W;
  if ((h.flipX && canLeft) || (!canRight && canLeft)) out.right = Math.max(4, W - h.x + gap);
  else out.left = Math.max(4, Math.min(h.x + gap, W - CW));
  const canUp = h.y - gap >= CH, canDown = h.y + gap + CH <= H;
  if ((h.flipY && canUp) || (!canDown && canUp)) out.bottom = Math.max(4, H - h.y + gap);
  else out.top = Math.max(4, Math.min(h.y + gap, H - CH));
  return out;
}
