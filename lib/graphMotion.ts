// lib/graphMotion.ts: the site map's motion, in one place.
//
// Every move on the map has a meaning (design rule M7) and a time (M6):
// pointer feedback is done within 250 ms, data moves take 600-1,000 ms,
// slow-in slow-out, never block input and can always be interrupted, and
// whatever starts by itself is over within 4.5 s. No spring, no overshoot,
// nothing grows from nothing. Pure, so the timings and curves are tested.

/** Timings in ms. */
export const T = {
  /** Things you aren't pointing at step back fast, and come back a beat
   *  later (so sweeping across points doesn't flicker). */
  RECEDE_TAU: 50,
  RESTORE_GRACE: 60,
  RESTORE_TAU: 80,
  SCALE_TAU: 60,
  /** Pointing has to rest this long on one point before its branch lights
   *  (the cursor and the card change at once). Nothing else steps back on
   *  a hover: sweeping across a crowd never makes the map strobe (owner,
   *  Dec 6: "the things flicker really bad on mouse over"). */
  HOVER_INTENT: 220,
  /** Leaving a point lets go of it this much later, so crossing the gap to
   *  its neighbour keeps the card steady instead of blinking. */
  HOVER_HOLD: 160,
  /** A line answers only once the pointer has rested on it this long. */
  LINE_REST: 380,
  /** The list beside the map follows a pointer that rests, not one passing. */
  LIST_FOLLOW: 260,
  // A view change: what leaves folds into its parent, what stays glides
  // level by level, what's new grows out of what it sits in.
  EXIT: 180,
  STAY_DELAY: 60,
  LEVEL_STAGGER: 40,
  STAY: 600,
  ENTER_AT: 360,
  ENTER: 360,
  ENTER_FADE: 160,
  OPEN_STAGGER: 12,
  OPEN_STAGGER_CAP: 180,
  // The entrance: the site grows out level by level, in one sweep round.
  BUILD_LEVEL: 110,
  BUILD_SWEEP: 120,
  BUILD_NODE: 420,
  /** On first open each point flies out of a loose cloud into its place
   *  (owner, Dec 7: "blows it into the shape"). */
  BUILD_CLOUD: 900,
  /** The camera's fly-in: from high above and round, down to the site. */
  BUILD_CAMERA: 1600,
  BUILD_GROUND: 300,
  // What needs you ripples once, in the list's order.
  RIPPLE_AT: 250,
  RIPPLE: 900,
  RIPPLE_GAP: 60,
  RIPPLE_SPREAD: 1500,
  RIPPLE_MAX: 12,
  RIPPLE_REPLAY: 1200,
  // The team's work arriving: a light runs from the site down the branch
  // to where it happened, one after another, and rings there.
  ARRIVE_AT: 300,
  ARRIVE: 1100,
  ARRIVE_GAP: 260,
  ARRIVE_MAX: 8,
  // While something is picked, light runs along its links into it (what
  // it's tied to): one pass per link, staggered, over and over.
  FLOW: 1700,
  FLOW_MAX: 16,
  // A pulse down the branch: a hop a step, the whole pass 450-900 ms.
  TRACE_HOP: 160,
  TRACE_MIN: 450,
  TRACE_MAX: 900,
  // The pick.
  PRESS: 30,
  PICK: 240,
  UNPICK: 160,
  /** A pick's own links and ties draw in from it (data, so 600 ms). */
  PICK_LINKS: 600,
  /** Find: the way down from the site to each match draws in, level by
   *  level, once a search starts (not on every letter). */
  FIND_PATH: 700,
  /** A thing with no room on screen folds into its group (quick: it
   *  makes room) and opens out again as you come close (a beat slower,
   *  so a turn of the map never blinks). */
  FOLD: 300,
  UNFOLD: 520,
  /** While the map turns by itself, opening out is a slow fade, like
   *  haze (folding stays quick, so nothing shows on top of another). */
  FOLD_TURN: 1400,
  // A slow turn when nobody is touching it: about 150 s a turn.
  IDLE_START: 6000,
  IDLE_RAMP: 1600,
  /** rad/s (2.4°/s, under the 6°/s limit). */
  IDLE_SPEED: 0.042,
  /** With Play on: the turn picks up again this long after a drag, a
   *  scroll or a click, and this beat after the pointer leaves a thing
   *  or a pick ends, easing in over IDLE_RAMP. */
  PLAY_REST: 2500,
  PLAY_BEAT: 700,
  // The camera following your hand.
  CAM_TAU: 110,
  CAM_TAU_DRAG: 70,
  // Labels.
  LABEL_IN: 160,
  LABEL_OUT: 120,
} as const;

/** A CSS cubic-bezier(x1, y1, x2, y2) as a function of 0..1. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sy = (u: number) => ((ay * u + by) * u + cy) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // Newton, then bisection if it wanders.
    let u = t;
    for (let i = 0; i < 8; i++) {
      const e = sx(u) - t;
      if (Math.abs(e) < 1e-6) return sy(u);
      const d = dx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= e / d;
    }
    let lo = 0, hi = 1;
    u = t;
    for (let i = 0; i < 30; i++) {
      const v = sx(u);
      if (Math.abs(v - t) < 1e-6) break;
      if (v < t) lo = u; else hi = u;
      u = (lo + hi) / 2;
    }
    return sy(u);
  };
}

/** The curves. None overshoots. */
export const ease = {
  /** Things arriving: fast start, long soft landing. */
  fluid: cubicBezier(0.16, 1, 0.3, 1),
  /** Things moving from one place to another (and the camera). */
  inOut: (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  /** Things leaving: they pick up speed as they go. */
  accel: cubicBezier(0.3, 0, 0.8, 0.15),
  /** Small quick answers to a touch. */
  quick: cubicBezier(0.2, 0, 0, 1),
  /** The pulse down a branch. */
  sine: (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : -(Math.cos(Math.PI * t) - 1) / 2),
};

/** Share of the way to a target after dt ms, chasing with time constant
 *  tau: frame-rate independent. */
export const chase = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

/** ?mapmotion=slow slows every map motion 4x, for reviewing frames. */
export function motionScale(search: string): number {
  return /(?:^|[?&])mapmotion=slow(?:&|$)/.test(search) ? 4 : 1;
}

/** When ripple k of n starts, after the map has landed (ms). Only the
 *  first RIPPLE_MAX ripple; the rest keep their still mark. */
export function rippleStarts(n: number): number[] {
  const k = Math.min(n, T.RIPPLE_MAX);
  const gap = k > 0 ? Math.min(T.RIPPLE_GAP, T.RIPPLE_SPREAD / k) : 0;
  return Array.from({ length: k }, (_, i) => T.RIPPLE_AT + i * gap);
}

/** How long the entrance runs for a site this many levels deep (ms). */
/** When the n-th arrival (0-based) lands, from when it was sent. */
export function arrivalLands(n: number): number {
  return T.ARRIVE_AT + Math.min(Math.max(0, n), T.ARRIVE_MAX - 1) * T.ARRIVE_GAP + T.ARRIVE;
}
export function buildLength(levels: number): number {
  return Math.max(T.BUILD_CAMERA, Math.max(0, levels) * T.BUILD_LEVEL + T.BUILD_SWEEP + T.BUILD_CLOUD);
}

/** A camera flight's length: longer for a bigger change of zoom or a
 *  longer pan, never under 500 or over 1,000 ms. */
export function flightLength(r0: number, r1: number, panPerView: number): number {
  const zoom = Math.abs(Math.log2(Math.max(1e-6, r1) / Math.max(1e-6, r0)));
  return Math.max(500, Math.min(1000, 450 + 220 * zoom + 260 * Math.min(2, Math.max(0, panPerView))));
}

/** A far flight rises midway so you see where you are going. */
export function flightLift(panPerView: number): number {
  return panPerView > 1.2 ? Math.min(0.3, 0.12 + 0.06 * panPerView) : 0;
}

/** The pulse down a branch of `hops` links: total ms. */
export function traceLength(hops: number): number {
  return Math.max(T.TRACE_MIN, Math.min(T.TRACE_MAX, hops * T.TRACE_HOP));
}
