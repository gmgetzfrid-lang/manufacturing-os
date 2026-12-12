"use client";

// useMediaQuery: follow a CSS media query from code. For the places where
// CSS alone would build two layouts and hide one (a table and its phone
// cards), or where a phone gets a different piece (a bottom sheet for a
// form that stands in place on a desk). It follows the window live: a
// turned phone or a resized window switches at once.

import { useCallback, useSyncExternalStore } from "react";

/** True while the window matches `query` (false on the server and before
 *  the page has a window). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof window === "undefined" || !window.matchMedia) return () => {};
    const m = window.matchMedia(query);
    m.addEventListener?.("change", onChange);
    return () => m.removeEventListener?.("change", onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches, () => false);
}
