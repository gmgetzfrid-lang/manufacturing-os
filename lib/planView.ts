// The Plan tab shows one part at a time: Overview (where the job stands and
// the planning path), Scope (the work order list and its packages), Tasks
// (the schedule) and Needs (what the project asks for). A button in one part
// that leads into another (the path's "Approve the packages" goes to the
// list) asks for that part first, then does its thing once it is drawn.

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
