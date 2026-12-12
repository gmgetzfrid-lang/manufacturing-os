"use client";

// The "Your site" box while the map isn't there yet: first while its code
// downloads (TodayHome draws this), then while it reads the site
// (SiteShowcase draws the same one). One box for both, so nothing changes
// size when the code lands. Kept tiny: it rides in Home's first script.

import { useTheme } from "@/components/providers/ThemeProvider";

/** The panel's outer box: the same loading, empty and drawn. */
export const siteShell = (deep: boolean, className = "") =>
  `${className} @container/site relative rounded-panel border overflow-hidden ${deep ? "surface-side side-panel border-[var(--color-border)]" : "site-soft"}`;

export default function SiteLoading({ holdHeight, className = "" }: {
  /** The height the drawn map took last time on this device: the outline
   *  takes the same, so the page under it doesn't drop. */
  holdHeight?: number;
  className?: string;
}) {
  const { mode } = useTheme();
  return (
    <section aria-label="Your site" aria-busy="true" className={`${siteShell(mode === "dark", className)} ${holdHeight ? "" : "h-[420px] max-sm:h-[360px]"}`} style={holdHeight ? { height: holdHeight } : undefined}>
      <div className="p-4 sm:p-5">
        <h2 className="font-display text-section font-semibold text-[var(--color-text)]">Your site</h2>
        <p role="status" className="mt-1 text-body text-[var(--color-text-muted)]">Drawing your site map</p>
      </div>
      <span aria-hidden className="site-loading absolute inset-x-6 bottom-6 top-24 rounded-xl" />
    </section>
  );
}
