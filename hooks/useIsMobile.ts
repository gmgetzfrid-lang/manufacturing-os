"use client";

// useIsMobile — true when the viewport is below the Tailwind `md` breakpoint
// (768px). Used to drive behaviour that can't be expressed in pure CSS, e.g.
// forcing the sidebar to its full (non-icon) layout when it's an off-canvas
// drawer, regardless of the desktop collapse preference.

import { useEffect, useState } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

const QUERY = "(max-width: 767px)";

export function useIsMobile(): boolean {
  // Default false so server render / first paint matches the desktop layout;
  // we correct on mount. (Avoids hydration mismatch flashes on desktop.)
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia(QUERY);
    const update = () => setIsMobile(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return isMobile;
}

const DESK_QUERY = "(min-width: 768px)";

/** True only once the screen is KNOWN to be desk-wide (768 px and up). The
 *  first paint, and every paint on a phone, says false: a piece that starts
 *  with its phone form and widens on a desk never jumps on a phone, where
 *  useIsMobile's "desk first, phone after mount" order shows the desk form
 *  for a moment. */
export function useIsDesk(): boolean {
  return useMediaQuery(DESK_QUERY);
}

/** A phone, upright (under 640 px wide) or turned sideways (a short touch
 *  screen). Read once, where a list picks how much to show at first. */
export const PHONE_QUERY = "(max-width: 639px), (max-height: 500px) and (pointer: coarse)";
export function isPhoneNow(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(PHONE_QUERY).matches;
}
