"use client";

// FlowView3D: a unit's process flow, read off its PFD (Beta), as its own
// 3D scene with all the room it needs (owner, Dec 9: "I want a 3d
// representation and you can take up as much room as you need what ever
// shape is fine as long as you can visualize and interperet it").
//
// Each piece of equipment is drawn as what it is (a tall column, a long
// exchanger shell on saddles, a pump and its motor, a drum, a heater with
// its stack) in its type's color, its tag over it. Pipes run left to right
// the way the flow goes, in the drawing's stream color, bend only in the
// gaps between pieces in a smooth S (a crossing bows over the other), and
// carry an arrow; a line that runs back arches over the top. The view says
// it is unverified, and a piece's card how many of its lines are checked.
// At rest nothing moves; point at a piece (or tap it) and its
// own lines step forward with a light running along each, the rest step
// back, and its card says what feeds it and what it feeds.

import React from "react";
import { Scan, X as XIcon, ArrowUpRight, KeyRound } from "lucide-react";
import { flowScene, PIECE_SIZE, PIECE_SCALE, kindOfIcon, type FlowScene, type PieceKind, type V3 } from "@/lib/flowScene";
import { EQUIP, MAP_BG, themeColor } from "@/components/graph/graphTheme";
import type { FlowHint } from "@/lib/flowLayout";

type Three = typeof import("three");

export interface FlowViewLine {
  key: string; a: string; b: string;
  /** The stream's color on the drawing (black: the page's ink). */
  color: string;
  checked: boolean;
  undirected?: boolean;
  stream?: string | null;
}
export interface FlowViewPiece { tag: string; name?: string | null; icon: string | null }

const KIND_WORD: Record<PieceKind, string> = {
  pump: "Pump", compressor: "Compressor", exchanger: "Exchanger", heater: "Heater", column: "Column", tank: "Tank",
  vessel: "Drum / vessel", reactor: "Reactor", filter: "Filter", mixer: "Mixer", valve: "Valve", equipment: "Equipment",
};

/** The page's ink stands in for black on the drawing. */
const INK = { light: "#4b5563", dark: "#c6cfdb" };
const lineHex = (c: string, dark: boolean) => (/^#?(000000|000)$/i.test(c) || !/^#[0-9a-f]{6}$/i.test(c) ? INK[dark ? "dark" : "light"] : c);

export default function FlowView3D({ lines, piece, hint, dark, reduced, onOpen }: {
  lines: ReadonlyArray<FlowViewLine>;
  piece: (id: string) => FlowViewPiece | null;
  hint?: FlowHint;
  dark: boolean;
  reduced: boolean;
  /** Open a piece's own page. */
  onOpen: (id: string) => void;
}) {
  const mount = React.useRef<HTMLDivElement | null>(null);
  const labelLayer = React.useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [sel, setSel] = React.useState<string | null>(null);
  const [keyOpen, setKeyOpen] = React.useState(false);
  const api = React.useRef<{ select: (id: string | null, fly?: boolean, cover?: { right: number; bottom: number }) => void; whole: () => void } | null>(null);
  const card = React.useRef<HTMLDivElement | null>(null);

  const scene: FlowScene = React.useMemo(
    () => flowScene(lines.map((l) => ({ key: l.key, a: l.a, b: l.b })), (id) => kindOfIcon(piece(id)?.icon), hint),
    [lines, piece, hint],
  );
  const lineBy = React.useMemo(() => new Map(lines.map((l) => [l.key, l])), [lines]);

  // What feeds the picked piece and what it feeds, for its card.
  const near = React.useMemo(() => {
    if (!sel) return null;
    const ins: string[] = [], outs: string[] = [];
    let n = 0, ok = 0;
    for (const p of scene.pipes) {
      if (p.a !== sel && p.b !== sel) continue;
      n++; if (lineBy.get(p.key)?.checked) ok++;
      if (p.b === sel && !ins.includes(p.a)) ins.push(p.a);
      if (p.a === sel && !outs.includes(p.b)) outs.push(p.b);
    }
    return { ins, outs, n, ok };
  }, [sel, scene, lineBy]);

  // Streams for the key: each color once, with the drawing's name for it.
  const streams = React.useMemo(() => {
    const m = new Map<string, { hex: string; names: Set<string>; n: number }>();
    for (const l of lines) {
      const hex = lineHex(l.color, dark).toLowerCase();
      let s = m.get(hex); if (!s) { s = { hex, names: new Set(), n: 0 }; m.set(hex, s); }
      s.n++;
      if (l.stream) s.names.add(l.stream);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [lines, dark]);
  const anyBack = scene.pipes.some((p) => p.back);
  const checkedN = lines.filter((l) => l.checked).length;

  React.useEffect(() => {
    const el = mount.current, layer = labelLayer.current;
    if (!el || !layer) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;
    (async () => {
      let THREE: Three;
      let Orbit: typeof import("three/examples/jsm/controls/OrbitControls.js").OrbitControls;
      try {
        THREE = await import("three");
        Orbit = (await import("three/examples/jsm/controls/OrbitControls.js")).OrbitControls;
      } catch { if (!disposed) setFailed("The 3D view couldn't load. See every flow lists them all."); return; }
      if (disposed) return;
      cleanup = build(THREE, Orbit, el, layer);
    })();

    function build(THREE: Three, Orbit: typeof import("three/examples/jsm/controls/OrbitControls.js").OrbitControls, el: HTMLDivElement, layer: HTMLDivElement) {
      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
      } catch { setFailed("This device can't draw 3D. See every flow lists them all."); return () => {}; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.display = "block";
      renderer.domElement.style.touchAction = "none";

      const bgHex = dark ? MAP_BG.dark : themeColor("--color-surface", "#ffffff");
      const three = new THREE.Scene();
      three.background = new THREE.Color(bgHex);
      const [bx0, bz0, bx1, bz1] = scene.box;
      const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2, span = Math.max(bx1 - bx0, bz1 - bz0, 10);
      three.fog = new THREE.Fog(bgHex, span * 2.2, span * 5);

      three.add(new THREE.HemisphereLight(dark ? 0xb8c4ff : 0xffffff, dark ? 0x1a2148 : 0xd9dde3, dark ? 1.15 : 1.35));
      const sun = new THREE.DirectionalLight(0xffffff, dark ? 1.3 : 1.6);
      sun.position.set(cx - span * 0.35, span * 0.9, cz + span * 0.55);
      sun.target.position.set(cx, 0, cz);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const sc = sun.shadow.camera;
      sc.left = -span * 0.75; sc.right = span * 0.75; sc.top = span * 0.75; sc.bottom = -span * 0.75; sc.near = 1; sc.far = span * 3;
      sun.shadow.bias = -0.0005;
      sun.shadow.radius = 4;
      three.add(sun, sun.target);

      // The ground: a plain pad under the unit, its edge a fine line.
      const padW = bx1 - bx0 + 8, padD = bz1 - bz0 + 8;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(padW, padD), new THREE.MeshStandardMaterial({ color: dark ? 0x161e44 : 0xf1f3f6, roughness: 1, metalness: 0 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(cx, 0, cz);
      ground.receiveShadow = true;
      three.add(ground);
      {
        const x0 = cx - padW / 2, x1 = cx + padW / 2, z0 = cz - padD / 2, z1 = cz + padD / 2;
        const edge = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, 0.01, z0), new THREE.Vector3(x1, 0.01, z0), new THREE.Vector3(x1, 0.01, z1), new THREE.Vector3(x0, 0.01, z1)]);
        three.add(new THREE.LineLoop(edge, new THREE.LineBasicMaterial({ color: dark ? 0x2c3768 : 0xd5dae1 })));
      }

      // ── Equipment ──────────────────────────────────────────────────
      const steel = new THREE.MeshStandardMaterial({ color: dark ? 0x5a6488 : 0x9aa3ae, roughness: 0.6, metalness: 0.3 });
      type Piece = { id: string; group: import("three").Group; mats: import("three").MeshStandardMaterial[]; hit: import("three").Mesh; top: number; ring: import("three").Mesh };
      const pieces = new Map<string, Piece>();
      const hitList: import("three").Mesh[] = [];
      const ringGeo = new THREE.RingGeometry(1, 1.12, 48);
      const accent = new THREE.Color(themeColor("--color-accent", dark ? "#9ad14b" : "#5d8a1f"));
      for (const p of scene.pieces.values()) {
        const info = piece(p.id);
        const color = new THREE.Color(EQUIP[dark ? "dark" : "light"][p.kind]);
        const body = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.18 });
        const trim = steel.clone();
        const g = new THREE.Group();
        shapeOf(THREE, p.kind, body, trim, g);
        g.position.set(p.x, 0, p.z);
        g.scale.setScalar(PIECE_SCALE);
        g.traverse((o) => { const m = o as import("three").Mesh; if (m.isMesh) m.castShadow = true; });
        three.add(g);
        const s = PIECE_SIZE[p.kind];
        const hit = new THREE.Mesh(new THREE.BoxGeometry(s.hx * 2 + 0.6, s.h + 0.6, s.hz * 2 + 0.6), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.set(p.x, s.h / 2, p.z);
        hit.userData.id = p.id;
        three.add(hit);
        hitList.push(hit);
        const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.95, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        const rr = Math.max(s.hx, s.hz) + 0.45;
        ring.scale.set(rr, rr, 1);
        ring.position.set(p.x, 0.02, p.z);
        ring.visible = false;
        three.add(ring);
        pieces.set(p.id, { id: p.id, group: g, mats: [body, trim], hit, top: s.h, ring });
        void info;
      }

      // ── Pipes ──────────────────────────────────────────────────────
      type Pipe = { key: string; a: string; b: string; path: import("three").CurvePath<import("three").Vector3>; len: number; mat: import("three").MeshStandardMaterial; arrow: import("three").Mesh | null; arrowMat: import("three").MeshStandardMaterial | null; bead: import("three").Mesh };
      const pipes: Pipe[] = [];
      const R = 0.11;
      for (const sp of scene.pipes) {
        const l = lineBy.get(sp.key);
        if (!l) continue;
        const path = new THREE.CurvePath<import("three").Vector3>();
        const v = (q: V3) => new THREE.Vector3(q[0], q[1], q[2]);
        for (const [p0, p1, p2, p3] of sp.segs) {
          const level = p0[1] === p3[1] && p1[1] === p0[1] && p2[1] === p0[1] && p0[2] === p3[2];
          path.add(level ? new THREE.LineCurve3(v(p0), v(p3)) : new THREE.CubicBezierCurve3(v(p0), v(p1), v(p2), v(p3)));
        }
        const len = path.getLength();
        // The stream's color on the drawing. Whether a line is checked is
        // said by the view's Unverified tag and the piece's card: paling
        // or dashing the unchecked ones left a drawing with no color.
        const col = new THREE.Color(lineHex(l.color, dark));
        const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.2 });
        const tube = new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, Math.round(len * 5)), R, 10, false), mat);
        three.add(tube);
        // Which way it runs: an arrowhead on the longest straight run (the
        // top of an arch), none where the drawing shows no arrow.
        let arrow: import("three").Mesh | null = null, arrowMat: import("three").MeshStandardMaterial | null = null;
        if (!l.undirected) {
          const t = 0.5;
          const at = path.getPointAt(t), dir = path.getTangentAt(t).normalize();
          arrowMat = new THREE.MeshStandardMaterial({ color: col.clone(), roughness: 0.35, metalness: 0.2 });
          arrow = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.62, 16), arrowMat);
          arrow.position.copy(at);
          arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          three.add(arrow);
        }
        const bead = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshBasicMaterial({ color: dark ? 0xffffff : 0xffffff }));
        bead.visible = false;
        three.add(bead);
        pipes.push({ key: sp.key, a: sp.a, b: sp.b, path, len, mat, arrow, arrowMat, bead });
      }

      // ── Camera ─────────────────────────────────────────────────────
      const camera = new THREE.PerspectiveCamera(24, 1, 0.5, span * 14);
      const controls = new Orbit(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
      controls.screenSpacePanning = true;
      controls.maxPolarAngle = Math.PI / 2 - 0.06;
      controls.minDistance = 5;
      controls.maxDistance = span * 4;
      controls.zoomToCursor = true;
      controls.rotateSpeed = 0.7;

      const W = () => el.clientWidth || 1, H = () => el.clientHeight || 1;
      /** What covers the view (the picked piece's card), in px from the
       *  right and from the bottom: the subject is framed in what's left. */
      let cover = { right: 0, bottom: 0 };
      let shift = { x: 0, y: 0 };
      const setShift = (x: number, y: number) => {
        shift = { x, y };
        if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) camera.clearViewOffset();
        else camera.setViewOffset(W(), H(), x, y, W(), H());
      };
      /** The camera's way of looking: from the front, a little to the
       *  left, well above, so the flow reads left to right; on a screen
       *  taller than wide, from the side, so it reads top to bottom. */
      const lookDir = () => {
        const narrow = W() < H();
        const az = narrow ? Math.PI / 2 : -0.14, el0 = narrow ? 1.05 : 0.98;
        return new THREE.Vector3(Math.sin(az) * Math.cos(el0), Math.sin(el0), Math.cos(az) * Math.cos(el0));
      };
      /** Where the camera must stand, looking along `dir` at `target`, to
       *  see every point in the part of the view nothing covers. */
      const fit = (pts: import("three").Vector3[], target: import("three").Vector3, dir: import("three").Vector3, c: { right: number; bottom: number }) => {
        const w = W(), h = H();
        const sx = c.right / 2, sy = c.bottom / 2;
        const saved = { ...shift };
        setShift(sx, sy);
        const x0 = -0.92, x1 = 0.92 - (2 * c.right) / w, y0 = -0.9 + (2 * c.bottom) / h, y1 = 0.88;
        let lo = 3, hi = span * 8;
        for (let i = 0; i < 32; i++) {
          const d = (lo + hi) / 2;
          camera.position.copy(target).addScaledVector(dir, d);
          camera.lookAt(target);
          camera.updateMatrixWorld();
          let ok = true;
          for (const c3 of pts) { const q = c3.clone().project(camera); if (q.z > 1 || q.x < x0 || q.x > x1 || q.y < y0 || q.y > y1) { ok = false; break; } }
          if (ok) hi = d; else lo = d;
        }
        setShift(saved.x, saved.y);
        return { pos: target.clone().addScaledVector(dir, hi), sx, sy };
      };
      const boxPts = (xs: number[], zs: number[], top: number) => {
        const out: import("three").Vector3[] = [];
        for (const x of xs) for (const z of zs) for (const y of [0, top]) out.push(new THREE.Vector3(x, y, z));
        return out;
      };
      const frameWhole = (instant: boolean) => {
        const target = new THREE.Vector3(cx, 0.8, cz);
        const f = fit(boxPts([bx0, bx1], [bz0, bz1], Math.min(scene.top, 6.5)), target, lookDir(), { right: 0, bottom: 0 });
        fly(f.pos, target, instant ? 0 : 700, 0, 0);
      };
      let flight: { p0: import("three").Vector3; p1: import("three").Vector3; t0: import("three").Vector3; t1: import("three").Vector3; s0: { x: number; y: number }; s1: { x: number; y: number }; at: number; dur: number } | null = null;
      const fly = (pos: import("three").Vector3, target: import("three").Vector3, dur: number, sx: number, sy: number) => {
        if (dur <= 0 || reduced) { camera.position.copy(pos); controls.target.copy(target); setShift(sx, sy); controls.update(); flight = null; wake(); return; }
        flight = { p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: target, s0: { ...shift }, s1: { x: sx, y: sy }, at: performance.now(), dur };
        wake();
      };
      /** A picked piece with what feeds it and what it feeds, framed in
       *  the part of the view its card leaves, seen the way it is now. */
      const flyTo = (id: string) => {
        const p = scene.pieces.get(id);
        if (!p) return;
        const ids = new Set([id]);
        for (const q of scene.pipes) { if (q.a === id) ids.add(q.b); if (q.b === id) ids.add(q.a); }
        const xs: number[] = [], zs: number[] = [];
        let top = 2;
        for (const k of ids) {
          const q = scene.pieces.get(k);
          if (!q) continue;
          const s = PIECE_SIZE[q.kind];
          xs.push(q.x - s.hx, q.x + s.hx); zs.push(q.z - s.hz, q.z + s.hz); top = Math.max(top, Math.min(s.h, 6.5));
        }
        const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
        const target = new THREE.Vector3((x0 + x1) / 2, 0.8, (z0 + z1) / 2);
        const dir = camera.position.clone().sub(controls.target).normalize();
        const f = fit(boxPts([x0, x1], [z0, z1], top), target, dir, cover);
        // Not closer than a piece fills the view.
        const d = Math.max(f.pos.distanceTo(target), 22);
        fly(target.clone().addScaledVector(dir, d), target, 650, f.sx, f.sy);
      };
      /** The card closed: the view's middle goes back to the middle. */
      const uncover = () => { cover = { right: 0, bottom: 0 }; if (shift.x || shift.y) fly(camera.position.clone(), controls.target.clone(), 300, 0, 0); };

      const resize = () => {
        const w = W(), h = H();
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = `${w}px`;
        renderer.domElement.style.height = `${h}px`;
        camera.aspect = w / h;
        setShift(shift.x, shift.y);
        camera.updateProjectionMatrix();
        wake();
      };

      // ── Labels ─────────────────────────────────────────────────────
      const tags = new Map<string, HTMLDivElement>();
      for (const p of scene.pieces.values()) {
        const info = piece(p.id);
        const d = document.createElement("div");
        d.textContent = info?.tag ?? "";
        Object.assign(d.style, {
          position: "absolute", left: "0", top: "0", whiteSpace: "nowrap", padding: "1px 6px", borderRadius: "6px",
          font: "600 13px/18px var(--font-sans, system-ui, sans-serif)", letterSpacing: "0.01em",
          color: "var(--color-text)", background: "color-mix(in srgb, var(--color-surface) 86%, transparent)",
          border: "1px solid var(--color-border)", transition: "opacity 150ms", willChange: "transform",
        } as Partial<CSSStyleDeclaration>);
        layer.appendChild(d);
        tags.set(p.id, d);
      }

      // ── State: who is pointed at, who is picked ────────────────────
      let hover: string | null = null, picked: string | null = null;
      const focusId = () => hover ?? picked;
      // three.js only takes a change of `transparent` once told to.
      const fade = (m: import("three").Material, on: boolean, to: number) => {
        if (m.transparent !== !on) { m.transparent = !on; m.needsUpdate = true; }
        m.opacity = on ? 1 : to; m.depthWrite = on;
      };
      const applyFocus = () => {
        const f = focusId();
        for (const p of pieces.values()) {
          const mine = !f || p.id === f || pipes.some((q) => (q.a === f && q.b === p.id) || (q.b === f && q.a === p.id));
          for (const m of p.mats) fade(m, mine, 0.2);
          p.ring.visible = p.id === picked || p.id === hover;
          (p.ring.material as import("three").MeshBasicMaterial).opacity = p.id === picked ? 0.95 : 0.55;
        }
        for (const q of pipes) {
          const mine = !f || q.a === f || q.b === f;
          const strong = !!f && mine;
          fade(q.mat, mine, 0.1);
          q.mat.emissive.set(strong ? q.mat.color : 0x000000);
          q.mat.emissiveIntensity = strong ? 0.35 : 0;
          if (q.arrowMat) fade(q.arrowMat, mine, 0.1);
          q.bead.visible = strong && !reduced && !lineBy.get(q.key)?.undirected;
        }
        el.style.cursor = hover ? "pointer" : "";
        wake();
      };

      const ray = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      const pick = (e: PointerEvent): string | null => {
        const r = renderer.domElement.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(hitList, false)[0];
        return (hit?.object.userData.id as string | undefined) ?? null;
      };
      let down: { x: number; y: number; at: number } | null = null;
      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "mouse" || e.buttons) return;
        const id = pick(e);
        if (id !== hover) { hover = id; applyFocus(); }
      };
      const onLeave = () => { if (hover) { hover = null; applyFocus(); } };
      const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, at: performance.now() }; };
      const onUp = (e: PointerEvent) => {
        if (!down) return;
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        down = null;
        if (moved > 6) return;
        const id = pick(e);
        setSel(id === picked ? null : id);
      };
      renderer.domElement.addEventListener("pointermove", onMove);
      renderer.domElement.addEventListener("pointerleave", onLeave);
      renderer.domElement.addEventListener("pointerdown", onDown);
      renderer.domElement.addEventListener("pointerup", onUp);

      api.current = {
        select: (id, go, c) => {
          picked = id; applyFocus();
          if (id && go) { cover = c ?? { right: 0, bottom: 0 }; flyTo(id); } else if (!id) uncover();
        },
        whole: () => frameWhole(false),
      };

      // ── Drawing: only while something changes ──────────────────────
      let raf = 0, awake = false;
      const beadT0 = performance.now();
      const v = new THREE.Vector3();
      const placeTags = () => {
        const w = W(), h = H();
        const f = focusId();
        const rel = new Set<string>();
        if (f) { rel.add(f); for (const q of pipes) { if (q.a === f) rel.add(q.b); if (q.b === f) rel.add(q.a); } }
        const order = [...pieces.values()].map((p) => {
          v.set(scene.pieces.get(p.id)!.x, p.top + 0.55, scene.pieces.get(p.id)!.z).project(camera);
          return { p, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, z: v.z };
        }).sort((a, b) => (rel.has(b.p.id) ? 1 : 0) - (rel.has(a.p.id) ? 1 : 0) || a.z - b.z);
        const placed: Array<[number, number, number, number]> = [];
        for (const o of order) {
          const d = tags.get(o.p.id)!;
          const tw = d.offsetWidth || 40, th = d.offsetHeight || 20;
          const box: [number, number, number, number] = [o.x - tw / 2 - 2, o.y - th - 2, o.x + tw / 2 + 2, o.y + 2];
          const onScreen = o.z < 1 && box[2] > 0 && box[0] < w && box[3] > 0 && box[1] < h;
          const clear = onScreen && !placed.some((r) => !(box[2] < r[0] || box[0] > r[2] || box[3] < r[1] || box[1] > r[3]));
          const show = clear;
          if (show) placed.push(box);
          d.style.transform = `translate(${Math.round(o.x - tw / 2)}px, ${Math.round(o.y - th)}px)`;
          d.style.opacity = show ? (f && !rel.has(o.p.id) ? "0.35" : "1") : "0";
          const on = !!f && rel.has(o.p.id);
          d.style.borderColor = on ? "var(--color-text)" : "var(--color-border)";
          d.style.zIndex = on ? "2" : "1";
        }
      };
      const frame = (now: number) => {
        raf = 0;
        let busy = false;
        if (flight) {
          const k = Math.min(1, (now - flight.at) / flight.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
          camera.position.lerpVectors(flight.p0, flight.p1, e);
          controls.target.lerpVectors(flight.t0, flight.t1, e);
          setShift(flight.s0.x + (flight.s1.x - flight.s0.x) * e, flight.s0.y + (flight.s1.y - flight.s0.y) * e);
          if (k >= 1) flight = null;
          busy = true;
        }
        if (controls.update()) busy = true;
        // One light along each of the focused piece's lines, the way it runs.
        let beads = false;
        for (const q of pipes) {
          if (!q.bead.visible) continue;
          beads = true;
          const period = Math.max(1600, q.len * 260);
          const t = ((now - beadT0) % period) / period;
          q.bead.position.copy(q.path.getPointAt(t));
        }
        renderer.render(three, camera);
        placeTags();
        if (busy || beads) { raf = requestAnimationFrame(frame); }
        else awake = false;
      };
      function wake() { if (!raf) { awake = true; raf = requestAnimationFrame(frame); } }
      controls.addEventListener("change", wake);
      controls.addEventListener("start", () => { flight = null; });
      const ro = new ResizeObserver(() => { resize(); });
      ro.observe(el);
      resize();
      frameWhole(true);
      applyFocus();
      void awake;

      // Debug (?mapdebug): what the view holds.
      if (typeof window !== "undefined" && /[?&]mapdebug\b/.test(window.location.search)) {
        (window as unknown as Record<string, unknown>).__flow3d = () => ({ pieces: pieces.size, pipes: pipes.length, back: scene.pipes.filter((p) => p.back).length, box: scene.box, cam: camera.position.toArray().map((n) => Math.round(n * 10) / 10), focus: focusId(), beads: pipes.filter((q) => q.bead.visible).length, tagsShown: [...tags.values()].filter((d) => d.style.opacity !== "0").length });
        (window as unknown as Record<string, unknown>).__flow3dAt = (tag: string) => {
          const p = [...scene.pieces.values()].find((x) => piece(x.id)?.tag === tag);
          if (!p) return null;
          const pc = pieces.get(p.id)!;
          v.set(p.x, pc.top / 2, p.z).project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
        };
      }

      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        renderer.domElement.removeEventListener("pointermove", onMove);
        renderer.domElement.removeEventListener("pointerleave", onLeave);
        renderer.domElement.removeEventListener("pointerdown", onDown);
        renderer.domElement.removeEventListener("pointerup", onUp);
        three.traverse((o) => {
          const m = o as import("three").Mesh;
          if (m.geometry) m.geometry.dispose();
          const mat = m.material as import("three").Material | import("three").Material[] | undefined;
          if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
        });
        renderer.dispose();
        renderer.domElement.remove();
        for (const d of tags.values()) d.remove();
        api.current = null;
      };
    }

    return () => { disposed = true; cleanup?.(); };
  }, [scene, lineBy, piece, dark, reduced]);

  // A pick: frame it beside (a desk) or above (a phone) its card.
  React.useEffect(() => {
    const m = mount.current, c = card.current;
    let cover = { right: 0, bottom: 0 };
    if (sel && m && c) {
      const a = m.getBoundingClientRect(), r = c.getBoundingClientRect();
      if (r.width >= a.width - 2) cover = { right: 0, bottom: Math.max(0, a.bottom - r.top) };
      else cover = { right: Math.max(0, a.right - r.left), bottom: 0 };
    }
    api.current?.select(sel, true, cover);
  }, [sel]);

  const selInfo = sel ? piece(sel) : null;
  const name = (id: string) => piece(id)?.tag ?? "?";
  const keyItems = (
    <>
      {streams.slice(0, 6).map((s) => (
        <li key={s.hex} className="flex items-center gap-2 min-w-0">
          <span aria-hidden className="shrink-0 w-5 h-[5px] rounded-full" style={{ background: s.hex }} />
          <span className="truncate">{[...s.names].slice(0, 2).join(", ") || "Unnamed stream"} · {s.n} {s.n === 1 ? "line" : "lines"}</span>
        </li>
      ))}
      {streams.length > 6 && <li>{streams.length - 6} more colors</li>}
    </>
  );
  const keyNotes = [
    `${checkedN === lines.length ? "Every line checked." : checkedN ? `${checkedN} of ${lines.length} lines checked so far.` : "No line checked yet."}`,
    anyBack ? "An arch over the top runs back (a recycle or reflux)." : null,
    "Each piece's color is its type.",
  ].filter(Boolean) as string[];
  return (
    <div className="flex-1 min-h-0 flex flex-col">
    <div className="relative flex-1 min-h-0">
      <div ref={mount} className="absolute inset-0" aria-label="The process flow in 3D. Drag to turn it, scroll or pinch to come closer, tap a piece to follow its lines." role="img" />
      <div ref={labelLayer} aria-hidden className="flow3d-tags absolute inset-0 z-0 pointer-events-none overflow-hidden" />
      {failed && <p role="status" className="absolute inset-x-4 top-4 text-body text-[var(--color-text)]">{failed}</p>}

      {/* Whole flow, and the key (folded on a phone). */}
      <div className="absolute z-10 right-3 top-3 flex flex-col gap-2">
        <button type="button" onClick={() => { setSel(null); api.current?.whole(); }} title="See the whole flow"
          className="ui-press inline-flex items-center gap-1.5 h-9 pointer-coarse:h-11 px-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/90 text-body font-medium text-[var(--color-text)] hover:border-[var(--color-border-strong)]">
          <Scan aria-hidden className="w-4 h-4" /> Whole flow
        </button>
        <button type="button" onClick={() => setKeyOpen((k) => !k)} aria-expanded={keyOpen} title="What the colors and lines mean"
          className="sm:hidden ui-press inline-flex items-center gap-1.5 h-11 px-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]/90 text-body font-medium text-[var(--color-text)]">
          <KeyRound aria-hidden className="w-4 h-4" /> Key
        </button>
      </div>
      {keyOpen && (
        <div className="sm:hidden absolute z-20 left-3 right-3 top-[7.25rem] max-h-[calc(100%-8rem)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5 text-caption text-[var(--color-text-muted)]">
          <p className="font-semibold text-[var(--color-text)]">Streams, as colored on the drawing</p>
          <ul className="mt-1 space-y-0.5">{keyItems}</ul>
          {keyNotes.map((n) => <p key={n} className="mt-1">{n}</p>)}
        </div>
      )}

      {/* The picked piece: what feeds it and what it feeds. */}
      {sel && selInfo && near && (
        <div ref={card} role="region" aria-label={`${selInfo.tag}'s flows`}
          className="absolute z-10 right-3 top-28 max-sm:top-auto max-sm:bottom-0 max-sm:inset-x-0 max-sm:right-0 sm:w-72 rounded-lg max-sm:rounded-b-none border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-caption font-semibold uppercase tracking-[0.06em] text-[var(--color-text-muted)]">{KIND_WORD[kindOfIcon(selInfo.icon)]}</p>
              <p className="text-body font-semibold text-[var(--color-text)] break-words">{selInfo.tag}{selInfo.name ? <span className="font-normal text-[var(--color-text-muted)]"> · {selInfo.name}</span> : null}</p>
            </div>
            <button type="button" onClick={() => setSel(null)} aria-label="Close" className="ui-press -mr-1.5 -mt-1 grid place-items-center w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
              <XIcon aria-hidden className="w-4 h-4" />
            </button>
          </div>
          {([["In from", near.ins], ["Out to", near.outs]] as const).map(([word, list]) => (
            <div key={word} className="mt-2">
              <p className="text-caption font-semibold text-[var(--color-text-muted)]">{word}</p>
              {list.length ? (
                <div className="mt-0.5 flex flex-wrap gap-1.5">
                  {list.map((id) => (
                    <button key={id} type="button" onClick={() => setSel(id)}
                      className="ui-press inline-flex items-center h-8 pointer-coarse:h-11 px-2.5 rounded-md border border-[var(--color-border)] text-body font-medium text-[var(--color-text)] hover:border-[var(--color-border-strong)]">
                      {name(id)}
                    </button>
                  ))}
                </div>
              ) : <p className="text-body text-[var(--color-text-muted)]">Nothing on this drawing</p>}
            </div>
          ))}
          <p className="mt-2 text-caption text-[var(--color-text-muted)]">{near.ok === near.n ? `Its ${near.n === 1 ? "line is" : `${near.n} lines are`} checked.` : near.ok ? `${near.ok} of its ${near.n} lines checked; the rest as read off the drawing.` : `As read off the drawing; not checked yet.`}</p>
          <button type="button" onClick={() => onOpen(sel)} className="mt-1.5 inline-flex items-center gap-1 min-h-8 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
            Open {selInfo.tag}&apos;s page <ArrowUpRight aria-hidden className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
    {/* The key, under the scene on a desk so it never covers the flow. */}
    <div className="max-sm:hidden shrink-0 border-t border-[var(--color-border)] px-4 py-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-caption text-[var(--color-text-muted)]">
      <ul className="contents">{keyItems}</ul>
      {keyNotes.map((n) => <span key={n}>{n}</span>)}
    </div>
    </div>
  );
}

/** What a piece of equipment looks like: simple shapes an engineer knows
 *  at a glance, about to scale with each other. Built round (0, 0, 0) on
 *  the ground, the flow running along +x. */
function shapeOf(THREE: Three, kind: PieceKind, body: import("three").Material, trim: import("three").Material, g: import("three").Group) {
  const add = (geo: import("three").BufferGeometry, mat: import("three").Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  };
  const cylX = (r: number, l: number) => { const c = new THREE.CylinderGeometry(r, r, l, 28); c.rotateZ(Math.PI / 2); return c; };
  const cyl = (r: number, h: number, r2 = r) => new THREE.CylinderGeometry(r2, r, h, 28);
  const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
  const head = (r: number, squash: number) => { const s = new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2); s.scale(1, squash, 1); return s; };
  const saddles = (xs: number[], w: number, h: number) => { for (const x of xs) add(box(0.22, h, w), trim, x, h / 2, 0); };
  switch (kind) {
    case "pump": {
      add(box(1.7, 0.16, 0.74), trim, 0, 0.08, 0);
      add(cylX(0.36, 0.5), body, -0.45, 0.52, 0);
      add(cyl(0.12, 0.42), body, -0.45, 0.95, 0);
      add(cylX(0.1, 0.25), trim, -0.08, 0.5, 0);
      add(cylX(0.3, 0.85), body, 0.38, 0.48, 0);
      break;
    }
    case "compressor": {
      add(box(2.2, 0.2, 1.3), trim, 0, 0.1, 0);
      add(box(1.1, 0.9, 1.0), body, -0.45, 0.65, 0);
      add(cylX(0.42, 0.9), body, 0.55, 0.62, 0);
      add(cyl(0.16, 0.5), body, -0.45, 1.3, 0);
      break;
    }
    case "exchanger": {
      saddles([-0.9, 0.9], 0.8, 0.32);
      add(cylX(0.5, 2.6), body, 0.1, 0.78, 0);
      add(cylX(0.56, 0.36), body, -1.38, 0.78, 0);
      const cap = head(0.5, 0.5); cap.rotateZ(-Math.PI / 2);
      add(cap, body, 1.4, 0.78, 0);
      break;
    }
    case "vessel": {
      saddles([-0.75, 0.75], 1.0, 0.35);
      add(cylX(0.72, 2.0), body, 0, 1.0, 0);
      for (const s of [-1, 1]) { const c = head(0.72, 0.5); c.rotateZ(-s * Math.PI / 2); add(c, body, s * 1.0, 1.0, 0); }
      break;
    }
    case "column": {
      add(cyl(0.68, 0.4), trim, 0, 0.2, 0);
      add(cyl(0.6, 5.2), body, 0, 0.4 + 2.6, 0);
      add(head(0.6, 0.5), body, 0, 5.6, 0);
      for (const y of [1.8, 3.3, 4.8]) add(new THREE.TorusGeometry(0.66, 0.05, 6, 32).rotateX(Math.PI / 2), trim, 0, y, 0);
      break;
    }
    case "heater": {
      add(box(2.1, 2.4, 1.7), body, 0, 1.2, 0);
      add(box(1.4, 1.0, 1.1), body, 0, 2.9, 0);
      add(cyl(0.28, 1.6, 0.22), trim, 0, 4.2, 0);
      break;
    }
    case "tank": {
      add(cyl(1.4, 2.0), body, 0, 1.0, 0);
      add(new THREE.ConeGeometry(1.45, 0.45, 32), body, 0, 2.22, 0);
      break;
    }
    case "reactor": {
      for (const [x, z] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) add(cyl(0.07, 0.8), trim, x, 0.4, z);
      add(cyl(0.82, 2.4), body, 0, 0.8 + 1.2 + 0.4, 0);
      add(head(0.82, 0.5), body, 0, 3.6, 0);
      const b = head(0.82, 0.5); b.rotateX(Math.PI); add(b, body, 0, 1.2, 0);
      break;
    }
    case "filter": {
      for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) add(cyl(0.04, 0.4), trim, x, 0.2, z);
      add(cyl(0.38, 0.8), body, 0, 0.8, 0);
      add(head(0.38, 0.55), body, 0, 1.2, 0);
      break;
    }
    case "mixer": {
      add(cyl(0.58, 1.1), body, 0, 0.55, 0);
      add(cyl(0.2, 0.4), trim, 0, 1.3, 0);
      break;
    }
    case "valve": {
      add(new THREE.ConeGeometry(0.28, 0.5, 20).rotateZ(-Math.PI / 2), body, -0.2, 0.35, 0);
      add(new THREE.ConeGeometry(0.28, 0.5, 20).rotateZ(Math.PI / 2), body, 0.2, 0.35, 0);
      add(cyl(0.04, 0.3), trim, 0, 0.6, 0);
      break;
    }
    default: {
      add(box(1.1, 1.1, 1.1), body, 0, 0.55, 0);
    }
  }
}
