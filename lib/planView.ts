// The Plan tab shows one part at a time: Overview (where the job stands and
// the whole project start to finish), Packages (the work order list and its
// packages; "scope" in code and links, ?part=packages works too), Tasks
// (the schedule) and Needs (what the project asks for). A button in one part
// that leads into another (the path's "Approve the packages" goes to the
// list) asks for that part first, then does its thing once it is drawn.

import { prefersReducedMotion } from "@/lib/viewTransition";

export type PlanPart = "overview" | "scope" | "tasks" | "needs";
export const PLAN_PARTS: PlanPart[] = ["overview", "scope", "tasks", "needs"];
export const PLAN_SHOW = "plan:show";

export function isPlanPart(v: unknown): v is PlanPart {
  return typeof v === "string" && (PLAN_PARTS as string[]).includes(v);
}

/** Show a part of the Plan tab, then run `then` once it is on screen. */
export function showPlanPart(part: PlanPart, then?: () => void): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<PlanPart>(PLAN_SHOW, { detail: part }));
  if (then) requestAnimationFrame(() => requestAnimationFrame(then));
}

/** Show a part and bring its top into view (the part switcher, so you see
 *  where you are), or the element with `id`; under the sticky tabs. */
export function goToPlanPart(part: PlanPart, id?: string): void {
  showPlanPart(part, () => {
    const el = (id ? document.getElementById(id) : null) ?? document.querySelector<HTMLElement>('[aria-label="Part of the plan shown"]');
    scrollToEl(el);
  });
}

/** Bring an element into view: a glide, or at once when the person asked
 *  the system for less motion (the CSS for that covers animations, not a
 *  scroll started from code). Every jump between Plan parts uses it. */
export function scrollToEl(el: Element | null | undefined, block: ScrollLogicalPosition = "start"): void {
  el?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block });
}
