// The one signal that a project's packages changed, on its own so the
// parts of the app that only tell it or hear it (the bell, the menus) don't
// load the whole package model with it.

/** Told on this page when a project's packages change (the scope list, the
 *  builder, the step card all read the same). */
export const PACKAGES_CHANGED = "wo-packages:changed";
export function sayPackagesChanged(projectId: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PACKAGES_CHANGED, { detail: { projectId } }));
}
