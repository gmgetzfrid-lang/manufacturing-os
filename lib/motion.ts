// lib/motion.ts — one answer to "may this glide?". A scroll or a move made
// in code is smooth only when the person has not asked for reduced motion
// (the CSS rule in globals.css can't reach a scroll started from script).

/** True when the person asked the system for less motion. */
export function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** The scroll behavior to use for a move made in code. */
export function glide(): ScrollBehavior {
  return reducedMotion() ? "auto" : "smooth";
}
