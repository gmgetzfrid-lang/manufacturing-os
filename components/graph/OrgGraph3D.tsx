"use client";

// OrgGraph3D — the org's relationship web as a volume you fly through.
//
// three.js, loaded only when 3D is switched on so the 2D graph stays light.
// Nodes are instanced billboards (one draw call for thousands) with a second
// dimmer halo pass for bloom; links are additive line buffers; labels are
// canvas sprites built lazily for what earns one.
//
// Feature parity with the 2D map is deliberate — anything you can do there
// you can do here: click and drag nodes, fly to a node, region names, live
// display settings, proposal ghosts. A mode switch should change the view,
// not the vocabulary.

import React from "react";
import type { GraphNode, GraphEdge, GraphNodeType, GraphEdgeType } from "@/lib/orgGraph";
import { GraphSim } from "@/lib/graphSim";
import { groupColorFor, type GraphSettings } from "@/lib/graphSettings";
import { EDGE_RGB, ACCENT, rgbOf, themeColor } from "@/components/graph/graphTheme";
import { graphNodeColor } from "@/components/graph/equipColor";
import { HUB, type GlobeInfo, type GlobeKind } from "@/lib/estate3d";

// three is heavy; keep it out of every other route's bundle.
type Three = typeof import("three");

const BASE_R: Record<GraphNodeType, number> = {
  document: 3.2, asset: 3.8, unit: 7, library: 6, project: 6, plant: 8, plot: 6, finding: 4.5,
};

/** The globe's own vocabulary: one colour and one size per KIND of thing,
 *  so a glance says what it is. Shown in the legend. */
export const GLOBE_STYLE: Record<GlobeKind, { color: string; r: number; label: string }> = {
  // Structure in shades of grey on the night sky, lightest for the
  // biggest things; size tells the kinds apart. The signal color is kept
  // for the thing you are on.
  site: { color: "#f1f4f8", r: 15, label: "Site" },
  area: { color: "#dde2ea", r: 13, label: "Operating area" },
  category: { color: "#a9b2be", r: 8, label: "Equipment type" },
  asset: { color: "#c3cad4", r: 7.5, label: "Equipment" },
  project: { color: "#b7bfca", r: 10, label: "Project" },
  group: { color: "#9aa3af", r: 10, label: "Group" },
  library: { color: "#9aa3af", r: 8, label: "Library" },
  docgroup: { color: "#8d97a4", r: 7, label: "Group of documents" },
  document: { color: "#7f8996", r: 4.5, label: "Document" },
};

/** The same kinds on a light page: graphite, darkest for the biggest
 *  things, so the light scene reads like the 2D map and the rest of the
 *  app (no dark slab on a white page, owner Dec 4). */
export const GLOBE_LIGHT: Record<GlobeKind, string> = {
  site: "#1f2733", area: "#2b3644", category: "#5b6675", asset: "#3e4a5a", project: "#4a5565",
  group: "#66717f", library: "#66717f", docgroup: "#76818f", document: "#8a94a3",
};

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  settings: GraphSettings;
  sim: GraphSim;
  query: string;
  selectedId: string | null;
  highlightIds: Set<string>;
  pathIds: Set<string>;
  regions: Array<{ label: string; ids: string[] }>;
  /** Frame these nodes; bump `nonce` to re-fly to the same set. */
  flyTo: { ids: string[]; nonce: number } | null;
  /** A new array here frames every node from above (the 3D estate on open). */
  frameAll?: GraphNode[] | null;
  /** Positions are a fixed layout (the estate globe): pressing anywhere
   *  turns the view, a tap selects, nothing is dragged out of place, and the
   *  view holds still when left alone. */
  pinned?: boolean;
  /** The globe's own facts per node: what it is, what it holds. */
  info?: Map<string, GlobeInfo>;
  onSelect: (n: GraphNode | null) => void;
  onOpen: (n: GraphNode) => void;
  onSettled?: () => void;
  /** "light" on a light page: graphite nodes on the panel's own soft
   *  background, no night sky. "dark" (default): the night scene. */
  tone?: "dark" | "light";
  /** Home's showcase: its own legend and hints, so the built-in ones step
   *  aside. */
  showcase?: boolean;
  /** Things to light, by node id, in a color: each pulses with a soft ring
   *  and the rest steps back. */
  lights?: Map<string, string>;
  /** Turn slowly while nobody is touching it (never with reduced motion). */
  spin?: boolean;
  /** Build in on first show: every point flies from a loose cloud to its
   *  place, the middle first (never with reduced motion). */
  assemble?: boolean;
  /** Extra lines for a node's hover card (status, revision, last change),
   *  by record id. */
  meta?: Map<string, string[]>;
  /** The kind of thing the view is about: drawn a little larger, in
   *  darker ink, and named first. Size and weight, never a new color. */
  subject?: GlobeKind;
  /** Names on the map. Off, only what you pick or point at is named. */
  labels?: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

/** A soft radial dot, drawn once and reused by every node — this is what
 *  gives the scene its glow without a post-processing pass. Generated at the
 *  device's pixel density so it never looks like a low-res smear. */
function makeDotTexture(THREE: Three, maxAniso: number) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.30, "rgba(255,255,255,0.9)");
  g.addColorStop(0.62, "rgba(255,255,255,0.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** A crisp disc with a dark rim: a thing you can point at, not a glow. */
function makeDiscTexture(THREE: Three, maxAniso: number) {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff"; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = "rgba(10,14,30,0.55)"; ctx.stroke();
  const g = ctx.createRadialGradient(size * 0.38, size * 0.36, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.0)"); g.addColorStop(1, "rgba(0,0,0,0.22)");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2); ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** A thin ring: the pulse around something lit. */
function makeRingTexture(THREE: Three, maxAniso: number) {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
  ctx.lineWidth = 7; ctx.strokeStyle = "#ffffff"; ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/** A stable spot in a loose cloud for each id (the build-in's start). */
function cloudSpot(id: string, r: number): [number, number, number] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const u = ((h >>> 0) % 10007) / 10007, v = ((Math.imul(h, 48271) >>> 0) % 10009) / 10009;
  const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
  const k = r * (0.8 + 0.4 * (((h >>> 8) & 255) / 255));
  return [k * Math.sin(ph) * Math.cos(th), k * Math.sin(ph) * Math.sin(th), k * Math.cos(ph)];
}

const hexRgb01 = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
};

/** Label sprites are rendered at device density and sized in world units
 *  from their true pixel dimensions, so text stays crisp instead of being
 *  stretched off a too-small canvas. */
function makeLabelSprite(
  THREE: Three, text: string, color: string, maxAniso: number,
  opts?: { worldHeight?: number; weight?: number; halo?: boolean; haloColor?: string },
) {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const fontPx = 64;
  const pad = 10;
  const weight = opts?.weight ?? 700;
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `${weight} ${fontPx}px ${family}`;
  const textW = Math.ceil(measure.measureText(text).width);

  const w = textW + pad * 2, h = fontPx + pad * 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * dpr);
  canvas.height = Math.ceil(h * dpr);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  ctx.font = `${weight} ${fontPx}px ${family}`;
  ctx.textBaseline = "middle";
  if (opts?.halo !== false) {
    ctx.lineWidth = 7;
    ctx.lineJoin = "round";
    ctx.strokeStyle = opts?.haloColor ?? "rgba(2,6,20,0.75)";
    ctx.strokeText(text, pad, h / 2);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, pad, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = maxAniso;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  const worldH = opts?.worldHeight ?? 16;
  sprite.scale.set((w / h) * worldH, worldH, 1);
  return sprite;
}

/** Width in px of a label at the sprite's 64px font, before padding.
 *  Cached: the map asks every frame. */
const labelWidths = new Map<string, number>();
let labelMeasure: CanvasRenderingContext2D | null = null;
function labelTextWidth(text: string, weight: number): number {
  const key = `${weight}|${text}`;
  const hit = labelWidths.get(key);
  if (hit !== undefined) return hit;
  if (!labelMeasure) labelMeasure = document.createElement("canvas").getContext("2d");
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
  let w = text.length * 38.4;
  if (labelMeasure) { labelMeasure.font = `${weight} 64px ${family}`; w = Math.ceil(labelMeasure.measureText(text).width); }
  if (labelWidths.size > 4000) labelWidths.clear();
  labelWidths.set(key, w);
  return w;
}

/** 0: always named (areas, groups, projects, folded hubs); 1: named from
 *  mid range (equipment, equipment types); 2: up close (documents). */
function labelTier(n: GraphNode): 0 | 1 | 2 {
  if (n.type === "unit" || n.type === "project" || n.type === "library" || / \(\+\d+\)$/.test(n.label) && n.type !== "plant") return 0;
  if (n.type === "asset" || n.type === "plant" || n.type === "plot") return 1;
  return 2;
}

export default function OrgGraph3D({
  nodes, edges, settings, sim, query, selectedId, highlightIds, pathIds,
  regions, flyTo, onSelect, onOpen, onSettled, frameAll, pinned = false, info,
  tone = "dark", showcase = false, lights, spin = false, assemble = false, meta,
  subject, labels = true,
}: Props) {
  // What the pointer is over, and a link someone clicked: plain HTML over
  // the canvas, so it reads like the rest of the app.
  const [hover, setHover] = React.useState<{ x: number; y: number; title: string; lines: string[]; hint?: string; color?: string; kind?: string; flipX?: boolean; flipY?: boolean } | null>(null);
  const [linkCard, setLinkCard] = React.useState<{ x: number; y: number; a: GraphNode; b: GraphNode; why: string } | null>(null);
  const [gapIds, setGapIds] = React.useState<Set<string>>(new Set());
  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  // Live props for the animation loop, which must not re-subscribe per frame.
  const live = React.useRef({
    nodes, edges, settings, sim, query, selectedId, highlightIds, pathIds,
    regions, onSelect, onOpen, onSettled, pinned, info, setHover, setLinkCard, gapIds,
    tone, lights, spin, assemble, meta, showcase, subject, labels,
  });
  live.current = {
    nodes, edges, settings, sim, query, selectedId, highlightIds, pathIds,
    regions, onSelect, onOpen, onSettled, pinned, info, setHover, setLinkCard, gapIds,
    tone, lights, spin, assemble, meta, showcase, subject, labels,
  };
  const light = tone === "light";

  // Camera commands from React, consumed by the loop.
  const flyRef = React.useRef<{ ids: string[]; nonce: number } | null>(null);
  React.useEffect(() => { flyRef.current = flyTo; }, [flyTo]);
  const frameRef = React.useRef<GraphNode[] | null | undefined>(frameAll);
  /** Bumped by "Whole site": frame everything again. */
  const refitRef = React.useRef(0);
  React.useEffect(() => { frameRef.current = frameAll; }, [frameAll]);

  React.useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      let THREE: Three;
      try {
        THREE = await import("three");
      } catch {
        if (!disposed) setFailed("3D view couldn't load. The 2D map has everything except depth.");
        return;
      }
      if (disposed) return;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(55, 1, 1, 24000);

      let renderer: InstanceType<Three["WebGLRenderer"]>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
      } catch {
        if (!disposed) setFailed("This device doesn't support WebGL. The 2D map works everywhere.");
        return;
      }
      const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 1;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      mount.appendChild(renderer.domElement);
      renderer.domElement.style.touchAction = "none";
      renderer.domElement.style.display = "block";

      const dot = makeDotTexture(THREE, maxAniso);
      const disc = makeDiscTexture(THREE, maxAniso);
      const ringTex = makeRingTexture(THREE, maxAniso);
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      // Off screen or in a background tab, nothing is drawn.
      let onScreen = true;
      const io = new IntersectionObserver((es) => { onScreen = es.some((x) => x.isIntersecting); }, { threshold: 0 });
      io.observe(mount);

      // ── Nodes: instanced billboards, colour per instance ───────────────
      const nodeGeo = new THREE.PlaneGeometry(1, 1);
      // No vertexColors: per-instance colour comes from InstancedMesh's own
      // instanceColor attribute (three injects USE_INSTANCING_COLOR), and
      // asking for both makes the shader ignore one of them.
      const nodeMat = new THREE.MeshBasicMaterial({
        map: dot, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      // A larger, dimmer pass behind the nodes: additive overlap is what
      // produces real bloom in dense regions, with no post-processing chain.
      const haloMat = new THREE.MeshBasicMaterial({
        map: dot, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.55,
      });
      let mesh: InstanceType<Three["InstancedMesh"]> | null = null;
      let halo: InstanceType<Three["InstancedMesh"]> | null = null;
      // The pulse around lit things: one ring per lit node.
      const ringMat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false });
      let rings: InstanceType<Three["InstancedMesh"]> | null = null;
      // The dot that runs down a traced branch, from the site to what you
      // point at: one soft point per link it is on, in the main color.
      const PULSE_MAX = 48;
      const pulseMat = new THREE.MeshBasicMaterial({ map: dot, transparent: true, depthWrite: false, depthTest: false });
      const pulses = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), pulseMat, PULSE_MAX);
      pulses.frustumCulled = false;
      pulses.renderOrder = 6;
      for (let i = 0; i < PULSE_MAX; i++) pulses.setColorAt(i, new THREE.Color(1, 1, 1));
      pulses.count = 0;
      scene.add(pulses);

      // ── Links: solid buffer + a dashed buffer for proposals ────────────
      const linkGeo = new THREE.BufferGeometry();
      const linkMat = new THREE.LineBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false,
      });
      const linkLines = new THREE.LineSegments(linkGeo, linkMat);
      scene.add(linkLines);
      /** The edge each drawn segment is, for pointing at a line. */
      let drawnEdges: GraphEdge[] = [];

      const ghostGeo = new THREE.BufferGeometry();
      const ghostMat = new THREE.LineDashedMaterial({
        color: 0xeab308, transparent: true, opacity: 0.85,
        dashSize: 14, gapSize: 10, depthWrite: false,
      });
      const ghostLines = new THREE.LineSegments(ghostGeo, ghostMat);
      scene.add(ghostLines);

      const labelLayer = new THREE.Group();
      scene.add(labelLayer);
      const labelCache = new Map<string, InstanceType<Three["Sprite"]>>();
      const regionCache = new Map<string, InstanceType<Three["Sprite"]>>();

      const dummy = new THREE.Object3D();
      const scratchColor = new THREE.Color();
      const raycaster = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const dragPlane = new THREE.Plane();
      const dragHit = new THREE.Vector3();
      const camDir = new THREE.Vector3();
      const scratchV = new THREE.Vector3();
      const upVec = new THREE.Vector3();
      const rightVec = new THREE.Vector3();
      let hoverId: string | null = null;
      let hoverEdge: GraphEdge | null = null;

      // ── Camera rig ─────────────────────────────────────────────────────
      // Starts ANGLED: looking straight down the depth axis renders any
      // volume as a disc. Damped, so orbiting carries momentum.
      const target = new THREE.Vector3(0, 0, 0);
      const desiredTarget = new THREE.Vector3(0, 0, 0);
      const spherical = { radius: 1500, theta: 0.7, phi: 1.12 };
      const desired = { ...spherical };
      let lastInteraction = performance.now();
      const touched = () => { lastInteraction = performance.now(); };
      // How far out the camera may go: enough to see the whole layout.
      let maxRadius = 9000;

      const applyCamera = () => {
        const { radius, theta, phi } = spherical;
        const sp = Math.sin(phi), cp = Math.cos(phi), st = Math.sin(theta), ct = Math.cos(theta);
        camera.position.set(target.x + radius * sp * st, target.y + radius * cp, target.z + radius * sp * ct);
        // Up follows the tilt, so a drag can go over the top and under and
        // keep going, with no snap and no roll (the same as the site map).
        camera.up.set(-cp * st, sp, -cp * ct);
        camera.lookAt(target);
        camera.updateMatrixWorld();
      };
      applyCamera();

      // ── Starfield: static, far, and the reason depth READS as depth.
      // Without parallax against something fixed, orbiting a point cloud is
      // ambiguous — the eye can't separate rotation from rearrangement.
      const starCount = 1400;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const u = Math.random(), v = Math.random();
        const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
        const r = 7000 + Math.random() * 5000;
        starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
        starPos[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
        starPos[i * 3 + 2] = r * Math.cos(ph);
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
      const starMat = new THREE.PointsMaterial({
        map: dot, color: 0x9fb0d6, size: 26, sizeAttenuation: true,
        transparent: true, opacity: 0.55, depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const stars = new THREE.Points(starGeo, starMat);
      scene.add(stars);

      // ── Sizing. updateStyle MUST stay on: with it off, three sets the
      // backing buffer to width×DPR but never the CSS size, so on any
      // high-DPI screen the canvas lays out at DPR times its intended size —
      // cropped, and effectively rendered at 1×. That is what "grainy" is.
      const resize = () => {
        const { width, height } = mount.getBoundingClientRect();
        if (width < 2 || height < 2) return;
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(mount);

      // ── Picking ────────────────────────────────────────────────────────
      // Always derived from the event that asked, never from a remembered
      // pointer: a tap fires no pointermove, so a stale position means taps
      // and clicks silently resolve nothing.
      const setNdc = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      };
      const pickAt = (clientX: number, clientY: number): string | null => {
        if (!mesh) return null;
        setNdc(clientX, clientY);
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObject(mesh, false);
        for (const h of hits) {
          if (h.instanceId === undefined) continue;
          const id = live.current.nodes[h.instanceId]?.id;
          if (id) return id;
        }
        return null;
      };

      /** The link under the pointer (fixed layouts only: lines you can ask). */
      const pickEdgeAt = (clientX: number, clientY: number): GraphEdge | null => {
        if (!live.current.pinned || !drawnEdges.length) return null;
        setNdc(clientX, clientY);
        raycaster.setFromCamera(ndc, camera);
        raycaster.params.Line = { threshold: Math.max(2, spherical.radius * 0.005) };
        linkGeo.computeBoundingSphere();
        const hits = raycaster.intersectObject(linkLines, false);
        const h = hits[0];
        if (!h || h.index === undefined) return null;
        return drawnEdges[Math.floor(h.index / 2)] ?? null;
      };
      /** What the hover card says about a node. */
      const describe = (n: GraphNode) => {
        const inf = live.current.info?.get(n.id);
        const title = n.label.replace(/ · \d+ docs?$/, "");
        // Record facts follow the record: a copy (equipment drawn on a
        // second project) says what the equipment itself says.
        const extra = live.current.meta?.get(n.ref ?? n.id) ?? [];
        const lightNow = live.current.tone === "light";
        if (!inf) return { title, lines: [n.sub ?? n.type, `${n.degree} connection${n.degree === 1 ? "" : "s"}`, ...extra], hint: "Click for details · double-click to open", color: graphNodeColor(n, !lightNow) };
        const lines: string[] = [];
        const sub = n.type === "project" && n.sub ? n.sub.charAt(0).toUpperCase() + n.sub.slice(1) : n.sub;
        if (sub && sub !== inf.kindLabel && sub !== title) lines.push(sub);
        const counts = [inf.equipment && inf.kind !== "asset" ? `${inf.equipment} equipment` : "", inf.docs ? `${inf.docs} document${inf.docs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
        if (counts) lines.push(counts);
        if (inf.kind === "asset" && !inf.docs && !n.ref) lines.push("No documents tied to it yet");
        for (const l of extra) if (!lines.includes(l)) lines.push(l);
        const hint = inf.openable ? (inf.open ? (inf.role === "folder" ? "Click again to close this folder" : "Click again to fold its documents") : inf.role === "folder" ? "Click to open this folder" : `Click to show ${inf.kind === "docgroup" ? "these" : "its"} documents`)
          : inf.kind === "document" ? "Double-click to open the document" : "Click to fly to it";
        // "Vessels (14)" says its count on the next line: the title is the name.
        return { title: counts ? title.replace(/ \(\d[\d,]*\)$/, "") : title, lines: lines.slice(0, 6), hint, kind: inf.kindLabel, color: lightNow ? GLOBE_LIGHT[inf.kind] : GLOBE_STYLE[inf.kind].color };
      };

      // ── Input ──────────────────────────────────────────────────────────
      const pointers = new Map<number, { x: number; y: number }>();
      let drag: {
        mode: "orbit" | "pan" | "node";
        nodeId?: string;
        x: number; y: number; moved: number;
      } | null = null;
      let pinchDist = 0;
      let pinchMid: { x: number; y: number } | null = null;

      const el = renderer.domElement;

      const onDown = (e: PointerEvent) => {
        touched();
        el.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
          const [p1, p2] = [...pointers.values()];
          pinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          pinchMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
          drag = null;
          return;
        }
        const hitId = live.current.pinned ? null : pickAt(e.clientX, e.clientY);
        if (hitId && e.button !== 2 && !e.shiftKey) {
          // Grab the node: drag it on the plane facing the camera.
          const n = live.current.sim.get(hitId);
          if (n) {
            n.fixed = true;
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(camDir, new THREE.Vector3(n.x, n.y, n.z));
          }
          drag = { mode: "node", nodeId: hitId, x: e.clientX, y: e.clientY, moved: 0 };
          return;
        }
        drag = {
          mode: e.button === 2 || e.shiftKey ? "pan" : "orbit",
          x: e.clientX, y: e.clientY, moved: 0,
        };
      };

      const onMove = (e: PointerEvent) => {
        if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointers.size === 2) {
          const [p1, p2] = [...pointers.values()];
          const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          if (pinchDist > 0) {
            desired.radius = Math.min(maxRadius, Math.max(80, desired.radius * (pinchDist / Math.max(1, d))));
          }
          // Two fingers moving together slide the view, as a right-drag does.
          const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
          if (pinchMid) {
            const scale = spherical.radius * 0.0016;
            const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
            const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
            desiredTarget.addScaledVector(right, -(mid.x - pinchMid.x) * scale);
            desiredTarget.addScaledVector(up, (mid.y - pinchMid.y) * scale);
          }
          pinchDist = d; pinchMid = mid;
          touched();
          return;
        }

        if (!drag) {
          // Hover is computed here, not per frame: an O(nodes) raycast every
          // frame is wasted work when the pointer hasn't moved.
          const id = pickAt(e.clientX, e.clientY);
          if (id !== hoverId) {
            hoverId = id;
            el.style.cursor = id ? "pointer" : "grab";
          }
          const rect = el.getBoundingClientRect();
          const x = e.clientX - rect.left, y = e.clientY - rect.top;
          const n = id ? live.current.nodes.find((v) => v.id === id) : null;
          if (n) {
            // The card sits on the side away from what it hangs on, so the
            // branch it traces stays in view.
            let flipX = false, flipY = false;
            const par = live.current.info?.get(n.id)?.parentId;
            const pp = par ? live.current.sim.get(par) : undefined;
            if (pp) {
              scratchV.set(pp.x, pp.y, pp.z).project(camera);
              const sx = ((scratchV.x + 1) / 2) * rect.width, sy = ((1 - scratchV.y) / 2) * rect.height;
              flipX = sx > x + 8; flipY = sy > y + 8;
            }
            live.current.setHover({ x, y, flipX, flipY, ...describe(n) }); hoverEdge = null; return;
          }
          const edge = pickEdgeAt(e.clientX, e.clientY);
          hoverEdge = edge;
          if (edge?.why) {
            const la = live.current.nodes.find((v) => v.id === edge.a)?.label ?? "", lb = live.current.nodes.find((v) => v.id === edge.b)?.label ?? "";
            el.style.cursor = "help";
            live.current.setHover({ x, y, title: `${la.replace(/ · \d+ docs?$/, "")} - ${lb.replace(/ · \d+ docs?$/, "")}`, lines: [edge.why], hint: "Click the line to keep this" });
          } else live.current.setHover(null);
          return;
        }

        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.x = e.clientX; drag.y = e.clientY;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        touched();

        if (drag.mode === "node" && drag.nodeId) {
          const n = live.current.sim.get(drag.nodeId);
          if (n) {
            setNdc(e.clientX, e.clientY);
            raycaster.setFromCamera(ndc, camera);
            if (raycaster.ray.intersectPlane(dragPlane, dragHit)) {
              n.x = dragHit.x; n.y = dragHit.y; n.z = dragHit.z;
              n.vx = 0; n.vy = 0; n.vz = 0;
              live.current.sim.reheat(0.2);
            }
          }
          return;
        }
        if (drag.mode === "orbit") {
          // No stop on any axis: round and round, over the top and under.
          // Upside down, a drag to the right still moves the view right.
          desired.theta -= dx * 0.005 * (Math.sin(spherical.phi) < 0 ? -1 : 1);
          desired.phi -= dy * 0.005;
        } else {
          const scale = spherical.radius * 0.0016;
          const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
          const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
          desiredTarget.addScaledVector(right, -dx * scale);
          desiredTarget.addScaledVector(up, dy * scale);
        }
      };

      const onUp = (e: PointerEvent) => {
        touched();
        pointers.delete(e.pointerId);
        if (pointers.size < 2) { pinchDist = 0; pinchMid = null; }
        const d = drag;
        drag = null;
        if (!d) return;
        if (d.nodeId) {
          // A drag positions a node; it doesn't pin it forever.
          const n = live.current.sim.get(d.nodeId);
          if (n) n.fixed = false;
        }
        if (d.moved < 6) {
          const id = d.nodeId ?? pickAt(e.clientX, e.clientY);
          const node = id ? live.current.nodes.find((n) => n.id === id) ?? null : null;
          // A tap on a line (not a node) keeps its reason on screen, with
          // both ends one click away.
          const edge = !node ? pickEdgeAt(e.clientX, e.clientY) : null;
          if (edge?.why) {
            const a = live.current.nodes.find((v) => v.id === edge.a), b = live.current.nodes.find((v) => v.id === edge.b);
            const rect = el.getBoundingClientRect();
            if (a && b) { live.current.setLinkCard({ x: e.clientX - rect.left, y: e.clientY - rect.top, a, b, why: edge.why }); return; }
          }
          live.current.setLinkCard(null);
          live.current.setHover(null);
          live.current.onSelect(node);
        }
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        touched();
        const before = desired.radius;
        desired.radius = Math.min(maxRadius, Math.max(80, desired.radius * Math.exp(e.deltaY * 0.0012)));
        // Zoom toward what is under the pointer, not the middle of the
        // scene: scroll over an area and you arrive at that area.
        const k = 1 - desired.radius / before;
        if (k > 0) {
          setNdc(e.clientX, e.clientY);
          raycaster.setFromCamera(ndc, camera);
          camera.getWorldDirection(camDir);
          dragPlane.setFromNormalAndCoplanarPoint(camDir, desiredTarget);
          if (raycaster.ray.intersectPlane(dragPlane, dragHit)) desiredTarget.lerp(dragHit, k);
        }
      };

      const onDouble = (e: MouseEvent) => {
        const id = pickAt(e.clientX, e.clientY);
        if (!id) return;
        const n = live.current.nodes.find((x) => x.id === id);
        if (n) live.current.onOpen(n);
      };
      const onContext = (ev: Event) => ev.preventDefault();
      const onLeave = () => { hoverId = null; hoverEdge = null; live.current.setHover(null); };

      el.addEventListener("pointerdown", onDown);
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
      el.addEventListener("pointercancel", onUp);
      el.addEventListener("pointerleave", onLeave);
      el.addEventListener("wheel", onWheel, { passive: false });
      el.addEventListener("dblclick", onDouble);
      el.addEventListener("contextmenu", onContext);

      // ── Rebuild GPU buffers when the node/edge set changes ─────────────
      let builtFor = "";
      let ghostCount = 0;
      const rebuild = () => {
        const ns = live.current.nodes, es = live.current.edges;
        const signature = `${ns.length}:${es.length}:${ns[0]?.id ?? ""}:${ns[ns.length - 1]?.id ?? ""}`;
        if (signature === builtFor) return;
        builtFor = signature;
        // What the pointer was over may not be there any more.
        hoverId = null; hoverEdge = null; live.current.setHover(null);

        if (mesh) { scene.remove(mesh); mesh.dispose(); }
        if (halo) { scene.remove(halo); halo.dispose(); }
        if (rings) { scene.remove(rings); rings.dispose(); }
        const count = Math.max(1, ns.length);
        rings = new THREE.InstancedMesh(nodeGeo, ringMat, count);
        rings.frustumCulled = false;
        rings.renderOrder = -2;
        for (let i = 0; i < count; i++) rings.setColorAt(i, scratchColor.setRGB(1, 1, 1));
        rings.count = 0;
        scene.add(rings);
        mesh = new THREE.InstancedMesh(nodeGeo, nodeMat, count);
        halo = new THREE.InstancedMesh(nodeGeo, haloMat, count);
        mesh.frustumCulled = false;
        halo.frustumCulled = false;
        halo.renderOrder = -1;
        // setColorAt allocates instanceColor on first use — seed every slot
        // so the attribute exists before the first frame writes to it.
        for (let i = 0; i < count; i++) {
          mesh.setColorAt(i, scratchColor.setRGB(1, 1, 1));
          halo.setColorAt(i, scratchColor.setRGB(1, 1, 1));
        }
        scene.add(halo);
        scene.add(mesh);

        const solid = es.filter((e) => e.type !== "proposed");
        const ghosts = es.filter((e) => e.type === "proposed");
        ghostCount = ghosts.length;
        linkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, solid.length) * 6), 3));
        linkGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(Math.max(1, solid.length) * 6), 3));
        ghostGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, ghosts.length) * 6), 3));

        for (const s of labelCache.values()) {
          labelLayer.remove(s);
          s.material.map?.dispose();
          s.material.dispose();
        }
        labelCache.clear();
      };

      // ── Frame ──────────────────────────────────────────────────────────
      let raf = 0;
      let wasSettled = false;
      let lastFly = 0;
      let frameRadius = 0;
      let lastFrame: GraphNode[] | null = null;
      let seenRefit = 0;
      let lastGlow = true;
      let lastPinned = false;
      // The selection's whole family on the globe: what it sits in, what
      // sits in it, what it links to. Everything else fades back.
      let focusKey = "";
      let focus: Set<string> | null = null;
      let dashTimer = 0;
      // The build-in: when it began, how far the farthest point sits.
      let asmStart = 0;
      let asmDone = false;
      let asmMax = 1;
      let lastTone = "";
      // Where each point is DRAWN. A fixed layout that changes (another
      // focus, a layer switched off, documents opened) glides to its new
      // places instead of jumping: what stays moves across, what is new
      // grows out of what it sits in. Snaps with reduced motion.
      const drawn = new Map<string, { x: number; y: number; z: number }>();
      let lastMorph = 0;
      // Pointing at something traces its branch: the chain up to the site
      // and what hangs directly off it, with a soft pulse running down it.
      let branchKey = "";
      let branch: Set<string> | null = null;
      let branchDepth: Map<string, number> | null = null;
      let branchEnd = 0;
      let branchStart = 0;
      const mix3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

      const frame = () => {
        if (disposed) return;
        raf = requestAnimationFrame(frame);
        if (!onScreen || document.hidden) return;
        const {
          nodes: ns, edges: es, settings: st, sim: s, selectedId: sel,
          highlightIds: gold, pathIds: onPathSet, query: q, regions: regs,
          lights: lit, spin: spinNow, assemble: asmWanted,
        } = live.current;
        const lightNow = live.current.tone === "light";
        rebuild();
        if (!mesh || !halo || !rings) return;
        // The light scene fades toward the panel it sits on; the night
        // scene toward black.
        const bg = lightNow ? hexRgb01(themeColor("--color-surface", "#ffffff")) : [0, 0, 0] as [number, number, number];
        const toneKey = lightNow ? "light" : "dark";
        if (toneKey !== lastTone) {
          lastTone = toneKey;
          stars.visible = !lightNow;
          ringMat.blending = lightNow ? THREE.NormalBlending : THREE.AdditiveBlending;
          ringMat.needsUpdate = true;
          pulseMat.blending = lightNow ? THREE.NormalBlending : THREE.AdditiveBlending;
          pulseMat.needsUpdate = true;
          // Labels are drawn for one background: redraw them for the other.
          for (const c of [labelCache, regionCache]) {
            for (const sp of c.values()) { labelLayer.remove(sp); sp.material.map?.dispose(); sp.material.dispose(); }
            c.clear();
          }
        }
        const paint = (i: number, target: { setColorAt: (i: number, c: InstanceType<Three["Color"]>) => void }, r: number, g: number, b: number, k: number) => {
          if (lightNow) { const kk = Math.min(1, k); target.setColorAt(i, scratchColor.setRGB(bg[0] + (r - bg[0]) * kk, bg[1] + (g - bg[1]) * kk, bg[2] + (b - bg[2]) * kk)); }
          else target.setColorAt(i, scratchColor.setRGB(r * k, g * k, b * k));
        };

        // Glow is a live setting, not a mount-time one. A fixed layout draws
        // crisp discs instead: things you point at, not a haze.
        const pinnedNow = live.current.pinned;
        // Crisp discs on a fixed layout and on a light page (a glow is
        // light added to dark: on white it only washes out).
        const discNow = pinnedNow || lightNow;
        const glowNow = discNow ? false : st.glow;
        if (glowNow !== lastGlow || discNow !== lastPinned) {
          lastGlow = glowNow; lastPinned = discNow;
          nodeMat.blending = glowNow ? THREE.AdditiveBlending : THREE.NormalBlending;
          nodeMat.map = discNow ? disc : dot;
          nodeMat.depthWrite = discNow;
          nodeMat.alphaTest = discNow ? 0.4 : 0;
          nodeMat.needsUpdate = true;
          halo.visible = !discNow;
        }

        // Frame the whole estate from above, once per layout.
        const fa = frameRef.current;
        if (refitRef.current !== seenRefit) { seenRefit = refitRef.current; lastFrame = null; }
        if (fa && fa !== lastFrame && fa.length) {
          const pts = fa.map((n) => s.get(n.id)).filter(Boolean) as Array<{ x: number; y: number; z: number }>;
          if (pts.length) {
            lastFrame = fa;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
            desiredTarget.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
            const span = Math.max(200, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
            maxRadius = Math.max(9000, span * 2);
            // Home's panel frames a little tighter: the site fills it. A tall,
            // narrow view (a phone) backs off until the whole layout fits
            // across, whichever way it has turned.
            desired.radius = (span * (live.current.showcase ? 0.78 : 0.95)) / Math.max(0.55, Math.min(1, camera.aspect));
            if (camera.aspect < 1) {
              let R = 0;
              for (const p of pts) R = Math.max(R, Math.hypot(p.x - desiredTarget.x, p.y - desiredTarget.y, p.z - desiredTarget.z));
              const halfH = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
              desired.radius = Math.max(desired.radius, (R * 0.95) / Math.sin(halfH));
            }
            frameRadius = desired.radius;
            // Upright again, the shorter way (whole turns apart are the same).
            desired.phi = 1.15 + Math.PI * 2 * Math.round((spherical.phi - 1.15) / (Math.PI * 2));
            touched();
          }
        }

        // Fly to a set of nodes (insight spotlight, deep link, focus).
        const fly = flyRef.current;
        if (fly && fly.nonce !== lastFly && fly.ids.length > 0) {
          const pts = fly.ids.map((id) => s.get(id)).filter(Boolean) as Array<{ x: number; y: number; z: number }>;
          if (pts.length > 0) {
            lastFly = fly.nonce;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const p of pts) {
              minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
              minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
              minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
            }
            desiredTarget.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
            const span = Math.max(120, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
            // On Home's panel a flight keeps some of the site around it, so
            // nothing in front looms and you still know where you are.
            const floor = live.current.showcase && frameRadius ? frameRadius * 0.5 : 220;
            desired.radius = Math.min(4000, Math.max(floor, span * 2.2));
            touched();
          }
        }

        // ── Build-in: every point flies from a loose cloud to its place, the
        // middle first, while the camera comes in. Once, about 1.5 s;
        // decoration only (the map works while it runs), never with
        // reduced motion.
        if (asmWanted && !reduced && !asmDone && !asmStart && ns.length && (!fa || lastFrame === fa)) {
          asmStart = performance.now();
          asmMax = 1;
          for (const n of ns) { const p = s.get(n.id); if (p) asmMax = Math.max(asmMax, Math.hypot(p.x, p.y, p.z)); }
          spherical.radius = desired.radius * 1.8;
        }
        const asmEl = asmStart ? performance.now() - asmStart : 0;
        const asmOn = !!asmStart && !asmDone;
        if (asmOn && asmEl > 1600) asmDone = true;
        const morphOn = pinnedNow && !reduced && !asmOn;
        if (morphOn) {
          const tNow = performance.now();
          const dt = lastMorph ? Math.min(64, tNow - lastMorph) : 16.7;
          lastMorph = tNow;
          // About 0.4 s to arrive, whatever the frame rate.
          const a = 1 - Math.pow(0.86, dt / 16.7);
          const fresh = drawn.size === 0;
          const infM = live.current.info;
          let alive = 0;
          for (const n of ns) {
            const p = s.get(n.id);
            if (!p) continue;
            alive++;
            let d = drawn.get(n.id);
            if (!d) {
              const par = infM?.get(n.id)?.parentId;
              const from = fresh ? p : (par ? drawn.get(par) : undefined) ?? p;
              d = { x: from.x, y: from.y, z: from.z };
              drawn.set(n.id, d);
            }
            d.x += (p.x - d.x) * a; d.y += (p.y - d.y) * a; d.z += (p.z - d.z) * a;
          }
          if (drawn.size > alive) {
            const ids = new Set(ns.map((n) => n.id));
            for (const id of drawn.keys()) if (!ids.has(id)) drawn.delete(id);
          }
        } else if (drawn.size) drawn.clear();
        const P = (id: string): { x: number; y: number; z: number } | undefined => {
          if (morphOn) { const d = drawn.get(id); if (d) return d; }
          const p = s.get(id);
          if (!p || !asmOn) return p;
          const d = Math.hypot(p.x, p.y, p.z) / asmMax;
          const x = Math.max(0, Math.min(1, (asmEl - d * 480) / 1050));
          if (x >= 1) return p;
          const e = 1 - Math.pow(1 - x, 3);
          const c = cloudSpot(id, asmMax * 2.2);
          return { x: c[0] + (p.x - c[0]) * e, y: c[1] + (p.y - c[1]) * e, z: c[2] + (p.z - c[2]) * e };
        };
        labelLayer.visible = !asmOn;

        const running = s.tick();
        if (!running && !wasSettled) { wasSettled = true; live.current.onSettled?.(); }
        if (running) wasSettled = false;

        // Ease camera; drift when idle so the scene reads as a space rather
        // than a picture.
        const idle = performance.now() - lastInteraction;
        if (!live.current.pinned && idle > 2500 && !reduced) desired.theta += 0.0009;
        else if (spinNow && !reduced && idle > 3000 && !sel && !hoverId) desired.theta += 0.0011;
        const ease = asmOn ? 0.045 : 0.12;
        spherical.theta += (desired.theta - spherical.theta) * ease;
        spherical.phi += (desired.phi - spherical.phi) * ease;
        spherical.radius += (desired.radius - spherical.radius) * ease;
        target.lerp(desiredTarget, ease);
        applyCamera();

        const spotId = hoverId ?? sel;
        const neighbours = new Set<string>();
        if (spotId) {
          for (const e of es) {
            if (e.a === spotId) neighbours.add(e.b);
            if (e.b === spotId) neighbours.add(e.a);
          }
        }
        const inf = live.current.info;
        const gaps = live.current.gapIds;
        if (pinnedNow && inf) {
          const key = `${sel ?? ""}|${builtFor}`;
          if (key !== focusKey) {
            focusKey = key;
            focus = null;
            if (sel) {
              focus = new Set([sel]);
              let p = inf.get(sel)?.parentId ?? null;
              while (p && !focus.has(p)) { focus.add(p); p = inf.get(p)?.parentId ?? null; }
              const kids = new Map<string, string[]>();
              for (const e of es) if (inf.get(e.b)?.parentId === e.a) kids.set(e.a, [...(kids.get(e.a) ?? []), e.b]);
              const walk = (id: string) => { for (const k of kids.get(id) ?? []) if (!focus!.has(k)) { focus!.add(k); walk(k); } };
              walk(sel);
              for (const e of es) { if (e.a === sel) focus.add(e.b); if (e.b === sel) focus.add(e.a); }
            }
          }
        } else focus = null;

        const bKey = pinnedNow && inf && hoverId && !drag ? `${hoverId}|${builtFor}` : "";
        if (bKey !== branchKey) {
          branchKey = bKey; branch = null; branchDepth = null;
          if (bKey && inf && hoverId) {
            const chain: string[] = [hoverId];
            let p = inf.get(hoverId)?.parentId ?? null;
            while (p && !chain.includes(p)) { chain.push(p); p = inf.get(p)?.parentId ?? null; }
            chain.reverse();
            branch = new Set(chain);
            branchDepth = new Map(chain.map((id, i) => [id, i]));
            branchEnd = chain.length - 1;
            for (const e of es) if (e.a === hoverId && inf.get(e.b)?.parentId === hoverId) { branch.add(e.b); branchDepth.set(e.b, chain.length); branchEnd = chain.length; }
            branchStart = performance.now();
          }
        }
        const subj = live.current.subject;

        // ── Nodes ────────────────────────────────────────────────────────
        const focalPx = renderer.domElement.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
        const anyLit = !!lit && lit.size > 0;
        const now = performance.now();
        let ri = 0;
        for (let i = 0; i < ns.length; i++) {
          const n = ns[i];
          const p = P(n.id);
          if (!p) continue;
          const litHex = anyLit ? lit!.get(n.id) : undefined;
          const isSpot = spotId === n.id;
          const inPath = onPathSet.has(n.id);
          const isGold = gold.has(n.id);
          const matches = q.length >= 2 && n.label.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(q);
          const gi = pinnedNow ? inf?.get(n.id) : undefined;
          const isGap = gaps.has(n.id);
          // The view's subject reads first by size and ink, not by hue.
          const isSubject = !!gi && subj === gi.kind;
          // What the view hangs from (areas, equipment types, libraries,
          // projects) is drawn as a landmark, the size and ink of an area.
          const isRoot = !!gi && gi.kind !== "site" && gi.kind !== "group" && (gi.parentId === HUB || gi.parentId === null);
          // A lit group keeps its ink; the ring says it holds something lit.
          const litFill = !!litHex && (!gi || gi.kind === "asset" || gi.kind === "document");
          const emphasis = (isGap ? 1.9 : isSpot || inPath || isGold || matches ? (gi ? 1.35 : 1.7) : litHex ? (litFill ? 1.8 : 1.12) : 1) * (isSubject ? 1.15 : 1);
          const r0 = gi ? (isRoot ? Math.max(GLOBE_STYLE[gi.kind].r, GLOBE_STYLE.area.r) : GLOBE_STYLE[gi.kind].r) : 0;
          const base = gi ? r0 * (gi.kind === "asset" || gi.kind === "area" || isRoot ? 1 + Math.min(0.8, Math.sqrt(gi.docs) * 0.06) : 1) : BASE_R[n.type] + Math.min(9, Math.sqrt(n.degree) * 1.1);
          let size = base * (gi ? 1.7 : 2.6) * st.nodeScale * emphasis;
          if (gi) {
            // A thing never swells past a readable size when you fly up to
            // it, nor shrinks to nothing far away.
            scratchV.set(p.x, p.y, p.z);
            const dist = camera.position.distanceTo(scratchV);
            const px = (size * focalPx) / dist;
            const maxPx = (gi.kind === "area" || gi.kind === "site" || isRoot ? 30 : gi.kind === "document" ? 14 : 22) * emphasis;
            // A lit thing stays big enough to see from the whole-site view.
            const minPx = litHex ? 10 : 4;
            if (px > maxPx) size = (maxPx * dist) / focalPx;
            else if (px < minPx) size = (minPx * dist) / focalPx;
          }

          dummy.position.set(p.x, p.y, p.z);
          dummy.quaternion.copy(camera.quaternion);   // always face the camera
          dummy.scale.set(size, size, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);

          const hex = inPath || isSpot ? (lightNow ? ACCENT.focus : ACCENT.focusOnDark)
            : isGold || isGap ? ACCENT.found
            : litFill ? litHex!
            : gi ? (isRoot ? (lightNow ? GLOBE_LIGHT.area : GLOBE_STYLE.area.color) : lightNow ? GLOBE_LIGHT[gi.kind] : GLOBE_STYLE[gi.kind].color)
            : (groupColorFor(n, st.groups) ?? graphNodeColor(n, !lightNow));
          let [r, g, b] = hexToRgb(hex);
          // Subject ink: a step darker on a light page, lighter at night.
          if (isSubject && !litHex && !isSpot && !inPath && !isGold && !isGap) [r, g, b] = mix3([r, g, b], lightNow ? [0.07, 0.09, 0.13] : [1, 1, 1], 0.42);
          const inBranch = !!branch && branch.has(n.id);

          let dim = 1;
          if (focus) { if (!focus.has(n.id) && !isGap && !inBranch) dim = 0.13; }
          else if (branch) { if (!inBranch && !inPath) dim = 0.55; }
          else if (spotId && !isSpot && !neighbours.has(n.id) && !inPath) dim = gi ? 0.5 : 0.22;
          if (gaps.size && !isGap && !focus) dim = Math.min(dim, 0.2);
          if (q.length >= 2 && !matches) dim = Math.min(dim, 0.18);
          // Lit things lead; the rest steps back.
          if (anyLit && !litHex && !isSpot && !inPath && !inBranch && !(focus && focus.has(n.id))) dim = Math.min(dim, lightNow ? 0.34 : 0.4);
          if (isGold || inPath) dim = 1;

          // Depth cueing: without it every node is equally bright and the
          // scene flattens back into a sticker sheet.
          const dz = camera.position.distanceTo(dummy.position);
          const depth = Math.max(0.35, Math.min(1.25, 1.6 - dz / (spherical.radius * 1.9)));
          const k = dim * depth;
          paint(i, mesh, r, g, b, k);

          const haloBoost = isSpot || isGold || inPath || matches ? 3.4 : 2.1;
          dummy.scale.set(size * haloBoost, size * haloBoost, 1);
          dummy.updateMatrix();
          halo.setMatrixAt(i, dummy.matrix);
          const hk = k * (st.glow ? 0.30 : 0.10);
          halo.setColorAt(i, scratchColor.setRGB(r * hk, g * hk, b * hk));

          // A soft ring that grows and fades around each lit thing; still
          // (a single ring) with reduced motion.
          if (litHex && dim > 0.3) {
            const ph = reduced ? 0.35 : (((now / 1800) + (i * 0.618)) % 1);
            const rs = size * (1.35 + 1.05 * ph);
            dummy.scale.set(rs, rs, 1);
            dummy.updateMatrix();
            rings.setMatrixAt(ri, dummy.matrix);
            const [lr, lg, lb] = hexRgb01(litHex);
            paint(ri, rings, lr, lg, lb, (1 - ph) * (lightNow ? 0.9 : 0.8));
            ri++;
          }
        }
        mesh.count = ns.length;
        halo.count = ns.length;
        rings.count = ri;
        rings.instanceMatrix.needsUpdate = true;
        if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
        halo.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        if (halo.instanceColor) halo.instanceColor.needsUpdate = true;

        // ── Links ────────────────────────────────────────────────────────
        const pos = linkGeo.getAttribute("position") as InstanceType<Three["BufferAttribute"]>;
        const col = linkGeo.getAttribute("color") as InstanceType<Three["BufferAttribute"]>;
        const gpos = ghostGeo.getAttribute("position") as InstanceType<Three["BufferAttribute"]>;
        const fade = (d: number) => Math.max(0.25, Math.min(1.15, 1.5 - d / (spherical.radius * 2.1)));
        let si = 0, gi = 0, pi = 0;
        drawnEdges = [];
        // The chain you are tracing, in the (lifted) signal color.
        const pathRgb = rgbOf(lightNow ? ACCENT.focus : ACCENT.focusOnDark).split(",").map((v) => Number(v) / 255) as [number, number, number];
        // A traced branch is drawn in strong ink; the pulse is a soft crest
        // that runs from the site down to what you point at, then rests.
        const inkRgb: [number, number, number] = lightNow ? [0.17, 0.21, 0.27] : [0.9, 0.92, 0.95];
        const waveT = branch && !reduced ? ((performance.now() - branchStart) % 1900) / 1300 : -1;
        const wave = waveT < 0 ? -9 : waveT * (branchEnd + 0.8) - 0.4;
        const crest = (j: number) => (wave < -5 ? 0 : Math.exp(-((j - wave) ** 2) / 0.2));
        for (const e of es) {
          const na = P(e.a), nb = P(e.b);
          if (!na || !nb) continue;
          if (e.type === "proposed") {
            gpos.setXYZ(gi * 2, na.x, na.y, na.z);
            gpos.setXYZ(gi * 2 + 1, nb.x, nb.y, nb.z);
            gi++;
            continue;
          }
          pos.setXYZ(si * 2, na.x, na.y, na.z);
          pos.setXYZ(si * 2 + 1, nb.x, nb.y, nb.z);
          drawnEdges.push(e);
          const rgbStr = EDGE_RGB[e.type as GraphEdgeType] ?? "148,163,184";
          // On the night sky, lifted toward white (the palette is set for a
          // light page); on a light page, as it is.
          const [r0, g0, b0] = rgbStr.split(",").map((v) => (lightNow ? Number(v) : Number(v) + (255 - Number(v)) * 0.5) / 255);
          const inSpot = !spotId || e.a === spotId || e.b === spotId;
          const onPath = onPathSet.has(e.a) && onPathSet.has(e.b);
          const isHoverEdge = hoverEdge === e;
          const inBranch = !!branch && branch.has(e.a) && branch.has(e.b);
          const k = (isHoverEdge ? 2.2 : onPath ? 1.6 : inBranch ? 1.5 : focus ? (focus.has(e.a) && focus.has(e.b) ? 1.1 : 0.05) : branch ? 0.3 : inSpot ? 0.9 : 0.16) * st.linkOpacity;
          let ca: [number, number, number] = isHoverEdge || onPath ? pathRgb : inBranch ? inkRgb : [r0, g0, b0];
          let cb = ca;
          // Per-END depth cueing: a link running away from the camera fades
          // along its length, which is most of what sells the third axis.
          let ka = k * fade(Math.hypot(na.x - camera.position.x, na.y - camera.position.y, na.z - camera.position.z));
          let kb = k * fade(Math.hypot(nb.x - camera.position.x, nb.y - camera.position.y, nb.z - camera.position.z));
          if (inBranch && branchDepth && !isHoverEdge && !onPath) {
            const ja = branchDepth.get(e.a) ?? 0, jb = branchDepth.get(e.b) ?? 0;
            const xa = crest(ja), xb = crest(jb);
            ca = mix3(inkRgb, pathRgb, 0.6 * xa); cb = mix3(inkRgb, pathRgb, 0.6 * xb);
            ka *= 1 + 0.7 * xa; kb *= 1 + 0.7 * xb;
            // The running dot: on this link while the wave is between its ends.
            const [lo, hi, from, to] = ja <= jb ? [ja, jb, na, nb] : [jb, ja, nb, na];
            const u = (wave - lo) / Math.max(1, hi - lo);
            if (wave > -5 && u >= 0 && u <= 1 && pi < PULSE_MAX) {
              dummy.position.set(from.x + (to.x - from.x) * u, from.y + (to.y - from.y) * u, from.z + (to.z - from.z) * u);
              dummy.quaternion.copy(camera.quaternion);
              const dd = camera.position.distanceTo(dummy.position);
              const ps = (9 * dd) / focalPx;
              dummy.scale.set(ps, ps, 1);
              dummy.updateMatrix();
              pulses.setMatrixAt(pi, dummy.matrix);
              const fadeEnds = Math.min(1, Math.sin(Math.PI * u) * 1.6 + 0.35);
              paint(pi, pulses, pathRgb[0], pathRgb[1], pathRgb[2], (lightNow ? 1 : 1.2) * fadeEnds);
              pi++;
            }
          }
          if (lightNow) {
            const ma = Math.min(1, ka), mb = Math.min(1, kb);
            col.setXYZ(si * 2, bg[0] + (ca[0] - bg[0]) * ma, bg[1] + (ca[1] - bg[1]) * ma, bg[2] + (ca[2] - bg[2]) * ma);
            col.setXYZ(si * 2 + 1, bg[0] + (cb[0] - bg[0]) * mb, bg[1] + (cb[1] - bg[1]) * mb, bg[2] + (cb[2] - bg[2]) * mb);
          } else {
            col.setXYZ(si * 2, ca[0] * ka, ca[1] * ka, ca[2] * ka);
            col.setXYZ(si * 2 + 1, cb[0] * kb, cb[1] * kb, cb[2] * kb);
          }
          si++;
        }
        pos.needsUpdate = true; col.needsUpdate = true;
        linkGeo.setDrawRange(0, si * 2);
        pulses.count = pi;
        if (pi) { pulses.instanceMatrix.needsUpdate = true; if (pulses.instanceColor) pulses.instanceColor.needsUpdate = true; }
        linkMat.opacity = Math.min(1, 0.35 + st.linkThickness * 0.35);

        gpos.needsUpdate = true;
        ghostGeo.setDrawRange(0, gi * 2);
        ghostLines.visible = gi > 0;
        // Dash distances must be recomputed when endpoints move; while the
        // layout is settling that's every few frames, not every frame.
        if (gi > 0 && (running ? (dashTimer = (dashTimer + 1) % 6) === 0 : ghostCount !== gi)) {
          ghostLines.computeLineDistances();
          ghostCount = gi;
        }

        // ── Region names: the neighbourhood map, in depth ─────────────────
        const showRegions = spherical.radius > 900;
        for (const [key, sprite] of regionCache) {
          if (!showRegions || !regs.some((r) => r.label === key)) {
            labelLayer.remove(sprite);
            sprite.material.map?.dispose();
            sprite.material.dispose();
            regionCache.delete(key);
          }
        }
        if (showRegions) {
          for (const region of regs) {
            let sx = 0, sy = 0, sz = 0, count = 0;
            for (const id of region.ids) {
              const p = s.get(id);
              if (p) { sx += p.x; sy += p.y; sz += p.z; count++; }
            }
            if (count < 3) continue;
            let sprite = regionCache.get(region.label);
            if (!sprite) {
              sprite = makeLabelSprite(
                THREE, region.label.slice(0, 24), lightNow ? "#5b6675" : "#d5dbe4", maxAniso,
                { worldHeight: 46, weight: 600, haloColor: lightNow ? "rgba(255,255,255,0.85)" : undefined },
              );
              sprite.material.opacity = 0.32;
              regionCache.set(region.label, sprite);
              labelLayer.add(sprite);
            }
            sprite.position.set(sx / count, sy / count, sz / count);
            sprite.material.opacity = Math.min(0.35, (spherical.radius - 900) / 4000);
          }
        }

        // ── Node labels on the globe: placed on SCREEN, most important
        // first, and a label that would overlap one already placed is not
        // drawn. Same pixel size at any distance. Focused, only the
        // selection's family (and the area names) speak.
        if (pinnedNow) {
          const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight;
          const f = H / (2 * Math.tan((camera.fov * Math.PI) / 360));
          upVec.setFromMatrixColumn(camera.matrixWorld, 1);
          rightVec.setFromMatrixColumn(camera.matrixWorld, 0);
          type Cand = { n: GraphNode; pri: number; px: number; py: number; pxH: number; d: number; nodePx: number; color: string; weight: number; sx?: number; text?: string };
          const cands: Cand[] = [];
          const namesOn = live.current.labels !== false;
          for (const n of ns) {
            const p = P(n.id); if (!p) continue;
            const g2 = inf?.get(n.id);
            const kind: GlobeKind = g2?.kind ?? "document";
            const inFocus = focus ? focus.has(n.id) : false;
            const inBranch = !!branch && branch.has(n.id);
            // Names off: only what you pick or point at (and its chain).
            if (!namesOn && n.id !== sel && n.id !== hoverId && !inBranch) continue;
            const isRoot = kind !== "site" && kind !== "group" && !!g2 && (g2.parentId === HUB || g2.parentId === null);
            if (focus && !inFocus && !inBranch && kind !== "area" && kind !== "site" && !isRoot) continue;
            const isSubject = subj === kind;
            scratchV.set(p.x, p.y, p.z);
            const d = camera.position.distanceTo(scratchV);
            scratchV.project(camera);
            if (scratchV.z > 1 || Math.abs(scratchV.x) > 1.05 || Math.abs(scratchV.y) > 1.05) continue;
            const matches = q.length >= 2 && n.label.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(q);
            let pri = ({ site: 60, area: 95, group: 75, project: 75, library: 55, category: 50, asset: 45, docgroup: 42, document: 20 } as Record<GlobeKind, number>)[kind] - d / 500;
            if (n.id === sel) pri += 1000;
            if (n.id === hoverId) pri += 900;
            if (matches) pri += 600;
            if (gaps.has(n.id)) pri += 300;
            // Area names (and whatever else the view hangs from) are the
            // landmarks: few, and always worth keeping.
            if (kind === "area" || kind === "site" || isRoot) pri += 400;
            if (inFocus) pri += 200;
            if (inBranch) pri += 250;
            if (isSubject) pri += 150;
            if (neighbours.has(n.id)) pri += 120;
            // Box heights: the words are 64/84 of the box, so 16 px is 12 px text
            // (no text under 12 px, design rules).
            const pxH = kind === "area" || kind === "site" || isRoot ? 19 : kind === "group" || kind === "project" ? 17 : 16;
            const size = GLOBE_STYLE[kind].r * 1.7 * st.nodeScale;
            const maxPx = kind === "area" || kind === "site" ? 30 : kind === "document" ? 14 : 22;
            const nodePx = Math.max(4, Math.min(maxPx, (size * f) / d)) / 2;
            const color = isSubject || isRoot ? (lightNow ? "#161d28" : "#ffffff") : lightNow ? (kind === "document" ? "#3e4a5a" : GLOBE_LIGHT[kind]) : kind === "document" ? "#e2e8f0" : GLOBE_STYLE[kind].color;
            cands.push({ n, pri, px: ((scratchV.x + 1) / 2) * W, py: ((1 - scratchV.y) / 2) * H, pxH, d, nodePx: nodePx * (isSubject ? 1.15 : 1), color, weight: isSubject || isRoot ? 700 : 600 });
          }
          cands.sort((a, b) => b.pri - a.pri);
          const placedRects: Array<[number, number, number, number]> = [];
          const want = new Map<string, Cand>();
          for (const c of cands) {
            if (want.size >= 110) break;
            // Never cut off at the edge: a name wider than the map is
            // shortened, and one near the edge slides inward.
            let text = c.n.label.slice(0, 34);
            const pxOf = (t: string) => ((labelTextWidth(t, c.weight) + 20) / 84) * c.pxH;
            let wpx = pxOf(text);
            while (wpx > W - 8 && text.length > 8) { text = `${text.slice(0, -2).trimEnd()}…`; wpx = pxOf(text); }
            let sx = 0;
            if (c.px - wpx / 2 < 4) sx = 4 - (c.px - wpx / 2);
            else if (c.px + wpx / 2 > W - 4) sx = W - 4 - (c.px + wpx / 2);
            c.sx = sx; c.text = text;
            const x0 = c.px + sx - wpx / 2, y1 = c.py - c.nodePx - 3, y0 = y1 - c.pxH, x1 = c.px + sx + wpx / 2;
            if (placedRects.some((r) => x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1])) continue;
            placedRects.push([x0 - 3, y0 - 2, x1 + 3, y1 + 2]);
            want.set(c.n.id, c);
          }
          for (const [id, sprite] of labelCache) {
            if (!want.has(id)) {
              labelLayer.remove(sprite);
              sprite.material.map?.dispose();
              sprite.material.dispose();
              labelCache.delete(id);
            }
          }
          for (const [id, c] of want) {
            const p = P(id)!;
            const text = c.text ?? c.n.label.slice(0, 34);
            let sprite = labelCache.get(id);
            if (sprite && ((sprite.userData as { text?: string }).text !== text || (sprite.userData as { color?: string }).color !== c.color)) {
              labelLayer.remove(sprite); sprite.material.map?.dispose(); sprite.material.dispose(); labelCache.delete(id); sprite = undefined;
            }
            if (!sprite) {
              sprite = makeLabelSprite(THREE, text, c.color, maxAniso, { worldHeight: 1, weight: c.weight, haloColor: lightNow ? "rgba(255,255,255,0.9)" : undefined });
              Object.assign(sprite.userData as object, { text, color: c.color, aspect: sprite.scale.x / sprite.scale.y });
              sprite.renderOrder = 10;
              sprite.material.depthTest = false;
              labelCache.set(id, sprite);
              labelLayer.add(sprite);
            }
            const worldH = (c.pxH * c.d) / f;
            const aspect = (sprite.userData as { aspect?: number }).aspect ?? 4;
            sprite.scale.set(aspect * worldH, worldH, 1);
            const lift = ((c.nodePx + 3 + c.pxH / 2) * c.d) / f;
            const side = ((c.sx ?? 0) * c.d) / f;
            sprite.position.set(p.x + upVec.x * lift + rightVec.x * side, p.y + upVec.y * lift + rightVec.y * side, p.z + upVec.z * lift + rightVec.z * side);
          }
          renderer.render(scene, camera);
          return;
        }

        // ── Node labels ──────────────────────────────────────────────────
        const labelRadius = 2600 / Math.max(0.15, st.labelThreshold);
        const want = new Set<string>();
        for (const n of ns) {
          const matches = q.length >= 2 && n.label.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(q);
          // Units, equipment and projects are the landmarks: named from
          // much further out, whatever their degree. Documents are named
          // up close or when they matter to the search.
          // Three tiers, by how far away the camera is: areas, groups and
          // projects always; equipment and equipment types from mid range;
          // documents only up close. Each tier keeps a readable size on
          // screen instead of shrinking to dust.
          const tier = labelTier(n);
          // In a fixed layout the label follows how close THAT node is to
          // the camera: fly to one area and its equipment is named, the
          // areas across the globe stay quiet.
          let reach = spherical.radius;
          if (live.current.pinned && tier > 0) {
            const p = s.get(n.id);
            if (p) reach = camera.position.distanceTo(new THREE.Vector3(p.x, p.y, p.z));
          }
          const near = tier === 0 || (tier === 1 ? reach < labelRadius * (live.current.pinned ? 0.2 : 0.5) : reach < labelRadius * (live.current.pinned ? 0.08 : 0.16) && n.degree >= 0);
          if (spotId === n.id || neighbours.has(n.id) || matches ||
              onPathSet.has(n.id) || gold.has(n.id) || near) {
            want.add(n.id);
            if (want.size > 140) break;
          }
        }
        for (const [id, sprite] of labelCache) {
          if (!want.has(id)) {
            labelLayer.remove(sprite);
            sprite.material.map?.dispose();
            sprite.material.dispose();
            labelCache.delete(id);
          }
        }
        for (const id of want) {
          const n = ns.find((x) => x.id === id);
          const p = s.get(id);
          if (!n || !p) continue;
          let sprite = labelCache.get(id);
          const text = n.label.slice(0, 24);
          // A hub's label changes when it folds or opens ("Crude (+312)").
          if (sprite && (sprite.userData as { text?: string }).text !== text) {
            labelLayer.remove(sprite);
            sprite.material.map?.dispose();
            sprite.material.dispose();
            labelCache.delete(id);
            sprite = undefined;
          }
          const tier = labelTier(n);
          if (!sprite) {
            sprite = makeLabelSprite(THREE, text, lightNow || tier < 2 ? graphNodeColor(n, !lightNow) : "#f1f5f9", maxAniso, { worldHeight: 1, haloColor: lightNow ? "rgba(255,255,255,0.9)" : undefined });
            (sprite.userData as { text?: string; aspect?: number }).text = text;
            (sprite.userData as { aspect?: number }).aspect = sprite.scale.x / sprite.scale.y;
            labelCache.set(id, sprite);
            labelLayer.add(sprite);
          }
          // Constant size on screen: a fraction of the camera distance.
          const hgt = Math.max(tier === 0 ? 20 : 12, spherical.radius * (tier === 0 ? 0.024 : tier === 1 ? 0.015 : 0.012));
          const aspect = (sprite.userData as { aspect?: number }).aspect ?? 4;
          sprite.scale.set(aspect * hgt, hgt, 1);
          const base = BASE_R[n.type] + Math.min(9, Math.sqrt(n.degree) * 1.1);
          sprite.position.set(p.x, p.y + base * 2.4 + hgt * 0.7, p.z);
        }

        renderer.render(scene, camera);
      };
      raf = requestAnimationFrame(frame);
      setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        el.removeEventListener("pointerdown", onDown);
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
        el.removeEventListener("pointercancel", onUp);
        el.removeEventListener("pointerleave", onLeave);
        el.removeEventListener("wheel", onWheel);
        el.removeEventListener("dblclick", onDouble);
        el.removeEventListener("contextmenu", onContext);
        for (const s of labelCache.values()) { s.material.map?.dispose(); s.material.dispose(); }
        for (const s of regionCache.values()) { s.material.map?.dispose(); s.material.dispose(); }
        mesh?.dispose();
        halo?.dispose();
        rings?.dispose();
        ringMat.dispose(); ringTex.dispose();
        pulses.geometry.dispose(); pulses.dispose(); pulseMat.dispose();
        nodeGeo.dispose(); nodeMat.dispose(); haloMat.dispose();
        linkGeo.dispose(); linkMat.dispose();
        ghostGeo.dispose(); ghostMat.dispose();
        starGeo.dispose(); starMat.dispose();
        dot.dispose();
        renderer.dispose();
        if (el.parentNode === mount) mount.removeChild(el);
      };
    })();

    return () => { disposed = true; cleanup?.(); };
    // Mount once: everything dynamic is read through the `live` ref.
  }, []);

  return (
    <div
      ref={mountRef}
      className="absolute inset-0 overflow-hidden"
      style={{
        // On a light page the scene sits on its panel's own soft wash.
        background: light ? "transparent"
          : "radial-gradient(120% 90% at 50% 35%, #16204a 0%, #0d1330 45%, #05070f 100%)",
      }}
    >
      {failed && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <div className={`text-body max-w-xs ${light ? "text-[var(--color-waiting-text)]" : "text-amber-300"}`}>{failed}</div>
        </div>
      )}
      {pinned && ready && !failed && !showcase && (
        <div className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-full backdrop-blur px-2 py-1 max-w-[calc(100%-24px)] ${light ? "bg-[var(--color-surface)]/85 border border-[var(--color-border)]" : "bg-[var(--color-ink)]/40"}`}>
          <button onClick={() => { refitRef.current++; setGapIds(new Set()); onSelect(null); }} className={`shrink-0 rounded-full text-body font-medium px-2.5 py-0.5 pointer-coarse:min-h-11 ${light ? "bg-[var(--color-surface-2)] hover:bg-[var(--color-border)] text-[var(--color-text)]" : "bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)] text-[var(--color-ink-fg)]"}`}>Whole site</button>
          <span className={`text-body truncate ${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"}`}>Drag to turn · scroll toward what you want · click to open · point at a line to see why it exists</span>
        </div>
      )}
      {pinned && ready && !failed && info && !showcase && (
        <GlobeLegend light={light} info={info} nodes={nodes} gapIds={gapIds}
          onGaps={(ids) => { setGapIds(ids); if (ids.size) { onSelect(null); refitRef.current++; } }}
          onPick={(n) => onSelect(n)} />
      )}
      {hover && !linkCard && (
        <div key={hover.title} className={`ui-float-in absolute z-20 pointer-events-none max-w-[280px] rounded-lg border px-2.5 py-1.5 text-body shadow-xl ${light
          ? "border-[var(--color-border)] bg-[var(--color-surface)]/95 text-[var(--color-text-muted)]"
          : "border-[var(--color-ink-line)] bg-[var(--color-ink)]/90 text-[var(--color-ink-text)]"}`}
          style={cardSpot(hover, mountRef.current)}>
          {hover.kind && <div className={`text-caption font-medium uppercase tracking-wide flex items-center gap-1.5 ${light ? "text-[var(--color-text-faint)]" : "text-[var(--color-ink-muted)]"}`}>{hover.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: hover.color }} />}{hover.kind}</div>}
          <div className={`font-medium flex items-center gap-1.5 ${light ? "text-[var(--color-text)]" : "text-[var(--color-ink-fg)]"}`}>{hover.color && !hover.kind && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: hover.color }} />}<span className="break-words">{hover.title}</span></div>
          {hover.lines.map((l, i) => <div key={i} className={`${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"} leading-snug`}>{l}</div>)}
          {hover.hint && <div className="mt-0.5 text-body text-[var(--color-text-faint)]">{hover.hint}</div>}
        </div>
      )}
      {linkCard && (
        <div className={`absolute z-20 w-72 rounded-lg border p-2.5 text-body shadow-2xl ${light ? "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]" : "border-[var(--color-ink-line)] bg-[var(--color-ink)]/95 text-[var(--color-ink-text)]"}`}
          style={{ left: Math.min(linkCard.x + 10, (mountRef.current?.clientWidth ?? 9999) - 300), top: Math.min(linkCard.y + 10, (mountRef.current?.clientHeight ?? 9999) - 140) }}>
          <div className="flex items-start justify-between gap-2">
            <div className={`text-body font-medium ${light ? "text-[var(--color-waiting-text)]" : "text-amber-300"}`}>Why these are linked</div>
            <button onClick={() => setLinkCard(null)} aria-label="Close" className={`ui-hit ${light ? "text-[var(--color-text-muted)] hover:text-[var(--color-text)]" : "text-[var(--color-ink-muted)] hover:text-[var(--color-ink-fg)]"}`}>✕</button>
          </div>
          <div className={`mt-1 leading-snug ${light ? "text-[var(--color-text)]" : "text-[var(--color-ink-fg)]"}`}>{linkCard.why}</div>
          <div className="mt-2 flex flex-wrap gap-1">
            {[linkCard.a, linkCard.b].map((n) => (
              <button key={n.id} onClick={() => { setLinkCard(null); onSelect(n); }} className={`rounded-full px-2 py-0.5 pointer-coarse:min-h-11 font-medium truncate max-w-full ${light ? "bg-[var(--color-surface-2)] hover:bg-[var(--color-border)]" : "bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)]"}`}>{n.label.replace(/ · \d+ docs?$/, "")}</button>
            ))}
          </div>
        </div>
      )}
      {!ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-body font-medium text-[var(--color-text-faint)]">Building the 3D scene…</div>
        </div>
      )}
    </div>
  );
}

/** Where the hover card goes: beside the pointer, on the side away from
 *  what the thing hangs on, never off the edge. */
function cardSpot(h: { x: number; y: number; flipX?: boolean; flipY?: boolean }, el: HTMLElement | null): React.CSSProperties {
  const W = el?.clientWidth ?? 9999, H = el?.clientHeight ?? 9999;
  const out: React.CSSProperties = {};
  if (h.flipX && h.x > 300) out.right = Math.max(4, W - h.x + 14);
  else out.left = Math.max(4, Math.min(h.x + 14, W - 290));
  if (h.flipY && h.y > 140) out.bottom = Math.max(4, H - h.y + 14);
  else out.top = Math.max(4, Math.min(h.y + 14, H - 140));
  return out;
}

/** What each colour is, how many there are, and where the gaps are. */
function GlobeLegend({ light, info, nodes, gapIds, onGaps, onPick }: {
  light: boolean; info: Map<string, GlobeInfo>; nodes: GraphNode[]; gapIds: Set<string>;
  onGaps: (ids: Set<string>) => void; onPick: (n: GraphNode) => void;
}) {
  const counts = new Map<GlobeKind, number>();
  const bare: string[] = [];
  for (const [id, i] of info) {
    counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1);
    if (i.kind === "asset" && i.docs === 0) bare.push(id);
  }
  const site = info.get("__estate__");
  const unplaced = nodes.find((n) => n.id === "__unplaced__");
  const unplacedDocs = info.get("__unplaced__")?.docs ?? 0;
  const order: GlobeKind[] = ["area", "category", "asset", "docgroup", "document", "project", "group"];
  return (
    <div className={`absolute top-14 max-sm:top-[6.5rem] left-3 z-10 w-56 max-sm:w-48 rounded-xl border backdrop-blur p-2.5 text-body space-y-1.5 ${light ? "border-[var(--color-border)] bg-[var(--color-surface)]/85 text-[var(--color-text)]" : "border-[var(--color-ink-2)] bg-[var(--color-ink)]/75 text-[var(--color-ink-text)]"}`}>
      {site && <div className={light ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"}>{site.equipment} equipment · {site.docs} documents</div>}
      <div className="space-y-0.5">
        {order.filter((k) => counts.get(k)).map((k) => (
          <div key={k} className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-[var(--color-ink)]/40" style={{ background: light ? GLOBE_LIGHT[k] : GLOBE_STYLE[k].color }} />
            <span className="flex-1">{GLOBE_STYLE[k].label}</span>
            <span className={`tabular-nums ${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"}`}>{counts.get(k)}</span>
          </div>
        ))}
      </div>
      <div className={`border-t pt-1.5 space-y-1 ${light ? "border-[var(--color-border)]" : "border-[var(--color-ink-2)]"}`}>
        <div className={`text-body font-medium ${light ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"}`}>Gaps</div>
        <button disabled={!bare.length} onClick={() => onGaps(gapIds.size ? new Set() : new Set(bare))}
          className={`w-full text-left rounded-md px-1.5 py-1 ${gapIds.size ? (light ? "bg-[var(--state-held)]/15 text-[var(--color-waiting-text)]" : "bg-[var(--state-held)]/20 text-amber-200") : light ? "hover:bg-[var(--color-surface-2)]" : "hover:bg-[var(--color-ink-2)]"} disabled:opacity-40`}>
          {gapIds.size ? "Showing" : "Show"} equipment with no documents ({bare.length})
        </button>
        {unplaced && (
          <button onClick={() => onPick(unplaced)} className={`w-full text-left rounded-md px-1.5 py-1 ${light ? "hover:bg-[var(--color-surface-2)]" : "hover:bg-[var(--color-ink-2)]"}`}>
            Documents not placed in an area, equipment or project ({unplacedDocs})
          </button>
        )}
      </div>
    </div>
  );
}
