"use client";

// BackToGraphChip — the round trip the graph was missing.
//
// Opening a document from the org graph used to be a one-way door: a hard
// navigation, and your map — the thing you were actually reading — gone.
// The graph now stamps `from=graph` on every open; any page carrying that
// param floats this chip, and one tap returns to /graph, where the per-org
// saved layout and settings restore the exact map you left.

import React, { Suspense } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Waypoints } from "lucide-react";

function ChipInner() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  if (params.get("from") !== "graph" || pathname === "/graph") return null;
  // A quiet pill on the page's own surface, never a dark slab floating on a
  // light page (design rule C9, lesson 77).
  return (
    <button
      type="button"
      onClick={() => router.push("/graph")}
      className="fixed bottom-[calc(1rem_+_var(--staged-tray-h,0px)_+_var(--tabbar-h,0px))] left-1/2 -translate-x-1/2 z-40 inline-flex items-center gap-1.5 h-9 pointer-coarse:h-11 px-3.5 rounded-full border border-[var(--color-border-strong)] bg-[color-mix(in_srgb,var(--color-surface)_92%,transparent)] backdrop-blur hover:bg-[var(--color-surface-2)] text-[var(--color-text)] text-body font-medium shadow-[var(--shadow-xs)] transition-colors"
      style={{ animation: "rise 0.3s var(--ease-fluid) backwards" }}
    >
      <Waypoints aria-hidden className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> Back to graph
    </button>
  );
}

export default function BackToGraphChip() {
  // useSearchParams needs a Suspense boundary when the tree prerenders.
  return (
    <Suspense fallback={null}>
      <ChipInner />
    </Suspense>
  );
}
