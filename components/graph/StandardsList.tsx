"use client";

// The standards that govern a piece of equipment, as one list for every
// place that shows them: the Full map's side panel and Home's picked card.
// They were two copies that had drifted apart. One moved inside the app and
// showed four then "+N more"; the other reloaded the page and listed them
// all.

import React from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import type { Standard } from "@/lib/siteShowcase";

/** How many show before "+N more". */
const FIRST = 4;
/** One row: 44 px tall on a touch screen, a link or not. */
const ROW = "flex items-center gap-1.5 max-w-full min-h-8 pointer-coarse:min-h-11 px-2 py-1 rounded-md text-body font-medium";

export function StandardsList({ standards, className = "" }: { standards: Standard[]; className?: string }) {
  const [all, setAll] = React.useState(false);
  return (
    <div className={className}>
      <ul>
        {(all ? standards : standards.slice(0, FIRST)).map((st) => (
          <li key={st.subject}>
            {st.href && st.href !== "#" ? (
              <Link href={st.href} title={st.kind === "folder" ? "A section that governs this type: opens the folder" : st.kind === "library" ? "A library that governs this type" : "A document that governs this type"}
                className={`${ROW} text-[var(--color-link)] hover:underline`}>
                <FileText aria-hidden className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0 break-words">{st.label}</span>
              </Link>
            ) : (
              // A section with nowhere to open (its library is not known):
              // named in plain text, never a link that goes nowhere.
              <span title="A section that governs this type" className={`${ROW} text-[var(--color-text)]`}>
                <FileText aria-hidden className="w-3.5 h-3.5 shrink-0 text-[var(--color-text-muted)]" />
                <span className="min-w-0 break-words">{st.label}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {standards.length > FIRST && (
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)}
          className="inline-flex items-center h-8 pointer-coarse:min-h-11 px-2 rounded-md text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:underline">
          {all ? "Fewer" : `+${(standards.length - FIRST).toLocaleString("en-US")} more`}
        </button>
      )}
    </div>
  );
}
